// Audit trail reader for admins and the owner, and the owner-only undo that
// reverses a destructive action for a week. Admins read the basic activity
// (who, what, when, devices, session length); the stored before/after payloads
// and the undo stay with the owner. Every mutation already writes audit_log;
// this file only exposes it and puts back what one of those actions took away.
import type { Hono } from 'hono'
import { canManage, fail, type AppContext } from './context'
import { auditStatement, getSettings } from './db'
import { dayStart } from './bookings'
import { localDate, shiftDate } from './billing'
import {
  bookingRestoreStatements,
  insertRow,
  type BookingDeleteSnapshot,
} from './bookingDelete'
import { receiptRestoreStatements, receiptUndoRestock, type ReceiptDeleteSnapshot } from './receiptDelete'
import {
  loyaltyCardRestoreStatements,
  type LoyaltyCardDeleteSnapshot,
} from './loyaltyDelete'
import type { StaffDeleteSnapshot } from './staffAdmin'

const DAY_MS = 86_400_000
/** A reversal is only safe while the rows around it still line up: one week. */
const UNDO_WINDOW_MS = 7 * DAY_MS
/** The trail keeps thirty full café days, then the rows are deleted for good. */
const RETENTION_DAYS = 30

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

/** SQLite has a limit on binds, so lookups go in small groups. */
const LOOKUP_CHUNK = 80

function chunk<T>(items: T[], size = LOOKUP_CHUNK): T[][] {
  const groups: T[][] = []
  for (let i = 0; i < items.length; i += size) groups.push(items.slice(i, i + size))
  return groups
}

type DeviceRefs = { ids: Set<string>; labels: Map<string, string> }

const DEVICE_KEY = /^device_?ids?$/i

/** Find every device id inside an audit payload, and any label kept with it. */
function collectDeviceRefs(value: unknown, refs: DeviceRefs, depth = 0): void {
  if (!value || typeof value !== 'object' || depth > 6) return
  if (Array.isArray(value)) {
    for (const item of value) collectDeviceRefs(item, refs, depth + 1)
    return
  }
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (DEVICE_KEY.test(key)) {
      const ids = Array.isArray(item) ? item : [item]
      for (const id of ids) if (typeof id === 'string' && id) refs.ids.add(id)
      continue
    }
    if (key === 'device' && item && typeof item === 'object' && !Array.isArray(item)) {
      const snapshot = item as Record<string, unknown>
      if (typeof snapshot.id === 'string' && snapshot.id) {
        refs.ids.add(snapshot.id)
        if (typeof snapshot.label === 'string' && snapshot.label)
          refs.labels.set(snapshot.id, snapshot.label)
      }
      continue
    }
    collectDeviceRefs(item, refs, depth + 1)
  }
}

const SESSION_KEY = /^session_?id$/i

/** Find every session id written inside an audit payload. */
function collectSessionRefs(value: unknown, ids: Set<string>, depth = 0): void {
  if (!value || typeof value !== 'object' || depth > 6) return
  if (Array.isArray(value)) {
    for (const item of value) collectSessionRefs(item, ids, depth + 1)
    return
  }
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (SESSION_KEY.test(key)) {
      if (typeof item === 'string' && item) ids.add(item)
      continue
    }
    collectSessionRefs(item, ids, depth + 1)
  }
}

/** Links from a record to the session it belongs to. */
async function linkedSessionIds(
  db: D1Database,
  sql: string,
  ids: string[],
): Promise<{ ownerId: string; sessionId: string }[]> {
  const links: { ownerId: string; sessionId: string }[] = []
  for (const part of chunk([...new Set(ids)])) {
    const marks = part.map(() => '?').join(',')
    const found = await db
      .prepare(sql.replace('$MARKS', marks))
      .bind(...part)
      .all<{ owner_id: string; session_id: string | null }>()
    for (const item of found.results ?? [])
      if (item.session_id) links.push({ ownerId: item.owner_id, sessionId: item.session_id })
  }
  return links
}

/** Links from a record to the devices it used: session, booking and queue rows. */
async function linkedDeviceIds(
  db: D1Database,
  sql: string,
  ids: string[],
): Promise<{ ownerId: string; deviceId: string }[]> {
  const links: { ownerId: string; deviceId: string }[] = []
  const unique = [...new Set(ids)]
  for (const part of chunk(unique)) {
    const marks = part.map(() => '?').join(',')
    const found = await db
      .prepare(sql.replace('$MARKS', marks))
      .bind(...part)
      .all<{ owner_id: string; device_id: string | null }>()
    for (const item of found.results ?? [])
      if (item.device_id) links.push({ ownerId: item.owner_id, deviceId: item.device_id })
  }
  return links
}

export function registerAuditLog(app: Hono<AppContext>) {
  app.get('/api/admin/audit', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can read the audit trail.')
    const isOwner = c.get('staff').role === 'superadmin'
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')

    const rawDays = Number(c.req.query('days') ?? 1)
    const days = Number.isInteger(rawDays) ? Math.min(RETENTION_DAYS, Math.max(1, rawDays)) : 1
    const action = (c.req.query('action') ?? '').trim().slice(0, 80)
    const q = (c.req.query('q') ?? '').trim().slice(0, 80)

    const today = localDate(settings)
    // Records expire after thirty full café days. The cutoff is the start of the
    // oldest kept day, so expiry moves by the calendar day, not by the hour.
    const keepFrom = shiftDate(today, -RETENTION_DAYS)
    await c.env.DB.prepare('DELETE FROM audit_log WHERE created_at < ?')
      .bind(dayStart(settings, keepFrom).toISOString())
      .run()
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

    const raw = (rows.results ?? []).map((row) => ({
      row,
      before: parsed(row.before_json),
      after: parsed(row.after_json),
    }))

    // Each entry carries the names of the devices it touched, so the page can
    // show them instead of a record number. The id can come from the payload,
    // or from the session, booking or queue row the entry points to.
    const refsByEntry = new Map<string, DeviceRefs>()
    const refsOf = (id: string) => {
      let refs = refsByEntry.get(id)
      if (!refs) {
        refs = { ids: new Set(), labels: new Map() }
        refsByEntry.set(id, refs)
      }
      return refs
    }
    for (const entry of raw) {
      const refs = refsOf(entry.row.id)
      collectDeviceRefs(entry.before, refs)
      collectDeviceRefs(entry.after, refs)
      if (entry.row.entity_type === 'devices' && entry.row.entity_id) {
        refs.ids.add(entry.row.entity_id)
        for (const snap of [entry.before, entry.after]) {
          const data = snap as Record<string, unknown> | null
          if (data && typeof data.label === 'string' && data.label)
            refs.labels.set(entry.row.entity_id, data.label)
          const device = data?.device as Record<string, unknown> | undefined
          if (device && typeof device.label === 'string' && device.label)
            refs.labels.set(entry.row.entity_id, device.label)
        }
      }
    }

    const entityIds = (type: string) =>
      raw.filter((entry) => entry.row.entity_type === type).map((entry) => entry.row.entity_id)
    const links = [
      ...(await linkedDeviceIds(
        c.env.DB,
        'SELECT session_id AS owner_id, device_id FROM session_devices WHERE session_id IN ($MARKS)',
        entityIds('play_sessions'),
      )),
      ...(await linkedDeviceIds(
        c.env.DB,
        'SELECT id AS owner_id, device_id FROM session_devices WHERE id IN ($MARKS)',
        entityIds('session_devices'),
      )),
      ...(await linkedDeviceIds(
        c.env.DB,
        'SELECT booking_id AS owner_id, device_id FROM booking_devices WHERE booking_id IN ($MARKS)',
        entityIds('bookings'),
      )),
      ...(await linkedDeviceIds(
        c.env.DB,
        'SELECT id AS owner_id, device_id FROM queue_entries WHERE device_id IS NOT NULL AND id IN ($MARKS)',
        entityIds('queue_entries'),
      )),
    ]
    const entryOfLink = new Map<string, string[]>()
    for (const entry of raw) {
      const ids = entryOfLink.get(entry.row.entity_id)
      if (ids) ids.push(entry.row.id)
      else entryOfLink.set(entry.row.entity_id, [entry.row.id])
    }
    for (const link of links) {
      for (const entryId of entryOfLink.get(link.ownerId) ?? [])
        refsOf(entryId).ids.add(link.deviceId)
    }

    const allDeviceIds = new Set<string>()
    for (const refs of refsByEntry.values()) for (const id of refs.ids) allDeviceIds.add(id)
    const labelById = new Map<string, string>()
    for (const part of chunk([...allDeviceIds])) {
      const marks = part.map(() => '?').join(',')
      const found = await c.env.DB.prepare(`SELECT id, label FROM devices WHERE id IN (${marks})`)
        .bind(...part)
        .all<{ id: string; label: string }>()
      for (const device of found.results ?? []) labelById.set(device.id, device.label)
    }

    // The session behind each entry gives the popup its times and length.
    const sessionsByEntry = new Map<string, Set<string>>()
    const sessionsOf = (id: string) => {
      let set = sessionsByEntry.get(id)
      if (!set) {
        set = new Set()
        sessionsByEntry.set(id, set)
      }
      return set
    }
    for (const entry of raw) {
      const set = sessionsOf(entry.row.id)
      if (entry.row.entity_type === 'play_sessions' && entry.row.entity_id)
        set.add(entry.row.entity_id)
      collectSessionRefs(entry.before, set)
      collectSessionRefs(entry.after, set)
    }
    const sessionLinks = [
      ...(await linkedSessionIds(
        c.env.DB,
        'SELECT id AS owner_id, session_id FROM session_devices WHERE session_id IS NOT NULL AND id IN ($MARKS)',
        entityIds('session_devices'),
      )),
      ...(await linkedSessionIds(
        c.env.DB,
        'SELECT id AS owner_id, session_id FROM orders WHERE session_id IS NOT NULL AND id IN ($MARKS)',
        entityIds('orders'),
      )),
      ...(await linkedSessionIds(
        c.env.DB,
        'SELECT oi.id AS owner_id, o.session_id AS session_id FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.session_id IS NOT NULL AND oi.id IN ($MARKS)',
        entityIds('order_items'),
      )),
      ...(await linkedSessionIds(
        c.env.DB,
        'SELECT id AS owner_id, session_id FROM payments WHERE session_id IS NOT NULL AND id IN ($MARKS)',
        entityIds('payments'),
      )),
      ...(await linkedSessionIds(
        c.env.DB,
        'SELECT id AS owner_id, session_id FROM receipts WHERE session_id IS NOT NULL AND id IN ($MARKS)',
        entityIds('receipts'),
      )),
      ...(await linkedSessionIds(
        c.env.DB,
        'SELECT id AS owner_id, session_id FROM coupon_redemptions WHERE session_id IS NOT NULL AND id IN ($MARKS)',
        entityIds('coupon_redemptions'),
      )),
    ]
    for (const link of sessionLinks) {
      for (const entryId of entryOfLink.get(link.ownerId) ?? [])
        sessionsOf(entryId).add(link.sessionId)
    }

    // The booking behind each booking entry gives the popup its start and end
    // time, for admins as well as the owner.
    type BookingTimes = { startsAt: string; endsAt: string }
    const isoText = (value: unknown) => (typeof value === 'string' && value ? value : null)
    const bookingTimesFrom = (value: unknown): BookingTimes | null => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return null
      const data = value as Record<string, unknown>
      const nested =
        data.booking && typeof data.booking === 'object' && !Array.isArray(data.booking)
          ? (data.booking as Record<string, unknown>)
          : null
      const startsAt =
        isoText(data.startIso) ??
        isoText(data.startsAt) ??
        isoText(data.starts_at) ??
        isoText(nested?.starts_at) ??
        isoText(nested?.startsAt)
      const endsAt =
        isoText(data.endIso) ??
        isoText(data.endsAt) ??
        isoText(data.ends_at) ??
        isoText(nested?.ends_at) ??
        isoText(nested?.endsAt)
      return startsAt && endsAt ? { startsAt, endsAt } : null
    }
    const bookingTimesByEntry = new Map<string, BookingTimes>()
    const missingBookingIds = new Set<string>()
    for (const entry of raw) {
      if (entry.row.entity_type !== 'bookings') continue
      const times = bookingTimesFrom(entry.after) ?? bookingTimesFrom(entry.before)
      if (times) bookingTimesByEntry.set(entry.row.id, times)
      else if (entry.row.entity_id) missingBookingIds.add(entry.row.entity_id)
    }
    const bookingTimesById = new Map<string, BookingTimes>()
    for (const part of chunk([...missingBookingIds])) {
      const marks = part.map(() => '?').join(',')
      const found = await c.env.DB.prepare(
        `SELECT id, starts_at, ends_at FROM bookings WHERE id IN (${marks})`,
      )
        .bind(...part)
        .all<{ id: string; starts_at: string; ends_at: string }>()
      for (const booking of found.results ?? [])
        bookingTimesById.set(booking.id, {
          startsAt: booking.starts_at,
          endsAt: booking.ends_at,
        })
    }

    const allSessionIds = new Set<string>()
    for (const set of sessionsByEntry.values()) for (const id of set) allSessionIds.add(id)
    type SessionRow = {
      id: string
      started_at: string
      ended_at: string | null
      billed_minutes: number | null
    }
    const sessionById = new Map<string, SessionRow>()
    for (const part of chunk([...allSessionIds])) {
      const marks = part.map(() => '?').join(',')
      const found = await c.env.DB.prepare(
        `SELECT id, started_at, ended_at, billed_minutes FROM play_sessions WHERE id IN (${marks})`,
      )
        .bind(...part)
        .all<SessionRow>()
      for (const session of found.results ?? []) sessionById.set(session.id, session)
    }
    const nowMs = Date.now()

    return c.json({
      days,
      from,
      to: today,
      timezone: settings.timezone,
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
      entries: raw.map(({ row, before, after }) => {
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
        const refs = refsByEntry.get(row.id)
        const devices: string[] = []
        for (const id of refs?.ids ?? []) {
          const label = labelById.get(id) ?? refs?.labels.get(id)
          if (label && !devices.includes(label)) devices.push(label)
        }
        const sessionInfo = (() => {
          for (const id of sessionsOf(row.id)) {
            const found = sessionById.get(id)
            if (!found) continue
            const start = Date.parse(found.started_at)
            if (Number.isNaN(start)) continue
            const live = !found.ended_at
            const end = found.ended_at ? Date.parse(found.ended_at) : NaN
            const minutes = live
              ? Math.max(0, Math.round((nowMs - start) / 60_000))
              : found.billed_minutes ??
                (Number.isNaN(end) ? 0 : Math.max(0, Math.round((end - start) / 60_000)))
            return {
              startedAt: found.started_at,
              endedAt: found.ended_at,
              minutes,
              billedMinutes: found.billed_minutes,
              live,
            }
          }
          // A closed session removed by a delete still carries its billed length.
          const data = after as Record<string, unknown> | null
          if (row.action === 'session.close' && typeof data?.minutes === 'number')
            return {
              startedAt: null,
              endedAt: null,
              minutes: data.minutes,
              billedMinutes: data.minutes,
              live: false,
            }
          return null
        })()
        return {
          id: row.id,
          actorName: row.actor_name,
          actorRole: row.actor_role,
          action: row.action,
          entityType: row.entity_type,
          entityId: row.entity_id,
          devices,
          bookingInfo:
            row.entity_type === 'bookings'
              ? (bookingTimesByEntry.get(row.id) ?? bookingTimesById.get(row.entity_id) ?? null)
              : null,
          sessionInfo,
          // Critical data is owner-only: admins get the activity without the
          // stored payloads and cannot undo it.
          before: isOwner ? before : null,
          after: isOwner ? after : null,
          createdAt: row.created_at,
          undoable:
            isOwner &&
            UNDOABLE.has(row.action) &&
            withinWindow(row.created_at, row.undone_at) &&
            restorable,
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
    let receiptSnapshot: ReceiptDeleteSnapshot | null = null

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
      receiptSnapshot = snapshot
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
    // A restored receipt is a sale again: the tracked stock it carries is taken back.
    if (receiptSnapshot) await receiptUndoRestock(c.env.DB, receiptSnapshot, staff.id)
    return c.json({ undone: true, action: row.action })
  })
}
