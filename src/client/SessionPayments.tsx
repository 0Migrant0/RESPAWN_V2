import { useEffect, useState } from 'react'
import type { BillingQuote, SessionDetail } from '../shared/types'
import { api, errorText, money, toMinor, withOwnerApproval } from './lib'
import { useOwnerApproval } from './OwnerApproval'
import { emptySelection, LoyaltyRedeem, type LoyaltySelection } from './LoyaltyRedeem'

const METHODS: { value: string; label: string }[] = [
  { value: 'cash', label: 'نقدًا' },
  { value: 'ewallet', label: 'المحفظة الإلكترونية' },
  { value: 'card', label: 'بطاقة' },
  { value: 'transfer', label: 'حوالة' },
  { value: 'other', label: 'أخرى' },
]

function WalletBlock({ detail }: { detail: SessionDetail }) {
  if (!detail.wallet.address && !detail.wallet.hasQr)
    return (
      <p className="muted tiny">
        لم تُضف محفظة في الإعدادات بعد. أضف العنوان أو رمز QR من الإعدادات.
      </p>
    )
  return (
    <div className="wallet-block">
      {detail.wallet.hasQr && (
        <img className="qr-preview" src="/api/settings/ewallet-qr" alt="رمز QR للمحفظة" />
      )}
      <div>
        {detail.wallet.name && <strong>{detail.wallet.name}</strong>}
        {detail.wallet.address && <p dir="ltr">{detail.wallet.address}</p>}
        <small className="muted">اطلب من العميل مسح الرمز أو التحويل إلى العنوان.</small>
      </div>
    </div>
  )
}

export function PaymentDialog({
  detail,
  onClose,
  onPaid,
}: {
  detail: SessionDetail
  onClose: () => void
  onPaid: () => Promise<void>
}) {
  const remaining = Math.max(0, detail.totals.balanceMinor)
  const credit = Math.max(0, detail.totals.creditMinor)
  const [amount, setAmount] = useState(
    remaining ? (remaining / 10 ** detail.currency.decimals).toString() : '',
  )
  const [method, setMethod] = useState('cash')
  const [reference, setReference] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const amountMinor = toMinor(amount, detail.currency.decimals)
      if (amountMinor <= 0) throw new Error('أدخل مبلغًا أكبر من صفر.')
      await api(`/api/sessions/${detail.session.id}/payments`, {
        method: 'POST',
        body: JSON.stringify({ amountMinor, method, reference }),
      })
      await onPaid()
      onClose()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="تسجيل دفعة">
      <form className="modal" onSubmit={submit}>
        <div className="section-head">
          <div>
            <h3>تسجيل دفعة</h3>
            <p className="muted tiny">
              الإجمالي {money(detail.totals.totalMinor, detail.currency.symbol, detail.currency.decimals)} ·
              المتبقي {money(remaining, detail.currency.symbol, detail.currency.decimals)}
              {credit > 0 &&
                ` · رصيد مقدمًا ${money(credit, detail.currency.symbol, detail.currency.decimals)}`}
            </p>
          </div>
          <button type="button" className="quiet tiny-btn" onClick={onClose} disabled={busy}>إغلاق</button>
        </div>
        <div className="form-grid">
          <label>
            المبلغ
            <input
              dir="ltr"
              type="number"
              min={0}
              step={detail.currency.decimals ? '0.01' : '1'}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
              autoFocus
            />
          </label>
          <div className="field">
            طريقة الدفع
            <select
              className="select"
              aria-label="طريقة الدفع"
              value={method}
              onChange={(e) => setMethod(e.target.value)}
            >
              {METHODS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>
          <label className="wide">
            المرجع (اختياري)
            <input dir="ltr" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} />
          </label>
        </div>
        {method === 'ewallet' && <WalletBlock detail={detail} />}
        <p className="muted tiny">
          المبلغ الزائد عن إجمالي الأصناف يُحفظ كرصيد مقدمًا ولا يُرد قبل إغلاق الجلسة؛
          يُحسب الاسترداد في فاتورة الإغلاق بعد إضافة وقت اللعب.
        </p>
        {error && <p role="alert" className="error">{error}</p>}
        <div className="form-actions">
          <button type="button" className="quiet" onClick={onClose} disabled={busy}>إلغاء</button>
          <button className="primary" disabled={busy}>{busy ? 'جارٍ التسجيل…' : 'تسجيل الدفعة'}</button>
        </div>
      </form>
    </div>
  )
}

export function CloseDialog({
  detail,
  onClose,
  onClosed,
}: {
  detail: SessionDetail
  onClose: () => void
  onClosed: (receiptId: string) => void
}) {
  const askOwner = useOwnerApproval()
  const [mode, setMode] = useState<'elapsed' | 'manual'>('elapsed')
  const [minutes, setMinutes] = useState('60')
  const [quote, setQuote] = useState<BillingQuote | null>(null)
  const [quoteError, setQuoteError] = useState('')
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState('cash')
  const [reference, setReference] = useState('')
  const [loyalty, setLoyalty] = useState<LoyaltySelection>(emptySelection)
  // The coupon already on the visit, plus the field for typing a new one.
  const [coupon, setCoupon] = useState<{ code: string; amountMinor: number } | null>(
    detail.coupon ?? null,
  )
  const [couponCode, setCouponCode] = useState('')
  const [couponBusy, setCouponBusy] = useState(false)
  const [quoteNonce, setQuoteNonce] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const decimals = detail.currency.decimals
  const fmt = (minor: number) => money(minor, detail.currency.symbol, decimals)

  useEffect(() => {
    let live = true
    setQuoteError('')
    const body = mode === 'manual' ? { mode, minutes: Number(minutes) } : { mode }
    const timer = setTimeout(() => {
      api<{ quote: BillingQuote }>(`/api/sessions/${detail.session.id}/quote`, {
        method: 'POST',
        body: JSON.stringify(body),
      })
        .then((result) => live && setQuote(result.quote))
        .catch((e) => live && setQuoteError(errorText(e)))
    }, 250)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [mode, minutes, detail.session.id, quoteNonce])

  async function applyCoupon() {
    const code = couponCode.trim()
    if (!code) return
    setCouponBusy(true)
    setError('')
    try {
      const result = await api<{ coupon: { code: string; amountMinor: number } }>(
        `/api/sessions/${detail.session.id}/coupon`,
        { method: 'POST', body: JSON.stringify({ code }) },
      )
      setCoupon(result.coupon)
      setCouponCode('')
      // The discount is recomputed on the server, so ask for a fresh quote.
      setQuoteNonce((value) => value + 1)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setCouponBusy(false)
    }
  }

  async function removeCoupon() {
    setCouponBusy(true)
    setError('')
    try {
      await api(`/api/sessions/${detail.session.id}/coupon`, { method: 'DELETE' })
      setCoupon(null)
      setQuoteNonce((value) => value + 1)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setCouponBusy(false)
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const payload: Record<string, unknown> = { mode, method, reference }
      if (loyalty.cardCode) {
        payload.loyaltyCode = loyalty.cardCode
        // The card rides the ticket either way; this only says whether its
        // reward is spent here or kept for next time.
        payload.loyaltyReward = loyalty.rewardUsed === 1
      } else if (detail.loyaltyCard) {
        // The session carried a card and the cashier removed it here, so the
        // close must not stamp it either.
        payload.loyaltyDetach = true
      }
      if (mode === 'manual') payload.minutes = Number(minutes)
      // A refund is worked out on the server from what the customer overpaid;
      // collecting is capped at what is still due.
      if (!refund && amount.trim()) {
        const amountMinor = toMinor(amount, decimals)
        if (amountMinor <= 0) throw new Error('أدخل مبلغًا صالحًا أو اتركه فارغًا.')
        if (amountMinor > balance) throw new Error('المبلغ أكبر من المتبقي على العميل.')
        payload.amountMinor = amountMinor
      }
      const result = await withOwnerApproval(askOwner, (approvalSecret) =>
        api<{ receiptId: string }>(`/api/sessions/${detail.session.id}/close`, {
          method: 'POST',
          body: JSON.stringify(approvalSecret ? { ...payload, approvalSecret } : payload),
        }),
      )
      onClosed(result.receiptId)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  // The card reward is applied on the server after the coupon; the dialog
  // shows the same arithmetic so the amount typed matches what will be charged.
  const loyaltyDiscount = Math.min(loyalty.discountMinor, quote?.totalMinor ?? 0)
  const payableTotal = Math.max(0, (quote?.totalMinor ?? 0) - loyaltyDiscount)
  const balance = payableTotal - (quote?.paidMinor ?? 0)
  const refund = balance < 0
  const refundMinor = refund ? -balance : 0
  // Device-less sessions have nothing to time by hand: the server measures the
  // minutes from the session start to the close, so only that mode is offered.
  const deviceLess = detail.devices.length === 0

  // The quote is the body of this dialog, so wait for it before drawing the
  // form once; otherwise a bare form shows first and is replaced a moment later.
  if (!quote && !quoteError)
    return (
      <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="إغلاق الجلسة">
        <div className="modal wide">
          <div className="section-head">
            <div>
              <h3>إغلاق الجلسة — {detail.session.tableName}</h3>
              <p className="muted tiny">جارٍ حساب الاقتباس…</p>
            </div>
            <button type="button" className="quiet tiny-btn" onClick={onClose}>إغلاق</button>
          </div>
        </div>
      </div>
    )

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="إغلاق الجلسة">
      <form className="modal wide" onSubmit={submit}>
        <div className="section-head">
          <div>
            <h3>إغلاق الجلسة — {detail.session.tableName}</h3>
            <p className="muted tiny">وقت اللعب يُحسب على الخادم من وقت البدء حتى الآن.</p>
          </div>
          <button type="button" className="quiet tiny-btn" onClick={onClose} disabled={busy}>إغلاق</button>
        </div>

        <div className={deviceLess ? 'close-options single' : 'close-options'}>
          <label className={mode === 'elapsed' ? 'pick checked' : 'pick'}>
            <input type="radio" name="mode" checked={mode === 'elapsed'} onChange={() => setMode('elapsed')} />
            <span>
              <strong>الوقت المنقضي</strong>
              <small>
                {deviceLess
                  ? 'جلسة بدون أجهزة — يحسب الخادم المدة تلقائيًا من بدء الجلسة حتى الإغلاق.'
                  : 'احسب الوقت الفعلي لكل جهاز حتى هذه اللحظة.'}
              </small>
            </span>
          </label>
          {!deviceLess && (
            <label className={mode === 'manual' ? 'pick checked' : 'pick'}>
              <input type="radio" name="mode" checked={mode === 'manual'} onChange={() => setMode('manual')} />
              <span>
                <strong>إدخال الوقت</strong>
                <small>اكتب الدقائق الفعلية (١ إلى {detail.billing.maxMinutes}).</small>
              </span>
            </label>
          )}
        </div>

        {mode === 'manual' && !deviceLess && (
          <div className="form-grid">
            <label>
              الدقائق
              <input
                dir="ltr"
                type="number"
                min={1}
                max={detail.billing.maxMinutes}
                step={1}
                value={minutes}
                onChange={(e) => setMinutes(e.target.value)}
                required
              />
              <small>حتى {detail.billing.maxMinutes} دقيقة (يوم كامل).</small>
            </label>
          </div>
        )}

        {quoteError && <p role="alert" className="error">{quoteError}</p>}

        {quote && (
          <div className="quote">
            {quote.devices.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>الجهاز</th><th>الدقائق</th><th>السعر/ساعة</th><th>المبلغ</th></tr></thead>
                  <tbody>
                    {quote.devices.map((device) => (
                      <tr key={device.id}>
                        <td><strong dir="ltr">{device.label}</strong> <small className="cell-muted">{device.typeCode}</small></td>
                        <td>{device.minutes}</td>
                        <td dir="ltr">{fmt(device.rateMinor)}</td>
                        <td dir="ltr">{fmt(device.amountMinor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : quote.table ? (
              <p className="muted tiny">
                جلسة طاولة بدون أجهزة — المدة المحسوبة من بدء الجلسة حتى الإغلاق{' '}
                {quote.elapsedMinutes} دقيقة، وتُحاسب بسعر وقت الطاولة.
              </p>
            ) : (
              <p className="muted tiny">
                جلسة بدون أجهزة — المدة المحسوبة من بدء الجلسة حتى الإغلاق{' '}
                {quote.elapsedMinutes} دقيقة، ولا سعر وقت للطاولة فلا يُضاف مبلغ وقت.
              </p>
            )}
            {quote.table && (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr><th>الطاولة</th><th>الدقائق</th><th>السعر/ساعة</th><th>المبلغ</th></tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>{quote.table.label}</td>
                      <td>{quote.table.minutes}</td>
                      <td dir="ltr">{fmt(quote.table.rateMinor)}</td>
                      <td dir="ltr">{fmt(quote.table.amountMinor)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
            <div className="totals">
              <div><span>الوقت</span><strong dir="ltr">{fmt(quote.timeMinor)}</strong></div>
              <div><span>الأصناف</span><strong dir="ltr">{fmt(quote.itemsMinor)}</strong></div>
              <div>
                <span>{coupon ? `الخصم · ${coupon.code}` : 'الخصم'}</span>
                <strong dir="ltr">{fmt(quote.discountMinor)}</strong>
              </div>
              {loyaltyDiscount > 0 && (
                <div>
                  <span>مكافأة بطاقة الولاء · {loyalty.cardCode}</span>
                  <strong dir="ltr">−{fmt(loyaltyDiscount)}</strong>
                </div>
              )}
              <div className="grand"><span>الإجمالي</span><strong dir="ltr">{fmt(payableTotal)}</strong></div>
              <div><span>المدفوع</span><strong dir="ltr">{fmt(quote.paidMinor)}</strong></div>
              <div className={refund ? 'refund' : ''}>
                <span>{refund ? 'مبلغ للاسترداد' : 'المتبقي على العميل'}</span>
                <strong dir="ltr">{fmt(Math.abs(balance))}</strong>
              </div>
            </div>
          </div>
        )}

        {quote && (
          <div className="coupon-apply">
            <div className="section-head">
              <div>
                <h3>كوبون على الجلسة</h3>
                <p className="muted tiny">
                  كوبون «وقت الأجهزة» يخصم من وقت اللعب، وكوبون «الكل» يخصم من وقت اللعب
                  وأصناف الجلسة معًا.
                </p>
              </div>
            </div>
            {coupon ? (
              <div className="coupon-applied">
                <span className="coupon-code" dir="ltr">{coupon.code}</span>
                <span className="muted tiny">خصم {fmt(quote.discountMinor)}</span>
                <button
                  type="button"
                  className="quiet tiny-btn danger"
                  disabled={couponBusy}
                  onClick={() => void removeCoupon()}
                >
                  إزالة
                </button>
              </div>
            ) : (
              <div className="coupon-entry">
                <input
                  className="input"
                  dir="ltr"
                  placeholder="RESPAWN10"
                  maxLength={24}
                  value={couponCode}
                  aria-label="رمز الكوبون"
                  onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                />
                <button
                  type="button"
                  className="primary tiny-btn"
                  disabled={couponBusy || !couponCode.trim()}
                  onClick={() => void applyCoupon()}
                >
                  {couponBusy ? 'جارٍ التطبيق…' : 'تطبيق الكوبون'}
                </button>
              </div>
            )}
          </div>
        )}

        {detail.loyaltyCard && (
          <p className="muted tiny">
            بطاقة الجلسة <strong dir="ltr">{detail.loyaltyCard.cardCode}</strong> — {detail.loyaltyCard.customerName}.
            تُحتسب نقاطها مرة واحدة عند إغلاق الجلسة.
          </p>
        )}

        {quote && (
          <LoyaltyRedeem
            eligibleMinor={quote.totalMinor}
            symbol={detail.currency.symbol}
            decimals={decimals}
            initialCode={detail.loyaltyCard?.cardCode ?? ''}
            onSelection={setLoyalty}
          />
        )}

        <div className="close-payment">
          <div className="section-head">
            <h3>{refund ? 'استرداد عند الإغلاق' : 'تحصيل عند الإغلاق (اختياري)'}</h3>
            {!refund && (
              <button
                type="button"
                className="quiet tiny-btn"
                disabled={!balance}
                onClick={() => setAmount((balance / 10 ** decimals).toString())}
              >
                استخدام المتبقي
              </button>
            )}
          </div>
          {refund && quote && (
            <p className="muted tiny">
              دفع العميل {fmt(quote.paidMinor)} والإجمالي {fmt(payableTotal)}، فيُسترد الفارق{' '}
              <strong className="refund">{fmt(refundMinor)}</strong> تلقائيًا مع الإغلاق ويظهر في الفاتورة.
            </p>
          )}
          <div className="form-grid">
            {!refund && (
              <label>
                المبلغ
                <input
                  dir="ltr"
                  type="number"
                  min={0}
                  max={balance / 10 ** decimals}
                  step={decimals ? '0.01' : '1'}
                  value={amount}
                  placeholder="اتركه فارغًا للإغلاق دون دفعة"
                  onChange={(e) => setAmount(e.target.value)}
                />
                <small>حتى {fmt(balance)} — لا يمكن تحصيل أكثر من المتبقي.</small>
              </label>
            )}
            <div className="field">
              الطريقة
              <select
                className="select"
                aria-label="الطريقة"
                value={method}
                onChange={(e) => setMethod(e.target.value)}
              >
                {METHODS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>
            <label className="wide">
              المرجع (اختياري)
              <input dir="ltr" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} />
            </label>
          </div>
          {method === 'ewallet' && <WalletBlock detail={detail} />}
        </div>

        {error && <p role="alert" className="error">{error}</p>}
        <div className="form-actions">
          <button type="button" className="quiet" onClick={onClose} disabled={busy}>إلغاء</button>
          <button className="primary" disabled={busy || !quote}>
            {busy ? 'جارٍ الإغلاق…' : 'إغلاق وإصدار الفاتورة'}
          </button>
        </div>
      </form>
    </div>
  )
}
