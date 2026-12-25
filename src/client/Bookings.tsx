import { useEffect, useState } from 'react'
import type { Booking, BookingList, BookingStatus, Floor } from '../shared/types'
import { CustomerCardField } from './CustomerCardField'
import { ApiError, api, businessDay, businessInstant, errorText, formatDay, formatTime } from './lib'
import { useActionLoader } from './ActionLoader'

const STATUS_AR: Record<BookingStatus, string> = {
  pending: 'بانتظار التأكيد',
  confirmed: 'مؤكد',
  seated: 'جالس الآن',
  completed: 'مكتمل',
  cancelled: 'ملغى',
  no_show: 'لم يحضر',
}

const timeShort = (iso: string): string => formatTime(iso)

const dateFull = (iso: string): string =>
  formatDay(iso, 'ar-SY', { weekday: 'long', day: 'numeric', month: 'long' })

function durationOf(booking: Booking): number {
  return Math.round((Date.parse(booking.endsAt) - Date.parse(booking.startsAt)) / 60_000)
}

/** What blocks the slot, in the desk's words, from the refusal's details. */
function clashText(details: Record<string, unknown> | null): string {
  const code = typeof details?.code === 'string' ? details.code : ''
  if (!code) return 'هذا الوقت يتعارض مع حجز آخر على الجهاز نفسه.'
  const device = typeof details?.device === 'string' ? details.device : ''
  const from = typeof details?.startsAt === 'string' ? details.startsAt : ''
  const to = typeof details?.endsAt === 'string' ? details.endsAt : ''
  const day = from
    ? formatDay(from, 'ar-SY', { weekday: 'long', day: 'numeric', month: 'long' })
    : ''
  const hours = from && to ? ` من ${formatTime(from)} إلى ${formatTime(to)}` : ''
  return `الجهاز ${device ? `«${device}» ` : ''}محجوز: حجز ${code}${day ? ` يوم ${day}` : ''}${hours}.`
}

function shiftDay(date: string, days: number): string {
  const next = new Date(`${date}T12:00:00Z`)
  next.setUTCDate(next.getUTCDate() + days)
  return next.toISOString().slice(0, 10)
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
  onSaved: (saved: Booking | null) => void
}) {
  // A booking holds devices, not a table: the desk picks the machine the guest
  // will play. An edit starts from the stored device ids, because labels can
  // repeat on two devices.
  const held = initial?.deviceIds ?? []
  const devices = floor.devices.filter(
    (device) => device.status !== 'retired' || held.includes(device.id),
  )
  const [deviceIds, setDeviceIds] = useState<string[]>(held)
  // The date is the café's day, not the phone's: a phone in another zone must
  // not move the booking to the day before or after.
  const [date, setDate] = useState(
    initial ? businessDay(new Date(initial.startsAt)) : businessDay(),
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
  const [notes, setNotes] = useState(initial?.notes ?? '')
  // The desk must say whether the booking is paid: a new booking starts with
  // no choice, and an edit starts from the stored one.
  const [payment, setPayment] = useState<'' | 'paid' | 'unpaid'>(
    initial ? (initial.isPaid ? 'paid' : 'unpaid') : '',
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const loader = useActionLoader()

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!payment) {
      setError('اختر حالة الدفع: مدفوع أم غير مدفوع.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const startsAt = businessInstant(date, time)
      if (Number.isNaN(startsAt.getTime())) throw new Error('اختر تاريخًا ووقتًا صالحين.')
      const save = (allowOverlap: boolean) => {
        const payload = {
          customerName: name,
          customerPhone: phone,
          loyaltyCode,
          startsAt: startsAt.toISOString(),
          durationMinutes: Number(duration),
          notes,
          isPaid: payment === 'paid',
          deviceIds,
          ...(allowOverlap ? { allowOverlap: true } : {}),
        }
        return initial
          ? api<{ booking: Booking | null }>(`/api/bookings/${initial.id}`, {
              method: 'PATCH',
              body: JSON.stringify(payload),
            })
          : api<{ booking: Booking | null }>('/api/bookings', {
              method: 'POST',
              body: JSON.stringify(payload),
            })
      }
      let saved: Booking | null = null
      await loader.run(
        initial ? 'جارٍ حفظ الحجز…' : 'جارٍ إنشاء الحجز…',
        async () => {
          try {
            saved = (await save(false)).booking
          } catch (e) {
            // A taken slot is a question, not a wall: the desk sees which
            // booking, device and hours are in the way, and decides.
            if (!(e instanceof ApiError) || e.code !== 'clash') throw e
            const text = clashText(e.details)
            if (!confirm(`${text}\n\nأحفظ الحجز على أي حال؟`)) {
              setError(text)
              return
            }
            saved = (await save(true)).booking
          }
          // The page follows the booking it just saved, so a booking made for
          // another day shows at once instead of staying off the list.
          onSaved(saved)
        },
        { note: `الحجز باسم ${name}.` },
      )
      if (saved) onClose()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="حجز">
      <form className="modal wide booking-form" onSubmit={submit}>
        <div className="modal-head section-head">
          <div>
            <h3>{initial ? `تعديل الحجز ${initial.code}` : 'حجز جديد'}</h3>
            <p className="muted tiny">
              الاسم والهاتف والوقت والأجهزة تظهر على الصالة وفي قائمة الحجوزات.
            </p>
          </div>
          <button type="button" className="quiet tiny-btn" onClick={onClose} disabled={busy}>
            إغلاق
          </button>
        </div>

        <div className="modal-body">
          <div className="form-grid">
            <label className="f3">
              اسم العميل
              <input value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
            </label>
            <label className="f3">
              الهاتف
              <input
                dir="ltr"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="09xx xxx xxx"
              />
            </label>
            <div className="f6">
              <CustomerCardField
                value={loyaltyCode}
                autoName={name}
                onChange={setLoyaltyCode}
                onPick={(customer) => {
                  if (!name.trim()) setName(customer.name)
                  if (!phone.trim() && customer.phone) setPhone(customer.phone)
                }}
                hint="اكتب الاسم أو الهاتف لاختيار بطاقة العميل — تُحتسب نقاطها عند تنفيذ الحجز. الاسم وحده يكفي: تُصدر البطاقة تلقائيًا إن لم تكن موجودة."
                createFrom={{ name, phone }}
              />
            </div>
            <label className="f2">
              التاريخ
              <input
                dir="ltr"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
              />
            </label>
            <label className="f2">
              وقت البداية
              <input
                dir="ltr"
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                required
              />
            </label>
            <label className="f2">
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
            <label className="f6">
              ملاحظات
              <input
                value={notes}
                maxLength={300}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="مثال: قرب الشاشة، عيد ميلاد"
              />
            </label>
            <label className="f6">
              الدفع
              <select
                className="select"
                value={payment}
                onChange={(e) => setPayment(e.target.value as '' | 'paid' | 'unpaid')}
                required
              >
                <option value="" disabled>اختر: مدفوع أم غير مدفوع؟</option>
                <option value="unpaid">غير مدفوع بعد</option>
                <option value="paid">مدفوع</option>
              </select>
            </label>
          </div>

          <div className="booking-devices">
            <div className="booking-devices-head">
              <span>الأجهزة</span>
              <span className="muted tiny">
                {deviceIds.length ? `${deviceIds.length} مختار` : 'اختر جهازًا أو أكثر'}
              </span>
            </div>
            {devices.length === 0 ? (
              <p className="muted tiny">لا أجهزة بعد — أضفها من شاشة «الأجهزة» أولًا.</p>
            ) : (
              <div className="device-picker">
                {devices.map((device) => {
                  const checked = deviceIds.includes(device.id)
                  const playing = Boolean(device.session)
                  const inService = device.status === 'available'
                  // A device busy right now can still be booked for a later
                  // slot, so the tile only says when it becomes free.
                  const freeAt = device.session?.plannedEndAt
                    ? formatTime(device.session.plannedEndAt)
                    : null
                  const state = playing
                    ? freeAt
                      ? `مشغول حتى ${freeAt}`
                      : 'مشغول الآن — متاح عند إغلاق الجلسة'
                    : inService
                      ? 'متاح الآن'
                      : 'غير متاح'
                  return (
                    <label
                      key={device.id}
                      className={`pick${checked ? ' checked' : ''}${!inService && !checked ? ' blocked' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!inService && !checked}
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
                        <small>
                          {device.typeCode}
                          {device.tableName ? ` · ${device.tableName}` : ''}
                          {' · '}
                          <span className={playing ? 'pick-busy' : undefined}>{state}</span>
                        </small>
                      </span>
                    </label>
                  )
                })}
              </div>
            )}
          </div>

          <p className="muted tiny booking-note">
            يبدأ الحجز كـ«مؤكد» مباشرة. الجهاز المشغول الآن يمكن حجزه لوقت لاحق. إذا تعارض
            الحجز مع حجز آخر على الجهاز نفسه سيسألك قبل الحفظ.
          </p>
        </div>

        <div className="booking-form-actions">
          {error && <p role="alert" className="error">{error}</p>}
          <div className="form-actions">
            <button type="button" className="quiet" onClick={onClose} disabled={busy}>إلغاء</button>
            <button className="primary" disabled={busy || !deviceIds.length}>
              {busy ? 'جارٍ الحفظ…' : initial ? 'حفظ التعديل' : 'حفظ الحجز'}
            </button>
          </div>
        </div>
        {loader.screen}
      </form>
    </div>
  )
}

export function BookingsView({ isOwner = false }: { isOwner?: boolean }) {
  // The day is the café's, not the phone's: after midnight in the café a
  // phone in another zone still says yesterday, and the list would open on a
  // day whose bookings the floor has already moved past.
  const [date, setDate] = useState(businessDay())
  // The list narrows to one device, so the desk sees the bookings of the
  // machine in front of the guest. An empty id means every device.
  const [deviceFilter, setDeviceFilter] = useState('')
  const [data, setData] = useState<BookingList | null>(null)
  const [floor, setFloor] = useState<Floor | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [editing, setEditing] = useState<Booking | null>(null)
  const [creating, setCreating] = useState(false)
  const [opening, setOpening] = useState(false)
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

  // The café's day moves at its own midnight, not the tab's. A page left open
  // across midnight must follow the new day, or it keeps showing yesterday.
  useEffect(() => {
    let last = businessDay()
    const timer = setInterval(() => {
      const day = businessDay()
      if (day === last) return
      const before = last
      last = day
      setDate((current) => (current === before ? day : current))
    }, 60_000)
    return () => clearInterval(timer)
  }, [])

  // The floor carries the running sessions, so the dialog asks again every time
  // it opens: «مشغول حتى» must name the session's current end, not the end the
  // page saw when it first loaded.
  async function refreshFloor(): Promise<boolean> {
    try {
      setFloor(await api<Floor>('/api/floor'))
      return true
    } catch (e) {
      setError(errorText(e))
      return false
    }
  }

  useEffect(() => {
    void refreshFloor()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Stay on the saved booking's day: saving a booking for tomorrow must not
  // leave the desk looking at today's empty list.
  function afterSave(saved: Booking | null) {
    if (saved) {
      const day = businessDay(new Date(saved.startsAt))
      if (day !== date) {
        setDate(day)
        return
      }
    }
    void load()
  }

  async function openForm(booking: Booking | null) {
    if (opening) return
    setOpening(true)
    try {
      if (!(await refreshFloor())) return
      if (booking) setEditing(booking)
      else setCreating(true)
    } finally {
      setOpening(false)
    }
  }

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

  const filterDevices = (floor?.devices ?? []).filter(
    (device) => device.status !== 'retired',
  )
  const bookings = (data?.bookings ?? []).filter(
    (booking) => !deviceFilter || booking.deviceIds.includes(deviceFilter),
  )
  const counts = data?.counts ?? { live: 0, cancelled: 0, no_show: 0, completed: 0 }

  return (
    <div className="stack-lg">
      <section className="hero">
        <div>
          <p className="eyebrow">المرحلة ٤ · Bookings</p>
          <h2>الحجوزات</h2>
          <p className="muted">
            اسم العميل وهاتفه والوقت والأجهزة في مكان واحد، مع حالة واضحة لكل حجز.
          </p>
        </div>
        <div className="hero-badges">
          <span className="pill on">{counts.live} حجز قائم</span>
          <span className="pill">{counts.completed} مكتمل</span>
          <span className="pill">{counts.cancelled} ملغى</span>
          <span className="pill">{counts.no_show} لم يحضر</span>
        </div>
      </section>

      <section className="card">
        <div className="section-head bookings-toolbar">
          <div className="day-nav">
            <button className="quiet tiny-btn" onClick={() => setDate(shiftDay(date, -1))}>
              السابق
            </button>
            <input
              type="date"
              dir="ltr"
              value={date}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              aria-label="يوم الحجوزات"
            />
            <button className="quiet tiny-btn" onClick={() => setDate(shiftDay(date, 1))}>
              التالي
            </button>
            <button className="quiet tiny-btn" onClick={() => setDate(businessDay())}>
              اليوم
            </button>
          </div>
          <button
            className="primary"
            onClick={() => void openForm(null)}
            disabled={!floor || opening}
          >
            حجز جديد
          </button>
        </div>
        <div className="chips">
          <button
            className={!deviceFilter ? 'chip-filter active' : 'chip-filter'}
            onClick={() => setDeviceFilter('')}
          >
            الكل
          </button>
          {filterDevices.map((device) => (
            <button
              key={device.id}
              className={deviceFilter === device.id ? 'chip-filter active' : 'chip-filter'}
              onClick={() => setDeviceFilter(deviceFilter === device.id ? '' : device.id)}
            >
              {device.label}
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
          <p className="muted">
            {deviceFilter
              ? 'لا حجوزات على هذا الجهاز في هذا اليوم. اضغط «الكل» لترى كل الأجهزة.'
              : 'أضف حجزًا ليظهر على الصالة مباشرة مع الوقت واسم العميل.'}
          </p>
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
                  {!booking.isPaid && <span className="pill warn">غير مدفوع</span>}
                </div>
                <p className="booking-meta">
                  <span>{booking.tableName || 'أجهزة'}</span>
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
                    <button className="quiet tiny-btn" disabled={busy === booking.id} onClick={() => void act(booking, 'no_show')}>
                      لم يحضر
                    </button>
                    <button
                      className="quiet tiny-btn"
                      disabled={busy === booking.id || opening}
                      onClick={() => void openForm(booking)}
                    >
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
          onSaved={afterSave}
        />
      )}
      {editing && floor && (
        <Form
          initial={editing}
          floor={floor}
          onClose={() => setEditing(null)}
          onSaved={afterSave}
        />
      )}

      {loader.screen}
    </div>
  )
}
