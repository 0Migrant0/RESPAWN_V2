import {
  createTableStatement,
  schemaMigrations,
  schemaStatements,
  schemaVersion,
  seedStatements,
  seedVersion,
} from './schema'

const ready = new WeakMap<D1Database, Promise<void>>()

async function applyStatements(db: D1Database, statements: string[]) {
  // Keep each batch small; D1 caps statement size and parameter counts.
  for (let i = 0; i < statements.length; i += 20) {
    const chunk = statements.slice(i, i + 20)
    await db.batch(chunk.map((sql) => db.prepare(sql)))
  }
}

async function tableNames(db: D1Database): Promise<string[]> {
  const rows = await db
    .prepare(
      `SELECT name FROM sqlite_master
        WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf%'`,
    )
    .all<{ name: string }>()
  return (rows.results ?? []).map((row) => row.name)
}

type ColumnInfo = { type: string; required: boolean; fallback: string | null }

async function tableColumns(db: D1Database, table: string): Promise<Map<string, ColumnInfo>> {
  const rows = await db
    .prepare(
      `SELECT name, type, "notnull" AS required, dflt_value AS fallback
         FROM pragma_table_info('${table}')`,
    )
    .all<{ name: string; type: string; required: number; fallback: string | null }>()
  const columns = new Map<string, ColumnInfo>()
  for (const row of rows.results ?? [])
    columns.set(row.name, {
      type: row.type ?? 'TEXT',
      required: Number(row.required) === 1,
      fallback: row.fallback,
    })
  return columns
}

/** A table's columns, read once per database and remembered. */
const columnCache = new WeakMap<D1Database, Map<string, Promise<Map<string, ColumnInfo>>>>()

function tableColumnInfo(db: D1Database, table: string): Promise<Map<string, ColumnInfo>> {
  let tables = columnCache.get(db)
  if (!tables) {
    tables = new Map()
    columnCache.set(db, tables)
  }
  let pending = tables.get(table)
  if (!pending) {
    pending = tableColumns(db, table)
    tables.set(table, pending)
  }
  return pending
}

export async function tableShape(db: D1Database, table: string): Promise<Set<string>> {
  return new Set((await tableColumnInfo(db, table)).keys())
}

/**
 * An insert that also fills the required columns an older build declared and
 * this build never writes. Those columns are NOT NULL without a default, so an
 * insert naming only this build's columns fails on them; the older table keeps
 * its rows, so they are filled here instead. A column the table does not have
 * is left out, which keeps a fresh database on the plain statement.
 */
export async function legacyInsert(
  db: D1Database,
  table: string,
  columns: string[],
  values: unknown[],
  legacy: Record<string, unknown>,
): Promise<D1PreparedStatement> {
  const shape = await tableColumnInfo(db, table)
  const names = [...columns]
  const bound = [...values]
  for (const [name, value] of Object.entries(legacy)) {
    if (!shape.has(name)) continue
    names.push(name)
    bound.push(value)
  }
  // A required column of that older table cannot stay empty: this build writes
  // null for "no phone" or "no note", and the older table refuses it. Such a
  // column takes the empty value of its own type instead of failing the row.
  for (const [name, column] of shape) {
    if (!column.required || column.fallback !== null) continue
    const empty = /INT|REAL|NUM|DEC|BOOL/i.test(column.type) ? 0 : ''
    const at = names.indexOf(name)
    if (at === -1) {
      names.push(name)
      bound.push(empty)
    } else if (bound[at] === null || bound[at] === undefined) {
      bound[at] = empty
    }
  }
  return db
    .prepare(
      `INSERT INTO ${table} (${names.join(', ')})
       VALUES (${names.map(() => '?').join(', ')})`,
    )
    .bind(...bound)
}

/**
 * The orders an older build wrote kept `Date.now()` in `created_at`, while this
 * build writes an ISO string. Read through this expression both shapes become
 * the ISO string, so they sort chronologically and print as a real date, and
 * the stored rows are left as they are. A milliseconds value has 13 digits and
 * a seconds one 10, which is how the two are told apart from a date.
 */
export function isoStampSql(column: string): string {
  return `CASE WHEN ${column} NOT GLOB '*[^0-9]*' AND length(${column}) >= 12
            THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(${column} AS REAL) / 1000, 'unixepoch')
          WHEN ${column} NOT GLOB '*[^0-9]*' AND length(${column}) >= 9
            THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(${column} AS REAL), 'unixepoch')
          ELSE ${column} END`
}

export type AuditEntry = {
  actorId: string
  actorRole: string
  actorName: string
  action: string
  entityType: string
  entityId: string
  before?: unknown
  after?: unknown
}

/** The audit insert for this database, ready to run or to add to a batch. */
export async function auditStatement(
  db: D1Database,
  entry: AuditEntry,
): Promise<{ statement: D1PreparedStatement; id: string }> {
  const id = crypto.randomUUID()
  const columns = [
    'id',
    'actor_id',
    'actor_role',
    'action',
    'entity_type',
    'entity_id',
    'before_json',
    'after_json',
    'created_at',
  ]
  const values: unknown[] = [
    id,
    entry.actorId,
    entry.actorRole,
    entry.action,
    entry.entityType,
    entry.entityId,
    entry.before ? JSON.stringify(entry.before) : null,
    entry.after ? JSON.stringify(entry.after) : null,
    new Date().toISOString(),
  ]
  const present = await tableShape(db, 'audit_log')
  if (present.has('actor_name')) {
    columns.push('actor_name')
    values.push(entry.actorName)
  }
  if (present.has('entity')) {
    columns.push('entity')
    values.push(entry.entityType)
  }
  if (present.has('summary')) {
    columns.push('summary')
    values.push(entry.action)
  }
  const statement = db
    .prepare(
      `INSERT INTO audit_log (${columns.join(', ')})
       VALUES (${columns.map(() => '?').join(', ')})`,
    )
    .bind(...values)
  return { statement, id }
}

export async function writeAudit(db: D1Database, entry: AuditEntry): Promise<string> {
  const { statement, id } = await auditStatement(db, entry)
  await statement.run()
  return id
}

/**
 * A database built by an older build keeps the same table names but narrower
 * ones: `CREATE TABLE IF NOT EXISTS` leaves them alone, and the indexes that
 * follow then name columns those tables never had. So before the base schema
 * runs, every existing table is compared with the current definition and the
 * columns it lacks are added. Rows are left where they are (no drop, no copy),
 * which is why a database holding data is brought forward rather than refused.
 */
async function convergeTables(db: D1Database) {
  for (const table of await tableNames(db)) {
    const create = createTableStatement(table, `${table}__converging`)
    if (!create) continue
    const current = await tableColumns(db, table)
    await db.prepare(`DROP TABLE IF EXISTS "${table}__converging"`).run()
    try {
      await db.prepare(create).run()
    } catch (error) {
      console.error('schema converge: cannot read the current shape of', table, error)
      continue
    }
    const expected = await db
      .prepare(
        `SELECT name, type, "notnull" AS required, dflt_value AS fallback
           FROM pragma_table_info('${table}__converging')`,
      )
      .all<{ name: string; type: string; required: number; fallback: string | null }>()
    const additions = (expected.results ?? [])
      .filter((column) => !current.has(column.name))
      .map((column) => {
        const type = column.type || 'TEXT'
        // A NOT NULL column can only join a table holding rows with a default.
        const required = Number(column.required) && column.fallback !== null ? ' NOT NULL' : ''
        const fallback = column.fallback !== null ? ` DEFAULT ${column.fallback}` : ''
        return `ALTER TABLE "${table}" ADD COLUMN "${column.name}" ${type}${required}${fallback}`
      })
    await db.prepare(`DROP TABLE IF EXISTS "${table}__converging"`).run()
    for (const sql of additions) {
      try {
        await db.prepare(sql).run()
      } catch (error) {
        console.error('schema converge: cannot add a column to', table, error)
      }
    }
  }
}

/**
 * A row an older settings table accepts: only the columns it declares as
 * required without a default are supplied, so its own defaults still apply.
 * `INSERT OR IGNORE` is not enough here because it swallows every constraint
 * failure silently, which is exactly how a missing row went unnoticed.
 */
async function ensureSettingsRow(db: D1Database) {
  const current = await db
    .prepare(`SELECT COUNT(*) AS n FROM settings WHERE id = 'default'`)
    .first<{ n: number }>()
  if (Number(current?.n ?? 0) > 0) return
  const columns = await db
    .prepare(
      `SELECT name, type, "notnull" AS required, dflt_value AS fallback
         FROM pragma_table_info('settings')`,
    )
    .all<{ name: string; type: string; required: number; fallback: string | null }>()
  const present = new Set((columns.results ?? []).map((column) => column.name))
  // Older builds saved settings as key/value rows, not as one row: carry the
  // values whose names this build still reads, including the renamed one.
  const saved = new Map<string, string>()
  if (present.has('key') && present.has('value')) {
    const rows = await db
      .prepare(`SELECT "key", "value" FROM settings WHERE "key" IS NOT NULL`)
      .all<{ key: string; value: string }>()
      .catch(() => null)
    for (const row of rows?.results ?? []) saved.set(String(row.key), String(row.value))
    const business = saved.get('business_name')
    if (business !== undefined) saved.set('cafe_name', business)
  }
  const now = new Date().toISOString()
  const names: string[] = []
  const values: unknown[] = []
  for (const column of columns.results ?? []) {
    const key = column.name.toLowerCase()
    const type = (column.type || 'TEXT').toUpperCase()
    if (key === 'id') {
      names.push(`"${column.name}"`)
      values.push('default')
      continue
    }
    const kept = saved.get(key)
    const required = Number(column.required) === 1 && column.fallback === null
    // Optional columns with a default keep it when nothing was ever saved.
    if (kept === undefined && !required) continue
    names.push(`"${column.name}"`)
    if (kept !== undefined)
      values.push(/INT|REAL|NUM|DEC/.test(type) ? Number(kept) || 0 : kept)
    else if (key === 'cafe_name') values.push('Respawn PlayStation & Cafe')
    else if (key === 'currency') values.push('SYP')
    else if (key === 'currency_symbol') values.push('ل.س')
    else if (key === 'timezone') values.push('Asia/Damascus')
    else if (key === 'default_locale') values.push('ar')
    else if (key === 'closing_time') values.push('04:00')
    else if (key === 'receipt_number_prefix') values.push('RSP')
    else if (key.endsWith('_at')) values.push(now)
    else if (/INT|REAL|NUM|DEC/.test(type)) values.push(0)
    else values.push('')
  }
  try {
    await db
      .prepare(
        `INSERT INTO settings (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
      )
      .bind(...values)
      .run()
  } catch (error) {
    console.error('settings row: cannot be created', error)
  }
}

async function hasVersion(db: D1Database, version: string): Promise<boolean> {
  const row = await db
    .prepare('SELECT version FROM _schema_migrations WHERE version = ?')
    .bind(version)
    .first<{ version: string }>()
  return Boolean(row)
}

/**
 * Schema migrations get their own keys, so their numbers never consume a seed
 * (or base schema) number. Earlier builds wrote migration `0001` as plain
 * '0003' into the shared table; that row is adopted and then deleted, otherwise
 * a future seed '0003' would look applied and be skipped forever.
 */
const migrationKey = (version: string) => `schema-migration:${version}`

async function applyMigrations(db: D1Database) {
  for (const migration of schemaMigrations) {
    const key = migrationKey(migration.version)
    const legacy: string[] = []
    for (const version of migration.legacyVersions ?? [])
      if (await hasVersion(db, version)) legacy.push(version)

    if (await hasVersion(db, key)) {
      if (legacy.length)
        await db.batch(
          legacy.map((version) =>
            db.prepare('DELETE FROM _schema_migrations WHERE version = ?').bind(version),
          ),
        )
      continue
    }

    // Every migration checks the database first, so running it on a database
    // where the change landed under the old key is still safe.
    await migration.apply(db)
    const statements = [
      db
        .prepare('INSERT OR IGNORE INTO _schema_migrations (version, applied_at) VALUES (?, ?)')
        .bind(key, new Date().toISOString()),
      ...legacy.map((version) =>
        db.prepare('DELETE FROM _schema_migrations WHERE version = ?').bind(version),
      ),
    ]
    await db.batch(statements)
  }
}

/** Convergence is adopted once; it only ever changes an older shape. */
const convergeKey = 'schema-converge:0001'
/** Normalising older rows happens once too, right after convergence. */
const normalizeKey = 'schema-normalize:0001'

/**
 * A column added to an older table arrives empty, and a staff row that predates
 * it was an active e-mail sign-in with no failed attempts. An older row never
 * meant suspended or disabled by leaving these empty, so they are filled in.
 */
async function normalizeRows(db: D1Database) {
  await db.batch([
    db.prepare(`UPDATE staff SET status = 'active' WHERE status IS NULL OR status = ''`),
    db.prepare(`UPDATE staff SET failed_attempts = 0 WHERE failed_attempts IS NULL`),
    db.prepare(`UPDATE staff SET login_kind = 'email' WHERE login_kind IS NULL`),
    db.prepare(`UPDATE settings SET updated_at = ? WHERE updated_at IS NULL`).bind(
      new Date().toISOString(),
    ),
  ])
}

async function initialize(db: D1Database) {
  await db
    .prepare(
      'CREATE TABLE IF NOT EXISTS _schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL) STRICT',
    )
    .run()
  if (!(await hasVersion(db, convergeKey))) {
    await convergeTables(db)
    await db
      .prepare('INSERT OR IGNORE INTO _schema_migrations (version, applied_at) VALUES (?, ?)')
      .bind(convergeKey, new Date().toISOString())
      .run()
  }
  if (!(await hasVersion(db, schemaVersion))) {
    await applyStatements(db, schemaStatements)
    await db
      .prepare('INSERT OR IGNORE INTO _schema_migrations (version, applied_at) VALUES (?, ?)')
      .bind(schemaVersion, new Date().toISOString())
      .run()
  }
  await applyMigrations(db)
  if (!(await hasVersion(db, seedVersion))) {
    await applyStatements(db, seedStatements(new Date().toISOString()))
    await db
      .prepare('INSERT OR IGNORE INTO _schema_migrations (version, applied_at) VALUES (?, ?)')
      .bind(seedVersion, new Date().toISOString())
      .run()
  }
  // Both steps read tables the base schema owns, so they follow it: an older
  // build may have left rows without the columns added since, or no settings
  // row at all, and every page reads one.
  if (!(await hasVersion(db, normalizeKey))) {
    await normalizeRows(db)
    await db
      .prepare('INSERT OR IGNORE INTO _schema_migrations (version, applied_at) VALUES (?, ?)')
      .bind(normalizeKey, new Date().toISOString())
      .run()
  }
  await ensureSettingsRow(db)
}

/**
 * Applies the forward-only schema and seed once per database instance. D1 runs
 * one writer at a time, so a cold isolate starting beside another can lose that
 * race for a moment; a database the platform has only just created can also
 * refuse the first writes. Those failures last under a second, so the check
 * tries again with a widening gap: a slow request instead of a 503.
 *
 * Each step is recorded as it lands, so a retry after a failure halfway through
 * only repeats the step that did not finish.
 */
const schemaAttempts = [0, 250, 750, 1500] as const

export function ensureSchema(db: D1Database): Promise<void> {
  let pending = ready.get(db)
  if (!pending) {
    pending = (async () => {
      let lastError: unknown
      for (const wait of schemaAttempts) {
        if (wait) await new Promise((resolve) => setTimeout(resolve, wait))
        try {
          await initialize(db)
          return
        } catch (error) {
          lastError = error
          console.error('schema check attempt failed', error)
        }
      }
      throw lastError
    })().catch((error) => {
      ready.delete(db)
      throw error
    })
    ready.set(db, pending)
  }
  return pending
}

export type SettingsRow = {
  cafe_name: string
  currency: string
  currency_symbol: string
  currency_decimals: number
  timezone: string
  default_locale: string
  tax_rate_bp: number
  tax_inclusive: number
  max_session_minutes: number
  rounding_minutes: number
  minimum_charge_minutes: number
  closing_time: string
  approval_threshold_minor: number
  receipt_number_prefix: string
  receipt_footer: string | null
  ewallet_name: string | null
  ewallet_address: string | null
  ewallet_qr_r2_key: string | null
  loyalty_enabled: number
  loyalty_stamp_goal: number
  loyalty_stamp_trigger: 'honored' | 'created'
  loyalty_reward_kind: 'percent' | 'fixed'
  loyalty_reward_bp: number
  loyalty_reward_minor: number
  updated_at: string
}

export async function getSettings(db: D1Database): Promise<SettingsRow | null> {
  return db.prepare('SELECT * FROM settings WHERE id = ?').bind('default').first<SettingsRow>()
}

export type StaffRow = {
  id: string
  full_name: string
  role: 'superadmin' | 'admin' | 'employee'
  login_kind: 'email' | 'username'
  email: string | null
  username: string | null
  password_hash: string | null
  pin_hash: string | null
  status: 'active' | 'suspended' | 'archived'
  failed_attempts: number
  locked_until: string | null
}

export const publicStaff = (row: {
  id: string
  full_name: string
  role: string
  login_kind: string
  email: string | null
  username: string | null
}) => ({
  id: row.id,
  fullName: row.full_name,
  role: row.role,
  loginKind: row.login_kind,
  email: row.email,
  username: row.username,
})

export async function countRows(db: D1Database): Promise<Record<string, number>> {
  const names = [
    'staff',
    'device_types',
    'devices',
    'cafe_tables',
    'product_categories',
    'products',
    'bookings',
    'play_sessions',
    'orders',
    'payments',
    'loyalty_customers',
  ]
  const out: Record<string, number> = {}
  const rows = await db.batch(
    names.map((name) => db.prepare(`SELECT COUNT(*) AS n FROM ${name}`)),
  )
  rows.forEach((result, index) => {
    out[names[index]] = Number((result.results?.[0] as { n: number } | undefined)?.n ?? 0)
  })
  return out
}
