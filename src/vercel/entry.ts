// Vercel entry point. This file is bundled by `bun run build:vercel` into a
// single self-contained api/index.js, because Vercel runs everything under api/
// as plain Node ESM without resolving relative TypeScript imports. Every
// request lands here (vercel.json rewrites /api/* onto the function) and the
// same Hono app the Sites deployment serves runs on it, with Postgres in place
// of D1 and a database-backed store in place of R2.
import { createApp } from '../worker/app'
import type { Env } from '../worker/auth'
import { ensureSchema } from '../worker/db'
import { PgDatabase } from '../worker/pg/database'
import { createPoolRunner, sslFor } from '../worker/pg/driver'
import { PgFiles } from '../worker/pg/files'

const app = createApp()

/**
 * Every Postgres integration Vercel offers injects the same URL under its own
 * name, so the first one that is set is used rather than only DATABASE_URL.
 */
const CONNECTION_VARS = [
  'DATABASE_URL',
  'POSTGRES_URL',
  'POSTGRES_PRISMA_URL',
  'DATABASE_URL_UNPOOLED',
  'POSTGRES_URL_NON_POOLING',
  'PG_CONNECTION_STRING',
  'SUPABASE_DB_URL',
  'DATABASE_POSTGRES_URL',
  'DB_URL',
] as const

/** Names only, never values: what a health answer may say about the environment. */
const DB_HINT_VARS = [
  ...CONNECTION_VARS,
  'PGHOST',
  'PGUSER',
  'PGDATABASE',
  'PGURL',
  'SUPABASE_URL',
] as const

function presentDbVariables(): string[] {
  return DB_HINT_VARS.filter((name) => Boolean(process.env[name]?.trim()))
}

export function connectionStringFrom(env: Record<string, string | undefined>): string | null {
  for (const name of CONNECTION_VARS) {
    const value = env[name]?.trim()
    if (value) return value
  }
  return null
}

/** The variable that is actually in use, so a wrong one can be spotted by name. */
function connectionVariable(env: Record<string, string | undefined>): string | null {
  return CONNECTION_VARS.find((name) => Boolean(env[name]?.trim())) ?? null
}

/** A message that may quote a URL never leaves the process: the password is in it. */
function withoutSecrets(text: string): string {
  return text
    .replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, 'postgres://…')
    .replace(/\b(password|passwd|pwd)\s*[=:]\s*\S+/gi, '$1=…')
    .slice(0, 300)
}

function describeError(error: unknown): { code?: string; message: string } {
  if (error instanceof Error) {
    const code = (error as Error & { code?: unknown }).code
    return {
      ...(typeof code === 'string' ? { code } : {}),
      message: withoutSecrets(error.message || error.name),
    }
  }
  return { message: withoutSecrets(String(error)) }
}

/**
 * A failed health probe says only that the database is not usable. The same
 * answer, with the variable in use, the host it points at and the driver's own
 * error, is what makes a deployment fixable from outside: it never contains the
 * connection string, only its shape.
 */
async function healthDetails(env: Env): Promise<Record<string, unknown>> {
  const name = connectionVariable(process.env)
  const raw = name ? (process.env[name] ?? '').trim() : ''
  const target: Record<string, unknown> = { var: name, present: presentDbVariables() }
  if (raw) {
    try {
      const url = new URL(raw)
      target.host = url.hostname
      target.port = url.port || '5432'
      target.tls = sslFor(raw) === false ? 'off' : 'on'
      // A pooler is reachable over IPv4; Supabase's direct host is IPv6-only.
      target.pooler = /pooler\.supabase\.com$/.test(url.hostname)
    } catch {
      target.host = 'unparsable'
    }
  }
  try {
    await ensureSchema(env.DB)
    return { ...target, schema: 'ready' }
  } catch (error) {
    console.error('health details: schema check failed', error)
    return { ...target, schema: 'error', reason: describeError(error) }
  }
}

let cached: Env | null = null

/** One database per instance, so the schema check and its cache survive requests. */
function runtimeEnv(): Env {
  if (cached) return cached
  const connectionString = connectionStringFrom(process.env)
  if (!connectionString)
    throw new Error(
      `No Postgres connection string is set. Add one of ${CONNECTION_VARS.join(', ')} to this project.`,
    )
  const db = new PgDatabase(createPoolRunner(connectionString))
  cached = {
    DB: db as unknown as D1Database,
    FILES: new PgFiles(db) as unknown as R2Bucket,
    // Static files are served by Vercel's CDN; nothing reaches Hono for them.
    ASSETS: {
      fetch: async () => new Response('Not found', { status: 404 }),
    } as unknown as Fetcher,
    APP_ORIGIN: process.env.APP_ORIGIN,
  }
  return cached
}

/**
 * A rewrite can deliver the request as /api/index; the app routes on the path
 * the browser actually asked for, so that path is restored when it is available.
 */
function restorePath(request: Request): Request {
  const url = new URL(request.url)
  if (url.pathname !== '/api' && url.pathname !== '/api/index') return request
  const original =
    request.headers.get('x-vercel-original-path') ?? request.headers.get('x-forwarded-uri')
  if (!original) return request
  const [path, query] = original.split('?')
  if (!path.startsWith('/api/')) return request
  const restored = new URL(url)
  restored.pathname = path
  restored.search = query ? `?${query}` : ''
  // A body has to be handed on as a stream, which Node only accepts with duplex.
  const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body
  return new Request(restored, {
    method: request.method,
    headers: request.headers,
    body,
    duplex: 'half',
  } as RequestInit)
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'private, no-store',
    },
  })
}

export default {
  async fetch(request: Request): Promise<Response> {
    let env: Env
    try {
      env = runtimeEnv()
    } catch (error) {
      // The portal is deployed but has not been pointed at a database yet. That
      // is a setup problem, not a crash: say so, and keep /api/health answerable
      // so the reason can be read from outside without the function logs.
      console.error('portal runtime unavailable', error)
      const reason = error instanceof Error ? error.message : 'unknown error'
      // The names are listed so a deployment pointed at the wrong variable can
      // be diagnosed from outside; the values never leave the process.
      if (new URL(request.url).pathname === '/api/health')
        return json({ ok: true, db: 'unconfigured', reason, present: presentDbVariables() }, 200)
      return json({ error: 'server_unconfigured', message: reason }, 503)
    }
    try {
      const response = await app.fetch(restorePath(request), env)
      if (new URL(request.url).pathname === '/api/health' && response.ok) {
        const body = (await response.clone().json().catch(() => null)) as {
          db?: string
        } | null
        if (body?.db === 'error')
          return json({ ...body, ...(await healthDetails(env)) }, response.status)
      }
      return response
    } catch (error) {
      console.error('portal request failed', error)
      return json({ error: 'server_error', message: 'The server could not complete this request.' }, 500)
    }
  },
}
