// Financial management: dashboard indicators, expense records, profit & loss,
// analytics, recommendations and report data. Every figure is computed from the
// existing business tables (receipts, orders, order_items, play_sessions,
// payments) plus the new inventory and expense tables. Revenue is recognised on
// non-voided receipts; inventory purchases become stock value when bought and
// cost of goods sold only when the item is sold, so nothing is counted twice.
import type { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { canManage, fail, nowIso, audit, type AppContext } from './context'
import { getSettings, type SettingsRow } from './db'
import { localDate, isPaymentMethod, shiftDate } from './billing'
import { isDate } from './bookings'
import { DAY_MS, resolveFinanceRange, resolveDateBounds, type FinanceRange } from './range'
import { listPurchases, loadInventoryItems, type InventoryItemView } from './inventory'
import { changeBp } from '../shared/finance'

export const EXPENSE_CATEGORIES = [
  'rent',
  'electricity',
  'internet',
  'maintenance',
  'equipment',
  'salaries',
  'supplies',
  'marketing',
  'transport',
  'inventory_purchase',
  'other',
] as const
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]
const isExpenseCategory = (value: unknown): value is ExpenseCategory =>
  typeof value === 'string' && (EXPENSE_CATEGORIES as readonly string[]).includes(value)

const expenseCategoryAr: Record<string, string> = {
  rent: 'إيجار',
  electricity: 'كهرباء',
  internet: 'إنترنت',
  maintenance: 'صيانة',
  equipment: 'أجهزة ومعدات',
  salaries: 'رواتب',
  supplies: 'مستلزمات',
  marketing: 'تسويق',
  transport: 'نقل ومواصلات',
  inventory_purchase: 'شراء مخزون',
  other: 'أخرى',
}

const num = (value: unknown) => Number(value ?? 0)

function moneyText(settings: SettingsRow, minor: number): string {
  const decimals = settings.currency_decimals
  return `${(minor / 10 ** decimals).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })} ${settings.currency_symbol}`
}

function localHour(iso: string, timezone: string): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: '2-digit',
      hour12: false,
    }).formatToParts(new Date(iso))
    return Number(parts.find((part) => part.type === 'hour')?.value ?? 0) % 24
  } catch {
    return new Date(iso).getUTCHours()
  }
}

function daysBetween(fromDay: string, toDay: string): number {
  const a = Date.parse(`${fromDay}T12:00:00Z`)
  const b = Date.parse(`${toDay}T12:00:00Z`)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0
  return Math.round((b - a) / DAY_MS)
}

// ---------------------------------------------------------------------------
// Period metrics
// ---------------------------------------------------------------------------

export type ExpenseCategoryTotal = { category: string; amountMinor: number; count: number }

export type PeriodMetrics = {
  from: string
  to: string
  revenueMinor: number
  sessionRevenueMinor: number
  orderRevenueMinor: number
  playTimeRevenueMinor: number
  cafeItemsRevenueMinor: number
  adjustmentsMinor: number
  cogsMinor: number
  sessionCogsMinor: number
  cafeCogsMinor: number
  grossProfitMinor: number
  grossMarginBp: number | null
  operatingExpensesMinor: number
  inventoryPurchaseExpensesMinor: number
  totalExpensesMinor: number
  netProfitMinor: number
  netMarginBp: number | null
  inventoryPurchasesMinor: number
  inventoryPurchasedUnits: number
  inventoryPurchaseCount: number
  cashNetMinor: number
  refundsMinor: number
  itemsSoldQty: number
  sessionsCount: number
  ordersCount: number
  receiptsCount: number
  billedMinutes: number
  outstandingMinor: number
  manualPaidMinor: number
  manualReceivedMinor: number
  manualCafePaidMinor: number
  manualDevicesPaidMinor: number
  manualUnpaidMinor: number
  expensesByCategory: ExpenseCategoryTotal[]
}

async function computePeriod(
  db: D1Database,
  from: string,
  to: string,
  startIso: string,
  endIso: string,
): Promise<PeriodMetrics> {
  const [receipts, items, sessionTime, purchases, expenses, payments, outstanding, manual] =
    await Promise.all([
      db
        .prepare(
          `SELECT kind, COUNT(*) AS count, COALESCE(SUM(total_minor), 0) AS total,
                  COALESCE(SUM(refund_minor), 0) AS refunds
             FROM receipts
            WHERE voided_at IS NULL AND kind IN ('session','order')
              AND issued_at >= ? AND issued_at < ?
            GROUP BY kind`,
        )
        .bind(startIso, endIso)
        .all<{ kind: string; count: number; total: number; refunds: number }>(),
      db
        .prepare(
          `SELECT o.kind AS kind, COALESCE(SUM(oi.qty), 0) AS qty,
                  COALESCE(SUM(oi.line_total_minor), 0) AS amount,
                  COALESCE(SUM(oi.cogs_minor), 0) AS cogs
             FROM order_items oi
             JOIN orders o ON o.id = oi.order_id
             JOIN receipts r
               ON (r.order_id = o.id OR (r.session_id IS NOT NULL AND r.session_id = o.session_id))
            WHERE oi.status = 'active' AND o.status = 'settled'
              AND r.voided_at IS NULL AND r.kind IN ('session','order')
              AND r.issued_at >= ? AND r.issued_at < ?
            GROUP BY o.kind`,
        )
        .bind(startIso, endIso)
        .all<{ kind: string; qty: number; amount: number; cogs: number }>(),
      db
        .prepare(
          `SELECT COUNT(*) AS sessions, COALESCE(SUM(ps.billed_minutes), 0) AS minutes,
                  COALESCE(SUM(ps.time_amount_minor), 0) AS play
             FROM play_sessions ps
             JOIN receipts r ON r.session_id = ps.id
            WHERE ps.status = 'closed' AND r.voided_at IS NULL AND r.kind = 'session'
              AND r.issued_at >= ? AND r.issued_at < ?`,
        )
        .bind(startIso, endIso)
        .first<{ sessions: number; minutes: number; play: number }>(),
      db
        .prepare(
          `SELECT COUNT(*) AS count, COALESCE(SUM(total_units), 0) AS units,
                  COALESCE(SUM(total_cost_minor), 0) AS cost
             FROM inventory_purchases
            WHERE voided_at IS NULL AND purchase_date >= ? AND purchase_date <= ?`,
        )
        .bind(from, to)
        .first<{ count: number; units: number; cost: number }>(),
      db
        .prepare(
          `SELECT category, COUNT(*) AS count, COALESCE(SUM(amount_minor), 0) AS amount
             FROM finance_expenses
            WHERE deleted_at IS NULL AND expense_date >= ? AND expense_date <= ?
            GROUP BY category
            ORDER BY amount DESC`,
        )
        .bind(from, to)
        .all<{ category: string; count: number; amount: number }>(),
      db
        .prepare(
          `SELECT COALESCE(SUM(CASE WHEN direction = 1 THEN amount_minor ELSE -amount_minor END), 0) AS net,
                  COALESCE(SUM(CASE WHEN direction = -1 THEN amount_minor ELSE 0 END), 0) AS refunds
             FROM payments
            WHERE voided_at IS NULL AND created_at >= ? AND created_at < ?`,
        )
        .bind(startIso, endIso)
        .first<{ net: number; refunds: number }>(),
      db
        .prepare(
          `SELECT COALESCE(SUM(balance_minor), 0) AS total
             FROM play_sessions WHERE status = 'closed' AND balance_minor > 0`,
        )
        .first<{ total: number }>(),
      db
        .prepare(
          `SELECT COALESCE(SUM(paid_minor), 0) AS paid,
                  COALESCE(SUM(received_minor), 0) AS received,
                  COALESCE(SUM(CASE WHEN activity = 'cafe' THEN paid_minor ELSE 0 END), 0) AS cafe_paid,
                  COALESCE(SUM(CASE WHEN activity = 'devices' THEN paid_minor ELSE 0 END), 0) AS devices_paid,
                  COALESCE(SUM(CASE WHEN paid_minor > received_minor THEN paid_minor - received_minor ELSE 0 END), 0) AS unpaid
             FROM finance_manual_entries
            WHERE deleted_at IS NULL AND entry_date >= ? AND entry_date <= ?`,
        )
        .bind(from, to)
        .first<{
          paid: number
          received: number
          cafe_paid: number
          devices_paid: number
          unpaid: number
        }>(),
    ])

  const byKind = new Map(
    (receipts.results ?? []).map((row) => [row.kind, { count: num(row.count), total: num(row.total) }]),
  )
  const sessionRevenueMinor = byKind.get('session')?.total ?? 0
  const orderRevenueMinor = byKind.get('order')?.total ?? 0
  const manualPaidMinor = num(manual?.paid)
  const manualReceivedMinor = num(manual?.received)
  const manualCafePaidMinor = num(manual?.cafe_paid)
  const manualDevicesPaidMinor = num(manual?.devices_paid)
  const manualUnpaidMinor = num(manual?.unpaid)
  const revenueMinor = sessionRevenueMinor + orderRevenueMinor + manualPaidMinor

  let sessionCogs = 0
  let cafeCogs = 0
  let itemsQty = 0
  let itemsAmount = 0
  for (const row of items.results ?? []) {
    itemsQty += num(row.qty)
    itemsAmount += num(row.amount)
    if (row.kind === 'session') sessionCogs += num(row.cogs)
    else cafeCogs += num(row.cogs)
  }
  const cogsMinor = sessionCogs + cafeCogs
  const playTimeRevenueMinor = num(sessionTime?.play)
  const adjustmentsMinor =
    revenueMinor - manualPaidMinor - playTimeRevenueMinor - itemsAmount
  const grossProfitMinor = revenueMinor - cogsMinor

  const expensesByCategory: ExpenseCategoryTotal[] = (expenses.results ?? []).map((row) => ({
    category: row.category,
    amountMinor: num(row.amount),
    count: num(row.count),
  }))
  const totalExpenseRecords = expensesByCategory.reduce((sum, entry) => sum + entry.amountMinor, 0)
  const inventoryPurchaseExpensesMinor = expensesByCategory
    .filter((entry) => entry.category === 'inventory_purchase')
    .reduce((sum, entry) => sum + entry.amountMinor, 0)
  const operatingExpensesMinor = totalExpenseRecords - inventoryPurchaseExpensesMinor
  const netProfitMinor = grossProfitMinor - operatingExpensesMinor

  return {
    from,
    to,
    revenueMinor,
    sessionRevenueMinor,
    orderRevenueMinor,
    playTimeRevenueMinor,
    cafeItemsRevenueMinor: itemsAmount,
    adjustmentsMinor,
    cogsMinor,
    sessionCogsMinor: sessionCogs,
    cafeCogsMinor: cafeCogs,
    grossProfitMinor,
    grossMarginBp: revenueMinor > 0 ? Math.round((grossProfitMinor * 10000) / revenueMinor) : null,
    operatingExpensesMinor,
    inventoryPurchaseExpensesMinor,
    totalExpensesMinor: operatingExpensesMinor + inventoryPurchaseExpensesMinor,
    netProfitMinor,
    netMarginBp: revenueMinor > 0 ? Math.round((netProfitMinor * 10000) / revenueMinor) : null,
    inventoryPurchasesMinor: num(purchases?.cost),
    inventoryPurchasedUnits: num(purchases?.units),
    inventoryPurchaseCount: num(purchases?.count),
    cashNetMinor: num(payments?.net) + manualReceivedMinor,
    refundsMinor: num(payments?.refunds),
    itemsSoldQty: itemsQty,
    sessionsCount: num(sessionTime?.sessions),
    ordersCount: byKind.get('order')?.count ?? 0,
    receiptsCount: (byKind.get('session')?.count ?? 0) + (byKind.get('order')?.count ?? 0),
    billedMinutes: num(sessionTime?.minutes),
    outstandingMinor: num(outstanding?.total) + manualUnpaidMinor,
    manualPaidMinor,
    manualReceivedMinor,
    manualCafePaidMinor,
    manualDevicesPaidMinor,
    manualUnpaidMinor,
    expensesByCategory,
  }
}

export type DaySeriesRow = {
  date: string
  revenueMinor: number
  itemsMinor: number
  cogsMinor: number
  grossProfitMinor: number
  operatingExpensesMinor: number
  netProfitMinor: number
  inventoryPurchasesMinor: number
}

async function computeDailySeries(
  db: D1Database,
  range: FinanceRange,
): Promise<DaySeriesRow[]> {
  const [revenueRows, itemRows, expenseRows, purchaseRows, manualRows] = await Promise.all([
    db
      .prepare(
        `SELECT seq_date AS date, COALESCE(SUM(total_minor), 0) AS total
           FROM receipts
          WHERE voided_at IS NULL AND kind IN ('session','order')
            AND issued_at >= ? AND issued_at < ?
          GROUP BY seq_date`,
      )
      .bind(range.startIso, range.endIso)
      .all<{ date: string; total: number }>(),
    db
      .prepare(
        `SELECT r.seq_date AS date, COALESCE(SUM(oi.line_total_minor), 0) AS items,
                COALESCE(SUM(oi.cogs_minor), 0) AS cogs
           FROM order_items oi
           JOIN orders o ON o.id = oi.order_id
           JOIN receipts r
             ON (r.order_id = o.id OR (r.session_id IS NOT NULL AND r.session_id = o.session_id))
          WHERE oi.status = 'active' AND o.status = 'settled'
            AND r.voided_at IS NULL AND r.kind IN ('session','order')
            AND r.issued_at >= ? AND r.issued_at < ?
          GROUP BY r.seq_date`,
      )
      .bind(range.startIso, range.endIso)
      .all<{ date: string; items: number; cogs: number }>(),
    db
      .prepare(
        `SELECT expense_date AS date,
                COALESCE(SUM(CASE WHEN category = 'inventory_purchase' THEN 0 ELSE amount_minor END), 0) AS operating
           FROM finance_expenses
          WHERE deleted_at IS NULL AND expense_date >= ? AND expense_date <= ?
          GROUP BY expense_date`,
      )
      .bind(range.from, range.to)
      .all<{ date: string; operating: number }>(),
    db
      .prepare(
        `SELECT purchase_date AS date, COALESCE(SUM(total_cost_minor), 0) AS cost
           FROM inventory_purchases
          WHERE voided_at IS NULL AND purchase_date >= ? AND purchase_date <= ?
          GROUP BY purchase_date`,
      )
      .bind(range.from, range.to)
      .all<{ date: string; cost: number }>(),
    db
      .prepare(
        `SELECT entry_date AS date, COALESCE(SUM(paid_minor), 0) AS paid
           FROM finance_manual_entries
          WHERE deleted_at IS NULL AND entry_date >= ? AND entry_date <= ?
          GROUP BY entry_date`,
      )
      .bind(range.from, range.to)
      .all<{ date: string; paid: number }>(),
  ])
  const revenueByDay = new Map((revenueRows.results ?? []).map((row) => [row.date, num(row.total)]))
  for (const row of manualRows.results ?? [])
    revenueByDay.set(row.date, (revenueByDay.get(row.date) ?? 0) + num(row.paid))
  const itemsByDay = new Map(
    (itemRows.results ?? []).map((row) => [row.date, { items: num(row.items), cogs: num(row.cogs) }]),
  )
  const expenseByDay = new Map(
    (expenseRows.results ?? []).map((row) => [row.date, num(row.operating)]),
  )
  const purchaseByDay = new Map(
    (purchaseRows.results ?? []).map((row) => [row.date, num(row.cost)]),
  )
  const series: DaySeriesRow[] = []
  for (let index = 0; index < range.days; index += 1) {
    const date = shiftDate(range.from, index)
    const revenueMinor = revenueByDay.get(date) ?? 0
    const dayItems = itemsByDay.get(date) ?? { items: 0, cogs: 0 }
    const cogsMinor = dayItems.cogs
    const operating = expenseByDay.get(date) ?? 0
    const gross = revenueMinor - cogsMinor
    series.push({
      date,
      revenueMinor,
      itemsMinor: dayItems.items,
      cogsMinor,
      grossProfitMinor: gross,
      operatingExpensesMinor: operating,
      netProfitMinor: gross - operating,
      inventoryPurchasesMinor: purchaseByDay.get(date) ?? 0,
    })
  }
  return series
}

// ---------------------------------------------------------------------------
// Analytics and recommendations
// ---------------------------------------------------------------------------

type ProductSaleRow = {
  productId: string | null
  name: string
  category: string
  qty: number
  revenueMinor: number
  cogsMinor: number
  profitMinor: number
  marginBp: number | null
}

type HourBucket = { hour: number; revenueMinor: number; sessions: number }

type Recommendation = {
  id: string
  area: 'inventory' | 'financial' | 'operational'
  severity: 'high' | 'medium' | 'low'
  confidence: 'high' | 'moderate' | 'limited'
  finding: string
  evidence: string
  explanation: string
  recommendation: string
  expectedImpact: string | null
}

type FinanceAlert = {
  severity: 'danger' | 'warn' | 'info'
  code: string
  data: Record<string, unknown>
}

async function loadAnalytics(
  db: D1Database,
  settings: SettingsRow,
  range: FinanceRange,
  current: PeriodMetrics,
  series: DaySeriesRow[],
) {
  const today = localDate(settings)
  const [
    productRows,
    hourlyRows,
    shiftRows,
    items,
    purchasesAll,
    openingValue,
    movementRows,
    adjustmentRows,
    consoleRows,
    sessionsRows,
    typeRows,
    deviceStatusRows,
  ] = await Promise.all([
    db
      .prepare(
        `SELECT oi.product_id AS product_id, oi.name_snapshot AS name,
                COALESCE(MAX(oi.category_snapshot), '') AS category,
                COALESCE(SUM(oi.qty), 0) AS qty,
                COALESCE(SUM(oi.line_total_minor), 0) AS revenue,
                COALESCE(SUM(oi.cogs_minor), 0) AS cogs
           FROM order_items oi
           JOIN orders o ON o.id = oi.order_id
           JOIN receipts r
             ON (r.order_id = o.id OR (r.session_id IS NOT NULL AND r.session_id = o.session_id))
          WHERE oi.status = 'active' AND o.status = 'settled'
            AND r.voided_at IS NULL AND r.kind IN ('session','order')
            AND r.issued_at >= ? AND r.issued_at < ?
          GROUP BY oi.product_id, oi.name_snapshot
          ORDER BY revenue DESC, qty DESC`,
      )
      .bind(range.startIso, range.endIso)
      .all<{
        product_id: string | null
        name: string
        category: string
        qty: number
        revenue: number
        cogs: number
      }>(),
    db
      .prepare(
        `SELECT issued_at, total_minor FROM receipts
          WHERE voided_at IS NULL AND kind IN ('session','order')
            AND issued_at >= ? AND issued_at < ?`,
      )
      .bind(range.startIso, range.endIso)
      .all<{ issued_at: string; total_minor: number }>(),
    db
      .prepare(
        `SELECT p.shift_id AS shift_id, sh.opened_at AS opened_at, sh.closed_at AS closed_at,
                sh.status AS status, s.full_name AS staff_name,
                COALESCE(SUM(CASE WHEN p.direction = 1 THEN p.amount_minor ELSE -p.amount_minor END), 0) AS net
           FROM payments p
           JOIN shifts sh ON sh.id = p.shift_id
           LEFT JOIN staff s ON s.id = sh.staff_id
          WHERE p.voided_at IS NULL AND p.shift_id IS NOT NULL
            AND p.created_at >= ? AND p.created_at < ?
          GROUP BY p.shift_id, sh.opened_at, sh.closed_at, sh.status, s.full_name
          ORDER BY sh.opened_at DESC
          LIMIT 60`,
      )
      .bind(range.startIso, range.endIso)
      .all<{
        shift_id: string
        opened_at: string
        closed_at: string | null
        status: string
        staff_name: string | null
        net: number
      }>(),
    loadInventoryItems(db, range),
    listPurchases(db, { includeVoided: false, limit: 2000 }),
    db
      .prepare(
        'SELECT COALESCE(SUM(value_delta_minor), 0) AS total FROM inventory_movements WHERE created_at < ?',
      )
      .bind(range.startIso)
      .first<{ total: number }>(),
    db
      .prepare(
        `SELECT created_at, value_delta_minor FROM inventory_movements
          WHERE created_at >= ? AND created_at < ?
          ORDER BY created_at`,
      )
      .bind(range.startIso, range.endIso)
      .all<{ created_at: string; value_delta_minor: number }>(),
    db
      .prepare(
        `SELECT m.id, m.product_id, p.name AS product_name, m.qty_delta, m.unit_cost_micros,
                m.value_delta_minor, m.qty_after, m.note, m.created_at, s.full_name AS actor_name
           FROM inventory_movements m
           LEFT JOIN products p ON p.id = m.product_id
           LEFT JOIN staff s ON s.id = m.actor_id
          WHERE m.kind = 'adjustment' AND m.created_at >= ? AND m.created_at < ?
          ORDER BY m.created_at DESC
          LIMIT 100`,
      )
      .bind(range.startIso, range.endIso)
      .all<{
        id: string
        product_id: string
        product_name: string | null
        qty_delta: number
        unit_cost_micros: number
        value_delta_minor: number
        qty_after: number
        note: string | null
        created_at: string
        actor_name: string | null
      }>(),
    db
      .prepare(
        `SELECT d.id, d.label, dt.code AS type_code, dt.name AS type_name,
                COUNT(DISTINCT sd.session_id) AS sessions,
                COALESCE(SUM(sd.minutes_billed), 0) AS minutes,
                COALESCE(SUM(sd.amount_minor), 0) AS amount
           FROM session_devices sd
           JOIN play_sessions ps ON ps.id = sd.session_id
           JOIN receipts r ON r.session_id = ps.id
           JOIN devices d ON d.id = sd.device_id
           JOIN device_types dt ON dt.id = d.device_type_id
          WHERE ps.status = 'closed' AND r.voided_at IS NULL AND r.kind = 'session'
            AND r.issued_at >= ? AND r.issued_at < ?
          GROUP BY d.id, d.label, dt.code, dt.name
          ORDER BY minutes DESC, amount DESC`,
      )
      .bind(range.startIso, range.endIso)
      .all<{
        id: string
        label: string
        type_code: string
        type_name: string
        sessions: number
        minutes: number
        amount: number
      }>(),
    db
      .prepare(
        `SELECT ps.started_at, ps.time_amount_minor, COALESCE(ps.billed_minutes, 0) AS minutes
           FROM play_sessions ps
           JOIN receipts r ON r.session_id = ps.id
          WHERE ps.status = 'closed' AND r.voided_at IS NULL AND r.kind = 'session'
            AND r.issued_at >= ? AND r.issued_at < ?`,
      )
      .bind(range.startIso, range.endIso)
      .all<{ started_at: string; time_amount_minor: number; minutes: number }>(),
    db
      .prepare(
        `SELECT dt.code, dt.name, COUNT(DISTINCT sd.session_id) AS sessions,
                COALESCE(SUM(sd.minutes_billed), 0) AS minutes,
                COALESCE(SUM(sd.amount_minor), 0) AS amount
           FROM session_devices sd
           JOIN play_sessions ps ON ps.id = sd.session_id
           JOIN receipts r ON r.session_id = ps.id
           JOIN devices d ON d.id = sd.device_id
           JOIN device_types dt ON dt.id = d.device_type_id
          WHERE ps.status = 'closed' AND r.voided_at IS NULL AND r.kind = 'session'
            AND r.issued_at >= ? AND r.issued_at < ?
          GROUP BY dt.id, dt.code, dt.name
          ORDER BY amount DESC`,
      )
      .bind(range.startIso, range.endIso)
      .all<{ code: string; name: string; sessions: number; minutes: number; amount: number }>(),
    db
      .prepare(
        `SELECT status, COUNT(*) AS n FROM devices WHERE deleted_at IS NULL GROUP BY status`,
      )
      .all<{ status: string; n: number }>(),
  ])

  const productSales: ProductSaleRow[] = (productRows.results ?? []).map((row) => {
    const revenue = num(row.revenue)
    const cogs = num(row.cogs)
    const profit = revenue - cogs
    return {
      productId: row.product_id,
      name: row.name,
      category: row.category ?? '',
      qty: num(row.qty),
      revenueMinor: revenue,
      cogsMinor: cogs,
      profitMinor: profit,
      marginBp: revenue > 0 ? Math.round((profit * 10000) / revenue) : null,
    }
  })

  const byCategoryMap = new Map<string, { name: string; qty: number; revenueMinor: number; profitMinor: number }>()
  for (const row of productSales) {
    const name = row.category || 'أخرى'
    const entry = byCategoryMap.get(name) ?? { name, qty: 0, revenueMinor: 0, profitMinor: 0 }
    entry.qty += row.qty
    entry.revenueMinor += row.revenueMinor
    entry.profitMinor += row.profitMinor
    byCategoryMap.set(name, entry)
  }

  // Monthly buckets over the selected range.
  const monthMap = new Map<string, { month: string; revenueMinor: number; cogsMinor: number; netProfitMinor: number }>()
  for (const day of series) {
    const month = day.date.slice(0, 7)
    const entry = monthMap.get(month) ?? { month, revenueMinor: 0, cogsMinor: 0, netProfitMinor: 0 }
    entry.revenueMinor += day.revenueMinor
    entry.cogsMinor += day.cogsMinor
    entry.netProfitMinor += day.netProfitMinor
    monthMap.set(month, entry)
  }

  const hourSales = new Map<number, { revenueMinor: number; sessions: number }>()
  for (const row of hourlyRows.results ?? []) {
    const hour = localHour(row.issued_at, settings.timezone)
    const entry = hourSales.get(hour) ?? { revenueMinor: 0, sessions: 0 }
    entry.revenueMinor += num(row.total_minor)
    entry.sessions += 1
    hourSales.set(hour, entry)
  }
  const salesByHour: HourBucket[] = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    revenueMinor: hourSales.get(hour)?.revenueMinor ?? 0,
    sessions: hourSales.get(hour)?.sessions ?? 0,
  }))

  const peakMap = new Map<number, { sessions: number; minutes: number; revenueMinor: number }>()
  for (const row of sessionsRows.results ?? []) {
    const hour = localHour(row.started_at, settings.timezone)
    const entry = peakMap.get(hour) ?? { sessions: 0, minutes: 0, revenueMinor: 0 }
    entry.sessions += 1
    entry.minutes += num(row.minutes)
    entry.revenueMinor += num(row.time_amount_minor)
    peakMap.set(hour, entry)
  }
  const peakHours = Array.from(peakMap, ([hour, value]) => ({ hour, ...value })).sort(
    (a, b) => b.sessions - a.sessions || b.minutes - a.minutes,
  )

  // Inventory analytics.
  const tracked = items.filter((item) => item.trackStock)
  const inventoryValueMinor = items.reduce((sum, item) => sum + item.inventoryValueMinor, 0)
  const fastMoving = tracked
    .filter((item) => item.soldQty > 0)
    .sort((a, b) => b.soldQty - a.soldQty)
    .slice(0, 8)
    .map((item) => ({
      id: item.id,
      name: item.name,
      soldQty: item.soldQty,
      stockQty: item.stockQty,
      daysCover: item.soldQty > 0 ? Math.round((item.stockQty / item.soldQty) * range.days) : null,
    }))
  const slowMoving = tracked
    .filter((item) => item.stockQty > 0 && item.soldQty === 0)
    .sort((a, b) => b.inventoryValueMinor - a.inventoryValueMinor)
    .slice(0, 12)
    .map((item) => ({
      id: item.id,
      name: item.name,
      stockQty: item.stockQty,
      inventoryValueMinor: item.inventoryValueMinor,
      lastPurchaseDate: item.lastPurchaseDate,
    }))
  const lowStock = tracked
    .filter((item) => item.stockQty > 0 && item.stockQty <= item.lowStockLevel)
    .map((item) => ({ id: item.id, name: item.name, stockQty: item.stockQty, lowStockLevel: item.lowStockLevel }))
  const outOfStock = tracked
    .filter((item) => item.stockQty <= 0)
    .map((item) => ({ id: item.id, name: item.name, lastPurchaseDate: item.lastPurchaseDate }))
  const overstocked = tracked
    .filter((item) => {
      if (item.stockQty <= 0) return false
      if (item.soldQty === 0) return item.stockQty >= 12
      const daysCover = (item.stockQty / item.soldQty) * range.days
      return item.stockQty >= 12 && daysCover > 60
    })
    .sort((a, b) => b.inventoryValueMinor - a.inventoryValueMinor)
    .slice(0, 10)
    .map((item) => ({
      id: item.id,
      name: item.name,
      stockQty: item.stockQty,
      soldQty: item.soldQty,
      inventoryValueMinor: item.inventoryValueMinor,
      daysCover: item.soldQty > 0 ? Math.round((item.stockQty / item.soldQty) * range.days) : null,
    }))
  const costIncreased = items
    .filter((item) => item.costIncreased)
    .sort((a, b) => (b.costChangeBp ?? 0) - (a.costChangeBp ?? 0))
    .map((item) => ({
      id: item.id,
      name: item.name,
      previousCostMicros: item.previousCostMicros ?? 0,
      latestCostMicros: item.latestCostMicros ?? 0,
      avgCostMicros: item.avgCostMicros,
      costChangeBp: item.costChangeBp,
      priceMinor: item.priceMinor,
      marginBp: item.marginBp,
    }))

  const expiring = purchasesAll
    .filter((purchase) => purchase.expirationDate && !purchase.voidedAt)
    .map((purchase) => ({
      productId: purchase.productId,
      productName: purchase.productName,
      expirationDate: purchase.expirationDate as string,
      daysLeft: daysBetween(today, purchase.expirationDate as string),
      totalUnits: purchase.totalUnits,
      purchaseDate: purchase.purchaseDate,
    }))
    .filter((entry) => entry.daysLeft <= 30)
    .sort((a, b) => a.daysLeft - b.daysLeft)
    .slice(0, 20)

  const valueByDay = new Map<string, number>()
  for (const row of movementRows.results ?? []) {
    const day = localDate(settings, new Date(row.created_at))
    valueByDay.set(day, (valueByDay.get(day) ?? 0) + num(row.value_delta_minor))
  }
  let running = num(openingValue?.total)
  const inventoryValueSeries = series.map((day) => {
    running += valueByDay.get(day.date) ?? 0
    return { date: day.date, inventoryValueMinor: running }
  })

  const adjustments = (adjustmentRows.results ?? []).map((row) => ({
    id: row.id,
    productId: row.product_id,
    productName: row.product_name ?? '',
    qtyDelta: num(row.qty_delta),
    valueDeltaMinor: num(row.value_delta_minor),
    qtyAfter: num(row.qty_after),
    note: row.note,
    actorName: row.actor_name ?? '',
    createdAt: row.created_at,
  }))
  const stockLossMinor = adjustments
    .filter((entry) => entry.qtyDelta < 0)
    .reduce((sum, entry) => sum + Math.min(0, entry.valueDeltaMinor), 0)

  // PlayStation operations.
  const activeDevices = (deviceStatusRows.results ?? [])
    .filter((row) => row.status === 'available')
    .reduce((sum, row) => sum + num(row.n), 0)
  const maintenanceDevices = (deviceStatusRows.results ?? [])
    .filter((row) => row.status === 'maintenance')
    .reduce((sum, row) => sum + num(row.n), 0)
  const retiredDevices = (deviceStatusRows.results ?? [])
    .filter((row) => row.status === 'retired')
    .reduce((sum, row) => sum + num(row.n), 0)
  const availableMinutesPerDevice = range.days * 24 * 60
  const consoles = (consoleRows.results ?? []).map((row) => ({
    id: row.id,
    label: row.label,
    typeCode: row.type_code,
    typeName: row.type_name,
    sessions: num(row.sessions),
    minutes: num(row.minutes),
    revenueMinor: num(row.amount),
    utilizationBp:
      availableMinutesPerDevice > 0
        ? Math.round((num(row.minutes) * 10000) / availableMinutesPerDevice)
        : 0,
  }))
  const totalSessionMinutes = consoles.reduce((sum, row) => sum + row.minutes, 0)
  const fleetCapacityMinutes = activeDevices * availableMinutesPerDevice
  const utilizationBp =
    fleetCapacityMinutes > 0 ? Math.round((totalSessionMinutes * 10000) / fleetCapacityMinutes) : 0

  return {
    today,
    range,
    series,
    productSales,
    monthly: Array.from(monthMap.values()),
    salesByHour,
    shifts: (shiftRows.results ?? []).map((row) => ({
      id: row.shift_id,
      openedAt: row.opened_at,
      closedAt: row.closed_at,
      status: row.status,
      staffName: row.staff_name ?? '',
      netMinor: num(row.net),
    })),
    categories: Array.from(byCategoryMap.values()).sort((a, b) => b.revenueMinor - a.revenueMinor),
    activity: {
      playTimeRevenueMinor: current.playTimeRevenueMinor,
      sessionItemsRevenueMinor: Math.max(0, current.sessionRevenueMinor - current.playTimeRevenueMinor),
      counterRevenueMinor: current.orderRevenueMinor,
      sessionRevenueMinor: current.sessionRevenueMinor,
      orderRevenueMinor: current.orderRevenueMinor,
      sessionCogsMinor: current.sessionCogsMinor,
      cafeCogsMinor: current.cafeCogsMinor,
    },
    inventory: {
      items,
      summary: {
        totalItems: items.length,
        trackedItems: tracked.length,
        totalStockUnits: tracked.reduce((sum, item) => sum + item.stockQty, 0),
        inventoryValueMinor,
        lowStockCount: lowStock.length,
        outOfStockCount: outOfStock.length,
        stockLossMinor,
      },
      fastMoving,
      slowMoving,
      lowStock,
      outOfStock,
      overstocked,
      costIncreased,
      expiring,
      valueSeries: inventoryValueSeries,
      adjustments,
    },
    playstation: {
      sessions: current.sessionsCount,
      billedMinutes: current.billedMinutes,
      timeRevenueMinor: current.playTimeRevenueMinor,
      activeDevices,
      maintenanceDevices,
      retiredDevices,
      utilizationBp,
      availableMinutesPerDevice,
      consoles,
      peakHours: peakHours.slice(0, 8),
      byType: (typeRows.results ?? []).map((row) => ({
        code: row.code,
        name: row.name,
        sessions: num(row.sessions),
        minutes: num(row.minutes),
        revenueMinor: num(row.amount),
      })),
    },
  }
}

function buildAlerts(analytics: Awaited<ReturnType<typeof loadAnalytics>>, current: PeriodMetrics): FinanceAlert[] {
  const alerts: FinanceAlert[] = []
  for (const item of analytics.inventory.outOfStock.slice(0, 10))
    alerts.push({ severity: 'danger', code: 'out_of_stock', data: { productName: item.name } })
  for (const item of analytics.inventory.lowStock.slice(0, 10))
    alerts.push({
      severity: 'warn',
      code: 'low_stock',
      data: { productName: item.name, stockQty: item.stockQty, lowStockLevel: item.lowStockLevel },
    })
  for (const batch of analytics.inventory.expiring.slice(0, 8))
    alerts.push({
      severity: batch.daysLeft < 0 ? 'danger' : 'warn',
      code: batch.daysLeft < 0 ? 'expired' : 'expiring',
      data: {
        productName: batch.productName,
        expirationDate: batch.expirationDate,
        daysLeft: batch.daysLeft,
        totalUnits: batch.totalUnits,
      },
    })
  for (const item of analytics.inventory.costIncreased.slice(0, 8))
    alerts.push({
      severity: 'info',
      code: 'cost_increased',
      data: { productName: item.name, costChangeBp: item.costChangeBp },
    })
  for (const item of analytics.inventory.items
    .filter((entry) => entry.trackStock && entry.marginBp !== null && entry.marginBp < 0)
    .slice(0, 8))
    alerts.push({
      severity: 'danger',
      code: 'loss_item',
      data: { productName: item.name, marginBp: item.marginBp },
    })
  if (current.outstandingMinor > 0)
    alerts.push({ severity: 'warn', code: 'outstanding', data: { amountMinor: current.outstandingMinor } })
  return alerts
}

function buildRecommendations(
  settings: SettingsRow,
  analytics: Awaited<ReturnType<typeof loadAnalytics>>,
  current: PeriodMetrics,
  previous: PeriodMetrics,
): Recommendation[] {
  const out: Recommendation[] = []
  const fmt = (minor: number) => moneyText(settings, minor)
  const days = analytics.range.days
  const rangeDays = Math.max(1, days)
  const confidenceForDays = (): 'high' | 'moderate' | 'limited' =>
    days >= 21 ? 'high' : days >= 7 ? 'moderate' : 'limited'

  // Inventory: fast-moving item that will run out soon.
  for (const item of analytics.inventory.items) {
    if (!item.trackStock || item.soldQty <= 0) continue
    const dailyRate = item.soldQty / rangeDays
    const daysCover = dailyRate > 0 ? item.stockQty / dailyRate : Infinity
    if (daysCover > 7 || item.stockQty <= 0) continue
    const weeklyNeed = Math.max(1, Math.ceil(dailyRate * 7))
    out.push({
      id: `reorder:${item.id}`,
      area: 'inventory',
      severity: daysCover <= 2 ? 'high' : 'medium',
      confidence: confidenceForDays(),
      finding: `«${item.name}» ينفد قريبًا من المخزون.`,
      evidence: `المتبقي ${item.stockQty} وحدة، والمبيعات ${item.soldQty} وحدة خلال ${days} يومًا (معدل ${dailyRate.toFixed(1)} وحدة يوميًا، تكفي نحو ${Math.max(0, Math.floor(daysCover))} يوم).`,
      explanation: 'نفاد صنف مطلوب يوقف مبيعاته حتى وصول طلب جديد، ويحوّل الزبائن إلى بديل.',
      recommendation: `اطلب نحو ${Math.max(weeklyNeed, item.lowStockLevel || 0)} وحدة لتغطية أسبوع قادم، بعد مراجعة الكمية مع المورد.`,
      expectedImpact: `حماية مبيعات يومية تقارب ${fmt(Math.round(dailyRate * item.profitPerUnitMinor))} من الربح إن استمر الطلب بالمعدل الحالي.`,
    })
  }

  // Inventory: slow-moving stock.
  for (const item of analytics.inventory.slowMoving.slice(0, 5)) {
    out.push({
      id: `slow:${item.id}`,
      area: 'inventory',
      severity: 'low',
      confidence: 'moderate',
      finding: `«${item.name}» راكد في المخزون بدون مبيعات.`,
      evidence: `يوجد ${item.stockQty} وحدة بقيمة ${fmt(item.inventoryValueMinor)}، ولم تُبع أي وحدة خلال ${days} يومًا.`,
      explanation: 'المخزون الراكد يحتجز رأس المال وقد تنتهي صلاحيته قبل بيعه.',
      recommendation: 'راجع سعر البيع أو اعرضه ضمن عرض أو خفّض كمية الشراء القادمة لهذا الصنف.',
      expectedImpact: `تحرير مخزون بقيمة ${fmt(item.inventoryValueMinor)} عند تصريفه.`,
    })
  }

  // Inventory: cost increased.
  for (const item of analytics.inventory.costIncreased.slice(0, 5)) {
    const previousCost = item.previousCostMicros / 1_000_000
    const latestCost = item.latestCostMicros / 1_000_000
    out.push({
      id: `cost:${item.id}`,
      area: 'inventory',
      severity: 'medium',
      confidence: item.previousCostMicros > 0 ? 'high' : 'limited',
      finding: `تكلفة شراء «${item.name}» ارتفعت.`,
      evidence: `تكلفة الوحدة ارتفعت من ${moneyText(settings, Math.round(previousCost))} إلى ${moneyText(settings, Math.round(latestCost))} (${item.costChangeBp !== null ? (item.costChangeBp / 100).toFixed(1) : '0'}%).`,
      explanation: 'ارتفاع التكلفة يقلص هامش الربح إن بقي سعر البيع ثابتًا.',
      recommendation: 'راجع سعر البيع أو المورد. النظام لا يغيّر الأسعار تلقائيًا؛ القرار للإدارة.',
      expectedImpact: null,
    })
  }

  // Inventory: loss or low margin items with sales.
  for (const item of analytics.inventory.items) {
    if (item.soldQty <= 0 || item.marginBp === null) continue
    if (item.marginBp < 0) {
      out.push({
        id: `loss:${item.id}`,
        area: 'inventory',
        severity: 'high',
        confidence: confidenceForDays(),
        finding: `«${item.name}» يُباع بخسارة.`,
        evidence: `سعر البيع ${fmt(item.priceMinor)} وتكلفة الوحدة ${fmt(item.unitCostMinor)}، أي خسارة ${fmt(Math.abs(item.profitPerUnitMinor))} للوحدة، و${item.soldQty} وحدة مباعة خلال الفترة.`,
        explanation: 'كل عملية بيع لهذا الصنف تزيد الخسارة.',
        recommendation: 'راجع سعر البيع أو التكلفة فورًا، وأوقف الشراء بهذه التكلفة حتى اعتماد السعر.',
        expectedImpact: `إيقاف خسارة ${fmt(Math.abs(item.profitMinor))} على مبيعات الفترة إن عُدّل السعر أو التكلفة.`,
      })
    } else if (item.marginBp < 2000) {
      out.push({
        id: `lowmargin:${item.id}`,
        area: 'inventory',
        severity: 'low',
        confidence: confidenceForDays(),
        finding: `هامش ربح «${item.name}» منخفض.`,
        evidence: `هامش الربح ${(item.marginBp / 100).toFixed(1)}% (ربح ${fmt(item.profitPerUnitMinor)} للوحدة) على ${item.soldQty} وحدة.`,
        explanation: 'الهامش المنخفض يترك أثرًا محدودًا في تغطية المصروفات الثابتة.',
        recommendation: 'قارن السعر بالسوق وراجع تكلفة الشراء قبل تثبيت السعر.',
        expectedImpact: null,
      })
    }
  }

  // Financial: revenue down against previous period.
  if (previous.revenueMinor > 0) {
    const revenueShift = changeBp(current.revenueMinor, previous.revenueMinor)
    if (revenueShift !== null && revenueShift <= -1000) {
      out.push({
        id: 'revenue_down',
        area: 'financial',
        severity: 'high',
        confidence: previous.receiptsCount >= 5 ? 'high' : 'moderate',
        finding: 'الإيراد انخفض مقارنة بالفترة السابقة.',
        evidence: `الإيراد ${fmt(current.revenueMinor)} مقابل ${fmt(previous.revenueMinor)} في الفترة السابقة (${(revenueShift / 100).toFixed(1)}%).`,
        explanation: 'انخفاض الإيراد يقلص الربح الإجمالي وقدرته على تغطية المصروفات الثابتة.',
        recommendation: 'راجع الأيام الأقل إيرادًا وساعات الذروة، واقترح عروضًا في الأوقات الهادئة.',
        expectedImpact: null,
      })
    }
  }

  // Financial: expenses up.
  if (previous.operatingExpensesMinor > 0) {
    const expenseShift = changeBp(current.operatingExpensesMinor, previous.operatingExpensesMinor)
    if (expenseShift !== null && expenseShift >= 1500) {
      out.push({
        id: 'expenses_up',
        area: 'financial',
        severity: 'medium',
        confidence: previous.expensesByCategory.length > 0 ? 'high' : 'moderate',
        finding: 'المصروفات التشغيلية ارتفعت مقارنة بالفترة السابقة.',
        evidence: `المصروفات ${fmt(current.operatingExpensesMinor)} مقابل ${fmt(previous.operatingExpensesMinor)} (${(expenseShift / 100).toFixed(1)}%).`,
        explanation: 'ارتفاع المصروفات يخفض صافي الربح حتى لو بقي الإيراد ثابتًا.',
        recommendation: 'راجع أكبر بند مصروف وحدد ما إذا كان متكررًا أم استثنائيًا.',
        expectedImpact: null,
      })
    }
  }

  // Financial: one expense category dominates.
  if (current.operatingExpensesMinor > 0 && current.expensesByCategory.length > 1) {
    const top = current.expensesByCategory
      .filter((entry) => entry.category !== 'inventory_purchase')
      .sort((a, b) => b.amountMinor - a.amountMinor)[0]
    if (top && top.amountMinor * 100 >= current.operatingExpensesMinor * 40) {
      const share = Math.round((top.amountMinor * 100) / current.operatingExpensesMinor)
      out.push({
        id: `expense_category:${top.category}`,
        area: 'financial',
        severity: 'low',
        confidence: 'moderate',
        finding: `بند «${expenseCategoryAr[top.category] ?? top.category}» يشكل نسبة كبيرة من المصروفات.`,
        evidence: `${fmt(top.amountMinor)} من أصل ${fmt(current.operatingExpensesMinor)} مصروفات تشغيلية (${share}%).`,
        explanation: 'تركيز المصروفات في بند واحد يجعل الربح حساسًا لأي زيادة فيه.',
        recommendation: 'راجع هذا البند وابحث عن بديل أو خطة لتقليل استهلاكه.',
        expectedImpact: null,
      })
    }
  }

  // Financial: high revenue low profit product.
  const topRevenue = [...analytics.productSales].sort((a, b) => b.revenueMinor - a.revenueMinor).slice(0, 5)
  for (const row of topRevenue) {
    if (row.marginBp === null || row.marginBp >= 1500 || row.cogsMinor <= 0) continue
    out.push({
      id: `highrev:${row.productId ?? row.name}`,
      area: 'financial',
      severity: 'medium',
      confidence: 'moderate',
      finding: `«${row.name}» يحقق مبيعات كبيرة بربح قليل.`,
      evidence: `إيراد ${fmt(row.revenueMinor)} من ${row.qty} وحدة، وتكلفة ${fmt(row.cogsMinor)}، وربح ${fmt(row.profitMinor)} (هامش ${(row.marginBp / 100).toFixed(1)}%).`,
      explanation: 'المبيعات الكبيرة لا تعني ربحًا كبيرًا إذا كانت التكلفة قريبة من السعر.',
      recommendation: 'راجع السعر أو حجم العبوة أو المورد لهذا الصنف.',
      expectedImpact: null,
    })
  }

  // Financial: activity contribution.
  if (current.revenueMinor > 0) {
    const playShare = Math.round((current.playTimeRevenueMinor * 100) / current.revenueMinor)
    if (playShare >= 5) {
      const dimension = playShare >= 70 ? 'أكثر' : playShare <= 30 ? 'أقل' : 'متوازن'
      out.push({
        id: 'activity_share',
        area: 'financial',
        severity: 'low',
        confidence: 'moderate',
        finding: `مساهمة وقت اللعب في الإيراد ${dimension} من المتوسط.`,
        evidence: `وقت اللعب ${fmt(current.playTimeRevenueMinor)} من إجمالي ${fmt(current.revenueMinor)} إيرادًا (${playShare}%)، ومبيعات الكافيه من الجلسات ${fmt(Math.max(0, current.sessionRevenueMinor - current.playTimeRevenueMinor))}.`,
        explanation: 'معرفة مصدر الإيراد تساعد في توجيه العروض والتسعير.',
        recommendation:
          playShare >= 70
            ? 'شجّع بيع المشروبات والإضافات داخل الجلسات لرفع الربح.'
            : 'راجع أسعار الوقت وساعات الذروة لرفع مساهمة أجهزة البلايستيشن.',
        expectedImpact: null,
      })
    }
  }

  // Operational: peak usage.
  if (analytics.playstation.peakHours.length > 0 && analytics.playstation.sessions >= 3) {
    const peak = analytics.playstation.peakHours[0]!
    out.push({
      id: 'peak_hours',
      area: 'operational',
      severity: 'low',
      confidence: 'moderate',
      finding: `ذروة استخدام الأجهزة تبدأ الساعة ${String(peak.hour).padStart(2, '0')}:00.`,
      evidence: `${peak.sessions} جلسة و${peak.minutes} دقيقة لعب بدأت في هذه الساعة خلال الفترة (${analytics.playstation.sessions} جلسة إجمالًا).`,
      explanation: 'تركيز الطلب في ساعات محددة قد يترك زبائن بدون جهاز في الذروة وأجهزة فارغة في غيرها.',
      recommendation: 'ضع موظفًا إضافيًا أو عرضًا خاصًا في الذروة، وعروضًا في الساعات الهادئة.',
      expectedImpact: null,
    })
  }

  // Operational: underused console.
  if (analytics.playstation.consoles.length >= 2) {
    const sorted = [...analytics.playstation.consoles].sort((a, b) => a.minutes - b.minutes)
    const lowest = sorted[0]!
    const average =
      analytics.playstation.consoles.reduce((sum, row) => sum + row.minutes, 0) /
      analytics.playstation.consoles.length
    if (average > 0 && lowest.minutes < average * 0.5) {
      out.push({
        id: `console:${lowest.id}`,
        area: 'operational',
        severity: 'low',
        confidence: 'moderate',
        finding: `«${lowest.label}» أقل استخدامًا من بقية الأجهزة.`,
        evidence: `${lowest.minutes} دقيقة لعب مقابل متوسط ${Math.round(average)} دقيقة للأجهزة الأخرى (${lowest.sessions} جلسة، إيراد ${fmt(lowest.revenueMinor)}).`,
        explanation: 'الجهاز قليل الاستخدام يمثل طاقة غير مستغلة.',
        recommendation: 'تحقق من حالته وأعرضه في الحجوزات أو ضع عليه عرضًا في الساعات الهادئة.',
        expectedImpact: null,
      })
    }
  }

  // Operational: unusually low revenue days in longer ranges.
  if (days >= 7) {
    const activeDays = analytics.series.filter(
      (day) => day.revenueMinor > 0 || day.cogsMinor > 0 || day.operatingExpensesMinor > 0,
    )
    if (activeDays.length >= 3) {
      const average = activeDays.reduce((sum, day) => sum + day.revenueMinor, 0) / activeDays.length
      const lowDays = analytics.series.filter((day) => average > 0 && day.revenueMinor < average * 0.5)
      if (lowDays.length > 0) {
        const example = lowDays.sort((a, b) => a.revenueMinor - b.revenueMinor)[0]!
        out.push({
          id: 'low_days',
          area: 'operational',
          severity: 'low',
          confidence: 'limited',
          finding: `${lowDays.length} يوم بإيراد أقل من نصف المتوسط.`,
          evidence: `متوسط الأيام النشطة ${fmt(Math.round(average))}، وأقل يوم ${example.date} بإيراد ${fmt(example.revenueMinor)}.`,
          explanation: 'الأيام الهادئة تخفض ربح الفترة كاملة.',
          recommendation: 'راجع الحجوزات والفعاليات في تلك الأيام وفكّر بعروض محددة لها.',
          expectedImpact: null,
        })
      }
    }
  }

  const order = { high: 0, medium: 1, low: 2 }
  return out.sort((a, b) => order[a.severity] - order[b.severity]).slice(0, 14)
}

// ---------------------------------------------------------------------------
// Expense records
// ---------------------------------------------------------------------------

type ExpenseRow = {
  id: string
  title: string
  amount_minor: number
  category: string
  expense_date: string
  payment_method: string
  description: string | null
  attachment_key: string | null
  attachment_name: string | null
  attachment_type: string | null
  recorded_by: string
  recorded_by_name: string | null
  created_at: string
  updated_at: string
  deleted_at: string | null
}

const EXPENSE_SELECT = `SELECT e.id, e.title, e.amount_minor, e.category, e.expense_date,
       e.payment_method, e.description, e.attachment_key, e.attachment_name,
       e.attachment_type, e.recorded_by, s.full_name AS recorded_by_name,
       e.created_at, e.updated_at, e.deleted_at
  FROM finance_expenses e
  LEFT JOIN staff s ON s.id = e.recorded_by`

const expenseView = (row: ExpenseRow) => ({
  id: row.id,
  title: row.title,
  amountMinor: row.amount_minor,
  category: row.category,
  expenseDate: row.expense_date,
  paymentMethod: row.payment_method,
  description: row.description,
  hasAttachment: Boolean(row.attachment_key),
  attachmentName: row.attachment_name,
  attachmentType: row.attachment_type,
  recordedBy: row.recorded_by_name ?? '',
  recordedById: row.recorded_by,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  deletedAt: row.deleted_at,
})

async function loadExpenses(
  db: D1Database,
  filters: { from?: string; to?: string; category?: string; includeDeleted?: boolean },
) {
  const where: string[] = []
  const binds: unknown[] = []
  if (!filters.includeDeleted) where.push('e.deleted_at IS NULL')
  if (filters.from) {
    where.push('e.expense_date >= ?')
    binds.push(filters.from)
  }
  if (filters.to) {
    where.push('e.expense_date <= ?')
    binds.push(filters.to)
  }
  if (filters.category) {
    where.push('e.category = ?')
    binds.push(filters.category)
  }
  const rows = await db
    .prepare(
      `${EXPENSE_SELECT}
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY e.expense_date DESC, e.created_at DESC
       LIMIT 1000`,
    )
    .bind(...binds)
    .all<ExpenseRow>()
  return (rows.results ?? []).map(expenseView)
}

// ---------------------------------------------------------------------------
// Manual entries for actions that happened outside the portal
// ---------------------------------------------------------------------------

type ManualEntryRow = {
  id: string
  entry_date: string
  description: string
  activity: string
  paid_minor: number
  received_minor: number
  recorded_by: string
  recorded_by_name: string | null
  created_at: string
  deleted_at: string | null
}

const MANUAL_SELECT = `SELECT m.id, m.entry_date, m.description, m.activity,
       m.paid_minor, m.received_minor, m.recorded_by, s.full_name AS recorded_by_name,
       m.created_at, m.deleted_at
  FROM finance_manual_entries m
  LEFT JOIN staff s ON s.id = m.recorded_by`

const manualView = (row: ManualEntryRow) => ({
  id: row.id,
  entryDate: row.entry_date,
  description: row.description,
  activity: row.activity === 'devices' ? 'devices' : 'cafe',
  paidMinor: row.paid_minor,
  receivedMinor: row.received_minor,
  remainingMinor: Math.max(0, row.paid_minor - row.received_minor),
  recordedBy: row.recorded_by_name ?? '',
  createdAt: row.created_at,
})

async function loadManualEntries(
  db: D1Database,
  filters: { from?: string; to?: string },
): Promise<ReturnType<typeof manualView>[]> {
  const where: string[] = ['m.deleted_at IS NULL']
  const binds: unknown[] = []
  if (filters.from) {
    where.push('m.entry_date >= ?')
    binds.push(filters.from)
  }
  if (filters.to) {
    where.push('m.entry_date <= ?')
    binds.push(filters.to)
  }
  const rows = await db
    .prepare(
      `${MANUAL_SELECT}
       WHERE ${where.join(' AND ')}
       ORDER BY m.entry_date DESC, m.created_at DESC
       LIMIT 500`,
    )
    .bind(...binds)
    .all<ManualEntryRow>()
  return (rows.results ?? []).map(manualView)
}

const RECEIPT_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'application/pdf'])
const RECEIPT_MAX = 1_500_000

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

export function registerFinance(app: Hono<AppContext>) {
  const expenseUploadLimit = bodyLimit({
    maxSize: RECEIPT_MAX + 64 * 1024,
    onError: (c) => fail(c, 413, 'file_size', 'Keep the attachment under 1.5 MB.'),
  })

  app.get('/api/finance/dashboard', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can read financial data.')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const resolved = resolveFinanceRange(
      settings,
      c.req.query('preset'),
      c.req.query('from'),
      c.req.query('to'),
    )
    if (!resolved.ok) return fail(c, 400, 'range', resolved.message)
    const { range } = resolved
    const [current, previous] = await Promise.all([
      computePeriod(c.env.DB, range.from, range.to, range.startIso, range.endIso),
      computePeriod(c.env.DB, range.previous.from, range.previous.to, range.previous.startIso, range.previous.endIso),
    ])
    const series = await computeDailySeries(c.env.DB, range)
    const [analytics, manualRows, periodPurchases] = await Promise.all([
      loadAnalytics(c.env.DB, settings, range, current, series),
      loadManualEntries(c.env.DB, { from: range.from, to: range.to }),
      listPurchases(c.env.DB, { from: range.from, to: range.to, includeVoided: false, limit: 2000 }),
    ])
    const recommendations = buildRecommendations(settings, analytics, current, previous)
    const purchasedMap = new Map<
      string,
      { productId: string; productName: string; units: number; totalCostMinor: number; purchasesCount: number; lastPurchaseDate: string }
    >()
    for (const purchase of periodPurchases) {
      const entry = purchasedMap.get(purchase.productId) ?? {
        productId: purchase.productId,
        productName: purchase.productName,
        units: 0,
        totalCostMinor: 0,
        purchasesCount: 0,
        lastPurchaseDate: purchase.purchaseDate,
      }
      entry.units += purchase.totalUnits
      entry.totalCostMinor += purchase.totalCostMinor
      entry.purchasesCount += 1
      if (purchase.purchaseDate > entry.lastPurchaseDate) entry.lastPurchaseDate = purchase.purchaseDate
      purchasedMap.set(purchase.productId, entry)
    }
    return c.json({
      cafeName: settings.cafe_name,
      today: localDate(settings),
      timezone: settings.timezone,
      generatedAt: new Date().toISOString(),
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
      range: {
        from: range.from,
        to: range.to,
        days: range.days,
        preset: range.preset,
        previousFrom: range.previous.from,
        previousTo: range.previous.to,
      },
      current,
      previous,
      series,
      inventory: analytics.inventory.summary,
      topProducts: [...analytics.productSales].sort((a, b) => b.profitMinor - a.profitMinor).slice(0, 5),
      bottomProducts: [...analytics.productSales]
        .filter((row) => row.qty > 0)
        .sort((a, b) => a.profitMinor - b.profitMinor)
        .slice(0, 5),
      alerts: buildAlerts(analytics, current),
      recommendations,
      manual: {
        paidMinor: current.manualPaidMinor,
        receivedMinor: current.manualReceivedMinor,
        remainingMinor: current.manualUnpaidMinor,
        entries: manualRows,
      },
      purchasedItems: Array.from(purchasedMap.values()).sort((a, b) => b.totalCostMinor - a.totalCostMinor),
    })
  })

  app.get('/api/finance/pnl', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can read the profit and loss report.')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const resolved = resolveFinanceRange(
      settings,
      c.req.query('preset'),
      c.req.query('from'),
      c.req.query('to'),
    )
    if (!resolved.ok) return fail(c, 400, 'range', resolved.message)
    const { range } = resolved
    const activity = c.req.query('activity')
    const filter = activity === 'playstation' || activity === 'cafe' ? activity : 'all'
    const metrics = await computePeriod(c.env.DB, range.from, range.to, range.startIso, range.endIso)
    const revenue =
      filter === 'playstation'
        ? metrics.sessionRevenueMinor + metrics.manualDevicesPaidMinor
        : filter === 'cafe'
          ? metrics.orderRevenueMinor + metrics.manualCafePaidMinor
          : metrics.revenueMinor
    const cogs =
      filter === 'playstation'
        ? metrics.sessionCogsMinor
        : filter === 'cafe'
          ? metrics.cafeCogsMinor
          : metrics.cogsMinor
    const gross = revenue - cogs
    const playstationRevenue = metrics.sessionRevenueMinor + metrics.manualDevicesPaidMinor
    const playstationCogs = metrics.sessionCogsMinor
    const playstationProfit = playstationRevenue - playstationCogs
    const cafeRevenue = metrics.orderRevenueMinor + metrics.manualCafePaidMinor
    const cafeCogs = metrics.cafeCogsMinor
    const cafeProfit = cafeRevenue - cafeCogs
    return c.json({
      cafeName: settings.cafe_name,
      generatedAt: new Date().toISOString(),
      timezone: settings.timezone,
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
      range: { from: range.from, to: range.to, days: range.days, preset: range.preset },
      activity: filter,
      totals: {
        revenueMinor: revenue,
        cogsMinor: cogs,
        grossProfitMinor: gross,
        grossMarginBp: revenue > 0 ? Math.round((gross * 10000) / revenue) : null,
        operatingExpensesMinor: metrics.operatingExpensesMinor,
        netProfitMinor: filter === 'all' ? gross - metrics.operatingExpensesMinor : null,
        netMarginBp:
          filter === 'all' && revenue > 0
            ? Math.round(((gross - metrics.operatingExpensesMinor) * 10000) / revenue)
            : null,
        playTimeRevenueMinor: metrics.playTimeRevenueMinor,
        cafeItemsRevenueMinor: metrics.cafeItemsRevenueMinor,
        adjustmentsMinor: metrics.adjustmentsMinor,
        sessionCogsMinor: metrics.sessionCogsMinor,
        cafeCogsMinor: metrics.cafeCogsMinor,
        inventoryPurchasesMinor: metrics.inventoryPurchasesMinor,
        inventoryPurchaseExpensesMinor: metrics.inventoryPurchaseExpensesMinor,
        refundsMinor: metrics.refundsMinor,
        manualPaidMinor: metrics.manualPaidMinor,
        manualReceivedMinor: metrics.manualReceivedMinor,
      },
      breakdown: {
        playstation: {
          revenueMinor: playstationRevenue,
          playTimeMinor: metrics.playTimeRevenueMinor,
          cafeItemsMinor: Math.max(0, playstationRevenue - metrics.playTimeRevenueMinor),
          cogsMinor: playstationCogs,
          grossProfitMinor: playstationProfit,
        },
        cafe: {
          revenueMinor: cafeRevenue,
          cogsMinor: cafeCogs,
          grossProfitMinor: cafeProfit,
        },
        total: {
          revenueMinor: playstationRevenue + cafeRevenue,
          cogsMinor: playstationCogs + cafeCogs,
          grossProfitMinor: playstationProfit + cafeProfit,
        },
      },
      operatingExpenses: metrics.expensesByCategory.filter(
        (entry) => entry.category !== 'inventory_purchase',
      ),
      inventoryPurchaseExpensesMinor: metrics.inventoryPurchaseExpensesMinor,
    })
  })

  app.get('/api/finance/analytics', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can read analytics.')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const resolved = resolveFinanceRange(
      settings,
      c.req.query('preset'),
      c.req.query('from'),
      c.req.query('to'),
    )
    if (!resolved.ok) return fail(c, 400, 'range', resolved.message)
    const { range } = resolved
    const [current, previous] = await Promise.all([
      computePeriod(c.env.DB, range.from, range.to, range.startIso, range.endIso),
      computePeriod(c.env.DB, range.previous.from, range.previous.to, range.previous.startIso, range.previous.endIso),
    ])
    const series = await computeDailySeries(c.env.DB, range)
    const analytics = await loadAnalytics(c.env.DB, settings, range, current, series)
    const categoryFilter = (c.req.query('category') ?? '').trim()
    const productFilter = (c.req.query('product') ?? '').trim()
    let productSales = analytics.productSales
    if (categoryFilter) productSales = productSales.filter((row) => row.category === categoryFilter)
    if (productFilter) productSales = productSales.filter((row) => row.productId === productFilter)
    return c.json({
      cafeName: settings.cafe_name,
      today: analytics.today,
      timezone: settings.timezone,
      generatedAt: new Date().toISOString(),
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
      range: {
        from: range.from,
        to: range.to,
        days: range.days,
        preset: range.preset,
        previousFrom: range.previous.from,
        previousTo: range.previous.to,
      },
      current,
      previous,
      series,
      productSales,
      categories: analytics.categories,
      monthly: analytics.monthly,
      salesByHour: analytics.salesByHour,
      shifts: analytics.shifts,
      activity: analytics.activity,
      inventory: analytics.inventory,
      playstation: analytics.playstation,
      alerts: buildAlerts(analytics, current),
      recommendations: buildRecommendations(settings, analytics, current, previous),
    })
  })

  app.get('/api/finance/recommendations', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can read recommendations.')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const resolved = resolveFinanceRange(
      settings,
      c.req.query('preset'),
      c.req.query('from'),
      c.req.query('to'),
    )
    if (!resolved.ok) return fail(c, 400, 'range', resolved.message)
    const { range } = resolved
    const [current, previous] = await Promise.all([
      computePeriod(c.env.DB, range.from, range.to, range.startIso, range.endIso),
      computePeriod(c.env.DB, range.previous.from, range.previous.to, range.previous.startIso, range.previous.endIso),
    ])
    const series = await computeDailySeries(c.env.DB, range)
    const analytics = await loadAnalytics(c.env.DB, settings, range, current, series)
    return c.json({
      generatedAt: new Date().toISOString(),
      range: { from: range.from, to: range.to, days: range.days },
      recommendations: buildRecommendations(settings, analytics, current, previous),
      alerts: buildAlerts(analytics, current),
    })
  })

  app.get('/api/finance/reports', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can read financial reports.')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const kind = (c.req.query('kind') ?? 'daily').trim()
    const resolved = resolveFinanceRange(
      settings,
      c.req.query('preset') ?? (kind === 'daily' ? 'today' : 'month'),
      c.req.query('from'),
      c.req.query('to'),
    )
    if (!resolved.ok) return fail(c, 400, 'range', resolved.message)
    const { range } = resolved
    const base = {
      cafeName: settings.cafe_name,
      kind,
      generatedAt: new Date().toISOString(),
      timezone: settings.timezone,
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
      range: { from: range.from, to: range.to, days: range.days, preset: range.preset },
    }
    const [current, previous] = await Promise.all([
      computePeriod(c.env.DB, range.from, range.to, range.startIso, range.endIso),
      computePeriod(c.env.DB, range.previous.from, range.previous.to, range.previous.startIso, range.previous.endIso),
    ])
    const series = await computeDailySeries(c.env.DB, range)

    if (kind === 'daily') return c.json({ ...base, monthly: false, rows: series, totals: current })
    if (kind === 'monthly') {
      const map = new Map<
        string,
        {
          month: string
          revenueMinor: number
          cogsMinor: number
          grossProfitMinor: number
          operatingExpensesMinor: number
          netProfitMinor: number
          inventoryPurchasesMinor: number
        }
      >()
      for (const day of series) {
        const month = day.date.slice(0, 7)
        const entry = map.get(month) ?? {
          month,
          revenueMinor: 0,
          cogsMinor: 0,
          grossProfitMinor: 0,
          operatingExpensesMinor: 0,
          netProfitMinor: 0,
          inventoryPurchasesMinor: 0,
        }
        entry.revenueMinor += day.revenueMinor
        entry.cogsMinor += day.cogsMinor
        entry.grossProfitMinor += day.grossProfitMinor
        entry.operatingExpensesMinor += day.operatingExpensesMinor
        entry.netProfitMinor += day.netProfitMinor
        entry.inventoryPurchasesMinor += day.inventoryPurchasesMinor
        map.set(month, entry)
      }
      return c.json({ ...base, monthly: true, rows: Array.from(map.values()), totals: current })
    }
    if (kind === 'pnl') {
      return c.json({
        ...base,
        activity: 'all',
        totals: current,
        previous,
        breakdown: {
          playstation: {
            revenueMinor: current.sessionRevenueMinor + current.manualDevicesPaidMinor,
            playTimeMinor: current.playTimeRevenueMinor,
            cafeItemsMinor: Math.max(0, current.sessionRevenueMinor - current.playTimeRevenueMinor),
            cogsMinor: current.sessionCogsMinor,
            grossProfitMinor:
              current.sessionRevenueMinor + current.manualDevicesPaidMinor - current.sessionCogsMinor,
          },
          cafe: {
            revenueMinor: current.orderRevenueMinor + current.manualCafePaidMinor,
            cogsMinor: current.cafeCogsMinor,
            grossProfitMinor:
              current.orderRevenueMinor + current.manualCafePaidMinor - current.cafeCogsMinor,
          },
          total: {
            revenueMinor: current.revenueMinor,
            cogsMinor: current.sessionCogsMinor + current.cafeCogsMinor,
            grossProfitMinor: current.grossProfitMinor,
          },
        },
        operatingExpenses: current.expensesByCategory.filter(
          (entry) => entry.category !== 'inventory_purchase',
        ),
        inventoryPurchaseExpensesMinor: current.inventoryPurchaseExpensesMinor,
      })
    }
    if (kind === 'products') {
      const items = await loadInventoryItems(c.env.DB, range)
      const analytics = await loadAnalytics(c.env.DB, settings, range, current, series)
      return c.json({ ...base, items, productSales: analytics.productSales, totals: current })
    }
    if (kind === 'inventory') {
      const items = (await loadInventoryItems(c.env.DB, range)).filter((item) => item.trackStock)
      const valueMinor = items.reduce((sum, item) => sum + item.inventoryValueMinor, 0)
      return c.json({ ...base, items, totals: { inventoryValueMinor: valueMinor, trackedItems: items.length } })
    }
    if (kind === 'purchases') {
      const purchases = await listPurchases(c.env.DB, {
        from: range.from,
        to: range.to,
        includeVoided: true,
        limit: 2000,
      })
      return c.json({
        ...base,
        purchases,
        totals: {
          count: purchases.filter((entry) => !entry.voidedAt).length,
          totalUnits: purchases.filter((entry) => !entry.voidedAt).reduce((sum, entry) => sum + entry.totalUnits, 0),
          totalCostMinor: purchases
            .filter((entry) => !entry.voidedAt)
            .reduce((sum, entry) => sum + entry.totalCostMinor, 0),
        },
      })
    }
    if (kind === 'expenses') {
      const expenses = await loadExpenses(c.env.DB, { from: range.from, to: range.to })
      return c.json({
        ...base,
        expenses,
        totals: {
          count: expenses.length,
          totalMinor: expenses.reduce((sum, entry) => sum + entry.amountMinor, 0),
          byCategory: current.expensesByCategory,
        },
      })
    }
    if (kind === 'sales' || kind === 'ps') {
      const analytics = await loadAnalytics(c.env.DB, settings, range, current, series)
      return c.json({
        ...base,
        totals: current,
        series,
        productSales: analytics.productSales,
        categories: analytics.categories,
        salesByHour: analytics.salesByHour,
        shifts: analytics.shifts,
        activity: analytics.activity,
        playstation: analytics.playstation,
        inventory: analytics.inventory,
        previous,
      })
    }
    return fail(c, 400, 'kind', 'Unknown report kind.')
  })

  // ----- Manual entries (unregistered actions) -----

  app.get('/api/finance/manual-entries', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can read manual entries.')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    const resolved = resolveFinanceRange(
      settings,
      c.req.query('preset'),
      c.req.query('from'),
      c.req.query('to'),
    )
    if (!resolved.ok) return fail(c, 400, 'range', resolved.message)
    const { range } = resolved
    const entries = await loadManualEntries(c.env.DB, { from: range.from, to: range.to })
    return c.json({
      entries,
      totals: {
        paidMinor: entries.reduce((sum, entry) => sum + entry.paidMinor, 0),
        receivedMinor: entries.reduce((sum, entry) => sum + entry.receivedMinor, 0),
        remainingMinor: entries.reduce((sum, entry) => sum + entry.remainingMinor, 0),
      },
      range: { from: range.from, to: range.to },
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
    })
  })

  app.post('/api/finance/manual-entries', async (c) => {
    const staff = c.get('staff')
    if (!canManage(staff)) return fail(c, 403, 'role', 'Only an admin can add manual entries.')
    const body = await c.req.json().catch(() => null)
    if (!body) return fail(c, 400, 'body', 'Send the entry details.')
    const entryDate = typeof body.entryDate === 'string' ? body.entryDate.trim() : ''
    const description = typeof body.description === 'string' ? body.description.trim() : ''
    const activity = body.activity === 'devices' ? 'devices' : body.activity === 'cafe' ? 'cafe' : ''
    const paidMinor = Number(body.paidMinor)
    const receivedMinor = Number(body.receivedMinor ?? 0)
    if (!isDate(entryDate)) return fail(c, 400, 'date', 'Use YYYY-MM-DD for the entry date.')
    if (description.length < 1 || description.length > 120)
      return fail(c, 400, 'title', 'Enter a short description.')
    if (!activity) return fail(c, 400, 'category', 'Pick the activity: café or devices.')
    if (!Number.isInteger(paidMinor) || paidMinor <= 0 || paidMinor > 1_000_000_000)
      return fail(c, 400, 'amount', 'Enter a valid paid value.')
    if (!Number.isInteger(receivedMinor) || receivedMinor < 0 || receivedMinor > 1_000_000_000)
      return fail(c, 400, 'amount', 'Enter a valid received amount.')
    const id = crypto.randomUUID()
    const now = nowIso()
    await c.env.DB.prepare(
      `INSERT INTO finance_manual_entries
         (id, entry_date, description, activity, paid_minor, received_minor, recorded_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(id, entryDate, description, activity, paidMinor, receivedMinor, staff.id, now)
      .run()
    await audit(c, 'finance.manual_create', 'finance_manual_entries', id, null, {
      entryDate,
      description,
      activity,
      paidMinor,
      receivedMinor,
      recordedBy: staff.full_name,
    })
    const row = await c.env.DB.prepare(`${MANUAL_SELECT} WHERE m.id = ?`).bind(id).first<ManualEntryRow>()
    return c.json({ entry: row ? manualView(row) : null }, 201)
  })

  app.delete('/api/finance/manual-entries/:id', async (c) => {
    const staff = c.get('staff')
    if (staff.role !== 'superadmin')
      return fail(c, 403, 'role', 'Only the owner can delete a manual entry.')
    const id = c.req.param('id')
    const before = await c.env.DB.prepare(`${MANUAL_SELECT} WHERE m.id = ?`)
      .bind(id)
      .first<ManualEntryRow>()
    if (!before || before.deleted_at) return fail(c, 404, 'not_found', 'Entry not found.')
    const now = nowIso()
    await c.env.DB.prepare(
      'UPDATE finance_manual_entries SET deleted_at = ?, deleted_by = ? WHERE id = ?',
    )
      .bind(now, staff.id, id)
      .run()
    await audit(c, 'finance.manual_delete', 'finance_manual_entries', id, manualView(before), {
      deleted: true,
    })
    return c.json({ removed: true })
  })

  // ----- Expenses -----

  app.get('/api/finance/expenses', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can read expenses.')
    const settings = await getSettings(c.env.DB)
    if (!settings) return fail(c, 503, 'settings', 'Settings are missing.')
    let bounds: { from: string; to: string }
    if (c.req.query('preset')) {
      const resolved = resolveFinanceRange(
        settings,
        c.req.query('preset'),
        c.req.query('from'),
        c.req.query('to'),
      )
      if (!resolved.ok) return fail(c, 400, 'range', resolved.message)
      bounds = { from: resolved.range.from, to: resolved.range.to }
    } else {
      const plain = resolveDateBounds(settings, c.req.query('from'), c.req.query('to'), 30)
      if (!plain.ok) return fail(c, 400, 'range', plain.message)
      bounds = { from: plain.from, to: plain.to }
    }
    const category = (c.req.query('category') ?? '').trim()
    if (category && !isExpenseCategory(category))
      return fail(c, 400, 'category', 'Pick a valid expense category.')
    const expenses = await loadExpenses(c.env.DB, {
      from: bounds.from,
      to: bounds.to,
      category: category || undefined,
    })
    const byCategory = new Map<string, { category: string; amountMinor: number; count: number }>()
    for (const entry of expenses) {
      const row = byCategory.get(entry.category) ?? { category: entry.category, amountMinor: 0, count: 0 }
      row.amountMinor += entry.amountMinor
      row.count += 1
      byCategory.set(entry.category, row)
    }
    return c.json({
      expenses,
      today: localDate(settings),
      range: { from: bounds.from, to: bounds.to },
      totals: {
        count: expenses.length,
        totalMinor: expenses.reduce((sum, entry) => sum + entry.amountMinor, 0),
        byCategory: Array.from(byCategory.values()).sort((a, b) => b.amountMinor - a.amountMinor),
      },
      categories: EXPENSE_CATEGORIES,
      currency: { symbol: settings.currency_symbol, decimals: settings.currency_decimals },
      canDelete: c.get('staff').role === 'superadmin',
    })
  })

  app.post('/api/finance/expenses', async (c) => {
    const staff = c.get('staff')
    if (!canManage(staff)) return fail(c, 403, 'role', 'Only an admin can record expenses.')
    const body = await c.req.json().catch(() => null)
    const parsed = parseExpenseBody(body, null)
    if (!parsed.ok) return fail(c, parsed.status ?? 400, parsed.code, parsed.message)
    const id = crypto.randomUUID()
    const now = nowIso()
    await c.env.DB.prepare(
      `INSERT INTO finance_expenses
         (id, title, amount_minor, category, expense_date, payment_method, description,
          recorded_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        id,
        parsed.value.title,
        parsed.value.amountMinor,
        parsed.value.category,
        parsed.value.expenseDate,
        parsed.value.paymentMethod,
        parsed.value.description,
        staff.id,
        now,
        now,
      )
      .run()
    await audit(c, 'expense.create', 'finance_expenses', id, null, {
      ...parsed.value,
      recordedBy: staff.full_name,
    })
    const row = await c.env.DB.prepare(`${EXPENSE_SELECT} WHERE e.id = ?`).bind(id).first<ExpenseRow>()
    return c.json({ expense: row ? expenseView(row) : null }, 201)
  })

  app.patch('/api/finance/expenses/:id', async (c) => {
    const staff = c.get('staff')
    if (!canManage(staff)) return fail(c, 403, 'role', 'Only an admin can edit expenses.')
    const id = c.req.param('id')
    const before = await c.env.DB.prepare(`${EXPENSE_SELECT} WHERE e.id = ?`).bind(id).first<ExpenseRow>()
    if (!before || before.deleted_at) return fail(c, 404, 'expense', 'Expense not found.')
    const body = await c.req.json().catch(() => null)
    if (!body) return fail(c, 400, 'body', 'Send the changes.')
    const parsed = parseExpenseBody(
      {
        title: body.title ?? before.title,
        amountMinor: body.amountMinor ?? before.amount_minor,
        category: body.category ?? before.category,
        expenseDate: body.expenseDate ?? before.expense_date,
        paymentMethod: body.paymentMethod ?? before.payment_method,
        description: body.description === undefined ? before.description : body.description,
      },
      null,
    )
    if (!parsed.ok) return fail(c, parsed.status ?? 400, parsed.code, parsed.message)
    const now = nowIso()
    await c.env.DB.prepare(
      `UPDATE finance_expenses
          SET title = ?, amount_minor = ?, category = ?, expense_date = ?,
              payment_method = ?, description = ?, updated_at = ?
        WHERE id = ? AND deleted_at IS NULL`,
    )
      .bind(
        parsed.value.title,
        parsed.value.amountMinor,
        parsed.value.category,
        parsed.value.expenseDate,
        parsed.value.paymentMethod,
        parsed.value.description,
        now,
        id,
      )
      .run()
    await audit(c, 'expense.update', 'finance_expenses', id, expenseView(before), parsed.value)
    const row = await c.env.DB.prepare(`${EXPENSE_SELECT} WHERE e.id = ?`).bind(id).first<ExpenseRow>()
    return c.json({ expense: row ? expenseView(row) : null })
  })

  app.delete('/api/finance/expenses/:id', async (c) => {
    const staff = c.get('staff')
    if (staff.role !== 'superadmin')
      return fail(c, 403, 'role', 'Only the owner can delete an expense.')
    const id = c.req.param('id')
    const before = await c.env.DB.prepare(`${EXPENSE_SELECT} WHERE e.id = ?`).bind(id).first<ExpenseRow>()
    if (!before || before.deleted_at) return fail(c, 404, 'expense', 'Expense not found.')
    const body = await c.req.json().catch(() => null)
    const reason =
      typeof body?.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 200)
        : null
    const now = nowIso()
    await c.env.DB.prepare(
      'UPDATE finance_expenses SET deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ?',
    )
      .bind(now, staff.id, now, id)
      .run()
    await audit(c, 'expense.delete', 'finance_expenses', id, expenseView(before), {
      deleted: true,
      reason,
    })
    return c.json({ removed: true })
  })

  app.post('/api/finance/expenses/:id/receipt', expenseUploadLimit, async (c) => {
    const staff = c.get('staff')
    if (!canManage(staff)) return fail(c, 403, 'role', 'Only an admin can attach receipts.')
    if (!c.env.FILES) return fail(c, 503, 'files', 'File storage is not configured.')
    const id = c.req.param('id')
    const expense = await c.env.DB.prepare(
      'SELECT id, attachment_key, deleted_at FROM finance_expenses WHERE id = ?',
    )
      .bind(id)
      .first<{ id: string; attachment_key: string | null; deleted_at: string | null }>()
    if (!expense || expense.deleted_at) return fail(c, 404, 'expense', 'Expense not found.')
    let form: FormData
    try {
      form = await c.req.formData()
    } catch {
      return fail(c, 400, 'file', 'Send the attachment as form data.')
    }
    const file = form.get('file')
    if (!(file instanceof File)) return fail(c, 400, 'file', 'Pick a file.')
    if (!RECEIPT_TYPES.has(file.type))
      return fail(c, 400, 'file_type', 'Pick a PNG, JPEG, WebP or PDF file.')
    if (file.size > RECEIPT_MAX) return fail(c, 413, 'file_size', 'Keep the attachment under 1.5 MB.')
    const key = `finance/expenses/${id}/${crypto.randomUUID()}`
    await c.env.FILES.put(key, await file.arrayBuffer(), {
      httpMetadata: { contentType: file.type, cacheControl: 'private, max-age=300' },
    })
    if (expense.attachment_key) await c.env.FILES.delete(expense.attachment_key)
    const now = nowIso()
    await c.env.DB.prepare(
      `UPDATE finance_expenses
          SET attachment_key = ?, attachment_name = ?, attachment_type = ?, updated_at = ?
        WHERE id = ?`,
    )
      .bind(key, file.name.slice(0, 160), file.type, now, id)
      .run()
    await audit(c, 'expense.receipt', 'finance_expenses', id, { key: expense.attachment_key }, { key, name: file.name, size: file.size })
    return c.json({ hasAttachment: true, attachmentName: file.name.slice(0, 160), attachmentType: file.type })
  })

  app.get('/api/finance/expenses/:id/receipt', async (c) => {
    if (!canManage(c.get('staff')))
      return fail(c, 403, 'role', 'Only an admin can read expense receipts.')
    if (!c.env.FILES) return fail(c, 503, 'files', 'File storage is not configured.')
    const id = c.req.param('id')
    const expense = await c.env.DB.prepare(
      'SELECT attachment_key, attachment_type, attachment_name FROM finance_expenses WHERE id = ?',
    )
      .bind(id)
      .first<{ attachment_key: string | null; attachment_type: string | null; attachment_name: string | null }>()
    if (!expense?.attachment_key) return fail(c, 404, 'file', 'This expense has no attachment.')
    const object = await c.env.FILES.get(expense.attachment_key)
    if (!object) return fail(c, 404, 'file', 'The attachment file is missing.')
    return new Response(object.body, {
      headers: {
        'Content-Type': expense.attachment_type || 'application/octet-stream',
        'Content-Disposition': `inline; filename="${encodeURIComponent(expense.attachment_name || 'receipt')}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  })

  app.delete('/api/finance/expenses/:id/receipt', async (c) => {
    const staff = c.get('staff')
    if (!canManage(staff)) return fail(c, 403, 'role', 'Only an admin can remove receipts.')
    const id = c.req.param('id')
    const expense = await c.env.DB.prepare(
      'SELECT attachment_key FROM finance_expenses WHERE id = ? AND deleted_at IS NULL',
    )
      .bind(id)
      .first<{ attachment_key: string | null }>()
    if (!expense) return fail(c, 404, 'expense', 'Expense not found.')
    if (expense.attachment_key && c.env.FILES) await c.env.FILES.delete(expense.attachment_key)
    await c.env.DB.prepare(
      `UPDATE finance_expenses
          SET attachment_key = NULL, attachment_name = NULL, attachment_type = NULL, updated_at = ?
        WHERE id = ?`,
    )
      .bind(nowIso(), id)
      .run()
    await audit(c, 'expense.receipt_remove', 'finance_expenses', id, { key: expense.attachment_key }, null)
    return c.json({ hasAttachment: false })
  })
}

type ExpenseInput = {
  title: string
  amountMinor: number
  category: ExpenseCategory
  expenseDate: string
  paymentMethod: string
  description: string | null
}

function parseExpenseBody(
  body: Record<string, unknown> | null,
  _current: ExpenseInput | null,
):
  | { ok: true; value: ExpenseInput }
  | { ok: false; status?: number; code: string; message: string } {
  if (!body) return { ok: false, code: 'body', message: 'Send the expense details.' }
  const title = typeof body.title === 'string' ? body.title.trim() : ''
  const amountMinor = Number(body.amountMinor)
  const category = body.category
  const expenseDate = typeof body.expenseDate === 'string' ? body.expenseDate.trim() : ''
  const paymentMethod = body.paymentMethod
  const description =
    typeof body.description === 'string' && body.description.trim()
      ? body.description.trim().slice(0, 500)
      : null
  if (title.length < 1 || title.length > 120)
    return { ok: false, code: 'title', message: 'Enter the expense title.' }
  if (!Number.isInteger(amountMinor) || amountMinor <= 0 || amountMinor > 1_000_000_000)
    return { ok: false, code: 'amount', message: 'Enter a valid expense amount.' }
  if (!isExpenseCategory(category))
    return { ok: false, code: 'category', message: 'Pick a valid expense category.' }
  if (!isDate(expenseDate))
    return { ok: false, code: 'date', message: 'Use YYYY-MM-DD for the expense date.' }
  if (!isPaymentMethod(paymentMethod))
    return { ok: false, code: 'method', message: 'Pick a payment method.' }
  return {
    ok: true,
    value: { title, amountMinor, category, expenseDate, paymentMethod, description },
  }
}


