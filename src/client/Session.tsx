import { useCallback, useEffect, useState } from 'react'
import type { SessionAttention, SessionDetail } from '../shared/types'
import { api, bookedLeft, errorText, formatDateTime, formatTime, METHOD_AR, money, rtlJoin, spanText, toMinor, withOwnerApproval } from './lib'
import { CloseDialog, PaymentDialog } from './SessionPayments'
import { CustomerCardField } from './CustomerCardField'
import { useOwnerApproval } from './OwnerApproval'
import { useActionLoader } from './ActionLoader'

const ATTENTION_AR: Record<SessionAttention, string> = {
  due: 'الموعد المتوقع ينتهي خلال ١٥ دقيقة. راجع العميل.',
  overdue: 'تجاوزت الجلسة الموعد المتوقع. راجعها وأغلقها إن كان العميل انتهى.',
  closing: 'هذه الجلسة بقيت بعد وقت الإغلاق. راجعها وأغلقها.',
  overtime: 'تجاوزت الجلسة الحد الأقصى للمدة. راجعها.',
}

const clock = (fromIso: string, until?: string | null) => {
  const end = until ? new Date(until).getTime() : Date.now()
  const total = Math.max(0, Math.floor((end - new Date(fromIso).getTime()) / 1000))
  const hours = String(Math.floor(total / 3600)).padStart(2, '0')
  const minutes = String(Math.floor((total % 3600) / 60)).padStart(2, '0')
  const seconds = String(total % 60).padStart(2, '0')
  return `${hours}:${minutes}:${seconds}`
}

export function SessionView({
  sessionId,
  onBack,
  onReceipt,
}: {
  sessionId: string
  onBack: () => void
  onReceipt: (id: string) => void
}) {
  const [detail, setDetail] = useState<SessionDetail | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const loader = useActionLoader()
  const [, setTick] = useState(0)
  const [productId, setProductId] = useState('')
  const [qty, setQty] = useState('1')
  const [custom, setCustom] = useState({ name: '', qty: '1', price: '' })
  const [paying, setPaying] = useState(false)
  const [closing, setClosing] = useState(false)
  const [deviceToAdd, setDeviceToAdd] = useState('')
  const [tableToMove, setTableToMove] = useState('')
  const [editingCustomer, setEditingCustomer] = useState(false)
  const [nameDraft, setNameDraft] = useState('')
  const [cardDraft, setCardDraft] = useState('')
  const askOwner = useOwnerApproval()

  const load = useCallback(async () => {
    const result = await api<SessionDetail>(`/api/sessions/${sessionId}`)
    setDetail(result)
    setError('')
    setProductId((current) => current || result.menu[0]?.id || '')
  }, [sessionId])

  useEffect(() => {
    load().catch((e) => setError(errorText(e)))
    let ticks = 0
    const timer = setInterval(() => {
      ticks += 1
      setTick((value) => value + 1)
      // Refresh the server-computed attention while the screen stays open.
      if (ticks % 30 === 0) load().catch((e) => setError(errorText(e)))
    }, 1000)
    return () => clearInterval(timer)
  }, [load])

  async function addMenu(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api(`/api/sessions/${sessionId}/items`, {
        method: 'POST',
        body: JSON.stringify({ productId, qty: Number(qty) }),
      })
      setQty('1')
      await load()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  async function addCustom(event: React.FormEvent) {
    event.preventDefault()
    if (!detail) return
    setBusy(true)
    setError('')
    try {
      const unit = toMinor(custom.price, detail.currency.decimals)
      if (unit < 0) throw new Error('أدخل سعرًا صالحًا.')
      await api(`/api/sessions/${sessionId}/items`, {
        method: 'POST',
        body: JSON.stringify({ name: custom.name, qty: Number(custom.qty), unitPriceMinor: unit }),
      })
      setCustom({ name: '', qty: '1', price: '' })
      await load()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  async function addDevice(event: React.FormEvent) {
    event.preventDefault()
    if (!deviceToAdd) return
    setBusy(true)
    setError('')
    try {
      await api(`/api/sessions/${sessionId}/devices`, {
        method: 'POST',
        body: JSON.stringify({ deviceId: deviceToAdd }),
      })
      setDeviceToAdd('')
      await load()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  // Extra time changes the planned end, not the price: the bill still follows
  // the clock, and the attention banner clears until the new end.
  async function extendTime(minutes: number) {
    setBusy(true)
    setError('')
    try {
      await loader.run('جارٍ إضافة وقت…', async () => {
        await api(`/api/sessions/${sessionId}/extend`, {
          method: 'POST',
          body: JSON.stringify({ minutes }),
        })
        await load()
      }, { note: `نمدد الموعد المتوقع ${spanText(minutes)}.` })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  async function moveTable(event: React.FormEvent) {
    event.preventDefault()
    if (!tableToMove) return
    if (!confirm('نقل الجلسة إلى طاولة أخرى؟ يبقى سعر الوقت المسجّل كما هو.')) return
    setBusy(true)
    setError('')
    try {
      await api(`/api/sessions/${sessionId}/table`, {
        method: 'PATCH',
        body: JSON.stringify({ tableId: tableToMove }),
      })
      setTableToMove('')
      await load()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  // A name typed at the door can be wrong, and the card it found rides the
  // visit until close. Both are corrected here, while the session is open.
  async function saveCustomer(event: React.FormEvent) {
    event.preventDefault()
    if (!detail) return
    setBusy(true)
    setError('')
    try {
      const typedCard = cardDraft.trim().toUpperCase()
      const currentCard = (detail.loyaltyCard?.cardCode ?? '').toUpperCase()
      await loader.run('جارٍ حفظ بيانات العميل…', async () => {
        await api(`/api/sessions/${sessionId}/customer`, {
          method: 'PATCH',
          body: JSON.stringify({
            customerName: nameDraft,
            // An untouched card field leaves the card alone, so a corrected name
            // can drop the card that carried the old one. Changing the field (or
            // clearing it) says what the visit should carry from now on.
            ...(typedCard === currentCard ? {} : { loyaltyCode: typedCard }),
          }),
        })
        setEditingCustomer(false)
        await load()
      }, { note: 'نحفظ اسم العميل وبطاقته.' })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  async function detachCard() {
    if (!detail) return
    const code = detail.loyaltyCard?.cardCode ?? ''
    if (!confirm(`فصل بطاقة ${code} عن هذه الجلسة؟ لن تُحتسب نقاطها عند الإغلاق.`)) return
    setBusy(true)
    setError('')
    try {
      await loader.run('جارٍ فصل البطاقة…', async () => {
        await api(`/api/sessions/${sessionId}/customer`, {
          method: 'PATCH',
          body: JSON.stringify({ customerName: detail.session.customerName, detachCard: true }),
        })
        setEditingCustomer(false)
        await load()
      }, { note: `نفصل البطاقة ${code} عن الجلسة.` })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  // A session opened on the wrong device, table or name never happened, so it is
  // cancelled rather than billed: nothing to pay, no points, devices freed. A
  // payment already taken is recorded as a refund, so the desk hands it back.
  // Every staff member may cancel, paid or not, with no owner password.
  async function cancelSession() {
    const paid = detail?.totals.paidMinor ?? 0
    const paidText = detail ? money(paid, detail.currency.symbol, detail.currency.decimals) : ''
    const question =
      paid > 0
        ? `هذه الجلسة فيها دفعة ${paidText}. عند الإلغاء تُسجَّل إعادة المبلغ للعميل ويجب تسليمه له. متابعة؟`
        : 'إلغاء الجلسة بلا محاسبة؟ تعود الأجهزة متاحة ولا تُحتسب نقاط.'
    if (!confirm(question)) return
    const reason = prompt('سبب الإلغاء (اختياري):') || ''
    setBusy(true)
    setError('')
    try {
      await loader.run('جارٍ إلغاء الجلسة…', async () => {
        await api(`/api/sessions/${sessionId}/cancel`, {
          method: 'POST',
          body: JSON.stringify({ reason }),
        })
        onBack()
      }, { note: 'تعود الأجهزة متاحة ولا تُحتسب نقاط.' })
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  async function voidItem(id: string, name: string) {
    if (!confirm(`إلغاء الصنف «${name}»؟`)) return
    const reason = prompt('سبب الإلغاء (اختياري):') || ''
    setBusy(true)
    setError('')
    try {
      await loader.run('جارٍ إلغاء الصنف…', async () => {
        await withOwnerApproval(askOwner, (approvalSecret) =>
          api(`/api/order-items/${id}/void`, {
            method: 'POST',
            body: JSON.stringify({ reason, approvalSecret }),
          }),
        )
        await load()
      }, { note: `نلغي «${name}» من الفاتورة.` })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  if (error && !detail) return <p role="alert" className="error">{error}</p>
  if (!detail) return <p className="muted">جارٍ تحميل الجلسة…</p>
  const { session, totals, currency } = detail
  const active = detail.items.filter((item) => item.status === 'active')
  const isOpen = session.status === 'open'
  const refundDue = !isOpen && totals.balanceMinor < 0
  // No refund before close: an overpayment on an open session is prepaid credit.
  const creditMinor = isOpen ? Math.max(0, totals.creditMinor) : 0
  const fmt = (minor: number) => money(minor, currency.symbol, currency.decimals)
  // The booked slot beside the running clock: its length, its end, and what is left.
  const slot = bookedLeft(session, Date.now())
  const late = !!slot && slot.left < 0

  return (
    <div className="stack-lg">
      <section className={isOpen ? 'session-head' : 'session-head closed'}>
        <div>
          <button className="quiet tiny-btn" onClick={onBack}>→ الصالة</button>
          <p className="eyebrow" style={{ marginTop: 12 }}>
            {isOpen ? 'جلسة جارية' : session.status === 'void' ? 'جلسة ملغاة' : 'جلسة مغلقة'}
          </p>
          <h2>{session.tableName}</h2>
          <p className="muted tiny">
            {session.customerName && <>العميل {session.customerName} · </>}
            بدأت {formatDateTime(session.startedAt)} · {session.openedBy}
            {session.plannedEndAt && ` · الموعد ${formatDateTime(session.plannedEndAt)}`}
            {session.endedAt && ` · أغلقت ${formatDateTime(session.endedAt)}`}
          </p>
        </div>
        <div className="session-clock">
          <span className="clock-line">
            <span className="clock" dir="ltr">{clock(session.startedAt, session.endedAt)}</span>
            {isOpen && slot && (
              <span className="clock-chips">
                <span className="clock-chip">محجوز <b>{spanText(slot.booked)}</b></span>
                <span className={late ? 'clock-chip late' : 'clock-chip left'}>
                  {late ? 'تجاوز' : 'الباقي'} <b>{spanText(Math.abs(slot.left))}</b>
                </span>
              </span>
            )}
          </span>
          <span className="muted tiny">
            {isOpen ? 'الوقت المنقضي' : 'مدة الجلسة'}
            {isOpen && session.plannedEndAt && ` · ينتهي ${formatTime(session.plannedEndAt)}`}
          </span>
          {session.billedMinutes != null && (
            <span className="muted tiny">{session.billedMinutes} دقيقة محاسبة</span>
          )}
        </div>
        <div className="session-total">
          <span className="muted tiny">إجمالي الجلسة</span>
          <strong dir="ltr">{fmt(totals.totalMinor)}</strong>
          <span className="muted tiny">الأصناف {fmt(totals.itemsMinor)}</span>
          {isOpen ? (
            <div className="head-actions">
              <button className="primary tiny-btn" onClick={() => setClosing(true)}>إغلاق الجلسة</button>
              <button
                className="quiet tiny-btn danger"
                onClick={() => void cancelSession()}
                disabled={busy}
              >
                إلغاء الجلسة
              </button>
            </div>
          ) : (
            detail.receiptId && (
              <button className="quiet tiny-btn" onClick={() => onReceipt(detail.receiptId!)}>
                عرض الفاتورة
              </button>
            )
          )}
        </div>
      </section>

      {error && <p role="alert" className="error">{error}</p>}

      {isOpen && session.attention && (
        <p className={`attention-banner ${session.attention}`} role="alert">
          <strong>تنبيه:</strong> {ATTENTION_AR[session.attention]}
        </p>
      )}

      {isOpen && session.booking && !session.booking.isPaid && (
        <p className="attention-banner overdue" role="alert">
          <strong>تنبيه:</strong> الحجز {session.booking.code} غير مدفوع بعد. حصّل المبلغ عند الإغلاق.
        </p>
      )}

      <div className="session-grid">
        <section className="card">
          <div className="section-head">
            <h3>الأصناف</h3>
            <span className="pill">{active.length} صنف</span>
          </div>

          {isOpen && (
            <form className="add-item" onSubmit={addMenu}>
              {detail.menu.length ? (
                <>
                  <select
                    className="select"
                    value={productId}
                    onChange={(e) => setProductId(e.target.value)}
                    aria-label="الصنف"
                  >
                    {detail.menu.map((product) => (
                      <option key={product.id} value={product.id}>
                        {rtlJoin([product.name, fmt(product.priceMinor)], ' — ')}
                      </option>
                    ))}
                  </select>
                  <input
                    className="input qty"
                    type="number"
                    min={1}
                    max={99}
                    value={qty}
                    aria-label="الكمية"
                    onChange={(e) => setQty(e.target.value)}
                  />
                  <button className="primary" disabled={busy || !productId}>إضافة</button>
                </>
              ) : (
                <p className="muted tiny">
                  لا أصناف في القائمة بعد. استخدم «صنف مخصص» بالأسفل، أو أضف أصناف القائمة لاحقًا.
                </p>
              )}
            </form>
          )}

          {isOpen && detail.canAddCustom && (
            <form className="custom-item" onSubmit={addCustom}>
              <span className="tag">صنف مخصص</span>
              <input
                className="input"
                placeholder="اسم الصنف"
                value={custom.name}
                onChange={(e) => setCustom({ ...custom, name: e.target.value })}
                required
              />
              <input
                className="input qty"
                type="number"
                min={1}
                max={99}
                value={custom.qty}
                aria-label="الكمية"
                onChange={(e) => setCustom({ ...custom, qty: e.target.value })}
              />
              <input
                className="input price"
                type="number"
                min={0}
                step={currency.decimals ? '0.01' : '1'}
                placeholder="السعر"
                dir="ltr"
                value={custom.price}
                onChange={(e) => setCustom({ ...custom, price: e.target.value })}
                required
              />
              <button className="quiet" disabled={busy}>إضافة</button>
            </form>
          )}

          <div className="table-wrap items-table">
            <table>
              <thead>
                <tr><th>#</th><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th><th /></tr>
              </thead>
              <tbody>
                {detail.items.length ? (
                  detail.items.map((item) => (
                    <tr key={item.id} className={item.status === 'void' ? 'void-row' : ''}>
                      <td className="muted tiny">{item.seq}</td>
                      <td>
                        <strong>{item.name}</strong>
                        {item.category && <small className="cell-muted"> · {item.category}</small>}
                        {item.status === 'void' && (
                          <small className="void-tag">ملغى{item.voidReason ? ` — ${item.voidReason}` : ''}</small>
                        )}
                      </td>
                      <td>{item.qty}</td>
                      <td dir="ltr">{fmt(item.unitPriceMinor)}</td>
                      <td dir="ltr">{fmt(item.lineTotalMinor)}</td>
                      <td>
                        {isOpen && item.status === 'active' && detail.canVoid && (
                          <button
                            className="quiet tiny-btn danger"
                            disabled={busy}
                            onClick={() => void voidItem(item.id, item.name)}
                          >
                            إلغاء
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr><td colSpan={6} className="muted tiny">لم تُضف أصناف بعد.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="totals">
            <div><span>الوقت</span><strong dir="ltr">{fmt(totals.timeMinor)}</strong></div>
            <div><span>الأصناف</span><strong dir="ltr">{fmt(totals.itemsMinor)}</strong></div>
            <div>
              <span>{detail.coupon ? `الخصم · ${detail.coupon.code}` : 'الخصم'}</span>
              <strong dir="ltr">{fmt(totals.discountMinor)}</strong>
            </div>
            <div><span>الضريبة</span><strong dir="ltr">{fmt(totals.taxMinor)}</strong></div>
            <div className="grand"><span>الإجمالي</span><strong dir="ltr">{fmt(totals.totalMinor)}</strong></div>
            {creditMinor > 0 && (
              <div className="credit">
                <span>رصيد مدفوع مقدمًا</span>
                <strong dir="ltr">{fmt(creditMinor)}</strong>
              </div>
            )}
            <div className={refundDue ? 'refund' : ''}>
              <span>{refundDue ? 'مبلغ للاسترداد' : 'المتبقي على العميل'}</span>
              <strong dir="ltr">{fmt(Math.abs(totals.balanceMinor))}</strong>
            </div>
          </div>
          {isOpen && <p className="muted tiny">وقت اللعب يُحتسب عند الإغلاق حسب المنطقة الزمنية والإعدادات.</p>}
        </section>

        <aside className="stack">
          {/* The name and the card decide which customer is stamped at close,
              so both stay editable until then. */}
          {isOpen && (
            <section className="card">
              <div className="section-head">
                <h3>العميل والبطاقة</h3>
                {detail.loyaltyCard ? (
                  <span className="pill on" dir="ltr">{detail.loyaltyCard.cardCode}</span>
                ) : (
                  <span className="pill">بلا بطاقة</span>
                )}
              </div>
              {editingCustomer ? (
                <form className="customer-edit" onSubmit={saveCustomer}>
                  <label>
                    اسم العميل
                    <input
                      className="input"
                      maxLength={80}
                      placeholder="اسم العميل"
                      value={nameDraft}
                      onChange={(e) => setNameDraft(e.target.value)}
                    />
                  </label>
                  <CustomerCardField
                    value={cardDraft}
                    onChange={setCardDraft}
                    label="بطاقة الولاء"
                    hint="اختر صاحب البطاقة أو اكتب رمزها. فصل البطاقة متاح للمشرف أو المالك."
                  />
                  <div className="head-actions">
                    <button className="primary tiny-btn" disabled={busy}>حفظ</button>
                    <button
                      type="button"
                      className="quiet tiny-btn"
                      onClick={() => setEditingCustomer(false)}
                    >
                      إلغاء
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <div className="pay-summary">
                    <div>
                      <span>الاسم</span>
                      <strong>{session.customerName || '—'}</strong>
                    </div>
                    <div>
                      <span>البطاقة</span>
                      <strong dir="ltr">{detail.loyaltyCard?.cardCode ?? '—'}</strong>
                    </div>
                    {detail.loyaltyCard && (
                      <div>
                        <span>صاحب البطاقة</span>
                        <span>{detail.loyaltyCard.customerName}</span>
                      </div>
                    )}
                  </div>
                  <div className="head-actions">
                    <button
                      className="quiet tiny-btn"
                      onClick={() => {
                        setNameDraft(session.customerName)
                        setCardDraft(detail.loyaltyCard?.cardCode ?? '')
                        setEditingCustomer(true)
                      }}
                    >
                      تعديل الاسم أو البطاقة
                    </button>
                    {detail.loyaltyCard && detail.canManage && (
                      <button
                        className="quiet tiny-btn danger"
                        disabled={busy}
                        onClick={() => void detachCard()}
                      >
                        فصل البطاقة
                      </button>
                    )}
                  </div>
                  <p className="muted tiny">
                    لا تُحتسب نقاط البطاقة إلا عند إغلاق الجلسة، فالتصحيح هنا يمنع إضافة نقاط لعميل آخر.
                  </p>
                </>
              )}
            </section>
          )}
          <section className="card">
            <div className="section-head">
              <h3>المدفوعات</h3>
              <span className={refundDue ? 'pill' : 'pill on'}>
                {refundDue ? 'استرداد' : creditMinor > 0 ? 'رصيد مقدمًا' : 'مدفوع'}
              </span>
            </div>
            <div className="pay-summary">
              <div><span>الإجمالي</span><strong dir="ltr">{fmt(totals.totalMinor)}</strong></div>
              <div><span>المدفوع</span><strong dir="ltr">{fmt(totals.paidMinor)}</strong></div>
              {creditMinor > 0 ? (
                <div className="credit">
                  <span>رصيد مقدمًا</span>
                  <strong dir="ltr">{fmt(creditMinor)}</strong>
                </div>
              ) : (
                <div className={refundDue ? 'refund' : ''}>
                  <span>{refundDue ? 'للاسترداد' : 'المتبقي'}</span>
                  <strong dir="ltr">{fmt(Math.abs(totals.balanceMinor))}</strong>
                </div>
              )}
            </div>
            {creditMinor > 0 && (
              <p className="muted tiny">
                الرصيد المقدم يُسوّى عند الإغلاق بعد احتساب وقت اللعب، ولا يُرد قبل ذلك.
              </p>
            )}
            {detail.payments.length ? (
              <ul className="pay-list">
                {detail.payments.map((payment) => (
                  <li key={payment.id}>
                    <span>
                      <strong>{METHOD_AR[payment.method] || payment.method}</strong>
                      <small>{payment.kind === 'refund' ? 'استرداد' : payment.kind === 'settle' ? 'تسوية' : 'دفعة'}</small>
                    </span>
                    <span dir="ltr" className={payment.direction < 0 ? 'refund-amount' : ''}>
                      {payment.direction < 0 ? '−' : ''}{fmt(payment.amountMinor)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted tiny">لا دفعات بعد.</p>
            )}
            {isOpen && detail.canPay && (
              <button className="quiet full" onClick={() => setPaying(true)}>تسجيل دفعة</button>
            )}
          </section>

          <section className="card">
            <div className="section-head">
              <h3>الأجهزة</h3>
              <span className="pill">{detail.devices.length}</span>
            </div>
            {isOpen && (
              <div className="extend-time">
                <button
                  className="quiet tiny-btn"
                  disabled={busy}
                  onClick={() => void extendTime(30)}
                >
                  + ٣٠ دقيقة
                </button>
                <button
                  className="quiet tiny-btn"
                  disabled={busy}
                  onClick={() => void extendTime(60)}
                >
                  + ساعة
                </button>
                <button
                  className="quiet tiny-btn"
                  disabled={busy}
                  onClick={() => void extendTime(120)}
                >
                  + ساعتان
                </button>
              </div>
            )}
            {isOpen && (
              <p className="muted tiny" style={{ marginTop: 0 }}>
                إضافة الوقت تمدد الموعد المتوقع فقط. الفاتورة تحتسب الوقت الفعلي عند الإغلاق.
              </p>
            )}
            {detail.devices.length ? (
              <div className="devices">
                {detail.devices.map((device) => (
                  <span key={device.id} className="device">
                    <span className="device-dot" aria-hidden="true" />
                    <span className="device-label">
                      <strong dir="ltr">{device.label}</strong>
                      <small>{device.typeCode}</small>
                    </span>
                    <span className="device-rate" dir="ltr">{fmt(device.hourlyRateMinor)}/h</span>
                  </span>
                ))}
              </div>
            ) : (
              <p className="muted tiny">
                {session.tableRateMinor > 0
                  ? 'لا أجهزة في الجلسة — تُحاسب وقت الطاولة والأصناف.'
                  : 'لا أجهزة في الجلسة — تُحاسب الأصناف فقط.'}
              </p>
            )}
            {isOpen && detail.availableDevices.length > 0 && (
              <form className="inline-form" style={{ marginTop: 10, marginBottom: 0 }} onSubmit={addDevice}>
                <select
                  className="select"
                  aria-label="جهاز لإضافته"
                  value={deviceToAdd}
                  onChange={(e) => setDeviceToAdd(e.target.value)}
                >
                  <option value="">أضف جهازًا للجلسة…</option>
                  {detail.availableDevices.map((device) => (
                    <option key={device.id} value={device.id}>
                      {rtlJoin([device.label, device.typeCode, `${fmt(device.hourlyRateMinor)}/h`])}
                    </option>
                  ))}
                </select>
                <button className="quiet tiny-btn" disabled={busy || !deviceToAdd}>إضافة</button>
              </form>
            )}
            {isOpen && session.tableId && detail.tables.length > 0 && (
              <form className="inline-form" style={{ marginTop: 8, marginBottom: 0 }} onSubmit={moveTable}>
                <select
                  className="select"
                  aria-label="نقل الجلسة إلى طاولة"
                  value={tableToMove}
                  onChange={(e) => setTableToMove(e.target.value)}
                >
                  <option value="">نقل الجلسة إلى طاولة…</option>
                  {detail.tables.map((table) => (
                    <option key={table.id} value={table.id}>{table.name}</option>
                  ))}
                </select>
                <button className="quiet tiny-btn" disabled={busy || !tableToMove}>نقل</button>
              </form>
            )}
            {isOpen && (
              <p className="muted tiny" style={{ marginTop: 8 }}>
                الجهاز المضاف يبدأ الاحتساب من لحظة إضافته، ونقل الطاولة يحافظ على سعر الوقت المسجّل.
              </p>
            )}
          </section>
        </aside>
      </div>

      {paying && (
        <PaymentDialog detail={detail} onClose={() => setPaying(false)} onPaid={load} />
      )}
      {closing && (
        <CloseDialog
          detail={detail}
          onClose={() => setClosing(false)}
          onClosed={(receiptId) => {
            setClosing(false)
            onReceipt(receiptId)
          }}
        />
      )}

      {loader.screen}
    </div>
  )
}
