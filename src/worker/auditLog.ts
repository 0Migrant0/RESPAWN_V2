// Owner-only audit trail reader. Every mutation already writes audit_log; this
// route only exposes it, with a small day window and an optional action filter.
import type { Hono } from 'hono'
import { fail, type AppContext } from './context'
import { getSettings } from './db'
import { dayStart } from './bookings'
import { localDate } from './billing'

const DAY_MS = 86_400_000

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
      where.push('(a.entity_id LIKE ? OR a.action LIKE ?)')
      binds.push(`%${q}%`, `%${q}%`)
    }

    const rows = await c.env.DB.prepare(
      `SELECT a.id, a.action, a.entity_type, a.entity_id, a.before_json,
              a.after_json, a.actor_role, a.created_at, s.full_name AS actor_name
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
        actor_name: string | null
      }>()

    return c.json({
      days,
      from,
      to: today,
      timezone: settings.timezone,
      entries: (rows.results ?? []).map((row) => ({
        id: row.id,
        actorName: row.actor_name,
        actorRole: row.actor_role,
        action: row.action,
        entityType: row.entity_type,
        entityId: row.entity_id,
        before: parsed(row.before_json),
        after: parsed(row.after_json),
        createdAt: row.created_at,
      })),
    })
  })
}
