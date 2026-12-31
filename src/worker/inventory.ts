// Inventory costing: package purchases, weighted-average unit cost, stock
// movements and stock adjustments. One costing rule runs through every sale,
// void, cancel, adjustment and purchase, so the stock figure and its value
// always agree with the purchase history that produced them.
//
// Money is minor units; unit costs are micro-minor units (see shared/finance).
import type { Hono } from 'hono'
import { canManage, fail, nowIso, audit, type AppContext } from './context'
import { getSettings } from './db'
import { dayStart, isDate } from './bookings'
import { resolveDateBounds, resolveFinanceRange } from './range'
import {
  COST_SCALE,
  changeBp,
  inventoryValueMinor,
  marginBp,
  microsToMinor,
  profitPerUnitMinor,
  unitCostMicros,
  weightedAverageMicros,
  removedAverageMicros,
} from '../shared/finance'

const MAX_PRICE_MINOR = 100_000_000
const MAX_UNITS_PER_PACKAGE = 100_000
const MAX_PACKAGES = 100_000
const MAX_TOTAL_UNITS = 10_000_000

export type ProductStockRow = {
  id: string
  name: string
  deleted_at: string | null
  category_id: string | null
  price_minor: number
  available: number
  cost_minor: number | null
  track_stock: number
  stock_qty: number
  avg_cost_micros: number
  last_cost_micros: number
  low_stock_level: number
  category_kind: string | null
}

/** Café stock covers food and drinks, not device time or services. */
export function isCafeCategoryKind(kind: string | null | undefined): boolean {
  return !kind || kind === 'cafe' || kind === 'snack'
}

/** Device-time products are named like «طاولة VIP (ساعة)»; they are not stock. */
export function isCafeProductName(name: string): boolean {
  return !/(ساعة|ساعات)|\(\s*hours?\s*\)/i.test(name)
}

export function isCafeStockProduct(product: { name: string; category_kind?: string | null }): boolean {
  return isCafeCategoryKind(product.category_kind) && isCafeProductName(product.name)
}

export async function loadStockProduct(db: D1Database, id: string): Promise<ProductStockRow | null> {
  return db
    .prepare(
      `SELECT p.id, p.name, p.deleted_at, p.category_id, p.price_minor, p.available, p.cost_minor,
              p.track_stock, p.stock_qty, p.avg_cost_micros, p.last_cost_micros, p.low_stock_level,
              c.kind AS category_kind
         FROM products p
         LEFT JOIN product_categories c ON c.id = p.category_id
        WHERE p.id = ?`,
    )
    .bind(id)
    .first<ProductStockRow>()
}

type MovementInput = {
  id: string
  productId: string
  kind:
    | 'purchase'
    | 'purchase_void'
    | 'sale'
    | 'void'
    | 'cancel'
    | 'delete_receipt'
    | 'restore'
    | 'adjustment'
  qtyDelta: number
  unitCostMicros: number
  valueDeltaMinor: number
  qtyAfter: number
  stockBefore: number
  avgBeforeMicros: number
  avgAfterMicros: number
  refType: string | null
  refId: string | null
  note: string | null
  actorId: string
  at: string
}

function movementInsert(db: D1Database, m: MovementInput): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO inventory_movements
         (id, product_id, kind, qty_delta, unit_cost_micros, value_delta_minor, qty_after,
          stock_qty_before, avg_cost_before_micros, avg_cost_after_micros, ref_type, ref_id,
          note, actor_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      m.id,
      m.productId,
      m.kind,
      m.qtyDelta,
      m.unitCostMicros,
      m.valueDeltaMinor,
      m.qtyAfter,
      m.stockBefore,
      m.avgBeforeMicros,
      m.avgAfterMicros,
      m.refType,
      m.refId,
      m.note,
      m.actorId,
      m.at,
    )
}

export type StockTake =
  | { ok: false; code: 'product' | 'out_of_stock'; available?: number }
  | {
      ok: true
      stockTaken: boolean
      unitCostMicros: number
      cogsMinor: number
      statement: D1PreparedStatement | null
      compensate: (() => Promise<void>) | null
    }

/**
 * Take stock for one sold order line. For a tracked product the conditional
 * UPDATE is itself atomic (`stock_qty >= qty`), so two concurrent sales can
 * never both take the last unit: the second waits and then sees 0 changes.
 * The movement row and the order line then commit together in the caller's
 * batch; `compensate` puts the stock back if that batch fails.
 */
export async function takeStockForSale(
  db: D1Database,
  args: {
    productId: string
    qty: number
    refType: string
    refId: string
    actorId: string
    at?: string
  },
): Promise<StockTake> {
  const product = await loadStockProduct(db, args.productId)
  if (!product) return { ok: false, code: 'product' }
  const at = args.at ?? nowIso()
  if (!Number(product.track_stock)) {
    const unitCost = Math.round(Number(product.cost_minor ?? 0)) * COST_SCALE
    return {
      ok: true,
      stockTaken: false,
      unitCostMicros: unitCost,
      cogsMinor: microsToMinor(args.qty, unitCost),
      statement: null,
      compensate: null,
    }
  }
  const updated = await db
    .prepare(
      `UPDATE products SET stock_qty = stock_qty - ?, updated_at = ?
        WHERE id = ? AND track_stock = 1 AND stock_qty >= ?`,
    )
    .bind(args.qty, at, product.id, args.qty)
    .run()
  if (!updated.meta.changes) {
    const fresh = await loadStockProduct(db, product.id)
    return { ok: false, code: 'out_of_stock', available: Number(fresh?.stock_qty ?? 0) }
  }
  const fresh = await loadStockProduct(db, product.id)
  const after = Number(fresh?.stock_qty ?? 0)
  const before = after + args.qty
  const unitCost = Number(fresh?.avg_cost_micros ?? product.avg_cost_micros ?? 0)
  const cogs = microsToMinor(args.qty, unitCost)
  const movementId = crypto.randomUUID()
  const statement = movementInsert(db, {
    id: movementId,
    productId: product.id,
    kind: 'sale',
    qtyDelta: -args.qty,
    unitCostMicros: unitCost,
    valueDeltaMinor: -cogs,
    qtyAfter: after,
    stockBefore: before,
    avgBeforeMicros: unitCost,
    avgAfterMicros: unitCost,
    refType: args.refType,
    refId: args.refId,
    note: null,
    actorId: args.actorId,
    at,
  })
  const compensate = async () => {
    await db
      .prepare('UPDATE products SET stock_qty = stock_qty + ?, updated_at = ? WHERE id = ?')
      .bind(args.qty, nowIso(), product.id)
      .run()
  }
  return { ok: true, stockTaken: true, unitCostMicros: unitCost, cogsMinor: cogs, statement, compensate }
}

export type ReturnArgs = {
  productId: string
  qty: number
  unitCostMicros: number
  kind: 'void' | 'cancel' | 'delete_receipt' | 'restore'
  refType: string
  refId: string
  actorId: string
  note?: string | null
  at?: string
}

/**
 * Put sold stock back (a voided line, a cancelled order or session, or an
 * erased receipt). The unique movement index makes a second return of the same
 * source row a no-op, so a retried request cannot inflate stock.
 */
export async function returnToStock(
  db: D1Database,
  args: ReturnArgs,
): Promise<{ ok: boolean; skipped?: boolean }> {
  if (args.qty <= 0) return { ok: true, skipped: true }
  const at = args.at ?? nowIso()
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const product = await loadStockProduct(db, args.productId)
    if (!product) return { ok: false }
    if (!Number(product.track_stock)) return { ok: true, skipped: true }
    const existing = await db
      .prepare(
        `SELECT 1 AS n FROM inventory_movements
          WHERE kind = ? AND ref_type = ? AND ref_id = ? AND product_id = ?`,
      )
      .bind(args.kind, args.refType, args.refId, product.id)
      .first()
    if (existing) return { ok: true, skipped: true }
    const oldQty = Number(product.stock_qty)
    const oldAvg = Number(product.avg_cost_micros)
    const newQty = oldQty + args.qty
    const newAvg = weightedAverageMicros(oldQty, oldAvg, args.qty, args.unitCostMicros)
    const value = microsToMinor(args.qty, args.unitCostMicros)
    const movementId = crypto.randomUUID()
    try {
      const results = await db.batch([
        movementInsert(db, {
          id: movementId,
          productId: product.id,
          kind: args.kind,
          qtyDelta: args.qty,
          unitCostMicros: args.unitCostMicros,
          valueDeltaMinor: value,
          qtyAfter: newQty,
          stockBefore: oldQty,
          avgBeforeMicros: oldAvg,
          avgAfterMicros: newAvg,
          refType: args.refType,
          refId: args.refId,
          note: args.note ?? null,
          actorId: args.actorId,
          at,
        }),
        db
          .prepare(
            `UPDATE products SET stock_qty = ?, avg_cost_micros = ?, updated_at = ?
              WHERE id = ? AND stock_qty = ? AND avg_cost_micros = ?`,
          )
          .bind(newQty, newAvg, at, product.id, oldQty, oldAvg),
      ])
      if (results[1]?.meta.changes === 1) return { ok: true }
      // The stock moved between the read and the write: remove the movement
      // row that committed beside it and try again from the fresh stock.
      await db.prepare('DELETE FROM inventory_movements WHERE id = ?').bind(movementId).run()
    } catch (error) {
      if (/unique|duplicate/i.test(String(error))) return { ok: true, skipped: true }
      console.error('stock return failed', error)
      return { ok: false }
    }
  }
  return { ok: false }
}

/** Put back the stock of one order line, when the line actually took stock. */
export async function returnStockForOrderItem(
  db: D1Database,
  item: {
    id: string
    product_id: string | null
    qty: number
    unit_cost_micros: number
    stock_taken: number
  },
  kind: 'void' | 'cancel',
  actorId: string,
  note?: string | null,
  at?: string,
): Promise<{ ok: boolean }> {
  if (!item.product_id || !Number(item.stock_taken)) return { ok: true }
  return returnToStock(db, {
    productId: item.product_id,
    qty: Number(item.qty),
    unitCostMicros: Number(item.unit_cost_micros ?? 0),
    kind,
    refType: 'order_item',
    refId: item.id,
    actorId,
    note: note ?? null,
    at,
  })
}

type PurchaseRow = {
  id: string
  product_id: string
  product_name: string | null
  supplier: string | null
  package_price_minor: number
  units_per_package: number
  packages: number
  total_units: number
  total_cost_minor: number
  unit_cost_micros: number
  purchase_date: string
  expiration_date: string | null
  notes: string | null
  external_ref: string | null
  created_by: string
  created_by_name: string | null
  created_at: string
  voided_at: string | null
  voided_by: string | null
  void_reason: string | null
}

const purchaseView = (row: PurchaseRow) => ({
  id: row.id,
  productId: row.product_id,
  productName: row.product_name ?? '',
  supplier: row.supplier,
  packagePriceMinor: row.package_price_minor,
  unitsPerPackage: row.units_per_package,
  packages: row.packages,
  totalUnits: row.total_units,
  totalCostMinor: row.total_cost_minor,
  unitCostMicros: row.unit_cost_micros,
  purchaseDate: row.purchase_date,
  expirationDate: row.expiration_date,
  notes: row.notes,
  createdBy: row.created_by_name ?? '',
  createdAt: row.created_at,
  voidedAt: row.voided_at,
  voidedBy: row.voided_by,
  voidReason: row.void_reason,
})

const PURCHASE_SELECT = `SELECT ip.id, ip.product_id, p.name AS product_name, ip.supplier,
       ip.package_price_minor, ip.units_per_package, ip.packages, ip.total_units,
       ip.total_cost_minor, ip.unit_cost_micros, ip.purchase_date, ip.expiration_date,
       ip.notes, ip.external_ref, ip.created_by, s.full_name AS created_by_name,
       ip.created_at, ip.voided_at, ip.voided_by, ip.void_reason
  FROM inventory_purchases ip
  LEFT JOIN products p ON p.id = ip.product_id
  LEFT JOIN staff s ON s.id = ip.created_by`

/** Every non-voided purchase, newest first, for history and analytics. */
export async function listPurchases(
  db: D1Database,
  filters: { productId?: string; from?: string; to?: string; includeVoided?: boolean; limit?: number } = {},
): Promise<ReturnType<typeof purchaseView>[]> {
  const where: string[] = []
  const binds: unknown[] = []
  if (!filters.includeVoided) where.push('ip.voided_at IS NULL')
  if (filters.productId) {
    where.push('ip.product_id = ?')
    binds.push(filters.productId)
  }
  if (filters.from) {
    where.push('ip.purchase_date >= ?')
    binds.push(filters.from)
  }
  if (filters.to) {
    where.push('ip.purchase_date <= ?')
    binds.push(filters.to)
  }
  const limit = Math.min(Math.max(1, filters.limit ?? 500), 2000)
  const rows = await db
    .prepare(
      `${PURCHASE_SELECT}
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY ip.purchase_date DESC, ip.created_at DESC
       LIMIT ${limit}`,
    )
    .bind(...binds)
    .all<PurchaseRow>()
  return (rows.results ?? []).map(purchaseView)
}

async function purchaseById(db: D1Database, id: string): Promise<PurchaseRow | null> {
  return db.prepare(`${PURCHASE_SELECT} WHERE ip.id = ?`).bind(id).first<PurchaseRow>()
}

type MovementRow = {
  id: string
  product_id: string
  product_name: string | null
  kind: string
  qty_delta: number
  unit_cost_micros: number
  value_delta_minor: number
  qty_after: number
  stock_qty_before: number
  avg_cost_before_micros: number
  avg_cost_after_micros: number
  ref_type: string | null
  ref_id: string | null
  note: string | null
  actor_name: string | null
  created_at: string
}

export type InventoryItemView = {
  id: string
  name: string
  sku: string | null
  categoryId: string | null
  category: string
  categoryKind: string
  priceMinor: number
  available: boolean
  costMinor: number | null
  trackStock: boolean
  stockQty: number
  avgCostMicros: number
  lastCostMicros: number
  unitCostMicros: number
  unitCostMinor: number
  inventoryValueMinor: number
  lowStockLevel: number
  profitPerUnitMinor: number
  marginBp: number | null
  soldQty: number
  salesRevenueMinor: number
  cogsMinor: number
  profitMinor: number
  purchasesCount: number
  lastPurchaseDate: string | null
  latestCostMicros: number | null
  previousCostMicros: number | null
  costChangeBp: number | null
  costIncreased: boolean
}

/**
 * Every product with its current stock, weighted cost and performance for a
 * range. Products are never filtered out: an item with no sales still shows
 * its stock value and its margin.
 */
export async function loadInventoryItems(
  db: D1Database,
  range: { startIso: string; endIso: string },
): Promise<InventoryItemView[]> {
  const [productsResult, salesResult, purchasesResult] = await Promise.all([
    db
      .prepare(
        `SELECT p.id, p.name, p.sku, p.category_id, c.name AS category, c.kind AS category_kind,
                p.price_minor, p.cost_minor, p.available, p.track_stock, p.stock_qty,
                p.avg_cost_micros, p.last_cost_micros, p.low_stock_level
           FROM products p
           LEFT JOIN product_categories c ON c.id = p.category_id
          WHERE p.deleted_at IS NULL
          ORDER BY p.sort_order, p.name COLLATE NOCASE`,
      )
      .all<{
        id: string
        name: string
        sku: string | null
        category_id: string | null
        category: string | null
        category_kind: string | null
        price_minor: number
        cost_minor: number | null
        available: number
        track_stock: number
        stock_qty: number
        avg_cost_micros: number
        last_cost_micros: number
        low_stock_level: number
      }>(),
    db
      .prepare(
        `SELECT oi.product_id,
                COALESCE(SUM(oi.qty), 0) AS qty,
                COALESCE(SUM(oi.line_total_minor), 0) AS revenue,
                COALESCE(SUM(oi.cogs_minor), 0) AS cogs
           FROM order_items oi
           JOIN orders o ON o.id = oi.order_id
           JOIN receipts r
             ON (r.order_id = o.id OR (r.session_id IS NOT NULL AND r.session_id = o.session_id))
          WHERE oi.status = 'active' AND o.status = 'settled'
            AND r.voided_at IS NULL AND r.kind IN ('session','order')
            AND r.issued_at >= ? AND r.issued_at < ?
            AND oi.product_id IS NOT NULL
          GROUP BY oi.product_id`,
      )
      .bind(range.startIso, range.endIso)
      .all<{ product_id: string; qty: number; revenue: number; cogs: number }>(),
    db
      .prepare(
        `SELECT product_id, unit_cost_micros, purchase_date, created_at
           FROM inventory_purchases
          WHERE voided_at IS NULL
          ORDER BY product_id, created_at DESC, purchase_date DESC`,
      )
      .all<{
        product_id: string
        unit_cost_micros: number
        purchase_date: string
        created_at: string
      }>(),
  ])

  const salesByProduct = new Map(
    (salesResult.results ?? []).map((row) => [
      row.product_id,
      { qty: Number(row.qty), revenue: Number(row.revenue), cogs: Number(row.cogs) },
    ]),
  )
  const costHistory = new Map<string, { latest: number; previous: number; count: number; lastDate: string }>()
  for (const row of purchasesResult.results ?? []) {
    const entry = costHistory.get(row.product_id)
    if (!entry) {
      costHistory.set(row.product_id, {
        latest: Number(row.unit_cost_micros),
        previous: 0,
        count: 1,
        lastDate: row.purchase_date,
      })
    } else {
      entry.count += 1
      if (entry.count === 2) entry.previous = Number(row.unit_cost_micros)
    }
  }

  return (productsResult.results ?? [])
    .filter((product) => isCafeStockProduct({ name: product.name, category_kind: product.category_kind }))
    .map((product) => {
    const tracked = Boolean(product.track_stock)
    const avgCost = Number(product.avg_cost_micros ?? 0)
    const legacyCost = Math.round(Number(product.cost_minor ?? 0)) * COST_SCALE
    const unitCost = tracked ? avgCost : legacyCost
    const stockQty = tracked ? Number(product.stock_qty) : 0
    const sales = salesByProduct.get(product.id) ?? { qty: 0, revenue: 0, cogs: 0 }
    const history = costHistory.get(product.id)
    const latestCost = history ? history.latest : tracked ? Number(product.last_cost_micros ?? 0) : null
    const previousCost = history && history.count >= 2 ? history.previous : null
    const costShift =
      latestCost !== null && previousCost !== null && previousCost > 0
        ? changeBp(latestCost, previousCost)
        : null
    return {
      id: product.id,
      name: product.name,
      sku: product.sku,
      categoryId: product.category_id,
      category: product.category ?? '',
      categoryKind: product.category_kind ?? '',
      priceMinor: Number(product.price_minor),
      available: Boolean(product.available),
      costMinor: product.cost_minor === null ? null : Number(product.cost_minor),
      trackStock: tracked,
      stockQty,
      avgCostMicros: avgCost,
      lastCostMicros: Number(product.last_cost_micros ?? 0),
      unitCostMicros: unitCost,
      unitCostMinor: microsToMinor(1, unitCost),
      inventoryValueMinor: tracked ? inventoryValueMinor(stockQty, avgCost) : 0,
      lowStockLevel: Number(product.low_stock_level ?? 0),
      profitPerUnitMinor: profitPerUnitMinor(Number(product.price_minor), unitCost),
      marginBp: marginBp(Number(product.price_minor), unitCost),
      soldQty: sales.qty,
      salesRevenueMinor: sales.revenue,
      cogsMinor: sales.cogs,
      profitMinor: sales.revenue - sales.cogs,
      purchasesCount: history?.count ?? 0,
      lastPurchaseDate: history?.lastDate ?? null,
      latestCostMicros: latestCost,
      previousCostMicros: previousCost,
      costChangeBp: costShift,
      costIncreased: Boolean(costShift !== null && costShift > 0),
    }
  })
}

export function registerInventory(app: Hono<AppContext>) {
  app.get('/api/finance/inventory', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can read inventory.')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const fromRaw = c.req.query('from')
    const toRaw = c.req.query('to')
    let bounds: { from: string; to: string }
    if (c.req.query('preset')) {
      const resolved = resolveFinanceRange(settings, c.req.query('preset'), fromRaw, toRaw)
      if (!resolved.ok) return fail(c, 400, 'range', resolved.message)
      bounds = { from: resolved.range.from, to: resolved.range.to }
    } else {
      const plain = resolveDateBounds(settings, fromRaw, toRaw, 30)
      if (!plain.ok) return fail(c, 400, 'range', plain.message)
      bounds = { from: plain.from, to: plain.to }
    }
    // The same business-day instants the finance module uses.
    const start = dayStart(settings, bounds.from).toISOString()
    const end = new Date(dayStart(settings, bounds.to).getTime() + 86_400_000).toISOString()
    const [items, purchases, movements, categories] = await Promise.all([
      loadInventoryItems(c.env.DB, { startIso: start, endIso: end }),
      listPurchases(c.env.DB, { includeVoided: true, limit: 300 }),
      c.env.DB.prepare(
        `SELECT m.id, m.product_id, p.name AS product_name, m.kind, m.qty_delta,
                m.unit_cost_micros, m.value_delta_minor, m.qty_after, m.stock_qty_before,
                m.avg_cost_before_micros, m.avg_cost_after_micros, m.ref_type, m.ref_id,
                m.note, s.full_name AS actor_name, m.created_at
           FROM inventory_movements m
           LEFT JOIN products p ON p.id = m.product_id
           LEFT JOIN staff s ON s.id = m.actor_id
          WHERE m.created_at >= ? AND m.created_at < ?
          ORDER BY m.created_at DESC
          LIMIT 200`,
      )
        .bind(start, end)
        .all<MovementRow>(),
      c.env.DB.prepare(
        `SELECT id, name, kind FROM product_categories
          WHERE active = 1
          ORDER BY sort_order, name COLLATE NOCASE`,
      ).all<{ id: string; name: string; kind: string }>(),
    ])
    const tracked = items.filter((item) => item.trackStock)
    return c.json({
      range: { from: bounds.from, to: bounds.to },
      today: new Intl.DateTimeFormat('en-CA', {
        timeZone: settings.timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date()),
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
      items,
      categories: (categories.results ?? []).map((row) => ({ id: row.id, name: row.name, kind: row.kind })),
      purchases,
      movements: (movements.results ?? []).map((row) => ({
        id: row.id,
        productId: row.product_id,
        productName: row.product_name ?? '',
        kind: row.kind,
        qtyDelta: Number(row.qty_delta),
        unitCostMicros: Number(row.unit_cost_micros),
        valueDeltaMinor: Number(row.value_delta_minor),
        qtyAfter: Number(row.qty_after),
        stockBefore: Number(row.stock_qty_before),
        avgBeforeMicros: Number(row.avg_cost_before_micros),
        avgAfterMicros: Number(row.avg_cost_after_micros),
        refType: row.ref_type,
        refId: row.ref_id,
        note: row.note,
        actorName: row.actor_name,
        createdAt: row.created_at,
      })),
      summary: {
        totalItems: items.length,
        trackedItems: tracked.length,
        totalStockUnits: tracked.reduce((sum, item) => sum + item.stockQty, 0),
        inventoryValueMinor: tracked.reduce((sum, item) => sum + item.inventoryValueMinor, 0),
        lowStockCount: tracked.filter((item) => item.stockQty > 0 && item.stockQty <= item.lowStockLevel).length,
        outOfStockCount: tracked.filter((item) => item.stockQty <= 0).length,
      },
    })
  })

  app.get('/api/finance/inventory/purchases', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can read purchases.')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const productId = (c.req.query('productId') ?? '').trim() || undefined
    const from = (c.req.query('from') ?? '').trim() || undefined
    const to = (c.req.query('to') ?? '').trim() || undefined
    if ((from && !isDate(from)) || (to && !isDate(to)))
      return fail(c, 400, 'date', 'Use YYYY-MM-DD dates.')
    const purchases = await listPurchases(c.env.DB, {
      productId,
      from,
      to,
      includeVoided: c.req.query('voided') === '1',
      limit: 1000,
    })
    const totalCostMinor = purchases
      .filter((purchase) => !purchase.voidedAt)
      .reduce((sum, purchase) => sum + purchase.totalCostMinor, 0)
    return c.json({
      purchases,
      totals: { count: purchases.filter((purchase) => !purchase.voidedAt).length, totalCostMinor },
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
    })
  })

  app.post('/api/finance/inventory/purchases', async (c) => {
    const staff = c.get('staff')
    if (!canManage(staff)) return fail(c, 403, 'role', 'Only an admin can record purchases.')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const body = await c.req.json().catch(() => null)
    if (!body) return fail(c, 400, 'body', 'Send the purchase details.')

    const productId = typeof body.productId === 'string' ? body.productId : ''
    const packagePriceMinor = Number(body.packagePriceMinor)
    const unitsPerPackage = Number(body.unitsPerPackage)
    const packages = Number(body.packages)
    const supplier =
      typeof body.supplier === 'string' && body.supplier.trim()
        ? body.supplier.trim().slice(0, 120)
        : null
    const purchaseDate = typeof body.purchaseDate === 'string' ? body.purchaseDate.trim() : ''
    const expirationDate =
      typeof body.expirationDate === 'string' && body.expirationDate.trim()
        ? body.expirationDate.trim()
        : null
    const notes =
      typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim().slice(0, 500) : null
    const externalRef =
      typeof body.externalRef === 'string' && body.externalRef.trim()
        ? body.externalRef.trim().slice(0, 64)
        : null

    if (!productId) return fail(c, 400, 'product', 'Pick the item.')
    if (
      !Number.isInteger(packagePriceMinor) ||
      packagePriceMinor < 0 ||
      packagePriceMinor > MAX_PRICE_MINOR
    )
      return fail(c, 400, 'price', 'Enter a valid package price.')
    if (
      !Number.isInteger(unitsPerPackage) ||
      unitsPerPackage < 1 ||
      unitsPerPackage > MAX_UNITS_PER_PACKAGE
    )
      return fail(c, 400, 'units_per_package', 'Units per package must be a whole number from 1.')
    if (!Number.isInteger(packages) || packages < 1 || packages > MAX_PACKAGES)
      return fail(c, 400, 'packages', 'Packages must be a whole number from 1.')
    if (unitsPerPackage * packages > MAX_TOTAL_UNITS)
      return fail(c, 400, 'packages', 'The total units are too large.')
    if (!isDate(purchaseDate)) return fail(c, 400, 'date', 'Use YYYY-MM-DD for the purchase date.')
    if (expirationDate && !isDate(expirationDate))
      return fail(c, 400, 'date', 'Use YYYY-MM-DD for the expiration date.')
    if (expirationDate && expirationDate < purchaseDate)
      return fail(c, 400, 'date', 'The expiration date cannot be before the purchase date.')

    // A retried submit carries the same reference: answer with the purchase
    // already recorded instead of buying the stock twice.
    if (externalRef) {
      const existingRef = await c.env.DB.prepare(
        'SELECT id FROM inventory_purchases WHERE external_ref = ?',
      )
        .bind(externalRef)
        .first<{ id: string }>()
      if (existingRef) {
        const existing = await purchaseById(c.env.DB, existingRef.id)
        return c.json({ purchase: existing ? purchaseView(existing) : null, duplicate: true }, 200)
      }
    }

    const product = await loadStockProduct(c.env.DB, productId)
    if (!product || product.deleted_at) return fail(c, 404, 'product', 'Menu item not found.')
    if (!isCafeStockProduct(product))
      return fail(c, 400, 'cafe_item', 'Pick a café item, not a device or service.')

    const unitCost = unitCostMicros(packagePriceMinor, unitsPerPackage)
    const totalUnits = unitsPerPackage * packages
    const totalCostMinor = packagePriceMinor * packages
    const purchaseId = crypto.randomUUID()
    const now = nowIso()

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const current = await loadStockProduct(c.env.DB, productId)
      if (!current) return fail(c, 404, 'product', 'Menu item not found.')
      const oldQty = Number(current.track_stock) ? Number(current.stock_qty) : 0
      const oldAvg = Number(current.track_stock) ? Number(current.avg_cost_micros) : 0
      const newQty = oldQty + totalUnits
      const newAvg = weightedAverageMicros(oldQty, oldAvg, totalUnits, unitCost)
      const movementId = crypto.randomUUID()
      let results: D1Result[]
      try {
        results = await c.env.DB.batch([
          c.env.DB.prepare(
            `UPDATE products
                SET track_stock = 1, stock_qty = ?, avg_cost_micros = ?, last_cost_micros = ?,
                    updated_at = ?
              WHERE id = ? AND track_stock = ? AND stock_qty = ? AND avg_cost_micros = ?`,
          ).bind(newQty, newAvg, unitCost, now, productId, current.track_stock, current.stock_qty, current.avg_cost_micros),
          c.env.DB.prepare(
            `INSERT INTO inventory_purchases
               (id, product_id, supplier, package_price_minor, units_per_package, packages,
                total_units, total_cost_minor, unit_cost_micros, purchase_date, expiration_date,
                notes, external_ref, created_by, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).bind(
            purchaseId,
            productId,
            supplier,
            packagePriceMinor,
            unitsPerPackage,
            packages,
            totalUnits,
            totalCostMinor,
            unitCost,
            purchaseDate,
            expirationDate,
            notes,
            externalRef,
            staff.id,
            now,
          ),
          movementInsert(c.env.DB, {
            id: movementId,
            productId,
            kind: 'purchase',
            qtyDelta: totalUnits,
            unitCostMicros: unitCost,
            valueDeltaMinor: totalCostMinor,
            qtyAfter: newQty,
            stockBefore: oldQty,
            avgBeforeMicros: oldAvg,
            avgAfterMicros: newAvg,
            refType: 'purchase',
            refId: purchaseId,
            note: supplier ? `مورد: ${supplier}` : null,
            actorId: staff.id,
            at: now,
          }),
        ])
      } catch (error) {
        if (/unique|duplicate/i.test(String(error))) {
          if (externalRef) {
            const existingRef = await c.env.DB.prepare(
              'SELECT id FROM inventory_purchases WHERE external_ref = ?',
            )
              .bind(externalRef)
              .first<{ id: string }>()
            if (existingRef) {
              const existing = await purchaseById(c.env.DB, existingRef.id)
              return c.json({ purchase: existing ? purchaseView(existing) : null, duplicate: true }, 200)
            }
          }
          console.error('purchase insert failed', error)
          return fail(c, 409, 'purchase', 'Could not save the purchase. Please retry.')
        }
        console.error('purchase failed', error)
        return fail(c, 409, 'purchase', 'Could not save the purchase. Please retry.')
      }
      if (results[0]?.meta.changes === 1) {
        const saved = await purchaseById(c.env.DB, purchaseId)
        await audit(c, 'inventory.purchase', 'inventory_purchases', purchaseId, null, {
          productId,
          productName: product.name,
          supplier,
          packagePriceMinor,
          unitsPerPackage,
          packages,
          totalUnits,
          totalCostMinor,
          unitCostMicros: unitCost,
          purchaseDate,
          expirationDate,
          stockBefore: oldQty,
          stockAfter: newQty,
          weightedCostBeforeMicros: oldAvg,
          weightedCostAfterMicros: newAvg,
        })
        return c.json(
          {
            purchase: saved ? purchaseView(saved) : null,
            product: {
              id: productId,
              stockQty: newQty,
              avgCostMicros: newAvg,
              lastCostMicros: unitCost,
              trackStock: true,
            },
          },
          201,
        )
      }
      // Stock changed under the read: take the two rows back out and retry.
      await c.env.DB.batch([
        c.env.DB.prepare('DELETE FROM inventory_movements WHERE id = ?').bind(movementId),
        c.env.DB.prepare('DELETE FROM inventory_purchases WHERE id = ?').bind(purchaseId),
      ])
    }
    return fail(c, 409, 'purchase', 'Stock changed while saving. Please retry.')
  })

  // Editing a purchase recalculates the item's stock and weighted cost: the
  // old purchase is taken out of the balance first, then the new values are
  // added back, so later sales and other purchases stay counted.
  app.patch('/api/finance/inventory/purchases/:id', async (c) => {
    const staff = c.get('staff')
    if (!canManage(staff)) return fail(c, 403, 'role', 'Only an admin can edit purchases.')
    const id = c.req.param('id')
    const purchase = await purchaseById(c.env.DB, id)
    if (!purchase) return fail(c, 404, 'purchase', 'Purchase not found.')
    if (purchase.voided_at) return fail(c, 409, 'purchase_void', 'This purchase is already void.')
    const body = await c.req.json().catch(() => null)
    if (!body) return fail(c, 400, 'body', 'Send the purchase details.')

    const packagePriceMinor = Number(body.packagePriceMinor)
    const unitsPerPackage = Number(body.unitsPerPackage)
    const packages = Number(body.packages)
    const supplier =
      typeof body.supplier === 'string' && body.supplier.trim()
        ? body.supplier.trim().slice(0, 120)
        : null
    const purchaseDate = typeof body.purchaseDate === 'string' ? body.purchaseDate.trim() : ''
    const expirationDate =
      typeof body.expirationDate === 'string' && body.expirationDate.trim()
        ? body.expirationDate.trim()
        : null
    const notes =
      typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim().slice(0, 500) : null

    if (
      !Number.isInteger(packagePriceMinor) ||
      packagePriceMinor < 0 ||
      packagePriceMinor > MAX_PRICE_MINOR
    )
      return fail(c, 400, 'price', 'Enter a valid price.')
    if (
      !Number.isInteger(unitsPerPackage) ||
      unitsPerPackage < 1 ||
      unitsPerPackage > MAX_UNITS_PER_PACKAGE
    )
      return fail(c, 400, 'units_per_package', 'Units per package must be a whole number from 1.')
    if (!Number.isInteger(packages) || packages < 1 || packages > MAX_PACKAGES)
      return fail(c, 400, 'packages', 'Packages must be a whole number from 1.')
    if (unitsPerPackage * packages > MAX_TOTAL_UNITS)
      return fail(c, 400, 'packages', 'The total units are too large.')
    if (!isDate(purchaseDate)) return fail(c, 400, 'date', 'Use YYYY-MM-DD for the purchase date.')
    if (expirationDate && !isDate(expirationDate))
      return fail(c, 400, 'date', 'Use YYYY-MM-DD for the expiration date.')
    if (expirationDate && expirationDate < purchaseDate)
      return fail(c, 400, 'date', 'The expiration date cannot be before the purchase date.')

    const product = await loadStockProduct(c.env.DB, purchase.product_id)
    if (!product || product.deleted_at) return fail(c, 404, 'product', 'Menu item not found.')
    if (!isCafeStockProduct(product))
      return fail(c, 400, 'cafe_item', 'Pick a café item, not a device or service.')

    const newUnitCost = unitCostMicros(packagePriceMinor, unitsPerPackage)
    const newUnits = unitsPerPackage * packages
    const newTotalCost = packagePriceMinor * packages
    const now = nowIso()

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const current = await loadStockProduct(c.env.DB, purchase.product_id)
      if (!current) return fail(c, 404, 'product', 'Menu item not found.')
      if (!Number(current.track_stock))
        return fail(c, 409, 'purchase_edit', 'This item is not tracked in stock.')
      const oldQty = Number(current.stock_qty)
      const oldAvg = Number(current.avg_cost_micros)
      if (oldQty < purchase.total_units)
        return fail(
          c,
          409,
          'purchase_used',
          'Some units of this purchase were already sold or adjusted. Use a stock adjustment instead.',
        )
      const baseQty = oldQty - purchase.total_units
      const baseAvg =
        baseQty > 0
          ? removedAverageMicros(oldQty, oldAvg, purchase.total_units, purchase.unit_cost_micros)
          : 0
      const newQty = baseQty + newUnits
      const newAvg = weightedAverageMicros(baseQty, baseAvg, newUnits, newUnitCost)
      const results = await c.env.DB.batch([
        c.env.DB.prepare(
          `UPDATE products
              SET stock_qty = ?, avg_cost_micros = ?, last_cost_micros = ?, updated_at = ?
            WHERE id = ? AND stock_qty = ? AND avg_cost_micros = ?`,
        ).bind(newQty, newAvg, newUnitCost, now, current.id, oldQty, oldAvg),
        c.env.DB.prepare(
          `UPDATE inventory_purchases
              SET supplier = ?, package_price_minor = ?, units_per_package = ?, packages = ?,
                  total_units = ?, total_cost_minor = ?, unit_cost_micros = ?, purchase_date = ?,
                  expiration_date = ?, notes = ?
            WHERE id = ? AND voided_at IS NULL`,
        ).bind(
          supplier,
          packagePriceMinor,
          unitsPerPackage,
          packages,
          newUnits,
          newTotalCost,
          newUnitCost,
          purchaseDate,
          expirationDate,
          notes,
          id,
        ),
        c.env.DB.prepare(
          `UPDATE inventory_movements
              SET qty_delta = ?, unit_cost_micros = ?, value_delta_minor = ?, qty_after = ?,
                  stock_qty_before = ?, avg_cost_before_micros = ?, avg_cost_after_micros = ?, note = ?
            WHERE kind = 'purchase' AND ref_type = 'purchase' AND ref_id = ?`,
        ).bind(
          newUnits,
          newUnitCost,
          newTotalCost,
          newQty,
          baseQty,
          baseAvg,
          newAvg,
          supplier ? `مورد: ${supplier}` : null,
          id,
        ),
      ])
      if (results[0]?.meta.changes === 1) {
        const updated = await purchaseById(c.env.DB, id)
        await audit(
          c,
          'inventory.purchase_update',
          'inventory_purchases',
          id,
          { purchase: purchaseView(purchase), stockQty: oldQty, avgCostMicros: oldAvg },
          {
            purchase: updated ? purchaseView(updated) : null,
            stockQty: newQty,
            avgCostMicros: newAvg,
            productName: product.name,
          },
        )
        return c.json({ purchase: updated ? purchaseView(updated) : null })
      }
    }
    return fail(c, 409, 'purchase', 'Stock changed while editing. Please retry.')
  })

  app.delete('/api/finance/inventory/purchases/:id', async (c) => {
    const staff = c.get('staff')
    if (staff.role !== 'superadmin')
      return fail(c, 403, 'role', 'Only the owner can void a purchase.')
    const id = c.req.param('id')
    const body = await c.req.json().catch(() => null)
    const reason =
      typeof body?.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 200)
        : null
    const purchase = await purchaseById(c.env.DB, id)
    if (!purchase) return fail(c, 404, 'purchase', 'Purchase not found.')
    if (purchase.voided_at) return fail(c, 409, 'purchase_void', 'This purchase is already void.')
    const product = await loadStockProduct(c.env.DB, purchase.product_id)
    if (!product) return fail(c, 404, 'product', 'Menu item not found.')
    if (!Number(product.track_stock) || Number(product.stock_qty) < purchase.total_units)
      return fail(
        c,
        409,
        'purchase_used',
        'Some units of this purchase were already sold or adjusted. Use a stock adjustment instead.',
      )
    const now = nowIso()
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const current = await loadStockProduct(c.env.DB, purchase.product_id)
      if (!current) return fail(c, 404, 'product', 'Menu item not found.')
      const oldQty = Number(current.stock_qty)
      const oldAvg = Number(current.avg_cost_micros)
      if (oldQty < purchase.total_units)
        return fail(
          c,
          409,
          'purchase_used',
          'Some units of this purchase were already sold or adjusted. Use a stock adjustment instead.',
        )
      const newQty = oldQty - purchase.total_units
      const newAvg =
        newQty > 0
          ? removedAverageMicros(oldQty, oldAvg, purchase.total_units, purchase.unit_cost_micros)
          : 0
      const movementId = crypto.randomUUID()
      const results = await c.env.DB.batch([
        c.env.DB.prepare(
          `UPDATE products SET stock_qty = ?, avg_cost_micros = ?, updated_at = ?
            WHERE id = ? AND stock_qty = ? AND avg_cost_micros = ?`,
        ).bind(newQty, newAvg, now, current.id, oldQty, oldAvg),
        c.env.DB.prepare(
          `UPDATE inventory_purchases SET voided_at = ?, voided_by = ?, void_reason = ?
            WHERE id = ? AND voided_at IS NULL`,
        ).bind(now, staff.id, reason, id),
        movementInsert(c.env.DB, {
          id: movementId,
          productId: current.id,
          kind: 'purchase_void',
          qtyDelta: -purchase.total_units,
          unitCostMicros: purchase.unit_cost_micros,
          valueDeltaMinor: -purchase.total_cost_minor,
          qtyAfter: newQty,
          stockBefore: oldQty,
          avgBeforeMicros: oldAvg,
          avgAfterMicros: newAvg,
          refType: 'purchase',
          refId: id,
          note: reason,
          actorId: staff.id,
          at: now,
        }),
      ])
      if (results[0]?.meta.changes === 1) {
        await audit(
          c,
          'inventory.purchase_void',
          'inventory_purchases',
          id,
          { purchase: purchaseView(purchase), stockQty: oldQty, avgCostMicros: oldAvg },
          {
            voidReason: reason,
            stockQty: newQty,
            avgCostMicros: newAvg,
            productName: product.name,
          },
        )
        return c.json({ voided: true, product: { id: current.id, stockQty: newQty, avgCostMicros: newAvg } })
      }
      // Stock moved under the read: put the purchase back and retry.
      await c.env.DB.batch([
        c.env.DB.prepare('DELETE FROM inventory_movements WHERE id = ?').bind(movementId),
        c.env.DB.prepare(
          'UPDATE inventory_purchases SET voided_at = NULL, voided_by = NULL, void_reason = NULL WHERE id = ?',
        ).bind(id),
      ])
    }
    return fail(c, 409, 'purchase', 'Stock changed while voiding. Please retry.')
  })

  app.post('/api/finance/inventory/adjust', async (c) => {
    const staff = c.get('staff')
    if (!canManage(staff)) return fail(c, 403, 'role', 'Only an admin can adjust stock.')
    const body = await c.req.json().catch(() => null)
    const productId = typeof body?.productId === 'string' ? body.productId : ''
    const deltaQty = Number(body?.deltaQty)
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : ''
    const note =
      typeof body?.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 300) : null
    if (!productId) return fail(c, 400, 'product', 'Pick the item.')
    if (!Number.isInteger(deltaQty) || deltaQty === 0 || Math.abs(deltaQty) > 1_000_000)
      return fail(c, 400, 'qty', 'Enter a non-zero whole quantity.')
    if (reason.length < 2 || reason.length > 120)
      return fail(c, 400, 'reason', 'Enter why the stock is adjusted.')

    let costInputMicros: number | null = null
    if (body?.unitCostMinor !== undefined && body?.unitCostMinor !== null && body?.unitCostMinor !== '') {
      const costMinor = Number(body.unitCostMinor)
      if (!Number.isInteger(costMinor) || costMinor < 0 || costMinor > MAX_PRICE_MINOR)
        return fail(c, 400, 'cost', 'Enter a valid unit cost.')
      costInputMicros = costMinor * COST_SCALE
    }

    const product = await loadStockProduct(c.env.DB, productId)
    if (!product || product.deleted_at) return fail(c, 404, 'product', 'Menu item not found.')
    if (!isCafeStockProduct(product))
      return fail(c, 400, 'cafe_item', 'Pick a café item, not a device or service.')
    const now = nowIso()
    const tracked = Boolean(product.track_stock)

    if (deltaQty < 0) {
      const take = -deltaQty
      if (!tracked || Number(product.stock_qty) < take)
        return fail(c, 409, 'insufficient_stock', 'The stock is smaller than the quantity to remove.')
    }

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const current = await loadStockProduct(c.env.DB, productId)
      if (!current) return fail(c, 404, 'product', 'Menu item not found.')
      const oldQty = Number(current.track_stock) ? Number(current.stock_qty) : 0
      const oldAvg = Number(current.track_stock) ? Number(current.avg_cost_micros) : 0
      if (deltaQty < 0 && oldQty < -deltaQty)
        return fail(c, 409, 'insufficient_stock', 'The stock is smaller than the quantity to remove.')
      let newQty: number
      let newAvg: number
      let unitCost: number
      let valueDelta: number
      if (deltaQty > 0) {
        const fallback = oldAvg > 0 ? oldAvg : Number(current.last_cost_micros ?? 0)
        const legacy = Math.round(Number(current.cost_minor ?? 0)) * COST_SCALE
        unitCost = costInputMicros ?? (fallback > 0 ? fallback : legacy)
        newQty = oldQty + deltaQty
        newAvg = weightedAverageMicros(oldQty, oldAvg, deltaQty, unitCost)
        valueDelta = microsToMinor(deltaQty, unitCost)
      } else {
        const take = -deltaQty
        unitCost = oldAvg
        newQty = oldQty - take
        newAvg = newQty > 0 ? oldAvg : 0
        valueDelta = -microsToMinor(take, oldAvg)
      }
      const movementId = crypto.randomUUID()
      const results = await c.env.DB.batch([
        c.env.DB.prepare(
          `UPDATE products
              SET track_stock = 1, stock_qty = ?, avg_cost_micros = ?,
                  last_cost_micros = CASE WHEN ? > 0 THEN ? ELSE last_cost_micros END,
                  updated_at = ?
            WHERE id = ? AND track_stock = ? AND stock_qty = ? AND avg_cost_micros = ?`,
        ).bind(
          newQty,
          newAvg,
          deltaQty > 0 && costInputMicros !== null ? 1 : 0,
          unitCost,
          now,
          productId,
          current.track_stock,
          current.stock_qty,
          current.avg_cost_micros,
        ),
        movementInsert(c.env.DB, {
          id: movementId,
          productId,
          kind: 'adjustment',
          qtyDelta: deltaQty,
          unitCostMicros: unitCost,
          valueDeltaMinor: valueDelta,
          qtyAfter: newQty,
          stockBefore: oldQty,
          avgBeforeMicros: oldAvg,
          avgAfterMicros: newAvg,
          refType: 'adjustment',
          refId: movementId,
          note: note ? `${reason} — ${note}` : reason,
          actorId: staff.id,
          at: now,
        }),
      ])
      if (results[0]?.meta.changes === 1) {
        await audit(
          c,
          'inventory.adjust',
          'products',
          productId,
          { stockQty: current.track_stock ? current.stock_qty : 0, avgCostMicros: oldAvg },
          {
            productName: product.name,
            deltaQty,
            reason,
            note,
            stockQty: newQty,
            avgCostMicros: newAvg,
            unitCostMicros: unitCost,
            valueDeltaMinor: valueDelta,
          },
        )
        return c.json({
          product: { id: productId, stockQty: newQty, avgCostMicros: newAvg, trackStock: true },
        })
      }
      await c.env.DB.prepare('DELETE FROM inventory_movements WHERE id = ?').bind(movementId).run()
    }
    return fail(c, 409, 'adjust', 'Stock changed while adjusting. Please retry.')
  })

  app.patch('/api/finance/products/:id/inventory', async (c) => {
    const staff = c.get('staff')
    if (!canManage(staff)) return fail(c, 403, 'role', 'Only an admin can change product costs.')
    const id = c.req.param('id')
    const product = await loadStockProduct(c.env.DB, id)
    if (!product || product.deleted_at) return fail(c, 404, 'product', 'Menu item not found.')
    const body = await c.req.json().catch(() => null)
    if (!body) return fail(c, 400, 'body', 'Send the changes.')

    const next = {
      name: product.name,
      categoryId: product.category_id ?? '',
      priceMinor: product.price_minor,
      available: Boolean(product.available),
      trackStock: Boolean(product.track_stock),
      lowStockLevel: Number(product.low_stock_level ?? 0),
      stockQty: Number(product.stock_qty ?? 0),
    }
    if (body.name !== undefined) {
      const name = String(body.name).trim()
      if (name.length < 1 || name.length > 80)
        return fail(c, 400, 'name', 'Enter the item name.')
      next.name = name
    }
    if (body.categoryId !== undefined) {
      const categoryId = String(body.categoryId)
      if (categoryId !== (product.category_id ?? '')) {
        const category = await c.env.DB.prepare(
          'SELECT id, kind FROM product_categories WHERE id = ?',
        )
          .bind(categoryId)
          .first<{ id: string; kind: string | null }>()
        if (!category) return fail(c, 404, 'category', 'Category not found.')
        if (!isCafeCategoryKind(category.kind))
          return fail(c, 400, 'cafe_item', 'Pick a café category, not a device or service.')
        next.categoryId = categoryId
      }
    }
    if (body.priceMinor !== undefined) {
      const price = Number(body.priceMinor)
      if (!Number.isInteger(price) || price < 0 || price > MAX_PRICE_MINOR)
        return fail(c, 400, 'price', 'Enter a valid selling price.')
      next.priceMinor = price
    }
    if (body.lowStockLevel !== undefined) {
      const level = Number(body.lowStockLevel)
      if (!Number.isInteger(level) || level < 0 || level > 100_000)
        return fail(c, 400, 'low_stock', 'Enter a valid low-stock level.')
      next.lowStockLevel = level
    }
    if (body.trackStock !== undefined) next.trackStock = Boolean(body.trackStock)
    if (body.available !== undefined) next.available = Boolean(body.available)
    if (body.stockQty !== undefined) {
      const qty = Number(body.stockQty)
      if (!Number.isInteger(qty) || qty < 0 || qty > MAX_TOTAL_UNITS)
        return fail(c, 400, 'stock_qty', 'Enter a valid stock quantity.')
      next.stockQty = qty
    }

    const now = nowIso()
    const oldTracked = Boolean(product.track_stock)
    const oldQty = Number(product.stock_qty ?? 0)
    const oldAvg = Number(product.avg_cost_micros ?? 0)
    // Untracked stock holds its frozen number; a tracked item takes the new
    // quantity as an adjustment, so the movement log keeps the weighted cost
    // and the stock value in step with the purchase history.
    const nextQty = next.trackStock ? next.stockQty : oldQty
    const baseQty = oldTracked ? oldQty : 0
    const baseAvg = oldTracked ? oldAvg : 0
    const delta = nextQty - baseQty
    const moved = next.trackStock && delta !== 0
    let nextAvg = next.trackStock && moved ? baseAvg : oldAvg
    const movementId = crypto.randomUUID()
    let movement: D1PreparedStatement | null = null
    if (moved) {
      const legacy = Math.round(Number(product.cost_minor ?? 0)) * COST_SCALE
      const fallback = baseAvg > 0 ? baseAvg : Number(product.last_cost_micros ?? 0)
      const unitCost = delta > 0 ? (fallback > 0 ? fallback : legacy) : baseAvg
      nextAvg =
        delta > 0
          ? weightedAverageMicros(baseQty, baseAvg, delta, unitCost)
          : nextQty > 0
            ? baseAvg
            : 0
      const valueDelta = delta > 0 ? microsToMinor(delta, unitCost) : -microsToMinor(-delta, baseAvg)
      movement = movementInsert(c.env.DB, {
        id: movementId,
        productId: id,
        kind: 'adjustment',
        qtyDelta: delta,
        unitCostMicros: unitCost,
        valueDeltaMinor: valueDelta,
        qtyAfter: nextQty,
        stockBefore: baseQty,
        avgBeforeMicros: baseAvg,
        avgAfterMicros: nextAvg,
        refType: 'adjustment',
        refId: movementId,
        note: 'تعديل كمية المخزون من بطاقة الصنف',
        actorId: staff.id,
        at: now,
      })
    }
    const statements = [
      c.env.DB.prepare(
        `UPDATE products
            SET name = ?, category_id = ?, price_minor = ?, available = ?, track_stock = ?,
                low_stock_level = ?, stock_qty = ?, avg_cost_micros = ?, updated_at = ?
          WHERE id = ?`,
      ).bind(
        next.name,
        next.categoryId,
        next.priceMinor,
        next.available ? 1 : 0,
        next.trackStock ? 1 : 0,
        next.lowStockLevel,
        nextQty,
        nextAvg,
        now,
        id,
      ),
    ]
    if (movement) statements.push(movement)
    await c.env.DB.batch(statements)
    await audit(
      c,
      'product.inventory_update',
      'products',
      id,
      {
        name: product.name,
        categoryId: product.category_id ?? '',
        priceMinor: product.price_minor,
        available: Boolean(product.available),
        trackStock: oldTracked,
        lowStockLevel: Number(product.low_stock_level ?? 0),
        stockQty: oldTracked ? oldQty : 0,
        avgCostMicros: oldAvg,
      },
      { ...next, stockQty: nextQty, avgCostMicros: nextAvg },
    )
    const updated = await loadStockProduct(c.env.DB, id)
    return c.json({
      product: updated
        ? {
            id: updated.id,
            name: updated.name,
            categoryId: updated.category_id,
            priceMinor: updated.price_minor,
            available: Boolean(updated.available),
            trackStock: Boolean(updated.track_stock),
            stockQty: Number(updated.track_stock) ? Number(updated.stock_qty) : 0,
            avgCostMicros: Number(updated.avg_cost_micros),
            lowStockLevel: Number(updated.low_stock_level ?? 0),
          }
        : null,
    })
  })

  app.get('/api/finance/inventory/:productId/history', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can read inventory history.')
    const productId = c.req.param('productId')
    const product = await loadStockProduct(c.env.DB, productId)
    if (!product) return fail(c, 404, 'product', 'Menu item not found.')
    const [purchases, movements] = await Promise.all([
      listPurchases(c.env.DB, { productId, includeVoided: true, limit: 300 }),
      c.env.DB.prepare(
        `SELECT m.id, m.kind, m.qty_delta, m.unit_cost_micros, m.value_delta_minor, m.qty_after,
                m.avg_cost_before_micros, m.avg_cost_after_micros, m.note, m.created_at,
                s.full_name AS actor_name
           FROM inventory_movements m
           LEFT JOIN staff s ON s.id = m.actor_id
          WHERE m.product_id = ?
          ORDER BY m.created_at DESC
          LIMIT 200`,
      )
        .bind(productId)
        .all<{
          id: string
          kind: string
          qty_delta: number
          unit_cost_micros: number
          value_delta_minor: number
          qty_after: number
          avg_cost_before_micros: number
          avg_cost_after_micros: number
          note: string | null
          created_at: string
          actor_name: string | null
        }>(),
    ])
    return c.json({
      product: {
        id: product.id,
        name: product.name,
        priceMinor: product.price_minor,
        trackStock: Boolean(product.track_stock),
        stockQty: Number(product.stock_qty),
        avgCostMicros: Number(product.avg_cost_micros),
      },
      purchases,
      movements: (movements.results ?? []).map((row) => ({
        id: row.id,
        kind: row.kind,
        qtyDelta: Number(row.qty_delta),
        unitCostMicros: Number(row.unit_cost_micros),
        valueDeltaMinor: Number(row.value_delta_minor),
        qtyAfter: Number(row.qty_after),
        avgBeforeMicros: Number(row.avg_cost_before_micros),
        avgAfterMicros: Number(row.avg_cost_after_micros),
        note: row.note,
        actorName: row.actor_name,
        createdAt: row.created_at,
      })),
    })
  })
}
