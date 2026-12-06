// Vercel entry point. Every request lands here (vercel.json rewrites /api/* onto
// this function) and the same Hono app the Sites deployment serves runs on it,
// with Postgres in place of D1 and a database-backed store in place of R2.
import { createApp } from '../src/worker/app'
import type { Env } from '../src/worker/auth'
import { PgDatabase } from '../src/worker/pg/database'
import { createPoolRunner } from '../src/worker/pg/driver'
import { PgFiles } from '../src/worker/pg/files'

const app = createApp()

let cached: Env | null = null

/** One database per instance, so the schema check and its cache survive requests. */
function runtimeEnv(): Env {
  if (cached) return cached
  const connectionString = process.env.DATABASE_URL
  if (!connectionString)
    throw new Error('DATABASE_URL is not set; add the Postgres connection string to this project.')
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
 * A rewrite delivers the request as /api/index; the app routes on the path the
 * browser actually asked for, so that path is restored when it is available.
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
  return new Request(restored, request)
}

export default {
  async fetch(request: Request): Promise<Response> {
    return app.fetch(restorePath(request), runtimeEnv())
  },
}
