// The production side of ./database: one small connection pool per instance,
// shared by every request that instance serves.
import type { Pool } from 'pg'
import type { PgLease, PgQueryResult, PgRunner } from './database'

type PgModule = {
  Pool: new (config: Record<string, unknown>) => Pool
  types: { setTypeParser(oid: number, parse: (value: string) => unknown): void }
}

let modulePromise: Promise<PgModule> | null = null

/**
 * Loaded on first use rather than at import, so a deployment that cannot load
 * the driver answers with a readable error instead of failing to boot at all.
 */
function loadPg(): Promise<PgModule> {
  modulePromise ??= import('pg')
    .then((loaded) => {
      const pg = ((loaded as unknown as { default?: PgModule }).default ??
        loaded) as unknown as PgModule
      // D1 hands back numbers for counts and sums; Postgres would hand back
      // strings for int8 and numeric, which the worker adds and compares.
      pg.types.setTypeParser(20, (value: string) => Number(value))
      pg.types.setTypeParser(1700, (value: string) => Number(value))
      return pg
    })
    .catch((error: unknown) => {
      modulePromise = null
      throw error
    })
  return modulePromise
}

/**
 * Managed Postgres URLs ask for TLS, and several poolers present a chain Node
 * has no root for, so the certificate is not verified. A local engine gets no
 * TLS at all, which is how `postgres://localhost` is meant to work.
 */
export function sslFor(connectionString: string): false | { rejectUnauthorized: boolean } {
  let url: URL
  try {
    url = new URL(connectionString)
  } catch {
    return { rejectUnauthorized: false }
  }
  const mode = (url.searchParams.get('sslmode') ?? url.searchParams.get('ssl') ?? '').toLowerCase()
  if (mode === 'disable' || mode === 'false') return false
  if (['localhost', '127.0.0.1', '[::1]', '::1'].includes(url.hostname)) return false
  return { rejectUnauthorized: false }
}

const SSL_PARAMS = [
  'sslmode',
  'ssl',
  'sslrootcert',
  'sslcert',
  'sslkey',
  'sslnegotiation',
]

/**
 * pg parses the connection string over the options it is given, so a
 * `?sslmode=require` in a managed provider's URL replaces this pool's own TLS
 * choice with one that verifies the chain: on a pooler whose chain Node has no
 * root for, every connection then fails with SELF_SIGNED_CERT_IN_CHAIN. The
 * parameters are removed so the settings below are the ones that apply.
 */
export function withoutSslParams(connectionString: string): string {
  try {
    const url = new URL(connectionString)
    let touched = false
    for (const name of SSL_PARAMS) {
      if (!url.searchParams.has(name)) continue
      url.searchParams.delete(name)
      touched = true
    }
    return touched ? url.toString() : connectionString
  } catch {
    return connectionString
  }
}

export function createPoolRunner(connectionString: string): PgRunner {
  let poolPromise: Promise<Pool> | null = null
  const pool = (): Promise<Pool> => {
    poolPromise ??= loadPg().then(
      (pg) =>
        new pg.Pool({
          connectionString: withoutSslParams(connectionString),
          ssl: sslFor(connectionString),
          max: Number(process.env.PG_POOL_MAX ?? 4),
          idleTimeoutMillis: 10_000,
          connectionTimeoutMillis: 10_000,
        }),
    )
    return poolPromise
  }
  return {
    async acquire(): Promise<PgLease> {
      const client = await (await pool()).connect()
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
