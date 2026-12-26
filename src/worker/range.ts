// One date-range resolver shared by every finance endpoint, so the dashboard,
// P&L, analytics and exports all agree on what "this month" or a custom range
// means in the café's time zone.
import type { SettingsRow } from './db'
import { localDate, shiftDate } from './billing'
import { dayStart, isDate } from './bookings'

export const DAY_MS = 86_400_000

export type FinanceRange = {
  from: string
  to: string
  fromText: string
  toText: string
  days: number
  preset: string
  startIso: string
  endIso: string
  previous: {
    from: string
    to: string
    days: number
    startIso: string
    endIso: string
  }
}

export type RangeResult = { ok: true; range: FinanceRange } | { ok: false; message: string }

function spanPrevious(from: string, to: string, days: number) {
  return { from: shiftDate(from, -days), to: shiftDate(from, -1) }
}

function monthStart(day: string): string {
  return `${day.slice(0, 7)}-01`
}

function monthEnd(day: string): string {
  const [year, month] = day.split('-').map(Number)
  const last = new Date(Date.UTC(year, month, 0))
  return last.toISOString().slice(0, 10)
}

/**
 * Resolve `preset` (today | yesterday | week | month | custom) plus optional
 * `from` / `to` (YYYY-MM-DD) into a business-date range and the range it is
 * compared with: yesterday for today, the week before for a week, the previous
 * calendar month for a month, and the same number of days just before for a
 * custom range.
 */
export function resolveFinanceRange(
  settings: SettingsRow,
  presetRaw: string | undefined,
  fromRaw: string | undefined,
  toRaw: string | undefined,
): RangeResult {
  const today = localDate(settings)
  const preset = presetRaw || 'month'
  let from = today
  let to = today
  let previousFrom = shiftDate(today, -1)
  let previousTo = shiftDate(today, -1)
  let previousDays = 1

  if (preset === 'today') {
    // defaults above
  } else if (preset === 'yesterday') {
    from = shiftDate(today, -1)
    to = from
    previousFrom = shiftDate(today, -2)
    previousTo = previousFrom
  } else if (preset === 'week') {
    from = shiftDate(today, -6)
    to = today
    previousFrom = shiftDate(from, -7)
    previousTo = shiftDate(from, -1)
    previousDays = 7
  } else if (preset === 'month') {
    from = monthStart(today)
    to = today
    // The previous calendar month, whole.
    const previousMonthEnd = shiftDate(from, -1)
    previousFrom = monthStart(previousMonthEnd)
    previousTo = monthEnd(previousMonthEnd)
  } else if (preset === 'custom') {
    from = (fromRaw ?? '').trim()
    to = (toRaw ?? '').trim()
    if (!isDate(from) || !isDate(to))
      return { ok: false, message: 'Use YYYY-MM-DD dates for a custom range.' }
    if (to < from) return { ok: false, message: 'The end date must be on or after the start date.' }
    const days = Math.round((dayStart(settings, to).getTime() - dayStart(settings, from).getTime()) / DAY_MS) + 1
    const before = spanPrevious(from, to, days)
    previousFrom = before.from
    previousTo = before.to
    previousDays = days
  } else {
    return { ok: false, message: 'Unknown range preset.' }
  }

  if (!isDate(from) || !isDate(to)) return { ok: false, message: 'Use YYYY-MM-DD dates.' }
  if (to < from) return { ok: false, message: 'The end date must be on or after the start date.' }
  const days = Math.round((dayStart(settings, to).getTime() - dayStart(settings, from).getTime()) / DAY_MS) + 1
  if (days > 366) return { ok: false, message: 'Choose a range of a year or less.' }

  const prevStart = dayStart(settings, previousFrom)
  const prevEnd = new Date(dayStart(settings, previousTo).getTime() + DAY_MS)
  if (previousDays <= 0) previousDays = days

  return {
    ok: true,
    range: {
      from,
      to,
      fromText: from,
      toText: to,
      days,
      preset,
      startIso: dayStart(settings, from).toISOString(),
      endIso: new Date(dayStart(settings, to).getTime() + DAY_MS).toISOString(),
      previous: {
        from: previousFrom,
        to: previousTo,
        days: previousDays,
        startIso: prevStart.toISOString(),
        endIso: prevEnd.toISOString(),
      },
    },
  }
}

/** A date range for list endpoints that only need `from`/`to` business dates. */
export function resolveDateBounds(
  settings: SettingsRow,
  fromRaw: string | undefined,
  toRaw: string | undefined,
  defaultDays = 30,
): { ok: true; from: string; to: string } | { ok: false; message: string } {
  const today = localDate(settings)
  const to = (toRaw ?? '').trim() || today
  const from = (fromRaw ?? '').trim() || shiftDate(to, -(defaultDays - 1))
  if (!isDate(from) || !isDate(to)) return { ok: false, message: 'Use YYYY-MM-DD dates.' }
  if (to < from) return { ok: false, message: 'The end date must be on or after the start date.' }
  const days = Math.round((dayStart(settings, to).getTime() - dayStart(settings, from).getTime()) / DAY_MS) + 1
  if (days > 366) return { ok: false, message: 'Choose a range of a year or less.' }
  return { ok: true, from, to }
}
