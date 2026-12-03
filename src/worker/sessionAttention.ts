import type { SessionAttention } from '../shared/types'

type AttentionSettings = {
  timezone: string
  closing_time: string
  max_session_minutes: number
}

type AttentionSession = {
  started_at: string
  planned_end_at: string | null
}

const DUE_SOON_MS = 15 * 60_000

function localParts(at: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at)
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value)
  return {
    year: value('year'),
    month: value('month'),
    day: value('day'),
    hour: value('hour'),
    minute: value('minute'),
    second: value('second'),
  }
}

/** Milliseconds the zone is ahead of UTC at this instant. */
function zoneOffset(at: Date, timeZone: string) {
  const parts = localParts(at, timeZone)
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  )
  return asUtc - Math.floor(at.getTime() / 1000) * 1000
}

/** The UTC instant of a wall-clock time in the business zone. */
function wallTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
) {
  const guess = Date.UTC(year, month - 1, day, hour, minute)
  let result = new Date(guess - zoneOffset(new Date(guess), timeZone))
  // A second pass settles dates around a daylight-saving change.
  result = new Date(guess - zoneOffset(result, timeZone))
  return result
}

function closingOnLocalDay(
  settings: AttentionSettings,
  parts: { year: number; month: number; day: number },
) {
  const [rawHour, rawMinute] = settings.closing_time.split(':').map(Number)
  const hour = Number.isInteger(rawHour) && rawHour >= 0 && rawHour <= 23 ? rawHour : 4
  const minute = Number.isInteger(rawMinute) && rawMinute >= 0 && rawMinute <= 59 ? rawMinute : 0
  return wallTimeToUtc(parts.year, parts.month, parts.day, hour, minute, settings.timezone)
}

/** The local calendar day before `parts`, independent of the zone's offset. */
function previousLocalDay(parts: { year: number; month: number; day: number }) {
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day - 1))
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  }
}

/** The most recent closing time at or before `now`. */
function latestClosing(settings: AttentionSettings, now: Date) {
  const parts = localParts(now, settings.timezone)
  const today = closingOnLocalDay(settings, parts)
  if (today.getTime() <= now.getTime()) return today
  return closingOnLocalDay(settings, previousLocalDay(parts))
}

/**
 * The single most urgent reason a live session needs staff attention.
 * Closing wins over a planned end, which wins over the hard maximum and a
 * near end. No automatic close happens here: staff review and close.
 */
export function sessionAttention(
  settings: AttentionSettings,
  session: AttentionSession,
  now = new Date(),
): SessionAttention | null {
  const started = new Date(session.started_at).getTime()
  if (!Number.isFinite(started)) return null

  if (started < latestClosing(settings, now).getTime()) return 'closing'

  if (session.planned_end_at) {
    const planned = new Date(session.planned_end_at).getTime()
    if (Number.isFinite(planned)) {
      if (now.getTime() >= planned) return 'overdue'
      if (planned - now.getTime() <= DUE_SOON_MS) return 'due'
    }
  }

  if ((now.getTime() - started) / 60_000 >= settings.max_session_minutes) return 'overtime'
  return null
}
