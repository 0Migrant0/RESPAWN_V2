import type { Context } from 'hono'
import type { Env } from './auth'
import type { StaffRow } from './db'

export type AppContext = {
  Bindings: Env
  Variables: { staff: StaffRow }
}

export type Fail = { error: { code: string; message: string } }

export const fail = (
  c: Context<AppContext>,
  status: number,
  code: string,
  message: string,
) => c.json<Fail>({ error: { code, message } }, status as 400)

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
  await c.env.DB.prepare(
    `INSERT INTO audit_log
       (id, actor_id, actor_role, action, entity_type, entity_id, before_json, after_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      crypto.randomUUID(),
      staff.id,
      staff.role,
      action,
      entityType,
      entityId,
      before ? JSON.stringify(before) : null,
      after ? JSON.stringify(after) : null,
      nowIso(),
    )
    .run()
}

/** Admins and the superadmin manage the floor and settings; employees read it. */
export function canManage(staff: StaffRow): boolean {
  return staff.role === 'superadmin' || staff.role === 'admin'
}
