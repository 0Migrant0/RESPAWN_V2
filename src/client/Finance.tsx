import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { SessionState } from '../shared/types'
import { COST_SCALE, changeBp, packageCost, profitPerUnitMinor } from '../shared/finance'
import {
  api,
  businessDay,
  errorText,
  formatStamp,
  money,
  sessionAuthHeaders,
  toMinor,
} from './lib'

// ---------------------------------------------------------------------------
// Types (shapes returned by the finance endpoints)
// ---------------------------------------------------------------------------

type Currency = { symbol: string; decimals: number }

type PeriodMetrics = {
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
  expensesByCategory: { category: string; amountMinor: number; count: number }[]
}

type DayRow = {
  date: string
  revenueMinor: number
  itemsMinor: number
  cogsMinor: number
  grossProfitMinor: number
  operatingExpensesMinor: number
  netProfitMinor: number
  inventoryPurchasesMinor: number
}

type ProductSale = {
  productId: string | null
  name: string
  category: string
  qty: number
  revenueMinor: number
  cogsMinor: number
  profitMinor: number
  marginBp: number | null
}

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

type FinanceAlert = { severity: 'danger' | 'warn' | 'info'; code: string; data: Record<string, unknown> }

type InventorySummary = {
  totalItems: number
  trackedItems: number
  totalStockUnits: number
  inventoryValueMinor: number
  lowStockCount: number
  outOfStockCount: number
  stockLossMinor: number
}

type InventoryItem = {
  id: string
  name: string
  sku: string | null
  categoryId: string | null
  category: string
  categoryKind: string
  priceMinor: number
  available: boolean
  costMinor: number | null
  trackStock: boolean
  stockQty: number
  avgCostMicros: number
  lastCostMicros: number
  unitCostMicros: number
  unitCostMinor: number
  inventoryValueMinor: number
  lowStockLevel: number
  profitPerUnitMinor: number
  marginBp: number | null
  soldQty: number
  salesRevenueMinor: number
  cogsMinor: number
  profitMinor: number
  purchasesCount: number
  lastPurchaseDate: string | null
  latestCostMicros: number | null
  previousCostMicros: number | null
  costChangeBp: number | null
  costIncreased: boolean
}

type Purchase = {
  id: string
  productId: string
  productName: string
  supplier: string | null
  packagePriceMinor: number
  unitsPerPackage: number
  packages: number
  totalUnits: number
  totalCostMinor: number
  unitCostMicros: number
  purchaseDate: string
  expirationDate: string | null
  notes: string | null
  createdBy: string
  createdAt: string
  voidedAt: string | null
  voidedBy: string | null
  voidReason: string | null
}

type Movement = {
  id: string
  kind: string
  productName?: string
  productId?: string
  qtyDelta: number
  unitCostMicros: number
  valueDeltaMinor: number
  qtyAfter: number
  note: string | null
  actorName?: string | null
  createdAt: string
}

type InventoryCategory = { id: string; name: string; kind: string }

type InventoryData = {
  range: { from: string; to: string }
  today: string
  currency: Currency
  items: InventoryItem[]
  categories: InventoryCategory[]
  purchases: Purchase[]
  movements: Movement[]
  summary: InventorySummary
}

type ManualEntry = {
  id: string
  entryDate: string
  description: string
  activity: 'cafe' | 'devices'
  paidMinor: number
  receivedMinor: number
  remainingMinor: number
  recordedBy: string
  createdAt: string
}

type PurchasedItem = {
  productId: string
  productName: string
  units: number
  totalCostMinor: number
  purchasesCount: number
  lastPurchaseDate: string
}

type DashboardData = {
  cafeName: string
  today: string
  generatedAt: string
  currency: Currency
  range: { from: string; to: string; days: number; preset: string; previousFrom: string; previousTo: string }
  current: PeriodMetrics
  previous: PeriodMetrics
  series: DayRow[]
  inventory: InventorySummary
  topProducts: ProductSale[]
  bottomProducts: ProductSale[]
  alerts: FinanceAlert[]
  recommendations: Recommendation[]
  manual: {
    paidMinor: number
    receivedMinor: number
    remainingMinor: number
    entries: ManualEntry[]
  }
  purchasedItems: PurchasedItem[]
}

type ShiftRow = { id: string; openedAt: string; closedAt: string | null; status: string; staffName: string; netMinor: number }

type AnalyticsData = {
  cafeName: string
  today: string
  timezone: string
  generatedAt: string
  currency: Currency
  range: { from: string; to: string; days: number; preset: string; previousFrom: string; previousTo: string }
  current: PeriodMetrics
  previous: PeriodMetrics
  series: DayRow[]
  productSales: ProductSale[]
  categories: { name: string; qty: number; revenueMinor: number; profitMinor: number }[]
  monthly: { month: string; revenueMinor: number; cogsMinor: number; netProfitMinor: number }[]
  salesByHour: { hour: number; revenueMinor: number; sessions: number }[]
  shifts: ShiftRow[]
  activity: {
    playTimeRevenueMinor: number
    sessionItemsRevenueMinor: number
    counterRevenueMinor: number
    sessionRevenueMinor: number
    orderRevenueMinor: number
    sessionCogsMinor: number
    cafeCogsMinor: number
  }
  inventory: {
    items: InventoryItem[]
    summary: InventorySummary
    fastMoving: { id: string; name: string; soldQty: number; stockQty: number; daysCover: number | null }[]
    slowMoving: { id: string; name: string; stockQty: number; inventoryValueMinor: number; lastPurchaseDate: string | null }[]
    lowStock: { id: string; name: string; stockQty: number; lowStockLevel: number }[]
    outOfStock: { id: string; name: string; lastPurchaseDate: string | null }[]
    overstocked: {
      id: string
      name: string
      stockQty: number
      soldQty: number
      inventoryValueMinor: number
      daysCover: number | null
    }[]
    costIncreased: {
      id: string
      name: string
      previousCostMicros: number
      latestCostMicros: number
      avgCostMicros: number
      costChangeBp: number | null
      priceMinor: number
      marginBp: number | null
    }[]
    expiring: {
      productId: string
      productName: string
      expirationDate: string
      daysLeft: number
      totalUnits: number
      purchaseDate: string
    }[]
    valueSeries: { date: string; inventoryValueMinor: number }[]
    adjustments: {
      id: string
      productId: string
      productName: string
      qtyDelta: number
      valueDeltaMinor: number
      qtyAfter: number
      note: string | null
      actorName: string
      createdAt: string
    }[]
  }
  playstation: {
    sessions: number
    billedMinutes: number
    timeRevenueMinor: number
    activeDevices: number
    maintenanceDevices: number
    retiredDevices: number
    utilizationBp: number
    availableMinutesPerDevice: number
    consoles: {
      id: string
      label: string
      typeCode: string
      typeName: string
      sessions: number
      minutes: number
      revenueMinor: number
      utilizationBp: number
    }[]
    peakHours: { hour: number; sessions: number; minutes: number; revenueMinor: number }[]
    byType: { code: string; name: string; sessions: number; minutes: number; revenueMinor: number }[]
  }
  alerts: FinanceAlert[]
  recommendations: Recommendation[]
}

type PnlData = {
  cafeName: string
  generatedAt: string
  currency: Currency
  range: { from: string; to: string; days: number; preset: string }
  activity: 'all' | 'playstation' | 'cafe'
  totals: {
    revenueMinor: number
    cogsMinor: number
    grossProfitMinor: number
    grossMarginBp: number | null
    operatingExpensesMinor: number
    netProfitMinor: number | null
    netMarginBp: number | null
    playTimeRevenueMinor: number
    cafeItemsRevenueMinor: number
    adjustmentsMinor: number
    sessionCogsMinor: number
    cafeCogsMinor: number
    inventoryPurchasesMinor: number
    inventoryPurchaseExpensesMinor: number
    refundsMinor: number
  }
  breakdown: {
    playstation: { revenueMinor: number; playTimeMinor: number; cafeItemsMinor: number; cogsMinor: number; grossProfitMinor: number }
    cafe: { revenueMinor: number; cogsMinor: number; grossProfitMinor: number }
    total: { revenueMinor: number; cogsMinor: number; grossProfitMinor: number }
  }
  operatingExpenses: { category: string; amountMinor: number; count: number }[]
  inventoryPurchaseExpensesMinor: number
}

type Expense = {
  id: string
  title: string
  amountMinor: number
  category: string
  expenseDate: string
  paymentMethod: string
  description: string | null
  hasAttachment: boolean
  attachmentName: string | null
  attachmentType: string | null
  recordedBy: string
  createdAt: string
  updatedAt: string
}

type ExpensesData = {
  expenses: Expense[]
  today: string
  range: { from: string; to: string }
  totals: {
    count: number
    totalMinor: number
    byCategory: { category: string; amountMinor: number; count: number }[]
  }
  categories: string[]
  currency: Currency
  canDelete: boolean
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

const EXPENSE_CATEGORY_AR: Record<string, string> = {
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

const METHOD_AR: Record<string, string> = {
  cash: 'نقدًا',
  ewallet: 'محفظة إلكترونية',
  card: 'بطاقة',
  transfer: 'حوالة',
  other: 'أخرى',
}

const MOVEMENT_KIND_AR: Record<string, string> = {
  purchase: 'شراء',
  purchase_void: 'إلغاء شراء',
  sale: 'بيع',
  void: 'إلغاء بند',
  cancel: 'إلغاء طلب/جلسة',
  delete_receipt: 'حذف فاتورة',
  restore: 'تراجع عن حذف',
  adjustment: 'تسوية مخزون',
}

const amt = (minor: number, currency: Currency) => money(minor, currency.symbol, currency.decimals)

function costText(micros: number, currency: Currency): string {
  const unit = micros / COST_SCALE
  const major = unit / 10 ** currency.decimals
  return `${major.toLocaleString('en-US', {
    minimumFractionDigits: currency.decimals,
    maximumFractionDigits: Math.max(currency.decimals, 4),
  })} ${currency.symbol}`
}

function pctText(bp: number | null): string {
  if (bp === null || !Number.isFinite(bp)) return '—'
  return `${(bp / 100).toFixed(1)}%`
}

function localToday(): string {
  return businessDay()
}

function rangeQuery(preset: string, from: string, to: string): string | null {
  if (preset === 'custom') {
    if (!from || !to) return null
    return `preset=custom&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
  }
  return `preset=${encodeURIComponent(preset)}`
}

function downloadCsv(filename: string, rows: (string | number)[][]) {
  const csv = rows
    .map((row) =>
      row
        .map((cell) => {
          const text = String(cell ?? '')
          return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
        })
        .join(','),
    )
    .join('\r\n')
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

// ---------------------------------------------------------------------------
// Charts (lightweight SVG, no dependency)
// ---------------------------------------------------------------------------

function compactNumber(value: number, decimals: number): string {
  const major = value / 10 ** decimals
  if (Math.abs(major) >= 1_000_000) return `${(major / 1_000_000).toFixed(1)}M`
  if (Math.abs(major) >= 1000) return `${(major / 1000).toFixed(1)}K`
  return major.toLocaleString('en-US', { maximumFractionDigits: major % 1 === 0 ? 0 : 2 })
}

function LineChart({
  dates,
  series,
  currency,
  height = 210,
}: {
  dates: string[]
  series: { label: string; color: string; values: number[] }[]
  currency: Currency
  height?: number
}) {
  const width = 660
  const padLeft = 46
  const padRight = 12
  const padTop = 14
  const padBottom = 24
  const allValues = series.flatMap((entry) => entry.values)
  const hasData = allValues.some((value) => value !== 0)
  if (!dates.length || !hasData)
    return <p className="muted tiny fin-empty">لا توجد بيانات في هذه الفترة بعد.</p>
  const maxRaw = Math.max(...allValues, 0)
  const minRaw = Math.min(...allValues, 0)
  const max = maxRaw === minRaw ? maxRaw + 1 : maxRaw
  const min = minRaw
  const innerW = width - padLeft - padRight
  const innerH = height - padTop - padBottom
  const x = (index: number) => padLeft + (dates.length <= 1 ? innerW / 2 : (index / (dates.length - 1)) * innerW)
  const y = (value: number) => padTop + innerH - ((value - min) / (max - min || 1)) * innerH
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => min + (max - min) * ratio)
  const labelIndexes = Array.from(new Set([0, Math.floor((dates.length - 1) / 2), dates.length - 1]))
  return (
    <div className="fin-chart">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="مخطط زمني">
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={padLeft} x2={width - padRight} y1={y(tick)} y2={y(tick)} className="fin-grid-line" />
            <text x={padLeft - 6} y={y(tick) + 3} textAnchor="end" className="fin-axis-text">
              {compactNumber(tick, currency.decimals)}
            </text>
          </g>
        ))}
        {labelIndexes.map((index) => (
          <text key={index} x={x(index)} y={height - 6} textAnchor="middle" className="fin-axis-text">
            {dates[index]?.slice(5)}
          </text>
        ))}
        {series.map((entry) =>
          entry.values.length ? (
            <polyline
              key={entry.label}
              fill="none"
              stroke={entry.color}
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={entry.values.map((value, index) => `${x(index)},${y(value)}`).join(' ')}
            />
          ) : null,
        )}
        {series.map((entry) =>
          entry.values.map((value, index) =>
            value !== 0 ? (
              <circle key={`${entry.label}-${index}`} cx={x(index)} cy={y(value)} r="3" fill={entry.color}>
                <title>{`${entry.label} · ${dates[index]} · ${amt(value, currency)}`}</title>
              </circle>
            ) : null,
          ),
        )}
      </svg>
      <div className="fin-legend">
        {series.map((entry) => (
          <span key={entry.label}>
            <i style={{ background: entry.color }} />
            {entry.label}
          </span>
        ))}
      </div>
    </div>
  )
}

function BarList({
  rows,
  empty = 'لا توجد بيانات بعد.',
}: {
  rows: { label: string; value: number; display: string; tone?: 'good' | 'bad' | 'muted' }[]
  empty?: string
}) {
  const max = Math.max(...rows.map((row) => Math.abs(row.value)), 0)
  if (!rows.length || max === 0) return <p className="muted tiny fin-empty">{empty}</p>
  return (
    <div className="fin-bars">
      {rows.map((row, index) => (
        <div className="fin-bar-row" key={`${row.label}-${index}`} title={`${row.label}: ${row.display}`}>
          <span className="fin-bar-label">{row.label}</span>
          <span className="fin-bar-track">
            <span
              className={`fin-bar-fill ${row.tone ?? ''}`}
              style={{ width: `${Math.max(2, (Math.abs(row.value) / max) * 100)}%` }}
            />
          </span>
          <span className="fin-bar-value" dir="ltr">
            {row.display}
          </span>
        </div>
      ))}
    </div>
  )
}

function ColumnChart({
  rows,
  currency,
  empty = 'لا توجد بيانات بعد.',
}: {
  rows: { label: string; value: number; tip?: string }[]
  currency: Currency
  empty?: string
}) {
  const max = Math.max(...rows.map((row) => row.value), 0)
  if (!rows.length || max === 0) return <p className="muted tiny fin-empty">{empty}</p>
  return (
    <div className="fin-columns" role="img" aria-label="أعمدة">
      {rows.map((row) => (
        <div className="fin-column" key={row.label} title={row.tip ?? `${row.label}: ${amt(row.value, currency)}`}>
          <span className="fin-column-bar" style={{ height: `${Math.max(3, (row.value / max) * 100)}%` }} />
          <span className="fin-column-label">{row.label}</span>
        </div>
      ))}
    </div>
  )
}

function Delta({ current, previous, invert = false }: { current: number; previous: number; invert?: boolean }) {
  const change = changeBp(current, previous)
  if (change === null) return <span className="fin-delta flat">—</span>
  const up = change > 0
  const good = invert ? !up : up
  const tone = change === 0 ? 'flat' : good ? 'up' : 'down'
  return (
    <span className={`fin-delta ${tone}`} dir="ltr">
      {up ? '▲' : change < 0 ? '▼' : '•'} {Math.abs(change / 100).toFixed(1)}%
    </span>
  )
}

function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (page: number) => void }) {
  if (pages <= 1) return null
  return (
    <div className="fin-pager no-print">
      <button type="button" className="quiet tiny-btn" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        السابق
      </button>
      <span className="muted tiny" dir="ltr">
        {page} / {pages}
      </span>
      <button type="button" className="quiet tiny-btn" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        التالي
      </button>
    </div>
  )
}

function AlertBanner({ alert, currency }: { alert: FinanceAlert; currency: Currency }) {
  const d = alert.data
  const name = typeof d.productName === 'string' ? d.productName : ''
  let text = ''
  if (alert.code === 'out_of_stock') text = `«${name}» نفد من المخزون.`
  else if (alert.code === 'low_stock')
    text = `«${name}» مخزونه منخفض: ${String(d.stockQty)} (حد التنبيه ${String(d.lowStockLevel)}).`
  else if (alert.code === 'expiring')
    text = `«${name}» تنتهي صلاحية دفعته بعد ${String(d.daysLeft)} يوم (${String(d.expirationDate)}).`
  else if (alert.code === 'expired')
    text = `«${name}» انتهت صلاحية دفعته بتاريخ ${String(d.expirationDate)}.`
  else if (alert.code === 'cost_increased')
    text = `تكلفة «${name}» ارتفعت ${((Number(d.costChangeBp) || 0) / 100).toFixed(1)}% عن الشراء السابق.`
  else if (alert.code === 'loss_item') text = `«${name}» يُباع بخسارة (الهامش ${pctText(Number(d.marginBp))}).`
  else if (alert.code === 'outstanding')
    text = `مبالغ مستحقة على جلسات مغلقة غير محصّلة: ${amt(Number(d.amountMinor) || 0, currency)}.`
  return <li className={`fin-alert ${alert.severity}`}>{text}</li>
}

function RecommendationCard({ rec }: { rec: Recommendation }) {
  const areaAr = rec.area === 'inventory' ? 'مخزون' : rec.area === 'financial' ? 'مالية' : 'تشغيل'
  const confidenceAr =
    rec.confidence === 'high' ? 'ثقة عالية' : rec.confidence === 'moderate' ? 'ثقة متوسطة' : 'ثقة محدودة'
  const severityAr = rec.severity === 'high' ? 'أولوية عالية' : rec.severity === 'medium' ? 'أولوية متوسطة' : 'أولوية منخفضة'
  return (
    <article className={`fin-rec ${rec.severity}`}>
      <header>
        <span className="fin-rec-area">{areaAr}</span>
        <span className={`fin-rec-conf ${rec.confidence}`}>{confidenceAr}</span>
        <span className="fin-rec-sev">{severityAr}</span>
      </header>
      <h4>{rec.finding}</h4>
      <dl>
        <div><dt>الدليل</dt><dd>{rec.evidence}</dd></div>
        <div><dt>لماذا يهم</dt><dd>{rec.explanation}</dd></div>
        <div><dt>التوصية</dt><dd>{rec.recommendation}</dd></div>
        {rec.expectedImpact && <div><dt>الأثر المتوقع</dt><dd>{rec.expectedImpact}</dd></div>}
      </dl>
      <p className="muted tiny">توصية إرشادية فقط — لا يغيّر النظام الأسعار أو المشتريات تلقائيًا.</p>
    </article>
  )
}

// ---------------------------------------------------------------------------
// Range bar
// ---------------------------------------------------------------------------

const PRESETS: { key: string; label: string }[] = [
  { key: 'today', label: 'اليوم' },
  { key: 'yesterday', label: 'أمس' },
  { key: 'week', label: 'آخر ٧ أيام' },
  { key: 'month', label: 'هذا الشهر' },
  { key: 'custom', label: 'فترة مخصصة' },
]

function RangeBar({
  preset,
  from,
  to,
  onPreset,
  onFrom,
  onTo,
}: {
  preset: string
  from: string
  to: string
  onPreset: (preset: string) => void
  onFrom: (value: string) => void
  onTo: (value: string) => void
}) {
  return (
    <div className="fin-range no-print">
      <div className="segmented fin-presets">
        {PRESETS.map((item) => (
          <button
            key={item.key}
            type="button"
            className={preset === item.key ? 'active' : ''}
            onClick={() => onPreset(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {preset === 'custom' && (
        <div className="fin-range-dates">
          <label>
            من
            <input type="date" value={from} max={to || undefined} onChange={(e) => onFrom(e.target.value)} />
          </label>
          <label>
            إلى
            <input type="date" value={to} min={from || undefined} onChange={(e) => onTo(e.target.value)} />
          </label>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

function KpiCard({
  label,
  value,
  hint,
  current,
  previous,
  invert,
  tone,
}: {
  label: string
  value: string
  hint?: string
  current?: number
  previous?: number
  invert?: boolean
  tone?: 'good' | 'bad'
}) {
  return (
    <div className={`fin-kpi ${tone ?? ''}`}>
      <span className="fin-kpi-label">{label}</span>
      <strong dir="ltr">{value}</strong>
      <div className="fin-kpi-foot">
        {current !== undefined && previous !== undefined && (
          <Delta current={current} previous={previous} invert={invert} />
        )}
        {hint && <span className="muted tiny">{hint}</span>}
      </div>
    </div>
  )
}

function ManualEntryDialog({
  currency,
  onClose,
  onSaved,
}: {
  currency: Currency
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const [entryDate, setEntryDate] = useState(localToday())
  const [description, setDescription] = useState('')
  const [activity, setActivity] = useState<'cafe' | 'devices'>('cafe')
  const [paid, setPaid] = useState('')
  const [received, setReceived] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save(event: React.FormEvent) {
    event.preventDefault()
    const paidMinor = toMinor(paid || '0', currency.decimals)
    const receivedMinor = toMinor(received || '0', currency.decimals)
    if (!description.trim()) return setError('اكتب وصف الحركة.')
    if (paidMinor <= 0) return setError('أدخل قيمة مدفوعة أكبر من صفر.')
    if (receivedMinor < 0) return setError('أدخل مبلغًا مستلمًا صحيحًا.')
    setBusy(true)
    setError('')
    try {
      await api('/api/finance/manual-entries', {
        method: 'POST',
        body: JSON.stringify({
          entryDate,
          description: description.trim(),
          activity,
          paidMinor,
          receivedMinor,
        }),
      })
      await onSaved()
      onClose()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="إضافة مبلغ غير مسجل">
      <form className="modal" onSubmit={save}>
        <div className="section-head">
          <div>
            <h3>إضافة مبلغ غير مسجل</h3>
            <p className="muted tiny">سجّل حركة حصلت خارج البوابة: القيمة المدفوعة والمبلغ المستلم.</p>
          </div>
          <button type="button" className="quiet tiny-btn" onClick={onClose} disabled={busy}>إغلاق</button>
        </div>
        <div className="form-grid">
          <label>
            التاريخ
            <input type="date" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} required />
          </label>
          <label>
            النشاط
            <select className="select" value={activity} onChange={(e) => setActivity(e.target.value as 'cafe' | 'devices')}>
              <option value="cafe">الكافيه</option>
              <option value="devices">الأجهزة (البلايستيشن)</option>
            </select>
          </label>
          <label className="wide">
            البيان
            <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={120} required placeholder="مثال: طلب كاشير غير مسجل" />
          </label>
          <label>
            المبلغ المدفوع ({currency.symbol})
            <input type="number" min={0} step={currency.decimals ? 0.01 : 1} dir="ltr" value={paid} onChange={(e) => setPaid(e.target.value)} required />
          </label>
          <label>
            المبلغ المستلم ({currency.symbol})
            <input type="number" min={0} step={currency.decimals ? 0.01 : 1} dir="ltr" value={received} onChange={(e) => setReceived(e.target.value)} required />
            <small>اتركه صفرًا إن لم يُستلم المبلغ بعد.</small>
          </label>
        </div>
        {error && <p role="alert" className="error" style={{ marginTop: 12 }}>{error}</p>}
        <div className="form-actions">
          <button type="button" className="quiet" onClick={onClose} disabled={busy}>إلغاء</button>
          <button className="primary" disabled={busy}>{busy ? 'جارٍ الحفظ…' : 'حفظ الحركة'}</button>
        </div>
      </form>
    </div>
  )
}

function OverviewSection({ query, currency, isOwner }: { query: string; currency: Currency; isOwner: boolean }) {
  const [data, setData] = useState<DashboardData | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [manualOpen, setManualOpen] = useState(false)
  const [busyManual, setBusyManual] = useState('')

  const load = useCallback(async () => {
    setBusy(true)
    setError('')
    try {
      setData(await api<DashboardData>(`/api/finance/dashboard?${query}`))
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }, [query])

  useEffect(() => {
    void load()
  }, [load])

  if (error && !data) return <p role="alert" className="error">{error}</p>
  if (!data) return <p className="muted">{busy ? 'جارٍ تحميل المؤشرات المالية…' : 'اختر الفترة.'}</p>

  const cur = data.current
  const prev = data.previous
  const revenueRows: { label: string; value: number; display: string; tone?: 'good' | 'bad' | 'muted' }[] = [
    { label: 'وقت اللعب في البلايستيشن', value: cur.playTimeRevenueMinor, display: amt(cur.playTimeRevenueMinor, currency) },
    {
      label: 'مبيعات الكافيه داخل الجلسات',
      value: Math.max(0, cur.sessionRevenueMinor - cur.playTimeRevenueMinor),
      display: amt(Math.max(0, cur.sessionRevenueMinor - cur.playTimeRevenueMinor), currency),
    },
    { label: 'طلبات الكاشير والسفري', value: cur.orderRevenueMinor, display: amt(cur.orderRevenueMinor, currency) },
  ]
  if (cur.manualPaidMinor > 0)
    revenueRows.push({
      label: 'مبالغ غير مسجلة',
      value: cur.manualPaidMinor,
      display: amt(cur.manualPaidMinor, currency),
      tone: 'good' as const,
    })
  if (cur.adjustmentsMinor !== 0)
    revenueRows.push({
      label: 'خصومات وتسويات وضريبة',
      value: Math.abs(cur.adjustmentsMinor),
      display: amt(cur.adjustmentsMinor, currency),
      tone: 'muted' as const,
    })
  const expenseRows = cur.expensesByCategory
    .filter((entry) => entry.category !== 'inventory_purchase')
    .map((entry) => ({
      label: EXPENSE_CATEGORY_AR[entry.category] ?? entry.category,
      value: entry.amountMinor,
      display: amt(entry.amountMinor, currency),
    }))
  const devicesPaid = cur.sessionRevenueMinor + cur.manualDevicesPaidMinor
  const devicesProfit = devicesPaid - cur.sessionCogsMinor
  const cafePaid = cur.orderRevenueMinor + cur.manualCafePaidMinor
  const cafeProfit = cafePaid - cur.cafeCogsMinor
  const manual = data.manual ?? { paidMinor: 0, receivedMinor: 0, remainingMinor: 0, entries: [] }
  const purchasedItems = data.purchasedItems ?? []

  async function removeManual(entry: ManualEntry) {
    if (!confirm(`حذف الحركة «${entry.description}»؟`)) return
    setBusyManual(entry.id)
    setError('')
    setNotice('')
    try {
      await api(`/api/finance/manual-entries/${entry.id}`, { method: 'DELETE' })
      setNotice('حُذفت الحركة غير المسجلة.')
      await load()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusyManual('')
    }
  }

  return (
    <div className="stack-lg">
      <div className="fin-range-note muted tiny">
        الفترة {data.range.from} → {data.range.to} · المقارنة {data.range.previousFrom} → {data.range.previousTo}
        {data.range.preset === 'month' ? ' (الشهر السابق كاملًا)' : ''}
      </div>

      {data.alerts.length > 0 && (
        <section className="card fin-alerts-card">
          <div className="section-head">
            <h3>تنبيهات مهمة</h3>
            <span className="pill">{data.alerts.length}</span>
          </div>
          <ul className="fin-alerts">
            {data.alerts.map((alert, index) => (
              <AlertBanner key={`${alert.code}-${index}`} alert={alert} currency={currency} />
            ))}
          </ul>
        </section>
      )}

      <section className="fin-kpis">
        <KpiCard
          label="إجمالي الإيراد"
          value={amt(cur.revenueMinor, currency)}
          current={cur.revenueMinor}
          previous={prev.revenueMinor}
          hint={`${cur.receiptsCount} فاتورة`}
        />
        <KpiCard
          label="تكلفة البضاعة المباعة"
          value={amt(cur.cogsMinor, currency)}
          current={cur.cogsMinor}
          previous={prev.cogsMinor}
          invert
        />
        <KpiCard
          label="إجمالي الربح"
          value={amt(cur.grossProfitMinor, currency)}
          current={cur.grossProfitMinor}
          previous={prev.grossProfitMinor}
          hint={`هامش ${pctText(cur.grossMarginBp)}`}
          tone={cur.grossProfitMinor < 0 ? 'bad' : 'good'}
        />
        <KpiCard
          label="المصروفات التشغيلية"
          value={amt(cur.operatingExpensesMinor, currency)}
          current={cur.operatingExpensesMinor}
          previous={prev.operatingExpensesMinor}
          invert
        />
        <KpiCard
          label="صافي الربح"
          value={amt(cur.netProfitMinor, currency)}
          current={cur.netProfitMinor}
          previous={prev.netProfitMinor}
          hint={`هامش ${pctText(cur.netMarginBp)}`}
          tone={cur.netProfitMinor < 0 ? 'bad' : 'good'}
        />
        <KpiCard
          label="المبيعات"
          value={`${cur.itemsSoldQty} وحدة`}
          current={cur.itemsSoldQty}
          previous={prev.itemsSoldQty}
          hint={`${cur.sessionsCount} جلسة · ${cur.ordersCount} طلب`}
        />
        <KpiCard label="قيمة المخزون الحالية" value={amt(data.inventory.inventoryValueMinor, currency)} hint={`${data.inventory.trackedItems} صنف متتبَّع`} />
        <KpiCard
          label="مشتريات المخزون في الفترة"
          value={amt(cur.inventoryPurchasesMinor, currency)}
          hint={`${cur.inventoryPurchaseCount} عملية شراء · ${cur.inventoryPurchasedUnits} وحدة`}
        />
        <KpiCard
          label="مبالغ مستحقة (جلسات مغلقة)"
          value={amt(cur.outstandingMinor, currency)}
          hint="أرصدة غير محصّلة مسجّلة"
        />
        <KpiCard
          label="صافي الحركة النقدية المسجلة"
          value={amt(cur.cashNetMinor, currency)}
          hint={`استردادات ${amt(cur.refundsMinor, currency)}`}
        />
      </section>

      <div className="grid two">
        <section className="card">
          <div className="section-head">
            <h3>مكوّنات الإيراد</h3>
            <span className="pill" dir="ltr">{amt(cur.revenueMinor, currency)}</span>
          </div>
          <BarList rows={revenueRows} empty="لا إيراد في هذه الفترة." />
          <p className="muted tiny fin-note">
            الإيراد يُحتسب من الفواتير غير الملغاة. {amt(cur.sessionRevenueMinor, currency)} من جلسات البلايستيشن و
            {' '}{amt(cur.orderRevenueMinor, currency)} من طلبات الكاشير والسفري.
          </p>
        </section>

        <section className="card">
          <div className="section-head">
            <h3>مكوّنات المصروفات</h3>
            <span className="pill" dir="ltr">{amt(cur.operatingExpensesMinor, currency)}</span>
          </div>
          <BarList rows={expenseRows} empty="لا مصروفات تشغيلية مسجّلة في الفترة." />
          <div className="pay-summary fin-summary">
            <div><span>مشتريات مخزون (أصل)</span><strong dir="ltr">{amt(cur.inventoryPurchasesMinor, currency)}</strong></div>
            {cur.inventoryPurchaseExpensesMinor > 0 && (
              <div><span>مصروفات بند شراء المخزون</span><strong dir="ltr">{amt(cur.inventoryPurchaseExpensesMinor, currency)}</strong></div>
            )}
          </div>
          <p className="muted tiny fin-note">
            شراء المخزون يزيد قيمة المخزون ولا يُحسب مصروفًا تشغيليًا؛ تُحتسب تكلفته عند بيع الصنف فقط.
          </p>
        </section>
      </div>

      <section className="card">
        <div className="section-head">
          <div>
            <h3>إجماليات الأجهزة والكافيه</h3>
            <p className="muted tiny">المدفوع والربح لكل نشاط والمجموع</p>
          </div>
        </div>
        <div className="fin-kpis">
          <KpiCard
            label="مدفوع الأجهزة (البلايستيشن)"
            value={amt(devicesPaid, currency)}
            hint={`الربح ${amt(devicesProfit, currency)}`}
            tone={devicesProfit < 0 ? 'bad' : 'good'}
          />
          <KpiCard
            label="مدفوع الكافيه"
            value={amt(cafePaid, currency)}
            hint={`الربح ${amt(cafeProfit, currency)}`}
            tone={cafeProfit < 0 ? 'bad' : 'good'}
          />
          <KpiCard
            label="المجموع (الاثنان)"
            value={amt(cur.revenueMinor, currency)}
            hint={`إجمالي الربح ${amt(cur.grossProfitMinor, currency)}`}
            tone={cur.grossProfitMinor < 0 ? 'bad' : 'good'}
          />
        </div>
      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <h3>الإيراد والمصروفات وصافي الربح</h3>
            <p className="muted tiny">القيم اليومية خلال {data.range.from} → {data.range.to}</p>
          </div>
        </div>
        <LineChart
          dates={data.series.map((row) => row.date)}
          currency={currency}
          series={[
            { label: 'الإيراد', color: '#35b6ff', values: data.series.map((row) => row.revenueMinor) },
            { label: 'المصروفات التشغيلية', color: '#ff8a3d', values: data.series.map((row) => row.operatingExpensesMinor) },
            { label: 'صافي الربح', color: '#46d6a0', values: data.series.map((row) => row.netProfitMinor) },
          ]}
        />
      </section>

      <div className="grid two">
        <section className="card">
          <div className="section-head">
            <h3>أفضل الأصناف ربحًا</h3>
            <span className="pill">{data.topProducts.length}</span>
          </div>
          {data.topProducts.length ? (
            <div className="table-wrap">
              <table>
                <thead><tr><th>الصنف</th><th>الكمية</th><th>الإيراد</th><th>الربح</th></tr></thead>
                <tbody>
                  {data.topProducts.map((row) => (
                    <tr key={row.productId ?? row.name}>
                      <td>{row.name}</td>
                      <td dir="ltr">{row.qty}</td>
                      <td dir="ltr">{amt(row.revenueMinor, currency)}</td>
                      <td dir="ltr">{amt(row.profitMinor, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted tiny fin-empty">لا مبيعات أصناف في الفترة.</p>
          )}
        </section>
        <section className="card">
          <div className="section-head">
            <h3>أقل الأصناف ربحًا</h3>
            <span className="pill">{data.bottomProducts.length}</span>
          </div>
          {data.bottomProducts.length ? (
            <div className="table-wrap">
              <table>
                <thead><tr><th>الصنف</th><th>الكمية</th><th>الإيراد</th><th>الربح</th></tr></thead>
                <tbody>
                  {data.bottomProducts.map((row) => (
                    <tr key={row.productId ?? row.name}>
                      <td>{row.name}</td>
                      <td dir="ltr">{row.qty}</td>
                      <td dir="ltr">{amt(row.revenueMinor, currency)}</td>
                      <td dir="ltr" className={row.profitMinor < 0 ? 'fin-loss' : ''}>{amt(row.profitMinor, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted tiny fin-empty">لا مبيعات أصناف في الفترة.</p>
          )}
        </section>
      </div>

      <section className="card">
        <div className="section-head">
          <div>
            <h3>مقارنة الأداء</h3>
            <p className="muted tiny">الفترة الحالية مقابل الفترة السابقة</p>
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>المؤشر</th><th>السابق</th><th>الحالي</th><th>التغير</th></tr>
            </thead>
            <tbody>
              {[
                ['الإيراد', cur.revenueMinor, prev.revenueMinor],
                ['تكلفة البضاعة المباعة', cur.cogsMinor, prev.cogsMinor],
                ['إجمالي الربح', cur.grossProfitMinor, prev.grossProfitMinor],
                ['المصروفات التشغيلية', cur.operatingExpensesMinor, prev.operatingExpensesMinor],
                ['صافي الربح', cur.netProfitMinor, prev.netProfitMinor],
                ['مشتريات المخزون', cur.inventoryPurchasesMinor, prev.inventoryPurchasesMinor],
              ].map(([label, now, before]) => (
                <tr key={String(label)}>
                  <td>{label}</td>
                  <td dir="ltr">{amt(Number(before), currency)}</td>
                  <td dir="ltr">{amt(Number(now), currency)}</td>
                  <td><Delta current={Number(now)} previous={Number(before)} invert={String(label).includes('تكلفة') || String(label).includes('المصروفات')} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <h3>المبالغ غير المسجلة</h3>
            <p className="muted tiny">سجّل المبالغ التي حصلت خارج البوابة: القيمة المدفوعة والمبلغ المستلم.</p>
          </div>
          <button className="primary" type="button" onClick={() => setManualOpen(true)}>+ إضافة مبلغ غير مسجل</button>
        </div>
        {error && <p role="alert" className="error">{error}</p>}
        {notice && <p className="fin-notice">{notice}</p>}
        <div className="fin-kpis">
          <KpiCard label="إجمالي المدفوع" value={amt(manual.paidMinor, currency)} />
          <KpiCard label="إجمالي المستلم" value={amt(manual.receivedMinor, currency)} />
          <KpiCard
            label="المتبقي غير المستلم"
            value={amt(manual.remainingMinor, currency)}
            tone={manual.remainingMinor > 0 ? 'bad' : undefined}
          />
        </div>
        {manual.entries.length ? (
          <div className="table-wrap">
            <table className="fin-table">
              <thead>
                <tr><th>التاريخ</th><th>البيان</th><th>النشاط</th><th>المدفوع</th><th>المستلم</th><th>المتبقي</th><th>سجّله</th><th className="no-print">إجراء</th></tr>
              </thead>
              <tbody>
                {manual.entries.map((entry) => (
                  <tr key={entry.id}>
                    <td dir="ltr">{entry.entryDate}</td>
                    <td>{entry.description}</td>
                    <td><span className="fin-chip muted">{entry.activity === 'cafe' ? 'الكافيه' : 'الأجهزة'}</span></td>
                    <td dir="ltr">{amt(entry.paidMinor, currency)}</td>
                    <td dir="ltr">{amt(entry.receivedMinor, currency)}</td>
                    <td dir="ltr" className={entry.remainingMinor > 0 ? 'fin-loss' : ''}>{amt(entry.remainingMinor, currency)}</td>
                    <td>{entry.recordedBy || '—'}</td>
                    <td className="no-print">
                      {isOwner ? (
                        <button type="button" className="quiet tiny-btn danger" disabled={busyManual === entry.id} onClick={() => void removeManual(entry)}>
                          {busyManual === entry.id ? '…' : 'حذف'}
                        </button>
                      ) : (
                        <span className="muted tiny">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted tiny fin-empty">لا مبالغ غير مسجلة في هذه الفترة.</p>
        )}
      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <h3>الأصناف التي تم شراؤها</h3>
            <p className="muted tiny">مجموع الوحدات والتكلفة لكل صنف في الفترة {data.range.from} → {data.range.to}.</p>
          </div>
          <span className="pill">{purchasedItems.length}</span>
        </div>
        {purchasedItems.length ? (
          <div className="table-wrap">
            <table className="fin-table">
              <thead>
                <tr><th>الصنف</th><th>مرات الشراء</th><th>إجمالي الوحدات</th><th>إجمالي التكلفة</th><th>آخر شراء</th></tr>
              </thead>
              <tbody>
                {purchasedItems.map((item) => (
                  <tr key={item.productId}>
                    <td><strong>{item.productName}</strong></td>
                    <td dir="ltr">{item.purchasesCount}</td>
                    <td dir="ltr">{item.units}</td>
                    <td dir="ltr">{amt(item.totalCostMinor, currency)}</td>
                    <td dir="ltr">{item.lastPurchaseDate}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted tiny fin-empty">لا مشتريات في هذه الفترة.</p>
        )}
      </section>

      {data.recommendations.length > 0 && (
        <section className="fin-recs-section">
          <div className="section-head">
            <div>
              <h3>توصيات ذكية من بياناتك</h3>
              <p className="muted tiny">توصيات مبنية على أرقام الفترة الحالية والسابقة — راجع شاشة «التحليلات» لكل التوصيات.</p>
            </div>
            <span className="pill">{data.recommendations.length}</span>
          </div>
          <div className="fin-recs">
            {data.recommendations.slice(0, 4).map((rec) => (
              <RecommendationCard key={rec.id} rec={rec} />
            )            )}
          </div>
        </section>
      )}

      {manualOpen && (
        <ManualEntryDialog
          currency={currency}
          onClose={() => setManualOpen(false)}
          onSaved={load}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Inventory & costing
// ---------------------------------------------------------------------------

function minorInput(minor: number, decimals: number): string {
  return (minor / 10 ** decimals).toFixed(decimals)
}

function PurchaseDialog({
  items,
  currency,
  initialProductId,
  purchase,
  onClose,
  onSaved,
}: {
  items: InventoryItem[]
  currency: Currency
  initialProductId?: string
  purchase?: Purchase | null
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const editing = Boolean(purchase)
  const [productId, setProductId] = useState(purchase?.productId || initialProductId || '')
  const [mode, setMode] = useState<'package' | 'item'>('package')
  const [packagePrice, setPackagePrice] = useState(
    purchase ? minorInput(purchase.packagePriceMinor, currency.decimals) : '',
  )
  const [unitsPerPackage, setUnitsPerPackage] = useState(
    purchase ? String(purchase.unitsPerPackage) : '',
  )
  const [packages, setPackages] = useState(purchase ? String(purchase.packages) : '1')
  const [itemPrice, setItemPrice] = useState(
    purchase ? (purchase.unitCostMicros / COST_SCALE).toFixed(currency.decimals) : '',
  )
  const [itemQty, setItemQty] = useState(purchase ? String(purchase.totalUnits) : '')
  const [supplier, setSupplier] = useState(purchase?.supplier ?? '')
  const [purchaseDate, setPurchaseDate] = useState(purchase?.purchaseDate ?? localToday())
  const [expirationDate, setExpirationDate] = useState(purchase?.expirationDate ?? '')
  const [notes, setNotes] = useState(purchase?.notes ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const externalRef = useRef(crypto.randomUUID())

  const priceMinor = toMinor((mode === 'package' ? packagePrice : itemPrice) || '0', currency.decimals)
  const units = Number(mode === 'package' ? unitsPerPackage : itemQty)
  const packs = mode === 'package' ? Number(packages) : 1
  const valid =
    priceMinor >= 0 && Number.isInteger(units) && units >= 1 && Number.isInteger(packs) && packs >= 1
  // In item mode the entered price is already one unit and the quantity is the
  // number of items, so the package formula is fed one package of that many.
  const calc = valid
    ? mode === 'package'
      ? packageCost(priceMinor, units, packs)
      : packageCost(priceMinor * units, units, 1)
    : null
  const product = items.find((item) => item.id === productId)
  const cafeItems = items.filter(
    (item) =>
      (!item.categoryKind || item.categoryKind === 'cafe' || item.categoryKind === 'snack') &&
      !/(ساعة|ساعات)|\(\s*hours?\s*\)/i.test(item.name),
  )

  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (!productId) return setError('اختر الصنف.')
    if (!valid)
      return setError(
        mode === 'package'
          ? 'أدخل سعر العبوة وعدد الوحدات وعدد العبوات بأرقام صحيحة.'
          : 'أدخل سعر القطعة وعدد القطع بأرقام صحيحة.',
      )
    setBusy(true)
    setError('')
    const payload = {
      productId,
      packagePriceMinor: mode === 'package' ? priceMinor : priceMinor * units,
      unitsPerPackage: units,
      packages: mode === 'package' ? packs : 1,
      supplier,
      purchaseDate,
      expirationDate: expirationDate || null,
      notes,
    }
    try {
      if (editing && purchase) {
        await api(`/api/finance/inventory/purchases/${purchase.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        })
      } else {
        await api('/api/finance/inventory/purchases', {
          method: 'POST',
          body: JSON.stringify({ ...payload, externalRef: externalRef.current }),
        })
      }
      await onSaved()
      onClose()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={editing ? 'تعديل عملية شراء' : 'تسجيل عملية شراء'}>
      <form className="modal wide" onSubmit={save}>
        <div className="section-head">
          <div>
            <h3>{editing ? 'تعديل شراء مخزون' : 'تسجيل شراء مخزون'}</h3>
            <p className="muted tiny">
              {editing
                ? 'عدّل الكمية أو السعر؛ يُعاد حساب المخزون ومتوسط التكلفة تلقائيًا.'
                : 'أضف الشراء بالعبوة أو بالقطعة، ويُحسب سعر الوحدة ويُحدَّث متوسط التكلفة.'}
            </p>
          </div>
          <button type="button" className="quiet tiny-btn" onClick={onClose} disabled={busy}>إغلاق</button>
        </div>
        <div className="segmented" role="tablist" aria-label="طريقة إدخال الشراء">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'package'}
            className={mode === 'package' ? 'active' : ''}
            onClick={() => setMode('package')}
          >
            بالعبوة
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'item'}
            className={mode === 'item' ? 'active' : ''}
            onClick={() => setMode('item')}
          >
            بالقطعة
          </button>
        </div>
        <div className="form-grid">
          <label className="wide">
            الصنف
            <select className="select" value={productId} onChange={(e) => setProductId(e.target.value)} required disabled={editing}>
              <option value="">— اختر الصنف —</option>
              {cafeItems.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} {item.trackStock ? `(المخزون: ${item.stockQty})` : '(غير متتبَّع)'}
                </option>
              ))}
            </select>
            <small>الصنف غير الموجود يُضاف أولًا من شاشة «المنيو».</small>
          </label>
          {mode === 'package' ? (
            <>
              <label>
                سعر العبوة ({currency.symbol})
                <input type="number" min={0} step={currency.decimals ? 0.01 : 1} dir="ltr" value={packagePrice} onChange={(e) => setPackagePrice(e.target.value)} required />
              </label>
              <label>
                عدد الوحدات داخل العبوة
                <input type="number" min={1} step={1} dir="ltr" value={unitsPerPackage} onChange={(e) => setUnitsPerPackage(e.target.value)} required />
              </label>
              <label>
                عدد العبوات المشتراة
                <input type="number" min={1} step={1} dir="ltr" value={packages} onChange={(e) => setPackages(e.target.value)} required />
              </label>
            </>
          ) : (
            <>
              <label>
                سعر القطعة ({currency.symbol})
                <input type="number" min={0} step={currency.decimals ? 0.01 : 1} dir="ltr" value={itemPrice} onChange={(e) => setItemPrice(e.target.value)} required />
              </label>
              <label>
                عدد القطع المشتراة
                <input type="number" min={1} step={1} dir="ltr" value={itemQty} onChange={(e) => setItemQty(e.target.value)} required />
              </label>
            </>
          )}
          <label>
            المورّد (اختياري)
            <input value={supplier} onChange={(e) => setSupplier(e.target.value)} maxLength={120} />
          </label>
          <label>
            تاريخ الشراء
            <input type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} required />
          </label>
          <label>
            تاريخ انتهاء الصلاحية (اختياري)
            <input type="date" value={expirationDate} min={purchaseDate || undefined} onChange={(e) => setExpirationDate(e.target.value)} />
          </label>
          <label className="wide">
            ملاحظات (اختياري)
            <input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
          </label>
        </div>

        <div className="fin-calc">
          <div><span>إجمالي القطع المستلمة</span><strong dir="ltr">{calc ? calc.totalUnits : '—'}</strong></div>
          <div><span>تكلفة القطعة</span><strong dir="ltr">{calc ? costText(calc.unitCostMicros, currency) : '—'}</strong></div>
          <div><span>إجمالي تكلفة الشراء</span><strong dir="ltr">{calc ? amt(calc.totalCostMinor, currency) : '—'}</strong></div>
          {product && calc && (
            <div>
              <span>المخزون بعد الشراء</span>
              <strong dir="ltr">{editing && purchase ? Math.max(0, product.stockQty - purchase.totalUnits + calc.totalUnits) : (product.trackStock ? product.stockQty : 0) + calc.totalUnits}</strong>
            </div>
          )}
          {product && calc && (
            <div>
              <span>الربح لكل وحدة (عند البيع)</span>
              <strong dir="ltr" className={profitPerUnitMinor(product.priceMinor, calc.unitCostMicros) < 0 ? 'fin-loss' : ''}>
                {amt(profitPerUnitMinor(product.priceMinor, calc.unitCostMicros), currency)}
              </strong>
            </div>
          )}
          {product && (
            <div>
              <span>مرات الشراء السابقة</span>
              <strong dir="ltr">{product.purchasesCount}</strong>
            </div>
          )}
          {product && product.lastPurchaseDate && (
            <div>
              <span>آخر شراء</span>
              <strong dir="ltr">{product.lastPurchaseDate}</strong>
            </div>
          )}
        </div>
        <p className="muted tiny fin-note">
          {mode === 'package'
            ? 'معادلة سعر الوحدة: سعر العبوة ÷ عدد الوحدات داخل العبوة.'
            : 'في وضع القطعة: سعر القطعة × عدد القطع = إجمالي التكلفة، وتكلفة الوحدة هي سعر القطعة.'}{' '}
          الشراء يضيف مخزونًا ويُحدِّث متوسط التكلفة المرجّح ولا يُسجَّل مصروفًا تشغيليًا.
        </p>
        {error && <p role="alert" className="error" style={{ marginTop: 12 }}>{error}</p>}
        <div className="form-actions">
          <button type="button" className="quiet" onClick={onClose} disabled={busy}>إلغاء</button>
          <button className="primary" disabled={busy}>
            {busy ? 'جارٍ الحفظ…' : editing ? 'حفظ التعديل' : 'حفظ الشراء'}
          </button>
        </div>
      </form>
    </div>
  )
}

function AdjustDialog({
  item,
  currency,
  onClose,
  onSaved,
}: {
  item: InventoryItem
  currency: Currency
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const [direction, setDirection] = useState<'in' | 'out'>('out')
  const [qty, setQty] = useState('')
  const [unitCost, setUnitCost] = useState('')
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save(event: React.FormEvent) {
    event.preventDefault()
    const count = Number(qty)
    if (!Number.isInteger(count) || count < 1) return setError('أدخل كمية صحيحة أكبر من صفر.')
    if (direction === 'out' && count > item.stockQty)
      return setError(`المخزون الحالي ${item.stockQty} وحدة فقط.`)
    if (reason.trim().length < 2) return setError('اكتب سبب التسوية.')
    let costMinor: number | undefined
    if (direction === 'in' && unitCost.trim() !== '') {
      const parsed = toMinor(unitCost, currency.decimals)
      if (parsed < 0) return setError('أدخل تكلفة وحدة صحيحة.')
      costMinor = parsed
    }
    setBusy(true)
    setError('')
    try {
      await api('/api/finance/inventory/adjust', {
        method: 'POST',
        body: JSON.stringify({
          productId: item.id,
          deltaQty: direction === 'in' ? count : -count,
          unitCostMinor: costMinor,
          reason: reason.trim(),
          note: note.trim() || null,
        }),
      })
      await onSaved()
      onClose()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={`تسوية مخزون ${item.name}`}>
      <form className="modal" onSubmit={save}>
        <div className="section-head">
          <div>
            <h3>تسوية مخزون</h3>
            <p className="muted tiny">{item.name} · المخزون الحالي {item.trackStock ? `${item.stockQty} وحدة` : 'غير متتبَّع'}</p>
          </div>
          <button type="button" className="quiet tiny-btn" onClick={onClose} disabled={busy}>إغلاق</button>
        </div>
        <div className="segmented" role="tablist">
          <button type="button" className={direction === 'out' ? 'active' : ''} onClick={() => setDirection('out')}>خصم / تلف</button>
          <button type="button" className={direction === 'in' ? 'active' : ''} onClick={() => setDirection('in')}>إضافة للمخزون</button>
        </div>
        <div className="form-grid" style={{ marginTop: 14 }}>
          <label>
            الكمية
            <input type="number" min={1} step={1} dir="ltr" value={qty} onChange={(e) => setQty(e.target.value)} required autoFocus />
          </label>
          {direction === 'in' && (
            <label>
              تكلفة الوحدة ({currency.symbol}) — اختياري
              <input type="number" min={0} step={currency.decimals ? 0.01 : 1} dir="ltr" value={unitCost} onChange={(e) => setUnitCost(e.target.value)} />
              <small>اتركها فارغة لاستخدام متوسط التكلفة الحالي.</small>
            </label>
          )}
          <label className="wide">
            سبب التسوية
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={120} required placeholder="مثال: تلف، جرد، هدية" />
          </label>
          <label className="wide">
            ملاحظة (اختياري)
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
          </label>
        </div>
        {error && <p role="alert" className="error" style={{ marginTop: 12 }}>{error}</p>}
        <div className="form-actions">
          <button type="button" className="quiet" onClick={onClose} disabled={busy}>إلغاء</button>
          <button className="primary" disabled={busy}>{busy ? 'جارٍ الحفظ…' : 'حفظ التسوية'}</button>
        </div>
      </form>
    </div>
  )
}

function ItemSettingsDialog({
  item,
  currency,
  onClose,
  onSaved,
}: {
  item: InventoryItem
  currency: Currency
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const [price, setPrice] = useState((item.priceMinor / 10 ** currency.decimals).toFixed(currency.decimals))
  const [trackStock, setTrackStock] = useState(item.trackStock)
  const [lowStock, setLowStock] = useState(String(item.lowStockLevel))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save(event: React.FormEvent) {
    event.preventDefault()
    const priceMinor = toMinor(price, currency.decimals)
    if (priceMinor < 0) return setError('أدخل سعر بيع صحيحًا.')
    const low = Number(lowStock || '0')
    if (!Number.isInteger(low) || low < 0) return setError('أدخل حد تنبيه صحيحًا.')
    setBusy(true)
    setError('')
    try {
      await api(`/api/finance/products/${item.id}/inventory`, {
        method: 'PATCH',
        body: JSON.stringify({ priceMinor, trackStock, lowStockLevel: low }),
      })
      await onSaved()
      onClose()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={`إعدادات ${item.name}`}>
      <form className="modal" onSubmit={save}>
        <div className="section-head">
          <div>
            <h3>سعر البيع والمخزون</h3>
            <p className="muted tiny">{item.name}</p>
          </div>
          <button type="button" className="quiet tiny-btn" onClick={onClose} disabled={busy}>إغلاق</button>
        </div>
        <div className="form-grid">
          <label>
            سعر البيع ({currency.symbol})
            <input type="number" min={0} step={currency.decimals ? 0.01 : 1} dir="ltr" value={price} onChange={(e) => setPrice(e.target.value)} required />
            <small>لا يتغير السعر تلقائيًا عند تغيّر التكلفة؛ القرار للإدارة.</small>
          </label>
          <label>
            حد التنبيه للمخزون المنخفض
            <input type="number" min={0} step={1} dir="ltr" value={lowStock} onChange={(e) => setLowStock(e.target.value)} />
          </label>
          <label className="wide fin-check">
            <input type="checkbox" checked={trackStock} onChange={(e) => setTrackStock(e.target.checked)} />
            تتبّع مخزون هذا الصنف (البيع يخصم من المخزون ويمنع البيع عند النفاد)
          </label>
        </div>
        <p className="muted tiny fin-note">
          تعديل كمية المخزون يُسجَّل كتسوية في سجل المخزون ويحافظ على متوسط التكلفة. عند تعطيل التتبّع يبقى المخزون مجمّدًا كما هو.
        </p>
        {error && <p role="alert" className="error" style={{ marginTop: 12 }}>{error}</p>}
        <div className="form-actions">
          <button type="button" className="quiet" onClick={onClose} disabled={busy}>إلغاء</button>
          <button className="primary" disabled={busy}>{busy ? 'جارٍ الحفظ…' : 'حفظ'}</button>
        </div>
      </form>
    </div>
  )
}

function ItemEditDialog({
  item,
  categories,
  currency,
  onClose,
  onSaved,
}: {
  item: InventoryItem
  categories: InventoryCategory[]
  currency: Currency
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const [name, setName] = useState(item.name)
  const [categoryId, setCategoryId] = useState(item.categoryId ?? '')
  const [price, setPrice] = useState((item.priceMinor / 10 ** currency.decimals).toFixed(currency.decimals))
  const [available, setAvailable] = useState(item.available)
  const [trackStock, setTrackStock] = useState(item.trackStock)
  const [lowStock, setLowStock] = useState(String(item.lowStockLevel))
  const [stockQty, setStockQty] = useState(String(item.stockQty))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const options = categories.some((category) => category.id === item.categoryId)
    ? categories
    : item.categoryId
      ? [...categories, { id: item.categoryId, name: item.category, kind: item.categoryKind }]
      : categories

  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (name.trim().length < 1) return setError('أدخل اسم الصنف.')
    const priceMinor = toMinor(price, currency.decimals)
    if (priceMinor < 0) return setError('أدخل سعر بيع صحيحًا.')
    const low = Number(lowStock || '0')
    if (!Number.isInteger(low) || low < 0) return setError('أدخل حد تنبيه صحيحًا.')
    const qty = Number(stockQty || '0')
    if (trackStock && (!Number.isInteger(qty) || qty < 0)) return setError('أدخل كمية مخزون صحيحة.')
    setBusy(true)
    setError('')
    try {
      await api(`/api/finance/products/${item.id}/inventory`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: name.trim(),
          categoryId: categoryId || undefined,
          priceMinor,
          available,
          trackStock,
          lowStockLevel: low,
          ...(trackStock ? { stockQty: qty } : {}),
        }),
      })
      await onSaved()
      onClose()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={`تعديل ${item.name}`}>
      <form className="modal" onSubmit={save}>
        <div className="section-head">
          <div>
            <h3>تعديل الصنف</h3>
            <p className="muted tiny">{item.category || 'بدون تصنيف'}</p>
          </div>
          <button type="button" className="quiet tiny-btn" onClick={onClose} disabled={busy}>إغلاق</button>
        </div>
        <div className="form-grid">
          <label className="wide">
            اسم الصنف
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
          </label>
          <label>
            التصنيف
            <select className="select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              {options.map((category) => (
                <option key={category.id} value={category.id}>{category.name}</option>
              ))}
            </select>
          </label>
          <label>
            سعر البيع ({currency.symbol})
            <input type="number" min={0} step={currency.decimals ? 0.01 : 1} dir="ltr" value={price} onChange={(e) => setPrice(e.target.value)} required />
          </label>
          <label>
            حد التنبيه للمخزون المنخفض
            <input type="number" min={0} step={1} dir="ltr" value={lowStock} onChange={(e) => setLowStock(e.target.value)} />
          </label>
          {trackStock && (
            <label>
              كمية المخزون الحالية
              <input type="number" min={0} step={1} dir="ltr" value={stockQty} onChange={(e) => setStockQty(e.target.value)} />
            </label>
          )}
          <label className="wide fin-check">
            <input type="checkbox" checked={available} onChange={(e) => setAvailable(e.target.checked)} />
            متوفر للبيع في المنيو
          </label>
          <label className="wide fin-check">
            <input type="checkbox" checked={trackStock} onChange={(e) => setTrackStock(e.target.checked)} />
            تتبّع مخزون هذا الصنف (البيع يخصم من المخزون ويمنع البيع عند النفاد)
          </label>
        </div>
        <p className="muted tiny fin-note">
          تعديل كمية المخزون يُسجَّل كتسوية في سجل المخزون ويحافظ على متوسط التكلفة. عند تعطيل التتبّع يبقى المخزون مجمّدًا كما هو.
        </p>
        {error && <p role="alert" className="error" style={{ marginTop: 12 }}>{error}</p>}
        <div className="form-actions">
          <button type="button" className="quiet" onClick={onClose} disabled={busy}>إلغاء</button>
          <button className="primary" disabled={busy}>{busy ? 'جارٍ الحفظ…' : 'حفظ التعديل'}</button>
        </div>
      </form>
    </div>
  )
}

type ItemStatus = 'profit' | 'low' | 'loss' | 'untracked'

function itemStatus(item: InventoryItem): ItemStatus {
  if (!item.trackStock) return 'untracked'
  if (item.marginBp === null) return 'profit'
  if (item.marginBp < 0) return 'loss'
  if (item.marginBp < 2000) return 'low'
  return 'profit'
}

function ItemDetailDialog({
  item,
  currency,
  onClose,
  onEdit,
  onPurchase,
  onAdjust,
  onSettings,
  onHistory,
}: {
  item: InventoryItem
  currency: Currency
  onClose: () => void
  onEdit: (item: InventoryItem) => void
  onPurchase: (item: InventoryItem) => void
  onAdjust: (item: InventoryItem) => void
  onSettings: (item: InventoryItem) => void
  onHistory: (item: InventoryItem) => void
}) {
  useEffect(() => {
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const status = itemStatus(item)
  const low = item.trackStock && item.stockQty <= item.lowStockLevel
  const rows: { label: string; value: string; negative?: boolean }[] = [
    { label: 'المخزون', value: item.trackStock ? `${item.stockQty} وحدة` : 'غير متتبَّع', negative: low },
    { label: 'حد التنبيه', value: item.trackStock ? `${item.lowStockLevel} وحدة` : '—' },
    { label: 'تكلفة الوحدة', value: item.trackStock || item.costMinor !== null ? costText(item.unitCostMicros, currency) : '—' },
    { label: 'سعر البيع', value: amt(item.priceMinor, currency) },
    { label: 'الربح/الوحدة', value: amt(item.profitPerUnitMinor, currency), negative: item.profitPerUnitMinor < 0 },
    { label: 'الهامش', value: pctText(item.marginBp), negative: status === 'loss' },
    { label: 'المباع', value: String(item.soldQty) },
    { label: 'إيراد المبيعات', value: amt(item.salesRevenueMinor, currency) },
    { label: 'تكلفة المباع', value: amt(item.cogsMinor, currency) },
    { label: 'ربح المبيعات', value: amt(item.profitMinor, currency), negative: item.profitMinor < 0 },
    { label: 'قيمة المخزون', value: item.trackStock ? amt(item.inventoryValueMinor, currency) : '—' },
  ]

  function run(action: (target: InventoryItem) => void) {
    onClose()
    action(item)
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`تفاصيل ${item.name}`}
      onClick={onClose}
    >
      <div className="modal" onClick={(event) => event.stopPropagation()}>
        <div className="section-head">
          <div>
            <h3>{item.name}</h3>
            <p className="muted tiny">
              {item.category || '—'}
              {item.sku ? ` · ${item.sku}` : ''}
            </p>
          </div>
          <button type="button" className="quiet tiny-btn" onClick={onClose}>إغلاق</button>
        </div>

        <div className="fin-status fin-detail-chips">
          {!item.trackStock && <span className="fin-chip muted">غير متتبَّع</span>}
          {item.trackStock && item.stockQty <= 0 && <span className="fin-chip bad">نفد</span>}
          {low && item.stockQty > 0 && <span className="fin-chip warn">منخفض</span>}
          {status === 'profit' && <span className="fin-chip good">مربح</span>}
          {status === 'low' && <span className="fin-chip warn">هامش منخفض</span>}
          {status === 'loss' && <span className="fin-chip bad">خسارة</span>}
          {item.costIncreased && (
            <span className="fin-chip warn" title={`من ${costText(item.previousCostMicros ?? 0, currency)} إلى ${costText(item.latestCostMicros ?? 0, currency)}`}>
              التكلفة ارتفعت {item.costChangeBp !== null ? `${(item.costChangeBp / 100).toFixed(1)}%` : ''}
            </span>
          )}
        </div>

        <dl className="fin-detail-grid">
          {rows.map((row) => (
            <div key={row.label}>
              <dt>{row.label}</dt>
              <dd dir="ltr" className={row.negative ? 'fin-loss' : ''}>{row.value}</dd>
            </div>
          ))}
        </dl>

        <div className="fin-row-actions fin-detail-actions">
          <button type="button" className="quiet tiny-btn" onClick={() => run(onEdit)}>تعديل</button>
          <button type="button" className="quiet tiny-btn" onClick={() => run(onPurchase)}>شراء</button>
          <button type="button" className="quiet tiny-btn" onClick={() => run(onAdjust)}>تسوية</button>
          <button type="button" className="quiet tiny-btn" onClick={() => run(onSettings)}>سعر</button>
          <button type="button" className="quiet tiny-btn" onClick={() => run(onHistory)}>السجل</button>
        </div>
      </div>
    </div>
  )
}

function InventorySection({ query, currency, isOwner }: { query: string; currency: Currency; isOwner: boolean }) {
  const [data, setData] = useState<InventoryData | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [sortKey, setSortKey] = useState<'name' | 'stock'>('name')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc')
  const [page, setPage] = useState(1)
  const [purchaseFor, setPurchaseFor] = useState<string | null | undefined>(undefined)
  const [editPurchase, setEditPurchase] = useState<Purchase | null>(null)
  const [adjustItem, setAdjustItem] = useState<InventoryItem | null>(null)
  const [editItem, setEditItem] = useState<InventoryItem | null>(null)
  const [settingsItem, setSettingsItem] = useState<InventoryItem | null>(null)
  const [detailItem, setDetailItem] = useState<InventoryItem | null>(null)
  const [purchaseSearch, setPurchaseSearch] = useState('')
  const [purchasePage, setPurchasePage] = useState(1)
  const [busyVoid, setBusyVoid] = useState('')

  const load = useCallback(async () => {
    try {
      setData(await api<InventoryData>(`/api/finance/inventory?${query}`))
      setError('')
    } catch (e) {
      setError(errorText(e))
    }
  }, [query])

  useEffect(() => {
    void load()
  }, [load])

  const items = data?.items ?? []
  const categories = useMemo(() => Array.from(new Set(items.map((item) => item.category).filter(Boolean))), [items])
  const editCategories = useMemo(
    () => (data?.categories ?? []).filter((category) => !category.kind || category.kind === 'cafe' || category.kind === 'snack'),
    [data],
  )
  const filtered = useMemo(() => {
    const text = search.trim().toLowerCase()
    const list = items.filter((item) => {
      if (text && !item.name.toLowerCase().includes(text) && !(item.sku ?? '').toLowerCase().includes(text)) return false
      if (categoryFilter && item.category !== categoryFilter) return false
      if (statusFilter !== 'all') {
        if (statusFilter === 'tracked' && !item.trackStock) return false
        if (statusFilter === 'untracked' && item.trackStock) return false
        if (statusFilter === 'loss' && itemStatus(item) !== 'loss') return false
        if (statusFilter === 'lowmargin' && itemStatus(item) !== 'low') return false
        if (statusFilter === 'costup' && !item.costIncreased) return false
        if (statusFilter === 'lowstock' && !(item.trackStock && item.stockQty <= item.lowStockLevel)) return false
      }
      return true
    })
    const dir = sortDir === 'asc' ? 1 : -1
    return [...list].sort((a, b) => {
      if (sortKey === 'name') return a.name.localeCompare(b.name, 'ar') * dir
      return (a.stockQty - b.stockQty) * dir
    })
  }, [items, search, categoryFilter, statusFilter, sortKey, sortDir])

  const pageSize = 12
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const pageItems = filtered.slice((Math.min(page, pages) - 1) * pageSize, Math.min(page, pages) * pageSize)
  useEffect(() => setPage(1), [search, categoryFilter, statusFilter, sortKey, sortDir])

  const purchases = useMemo(() => {
    const text = purchaseSearch.trim().toLowerCase()
    const list = (data?.purchases ?? []).filter(
      (purchase) =>
        !text ||
        purchase.productName.toLowerCase().includes(text) ||
        (purchase.supplier ?? '').toLowerCase().includes(text),
    )
    return list
  }, [data, purchaseSearch])
  const purchasePages = Math.max(1, Math.ceil(purchases.length / 8))
  const purchaseRows = purchases.slice((Math.min(purchasePage, purchasePages) - 1) * 8, Math.min(purchasePage, purchasePages) * 8)
  useEffect(() => setPurchasePage(1), [purchaseSearch])

  function toggleSort(key: typeof sortKey) {
    if (sortKey === key) setSortDir((dir) => (dir === 'asc' ? 'desc' : 'asc'))
    else {
      setSortKey(key)
      setSortDir(key === 'name' ? 'asc' : 'desc')
    }
  }

  async function voidPurchase(purchase: Purchase) {
    if (!confirm(`إلغاء عملية الشراء «${purchase.productName}» بتاريخ ${purchase.purchaseDate}؟`)) return
    const reason = prompt('سبب إلغاء الشراء (اختياري):') ?? ''
    setBusyVoid(purchase.id)
    setError('')
    setNotice('')
    try {
      await api(`/api/finance/inventory/purchases/${purchase.id}`, {
        method: 'DELETE',
        body: JSON.stringify({ reason: reason.trim() || null }),
      })
      setNotice('أُلغي الشراء وعاد المخزون.')
      await load()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusyVoid('')
    }
  }

  async function openHistory(item: InventoryItem) {
    try {
      const history = await api<{
        purchases: Purchase[]
        movements: Movement[]
      }>(`/api/finance/inventory/${item.id}/history`)
      const lines = history.purchases
        .slice(0, 6)
        .map(
          (purchase) =>
            `${purchase.purchaseDate} · ${purchase.packages}×${purchase.unitsPerPackage} = ${purchase.totalUnits} وحدة · ${costText(purchase.unitCostMicros, currency)} للوحدة · ${amt(purchase.totalCostMinor, currency)}${purchase.voidedAt ? ' (ملغى)' : ''}`,
        )
      alert(`تاريخ شراء «${item.name}»:\n${lines.length ? lines.join('\n') : 'لا عمليات شراء.'}`)
    } catch (e) {
      setError(errorText(e))
    }
  }

  if (error && !data) return <p role="alert" className="error">{error}</p>
  if (!data) return <p className="muted">جارٍ تحميل المخزون…</p>

  const summary = data.summary
  return (
    <div className="stack-lg">
      <section className="fin-kpis">
        <KpiCard label="قيمة المخزون" value={amt(summary.inventoryValueMinor, currency)} hint={`${summary.totalStockUnits} وحدة`} />
        <KpiCard label="أصناف متتبَّعة" value={String(summary.trackedItems)} hint={`من ${summary.totalItems} صنف`} />
        <KpiCard label="مخزون منخفض" value={String(summary.lowStockCount)} tone={summary.lowStockCount ? 'bad' : undefined} />
        <KpiCard label="نفد من المخزون" value={String(summary.outOfStockCount)} tone={summary.outOfStockCount ? 'bad' : undefined} />
      </section>

      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p className="fin-notice">{notice}</p>}

      <section className="card">
        <div className="section-head">
          <div>
            <h3>المنتجات والتكلفة والربحية</h3>
            <p className="muted tiny">
              اضغط على أي صنف لعرض التكلفة والربحية والإجراءات. التكلفة بالمتوسط المرجّح من عمليات الشراء.
            </p>
          </div>
          <button className="primary" type="button" onClick={() => setPurchaseFor(null)}>+ تسجيل شراء</button>
        </div>

        <div className="fin-toolbar no-print">
          <input placeholder="بحث باسم الصنف…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="بحث في المخزون" />
          <select className="select" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} aria-label="تصنيف">
            <option value="">كل التصنيفات</option>
            {categories.map((category) => (
              <option key={category} value={category}>{category}</option>
            ))}
          </select>
          <select className="select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="الحالة">
            <option value="all">كل الحالات</option>
            <option value="tracked">متتبَّع المخزون</option>
            <option value="untracked">غير متتبَّع</option>
            <option value="loss">يُباع بخسارة</option>
            <option value="lowmargin">هامش منخفض</option>
            <option value="costup">تكلفته ارتفعت</option>
            <option value="lowstock">مخزونه منخفض</option>
          </select>
        </div>

        {filtered.length ? (
          <div className="table-wrap">
            <table className="fin-table fin-cards fin-items-simple">
              <thead>
                <tr>
                  <th><button type="button" className="fin-sort" onClick={() => toggleSort('name')}>الصنف</button></th>
                  <th><button type="button" className="fin-sort" onClick={() => toggleSort('stock')}>المخزون</button></th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map((item) => {
                  const low = item.trackStock && item.stockQty <= item.lowStockLevel
                  return (
                    <tr key={item.id} className="fin-row-click" onClick={() => setDetailItem(item)}>
                      <td>
                        <button
                          type="button"
                          className="fin-link"
                          onClick={(event) => {
                            event.stopPropagation()
                            setDetailItem(item)
                          }}
                        >
                          {item.name}
                        </button>
                        <div className="muted tiny">{item.category || '—'}</div>
                      </td>
                      <td dir="ltr" data-label="المخزون" className={low ? 'fin-loss' : ''}>{item.trackStock ? item.stockQty : '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted tiny fin-empty">لا أصناف مطابقة. أضف أصنافًا من شاشة «المنيو» ثم سجّل أول عملية شراء.</p>
        )}
        <Pager page={Math.min(page, pages)} pages={pages} onPage={setPage} />
      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <h3>سجل عمليات الشراء</h3>
            <p className="muted tiny">آخر {data.purchases.length} عملية. كل شراء يحفظ سعره ووحداته وتكلفة وحدته ومتوسط التكلفة الناتج.</p>
          </div>
        </div>
        <div className="fin-toolbar no-print">
          <input placeholder="بحث بالصنف أو المورّد…" value={purchaseSearch} onChange={(e) => setPurchaseSearch(e.target.value)} aria-label="بحث في المشتريات" />
        </div>
        {purchaseRows.length ? (
          <div className="table-wrap">
            <table className="fin-table fin-cards">
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>الصنف</th>
                  <th>المورّد</th>
                  <th>سعر العبوة</th>
                  <th>وحدات/عبوة</th>
                  <th>عبوات</th>
                  <th>إجمالي الوحدات</th>
                  <th>تكلفة الوحدة</th>
                  <th>إجمالي التكلفة</th>
                  <th>الصلاحية</th>
                  <th>بواسطة</th>
                  <th className="no-print">إجراء</th>
                </tr>
              </thead>
              <tbody>
                {purchaseRows.map((purchase) => (
                  <tr key={purchase.id} className={purchase.voidedAt ? 'fin-voided' : ''}>
                    <td dir="ltr" data-label="التاريخ">{purchase.purchaseDate}</td>
                    <td data-label="الصنف">{purchase.productName}</td>
                    <td data-label="المورّد">{purchase.supplier || '—'}</td>
                    <td dir="ltr" data-label="سعر العبوة">{amt(purchase.packagePriceMinor, currency)}</td>
                    <td dir="ltr" data-label="وحدات/عبوة">{purchase.unitsPerPackage}</td>
                    <td dir="ltr" data-label="عبوات">{purchase.packages}</td>
                    <td dir="ltr" data-label="إجمالي الوحدات">{purchase.totalUnits}</td>
                    <td dir="ltr" data-label="تكلفة الوحدة">{costText(purchase.unitCostMicros, currency)}</td>
                    <td dir="ltr" data-label="إجمالي التكلفة">{amt(purchase.totalCostMinor, currency)}</td>
                    <td dir="ltr" data-label="الصلاحية">{purchase.expirationDate || '—'}</td>
                    <td data-label="بواسطة">{purchase.createdBy}</td>
                    <td className="no-print fin-cards-actions">
                      {purchase.voidedAt ? (
                        <span className="fin-chip muted">ملغى</span>
                      ) : (
                        <div className="fin-row-actions">
                          <button type="button" className="quiet tiny-btn" onClick={() => setEditPurchase(purchase)}>
                            تعديل
                          </button>
                          {isOwner && (
                            <button type="button" className="quiet tiny-btn danger" disabled={busyVoid === purchase.id} onClick={() => void voidPurchase(purchase)}>
                              {busyVoid === purchase.id ? '…' : 'إلغاء'}
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted tiny fin-empty">لا عمليات شراء مسجّلة بعد.</p>
        )}
        <Pager page={Math.min(purchasePage, purchasePages)} pages={purchasePages} onPage={setPurchasePage} />
      </section>

      <section className="card">
        <div className="section-head">
          <h3>آخر حركات المخزون</h3>
          <span className="pill">{data.movements.length}</span>
        </div>
        {data.movements.length ? (
          <div className="table-wrap">
            <table className="fin-table fin-cards">
              <thead>
                <tr><th>الوقت</th><th>الصنف</th><th>الحركة</th><th>الكمية</th><th>المتبقي</th><th>قيمة التغير</th><th>بواسطة</th><th>ملاحظة</th></tr>
              </thead>
              <tbody>
                {data.movements.slice(0, 40).map((movement) => (
                  <tr key={movement.id}>
                    <td dir="ltr" data-label="الوقت">{formatStamp(movement.createdAt)}</td>
                    <td data-label="الصنف">{movement.productName || '—'}</td>
                    <td data-label="الحركة"><span className="fin-chip muted">{MOVEMENT_KIND_AR[movement.kind] ?? movement.kind}</span></td>
                    <td dir="ltr" data-label="الكمية" className={movement.qtyDelta < 0 ? 'fin-loss' : ''}>{movement.qtyDelta > 0 ? `+${movement.qtyDelta}` : movement.qtyDelta}</td>
                    <td dir="ltr" data-label="المتبقي">{movement.qtyAfter}</td>
                    <td dir="ltr" data-label="قيمة التغير">{amt(movement.valueDeltaMinor, currency)}</td>
                    <td data-label="بواسطة">{movement.actorName || '—'}</td>
                    <td data-label="ملاحظة" className="muted tiny">{movement.note || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted tiny fin-empty">لا حركات مخزون في الفترة.</p>
        )}
      </section>

      {purchaseFor !== undefined && (
        <PurchaseDialog
          items={items}
          currency={currency}
          initialProductId={purchaseFor ?? undefined}
          onClose={() => setPurchaseFor(undefined)}
          onSaved={load}
        />
      )}
      {editPurchase && (
        <PurchaseDialog
          items={items}
          currency={currency}
          purchase={editPurchase}
          onClose={() => setEditPurchase(null)}
          onSaved={load}
        />
      )}
      {editItem && (
        <ItemEditDialog
          item={editItem}
          categories={editCategories}
          currency={currency}
          onClose={() => setEditItem(null)}
          onSaved={load}
        />
      )}
      {adjustItem && (
        <AdjustDialog item={adjustItem} currency={currency} onClose={() => setAdjustItem(null)} onSaved={load} />
      )}
      {settingsItem && (
        <ItemSettingsDialog item={settingsItem} currency={currency} onClose={() => setSettingsItem(null)} onSaved={load} />
      )}
      {detailItem && (
        <ItemDetailDialog
          item={detailItem}
          currency={currency}
          onClose={() => setDetailItem(null)}
          onEdit={setEditItem}
          onPurchase={(item) => setPurchaseFor(item.id)}
          onAdjust={setAdjustItem}
          onSettings={setSettingsItem}
          onHistory={(item) => void openHistory(item)}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Expenses
// ---------------------------------------------------------------------------

function ExpenseDialog({
  expense,
  currency,
  categories,
  onClose,
  onSaved,
}: {
  expense: Expense | null
  currency: Currency
  categories: string[]
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const [title, setTitle] = useState(expense?.title ?? '')
  const [amount, setAmount] = useState(expense ? (expense.amountMinor / 10 ** currency.decimals).toFixed(currency.decimals) : '')
  const [category, setCategory] = useState(expense?.category ?? 'rent')
  const [expenseDate, setExpenseDate] = useState(expense?.expenseDate ?? localToday())
  const [paymentMethod, setPaymentMethod] = useState(expense?.paymentMethod ?? 'cash')
  const [description, setDescription] = useState(expense?.description ?? '')
  const [file, setFile] = useState<File | null>(null)
  const [removeAttachment, setRemoveAttachment] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save(event: React.FormEvent) {
    event.preventDefault()
    const amountMinor = toMinor(amount || '0', currency.decimals)
    if (amountMinor <= 0) return setError('أدخل مبلغًا صحيحًا أكبر من صفر.')
    setBusy(true)
    setError('')
    try {
      let id = expense?.id
      if (expense) {
        await api(`/api/finance/expenses/${expense.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ title, amountMinor, category, expenseDate, paymentMethod, description: description || null }),
        })
      } else {
        const created = await api<{ expense: Expense }>('/api/finance/expenses', {
          method: 'POST',
          body: JSON.stringify({ title, amountMinor, category, expenseDate, paymentMethod, description: description || null }),
        })
        id = created.expense.id
      }
      if (id && file) {
        const form = new FormData()
        form.set('file', file)
        const response = await fetch(`/api/finance/expenses/${id}/receipt`, {
          method: 'POST',
          headers: sessionAuthHeaders(),
          body: form,
          credentials: 'include',
        })
        if (!response.ok) {
          const body = await response.json().catch(() => null)
          throw new Error(body?.error?.message || 'تعذّر رفع المرفق.')
        }
      } else if (id && expense?.hasAttachment && removeAttachment) {
        await api(`/api/finance/expenses/${id}/receipt`, { method: 'DELETE' })
      }
      await onSaved()
      onClose()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={expense ? 'تعديل مصروف' : 'تسجيل مصروف'}>
      <form className="modal wide" onSubmit={save}>
        <div className="section-head">
          <div>
            <h3>{expense ? 'تعديل المصروف' : 'تسجيل مصروف'}</h3>
            <p className="muted tiny">{expense ? `سجّله ${expense.recordedBy}` : 'يُسجَّل باسم الموظف الذي أدخله.'}</p>
          </div>
          <button type="button" className="quiet tiny-btn" onClick={onClose} disabled={busy}>إغلاق</button>
        </div>
        <div className="form-grid">
          <label className="wide">
            عنوان المصروف
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} required />
          </label>
          <label>
            المبلغ ({currency.symbol})
            <input type="number" min={0} step={currency.decimals ? 0.01 : 1} dir="ltr" value={amount} onChange={(e) => setAmount(e.target.value)} required />
          </label>
          <label>
            التصنيف
            <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
              {categories.map((key) => (
                <option key={key} value={key}>{EXPENSE_CATEGORY_AR[key] ?? key}</option>
              ))}
            </select>
            <small>«شراء مخزون» يُحفظ للمتابعة النقدية فقط ولا يُحسب مصروفًا تشغيليًا مزدوجًا.</small>
          </label>
          <label>
            التاريخ
            <input type="date" value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} required />
          </label>
          <label>
            طريقة الدفع
            <select className="select" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
              {Object.keys(METHOD_AR).map((key) => (
                <option key={key} value={key}>{METHOD_AR[key]}</option>
              ))}
            </select>
          </label>
          <label className="wide">
            الوصف (اختياري)
            <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
          </label>
          <label className="wide">
            إيصال أو مرفق (اختياري — صورة أو PDF حتى ١٫٥ ميغابايت)
            <input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setRemoveAttachment(false) }} />
          </label>
          {expense?.hasAttachment && !file && (
            <label className="wide fin-check">
              <input type="checkbox" checked={removeAttachment} onChange={(e) => setRemoveAttachment(e.target.checked)} />
              إزالة المرفق الحالي ({expense.attachmentName || 'مرفق'})
            </label>
          )}
        </div>
        {error && <p role="alert" className="error" style={{ marginTop: 12 }}>{error}</p>}
        <div className="form-actions">
          <button type="button" className="quiet" onClick={onClose} disabled={busy}>إلغاء</button>
          <button className="primary" disabled={busy}>{busy ? 'جارٍ الحفظ…' : 'حفظ المصروف'}</button>
        </div>
      </form>
    </div>
  )
}

function ExpensesSection({ query, currency, isOwner }: { query: string; currency: Currency; isOwner: boolean }) {
  const [data, setData] = useState<ExpensesData | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [page, setPage] = useState(1)
  const [editing, setEditing] = useState<Expense | null | undefined>(undefined)
  const [busyId, setBusyId] = useState('')

  const load = useCallback(async () => {
    try {
      setData(await api<ExpensesData>(`/api/finance/expenses?${query}`))
      setError('')
    } catch (e) {
      setError(errorText(e))
    }
  }, [query])

  useEffect(() => {
    void load()
  }, [load])

  const rows = useMemo(() => {
    const text = search.trim().toLowerCase()
    return (data?.expenses ?? []).filter((expense) => {
      if (category && expense.category !== category) return false
      if (text && !expense.title.toLowerCase().includes(text) && !expense.recordedBy.toLowerCase().includes(text)) return false
      return true
    })
  }, [data, search, category])
  const pages = Math.max(1, Math.ceil(rows.length / 12))
  const pageRows = rows.slice((Math.min(page, pages) - 1) * 12, Math.min(page, pages) * 12)
  useEffect(() => setPage(1), [search, category])

  async function remove(expense: Expense) {
    if (!confirm(`حذف مصروف «${expense.title}»؟ يُحفظ سجل التدقيق بالحركة.`)) return
    setBusyId(expense.id)
    setError('')
    setNotice('')
    try {
      await api(`/api/finance/expenses/${expense.id}`, {
        method: 'DELETE',
        body: JSON.stringify({ reason: null }),
      })
      setNotice('حُذف المصروف.')
      await load()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusyId('')
    }
  }

  async function openAttachment(expense: Expense) {
    try {
      const response = await fetch(`/api/finance/expenses/${expense.id}/receipt`, {
        headers: sessionAuthHeaders(),
        credentials: 'include',
      })
      if (!response.ok) throw new Error('تعذّر فتح المرفق.')
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      window.open(url, '_blank', 'noopener')
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (e) {
      setError(errorText(e))
    }
  }

  if (error && !data) return <p role="alert" className="error">{error}</p>
  if (!data) return <p className="muted">جارٍ تحميل المصروفات…</p>

  return (
    <div className="stack-lg">
      <section className="fin-kpis">
        <KpiCard label="إجمالي مصروفات الفترة" value={amt(data.totals.totalMinor, currency)} hint={`${data.totals.count} سجل`} />
        {data.totals.byCategory.slice(0, 3).map((entry) => (
          <KpiCard
            key={entry.category}
            label={EXPENSE_CATEGORY_AR[entry.category] ?? entry.category}
            value={amt(entry.amountMinor, currency)}
            hint={`${entry.count} سجل`}
          />
        ))}
      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <h3>المصروفات</h3>
            <p className="muted tiny">الفترة {data.range.from} → {data.range.to}. المصروفات هنا مصروفات تشغيلية تُخصم من إجمالي الربح.</p>
          </div>
          <button className="primary" type="button" onClick={() => setEditing(null)}>+ تسجيل مصروف</button>
        </div>
        {error && <p role="alert" className="error">{error}</p>}
        {notice && <p className="fin-notice">{notice}</p>}
        <div className="fin-toolbar no-print">
          <input placeholder="بحث بالعنوان أو الموظف…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="بحث في المصروفات" />
          <select className="select" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="التصنيف">
            <option value="">كل التصنيفات</option>
            {data.totals.byCategory.map((entry) => (
              <option key={entry.category} value={entry.category}>{EXPENSE_CATEGORY_AR[entry.category] ?? entry.category}</option>
            ))}
          </select>
        </div>
        {pageRows.length ? (
          <div className="table-wrap">
            <table className="fin-table fin-cards">
              <thead>
                <tr><th>التاريخ</th><th>العنوان</th><th>التصنيف</th><th>المبلغ</th><th>الدفع</th><th>سجّله</th><th>المرفق</th><th className="no-print">إجراءات</th></tr>
              </thead>
              <tbody>
                {pageRows.map((expense) => (
                  <tr key={expense.id}>
                    <td dir="ltr" data-label="التاريخ">{expense.expenseDate}</td>
                    <td data-label="العنوان">
                      <strong>{expense.title}</strong>
                      {expense.description && <div className="muted tiny">{expense.description}</div>}
                    </td>
                    <td data-label="التصنيف"><span className="fin-chip muted">{EXPENSE_CATEGORY_AR[expense.category] ?? expense.category}</span></td>
                    <td dir="ltr" data-label="المبلغ">{amt(expense.amountMinor, currency)}</td>
                    <td data-label="الدفع">{METHOD_AR[expense.paymentMethod] ?? expense.paymentMethod}</td>
                    <td data-label="سجّله">{expense.recordedBy}</td>
                    <td data-label="المرفق">
                      {expense.hasAttachment ? (
                        <button type="button" className="quiet tiny-btn" onClick={() => void openAttachment(expense)}>
                          عرض المرفق
                        </button>
                      ) : (
                        <span className="muted tiny">—</span>
                      )}
                    </td>
                    <td className="no-print fin-cards-actions">
                      <div className="fin-row-actions">
                        <button type="button" className="quiet tiny-btn" onClick={() => setEditing(expense)}>تعديل</button>
                        {isOwner && (
                          <button type="button" className="quiet tiny-btn danger" disabled={busyId === expense.id} onClick={() => void remove(expense)}>
                            {busyId === expense.id ? '…' : 'حذف'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted tiny fin-empty">لا مصروفات في هذه الفترة. اضغط «تسجيل مصروف» لإضافة أول مصروف.</p>
        )}
        <Pager page={Math.min(page, pages)} pages={pages} onPage={setPage} />
      </section>

      {editing !== undefined && (
        <ExpenseDialog
          expense={editing}
          currency={currency}
          categories={data.categories}
          onClose={() => setEditing(undefined)}
          onSaved={load}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Profit & loss
// ---------------------------------------------------------------------------

function PnlSection({ query, currency }: { query: string; currency: Currency }) {
  const [activity, setActivity] = useState<'all' | 'playstation' | 'cafe'>('all')
  const [data, setData] = useState<PnlData | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    setError('')
    api<PnlData>(`/api/finance/pnl?${query}&activity=${activity}`)
      .then((result) => live && setData(result))
      .catch((e) => live && setError(errorText(e)))
    return () => {
      live = false
    }
  }, [query, activity])

  if (error) return <p role="alert" className="error">{error}</p>
  if (!data) return <p className="muted">جارٍ تحميل قائمة الأرباح والخسائر…</p>
  const t = data.totals
  return (
    <div className="stack-lg">
      <div className="fin-toolbar no-print">
        <div className="segmented fin-presets">
          <button type="button" className={activity === 'all' ? 'active' : ''} onClick={() => setActivity('all')}>كل النشاط</button>
          <button type="button" className={activity === 'playstation' ? 'active' : ''} onClick={() => setActivity('playstation')}>البلايستيشن</button>
          <button type="button" className={activity === 'cafe' ? 'active' : ''} onClick={() => setActivity('cafe')}>الكافيه</button>
        </div>
        <button type="button" className="quiet" onClick={() => window.print()}>طباعة / PDF</button>
      </div>

      <section className="card fin-print">
        <div className="section-head">
          <div>
            <h3>قائمة الأرباح والخسائر — {data.cafeName}</h3>
            <p className="muted tiny">
              الفترة {data.range.from} → {data.range.to} · أُنشئت {formatStamp(data.generatedAt)} · النشاط:{' '}
              {activity === 'all' ? 'كل النشاط' : activity === 'playstation' ? 'البلايستيشن' : 'الكافيه'}
            </p>
          </div>
          <span className="pill">P&amp;L</span>
        </div>

        <div className="table-wrap">
          <table>
            <thead><tr><th>البند</th><th>المبلغ</th><th>ملاحظة</th></tr></thead>
            <tbody>
              <tr><td><strong>١. إجمالي الإيراد</strong></td><td dir="ltr"><strong>{amt(t.revenueMinor, currency)}</strong></td><td className="muted tiny">فواتير غير ملغاة</td></tr>
              <tr><td>وقت اللعب</td><td dir="ltr">{amt(t.playTimeRevenueMinor, currency)}</td><td className="muted tiny">من الجلسات المغلقة</td></tr>
              <tr><td>مبيعات أصناف الكافيه</td><td dir="ltr">{amt(t.cafeItemsRevenueMinor, currency)}</td><td className="muted tiny">قبل الخصومات والولاء</td></tr>
              {t.adjustmentsMinor !== 0 && (
                <tr><td>خصومات وولاء وضريبة وتسويات</td><td dir="ltr">{amt(t.adjustmentsMinor, currency)}</td><td className="muted tiny">فرق بين الفواتير والأصناف</td></tr>
              )}
              <tr><td><strong>٢. تكلفة البضاعة المباعة</strong></td><td dir="ltr"><strong>{amt(t.cogsMinor, currency)}</strong></td><td className="muted tiny">تكلفة الأصناف عند بيعها فقط</td></tr>
              <tr><td><strong>٣. إجمالي الربح</strong></td><td dir="ltr"><strong>{amt(t.grossProfitMinor, currency)}</strong></td><td className="muted tiny">الهامش {pctText(t.grossMarginBp)}</td></tr>
              <tr>
                <td><strong>٤. المصروفات التشغيلية</strong></td>
                <td dir="ltr"><strong>{amt(t.operatingExpensesMinor, currency)}</strong></td>
                <td className="muted tiny">{data.operatingExpenses.length} تصنيف</td>
              </tr>
              {data.operatingExpenses.map((entry) => (
                <tr key={entry.category}>
                  <td className="fin-subrow">{EXPENSE_CATEGORY_AR[entry.category] ?? entry.category}</td>
                  <td dir="ltr">{amt(entry.amountMinor, currency)}</td>
                  <td className="muted tiny">{entry.count} سجل</td>
                </tr>
              ))}
              <tr>
                <td><strong>٥. صافي الربح</strong></td>
                <td dir="ltr" className={t.netProfitMinor !== null && t.netProfitMinor < 0 ? 'fin-loss' : ''}>
                  <strong>{t.netProfitMinor === null ? '—' : amt(t.netProfitMinor, currency)}</strong>
                </td>
                <td className="muted tiny">{t.netProfitMinor === null ? 'المصروفات لا تُقسَّم حسب النشاط' : `الهامش ${pctText(t.netMarginBp)}`}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="muted tiny fin-note">
          إجمالي الربح = الإيراد − تكلفة البضاعة المباعة. صافي الربح = إجمالي الربح − المصروفات التشغيلية.
          مشتريات المخزون ({amt(t.inventoryPurchasesMinor, currency)}) أصول وليست مصروفًا تشغيليًا في هذه القائمة.
        </p>
      </section>

      <section className="card fin-print">
        <div className="section-head">
          <h3>تفصيل النشاط: البلايستيشن مقابل الكافيه</h3>
        </div>
        <div className="fin-kpis">
          <KpiCard
            label="إجمالي مدفوع الأجهزة (البلايستيشن)"
            value={amt(data.breakdown.playstation.revenueMinor, currency)}
            hint={`الربح ${amt(data.breakdown.playstation.grossProfitMinor, currency)}`}
            tone={data.breakdown.playstation.grossProfitMinor < 0 ? 'bad' : 'good'}
          />
          <KpiCard
            label="إجمالي مدفوع الكافيه"
            value={amt(data.breakdown.cafe.revenueMinor, currency)}
            hint={`الربح ${amt(data.breakdown.cafe.grossProfitMinor, currency)}`}
            tone={data.breakdown.cafe.grossProfitMinor < 0 ? 'bad' : 'good'}
          />
          <KpiCard
            label="المجموع (الأجهزة + الكافيه)"
            value={amt(data.breakdown.total.revenueMinor, currency)}
            hint={`إجمالي الربح ${amt(data.breakdown.total.grossProfitMinor, currency)}`}
            tone={data.breakdown.total.grossProfitMinor < 0 ? 'bad' : 'good'}
          />
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>النشاط</th><th>إجمالي المدفوع</th><th>تكلفة البضاعة</th><th>إجمالي الربح</th><th>الهامش</th></tr></thead>
            <tbody>
              <tr>
                <td>الأجهزة (جلسات البلايستيشن)</td>
                <td dir="ltr">{amt(data.breakdown.playstation.revenueMinor, currency)}</td>
                <td dir="ltr">{amt(data.breakdown.playstation.cogsMinor, currency)}</td>
                <td dir="ltr">{amt(data.breakdown.playstation.grossProfitMinor, currency)}</td>
                <td dir="ltr">{pctText(data.breakdown.playstation.revenueMinor ? Math.round((data.breakdown.playstation.grossProfitMinor * 10000) / data.breakdown.playstation.revenueMinor) : null)}</td>
              </tr>
              <tr>
                <td>الكافيه (كاشير وسفري)</td>
                <td dir="ltr">{amt(data.breakdown.cafe.revenueMinor, currency)}</td>
                <td dir="ltr">{amt(data.breakdown.cafe.cogsMinor, currency)}</td>
                <td dir="ltr">{amt(data.breakdown.cafe.grossProfitMinor, currency)}</td>
                <td dir="ltr">{pctText(data.breakdown.cafe.revenueMinor ? Math.round((data.breakdown.cafe.grossProfitMinor * 10000) / data.breakdown.cafe.revenueMinor) : null)}</td>
              </tr>
              <tr>
                <td><strong>المجموع (الاثنان)</strong></td>
                <td dir="ltr"><strong>{amt(data.breakdown.total.revenueMinor, currency)}</strong></td>
                <td dir="ltr"><strong>{amt(data.breakdown.total.cogsMinor, currency)}</strong></td>
                <td dir="ltr"><strong>{amt(data.breakdown.total.grossProfitMinor, currency)}</strong></td>
                <td dir="ltr"><strong>{pctText(data.breakdown.total.revenueMinor ? Math.round((data.breakdown.total.grossProfitMinor * 10000) / data.breakdown.total.revenueMinor) : null)}</strong></td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="muted tiny fin-note">
          وقت اللعب داخل جلسات البلايستيشن: {amt(data.breakdown.playstation.playTimeMinor, currency)} · مبيعات الكافيه داخل الجلسات:{' '}
          {amt(data.breakdown.playstation.cafeItemsMinor, currency)} · استردادات نقدية: {amt(t.refundsMinor, currency)}.
        </p>
      </section>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Analytics & recommendations
// ---------------------------------------------------------------------------

function AnalyticsSection({ query, currency }: { query: string; currency: Currency }) {
  const [data, setData] = useState<AnalyticsData | null>(null)
  const [error, setError] = useState('')
  const [productSearch, setProductSearch] = useState('')

  useEffect(() => {
    let live = true
    setError('')
    api<AnalyticsData>(`/api/finance/analytics?${query}`)
      .then((result) => live && setData(result))
      .catch((e) => live && setError(errorText(e)))
    return () => {
      live = false
    }
  }, [query])

  if (error) return <p role="alert" className="error">{error}</p>
  if (!data) return <p className="muted">جارٍ تحميل التحليلات…</p>
  const trackedProducts = [...data.productSales].sort((a, b) => b.revenueMinor - a.revenueMinor)
  const leastProducts = [...data.productSales].sort((a, b) => a.qty - b.qty).slice(0, 8)
  const profitable = [...data.productSales].sort((a, b) => b.profitMinor - a.profitMinor).slice(0, 10)
  const highRevLowProfit = data.productSales.filter(
    (row) => row.cogsMinor > 0 && row.marginBp !== null && row.marginBp < 2000,
  )
  const text = productSearch.trim().toLowerCase()
  const searchedProducts = trackedProducts.filter((row) => !text || row.name.toLowerCase().includes(text) || row.category.toLowerCase().includes(text))
  const ps = data.playstation
  const inv = data.inventory

  return (
    <div className="stack-lg">
      {data.alerts.length > 0 && (
        <section className="card fin-alerts-card">
          <div className="section-head">
            <h3>تنبيهات مهمة</h3>
            <span className="pill">{data.alerts.length}</span>
          </div>
          <ul className="fin-alerts">
            {data.alerts.map((alert, index) => (
              <AlertBanner key={`${alert.code}-${index}`} alert={alert} currency={currency} />
            ))}
          </ul>
        </section>
      )}

      <section className="fin-recs-section">
        <div className="section-head">
          <div>
            <h3>التوصيات الذكية</h3>
            <p className="muted tiny">محسوبة من بيانات الفترة {data.range.from} → {data.range.to} ومقارنتها بالفترة السابقة. إرشادية فقط.</p>
          </div>
          <span className="pill">{data.recommendations.length}</span>
        </div>
        {data.recommendations.length ? (
          <div className="fin-recs">
            {data.recommendations.map((rec) => (
              <RecommendationCard key={rec.id} rec={rec} />
            ))}
          </div>
        ) : (
          <p className="muted tiny fin-empty">لا توصيات حالية: لا توجد إشارات كافية في البيانات لهذه الفترة.</p>
        )}
      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <h3>تحليل المبيعات</h3>
            <p className="muted tiny">الإيراد اليومي والشهري، والأصناف الأكثر بيعًا وربحًا، والتوزيع حسب الساعة والنشاط.</p>
          </div>
        </div>
        <LineChart
          dates={data.series.map((row) => row.date)}
          currency={currency}
          series={[
            { label: 'الإيراد', color: '#35b6ff', values: data.series.map((row) => row.revenueMinor) },
            { label: 'صافي الربح', color: '#46d6a0', values: data.series.map((row) => row.netProfitMinor) },
          ]}
        />
        <div className="grid two" style={{ marginTop: 16 }}>
          <div>
            <h4 className="fin-subhead">الإيراد الشهري</h4>
            {data.monthly.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>الشهر</th><th>الإيراد</th><th>تكلفة البضاعة</th><th>صافي الربح</th></tr></thead>
                  <tbody>
                    {data.monthly.map((row) => (
                      <tr key={row.month}>
                        <td dir="ltr">{row.month}</td>
                        <td dir="ltr">{amt(row.revenueMinor, currency)}</td>
                        <td dir="ltr">{amt(row.cogsMinor, currency)}</td>
                        <td dir="ltr" className={row.netProfitMinor < 0 ? 'fin-loss' : ''}>{amt(row.netProfitMinor, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted tiny fin-empty">لا بيانات شهرية.</p>
            )}
          </div>
          <div>
            <h4 className="fin-subhead">توزيع الإيراد حسب النشاط</h4>
            <BarList
              rows={[
                { label: 'وقت اللعب', value: data.activity.playTimeRevenueMinor, display: amt(data.activity.playTimeRevenueMinor, currency) },
                { label: 'كافيه داخل الجلسات', value: data.activity.sessionItemsRevenueMinor, display: amt(data.activity.sessionItemsRevenueMinor, currency) },
                { label: 'كاشير وسفري', value: data.activity.counterRevenueMinor, display: amt(data.activity.counterRevenueMinor, currency) },
              ]}
            />
            <h4 className="fin-subhead" style={{ marginTop: 16 }}>الإيراد حسب الصف / الموظف</h4>
            {data.shifts.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>الوردية</th><th>الموظف</th><th>الصافي</th></tr></thead>
                  <tbody>
                    {data.shifts.slice(0, 6).map((shift) => (
                      <tr key={shift.id}>
                        <td dir="ltr">{formatStamp(shift.openedAt)}</td>
                        <td>{shift.staffName || '—'}</td>
                        <td dir="ltr">{amt(shift.netMinor, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted tiny fin-empty">الورديات غير مسجّلة على الدفعات بعد، لذلك لا يوجد تحليل حسب الوردية.</p>
            )}
          </div>
        </div>

        <div style={{ marginTop: 16 }}>
          <h4 className="fin-subhead">المبيعات حسب ساعة اليوم</h4>
          <ColumnChart
            rows={data.salesByHour.map((row) => ({
              label: String(row.hour).padStart(2, '0'),
              value: row.revenueMinor,
              tip: `${String(row.hour).padStart(2, '0')}:00 · ${amt(row.revenueMinor, currency)} · ${row.sessions} فاتورة`,
            }))}
            currency={currency}
          />
        </div>

        <div className="fin-toolbar no-print" style={{ marginTop: 16 }}>
          <input placeholder="بحث في الأصناف…" value={productSearch} onChange={(e) => setProductSearch(e.target.value)} aria-label="بحث في الأداء" />
        </div>
        <div className="grid two">
          <div>
            <h4 className="fin-subhead">أداء الأصناف</h4>
            {searchedProducts.length ? (
              <div className="table-wrap">
                <table className="fin-table">
                  <thead><tr><th>الصنف</th><th>الكمية</th><th>الإيراد</th><th>الربح</th><th>الهامش</th></tr></thead>
                  <tbody>
                    {searchedProducts.slice(0, 12).map((row) => (
                      <tr key={row.productId ?? row.name}>
                        <td>{row.name}<div className="muted tiny">{row.category || '—'}</div></td>
                        <td dir="ltr">{row.qty}</td>
                        <td dir="ltr">{amt(row.revenueMinor, currency)}</td>
                        <td dir="ltr" className={row.profitMinor < 0 ? 'fin-loss' : ''}>{amt(row.profitMinor, currency)}</td>
                        <td dir="ltr" className={row.marginBp !== null && row.marginBp < 0 ? 'fin-loss' : ''}>{pctText(row.marginBp)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted tiny fin-empty">لا مبيعات أصناف في الفترة.</p>
            )}
          </div>
          <div>
            <h4 className="fin-subhead">الأصناف الأكثر ربحًا</h4>
            {profitable.length ? (
              <BarList
                rows={profitable.map((row) => ({
                  label: row.name,
                  value: row.profitMinor,
                  display: amt(row.profitMinor, currency),
                  tone: row.profitMinor < 0 ? 'bad' : 'good',
                }))}
              />
            ) : (
              <p className="muted tiny fin-empty">لا بيانات.</p>
            )}
            <h4 className="fin-subhead" style={{ marginTop: 16 }}>الأقل بيعًا</h4>
            {leastProducts.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>الصنف</th><th>الكمية</th><th>الإيراد</th></tr></thead>
                  <tbody>
                    {leastProducts.map((row) => (
                      <tr key={row.productId ?? row.name}>
                        <td>{row.name}</td>
                        <td dir="ltr">{row.qty}</td>
                        <td dir="ltr">{amt(row.revenueMinor, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted tiny fin-empty">لا بيانات.</p>
            )}
            {highRevLowProfit.length > 0 && (
              <>
                <h4 className="fin-subhead" style={{ marginTop: 16 }}>إيراد مرتفع بربح منخفض</h4>
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>الصنف</th><th>الإيراد</th><th>الهامش</th></tr></thead>
                    <tbody>
                      {highRevLowProfit.map((row) => (
                        <tr key={row.productId ?? row.name}>
                          <td>{row.name}</td>
                          <td dir="ltr">{amt(row.revenueMinor, currency)}</td>
                          <td dir="ltr">{pctText(row.marginBp)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <h3>تحليل المخزون</h3>
            <p className="muted tiny">قيمة المخزون {amt(inv.summary.inventoryValueMinor, currency)} · خسائر التسويات {amt(inv.summary.stockLossMinor, currency)}</p>
          </div>
        </div>
        <div>
          <h4 className="fin-subhead">قيمة المخزون خلال الفترة</h4>
          <LineChart
            dates={inv.valueSeries.map((row) => row.date)}
            currency={currency}
            series={[{ label: 'قيمة المخزون', color: '#ff8a3d', values: inv.valueSeries.map((row) => row.inventoryValueMinor) }]}
          />
        </div>
        <div className="grid two" style={{ marginTop: 16 }}>
          <div>
            <h4 className="fin-subhead">أصناف سريعة الحركة</h4>
            {inv.fastMoving.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>الصنف</th><th>المباع</th><th>المخزون</th><th>تغطية (يوم)</th></tr></thead>
                  <tbody>
                    {inv.fastMoving.map((row) => (
                      <tr key={row.id}>
                        <td>{row.name}</td>
                        <td dir="ltr">{row.soldQty}</td>
                        <td dir="ltr">{row.stockQty}</td>
                        <td dir="ltr">{row.daysCover ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted tiny fin-empty">لا أصناف متتبَّعة مباعة في الفترة.</p>
            )}
            <h4 className="fin-subhead" style={{ marginTop: 14 }}>أصناف بطيئة الحركة (بدون مبيعات)</h4>
            {inv.slowMoving.length ? (
              <BarList
                rows={inv.slowMoving.map((row) => ({
                  label: `${row.name} (${row.stockQty})`,
                  value: row.inventoryValueMinor,
                  display: amt(row.inventoryValueMinor, currency),
                  tone: 'muted' as const,
                }))}
              />
            ) : (
              <p className="muted tiny fin-empty">كل الأصناف المتتبَّعة لها مبيعات في الفترة.</p>
            )}
            <h4 className="fin-subhead" style={{ marginTop: 14 }}>مخزون مفرط</h4>
            {inv.overstocked.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>الصنف</th><th>المخزون</th><th>المباع</th><th>تغطية</th><th>القيمة</th></tr></thead>
                  <tbody>
                    {inv.overstocked.map((row) => (
                      <tr key={row.id}>
                        <td>{row.name}</td>
                        <td dir="ltr">{row.stockQty}</td>
                        <td dir="ltr">{row.soldQty}</td>
                        <td dir="ltr">{row.daysCover ?? '—'}</td>
                        <td dir="ltr">{amt(row.inventoryValueMinor, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted tiny fin-empty">لا مخزون مفرط.</p>
            )}
          </div>
          <div>
            <h4 className="fin-subhead">أصناف قاربت صلاحيتها</h4>
            {inv.expiring.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>الصنف</th><th>الصلاحية</th><th>المتبقي</th><th>الوحدات</th></tr></thead>
                  <tbody>
                    {inv.expiring.map((row) => (
                      <tr key={`${row.productId}-${row.expirationDate}`}>
                        <td>{row.productName}</td>
                        <td dir="ltr">{row.expirationDate}</td>
                        <td dir="ltr" className={row.daysLeft < 0 ? 'fin-loss' : ''}>
                          {row.daysLeft < 0 ? `منتهية منذ ${Math.abs(row.daysLeft)} يوم` : `${row.daysLeft} يوم`}
                        </td>
                        <td dir="ltr">{row.totalUnits}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted tiny fin-empty">لا دفعات قاربت الانتهاء خلال ٣٠ يومًا.</p>
            )}
            <h4 className="fin-subhead" style={{ marginTop: 14 }}>أصناف ارتفعت تكلفتها</h4>
            {inv.costIncreased.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>الصنف</th><th>التكلفة السابقة</th><th>التكلفة الأخيرة</th><th>التغير</th></tr></thead>
                  <tbody>
                    {inv.costIncreased.map((row) => (
                      <tr key={row.id}>
                        <td>{row.name}</td>
                        <td dir="ltr">{costText(row.previousCostMicros, currency)}</td>
                        <td dir="ltr">{costText(row.latestCostMicros, currency)}</td>
                        <td dir="ltr" className="fin-loss">{pctText(row.costChangeBp)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted tiny fin-empty">لا أصناف ارتفعت تكلفتها بين آخر عمليتي شراء.</p>
            )}
            <h4 className="fin-subhead" style={{ marginTop: 14 }}>تسويات وخسائر المخزون</h4>
            {inv.adjustments.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>الوقت</th><th>الصنف</th><th>الكمية</th><th>القيمة</th><th>السبب</th><th>بواسطة</th></tr></thead>
                  <tbody>
                    {inv.adjustments.slice(0, 10).map((row) => (
                      <tr key={row.id}>
                        <td dir="ltr">{formatStamp(row.createdAt)}</td>
                        <td>{row.productName}</td>
                        <td dir="ltr" className={row.qtyDelta < 0 ? 'fin-loss' : ''}>{row.qtyDelta > 0 ? `+${row.qtyDelta}` : row.qtyDelta}</td>
                        <td dir="ltr">{amt(row.valueDeltaMinor, currency)}</td>
                        <td className="muted tiny">{row.note || '—'}</td>
                        <td>{row.actorName || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted tiny fin-empty">لا تسويات مخزون في الفترة.</p>
            )}
          </div>
        </div>
      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <h3>تحليلات تشغيل البلايستيشن</h3>
            <p className="muted tiny">من الجلسات المغلقة وفواتيرها خلال الفترة. نسبة الإشغال محسوبة على أساس ٢٤ ساعة × عدد الأيام لكل جهاز في الخدمة.</p>
          </div>
        </div>
        <div className="fin-kpis">
          <KpiCard label="عدد الجلسات" value={String(ps.sessions)} />
          <KpiCard label="ساعات اللعب" value={(ps.billedMinutes / 60).toFixed(1)} hint={`${ps.billedMinutes} دقيقة`} />
          <KpiCard label="إيراد وقت اللعب" value={amt(ps.timeRevenueMinor, currency)} />
          <KpiCard label="نسبة إشغال الأسطول" value={pctText(ps.utilizationBp)} hint={`${ps.activeDevices} جهاز في الخدمة`} />
          <KpiCard label="أجهزة بالصيانة حاليًا" value={String(ps.maintenanceDevices)} hint="التوقف التاريخي غير مسجَّل" />
        </div>
        <div className="grid two" style={{ marginTop: 16 }}>
          <div>
            <h4 className="fin-subhead">الإيراد والإشغال لكل جهاز</h4>
            {ps.consoles.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>الجهاز</th><th>النوع</th><th>الجلسات</th><th>الدقائق</th><th>الإيراد</th><th>الإشغال</th></tr></thead>
                  <tbody>
                    {ps.consoles.map((row) => (
                      <tr key={row.id}>
                        <td>{row.label}</td>
                        <td>{row.typeCode}</td>
                        <td dir="ltr">{row.sessions}</td>
                        <td dir="ltr">{row.minutes}</td>
                        <td dir="ltr">{amt(row.revenueMinor, currency)}</td>
                        <td dir="ltr">{pctText(row.utilizationBp)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted tiny fin-empty">لا جلسات أجهزة مغلقة في الفترة.</p>
            )}
          </div>
          <div>
            <h4 className="fin-subhead">ساعات الذروة (بداية الجلسات)</h4>
            {ps.peakHours.length ? (
              <BarList
                rows={ps.peakHours.map((row) => ({
                  label: `${String(row.hour).padStart(2, '0')}:00 (${row.sessions} جلسة)`,
                  value: row.sessions,
                  display: `${row.minutes} دقيقة`,
                }))}
              />
            ) : (
              <p className="muted tiny fin-empty">لا جلسات في الفترة.</p>
            )}
            <h4 className="fin-subhead" style={{ marginTop: 14 }}>الإيراد حسب نوع الجهاز</h4>
            {ps.byType.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>النوع</th><th>الجلسات</th><th>الدقائق</th><th>الإيراد</th></tr></thead>
                  <tbody>
                    {ps.byType.map((row) => (
                      <tr key={row.code}>
                        <td>{row.name} ({row.code})</td>
                        <td dir="ltr">{row.sessions}</td>
                        <td dir="ltr">{row.minutes}</td>
                        <td dir="ltr">{amt(row.revenueMinor, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted tiny fin-empty">لا بيانات أنواع أجهزة.</p>
            )}
          </div>
        </div>
      </section>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Reports & exporting
// ---------------------------------------------------------------------------

const REPORT_KINDS: { key: string; label: string }[] = [
  { key: 'daily', label: 'ملخص يومي' },
  { key: 'monthly', label: 'ملخص شهري' },
  { key: 'pnl', label: 'الأرباح والخسائر' },
  { key: 'products', label: 'ربحية المنتجات' },
  { key: 'inventory', label: 'تقييم المخزون' },
  { key: 'purchases', label: 'المشتريات' },
  { key: 'expenses', label: 'المصروفات' },
  { key: 'sales', label: 'أداء المبيعات' },
  { key: 'ps', label: 'تشغيل البلايستيشن' },
]

function ReportsSection({ query, currency }: { query: string; currency: Currency }) {
  const [kind, setKind] = useState('daily')
  const [data, setData] = useState<Record<string, unknown> | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setBusy(true)
    setError('')
    try {
      setData(await api<Record<string, unknown>>(`/api/finance/reports?kind=${kind}&${query}`))
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }, [kind, query])

  useEffect(() => {
    void load()
  }, [load])

  const range = (data?.range ?? { from: '', to: '' }) as { from: string; to: string }
  const rows = (data?.rows ?? []) as Record<string, number | string>[]
  const items = (data?.items ?? []) as InventoryItem[]
  const productSales = (data?.productSales ?? []) as ProductSale[]
  const purchases = (data?.purchases ?? []) as Purchase[]
  const expenses = (data?.expenses ?? []) as Expense[]

  function exportCsv() {
    if (!data) return
    const decimals = currency.decimals
    const a = (minor: number) => (minor / 10 ** decimals).toFixed(decimals)
    const cost = (micros: number) => (micros / COST_SCALE / 10 ** decimals).toFixed(4)
    const header: (string | number)[][] = [
      [`تقرير ${REPORT_KINDS.find((entry) => entry.key === kind)?.label ?? kind}`, String(data.cafeName ?? '')],
      ['الفترة', range.from, range.to],
      ['تاريخ الإنشاء', String(data.generatedAt ?? '')],
      [],
    ]
    let body: (string | number)[][] = []
    if (kind === 'daily' || kind === 'monthly') {
      body = [
        [kind === 'daily' ? 'اليوم' : 'الشهر', 'الإيراد', 'تكلفة البضاعة', 'إجمالي الربح', 'المصروفات التشغيلية', 'صافي الربح', 'مشتريات المخزون'],
        ...rows.map((row) => [
          String(row.date ?? row.month ?? ''),
          a(Number(row.revenueMinor ?? 0)),
          a(Number(row.cogsMinor ?? 0)),
          a(Number(row.grossProfitMinor ?? 0)),
          a(Number(row.operatingExpensesMinor ?? 0)),
          a(Number(row.netProfitMinor ?? 0)),
          a(Number(row.inventoryPurchasesMinor ?? 0)),
        ]),
      ]
    } else if (kind === 'pnl') {
      const t = (data.totals ?? {}) as PnlData['totals']
      body = [
        ['البند', 'المبلغ'],
        ['إجمالي الإيراد', a(t.revenueMinor ?? 0)],
        ['وقت اللعب', a(t.playTimeRevenueMinor ?? 0)],
        ['مبيعات أصناف الكافيه', a(t.cafeItemsRevenueMinor ?? 0)],
        ['تكلفة البضاعة المباعة', a(t.cogsMinor ?? 0)],
        ['إجمالي الربح', a(t.grossProfitMinor ?? 0)],
        ['المصروفات التشغيلية', a(t.operatingExpensesMinor ?? 0)],
        ['صافي الربح', a(t.netProfitMinor ?? 0)],
        ['مشتريات المخزون', a(t.inventoryPurchasesMinor ?? 0)],
      ]
    } else if (kind === 'products') {
      body = [
        ['الصنف', 'الكمية', 'الإيراد', 'تكلفة البضاعة', 'الربح', 'الهامش %'],
        ...productSales.map((row) => [
          row.name,
          row.qty,
          a(row.revenueMinor),
          a(row.cogsMinor),
          a(row.profitMinor),
          row.marginBp === null ? '' : (row.marginBp / 100).toFixed(2),
        ]),
      ]
    } else if (kind === 'inventory') {
      body = [
        ['الصنف', 'المخزون', 'تكلفة الوحدة', 'سعر البيع', 'قيمة المخزون', 'الربح/الوحدة', 'الهامش %'],
        ...items.map((item) => [
          item.name,
          item.stockQty,
          cost(item.avgCostMicros),
          a(item.priceMinor),
          a(item.inventoryValueMinor),
          a(item.profitPerUnitMinor),
          item.marginBp === null ? '' : (item.marginBp / 100).toFixed(2),
        ]),
      ]
    } else if (kind === 'purchases') {
      body = [
        ['التاريخ', 'الصنف', 'المورّد', 'سعر العبوة', 'وحدات/عبوة', 'عبوات', 'إجمالي الوحدات', 'تكلفة الوحدة', 'إجمالي التكلفة', 'ملغى'],
        ...purchases.map((purchase) => [
          purchase.purchaseDate,
          purchase.productName,
          purchase.supplier ?? '',
          a(purchase.packagePriceMinor),
          purchase.unitsPerPackage,
          purchase.packages,
          purchase.totalUnits,
          cost(purchase.unitCostMicros),
          a(purchase.totalCostMinor),
          purchase.voidedAt ? 'نعم' : 'لا',
        ]),
      ]
    } else if (kind === 'expenses') {
      body = [
        ['التاريخ', 'العنوان', 'التصنيف', 'المبلغ', 'طريقة الدفع', 'سجّله'],
        ...expenses.map((expense) => [
          expense.expenseDate,
          expense.title,
          EXPENSE_CATEGORY_AR[expense.category] ?? expense.category,
          a(expense.amountMinor),
          METHOD_AR[expense.paymentMethod] ?? expense.paymentMethod,
          expense.recordedBy,
        ]),
      ]
    } else if (kind === 'sales') {
      const t = (data.totals ?? {}) as PeriodMetrics
      body = [
        ['إجمالي الإيراد', a(t.revenueMinor ?? 0)],
        ['إيراد الجلسات', a(t.sessionRevenueMinor ?? 0)],
        ['إيراد الطلبات', a(t.orderRevenueMinor ?? 0)],
        ['المبيعات (وحدة)', t.itemsSoldQty ?? 0],
        [],
        ['الصنف', 'الكمية', 'الإيراد', 'الربح'],
        ...productSales.map((row) => [row.name, row.qty, a(row.revenueMinor), a(row.profitMinor)]),
      ]
    } else if (kind === 'ps') {
      const t = (data.totals ?? {}) as PeriodMetrics
      const ps = (data.playstation ?? {}) as AnalyticsData['playstation']
      body = [
        ['الجلسات', t.sessionsCount ?? 0],
        ['دقائق اللعب', t.billedMinutes ?? 0],
        ['إيراد وقت اللعب', a(t.playTimeRevenueMinor ?? 0)],
        ['نسبة الإشغال %', ((ps.utilizationBp ?? 0) / 100).toFixed(2)],
        [],
        ['الجهاز', 'النوع', 'الجلسات', 'الدقائق', 'الإيراد', 'الإشغال %'],
        ...(ps.consoles ?? []).map((row) => [
          row.label,
          row.typeCode,
          row.sessions,
          row.minutes,
          a(row.revenueMinor),
          (row.utilizationBp / 100).toFixed(2),
        ]),
      ]
    }
    downloadCsv(`finance-${kind}-${range.from}_${range.to}.csv`, [...header, ...body])
  }

  return (
    <div className="stack-lg">
      <div className="section-head no-print">
        <div>
          <h3>التقارير المالية</h3>
          <p className="muted tiny">اختر نوع التقرير ثم صدّر CSV يفتح في Excel أو اطبع PDF من المتصفح.</p>
        </div>
        <div className="fin-row-actions">
          <button type="button" className="quiet" onClick={exportCsv} disabled={!data}>تصدير CSV</button>
          <button type="button" className="quiet" onClick={() => window.print()} disabled={!data}>طباعة / PDF</button>
        </div>
      </div>
      <div className="fin-toolbar no-print">
        <select className="select" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="نوع التقرير">
          {REPORT_KINDS.map((entry) => (
            <option key={entry.key} value={entry.key}>{entry.label}</option>
          ))}
        </select>
      </div>
      {error && <p role="alert" className="error">{error}</p>}
      {!data && busy && <p className="muted">جارٍ تحميل التقرير…</p>}

      {data && (
        <section className="card fin-print">
          <div className="section-head">
            <div>
              <h3>{REPORT_KINDS.find((entry) => entry.key === kind)?.label ?? kind} — {String(data.cafeName ?? '')}</h3>
              <p className="muted tiny">
                الفترة {range.from} → {range.to} · تاريخ الإنشاء {formatStamp(String(data.generatedAt ?? ''))}
              </p>
            </div>
          </div>
          {kind === 'daily' || kind === 'monthly' ? (
            rows.length ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr><th>{kind === 'daily' ? 'اليوم' : 'الشهر'}</th><th>الإيراد</th><th>تكلفة البضاعة</th><th>إجمالي الربح</th><th>المصروفات التشغيلية</th><th>صافي الربح</th><th>مشتريات المخزون</th></tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={String(row.date ?? row.month)}>
                        <td dir="ltr">{String(row.date ?? row.month)}</td>
                        <td dir="ltr">{amt(Number(row.revenueMinor ?? 0), currency)}</td>
                        <td dir="ltr">{amt(Number(row.cogsMinor ?? 0), currency)}</td>
                        <td dir="ltr">{amt(Number(row.grossProfitMinor ?? 0), currency)}</td>
                        <td dir="ltr">{amt(Number(row.operatingExpensesMinor ?? 0), currency)}</td>
                        <td dir="ltr" className={Number(row.netProfitMinor ?? 0) < 0 ? 'fin-loss' : ''}>{amt(Number(row.netProfitMinor ?? 0), currency)}</td>
                        <td dir="ltr">{amt(Number(row.inventoryPurchasesMinor ?? 0), currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted tiny fin-empty">لا بيانات في هذه الفترة.</p>
            )
          ) : kind === 'pnl' ? (
            <PnlSummaryFromReport data={data} currency={currency} />
          ) : kind === 'products' ? (
            productSales.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>الصنف</th><th>الكمية</th><th>الإيراد</th><th>تكلفة المباع</th><th>الربح</th><th>الهامش</th></tr></thead>
                  <tbody>
                    {productSales.map((row) => (
                      <tr key={row.productId ?? row.name}>
                        <td>{row.name}</td>
                        <td dir="ltr">{row.qty}</td>
                        <td dir="ltr">{amt(row.revenueMinor, currency)}</td>
                        <td dir="ltr">{amt(row.cogsMinor, currency)}</td>
                        <td dir="ltr" className={row.profitMinor < 0 ? 'fin-loss' : ''}>{amt(row.profitMinor, currency)}</td>
                        <td dir="ltr">{pctText(row.marginBp)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted tiny fin-empty">لا مبيعات أصناف في الفترة.</p>
            )
          ) : kind === 'inventory' ? (
            items.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>الصنف</th><th>المخزون</th><th>تكلفة الوحدة</th><th>سعر البيع</th><th>قيمة المخزون</th><th>الربح/الوحدة</th><th>الهامش</th></tr></thead>
                  <tbody>
                    {items.map((item) => (
                      <tr key={item.id}>
                        <td>{item.name}</td>
                        <td dir="ltr">{item.stockQty}</td>
                        <td dir="ltr">{costText(item.avgCostMicros, currency)}</td>
                        <td dir="ltr">{amt(item.priceMinor, currency)}</td>
                        <td dir="ltr">{amt(item.inventoryValueMinor, currency)}</td>
                        <td dir="ltr">{amt(item.profitPerUnitMinor, currency)}</td>
                        <td dir="ltr">{pctText(item.marginBp)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted tiny fin-empty">لا أصناف متتبَّعة للمخزون بعد.</p>
            )
          ) : kind === 'purchases' ? (
            purchases.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>التاريخ</th><th>الصنف</th><th>المورّد</th><th>سعر العبوة</th><th>وحدات</th><th>عبوات</th><th>إجمالي الوحدات</th><th>تكلفة الوحدة</th><th>الإجمالي</th><th>ملغى</th></tr></thead>
                  <tbody>
                    {purchases.map((purchase) => (
                      <tr key={purchase.id} className={purchase.voidedAt ? 'fin-voided' : ''}>
                        <td dir="ltr">{purchase.purchaseDate}</td>
                        <td>{purchase.productName}</td>
                        <td>{purchase.supplier || '—'}</td>
                        <td dir="ltr">{amt(purchase.packagePriceMinor, currency)}</td>
                        <td dir="ltr">{purchase.unitsPerPackage}</td>
                        <td dir="ltr">{purchase.packages}</td>
                        <td dir="ltr">{purchase.totalUnits}</td>
                        <td dir="ltr">{costText(purchase.unitCostMicros, currency)}</td>
                        <td dir="ltr">{amt(purchase.totalCostMinor, currency)}</td>
                        <td>{purchase.voidedAt ? 'نعم' : 'لا'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted tiny fin-empty">لا مشتريات في الفترة.</p>
            )
          ) : kind === 'expenses' ? (
            expenses.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>التاريخ</th><th>العنوان</th><th>التصنيف</th><th>المبلغ</th><th>الدفع</th><th>سجّله</th></tr></thead>
                  <tbody>
                    {expenses.map((expense) => (
                      <tr key={expense.id}>
                        <td dir="ltr">{expense.expenseDate}</td>
                        <td>{expense.title}</td>
                        <td>{EXPENSE_CATEGORY_AR[expense.category] ?? expense.category}</td>
                        <td dir="ltr">{amt(expense.amountMinor, currency)}</td>
                        <td>{METHOD_AR[expense.paymentMethod] ?? expense.paymentMethod}</td>
                        <td>{expense.recordedBy}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted tiny fin-empty">لا مصروفات في الفترة.</p>
            )
          ) : (
            <SalesPsReport data={data} currency={currency} kind={kind} />
          )}
        </section>
      )}
    </div>
  )
}

function PnlSummaryFromReport({ data, currency }: { data: Record<string, unknown>; currency: Currency }) {
  const t = (data.totals ?? {}) as PeriodMetrics
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>البند</th><th>المبلغ</th></tr></thead>
        <tbody>
          <tr><td>إجمالي الإيراد</td><td dir="ltr">{amt(t.revenueMinor ?? 0, currency)}</td></tr>
          <tr><td>وقت اللعب</td><td dir="ltr">{amt(t.playTimeRevenueMinor ?? 0, currency)}</td></tr>
          <tr><td>مبيعات أصناف الكافيه</td><td dir="ltr">{amt(t.cafeItemsRevenueMinor ?? 0, currency)}</td></tr>
          <tr><td>تكلفة البضاعة المباعة</td><td dir="ltr">{amt(t.cogsMinor ?? 0, currency)}</td></tr>
          <tr><td>إجمالي الربح</td><td dir="ltr">{amt(t.grossProfitMinor ?? 0, currency)}</td></tr>
          <tr><td>المصروفات التشغيلية</td><td dir="ltr">{amt(t.operatingExpensesMinor ?? 0, currency)}</td></tr>
          <tr><td><strong>صافي الربح</strong></td><td dir="ltr"><strong>{amt(t.netProfitMinor ?? 0, currency)}</strong></td></tr>
          <tr><td>مشتريات المخزون</td><td dir="ltr">{amt(t.inventoryPurchasesMinor ?? 0, currency)}</td></tr>
        </tbody>
      </table>
    </div>
  )
}

function SalesPsReport({
  data,
  currency,
  kind,
}: {
  data: Record<string, unknown>
  currency: Currency
  kind: string
}) {
  const t = (data.totals ?? {}) as PeriodMetrics
  const productSales = (data.productSales ?? []) as ProductSale[]
  const ps = (data.playstation ?? {}) as AnalyticsData['playstation'] | undefined
  if (kind === 'sales') {
    return (
      <div className="stack-lg">
        <div className="fin-kpis">
          <KpiCard label="إجمالي الإيراد" value={amt(t.revenueMinor ?? 0, currency)} />
          <KpiCard label="إيراد الجلسات" value={amt(t.sessionRevenueMinor ?? 0, currency)} />
          <KpiCard label="إيراد الطلبات" value={amt(t.orderRevenueMinor ?? 0, currency)} />
          <KpiCard label="المبيعات" value={`${t.itemsSoldQty ?? 0} وحدة`} />
        </div>
        {productSales.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>الصنف</th><th>الكمية</th><th>الإيراد</th><th>الربح</th><th>الهامش</th></tr></thead>
              <tbody>
                {productSales.map((row) => (
                  <tr key={row.productId ?? row.name}>
                    <td>{row.name}</td>
                    <td dir="ltr">{row.qty}</td>
                    <td dir="ltr">{amt(row.revenueMinor, currency)}</td>
                    <td dir="ltr">{amt(row.profitMinor, currency)}</td>
                    <td dir="ltr">{pctText(row.marginBp)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted tiny fin-empty">لا مبيعات في الفترة.</p>
        )}
      </div>
    )
  }
  if (!ps) return <p className="muted tiny fin-empty">لا بيانات.</p>
  return (
    <div className="stack-lg">
      <div className="fin-kpis">
        <KpiCard label="عدد الجلسات" value={String(t.sessionsCount ?? 0)} />
        <KpiCard label="دقائق اللعب" value={String(t.billedMinutes ?? 0)} />
        <KpiCard label="إيراد وقت اللعب" value={amt(t.playTimeRevenueMinor ?? 0, currency)} />
        <KpiCard label="نسبة الإشغال" value={pctText(ps.utilizationBp ?? 0)} />
      </div>
      {ps.consoles?.length ? (
        <div className="table-wrap">
          <table>
            <thead><tr><th>الجهاز</th><th>النوع</th><th>الجلسات</th><th>الدقائق</th><th>الإيراد</th><th>الإشغال</th></tr></thead>
            <tbody>
              {ps.consoles.map((row) => (
                <tr key={row.id}>
                  <td>{row.label}</td>
                  <td>{row.typeCode}</td>
                  <td dir="ltr">{row.sessions}</td>
                  <td dir="ltr">{row.minutes}</td>
                  <td dir="ltr">{amt(row.revenueMinor, currency)}</td>
                  <td dir="ltr">{pctText(row.utilizationBp)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted tiny fin-empty">لا جلسات مغلقة في الفترة.</p>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Shell
// ---------------------------------------------------------------------------

const FIN_TABS: { key: 'overview' | 'inventory' | 'expenses' | 'pnl' | 'analytics'; label: string }[] = [
  { key: 'overview', label: 'النظرة المالية' },
  { key: 'inventory', label: 'المخزون والتكلفة' },
  { key: 'expenses', label: 'المصروفات' },
  { key: 'pnl', label: 'الأرباح والخسائر' },
  { key: 'analytics', label: 'التحليلات والتوصيات' },
]

export function FinanceView({ isOwner }: { isOwner: boolean }) {
  const [tab, setTab] = useState<'overview' | 'inventory' | 'expenses' | 'pnl' | 'analytics'>('overview')
  const [preset, setPreset] = useState('month')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [currency, setCurrency] = useState<Currency>({ symbol: 'ل.س', decimals: 0 })
  const [customReady, setCustomReady] = useState(false)

  useEffect(() => {
    api<SessionState>('/api/session')
      .then((state) => {
        if (state.settings)
          setCurrency({ symbol: state.settings.currencySymbol, decimals: state.settings.currencyDecimals })
      })
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    if (preset === 'custom' && !from && !to) {
      const today = localToday()
      setFrom(today.slice(0, 8) + '01')
      setTo(today)
    }
  }, [preset, from, to])

  useEffect(() => {
    setCustomReady(preset !== 'custom' || (Boolean(from) && Boolean(to)))
  }, [preset, from, to])

  const query = rangeQuery(preset, from, to) ?? 'preset=month'
  const tabsRef = useRef<HTMLDivElement>(null)

  function onTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = FIN_TABS.findIndex((entry) => entry.key === tab)
    if (index < 0) return
    let next = -1
    if (event.key === 'ArrowLeft') next = (index + 1) % FIN_TABS.length
    else if (event.key === 'ArrowRight') next = (index - 1 + FIN_TABS.length) % FIN_TABS.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = FIN_TABS.length - 1
    if (next < 0) return
    event.preventDefault()
    const key = FIN_TABS[next].key
    setTab(key)
    tabsRef.current?.querySelector<HTMLButtonElement>(`#fin-tab-${key}`)?.focus({ preventScroll: true })
  }

  return (
    <div className="stack-lg fin">
      <div
        className="fin-tabs no-print"
        role="tablist"
        aria-label="أقسام المالية"
        ref={tabsRef}
        onKeyDown={onTabKeyDown}
      >
        {FIN_TABS.map((entry) => (
          <button
            key={entry.key}
            id={`fin-tab-${entry.key}`}
            type="button"
            role="tab"
            aria-selected={tab === entry.key}
            aria-controls={`fin-panel-${entry.key}`}
            tabIndex={tab === entry.key ? 0 : -1}
            className={tab === entry.key ? 'active' : ''}
            onClick={() => setTab(entry.key)}
          >
            {entry.label}
          </button>
        ))}
      </div>

      <RangeBar preset={preset} from={from} to={to} onPreset={setPreset} onFrom={setFrom} onTo={setTo} />

      <div
        className="fin-panel"
        role="tabpanel"
        id={`fin-panel-${tab}`}
        aria-labelledby={`fin-tab-${tab}`}
      >
        {!customReady ? (
          <p className="muted tiny">اختر تاريخ البداية والنهاية للفترة المخصصة.</p>
        ) : tab === 'overview' ? (
          <OverviewSection query={query} currency={currency} isOwner={isOwner} />
        ) : tab === 'inventory' ? (
          <InventorySection query={query} currency={currency} isOwner={isOwner} />
        ) : tab === 'expenses' ? (
          <ExpensesSection query={query} currency={currency} isOwner={isOwner} />
        ) : tab === 'pnl' ? (
          <PnlSection query={query} currency={currency} />
        ) : tab === 'analytics' ? (
          <AnalyticsSection query={query} currency={currency} />
        ) : null}
      </div>
    </div>
  )
}

