// The Vercel deployment runs the same worker code on Postgres. This drives the
// real app through the Postgres layer against a real Postgres engine (PGlite,
// Postgres compiled to wasm), so the schema, the dialect translation and the
// request handlers are all exercised together rather than in isolation.
import { afterAll, describe, expect, test } from 'bun:test'
import { PGlite } from '@electric-sql/pglite'
import { createApp } from '../src/worker/app'
import type { Env } from '../src/worker/auth'
import { PgDatabase, type PgRunner } from '../src/worker/pg/database'
import { PgFiles } from '../src/worker/pg/files'

const ORIGIN = 'https://respawn-vercel.test'

const pg = new PGlite()

const runner: PgRunner = {
  async acquire() {
    return {
      client: {
        async query(sql: string, params: unknown[] = []) {
          const result = await pg.query(sql, params)
          return {
            rows: result.rows as Record<string, unknown>[],
            rowCount: result.affectedRows ?? 0,
          }
        },
      },
      release: () => undefined,
    }
  },
}

const db = new PgDatabase(runner)
const files = new PgFiles(db)
const env = {
  DB: db as unknown as D1Database,
  FILES: files as unknown as R2Bucket,
  ASSETS: {
    fetch: async () => new Response('Not found', { status: 404 }),
  } as unknown as Fetcher,
  APP_ORIGIN: ORIGIN,
} as unknown as Env

const app = createApp()

type Call = RequestInit & { token?: string }

async function call(path: string, init: Call = {}) {
  const headers = new Headers(init.headers)
  headers.set('Origin', ORIGIN)
  if (init.token) headers.set('x-session-token', init.token)
  if (typeof init.body === 'string' && !headers.has('content-type'))
    headers.set('content-type', 'application/json')
  const { token: _token, ...rest } = init
  return app.fetch(new Request(`${ORIGIN}${path}`, { ...rest, headers }), env)
}

afterAll(async () => {
  await pg.close()
})

async function ownerToken(): Promise<string> {
  const response = await call('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      provider: 'admin',
      identifier: 'owner@example.com',
      secret: 'respawn-portal-1',
    }),
  })
  const body = (await response.json()) as { sessionToken?: string }
  if (response.status !== 200 || !body.sessionToken)
    throw new Error(`login failed: ${response.status} ${JSON.stringify(body)}`)
  return body.sessionToken
}

describe('portal on Postgres', () => {
  test('first run, sign-in and the seeded floor', async () => {
    const health = await call('/api/health')
    expect(health.status).toBe(200)
    expect(await health.json()).toEqual({ ok: true, db: 'ready' })

    const before = await call('/api/session')
    expect(((await before.json()) as { setupRequired: boolean }).setupRequired).toBe(true)

    const setup = await call('/api/setup', {
      method: 'POST',
      body: JSON.stringify({
        fullName: 'Osama',
        email: 'owner@example.com',
        password: 'respawn-portal-1',
      }),
    })
    expect(setup.status).toBe(201)
    const owner = (await setup.json()) as { sessionToken: string; staff: { role: string } }
    expect(owner.sessionToken).toBeTruthy()
    expect(owner.staff.role).toBe('superadmin')

    const floor = await call('/api/floor', { token: owner.sessionToken })
    expect(floor.status).toBe(200)
    const floorBody = (await floor.json()) as { zones: { tables: unknown[] }[] }
    expect(floorBody.zones.flatMap((zone) => zone.tables).length).toBe(8)

    const foundation = await call('/api/foundation', { token: owner.sessionToken })
    expect(foundation.status).toBe(200)
    expect(((await foundation.json()) as { counts: { staff: number } }).counts.staff).toBe(1)

    const signIn = await call('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        provider: 'admin',
        identifier: 'owner@example.com',
        secret: 'respawn-portal-1',
      }),
    })
    expect(signIn.status).toBe(200)
    expect(((await signIn.json()) as { sessionToken: string }).sessionToken).toBeTruthy()
  }, 120_000)

  test('a counter order can be opened, filled, settled and reported', async () => {
    const signIn = await call('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        provider: 'admin',
        identifier: 'owner@example.com',
        secret: 'respawn-portal-1',
      }),
    })
    const signInBody = (await signIn.json()) as { sessionToken?: string }
    if (signIn.status !== 200 || !signInBody.sessionToken)
      throw new Error(`login failed: ${signIn.status} ${JSON.stringify(signInBody)}`)
    const token = signInBody.sessionToken

    const created = await call('/api/orders', {
      method: 'POST',
      token,
      body: JSON.stringify({ kind: 'counter' }),
    })
    expect(created.status).toBe(201)
    const orderId = ((await created.json()) as { id: string }).id

    const item = await call(`/api/orders/${orderId}/items`, {
      method: 'POST',
      token,
      body: JSON.stringify({ name: 'شاي', unitPriceMinor: 5000, qty: 2 }),
    })
    expect(item.status).toBe(201)
    const board = (await item.json()) as { board: { orders: { id: string; totalMinor: number }[] } }
    expect(board.board.orders.find((order) => order.id === orderId)?.totalMinor).toBe(10_000)

    const settled = await call(`/api/orders/${orderId}/settle`, {
      method: 'POST',
      token,
      body: JSON.stringify({ method: 'cash' }),
    })
    expect(settled.status).toBe(200)
    const receipt = (await settled.json()) as {
      receiptNumber: string
      board: { recent: { totalMinor: number }[] }
    }
    expect(receipt.receiptNumber).toMatch(/^RSP-\d{8}-\d{4}$/)
    expect(receipt.board.recent[0]?.totalMinor).toBe(10_000)

    const receipts = await call('/api/receipts', { token })
    expect(receipts.status).toBe(200)
    expect(((await receipts.json()) as { receipts: unknown[] }).receipts.length).toBe(1)

    const report = await call('/api/reports/sales?preset=today', { token })
    expect(report.status).toBe(200)
    const sales = (await report.json()) as {
      totals: { revenueMinor: number }
      items: unknown[]
    }
    expect(sales.totals.revenueMinor).toBe(10_000)
    expect(sales.items.length).toBe(1)

    const backup = await call('/api/admin/backup', { token })
    expect(backup.status).toBe(200)
    const data = (await backup.json()) as { counts: Record<string, number> }
    expect(data.counts.orders).toBe(1)
    expect(data.counts.receipts).toBe(1)
  }, 120_000)

  test('files round-trip through the database store', async () => {
    const signIn = await call('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        provider: 'admin',
        identifier: 'owner@example.com',
        secret: 'respawn-portal-1',
      }),
    })
    const token = ((await signIn.json()) as { sessionToken: string }).sessionToken

    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
      0x52,
    ])
    const form = new FormData()
    form.set('file', new File([png], 'qr.png', { type: 'image/png' }))
    const upload = await call('/api/settings/ewallet-qr', { method: 'POST', token, body: form })
    expect(upload.status).toBe(200)

    const stored = await files.get('settings/ewallet-qr')
    expect(stored?.httpMetadata.contentType).toBe('image/png')
    expect(Array.from(stored?.body ?? [])).toEqual(Array.from(png))

    const served = await call('/api/settings/ewallet-qr', { token })
    expect(served.status).toBe(200)
    expect(served.headers.get('content-type')).toBe('image/png')
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(png)

    const removed = await call('/api/settings/ewallet-qr', { method: 'DELETE', token })
    expect(removed.status).toBe(200)
    expect(await files.get('settings/ewallet-qr')).toBeNull()
  }, 120_000)

  test('a device session, a booking and an employee PIN account', async () => {
    const token = await ownerToken()

    const catalog = await call('/api/admin/catalog', { token })
    expect(catalog.status).toBe(200)
    const setup = (await catalog.json()) as {
      types: { id: string }[]
      tables: { id: string }[]
    }
    const typeId = setup.types[0]!.id
    const tableId = setup.tables[0]!.id

    const device = await call('/api/admin/devices', {
      method: 'POST',
      token,
      body: JSON.stringify({ typeId, label: 'جهاز الاختبار' }),
    })
    expect(device.status).toBe(201)
    const deviceBody = (await device.json()) as { id?: string; device?: { id: string } }
    const deviceId = deviceBody.device?.id ?? deviceBody.id
    expect(deviceId).toBeTruthy()

    const session = await call('/api/sessions', {
      method: 'POST',
      token,
      body: JSON.stringify({ tableId, deviceIds: [deviceId] }),
    })
    expect(session.status).toBe(201)
    const sessionBody = (await session.json()) as { id?: string; session?: { id: string } }
    const sessionId = sessionBody.session?.id ?? sessionBody.id
    expect(sessionId).toBeTruthy()

    // The session view builds its device list with GROUP_CONCAT.
    const view = await call(`/api/sessions/${sessionId}`, { token })
    expect(view.status).toBe(200)
    expect(JSON.stringify(await view.json())).toContain('جهاز الاختبار')

    const booking = await call('/api/bookings', {
      method: 'POST',
      token,
      body: JSON.stringify({
        customerName: 'زبون تجريبي',
        customerPhone: '0999999999',
        isPaid: false,
        deviceIds: [deviceId!],
        source: 'phone',
        durationMinutes: 60,
        startsAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
        expectedGuests: 2,
        guests: 2,
      }),
    })
    expect(booking.status).toBe(201)
    const bookingBody = (await booking.json()) as { code?: string; booking?: { code: string } }
    expect(bookingBody.booking?.code ?? bookingBody.code).toMatch(/^BK-\d{8}-\d{4}$/)

    const staff = await call('/api/admin/staff', {
      method: 'POST',
      token,
      body: JSON.stringify({ role: 'employee', fullName: 'موظف تجريبي', username: 'employee1', pin: '1234' }),
    })
    expect(staff.status).toBe(201)

    const login = await call('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ provider: 'employee', identifier: 'employee1', secret: '1234' }),
    })
    expect(login.status).toBe(200)
  }, 120_000)

  test('a type is added and renamed, and a device-time coupon comes off a session', async () => {
    const token = await ownerToken()

    // A new type is its own price entry.
    const created = await call('/api/admin/types/new', {
      method: 'POST',
      token,
      body: JSON.stringify({ code: 'PSX', name: 'بلايستيشن تجريبي', hourlyRateMinor: 12_000, minMinutes: 60 }),
    })
    expect(created.status).toBe(201)
    const afterCreate = (await created.json()) as {
      types: { id: string; code: string; name: string; hourlyRateMinor: number }[]
    }
    const type = afterCreate.types.find((entry) => entry.code === 'PSX')
    expect(type).toBeTruthy()
    expect(type?.hourlyRateMinor).toBe(12_000)

    const duplicate = await call('/api/admin/types/new', {
      method: 'POST',
      token,
      body: JSON.stringify({ code: 'PSX', name: 'مكرر', hourlyRateMinor: 0, minMinutes: 0 }),
    })
    expect(duplicate.status).toBe(409)

    // The same save renames a type and sets its price.
    const saved = await call('/api/admin/types', {
      method: 'POST',
      token,
      body: JSON.stringify({
        rates: [{ id: type!.id, name: 'بلايستيشن ٤ برو', hourlyRateMinor: 15_000, minMinutes: 60 }],
      }),
    })
    expect(saved.status).toBe(200)
    const renamed = (await saved.json()) as { types: { id: string; name: string; hourlyRateMinor: number }[] }
    expect(renamed.types.find((entry) => entry.id === type!.id)?.name).toBe('بلايستيشن ٤ برو')
    expect(renamed.types.find((entry) => entry.id === type!.id)?.hourlyRateMinor).toBe(15_000)

    const catalog = await call('/api/admin/catalog', { token })
    const tables = ((await catalog.json()) as { tables: { id: string }[] }).tables

    const device = await call('/api/admin/devices', {
      method: 'POST',
      token,
      body: JSON.stringify({ typeId: type!.id, label: 'جهاز الكوبون' }),
    })
    expect(device.status).toBe(201)
    const deviceId = ((await device.json()) as { device: { id: string } }).device.id

    const session = await call('/api/sessions', {
      method: 'POST',
      token,
      body: JSON.stringify({ tableId: tables[2]!.id, deviceIds: [deviceId] }),
    })
    expect(session.status).toBe(201)
    const sessionId = ((await session.json()) as { session: { id: string } }).session.id

    const coupon = await call('/api/coupons', {
      method: 'POST',
      token,
      body: JSON.stringify({
        code: 'SESSION10',
        scope: 'devices',
        discountType: 'percent',
        percent: 10,
        maxUses: null,
        minSubtotalMinor: 0,
        minQty: 0,
        minDevices: 1,
        stackable: false,
        validFrom: null,
        validTo: null,
        active: true,
        targets: [],
      }),
    })
    expect(coupon.status).toBe(201)

    const applied = await call(`/api/sessions/${sessionId}/coupon`, {
      method: 'POST',
      token,
      body: JSON.stringify({ code: 'SESSION10' }),
    })
    expect(applied.status).toBe(200)
    // 60 minimum minutes at 15,000 an hour is 15,000, so 10% is 1,500.
    expect(((await applied.json()) as { coupon: { amountMinor: number } }).coupon.amountMinor).toBe(
      1_500,
    )

    const quoted = await call(`/api/sessions/${sessionId}/quote`, {
      method: 'POST',
      token,
      body: JSON.stringify({ mode: 'elapsed' }),
    })
    expect(quoted.status).toBe(200)
    const quoteBody = (await quoted.json()) as {
      quote: { discountMinor: number; timeMinor: number; totalMinor: number }
      coupon: { code: string } | null
    }
    expect(quoteBody.quote.discountMinor).toBe(1_500)
    expect(quoteBody.quote.totalMinor).toBe(quoteBody.quote.timeMinor - 1_500)
    expect(quoteBody.coupon?.code).toBe('SESSION10')

    // The open session screen shows the same coupon and amount as the checkout.
    const detail = await call(`/api/sessions/${sessionId}`, { token })
    const detailBody = (await detail.json()) as {
      coupon: { code: string; amountMinor: number } | null
      totals: { discountMinor: number; timeMinor: number; totalMinor: number }
    }
    expect(detailBody.coupon?.code).toBe('SESSION10')
    expect(detailBody.coupon?.amountMinor).toBe(1_500)
    // The open screen quotes the visit live, so its numbers are the close's.
    expect(detailBody.totals.discountMinor).toBe(quoteBody.quote.discountMinor)
    expect(detailBody.totals.timeMinor).toBe(quoteBody.quote.timeMinor)
    expect(detailBody.totals.totalMinor).toBe(quoteBody.quote.totalMinor)

    // An order coupon has nothing to discount here.
    await call('/api/coupons', {
      method: 'POST',
      token,
      body: JSON.stringify({
        code: 'CAFE10',
        scope: 'order',
        discountType: 'percent',
        percent: 10,
        maxUses: null,
        minSubtotalMinor: 0,
        minQty: 0,
        minDevices: 0,
        stackable: false,
        validFrom: null,
        validTo: null,
        active: true,
        targets: [],
      }),
    })
    const refused = await call(`/api/sessions/${sessionId}/coupon`, {
      method: 'POST',
      token,
      body: JSON.stringify({ code: 'CAFE10' }),
    })
    expect(refused.status).toBe(409)
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe('coupon_scope')

    const removed = await call(`/api/sessions/${sessionId}/coupon`, { method: 'DELETE', token })
    expect(removed.status).toBe(200)
    const afterRemove = await call(`/api/sessions/${sessionId}`, { token })
    expect(((await afterRemove.json()) as { coupon: unknown }).coupon).toBeNull()
    const requoted = await call(`/api/sessions/${sessionId}/quote`, {
      method: 'POST',
      token,
      body: JSON.stringify({ mode: 'elapsed' }),
    })
    expect(((await requoted.json()) as { quote: { discountMinor: number } }).quote.discountMinor).toBe(0)
  }, 120_000)

  test('a device moves to another type without losing its identity', async () => {
    const token = await ownerToken()

    const catalog = await call('/api/admin/catalog', { token })
    const setup = (await catalog.json()) as {
      types: { id: string; code: string }[]
    }
    expect(setup.types.length).toBeGreaterThan(1)
    const [from, to] = setup.types as [{ id: string; code: string }, { id: string; code: string }]

    // Give the target type a price, so the move is visible in the same response.
    const priced = await call('/api/admin/types', {
      method: 'POST',
      token,
      body: JSON.stringify({
        rates: [{ id: to.id, hourlyRateMinor: 37_500, minMinutes: 30 }],
      }),
    })
    expect(priced.status).toBe(200)

    const created = await call('/api/admin/devices', {
      method: 'POST',
      token,
      body: JSON.stringify({ typeId: from.id, label: 'جهاز تغيير النوع' }),
    })
    expect(created.status).toBe(201)
    const createdBody = (await created.json()) as { device: { id: string; typeId: string } }
    expect(createdBody.device.typeId).toBe(from.id)

    const moved = await call(`/api/admin/devices/${createdBody.device.id}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify({
        label: 'جهاز تغيير النوع',
        status: 'available',
        typeId: to.id,
        tableId: null,
      }),
    })
    expect(moved.status).toBe(200)
    const movedDevice = (await moved.json()) as {
      device: { id: string; label: string; typeId: string; typeCode: string; hourlyRateMinor: number }
    }
    expect(movedDevice.device.id).toBe(createdBody.device.id)
    expect(movedDevice.device.label).toBe('جهاز تغيير النوع')
    expect(movedDevice.device.typeId).toBe(to.id)
    expect(movedDevice.device.typeCode).toBe(to.code)
    expect(movedDevice.device.hourlyRateMinor).toBe(37_500)

    // A row editor can send anything; an unknown type is refused instead of written.
    const rejected = await call(`/api/admin/devices/${createdBody.device.id}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify({ typeId: 'seed-type-missing' }),
    })
    expect(rejected.status).toBe(400)
    expect(((await rejected.json()) as { error: { code: string } }).error.code).toBe('type')

    const unchanged = await call('/api/admin/catalog', { token })
    const after = (await unchanged.json()) as { devices: { id: string; typeId: string }[] }
    expect(after.devices.find((device) => device.id === createdBody.device.id)?.typeId).toBe(to.id)
  }, 120_000)

  test('the waiting list seats the customer staff pick, not the first in line', async () => {
    const token = await ownerToken()

    const catalog = await call('/api/admin/catalog', { token })
    const setup = (await catalog.json()) as { types: { id: string }[] }
    const makeDevice = async (label: string) => {
      const created = await call('/api/admin/devices', {
        method: 'POST',
        token,
        body: JSON.stringify({ typeId: setup.types[0]!.id, label }),
      })
      expect(created.status).toBe(201)
      return ((await created.json()) as { device: { id: string } }).device.id
    }
    const deviceId = await makeDevice('جهاز الدور')
    const spareDeviceId = await makeDevice('جهاز الدور الاحتياطي')

    const first = await call('/api/queue', {
      method: 'POST',
      token,
      body: JSON.stringify({ name: 'زبون أول', phone: '0999000111', partySize: 2 }),
    })
    expect(first.status).toBe(201)
    const firstEntry = ((await first.json()) as { entry: { id: string; ticket: number } }).entry
    expect(firstEntry.ticket).toBe(1)

    const second = await call('/api/queue', {
      method: 'POST',
      token,
      body: JSON.stringify({ name: 'زبون ثانٍ', partySize: 3, notes: 'قريب من الشاشة' }),
    })
    expect(second.status).toBe(201)
    const secondEntry = ((await second.json()) as { entry: { id: string; ticket: number } })
      .entry
    expect(secondEntry.ticket).toBe(2)

    // Editing keeps the entry's place in the queue.
    const edited = await call(`/api/queue/${secondEntry.id}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify({ name: 'زبون ثانٍ المعدل', partySize: 4 }),
    })
    expect(edited.status).toBe(200)
    const editedEntry = ((await edited.json()) as {
      entry: { name: string; partySize: number; ticket: number }
    }).entry
    expect(editedEntry.name).toBe('زبون ثانٍ المعدل')
    expect(editedEntry.partySize).toBe(4)
    expect(editedEntry.ticket).toBe(2)

    // The second arrival is seated first: the desk picks who goes next.
    const started = await call('/api/sessions', {
      method: 'POST',
      token,
      body: JSON.stringify({ deviceIds: [deviceId], queueId: secondEntry.id }),
    })
    expect(started.status).toBe(201)

    const board = await call('/api/queue', { token })
    const boardBody = (await board.json()) as {
      entries: { id: string; ticket: number }[]
      seatedToday: number
    }
    expect(boardBody.entries.map((entry) => entry.id)).toEqual([firstEntry.id])
    expect(boardBody.entries[0]?.ticket).toBe(1)
    expect(boardBody.seatedToday).toBeGreaterThan(0)

    // A seated entry cannot be seated again, and it stays as history.
    const again = await call('/api/sessions', {
      method: 'POST',
      token,
      body: JSON.stringify({ deviceIds: [spareDeviceId], queueId: secondEntry.id }),
    })
    expect(again.status).toBe(409)
    expect(((await again.json()) as { error: { code: string } }).error.code).toBe('queue_seated')
    const seatedDelete = await call(`/api/queue/${secondEntry.id}`, { method: 'DELETE', token })
    expect(seatedDelete.status).toBe(409)

    const removed = await call(`/api/queue/${firstEntry.id}`, { method: 'DELETE', token })
    expect(removed.status).toBe(200)
    const gone = await call(`/api/queue/${firstEntry.id}`, { method: 'DELETE', token })
    expect(gone.status).toBe(404)
  }, 120_000)

  test('a mistyped name is corrected and its card replaced before close', async () => {
    const token = await ownerToken()
    const program = {
      enabled: true,
      stampGoal: 8,
      stampTrigger: 'honored',
      rewardKind: 'percent',
      rewardBp: 1000,
      rewardMinor: 0,
    }
    const enabled = await call('/api/loyalty/settings', {
      method: 'PATCH',
      token,
      body: JSON.stringify(program),
    })
    expect(enabled.status).toBe(200)

    const makeCard = async (name: string) => {
      const created = await call('/api/loyalty/customers', {
        method: 'POST',
        token,
        body: JSON.stringify({ name }),
      })
      expect(created.status).toBe(201)
      return ((await created.json()) as { customer: { cardCode: string } }).customer.cardCode
    }
    // The name typed at the door matches the first card; the corrected name
    // matches the second, so the mistake is visible on the session.
    const typedCard = await makeCard('نور الدين')
    const rightCard = await makeCard('نور')

    const catalog = await call('/api/admin/catalog', { token })
    const setup = (await catalog.json()) as { types: { id: string }[] }
    const made = await call('/api/admin/devices', {
      method: 'POST',
      token,
      body: JSON.stringify({ typeId: setup.types[0]!.id, label: 'جهاز تصحيح الاسم' }),
    })
    expect(made.status).toBe(201)
    const deviceId = ((await made.json()) as { device: { id: string } }).device.id

    const started = await call('/api/sessions', {
      method: 'POST',
      token,
      body: JSON.stringify({ deviceIds: [deviceId], customerName: 'نور الدين' }),
    })
    expect(started.status).toBe(201)
    const sessionId = ((await started.json()) as { session: { id: string } }).session.id
    const before = (await (await call(`/api/sessions/${sessionId}`, { token })).json()) as {
      loyaltyCard: { cardCode: string } | null
    }
    expect(before.loyaltyCard?.cardCode).toBe(typedCard)

    // Correcting the name drops the card that only carried the wrong name and
    // picks up the card of the customer staff meant.
    const corrected = await call(`/api/sessions/${sessionId}/customer`, {
      method: 'PATCH',
      token,
      body: JSON.stringify({ customerName: 'نور' }),
    })
    expect(corrected.status).toBe(200)
    const correctedBody = (await corrected.json()) as {
      session: { customerName: string }
      loyaltyCard: { cardCode: string } | null
    }
    expect(correctedBody.session.customerName).toBe('نور')
    expect(correctedBody.loyaltyCard?.cardCode).toBe(rightCard)

    // Staff can take the card off, and name a different one, before close.
    const detached = await call(`/api/sessions/${sessionId}/customer`, {
      method: 'PATCH',
      token,
      body: JSON.stringify({ customerName: 'نور', detachCard: true }),
    })
    expect(detached.status).toBe(200)
    expect(((await detached.json()) as { loyaltyCard: unknown }).loyaltyCard).toBeNull()

    const replaced = await call(`/api/sessions/${sessionId}/customer`, {
      method: 'PATCH',
      token,
      body: JSON.stringify({ customerName: 'نور', loyaltyCode: typedCard }),
    })
    expect(replaced.status).toBe(200)
    expect(
      ((await replaced.json()) as { loyaltyCard: { cardCode: string } | null }).loyaltyCard
        ?.cardCode,
    ).toBe(typedCard)

    const saved = (await (await call(`/api/sessions/${sessionId}`, { token })).json()) as {
      session: { customerName: string }
      loyaltyCard: { cardCode: string } | null
    }
    expect(saved.session.customerName).toBe('نور')
    expect(saved.loyaltyCard?.cardCode).toBe(typedCard)

    const disabled = await call('/api/loyalty/settings', {
      method: 'PATCH',
      token,
      body: JSON.stringify({ ...program, enabled: false }),
    })
    expect(disabled.status).toBe(200)
  }, 120_000)

  test('a name typed another way still finds its one card', async () => {
    const token = await ownerToken()
    const program = {
      enabled: true,
      stampGoal: 8,
      stampTrigger: 'honored',
      rewardKind: 'percent',
      rewardBp: 1000,
      rewardMinor: 0,
    }
    expect(
      (
        await call('/api/loyalty/settings', {
          method: 'PATCH',
          token,
          body: JSON.stringify(program),
        })
      ).status,
    ).toBe(200)

    const makeCard = async (name: string) => {
      const created = await call('/api/loyalty/customers', {
        method: 'POST',
        token,
        body: JSON.stringify({ name }),
      })
      expect(created.status).toBe(201)
      return ((await created.json()) as { customer: { cardCode: string } }).customer.cardCode
    }
    const makeDevice = async (label: string) => {
      const catalog = await call('/api/admin/catalog', { token })
      const setup = (await catalog.json()) as { types: { id: string }[] }
      const made = await call('/api/admin/devices', {
        method: 'POST',
        token,
        body: JSON.stringify({ typeId: setup.types[0]!.id, label }),
      })
      expect(made.status).toBe(201)
      return ((await made.json()) as { device: { id: string } }).device.id
    }
    const start = async (customerName: string, label: string) => {
      const started = await call('/api/sessions', {
        method: 'POST',
        token,
        body: JSON.stringify({ deviceIds: [await makeDevice(label)], customerName }),
      })
      expect(started.status).toBe(201)
      const id = ((await started.json()) as { session: { id: string } }).session.id
      return (await (await call(`/api/sessions/${id}`, { token })).json()) as {
        session: { customerName: string }
        loyaltyCard: { cardCode: string } | null
      }
    }

    // On file as «أحمد الحُسيني»; the door types it with a bare alef, no damma
    // and a double space.
    const husseini = await makeCard('أحمد الحُسيني')
    const typed = await start('  احمد   الحسيني ', 'جهاز الاسم العربي')
    expect(typed.loyaltyCard?.cardCode).toBe(husseini)

    // The desk's own search folds the same way, so a variant spelling finds the
    // card instead of offering to issue a second one.
    const searched = (await (
      await call(`/api/loyalty?q=${encodeURIComponent('احمد الحسيني')}`, { token })
    ).json()) as { customers: { cardCode: string }[] }
    expect(searched.customers.map((customer) => customer.cardCode)).toContain(husseini)

    // A taa marbuta and a haa, or a yaa and an alef maqsura, are the same name.
    const huda = await makeCard('هدى')
    const hoda = await start('هدي', 'جهاز الألف المقصورة')
    expect(hoda.loyaltyCard?.cardCode).toBe(huda)

    // Two cards that fold to one name stay ambiguous: the visit carries none.
    await makeCard('سامر خليل')
    await makeCard('سـامر خليل')
    const ambiguous = await start('سامر  خليل', 'جهاز الاسم المكرر')
    expect(ambiguous.loyaltyCard).toBeNull()

    expect(
      (
        await call('/api/loyalty/settings', {
          method: 'PATCH',
          token,
          body: JSON.stringify({ ...program, enabled: false }),
        })
      ).status,
    ).toBe(200)
  }, 120_000)

  test('a walk-in is named at the door and rides the card of that name', async () => {
    const token = await ownerToken()

    const program = {
      enabled: true,
      stampGoal: 8,
      stampTrigger: 'honored',
      rewardKind: 'percent',
      rewardBp: 1000,
      rewardMinor: 0,
    }
    const enabled = await call('/api/loyalty/settings', {
      method: 'PATCH',
      token,
      body: JSON.stringify(program),
    })
    expect(enabled.status).toBe(200)

    const card = await call('/api/loyalty/customers', {
      method: 'POST',
      token,
      body: JSON.stringify({ name: 'ليلى الحسن', phone: '0999333444' }),
    })
    expect(card.status).toBe(201)
    const cardCode = ((await card.json()) as { customer: { cardCode: string } }).customer
      .cardCode

    const catalog = await call('/api/admin/catalog', { token })
    const setup = (await catalog.json()) as { types: { id: string }[] }
    const makeDevice = async (label: string) => {
      const created = await call('/api/admin/devices', {
        method: 'POST',
        token,
        body: JSON.stringify({ typeId: setup.types[0]!.id, label }),
      })
      expect(created.status).toBe(201)
      return ((await created.json()) as { device: { id: string } }).device.id
    }

    // No card code is typed: the name the door wrote finds the card by itself.
    const started = await call('/api/sessions', {
      method: 'POST',
      token,
      body: JSON.stringify({
        deviceIds: [await makeDevice('جهاز الاسم')],
        customerName: 'ليلى الحسن',
      }),
    })
    expect(started.status).toBe(201)
    const sessionId = ((await started.json()) as { session: { id: string } }).session.id
    const named = (await (await call(`/api/sessions/${sessionId}`, { token })).json()) as {
      session: { customerName: string }
      loyaltyCard: { cardCode: string } | null
    }
    expect(named.session.customerName).toBe('ليلى الحسن')
    expect(named.loyaltyCard?.cardCode).toBe(cardCode)

    // A name nobody holds is enrolled on the spot, with a generated code.
    const stranger = await call('/api/sessions', {
      method: 'POST',
      token,
      body: JSON.stringify({
        deviceIds: [await makeDevice('جهاز الاسم الثاني')],
        customerName: 'زبون بلا بطاقة',
      }),
    })
    expect(stranger.status).toBe(201)
    const strangerId = ((await stranger.json()) as { session: { id: string } }).session.id
    const strangerDetail = (await (
      await call(`/api/sessions/${strangerId}`, { token })
    ).json()) as {
      session: { customerName: string }
      loyaltyCard: { cardCode: string } | null
    }
    expect(strangerDetail.session.customerName).toBe('زبون بلا بطاقة')
    expect(strangerDetail.loyaltyCard?.cardCode).toMatch(/^LY-[A-Z0-9]{4}-[A-Z0-9]{4}$/)

    const disabled = await call('/api/loyalty/settings', {
      method: 'PATCH',
      token,
      body: JSON.stringify({ ...program, enabled: false }),
    })
    expect(disabled.status).toBe(200)
  }, 120_000)

  test('a name started at the desk gets a card and points by the hour', async () => {
    const token = await ownerToken()
    const program = {
      enabled: true,
      stampGoal: 80,
      stampTrigger: 'created',
      rewardKind: 'percent',
      rewardBp: 1000,
      rewardMinor: 0,
    }
    expect(
      (
        await call('/api/loyalty/settings', {
          method: 'PATCH',
          token,
          body: JSON.stringify(program),
        })
      ).status,
    ).toBe(200)

    const catalog = await call('/api/admin/catalog', { token })
    const setup = (await catalog.json()) as {
      types: { id: string }[]
      tables: { id: string }[]
    }
    const makeDevice = async (label: string) => {
      const made = await call('/api/admin/devices', {
        method: 'POST',
        token,
        body: JSON.stringify({ typeId: setup.types[0]!.id, label }),
      })
      expect(made.status).toBe(201)
      return ((await made.json()) as { device: { id: string } }).device.id
    }
    const start = async (customerName: string, label: string) => {
      const started = await call('/api/sessions', {
        method: 'POST',
        token,
        body: JSON.stringify({ deviceIds: [await makeDevice(label)], customerName }),
      })
      expect(started.status).toBe(201)
      const id = ((await started.json()) as { session: { id: string } }).session.id
      const detail = (await (await call(`/api/sessions/${id}`, { token })).json()) as {
        loyaltyCard: { cardCode: string } | null
      }
      return { id, cardCode: detail.loyaltyCard?.cardCode ?? null }
    }
    const pointsOf = async (name: string) => {
      const board = (await (
        await call(`/api/loyalty?q=${encodeURIComponent(name)}`, { token })
      ).json()) as { customers: { name: string; stamps: number }[] }
      return board.customers.find((customer) => customer.name === name)?.stamps ?? -1
    }

    // A name nobody knows is enrolled at the door, with a generated code.
    const first = await start('يوسف النقاط', 'جهاز نقاط أ')
    expect(first.cardCode).toMatch(/^LY-[A-Z0-9]{4}-[A-Z0-9]{4}$/)

    // 150 minutes is two started hours over the first: 10 + 2 points.
    const closed = await call(`/api/sessions/${first.id}/close`, {
      method: 'POST',
      token,
      body: JSON.stringify({ mode: 'manual', minutes: 150 }),
    })
    expect(closed.status).toBe(200)
    expect(await pointsOf('يوسف النقاط')).toBe(12)

    // An ordinary visit is the base ten.
    const second = await start('سلمى النقاط', 'جهاز نقاط ب')
    expect(second.cardCode).toMatch(/^LY-/)
    const short = await call(`/api/sessions/${second.id}/close`, {
      method: 'POST',
      token,
      body: JSON.stringify({ mode: 'manual', minutes: 45 }),
    })
    expect(short.status).toBe(200)
    expect(await pointsOf('سلمى النقاط')).toBe(10)

    // A booking enrols by name too, so the visit arrives with its card.
    const booked = await call('/api/bookings', {
      method: 'POST',
      token,
      body: JSON.stringify({
        customerName: 'رامي الحجز',
        customerPhone: '0988777666',
        isPaid: false,
        deviceIds: [await makeDevice('جهاز نقاط الحجز')],
        source: 'phone',
        durationMinutes: 90,
        startsAt: new Date(Date.now() + 4 * 86_400_000).toISOString(),
        expectedGuests: 2,
        guests: 2,
      }),
    })
    expect(booked.status).toBe(201)
    const bookedBody = (await booked.json()) as {
      booking: { loyaltyCard: { cardCode: string } | null }
    }
    expect(bookedBody.booking.loyaltyCard?.cardCode).toMatch(/^LY-/)
    // 90 booked minutes is one started extra hour: 11 points, once.
    expect(await pointsOf('رامي الحجز')).toBe(11)

    // An employee may not issue a card by hand, but a named session still enrols.
    await call('/api/admin/staff', {
      method: 'POST',
      token,
      body: JSON.stringify({
        role: 'employee',
        fullName: 'موظف نقاط',
        username: 'pointsdesk',
        pin: '4321',
      }),
    })
    const login = await call('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ provider: 'employee', identifier: 'pointsdesk', secret: '4321' }),
    })
    const employee = ((await login.json()) as { sessionToken?: string }).sessionToken
    expect(employee).toBeTruthy()

    const refused = await call('/api/loyalty/customers', {
      method: 'POST',
      token: employee,
      body: JSON.stringify({ name: 'بطاقة يدوية' }),
    })
    expect(refused.status).toBe(403)

    const employeeStart = await call('/api/sessions', {
      method: 'POST',
      token: employee,
      body: JSON.stringify({
        deviceIds: [await makeDevice('جهاز نقاط الموظف')],
        customerName: 'عميل الموظف',
      }),
    })
    expect(employeeStart.status).toBe(201)
    const employeeSession = ((await employeeStart.json()) as { session: { id: string } }).session.id
    const employeeDetail = (await (
      await call(`/api/sessions/${employeeSession}`, { token: employee })
    ).json()) as { loyaltyCard: { cardCode: string } | null }
    expect(employeeDetail.loyaltyCard?.cardCode).toMatch(/^LY-/)

    expect(
      (
        await call('/api/loyalty/settings', {
          method: 'PATCH',
          token,
          body: JSON.stringify({ ...program, enabled: false }),
        })
      ).status,
    ).toBe(200)
  }, 120_000)

  test('the owner erases a visit from its receipt, and the audit puts it back', async () => {
    const token = await ownerToken()
    const program = {
      enabled: true,
      stampGoal: 80,
      stampTrigger: 'honored',
      rewardKind: 'percent',
      rewardBp: 1000,
      rewardMinor: 0,
    }
    expect(
      (
        await call('/api/loyalty/settings', {
          method: 'PATCH',
          token,
          body: JSON.stringify(program),
        })
      ).status,
    ).toBe(200)

    const catalog = await call('/api/admin/catalog', { token })
    const setup = (await catalog.json()) as { types: { id: string }[] }
    const device = await call('/api/admin/devices', {
      method: 'POST',
      token,
      body: JSON.stringify({ typeId: setup.types[0]!.id, label: 'جهاز حذف الفاتورة' }),
    })
    expect(device.status).toBe(201)
    const deviceId = ((await device.json()) as { device: { id: string } }).device.id

    const started = await call('/api/sessions', {
      method: 'POST',
      token,
      body: JSON.stringify({ deviceIds: [deviceId], customerName: 'زبون حذف الفاتورة' }),
    })
    expect(started.status).toBe(201)
    const sessionId = ((await started.json()) as { session: { id: string } }).session.id

    const closed = await call(`/api/sessions/${sessionId}/close`, {
      method: 'POST',
      token,
      body: JSON.stringify({ mode: 'manual', minutes: 60 }),
    })
    expect(closed.status).toBe(200)
    const { receiptId, receiptNumber } = (await closed.json()) as {
      receiptId: string
      receiptNumber: string
    }

    const findReceipt = async () =>
      (
        (await (
          await call(`/api/receipts?number=${encodeURIComponent(receiptNumber)}`, { token })
        ).json()) as { receipts: { id: string }[] }
      ).receipts
    const pointsOf = async () =>
      (
        (await (
          await call(`/api/loyalty?q=${encodeURIComponent('زبون حذف الفاتورة')}`, { token })
        ).json()) as { customers: { stamps: number }[] }
      ).customers[0]?.stamps ?? -1

    expect((await findReceipt()).length).toBe(1)
    // A sixty-minute visit is the base ten points.
    expect(await pointsOf()).toBe(10)

    const removed = await call(`/api/receipts/${receiptId}`, {
      method: 'DELETE',
      token,
      body: JSON.stringify({ reason: 'فاتورة تجريبية' }),
    })
    expect(removed.status).toBe(200)

    // The receipt and the whole visit behind it are gone, and the card lost
    // the points the visit had given it.
    expect(await findReceipt()).toHaveLength(0)
    expect((await call(`/api/sessions/${sessionId}`, { token })).status).toBe(404)
    expect(await pointsOf()).toBe(0)

    const audit = (await (
      await call('/api/admin/audit?days=1&action=receipt.delete', { token })
    ).json()) as { entries: { id: string; action: string; undoable: boolean }[] }
    const entry = audit.entries.find((row) => row.action === 'receipt.delete' && row.undoable)
    expect(entry).toBeTruthy()

    const undone = await call(`/api/admin/audit/${entry!.id}/undo`, { method: 'POST', token })
    expect(undone.status).toBe(200)

    expect((await findReceipt()).length).toBe(1)
    expect((await call(`/api/sessions/${sessionId}`, { token })).status).toBe(200)
    expect(await pointsOf()).toBe(10)

    await call('/api/loyalty/settings', {
      method: 'PATCH',
      token,
      body: JSON.stringify({ ...program, enabled: false }),
    })
  }, 120_000)

  test('only the owner removes a receipt or a staff account', async () => {
    const token = await ownerToken()

    const admin = await call('/api/admin/staff', {
      method: 'POST',
      token,
      body: JSON.stringify({
        role: 'admin',
        fullName: 'مشرف الحذف',
        email: 'delete-admin@example.com',
        password: 'respawn-admin-1',
      }),
    })
    expect(admin.status).toBe(201)

    const employee = await call('/api/admin/staff', {
      method: 'POST',
      token,
      body: JSON.stringify({
        role: 'employee',
        fullName: 'موظف الحذف',
        username: 'deletestaff',
        pin: '2468',
      }),
    })
    expect(employee.status).toBe(201)
    const employeeId = ((await employee.json()) as { staff: { id: string } }).staff.id

    const signIn = await call('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        provider: 'admin',
        identifier: 'delete-admin@example.com',
        secret: 'respawn-admin-1',
      }),
    })
    const adminToken = ((await signIn.json()) as { sessionToken?: string }).sessionToken
    expect(adminToken).toBeTruthy()

    // Both erases are the owner's: an admin is refused before anything is read.
    expect(
      (
        await call('/api/receipts/00000000-0000-4000-8000-000000000000', {
          method: 'DELETE',
          token: adminToken,
          body: JSON.stringify({ reason: 'لن ينجح' }),
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await call(`/api/admin/staff/${employeeId}`, {
          method: 'DELETE',
          token: adminToken,
          body: JSON.stringify({ reason: 'لن ينجح' }),
        })
      ).status,
    ).toBe(403)

    const removed = await call(`/api/admin/staff/${employeeId}`, {
      method: 'DELETE',
      token,
      body: JSON.stringify({ reason: 'انتهى عمله' }),
    })
    expect(removed.status).toBe(200)

    const list = (await (await call('/api/admin/staff', { token })).json()) as {
      staff: { id: string }[]
    }
    expect(list.staff.some((person) => person.id === employeeId)).toBe(false)

    const refused = await call('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ provider: 'employee', identifier: 'deletestaff', secret: '2468' }),
    })
    expect(refused.status).toBe(401)

    const audit = (await (
      await call('/api/admin/audit?days=1&action=staff.delete', { token })
    ).json()) as { entries: { id: string; action: string; undoable: boolean }[] }
    const entry = audit.entries.find((row) => row.action === 'staff.delete' && row.undoable)
    expect(entry).toBeTruthy()

    const undone = await call(`/api/admin/audit/${entry!.id}/undo`, { method: 'POST', token })
    expect(undone.status).toBe(200)

    // The account and its sign-in come back exactly as they were.
    const back = await call('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ provider: 'employee', identifier: 'deletestaff', secret: '2468' }),
    })
    expect(back.status).toBe(200)
  }, 120_000)
})
