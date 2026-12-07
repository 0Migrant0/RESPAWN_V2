import { useEffect, useState } from 'react'
import type { ReceiptPayload } from '../shared/types'
import { api, errorText, formatDateTime, METHOD_AR, money } from './lib'

export function ReceiptView({ receiptId, onBack }: { receiptId: string; onBack: () => void }) {
  const [payload, setPayload] = useState<ReceiptPayload | null>(null)
  const [number, setNumber] = useState('')
  const [issuedAt, setIssuedAt] = useState('')
  const [reprintCount, setReprintCount] = useState(0)
  const [voidedAt, setVoidedAt] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    api<{
      receipt: {
        number: string
        issuedAt: string
        reprintCount: number
        voidedAt: string | null
        payload: ReceiptPayload
      }
    }>(`/api/receipts/${receiptId}`)
      .then((result) => {
        if (!live) return
        setPayload(result.receipt.payload)
        setNumber(result.receipt.number)
        setIssuedAt(result.receipt.issuedAt)
        setReprintCount(result.receipt.reprintCount ?? 0)
        setVoidedAt(result.receipt.voidedAt ?? null)
      })
      .catch((e) => live && setError(errorText(e)))
    return () => {
      live = false
    }
  }, [receiptId])

  async function printCopy() {
    setBusy(true)
    setError('')
    try {
      const result = await api<{ reprintCount: number }>(
        `/api/receipts/${receiptId}/reprint`,
        { method: 'POST' },
      )
      setReprintCount(result.reprintCount)
      setNotice(`نسخة رقم ${result.reprintCount} — جارٍ فتح الطباعة.`)
      window.print()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  if (error) return <p role="alert" className="error">{error}</p>
  if (!payload) return <p className="muted">جارٍ تحميل الفاتورة…</p>

  const fmt = (minor: number) => money(minor, payload.symbol, payload.decimals)
  const refund = payload.balanceMinor < 0
  const date = formatDateTime(issuedAt || payload.issuedAt)

  return (
    <div className="stack-lg">
      <div className="no-print head-actions">
        <button className="quiet tiny-btn" onClick={onBack}>→ رجوع</button>
        <span className="pill">نسخ مطبوعة: {reprintCount}</span>
        {voidedAt ? (
          <span className="pill warn">فاتورة ملغاة</span>
        ) : (
          <button className="primary" onClick={() => void printCopy()} disabled={busy}>
            {busy ? '…' : reprintCount === 0 ? 'طباعة الفاتورة' : 'طباعة نسخة'}
          </button>
        )}
        {notice && <span className="muted tiny">{notice}</span>}
      </div>

      <article className="receipt-sheet">
        <header className="receipt-head">
          <div className="receipt-brand">
            <img src="/brand-logo.jpeg" alt="" />
            <div>
              <strong>{payload.cafeName}</strong>
              <small>PlayStation &amp; Cafe</small>
            </div>
          </div>
          <div className="receipt-meta">
            <strong>{payload.title || 'فاتورة جلسة'}</strong>
            <span dir="ltr">{number || payload.number}</span>
            <span>{date}</span>
          </div>
        </header>

        <div className="receipt-rows">
          <div><span>الطلبية</span><strong>{payload.tableName}</strong></div>
          <div><span>البدء</span><strong>{formatDateTime(payload.openedAt)}</strong></div>
          <div><span>الإغلاق</span><strong>{formatDateTime(payload.closedAt)}</strong></div>
          <div><span>الموظف</span><strong>{payload.openedBy}</strong></div>
        </div>

        {payload.devices.length > 0 && (
          <div className="table-wrap">
            <table className="receipt-table">
              <thead><tr><th>الجهاز</th><th>الدقائق</th><th>السعر/ساعة</th><th>المبلغ</th></tr></thead>
              <tbody>
                {payload.devices.map((device, index) => (
                  <tr key={`${device.label}-${index}`}>
                    <td>{device.label} <small>{device.typeCode}</small></td>
                    <td>{device.minutes}</td>
                    <td dir="ltr">{fmt(device.rateMinor)}</td>
                    <td dir="ltr">{fmt(device.amountMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {payload.tableTime && payload.tableTime.rateMinor > 0 && (
          <div className="table-wrap">
            <table className="receipt-table">
              <thead>
                <tr><th>الطاولة</th><th>الدقائق</th><th>السعر/ساعة</th><th>المبلغ</th></tr>
              </thead>
              <tbody>
                <tr>
                  <td>{payload.tableTime.label}</td>
                  <td>{payload.tableTime.minutes}</td>
                  <td dir="ltr">{fmt(payload.tableTime.rateMinor)}</td>
                  <td dir="ltr">{fmt(payload.tableTime.amountMinor)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {payload.items.length > 0 && (
          <div className="table-wrap">
            <table className="receipt-table">
              <thead><tr><th>#</th><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead>
              <tbody>
                {payload.items.map((item) => (
                  <tr key={item.seq}>
                    <td>{item.seq}</td>
                    <td>{item.name}</td>
                    <td>{item.qty}</td>
                    <td dir="ltr">{fmt(item.unitPriceMinor)}</td>
                    <td dir="ltr">{fmt(item.lineTotalMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="receipt-totals">
          <div><span>وقت اللعب</span><strong dir="ltr">{fmt(payload.totals.timeMinor)}</strong></div>
          <div><span>الأصناف</span><strong dir="ltr">{fmt(payload.totals.itemsMinor)}</strong></div>
          <div><span>الخصم</span><strong dir="ltr">{fmt(payload.totals.discountMinor)}</strong></div>
          {(payload.totals.loyaltyDiscountMinor ?? 0) > 0 && (
            <div>
              <span>مكافأة بطاقة الولاء{payload.loyalty ? ` · ${payload.loyalty.cardCode}` : ''}</span>
              <strong dir="ltr">−{fmt(payload.totals.loyaltyDiscountMinor ?? 0)}</strong>
            </div>
          )}
          <div><span>الضريبة</span><strong dir="ltr">{fmt(payload.totals.taxMinor)}</strong></div>
          <div className="grand"><span>الإجمالي</span><strong dir="ltr">{fmt(payload.totals.totalMinor)}</strong></div>
          <div><span>المدفوع</span><strong dir="ltr">{fmt(payload.paidMinor)}</strong></div>
          {(payload.refundMinor ?? 0) > 0 && (
            <div className="refund">
              <span>المسترد للعميل</span>
              <strong dir="ltr">{fmt(payload.refundMinor ?? 0)}</strong>
            </div>
          )}
          <div className={refund ? 'refund' : ''}>
            <span>{refund ? 'مبلغ للاسترداد' : 'المتبقي على العميل'}</span>
            <strong dir="ltr">{fmt(Math.abs(payload.balanceMinor))}</strong>
          </div>
        </div>

        {payload.payments.length > 0 && (
          <div className="receipt-payments">
            <h4>الدفعات</h4>
            {payload.payments.map((payment) => (
              <div key={payment.id}>
                <span>{METHOD_AR[payment.method] || payment.method} · {payment.takenBy}</span>
                <strong dir="ltr">
                  {payment.direction < 0 ? '−' : ''}{fmt(payment.amountMinor)}
                </strong>
              </div>
            ))}
          </div>
        )}

        {payload.loyalty && (
          <p className="receipt-note">
            بطاقة الولاء {payload.loyalty.cardCode} · {payload.loyalty.customerName} ·{' '}
            {payload.loyalty.rewardUsed ? 'استُخدمت مكافأة' : 'لم تُستخدم مكافأة'} · النقاط{' '}
            {payload.loyalty.stamps} من {payload.loyalty.goal}
            {payload.loyalty.pointsAwarded ? ` (+${payload.loyalty.pointsAwarded})` : ''} · المكافآت
            بعد الفاتورة{' '}
            {payload.loyalty.rewardsAfter}
          </p>
        )}

        {payload.ewalletAddress && (
          <p className="receipt-note" dir="auto">المحفظة: {payload.ewalletAddress}</p>
        )}
        <footer className="receipt-foot">
          <p>{payload.receiptFooter || 'شكرًا لزيارتكم — نراكم قريبًا.'}</p>
          <small>{payload.cafeName} · {payload.currency}</small>
        </footer>
      </article>
    </div>
  )
}
