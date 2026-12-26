// Counter and takeaway orders: the café side of the business without a play
// session. Staff open an order, add menu items, optionally redeem one coupon and
// settle it, which writes the payment and a printable receipt in one batch.
import type { Hono } from 'hono'
import { canManage, fail, nowIso, audit, type AppContext } from './context'
import { getSettings, isoStampSql, legacyInsert, type SettingsRow, type StaffRow } from './db'
import { isPaymentMethod, localDate, nextReceiptNumber } from './billing'
import { evaluateOrderCoupon, loadCouponByCode, type CouponRow } from './coupons'
import { requireApproval } from './approval'
import { applyReward, loyaltyStatements } from './loyalty'
import { returnStockForOrderItem, takeStockForSale, type StockTake } from './inventory'

export type OrderKind = 'counter' | 'takeaway'
const KINDS: OrderKind[] = ['counter', 'takeaway']

type OrderRow = {
  id: string
  kind: OrderKind
  status: 'open' | 'settled' | 'void'
  table_id: string | null
  table_name: string | null
  created_at: string
  settled_at: string | null
  subtotal_minor: number
  order_discount_minor: number
  tax_minor: number
  total_minor: number
  paid_minor: number
  created_by_name: string
}

type ItemRow = {
  id: string
  order_id: string
  seq: number
  name_snapshot: string
  category_snapshot: string | null
  qty: number
  unit_price_minor: number
  line_total_minor: number
  status: 'active' | 'void'
  void_reason: string | null
}

const MAX_PRICE_MINOR = 100_000_000

async function loadOrder(db: D1Database, id: string): Promise<OrderRow | null> {
  return db
    .prepare(
      `SELECT o.id, o.kind, o.status, o.table_id,
              ${isoStampSql('o.created_at')} AS created_at, o.settled_at,
              o.subtotal_minor, o.order_discount_minor, o.tax_minor, o.total_minor,
              o.paid_minor, ct.name AS table_name, s.full_name AS created_by_name
         FROM orders o
         LEFT JOIN cafe_tables ct ON ct.id = o.table_id
         JOIN staff s ON s.id = o.created_by
        WHERE o.id = ?`,
    )
    .bind(id)
    .first<OrderRow>()
}

/** Recompute an order's totals from its active lines and its coupon discount. */
async function recomputeOrder(db: D1Database, orderId: string) {
  const sums = await db
    .prepare(
      `SELECT COALESCE(SUM(line_total_minor), 0) AS subtotal
         FROM order_items WHERE order_id = ? AND status = 'active'`,
    )
    .bind(orderId)
    .first<{ subtotal: number }>()
  const head = await db
    .prepare('SELECT order_discount_minor, tax_minor FROM orders WHERE id = ?')
    .bind(orderId)
    .first<{ order_discount_minor: number; tax_minor: number }>()
  const subtotal = Number(sums?.subtotal ?? 0)
  const discount = Math.min(Number(head?.order_discount_minor ?? 0), subtotal)
  const tax = Number(head?.tax_minor ?? 0)
  const total = Math.max(0, subtotal - discount + tax)
  await db
    .prepare(
      `UPDATE orders SET subtotal_minor = ?, order_discount_minor = ?, total_minor = ?,
         updated_at = ? WHERE id = ?`,
    )
    .bind(subtotal, discount, total, nowIso(), orderId)
    .run()
  return { subtotal, discount, tax, total }
}

async function activeCoupon(db: D1Database, orderId: string) {
  return db
    .prepare(
      `SELECT cr.id AS redemption_id, c.*
         FROM coupon_redemptions cr
         JOIN coupons c ON c.id = cr.coupon_id
        WHERE cr.order_id = ? AND cr.voided_at IS NULL
        LIMIT 1`,
    )
    .bind(orderId)
    .first<CouponRow & { redemption_id: string }>()
}

async function releaseRedemption(db: D1Database, redemptionId: string, couponId: string) {
  const now = nowIso()
  await db.batch([
    db
      .prepare('UPDATE coupon_redemptions SET voided_at = ? WHERE id = ?')
      .bind(now, redemptionId),
    db
      .prepare('UPDATE coupons SET used_count = MAX(0, used_count - 1) WHERE id = ?')
      .bind(couponId),
  ])
}

/**
 * An order changes after a coupon was applied (a line added or voided), so the
 * discount is re-evaluated against the new lines. A coupon that no longer
 * qualifies is released rather than silently over-discounting.
 */
async function refreshOrderCoupon(db: D1Database, orderId: string, today: string) {
  const applied = await activeCoupon(db, orderId)
  if (!applied) {
    await recomputeOrder(db, orderId)
    return
  }
  const evaluation = await evaluateOrderCoupon(db, applied, orderId, today, {
    alreadyApplied: true,
  })
  if (!evaluation.ok) {
    await releaseRedemption(db, applied.redemption_id, applied.id)
    await db
      .prepare('UPDATE orders SET order_discount_minor = 0 WHERE id = ?')
      .bind(orderId)
      .run()
    await recomputeOrder(db, orderId)
    return
  }
  await db
    .prepare(
      `UPDATE coupon_redemptions SET amount_minor = ?, lines_json = ? WHERE id = ?`,
    )
    .bind(
      evaluation.amountMinor,
      JSON.stringify(evaluation.lines),
      applied.redemption_id,
    )
    .run()
  await db
    .prepare('UPDATE orders SET order_discount_minor = ? WHERE id = ?')
    .bind(evaluation.amountMinor, orderId)
    .run()
  await recomputeOrder(db, orderId)
}

const itemView = (row: ItemRow) => ({
  id: row.id,
  seq: row.seq,
  name: row.name_snapshot,
  category: row.category_snapshot,
  qty: row.qty,
  unitPriceMinor: row.unit_price_minor,
  lineTotalMinor: row.line_total_minor,
  status: row.status,
  voidReason: row.void_reason,
})

/** Everything the orders desk renders in one response. */
async function board(db: D1Database, staff: StaffRow, settings: SettingsRow) {
  const today = localDate(settings)
  const [openOrders, items, recent, menu, tables, settledCount] = await Promise.all([
    db
      .prepare(
        `SELECT o.id, o.kind, o.status, o.table_id,
                ${isoStampSql('o.created_at')} AS created_at, o.settled_at,
                o.subtotal_minor, o.order_discount_minor, o.tax_minor, o.total_minor,
                o.paid_minor, ct.name AS table_name, s.full_name AS created_by_name
           FROM orders o
           LEFT JOIN cafe_tables ct ON ct.id = o.table_id
           JOIN staff s ON s.id = o.created_by
          WHERE o.kind IN ('counter','takeaway') AND o.status = 'open'
          ORDER BY created_at`,
      )
      .all<OrderRow>(),
    db
      .prepare(
        `SELECT oi.id, oi.order_id, oi.seq, oi.name_snapshot, oi.category_snapshot,
                oi.qty, oi.unit_price_minor, oi.line_total_minor, oi.status, oi.void_reason
           FROM order_items oi
           JOIN orders o ON o.id = oi.order_id
          WHERE o.kind IN ('counter','takeaway') AND o.status = 'open'
          ORDER BY oi.order_id, oi.seq`,
      )
      .all<ItemRow>(),
    db
      .prepare(
        `SELECT r.id AS receipt_id, r.number, r.total_minor, r.issued_at, r.voided_at,
                o.id AS order_id, o.kind, ct.name AS table_name, s.full_name AS issued_by
           FROM receipts r
           LEFT JOIN orders o ON o.id = r.order_id
           LEFT JOIN cafe_tables ct ON ct.id = o.table_id
           JOIN staff s ON s.id = r.issued_by
          WHERE r.kind = 'order' AND r.seq_date = ?
          ORDER BY r.issued_at DESC
          LIMIT 30`,
      )
      .bind(today)
      .all<{
        receipt_id: string
        number: string
        total_minor: number
        issued_at: string
        voided_at: string | null
        order_id: string | null
        kind: OrderKind | null
        table_name: string | null
        issued_by: string
      }>(),
    db
      .prepare(
        // The desk follows the order the owner set on the menu page, never how
        // well an item sells; sales rank belongs in the reports.
        `SELECT p.id, p.name, p.price_minor, p.category_id, c.name AS category
           FROM products p
           JOIN product_categories c ON c.id = p.category_id
          WHERE p.available = 1 AND p.deleted_at IS NULL AND c.active = 1
          ORDER BY p.sort_order, p.name COLLATE NOCASE`,
      )
      .all<{
        id: string
        name: string
        price_minor: number
        category_id: string
        category: string
      }>(),
    db
      .prepare(
        `SELECT id, name, zone FROM cafe_tables
          WHERE deleted_at IS NULL AND active = 1 ORDER BY sort_order, name`,
      )
      .all<{ id: string; name: string; zone: string }>(),
    db
      .prepare(`SELECT COUNT(*) AS n FROM receipts WHERE kind = 'order' AND seq_date = ?`)
      .bind(today)
      .first<{ n: number }>(),
  ])

  const byOrder = new Map<string, ItemRow[]>()
  for (const item of items.results ?? []) {
    const list = byOrder.get(item.order_id) ?? []
    list.push(item)
    byOrder.set(item.order_id, list)
  }

  const coupons = await Promise.all(
    (openOrders.results ?? []).map((order) => activeCoupon(db, order.id)),
  )

  return {
    orders: (openOrders.results ?? []).map((order, index) => ({
      id: order.id,
      kind: order.kind,
      status: order.status,
      tableId: order.table_id,
      tableName: order.table_name,
      createdAt: order.created_at,
      settledAt: order.settled_at,
      createdBy: order.created_by_name,
      itemsCount: (byOrder.get(order.id) ?? []).filter((item) => item.status === 'active').length,
      subtotalMinor: order.subtotal_minor,
      discountMinor: order.order_discount_minor,
      taxMinor: order.tax_minor,
      totalMinor: order.total_minor,
      paidMinor: order.paid_minor,
      coupon: coupons[index]
        ? { code: coupons[index]!.code, amountMinor: order.order_discount_minor }
        : null,
      items: (byOrder.get(order.id) ?? []).map(itemView),
    })),
    recent: (recent.results ?? []).map((row) => ({
      receiptId: row.receipt_id,
      number: row.number,
      orderId: row.order_id,
      kind: row.kind ?? 'counter',
      tableName: row.table_name,
      totalMinor: row.total_minor,
      issuedAt: row.issued_at,
      issuedBy: row.issued_by,
      voidedAt: row.voided_at,
    })),
    menu: (menu.results ?? []).map((product) => ({
      id: product.id,
      name: product.name,
      priceMinor: product.price_minor,
      categoryId: product.category_id,
      category: product.category,
    })),
    tables: tables.results ?? [],
    currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
    counts: {
      open: (openOrders.results ?? []).length,
      settledToday: Number(settledCount?.n ?? 0),
    },
    canManage: canManage(staff),
  }
}

export function registerOrders(app: Hono<AppContext>) {
  app.get('/api/orders', async (c) => {
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    return c.json(await board(c.env.DB, c.get('staff'), settings))
  })

  app.post('/api/orders', async (c) => {
    const staff = c.get('staff')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const body = await c.req.json().catch(() => null)
    const kind: OrderKind = KINDS.includes(body?.kind) ? body.kind : 'counter'
    const tableId = typeof body?.tableId === 'string' && body.tableId ? body.tableId : null

    let tableLabel = ''
    if (kind === 'counter' && tableId) {
      const table = await c.env.DB.prepare(
        'SELECT id, name FROM cafe_tables WHERE id = ? AND deleted_at IS NULL AND active = 1',
      )
        .bind(tableId)
        .first<{ id: string; name: string }>()
      if (!table) return fail(c, 404, 'table', 'Table not found or inactive.')
      tableLabel = table.name
      const live = await c.env.DB.prepare(
        `SELECT id FROM play_sessions WHERE table_id = ? AND status = 'open'`,
      )
        .bind(tableId)
        .first<{ id: string }>()
      if (live)
        return fail(
          c,
          409,
          'table_live',
          'That table has an open play session; add the items to the session instead.',
        )
    }

    const id = crypto.randomUUID()
    const now = nowIso()
    // The live orders table is the older build's, whose table label and staff
    // name columns are required and never written here.
    const statement = await legacyInsert(
      c.env.DB,
      'orders',
      ['id', 'table_id', 'kind', 'status', 'created_by', 'created_at', 'updated_at'],
      [id, kind === 'counter' ? tableId : null, kind, 'open', staff.id, now, now],
      { table_label: tableLabel, staff_id: staff.id, staff_name: staff.full_name },
    )
    await statement.run()
    await audit(c, 'order.create', 'orders', id, null, { kind, tableId })
    return c.json({ id, board: await board(c.env.DB, staff, settings) }, 201)
  })

  app.post('/api/orders/:id/items', async (c) => {
    const staff = c.get('staff')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const order = await loadOrder(c.env.DB, c.req.param('id'))
    if (!order) return fail(c, 404, 'order', 'Order not found.')
    if (order.status !== 'open') return fail(c, 409, 'order_closed', 'This order is closed.')

    const body = await c.req.json().catch(() => null)
    const qty = Number(body?.qty ?? 1)
    if (!Number.isInteger(qty) || qty < 1 || qty > 99)
      return fail(c, 400, 'qty', 'Quantity must be between 1 and 99.')
    const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 200) : null

    let name = ''
    let price = 0
    let category: string | null = null
    let productId: string | null = null

    if (typeof body?.productId === 'string' && body.productId) {
      const product = await c.env.DB.prepare(
        `SELECT p.id, p.name, p.price_minor, c.name AS category
           FROM products p JOIN product_categories c ON c.id = p.category_id
          WHERE p.id = ? AND p.available = 1 AND p.deleted_at IS NULL`,
      )
        .bind(body.productId)
        .first<{ id: string; name: string; price_minor: number; category: string }>()
      if (!product) return fail(c, 404, 'product', 'That menu item is not available.')
      productId = product.id
      name = product.name
      price = product.price_minor
      category = product.category
    } else {
      if (!canManage(staff))
        return fail(c, 403, 'role', 'Only an admin can add a custom-priced item.')
      name = typeof body?.name === 'string' ? body.name.trim() : ''
      price = Number(body?.unitPriceMinor)
      if (name.length < 1 || name.length > 80)
        return fail(c, 400, 'name', 'Enter the item name.')
      if (!Number.isInteger(price) || price < 0 || price > MAX_PRICE_MINOR)
        return fail(c, 400, 'price', 'Enter a valid price.')
      category = 'Custom'
    }

    const id = crypto.randomUUID()
    const now = nowIso()
    // A tracked product takes its stock now, with the weighted-average cost
    // frozen onto the line so the cost of this sale never changes later.
    let stock: StockTake | null = null
    if (productId) {
      stock = await takeStockForSale(c.env.DB, {
        productId,
        qty,
        refType: 'order_item',
        refId: id,
        actorId: staff.id,
        at: now,
      })
      if (!stock.ok) {
        if (stock.code === 'out_of_stock')
          return fail(
            c,
            409,
            'out_of_stock',
            `Not enough stock for ${name}. Available: ${stock.available ?? 0}.`,
          )
        return fail(c, 404, 'product', 'That menu item is not available.')
      }
    }
    const taken = stock && stock.ok ? stock : null
    const lines = [
      c.env.DB.prepare(
        `INSERT INTO order_items
           (id, order_id, seq, product_id, name_snapshot, category_snapshot, qty,
            unit_price_minor, line_discount_minor, line_total_minor, note,
            status, added_by, created_at, updated_at,
            unit_cost_micros, cogs_minor, stock_taken)
         SELECT ?, ?, COALESCE(MAX(seq), 0) + 1, ?, ?, ?, ?, ?, 0, ?, ?, 'active', ?, ?, ?,
                ?, ?, ?
           FROM order_items WHERE order_id = ?`,
      ).bind(
        id,
        order.id,
        productId,
        name,
        category,
        qty,
        price,
        price * qty,
        note,
        staff.id,
        now,
        now,
        taken?.unitCostMicros ?? 0,
        taken?.cogsMinor ?? 0,
        taken?.stockTaken ? 1 : 0,
        order.id,
      ),
    ]
    if (taken?.statement) lines.push(taken.statement)
    try {
      await c.env.DB.batch(lines)
    } catch (error) {
      if (taken?.compensate) await taken.compensate()
      console.error('order item add failed', error)
      return fail(c, 409, 'item', 'Could not add the item. Please retry.')
    }
    await refreshOrderCoupon(c.env.DB, order.id, localDate(settings))
    await audit(c, 'order.item_add', 'order_items', id, null, {
      orderId: order.id,
      name,
      qty,
      unitPriceMinor: price,
      unitCostMicros: taken?.unitCostMicros ?? 0,
      cogsMinor: taken?.cogsMinor ?? 0,
    })
    return c.json({ board: await board(c.env.DB, staff, settings) }, 201)
  })

  app.post('/api/orders/:id/items/:itemId/void', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can void an item.')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const order = await loadOrder(c.env.DB, c.req.param('id'))
    if (!order) return fail(c, 404, 'order', 'Order not found.')
    if (order.status !== 'open') return fail(c, 409, 'order_closed', 'This order is closed.')
    const itemId = c.req.param('itemId')
    const item = await c.env.DB.prepare(
      `SELECT id, status, name_snapshot, line_total_minor, product_id, qty,
              unit_cost_micros, stock_taken
         FROM order_items WHERE id = ? AND order_id = ?`,
    )
      .bind(itemId, order.id)
      .first<{
        id: string
        status: 'active' | 'void'
        name_snapshot: string
        line_total_minor: number
        product_id: string | null
        qty: number
        unit_cost_micros: number
        stock_taken: number
      }>()
    if (!item) return fail(c, 404, 'item', 'Item not found.')
    if (item.status === 'void') return fail(c, 409, 'void', 'That item is already voided.')

    const body = await c.req.json().catch(() => null)
    const reason =
      typeof body?.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 200)
        : null
    const approval = await requireApproval(
      c,
      Number(item.line_total_minor ?? 0),
      body?.approvalSecret,
    )
    if (!approval.ok) return approval.response
    const now = nowIso()
    await c.env.DB.prepare(
      `UPDATE order_items SET status = 'void', voided_by = ?, voided_at = ?, void_reason = ?,
         approval_by = ?, updated_at = ? WHERE id = ?`,
    )
      .bind(c.get('staff').id, now, reason, approval.approvedBy, now, itemId)
      .run()
    // The voided line gives its stock back at the cost it took it from.
    await returnStockForOrderItem(c.env.DB, item, 'void', c.get('staff').id, reason, now)
    await refreshOrderCoupon(c.env.DB, order.id, localDate(settings))
    await audit(c, 'order.item_void', 'order_items', itemId, { status: 'active' }, {
      status: 'void',
      reason,
      name: item.name_snapshot,
      amountMinor: item.line_total_minor,
      approvedBy: approval.approvedBy,
    })
    return c.json({ board: await board(c.env.DB, c.get('staff'), settings) })
  })

  app.post('/api/orders/:id/coupon', async (c) => {
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const order = await loadOrder(c.env.DB, c.req.param('id'))
    if (!order) return fail(c, 404, 'order', 'Order not found.')
    if (order.status !== 'open') return fail(c, 409, 'order_closed', 'This order is closed.')
    const body = await c.req.json().catch(() => null)
    const code = typeof body?.code === 'string' ? body.code.trim() : ''
    if (!code) return fail(c, 400, 'coupon_code', 'Enter the coupon code.')

    const existing = await activeCoupon(c.env.DB, order.id)
    if (existing)
      return fail(
        c,
        409,
        'coupon_applied',
        'This order already has a coupon; remove it first.',
      )
    const coupon = await loadCouponByCode(c.env.DB, code)
    if (!coupon) return fail(c, 404, 'coupon_invalid', 'No coupon matches that code.')

    const evaluation = await evaluateOrderCoupon(
      c.env.DB,
      coupon,
      order.id,
      localDate(settings),
    )
    if (!evaluation.ok) return fail(c, 409, evaluation.error.code, evaluation.error.message)

    const redemptionId = crypto.randomUUID()
    const now = nowIso()
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO coupon_redemptions
           (id, coupon_id, order_id, amount_minor, lines_json, redeemed_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        redemptionId,
        coupon.id,
        order.id,
        evaluation.amountMinor,
        JSON.stringify(evaluation.lines),
        c.get('staff').id,
        now,
      ),
      c.env.DB.prepare('UPDATE coupons SET used_count = used_count + 1 WHERE id = ?').bind(
        coupon.id,
      ),
      c.env.DB.prepare(
        'UPDATE orders SET order_discount_minor = ?, updated_at = ? WHERE id = ?',
      ).bind(evaluation.amountMinor, now, order.id),
    ])
    await recomputeOrder(c.env.DB, order.id)
    await audit(c, 'coupon.redeem', 'orders', order.id, null, {
      couponId: coupon.id,
      code: coupon.code,
      amountMinor: evaluation.amountMinor,
    })
    return c.json({ board: await board(c.env.DB, c.get('staff'), settings) })
  })

  app.post('/api/orders/:id/coupon/remove', async (c) => {
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const order = await loadOrder(c.env.DB, c.req.param('id'))
    if (!order) return fail(c, 404, 'order', 'Order not found.')
    if (order.status !== 'open') return fail(c, 409, 'order_closed', 'This order is closed.')
    const applied = await activeCoupon(c.env.DB, order.id)
    if (!applied) return fail(c, 404, 'coupon', 'This order has no coupon.')
    await releaseRedemption(c.env.DB, applied.redemption_id, applied.id)
    await c.env.DB.prepare(
      'UPDATE orders SET order_discount_minor = 0, updated_at = ? WHERE id = ?',
    )
      .bind(nowIso(), order.id)
      .run()
    await recomputeOrder(c.env.DB, order.id)
    await audit(c, 'coupon.remove', 'orders', order.id, { code: applied.code }, null)
    return c.json({ board: await board(c.env.DB, c.get('staff'), settings) })
  })

  app.post('/api/orders/:id/settle', async (c) => {
    const staff = c.get('staff')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const order = await loadOrder(c.env.DB, c.req.param('id'))
    if (!order) return fail(c, 404, 'order', 'Order not found.')
    if (order.status !== 'open') return fail(c, 409, 'order_closed', 'This order is already closed.')

    await refreshOrderCoupon(c.env.DB, order.id, localDate(settings))
    const fresh = await loadOrder(c.env.DB, order.id)
    if (!fresh) return fail(c, 404, 'order', 'Order not found.')

    const body = await c.req.json().catch(() => null)
    // One tender (the old behaviour) or several at once, e.g. half cash and half
    // transfer. The rows must add up to the order total exactly.
    const rawTenders = Array.isArray(body?.payments) ? body.payments : null

    const itemsResult = await c.env.DB.prepare(
      `SELECT seq, name_snapshot, qty, unit_price_minor, line_total_minor
         FROM order_items WHERE order_id = ? AND status = 'active' ORDER BY seq`,
    )
      .bind(order.id)
      .all<{
        seq: number
        name_snapshot: string
        qty: number
        unit_price_minor: number
        line_total_minor: number
      }>()
    const items = (itemsResult.results ?? []).map((item) => ({
      seq: item.seq,
      name: item.name_snapshot,
      qty: item.qty,
      unitPriceMinor: item.unit_price_minor,
      lineTotalMinor: item.line_total_minor,
    }))
    if (!items.length)
      return fail(c, 409, 'order_empty', 'Add at least one item before settling.')

    // The card reward takes its share after the coupon; the tenders must add
    // up to what the customer actually owes.
    const loyalty = await applyReward(c.env.DB, settings, {
      code: body?.loyaltyCode,
      eligibleMinor: fresh.total_minor,
      // The dialog's toggle decides; a reward the cashier kept stays on the card.
      useReward: body?.loyaltyReward !== false,
    })
    if (!loyalty.ok) return fail(c, 400, loyalty.error.code, loyalty.error.message)
    const ticket = loyalty.ticket
    const loyaltyDiscount = ticket?.discountMinor ?? 0
    const totalMinor = Math.max(0, fresh.total_minor - loyaltyDiscount)
    const now = nowIso()
    type Tender = {
      id: string
      amountMinor: number
      method: string
      reference: string | null
    }
    let tenders: Tender[] = []
    if (rawTenders) {
      if (rawTenders.length < 1 || rawTenders.length > 4)
        return fail(c, 400, 'payments', 'Use one to four payment rows.')
      for (const entry of rawTenders) {
        const amountMinor = Number(entry?.amountMinor)
        const method = entry?.method
        if (!isPaymentMethod(method)) return fail(c, 400, 'method', 'Pick a payment method.')
        if (!Number.isInteger(amountMinor) || amountMinor <= 0 || amountMinor > 100_000_000)
          return fail(c, 400, 'amount', 'Enter a valid amount for each payment row.')
        tenders.push({
          id: crypto.randomUUID(),
          amountMinor,
          method,
          reference:
            typeof entry?.reference === 'string'
              ? entry.reference.trim().slice(0, 120)
              : null,
        })
      }
      const sum = tenders.reduce((total, tender) => total + tender.amountMinor, 0)
      if (sum !== totalMinor)
        return fail(
          c,
          400,
          'payments',
          'The payment rows must add up to the order total.',
        )
    } else if (totalMinor > 0) {
      if (!isPaymentMethod(body?.method)) return fail(c, 400, 'method', 'Pick a payment method.')
      tenders = [
        {
          id: crypto.randomUUID(),
          amountMinor: totalMinor,
          method: body.method,
          reference:
            typeof body?.reference === 'string' ? body.reference.trim().slice(0, 120) : null,
        },
      ]
    }
    const payments = tenders.map((tender) => ({
      id: tender.id,
      amountMinor: tender.amountMinor,
      direction: 1,
      kind: 'settle',
      method: tender.method,
      reference: tender.reference,
      createdAt: now,
      takenBy: staff.full_name,
    }))

    const seq = await nextReceiptNumber(c.env.DB, settings, new Date(now))
    const receiptId = crypto.randomUUID()
    const label =
      fresh.kind === 'takeaway' ? 'سفري' : fresh.table_name ? fresh.table_name : 'كاشير'
    const payload = {
      title: fresh.kind === 'takeaway' ? 'فاتورة طلب سفري' : 'فاتورة طلب كاشير',
      cafeName: settings.cafe_name,
      currency: settings.currency,
      symbol: settings.currency_symbol,
      decimals: settings.currency_decimals,
      number: seq.number,
      issuedAt: now,
      tableName: label,
      openedAt: fresh.created_at,
      closedAt: now,
      openedBy: fresh.created_by_name,
      closedBy: staff.full_name,
      devices: [],
      items,
      totals: {
        timeMinor: 0,
        itemsMinor: fresh.subtotal_minor,
        discountMinor: fresh.order_discount_minor,
        loyaltyDiscountMinor: loyaltyDiscount,
        taxMinor: fresh.tax_minor,
        totalMinor,
      },
      loyalty: ticket
        ? {
            cardCode: ticket.cardCode,
            customerName: ticket.customerName,
            rewardUsed: ticket.rewardUsed,
            discountMinor: ticket.discountMinor,
            stamps: ticket.stamps,
            goal: ticket.goal,
            rewardsAfter: ticket.rewardsAfter,
          }
        : null,
      payments,
      paidMinor: totalMinor,
      balanceMinor: 0,
      ewalletAddress: settings.ewallet_address,
      receiptFooter: settings.receipt_footer,
    }

    const statements = [
      c.env.DB.prepare(
        `UPDATE orders SET status = 'settled', settled_at = ?, paid_minor = ?,
           total_minor = ?, updated_at = ? WHERE id = ?`,
      ).bind(now, totalMinor, totalMinor, now, order.id),
      c.env.DB.prepare(
        `INSERT INTO receipts
           (id, kind, number, seq_date, seq_no, order_id, subtotal_minor,
            item_discount_minor, order_discount_minor, tax_minor, total_minor,
            paid_minor, refund_minor, currency, payload_json, issued_by, issued_at,
            loyalty_customer_id, loyalty_discount_minor, loyalty_reward_used)
         VALUES (?, 'order', ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        receiptId,
        seq.number,
        seq.seqDate,
        seq.seqNo,
        order.id,
        fresh.subtotal_minor,
        fresh.order_discount_minor,
        fresh.tax_minor,
        totalMinor,
        totalMinor,
        settings.currency,
        JSON.stringify(payload),
        staff.id,
        now,
        ticket?.customerId ?? null,
        loyaltyDiscount,
        ticket?.rewardUsed ?? 0,
      ),
    ]
    // The reward moves with the receipt, in the same batch and after it exists.
    if (ticket)
      statements.push(
        ...loyaltyStatements(c.env.DB, ticket, receiptId, now, { orderId: order.id }),
      )
    for (const tender of tenders)
      statements.push(
        c.env.DB.prepare(
          `INSERT INTO payments
             (id, order_id, amount_minor, direction, kind, method, reference, taken_by, created_at)
           VALUES (?, ?, ?, 1, 'settle', ?, ?, ?, ?)`,
        ).bind(
          tender.id,
          order.id,
          tender.amountMinor,
          tender.method,
          tender.reference,
          staff.id,
          now,
        ),
      )

    try {
      await c.env.DB.batch(statements)
    } catch (error) {
      console.error('order settle failed', error)
      return fail(c, 409, 'settle', 'Could not settle the order. Please retry.')
    }
    await audit(c, 'order.settle', 'orders', order.id, null, {
      totalMinor,
      payments: tenders.map((tender) => ({
        method: tender.method,
        amountMinor: tender.amountMinor,
      })),
      receiptId,
      receiptNumber: seq.number,
      loyalty: ticket
        ? {
            cardCode: ticket.cardCode,
            rewardUsed: ticket.rewardUsed,
            discountMinor: ticket.discountMinor,
            stamps: ticket.stamps,
            rewardsAfter: ticket.rewardsAfter,
          }
        : null,
    })
    return c.json({
      receiptId,
      receiptNumber: seq.number,
      board: await board(c.env.DB, staff, settings),
    })
  })

  app.post('/api/orders/:id/void', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can void an order.')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const order = await loadOrder(c.env.DB, c.req.param('id'))
    if (!order) return fail(c, 404, 'order', 'Order not found.')
    if (order.status !== 'open') return fail(c, 409, 'order_closed', 'This order is already closed.')

    const body = await c.req.json().catch(() => null)
    const reason =
      typeof body?.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 200)
        : null
    const approval = await requireApproval(
      c,
      Number(order.total_minor ?? 0),
      body?.approvalSecret,
    )
    if (!approval.ok) return approval.response
    const applied = await activeCoupon(c.env.DB, order.id)
    if (applied) await releaseRedemption(c.env.DB, applied.redemption_id, applied.id)

    const activeLines = await c.env.DB.prepare(
      `SELECT id, product_id, qty, unit_cost_micros, stock_taken
         FROM order_items WHERE order_id = ? AND status = 'active'`,
    )
      .bind(order.id)
      .all<{
        id: string
        product_id: string | null
        qty: number
        unit_cost_micros: number
        stock_taken: number
      }>()

    const now = nowIso()
    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE orders SET status = 'void', voided_at = ?, void_reason = ?,
           order_discount_minor = 0, updated_at = ? WHERE id = ?`,
      ).bind(now, reason, now, order.id),
      c.env.DB.prepare(
        `UPDATE order_items SET status = 'void', voided_at = ?, voided_by = ?,
           void_reason = COALESCE(void_reason, ?), approval_by = ?, updated_at = ?
         WHERE order_id = ? AND status = 'active'`,
      ).bind(now, c.get('staff').id, reason ?? 'order void', approval.approvedBy, now, order.id),
    ])
    for (const line of activeLines.results ?? [])
      await returnStockForOrderItem(c.env.DB, line, 'cancel', c.get('staff').id, reason, now)
    await audit(c, 'order.void', 'orders', order.id, { status: 'open' }, {
      status: 'void',
      reason,
      totalMinor: order.total_minor,
      approvedBy: approval.approvedBy,
    })
    return c.json({ board: await board(c.env.DB, c.get('staff'), settings) })
  })
}
