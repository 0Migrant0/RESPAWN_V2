// Staff authentication: e-mail + password for superadmin/admin, username + PIN
// for employees. Sessions are opaque random tokens; only the SHA-256 is stored.

export type Env = {
  ASSETS: Fetcher
  DB: D1Database
  APP_ORIGIN?: string
  FILES?: R2Bucket
}

const COOKIE = 'respawn_session'
// Workers refuses PBKDF2 above 100,000 iterations ("iteration counts above
// 100000 are not supported"), so a higher count fails every sign-in outright.
const ITERATIONS = 100_000
const SESSION_HOURS = 12
const MAX_FAILED = 5
const LOCK_MINUTES = 15

const enc = new TextEncoder()

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export async function hashSecret(secret: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, [
    'deriveBits',
  ])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS },
    key,
    256,
  )
  return `pbkdf2$${ITERATIONS}$${toBase64(salt)}$${toBase64(new Uint8Array(bits))}`
}

export async function verifySecret(secret: string, stored: string | null): Promise<boolean> {
  if (!stored) return false
  const [scheme, rawIterations, rawSalt, rawHash] = stored.split('$')
  if (scheme !== 'pbkdf2' || !rawIterations || !rawSalt || !rawHash) return false
  // The stored count is honoured up to a sanity ceiling: a hash made with more
  // iterations than this runtime allows cannot be derived here anyway, and the
  // derive below refuses it as a mismatch instead of guessing a weaker hash.
  const iterations = Number(rawIterations)
  if (!Number.isFinite(iterations) || iterations < 10_000 || iterations > 2_000_000)
    return false
  try {
    const key = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, [
      'deriveBits',
    ])
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: fromBase64(rawSalt), iterations },
      key,
      256,
    )
    const expected = fromBase64(rawHash)
    const actual = new Uint8Array(bits)
    if (expected.length !== actual.length) return false
    let diff = 0
    for (let i = 0; i < expected.length; i += 1) diff |= expected[i] ^ actual[i]
    return diff === 0
  } catch {
    return false
  }
}

export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(value))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('Cookie')
  if (!header) return null
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) return rest.join('=') || null
  }
  return null
}

export function sessionCookie(token: string, request: Request): string {
  const secure = new URL(request.url).protocol === 'https:'
  return [
    `${COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_HOURS * 3600}`,
    secure ? 'Secure' : '',
  ]
    .filter(Boolean)
    .join('; ')
}

export function clearedCookie(): string {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
}

/**
 * Cookie-hostile clients (third-party iframes, privacy modes, proxies that drop
 * Set-Cookie) never send the session cookie back. The login response also
 * returns the token so the portal can replay it in this header.
 */
export const sessionTokenHeader = 'x-session-token'

export const sessionCookieName = COOKIE
export const sessionHours = SESSION_HOURS
export const maxFailedAttempts = MAX_FAILED
export const lockMinutes = LOCK_MINUTES

/**
 * Mutations must come from the portal itself. Behind the preview/reverse proxy the
 * worker can see an internal or plain-http request URL while the browser still
 * reports the public https origin, so trust the browser's own same-origin verdict
 * first, then compare the Origin host with the forwarded Host instead of the
 * worker's URL origin.
 */
export function sameOrigin(request: Request, env: Env): boolean {
  const fetchSite = request.headers.get('Sec-Fetch-Site')
  if (fetchSite === 'same-origin' || fetchSite === 'none') return true
  if (fetchSite && fetchSite !== 'same-site') return false

  const origin = request.headers.get('Origin')
  if (!origin) return true
  try {
    const actual = new URL(origin)
    if (env.APP_ORIGIN) return actual.origin === new URL(env.APP_ORIGIN).origin
    const requestUrl = new URL(request.url)
    const hosts = [
      request.headers.get('X-Forwarded-Host'),
      request.headers.get('Host'),
      requestUrl.host,
    ]
      .flatMap((value) => (value ? value.split(',') : []))
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean)
    return hosts.includes(actual.host.toLowerCase())
  } catch {
    return false
  }
}
