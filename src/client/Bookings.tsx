import { useEffect, useState } from 'react'
import type { Booking, BookingList, BookingStatus, Floor } from '../shared/types'
import { CustomerCardField } from './CustomerCardField'
import { api, errorText, formatDay, formatTime, rtlJoin, ZONE_AR } from './lib'
import { useActionLoader } from './ActionLoader'

const STATUS_AR: Record<BookingStatus, string> = {
  pending: 'بانتظار التأكيد',
  confirmed: 'مؤكد',
  seated: 'جالس الآن',
  completed: 'مكتمل',
  cancelled: 'ملغى',
  no_show: 'لم يحضر',
}

const SOURCE_AR: Record<Booking['source'], string> = {
  walk_in: 'زيارة مباشرة',
  phone: 'هاتف',
  online: 'أونلاين',
}

const FILTERS: { key: string; label: string }[] = [
  { key: 'all', label: 'الكل' },
  { key: 'live', label: 'قائمة' },
  { key: 'completed', label: 'مكتملة' },
  { key: 'cancelled', label: 'ملغاة' },
  { key: 'no_show', label: 'لم تحضر' },
]

function localDay(at: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at)
}

const timeShort = (iso: string): string => formatTime(iso)

const dateFull = (iso: string): string =>
  formatDay(iso, 'ar-SY', { weekday: 'long', day: 'numeric', month: 'long' })

function durationOf(booking: Booking): number {
  return Math.round((Date.parse(booking.endsAt) - Date.parse(booking.startsAt)) / 60_000)
}

function shiftDay(date: string, days: number): string {
  const next = new Date(`${date}T12:00:00`)
  next.setDate(next.getDate() + days)
  return localDay(next)
}

function Form({
  initial,
  floor,
  onClose,
  onSaved,
}: {
  initial: Booking | null
  floor: Floor
  onClose: () => void
  onSaved: () => void
}) {
  const tables = floor.zones.flatMap((zone) => zone.tables)
  const initialTable = initial?.tableId
    ? tables.find((table) => table.id === initial.tableId)
    : tables[0]
  const [tableId, setTableId] = useState(initialTable?.id ?? '')
  const [date, setDate] = useState(
    initial ? localDay(new Date(initial.startsAt)) : localDay(),
  )
  const [time, setTime] = useState(
    initial
      ? formatTime(initial.startsAt, 'en-GB')
      : formatTime(new Date(Date.now() + 3600_000), 'en-GB'),
  )
  const [duration, setDuration] = useState(initial ? String(durationOf(initial)) : '60')
  const [name, setName] = useState(initial?.customerName ?? '')
  const [phone, setPhone] = useState(initial?.customerPhone ?? '')
  const [loyaltyCode, setLoyaltyCode] = useState(initial?.loyaltyCard?.cardCode ?? '')
  const [guests, setGuests] = useState(String(initial?.expectedGuests ?? 2))
  const [source, setSource] = useState<Booking['source']>(initial?.source ?? 'phone')
  const [notes, setNotes] = useState(initial?.notes ?? '')
  const [deviceIds, setDeviceIds] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const table = tables.find((entry) => entry.id === tableId)
  const devices = (table?.devices ?? []).filter((device) => device.status === 'available')

  useEffect(() => {
    if (!initial || initial.tableId !== tableId) return
    const current = tables.find((entry) => entry.id === initial.tableId)
    const names = new Set(
      (current?.devices ?? [])
        .filter((device) => initial.devices.includes(device.label))
        .map((device) => device.id),
    )
    setDeviceIds([...names])
    // Only pre-fill once for the edited booking's own table.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const loader = useActionLoader()

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const startsAt = new Date(`${date}T${time}`)
      if (Number.isNaN(startsAt.getTime())) throw new Error('اختر تاريخًا ووقتًا صالحين.')
      const payload = {
        customerName: name,
        customerPhone: phone,
        loyaltyCode,
        tableId,
        startsAt: startsAt.toISOString(),
        durationMinutes: Number(duration),
        expectedGuests: Number(guests),
        source,
        notes,
        deviceIds,
      }
      await loader.run(
        initial ? 'جارٍ حفظ الحجز…' : 'جارٍ إنشاء الحجز…',
        async () => {
          if (initial)
            await api(`/api/bookings/${initial.id}`, {
              method: 'PATCH',
              body: JSON.stringify(payload),
            })
          else
            await api('/api/bookings', { method: 'POST', body: JSON.stringify(payload) })
          onSaved()
        },
        { note: `الحجز باسم ${name}.` },
      )
      onClose()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="حجز">
      <form className="modal wide" onSubmit={submit}>
        <div className="section-head">
          <div>
            <h3>{initial ? `تعديل الحجز ${initial.code}` : 'حجز جديد'}</h3>
            <p className="muted tiny">
              الاسم والهاتف والوقت والطاولة تظهر على الصالة وفي قائمة الحجوزات.
            </p>
          </div>
          <button type="button" className="quiet tiny-btn" onClick={onClose} disabled={busy}>
            إغلاق
          </button>
        </div>

        <div className="form-grid">
          <label>
            اسم العميل
            <input value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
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
          <CustomerCardField
            value={loyaltyCode}
            onChange={setLoyaltyCode}
            onPick={(customer) => {
              if (!name.trim()) setName(customer.name)
              if (!phone.trim() && customer.phone) setPhone(customer.phone)
            }}
            hint="اكتب الاسم أو الهاتف لاختيار بطاقة العميل — تُحتسب نقاطها عند تنفيذ الحجز. الاسم وحده يكفي: تُصدر البطاقة تلقائيًا إن لم تكن موجودة."
            createFrom={{ name, phone }}
          />
          <div className="field">
            الطاولة
            <select
              className="select"
              aria-label="الطاولة"
              value={tableId}
              onChange={(e) => {
                setTableId(e.target.value)
                setDeviceIds([])
              }}
              required
            >
              {tables.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {rtlJoin([entry.name, ZONE_AR[entry.zone] || entry.zone])}
                </option>
              ))}
            </select>
          </div>
          <label>
            التاريخ
            <input
              dir="ltr"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
            />
          </label>
          <label>
            وقت البداية
            <input
              dir="ltr"
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              required
            />
          </label>
          <label>
            المدة (دقيقة)
            <input
              dir="ltr"
              type="number"
              min={15}
              max={1440}
              step={15}
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              required
            />
          </label>
          <label>
            عدد الأشخاص
            <input
              dir="ltr"
              type="number"
              min={1}
              max={30}
              value={guests}
              onChange={(e) => setGuests(e.target.value)}
              required
            />
          </label>
          <div className="field">
            مصدر الحجز
            <select
              className="select"
              aria-label="مصدر الحجز"
              value={source}
              onChange={(e) => setSource(e.target.value as Booking['source'])}
            >
              {Object.entries(SOURCE_AR).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>
          <label className="wide">
            ملاحظات
            <input
              value={notes}
              maxLength={300}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="مثال: قرب الشاشة، عيد ميلاد"
            />
          </label>
        </div>

        {devices.length > 0 && (
          <div>
            <p className="muted tiny">أجهزة محجوزة مع الطاولة (اختياري)</p>
            <div className="device-picker">
              {devices.map((device) => {
                const checked = deviceIds.includes(device.id)
                return (
                  <label key={device.id} className={checked ? 'pick checked' : 'pick'}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setDeviceIds((current) =>
                          checked
                            ? current.filter((id) => id !== device.id)
                            : [...current, device.id],
                        )
                      }
                    />
                    <span>
                      <strong dir="ltr">{device.label}</strong>
                      <small>{device.typeCode}</small>
                    </span>
                  </label>
                )
              })}
            </div>
          </div>
        )}

        <p className="muted tiny">
          يبدأ الحجز كـ«مؤكد» مباشرة. إذا تعارض مع حجز آخر على الطاولة أو الأجهزة سيُرفض.
        </p>
        {error && <p role="alert" className="error">{error}</p>}
        <div className="form-actions">
          <button type="button" className="quiet" onClick={onClose} disabled={busy}>إلغاء</button>
          <button className="primary" disabled={busy || !tables.length}>
            {busy ? 'جارٍ الحفظ…' : initial ? 'حفظ التعديل' : 'حفظ الحجز'}
          </button>
        </div>
        {loader.screen}
      </form>
    </div>
  )
}

export function BookingsView({ isOwner = false }: { isOwner?: boolean }) {
  const [date, setDate] = useState(localDay())
  const [filter, setFilter] = useState('all')
  const [data, setData] = useState<BookingList | null>(null)
  const [floor, setFloor] = useState<Floor | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [editing, setEditing] = useState<Booking | null>(null)
  const [creating, setCreating] = useState(false)
  const loader = useActionLoader()

  async function load(day = date) {
    try {
      const result = await api<BookingList>(`/api/bookings?date=${day}`)
      setData(result)
      setError('')
    } catch (e) {
      setError(errorText(e))
    }
  }

  useEffect(() => {
    void load(date)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date])

  useEffect(() => {
    api<Floor>('/api/floor')
      .then(setFloor)
      .catch((e) => setError(errorText(e)))
  }, [])

  // Only the owner erases a booking, and only the server can enforce that: the
  // button is merely hidden for everyone else.
  async function remove(booking: Booking) {
    const reason = prompt(`سبب حذف حجز ${booking.customerName} نهائيًا؟`) || ''
    if (!reason.trim()) return
    if (
      !confirm(
        'سيُحذف الحجز وأجهزته ودفعاته ونقاط ولائه. تبقى الحركة في سجل التدقيق ويمكن التراجع عنها سبعة أيام. متابعة؟',
      )
    )
      return
    setBusy(booking.id)
    try {
      await loader.run('جارٍ حذف الحجز…', async () => {
        await api(`/api/bookings/${booking.id}`, {
          method: 'DELETE',
          body: JSON.stringify({ reason }),
        })
        await load()
      }, { note: `نزيل حجز ${booking.customerName}.` })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy('')
    }
  }

  async function act(booking: Booking, action: string) {
    let reason = ''
    if (action === 'cancel') {
      reason = prompt(`سبب إلغاء حجز ${booking.customerName}؟`) || ''
      if (!reason.trim()) return
    }
    if (action === 'no_show' && !confirm('تسجيل أن العميل لم يحضر؟')) return
    setBusy(booking.id)
    try {
      await api(`/api/bookings/${booking.id}/status`, {
        method: 'POST',
        body: JSON.stringify({ action, reason }),
      })
      await load()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy('')
    }
  }

  if (error && !data) return <p role="alert" className="error">{error}</p>

  const bookings = (data?.bookings ?? []).filter((booking) => {
    if (filter === 'all') return true
    if (filter === 'live') return ['pending', 'confirmed', 'seated'].includes(booking.status)
    return booking.status === filter
  })
  const counts = data?.counts ?? { live: 0, cancelled: 0, no_show: 0, completed: 0 }

  return (
    <div className="stack-lg">
      <section className="hero">
        <div>
          <p className="eyebrow">المرحلة ٤ · Bookings</p>
          <h2>الحجوزات</h2>
          <p className="muted">
            اسم العميل وهاتفه والوقت والطاولة في مكان واحد، مع حالة واضحة لكل حجز.
          </p>
        </div>
        <div className="hero-badges">
          <span className="pill on">{counts.live} حجز قائم اليوم</span>
          <span className="pill">{counts.completed} مكتمل</span>
          <span className="pill">{counts.cancelled} ملغى</span>
          <span className="pill">{counts.no_show} لم يحضر</span>
        </div>
      </section>

      <section className="card">
        <div className="section-head bookings-toolbar">
          <div className="day-nav">
            <button className="quiet tiny-btn" onClick={() => setDate(shiftDay(date, -1))}>
              → السابق
            </button>
            <input
              type="date"
              dir="ltr"
              value={date}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              aria-label="يوم الحجوزات"
            />
            <button className="quiet tiny-btn" onClick={() => setDate(shiftDay(date, 1))}>
              التالي ←
            </button>
            <button className="quiet tiny-btn" onClick={() => setDate(localDay())}>
              اليوم
            </button>
          </div>
          <button className="primary" onClick={() => setCreating(true)} disabled={!floor}>
            حجز جديد
          </button>
        </div>
        <div className="chips">
          {FILTERS.map((option) => (
            <button
              key={option.key}
              className={filter === option.key ? 'chip-filter active' : 'chip-filter'}
              onClick={() => setFilter(option.key)}
            >
              {option.label}
            </button>
          ))}
          <span className="muted tiny">
            {data ? dateFull(`${date}T12:00:00`) : ''}
          </span>
        </div>
      </section>

      {bookings.length === 0 ? (
        <section className="card empty">
          <h3>لا حجوزات في هذا اليوم</h3>
          <p className="muted">أضف حجزًا ليظهر على الصالة مباشرة مع الوقت واسم العميل.</p>
        </section>
      ) : (
        <div className="booking-list">
          {bookings.map((booking) => (
            <article
              key={booking.id}
              className={`booking-card status-${booking.status}${booking.isNow ? ' now' : ''}`}
            >
              <div className="booking-time">
                <strong dir="ltr">{timeShort(booking.startsAt)}</strong>
                <span dir="ltr">{timeShort(booking.endsAt)}</span>
                <small>{durationOf(booking)} دقيقة</small>
              </div>
              <div className="booking-main">
                <div className="booking-title">
                  <h3>{booking.customerName}</h3>
                  <span className={`booking-status ${booking.status}`}>
                    {STATUS_AR[booking.status]}
                  </span>
                  {booking.isNow && <span className="pill on">الآن</span>}
                </div>
                <p className="booking-meta">
                  <span>{booking.tableName || 'بدون طاولة'}</span>
                  <span>{booking.expectedGuests} أشخاص</span>
                  <span>{SOURCE_AR[booking.source]}</span>
                  <span dir="ltr">{booking.code}</span>
                </p>
                {booking.customerPhone && (
                  <p className="booking-phone">
                    <a dir="ltr" href={`tel:${booking.customerPhone}`}>{booking.customerPhone}</a>
                  </p>
                )}
                {booking.loyaltyCard && (
                  <p className="muted tiny">
                    بطاقة ولاء العميل <span dir="ltr">{booking.loyaltyCard.cardCode}</span>
                    {booking.loyaltyCard.customerName
                      ? ` · ${booking.loyaltyCard.customerName}`
                      : ''}
                  </p>
                )}
                {booking.devices.length > 0 && (
                  <p className="muted tiny">أجهزة: {booking.devices.join('، ')}</p>
                )}
                {booking.notes && <p className="booking-note">{booking.notes}</p>}
                {booking.status === 'cancelled' && booking.cancelledReason && (
                  <p className="muted tiny">سبب الإلغاء: {booking.cancelledReason}</p>
                )}
              </div>
              <div className="booking-actions">
                {isOwner && (
                  <button
                    className="quiet tiny-btn danger"
                    disabled={busy === booking.id}
                    onClick={() => void remove(booking)}
                  >
                    حذف نهائي
                  </button>
                )}
                {booking.status === 'pending' && (
                  <button className="quiet tiny-btn" disabled={busy === booking.id} onClick={() => void act(booking, 'confirm')}>
                    تأكيد
                  </button>
                )}
                {['pending', 'confirmed'].includes(booking.status) && (
                  <>
                    <button className="primary tiny-btn" disabled={busy === booking.id} onClick={() => void act(booking, 'seat')}>
                      إجلاس
                    </button>
                    <button className="quiet tiny-btn" disabled={busy === booking.id} onClick={() => void act(booking, 'no_show')}>
                      لم يحضر
                    </button>
                    <button className="quiet tiny-btn" disabled={busy === booking.id} onClick={() => setEditing(booking)}>
                      تعديل
                    </button>
                  </>
                )}
                {booking.status === 'seated' && (
                  <button className="primary tiny-btn" disabled={busy === booking.id} onClick={() => void act(booking, 'complete')}>
                    إكمال
                  </button>
                )}
                {['pending', 'confirmed', 'seated'].includes(booking.status) && (
                  <button className="quiet tiny-btn danger" disabled={busy === booking.id} onClick={() => void act(booking, 'cancel')}>
                    إلغاء
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {error && <p role="alert" className="error">{error}</p>}

      {creating && floor && (
        <Form
          initial={null}
          floor={floor}
          onClose={() => setCreating(false)}
          onSaved={() => void load()}
        />
      )}
      {editing && floor && (
        <Form
          initial={editing}
          floor={floor}
          onClose={() => setEditing(null)}
          onSaved={() => void load()}
        />
      )}

      {loader.screen}
    </div>
  )
}
