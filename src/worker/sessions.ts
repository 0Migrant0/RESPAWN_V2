import type { Hono } from 'hono'
import { canManage, fail, nowIso, audit, type AppContext } from './context'
import { getSettings, legacyInsert } from './db'
import { isPaymentMethod, quoteSession, type Quote } from './billing'
import { applySessionCouponToQuote } from './coupons'
import { requireApproval } from './approval'
import { returnStockForOrderItem, takeStockForSale, type StockTake } from './inventory'
import { sessionAttention } from './sessionAttention'
import {
  customerByName,
  findOrCreateCard,
  loadCustomerByCode,
  loyaltyProgram,
  normalizeCard,
  type LoyaltyCustomerRow,
} from './loyalty'

type SessionRow = {
  id: string
  table_id: string | null
  status: 'open' | 'closed' | 'void'
  started_at: string
  table_rate_minor: number
  planned_end_at: string | null
  ended_at: string | null
  billed_minutes: number | null
  time_amount_minor: number
  items_amount_minor: number
  discount_minor: number
  tax_minor: number
  total_minor: number
  paid_minor: number
  balance_minor: number
  opened_by: string
  table_name: string | null
  device_names: string | null
  staff_name: string
  loyalty_customer_id: string | null
  loyalty_card_code: string | null
  loyalty_customer_name: string | null
  customer_name: string | null
  booking_id: string | null
  booking_code: string | null
  booking_is_paid: number | null
}

async function recompute(db: D1Database, sessionId: string, orderId: string) {
  const totals = await db
    .prepare(
      `SELECT COALESCE(SUM(line_total_minor), 0) AS items
         FROM order_items WHERE order_id = ? AND status = 'active'`,
    )
    .bind(orderId)
    .first<{ items: number }>()
  const items = Number(totals?.items ?? 0)
  await db.batch([
    db
      .prepare(
        `UPDATE orders SET subtotal_minor = ?, item_discount_minor = 0,
           order_discount_minor = 0, tax_minor = 0,
           total_minor = ?, updated_at = ?
         WHERE id = ?`,
      )
      .bind(items, items, nowIso(), orderId),
    db
      .prepare(
        `UPDATE play_sessions SET items_amount_minor = ?,
           total_minor = time_amount_minor + ? - discount_minor + tax_minor,
           balance_minor = MAX(0, time_amount_minor + ? - discount_minor + tax_minor - paid_minor),
           updated_at = ?
         WHERE id = ?`,
      )
      .bind(items, items, items, nowIso(), sessionId),
  ])
  return items
}

async function openOrder(db: D1Database, sessionId: string): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT id FROM orders WHERE session_id = ? AND status = 'open' LIMIT 1`,
    )
    .bind(sessionId)
    .first<{ id: string }>()
  return row?.id ?? null
}

const itemView = (row: {
  id: string
  seq: number
  name_snapshot: string
  qty: number
  unit_price_minor: number
  line_total_minor: number
  status: 'active' | 'void'
  void_reason: string | null
  created_at: string
  category_snapshot: string | null
}) => ({
  id: row.id,
  seq: row.seq,
  name: row.name_snapshot,
  category: row.category_snapshot,
  qty: row.qty,
  unitPriceMinor: row.unit_price_minor,
  lineTotalMinor: row.line_total_minor,
  status: row.status,
  voidReason: row.void_reason,
  addedAt: row.created_at,
})

export function registerStage2(app: Hono<AppContext>) {
  // A name typed at the door can be wrong, and the card that name found rides
  // the visit until it closes. Staff correct both here, before a stamp lands on
  // the wrong customer. A card picked by code is taken as given; otherwise the
  // card follows the name exactly as it did at the door.
  app.patch('/api/sessions/:id/customer', async (c) => {
    const session = await c.env.DB.prepare(
      `SELECT id, status, customer_name, loyalty_customer_id
         FROM play_sessions WHERE id = ?`,
    )
      .bind(c.req.param('id'))
      .first<{
        id: string
        status: string
        customer_name: string | null
        loyalty_customer_id: string | null
      }>()
    if (!session) return fail(c, 404, 'session', 'Session not found.')
    if (session.status !== 'open')
      return fail(c, 409, 'closed', 'This session is closed; its card is already stamped.')

    const body = await c.req.json().catch(() => null)
    if (!body || typeof body.customerName !== 'string')
      return fail(c, 400, 'customer_name', 'Enter the customer name.')
    const name = body.customerName.trim()
    if (name.length > 80)
      return fail(c, 400, 'customer_name', 'Keep the customer name under 80 characters.')

    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const program = loyaltyProgram(settings)

    // A cleared card field means "no card", not "leave it as it was".
    const codeGiven = typeof body.loyaltyCode === 'string'
    const typedCode = normalizeCard(body.loyaltyCode)
    const detach = body.detachCard === true
    // Taking a card off the visit is a manager's call: the desk may correct the
    // name or attach the right card, but undoing the link is not theirs.
    if ((detach || (codeGiven && !typedCode)) && !canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin or the owner can detach the loyalty card.')

    let customerId: string | null = session.loyalty_customer_id
    let change: 'kept' | 'attached' | 'detached' | 'replaced' = 'kept'
    if (detach) {
      customerId = null
      change = 'detached'
    } else if (typedCode) {
      if (!program.enabled)
        return fail(c, 409, 'loyalty_disabled', 'Enable the loyalty program first.')
      const card = await loadCustomerByCode(c.env.DB, typedCode)
      if (!card) return fail(c, 404, 'loyalty_card', 'No loyalty card matches that code.')
      if (card.status !== 'active')
        return fail(c, 409, 'loyalty_blocked', 'This loyalty card is blocked.')
      change = card.id === session.loyalty_customer_id ? 'kept' : 'attached'
      customerId = card.id
    } else if (codeGiven) {
      customerId = null
      change = 'detached'
    } else if (customerId) {
      // Nothing named a card, so the name decides it: a card that only carried
      // the old (mistyped) name goes with the name that was wrong. A card staff
      // attached under another name is their choice and is left alone.
      const held = await c.env.DB.prepare(
        'SELECT name FROM loyalty_customers WHERE id = ?',
      )
        .bind(customerId)
        .first<{ name: string }>()
      const oldName = (session.customer_name ?? '').trim().toLowerCase()
      const heldName = (held?.name ?? '').trim().toLowerCase()
      if (heldName && heldName === oldName && heldName !== name.toLowerCase()) {
        customerId = null
        change = 'detached'
      }
    }
    // The corrected name is recognised at the door too, so the card of the
    // person staff meant is picked up in the same save when it is unambiguous.
    if (!customerId && !detach && !codeGiven && program.enabled && name) {
      const known = await customerByName(c.env.DB, name)
      if (known) {
        customerId = known.id
        change = 'replaced'
      }
    }

    const updated = await c.env.DB.prepare(
      `UPDATE play_sessions SET customer_name = ?, loyalty_customer_id = ?,
         updated_at = ? WHERE id = ? AND status = 'open'`,
    )
      .bind(name || null, customerId, nowIso(), session.id)
      .run()
    if (!updated.meta.changes)
      return fail(c, 409, 'closed', 'This session is closed; its card is already stamped.')

    const card = customerId
      ? await c.env.DB.prepare(
          'SELECT id, card_code, name FROM loyalty_customers WHERE id = ?',
        )
          .bind(customerId)
          .first<{ id: string; card_code: string; name: string }>()
      : null
    await audit(
      c,
      'session.customer_update',
      'play_sessions',
      session.id,
      {
        customerName: session.customer_name,
        loyaltyCustomerId: session.loyalty_customer_id,
      },
      { customerName: name || null, loyaltyCustomerId: customerId, change },
    )
    return c.json({
      session: { id: session.id, customerName: name },
      loyaltyCard: card
        ? { customerId: card.id, cardCode: card.card_code, customerName: card.name }
        : null,
    })
  })

  // A session starts from devices. A table is an optional extra: it can be
  // attached for a table fee, but the floor works with devices alone.
  app.post('/api/sessions', async (c) => {
    const staff = c.get('staff')
    const body = await c.req.json().catch(() => null)
    const tableId = typeof body?.tableId === 'string' && body.tableId ? body.tableId : null
    const deviceIds: string[] = Array.isArray(body?.deviceIds)
      ? [
          ...new Set<string>(
            (body.deviceIds as unknown[]).filter((id): id is string => typeof id === 'string'),
          ),
        ]
      : []

    // The door may type the customer's name for a walk-in; it is stored on the
    // session and is how an existing loyalty card is found by name.
    const typedName =
      typeof body?.customerName === 'string' ? body.customerName.trim() : ''
    if (typedName.length > 80)
      return fail(c, 400, 'customer_name', 'Keep the customer name under 80 characters.')

    let table: { id: string; name: string } | null = null
    if (tableId) {
      table = await c.env.DB.prepare(
        `SELECT id, name FROM cafe_tables
          WHERE id = ? AND deleted_at IS NULL AND active = 1`,
      )
        .bind(tableId)
        .first<{ id: string; name: string }>()
      if (!table) return fail(c, 404, 'table', 'Table not found or inactive.')

      const live = await c.env.DB.prepare(
        `SELECT id FROM play_sessions WHERE table_id = ? AND status = 'open'`,
      )
        .bind(tableId)
        .first()
      if (live) return fail(c, 409, 'session_open', 'This table already has a live session.')
    }

    if (!tableId && deviceIds.length === 0)
      return fail(c, 400, 'device', 'Pick a device or a table to start a session.')

    if (deviceIds.length) {
      const marks = deviceIds.map(() => '?').join(',')
      const available = await c.env.DB.prepare(
        `SELECT d.id FROM devices d
          WHERE d.id IN (${marks}) AND d.deleted_at IS NULL AND d.status = 'available'
            AND NOT EXISTS (
              SELECT 1 FROM session_devices sd
               WHERE sd.device_id = d.id AND sd.released_at IS NULL
            )`,
      )
        .bind(...deviceIds)
        .all<{ id: string }>()
      if ((available.results ?? []).length !== deviceIds.length)
        return fail(c, 400, 'device', 'A chosen device is not available.')
    }

    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')

    const rawPlanned = body?.plannedMinutes
    let plannedMinutes: number | null = null
    if (deviceIds.length && rawPlanned !== undefined && rawPlanned !== null && rawPlanned !== '') {
      const value = Number(rawPlanned)
      if (!Number.isInteger(value) || value < 15 || value > settings.max_session_minutes)
        return fail(
          c,
          400,
          'planned',
          `Planned time must be between 15 and ${settings.max_session_minutes} minutes.`,
        )
      plannedMinutes = value
    }

    const sessionId = crypto.randomUUID()
    const orderId = crypto.randomUUID()
    const now = nowIso()

    // A walk-in can name the customer's card at the desk: the card rides the
    // session and earns its stamp when the session closes, so it travels with
    // the visit instead of being retyped at the register. A table session
    // started while its booking is seated is that same visit, so it keeps the
    // link (and the booking's card) and is stamped once, not twice. "Seated" is
    // the signal, not the booked clock, so a session that overruns its slot is
    // still the booking's visit.
    const program = loyaltyProgram(settings)
    let bookingId: string | null = null
    let loyaltyCustomerId: string | null = null
    let seatedName = ''
    if (tableId) {
      const seated = await c.env.DB.prepare(
        `SELECT id, customer_name, loyalty_customer_id FROM bookings
          WHERE table_id = ? AND status = 'seated'
          ORDER BY starts_at DESC LIMIT 1`,
      )
        .bind(tableId)
        .first<{ id: string; customer_name: string; loyalty_customer_id: string | null }>()
      if (seated) {
        bookingId = seated.id
        seatedName = seated.customer_name
        loyaltyCustomerId = seated.loyalty_customer_id
      }
    }
    // The floor can seat a booking too: picking it in the start dialog links the
    // booking to this session and marks it seated, so it leaves the bookings
    // list exactly as it does when the desk seats it from the booking page.
    const pickedBookingId =
      typeof body?.bookingId === 'string' && body.bookingId ? body.bookingId : null
    if (pickedBookingId && !bookingId) {
      const picked = await c.env.DB.prepare(
        `SELECT id, customer_name, loyalty_customer_id, status FROM bookings WHERE id = ?`,
      )
        .bind(pickedBookingId)
        .first<{
          id: string
          customer_name: string
          loyalty_customer_id: string | null
          status: string
        }>()
      if (!picked) return fail(c, 404, 'booking', 'Booking not found.')
      if (picked.status !== 'pending' && picked.status !== 'confirmed')
        return fail(c, 409, 'transition', 'That booking is already seated or closed.')
      bookingId = picked.id
      seatedName = picked.customer_name
      loyaltyCustomerId = picked.loyalty_customer_id
    }
    const loyaltyCode = normalizeCard(body?.loyaltyCode)
    if (loyaltyCode) {
      if (!program.enabled)
        return fail(c, 409, 'loyalty_disabled', 'Enable the loyalty program first.')
      const card = await loadCustomerByCode(c.env.DB, loyaltyCode)
      if (!card) return fail(c, 404, 'loyalty_card', 'No loyalty card matches that code.')
      if (card.status !== 'active')
        return fail(c, 409, 'loyalty_blocked', 'This loyalty card is blocked.')
      loyaltyCustomerId = card.id
    }
    // A queued customer can be the one this session seats. The entry leaves the
    // waiting list in the same batch that opens the session, so a seated guest is
    // never missing from the floor nor left waiting on it. When the desk did not
    // type a card, the entry's own card rides the visit.
    const queueId = typeof body?.queueId === 'string' && body.queueId ? body.queueId : null
    let queued: {
      id: string
      name: string
      status: string
      loyalty_customer_id: string | null
    } | null = null
    if (queueId) {
      queued = await c.env.DB.prepare(
        `SELECT id, name, status, loyalty_customer_id FROM queue_entries WHERE id = ?`,
      )
        .bind(queueId)
        .first<{
          id: string
          name: string
          status: string
          loyalty_customer_id: string | null
        }>()
      if (!queued) return fail(c, 404, 'queue', 'Waiting-list entry not found.')
      if (queued.status !== 'waiting')
        return fail(c, 409, 'queue_seated', 'That customer is no longer waiting.')
      if (!loyaltyCode && program.enabled && queued.loyalty_customer_id)
        loyaltyCustomerId = queued.loyalty_customer_id
    }
    // Whose visit this is: the waiting-list customer being seated, the booking
    // the table session belongs to, or the name typed at the door.
    const customerName = queued?.name || seatedName || typedName || null
    // The name typed at the door is the customer's card. A returning customer
    // keeps the one card the name already holds; a new name is enrolled on the
    // spot with a generated code, so the visit earns its points without anyone
    // typing a code. Two cards under one name stay ambiguous and link nothing.
    let issuedCard: LoyaltyCustomerRow | null = null
    if (!loyaltyCode && program.enabled && !loyaltyCustomerId && customerName) {
      const enrol = await findOrCreateCard(c.env.DB, {
        name: customerName,
        createdBy: staff.id,
      })
      if (enrol.card) loyaltyCustomerId = enrol.card.id
      if (enrol.created) issuedCard = enrol.card
    }
    const plannedEndAt = plannedMinutes
      ? new Date(new Date(now).getTime() + plannedMinutes * 60_000).toISOString()
      : null
    const statements = [
      c.env.DB.prepare(
        `INSERT INTO play_sessions
           (id, booking_id, table_id, status, started_at, planned_end_at,
            table_rate_minor, loyalty_customer_id, customer_name, opened_by,
            created_at, updated_at)
         VALUES (?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        sessionId,
        bookingId,
        tableId,
        now,
        plannedEndAt,
        // A table stores order items only; time is billed per device.
        0,
        loyaltyCustomerId,
        customerName,
        staff.id,
        now,
        now,
      ),
      // The live orders table is the older build's, whose table label and
      // staff name columns are required and never written here.
      await legacyInsert(
        c.env.DB,
        'orders',
        ['id', 'session_id', 'table_id', 'kind', 'status', 'created_by', 'created_at', 'updated_at'],
        [orderId, sessionId, tableId, 'session', 'open', staff.id, now, now],
        {
          table_label: table?.name ?? '',
          staff_id: staff.id,
          staff_name: staff.full_name,
        },
      ),
    ]
    // Seating the queued customer is part of the same batch as the session it
    // belongs to: either both land or neither does.
    if (queued)
      statements.push(
        c.env.DB.prepare(
          `UPDATE queue_entries
              SET status = 'seated', session_id = ?, seated_at = ?, updated_at = ?
            WHERE id = ? AND status = 'waiting'`,
        ).bind(sessionId, now, now, queued.id),
      )
    // The booking is seated in the same batch as the session it opened: either
    // both land or neither does.
    if (pickedBookingId)
      statements.push(
        c.env.DB.prepare(
          `UPDATE bookings SET status = 'seated', updated_at = ?
            WHERE id = ? AND status IN ('pending', 'confirmed')`,
        ).bind(now, pickedBookingId),
      )
    for (const deviceId of deviceIds)
      statements.push(
        c.env.DB.prepare(
          `INSERT INTO session_devices
             (id, session_id, device_id, hourly_rate_minor, added_at, added_by)
           SELECT ?, ?, ?, t.hourly_rate_minor, ?, ?
             FROM devices d JOIN device_types t ON t.id = d.device_type_id
            WHERE d.id = ?`,
        ).bind(crypto.randomUUID(), sessionId, deviceId, now, staff.id, deviceId),
      )
    try {
      await c.env.DB.batch(statements)
    } catch (error) {
      // Only a second live session is the guest's problem; anything else is
      // this server's, and saying otherwise hides the cause.
      if (/UNIQUE constraint/i.test(String(error)))
        return fail(c, 409, 'session_open', 'This table or device is already in a live session.')
      console.error('session start failed', error)
      return fail(c, 500, 'server', 'The session could not be started. Please try again.')
    }
    await audit(c, 'session.start', 'play_sessions', sessionId, null, {
      tableId,
      bookingId,
      customerName,
      deviceIds,
      loyalty: loyaltyCustomerId
        ? { customerId: loyaltyCustomerId, cardCode: loyaltyCode || null }
        : null,
      issuedCard: issuedCard
        ? {
            customerId: issuedCard.id,
            cardCode: issuedCard.card_code,
            name: issuedCard.name,
          }
        : null,
      queue: queued ? { id: queued.id, name: queued.name } : null,
    })
    if (queued)
      await audit(
        c,
        'queue.seat',
        'queue_entries',
        queued.id,
        { status: 'waiting' },
        { status: 'seated', sessionId },
      )
    return c.json({ session: { id: sessionId } }, 201)
  })

  app.get('/api/sessions/:id', async (c) => {
    const id = c.req.param('id')
    const row = await c.env.DB.prepare(
      `SELECT ps.*, ct.name AS table_name, s.full_name AS staff_name,
              lc.card_code AS loyalty_card_code, lc.name AS loyalty_customer_name,
              b.code AS booking_code, b.is_paid AS booking_is_paid,
              (SELECT GROUP_CONCAT(d.label, ' + ')
                 FROM session_devices sd JOIN devices d ON d.id = sd.device_id
                WHERE sd.session_id = ps.id) AS device_names
         FROM play_sessions ps
         LEFT JOIN cafe_tables ct ON ct.id = ps.table_id
         LEFT JOIN loyalty_customers lc ON lc.id = ps.loyalty_customer_id
         LEFT JOIN bookings b ON b.id = ps.booking_id
         JOIN staff s ON s.id = ps.opened_by
        WHERE ps.id = ?`,
    )
      .bind(id)
      .first<SessionRow>()
    if (!row) return fail(c, 404, 'session', 'Session not found.')

    const order = await openOrder(c.env.DB, id)
    const [devices, menu, settings, availableDevices, moveTables] = await Promise.all([
      c.env.DB.prepare(
        `SELECT sd.id, sd.device_id, sd.hourly_rate_minor, sd.added_at,
                d.label, t.code AS type_code
           FROM session_devices sd
           JOIN devices d ON d.id = sd.device_id
           JOIN device_types t ON t.id = d.device_type_id
          WHERE sd.session_id = ? AND sd.released_at IS NULL
          ORDER BY sd.added_at`,
      )
        .bind(id)
        .all<{
          id: string
          device_id: string
          hourly_rate_minor: number
          added_at: string
          label: string
          type_code: string
        }>(),
      c.env.DB.prepare(
        // Same order as the menu page: one list for the whole menu.
        `SELECT p.id, p.name, p.price_minor, c.name AS category
           FROM products p JOIN product_categories c ON c.id = p.category_id
          WHERE p.available = 1 AND p.deleted_at IS NULL
          ORDER BY p.sort_order, p.name COLLATE NOCASE`,
      ).all<{ id: string; name: string; price_minor: number; category: string }>(),
      getSettings(c.env.DB),
      c.env.DB.prepare(
        `SELECT d.id, d.label, t.code AS type_code, t.hourly_rate_minor
           FROM devices d
           JOIN device_types t ON t.id = d.device_type_id
          WHERE d.deleted_at IS NULL AND d.status = 'available'
            AND d.id NOT IN (SELECT device_id FROM session_devices WHERE released_at IS NULL)
          ORDER BY t.sort_order, d.label`,
      ).all<{ id: string; label: string; type_code: string; hourly_rate_minor: number }>(),
      c.env.DB.prepare(
        `SELECT id, name FROM cafe_tables ct
          WHERE ct.deleted_at IS NULL AND ct.active = 1
            AND NOT EXISTS (
              SELECT 1 FROM play_sessions ps
               WHERE ps.table_id = ct.id AND ps.status = 'open'
            )
          ORDER BY ct.sort_order, ct.name`,
      ).all<{ id: string; name: string }>(),
    ])

    const itemRows = order
      ? await c.env.DB.prepare(
          `SELECT id, seq, name_snapshot, category_snapshot, qty, unit_price_minor,
                  line_total_minor, status, void_reason, created_at
             FROM order_items WHERE order_id = ? ORDER BY seq`,
        )
          .bind(order)
          .all<{
            id: string
            seq: number
            name_snapshot: string
            category_snapshot: string | null
            qty: number
            unit_price_minor: number
            line_total_minor: number
            status: 'active' | 'void'
            void_reason: string | null
            created_at: string
          }>()
      : { results: [] as never[] }

    const [paymentsResult, receiptRow, couponRow] = await Promise.all([
      c.env.DB.prepare(
        `SELECT p.id, p.amount_minor, p.direction, p.kind, p.method, p.reference,
                p.created_at, st.full_name AS taken_by_name
           FROM payments p JOIN staff st ON st.id = p.taken_by
          WHERE p.session_id = ? AND p.voided_at IS NULL
          ORDER BY p.created_at`,
      )
        .bind(id)
        .all<{
          id: string
          amount_minor: number
          direction: number
          kind: string
          method: string
          reference: string | null
          created_at: string
          taken_by_name: string
        }>(),
      c.env.DB.prepare(
        `SELECT id FROM receipts WHERE session_id = ? AND kind = 'session' LIMIT 1`,
      )
        .bind(id)
        .first<{ id: string }>(),
      c.env.DB.prepare(
        `SELECT c.code, cr.amount_minor
           FROM coupon_redemptions cr
           JOIN coupons c ON c.id = cr.coupon_id
          WHERE cr.session_id = ? AND cr.voided_at IS NULL
          LIMIT 1`,
      )
        .bind(id)
        .first<{ code: string; amount_minor: number }>(),
    ])

    // A coupon is measured against the live charge, exactly as the close does,
    // so the open screen and checkout show the same discount and totals instead
    // of the amount frozen when the coupon was typed.
    let coupon = couponRow
      ? { code: couponRow.code, amountMinor: couponRow.amount_minor }
      : null
    let liveQuote: Quote | null = null
    if (row.status === 'open' && settings && couponRow) {
      const quote = await quoteSession(
        c.env.DB,
        id,
        settings,
        'elapsed',
        undefined,
        new Date().toISOString(),
      )
      if (quote) {
        const live = await applySessionCouponToQuote(c.env.DB, id, quote)
        if (live) {
          coupon = live
          liveQuote = quote
        }
      }
    }

    return c.json({
      session: {
        id: row.id,
        tableId: row.table_id,
        tableName: row.table_name ?? row.device_names ?? 'جلسة',
        customerName: row.customer_name ?? '',
        status: row.status,
        startedAt: row.started_at,
        tableRateMinor: Number(row.table_rate_minor ?? 0),
        plannedEndAt: row.planned_end_at,
        endedAt: row.ended_at,
        openedBy: row.staff_name,
        billedMinutes: row.billed_minutes,
        attention:
          row.status === 'open' && settings
            ? sessionAttention(
                settings,
                { started_at: row.started_at, planned_end_at: row.planned_end_at },
                new Date(),
              )
            : null,
        booking: row.booking_id
          ? { code: row.booking_code ?? '', isPaid: Boolean(row.booking_is_paid) }
          : null,
      },
      devices: (devices.results ?? []).map((device) => ({
        id: device.id,
        deviceId: device.device_id,
        label: device.label,
        typeCode: device.type_code,
        hourlyRateMinor: device.hourly_rate_minor,
        addedAt: device.added_at,
      })),
      // The coupon on the visit, so the register shows what is already applied.
      coupon,
      // The card the visit carries, so the register can prefill it at close.
      loyaltyCard: row.loyalty_customer_id
        ? {
            customerId: row.loyalty_customer_id,
            cardCode: row.loyalty_card_code ?? '',
            customerName: row.loyalty_customer_name ?? '',
          }
        : null,
      items: (itemRows.results ?? []).map(itemView),
      menu: (menu.results ?? []).map((product) => ({
        id: product.id,
        name: product.name,
        priceMinor: product.price_minor,
        category: product.category,
      })),
      totals: liveQuote
        ? {
            itemsMinor: liveQuote.itemsMinor,
            timeMinor: liveQuote.timeMinor,
            discountMinor: liveQuote.discountMinor,
            taxMinor: liveQuote.taxMinor,
            totalMinor: liveQuote.totalMinor,
            paidMinor: row.paid_minor,
            balanceMinor: Math.max(0, liveQuote.balanceMinor),
            creditMinor: Math.max(0, row.paid_minor - liveQuote.totalMinor),
          }
        : {
            itemsMinor: row.items_amount_minor,
            timeMinor: row.time_amount_minor,
            discountMinor: row.discount_minor,
            taxMinor: row.tax_minor,
            totalMinor: row.total_minor,
            paidMinor: row.paid_minor,
            // Open sessions have no refund: anything above the current total is
            // prepaid credit until the close quote bills the time.
            balanceMinor:
              row.status === 'open' ? Math.max(0, row.balance_minor) : row.balance_minor,
            creditMinor: Math.max(0, row.paid_minor - row.total_minor),
          },
      currency: {
        symbol: settings?.currency_symbol ?? 'ل.س',
        decimals: settings?.currency_decimals ?? 0,
      },
      payments: (paymentsResult.results ?? []).map((payment) => ({
        id: payment.id,
        amountMinor: payment.amount_minor,
        direction: payment.direction,
        kind: payment.kind,
        method: payment.method,
        reference: payment.reference,
        createdAt: payment.created_at,
        takenBy: payment.taken_by_name,
      })),
      receiptId: receiptRow?.id ?? null,
      canVoid: canManage(c.get('staff')),
      canAddCustom: canManage(c.get('staff')),
      canManage: canManage(c.get('staff')),
      availableDevices:
        row.status === 'open'
          ? (availableDevices.results ?? []).map((device) => ({
              id: device.id,
              label: device.label,
              typeCode: device.type_code,
              hourlyRateMinor: device.hourly_rate_minor,
            }))
          : [],
      tables:
        row.status === 'open'
          ? (moveTables.results ?? []).map((table) => ({ id: table.id, name: table.name }))
          : [],
      canPay: row.status === 'open',
      billing: {
        maxMinutes: settings?.max_session_minutes ?? 1440,
        roundingMinutes: settings?.rounding_minutes ?? 1,
        minimumChargeMinutes: settings?.minimum_charge_minutes ?? 0,
      },
      wallet: {
        name: settings?.ewallet_name ?? null,
        address: settings?.ewallet_address ?? null,
        hasQr: Boolean(settings?.ewallet_qr_r2_key),
      },
    })
  })

  app.post('/api/sessions/:id/items', async (c) => {
    const staff = c.get('staff')
    const sessionId = c.req.param('id')
    const session = await c.env.DB.prepare(
      `SELECT id, status FROM play_sessions WHERE id = ?`,
    )
      .bind(sessionId)
      .first<{ id: string; status: string }>()
    if (!session) return fail(c, 404, 'session', 'Session not found.')
    if (session.status !== 'open') return fail(c, 409, 'session_closed', 'This session is closed.')
    const orderId = await openOrder(c.env.DB, sessionId)
    if (!orderId) return fail(c, 409, 'order', 'This session has no open order.')

    const body = await c.req.json().catch(() => null)
    const qty = Number(body?.qty ?? 1)
    if (!Number.isInteger(qty) || qty < 1 || qty > 99)
      return fail(c, 400, 'qty', 'Quantity must be between 1 and 99.')
    const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 200) : null

    let name = ''
    let price = 0
    let category: string | null = null
    let productId: string | null = null

    if (typeof body?.productId === 'string' && body.productId) {
      const product = await c.env.DB.prepare(
        `SELECT p.id, p.name, p.price_minor, c.name AS category
           FROM products p JOIN product_categories c ON c.id = p.category_id
          WHERE p.id = ? AND p.available = 1 AND p.deleted_at IS NULL`,
      )
        .bind(body.productId)
        .first<{ id: string; name: string; price_minor: number; category: string }>()
      if (!product) return fail(c, 404, 'product', 'That menu item is not available.')
      productId = product.id
      name = product.name
      price = product.price_minor
      category = product.category
    } else {
      if (!canManage(staff))
        return fail(c, 403, 'role', 'Only an admin can add a custom-priced item.')
      name = typeof body?.name === 'string' ? body.name.trim() : ''
      price = Number(body?.unitPriceMinor)
      if (name.length < 1 || name.length > 80)
        return fail(c, 400, 'name', 'Enter the item name.')
      if (!Number.isInteger(price) || price < 0 || price > 100_000_000)
        return fail(c, 400, 'price', 'Enter a valid price.')
      category = 'Custom'
    }

    const id = crypto.randomUUID()
    const now = nowIso()
    // A tracked product takes its stock now, freezing its weighted-average cost
    // on the line for later COGS; an untracked item behaves exactly as before.
    let stock: StockTake | null = null
    if (productId) {
      stock = await takeStockForSale(c.env.DB, {
        productId,
        qty,
        refType: 'order_item',
        refId: id,
        actorId: staff.id,
        at: now,
      })
      if (!stock.ok) {
        if (stock.code === 'out_of_stock')
          return fail(
            c,
            409,
            'out_of_stock',
            `Not enough stock for ${name}. Available: ${stock.available ?? 0}.`,
          )
        return fail(c, 404, 'product', 'That menu item is not available.')
      }
    }
    const taken = stock && stock.ok ? stock : null
    const lines = [
      c.env.DB.prepare(
        `INSERT INTO order_items
           (id, order_id, seq, product_id, name_snapshot, category_snapshot, qty,
            unit_price_minor, line_discount_minor, line_total_minor, note,
            status, added_by, created_at, updated_at,
            unit_cost_micros, cogs_minor, stock_taken)
         SELECT ?, ?, COALESCE(MAX(seq), 0) + 1, ?, ?, ?, ?, ?, 0, ?, ?, 'active', ?, ?, ?,
                ?, ?, ?
           FROM order_items WHERE order_id = ?`,
      ).bind(
        id,
        orderId,
        productId,
        name,
        category,
        qty,
        price,
        price * qty,
        note,
        staff.id,
        now,
        now,
        taken?.unitCostMicros ?? 0,
        taken?.cogsMinor ?? 0,
        taken?.stockTaken ? 1 : 0,
        orderId,
      ),
    ]
    if (taken?.statement) lines.push(taken.statement)
    try {
      await c.env.DB.batch(lines)
    } catch (error) {
      if (taken?.compensate) await taken.compensate()
      console.error('session item add failed', error)
      return fail(c, 409, 'item', 'Could not add the item. Please retry.')
    }

    const itemsMinor = await recompute(c.env.DB, sessionId, orderId)
    await audit(c, 'item.add', 'order_items', id, null, {
      sessionId,
      name,
      qty,
      unitPriceMinor: price,
      unitCostMicros: taken?.unitCostMicros ?? 0,
      cogsMinor: taken?.cogsMinor ?? 0,
    })

    const row = await c.env.DB.prepare(
      `SELECT id, seq, name_snapshot, category_snapshot, qty, unit_price_minor,
              line_total_minor, status, void_reason, created_at
         FROM order_items WHERE id = ?`,
    )
      .bind(id)
      .first<{
        id: string
        seq: number
        name_snapshot: string
        category_snapshot: string | null
        qty: number
        unit_price_minor: number
        line_total_minor: number
        status: 'active' | 'void'
        void_reason: string | null
        created_at: string
      }>()
    return c.json(
      { item: row ? itemView(row) : null, totals: { itemsMinor } },
      201,
    )
  })

  app.post('/api/order-items/:id/void', async (c) => {
    const staff = c.get('staff')
    if (!canManage(staff))
      return fail(c, 403, 'role', 'Only an admin can void an item.')
    const id = c.req.param('id')
    const item = await c.env.DB.prepare(
      `SELECT oi.id, oi.status, oi.name_snapshot, oi.line_total_minor,
              oi.order_id, o.session_id, oi.product_id, oi.qty,
              oi.unit_cost_micros, oi.stock_taken,
              o.status AS order_status, ps.status AS session_status
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         JOIN play_sessions ps ON ps.id = o.session_id
        WHERE oi.id = ?`,
    )
      .bind(id)
      .first<{
        id: string
        status: 'active' | 'void'
        name_snapshot: string
        line_total_minor: number
        order_id: string
        session_id: string
        product_id: string | null
        qty: number
        unit_cost_micros: number
        stock_taken: number
        order_status: string
        session_status: string
      }>()
    if (!item) return fail(c, 404, 'item', 'Item not found.')
    if (item.status === 'void') return fail(c, 409, 'void', 'That item is already voided.')
    if (item.order_status !== 'open' || item.session_status !== 'open')
      return fail(c, 409, 'closed', 'This session is closed; use a refund instead.')

    const body = await c.req.json().catch(() => null)
    const reason =
      typeof body?.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 200)
        : null
    const approval = await requireApproval(
      c,
      Number(item.line_total_minor ?? 0),
      body?.approvalSecret,
    )
    if (!approval.ok) return approval.response
    const now = nowIso()
    await c.env.DB.prepare(
      `UPDATE order_items SET status = 'void', voided_by = ?, voided_at = ?,
         void_reason = ?, approval_by = ?, updated_at = ? WHERE id = ?`,
    )
      .bind(staff.id, now, reason, approval.approvedBy, now, id)
      .run()
    // The voided line gives its stock back at the cost it took it from.
    await returnStockForOrderItem(c.env.DB, item, 'void', staff.id, reason, now)
    const itemsMinor = await recompute(c.env.DB, item.session_id, item.order_id)
    await audit(c, 'item.void', 'order_items', id, { status: 'active' }, {
      status: 'void',
      reason,
      name: item.name_snapshot,
      amountMinor: item.line_total_minor,
      approvedBy: approval.approvedBy,
    })
    return c.json({ ok: true, totals: { itemsMinor } })
  })

  // A player can join a running table: snapshot the device's current rate and
  // start billing it from this moment, like a device chosen at start.
  app.post('/api/sessions/:id/devices', async (c) => {
    const staff = c.get('staff')
    const session = await c.env.DB.prepare(
      'SELECT id, status FROM play_sessions WHERE id = ?',
    )
      .bind(c.req.param('id'))
      .first<{ id: string; status: string }>()
    if (!session) return fail(c, 404, 'session', 'Session not found.')
    if (session.status !== 'open')
      return fail(c, 409, 'closed', 'This session is already closed.')

    const body = await c.req.json().catch(() => null)
    const deviceId = typeof body?.deviceId === 'string' ? body.deviceId : ''
    if (!deviceId) return fail(c, 400, 'device', 'Pick a device.')

    const device = await c.env.DB.prepare(
      `SELECT d.id, d.label, t.hourly_rate_minor
         FROM devices d JOIN device_types t ON t.id = d.device_type_id
        WHERE d.id = ? AND d.deleted_at IS NULL AND d.status = 'available'`,
    )
      .bind(deviceId)
      .first<{ id: string; label: string; hourly_rate_minor: number }>()
    if (!device) return fail(c, 400, 'device', 'This device is not available.')

    const live = await c.env.DB.prepare(
      'SELECT 1 AS live FROM session_devices WHERE device_id = ? AND released_at IS NULL',
    )
      .bind(deviceId)
      .first()
    if (live) return fail(c, 409, 'device_live', 'This device is already in a live session.')

    const id = crypto.randomUUID()
    const now = nowIso()
    try {
      await c.env.DB.prepare(
        `INSERT INTO session_devices
           (id, session_id, device_id, hourly_rate_minor, added_at, added_by)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
        .bind(id, session.id, device.id, device.hourly_rate_minor, now, staff.id)
        .run()
    } catch {
      return fail(c, 409, 'device_live', 'This device is already in a live session.')
    }
    await audit(c, 'session.device_add', 'session_devices', id, null, {
      sessionId: session.id,
      deviceId: device.id,
      label: device.label,
      hourlyRateMinor: device.hourly_rate_minor,
    })
    return c.json(
      {
        device: {
          id,
          deviceId: device.id,
          label: device.label,
          hourlyRateMinor: device.hourly_rate_minor,
          addedAt: now,
        },
      },
      201,
    )
  })

  // Moving a running session keeps its original rate snapshot, so an admin's
  // later price edit or a bigger table never silently reprices time already played.
  app.patch('/api/sessions/:id/table', async (c) => {
    const session = await c.env.DB.prepare(
      `SELECT ps.id, ps.table_id, ps.status, ct.name AS table_name
         FROM play_sessions ps LEFT JOIN cafe_tables ct ON ct.id = ps.table_id
        WHERE ps.id = ?`,
    )
      .bind(c.req.param('id'))
      .first<{ id: string; table_id: string | null; status: string; table_name: string | null }>()
    if (!session) return fail(c, 404, 'session', 'Session not found.')
    if (session.status !== 'open')
      return fail(c, 409, 'closed', 'This session is already closed.')

    const body = await c.req.json().catch(() => null)
    const tableId = typeof body?.tableId === 'string' ? body.tableId : ''
    if (!tableId) return fail(c, 400, 'table', 'Pick a table.')
    if (tableId === session.table_id)
      return fail(c, 400, 'same_table', 'The session is already on this table.')

    const table = await c.env.DB.prepare(
      `SELECT id, name FROM cafe_tables
        WHERE id = ? AND deleted_at IS NULL AND active = 1`,
    )
      .bind(tableId)
      .first<{ id: string; name: string }>()
    if (!table) return fail(c, 404, 'table', 'Table not found or inactive.')

    const live = await c.env.DB.prepare(
      `SELECT id FROM play_sessions WHERE table_id = ? AND status = 'open'`,
    )
      .bind(tableId)
      .first()
    if (live) return fail(c, 409, 'table_live', 'That table already has a live session.')

    const now = nowIso()
    try {
      await c.env.DB.batch([
        c.env.DB.prepare(
          'UPDATE play_sessions SET table_id = ?, updated_at = ? WHERE id = ?',
        ).bind(tableId, now, session.id),
        c.env.DB.prepare(
          `UPDATE orders SET table_id = ?, updated_at = ?
            WHERE session_id = ? AND status = 'open'`,
        ).bind(tableId, now, session.id),
      ])
    } catch {
      return fail(c, 409, 'table_live', 'That table already has a live session.')
    }
    await audit(c, 'session.move', 'play_sessions', session.id, { tableId: session.table_id }, {
      tableId,
      tableName: table.name,
    })
    return c.json({ table })
  })

  // Extra time: the planned end is the promise made to the guest, not a charge,
  // so staff extend it when players stay longer and the bill still follows the
  // clock. Without a plan, the first extension sets one from now.
  app.post('/api/sessions/:id/extend', async (c) => {
    const session = await c.env.DB.prepare(
      `SELECT id, status, started_at, planned_end_at FROM play_sessions WHERE id = ?`,
    )
      .bind(c.req.param('id'))
      .first<{
        id: string
        status: string
        started_at: string
        planned_end_at: string | null
      }>()
    if (!session) return fail(c, 404, 'session', 'Session not found.')
    if (session.status !== 'open')
      return fail(c, 409, 'closed', 'This session is already closed.')

    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const body = await c.req.json().catch(() => null)
    const minutes = Number(body?.minutes)
    if (!Number.isInteger(minutes) || minutes < 15 || minutes > 240)
      return fail(c, 400, 'minutes', 'Add between 15 and 240 minutes.')

    const now = Date.now()
    const planned = session.planned_end_at
      ? new Date(session.planned_end_at).getTime()
      : NaN
    // Extra time always adds to the planned end, even when that end has passed:
    // a session planned from 10 to 11 that gets one more hour ends at 12, not
    // one hour after the desk asks. Without a valid plan, count from now.
    const base = Number.isFinite(planned) ? planned : now
    const started = new Date(session.started_at).getTime()
    const limit = started + settings.max_session_minutes * 60_000
    const next = base + minutes * 60_000
    if (next > limit)
      return fail(
        c,
        400,
        'minutes',
        `The planned end cannot pass the ${settings.max_session_minutes}-minute maximum.`,
      )

    const plannedEndAt = new Date(next).toISOString()
    await c.env.DB.prepare(
      `UPDATE play_sessions SET planned_end_at = ?, updated_at = ?
        WHERE id = ? AND status = 'open'`,
    )
      .bind(plannedEndAt, nowIso(), session.id)
      .run()
    await audit(
      c,
      'session.extend',
      'play_sessions',
      session.id,
      { plannedEndAt: session.planned_end_at },
      { plannedEndAt, addedMinutes: minutes },
    )
    return c.json({ plannedEndAt })
  })

  // A session opened on the wrong device, table or name never happened: it is
  // cancelled instead of closed, so nothing is billed, no points land and the
  // devices go back on the floor. Any staff member can undo it — waiting for a
  // manager would leave the mistake running and the device locked. Money that
  // has already changed hands is not erased: a payment taken on the visit is
  // recorded as a refund of the same amount, so the drawer and the reports show
  // that the guest got the money back.
  app.post('/api/sessions/:id/cancel', async (c) => {
    const staff = c.get('staff')
    const id = c.req.param('id')
    const session = await c.env.DB.prepare(
      `SELECT ps.id, ps.status, ps.paid_minor,
              (SELECT COALESCE(SUM(CASE WHEN p.direction = 1
                                        THEN p.amount_minor ELSE -p.amount_minor END), 0)
                 FROM payments p
                WHERE p.session_id = ps.id AND p.voided_at IS NULL) AS net_paid,
              (SELECT p.method FROM payments p
                WHERE p.session_id = ps.id AND p.voided_at IS NULL
                ORDER BY p.created_at DESC LIMIT 1) AS last_method
         FROM play_sessions ps WHERE ps.id = ?`,
    )
      .bind(id)
      .first<{
        id: string
        status: string
        paid_minor: number
        net_paid: number
        last_method: string | null
      }>()
    if (!session) return fail(c, 404, 'session', 'Session not found.')
    if (session.status !== 'open')
      return fail(c, 409, 'closed', 'This session is already closed.')

    const body = await c.req.json().catch(() => null)
    const reason =
      typeof body?.reason === 'string' ? body.reason.trim().slice(0, 160) : ''
    // Any staff member may cancel, paid or not: a session started by mistake
    // cannot wait for a manager. The money already taken is recorded as a
    // refund of the net paid amount, so the drawer and the reports show that the
    // guest got it back, and the audit names the staff member who did it.
    const refundMinor = Math.max(0, Number(session.net_paid) || 0)
    const method = isPaymentMethod(body?.method)
      ? body.method
      : isPaymentMethod(session.last_method)
        ? session.last_method
        : 'cash'
    const now = nowIso()
    const activeLines = await c.env.DB.prepare(
      `SELECT oi.id, oi.product_id, oi.qty, oi.unit_cost_micros, oi.stock_taken
         FROM order_items oi JOIN orders o ON o.id = oi.order_id
        WHERE o.session_id = ? AND oi.status = 'active'`,
    )
      .bind(id)
      .all<{
        id: string
        product_id: string | null
        qty: number
        unit_cost_micros: number
        stock_taken: number
      }>()
    try {
      const statements: D1PreparedStatement[] = [
        c.env.DB.prepare(
          `UPDATE play_sessions
              SET status = 'void', ended_at = ?, closed_by = ?, close_reason = 'void',
                  billed_minutes = 0, time_amount_minor = 0, items_amount_minor = 0,
                  discount_minor = 0, tax_minor = 0, total_minor = 0, paid_minor = 0,
                  balance_minor = 0, updated_at = ?
            WHERE id = ? AND status = 'open'`,
        ).bind(now, staff.id, now, id),
        c.env.DB.prepare(
          `UPDATE session_devices SET released_at = ?
            WHERE session_id = ? AND released_at IS NULL`,
        ).bind(now, id),
        c.env.DB.prepare(
          `UPDATE orders SET status = 'void', voided_at = ?, void_reason = ?, updated_at = ?
            WHERE session_id = ? AND status = 'open'`,
        ).bind(now, reason || 'Session cancelled', now, id),
        c.env.DB.prepare(
          `UPDATE order_items
              SET status = 'void', voided_by = ?, voided_at = ?, void_reason = ?,
                  updated_at = ?
            WHERE order_id IN (SELECT id FROM orders WHERE session_id = ?)
              AND status = 'active'`,
        ).bind(staff.id, now, reason || 'Session cancelled', now, id),
        // A guest the desk seated by this session goes back to the waiting list.
        c.env.DB.prepare(
          `UPDATE queue_entries
              SET status = 'waiting', session_id = NULL, seated_at = NULL, updated_at = ?
            WHERE session_id = ? AND status = 'seated'`,
        ).bind(now, id),
        // A coupon spent on the erased visit goes back to the customer.
        c.env.DB.prepare(
          `UPDATE coupons SET used_count = CASE WHEN used_count > 0 THEN used_count - 1 ELSE 0 END,
             updated_at = ?
            WHERE id IN (SELECT coupon_id FROM coupon_redemptions
                          WHERE session_id = ? AND voided_at IS NULL)`,
        ).bind(now, id),
        c.env.DB.prepare(
          `UPDATE coupon_redemptions SET voided_at = ?
            WHERE session_id = ? AND voided_at IS NULL`,
        ).bind(now, id),
      ]
      if (refundMinor > 0)
        statements.push(
          c.env.DB.prepare(
            `INSERT INTO payments
               (id, session_id, amount_minor, direction, kind, method, note,
                taken_by, approved_by, created_at)
             VALUES (?, ?, ?, -1, 'refund', ?, ?, ?, ?, ?)`,
          ).bind(
            crypto.randomUUID(),
            id,
            refundMinor,
            method,
            reason || 'Session cancelled',
            staff.id,
            null,
            now,
          ),
        )
      await c.env.DB.batch(statements)
    } catch (error) {
      console.error('session cancel failed', error)
      return fail(c, 409, 'cancel', 'Could not cancel the session. Please retry.')
    }
    // A cancelled visit never happened, so its tracked stock goes back.
    for (const line of activeLines.results ?? [])
      await returnStockForOrderItem(c.env.DB, line, 'cancel', staff.id, reason || 'Session cancelled', now)
    await audit(
      c,
      'session.cancel',
      'play_sessions',
      id,
      { status: 'open' },
      { status: 'void', reason: reason || null, refundMinor, method },
    )
    return c.json({ cancelled: true, refundMinor })
  })
}
