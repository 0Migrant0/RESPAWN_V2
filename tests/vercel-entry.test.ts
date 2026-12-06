import { describe, expect, test } from 'bun:test'
import entry, { connectionStringFrom } from '../src/vercel/entry'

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
