import type { Hono } from 'hono'
import { fail, nowIso, audit, type AppContext } from './context'
import { getSettings } from './db'
import {
  isPaymentMethod,
  localDate,
  nextReceiptNumber,
  quoteSession,
  type BillingMode,
  type Quote,
} from './billing'
import { sessionCouponFor, type SessionCoupon } from './coupons'
import { isDate } from './bookings'
import { requireApproval } from './approval'
import {
  applyReward,
  loyaltyProgram,
  loyaltyStatements,
  normalizeCard,
  planStamp,
  stampStatements,
  type StampPlan,
} from './loyalty'

type SessionCore = {
  id: string
  booking_id: string | null
  table_id: string | null
  loyalty_customer_id: string | null
  status: 'open' | 'closed' | 'void'
  started_at: string
  ended_at: string | null
  items_amount_minor: number
  discount_minor: number
  tax_minor: number
  total_minor: number
  paid_minor: number
  balance_minor: number
  opened_by: string
  table_name: string | null
  opened_by_name: string
}

async function loadSession(db: D1Database, id: string): Promise<SessionCore | null> {
  return db
    .prepare(
      `SELECT ps.id, ps.booking_id, ps.table_id, ps.loyalty_customer_id, ps.status,
              ps.started_at, ps.ended_at,
              ps.items_amount_minor, ps.discount_minor, ps.tax_minor,
              ps.total_minor, ps.paid_minor, ps.balance_minor,
              ps.opened_by, ct.name AS table_name, s.full_name AS opened_by_name
         FROM play_sessions ps
         LEFT JOIN cafe_tables ct ON ct.id = ps.table_id
         JOIN staff s ON s.id = ps.opened_by
        WHERE ps.id = ?`,
    )
    .bind(id)
    .first<SessionCore>()
}

type PaymentView = {
  id: string
  amountMinor: number
  direction: number
  kind: string
  method: string
  reference: string | null
  createdAt: string
  takenBy: string
}

async function listPayments(db: D1Database, sessionId: string): Promise<PaymentView[]> {
  const result = await db
    .prepare(
      `SELECT p.id, p.amount_minor, p.direction, p.kind, p.method, p.reference,
              p.created_at, s.full_name AS taken_by_name
         FROM payments p JOIN staff s ON s.id = p.taken_by
        WHERE p.session_id = ? AND p.voided_at IS NULL
        ORDER BY p.created_at`,
    )
    .bind(sessionId)
    .all<{
      id: string
      amount_minor: number
      direction: number
      kind: string
      method: string
      reference: string | null
      created_at: string
      taken_by_name: string
    }>()
  return (result.results ?? []).map((row) => ({
    id: row.id,
    amountMinor: row.amount_minor,
    direction: row.direction,
    kind: row.kind,
    method: row.method,
    reference: row.reference,
    createdAt: row.created_at,
    takenBy: row.taken_by_name,
  }))
}

/**
 * Put the session's coupon on its quote. The amount is recomputed against the
 * live charge (a percent coupon follows the growing time), never trusted from
 * the moment it was typed.
 */
async function applySessionCoupon(
  db: D1Database,
  sessionId: string,
  quote: Quote,
): Promise<SessionCoupon | null> {
  const { discountMinor, coupon } = await sessionCouponFor(db, sessionId, {
    timeMinor: quote.timeMinor,
    itemsMinor: quote.itemsMinor,
    liveDevices: quote.devices.length,
  })
  if (discountMinor !== quote.discountMinor) {
    quote.discountMinor = discountMinor
    quote.totalMinor = quote.timeMinor + quote.itemsMinor - discountMinor + quote.taxMinor
    quote.balanceMinor = quote.totalMinor - quote.paidMinor
  }
  return coupon
}

export function registerStage3(app: Hono<AppContext>) {
  app.post('/api/sessions/:id/quote', async (c) => {
    const session = await loadSession(c.env.DB, c.req.param('id'))
    if (!session) return fail(c, 404, 'session', 'Session not found.')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    if (session.status !== 'open')
      return fail(c, 409, 'closed', 'This session is already closed.')
    const body = await c.req.json().catch(() => null)
    const mode: BillingMode = body?.mode === 'manual' ? 'manual' : 'elapsed'
    const minutes = Number(body?.minutes)
    if (
      mode === 'manual' &&
      (!Number.isInteger(minutes) || minutes < 1 || minutes > settings.max_session_minutes)
    )
      return fail(
        c,
        400,
        'minutes',
        `Enter between 1 and ${settings.max_session_minutes} minutes.`,
      )
    const quote = await quoteSession(
      c.env.DB,
      session.id,
      settings,
      mode,
      mode === 'manual' ? minutes : undefined,
      nowIso(),
    )
    if (!quote) return fail(c, 404, 'session', 'Session not found.')
    const coupon = await applySessionCoupon(c.env.DB, session.id, quote)
    return c.json({
      quote,
      coupon,
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
      payments: await listPayments(c.env.DB, session.id),
    })
  })

  app.post('/api/sessions/:id/payments', async (c) => {
    const staff = c.get('staff')
    const session = await loadSession(c.env.DB, c.req.param('id'))
    if (!session) return fail(c, 404, 'session', 'Session not found.')
    if (session.status !== 'open')
      return fail(c, 409, 'session_closed', 'The session is closed; settle it at close instead.')
    const body = await c.req.json().catch(() => null)
    const amountMinor = Number(body?.amountMinor)
    const method = body?.method
    if (!Number.isInteger(amountMinor) || amountMinor <= 0 || amountMinor > 100_000_000)
      return fail(c, 400, 'amount', 'Enter a valid amount.')
    if (!isPaymentMethod(method)) return fail(c, 400, 'method', 'Pick a payment method.')
    const reference =
      typeof body?.reference === 'string' ? body.reference.trim().slice(0, 120) : null

    const paid = session.paid_minor + amountMinor
    // While the session is open the time charge is not billed yet, so a payment
    // above the current total is prepaid credit. Never surface it as a refund
    // before close; the close quote does the signed calculation.
    const balance = Math.max(0, session.total_minor - paid)
    const kind = balance === 0 ? 'settle' : 'part'
    const id = crypto.randomUUID()
    const now = nowIso()
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO payments
           (id, session_id, amount_minor, direction, kind, method, reference, taken_by, created_at)
         VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)`,
      ).bind(id, session.id, amountMinor, kind, method, reference, staff.id, now),
      c.env.DB.prepare(
        'UPDATE play_sessions SET paid_minor = ?, balance_minor = ?, updated_at = ? WHERE id = ?',
      ).bind(paid, balance, now, session.id),
      c.env.DB.prepare(
        `UPDATE orders SET paid_minor = ?, updated_at = ?
          WHERE session_id = ? AND status = 'open'`,
      ).bind(paid, now, session.id),
    ])
    await audit(c, 'payment.take', 'payments', id, null, {
      sessionId: session.id,
      amountMinor,
      method,
      kind,
    })
    return c.json({
      payments: await listPayments(c.env.DB, session.id),
      totals: { paidMinor: paid, balanceMinor: balance, creditMinor: Math.max(0, paid - session.total_minor) },
    })
  })

  app.post('/api/sessions/:id/close', async (c) => {
    const staff = c.get('staff')
    const session = await loadSession(c.env.DB, c.req.param('id'))
    if (!session) return fail(c, 404, 'session', 'Session not found.')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')

    if (session.status !== 'open') {
      const existing = await c.env.DB.prepare(
        `SELECT id FROM receipts WHERE session_id = ? AND kind = 'session' LIMIT 1`,
      )
        .bind(session.id)
        .first<{ id: string }>()
      return fail(
        c,
        409,
        'closed',
        existing ? `Session already closed. Receipt ${existing.id}.` : 'Session already closed.',
      )
    }

    const body = await c.req.json().catch(() => null)
    const mode: BillingMode = body?.mode === 'manual' ? 'manual' : 'elapsed'
    const minutes = Number(body?.minutes)
    if (
      mode === 'manual' &&
      (!Number.isInteger(minutes) || minutes < 1 || minutes > settings.max_session_minutes)
    )
      return fail(
        c,
        400,
        'minutes',
        `Enter between 1 and ${settings.max_session_minutes} minutes.`,
      )

    const endAt = nowIso()
    const quote = await quoteSession(
      c.env.DB,
      session.id,
      settings,
      mode,
      mode === 'manual' ? minutes : undefined,
      endAt,
    )
    if (!quote) return fail(c, 404, 'session', 'Session not found.')
    await applySessionCoupon(c.env.DB, session.id, quote)

    // The card may ride the session from the desk (a walk-in) or be typed here;
    // either way it is one card for the whole visit. Taking the dialog's card
    // off detaches the one the session carried.
    const typedCode = normalizeCard(body?.loyaltyCode)
    const detachCard = !typedCode && body?.loyaltyDetach === true
    const usesSessionCard =
      !typedCode && !detachCard && Boolean(session.loyalty_customer_id)
    let loyaltyCode = typedCode
    if (usesSessionCard) {
      const carried = await c.env.DB.prepare(
        'SELECT card_code FROM loyalty_customers WHERE id = ?',
      )
        .bind(session.loyalty_customer_id)
        .first<{ card_code: string }>()
      loyaltyCode = carried?.card_code ?? ''
    }

    // The card is read before any money moves: its reward decides the total, and
    // the total decides what is still due (or what goes back). A card with no
    // reward to spend still names its holder; it just takes nothing off.
    const loyalty = await applyReward(c.env.DB, settings, {
      code: loyaltyCode,
      eligibleMinor: quote.totalMinor,
      // The dialog's toggle decides; a reward the cashier kept stays on the card.
      useReward: body?.loyaltyReward !== false,
    })
    // A code the cashier typed must be usable, or the register would charge a
    // total the card did not really earn. The card the session carries is only
    // a convenience, so a program switched off or a card blocked mid-visit must
    // not leave the session impossible to close.
    if (!loyalty.ok && !usesSessionCard)
      return fail(c, 400, loyalty.error.code, loyalty.error.message)
    const ticket = loyalty.ok ? loyalty.ticket : null
    const loyaltyDiscount = ticket?.discountMinor ?? 0
    const totalMinor = Math.max(0, quote.totalMinor - loyaltyDiscount)
    const dueMinor = totalMinor - quote.paidMinor

    // One visit, one stamp: the card on the ticket earns it when the session
    // closes, unless this visit already earned one — a retried close, or a
    // booking that was seated (and stamped) before this session started.
    const program = loyaltyProgram(settings)
    let stamp: { plan: StampPlan; goal: number } | null = null
    if (ticket && program.enabled) {
      // A null booking id matches nothing, so one query covers both a plain
      // walk-in and a session that belongs to a seated booking.
      const stamped = await c.env.DB.prepare(
        `SELECT 1 AS n FROM loyalty_ledger
          WHERE kind = 'stamp' AND (session_id = ? OR booking_id = ?)`,
      )
        .bind(session.id, session.booking_id)
        .first<{ n: number }>()
      if (!stamped) {
        const plan = planStamp(program, ticket.stamps, ticket.rewardsAfter)
        stamp = { plan, goal: program.stampGoal }
      }
    }
    const finalCardId = detachCard
      ? null
      : (ticket?.customerId ?? session.loyalty_customer_id)

    let finalPayment: PaymentView | null = null
    let paid = quote.paidMinor
    // Anything the customer paid above the total goes back with the close; the
    // amount is measured here so nobody types it by hand.
    const refundMinor = dueMinor < 0 ? -dueMinor : 0
    // Money leaving the drawer above the owner's threshold needs the owner.
    const approval = await requireApproval(c, refundMinor, body?.approvalSecret)
    if (!approval.ok) return approval.response
    if (refundMinor > 0) {
      const previous = await c.env.DB.prepare(
        `SELECT method FROM payments
          WHERE session_id = ? AND direction = 1 AND voided_at IS NULL
          ORDER BY created_at DESC LIMIT 1`,
      )
        .bind(session.id)
        .first<{ method: string }>()
      const method = isPaymentMethod(body?.method)
        ? body.method
        : isPaymentMethod(previous?.method)
          ? previous.method
          : 'cash'
      paid = totalMinor
      finalPayment = {
        id: crypto.randomUUID(),
        amountMinor: refundMinor,
        direction: -1,
        kind: 'refund',
        method,
        reference:
          typeof body?.reference === 'string' ? body.reference.trim().slice(0, 120) : null,
        createdAt: endAt,
        takenBy: staff.full_name,
      }
    } else if (body && body.amountMinor != null) {
      const amountMinor = Number(body.amountMinor)
      if (!Number.isInteger(amountMinor) || amountMinor <= 0 || amountMinor > 100_000_000)
        return fail(c, 400, 'amount', 'Enter a valid amount.')
      if (!isPaymentMethod(body.method))
        return fail(c, 400, 'method', 'Pick a payment method.')
      // Collecting never hands money back: what remains is the ceiling.
      if (amountMinor > dueMinor)
        return fail(c, 400, 'amount', 'The collected amount is larger than the remaining balance.')
      paid += amountMinor
      finalPayment = {
        id: crypto.randomUUID(),
        amountMinor,
        direction: 1,
        kind: 'settle',
        method: body.method,
        reference:
          typeof body.reference === 'string' ? body.reference.trim().slice(0, 120) : null,
        createdAt: endAt,
        takenBy: staff.full_name,
      }
    }
    const balance = totalMinor - paid

    const [itemsResult, existingPayments] = await Promise.all([
      c.env.DB.prepare(
        `SELECT oi.seq, oi.name_snapshot, oi.qty, oi.unit_price_minor, oi.line_total_minor
           FROM order_items oi JOIN orders o ON o.id = oi.order_id
          WHERE o.session_id = ? AND oi.status = 'active' ORDER BY oi.seq`,
      )
        .bind(session.id)
        .all<{
          seq: number
          name_snapshot: string
          qty: number
          unit_price_minor: number
          line_total_minor: number
        }>(),
      listPayments(c.env.DB, session.id),
    ])
    const items = (itemsResult.results ?? []).map((item) => ({
      seq: item.seq,
      name: item.name_snapshot,
      qty: item.qty,
      unitPriceMinor: item.unit_price_minor,
      lineTotalMinor: item.line_total_minor,
    }))
    const payments = finalPayment ? [...existingPayments, finalPayment] : existingPayments

    const seq = await nextReceiptNumber(c.env.DB, settings, new Date(endAt))
    const receiptId = crypto.randomUUID()
    const payload = {
      cafeName: settings.cafe_name,
      currency: settings.currency,
      symbol: settings.currency_symbol,
      decimals: settings.currency_decimals,
      number: seq.number,
      issuedAt: endAt,
      tableName:
        session.table_name ??
        (quote.devices.map((device) => device.label).join(' + ') || 'جلسة'),
      openedAt: session.started_at,
      closedAt: endAt,
      openedBy: session.opened_by_name,
      closedBy: staff.full_name,
      devices: quote.devices.map((device) => ({
        label: device.label,
        typeCode: device.typeCode,
        minutes: device.minutes,
        rateMinor: device.rateMinor,
        amountMinor: device.amountMinor,
      })),
      tableTime: quote.table
        ? {
            label: quote.table.label,
            minutes: quote.table.minutes,
            rateMinor: quote.table.rateMinor,
            amountMinor: quote.table.amountMinor,
          }
        : null,
      items,
      totals: {
        timeMinor: quote.timeMinor,
        itemsMinor: quote.itemsMinor,
        discountMinor: quote.discountMinor,
        loyaltyDiscountMinor: loyaltyDiscount,
        taxMinor: quote.taxMinor,
        totalMinor,
      },
      loyalty: ticket
        ? {
            cardCode: ticket.cardCode,
            customerName: ticket.customerName,
            rewardUsed: ticket.rewardUsed,
            discountMinor: ticket.discountMinor,
            // The receipt shows the card as it stands after this visit.
            stamps: stamp?.plan.stampsAfter ?? ticket.stamps,
            goal: ticket.goal,
            rewardsAfter: stamp?.plan.rewardsAfter ?? ticket.rewardsAfter,
            stampAdded: stamp ? 1 : 0,
          }
        : null,
      payments,
      paidMinor: paid,
      balanceMinor: balance,
      refundMinor,
      ewalletAddress: settings.ewallet_address,
      receiptFooter: settings.receipt_footer,
    }

    const statements = [
      c.env.DB.prepare(
        `UPDATE play_sessions SET status = 'closed', ended_at = ?, billed_minutes = ?,
           time_amount_minor = ?, discount_minor = ?, total_minor = ?, paid_minor = ?,
           balance_minor = ?, loyalty_customer_id = ?, closed_by = ?, updated_at = ?
         WHERE id = ?`,
      ).bind(
        endAt,
        quote.billedMinutes,
        quote.timeMinor,
        quote.discountMinor,
        totalMinor,
        paid,
        balance,
        finalCardId,
        staff.id,
        endAt,
        session.id,
      ),
      c.env.DB.prepare(
        `UPDATE orders SET status = 'settled', settled_at = ?, total_minor = ?,
           paid_minor = ?, updated_at = ?
         WHERE session_id = ? AND status = 'open'`,
      ).bind(endAt, totalMinor, paid, endAt, session.id),
      c.env.DB.prepare(
        `INSERT INTO receipts
           (id, kind, number, seq_date, seq_no, session_id, subtotal_minor,
            item_discount_minor, order_discount_minor, tax_minor, total_minor,
            paid_minor, refund_minor, currency, payload_json, issued_by, issued_at,
            loyalty_customer_id, loyalty_discount_minor, loyalty_reward_used)
         VALUES (?, 'session', ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        receiptId,
        seq.number,
        seq.seqDate,
        seq.seqNo,
        session.id,
        quote.itemsMinor,
        quote.discountMinor,
        quote.taxMinor,
        totalMinor,
        paid,
        refundMinor,
        settings.currency,
        JSON.stringify(payload),
        staff.id,
        endAt,
        ticket?.customerId ?? null,
        loyaltyDiscount,
        ticket?.rewardUsed ?? 0,
      ),
    ]
    for (const device of quote.devices)
      statements.push(
        c.env.DB.prepare(
          `UPDATE session_devices SET minutes_billed = ?, amount_minor = ?,
             released_at = ? WHERE id = ?`,
        ).bind(device.minutes, device.amountMinor, endAt, device.id),
      )
    // The reward moves with the receipt: same batch, after it is inserted.
    if (ticket)
      statements.push(
        ...loyaltyStatements(c.env.DB, ticket, receiptId, endAt, { sessionId: session.id }),
      )
    // The visit's stamp lands with the receipt too, so the card and the money
    // commit together and a retried close cannot add a second stamp.
    if (ticket && stamp)
      statements.push(
        ...stampStatements(c.env.DB, {
          customerId: ticket.customerId,
          plan: stamp.plan,
          sessionId: session.id,
          goal: stamp.goal,
          at: endAt,
          note: `Stamp from session ${session.table_name ?? 'walk-in'}`,
        }),
      )
    if (finalPayment)
      statements.push(
        c.env.DB.prepare(
          `INSERT INTO payments
             (id, session_id, amount_minor, direction, kind, method, reference, taken_by,
              approved_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          finalPayment.id,
          session.id,
          finalPayment.amountMinor,
          finalPayment.direction,
          finalPayment.kind,
          finalPayment.method,
          finalPayment.reference,
          staff.id,
          approval.approvedBy,
          endAt,
        ),
      )

    try {
      await c.env.DB.batch(statements)
    } catch (error) {
      console.error('close failed', error)
      return fail(c, 409, 'close', 'Could not close the session. Please retry.')
    }

    await audit(c, 'session.close', 'play_sessions', session.id, null, {
      mode,
      minutes: mode === 'manual' ? minutes : quote.billedMinutes,
      timeMinor: quote.timeMinor,
      itemsMinor: quote.itemsMinor,
      totalMinor,
      paidMinor: paid,
      balanceMinor: balance,
      refundMinor,
      approvedBy: approval.approvedBy,
      receiptId,
      loyalty: ticket
        ? {
            cardCode: ticket.cardCode,
            rewardUsed: ticket.rewardUsed,
            discountMinor: ticket.discountMinor,
            stamps: ticket.stamps,
            rewardsAfter: ticket.rewardsAfter,
            stamp: stamp
              ? {
                  stamps: stamp.plan.stampsAfter,
                  rewardsAfter: stamp.plan.rewardsAfter,
                  completed: stamp.plan.completed,
                }
              : null,
          }
        : null,
    })
    return c.json({
      receiptId,
      receiptNumber: seq.number,
      totals: { totalMinor, paidMinor: paid, balanceMinor: balance },
    })
  })

  // Receipts desk: filter by business date, receipt number, table or exact total.
  app.get('/api/receipts', async (c) => {
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const date = c.req.query('date') ?? ''
    const number = (c.req.query('number') ?? '').trim()
    const table = (c.req.query('table') ?? '').trim()
    const amount = c.req.query('amount') ?? ''

    const where: string[] = []
    const binds: unknown[] = []
    if (date) {
      if (!isDate(date)) return fail(c, 400, 'date', 'Use a YYYY-MM-DD date.')
      where.push('r.seq_date = ?')
      binds.push(date)
    }
    if (number) {
      where.push('UPPER(r.number) LIKE ?')
      binds.push(`%${number.toUpperCase()}%`)
    }
    if (table) {
      where.push('(ct.name LIKE ? OR ps.table_id = ? OR o.table_id = ?)')
      binds.push(`%${table}%`, table, table)
    }
    if (amount) {
      const value = Number(amount)
      if (!Number.isInteger(value) || value < 0)
        return fail(c, 400, 'amount', 'Enter the total as an integer minor amount.')
      where.push('r.total_minor = ?')
      binds.push(value)
    }

    const rows = await c.env.DB.prepare(
      `SELECT r.id, r.number, r.kind, r.issued_at, r.seq_date, r.total_minor,
              r.paid_minor, r.refund_minor, r.currency, r.reprint_count,
              r.last_reprint_at, r.voided_at,
              ct.name AS table_name, s.full_name AS issued_by_name, o.kind AS order_kind,
              (SELECT GROUP_CONCAT(d.label, ' + ')
                 FROM session_devices sd JOIN devices d ON d.id = sd.device_id
                WHERE sd.session_id = ps.id) AS device_names
         FROM receipts r
         LEFT JOIN play_sessions ps ON ps.id = r.session_id
         LEFT JOIN orders o ON o.id = r.order_id
         LEFT JOIN cafe_tables ct ON ct.id = COALESCE(ps.table_id, o.table_id)
         JOIN staff s ON s.id = r.issued_by
         ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY r.issued_at DESC, r.seq_no DESC
        LIMIT 100`,
    )
      .bind(...binds)
      .all<{
        id: string
        number: string
        kind: string
        issued_at: string
        seq_date: string
        total_minor: number
        paid_minor: number
        refund_minor: number
        currency: string
        reprint_count: number
        last_reprint_at: string | null
        voided_at: string | null
        table_name: string | null
        device_names: string | null
        issued_by_name: string
        order_kind: string | null
      }>()

    return c.json({
      receipts: (rows.results ?? []).map((row) => ({
        id: row.id,
        number: row.number,
        kind: row.kind,
        issuedAt: row.issued_at,
        date: row.seq_date,
        tableName: row.table_name ?? row.device_names,
        orderKind: row.order_kind,
        totalMinor: row.total_minor,
        paidMinor: row.paid_minor,
        refundMinor: row.refund_minor,
        currency: row.currency,
        issuedBy: row.issued_by_name,
        reprintCount: Number(row.reprint_count ?? 0),
        lastReprintAt: row.last_reprint_at,
        voidedAt: row.voided_at,
      })),
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
      today: localDate(settings),
    })
  })

  // A reprint is a copy: it bumps reprint_count and records who did it.
  app.post('/api/receipts/:id/reprint', async (c) => {
    const id = c.req.param('id')
    const row = await c.env.DB.prepare(
      'SELECT id, number, reprint_count, voided_at FROM receipts WHERE id = ?',
    )
      .bind(id)
      .first<{ id: string; number: string; reprint_count: number; voided_at: string | null }>()
    if (!row) return fail(c, 404, 'receipt', 'Receipt not found.')
    if (row.voided_at) return fail(c, 409, 'receipt_void', 'This receipt is void; it cannot be reprinted.')
    const now = nowIso()
    await c.env.DB.prepare(
      'UPDATE receipts SET reprint_count = reprint_count + 1, last_reprint_at = ? WHERE id = ?',
    )
      .bind(now, id)
      .run()
    const reprintCount = Number(row.reprint_count ?? 0) + 1
    await audit(c, 'receipt.reprint', 'receipts', id, { reprintCount: row.reprint_count }, {
      reprintCount,
    })
    return c.json({ reprintCount, reprintedAt: now })
  })

  app.get('/api/receipts/:id', async (c) => {
    const row = await c.env.DB.prepare(
      `SELECT id, number, issued_at, payload_json, reprint_count, voided_at
         FROM receipts WHERE id = ?`,
    )
      .bind(c.req.param('id'))
      .first<{
        id: string
        number: string
        issued_at: string
        payload_json: string
        reprint_count: number
        voided_at: string | null
      }>()
    if (!row) return fail(c, 404, 'receipt', 'Receipt not found.')
    let payload: unknown = null
    try {
      payload = JSON.parse(row.payload_json)
    } catch {
      payload = null
    }
    return c.json({
      receipt: {
        id: row.id,
        number: row.number,
        issuedAt: row.issued_at,
        voidedAt: row.voided_at,
        reprintCount: row.reprint_count,
        payload,
      },
    })
  })
}
