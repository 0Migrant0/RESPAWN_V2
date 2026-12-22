// Sign-in log for the owner: every session records the browser's own device id,
// its user agent and the IP it came from. Admins can do everything else in the
// portal, but this log and the staff access rules stay with the owner.
import type { Hono } from 'hono'
import { fail, nowIso, audit, type AppContext } from './context'

type LogRow = {
  id: string
  staff_id: string
  device_id: string | null
  ip: string | null
  user_agent: string | null
  created_at: string
  last_seen_at: string
  expires_at: string
  revoked_at: string | null
  full_name: string
  role: string
}

export function registerDeviceLog(app: Hono<AppContext>) {
  app.get('/api/admin/login-log', async (c) => {
    if (c.get('staff').role !== 'superadmin')
      return fail(c, 403, 'role', 'Only the owner can read the sign-in log.')
    const now = nowIso()
    const rows = await c.env.DB.prepare(
      `SELECT ss.id, ss.staff_id, ss.device_id, ss.ip, ss.user_agent, ss.created_at,
              ss.last_seen_at, ss.expires_at, ss.revoked_at,
              s.full_name, s.role,
              (SELECT COUNT(*) FROM staff_sessions prev
                WHERE prev.staff_id = ss.staff_id AND prev.device_id IS NOT NULL
                  AND prev.device_id = ss.device_id AND prev.created_at < ss.created_at)
                AS seen_before
         FROM staff_sessions ss
         JOIN staff s ON s.id = ss.staff_id
        ORDER BY ss.created_at DESC
        LIMIT 200`,
    ).all<LogRow & { seen_before: number }>()

    return c.json({
      entries: (rows.results ?? []).map((row) => ({
        id: row.id,
        staffId: row.staff_id,
        staffName: row.full_name,
        role: row.role,
        deviceId: row.device_id,
        newDevice: Boolean(row.device_id) && Number(row.seen_before ?? 0) === 0,
        ip: row.ip,
        userAgent: row.user_agent,
        createdAt: row.created_at,
        lastSeenAt: row.last_seen_at,
        active: !row.revoked_at && row.expires_at > now,
      })),
    })
  })

  // Signing a device out is part of the same job: a shared account should stop
  // working the moment the owner sees it on a device it never used before.
  app.post('/api/admin/login-log/:id/revoke', async (c) => {
    if (c.get('staff').role !== 'superadmin')
      return fail(c, 403, 'role', 'Only the owner can end a sign-in.')
    const id = c.req.param('id')
    const row = await c.env.DB.prepare(
      'SELECT id, staff_id, device_id, revoked_at FROM staff_sessions WHERE id = ?',
    )
      .bind(id)
      .first<{ id: string; staff_id: string; device_id: string | null; revoked_at: string | null }>()
    if (!row) return fail(c, 404, 'session', 'That sign-in was not found.')
    if (row.revoked_at) return c.json({ ok: true })

    const now = nowIso()
    await c.env.DB.prepare('UPDATE staff_sessions SET revoked_at = ? WHERE id = ?')
      .bind(now, id)
      .run()
    await audit(c, 'session.revoke', 'staff_sessions', id, null, {
      staffId: row.staff_id,
      deviceId: row.device_id,
    })
    return c.json({ ok: true })
  })
}
