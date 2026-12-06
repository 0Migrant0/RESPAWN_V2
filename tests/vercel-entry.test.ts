import { describe, expect, test } from 'bun:test'
import entry, { connectionStringFrom } from '../src/vercel/entry'
import { sslFor, withoutSslParams } from '../src/worker/pg/driver'

const NAMES = [
  'DATABASE_URL',
  'POSTGRES_URL',
  'DATABASE_URL_UNPOOLED',
  'POSTGRES_URL_NON_POOLING',
  'PG_CONNECTION_STRING',
]

/** Runs without any connection string, then puts the environment back. */
async function unconfigured(run: () => Promise<void>): Promise<void> {
  const saved = NAMES.map((name) => [name, process.env[name]] as const)
  for (const name of NAMES) delete process.env[name]
  try {
    await run()
  } finally {
    for (const [name, value] of saved) if (value !== undefined) process.env[name] = value
  }
}

const get = (path: string) => new Request(`https://portal.example.test${path}`)

describe('vercel entry without a database', () => {
  test('an API route answers 503 with a reason instead of crashing', async () => {
    await unconfigured(async () => {
      const response = await entry.fetch(get('/api/session'))
      expect(response.status).toBe(503)
      const body = (await response.json()) as { error: string; message: string }
      expect(body.error).toBe('server_unconfigured')
      expect(body.message).toContain('DATABASE_URL')
    })
  })

  test('health still answers, and says the database is not configured', async () => {
    await unconfigured(async () => {
      const response = await entry.fetch(get('/api/health'))
      expect(response.status).toBe(200)
      const body = (await response.json()) as { ok: boolean; db: string; present: string[] }
      expect(body.ok).toBe(true)
      expect(body.db).toBe('unconfigured')
      // Names only, so a deployment can be diagnosed without printing a secret.
      expect(Array.isArray(body.present)).toBe(true)
      expect(body.present).not.toContain('DATABASE_URL')
    })
  })
})

describe('pooler TLS settings', () => {
  const url =
    'postgresql://postgres.ref:pw@aws-0-eu-central-2.pooler.supabase.com:6543/postgres?sslmode=require&pgbouncer=true'

  test('ssl parameters pg would verify against are removed', () => {
    const cleaned = withoutSslParams(url)
    expect(cleaned).not.toContain('sslmode')
    expect(cleaned).toContain('pgbouncer=true')
    expect(cleaned).toContain('postgres.ref:pw@')
    expect(withoutSslParams('postgres://localhost/db')).toBe('postgres://localhost/db')
  })

  test('a local engine gets no TLS, a remote one has it unverified', () => {
    expect(sslFor('postgres://localhost:5432/db')).toBe(false)
    expect(sslFor('postgres://host/db?sslmode=disable')).toBe(false)
    expect(sslFor(url)).toEqual({ rejectUnauthorized: false })
  })
})

describe('connection string', () => {
  test('prefers DATABASE_URL and falls back to the names Vercel injects', () => {
    expect(connectionStringFrom({ POSTGRES_URL: 'postgres://fallback' })).toBe('postgres://fallback')
    expect(
      connectionStringFrom({
        DATABASE_URL: 'postgres://primary',
        POSTGRES_URL: 'postgres://fallback',
      }),
    ).toBe('postgres://primary')
    expect(connectionStringFrom({ DATABASE_URL: '   ' })).toBeNull()
    expect(connectionStringFrom({})).toBeNull()
  })
})
