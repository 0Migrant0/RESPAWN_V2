// The production side of ./database: one small connection pool per instance,
// shared by every request that instance serves.
import pg from 'pg'
import type { PgLease, PgQueryResult, PgRunner } from './database'

// D1 hands back numbers for counts and sums; Postgres would hand back strings
// for int8 and numeric, which the worker compares and adds directly.
pg.types.setTypeParser(20, (value: string) => Number(value))
pg.types.setTypeParser(1700, (value: string) => Number(value))

export function createPoolRunner(connectionString: string): PgRunner {
  const pool = new pg.Pool({
    connectionString,
    max: Number(process.env.PG_POOL_MAX ?? 4),
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
  })
  return {
    async acquire(): Promise<PgLease> {
      const client = await pool.connect()
      return {
        client: {
          async query(sql: string, params: unknown[] = []): Promise<PgQueryResult> {
            const result = await client.query(sql, params as unknown[])
            return { rows: result.rows as Record<string, unknown>[], rowCount: result.rowCount ?? 0 }
          },
        },
        release: () => client.release(),
      }
    },
  }
}
