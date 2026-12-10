// The waiting list («الدور»): walk-ins at the door, in the order they arrived.
// Anyone signed in runs it — it is door work, not back office — so there is no
// role gate here, only validation and an audit row for every change. Order is
// FIFO by created_at and the number staff call out is computed from it, so
// editing an entry never reshuffles the list. An entry leaves the waiting list
// when a session is started for it (see sessions.ts), in that session's batch.
import type { Hono } from 'hono'
import { fail, nowIso, audit, type AppContext } from './context'
import { getSettings, type SettingsRow } from './db'
import { localDate } from './billing'
import { dayStart } from './bookings'
import {
  loadCustomerByCode,
  loyaltyProgram,
  normalizeCard,
  type LoyaltyCustomerRow,
} from './loyalty'

type QueueRow = {
  id: string
  name: string
  phone: string | null
  party_size: number
  notes: string | null
  status: 'waiting' | 'seated'
  session_id: string | null
  created_by: string
  created_at: string
  updated_at: string
  seated_at: string | null
  loyalty_customer_id: string | null
  loyalty_card_code: string | null
  loyalty_customer_name: string | null
  device_id: string | null
  device_label: string | null
  staff_name: string
}

const baseSelect = `
  SELECT q.id, q.name, q.phone, q.party_size, q.notes, q.status, q.session_id,
         q.created_by, q.created_at, q.updated_at, q.seated_at,
         q.loyalty_customer_id, lc.card_code AS loyalty_card_code,
         q.device_id, d.label AS device_label,
         lc.name AS loyalty_customer_name, s.full_name AS staff_name
    FROM queue_entries q
    LEFT JOIN loyalty_customers lc ON lc.id = q.loyalty_customer_id
    LEFT JOIN devices d ON d.id = q.device_id
    JOIN staff s ON s.id = q.created_by`

const entryView = (row: QueueRow, ticket: number) => ({
  id: row.id,
  ticket,
  name: row.name,
  phone: row.phone,
  partySize: Number(row.party_size ?? 1),
  notes: row.notes,
  status: row.status,
  loyaltyCard: row.loyalty_customer_id
    ? {
        customerId: row.loyalty_customer_id,
        cardCode: row.loyalty_card_code ?? '',
        customerName: row.loyalty_customer_name ?? '',
      }
    : null,
  device: row.device_id ? { id: row.device_id, label: row.device_label ?? '' } : null,
  createdAt: row.created_at,
  seatedAt: row.seated_at,
  sessionId: row.session_id,
  addedBy: row.staff_name,
})

/** Where an entry stands in the waiting list: the number staff call out. */
async function ticketOf(db: D1Database, createdAt: string): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM queue_entries
        WHERE status = 'waiting' AND created_at < ?`,
    )
    .bind(createdAt)
    .first<{ n: number }>()
  return Number(row?.n ?? 0) + 1
}

type Draft = {
  name: string
  phone: string | null
  partySize: number
  notes: string | null
}

type DraftResult = { ok: true; draft: Draft } | { ok: false; code: string; message: string }

/** The fields an entry is made of, validated the way the booking form is. */
function draftOf(body: Record<string, unknown>, before?: QueueRow): DraftResult {
  const text = (value: unknown, previous: string | null | undefined) =>
    (value === undefined ? previous ?? '' : typeof value === 'string' ? value : '').trim()

  const name = text(body.name, before?.name)
  const phone = text(body.phone, before?.phone)
  const notes = text(body.notes, before?.notes)
  const partySize = Number(body.partySize ?? before?.party_size ?? 1)

  if (name.length < 2 || name.length > 80)
    return { ok: false, code: 'queue_name', message: 'Enter the customer name.' }
  if (phone.length > 30 || (phone && !/^[+\d\s()-]{3,30}$/.test(phone)))
    return { ok: false, code: 'queue_phone', message: 'Enter a valid phone number.' }
  if (notes.length > 300)
    return { ok: false, code: 'queue_notes', message: 'Keep the note under 300 characters.' }
  if (!Number.isInteger(partySize) || partySize < 1 || partySize > 30)
    return { ok: false, code: 'queue_party', message: 'Party size must be between 1 and 30.' }

  return { ok: true, draft: { name, phone: phone || null, partySize, notes: notes || null } }
}

type CardResult =
  | { ok: true; card: LoyaltyCustomerRow | null }
  | { ok: false; status: 404 | 409; code: string; message: string }
/** The card an entry names, checked the way a booking's card is. */
async function cardFor(
  db: D1Database,
  settings: SettingsRow,
  value: unknown,
): Promise<CardResult> {
  const code = normalizeCard(value)
  if (!code) return { ok: true, card: null }
  if (!loyaltyProgram(settings).enabled)
    return {
      ok: false,
      status: 409,
      code: 'loyalty_disabled',
      message: 'Enable the loyalty program first.',
    }
  const card = await loadCustomerByCode(db, code)
  if (!card)
    return { ok: false, status: 404, code: 'loyalty_card', message: 'No loyalty card matches that code.' }
  if (card.status !== 'active')
    return { ok: false, status: 409, code: 'loyalty_blocked', message: 'This loyalty card is blocked.' }
  return { ok: true, card }
}

type DeviceResult =
  | { ok: true; device: { id: string; label: string } | null }
  | { ok: false; code: string; message: string }

/** The device an entry waits for, checked to be a live device. */
async function deviceFor(db: D1Database, value: unknown): Promise<DeviceResult> {
  const id = typeof value === 'string' ? value.trim() : ''
  if (!id) return { ok: true, device: null }
  const row = await db
    .prepare('SELECT id, label FROM devices WHERE id = ? AND deleted_at IS NULL')
    .bind(id)
    .first<{ id: string; label: string }>()
  if (!row)
    return { ok: false, code: 'queue_device', message: 'That device does not exist.' }
  return { ok: true, device: row }
}

export function registerQueue(app: Hono<AppContext>) {
  app.get('/api/queue', async (c) => {
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const rows = await c.env.DB.prepare(
      `${baseSelect} WHERE q.status = 'waiting' ORDER BY q.created_at`,
    ).all<QueueRow>()
    const entries = (rows.results ?? []).map((row, index) => entryView(row, index + 1))
    const todayStart = dayStart(settings, localDate(settings))
    const seated = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM queue_entries WHERE status = 'seated' AND seated_at >= ?`,
    )
      .bind(todayStart.toISOString())
      .first<{ n: number }>()
    // The devices the door can name as what a customer waits for. A live one
    // is listed too: a guest may ask for the TV that is busy right now.
    const deviceRows = await c.env.DB.prepare(
      `SELECT d.id, d.label, t.code AS type_code,
              EXISTS (
                SELECT 1 FROM session_devices sd
                 WHERE sd.device_id = d.id AND sd.released_at IS NULL
              ) AS busy
         FROM devices d JOIN device_types t ON t.id = d.device_type_id
        WHERE d.deleted_at IS NULL AND d.status <> 'retired'
        ORDER BY t.sort_order, d.label`,
    ).all<{ id: string; label: string; type_code: string; busy: number }>()
    return c.json({
      entries,
      seatedToday: Number(seated?.n ?? 0),
      loyaltyEnabled: loyaltyProgram(settings).enabled,
      devices: (deviceRows.results ?? []).map((device) => ({
        id: device.id,
        label: device.label,
        typeCode: device.type_code,
        busy: Number(device.busy) === 1,
      })),
    })
  })

  app.post('/api/queue', async (c) => {
    const staff = c.get('staff')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body) return fail(c, 400, 'body', 'Send the entry details.')

    const draft = draftOf(body)
    if (!draft.ok) return fail(c, 400, draft.code, draft.message)
    const card = await cardFor(c.env.DB, settings, body.loyaltyCode)
    if (!card.ok) return fail(c, card.status, card.code, card.message)
    const device = await deviceFor(c.env.DB, body.deviceId)
    if (!device.ok) return fail(c, 400, device.code, device.message)

    const id = crypto.randomUUID()
    const now = nowIso()
    await c.env.DB.prepare(
      `INSERT INTO queue_entries
         (id, name, phone, party_size, notes, loyalty_customer_id, device_id,
          status, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'waiting', ?, ?, ?)`,
    )
      .bind(
        id,
        draft.draft.name,
        draft.draft.phone,
        draft.draft.partySize,
        draft.draft.notes,
        card.card?.id ?? null,
        device.device?.id ?? null,
        staff.id,
        now,
        now,
      )
      .run()
    await audit(c, 'queue.create', 'queue_entries', id, null, {
      name: draft.draft.name,
      phone: draft.draft.phone,
      partySize: draft.draft.partySize,
      loyalty: card.card?.card_code ?? null,
      device: device.device?.label ?? null,
    })
    const row = await c.env.DB.prepare(`${baseSelect} WHERE q.id = ?`)
      .bind(id)
      .first<QueueRow>()
    return c.json(
      { entry: row ? entryView(row, await ticketOf(c.env.DB, row.created_at)) : null },
      201,
    )
  })

  app.patch('/api/queue/:id', async (c) => {
    const id = c.req.param('id')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const row = await c.env.DB.prepare(`${baseSelect} WHERE q.id = ?`)
      .bind(id)
      .first<QueueRow>()
    if (!row) return fail(c, 404, 'queue', 'Waiting-list entry not found.')
    if (row.status !== 'waiting')
      return fail(c, 409, 'queue_status', 'A seated customer can no longer be edited.')
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body) return fail(c, 400, 'body', 'Send the entry details.')

    const draft = draftOf(body, row)
    if (!draft.ok) return fail(c, 400, draft.code, draft.message)

    // The card may be attached, replaced or cleared; an entry never stamps on
    // its own, so editing one cannot earn anything.
    let loyaltyCustomerId = row.loyalty_customer_id
    if (body.loyaltyCode !== undefined) {
      const card = await cardFor(c.env.DB, settings, body.loyaltyCode)
      if (!card.ok) return fail(c, card.status, card.code, card.message)
      loyaltyCustomerId = card.card?.id ?? null
    }

    // The device a guest waits for can change, or be dropped for "anything".
    let deviceId = row.device_id
    if (body.deviceId !== undefined) {
      const device = await deviceFor(c.env.DB, body.deviceId)
      if (!device.ok) return fail(c, 400, device.code, device.message)
      deviceId = device.device?.id ?? null
    }

    await c.env.DB.prepare(
      `UPDATE queue_entries
          SET name = ?, phone = ?, party_size = ?, notes = ?,
              loyalty_customer_id = ?, device_id = ?, updated_at = ?
        WHERE id = ? AND status = 'waiting'`,
    )
      .bind(
        draft.draft.name,
        draft.draft.phone,
        draft.draft.partySize,
        draft.draft.notes,
        loyaltyCustomerId,
        deviceId,
        nowIso(),
        id,
      )
      .run()
    await audit(
      c,
      'queue.update',
      'queue_entries',
      id,
      {
        name: row.name,
        phone: row.phone,
        partySize: Number(row.party_size),
        notes: row.notes,
        device: row.device_label,
      },
      {
        name: draft.draft.name,
        phone: draft.draft.phone,
        partySize: draft.draft.partySize,
        notes: draft.draft.notes,
        loyalty: loyaltyCustomerId,
        device: deviceId,
      },
    )
    const updated = await c.env.DB.prepare(`${baseSelect} WHERE q.id = ?`)
      .bind(id)
      .first<QueueRow>()
    return c.json({
      entry: updated ? entryView(updated, await ticketOf(c.env.DB, updated.created_at)) : null,
    })
  })

  app.delete('/api/queue/:id', async (c) => {
    const id = c.req.param('id')
    const row = await c.env.DB.prepare(`${baseSelect} WHERE q.id = ?`)
      .bind(id)
      .first<QueueRow>()
    if (!row) return fail(c, 404, 'queue', 'Waiting-list entry not found.')
    if (row.status !== 'waiting')
      return fail(c, 409, 'queue_status', 'A seated customer is kept as history.')
    await c.env.DB.prepare(`DELETE FROM queue_entries WHERE id = ? AND status = 'waiting'`)
      .bind(id)
      .run()
    await audit(
      c,
      'queue.remove',
      'queue_entries',
      id,
      { name: row.name, phone: row.phone, partySize: Number(row.party_size), notes: row.notes },
      null,
    )
    return c.json({ ok: true })
  })
}
