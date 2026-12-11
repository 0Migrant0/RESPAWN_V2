import type { Context } from 'hono'
import type { Env } from './auth'
import { writeAudit, type StaffRow } from './db'

export type AppContext = {
  Bindings: Env
  Variables: { staff: StaffRow }
}

export type Fail = {
  error: { code: string; message: string; details?: Record<string, unknown> }
}

export const fail = (
  c: Context<AppContext>,
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
) => c.json<Fail>({ error: { code, message, ...(details ? { details } : {}) } }, status as 400)

export const nowIso = () => new Date().toISOString()

export async function audit(
  c: Context<AppContext>,
  action: string,
  entityType: string,
  entityId: string,
  before: unknown,
  after: unknown,
) {
  const staff = c.get('staff')
  await writeAudit(c.env.DB, {
    actorId: staff.id,
    actorRole: staff.role,
    actorName: staff.full_name,
    action,
    entityType,
    entityId,
    before,
    after,
  })
}

/** Admins and the superadmin manage the floor and settings; employees read it. */
export function canManage(staff: StaffRow): boolean {
  return staff.role === 'superadmin' || staff.role === 'admin'
}
