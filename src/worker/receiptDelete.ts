// Owner-only removal of a visit from the receipts desk: the receipt and every
// row tied to it — the session and its devices, the order and its items,
// payments, coupons and the loyalty movement — so nothing survives but the
// audit entry that can put the whole visit back for seven days.
import type { Hono } from 'hono'
import { sessionPoints } from '../shared/points'
import { audit, fail, nowIso, type AppContext } from './context'
import { insertRow } from './bookingDelete'
import { loadStockProduct, returnToStock } from './inventory'
import { microsToMinor } from '../shared/finance'

type Row = Record<string, unknown>

type CardBalance = {
  id: string
  stamps: number
  lifetime_stamps: number
  rewards: number
  lifetime_spend_minor: number
}

export type ReceiptDeleteSnapshot = {
  reason: string | null
  /** The receipt that was opened, plus any other receipt on the same visit. */
  receipts: Row[]
  session: Row | null
  sessionDevices: Row[]
  orders: Row[]
  orderItems: Row[]
  payments: Row[]
  redemptions: Row[]
  ledger: Row[]
  /** The booking behind the session, only when no other session uses it. */
  booking: Row | null
  bookingDevices: Row[]
  /** Queue entries seated into the session; kept as history, unlinked. */
  queueEntries: Row[]
  coupons: { id: string; redeemed: number }[]
  cards: CardBalance[]
  /** Tracked stock the erased sale had taken, so it can go back and return. */
  inventory?: {
    productId: string
    qty: number
    unitCostMicros: number
    orderItemId: string
    refId: string
  }[]
}

const marks = (count: number) => Array.from({ length: count }, () => '?').join(', ')

async function rows(db: D1Database, sql: string, ...binds: unknown[]): Promise<Row[]> {
  const result = await db
    .prepare(sql)
    .bind(...binds)
    .all<Row>()
  return result.results ?? []
}

/** Deduplicate by id, keeping the first row in the order given. */
function unique(list: Row[]): Row[] {
  const seen = new Set<string>()
  const out: Row[] = []
  for (const row of list) {
    const id = String(row.id ?? '')
    if (seen.has(id)) continue
    seen.add(id)
    out.push(row)
  }
  return out
}

function bookingMinutes(booking: Row | null): number {
  if (!booking) return 0
  const start = Date.parse(String(booking.starts_at))
  const end = Date.parse(String(booking.ends_at))
  return Number.isFinite(start) && Number.isFinite(end)
    ? Math.max(0, Math.round((end - start) / 60_000))
    : 0
}

/**
 * The points one deleted ledger row awarded. The ledger keeps the balance after
 * the movement, not the movement itself, so the visit's own length says what to
 * take back — the same rule that awarded it.
 */
function stampPoints(row: Row, session: Row | null, booking: Row | null): number {
  if (session && row.session_id && row.session_id === session.id)
    return sessionPoints(Number(session.billed_minutes ?? 0))
  if (booking && row.booking_id && row.booking_id === booking.id)
    return sessionPoints(bookingMinutes(booking))
  return 0
}

/** The statements that bring a deleted visit back, for the audit undo. */
export function receiptRestoreStatements(
  db: D1Database,
  snapshot: ReceiptDeleteSnapshot,
): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = []
  const insertAll = (table: string, list: Row[] | undefined) => {
    for (const row of list ?? []) statements.push(insertRow(db, table, row))
  }
  // Dependency order: a booking before its session, the session and orders
  // before the receipts that name them, and the ledger last.
  if (snapshot.booking) {
    statements.push(insertRow(db, 'bookings', snapshot.booking))
    insertAll('booking_devices', snapshot.bookingDevices)
  }
  if (snapshot.session) {
    statements.push(insertRow(db, 'play_sessions', snapshot.session))
    insertAll('session_devices', snapshot.sessionDevices)
  }
  insertAll('orders', snapshot.orders)
  insertAll('order_items', snapshot.orderItems)
  insertAll('receipts', snapshot.receipts)
  insertAll('payments', snapshot.payments)
  insertAll('coupon_redemptions', snapshot.redemptions)
  insertAll('loyalty_ledger', snapshot.ledger)
  for (const entry of snapshot.queueEntries ?? [])
    statements.push(
      db
        .prepare('UPDATE queue_entries SET session_id = ?, updated_at = ? WHERE id = ?')
        .bind(snapshot.session?.id ?? null, nowIso(), entry.id),
    )
  // The card goes back to the balance it held, which is only right while
  // nothing else moved it; the owner can still correct the card by hand.
  for (const card of snapshot.cards ?? [])
    statements.push(
      db
        .prepare(
          `UPDATE loyalty_customers
              SET stamps = ?, lifetime_stamps = ?, rewards = ?,
                  lifetime_spend_minor = ?, updated_at = ?
            WHERE id = ?`,
        )
        .bind(
          card.stamps,
          card.lifetime_stamps,
          card.rewards,
          card.lifetime_spend_minor,
          nowIso(),
          card.id,
        ),
    )
  for (const coupon of snapshot.coupons ?? [])
    statements.push(
      db
        .prepare('UPDATE coupons SET used_count = used_count + ?, updated_at = ? WHERE id = ?')
        .bind(coupon.redeemed, nowIso(), coupon.id),
    )
  return statements
}

export function registerReceiptDelete(app: Hono<AppContext>) {
  app.delete('/api/receipts/:id', async (c) => {
    // A receipt is money and points together, so erasing one is the owner's alone.
    if (c.get('staff').role !== 'superadmin')
      return fail(c, 403, 'role', 'Only the owner can delete a receipt.')

    const id = c.req.param('id')
    const receipt = await c.env.DB.prepare('SELECT * FROM receipts WHERE id = ?')
      .bind(id)
      .first<Row>()
    if (!receipt) return fail(c, 404, 'receipt', 'Receipt not found.')

    // The visit behind the receipt. An order receipt names its order, and an
    // order that belongs to a session brings that session with it.
    let sessionId = typeof receipt.session_id === 'string' ? receipt.session_id : null
    let session: Row | null = null
    if (sessionId)
      session = await c.env.DB.prepare('SELECT * FROM play_sessions WHERE id = ?')
        .bind(sessionId)
        .first<Row>()
    if (!session && typeof receipt.order_id === 'string') {
      const order = await c.env.DB.prepare('SELECT * FROM orders WHERE id = ?')
        .bind(receipt.order_id)
        .first<Row>()
      if (order && typeof order.session_id === 'string') {
        sessionId = order.session_id
        session = await c.env.DB.prepare('SELECT * FROM play_sessions WHERE id = ?')
          .bind(sessionId)
          .first<Row>()
      }
    }
    if (session?.status === 'open')
      return fail(c, 409, 'session_open', 'This visit is still open; close it first.')

    const body = await c.req.json().catch(() => null)
    const reason =
      typeof body?.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 200)
        : null

    const orders = unique(
      (sessionId ? await rows(c.env.DB, 'SELECT * FROM orders WHERE session_id = ?', sessionId) : []).concat(
        typeof receipt.order_id === 'string'
          ? await rows(c.env.DB, 'SELECT * FROM orders WHERE id = ?', receipt.order_id)
          : [],
      ),
    )
    const orderIds = orders.map((order) => String(order.id))
    const orderMarks = marks(orderIds.length)

    // A second receipt on the same visit (a voided copy, an order slip) is
    // erased with it rather than left behind blocking the session.
    const receipts = unique(
      [receipt].concat(
        sessionId
          ? await rows(c.env.DB, 'SELECT * FROM receipts WHERE session_id = ?', sessionId)
          : [],
        orderIds.length
          ? await rows(
              c.env.DB,
              `SELECT * FROM receipts WHERE order_id IN (${orderMarks})`,
              ...orderIds,
            )
          : [],
      ),
    )
    const receiptIds = receipts.map((row) => String(row.id))

    // The booking is only erased when this session is the only one that came
    // from it; otherwise the booking and its own money stay.
    let booking: Row | null = null
    const bookingId = session && typeof session.booking_id === 'string' ? session.booking_id : null
    if (bookingId && sessionId) {
      const shared = await c.env.DB.prepare(
        'SELECT COUNT(*) AS n FROM play_sessions WHERE booking_id = ? AND id <> ?',
      )
        .bind(bookingId, sessionId)
        .first<{ n: number }>()
      if (Number(shared?.n ?? 0) === 0) {
        booking = await c.env.DB.prepare('SELECT * FROM bookings WHERE id = ?')
          .bind(bookingId)
          .first<Row>()
      }
    }

    const orderItems = orderIds.length
      ? await rows(
          c.env.DB,
          `SELECT * FROM order_items WHERE order_id IN (${orderMarks})`,
          ...orderIds,
        )
      : []
    const sessionDevices = sessionId
      ? await rows(c.env.DB, 'SELECT * FROM session_devices WHERE session_id = ?', sessionId)
      : []
    const queueEntries = sessionId
      ? await rows(c.env.DB, 'SELECT * FROM queue_entries WHERE session_id = ?', sessionId)
      : []
    const bookingDevices = booking
      ? await rows(c.env.DB, 'SELECT * FROM booking_devices WHERE booking_id = ?', booking.id)
      : []
    const payments = unique(
      (sessionId
        ? await rows(c.env.DB, 'SELECT * FROM payments WHERE session_id = ?', sessionId)
        : []).concat(
        orderIds.length
          ? await rows(
              c.env.DB,
              `SELECT * FROM payments WHERE order_id IN (${orderMarks})`,
              ...orderIds,
            )
          : [],
        booking ? await rows(c.env.DB, 'SELECT * FROM payments WHERE booking_id = ?', booking.id) : [],
      ),
    )
    const redemptions = unique(
      (sessionId
        ? await rows(c.env.DB, 'SELECT * FROM coupon_redemptions WHERE session_id = ?', sessionId)
        : []).concat(
        orderIds.length
          ? await rows(
              c.env.DB,
              `SELECT * FROM coupon_redemptions WHERE order_id IN (${orderMarks})`,
              ...orderIds,
            )
          : [],
      ),
    )
    const ledger = unique(
      (receiptIds.length
        ? await rows(
            c.env.DB,
            `SELECT * FROM loyalty_ledger WHERE receipt_id IN (${marks(receiptIds.length)})`,
            ...receiptIds,
          )
        : []).concat(
        sessionId ? await rows(c.env.DB, 'SELECT * FROM loyalty_ledger WHERE session_id = ?', sessionId) : [],
        orderIds.length
          ? await rows(
              c.env.DB,
              `SELECT * FROM loyalty_ledger WHERE order_id IN (${orderMarks})`,
              ...orderIds,
            )
          : [],
        booking ? await rows(c.env.DB, 'SELECT * FROM loyalty_ledger WHERE booking_id = ?', booking.id) : [],
      ),
    )

    const customerIds = new Set<string>()
    for (const row of ledger) if (typeof row.customer_id === 'string') customerIds.add(row.customer_id)
    for (const row of receipts)
      if (typeof row.loyalty_customer_id === 'string') customerIds.add(row.loyalty_customer_id)
    const customers = [...customerIds]

    const cards: CardBalance[] = []
    for (const row of customers.length
      ? await rows(
          c.env.DB,
          `SELECT id, stamps, lifetime_stamps, rewards, lifetime_spend_minor
             FROM loyalty_customers WHERE id IN (${marks(customers.length)})`,
          ...customers,
        )
      : [])
      cards.push({
        id: String(row.id),
        stamps: Number(row.stamps ?? 0),
        lifetime_stamps: Number(row.lifetime_stamps ?? 0),
        rewards: Number(row.rewards ?? 0),
        lifetime_spend_minor: Number(row.lifetime_spend_minor ?? 0),
      })

    // What the visit moved on its card, so the erase takes exactly that back.
    const deltas = new Map<string, { points: number; rewards: number; spend: number }>()
    const deltaFor = (customerId: string) => {
      let entry = deltas.get(customerId)
      if (!entry) {
        entry = { points: 0, rewards: 0, spend: 0 }
        deltas.set(customerId, entry)
      }
      return entry
    }
    for (const row of ledger) {
      if (typeof row.customer_id !== 'string') continue
      const entry = deltaFor(row.customer_id)
      if (row.kind === 'stamp') entry.points += stampPoints(row, session, booking)
      // A reward spent on this visit goes back on the card; a card that was
      // filled by it keeps its new reward, which may already be spent.
      else if (row.kind === 'redeem') entry.rewards += 1
    }
    for (const row of receipts)
      if (typeof row.loyalty_customer_id === 'string')
        deltaFor(row.loyalty_customer_id).spend += Number(row.total_minor ?? 0)

    const couponCounts = new Map<string, number>()
    for (const row of redemptions) {
      if (row.voided_at || typeof row.coupon_id !== 'string') continue
      couponCounts.set(row.coupon_id, (couponCounts.get(row.coupon_id) ?? 0) + 1)
    }
    const coupons = [...couponCounts].map(([couponId, redeemed]) => ({ id: couponId, redeemed }))

    const inventory = orderItems
      .filter(
        (item) =>
          item.status === 'active' &&
          Number(item.stock_taken) === 1 &&
          typeof item.product_id === 'string' &&
          Number(item.qty) > 0,
      )
      .map((item) => ({
        productId: String(item.product_id),
        qty: Number(item.qty),
        unitCostMicros: Number(item.unit_cost_micros ?? 0),
        orderItemId: String(item.id),
        refId: `${String(receipt.id)}:${String(item.id)}`,
      }))

    const snapshot: ReceiptDeleteSnapshot = {
      reason,
      receipts,
      session,
      sessionDevices,
      orders,
      orderItems,
      payments,
      redemptions,
      ledger,
      booking,
      bookingDevices,
      queueEntries,
      coupons,
      cards,
      inventory,
    }

    const now = nowIso()
    const statements: D1PreparedStatement[] = []
    const removeByIds = (table: string, list: Row[]) => {
      if (!list.length) return
      statements.push(
        c.env.DB.prepare(`DELETE FROM ${table} WHERE id IN (${marks(list.length)})`).bind(
          ...list.map((row) => String(row.id)),
        ),
      )
    }
    // Children first: every row that names one of the rows below has to go.
    removeByIds('loyalty_ledger', ledger)
    removeByIds('coupon_redemptions', redemptions)
    removeByIds('payments', payments)
    if (orderIds.length)
      statements.push(
        c.env.DB.prepare(`DELETE FROM order_items WHERE order_id IN (${orderMarks})`).bind(
          ...orderIds,
        ),
      )
    removeByIds('receipts', receipts)
    if (orderIds.length)
      statements.push(
        c.env.DB.prepare(`DELETE FROM orders WHERE id IN (${orderMarks})`).bind(...orderIds),
      )
    if (sessionId)
      statements.push(
        c.env.DB.prepare('DELETE FROM session_devices WHERE session_id = ?').bind(sessionId),
        // The waitlist entry stays as history; only its link to the visit goes.
        c.env.DB.prepare(
          'UPDATE queue_entries SET session_id = NULL, updated_at = ? WHERE session_id = ?',
        ).bind(now, sessionId),
        c.env.DB.prepare('DELETE FROM play_sessions WHERE id = ?').bind(sessionId),
      )
    if (booking)
      statements.push(
        c.env.DB.prepare('DELETE FROM booking_devices WHERE booking_id = ?').bind(booking.id),
        c.env.DB.prepare('DELETE FROM bookings WHERE id = ?').bind(booking.id),
      )
    for (const [customerId, delta] of deltas)
      statements.push(
        c.env.DB.prepare(
          `UPDATE loyalty_customers
              SET stamps = MAX(0, stamps - ?), lifetime_stamps = MAX(0, lifetime_stamps - ?),
                  rewards = MAX(0, rewards + ?),
                  lifetime_spend_minor = MAX(0, lifetime_spend_minor - ?), updated_at = ?
            WHERE id = ?`,
        ).bind(delta.points, delta.points, delta.rewards, delta.spend, now, customerId),
      )
    for (const coupon of coupons)
      statements.push(
        c.env.DB.prepare(
          'UPDATE coupons SET used_count = MAX(0, used_count - ?), updated_at = ? WHERE id = ?',
        ).bind(coupon.redeemed, now, coupon.id),
      )

    try {
      await c.env.DB.batch(statements)
    } catch (error) {
      console.error('receipt delete failed', error)
      return fail(c, 409, 'receipt_delete', 'Could not delete the receipt. Please retry.')
    }
    // The sale no longer exists, so its tracked stock goes back to the shelf at
    // the cost the line took it from. The movement's own reference makes this
    // idempotent if the request is retried.
    for (const entry of inventory)
      await returnToStock(c.env.DB, {
        productId: entry.productId,
        qty: entry.qty,
        unitCostMicros: entry.unitCostMicros,
        kind: 'delete_receipt',
        refType: 'receipt_item',
        refId: entry.refId,
        actorId: c.get('staff').id,
        note: reason ?? 'Receipt deleted',
        at: now,
      })
    await audit(c, 'receipt.delete', 'receipts', id, snapshot, {
      removed: true,
      number: receipt.number,
      reason,
    })
    return c.json({ removed: true, number: receipt.number })
  })
}

/**
 * Undo of a deleted receipt brings the sale back, so the stock it had taken is
 * taken again. When the shelves no longer hold enough units, the sale still
 * returns and the stock stays as it is: the figures remain traceable and the
 * manager can adjust the shortfall by hand.
 */
export async function receiptUndoRestock(
  db: D1Database,
  snapshot: ReceiptDeleteSnapshot,
  actorId: string,
): Promise<void> {
  for (const entry of snapshot.inventory ?? []) {
    const product = await loadStockProduct(db, entry.productId)
    if (!product || !Number(product.track_stock)) continue
    const existing = await db
      .prepare(
        `SELECT 1 AS n FROM inventory_movements
          WHERE kind = 'restore' AND ref_type = 'receipt_item' AND ref_id = ? AND product_id = ?`,
      )
      .bind(entry.refId, entry.productId)
      .first()
    if (existing) continue
    const at = nowIso()
    const updated = await db
      .prepare(
        `UPDATE products SET stock_qty = stock_qty - ?, updated_at = ?
          WHERE id = ? AND track_stock = 1 AND stock_qty >= ?`,
      )
      .bind(entry.qty, at, entry.productId, entry.qty)
      .run()
    if (!updated.meta.changes) continue
    const fresh = await loadStockProduct(db, entry.productId)
    const after = Number(fresh?.stock_qty ?? 0)
    const unitCost = Number(fresh?.avg_cost_micros ?? entry.unitCostMicros)
    try {
      await db
        .prepare(
          `INSERT INTO inventory_movements
             (id, product_id, kind, qty_delta, unit_cost_micros, value_delta_minor, qty_after,
              stock_qty_before, avg_cost_before_micros, avg_cost_after_micros, ref_type, ref_id,
              note, actor_id, created_at)
           VALUES (?, ?, 'restore', ?, ?, ?, ?, ?, ?, ?, 'receipt_item', ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          entry.productId,
          -entry.qty,
          unitCost,
          -microsToMinor(entry.qty, unitCost),
          after,
          after + entry.qty,
          unitCost,
          unitCost,
          entry.refId,
          'Undo receipt delete',
          actorId,
          at,
        )
        .run()
    } catch (error) {
      console.error('receipt undo restock movement failed', error)
    }
  }
}
