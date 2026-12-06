import { describe, expect, test } from 'bun:test'
import { hashSecret, newToken, sha256, verifySecret } from '../src/worker/auth'

describe('staff credentials', () => {
  test('hashes and verifies a password', async () => {
    const stored = await hashSecret('correct horse battery')
    // 100,000 is the highest iteration count Cloudflare Workers can verify.
    expect(stored.startsWith('pbkdf2$100000$')).toBe(true)
    expect(await verifySecret('correct horse battery', stored)).toBe(true)
    expect(await verifySecret('wrong password', stored)).toBe(false)
  })

  test('rejects empty or malformed hashes', async () => {
    expect(await verifySecret('x', null)).toBe(false)
    expect(await verifySecret('x', '')).toBe(false)
    expect(await verifySecret('x', 'plain-text')).toBe(false)
  })

  test('issues opaque session tokens with stable hashes', async () => {
    const token = newToken()
    expect(token.length).toBeGreaterThan(40)
    expect(await sha256(token)).toBe(await sha256(token))
    expect(await sha256(token)).not.toBe(token)
  })
})
