// Owner-only removal of a loyalty card: the card itself, its ledger and every
// desk row that points at it. The rest is history — a visit keeps the name typed
// at the door and a receipt keeps what was paid — but nothing may keep a link to
// a card that is gone. The audit entry carries the whole card and its ledger, so
// the owner can put it back for seven days.
import type { Hono } from 'hono'
import { audit, fail, type AppContext } from './context'
import { insertRow } from './bookingDelete'

type Row = Record<string, unknown>

export type LoyaltyCardDeleteSnapshot = {
  reason: string | null
  card: Row
  ledger: Row[]
}

/** The statements that bring a deleted card back, for the audit undo. */
export function loyaltyCardRestoreStatements(
  db: D1Database,
  snapshot: LoyaltyCardDeleteSnapshot,
): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = []
  if (!snapshot?.card?.id) return statements
  statements.push(insertRow(db, 'loyalty_customers', snapshot.card))
  for (const entry of snapshot.ledger ?? [])
    statements.push(insertRow(db, 'loyalty_ledger', entry))
  return statements
}

export function registerLoyaltyDelete(app: Hono<AppContext>) {
  app.delete('/api/loyalty/customers/:id', async (c) => {
    // A card is a person's history and their unspent rewards, so erasing it is
    // the owner's alone; an admin can still block a card from the desk.
    if (c.get('staff').role !== 'superadmin')
      return fail(c, 403, 'role', 'Only the owner can delete a loyalty card.')
    const id = c.req.param('id')
    const card = await c.env.DB.prepare('SELECT * FROM loyalty_customers WHERE id = ?')
      .bind(id)
      .first<Row>()
    if (!card) return fail(c, 404, 'loyalty_card', 'Loyalty card not found.')

    const body = await c.req.json().catch(() => null)
    const reason =
      typeof body?.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 200)
        : null

    const ledger = await c.env.DB.prepare(
      'SELECT * FROM loyalty_ledger WHERE customer_id = ? ORDER BY created_at',
    )
      .bind(id)
      .all<Row>()

    const snapshot: LoyaltyCardDeleteSnapshot = {
      reason,
      card,
      ledger: ledger.results ?? [],
    }

    // The links go first: the references are plain foreign keys, so a card row
    // cannot leave while a booking, session, receipt or queue entry still names
    // it. Each of those rows keeps its own record of who the customer was.
    try {
      await c.env.DB.batch([
        c.env.DB.prepare(
          'UPDATE bookings SET loyalty_customer_id = NULL WHERE loyalty_customer_id = ?',
        ).bind(id),
        c.env.DB.prepare(
          'UPDATE play_sessions SET loyalty_customer_id = NULL WHERE loyalty_customer_id = ?',
        ).bind(id),
        c.env.DB.prepare(
          'UPDATE receipts SET loyalty_customer_id = NULL WHERE loyalty_customer_id = ?',
        ).bind(id),
        c.env.DB.prepare(
          'UPDATE queue_entries SET loyalty_customer_id = NULL WHERE loyalty_customer_id = ?',
        ).bind(id),
        c.env.DB.prepare('DELETE FROM loyalty_ledger WHERE customer_id = ?').bind(id),
        c.env.DB.prepare('DELETE FROM loyalty_customers WHERE id = ?').bind(id),
      ])
    } catch (error) {
      console.error('loyalty card delete failed', error)
      return fail(c, 409, 'loyalty_card', 'Could not delete the loyalty card. Please retry.')
    }
    await audit(c, 'loyalty.card_delete', 'loyalty_customers', id, snapshot, null)
    return c.json({ removed: true, name: card.name, cardCode: card.card_code })
  })
}
