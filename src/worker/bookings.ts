import type { Hono } from 'hono'
import { fail, nowIso, audit, type AppContext } from './context'
import { getSettings, legacyInsert, type SettingsRow } from './db'
import { localDate } from './billing'
import {
  findOrCreateCard,
  loadCustomerByCode,
  loyaltyProgram,
  normalizeCard,
  planPoints,
  stampStatements,
  type LoyaltyCustomerRow,
  type PointsPlan,
} from './loyalty'

type BookingStatus = 'pending' | 'confirmed' | 'seated' | 'completed' | 'cancelled' | 'no_show'
type BookingSource = 'walk_in' | 'phone' | 'online'

const LIVE_STATUSES = ['pending', 'confirmed', 'seated']
const SOURCES: BookingSource[] = ['walk_in', 'phone', 'online']
const FLOW: Record<string, BookingStatus[]> = {
  confirm: ['pending'],
  seat: ['pending', 'confirmed'],
  complete: ['seated'],
  no_show: ['pending', 'confirmed'],
  cancel: ['pending', 'confirmed', 'seated'],
}
const TARGET: Record<string, BookingStatus> = {
  confirm: 'confirmed',
  seat: 'seated',
  complete: 'completed',
  no_show: 'no_show',
  cancel: 'cancelled',
}

/**
 * A booking that ended this long ago was never seated, so it is dead: the guest
 * did not come and the slot has passed. The desk should not keep reading it.
 */
const EXPIRE_AFTER_MS = 3 * 3600_000

/**
 * Erase the bookings that ended more than three hours ago and never started
 * their visit. They hold no session, so they only own their device links and
 * their payments. Returns how many bookings went away.
 */
export async function purgeExpiredBookings(db: D1Database): Promise<number> {
  const cutoff = new Date(Date.now() - EXPIRE_AFTER_MS).toISOString()
  const stale = await db
    .prepare(
      `SELECT id FROM bookings
        WHERE status IN ('pending','confirmed') AND ends_at < ?`,
    )
    .bind(cutoff)
    .all<{ id: string }>()
  const ids = (stale.results ?? []).map((row) => row.id)
  if (!ids.length) return 0
  const marks = ids.map(() => '?').join(',')
  await db.batch([
    db.prepare(`DELETE FROM booking_devices WHERE booking_id IN (${marks})`).bind(...ids),
    db.prepare(`DELETE FROM payments WHERE booking_id IN (${marks})`).bind(...ids),
    db.prepare(`DELETE FROM bookings WHERE id IN (${marks})`).bind(...ids),
  ])
  return ids.length
}

type BookingRow = {
  id: string
  code: string
  customer_name: string
  customer_phone: string | null
  table_id: string | null
  table_name: string | null
  starts_at: string
  ends_at: string
  status: BookingStatus
  source: BookingSource
  expected_guests: number
  notes: string | null
  is_paid: number
  created_by: string
  created_by_name: string
  created_at: string
  cancelled_at: string | null
  cancel_reason: string | null
  device_labels: string | null
  device_ids: string | null
  devices_count: number
  loyalty_customer_id: string | null
  loyalty_card_code: string | null
  loyalty_customer_name: string | null
}

const baseSelect = `
  SELECT b.id, b.code, b.customer_name, b.customer_phone, b.table_id, b.starts_at, b.ends_at,
         b.status, b.source, b.expected_guests, b.notes, b.is_paid, b.created_by, b.created_at,
         b.cancelled_at, b.cancel_reason, b.loyalty_customer_id,
         ct.name AS table_name, s.full_name AS created_by_name,
         lc.card_code AS loyalty_card_code, lc.name AS loyalty_customer_name,
         (SELECT GROUP_CONCAT(d.label, '، ')
            FROM booking_devices bd JOIN devices d ON d.id = bd.device_id
           WHERE bd.booking_id = b.id) AS device_labels,
         (SELECT GROUP_CONCAT(bd.device_id, ',')
            FROM booking_devices bd
           WHERE bd.booking_id = b.id) AS device_ids,
         (SELECT COUNT(*) FROM booking_devices bd WHERE bd.booking_id = b.id) AS devices_count
    FROM bookings b
    LEFT JOIN cafe_tables ct ON ct.id = b.table_id
    LEFT JOIN loyalty_customers lc ON lc.id = b.loyalty_customer_id
    JOIN staff s ON s.id = b.created_by`

export type BookingView = ReturnType<typeof bookingView>

export const bookingView = (row: BookingRow, now: number) => ({
  id: row.id,
  code: row.code,
  customerName: row.customer_name,
  customerPhone: row.customer_phone,
  tableId: row.table_id,
  tableName: row.table_name,
  startsAt: row.starts_at,
  endsAt: row.ends_at,
  status: row.status,
  source: row.source,
  expectedGuests: row.expected_guests,
  notes: row.notes,
  isPaid: Boolean(row.is_paid),
  devices: row.device_labels ? row.device_labels.split('، ') : [],
  // Two devices can carry the same label, so edits go by id, not by label.
  deviceIds: row.device_ids ? row.device_ids.split(',') : [],
  devicesCount: Number(row.devices_count ?? 0),
  loyaltyCard: row.loyalty_customer_id
    ? {
        customerId: row.loyalty_customer_id,
        cardCode: row.loyalty_card_code ?? '',
        customerName: row.loyalty_customer_name ?? '',
      }
    : null,
  createdBy: row.created_by_name,
  createdAt: row.created_at,
  cancelledReason: row.cancel_reason,
  isNow:
    LIVE_STATUSES.includes(row.status) &&
    new Date(row.starts_at).getTime() <= now &&
    new Date(row.ends_at).getTime() > now,
})

/** UTC millisecond offset of a time zone at a given instant. */
function zoneOffsetMs(timeZone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at)
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0)
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour') % 24,
    get('minute'),
    get('second'),
  )
  return asUtc - Math.floor(at.getTime() / 1000) * 1000
}

/** Local midnight of a YYYY-MM-DD business date, expressed in UTC. */
export function dayStart(settings: SettingsRow, date: string): Date {
  const [year, month, day] = date.split('-').map(Number)
  const guess = Date.UTC(year, month - 1, day)
  const offset = zoneOffsetMs(settings.timezone, new Date(guess))
  return new Date(guess - offset)
}

export function isDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
}

async function nextCode(db: D1Database, settings: SettingsRow): Promise<string> {
  const date = localDate(settings)
  const prefix = `BK-${date.replaceAll('-', '')}-`
  // The prefix is stripped as text: a bound start position for substr() is an
  // untyped parameter on Postgres, which silently matches nothing and makes the
  // day's second booking reuse code 0001.
  const row = await db
    .prepare(
      `SELECT COALESCE(MAX(CAST(REPLACE(code, ?, '') AS INTEGER)), 0) + 1 AS next
         FROM bookings WHERE code LIKE ?`,
    )
    .bind(prefix, `${prefix}%`)
    .first<{ next: number }>()
  return `${prefix}${String(Number(row?.next ?? 1)).padStart(4, '0')}`
}

type ChosenDevice = {
  id: string
  label: string
  status: string
  hourly_rate_minor: number
  table_id: string | null
}

/** The devices a booking holds, with their rate and the table they sit on. */
async function chosenDevices(db: D1Database, ids: string[]): Promise<ChosenDevice[]> {
  if (!ids.length) return []
  const result = await db
    .prepare(
      `SELECT d.id, d.label, d.status, t.hourly_rate_minor, ctd.table_id
         FROM devices d
         JOIN device_types t ON t.id = d.device_type_id
         LEFT JOIN cafe_table_devices ctd ON ctd.device_id = d.id
        WHERE d.deleted_at IS NULL AND d.id IN (${ids.map(() => '?').join(',')})`,
    )
    .bind(...ids)
    .all<ChosenDevice>()
  return result.results ?? []
}

/**
 * A booking holds devices, not a table. The table is only derived, so the order
 * screen still has one when every chosen device sits on the same table.
 */
function tableOf(devices: ChosenDevice[]): string | null {
  const ids = new Set(devices.map((device) => device.table_id).filter(Boolean))
  return ids.size === 1 ? ([...ids][0] as string) : null
}

/**
 * A booking may only hold devices that are in service: session start requires
 * `status = 'available'`, so reserving a maintenance device would only fail at
 * seat time. Returns the label of the first offending device, if any.
 */
function outOfService(devices: ChosenDevice[], ids: string[]): string | null {
  const byId = new Map(devices.map((device) => [device.id, device]))
  for (const id of ids) {
    const device = byId.get(id)
    if (!device) return 'Device'
    if (device.status !== 'available') return device.label
  }
  return null
}

/**
 * An overlapping live booking on the same device. The details travel with the
 * refusal, so the desk can see which booking, device and hours are in the way.
 */
type Clash = { code: string; device: string; startsAt: string; endsAt: string }

async function conflict(
  db: D1Database,
  deviceIds: string[],
  startsAt: string,
  endsAt: string,
  excludeId: string | null,
): Promise<Clash | null> {
  if (!deviceIds.length) return null
  const binds: unknown[] = [endsAt, startsAt, ...deviceIds]
  if (excludeId) binds.push(excludeId)
  const row = await db
    .prepare(
      `SELECT b.code, b.starts_at, b.ends_at, COALESCE(d.label, '') AS device_label
         FROM bookings b
         JOIN booking_devices bd ON bd.booking_id = b.id
         LEFT JOIN devices d ON d.id = bd.device_id
        WHERE b.status IN ('pending','confirmed')
          AND b.starts_at < ? AND b.ends_at > ?
          AND bd.device_id IN (${deviceIds.map(() => '?').join(',')})
          ${excludeId ? 'AND b.id <> ?' : ''}
        LIMIT 1`,
    )
    .bind(...binds)
    .first<{ code: string; starts_at: string; ends_at: string; device_label: string }>()
  return row
    ? {
        code: row.code,
        device: row.device_label,
        startsAt: row.starts_at,
        endsAt: row.ends_at,
      }
    : null
}

export async function liveBookingsByTable(
  db: D1Database,
  fromIso: string,
  limitPerTable = 3,
): Promise<Map<string, ReturnType<typeof bookingView>[]>> {
  // A seated booking is a live visit now: it leaves the bookings list and the
  // floor strips, so the guest is not shown twice under the same device or table.
  const rows = await db
    .prepare(
      `${baseSelect}
        WHERE b.status IN ('pending','confirmed') AND b.ends_at >= ?
        ORDER BY b.starts_at`,
    )
    .bind(fromIso)
    .all<BookingRow>()
  const now = Date.now()
  const grouped = new Map<string, ReturnType<typeof bookingView>[]>()
  for (const row of rows.results ?? []) {
    if (!row.table_id) continue
    const list = grouped.get(row.table_id) ?? []
    if (list.length < limitPerTable) list.push(bookingView(row, now))
    grouped.set(row.table_id, list)
  }
  return grouped
}

/** Live bookings grouped by the device they hold, for the floor tiles. */
export async function liveBookingsByDevice(
  db: D1Database,
  fromIso: string,
  limitPerDevice = 2,
): Promise<Map<string, ReturnType<typeof bookingView>[]>> {
  const rows = await db
    .prepare(
      `${baseSelect}
        WHERE b.status IN ('pending','confirmed') AND b.ends_at >= ?
        ORDER BY b.starts_at`,
    )
    .bind(fromIso)
    .all<BookingRow>()
  const list = rows.results ?? []
  if (!list.length) return new Map()
  const links = await db
    .prepare(
      `SELECT booking_id, device_id FROM booking_devices
        WHERE booking_id IN (${list.map(() => '?').join(',')})`,
    )
    .bind(...list.map((row) => row.id))
    .all<{ booking_id: string; device_id: string }>()
  const now = Date.now()
  const views = new Map(list.map((row) => [row.id, bookingView(row, now)]))
  const grouped = new Map<string, ReturnType<typeof bookingView>[]>()
  for (const link of links.results ?? []) {
    const view = views.get(link.booking_id)
    if (!view) continue
    const devices = grouped.get(link.device_id) ?? []
    if (devices.length < limitPerDevice) devices.push(view)
    grouped.set(link.device_id, devices)
  }
  return grouped
}

export function registerStage4(app: Hono<AppContext>) {
  app.get('/api/bookings', async (c) => {
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const dateParam = c.req.query('date')
    const status = c.req.query('status')
    const now = nowIso()
    let where = ''
    const binds: unknown[] = []

    // Old bookings that never started their visit leave the list on their own.
    try {
      await purgeExpiredBookings(c.env.DB)
    } catch (error) {
      console.error('booking purge failed', error)
    }

    if (dateParam) {
      if (!isDate(dateParam)) return fail(c, 400, 'date', 'Use a YYYY-MM-DD date.')
      const start = dayStart(settings, dateParam)
      const end = new Date(start.getTime() + 86_400_000)
      where = 'WHERE b.starts_at >= ? AND b.starts_at < ?'
      binds.push(start.toISOString(), end.toISOString())
    } else {
      where = `WHERE b.status IN ('pending','confirmed','seated') AND b.ends_at >= ?`
      binds.push(new Date(Date.now() - 2 * 3600_000).toISOString())
    }
    // A seated booking is a visit: it runs on the floor now, so the bookings
    // list drops it instead of showing the same guest twice.
    if (status !== 'seated') where += ` AND b.status <> 'seated'`
    if (status && status !== 'all') {
      if (!['pending', 'confirmed', 'seated', 'completed', 'cancelled', 'no_show'].includes(status))
        return fail(c, 400, 'status', 'Unknown booking status.')
      where += ' AND b.status = ?'
      binds.push(status)
    }

    const rows = await c.env.DB.prepare(
      `${baseSelect} ${where} ORDER BY b.starts_at LIMIT 300`,
    )
      .bind(...binds)
      .all<BookingRow>()
    const nowMs = Date.parse(now)
    const bookings = (rows.results ?? []).map((row) => bookingView(row, nowMs))
    // The counts follow the day on screen, not the café's today: a pill that
    // counts today while the list shows another day reads as missing rows.
    const today = localDate(settings)
    const todayStart = dayStart(settings, today)
    const countsStart = dateParam ? dayStart(settings, dateParam) : todayStart
    const countsEnd = new Date(countsStart.getTime() + 86_400_000)
    // «حجز قائم» counts the bookings the list still shows, so a seated visit is
    // not counted twice: it belongs to the floor.
    const counts = await c.env.DB.prepare(
      `SELECT
         SUM(CASE WHEN status IN ('pending','confirmed') THEN 1 ELSE 0 END) AS live,
         SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled,
         SUM(CASE WHEN status = 'no_show' THEN 1 ELSE 0 END) AS no_show,
         SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed
       FROM bookings WHERE starts_at >= ? AND starts_at < ?`,
    )
      .bind(countsStart.toISOString(), countsEnd.toISOString())
      .first<{ live: number; cancelled: number; no_show: number; completed: number }>()
    return c.json({
      bookings,
      date: dateParam && isDate(dateParam) ? dateParam : today,
      today,
      counts: {
        live: Number(counts?.live ?? 0),
        cancelled: Number(counts?.cancelled ?? 0),
        no_show: Number(counts?.no_show ?? 0),
        completed: Number(counts?.completed ?? 0),
      },
      timezone: settings.timezone,
    })
  })

  app.post('/api/bookings', async (c) => {
    const staff = c.get('staff')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const body = await c.req.json().catch(() => null)
    if (!body) return fail(c, 400, 'body', 'Send the booking details.')

    const customerName = typeof body.customerName === 'string' ? body.customerName.trim() : ''
    const customerPhone = typeof body.customerPhone === 'string' ? body.customerPhone.trim() : ''
    const notes = typeof body.notes === 'string' ? body.notes.trim() : ''
    // The desk must choose paid or not: a missing choice is not a silent
    // «unpaid».
    if (typeof body.isPaid !== 'boolean')
      return fail(c, 400, 'payment', 'Choose whether the booking is paid or not.')
    const isPaid: boolean = body.isPaid
    const source: BookingSource = SOURCES.includes(body.source) ? body.source : 'phone'
    const expectedGuests = Number(body.expectedGuests ?? 1)
    const durationMinutes = Number(body.durationMinutes)
    const startsAt = typeof body.startsAt === 'string' ? new Date(body.startsAt) : null
    const deviceIds: string[] = Array.isArray(body.deviceIds)
      ? [...new Set<string>(body.deviceIds.filter((id: unknown): id is string => typeof id === 'string'))]
      : []

    if (customerName.length < 2 || customerName.length > 80)
      return fail(c, 400, 'customer', 'Enter the customer name.')
    if (customerPhone.length > 30)
      return fail(c, 400, 'phone', 'The phone number is too long.')
    if (customerPhone && !/^[+\d\s()-]{3,30}$/.test(customerPhone))
      return fail(c, 400, 'phone', 'Enter a valid phone number.')
    if (!startsAt || Number.isNaN(startsAt.getTime()))
      return fail(c, 400, 'starts_at', 'Choose the booking date and time.')
    if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 1440)
      return fail(c, 400, 'duration', 'Duration must be between 15 and 1440 minutes.')
    if (!Number.isInteger(expectedGuests) || expectedGuests < 1 || expectedGuests > 30)
      return fail(c, 400, 'guests', 'Guests must be between 1 and 30.')
    if (notes.length > 300) return fail(c, 400, 'notes', 'Keep the note under 300 characters.')

    if (!deviceIds.length) return fail(c, 400, 'device', 'Pick at least one device.')

    const startIso = startsAt.toISOString()
    const endIso = new Date(startsAt.getTime() + durationMinutes * 60_000).toISOString()
    if (Date.parse(endIso) <= Date.now())
      return fail(c, 400, 'past', 'Choose a slot that ends in the future.')

    const chosen = await chosenDevices(c.env.DB, deviceIds)
    if (chosen.length !== deviceIds.length)
      return fail(c, 400, 'device', 'A chosen device was not found.')
    const broken = outOfService(chosen, deviceIds)
    if (broken)
      return fail(
        c,
        409,
        'device_unavailable',
        `${broken} is out of service. Pick another device or return it to service first.`,
      )
    const tableId = tableOf(chosen)

    const clash = await conflict(c.env.DB, deviceIds, startIso, endIso, null)
    if (clash && body.allowOverlap !== true)
      return fail(c, 409, 'clash', `That slot overlaps booking ${clash.code}.`, clash)

    const status: BookingStatus = body.status === 'pending' ? 'pending' : 'confirmed'
    const id = crypto.randomUUID()
    const now = nowIso()
    const code = await nextCode(c.env.DB, settings)

    // A booking may name a loyalty card. The card is stored on the booking so
    // the stamp is always traceable, and stamped inside this same batch when
    // the owner chose the "at booking" trigger.
    const program = loyaltyProgram(settings)
    const loyaltyCode = normalizeCard(body.loyaltyCode)
    let card: LoyaltyCustomerRow | null = null
    let stamped: { plan: PointsPlan; goal: number } | null = null
    if (loyaltyCode) {
      if (!program.enabled)
        return fail(c, 409, 'loyalty_disabled', 'Enable the loyalty program first.')
      card = await loadCustomerByCode(c.env.DB, loyaltyCode)
      if (!card) return fail(c, 404, 'loyalty_card', 'No loyalty card matches that code.')
      if (card.status !== 'active')
        return fail(c, 409, 'loyalty_blocked', 'This loyalty card is blocked.')
    }
    // The name is enough to enrol the customer: a returning name keeps the one
    // card it already has, and a new name gets a card with a generated code, so
    // the visit earns its points without anyone retyping a code.
    if (!loyaltyCode && program.enabled && customerName) {
      const enrol = await findOrCreateCard(c.env.DB, {
        name: customerName,
        phone: customerPhone || null,
        createdBy: staff.id,
      })
      card = enrol.card
    }

    // The live bookings table is the older build's, whose resource and staff
    // name columns are required and never written here.
    const statements = [
      await legacyInsert(
        c.env.DB,
        'bookings',
        [
          'id',
          'code',
          'customer_name',
          'customer_phone',
          'table_id',
          'starts_at',
          'ends_at',
          'status',
          'source',
          'expected_guests',
          'notes',
          'is_paid',
          'created_by',
          'created_at',
          'updated_at',
          'loyalty_customer_id',
        ],
        [
          id,
          code,
          customerName,
          customerPhone || null,
          tableId,
          startIso,
          endIso,
          status,
          source,
          expectedGuests,
          notes || null,
          isPaid ? 1 : 0,
          staff.id,
          now,
          now,
          card?.id ?? null,
        ],
        { resource_id: tableId ?? '', staff_id: staff.id, staff_name: staff.full_name },
      ),
    ]
    const rates = new Map(chosen.map((device) => [device.id, device.hourly_rate_minor]))
    for (const deviceId of deviceIds)
      statements.push(
        c.env.DB.prepare(
          'INSERT INTO booking_devices (booking_id, device_id, hourly_rate_minor) VALUES (?, ?, ?)',
        ).bind(id, deviceId, rates.get(deviceId) ?? 0),
      )
    if (card && program.enabled && program.stampTrigger === 'created') {
      const plan = planPoints(
        program,
        durationMinutes,
        Number(card.stamps ?? 0),
        Number(card.rewards ?? 0),
      )
      statements.push(
        ...stampStatements(c.env.DB, {
          customerId: card.id,
          plan,
          bookingId: id,
          goal: program.stampGoal,
          at: now,
          note: `Stamp from booking ${code}`,
        }),
      )
      stamped = { plan, goal: program.stampGoal }
    }
    try {
      await c.env.DB.batch(statements)
    } catch (error) {
      // Only a booking code already in use is the desk's problem; anything else
      // is this server's, and blaming the slot hides the cause.
      if (/UNIQUE constraint|duplicate key/i.test(String(error)))
        return fail(c, 409, 'booking', 'Could not save the booking. Check the slot and devices.')
      console.error('booking create failed', error)
      return fail(c, 500, 'server', 'The booking could not be saved. Please try again.')
    }
    await audit(c, 'booking.create', 'bookings', id, null, {
      code,
      customerName,
      tableId,
      startIso,
      endIso,
      status,
      isPaid,
      deviceIds,
      loyalty: card
        ? { cardCode: card.card_code, stamp: stamped }
        : null,
    })
    const row = await c.env.DB.prepare(`${baseSelect} WHERE b.id = ?`)
      .bind(id)
      .first<BookingRow>()
    return c.json({ booking: row ? bookingView(row, Date.now()) : null }, 201)
  })

  app.patch('/api/bookings/:id', async (c) => {
    const id = c.req.param('id')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const row = await c.env.DB.prepare(`${baseSelect} WHERE b.id = ?`)
      .bind(id)
      .first<BookingRow>()
    if (!row) return fail(c, 404, 'booking', 'Booking not found.')
    if (!['pending', 'confirmed'].includes(row.status))
      return fail(c, 409, 'status', 'Only pending or confirmed bookings can be edited.')
    const body = await c.req.json().catch(() => null)
    if (!body) return fail(c, 400, 'body', 'Send the booking details.')

    const customerName =
      typeof body.customerName === 'string' ? body.customerName.trim() : row.customer_name
    const customerPhone =
      typeof body.customerPhone === 'string' ? body.customerPhone.trim() : row.customer_phone ?? ''
    const notes = typeof body.notes === 'string' ? body.notes.trim() : row.notes ?? ''
    const isPaid = typeof body.isPaid === 'boolean' ? body.isPaid : Boolean(row.is_paid)
    const source: BookingSource = SOURCES.includes(body.source) ? body.source : row.source
    const expectedGuests = Number(body.expectedGuests ?? row.expected_guests)
    const startDate =
      typeof body.startsAt === 'string' ? new Date(body.startsAt) : new Date(row.starts_at)
    const currentMinutes = Math.max(
      15,
      Math.round((Date.parse(row.ends_at) - Date.parse(row.starts_at)) / 60_000),
    )
    const durationMinutes = Number(body.durationMinutes ?? currentMinutes)
    const deviceIds: string[] | null = Array.isArray(body.deviceIds)
      ? [...new Set<string>(body.deviceIds.filter((value: unknown): value is string => typeof value === 'string'))]
      : null

    if (customerName.length < 2 || customerName.length > 80)
      return fail(c, 400, 'customer', 'Enter the customer name.')
    if (customerPhone.length > 30 || (customerPhone && !/^[+\d\s()-]{3,30}$/.test(customerPhone)))
      return fail(c, 400, 'phone', 'Enter a valid phone number.')
    if (Number.isNaN(startDate.getTime()))
      return fail(c, 400, 'starts_at', 'Choose the booking date and time.')
    if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 1440)
      return fail(c, 400, 'duration', 'Duration must be between 15 and 1440 minutes.')
    if (!Number.isInteger(expectedGuests) || expectedGuests < 1 || expectedGuests > 30)
      return fail(c, 400, 'guests', 'Guests must be between 1 and 30.')
    if (notes.length > 300) return fail(c, 400, 'notes', 'Keep the note under 300 characters.')

    const startIso = startDate.toISOString()
    const endIso = new Date(startDate.getTime() + durationMinutes * 60_000).toISOString()
    if (Date.parse(endIso) <= Date.now())
      return fail(c, 400, 'past', 'Choose a slot that ends in the future.')

    const finalDeviceIds = deviceIds ?? (await devicesOf(c.env.DB, id))
    if (!finalDeviceIds.length) return fail(c, 400, 'device', 'Pick at least one device.')
    const chosen = await chosenDevices(c.env.DB, finalDeviceIds)
    if (chosen.length !== finalDeviceIds.length)
      return fail(c, 400, 'device', 'A chosen device was not found.')
    const broken = outOfService(chosen, finalDeviceIds)
    if (broken)
      return fail(
        c,
        409,
        'device_unavailable',
        `${broken} is out of service. Pick another device or return it to service first.`,
      )
    const tableId = tableOf(chosen)

    const clash = await conflict(c.env.DB, finalDeviceIds, startIso, endIso, id)
    if (clash && body.allowOverlap !== true)
      return fail(c, 409, 'clash', `That slot overlaps booking ${clash.code}.`, clash)

    // The card may be attached, replaced or cleared on an edit; an edit never
    // stamps, so a booking cannot earn a stamp twice by being saved again.
    const program = loyaltyProgram(settings)
    let loyaltyCustomerId = row.loyalty_customer_id
    if (body.loyaltyCode !== undefined) {
      const loyaltyCode = normalizeCard(body.loyaltyCode)
      loyaltyCustomerId = null
      if (loyaltyCode) {
        if (!program.enabled)
          return fail(c, 409, 'loyalty_disabled', 'Enable the loyalty program first.')
        const card = await loadCustomerByCode(c.env.DB, loyaltyCode)
        if (!card) return fail(c, 404, 'loyalty_card', 'No loyalty card matches that code.')
        if (card.status !== 'active')
          return fail(c, 409, 'loyalty_blocked', 'This loyalty card is blocked.')
        loyaltyCustomerId = card.id
      }
    }

    const now = nowIso()
    const statements = [
      c.env.DB.prepare(
        `UPDATE bookings SET customer_name = ?, customer_phone = ?, table_id = ?,
           starts_at = ?, ends_at = ?, source = ?, expected_guests = ?, notes = ?,
           is_paid = ?, loyalty_customer_id = ?, updated_at = ?
         WHERE id = ?`,
      ).bind(
        customerName,
        customerPhone || null,
        tableId,
        startIso,
        endIso,
        source,
        expectedGuests,
        notes || null,
        isPaid ? 1 : 0,
        loyaltyCustomerId,
        now,
        id,
      ),
    ]
    if (deviceIds) {
      statements.push(c.env.DB.prepare('DELETE FROM booking_devices WHERE booking_id = ?').bind(id))
      const rates = new Map(chosen.map((device) => [device.id, device.hourly_rate_minor]))
      for (const deviceId of deviceIds)
        statements.push(
          c.env.DB.prepare(
            'INSERT INTO booking_devices (booking_id, device_id, hourly_rate_minor) VALUES (?, ?, ?)',
          ).bind(id, deviceId, rates.get(deviceId) ?? 0),
        )
    }
    try {
      await c.env.DB.batch(statements)
    } catch (error) {
      if (/UNIQUE constraint|duplicate key/i.test(String(error)))
        return fail(c, 409, 'booking', 'Could not save the booking. Check the slot and devices.')
      console.error('booking update failed', error)
      return fail(c, 500, 'server', 'The booking could not be saved. Please try again.')
    }
    await audit(c, 'booking.update', 'bookings', id, row, {
      customerName,
      tableId,
      startIso,
      endIso,
      expectedGuests,
      isPaid,
    })
    const updated = await c.env.DB.prepare(`${baseSelect} WHERE b.id = ?`)
      .bind(id)
      .first<BookingRow>()
    return c.json({ booking: updated ? bookingView(updated, Date.now()) : null })
  })

  app.post('/api/bookings/:id/status', async (c) => {
    const staff = c.get('staff')
    const id = c.req.param('id')
    const row = await c.env.DB.prepare(`${baseSelect} WHERE b.id = ?`)
      .bind(id)
      .first<BookingRow>()
    if (!row) return fail(c, 404, 'booking', 'Booking not found.')
    const body = await c.req.json().catch(() => null)
    const action = typeof body?.action === 'string' ? body.action : ''
    if (!FLOW[action]) return fail(c, 400, 'action', 'Unknown booking action.')
    if (!FLOW[action].includes(row.status))
      return fail(c, 409, 'transition', `Cannot ${action} a ${row.status} booking.`)

    const target = TARGET[action]
    if (action === 'seat') {
      // A booking holds devices, so a device that is already playing blocks the
      // seat — the guest would have nothing to sit at.
      const live = await c.env.DB.prepare(
        `SELECT d.label
           FROM booking_devices bd
           JOIN devices d ON d.id = bd.device_id
           JOIN session_devices sd ON sd.device_id = bd.device_id AND sd.released_at IS NULL
           JOIN play_sessions ps ON ps.id = sd.session_id AND ps.status = 'open'
          WHERE bd.booking_id = ?
          LIMIT 1`,
      )
        .bind(id)
        .first<{ label: string }>()
      if (live)
        return fail(c, 409, 'device_live', `${live.label} has an open session; close it first.`)
    }
    const now = nowIso()
    const settings = await getSettings(c.env.DB)
    const reason =
      typeof body?.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 200)
        : null
    const statements: D1PreparedStatement[] = []
    if (action === 'cancel')
      statements.push(
        c.env.DB.prepare(
          `UPDATE bookings SET status = 'cancelled', cancelled_at = ?, cancel_reason = ?,
             cancelled_by = ?, updated_at = ? WHERE id = ?`,
        ).bind(now, reason, staff.id, now, id),
      )
    else
      statements.push(
        c.env.DB.prepare('UPDATE bookings SET status = ?, updated_at = ? WHERE id = ?').bind(
          target,
          now,
          id,
        ),
      )

    // Seating or completing a booking is the moment the visit is honored, so it
    // is where a stamp lands. Cancelled and no-show bookings never stamp, and a
    // booking that already carries a stamp row is left alone.
    let stamped: { plan: PointsPlan; goal: number } | null = null
    if (settings && row.loyalty_customer_id && (action === 'seat' || action === 'complete')) {
      const program = loyaltyProgram(settings)
      if (program.enabled && program.stampTrigger === 'honored') {
        const card = await c.env.DB.prepare('SELECT * FROM loyalty_customers WHERE id = ?')
          .bind(row.loyalty_customer_id)
          .first<LoyaltyCustomerRow>()
        const already = await c.env.DB.prepare(
          `SELECT 1 AS n FROM loyalty_ledger WHERE booking_id = ? AND kind = 'stamp'`,
        )
          .bind(id)
          .first<{ n: number }>()
        // The booking knows how long the table was taken for, so that is what
        // the visit is worth.
        const bookedMinutes = Math.max(
          0,
          Math.round((Date.parse(row.ends_at) - Date.parse(row.starts_at)) / 60_000),
        )
        if (card && card.status === 'active' && !already) {
          const plan = planPoints(
            program,
            bookedMinutes,
            Number(card.stamps ?? 0),
            Number(card.rewards ?? 0),
          )
          statements.push(
            ...stampStatements(c.env.DB, {
              customerId: card.id,
              plan,
              bookingId: id,
              goal: program.stampGoal,
              at: now,
              note: `Stamp from booking ${row.code}`,
            }),
          )
          stamped = { plan, goal: program.stampGoal }
        }
      }
    }

    try {
      await c.env.DB.batch(statements)
    } catch (error) {
      console.error('booking status failed', error)
      return fail(c, 409, 'booking', 'Could not update the booking. Please retry.')
    }

    await audit(c, `booking.${action}`, 'bookings', id, { status: row.status }, {
      status: target,
      reason,
      loyalty: stamped
        ? { cardCode: row.loyalty_card_code, stamp: stamped }
        : null,
    })
    const updated = await c.env.DB.prepare(`${baseSelect} WHERE b.id = ?`)
      .bind(id)
      .first<BookingRow>()
    return c.json({ booking: updated ? bookingView(updated, Date.now()) : null })
  })
}

async function devicesOf(db: D1Database, bookingId: string): Promise<string[]> {
  const result = await db
    .prepare('SELECT device_id FROM booking_devices WHERE booking_id = ?')
    .bind(bookingId)
    .all<{ device_id: string }>()
  return (result.results ?? []).map((row) => row.device_id)
}
