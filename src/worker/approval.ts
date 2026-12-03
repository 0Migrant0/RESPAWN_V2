// Owner approval for money-sensitive actions above the configured threshold.
// The owner is physically present at the counter, so the simplest safe proof is
// the owner's own password on the same request. An admin's action is recorded
// with approved_by; the owner's own action needs no second proof. Wrong
// passwords are counted per staff member and lock that staff member out of the
// approval step for a while, so this endpoint cannot be used to guess the owner
// password.
import type { Context } from 'hono'
import { verifySecret } from './auth'
import { getSettings } from './db'
import { fail, nowIso, type AppContext } from './context'

const MAX_APPROVAL_ATTEMPTS = 5
const APPROVAL_LOCK_MINUTES = 15

export type Approval =
  | { ok: true; approvedBy: string | null }
  | { ok: false; response: Response }

export async function requireApproval(
  c: Context<AppContext>,
  amountMinor: number,
  rawSecret: unknown,
): Promise<Approval> {
  const staff = c.get('staff')
  if (staff.role === 'superadmin') return { ok: true, approvedBy: staff.id }

  const settings = await getSettings(c.env.DB)
  const threshold = Number(settings?.approval_threshold_minor ?? 0)
  // A threshold of zero disables the check; a missing secret never does.
  if (threshold <= 0 || amountMinor < threshold) return { ok: true, approvedBy: null }

  const secret = typeof rawSecret === 'string' ? rawSecret : ''
  if (!secret)
    return {
      ok: false,
      response: fail(
        c,
        403,
        'approval_required',
        'This amount needs the owner password to approve it.',
      ),
    }

  const db = c.env.DB
  const state = await db
    .prepare(
      'SELECT failed_attempts, locked_until FROM approval_attempts WHERE staff_id = ?',
    )
    .bind(staff.id)
    .first<{ failed_attempts: number; locked_until: string | null }>()

  const nowMs = Date.now()
  if (state?.locked_until && new Date(state.locked_until).getTime() > nowMs)
    return {
      ok: false,
      response: fail(
        c,
        423,
        'approval_locked',
        `Too many wrong owner passwords. Try again in ${APPROVAL_LOCK_MINUTES} minutes.`,
      ),
    }

  // An expired lock starts a fresh window.
  let attempts = state?.locked_until ? 0 : Number(state?.failed_attempts ?? 0)

  const owners = await db
    .prepare(
      `SELECT id, password_hash FROM staff
        WHERE role = 'superadmin' AND status = 'active' AND deleted_at IS NULL`,
    )
    .all<{ id: string; password_hash: string | null }>()

  for (const owner of owners.results ?? []) {
    if (await verifySecret(secret, owner.password_hash)) {
      if (state)
        await db
          .prepare('DELETE FROM approval_attempts WHERE staff_id = ?')
          .bind(staff.id)
          .run()
      return { ok: true, approvedBy: owner.id }
    }
  }

  attempts += 1
  const locked = attempts >= MAX_APPROVAL_ATTEMPTS
  const lockedUntil = locked
    ? new Date(nowMs + APPROVAL_LOCK_MINUTES * 60_000).toISOString()
    : null
  await db
    .prepare(
      `INSERT INTO approval_attempts (staff_id, failed_attempts, locked_until, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(staff_id) DO UPDATE SET
         failed_attempts = excluded.failed_attempts,
         locked_until = excluded.locked_until,
         updated_at = excluded.updated_at`,
    )
    .bind(staff.id, attempts, lockedUntil, nowIso())
    .run()

  if (locked)
    return {
      ok: false,
      response: fail(
        c,
        423,
        'approval_locked',
        `Too many wrong owner passwords. Try again in ${APPROVAL_LOCK_MINUTES} minutes.`,
      ),
    }
  return {
    ok: false,
    response: fail(c, 403, 'approval_invalid', 'The owner password is not correct.'),
  }
}

/** True when this amount would need a second pair of eyes for this staff member. */
export async function needsApproval(
  c: Context<AppContext>,
  amountMinor: number,
): Promise<boolean> {
  const staff = c.get('staff')
  if (staff.role === 'superadmin') return false
  const settings = await getSettings(c.env.DB)
  const threshold = Number(settings?.approval_threshold_minor ?? 0)
  return threshold > 0 && amountMinor >= threshold
}
