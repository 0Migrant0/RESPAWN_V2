import { useCallback, useEffect, useState } from 'react'
import type { AuditEntry, AuditLogPage } from '../shared/types'
import { api, errorText, formatStamp, money, ROLE_AR } from './lib'

const DAYS = [
  { value: 1, label: 'اليوم' },
  { value: 7, label: '٧ أيام' },
  { value: 30, label: '٣٠ يومًا' },
  { value: 90, label: '٩٠ يومًا' },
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
  'booking.delete': 'حذف حجز نهائيًا',
  'loyalty.card_delete': 'حذف بطاقة ولاء',
  'menu.reorder': 'ترتيب أصناف المنيو',
  'audit.undo': 'تراجع عن حركة',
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
  validto: 'ينتهي',
  maxuses: 'أقصى استخدامات',
  percent: 'النسبة',
  from: 'من',
  to: 'إلى',
}

/** The label under a stored field name, in the desk's words. */
function fieldLabel(key: string): string {
  const base = key
    .replace(/_(minor|id|at|json)$/i, '')
    .replace(/(Minor|Id|At|Json)$/, '')
    .toLowerCase()
  return FIELD_AR[base] ?? FIELD_AR[key.toLowerCase()] ?? key
}

function isMoney(key: string): boolean {
  return /(_?minor)$/i.test(key)
}

type Change = { key: string; field: string; value: string }

// Only short, readable values become chips. A delete snapshot is a whole row,
// so it is left out: the action name already says what was removed.
function changes(
  value: unknown,
  currency: AuditLogPage['currency'],
  limit = 4,
): Change[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  const rows: Change[] = []
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (item == null || item === '' || typeof item === 'object') continue
    rows.push({
      key,
      field: fieldLabel(key),
      value:
        typeof item === 'number' && isMoney(key)
          ? money(item, currency.symbol, currency.decimals)
          : typeof item === 'boolean'
            ? item
              ? 'نعم'
              : 'لا'
            : String(item).slice(0, 48),
    })
    if (rows.length === limit) break
  }
  return rows
}

export function AuditLogView() {
  const [days, setDays] = useState(1)
  const [action, setAction] = useState('')
  const [q, setQ] = useState('')
  const [page, setPage] = useState<AuditLogPage | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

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
    if (!confirm(`تراجع عن «${label}»؟ تعود البيانات كما كانت قبل الحركة.`)) return
    setBusy(true)
    setError('')
    try {
      await api(`/api/admin/audit/${entry.id}/undo`, { method: 'POST' })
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
            كل تغيير مالي أو إداري: من فعله، ومتى، وما تغيّر. للمالك فقط — والحذف يمكن
            التراجع عنه سبعة أيام.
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
            placeholder="بحث باسم الموظف أو معرّف السجل"
            aria-label="بحث باسم الموظف أو معرّف السجل"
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
            const after = changes(entry.after, currency)
            const rows = after.length > 0 ? after : changes(entry.before, currency)
            return (
              <article key={entry.id} className={`audit-entry tone-${tone}`}>
                <div className="audit-rail">
                  <span className={`audit-tag tone-${tone}`}>{TONE_AR[tone]}</span>
                  <time className="audit-time" dir="ltr" dateTime={entry.createdAt}>
                    {formatStamp(entry.createdAt)}
                  </time>
                </div>

                <div className="audit-main">
                  <div className="audit-title">
                    <strong>{ACTION_AR[entry.action] || entry.action}</strong>
                    <span className="audit-code" dir="ltr">{entry.action}</span>
                    {entry.undoneAt && <span className="pill warn">تم التراجع</span>}
                  </div>
                  <p className="audit-meta">
                    <span className="audit-actor">{entry.actorName || '—'}</span>
                    <span className="audit-role">
                      {ROLE_LABEL[entry.actorRole ?? 'null'] ?? entry.actorRole}
                    </span>
                    <span className="audit-entity">
                      {ENTITY_AR[entry.entityType] ?? entry.entityType}
                      <span className="audit-dot"> · </span>
                      <span dir="ltr">{entry.entityId.slice(0, 8)}</span>
                    </span>
                    {entry.devices.map((name) => (
                      <span key={name} className="audit-device">
                        الجهاز: <b>{name}</b>
                      </span>
                    ))}
                  </p>
                  {rows.length > 0 && (
                    <ul className="audit-changes">
                      {rows.map((row) => (
                        <li key={row.key}>
                          <span>{row.field}</span>
                          <b dir="auto">{row.value}</b>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {entry.undoable && !entry.undoneAt && (
                  <div className="audit-side">
                    <button
                      className="quiet tiny-btn"
                      disabled={busy}
                      onClick={() => void undo(entry)}
                    >
                      تراجع
                    </button>
                  </div>
                )}
              </article>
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
    </div>
  )
}
