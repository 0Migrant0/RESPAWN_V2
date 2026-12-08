// Owner-only removal of a booking: the row itself plus every row that points at
// it. Nothing about the booking survives except the audit entry, and that entry
// carries the snapshot the audit page needs to put the booking back within its
// seven-day undo window.
import type { Hono } from 'hono'
import { audit, fail, nowIso, type AppContext } from './context'
import { getSettings } from './db'
import { loyaltyProgram, planPoints } from './loyalty'

type Row = Record<string, unknown>

export type BookingDeleteSnapshot = {
  reason: string | null
  booking: Row
  devices: Row[]
  payments: Row[]
  loyalty: {
    ledger: Row | null
    card: { id: string; stamps: number; lifetime_stamps: number } | null
  } | null
}

/**
 * Insert one row exactly as it was read. The snapshot came from `SELECT *` on
 * the same table moments earlier, so naming all of its columns also fills the
 * required legacy columns an older database still carries.
 */
export function insertRow(db: D1Database, table: string, row: Row): D1PreparedStatement {
  const columns = Object.keys(row)
  return db
    .prepare(
      `INSERT INTO ${table} (${columns.map((name) => `"${name}"`).join(', ')})
       VALUES (${columns.map(() => '?').join(', ')})`,
    )
    .bind(...columns.map((name) => row[name] ?? null))
}

/** The statements that bring a deleted booking back, for the audit undo. */
export function bookingRestoreStatements(
  db: D1Database,
  snapshot: BookingDeleteSnapshot,
): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = []
  if (!snapshot?.booking?.id) return statements
  statements.push(insertRow(db, 'bookings', snapshot.booking))
  for (const device of snapshot.devices ?? [])
    statements.push(
      db
        .prepare(
          `INSERT INTO booking_devices (booking_id, device_id, hourly_rate_minor)
           VALUES (?, ?, ?)`,
        )
        .bind(snapshot.booking.id, device.device_id, Number(device.hourly_rate_minor ?? 0)),
    )
  for (const payment of snapshot.payments ?? []) statements.push(insertRow(db, 'payments', payment))
  const loyalty = snapshot.loyalty
  if (loyalty?.ledger) statements.push(insertRow(db, 'loyalty_ledger', loyalty.ledger))
  // The card goes back to the exact balance it held, which is only right while
  // nothing else moved it; the owner can still correct the card by hand.
  if (loyalty?.card)
    statements.push(
      db
        .prepare(
          `UPDATE loyalty_customers SET stamps = ?, lifetime_stamps = ?, updated_at = ?
            WHERE id = ?`,
        )
        .bind(
          Number(loyalty.card.stamps ?? 0),
          Number(loyalty.card.lifetime_stamps ?? 0),
          nowIso(),
          loyalty.card.id,
        ),
    )
  return statements
}

export function registerBookingDelete(app: Hono<AppContext>) {
  app.delete('/api/bookings/:id', async (c) => {
    // Erasing a booking also erases money and points, so it is the owner's alone.
    if (c.get('staff').role !== 'superadmin')
      return fail(c, 403, 'role', 'Only the owner can delete a booking.')
    const id = c.req.param('id')
    const booking = await c.env.DB.prepare('SELECT * FROM bookings WHERE id = ?')
      .bind(id)
      .first<Row>()
    if (!booking) return fail(c, 404, 'booking', 'Booking not found.')

    // An open visit is money in progress; it has to be closed before the
    // booking it came from can disappear.
    const live = await c.env.DB.prepare(
      `SELECT id FROM play_sessions WHERE booking_id = ? AND status = 'open'`,
    )
      .bind(id)
      .first<{ id: string }>()
    if (live)
      return fail(c, 409, 'booking_live', 'This booking has an open session; close it first.')

    // Once the booking became a visit it owns a receipt, and deleting the
    // booking alone would leave that receipt (and its money) behind. The whole
    // visit has one erase, on the receipt.
    const receipt = await c.env.DB.prepare(
      `SELECT r.id FROM receipts r JOIN play_sessions ps ON ps.id = r.session_id
        WHERE ps.booking_id = ? LIMIT 1`,
    )
      .bind(id)
      .first<{ id: string }>()
    if (receipt)
      return fail(
        c,
        409,
        'booking_receipt',
        'This booking became a visit with a receipt; delete the receipt from Receipts (الفواتير).',
      )

    const body = await c.req.json().catch(() => null)
    const reason =
      typeof body?.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 200)
        : null

    const devices = await c.env.DB.prepare(
      'SELECT device_id, hourly_rate_minor FROM booking_devices WHERE booking_id = ?',
    )
      .bind(id)
      .all<Row>()
    const payments = await c.env.DB.prepare('SELECT * FROM payments WHERE booking_id = ?')
      .bind(id)
      .all<Row>()
    const ledger = await c.env.DB.prepare(
      `SELECT * FROM loyalty_ledger WHERE booking_id = ? AND kind = 'stamp'`,
    )
      .bind(id)
      .first<Row>()
    const card = ledger
      ? await c.env.DB.prepare(
          'SELECT id, stamps, lifetime_stamps FROM loyalty_customers WHERE id = ?',
        )
          .bind(ledger.customer_id)
          .first<{ id: string; stamps: number; lifetime_stamps: number }>()
      : null

    // The visit is worth the same points whether it stamped at creation or when
    // it was honored, so the booking's own duration says what to take back.
    const settings = await getSettings(c.env.DB)
    const bookedMinutes = Math.max(
      0,
      Math.round((Date.parse(String(booking.ends_at)) - Date.parse(String(booking.starts_at))) / 60_000),
    )
    const earned =
      ledger && settings ? planPoints(loyaltyProgram(settings), bookedMinutes, 0, 0).pointsAwarded : 0

    const snapshot: BookingDeleteSnapshot = {
      reason,
      booking,
      devices: devices.results ?? [],
      payments: payments.results ?? [],
      loyalty: ledger
        ? {
            ledger,
            card: card
              ? {
                  id: card.id,
                  stamps: Number(card.stamps ?? 0),
                  lifetime_stamps: Number(card.lifetime_stamps ?? 0),
                }
              : null,
          }
        : null,
    }

    const now = nowIso()
    const statements: D1PreparedStatement[] = [
      c.env.DB.prepare('DELETE FROM booking_devices WHERE booking_id = ?').bind(id),
      c.env.DB.prepare('DELETE FROM payments WHERE booking_id = ?').bind(id),
      // A closed session keeps its own history; it only loses the booking link.
      c.env.DB.prepare('UPDATE play_sessions SET booking_id = NULL WHERE booking_id = ?').bind(id),
    ]
    if (ledger) {
      statements.push(c.env.DB.prepare('DELETE FROM loyalty_ledger WHERE id = ?').bind(ledger.id))
      // The card loses the points this visit added. A reward the visit completed
      // stays: it may already have been spent on a ticket.
      if (card && earned > 0)
        statements.push(
          c.env.DB.prepare(
            `UPDATE loyalty_customers
                SET stamps = MAX(0, stamps - ?), lifetime_stamps = MAX(0, lifetime_stamps - ?),
                    updated_at = ?
              WHERE id = ?`,
          ).bind(earned, earned, now, card.id),
        )
    }
    statements.push(c.env.DB.prepare('DELETE FROM bookings WHERE id = ?').bind(id))

    try {
      await c.env.DB.batch(statements)
    } catch (error) {
      console.error('booking delete failed', error)
      return fail(c, 409, 'booking', 'Could not delete the booking. Please retry.')
    }
    await audit(c, 'booking.delete', 'bookings', id, snapshot, null)
    return c.json({ removed: true, code: booking.code })
  })
}
