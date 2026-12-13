// Sales reports: read-only aggregates over receipts, payments, orders, sessions,
// bookings and coupons for one business-date range. Money stays in integer minor
// units here; the client formats it, prints it and exports it as CSV.
import type { Hono } from 'hono'
import { canManage, fail, type AppContext } from './context'
import { getSettings, type SettingsRow } from './db'
import { dayStart, isDate } from './bookings'
import { localDate, shiftDate } from './billing'

const DAY_MS = 86_400_000
const num = (value: unknown) => Number(value ?? 0)

function resolveRange(settings: SettingsRow, preset: string, from: string, to: string) {
  const today = localDate(settings)
  if (preset === 'today') return { from: today, to: today }
  if (preset === 'week') return { from: shiftDate(today, -6), to: today }
  if (preset === 'month') return { from: `${today.slice(0, 7)}-01`, to: today }
  return { from, to }
}

export function registerReports(app: Hono<AppContext>) {
  app.get('/api/reports/sales', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can read reports.')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')

    const preset = c.req.query('preset') ?? 'week'
    const today = localDate(settings)
    const rawFrom = (c.req.query('from') ?? '').trim()
    const rawTo = (c.req.query('to') ?? '').trim() || today
    if (preset === 'custom') {
      if (!isDate(rawFrom) || !isDate(rawTo))
        return fail(c, 400, 'range', 'Use YYYY-MM-DD dates for a custom range.')
    }
    const { from, to } = resolveRange(settings, preset, rawFrom, rawTo)
    if (!isDate(from) || !isDate(to))
      return fail(c, 400, 'range', 'Use YYYY-MM-DD dates.')
    if (to < from)
      return fail(c, 400, 'range', 'The end date must be on or after the start date.')
    const days =
      Math.round((dayStart(settings, to).getTime() - dayStart(settings, from).getTime()) / DAY_MS) + 1
    if (days > 366) return fail(c, 400, 'range', 'Choose a range of a year or less.')

    const startIso = dayStart(settings, from).toISOString()
    const endIso = new Date(dayStart(settings, to).getTime() + DAY_MS).toISOString()
    const generatedAt = new Date().toISOString()

    const [
      sessions,
      orders,
      receipts,
      tenders,
      refunds,
      items,
      categories,
      daily,
      bookings,
      staff,
      cashiers,
      coupons,
      loyalty,
      topCards,
      deviceUsage,
      tableUsage,
    ] = await Promise.all([
      c.env.DB.prepare(
        `SELECT COUNT(*) AS count,
                COALESCE(SUM(billed_minutes), 0) AS minutes,
                COALESCE(SUM(time_amount_minor), 0) AS play,
                COALESCE(SUM(items_amount_minor), 0) AS items,
                COALESCE(SUM(discount_minor), 0) AS discounts
           FROM play_sessions
          WHERE status = 'closed' AND ended_at >= ? AND ended_at < ?`,
      )
        .bind(startIso, endIso)
        .first<{ count: number; minutes: number; play: number; items: number; discounts: number }>(),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS count,
                COALESCE(SUM(subtotal_minor), 0) AS items,
                COALESCE(SUM(order_discount_minor), 0) AS discounts
           FROM orders
          WHERE kind IN ('counter','takeaway') AND status = 'settled'
            AND settled_at >= ? AND settled_at < ?`,
      )
        .bind(startIso, endIso)
        .first<{ count: number; items: number; discounts: number }>(),
      c.env.DB.prepare(
        `SELECT kind, COUNT(*) AS count, COALESCE(SUM(total_minor), 0) AS total
           FROM receipts
          WHERE voided_at IS NULL AND kind IN ('session','order')
            AND seq_date >= ? AND seq_date <= ?
          GROUP BY kind`,
      )
        .bind(from, to)
        .all<{ kind: string; count: number; total: number }>(),
      c.env.DB.prepare(
        `SELECT method, COUNT(*) AS count,
                COALESCE(SUM(CASE WHEN direction = 1 THEN amount_minor
                                  ELSE -amount_minor END), 0) AS net
           FROM payments
          WHERE voided_at IS NULL AND created_at >= ? AND created_at < ?
          GROUP BY method
          ORDER BY net DESC`,
      )
        .bind(startIso, endIso)
        .all<{ method: string; count: number; net: number }>(),
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(amount_minor), 0) AS total
           FROM payments
          WHERE kind = 'refund' AND voided_at IS NULL
            AND created_at >= ? AND created_at < ?`,
      )
        .bind(startIso, endIso)
        .first<{ total: number }>(),
      c.env.DB.prepare(
        `SELECT oi.name_snapshot AS name, oi.category_snapshot AS category,
                SUM(oi.qty) AS qty, SUM(oi.line_total_minor) AS amount
           FROM order_items oi
           JOIN orders o ON o.id = oi.order_id
          WHERE oi.status = 'active' AND o.status = 'settled'
            AND o.settled_at >= ? AND o.settled_at < ?
          GROUP BY oi.name_snapshot, oi.category_snapshot
          ORDER BY amount DESC, qty DESC
          LIMIT 12`,
      )
        .bind(startIso, endIso)
        .all<{ name: string; category: string | null; qty: number; amount: number }>(),
      c.env.DB.prepare(
        `SELECT COALESCE(NULLIF(oi.category_snapshot, ''), 'أخرى') AS name,
                SUM(oi.qty) AS qty, SUM(oi.line_total_minor) AS amount
           FROM order_items oi
           JOIN orders o ON o.id = oi.order_id
          WHERE oi.status = 'active' AND o.status = 'settled'
            AND o.settled_at >= ? AND o.settled_at < ?
          GROUP BY COALESCE(NULLIF(oi.category_snapshot, ''), 'أخرى')
          ORDER BY amount DESC`,
      )
        .bind(startIso, endIso)
        .all<{ name: string; qty: number; amount: number }>(),
      c.env.DB.prepare(
        `SELECT seq_date AS date, COUNT(*) AS receipts, COALESCE(SUM(total_minor), 0) AS total
           FROM receipts
          WHERE voided_at IS NULL AND kind IN ('session','order')
            AND seq_date >= ? AND seq_date <= ?
          GROUP BY seq_date
          ORDER BY seq_date`,
      )
        .bind(from, to)
        .all<{ date: string; receipts: number; total: number }>(),
      c.env.DB.prepare(
        `SELECT status, COUNT(*) AS count FROM bookings
          WHERE starts_at >= ? AND starts_at < ?
          GROUP BY status`,
      )
        .bind(startIso, endIso)
        .all<{ status: string; count: number }>(),
      c.env.DB.prepare(
        `SELECT s.full_name AS name, COUNT(*) AS receipts,
                COALESCE(SUM(r.total_minor), 0) AS amount
           FROM receipts r
           JOIN staff s ON s.id = r.issued_by
          WHERE r.voided_at IS NULL AND r.kind IN ('session','order')
            AND r.seq_date >= ? AND r.seq_date <= ?
          GROUP BY r.issued_by, s.full_name
          ORDER BY amount DESC`,
      )
        .bind(from, to)
        .all<{ name: string; receipts: number; amount: number }>(),
      // Money by the hand that took it: payments carry the signed-in cashier in
      // taken_by, so this reads differently from the receipts by issuer above.
      c.env.DB.prepare(
        `SELECT s.full_name AS name, COUNT(*) AS payments,
                COALESCE(SUM(CASE WHEN p.direction = 1 THEN p.amount_minor ELSE 0 END), 0) AS collected,
                COALESCE(SUM(CASE WHEN p.direction = -1 THEN p.amount_minor ELSE 0 END), 0) AS refunded,
                COALESCE(SUM(CASE WHEN p.method = 'cash' THEN p.direction * p.amount_minor ELSE 0 END), 0) AS cash_net
           FROM payments p
           JOIN staff s ON s.id = p.taken_by
          WHERE p.voided_at IS NULL AND p.created_at >= ? AND p.created_at < ?
          GROUP BY p.taken_by, s.full_name
          ORDER BY collected DESC`,
      )
        .bind(startIso, endIso)
        .all<{ name: string; payments: number; collected: number; refunded: number; cash_net: number }>(),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(amount_minor), 0) AS amount
           FROM coupon_redemptions
          WHERE voided_at IS NULL AND created_at >= ? AND created_at < ?`,
      )
        .bind(startIso, endIso)
        .first<{ count: number; amount: number }>(),
      c.env.DB.prepare(
        `SELECT
           (SELECT COUNT(*) FROM loyalty_customers) AS cards,
           (SELECT COUNT(*) FROM loyalty_customers
             WHERE created_at >= ? AND created_at < ?) AS new_cards,
           (SELECT COALESCE(SUM(stamps), 0) FROM loyalty_customers) AS stamps_current,
           (SELECT COALESCE(SUM(rewards), 0) FROM loyalty_customers) AS rewards_outstanding,
           (SELECT COUNT(*) FROM loyalty_ledger
             WHERE kind = 'stamp' AND created_at >= ? AND created_at < ?) AS stamps_issued,
           (SELECT COUNT(*) FROM loyalty_ledger
             WHERE kind = 'reward' AND created_at >= ? AND created_at < ?) AS rewards_earned,
           (SELECT COUNT(*) FROM loyalty_ledger
             WHERE kind = 'redeem' AND created_at >= ? AND created_at < ?) AS rewards_redeemed,
           (SELECT COALESCE(SUM(loyalty_discount_minor), 0) FROM receipts
             WHERE voided_at IS NULL AND seq_date >= ? AND seq_date <= ?) AS discount`,
      )
        .bind(startIso, endIso, startIso, endIso, startIso, endIso, startIso, endIso, from, to)
        .first<{
          cards: number
          new_cards: number
          stamps_current: number
          rewards_outstanding: number
          stamps_issued: number
          rewards_earned: number
          rewards_redeemed: number
          discount: number
        }>(),
      c.env.DB.prepare(
        `SELECT name, card_code, stamps, rewards, lifetime_stamps
           FROM loyalty_customers
          ORDER BY lifetime_stamps DESC, created_at
          LIMIT 5`,
      ).all<{
        name: string
        card_code: string
        stamps: number
        rewards: number
        lifetime_stamps: number
      }>(),
      c.env.DB.prepare(
        `SELECT d.label, dt.code AS type_code,
                COUNT(DISTINCT sd.session_id) AS sessions,
                COALESCE(SUM(sd.minutes_billed), 0) AS minutes,
                COALESCE(SUM(sd.amount_minor), 0) AS amount
           FROM session_devices sd
           JOIN play_sessions ps ON ps.id = sd.session_id
           JOIN devices d ON d.id = sd.device_id
           JOIN device_types dt ON dt.id = d.device_type_id
          WHERE ps.status = 'closed' AND ps.ended_at >= ? AND ps.ended_at < ?
          GROUP BY sd.device_id, d.label, dt.code
          ORDER BY minutes DESC, amount DESC`,
      )
        .bind(startIso, endIso)
        .all<{
          label: string
          type_code: string
          sessions: number
          minutes: number
          amount: number
        }>(),
      c.env.DB.prepare(
        `SELECT COALESCE(ct.name, 'بدون طاولة') AS name, COUNT(*) AS sessions,
                COALESCE(SUM(ps.billed_minutes), 0) AS minutes,
                COALESCE(SUM(ps.time_amount_minor), 0) AS amount
           FROM play_sessions ps
           LEFT JOIN cafe_tables ct ON ct.id = ps.table_id
          WHERE ps.status = 'closed' AND ps.ended_at >= ? AND ps.ended_at < ?
          GROUP BY ps.table_id, ct.name
          ORDER BY minutes DESC, amount DESC`,
      )
        .bind(startIso, endIso)
        .all<{ name: string; sessions: number; minutes: number; amount: number }>(),
    ])

    const receiptsByKind = new Map(
      (receipts.results ?? []).map((row) => [row.kind, { count: num(row.count), total: num(row.total) }]),
    )
    const sessionRevenueMinor = receiptsByKind.get('session')?.total ?? 0
    const orderRevenueMinor = receiptsByKind.get('order')?.total ?? 0
    const sessionsCount = num(sessions?.count)
    const ordersCount = num(orders?.count)

    const byDate = new Map(
      (daily.results ?? []).map((row) => [row.date, { total: num(row.total), count: num(row.receipts) }]),
    )
    const series: { date: string; revenueMinor: number; receipts: number }[] = []
    for (let index = 0; index < days; index += 1) {
      const date = shiftDate(from, index)
      const row = byDate.get(date)
      series.push({ date, revenueMinor: row?.total ?? 0, receipts: row?.count ?? 0 })
    }

    const bookingCounts = new Map(
      (bookings.results ?? []).map((row) => [row.status, num(row.count)]),
    )

    return c.json({
      cafeName: settings.cafe_name,
      range: { from, to, days, preset },
      today,
      timezone: settings.timezone,
      generatedAt,
      currency: {
        symbol: settings.currency_symbol,
        decimals: settings.currency_decimals,
      },
      totals: {
        revenueMinor: sessionRevenueMinor + orderRevenueMinor,
        sessionRevenueMinor,
        orderRevenueMinor,
        playMinor: num(sessions?.play),
        itemsMinor: num(sessions?.items) + num(orders?.items),
        discountsMinor: num(sessions?.discounts) + num(orders?.discounts),
        refundsMinor: num(refunds?.total),
        sessionsCount,
        ordersCount,
        receiptsCount:
          (receiptsByKind.get('session')?.count ?? 0) + (receiptsByKind.get('order')?.count ?? 0),
        billedMinutes: num(sessions?.minutes),
        avgSessionMinor:
          sessionsCount > 0 ? Math.round(sessionRevenueMinor / sessionsCount) : 0,
      },
      tenders: (tenders.results ?? []).map((row) => ({
        method: row.method,
        amountMinor: num(row.net),
        count: num(row.count),
      })),
      categories: (categories.results ?? []).map((row) => ({
        name: row.name,
        qty: num(row.qty),
        amountMinor: num(row.amount),
      })),
      items: (items.results ?? []).map((row) => ({
        name: row.name,
        category: row.category,
        qty: num(row.qty),
        amountMinor: num(row.amount),
      })),
      daily: series,
      staff: (staff.results ?? []).map((row) => ({
        name: row.name,
        receipts: num(row.receipts),
        amountMinor: num(row.amount),
      })),
      cashiers: (cashiers.results ?? []).map((row) => ({
        name: row.name,
        payments: num(row.payments),
        collectedMinor: num(row.collected),
        refundedMinor: num(row.refunded),
        netMinor: num(row.collected) - num(row.refunded),
        cashNetMinor: num(row.cash_net),
      })),
      bookings: {
        total: [...bookingCounts.values()].reduce((sum, value) => sum + value, 0),
        completed: bookingCounts.get('completed') ?? 0,
        cancelled: bookingCounts.get('cancelled') ?? 0,
        noShow: bookingCounts.get('no_show') ?? 0,
        live:
          (bookingCounts.get('pending') ?? 0) +
          (bookingCounts.get('confirmed') ?? 0) +
          (bookingCounts.get('seated') ?? 0),
      },
      coupons: { count: num(coupons?.count), amountMinor: num(coupons?.amount) },
      loyalty: {
        cards: num(loyalty?.cards),
        newCards: num(loyalty?.new_cards),
        stampsCurrent: num(loyalty?.stamps_current),
        rewardsOutstanding: num(loyalty?.rewards_outstanding),
        stampsIssued: num(loyalty?.stamps_issued),
        rewardsEarned: num(loyalty?.rewards_earned),
        rewardsRedeemed: num(loyalty?.rewards_redeemed),
        discountMinor: num(loyalty?.discount),
        topCards: (topCards.results ?? []).map((row) => ({
          name: row.name,
          cardCode: row.card_code,
          stamps: num(row.stamps),
          rewards: num(row.rewards),
          lifetimeStamps: num(row.lifetime_stamps),
        })),
      },
      usage: {
        devices: (deviceUsage.results ?? []).map((row) => ({
          label: row.label,
          typeCode: row.type_code,
          sessions: num(row.sessions),
          minutes: num(row.minutes),
          amountMinor: num(row.amount),
        })),
        tables: (tableUsage.results ?? []).map((row) => ({
          name: row.name,
          sessions: num(row.sessions),
          minutes: num(row.minutes),
          amountMinor: num(row.amount),
        })),
      },
    })
  })
}
