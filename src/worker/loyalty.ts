// Loyalty cards hold points: every honored visit — a booking that is seated or
// completed, or a walk-in session when it closes — adds ten points plus one for
// every started hour after the first, the card fills at the owner's goal, and
// the customer then holds one reward that a later session close or order settle
// turns into a discount. The card row is the balance staff read; the ledger is
// append-only and explains every award, every filled card and every reward
// spent, so a card can always be reconstructed.
import type { Hono } from 'hono'
import { canManage, fail, nowIso, audit, type AppContext } from './context'
import { getSettings, type SettingsRow } from './db'
import { nameKey } from '../shared/names'
import { POINTS_PER_EXTRA_HOUR, POINTS_PER_SESSION, sessionPoints } from '../shared/points'

export type StampTrigger = 'honored' | 'created'
export type RewardKind = 'percent' | 'fixed'

export type LoyaltyProgram = {
  enabled: boolean
  /** Points a card holds before it is full. */
  stampGoal: number
  /** Points every visit is worth, before the extra-hour bonus. */
  pointsPerSession: number
  /** Points each started hour after the first adds. */
  pointsPerExtraHour: number
  /** Whether a booking stamps when it is honored or as soon as it is taken. */
  stampTrigger: StampTrigger
  rewardKind: RewardKind
  /** Reward as basis points of the ticket, when rewardKind is 'percent'. */
  rewardBp: number
  /** Reward as a fixed discount, when rewardKind is 'fixed'. */
  rewardMinor: number
}

export const loyaltyProgram = (settings: SettingsRow): LoyaltyProgram => ({
  enabled: Boolean(settings.loyalty_enabled),
  stampGoal: Math.max(1, Number(settings.loyalty_stamp_goal ?? 80)),
  pointsPerSession: POINTS_PER_SESSION,
  pointsPerExtraHour: POINTS_PER_EXTRA_HOUR,
  stampTrigger: settings.loyalty_stamp_trigger === 'created' ? 'created' : 'honored',
  rewardKind: settings.loyalty_reward_kind === 'fixed' ? 'fixed' : 'percent',
  rewardBp: Number(settings.loyalty_reward_bp ?? 0),
  rewardMinor: Number(settings.loyalty_reward_minor ?? 0),
})

export type LoyaltyCustomerRow = {
  id: string
  card_code: string
  name: string
  phone: string | null
  notes: string | null
  stamps: number
  rewards: number
  lifetime_stamps: number
  lifetime_spend_minor: number
  last_visit_at: string | null
  status: 'active' | 'blocked'
  created_at: string
}

export const customerView = (row: LoyaltyCustomerRow) => ({
  id: row.id,
  cardCode: row.card_code,
  name: row.name,
  phone: row.phone,
  notes: row.notes,
  stamps: Number(row.stamps ?? 0),
  rewards: Number(row.rewards ?? 0),
  lifetimeStamps: Number(row.lifetime_stamps ?? 0),
  lifetimeSpendMinor: Number(row.lifetime_spend_minor ?? 0),
  lastVisitAt: row.last_visit_at,
  status: row.status,
  createdAt: row.created_at,
})

const CARD_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

/** A short card code staff can read out: LY-XXXX-XXXX. */
export function newCardCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  const chars = Array.from(bytes, (byte) => CARD_ALPHABET[byte % CARD_ALPHABET.length])
  return `LY-${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`
}

export const normalizeCard = (value: unknown): string =>
  typeof value === 'string' ? value.trim().toUpperCase() : ''

/**
 * Every card that carries this name, however it is typed. The door retypes
 * names rather than card codes, so a returning customer is recognised by name.
 * Names that fold to the same key (an alef with or without hamza, a yaa or an
 * alef maqsura, a taa marbuta or a haa, tatweel, diacritics, extra spaces) are
 * one name. At most two rows come back: two cards under one name are
 * deliberately ambiguous, and a third would tell us nothing more.
 */
export async function cardsByName(
  db: D1Database,
  name: string,
): Promise<LoyaltyCustomerRow[]> {
  const key = nameKey(name)
  if (key.length < 2) return []
  const rows = await db
    .prepare(
      `SELECT * FROM loyalty_customers
        WHERE name_key = ?
        ORDER BY created_at
        LIMIT 2`,
    )
    .bind(key)
    .all<LoyaltyCustomerRow>()
  return rows.results ?? []
}

/** The one active card that carries this name, or nothing when it is ambiguous. */
export async function customerByName(
  db: D1Database,
  name: string,
): Promise<LoyaltyCustomerRow | null> {
  const matches = await cardsByName(db, name)
  return matches.length === 1 && matches[0]!.status === 'active' ? matches[0]! : null
}

export type CardEnrolment = {
  /** The card the name belongs to; null when the name is ambiguous or unusable. */
  card: LoyaltyCustomerRow | null
  /** True when this call issued the card. */
  created: boolean
}

/**
 * The card a name typed at the desk belongs to, issued on the spot when the
 * programme has never seen the name. The code is generated, so nobody types or
 * remembers one. A name that already has two cards is left alone rather than
 * given a third, and a blocked card is never quietly replaced by a new one.
 */
export async function findOrCreateCard(
  db: D1Database,
  input: { name: string; phone?: string | null; createdBy?: string | null },
): Promise<CardEnrolment> {
  const name = input.name.trim().slice(0, 60)
  const key = nameKey(name)
  if (key.length < 2) return { card: null, created: false }
  const known = await cardsByName(db, name)
  if (known.length)
    return {
      card: known.length === 1 && known[0]!.status === 'active' ? known[0]! : null,
      created: false,
    }

  const id = crypto.randomUUID()
  const now = nowIso()
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await db
        .prepare(
          `INSERT INTO loyalty_customers
             (id, card_code, name, name_key, phone, notes, stamps, rewards,
              lifetime_stamps, lifetime_spend_minor, status, created_by,
              created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, NULL, 0, 0, 0, 0, 'active', ?, ?, ?)`,
        )
        .bind(id, newCardCode(), name, key, input.phone ?? null, input.createdBy ?? null, now, now)
        .run()
    } catch {
      // A short code can collide; draw another one.
      continue
    }
    // Two desks can enrol the same name at the same moment. One card is the
    // rule, so the loser withdraws the card it just wrote and links nothing.
    const after = await cardsByName(db, name)
    if (after.length === 1 && after[0]!.id === id) return { card: after[0]!, created: true }
    await db.prepare('DELETE FROM loyalty_customers WHERE id = ?').bind(id).run()
    return { card: null, created: false }
  }
  return { card: null, created: false }
}

export const loadCustomerByCode = (db: D1Database, code: string) =>
  db
    .prepare('SELECT * FROM loyalty_customers WHERE UPPER(card_code) = ?')
    .bind(normalizeCard(code))
    .first<LoyaltyCustomerRow>()

/** The discount one reward is worth on a ticket of that amount. */
export function rewardDiscount(program: LoyaltyProgram, eligibleMinor: number): number {
  const eligible = Math.max(0, Math.floor(eligibleMinor))
  if (eligible === 0) return 0
  const raw =
    program.rewardKind === 'fixed'
      ? Math.max(0, Math.floor(program.rewardMinor))
      : Math.max(0, Math.floor((eligible * Math.max(0, program.rewardBp)) / 10_000))
  return Math.min(raw, eligible)
}

export type RewardPlan = {
  stamps: number
  goal: number
  rewards: number
  /** True when this card can take the reward off this ticket. */
  available: boolean
  discountMinor: number
  reason: 'no_reward' | 'small_ticket' | null
}

export function planReward(
  program: LoyaltyProgram,
  card: { stamps: number; rewards: number },
  eligibleMinor: number,
): RewardPlan {
  const stamps = Math.max(0, Math.floor(card.stamps))
  const rewards = Math.max(0, Math.floor(card.rewards))
  const discount = rewardDiscount(program, eligibleMinor)
  const base = { stamps, goal: program.stampGoal, rewards, discountMinor: 0, available: false }
  if (rewards <= 0) return { ...base, reason: 'no_reward' }
  if (discount <= 0) return { ...base, reason: 'small_ticket' }
  return { ...base, discountMinor: discount, available: true, reason: null }
}

/** One visit's points, and the reward they complete. */
export type PointsPlan = {
  pointsAwarded: number
  stampsBefore: number
  rewardsBefore: number
  stampsAfter: number
  rewardsAfter: number
  completed: boolean
}

/**
 * The points one visit adds and the reward it completes. What is left over after
 * a filled card stays on the card, so a long session never loses a point, and a
 * very long one can complete more than one reward.
 */
export function planPoints(
  program: LoyaltyProgram,
  minutes: number,
  stamps: number,
  rewards: number,
): PointsPlan {
  const goal = Math.max(1, program.stampGoal)
  const stampsBefore = Math.max(0, Math.floor(stamps))
  const rewardsBefore = Math.max(0, Math.floor(rewards))
  const pointsAwarded = sessionPoints(minutes)
  let balance = stampsBefore + pointsAwarded
  let rewardsAfter = rewardsBefore
  let completed = false
  while (balance >= goal) {
    balance -= goal
    rewardsAfter += 1
    completed = true
  }
  return {
    pointsAwarded,
    stampsBefore,
    rewardsBefore,
    stampsAfter: balance,
    rewardsAfter,
    completed,
  }
}

export type LoyaltyTicket = {
  customerId: string
  cardCode: string
  customerName: string
  /** 1 when this ticket spends a reward, 0 when it only carries the card. */
  rewardUsed: number
  discountMinor: number
  stamps: number
  goal: number
  rewardsAfter: number
  spendMinor: number
}

export type LoyaltyResult =
  | { ok: true; ticket: LoyaltyTicket | null }
  | { ok: false; error: { code: string; message: string } }

/**
 * Read the card before the receipt is written: a refused card leaves the sale
 * untouched, and a card with no reward simply takes nothing off.
 */
export async function applyReward(
  db: D1Database,
  settings: SettingsRow,
  input: { code?: unknown; eligibleMinor: number; useReward?: boolean },
): Promise<LoyaltyResult> {
  const code = normalizeCard(input.code)
  if (!code) return { ok: true, ticket: null }
  const program = loyaltyProgram(settings)
  if (!program.enabled)
    return {
      ok: false,
      error: { code: 'loyalty_disabled', message: 'The loyalty program is not enabled.' },
    }

  const customer = await loadCustomerByCode(db, code)
  if (!customer)
    return {
      ok: false,
      error: { code: 'loyalty_card', message: 'No loyalty card matches that code.' },
    }
  if (customer.status !== 'active')
    return {
      ok: false,
      error: { code: 'loyalty_blocked', message: 'This loyalty card is blocked.' },
    }

  const plan = planReward(
    program,
    { stamps: Number(customer.stamps ?? 0), rewards: Number(customer.rewards ?? 0) },
    input.eligibleMinor,
  )
  // A card with nothing to spend — no reward yet, a reward the cashier chose to
  // keep, or a ticket too small for it — still rides the ticket: it takes
  // nothing off, but what the customer pays lands on the card's total.
  const redeemed = input.useReward !== false && plan.available
  const discountMinor = redeemed ? plan.discountMinor : 0

  return {
    ok: true,
    ticket: {
      customerId: customer.id,
      cardCode: customer.card_code,
      customerName: customer.name,
      rewardUsed: redeemed ? 1 : 0,
      discountMinor,
      stamps: plan.stamps,
      goal: plan.goal,
      rewardsAfter: redeemed ? plan.rewards - 1 : plan.rewards,
      spendMinor: Math.max(0, Math.floor(input.eligibleMinor) - discountMinor),
    },
  }
}

/**
 * What one card-bearing ticket changes on the card. The redeem row exists only
 * when a reward was actually spent; the spend total and the visit move for
 * every card-bearing receipt, so "total spent" means what the customer paid
 * with that card rather than only the tickets that used a reward. The caller
 * appends these after the receipt insert, inside the same batch, so the card
 * and the receipt commit together. Rewards move by a delta rather than by an
 * absolute figure, so a close that both spends a reward and earns a stamp can
 * apply the two updates in either order.
 */
export function loyaltyStatements(
  db: D1Database,
  ticket: LoyaltyTicket,
  receiptId: string,
  at: string,
  refs: { sessionId?: string | null; orderId?: string | null } = {},
): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = []
  if (ticket.rewardUsed === 1)
    statements.push(
      db
        .prepare(
          `INSERT INTO loyalty_ledger
             (id, customer_id, kind, stamps_after, rewards_after, value_minor,
              session_id, order_id, receipt_id, note, actor_id, created_at)
           VALUES (?, ?, 'redeem', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          ticket.customerId,
          ticket.stamps,
          ticket.rewardsAfter,
          ticket.discountMinor,
          refs.sessionId ?? null,
          refs.orderId ?? null,
          receiptId,
          `Used a card reward on receipt ${receiptId}`,
          null,
          at,
        ),
    )
  statements.push(
    db
      .prepare(
        `UPDATE loyalty_customers
            SET rewards = rewards - ?, lifetime_spend_minor = lifetime_spend_minor + ?,
                last_visit_at = ?, updated_at = ?
          WHERE id = ?`,
      )
      .bind(ticket.rewardUsed, ticket.spendMinor, at, at, ticket.customerId),
  )
  return statements
}

/**
 * One visit's points, the reward they complete, and the card totals. Appended to
 * the batch that changes the booking or closes the session, so a visit never
 * gains a stamp its change did not commit; the partial unique indexes reject a
 * second stamp for the same booking or the same session. The reward total moves
 * by a delta, so this composes with a reward spent on the same ticket.
 */
export function stampStatements(
  db: D1Database,
  input: {
    customerId: string
    plan: PointsPlan
    bookingId?: string | null
    sessionId?: string | null
    goal: number
    at: string
    note?: string | null
  },
): D1PreparedStatement[] {
  const insert = db.prepare(
    `INSERT INTO loyalty_ledger
       (id, customer_id, kind, stamps_after, rewards_after, value_minor,
        booking_id, session_id, note, actor_id, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
  )
  const statements = [
    insert.bind(
      crypto.randomUUID(),
      input.customerId,
      'stamp',
      input.plan.stampsAfter,
      input.plan.rewardsAfter,
      input.bookingId ?? null,
      input.sessionId ?? null,
      input.note ?? 'Visit points',
      null,
      input.at,
    ),
  ]
  if (input.plan.completed)
    statements.push(
      insert.bind(
        crypto.randomUUID(),
        input.customerId,
        'reward',
        0,
        input.plan.rewardsAfter,
        null,
        null,
        `Card filled at ${input.goal} stamps`,
        null,
        input.at,
      ),
    )
  statements.push(
    db
      .prepare(
        `UPDATE loyalty_customers
            SET stamps = ?, rewards = rewards + ?,
                lifetime_stamps = lifetime_stamps + ?,
                last_visit_at = ?, updated_at = ?
          WHERE id = ?`,
      )
      .bind(
        input.plan.stampsAfter,
        input.plan.completed ? 1 : 0,
        input.plan.pointsAwarded,
        input.at,
        input.at,
        input.customerId,
      ),
  )
  return statements
}

const MAX_MINOR = 100_000_000
const trim = (value: unknown, max: number) =>
  typeof value === 'string' ? value.trim().slice(0, max) : ''

const phoneKey = (value: string) => value.replace(/[^\d+]/g, '')

export function registerLoyalty(app: Hono<AppContext>) {
  app.get('/api/loyalty/status', async (c) => {
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    return c.json({ program: loyaltyProgram(settings) })
  })

  // The card desk: search by name, phone or card code. Every signed-in role may
  // look a customer up; only an admin changes the card itself.
  app.get('/api/loyalty', async (c) => {
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const query = (c.req.query('q') ?? '').trim()
    const like = `%${query.replace(/[%_]/g, '')}%`
    // A name typed with another alef, yaa or taa marbuta still finds the card:
    // the folded key is searched too, so the desk reuses the one card instead
    // of issuing a second one under the same name.
    const nameLike = `%${nameKey(query).replace(/[%_]/g, '')}%`
    const rows = await c.env.DB.prepare(
      `SELECT * FROM loyalty_customers
        WHERE ? = '' OR name LIKE ? OR phone LIKE ? OR card_code LIKE ?
           OR name_key LIKE ?
        ORDER BY stamps DESC, lifetime_stamps DESC,
                 last_visit_at DESC NULLS LAST, created_at DESC
        LIMIT 60`,
    )
      .bind(query, like, like, like, nameLike)
      .all<LoyaltyCustomerRow>()
    const totals = await c.env.DB.prepare(
      `SELECT COUNT(*) AS cards,
              COALESCE(SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END), 0) AS active,
              COALESCE(SUM(stamps), 0) AS stamps,
              COALESCE(SUM(rewards), 0) AS rewards
         FROM loyalty_customers`,
    ).first<{ cards: number; active: number; stamps: number; rewards: number }>()

    return c.json({
      program: loyaltyProgram(settings),
      customers: (rows.results ?? []).map(customerView),
      counts: {
        cards: Number(totals?.cards ?? 0),
        active: Number(totals?.active ?? 0),
        stampsCurrent: Number(totals?.stamps ?? 0),
        rewardsOutstanding: Number(totals?.rewards ?? 0),
      },
      canAdjust: canManage(c.get('staff')),
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
    })
  })

  app.get('/api/loyalty/customers/:id', async (c) => {
    const row = await c.env.DB.prepare('SELECT * FROM loyalty_customers WHERE id = ?')
      .bind(c.req.param('id'))
      .first<LoyaltyCustomerRow>()
    if (!row) return fail(c, 404, 'loyalty_card', 'Loyalty card not found.')
    const ledger = await c.env.DB.prepare(
      `SELECT l.id, l.kind, l.stamps_after, l.rewards_after, l.value_minor, l.note,
              l.created_at, l.receipt_id, l.session_id, l.order_id, l.booking_id,
              b.code AS booking_code, r.number AS receipt_number,
              s.full_name AS actor_name
         FROM loyalty_ledger l
         LEFT JOIN staff s ON s.id = l.actor_id
         LEFT JOIN receipts r ON r.id = l.receipt_id
         LEFT JOIN bookings b ON b.id = l.booking_id
        WHERE l.customer_id = ?
        ORDER BY l.created_at DESC
        LIMIT 80`,
    )
      .bind(row.id)
      .all<{
        id: string
        kind: 'stamp' | 'reward' | 'redeem' | 'adjust'
        stamps_after: number
        rewards_after: number
        value_minor: number
        note: string | null
        created_at: string
        receipt_id: string | null
        session_id: string | null
        order_id: string | null
        booking_id: string | null
        booking_code: string | null
        receipt_number: string | null
        actor_name: string | null
      }>()
    const settings = await getSettings(c.env.DB)
    return c.json({
      customer: customerView(row),
      program: settings ? loyaltyProgram(settings) : null,
      ledger: (ledger.results ?? []).map((entry) => ({
        id: entry.id,
        kind: entry.kind,
        stampsAfter: Number(entry.stamps_after),
        rewardsAfter: Number(entry.rewards_after),
        valueMinor: Number(entry.value_minor),
        note: entry.note,
        createdAt: entry.created_at,
        receiptId: entry.receipt_id,
        receiptNumber: entry.receipt_number,
        sessionId: entry.session_id,
        orderId: entry.order_id,
        bookingId: entry.booking_id,
        bookingCode: entry.booking_code,
        actorName: entry.actor_name,
      })),
      canAdjust: canManage(c.get('staff')),
      currency: settings
        ? { symbol: settings.currency_symbol, decimals: settings.currency_decimals }
        : { symbol: '', decimals: 0 },
    })
  })

  // Issuing a card by hand is the exception, for the owner and admins. Every
  // employee still gets one automatically by naming the customer at the desk.
  app.post('/api/loyalty/customers', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can issue a loyalty card.')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    if (!settings.loyalty_enabled)
      return fail(c, 409, 'loyalty_disabled', 'Enable the loyalty program first.')
    const body = await c.req.json().catch(() => null)
    const name = trim(body?.name, 60)
    const phone = phoneKey(trim(body?.phone, 24)) || null
    const notes = trim(body?.notes, 200) || null
    if (name.length < 2) return fail(c, 400, 'name', 'Enter the customer name.')
    if (phone && (phone.length < 6 || phone.length > 20))
      return fail(c, 400, 'phone', 'Enter a valid phone number.')
    if (phone) {
      const existing = await c.env.DB.prepare(
        'SELECT id, card_code FROM loyalty_customers WHERE phone = ?',
      )
        .bind(phone)
        .first<{ id: string; card_code: string }>()
      if (existing)
        return fail(
          c,
          409,
          'phone_taken',
          `That phone already has card ${existing.card_code}.`,
        )
    }

    // A short random code can collide; retry a few times before giving up.
    let cardCode = newCardCode()
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const clash = await c.env.DB.prepare(
        'SELECT 1 AS n FROM loyalty_customers WHERE card_code = ?',
      )
        .bind(cardCode)
        .first<{ n: number }>()
      if (!clash) break
      cardCode = newCardCode()
    }

    const id = crypto.randomUUID()
    const now = nowIso()
    try {
      await c.env.DB.prepare(
        `INSERT INTO loyalty_customers
           (id, card_code, name, name_key, phone, notes, stamps, rewards, lifetime_stamps,
            lifetime_spend_minor, status, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 'active', ?, ?, ?)`,
      )
        .bind(id, cardCode, name, nameKey(name), phone, notes, c.get('staff').id, now, now)
        .run()
    } catch {
      return fail(c, 409, 'card_taken', 'Could not issue a unique card code; try again.')
    }
    await audit(c, 'loyalty.card_new', 'loyalty_customers', id, null, {
      cardCode,
      name,
      phone,
    })
    const row = await c.env.DB.prepare('SELECT * FROM loyalty_customers WHERE id = ?')
      .bind(id)
      .first<LoyaltyCustomerRow>()
    return c.json({ customer: row ? customerView(row) : null }, 201)
  })

  app.patch('/api/loyalty/customers/:id', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can edit a loyalty card.')
    const id = c.req.param('id')
    const before = await c.env.DB.prepare('SELECT * FROM loyalty_customers WHERE id = ?')
      .bind(id)
      .first<LoyaltyCustomerRow>()
    if (!before) return fail(c, 404, 'loyalty_card', 'Loyalty card not found.')
    const body = await c.req.json().catch(() => null)
    const name = body?.name === undefined ? before.name : trim(body.name, 60)
    const phone =
      body?.phone === undefined
        ? before.phone
        : phoneKey(trim(body.phone, 24)) || null
    const notes = body?.notes === undefined ? before.notes : trim(body.notes, 200) || null
    const status =
      body?.status === undefined
        ? before.status
        : body.status === 'blocked'
          ? 'blocked'
          : 'active'
    if (name.length < 2) return fail(c, 400, 'name', 'Enter the customer name.')
    if (phone && (phone.length < 6 || phone.length > 20))
      return fail(c, 400, 'phone', 'Enter a valid phone number.')
    if (phone) {
      const clash = await c.env.DB.prepare(
        'SELECT id FROM loyalty_customers WHERE phone = ? AND id <> ?',
      )
        .bind(phone, id)
        .first<{ id: string }>()
      if (clash) return fail(c, 409, 'phone_taken', 'Another card already uses that phone.')
    }
    const now = nowIso()
    await c.env.DB.prepare(
      `UPDATE loyalty_customers SET name = ?, name_key = ?, phone = ?, notes = ?, status = ?, updated_at = ?
        WHERE id = ?`,
    )
      .bind(name, nameKey(name), phone, notes, status, now, id)
      .run()
    await audit(c, 'loyalty.card_update', 'loyalty_customers', id, customerView(before), {
      name,
      phone,
      notes,
      status,
    })
    const row = await c.env.DB.prepare('SELECT * FROM loyalty_customers WHERE id = ?')
      .bind(id)
      .first<LoyaltyCustomerRow>()
    return c.json({ customer: row ? customerView(row) : null })
  })

  // A manual correction is always explained: the note is required and lands in
  // the ledger beside the stamps or rewards it changes.
  app.post('/api/loyalty/customers/:id/adjust', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can adjust a loyalty card.')
    const id = c.req.param('id')
    const customer = await c.env.DB.prepare('SELECT * FROM loyalty_customers WHERE id = ?')
      .bind(id)
      .first<LoyaltyCustomerRow>()
    if (!customer) return fail(c, 404, 'loyalty_card', 'Loyalty card not found.')
    const body = await c.req.json().catch(() => null)
    const stamps = Number(body?.stamps ?? 0)
    const rewards = Number(body?.rewards ?? 0)
    const note = trim(body?.note, 160)
    if (
      !Number.isInteger(stamps) ||
      !Number.isInteger(rewards) ||
      (stamps === 0 && rewards === 0) ||
      Math.abs(stamps) > 1000 ||
      Math.abs(rewards) > 100
    )
      return fail(
        c,
        400,
        'loyalty_stamps',
        'Enter a whole, non-zero change of stamps or rewards.',
      )
    if (note.length < 3)
      return fail(c, 400, 'loyalty_note', 'Write why the card changed.')

    const stampsAfter = Number(customer.stamps ?? 0) + stamps
    const rewardsAfter = Number(customer.rewards ?? 0) + rewards
    if (stampsAfter < 0 || rewardsAfter < 0)
      return fail(c, 409, 'loyalty_balance', 'The card does not hold that much.')
    const now = nowIso()
    const ledgerId = crypto.randomUUID()
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO loyalty_ledger
           (id, customer_id, kind, stamps_after, rewards_after, value_minor,
            note, actor_id, created_at)
         VALUES (?, ?, 'adjust', ?, ?, 0, ?, ?, ?)`,
      ).bind(
        ledgerId,
        id,
        stampsAfter,
        rewardsAfter,
        note,
        c.get('staff').id,
        now,
      ),
      c.env.DB.prepare(
        `UPDATE loyalty_customers
            SET stamps = ?, rewards = ?,
                lifetime_stamps = lifetime_stamps + ?,
                updated_at = ?
          WHERE id = ?`,
      ).bind(stampsAfter, rewardsAfter, stamps > 0 ? stamps : 0, now, id),
    ])
    await audit(
      c,
      'loyalty.adjust',
      'loyalty_customers',
      id,
      { stamps: Number(customer.stamps ?? 0), rewards: Number(customer.rewards ?? 0) },
      { stamps: stampsAfter, rewards: rewardsAfter, stamped: stamps, rewarded: rewards, note, ledgerId },
    )
    return c.json({ stamps: stampsAfter, rewards: rewardsAfter })
  })

  // Live preview for the payment dialogs: what this card can take off this
  // ticket right now, and how far the card has come.
  app.post('/api/loyalty/quote', async (c) => {
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const program = loyaltyProgram(settings)
    const body = await c.req.json().catch(() => null)
    const code = normalizeCard(body?.code)
    const eligibleMinor = Number(body?.eligibleMinor)
    if (!code) return fail(c, 400, 'loyalty_card', 'Enter the card code.')
    if (!Number.isInteger(eligibleMinor) || eligibleMinor < 0 || eligibleMinor > MAX_MINOR)
      return fail(c, 400, 'amount', 'Enter a valid ticket amount.')
    const customer = await loadCustomerByCode(c.env.DB, code)
    if (!customer)
      return fail(c, 404, 'loyalty_card', 'No loyalty card matches that code.')
    if (customer.status !== 'active')
      return fail(c, 409, 'loyalty_blocked', 'This loyalty card is blocked.')
    if (!program.enabled)
      return fail(c, 409, 'loyalty_disabled', 'The loyalty program is not enabled.')

    const reward = planReward(
      program,
      { stamps: Number(customer.stamps ?? 0), rewards: Number(customer.rewards ?? 0) },
      eligibleMinor,
    )
    return c.json({
      customer: { cardCode: customer.card_code, name: customer.name },
      reward: {
        stamps: reward.stamps,
        goal: reward.goal,
        rewards: reward.rewards,
        discountMinor: reward.discountMinor,
        available: reward.available,
        reason: reward.reason,
      },
    })
  })

  // Only the owner sets the economics of the program.
  app.patch('/api/loyalty/settings', async (c) => {
    if (c.get('staff').role !== 'superadmin')
      return fail(c, 403, 'role', 'Only the owner can change the loyalty program.')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const body = await c.req.json().catch(() => null)
    const enabled =
      body?.enabled === undefined ? Boolean(settings.loyalty_enabled) : Boolean(body.enabled)
    const stampGoal = Number(body?.stampGoal ?? settings.loyalty_stamp_goal)
    const stampTrigger = body?.stampTrigger ?? settings.loyalty_stamp_trigger
    const rewardKind = body?.rewardKind ?? settings.loyalty_reward_kind
    const rewardBp = Number(body?.rewardBp ?? settings.loyalty_reward_bp)
    const rewardMinor = Number(body?.rewardMinor ?? settings.loyalty_reward_minor)

    if (!Number.isInteger(stampGoal) || stampGoal < 1 || stampGoal > 1000)
      return fail(c, 400, 'loyalty_goal', 'Points per card must be 1 to 1000.')
    if (stampTrigger !== 'honored' && stampTrigger !== 'created')
      return fail(c, 400, 'loyalty_trigger', 'Pick when a booking stamps the card.')
    if (rewardKind !== 'percent' && rewardKind !== 'fixed')
      return fail(c, 400, 'loyalty_kind', 'Pick a percentage or a fixed reward.')
    if (!Number.isInteger(rewardBp) || rewardBp < 1 || rewardBp > 10_000)
      return fail(c, 400, 'loyalty_reward', 'The reward percentage must be 1% to 100%.')
    if (
      !Number.isInteger(rewardMinor) ||
      rewardMinor < 0 ||
      rewardMinor > MAX_MINOR ||
      (rewardKind === 'fixed' && rewardMinor < 1)
    )
      return fail(c, 400, 'loyalty_value', 'Enter the reward amount.')

    const before = loyaltyProgram(settings)
    const now = nowIso()
    await c.env.DB.prepare(
      `UPDATE settings SET
         loyalty_enabled = ?, loyalty_stamp_goal = ?, loyalty_stamp_trigger = ?,
         loyalty_reward_kind = ?, loyalty_reward_bp = ?, loyalty_reward_minor = ?,
         updated_by = ?, updated_at = ?
       WHERE id = 'default'`,
    )
      .bind(
        enabled ? 1 : 0,
        stampGoal,
        stampTrigger,
        rewardKind,
        rewardBp,
        rewardMinor,
        c.get('staff').id,
        now,
      )
      .run()
    const after = {
      enabled,
      stampGoal,
      pointsPerSession: POINTS_PER_SESSION,
      pointsPerExtraHour: POINTS_PER_EXTRA_HOUR,
      stampTrigger,
      rewardKind,
      rewardBp,
      rewardMinor,
    }
    await audit(c, 'loyalty.settings', 'settings', 'default', before, after)
    return c.json({ program: after })
  })
}
