import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import {
  clearedCookie,
  hashSecret,
  lockMinutes,
  maxFailedAttempts,
  newToken,
  readCookie,
  sameOrigin,
  sessionCookie,
  sessionCookieName,
  sessionHours,
  sessionTokenHeader,
  sha256,
  verifySecret,
} from './auth'
import {
  countRows,
  ensureSchema,
  getSettings,
  publicStaff,
  writeAudit,
  type StaffRow,
} from './db'
import { fail, nowIso, type AppContext, type Fail } from './context'
import { registerStage1 } from './stage1'
import { registerStage2 } from './sessions'
import { registerStage3 } from './stage3'
import { registerStage4 } from './bookings'
import { registerBookingDelete } from './bookingDelete'
import { registerReceiptDelete } from './receiptDelete'
import { registerQueue } from './queue'
import { registerStaffAdmin } from './staffAdmin'
import { registerMenu } from './menu'
import { registerOrders } from './orders'
import { registerCoupons } from './coupons'
import { registerLoyalty } from './loyalty'
import { registerLoyaltyDelete } from './loyaltyDelete'
import { registerReports } from './reports'
import { registerDeviceLog } from './deviceLog'
import { registerAuditLog } from './auditLog'
import { registerBackup } from './backup'
import { registerInventory } from './inventory'
import { registerFinance } from './finance'
import { registerReset } from './reset'
import { ensureDeviceId } from './device'

function cookieFor(c: Context<AppContext>, token: string) {
  // appends, so the signed device cookie set for this sign-in survives too
  c.header('Set-Cookie', sessionCookie(token, c.req.raw), { append: true })
}

async function startSession(
  c: Context<AppContext>,
  staffId: string,
  deviceId: string | null,
): Promise<string> {
  const token = newToken()
  const tokenHash = await sha256(token)
  const now = new Date()
  const expires = new Date(now.getTime() + sessionHours * 3600_000)
  const ip =
    c.req.header('CF-Connecting-IP') || c.req.header('X-Forwarded-For') || undefined
  await c.env.DB.prepare(
    `INSERT INTO staff_sessions
       (id, staff_id, token_hash, created_at, last_seen_at, expires_at, ip, user_agent, device_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      crypto.randomUUID(),
      staffId,
      tokenHash,
      now.toISOString(),
      now.toISOString(),
      expires.toISOString(),
      ip ?? null,
      (c.req.header('User-Agent') || '').slice(0, 300),
      deviceId,
    )
    .run()
  return token
}

function sessionToken(c: Context<AppContext>): string | null {
  return readCookie(c.req.raw, sessionCookieName) || c.req.header(sessionTokenHeader) || null
}

async function currentStaff(c: Context<AppContext>): Promise<StaffRow | null> {
  const token = sessionToken(c)
  if (!token) return null
  const tokenHash = await sha256(token)
  const row = await c.env.DB.prepare(
    `SELECT s.* FROM staff_sessions ss
       JOIN staff s ON s.id = ss.staff_id
     WHERE ss.token_hash = ? AND ss.revoked_at IS NULL AND ss.expires_at > ?
       AND s.status = 'active' AND s.deleted_at IS NULL
       AND (s.password_hash IS NOT NULL OR s.pin_hash IS NOT NULL)`,
  )
    .bind(tokenHash, nowIso())
    .first<StaffRow>()
  if (!row) return null
  await c.env.DB.prepare('UPDATE staff_sessions SET last_seen_at = ? WHERE token_hash = ?')
    .bind(nowIso(), tokenHash)
    .run()
  return row
}

/**
 * A row can only sign in with a password or a PIN. An older build kept its
 * employees in this table with neither, so those rows are not portal accounts
 * and never make the portal look as if an owner were already set up.
 */
const hasCredential = `(password_hash IS NOT NULL OR pin_hash IS NOT NULL)`

async function staffCount(c: Context<AppContext>): Promise<number> {
  const row = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM staff WHERE ${hasCredential}`,
  ).first<{ n: number }>()
  return Number(row?.n ?? 0)
}

export function createApp() {
  const app = new Hono<AppContext>()

  app.get('/api/health', async (c) => {
    // The probe stays 200 either way, but it says whether this deployment can
    // reach its database, which a bare { ok: true } never could.
    try {
      await ensureSchema(c.env.DB)
      return c.json({ ok: true, db: 'ready' })
    } catch (error) {
      console.error('health schema check failed', error)
      return c.json({ ok: true, db: 'error' })
    }
  })

  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    if (!['GET', 'HEAD'].includes(c.req.method) && !sameOrigin(c.req.raw, c.env))
      return fail(c, 403, 'cross_origin', 'Cross-origin request refused.')
    await next()
  })

  const smallBody = bodyLimit({
    maxSize: 32 * 1024,
    onError: (c) => fail(c, 413, 'too_large', 'Request is too large.'),
  })
  app.use('/api/*', async (c, next) => {
    // A restore file and a wallet QR image are the two requests that are
    // legitimately larger than a JSON body; each route checks its own size.
    if (c.req.path === '/api/admin/restore') return next()
    if (c.req.path === '/api/settings/ewallet-qr' && c.req.method === 'POST') return next()
    if (/^\/api\/finance\/expenses\/[^/]+\/receipt$/.test(c.req.path) && c.req.method === 'POST')
      return next()
    return smallBody(c, next)
  })

  app.use('/api/*', async (c, next) => {
    try {
      await ensureSchema(c.env.DB)
    } catch (error) {
      // Keep the cause in the worker log: the reply stays generic, but a 503
      // that never repeats is impossible to diagnose without it.
      console.error('schema check failed', c.req.path, error)
      return fail(c, 503, 'database', 'The database is not ready. Please try again.')
    }
    await next()
  })

  // Public: first-run state and the signed-in staff member.
  app.get('/api/session', async (c) => {
    const [count, settings, staff] = await Promise.all([
      staffCount(c),
      getSettings(c.env.DB),
      currentStaff(c),
    ])
    return c.json({
      setupRequired: count === 0,
      staff: staff ? publicStaff(staff) : null,
      settings: settings
        ? {
            cafeName: settings.cafe_name,
            currency: settings.currency,
            currencySymbol: settings.currency_symbol,
            currencyDecimals: settings.currency_decimals,
            timezone: settings.timezone,
            locale: settings.default_locale,
            taxRateBp: settings.tax_rate_bp,
            taxInclusive: settings.tax_inclusive,
            maxSessionMinutes: settings.max_session_minutes,
            closingTime: settings.closing_time,
            approvalThresholdMinor: settings.approval_threshold_minor,
          }
        : null,
    })
  })

  // First-run owner. Refuses once any staff row exists.
  app.post('/api/setup', async (c) => {
    const body = await c.req.json().catch(() => null)
    const fullName = typeof body?.fullName === 'string' ? body.fullName.trim() : ''
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
    const password = typeof body?.password === 'string' ? body.password : ''
    if (fullName.length < 2 || fullName.length > 80)
      return fail(c, 400, 'name', 'Enter the owner name.')
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 160)
      return fail(c, 400, 'email', 'Enter a valid e-mail address.')
    if (password.length < 8 || password.length > 200)
      return fail(c, 400, 'password', 'Use at least 8 characters.')
    if ((await staffCount(c)) > 0)
      return fail(c, 409, 'setup_done', 'This portal already has an owner.')

    const id = crypto.randomUUID()
    const now = nowIso()
    const passwordHash = await hashSecret(password)
    // An older build kept its employees in this table with no credentials, so
    // such a row is not a portal account. When one of those rows looks like the
    // owner, setup adopts it, so its identity and anything pointing at it
    // survive; otherwise a new account is added.
    const legacy = await c.env.DB.prepare(
      `SELECT id FROM staff
        WHERE password_hash IS NULL AND pin_hash IS NULL
          AND role IN ('owner', 'superadmin')
        ORDER BY created_at LIMIT 1`,
    ).first<{ id: string }>()
    let ownerId: string | null = null
    if (legacy) {
      try {
        await c.env.DB.prepare(
          `UPDATE staff
              SET full_name = ?, email = ?, role = 'superadmin', login_kind = 'email',
                  status = 'active', password_hash = ?, updated_at = ?
            WHERE id = ?`,
        )
          .bind(fullName, email, passwordHash, now, legacy.id)
          .run()
        ownerId = legacy.id
      } catch (error) {
        // The older table may carry its own role or login constraint that the
        // newer values would break; setup then adds a separate account.
        console.error('setup could not adopt the older owner row', error)
      }
    }
    if (!ownerId) {
      const inserted = await c.env.DB.prepare(
        `INSERT INTO staff
           (id, full_name, role, login_kind, email, password_hash, created_at, updated_at)
         SELECT ?, ?, 'superadmin', 'email', ?, ?, ?, ?
         WHERE NOT EXISTS (SELECT 1 FROM staff WHERE ${hasCredential})`,
      )
        .bind(id, fullName, email, passwordHash, now, now)
        .run()
      if (!inserted.meta.changes)
        return fail(c, 409, 'setup_done', 'This portal already has an owner.')
      ownerId = id
    }
    await writeAudit(c.env.DB, {
      actorId: ownerId,
      actorRole: 'superadmin',
      actorName: fullName,
      action: 'staff.setup',
      entityType: 'staff',
      entityId: ownerId,
      after: { fullName, email, role: 'superadmin' },
    })

    const token = await startSession(c, ownerId, await ensureDeviceId(c))
    cookieFor(c, token)
    return c.json(
      {
        staff: publicStaff({
          id: ownerId,
          full_name: fullName,
          role: 'superadmin',
          login_kind: 'email',
          email,
          username: null,
        }),
        sessionToken: token,
      },
      201,
    )
  })

  app.post('/api/auth/login', async (c) => {
    const body = await c.req.json().catch(() => null)
    const provider = body?.provider === 'employee' ? 'employee' : 'admin'
    const identifier =
      typeof body?.identifier === 'string' ? body.identifier.trim().toLowerCase() : ''
    const secret = typeof body?.secret === 'string' ? body.secret : ''
    if (!identifier || !secret)
      return fail(c, 400, 'credentials', 'Enter your sign-in details.')

    const row =
      provider === 'employee'
        ? await c.env.DB.prepare(
            `SELECT * FROM staff WHERE username = ? AND login_kind = 'username'
               AND deleted_at IS NULL`,
          )
            .bind(identifier)
            .first<StaffRow>()
        : await c.env.DB.prepare(
            `SELECT * FROM staff WHERE email = ? AND login_kind = 'email'
               AND deleted_at IS NULL`,
          )
            .bind(identifier)
            .first<StaffRow>()

    const generic = () =>
      fail(c, 401, 'invalid_credentials', 'Those sign-in details do not match.')

    if (!row || row.status !== 'active') {
      // Spend the same work on unknown accounts so timing does not reveal them.
      await verifySecret(secret, await hashSecret('not-a-real-account'))
      return generic()
    }
    if (row.locked_until && row.locked_until > nowIso())
      return fail(
        c,
        423,
        'locked',
        `Too many attempts. Try again in ${lockMinutes} minutes.`,
      )
    if (provider === 'employee' && !/^\d{4,8}$/.test(secret))
      return fail(c, 400, 'pin', 'The PIN is 4 to 8 digits.')

    const ok = await verifySecret(secret, provider === 'employee' ? row.pin_hash : row.password_hash)
    if (!ok) {
      const attempts = row.failed_attempts + 1
      const lockUntil =
        attempts >= maxFailedAttempts
          ? new Date(Date.now() + lockMinutes * 60_000).toISOString()
          : null
      await c.env.DB.prepare(
        'UPDATE staff SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?',
      )
        .bind(attempts, lockUntil, nowIso(), row.id)
        .run()
      if (lockUntil)
        return fail(
          c,
          423,
          'locked',
          `Too many attempts. Try again in ${lockMinutes} minutes.`,
        )
      return generic()
    }

    await c.env.DB.prepare(
      'UPDATE staff SET failed_attempts = 0, locked_until = NULL, last_login_at = ?, updated_at = ? WHERE id = ?',
    )
      .bind(nowIso(), nowIso(), row.id)
      .run()
    await writeAudit(c.env.DB, {
      actorId: row.id,
      actorRole: row.role,
      actorName: row.full_name,
      action: 'auth.login',
      entityType: 'staff',
      entityId: row.id,
    })

    const token = await startSession(c, row.id, await ensureDeviceId(c))
    cookieFor(c, token)
    return c.json({ staff: publicStaff(row), sessionToken: token })
  })

  // Everything below needs a staff session.
  app.use('/api/*', async (c, next) => {
    if (['/api/session', '/api/setup', '/api/auth/login', '/api/health'].includes(c.req.path))
      return next()
    const staff = await currentStaff(c)
    if (!staff) return fail(c, 401, 'auth', 'Sign in to continue.')
    c.set('staff', staff)
    await next()
  })

  app.post('/api/auth/logout', async (c) => {
    const token = sessionToken(c)
    if (token)
      await c.env.DB.prepare(
        'UPDATE staff_sessions SET revoked_at = ? WHERE token_hash = ?',
      )
        .bind(nowIso(), await sha256(token))
        .run()
    c.header('Set-Cookie', clearedCookie())
    return c.json({ ok: true })
  })

  // Stage 0 dashboard: proves the database is live and seeded.
  app.get('/api/foundation', async (c) => {
    const staff = c.get('staff')
    const [settings, counts, types, tables] = await Promise.all([
      getSettings(c.env.DB),
      countRows(c.env.DB),
      c.env.DB.prepare(
        'SELECT id, code, name, hourly_rate_minor, min_minutes FROM device_types ORDER BY sort_order',
      ).all<{
        id: string
        code: string
        name: string
        hourly_rate_minor: number
        min_minutes: number
      }>(),
      c.env.DB.prepare(
        'SELECT id, name, zone, seats FROM cafe_tables WHERE deleted_at IS NULL ORDER BY sort_order',
      ).all<{ id: string; name: string; zone: string; seats: number }>(),
    ])
    const staffList =
      staff.role === 'employee'
        ? null
        : await c.env.DB.prepare(
            `SELECT id, full_name, role, login_kind, email, username
               FROM staff WHERE deleted_at IS NULL ORDER BY created_at`,
          ).all<{
            id: string
            full_name: string
            role: string
            login_kind: string
            email: string | null
            username: string | null
          }>()
    return c.json({
      settings: settings && {
        cafeName: settings.cafe_name,
        currency: settings.currency,
        currencySymbol: settings.currency_symbol,
        currencyDecimals: settings.currency_decimals,
        timezone: settings.timezone,
        taxRateBp: settings.tax_rate_bp,
        maxSessionMinutes: settings.max_session_minutes,
        roundingMinutes: settings.rounding_minutes,
        minimumChargeMinutes: settings.minimum_charge_minutes,
        approvalThresholdMinor: settings.approval_threshold_minor,
        ewalletName: settings.ewallet_name,
        ewalletAddress: settings.ewallet_address,
        hasQr: Boolean(settings.ewallet_qr_r2_key),
        loyaltyEnabled: Boolean(settings.loyalty_enabled),
        loyaltyStampGoal: Number(settings.loyalty_stamp_goal ?? 0),
        loyaltyStampTrigger: settings.loyalty_stamp_trigger === 'created' ? 'created' : 'honored',
        loyaltyRewardKind: settings.loyalty_reward_kind === 'fixed' ? 'fixed' : 'percent',
        loyaltyRewardBp: Number(settings.loyalty_reward_bp ?? 0),
        loyaltyRewardMinor: Number(settings.loyalty_reward_minor ?? 0),
      },
      counts,
      deviceTypes: types.results ?? [],
      tables: tables.results ?? [],
      staff: staffList?.results?.map(publicStaff) ?? null,
    })
  })

  registerStage1(app)
  registerStage2(app)
  registerStage3(app)
  registerStage4(app)
  registerBookingDelete(app)
  registerReceiptDelete(app)
  registerQueue(app)
  registerStaffAdmin(app)
  registerMenu(app)
  registerOrders(app)
  registerCoupons(app)
  registerLoyalty(app)
  registerLoyaltyDelete(app)
  registerReports(app)
  registerDeviceLog(app)
  registerAuditLog(app)
  registerBackup(app)
  registerInventory(app)
  registerFinance(app)
  registerReset(app)

  app.notFound((c) =>
    c.req.path.startsWith('/api/')
      ? fail(c, 404, 'not_found', 'Endpoint not found.')
      : c.env.ASSETS.fetch(c.req.raw),
  )
  app.onError((error, c) => {
    console.error('request failed', c.req.method, c.req.path, error)
    return c.json<Fail>(
      { error: { code: 'server', message: 'Something went wrong. Please try again.' } },
      500,
    )
  })
  return app
}
