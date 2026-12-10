import { useEffect, useState } from 'react'
import type { QueueBoard, QueueEntry } from '../shared/types'
import { CustomerCardField } from './CustomerCardField'
import { api, errorText, rtlJoin } from './lib'

/** How long a customer has been waiting, in the door's shorthand. */
function waited(fromIso: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(fromIso).getTime()) / 60_000))
  if (minutes < 60) return `${minutes} دقيقة`
  const hours = Math.floor(minutes / 60)
  return `${hours} ساعة${minutes % 60 ? ` و${minutes % 60} دقيقة` : ''}`
}

/**
 * The door's form, used both for a new arrival and for editing an entry. An
 * edit never changes the entry's place in the queue; only the waiting rows are
 * editable, which the server enforces too.
 */
function EntryForm({
  initial,
  devices,
  loyaltyEnabled,
  onClose,
  onSaved,
}: {
  initial: QueueEntry | null
  devices: QueueBoard['devices']
  loyaltyEnabled: boolean
  onClose: () => void
  onSaved: () => void
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [phone, setPhone] = useState(initial?.phone ?? '')
  const [party, setParty] = useState(String(initial?.partySize ?? 2))
  const [notes, setNotes] = useState(initial?.notes ?? '')
  const [deviceId, setDeviceId] = useState(initial?.device?.id ?? '')
  const [loyaltyCode, setLoyaltyCode] = useState(initial?.loyaltyCard?.cardCode ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const payload = {
        name,
        phone,
        partySize: Number(party),
        notes,
        loyaltyCode,
        deviceId,
      }
      if (initial)
        await api(`/api/queue/${initial.id}`, { method: 'PATCH', body: JSON.stringify(payload) })
      else await api('/api/queue', { method: 'POST', body: JSON.stringify(payload) })
      onSaved()
      onClose()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      <div className="form-grid">
        <label>
          اسم العميل
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            autoFocus={!initial}
          />
        </label>
        <label>
          الهاتف
          <input
            dir="ltr"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="09xx xxx xxx"
          />
        </label>
        <label>
          عدد الأشخاص
          <input
            dir="ltr"
            type="number"
            min={1}
            max={30}
            value={party}
            onChange={(e) => setParty(e.target.value)}
            required
          />
        </label>
        <label>
          ملاحظة
          <input
            value={notes}
            maxLength={300}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="مثال: قرب الشاشة، عيد ميلاد"
          />
        </label>
        <label>
          الجهاز المنتظر
          <select
            className="select"
            value={deviceId}
            onChange={(e) => setDeviceId(e.target.value)}
          >
            <option value="">أي جهاز — بلا تفضيل</option>
            {devices.map((device) => (
              <option key={device.id} value={device.id}>
                {rtlJoin([
                  device.label,
                  device.typeCode,
                  device.busy ? 'مشغول الآن' : 'متاح',
                ])}
              </option>
            ))}
          </select>
        </label>
        {loyaltyEnabled && (
          <CustomerCardField
            value={loyaltyCode}
            onChange={setLoyaltyCode}
            createFrom={{ name, phone }}
            hint="تُحتسب نقاط البطاقة مرة واحدة عند إغلاق جلسة هذا الزبون."
          />
        )}
      </div>
      {error && <p role="alert" className="error">{error}</p>}
      <div className="form-actions">
        <button type="button" className="quiet" onClick={onClose} disabled={busy}>
          إلغاء
        </button>
        <button className="primary" disabled={busy}>
          {busy ? 'جارٍ الحفظ…' : initial ? 'حفظ التعديل' : 'إضافة إلى الدور'}
        </button>
      </div>
    </form>
  )
}

export function QueueView() {
  const [board, setBoard] = useState<QueueBoard | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')
  const [editing, setEditing] = useState<QueueEntry | null>(null)
  const [adding, setAdding] = useState(false)

  async function load() {
    try {
      setBoard(await api<QueueBoard>('/api/queue'))
      setError('')
    } catch (e) {
      setError(errorText(e))
    }
  }

  useEffect(() => {
    void load()
    const timer = setInterval(() => void load(), 30_000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function remove(entry: QueueEntry) {
    if (!confirm(`مسح ${entry.name} من قائمة الانتظار؟`)) return
    setBusy(entry.id)
    setNotice('')
    try {
      await api(`/api/queue/${entry.id}`, { method: 'DELETE' })
      setNotice(`أُزيل ${entry.name} من الدور.`)
      await load()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy('')
    }
  }

  if (!board) return <p className="muted">جارٍ تحميل قائمة الانتظار…</p>

  const next = board.entries[0]

  return (
    <div className="stack-lg">
      <section className="hero">
        <div>
          <p className="eyebrow">Queue</p>
          <h2>الدور</h2>
          <p className="muted">
            قائمة الانتظار بالترتيب. عند فتح جهاز اختر الزبون من القائمة — لا يلزم أن يكون
            الأول فيها.
          </p>
        </div>
        <div className="hero-badges">
          <span className={board.entries.length ? 'pill on' : 'pill'}>
            {board.entries.length} في الانتظار
          </span>
          {next && <span className="pill warn">التالي: {next.name}</span>}
          <span className="pill">{board.seatedToday} جلس اليوم</span>
        </div>
      </section>

      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p className="notice">{notice}</p>}

      <section className="card">
        <div className="section-head">
          <div>
            <h3>إضافة إلى الدور</h3>
            <p className="muted tiny">الاسم مطلوب؛ الهاتف والبطاقة اختياريان.</p>
          </div>
          <button className="primary tiny-btn" onClick={() => setAdding((open) => !open)}>
            {adding ? 'إخفاء' : 'زبون جديد'}
          </button>
        </div>
        {adding && (
          <EntryForm
            initial={null}
            devices={board.devices}
            loyaltyEnabled={board.loyaltyEnabled}
            onClose={() => setAdding(false)}
            onSaved={() => {
              setNotice('أُضيف الزبون إلى آخر الدور.')
              void load()
            }}
          />
        )}
      </section>

      {board.entries.length === 0 ? (
        <section className="card empty">
          <h3>لا أحد في الدور</h3>
          <p className="muted">أضف الزبائن المنتظرين بالترتيب، أو افتح جهازًا مباشرة.</p>
        </section>
      ) : (
        <div className="queue-list">
          {board.entries.map((entry, index) => (
            <article key={entry.id} className={index === 0 ? 'queue-card next' : 'queue-card'}>
              <div className="queue-ticket">
                <strong>{entry.ticket}</strong>
                <small>الدور</small>
              </div>
              <div className="queue-main">
                <div className="booking-title">
                  <h3>{entry.name}</h3>
                  {index === 0 && <span className="pill on">التالي</span>}
                  <span className="pill">{entry.partySize} أشخاص</span>
                </div>
                <p className="queue-meta">
                  <span className="queue-wait">ينتظر {waited(entry.createdAt)}</span>
                  {entry.device && (
                    <span>جهاز <strong dir="ltr">{entry.device.label}</strong></span>
                  )}
                  <span>سجّله {entry.addedBy}</span>
                </p>
                {entry.phone && (
                  <p className="booking-phone">
                    <a dir="ltr" href={`tel:${entry.phone}`}>{entry.phone}</a>
                  </p>
                )}
                {entry.loyaltyCard && (
                  <p className="muted tiny">
                    بطاقة ولاء العميل <span dir="ltr">{entry.loyaltyCard.cardCode}</span>
                    {entry.loyaltyCard.customerName ? ` · ${entry.loyaltyCard.customerName}` : ''}
                  </p>
                )}
                {entry.notes && <p className="booking-note">{entry.notes}</p>}
              </div>
              <div className="queue-actions">
                <button
                  className="quiet tiny-btn"
                  onClick={() => setEditing(entry)}
                  disabled={busy === entry.id}
                >
                  تعديل
                </button>
                <button
                  className="quiet tiny-btn danger"
                  onClick={() => void remove(entry)}
                  disabled={busy === entry.id}
                >
                  مسح
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {editing && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="تعديل الدور">
          <div className="modal">
            <div className="section-head">
              <div>
                <h3>تعديل {editing.name}</h3>
                <p className="muted tiny">يبقى في مكانه بالدور.</p>
              </div>
              <button className="quiet tiny-btn" onClick={() => setEditing(null)}>
                إغلاق
              </button>
            </div>
            <EntryForm
              initial={editing}
              devices={board.devices}
              loyaltyEnabled={board.loyaltyEnabled}
              onClose={() => setEditing(null)}
              onSaved={() => {
                setNotice('حُفظ تعديل الدور.')
                void load()
              }}
            />
          </div>
        </div>
      )}
    </div>
  )
}
