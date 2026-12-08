import { useCallback, useEffect, useState } from 'react'
import type { AuditEntry, AuditLogPage } from '../shared/types'
import { api, errorText, formatStamp, ROLE_AR } from './lib'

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
  'session.move': 'نقل جلسة',
  'session.device_add': 'إضافة جهاز للجلسة',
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
  'audit.undo': 'تراجع عن حركة',
}

const ROLE_LABEL: Record<string, string> = {
  ...ROLE_AR,
  null: '—',
}

function summary(value: unknown): string {
  if (!value || typeof value !== 'object') return ''
  return Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item != null && item !== '')
    .slice(0, 4)
    .map(([key, item]) => {
      const text =
        typeof item === 'object' ? JSON.stringify(item) : String(item).slice(0, 60)
      return `${key}: ${text}`
    })
    .join(' · ')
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

  return (
    <div className="stack-lg">
      <section className="card">
        <div className="section-head">
          <div>
            <h3>سجل التدقيق</h3>
            <p className="muted tiny">
              كل تغيير مالي أو إداري: من فعله، ومتى، وما تغيّر. للمالك فقط — والحذف يمكن
              التراجع عنه سبعة أيام.
            </p>
          </div>
          <span className="pill on">{page ? `${page.entries.length} حركة` : '…'}</span>
        </div>

        <div className="chips">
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
          {page && (
            <span className="muted tiny">
              <span dir="ltr">{page.from} → {page.to}</span>
            </span>
          )}
        </div>

        <form className="inline-form" style={{ marginBottom: 0 }} onSubmit={filter}>
          <input
            className="input"
            placeholder="نوع الحركة (مثل item.void)"
            aria-label="نوع الحركة"
            dir="ltr"
            value={action}
            onChange={(e) => setAction(e.target.value)}
          />
          <input
            className="input"
            placeholder="بحث في المعرّف"
            aria-label="بحث"
            dir="ltr"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <button className="quiet" disabled={busy}>تصفية</button>
        </form>

        {error && <p role="alert" className="error" style={{ marginTop: 10 }}>{error}</p>}
      </section>

      <section className="card">
        {page?.entries.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>الوقت</th>
                  <th>الموظف</th>
                  <th>الحركة</th>
                  <th>السجل</th>
                  <th>التفاصيل</th>
                  <th>تراجع</th>
                </tr>
              </thead>
              <tbody>
                {page.entries.map((entry) => (
                  <tr key={entry.id}>
                    <td className="muted tiny" dir="ltr">{formatStamp(entry.createdAt)}</td>
                    <td>
                      {entry.actorName || '—'}
                      <small className="cell-muted">
                        {' '}· {ROLE_LABEL[entry.actorRole ?? 'null'] ?? entry.actorRole}
                      </small>
                    </td>
                    <td>
                      <strong>{ACTION_AR[entry.action] || entry.action}</strong>
                      <small className="cell-muted" dir="ltr"> {entry.action}</small>
                    </td>
                    <td className="muted tiny" dir="ltr">
                      {entry.entityType} · {entry.entityId.slice(0, 8)}
                    </td>
                    <td className="muted tiny" dir="ltr">
                      {summary(entry.after) || summary(entry.before) || '—'}
                    </td>
                    <td>
                      {entry.undoneAt ? (
                        <span className="pill">تم التراجع</span>
                      ) : entry.undoable ? (
                        <button
                          className="quiet tiny-btn"
                          disabled={busy}
                          onClick={() => void undo(entry)}
                        >
                          تراجع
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
          <p className="muted tiny">
            {busy ? 'جارٍ التحميل…' : 'لا حركات مسجّلة في هذه الفترة.'}
          </p>
        )}
      </section>
    </div>
  )
}
