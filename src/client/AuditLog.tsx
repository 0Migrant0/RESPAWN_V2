import { useCallback, useEffect, useState } from 'react'
import type { AuditEntry, AuditLogPage } from '../shared/types'
import { api, errorText, formatDay, formatStamp, formatStamp12, money, ROLE_AR, spanText } from './lib'

const DAYS = [
  { value: 1, label: 'اليوم' },
  { value: 7, label: '٧ أيام' },
  { value: 30, label: '٣٠ يومًا' },
]

const ACTION_AR: Record<string, string> = {
  'auth.login': 'دخول',
  'staff.setup': 'إنشاء المالك',
  'staff.create': 'إضافة موظف',
  'staff.update': 'تعديل موظف',
  'staff.reset': 'تصفير كلمة/رمز',
  'staff.delete': 'حذف حساب موظف',
  'session.start': 'بدء جلسة',
  'session.close': 'إغلاق جلسة',
  'session.cancel': 'إلغاء جلسة',
  'session.move': 'نقل جلسة',
  'session.device_add': 'إضافة جهاز للجلسة',
  'session.extend': 'تمديد جلسة',
  'session.customer_update': 'تعديل عميل الجلسة',
  'session.coupon': 'كوبون على جلسة',
  'session.coupon_remove': 'إزالة كوبون جلسة',
  'item.add': 'إضافة صنف',
  'item.void': 'إلغاء صنف',
  'payment.take': 'تسجيل دفعة',
  'order.item_add': 'إضافة صنف لطلب',
  'order.item_void': 'إلغاء صنف طلب',
  'order.settle': 'تحصيل طلب',
  'order.void': 'إلغاء طلب',
  'coupon.redeem': 'استخدام كوبون',
  'loyalty.adjust': 'تعديل نقاط ولاء',
  'coupon.remove': 'إزالة كوبون',
  'coupon.create': 'إضافة كوبون',
  'coupon.update': 'تعديل كوبون',
  'coupon.delete': 'حذف كوبون',
  'product.create': 'إضافة صنف منيو',
  'product.update': 'تعديل صنف منيو',
  'product.delete': 'حذف صنف منيو',
  'device.create': 'إضافة جهاز',
  'device.update': 'تعديل جهاز',
  'device.delete': 'حذف جهاز',
  'device.remove': 'حذف جهاز',
  'table.create': 'إضافة طاولة',
  'table.update': 'تعديل طاولة',
  'table.delete': 'حذف طاولة',
  'table.remove': 'حذف طاولة',
  'settings.update': 'تعديل الإعدادات',
  'receipt.reprint': 'إعادة طباعة',
  'receipt.delete': 'حذف فاتورة نهائيًا',
  'backup.restore': 'استعادة نسخة',
  'booking.create': 'إضافة حجز',
  'booking.update': 'تعديل حجز',
  'booking.status': 'تغيير حالة حجز',
  'booking.confirm': 'تأكيد حجز',
  'booking.seat': 'جلوس الحجز',
  'booking.complete': 'إكمال حجز',
  'booking.no_show': 'عدم حضور حجز',
  'booking.cancel': 'إلغاء حجز',
  'booking.delete': 'حذف حجز نهائيًا',
  'loyalty.card_new': 'إضافة بطاقة ولاء',
  'loyalty.card_update': 'تعديل بطاقة ولاء',
  'loyalty.card_delete': 'حذف بطاقة ولاء',
  'loyalty.settings': 'تعديل إعدادات الولاء',
  'menu.reorder': 'ترتيب أصناف المنيو',
  'rates.update': 'تعديل الأسعار',
  'type.create': 'إضافة نوع جهاز',
  'device.retire': 'إيقاف جهاز',
  'settings.qr': 'تحديث رمز QR',
  'settings.qr_remove': 'إزالة رمز QR',
  'session.revoke': 'إنهاء جلسة دخول',
  'order.create': 'إنشاء طلب',
  'queue.create': 'إضافة إلى الدور',
  'queue.update': 'تعديل الدور',
  'queue.seat': 'جلوس من الدور',
  'audit.undo': 'تراجع عن حركة',
  'inventory.purchase_update': 'تعديل شراء مخزون',
  'admin.reset': 'إعادة تعيين البيانات',
}

const ROLE_LABEL: Record<string, string> = {
  ...ROLE_AR,
  null: '—',
}

// One colour per kind of work, so the page reads as groups instead of a wall
// of rows: money in green, erasing in red, visits in blue, people in orange,
// bookings in violet and settings in grey.
type Tone = 'money' | 'danger' | 'session' | 'people' | 'booking' | 'system'

const TONES: Tone[] = ['money', 'danger', 'session', 'people', 'booking', 'system']

const TONE_AR: Record<Tone, string> = {
  money: 'مالي',
  danger: 'حذف أو إلغاء',
  session: 'جلسة',
  people: 'موظفون وولاء',
  booking: 'حجز',
  system: 'إعدادات',
}

function toneOf(action: string): Tone {
  if (action === 'audit.undo') return 'system'
  if (/(delete|remove|void)$/.test(action)) return 'danger'
  if (action === 'order.settle' || action === 'payment.take' || action === 'receipt.reprint')
    return 'money'
  if (action.startsWith('coupon.redeem')) return 'money'
  if (action.startsWith('session.') || action.startsWith('item.')) return 'session'
  if (action.startsWith('order.')) return 'session'
  if (action.startsWith('staff.') || action.startsWith('loyalty.') || action === 'auth.login')
    return 'people'
  if (action.startsWith('booking.')) return 'booking'
  return 'system'
}

// The picker lists every action the desk can write, grouped by its colour, so
// the owner filters by the words they see and never by a raw code.
const ACTIONS_BY_TONE = TONES.map((tone) => ({
  tone,
  actions: Object.keys(ACTION_AR).filter((code) => toneOf(code) === tone),
})).filter((group) => group.actions.length > 0)

const ENTITY_AR: Record<string, string> = {
  play_sessions: 'جلسة',
  sessions: 'جلسة',
  staff: 'موظف',
  orders: 'طلب',
  order_items: 'صنف طلب',
  payments: 'دفعة',
  coupons: 'كوبون',
  coupon_redemptions: 'كوبون',
  products: 'صنف منيو',
  devices: 'جهاز',
  device_types: 'نوع جهاز',
  tables: 'طاولة',
  cafe_tables: 'طاولة',
  staff_sessions: 'جلسة دخول',
  session_devices: 'جهاز جلسة',
  settings: 'إعدادات',
  receipts: 'فاتورة',
  bookings: 'حجز',
  loyalty_customers: 'بطاقة ولاء',
  loyalty_ledger: 'نقاط ولاء',
  queue_entries: 'طابور',
  audit_log: 'سجل',
  backups: 'نسخة',
}

const FIELD_AR: Record<string, string> = {
  amount: 'المبلغ',
  paid: 'المدفوع',
  refund: 'الاسترداد',
  total: 'الإجمالي',
  discount: 'الخصم',
  price: 'السعر',
  unitprice: 'سعر الوحدة',
  balance: 'المتبقي',
  tax: 'الضريبة',
  method: 'طريقة الدفع',
  kind: 'النوع',
  reference: 'المرجع',
  reason: 'السبب',
  status: 'الحالة',
  role: 'الدور',
  username: 'اسم المستخدم',
  fullname: 'الاسم',
  name: 'الاسم',
  code: 'الرمز',
  cardcode: 'البطاقة',
  customername: 'العميل',
  customer: 'العميل',
  tablename: 'الطاولة',
  table: 'الطاولة',
  session: 'الجلسة',
  booking: 'الحجز',
  order: 'الطلب',
  device: 'الجهاز',
  deviceids: 'الأجهزة',
  entity: 'السجل',
  qty: 'الكمية',
  quantity: 'الكمية',
  minutes: 'الدقائق',
  scope: 'النطاق',
  active: 'مفعّل',
  note: 'ملاحظة',
  title: 'العنوان',
  phone: 'الهاتف',
  address: 'العنوان',
  seats: 'المقاعد',
  startsat: 'يبدأ',
  endsat: 'ينتهي',
  startiso: 'وقت البدء',
  endiso: 'وقت الانتهاء',
  validto: 'ينتهي',
  maxuses: 'أقصى استخدامات',
  percent: 'النسبة',
  from: 'من',
  to: 'إلى',
  mode: 'الطريقة',
  timeminor: 'قيمة الوقت',
  itemsminor: 'قيمة الأصناف',
  paidminor: 'المدفوع',
  balanceminor: 'المتبقي',
  refundminor: 'الاسترداد',
  totalminor: 'الإجمالي',
  receiptid: 'الفاتورة',
  bookingid: 'الحجز',
  sessionid: 'الجلسة',
  tableid: 'الطاولة',
  queue: 'الطابور',
  loyalty: 'الولاء',
  stamp: 'النقاط',
  issuedcard: 'بطاقة جديدة',
  approvedby: 'اعتماد',
  of: 'الحركة الأصلية',
  entryid: 'رقم الحركة',
  label: 'الاسم',
  serial: 'الرقم التسلسلي',
  typeid: 'نوع الجهاز',
  zone: 'المنطقة',
  expectedguests: 'عدد الضيوف',
  ispaid: 'مدفوع',
}

/** The label under a stored field name, in the desk's words. */
function fieldLabel(key: string): string {
  const lower = key.toLowerCase()
  if (FIELD_AR[lower]) return FIELD_AR[lower]
  const base = key
    .replace(/_(minor|id|at|json)$/i, '')
    .replace(/(Minor|Id|At|Json)$/, '')
    .toLowerCase()
  return FIELD_AR[base] ?? key
}

/** A dotted key path as desk labels: loyalty.cardCode → «الولاء / البطاقة». */
function fieldPath(path: string): string {
  return path
    .split('.')
    .map((part) => fieldLabel(part))
    .join(' / ')
}

function isMoney(key: string): boolean {
  return /(_?minor)$/i.test(key)
}

// Stored payloads keep dates as ISO text. Show them as a readable café date
// and 12-hour clock so a raw «2026-12-25T12:00:00.000Z» never reaches the desk.
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const ISO_STAMP = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/

function stampText(value: string): string | null {
  if (ISO_STAMP.test(value) && !Number.isNaN(new Date(value).getTime()))
    return formatStamp12(value)
  if (ISO_DATE.test(value) && !Number.isNaN(new Date(value).getTime()))
    return formatDay(value, 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })
  return null
}

type DetailRow = { key: string; field: string; value: string }

// Every value in a payload becomes one labelled row, nested parts included, so
// the popup shows the whole record in a fixed, readable order.
function detailRows(
  value: unknown,
  currency: AuditLogPage['currency'],
  prefix = '',
  depth = 0,
): DetailRow[] {
  if (depth > 4) return []
  if (Array.isArray(value)) {
    if (value.length === 0) return []
    if (value.every((item) => item == null || typeof item !== 'object')) {
      return prefix
        ? [{ key: prefix, field: fieldPath(prefix), value: value.map(String).join('، ') }]
        : []
    }
    return value.flatMap((item, index) =>
      item && typeof item === 'object'
        ? detailRows(item, currency, prefix ? `${prefix}.${index + 1}` : String(index + 1), depth + 1)
        : [],
    )
  }
  if (!value || typeof value !== 'object') return []
  const rows: DetailRow[] = []
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (item == null || item === '') continue
    if (typeof item === 'object') {
      rows.push(...detailRows(item, currency, path, depth + 1))
      continue
    }
    rows.push({
      key: path,
      field: fieldPath(path),
      value:
        typeof item === 'number' && isMoney(key)
          ? money(item, currency.symbol, currency.decimals)
          : typeof item === 'boolean'
            ? item
              ? 'نعم'
              : 'لا'
            : typeof item === 'string' && stampText(item)
              ? (stampText(item) as string)
              : String(item),
    })
  }
  return rows
}

type AuditDetailProps = {
  entry: AuditEntry
  currency: AuditLogPage['currency']
  busy: boolean
  isOwner: boolean
  onClose: () => void
  onUndo: (entry: AuditEntry) => void
}

function AuditDetail({ entry, currency, busy, isOwner, onClose, onUndo }: AuditDetailProps) {
  const tone = toneOf(entry.action)
  const after = detailRows(entry.after, currency)
  const before = detailRows(entry.before, currency)
  const booking = entry.bookingInfo
  const bookingRows: DetailRow[] = booking
    ? [
        { key: 'booking-start', field: 'بداية الحجز', value: formatStamp12(booking.startsAt) },
        { key: 'booking-end', field: 'نهاية الحجز', value: formatStamp12(booking.endsAt) },
      ]
    : []
  const info = entry.sessionInfo
  const sessionRows: DetailRow[] = info
    ? [
        ...(info.startedAt
          ? [{ key: 'start', field: 'بداية الجلسة', value: formatStamp12(info.startedAt) }]
          : []),
        {
          key: 'end',
          field: 'نهاية الجلسة',
          value: info.live
            ? 'الجلسة مفتوحة الآن'
            : info.endedAt
              ? formatStamp12(info.endedAt)
              : '—',
        },
        {
          key: 'length',
          field: info.live ? 'مدة الجلسة حتى الآن' : 'مدة الجلسة',
          value: `${spanText(info.minutes)} (${info.minutes} دقيقة)`,
        },
        ...(info.billedMinutes != null && info.billedMinutes !== info.minutes
          ? [
              {
                key: 'billed',
                field: 'المدة المحتسبة',
                value: `${spanText(info.billedMinutes)} (${info.billedMinutes} دقيقة)`,
              },
            ]
          : []),
      ]
    : []

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="تفاصيل الحركة"
      onClick={onClose}
    >
      <div className="modal wide audit-popup" onClick={(event) => event.stopPropagation()}>
        <div className="audit-popup-head">
          <div className="audit-popup-title">
            <span className={`audit-tag tone-${tone}`}>{TONE_AR[tone]}</span>
            <strong>{ACTION_AR[entry.action] || entry.action}</strong>
            {entry.undoneAt && <span className="pill warn">تم التراجع</span>}
          </div>
          <button type="button" className="quiet tiny-btn" onClick={onClose} disabled={busy}>
            إغلاق
          </button>
        </div>

        <section className="audit-section">
          <h4>معلومات الحركة</h4>
          <dl className="audit-info">
            <div>
              <dt>الوقت</dt>
              <dd className="audit-when" dir="ltr">{formatStamp12(entry.createdAt)}</dd>
            </div>
            <div>
              <dt>الموظف</dt>
              <dd>{entry.actorName || '—'}</dd>
            </div>
            <div>
              <dt>الدور</dt>
              <dd>{ROLE_LABEL[entry.actorRole ?? 'null'] ?? entry.actorRole}</dd>
            </div>
            <div>
              <dt>نوع السجل</dt>
              <dd>{ENTITY_AR[entry.entityType] ?? entry.entityType}</dd>
            </div>
            {entry.devices.length > 0 && (
              <div>
                <dt>الأجهزة</dt>
                <dd className="audit-popup-devices">
                  {entry.devices.map((name) => (
                    <span key={name} className="audit-device">{name}</span>
                  ))}
                </dd>
              </div>
            )}
            <div>
              <dt>الحالة</dt>
              <dd>
                {entry.undoneAt
                  ? `تم التراجع عنه (${formatStamp12(entry.undoneAt)})`
                  : 'منفّذ'}
              </dd>
            </div>
          </dl>
        </section>

        {bookingRows.length > 0 && (
          <section className="audit-section">
            <h4>الحجز</h4>
            <dl className="audit-info">
              {bookingRows.map((row) => (
                <div key={row.key} className="audit-when-row">
                  <dt>{row.field}</dt>
                  <dd className="audit-when" dir="auto">
                    {row.value}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        {sessionRows.length > 0 && (
          <section className="audit-section">
            <h4>الجلسة</h4>
            <dl className="audit-info">
              {sessionRows.map((row) => (
                <div key={row.key} className={row.key === 'start' || row.key === 'end' ? 'audit-when-row' : undefined}>
                  <dt>{row.field}</dt>
                  <dd className={row.key === 'start' || row.key === 'end' ? 'audit-when' : undefined} dir="auto">
                    {row.value}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        {isOwner &&
          [
            { title: 'بيانات الحركة (بعد)', rows: after },
            { title: 'بيانات الحركة (قبل)', rows: before },
          ]
            .filter((group) => group.rows.length > 0)
            .map((group) => (
              <section key={group.title} className="audit-section">
                <h4>{group.title}</h4>
                <dl className="audit-info">
                  {group.rows.map((row) => (
                    <div key={row.key}>
                      <dt>{row.field}</dt>
                      <dd dir="auto">{row.value}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}

        {!isOwner && (
          <p className="muted tiny audit-owner-note">
            التفاصيل الكاملة للحركة والتراجع عنها متاحان للمالك فقط.
          </p>
        )}

        <div className="audit-popup-foot">
          {isOwner && entry.undoable && !entry.undoneAt && (
            <button
              type="button"
              className="quiet"
              disabled={busy}
              onClick={() => onUndo(entry)}
            >
              تراجع عن الحركة
            </button>
          )}
          <button type="button" className="primary" onClick={onClose} disabled={busy}>
            إغلاق
          </button>
        </div>
      </div>
    </div>
  )
}

export function AuditLogView({ isOwner = false }: { isOwner?: boolean }) {
  const [days, setDays] = useState(1)
  const [action, setAction] = useState('')
  const [q, setQ] = useState('')
  const [page, setPage] = useState<AuditLogPage | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState<AuditEntry | null>(null)

  const load = useCallback(async (nextDays: number, nextAction = '', nextQ = '') => {
    setBusy(true)
    setError('')
    try {
      const params = new URLSearchParams({ days: String(nextDays) })
      if (nextAction.trim()) params.set('action', nextAction.trim())
      if (nextQ.trim()) params.set('q', nextQ.trim())
      setPage(await api<AuditLogPage>(`/api/admin/audit?${params.toString()}`))
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    void load(1)
  }, [load])

  useEffect(() => {
    if (!selected) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelected(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected])

  function choose(next: number) {
    setDays(next)
    void load(next, action, q)
  }

  function filter(event: React.FormEvent) {
    event.preventDefault()
    void load(days, action, q)
  }

  function pickAction(next: string) {
    setAction(next)
    void load(days, next, q)
  }

  function clearFilters() {
    setAction('')
    setQ('')
    void load(days, '', '')
  }

  // The server owns the seven-day rule; this only asks before it fires.
  async function undo(entry: AuditEntry) {
    const label = ACTION_AR[entry.action] || entry.action
    if (!confirm(`تراجع عن «${label}»؟ تتغير بيانات هذه الحركة فقط، وتبقى الحركات التي بعدها كما هي.`)) return
    setBusy(true)
    setError('')
    try {
      await api(`/api/admin/audit/${entry.id}/undo`, { method: 'POST' })
      setSelected(null)
      await load(days, action, q)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const currency = page?.currency ?? { symbol: '₪', decimals: 0 }
  const filtered = Boolean(action || q)

  return (
    <div className="stack-lg">
      <section className="card">
        <div className="audit-head">
          <h3>سجل التدقيق</h3>
          <p className="muted tiny">
            كل تغيير مالي أو إداري: من فعله، ومتى، وما تغيّر. اضغط على أي حركة لعرض
            معلوماتها. التفاصيل الكاملة (القيم قبل وبعد) والتراجع عن أي حركة للمالك فقط،
            وتحذف السجلات تلقائيًا بعد ٣٠ يومًا.
          </p>
        </div>

        <div className="chips audit-days">
          {DAYS.map((option) => (
            <button
              key={option.value}
              className={days === option.value ? 'chip-filter active' : 'chip-filter'}
              onClick={() => choose(option.value)}
              disabled={busy}
            >
              {option.label}
            </button>
          ))}
        </div>

        <div className="audit-range">
          <span dir="ltr">{page ? `${page.from} → ${page.to}` : '…'}</span>
          <span className="pill on">{page ? `${page.entries.length} حركة` : '…'}</span>
        </div>

        <form className="inline-form audit-filters" onSubmit={filter}>
          <select
            className="select"
            aria-label="نوع الحركة"
            value={action}
            onChange={(e) => pickAction(e.target.value)}
            disabled={busy}
          >
            <option value="">كل الحركات</option>
            {ACTIONS_BY_TONE.map((group) => (
              <optgroup key={group.tone} label={TONE_AR[group.tone]}>
                {group.actions.map((code) => (
                  <option key={code} value={code}>{ACTION_AR[code]}</option>
                ))}
              </optgroup>
            ))}
          </select>
          <input
            className="input ph-ar"
            placeholder="بحث باسم الموظف"
            aria-label="بحث باسم الموظف"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <button className="quiet" disabled={busy}>تصفية</button>
          {filtered && (
            <button type="button" className="quiet" disabled={busy} onClick={clearFilters}>
              مسح التصفية
            </button>
          )}
        </form>

        <div className="audit-legend" aria-hidden="true">
          {TONES.map((tone) => (
            <span key={tone} className={`audit-tag tone-${tone}`}>{TONE_AR[tone]}</span>
          ))}
        </div>

        {error && <p role="alert" className="error" style={{ marginTop: 10 }}>{error}</p>}
      </section>

      {page?.entries.length ? (
        <div className="audit-list">
          {page.entries.map((entry) => {
            const tone = toneOf(entry.action)
            const title = ACTION_AR[entry.action] || entry.action
            return (
              <button
                key={entry.id}
                type="button"
                className={`audit-entry audit-entry-btn tone-${tone}`}
                onClick={() => setSelected(entry)}
                aria-label={`عرض تفاصيل الحركة: ${title}`}
              >
                <span className="audit-rail">
                  <span className={`audit-tag tone-${tone}`}>{TONE_AR[tone]}</span>
                  <time className="audit-time" dir="ltr" dateTime={entry.createdAt}>
                    {formatDay(entry.createdAt, 'en-GB', {
                      day: '2-digit',
                      month: '2-digit',
                      year: 'numeric',
                    })}
                  </time>
                </span>

                <span className="audit-main">
                  <span className="audit-title">
                    <strong>{title}</strong>
                    {entry.undoneAt && <span className="pill warn">تم التراجع</span>}
                  </span>
                  <span className="audit-meta">
                    <span className="audit-actor">{entry.actorName || '—'}</span>
                    <span className="audit-role">
                      {ROLE_LABEL[entry.actorRole ?? 'null'] ?? entry.actorRole}
                    </span>
                    {entry.devices.map((name) => (
                      <span key={name} className="audit-device">
                        الجهاز: <b>{name}</b>
                      </span>
                    ))}
                  </span>
                </span>

                <span className="audit-side">
                  <span className="audit-open">التفاصيل ›</span>
                </span>
              </button>
            )
          })}
        </div>
      ) : (
        <section className="card">
          <p className="muted tiny" style={{ textAlign: 'center' }}>
            {busy
              ? 'جارٍ التحميل…'
              : filtered
                ? 'لا حركات مطابقة لهذه التصفية. جرّب فترة أطول أو امسح التصفية.'
                : 'لا حركات مسجّلة في هذه الفترة.'}
          </p>
        </section>
      )}

      {selected && (
        <AuditDetail
          entry={selected}
          currency={currency}
          busy={busy}
          isOwner={isOwner}
          onClose={() => setSelected(null)}
          onUndo={(entry) => void undo(entry)}
        />
      )}
    </div>
  )
}
