// The portal is written against D1's interface: prepare / bind / first / all /
// run and batch, with `?` placeholders. This is that interface on top of
// Postgres, so the worker code does not need a second copy of every query. The
// SQLite dialect differences are handled in ./sql, one statement at a time.
import { toPostgres } from './sql'

export type PgQueryResult = { rows: Record<string, unknown>[]; rowCount: number }

export type PgClient = {
  query(sql: string, params?: unknown[]): Promise<PgQueryResult>
}

export type PgLease = { client: PgClient; release(): void }

/** How a Postgres connection is obtained: a pool in production, a test engine in tests. */
export type PgRunner = { acquire(): Promise<PgLease> }

export type PgResult<T> = {
  results: T[]
  success: true
  meta: { changes: number; last_row_id: number; duration: number }
}

/** D1 accepts these values; Postgres is stricter about what it will bind. */
function normalizeParam(value: unknown): unknown {
  if (value === undefined) return null
  if (typeof value === 'boolean') return value ? 1 : 0
  if (value instanceof Date) return value.toISOString()
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  return value
}

export class PgStatement {
  constructor(
    private readonly db: PgDatabase,
    readonly sql: string,
    readonly params: unknown[],
  ) {}

  bind(...values: unknown[]): PgStatement {
    return new PgStatement(this.db, this.sql, values.map(normalizeParam))
  }

  async all<T = Record<string, unknown>>(): Promise<PgResult<T>> {
    const result = await this.db.execute(this.sql, this.params)
    return {
      results: result.rows as T[],
      success: true,
      meta: { changes: 0, last_row_id: 0, duration: 0 },
    }
  }

  async first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
    const result = await this.db.execute(this.sql, this.params)
    const row = result.rows[0]
    if (!row) return null
    return (column ? row[column] : row) as T
  }

  async run(): Promise<PgResult<never>> {
    const result = await this.db.execute(this.sql, this.params)
    return {
      results: [],
      success: true,
      meta: { changes: result.rowCount, last_row_id: 0, duration: 0 },
    }
  }
}

export class PgDatabase {
  private readonly translated = new Map<string, string>()

  constructor(private readonly runner: PgRunner) {}

  prepare(sql: string): PgStatement {
    return new PgStatement(this, sql, [])
  }

  /** Postgres form of a statement, translated once per distinct statement. */
  sql(sql: string): string {
    let value = this.translated.get(sql)
    if (value === undefined) {
      value = toPostgres(sql)
      this.translated.set(sql, value)
    }
    return value
  }

  async execute(sql: string, params: unknown[]): Promise<PgQueryResult> {
    const lease = await this.runner.acquire()
    try {
      return await lease.client.query(this.sql(sql), params)
    } finally {
      lease.release()
    }
  }

  /**
   * D1 runs a batch as one transaction on one connection, and so does this:
   * a close that writes a session, a payment and a receipt can never half-apply.
   */
  async batch(statements: PgStatement[]): Promise<PgResult<Record<string, unknown>>[]> {
    if (statements.length === 0) return []
    const lease = await this.runner.acquire()
    const results: PgResult<Record<string, unknown>>[] = []
    try {
      await lease.client.query('BEGIN')
      for (const statement of statements) {
        const result = await lease.client.query(this.sql(statement.sql), statement.params)
        results.push({
          results: result.rows,
          success: true,
          meta: { changes: result.rowCount, last_row_id: 0, duration: 0 },
        })
      }
      await lease.client.query('COMMIT')
      return results
    } catch (error) {
      await lease.client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      lease.release()
    }
  }
}
