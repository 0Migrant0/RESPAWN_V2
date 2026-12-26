// Owner-only backup: one JSON file with the business tables, and a guarded
// restore that runs as a single D1 batch (all rows or none). Session tokens and
// the device-cookie signing key stay out of the file on purpose.
import type { Hono } from 'hono'
import { fail, nowIso, type AppContext } from './context'
import { auditStatement } from './db'
import {
  readCookie,
  sessionCookieName,
  sessionHours,
  sessionTokenHeader,
  sha256,
} from './auth'

export const BACKUP_TABLES = [
  'staff',
  'settings',
  'device_types',
  'cafe_tables',
  'product_categories',
  'products',
  'devices',
  'cafe_table_devices',
  'shifts',
  'shift_tenders',
  // Bookings and sessions name a card, so cards restore before them and delete
  // after them.
  'loyalty_customers',
  'bookings',
  'booking_devices',
  'play_sessions',
  // The waiting list names the session that seated the customer, so sessions
  // restore (and are deleted) around it.
  'queue_entries',
  'session_devices',
  'orders',
  'order_items',
  'events',
  'event_tickets',
  'payments',
  'coupons',
  'coupon_targets',
  'coupon_redemptions',
  'receipts',
  // Inventory and finance records name products and staff, so they restore after them.
  'inventory_purchases',
  'inventory_movements',
  'finance_expenses',
  'finance_manual_entries',
  // The ledger names receipts, sessions and orders, so it restores after them.
  'loyalty_ledger',
  'audit_log',
  'report_runs',
  'backups',
] as const

const MAX_RESTORE_ROWS = 4000
const MAX_RESTORE_BYTES = 8 * 1024 * 1024
const quote = (name: string) => `"${name.replace(/"/g, '""')}"`

// Columns that point at staff. A historical row can name an account that was
// removed while the database was not enforcing foreign keys (old test data),
// so a nullable dangling reference is cleared instead of blocking the restore.
const STAFF_REFS: Record<string, string[]> = {
  staff: ['created_by'],
  settings: ['updated_by'],
  shifts: ['staff_id', 'closed_by'],
  bookings: ['created_by', 'cancelled_by'],
  play_sessions: ['opened_by', 'closed_by'],
  session_devices: ['added_by'],
  orders: ['created_by'],
  order_items: ['voided_by', 'approval_by', 'added_by'],
  events: ['created_by'],
  event_tickets: ['created_by'],
  payments: ['taken_by', 'approved_by'],
  coupons: ['created_by'],
  coupon_redemptions: ['redeemed_by'],
  loyalty_customers: ['created_by'],
  queue_entries: ['created_by'],
  loyalty_ledger: ['actor_id'],
  receipts: ['issued_by'],
  report_runs: ['generated_by'],
  backups: ['created_by'],
  audit_log: ['actor_id'],
  inventory_purchases: ['created_by', 'voided_by'],
  inventory_movements: ['actor_id'],
  finance_expenses: ['recorded_by', 'deleted_by'],
  finance_manual_entries: ['recorded_by', 'deleted_by'],
}

async function columnsOf(
  db: D1Database,
  table: string,
): Promise<{ name: string; notnull: number }[]> {
  // table is always one of BACKUP_TABLES, never request input.
  const info = await db
    .prepare(`SELECT name, "notnull" FROM pragma_table_info('${table.replace(/'/g, "''")}')`)
    .all<{ name: string; notnull: number }>()
  return info.results ?? []
}

export function registerBackup(app: Hono<AppContext>) {
  app.get('/api/admin/backup', async (c) => {
    if (c.get('staff').role !== 'superadmin')
      return fail(c, 403, 'role', 'Only the owner can download a backup.')
    const tables: Record<string, Record<string, unknown>[]> = {}
    const counts: Record<string, number> = {}
    for (const table of BACKUP_TABLES) {
      const rows = await c.env.DB.prepare(`SELECT * FROM ${quote(table)}`).all<
        Record<string, unknown>
      >()
      tables[table] = rows.results ?? []
      counts[table] = tables[table].length
    }
    return c.json({
      app: 'respawn-portal',
      version: 1,
      exportedAt: nowIso(),
      tables,
      counts,
    })
  })

  app.post('/api/admin/restore', async (c) => {
    if (c.get('staff').role !== 'superadmin')
      return fail(c, 403, 'role', 'Only the owner can restore a backup.')

    const contentLength = Number(c.req.header('Content-Length') ?? 0)
    if (contentLength > MAX_RESTORE_BYTES)
      return fail(c, 413, 'too_large', 'The backup file is larger than 8 MB.')

    const body = await c.req.json().catch(() => null)
    const data = body?.data
    const confirm = body?.confirm
    if (confirm !== 'RESTORE')
      return fail(c, 400, 'confirm', 'Type RESTORE to confirm replacing the data.')
    if (!data || data.app !== 'respawn-portal' || !data.tables)
      return fail(c, 400, 'backup', 'This is not a RESPAWN portal backup file.')

    const restoredSettings = Array.isArray(data.tables.settings) ? data.tables.settings : []
    if (!restoredSettings.some((row: Record<string, unknown>) => row?.id === 'default'))
      return fail(c, 400, 'backup', 'The backup has no settings row; restore refused.')

    const staff = c.get('staff')
    const restoredStaff = Array.isArray(data.tables.staff) ? data.tables.staff : []
    const owner = restoredStaff.find(
      (row: Record<string, unknown>) => row?.id === staff.id && row?.role === 'superadmin',
    )
    if (!owner)
      return fail(
        c,
        400,
        'backup_owner',
        'The backup does not contain your owner account; restore refused.',
      )

    let totalRows = 0
    for (const table of BACKUP_TABLES) {
      const rows = data.tables[table]
      if (rows == null) continue
      if (!Array.isArray(rows)) return fail(c, 400, 'backup', `Table ${table} is not a list.`)
      totalRows += rows.length
    }
    if (totalRows > MAX_RESTORE_ROWS)
      return fail(
        c,
        413,
        'too_large',
        'This backup is too large for the in-portal restore; use the command-line restore.',
      )

    const staffIds = new Set(
      restoredStaff.map((row: Record<string, unknown>) => String(row?.id ?? '')),
    )
    const currentToken =
      readCookie(c.req.raw, sessionCookieName) || c.req.header(sessionTokenHeader) || null
    const now = nowIso()

    const statements: D1PreparedStatement[] = []
    // Children first on delete, parents first on insert.
    for (const table of [...BACKUP_TABLES].reverse())
      statements.push(c.env.DB.prepare(`DELETE FROM ${quote(table)}`))

    for (const table of BACKUP_TABLES) {
      const rows = data.tables[table]
      if (!Array.isArray(rows) || rows.length === 0) continue
      const columns = await columnsOf(c.env.DB, table)
      if (!columns.length) return fail(c, 400, 'backup', `Unknown table ${table}.`)
      for (const raw of rows) {
        if (!raw || typeof raw !== 'object')
          return fail(c, 400, 'backup', `A row in ${table} is not an object.`)
        const row = raw as Record<string, unknown>
        for (const column of STAFF_REFS[table] ?? []) {
          const value = row[column]
          if (value == null || staffIds.has(String(value))) continue
          const meta = columns.find((entry) => entry.name === column)
          if (!meta) continue
          if (meta.notnull)
            return fail(
              c,
              409,
              'backup_fk',
              `The backup's ${table}.${column} points at a missing staff account.`,
            )
          row[column] = null
        }
        const keys = columns
          .map((column) => column.name)
          .filter((column) => column in row)
        if (!keys.length)
          return fail(c, 400, 'backup', `A row in ${table} has no known columns.`)
        statements.push(
          c.env.DB.prepare(
            `INSERT INTO ${quote(table)} (${keys.map(quote).join(', ')})
             VALUES (${keys.map(() => '?').join(', ')})`,
          ).bind(...keys.map((key) => row[key] ?? null)),
        )
      }
    }

    // Deleting staff cascades staff_sessions; keep this tab signed in.
    if (currentToken) {
      const expires = new Date(Date.now() + sessionHours * 3600_000).toISOString()
      statements.push(
        c.env.DB.prepare(
          `INSERT INTO staff_sessions
             (id, staff_id, token_hash, created_at, last_seen_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).bind(
          crypto.randomUUID(),
          staff.id,
          await sha256(currentToken),
          now,
          now,
          expires,
        ),
      )
    }

    statements.push(
      (
        await auditStatement(c.env.DB, {
          actorId: staff.id,
          actorRole: 'superadmin',
          actorName: staff.full_name,
          action: 'backup.restore',
          entityType: 'settings',
          entityId: 'default',
          after: { rows: totalRows, exportedAt: data.exportedAt ?? null },
        })
      ).statement,
    )

    try {
      await c.env.DB.batch(statements)
    } catch (error) {
      console.error('restore failed', error)
      return fail(c, 409, 'restore', 'The restore failed and nothing was changed.')
    }

    return c.json({ ok: true, rows: totalRows })
  })
}
