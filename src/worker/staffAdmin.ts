// Staff management: the owner creates admins (e-mail + password) and employees
// (username + PIN), resets their secrets, changes roles and suspends or archives
// accounts. Every mutation is audited without ever storing a secret in the log.
import type { Hono } from 'hono'
import { canManage, fail, nowIso, audit, type AppContext } from './context'
import { hashSecret } from './auth'

type StaffStatus = 'active' | 'suspended' | 'archived'
type TargetRole = 'admin' | 'employee'

type StaffRecord = {
  id: string
  full_name: string
  role: 'superadmin' | 'admin' | 'employee'
  login_kind: 'email' | 'username'
  email: string | null
  username: string | null
  password_hash: string | null
  pin_hash: string | null
  phone: string | null
  status: StaffStatus
  failed_attempts: number
  locked_until: string | null
  last_login_at: string | null
  created_at: string
}

type StaffRowView = StaffRecord & { live_sessions: number }

/** What the audit keeps about a removed account, and what its undo puts back. */
export type StaffDeleteSnapshot = {
  id: string
  fullName: string
  role: string
  loginKind: string
  email: string | null
  username: string | null
  phone: string | null
  status: string
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/
const PIN_RE = /^\d{4,8}$/
const PHONE_RE = /^[+\d\s()-]{3,30}$/
const STATUSES: StaffStatus[] = ['active', 'suspended', 'archived']

const isOwner = (staff: { role: string }) => staff.role === 'superadmin'

const staffSelect = `
  SELECT s.id, s.full_name, s.role, s.login_kind, s.email, s.username,
         s.password_hash, s.pin_hash, s.phone, s.status, s.failed_attempts,
         s.locked_until, s.last_login_at, s.created_at,
         (SELECT COUNT(*) FROM staff_sessions ss
           WHERE ss.staff_id = s.id AND ss.revoked_at IS NULL AND ss.expires_at > ?) AS live_sessions
    FROM staff s`

const staffView = (row: StaffRowView, now: string) => ({
  id: row.id,
  fullName: row.full_name,
  role: row.role,
  loginKind: row.login_kind,
  email: row.email,
  username: row.username,
  phone: row.phone,
  status: row.status,
  lastLoginAt: row.last_login_at,
  locked: Boolean(row.locked_until && row.locked_until > now),
  liveSessions: Number(row.live_sessions ?? 0),
  createdAt: row.created_at,
})

/** Audit summary: identity and access only, never a hash or a secret. */
const summary = (row: StaffRecord) => ({
  fullName: row.full_name,
  role: row.role,
  loginKind: row.login_kind,
  email: row.email,
  username: row.username,
  phone: row.phone,
  status: row.status,
})

async function loadStaff(db: D1Database, id: string, now: string) {
  const row = await db
    .prepare(`${staffSelect} WHERE s.id = ? AND s.deleted_at IS NULL`)
    .bind(now, id)
    .first<StaffRowView>()
  return row ? staffView(row, now) : null
}

async function taken(
  db: D1Database,
  column: 'email' | 'username',
  value: string,
  excludeId: string | null,
) {
  const row = await db
    .prepare(
      `SELECT id FROM staff WHERE ${column} = ? AND deleted_at IS NULL
        ${excludeId ? 'AND id <> ?' : ''}`,
    )
    .bind(...(excludeId ? [value, excludeId] : [value]))
    .first<{ id: string }>()
  return Boolean(row)
}

export function registerStaffAdmin(app: Hono<AppContext>) {
  // The owner sees every account, including archived ones.
  app.get('/api/admin/staff', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can see staff.')
    const now = nowIso()
    const rows = await c.env.DB.prepare(
      `${staffSelect}
        WHERE s.deleted_at IS NULL
        ORDER BY CASE s.role WHEN 'superadmin' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,
                 s.full_name COLLATE NOCASE`,
    )
      .bind(now)
      .all<StaffRowView>()
    return c.json({ staff: (rows.results ?? []).map((row) => staffView(row, now)) })
  })

  app.post('/api/admin/staff', async (c) => {
    const actor = c.get('staff')
    if (!canManage(actor)) return fail(c, 403, 'role', 'Only an admin can add staff.')
    const body = await c.req.json().catch(() => null)
    if (!body) return fail(c, 400, 'body', 'Send the staff details.')

    const role: TargetRole | null =
      body.role === 'admin' ? 'admin' : body.role === 'employee' ? 'employee' : null
    if (!role) return fail(c, 400, 'role', 'Choose admin or employee.')
    if (role === 'admin' && !isOwner(actor))
      return fail(c, 403, 'role', 'Only the owner can add an admin.')

    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : ''
    const phone = typeof body.phone === 'string' ? body.phone.trim() : ''
    if (fullName.length < 2 || fullName.length > 80)
      return fail(c, 400, 'name', 'Enter the staff name.')
    if (phone && (phone.length > 30 || !PHONE_RE.test(phone)))
      return fail(c, 400, 'phone', 'Enter a valid phone number.')

    let loginKind: 'email' | 'username' = 'email'
    let email: string | null = null
    let username: string | null = null
    let passwordHash: string | null = null
    let pinHash: string | null = null

    if (role === 'admin') {
      const candidate = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
      const password = typeof body.password === 'string' ? body.password : ''
      if (!EMAIL_RE.test(candidate) || candidate.length > 160)
        return fail(c, 400, 'email', 'Enter a valid e-mail address for the admin.')
      if (password.length < 8 || password.length > 200)
        return fail(c, 400, 'password', 'Use at least 8 characters.')
      if (await taken(c.env.DB, 'email', candidate, null))
        return fail(c, 409, 'email_taken', 'That e-mail is already used by another account.')
      email = candidate
      passwordHash = await hashSecret(password)
    } else {
      loginKind = 'username'
      const candidate = typeof body.username === 'string' ? body.username.trim().toLowerCase() : ''
      const pin = typeof body.pin === 'string' ? body.pin : ''
      if (!USERNAME_RE.test(candidate))
        return fail(
          c,
          400,
          'username',
          'Use 3 to 32 lowercase letters, digits, dot, dash or underscore.',
        )
      if (!PIN_RE.test(pin)) return fail(c, 400, 'pin', 'The PIN is 4 to 8 digits.')
      if (await taken(c.env.DB, 'username', candidate, null))
        return fail(c, 409, 'username_taken', 'That username is already used by another account.')
      username = candidate
      pinHash = await hashSecret(pin)
    }

    const id = crypto.randomUUID()
    const now = nowIso()
    try {
      await c.env.DB.prepare(
        `INSERT INTO staff
           (id, full_name, role, login_kind, email, username, password_hash, pin_hash,
            phone, status, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
      )
        .bind(
          id,
          fullName,
          role,
          loginKind,
          email,
          username,
          passwordHash,
          pinHash,
          phone || null,
          actor.id,
          now,
          now,
        )
        .run()
    } catch {
      return fail(c, 409, 'taken', 'That e-mail or username is already used.')
    }

    await audit(c, 'staff.create', 'staff', id, null, {
      fullName,
      role,
      loginKind,
      email,
      username,
      phone: phone || null,
      status: 'active',
    })
    return c.json({ staff: await loadStaff(c.env.DB, id, now) }, 201)
  })

  // Name, role, login identifier, secret, status. Changing the role re-provisions
  // the login kind, so it needs the matching secret (password for admin, PIN for
  // employee). Resetting a secret, changing the role or suspending the account
  // revokes every live session for that person.
  app.patch('/api/admin/staff/:id', async (c) => {
    const actor = c.get('staff')
    if (!canManage(actor)) return fail(c, 403, 'role', 'Only an admin can change staff.')
    const id = c.req.param('id')
    const target = await c.env.DB.prepare(
      'SELECT * FROM staff WHERE id = ? AND deleted_at IS NULL',
    )
      .bind(id)
      .first<StaffRecord>()
    if (!target) return fail(c, 404, 'staff', 'Staff member not found.')
    if (target.role === 'superadmin')
      return fail(c, 409, 'owner_locked', 'The owner account cannot be changed from here.')
    if (target.id === actor.id)
      return fail(c, 409, 'self_edit', 'Your own account cannot be changed from here.')
    // An admin reaches every screen, but never another admin's access.
    if (!isOwner(actor) && target.role !== 'employee')
      return fail(c, 403, 'role', 'An admin cannot change another admin.')

    const body = await c.req.json().catch(() => null)
    if (!body) return fail(c, 400, 'body', 'Send the changes.')
    const now = nowIso()

    const fullName = body.fullName === undefined ? target.full_name : String(body.fullName).trim()
    if (fullName.length < 2 || fullName.length > 80)
      return fail(c, 400, 'name', 'Enter the staff name.')

    const role = body.role === undefined ? target.role : body.role
    if (role !== 'admin' && role !== 'employee')
      return fail(c, 400, 'role', 'Choose admin or employee.')
    if (!isOwner(actor) && role !== 'employee')
      return fail(c, 403, 'role', 'An admin cannot grant admin access.')

    const status: StaffStatus = body.status === undefined ? target.status : body.status
    if (!STATUSES.includes(status))
      return fail(c, 400, 'status', 'Choose active, suspended or archived.')

    const phone = body.phone === undefined ? target.phone ?? '' : String(body.phone).trim()
    if (phone && (phone.length > 30 || !PHONE_RE.test(phone)))
      return fail(c, 400, 'phone', 'Enter a valid phone number.')

    const kindChanged = target.login_kind !== (role === 'admin' ? 'email' : 'username')
    const password = typeof body.password === 'string' && body.password ? body.password : null
    const pin = typeof body.pin === 'string' && body.pin ? body.pin : null

    const sets: string[] = ['full_name = ?', 'role = ?', 'login_kind = ?', 'phone = ?', 'status = ?']
    const values: unknown[] = [
      fullName,
      role,
      role === 'admin' ? 'email' : 'username',
      phone || null,
      status,
    ]
    let lockCleared = false
    let secretReset = false

    if (role === 'admin') {
      const email =
        body.email === undefined
          ? target.login_kind === 'email'
            ? target.email ?? ''
            : ''
          : String(body.email).trim().toLowerCase()
      if (!EMAIL_RE.test(email) || email.length > 160)
        return fail(c, 400, 'email', 'Enter a valid e-mail address for the admin.')
      if (await taken(c.env.DB, 'email', email, id))
        return fail(c, 409, 'email_taken', 'That e-mail is already used by another account.')
      if (!password && (kindChanged || !target.password_hash))
        return fail(c, 400, 'password', 'Set a password when moving this account to an admin login.')
      sets.push('email = ?', 'username = NULL', 'pin_hash = NULL')
      values.push(email)
      if (password) {
        if (password.length < 8 || password.length > 200)
          return fail(c, 400, 'password', 'Use at least 8 characters.')
        sets.push('password_hash = ?')
        values.push(await hashSecret(password))
        secretReset = true
      }
    } else {
      const username =
        body.username === undefined
          ? target.login_kind === 'username'
            ? target.username ?? ''
            : ''
          : String(body.username).trim().toLowerCase()
      if (!USERNAME_RE.test(username))
        return fail(
          c,
          400,
          'username',
          'Use 3 to 32 lowercase letters, digits, dot, dash or underscore.',
        )
      if (await taken(c.env.DB, 'username', username, id))
        return fail(c, 409, 'username_taken', 'That username is already used by another account.')
      if (!pin && (kindChanged || !target.pin_hash))
        return fail(c, 400, 'pin', 'Set a PIN when moving this account to an employee login.')
      sets.push('username = ?', 'email = NULL', 'password_hash = NULL')
      values.push(username)
      if (pin) {
        if (!PIN_RE.test(pin)) return fail(c, 400, 'pin', 'The PIN is 4 to 8 digits.')
        sets.push('pin_hash = ?')
        values.push(await hashSecret(pin))
        secretReset = true
      }
    }

    if (secretReset || status === 'active') {
      sets.push('failed_attempts = 0', 'locked_until = NULL')
      lockCleared = true
    }
    sets.push('updated_at = ?')
    values.push(now, id)

    const revokeSessions = status !== 'active' || kindChanged || secretReset
    const statements = [
      c.env.DB.prepare(`UPDATE staff SET ${sets.join(', ')} WHERE id = ?`).bind(...values),
    ]
    if (revokeSessions)
      statements.push(
        c.env.DB.prepare(
          'UPDATE staff_sessions SET revoked_at = ? WHERE staff_id = ? AND revoked_at IS NULL',
        ).bind(now, id),
      )
    try {
      await c.env.DB.batch(statements)
    } catch {
      return fail(c, 409, 'staff_update', 'Could not save the account. Check the login details.')
    }

    await audit(c, secretReset ? 'staff.reset' : 'staff.update', 'staff', id, summary(target), {
      fullName,
      role,
      loginKind: role === 'admin' ? 'email' : 'username',
      email: role === 'admin' ? (body.email === undefined ? target.email : body.email) : null,
      username:
        role === 'employee' ? (body.username === undefined ? target.username : body.username) : null,
      phone: phone || null,
      status,
      secretReset,
      lockCleared,
      sessionsRevoked: revokeSessions,
    })
    return c.json({ staff: await loadStaff(c.env.DB, id, now) })
  })

  // The owner removes an account: the person stops signing in and leaves the
  // staff list, while the receipts, payments and audit rows that name them stay
  // as they are. The sign-in identifier moves to a retired one, so the real
  // address or username can be used by a new account.
  app.delete('/api/admin/staff/:id', async (c) => {
    const actor = c.get('staff')
    if (!isOwner(actor))
      return fail(c, 403, 'role', 'Only the owner can remove a staff account.')
    const id = c.req.param('id')
    const target = await c.env.DB.prepare(
      'SELECT * FROM staff WHERE id = ? AND deleted_at IS NULL',
    )
      .bind(id)
      .first<StaffRecord>()
    if (!target) return fail(c, 404, 'staff', 'Staff member not found.')
    if (target.role === 'superadmin')
      return fail(c, 409, 'owner_locked', 'The owner account cannot be removed.')
    if (target.id === actor.id)
      return fail(c, 409, 'self_delete', 'Your own account cannot be removed.')

    const body = await c.req.json().catch(() => null)
    const reason =
      typeof body?.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 200)
        : null

    const snapshot: StaffDeleteSnapshot = {
      id: target.id,
      fullName: target.full_name,
      role: target.role,
      loginKind: target.login_kind,
      email: target.email,
      username: target.username,
      phone: target.phone,
      status: target.status,
    }
    const now = nowIso()
    // The row keeps an identifier because the staff CHECK needs one, but a
    // retired one: no sign-in matches it and the real one is free again.
    const retired = `deleted.${target.id}`
    const statements = [
      c.env.DB.prepare(
        `UPDATE staff
            SET deleted_at = ?, status = 'archived',
                email = CASE WHEN email IS NULL THEN NULL ELSE ? END,
                username = CASE WHEN username IS NULL THEN NULL ELSE ? END,
                failed_attempts = 0, locked_until = NULL, updated_at = ?
          WHERE id = ?`,
      ).bind(now, retired, retired, now, target.id),
      c.env.DB.prepare(
        'UPDATE staff_sessions SET revoked_at = ? WHERE staff_id = ? AND revoked_at IS NULL',
      ).bind(now, target.id),
    ]
    try {
      await c.env.DB.batch(statements)
    } catch (error) {
      console.error('staff delete failed', error)
      return fail(c, 409, 'staff_delete', 'Could not remove the account. Please retry.')
    }
    await audit(c, 'staff.delete', 'staff', target.id, snapshot, {
      removed: true,
      reason,
      loginKind: target.login_kind,
    })
    return c.json({ removed: true, id: target.id })
  })
}
