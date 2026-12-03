// The loyalty card desk on Prisma Postgres, server side. The portal's worker
// serves the desk from D1 (workerd has no TCP sockets, so it cannot hold a
// Postgres connection); this module is the Node-side path onto the same cards,
// for scripts and jobs. One pool per process from DATABASE_URL, and every value
// travels as a query parameter, never spliced into the SQL.
import pg from 'pg'

export type LoyaltyCardRow = {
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
  created_by: string | null
  created_at: string
  updated_at: string
}

const poolKey = Symbol.for('respawn.loyaltyCards.pool')

/** The one pool this process shares, created on first use. */
export function loyaltyPool(): pg.Pool {
  const holder = globalThis as unknown as Record<symbol, pg.Pool | undefined>
  const existing = holder[poolKey]
  if (existing) return existing
  const connectionString = process.env.DATABASE_URL
  if (!connectionString)
    throw new Error('DATABASE_URL is not set; pass it with node --env-file=.env.')
  const created = new pg.Pool({ connectionString, max: 4 })
  holder[poolKey] = created
  return created
}

/** Closes the shared pool so a script can exit without waiting on idle clients. */
export function closeLoyaltyPool(): Promise<void> {
  const holder = globalThis as unknown as Record<symbol, pg.Pool | undefined>
  const current = holder[poolKey]
  if (!current) return Promise.resolve()
  delete holder[poolKey]
  return current.end()
}

const iso = (value: Date | string | null): string | null =>
  value === null ? null : value instanceof Date ? value.toISOString() : value

const cardRow = (row: LoyaltyCardRow): LoyaltyCardRow => ({
  ...row,
  stamps: Number(row.stamps),
  rewards: Number(row.rewards),
  lifetime_stamps: Number(row.lifetime_stamps),
  lifetime_spend_minor: Number(row.lifetime_spend_minor),
  last_visit_at: iso(row.last_visit_at),
  created_at: iso(row.created_at) as string,
  updated_at: iso(row.updated_at) as string,
})

/** The save path: one card row, code and name already validated by the caller. */
export async function insertLoyaltyCard(input: {
  id: string
  cardCode: string
  name: string
  phone?: string | null
  notes?: string | null
  createdBy?: string | null
}): Promise<LoyaltyCardRow> {
  const { rows } = await loyaltyPool().query<LoyaltyCardRow>(
    `insert into loyalty_cards (id, card_code, name, phone, notes, created_by)
     values ($1, $2, $3, $4, $5, $6)
     returning *`,
    [
      input.id,
      input.cardCode,
      input.name,
      input.phone ?? null,
      input.notes ?? null,
      input.createdBy ?? null,
    ],
  )
  return cardRow(rows[0])
}

/** The load path: the card desk list, newest visit first. */
export async function listLoyaltyCards(query = '', limit = 60): Promise<LoyaltyCardRow[]> {
  const term = `%${query.replace(/[%_]/g, '')}%`
  const { rows } = await loyaltyPool().query<LoyaltyCardRow>(
    `select * from loyalty_cards
      where $1 = '' or name ilike $2 or phone like $2 or card_code like $2
      order by last_visit_at desc nulls last, created_at desc
      limit $3`,
    [query, term, limit],
  )
  return rows.map(cardRow)
}

/** One card by its printed code, the lookup every stamp and reward starts from. */
export async function findLoyaltyCardByCode(code: string): Promise<LoyaltyCardRow | null> {
  const { rows } = await loyaltyPool().query<LoyaltyCardRow>(
    'select * from loyalty_cards where upper(card_code) = $1',
    [code.trim().toUpperCase()],
  )
  return rows[0] ? cardRow(rows[0]) : null
}
