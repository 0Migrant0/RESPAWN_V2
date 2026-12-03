// A browser cannot read a MAC address, so the portal gives every browser its own
// device id. The server mints that id and keeps it in an HttpOnly cookie signed
// with a secret that only this deployment knows: the browser cannot read it,
// invent one, or swap it for the id of a known device, so an account handed to
// someone else always shows up as the device it was really used from.
import type { Context } from 'hono'
import type { AppContext } from './context'
import { readCookie } from './auth'

const COOKIE = 'respawn_device'
const SECRET_NAME = 'device_cookie'
const MAX_AGE = 2 * 365 * 24 * 60 * 60

const encoder = new TextEncoder()
const keyCache = new WeakMap<D1Database, Promise<CryptoKey>>()

function base64url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function hmacKey(db: D1Database): Promise<CryptoKey> {
  const cached = keyCache.get(db)
  if (cached) return cached
  const pending = (async () => {
    const read = () =>
      db
        .prepare('SELECT value FROM app_secrets WHERE name = ?')
        .bind(SECRET_NAME)
        .first<{ value: string }>()
    let value = (await read())?.value
    if (!value) {
      value = base64url(crypto.getRandomValues(new Uint8Array(32)))
      await db
        .prepare('INSERT OR IGNORE INTO app_secrets (name, value, created_at) VALUES (?, ?, ?)')
        .bind(SECRET_NAME, value, new Date().toISOString())
        .run()
      // Another request may have won the insert; always sign with the stored one.
      value = (await read())?.value ?? value
    }
    return crypto.subtle.importKey(
      'raw',
      encoder.encode(value),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    )
  })()
  keyCache.set(db, pending)
  return pending
}

async function sign(db: D1Database, id: string): Promise<string> {
  const key = await hmacKey(db)
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(`device:${id}`))
  return base64url(new Uint8Array(signature))
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

// Behind the preview/reverse proxy the worker sees a plain-http URL while the
// browser is on https, so the forwarding headers decide whether Secure may be set.
function isSecure(request: Request): boolean {
  if (new URL(request.url).protocol === 'https:') return true
  const forwarded = request.headers.get('X-Forwarded-Proto')?.split(',')[0]?.trim().toLowerCase()
  if (forwarded === 'https') return true
  return /"scheme"\s*:\s*"https"/.test(request.headers.get('CF-Visitor') || '')
}

function deviceCookie(id: string, signature: string, request: Request): string {
  const secure = isSecure(request)
  return [
    `${COOKIE}=${id}.${signature}`,
    'Path=/',
    'HttpOnly',
    // A portal opened inside another site's frame is a cross-site request, and
    // only a SameSite=None cookie travels with it.
    secure ? 'SameSite=None; Secure' : 'SameSite=Lax',
    `Max-Age=${MAX_AGE}`,
  ].join('; ')
}

/** The device id this browser already carries, or null when it carries none. */
export async function deviceIdFrom(c: Context<AppContext>): Promise<string | null> {
  const raw = readCookie(c.req.raw, COOKIE)
  if (!raw) return null
  const [id, signature] = raw.split('.')
  if (!id || !signature) return null
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) return null
  return sameText(signature, await sign(c.env.DB, id)) ? id : null
}

/**
 * The device id for this browser, minting a signed cookie the first time this
 * device is seen. Called only once a sign-in has succeeded, so a wrong password
 * never hands out a cookie.
 */
export async function ensureDeviceId(c: Context<AppContext>): Promise<string> {
  const existing = await deviceIdFrom(c)
  if (existing) return existing
  const id = crypto.randomUUID()
  c.header('Set-Cookie', deviceCookie(id, await sign(c.env.DB, id), c.req.raw), { append: true })
  return id
}
