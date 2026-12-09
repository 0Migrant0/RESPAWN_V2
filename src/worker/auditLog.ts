// Owner-only audit trail reader, and the undo that reverses a destructive
// action for a week. Every mutation already writes audit_log; this file only
// exposes it and puts back what one of those actions took away.
import type { Hono } from 'hono'
import { fail, type AppContext } from './context'
import { auditStatement, getSettings } from './db'
import { dayStart } from './bookings'
import { localDate } from './billing'
import {
  bookingRestoreStatements,
  insertRow,
  type BookingDeleteSnapshot,
} from './bookingDelete'
import { receiptRestoreStatements, type ReceiptDeleteSnapshot } from './receiptDelete'
import {
  loyaltyCardRestoreStatements,
  type LoyaltyCardDeleteSnapshot,
} from './loyaltyDelete'
import type { StaffDeleteSnapshot } from './staffAdmin'

const DAY_MS = 86_400_000
/** A reversal is only safe while the rows around it still line up: one week. */
const UNDO_WINDOW_MS = 7 * DAY_MS

/** The destructive actions the audit page can put back. */
const UNDOABLE = new Set([
  'booking.delete',
  'receipt.delete',
  'staff.delete',
  'product.delete',
  'coupon.delete',
  'device.remove',
  'table.remove',
  'loyalty.card_delete',
])

function shiftDate(date: string, days: number): string {
  const at = new Date(`${date}T12:00:00Z`)
  at.setUTCDate(at.getUTCDate() + days)
  return at.toISOString().slice(0, 10)
}

function parsed(raw: string | null): unknown {
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function withinWindow(createdAt: string, undoneAt: string | null): boolean {
  return !undoneAt && Date.now() - Date.parse(createdAt) <= UNDO_WINDOW_MS
}

export function registerAuditLog(app: Hono<AppContext>) {
  app.get('/api/admin/audit', async (c) => {
    if (c.get('staff').role !== 'superadmin')
      return fail(c, 403, 'role', 'Only the owner can read the audit trail.')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')

    const rawDays = Number(c.req.query('days') ?? 1)
    const days = Number.isInteger(rawDays) ? Math.min(90, Math.max(1, rawDays)) : 1
    const action = (c.req.query('action') ?? '').trim().slice(0, 80)
    const q = (c.req.query('q') ?? '').trim().slice(0, 80)

    const today = localDate(settings)
    const from = shiftDate(today, -(days - 1))
    const startIso = dayStart(settings, from).toISOString()
    const endIso = new Date(dayStart(settings, today).getTime() + DAY_MS).toISOString()

    const where = ['a.created_at >= ?', 'a.created_at < ?']
    const binds: unknown[] = [startIso, endIso]
    if (action) {
      where.push('a.action LIKE ?')
      binds.push(`%${action}%`)
    }
    if (q) {
      // The desk searches by the person who did it or by the record number.
      where.push('(a.entity_id LIKE ? OR a.action LIKE ? OR s.full_name LIKE ?)')
      binds.push(`%${q}%`, `%${q}%`, `%${q}%`)
    }

    const rows = await c.env.DB.prepare(
      `SELECT a.id, a.action, a.entity_type, a.entity_id, a.before_json,
              a.after_json, a.actor_role, a.created_at, a.undone_at,
              s.full_name AS actor_name
         FROM audit_log a
         LEFT JOIN staff s ON s.id = a.actor_id
        WHERE ${where.join(' AND ')}
        ORDER BY a.created_at DESC
        LIMIT 300`,
    )
      .bind(...binds)
      .all<{
        id: string
        action: string
        entity_type: string
        entity_id: string
        before_json: string | null
        after_json: string | null
        actor_role: string | null
        created_at: string
        undone_at: string | null
        actor_name: string | null
      }>()

    return c.json({
      days,
      from,
      to: today,
      timezone: settings.timezone,
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
      entries: (rows.results ?? []).map((row) => {
        const before = parsed(row.before_json)
        // A delete can only be reversed while its snapshot is in the entry; a
        // missing snapshot means there is nothing to put back.
        const restorable = (() => {
          if (row.action === 'booking.delete')
            return Boolean((before as BookingDeleteSnapshot | null)?.booking?.id)
          if (row.action === 'receipt.delete')
            return Boolean((before as ReceiptDeleteSnapshot | null)?.receipts?.length)
          if (row.action === 'staff.delete')
            return Boolean((before as StaffDeleteSnapshot | null)?.id)
          if (row.action === 'loyalty.card_delete')
            return Boolean((before as LoyaltyCardDeleteSnapshot | null)?.card?.id)
          return true
        })()
        return {
          id: row.id,
          actorName: row.actor_name,
          actorRole: row.actor_role,
          action: row.action,
          entityType: row.entity_type,
          entityId: row.entity_id,
          before,
          after: parsed(row.after_json),
          createdAt: row.created_at,
          undoable:
            UNDOABLE.has(row.action) && withinWindow(row.created_at, row.undone_at) && restorable,
          undoneAt: row.undone_at,
        }
      }),
    })
  })

  app.post('/api/admin/audit/:id/undo', async (c) => {
    const staff = c.get('staff')
    if (staff.role !== 'superadmin')
      return fail(c, 403, 'role', 'Only the owner can undo an action.')
    const row = await c.env.DB.prepare(
      `SELECT id, action, entity_type, entity_id, before_json, created_at, undone_at
         FROM audit_log WHERE id = ?`,
    )
      .bind(c.req.param('id'))
      .first<{
        id: string
        action: string
        entity_type: string
        entity_id: string
        before_json: string | null
        created_at: string
        undone_at: string | null
      }>()
    if (!row) return fail(c, 404, 'audit', 'That audit entry was not found.')
    if (!UNDOABLE.has(row.action))
      return fail(c, 409, 'undo_kind', 'This action cannot be undone.')
    if (row.undone_at) return fail(c, 409, 'undo_done', 'This action was already undone.')
    if (Date.now() - Date.parse(row.created_at) > UNDO_WINDOW_MS)
      return fail(c, 409, 'undo_expired', 'Undo is only available for seven days.')

    const before = parsed(row.before_json)
    const now = new Date().toISOString()
    const statements: D1PreparedStatement[] = []

    if (row.action === 'booking.delete') {
      const snapshot = before as BookingDeleteSnapshot | null
      if (!snapshot?.booking?.id)
        return fail(c, 409, 'undo_data', 'This entry has no booking to restore.')
      // The code is the customer-facing handle: once another booking has taken
      // it, the old one cannot come back as it was.
      const clash = await c.env.DB.prepare(
        'SELECT 1 AS n FROM bookings WHERE id = ? OR code = ?',
      )
        .bind(row.entity_id, snapshot.booking.code)
        .first<{ n: number }>()
      if (clash)
        return fail(c, 409, 'undo_conflict', 'That booking code is now used by another booking.')
      statements.push(...bookingRestoreStatements(c.env.DB, snapshot))
    } else if (row.action === 'receipt.delete') {
      const snapshot = before as ReceiptDeleteSnapshot | null
      if (!snapshot?.receipts?.length)
        return fail(c, 409, 'undo_data', 'This entry has no receipt to restore.')
      // Receipt numbers are drawn from the day's sequence, so a number another
      // receipt has taken since cannot come back as it was.
      for (const receipt of snapshot.receipts) {
        const clash = await c.env.DB.prepare(
          `SELECT 1 AS n FROM receipts
            WHERE id = ? OR number = ? OR (seq_date = ? AND seq_no = ?)`,
        )
          .bind(receipt.id, receipt.number, receipt.seq_date, receipt.seq_no)
          .first<{ n: number }>()
        if (clash)
          return fail(
            c,
            409,
            'undo_conflict',
            'That receipt number has been reused by a newer receipt.',
          )
      }
      if (snapshot.booking) {
        const clash = await c.env.DB.prepare(
          'SELECT 1 AS n FROM bookings WHERE id = ? OR code = ?',
        )
          .bind(snapshot.booking.id, snapshot.booking.code)
          .first<{ n: number }>()
        if (clash)
          return fail(c, 409, 'undo_conflict', 'That booking code is now used by another booking.')
      }
      statements.push(...receiptRestoreStatements(c.env.DB, snapshot))
    } else if (row.action === 'loyalty.card_delete') {
      const snapshot = before as LoyaltyCardDeleteSnapshot | null
      if (!snapshot?.card?.id)
        return fail(c, 409, 'undo_data', 'This entry has no card to restore.')
      // A card comes back under its own code; another card that took it since
      // means this one cannot return as it was.
      const clash = await c.env.DB.prepare(
        'SELECT 1 AS n FROM loyalty_customers WHERE id = ? OR card_code = ?',
      )
        .bind(snapshot.card.id, snapshot.card.card_code)
        .first<{ n: number }>()
      if (clash)
        return fail(c, 409, 'undo_conflict', 'That card code is now used by another card.')
      statements.push(...loyaltyCardRestoreStatements(c.env.DB, snapshot))
    } else if (row.action === 'staff.delete') {
      const snapshot = before as StaffDeleteSnapshot | null
      if (!snapshot?.id)
        return fail(c, 409, 'undo_data', 'This entry has no account to restore.')
      // The retired identifier was freed on purpose; if a new account took it,
      // the old one cannot come back under it.
      const clash = await c.env.DB.prepare(
        'SELECT 1 AS n FROM staff WHERE id <> ? AND (email = ? OR username = ?)',
      )
        .bind(snapshot.id, snapshot.email, snapshot.username)
        .first<{ n: number }>()
      if (clash)
        return fail(
          c,
          409,
          'undo_conflict',
          'That e-mail or username is now used by another account.',
        )
      statements.push(
        c.env.DB.prepare(
          `UPDATE staff
              SET email = ?, username = ?, login_kind = ?, status = ?,
                  deleted_at = NULL, failed_attempts = 0, locked_until = NULL, updated_at = ?
            WHERE id = ?`,
        ).bind(
          snapshot.email,
          snapshot.username,
          snapshot.loginKind,
          snapshot.status === 'suspended' ? 'suspended' : 'active',
          now,
          snapshot.id,
        ),
      )
    } else if (row.action === 'product.delete') {
      statements.push(
        c.env.DB.prepare(
          'UPDATE products SET deleted_at = NULL, available = 1, updated_at = ? WHERE id = ?',
        ).bind(now, row.entity_id),
      )
    } else if (row.action === 'coupon.delete') {
      statements.push(
        c.env.DB.prepare(
          'UPDATE coupons SET deleted_at = NULL, active = 1, updated_at = ? WHERE id = ?',
        ).bind(now, row.entity_id),
      )
    } else if (row.action === 'table.remove') {
      statements.push(
        c.env.DB.prepare(
          'UPDATE cafe_tables SET deleted_at = NULL, updated_at = ? WHERE id = ?',
        ).bind(now, row.entity_id),
      )
    } else if (row.action === 'device.remove') {
      const snapshot = before as { device?: Record<string, unknown>; tableId?: string | null } | null
      if (!snapshot?.device?.id)
        return fail(c, 409, 'undo_data', 'This entry has no device to restore.')
      statements.push(insertRow(c.env.DB, 'devices', snapshot.device))
      if (snapshot.tableId)
        statements.push(
          c.env.DB.prepare(
            'INSERT INTO cafe_table_devices (table_id, device_id) VALUES (?, ?)',
          ).bind(snapshot.tableId, snapshot.device.id),
        )
    }

    statements.push(
      c.env.DB.prepare('UPDATE audit_log SET undone_at = ?, undone_by = ? WHERE id = ?').bind(
        now,
        staff.id,
        row.id,
      ),
    )
    // The reversal is a movement of its own, so the trail keeps both halves.
    const reversal = await auditStatement(c.env.DB, {
      actorId: staff.id,
      actorRole: staff.role,
      actorName: staff.full_name,
      action: 'audit.undo',
      entityType: row.entity_type,
      entityId: row.entity_id,
      after: { of: row.action, entryId: row.id },
    })
    statements.push(reversal.statement)

    try {
      await c.env.DB.batch(statements)
    } catch (error) {
      console.error('audit undo failed', row.action, error)
      return fail(c, 409, 'undo_conflict', 'Could not undo this action.')
    }
    return c.json({ undone: true, action: row.action })
  })
}
