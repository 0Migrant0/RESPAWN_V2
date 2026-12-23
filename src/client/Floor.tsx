import { useEffect, useState } from 'react'
import type {
  Booking,
  BookingList,
  BookingStatus,
  Floor as FloorData,
  FloorDevice,
  QueueBoard,
  SessionAttention,
  SessionDetail,
  TableView,
} from '../shared/types'
import { CustomerCardField } from './CustomerCardField'
import { CustomerNameField } from './CustomerNameField'
import { CloseDialog } from './SessionPayments'
import {
  api,
  bookedLeft,
  businessDay,
  errorText,
  formatDay,
  formatTime,
  money,
  rtlJoin,
  spanText,
  ZONE_AR,
} from './lib'

function elapsed(fromIso: string, now: number) {
  const total = Math.max(0, Math.floor((now - new Date(fromIso).getTime()) / 1000))
  const hours = String(Math.floor(total / 3600)).padStart(2, '0')
  const minutes = String(Math.floor((total % 3600) / 60)).padStart(2, '0')
  return `${hours}:${minutes}`
}

const BOOKING_AR: Record<BookingStatus, string> = {
  pending: 'بانتظار التأكيد',
  confirmed: 'مؤكد',
  seated: 'جالس',
  completed: 'مكتمل',
  cancelled: 'ملغى',
  no_show: 'لم يحضر',
}

const DEVICE_STATUS_AR: Record<FloorDevice['status'], string> = {
  available: 'متاح',
  maintenance: 'صيانة',
  retired: 'خارج الخدمة',
}

const ATTENTION_AR: Record<SessionAttention, string> = {
  due: 'ينتهي خلال ١٥ دقيقة',
  overdue: 'تجاوز الموعد المتوقع',
  closing: 'بقيت بعد وقت الإغلاق',
  overtime: 'تجاوزت الحد الأقصى',
}

const timeShort = (iso: string) => formatTime(iso)

/**
 * The booking's day, shown only when it is not today. The floor lists every
 * upcoming booking, so without this a 5 PM slot from another day reads as
 * today's.
 */
function bookingDay(iso: string, now: number): string {
  if (businessDay(new Date(iso)) === businessDay(new Date(now))) return ''
  return formatDay(iso, 'ar-SY', { weekday: 'short', day: 'numeric', month: 'long' })
}

/** The booked slot beside a running clock, the same chips as the session page. */
function BookedChips({ booked, left }: { booked: number; left: number }) {
  const late = left < 0
  return (
    <span className="clock-chips">
      <span className="clock-chip">محجوز <b>{spanText(booked)}</b></span>
      <span className={late ? 'clock-chip late' : 'clock-chip left'}>
        {late ? 'تجاوز' : 'الباقي'} <b>{spanText(Math.abs(left))}</b>
      </span>
    </span>
  )
}

/** How long a queued customer has been waiting, in the door's shorthand. */
function waited(fromIso: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(fromIso).getTime()) / 60_000))
  if (minutes < 60) return `${minutes} د`
  return `${Math.floor(minutes / 60)} س ${minutes % 60} د`
}

function StartModal({
  devices,
  tables,
  presetDeviceIds,
  presetTableId,
  symbol,
  decimals,
  onClose,
  onStarted,
}: {
  devices: FloorDevice[]
  tables: { id: string; name: string }[]
  presetDeviceIds?: string[]
  presetTableId?: string
  symbol: string
  decimals: number
  onClose: () => void
  onStarted: (id: string) => void
}) {
  const tableMode = Boolean(presetTableId)
  const table = tables.find((entry) => entry.id === presetTableId)
  const available = devices.filter((device) => device.status === 'available' && !device.session)
  const [selected, setSelected] = useState<string[]>(() => {
    const wanted = new Set(presetDeviceIds ?? [])
    return available.filter((device) => wanted.has(device.id)).map((device) => device.id)
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [plannedMinutes, setPlannedMinutes] = useState('')
  const [loyaltyCode, setLoyaltyCode] = useState('')
  const [loyaltyEnabled, setLoyaltyEnabled] = useState(false)
  const [queue, setQueue] = useState<QueueBoard['entries']>([])
  const [queueId, setQueueId] = useState('')
  const [bookings, setBookings] = useState<Booking[]>([])
  const [bookingId, setBookingId] = useState('')
  const pickedBooking = bookings.find((booking) => booking.id === bookingId)
  const [customerName, setCustomerName] = useState('')
  // A table session is for order items alone; devices always start their own sessions.
  const canStart = tableMode || selected.length > 0

  // The door queues walk-ins; picking one here seats that customer with this
  // session instead of the queue's first name, which is the whole point.
  useEffect(() => {
    let live = true
    api<QueueBoard>('/api/queue')
      .then((result) => live && setQueue(result.entries))
      .catch(() => live && setQueue([]))
    return () => {
      live = false
    }
  }, [])

  // A guest who booked ahead can start from that booking: the name and the
  // devices come from the booking instead of the queue.
  useEffect(() => {
    let live = true
    api<BookingList>('/api/bookings')
      .then((result) => {
        if (!live) return
        setBookings(
          result.bookings.filter((booking) =>
            ['pending', 'confirmed'].includes(booking.status),
          ),
        )
      })
      .catch(() => live && setBookings([]))
    return () => {
      live = false
    }
  }, [])

  // The card field only exists when the owner runs the program.
  useEffect(() => {
    let live = true
    api<{ program: { enabled: boolean } }>('/api/loyalty/status')
      .then((result) => live && setLoyaltyEnabled(result.program.enabled))
      .catch(() => live && setLoyaltyEnabled(false))
    return () => {
      live = false
    }
  }, [])

  async function start() {
    setBusy(true)
    setError('')
    try {
      const result = await api<{ session: { id: string } }>('/api/sessions', {
        method: 'POST',
        body: JSON.stringify({
          ...(tableMode
            ? { tableId: presetTableId, deviceIds: [] }
            : {
                deviceIds: selected,
                plannedMinutes: plannedMinutes ? Number(plannedMinutes) : null,
              }),
          ...(customerName.trim() ? { customerName: customerName.trim() } : {}),
          ...(loyaltyCode.trim() ? { loyaltyCode: loyaltyCode.trim() } : {}),
          ...(queueId ? { queueId } : {}),
          // The booking is seated by this session, so it leaves the list.
          ...(bookingId ? { bookingId } : {}),
        }),
      })
      onStarted(result.session.id)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="بدء جلسة">
      <div className="modal">
        <div className="section-head">
          <div>
            <h3>{tableMode ? `بدء جلسة — ${table?.name ?? 'طاولة'}` : 'بدء جلسة أجهزة'}</h3>
            <p className="muted tiny">
              {tableMode
                ? 'جلسة الطاولة تخزّن الأصناف. أضف الأصناف بعد البدء ثم تُصدر الفاتورة.'
                : 'اختر جهازًا أو أكثر. كل جهاز له جلسته وطلبيته.'}
            </p>
          </div>
          <button className="quiet tiny-btn" onClick={onClose} disabled={busy}>إغلاق</button>
        </div>
        {!tableMode &&
          (available.length ? (
            <div className="device-picker">
              {available.map((device) => {
                const checked = selected.includes(device.id)
                return (
                  <label key={device.id} className={checked ? 'pick checked' : 'pick'}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelected((current) =>
                          checked ? current.filter((id) => id !== device.id) : [...current, device.id],
                        )
                      }
                    />
                    <span>
                      <strong dir="ltr">{device.label}</strong>
                      <small>{money(device.hourlyRateMinor, symbol, decimals)}/h</small>
                    </span>
                  </label>
                )
              })}
            </div>
          ) : (
            <p className="muted tiny">لا أجهزة متاحة الآن — كل الأجهزة مشغولة أو في الصيانة.</p>
          ))}
        {!tableMode && (
          <div className="start-duration">
            <span>موعد الانتهاء (اختياري)</span>
            <select
              className="select"
              aria-label="موعد الانتهاء (اختياري)"
              value={plannedMinutes}
              onChange={(e) => setPlannedMinutes(e.target.value)}
            >
              <option value="">بلا موعد — حتى يغلقها الموظف</option>
              <option value="30">٣٠ دقيقة</option>
              <option value="60">ساعة</option>
              <option value="90">ساعة ونصف</option>
              <option value="120">ساعتان</option>
              <option value="180">٣ ساعات</option>
            </select>
          </div>
        )}
        <div className="start-duration">
          <span>اسم العميل</span>
          <CustomerNameField
            label="اسم العميل"
            value={customerName}
            onChange={setCustomerName}
            onPick={(customer) => loyaltyEnabled && setLoyaltyCode(customer.cardCode)}
            placeholder="اسم الزبون — حتى إن لم يكن في الدور"
          />
        </div>
        {queue.length > 0 && (
          <div className="start-duration">
            <span>من قائمة الانتظار (اختياري)</span>
            <select
              className="select"
              aria-label="من قائمة الانتظار (اختياري)"
              value={queueId}
              onChange={(event) => {
                const previous = queue.find((entry) => entry.id === queueId)
                const picked = queue.find((entry) => entry.id === event.target.value)
                setQueueId(event.target.value)
                setBookingId('')
                // The name follows the pick: a queued customer arrives with the
                // one the door wrote down, and «زبون جديد» starts blank.
                setCustomerName(picked ? picked.name : '')
                // A card typed by hand is left alone; one carried over from the
                // previous pick is cleared before the new pick's card lands.
                if (previous?.loyaltyCard?.cardCode && loyaltyCode === previous.loyaltyCard.cardCode)
                  setLoyaltyCode('')
                if (picked?.loyaltyCard && loyaltyEnabled)
                  setLoyaltyCode(picked.loyaltyCard.cardCode)
                // A guest who asked for a named device is seated on it when it
                // is free; otherwise the desk picks another, as before.
                const wanted = picked?.device?.id
                if (wanted && available.some((device) => device.id === wanted))
                  setSelected([wanted])
              }}
            >
              <option value="">زبون جديد — ليس في الدور</option>
              {queue.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {rtlJoin([
                    entry.ticket,
                    entry.name,
                    `${entry.partySize} أشخاص`,
                    entry.device ? `جهاز ${entry.device.label}` : '',
                    `ينتظر ${waited(entry.createdAt)}`,
                  ])}
                </option>
              ))}
            </select>
          </div>
        )}
        {!tableMode && bookings.length > 0 && (
          <div className="start-duration">
            <span>من الحجوزات (اختياري)</span>
            <select
              className="select"
              aria-label="من الحجوزات (اختياري)"
              value={bookingId}
              onChange={(event) => {
                const picked = bookings.find((booking) => booking.id === event.target.value)
                setBookingId(event.target.value)
                // The queue and the bookings are two sources for one guest, so
                // picking from one clears the other.
                setQueueId('')
                setCustomerName(picked ? picked.customerName : '')
                setLoyaltyCode(picked?.loyaltyCard && loyaltyEnabled ? picked.loyaltyCard.cardCode : '')
                if (!picked) return
                const free = picked.deviceIds.filter((id) =>
                  available.some((device) => device.id === id),
                )
                if (free.length) setSelected(free)
                const minutes = String(
                  Math.round((Date.parse(picked.endsAt) - Date.parse(picked.startsAt)) / 60_000),
                )
                setPlannedMinutes(['30', '60', '90', '120', '180'].includes(minutes) ? minutes : '')
              }}
            >
              <option value="">زبون جديد — ليس لديه حجز</option>
              {bookings.map((booking) => (
                <option key={booking.id} value={booking.id}>
                  {rtlJoin([
                    booking.code,
                    booking.customerName,
                    timeShort(booking.startsAt),
                    booking.devices.join('، '),
                  ])}
                </option>
              ))}
            </select>
          </div>
        )}
        {pickedBooking && !pickedBooking.isPaid && (
          <p className="attention-banner overdue" role="alert" style={{ marginBottom: 14 }}>
            <strong>تنبيه:</strong> الحجز {pickedBooking.code} غير مدفوع بعد. حصّل المبلغ عند البدء
            أو عند إغلاق الجلسة.
          </p>
        )}
        {loyaltyEnabled && (
          <CustomerCardField
            value={loyaltyCode}
            autoName={customerName}
            onChange={setLoyaltyCode}
            hint="اربط بطاقة موجودة فقط. بطاقة العميل تُصدر تلقائيًا من اسمه عند إغلاق الجلسة، والبطاقة المخصّصة تُصدر من صفحة الولاء."
          />
        )}
        {error && <p role="alert" className="error">{error}</p>}
        <div className="form-actions">
          <button className="quiet" onClick={onClose} disabled={busy}>إلغاء</button>
          <button className="primary" onClick={() => void start()} disabled={busy || !canStart}>
            {busy ? 'جارٍ البدء…' : tableMode ? 'بدء جلسة الطاولة' : 'بدء الجلسة'}
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * Upcoming bookings under a tile, in the same two-line rows on devices and
 * tables: the customer and the slot on top, the status under them. Each time
 * is isolated so the Arabic AM/PM marker cannot reorder the range.
 */
function BookingStrip({
  bookings,
  now,
  showPhone = false,
  onPick,
}: {
  bookings: Booking[]
  now: number
  showPhone?: boolean
  onPick?: (booking: Booking) => void
}) {
  if (bookings.length === 0) return null
  return (
    <div className="booking-strip">
      <span className="booking-strip-title">
        {onPick ? 'حجوزات قادمة — اضغط على الحجز لبدء الجلسة' : 'حجوزات قادمة'}
      </span>
      {bookings.slice(0, 2).map((booking) => {
        const day = bookingDay(booking.startsAt, now)
        const className = `booking-line${booking.isNow ? ' now' : ''}${onPick ? ' booking-line-btn' : ''}`
        const content = (
          <>
            <span className="booking-head">
              <strong className="booking-name" title={booking.customerName}>
                {booking.customerName}
              </strong>
              <span className={`booking-state status-${booking.status}`}>
                {BOOKING_AR[booking.status]}
              </span>
            </span>
            <span className="booking-when">
              <span className="booking-slot">
                <span className="booking-word">من</span>
                <bdi>{timeShort(booking.startsAt)}</bdi>
                <span className="booking-word">إلى</span>
                <bdi>{timeShort(booking.endsAt)}</bdi>
              </span>
              {day && <span className="booking-day">{day}</span>}
              {showPhone && booking.customerPhone && (
                <a dir="ltr" href={`tel:${booking.customerPhone}`} className="booking-call">
                  {booking.customerPhone}
                </a>
              )}
            </span>
          </>
        )
        return onPick ? (
          <button
            key={booking.id}
            type="button"
            className={className}
            onClick={() => onPick(booking)}
            title="بدء الجلسة من هذا الحجز"
          >
            {content}
          </button>
        ) : (
          <div key={booking.id} className={className}>
            {content}
          </div>
        )
      })}
    </div>
  )
}

/**
 * Closes a session from its floor card: loads the session detail the close
 * dialog needs, so the desk can close and bill without opening the session
 * screen first.
 */
function CloseSessionDialog({
  sessionId,
  onClose,
  onClosed,
}: {
  sessionId: string
  onClose: () => void
  onClosed: (receiptId: string) => void
}) {
  const [detail, setDetail] = useState<SessionDetail | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    api<SessionDetail>(`/api/sessions/${sessionId}`)
      .then((result) => {
        if (live) setDetail(result)
      })
      .catch((e) => {
        if (live) setError(errorText(e))
      })
    return () => {
      live = false
    }
  }, [sessionId])

  if (detail) return <CloseDialog detail={detail} onClose={onClose} onClosed={onClosed} />
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="إغلاق الجلسة">
      <div className="modal">
        <div className="section-head">
          <div>
            <h3>إغلاق الجلسة</h3>
            {error ? (
              <p role="alert" className="error tiny">{error}</p>
            ) : (
              <p className="muted tiny">جارٍ تحميل الجلسة…</p>
            )}
          </div>
          <button type="button" className="quiet tiny-btn" onClick={onClose}>إغلاق</button>
        </div>
      </div>
    </div>
  )
}

function StartBookingDialog({
  booking,
  deviceId,
  deviceLabel,
  onClose,
  onStarted,
}: {
  booking: Booking
  deviceId: string
  deviceLabel: string
  onClose: () => void
  onStarted: (id: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const deviceIds = booking.deviceIds.length ? booking.deviceIds : [deviceId]
  const minutes = Math.round((Date.parse(booking.endsAt) - Date.parse(booking.startsAt)) / 60_000)

  async function start() {
    setBusy(true)
    setError('')
    try {
      const result = await api<{ session: { id: string } }>('/api/sessions', {
        method: 'POST',
        body: JSON.stringify({
          deviceIds,
          ...(Number.isFinite(minutes) && minutes >= 15 ? { plannedMinutes: minutes } : {}),
          customerName: booking.customerName,
          bookingId: booking.id,
        }),
      })
      onStarted(result.session.id)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="تأكيد بدء الجلسة">
      <div className="modal">
        <div className="section-head">
          <div>
            <h3>بدء الجلسة من الحجز</h3>
            <p className="muted tiny">تأكد من بيانات الحجز قبل البدء.</p>
          </div>
          <button type="button" className="quiet tiny-btn" onClick={onClose} disabled={busy}>
            إغلاق
          </button>
        </div>
        <div className="stack" style={{ marginBottom: 14 }}>
          <p>
            <strong>{booking.customerName}</strong>
          </p>
          <p className="muted tiny">
            الحجز {booking.code} · {booking.devices.length ? booking.devices.join('، ') : deviceLabel}
          </p>
          <p className="booking-slot" style={{ fontSize: 12 }}>
            <span className="booking-word">من</span>
            <bdi>{timeShort(booking.startsAt)}</bdi>
            <span className="booking-word">إلى</span>
            <bdi>{timeShort(booking.endsAt)}</bdi>
          </p>
        </div>
        {!booking.isPaid && (
          <p className="attention-banner overdue" role="alert" style={{ marginBottom: 14 }}>
            <strong>تنبيه:</strong> الحجز {booking.code} غير مدفوع بعد. حصّل المبلغ عند البدء أو عند إغلاق
            الجلسة.
          </p>
        )}
        {error && <p role="alert" className="error">{error}</p>}
        <div className="form-actions">
          <button type="button" className="quiet" onClick={onClose} disabled={busy}>
            إلغاء
          </button>
          <button type="button" className="primary" onClick={() => void start()} disabled={busy}>
            {busy ? 'جارٍ البدء…' : 'تأكيد البدء'}
          </button>
        </div>
      </div>
    </div>
  )
}

function DeviceCard({
  device,
  symbol,
  decimals,
  now,
  onStart,
  onStartBooking,
  onOpenSession,
  onCloseSession,
}: {
  device: FloorDevice
  symbol: string
  decimals: number
  now: number
  onStart: (id: string) => void
  onStartBooking: (booking: Booking, deviceId: string) => void
  onOpenSession: (id: string) => void
  onCloseSession: (id: string) => void
}) {
  const live = device.session
  const available = device.status === 'available'
  const slot = live ? bookedLeft(live, now) : null
  return (
    <article
      className={[
        'table-tile',
        'device-card',
        live ? 'live' : '',
        available ? '' : 'inactive',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <header className="tile-head">
        <div className="tile-title">
          <span className="device-name-line">
            <strong dir="ltr">{device.label}</strong>
            {live?.customerName && <span className="sitting-name">{live.customerName}</span>}
          </span>
        </div>
        <span className={live ? (live.attention ? 'pill warn' : 'pill on') : available ? 'pill' : 'pill warn'}>
          {live ? (live.attention ? ATTENTION_AR[live.attention] : 'جلسة جارية') : DEVICE_STATUS_AR[device.status]}
        </span>
      </header>

      <div className="tile-body">
        {live ? (
          <>
            <span className="clock-line">
              <span className="clock small clock-chip" dir="ltr">{elapsed(live.startedAt, now)}</span>
              {slot && <BookedChips booked={slot.booked} left={slot.left} />}
            </span>
            {live.attention && <span className="attention-text">{ATTENTION_AR[live.attention]}</span>}
          </>
        ) : (
          <div className="device-card-meta">
            <span>{money(device.hourlyRateMinor, symbol, decimals)}/ساعة</span>
          </div>
        )}
      </div>

      <BookingStrip
        bookings={device.bookings}
        now={now}
        onPick={(booking) => onStartBooking(booking, device.id)}
      />

      <div className="tile-foot">
        {live ? (
          <div className="tile-actions">
            <button className="primary tiny-btn" onClick={() => onOpenSession(live.id)}>
              فتح الجلسة
            </button>
            <button className="quiet tiny-btn danger" onClick={() => onCloseSession(live.id)}>
              إغلاق الجلسة
            </button>
          </div>
        ) : (
          <button
            className="quiet start-btn"
            disabled={!available}
            onClick={() => onStart(device.id)}
          >
            {available ? 'بدء جلسة' : 'غير متاح'}
          </button>
        )}
      </div>
    </article>
  )
}

function TableCard({
  table,
  now,
  onStart,
  onOpenSession,
  onCloseSession,
}: {
  table: TableView
  now: number
  onStart: () => void
  onOpenSession: (id: string) => void
  onCloseSession: (id: string) => void
}) {
  const booked = table.session ? bookedLeft(table.session, now) : null
  return (
    <article
      className={[
        'table-tile',
        table.session ? 'live' : '',
        table.active ? '' : 'inactive',
        !table.session && table.reservedNow ? 'reserved now' : '',
        !table.session && !table.reservedNow && table.bookings.length ? 'reserved-soon' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <header className="tile-head">
        <div className="tile-title">
          <strong>{table.name}</strong>
          <small>{table.seats} مقاعد</small>
        </div>
        {table.session ? (
          <span className={table.session.attention ? 'pill warn' : 'pill on'}>
            {table.session.attention ? ATTENTION_AR[table.session.attention] : 'جلسة جارية'}
          </span>
        ) : !table.active ? (
          <span className="pill">مغلقة</span>
        ) : table.reservedNow ? (
          <span className="pill warn">محجوز الآن</span>
        ) : table.bookings.length ? (
          <span className="pill warn" dir="rtl">
            حجز {timeShort(table.bookings[0].startsAt)}
          </span>
        ) : (
          <span className="pill">متاحة</span>
        )}
      </header>

      <div className="tile-body">
        {table.session ? (
          <>
            <span className="clock-line">
              <span className="clock small" dir="ltr">{elapsed(table.session.startedAt, now)}</span>
              {booked && <BookedChips booked={booked.booked} left={booked.left} />}
            </span>
            {table.session.attention && (
              <span className="attention-text">{ATTENTION_AR[table.session.attention]}</span>
            )}
            {table.reservedNow && (
              <span className="booking-alert">حجز ينتظر الآن — راجع الحجوزات</span>
            )}
          </>
        ) : (
          <p className="muted tiny tile-note">
            {table.active ? 'تخزّن الأصناف وتُصدر فاتورة بها.' : 'الطاولة مغلقة ولا تستقبل جلسات.'}
          </p>
        )}
      </div>

      <BookingStrip bookings={table.bookings} now={now} showPhone />

      <div className="tile-foot">
        {table.session ? (
          <div className="tile-actions">
            <button className="primary tiny-btn" onClick={() => onOpenSession(table.session!.id)}>
              فتح الجلسة
            </button>
            <button className="quiet tiny-btn danger" onClick={() => onCloseSession(table.session!.id)}>
              إغلاق الجلسة
            </button>
          </div>
        ) : (
          <button
            className="quiet start-btn"
            disabled={!table.active}
            onClick={onStart}
          >
            بدء جلسة طاولة
          </button>
        )}
      </div>
    </article>
  )
}

export function FloorView({
  onOpenSession,
  onReceipt,
}: {
  onOpenSession: (id: string) => void
  onReceipt: (id: string) => void
}) {
  const [data, setData] = useState<FloorData | null>(null)
  const [error, setError] = useState('')
  const [starting, setStarting] = useState<{ deviceIds?: string[]; tableId?: string } | null>(null)
  const [startingBooking, setStartingBooking] = useState<{
    booking: Booking
    deviceId: string
    deviceLabel: string
  } | null>(null)
  const [closingId, setClosingId] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    let live = true
    const refresh = () =>
      api<FloorData>('/api/floor')
        .then((result) => {
          if (!live) return
          setData(result)
          setError('')
        })
        .catch((e) => live && setError(errorText(e)))
    refresh()
    const timer = setInterval(() => {
      setNow(Date.now())
      refresh()
    }, 30_000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [])

  if (error && !data) return <p role="alert" className="error">{error}</p>
  if (!data) return <p className="muted">جارٍ تحميل الصالة…</p>

  const devices = data.devices.filter((device) => device.status !== 'retired')
  const tables = data.zones.reduce((total, zone) => total + zone.tables.length, 0)
  const freeTables = data.zones
    .flatMap((zone) => zone.tables)
    .filter((table) => table.active && !table.session)
    .map((table) => ({ id: table.id, name: table.name }))
  const attention = new Map<string, { id: string; label: string; reason: SessionAttention }>()
  for (const device of devices) {
    const session = device.session
    if (session?.attention && !attention.has(session.id))
      attention.set(session.id, { id: session.id, label: device.label, reason: session.attention })
  }
  for (const table of data.zones.flatMap((zone) => zone.tables)) {
    const session = table.session
    if (session?.attention && !attention.has(session.id))
      attention.set(session.id, { id: session.id, label: table.name, reason: session.attention })
  }
  const attentionSessions = [...attention.values()]

  return (
    <div className="stack-lg">
      {error && <p role="alert" className="error">{error}</p>}
      <section className="hero">
        <div>
          <p className="eyebrow">المرحلة ٢ · Live floor</p>
          <h2>خريطة الصالة</h2>
          <p className="muted">ابدأ جلسة من أي جهاز، والطاولات للأصناف فقط.</p>
        </div>
        <div className="hero-badges">
          <span className={data.liveCount ? 'pill on' : 'pill'}>{data.liveCount} جلسة جارية</span>
          {data.bookings.todayCount > 0 && (
            <span className="pill warn">{data.bookings.todayCount} حجز اليوم</span>
          )}
          {data.bookings.nextStartsAt && (
            <span className="pill warn" dir="rtl">
              التالي {timeShort(data.bookings.nextStartsAt)}
            </span>
          )}
          <span className="pill">{devices.length} جهاز</span>
          {tables > 0 && <span className="pill">{tables} طاولة</span>}
        </div>
      </section>

      {attentionSessions.length > 0 && (
        <section className="card attention-panel">
          <div className="section-head">
            <div>
              <h3>جلسات تحتاج انتباه</h3>
              <p className="muted tiny">
                راجعها قبل أن تتراكم. لا تُغلق تلقائيًا حتى تبقى الفاتورة صحيحة.
              </p>
            </div>
            <span className="pill warn">{attentionSessions.length}</span>
          </div>
          <div className="attention-list">
            {attentionSessions.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className="attention-item"
                onClick={() => onOpenSession(entry.id)}
              >
                <span>
                  <strong>{entry.label}</strong>
                  <small>{ATTENTION_AR[entry.reason]}</small>
                </span>
                <span>فتح الجلسة ←</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {devices.length === 0 ? (
        <section className="card empty">
          <h3>لا أجهزة بعد</h3>
          <p className="muted">أضف الأجهزة من شاشة «الأجهزة» لتظهر هنا ويبدأ العمل.</p>
        </section>
      ) : (
        <section className="zone">
          <div className="zone-head">
            <h3>الأجهزة</h3>
            <span className="muted tiny">{devices.length} جهاز</span>
          </div>
          <div className="floor-grid">
            {devices.map((device) => (
              <DeviceCard
                key={device.id}
                device={device}
                symbol={data.currencySymbol}
                decimals={data.currencyDecimals}
                now={now}
                onStart={(deviceId) => setStarting({ deviceIds: [deviceId] })}
                onStartBooking={(booking, deviceId) => {
                  const device = devices.find((entry) => entry.id === deviceId)
                  setStartingBooking({ booking, deviceId, deviceLabel: device?.label ?? deviceId })
                }}
                onOpenSession={onOpenSession}
                onCloseSession={setClosingId}
              />
            ))}
          </div>
        </section>
      )}

      {tables > 0 && (
        <div className="stack-lg">
          <div className="section-head">
            <div>
              <h3>الطاولات</h3>
              <p className="muted tiny">للأصناف فقط — لا تُربط بأجهزة.</p>
            </div>
          </div>
          {data.zones.map((zone) => (
            <section key={zone.zone} className="zone">
              <div className="zone-head">
                <h3>{ZONE_AR[zone.zone] || zone.zone}</h3>
                <span className="muted tiny">{zone.tables.length} طاولة</span>
              </div>
              <div className="floor-grid">
                {zone.tables.map((table) => (
                  <TableCard
                    key={table.id}
                    table={table}
                    now={now}
                    onStart={() => setStarting({ tableId: table.id })}
                    onOpenSession={onOpenSession}
                    onCloseSession={setClosingId}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      <section className="card legend">
        <span><i className="dot on" /> جلسة جارية</span>
        <span><i className="dot free" /> متاح</span>
        <span><i className="dot warn" /> صيانة</span>
        <span><i className="dot off" /> خارج الخدمة</span>
      </section>

      {starting && (
        <StartModal
          devices={data.devices}
          tables={freeTables}
          presetDeviceIds={starting.deviceIds}
          presetTableId={starting.tableId}
          symbol={data.currencySymbol}
          decimals={data.currencyDecimals}
          onClose={() => setStarting(null)}
          onStarted={(id) => {
            setStarting(null)
            onOpenSession(id)
          }}
        />
      )}

      {startingBooking && (
        <StartBookingDialog
          booking={startingBooking.booking}
          deviceId={startingBooking.deviceId}
          deviceLabel={startingBooking.deviceLabel}
          onClose={() => setStartingBooking(null)}
          onStarted={(id) => {
            setStartingBooking(null)
            onOpenSession(id)
          }}
        />
      )}

      {closingId && (
        <CloseSessionDialog
          sessionId={closingId}
          onClose={() => setClosingId(null)}
          onClosed={(receiptId) => {
            setClosingId(null)
            onReceipt(receiptId)
          }}
        />
      )}
    </div>
  )
}
