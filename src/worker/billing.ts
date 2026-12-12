import type { SettingsRow } from './db'

export type BillingMode = 'elapsed' | 'manual'

export type DeviceCharge = {
  id: string
  label: string
  typeCode: string
  minutes: number
  rateMinor: number
  amountMinor: number
}

export type TableCharge = {
  label: string
  minutes: number
  rateMinor: number
  amountMinor: number
}

export type Quote = {
  devices: DeviceCharge[]
  table: TableCharge | null
  billedMinutes: number
  /** Whole minutes measured from the session start to the quote moment. */
  elapsedMinutes: number
  timeMinor: number
  itemsMinor: number
  discountMinor: number
  taxMinor: number
  totalMinor: number
  paidMinor: number
  balanceMinor: number
  maxMinutes: number
}

/**
 * Time charge per live device, computed on the server from the stored
 * session_devices rows and settings. Amounts are integer minor units.
 */
export async function quoteSession(
  db: D1Database,
  sessionId: string,
  settings: SettingsRow,
  mode: BillingMode,
  manualMinutes: number | undefined,
  endAt: string,
): Promise<Quote | null> {
  const session = await db
    .prepare(
      `SELECT ps.id, ps.started_at, ps.table_rate_minor, ps.items_amount_minor,
              ps.discount_minor, ps.tax_minor, ps.paid_minor, ps.time_amount_minor,
              ct.name AS table_name
         FROM play_sessions ps
         LEFT JOIN cafe_tables ct ON ct.id = ps.table_id
        WHERE ps.id = ?`,
    )
    .bind(sessionId)
    .first<{
      id: string
      started_at: string
      table_rate_minor: number
      table_name: string | null
      items_amount_minor: number
      discount_minor: number
      tax_minor: number
      paid_minor: number
      time_amount_minor: number
    }>()
  if (!session) return null

  const result = await db
    .prepare(
      `SELECT sd.id, sd.added_at, sd.hourly_rate_minor,
              d.label, t.code AS type_code, t.min_minutes
         FROM session_devices sd
         JOIN devices d ON d.id = sd.device_id
         JOIN device_types t ON t.id = d.device_type_id
        WHERE sd.session_id = ? AND sd.released_at IS NULL
        ORDER BY sd.added_at`,
    )
    .bind(sessionId)
    .all<{
      id: string
      added_at: string
      hourly_rate_minor: number
      label: string
      type_code: string
      min_minutes: number
    }>()

  const maxMinutes = settings.max_session_minutes
  const end = new Date(endAt).getTime()
  const rounding = settings.rounding_minutes
  const floorMinutes = settings.minimum_charge_minutes

  const liveDevices = result.results ?? []
  // A session with no live device has no time to enter by hand: the minutes the
  // server measures from the session start to this moment are the whole answer.
  const manualValue =
    mode === 'manual' && liveDevices.length > 0 && Number.isFinite(manualMinutes)
      ? Math.round(manualMinutes as number)
      : null

  const devices: DeviceCharge[] = liveDevices.map((row) => {
    const raw = Math.max(0, Math.floor((end - new Date(row.added_at).getTime()) / 60_000))
    let minutes =
      manualValue !== null
        ? manualValue
        : rounding > 1 && raw > 0
          ? Math.ceil(raw / rounding) * rounding
          : raw
    minutes = Math.max(minutes, floorMinutes, row.min_minutes)
    minutes = Math.min(minutes, maxMinutes)
    const amountMinor = Math.round((minutes * row.hourly_rate_minor) / 60)
    return {
      id: row.id,
      label: row.label,
      typeCode: row.type_code,
      minutes,
      rateMinor: row.hourly_rate_minor,
      amountMinor,
    }
  })

  // Tables hold order items only; table time is never sold. The stored column
  // remains for old rows, but a session never bills table time.
  const tableRateMinor = 0
  const rawTable = Math.max(0, Math.floor((end - new Date(session.started_at).getTime()) / 60_000))
  const elapsedMinutes = Math.min(rawTable, maxMinutes)
  let tableMinutes =
    manualValue !== null
      ? manualValue
      : rounding > 1 && rawTable > 0
        ? Math.ceil(rawTable / rounding) * rounding
        : rawTable
  tableMinutes = Math.min(Math.max(tableMinutes, floorMinutes), maxMinutes)
  const table: TableCharge | null =
    tableRateMinor > 0
      ? {
          label: session.table_name ?? 'طاولة',
          minutes: tableMinutes,
          rateMinor: tableRateMinor,
          amountMinor: Math.round((tableMinutes * tableRateMinor) / 60),
        }
      : null

  const devicesMinor = devices.reduce((total, device) => total + device.amountMinor, 0)
  const timeMinor = devicesMinor + (table?.amountMinor ?? 0)
  const billedMinutes = devices.reduce(
    (max, device) => Math.max(max, device.minutes),
    table ? table.minutes : 0,
  )
  const totalMinor =
    timeMinor + session.items_amount_minor - session.discount_minor + session.tax_minor
  return {
    devices,
    table,
    billedMinutes,
    elapsedMinutes,
    timeMinor,
    itemsMinor: session.items_amount_minor,
    discountMinor: session.discount_minor,
    taxMinor: session.tax_minor,
    totalMinor,
    paidMinor: session.paid_minor,
    balanceMinor: totalMinor - session.paid_minor,
    maxMinutes,
  }
}

/** Local calendar date in the business time zone, e.g. 2026-11-27. */
export function localDate(settings: SettingsRow, at: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: settings.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at)
}

/** Move a YYYY-MM-DD business date by whole days without leaving UTC. */
export function shiftDate(date: string, days: number): string {
  const at = new Date(`${date}T12:00:00Z`)
  at.setUTCDate(at.getUTCDate() + days)
  return at.toISOString().slice(0, 10)
}

export async function nextReceiptNumber(
  db: D1Database,
  settings: SettingsRow,
  at: Date = new Date(),
): Promise<{ number: string; seqDate: string; seqNo: number }> {
  const seqDate = localDate(settings, at)
  const row = await db
    .prepare('SELECT COALESCE(MAX(seq_no), 0) + 1 AS next FROM receipts WHERE seq_date = ?')
    .bind(seqDate)
    .first<{ next: number }>()
  const seqNo = Number(row?.next ?? 1)
  return {
    number: `${settings.receipt_number_prefix}-${seqDate.replaceAll('-', '')}-${String(seqNo).padStart(4, '0')}`,
    seqDate,
    seqNo,
  }
}

export const PAYMENT_METHODS = ['cash', 'card', 'ewallet', 'transfer', 'other'] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

export const isPaymentMethod = (value: unknown): value is PaymentMethod =>
  typeof value === 'string' && (PAYMENT_METHODS as readonly string[]).includes(value)
