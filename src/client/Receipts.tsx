import { useCallback, useEffect, useState } from 'react'
import type { ReceiptListItem, ReceiptList } from '../shared/types'
import { api, errorText, formatStamp, money, toMinor } from './lib'
import { useActionLoader } from './ActionLoader'

type Filters = { date: string; number: string; table: string; amount: string }

const EMPTY: Filters = { date: '', number: '', table: '', amount: '' }

const when = (iso: string) => formatStamp(iso)

export function ReceiptsView({
  onOpen,
  isOwner = false,
}: {
  onOpen: (id: string) => void
  isOwner?: boolean
}) {
  const [data, setData] = useState<ReceiptList | null>(null)
  const [filters, setFilters] = useState<Filters>(EMPTY)
  const [decimals, setDecimals] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const loader = useActionLoader()
  // The query the list on screen was loaded with, so a delete reloads the same
  // view rather than jumping back to everything.
  const [applied, setApplied] = useState('')

  const load = useCallback(async (query: string) => {
    setBusy(true)
    setError('')
    try {
      const result = await api<ReceiptList>(`/api/receipts${query ? `?${query}` : ''}`)
      setData(result)
      setDecimals(result.currency.decimals)
      setApplied(query)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    void load('')
  }, [load])

  function submit(event: React.FormEvent) {
    event.preventDefault()
    const params = new URLSearchParams()
    if (filters.date) params.set('date', filters.date)
    if (filters.number.trim()) params.set('number', filters.number.trim())
    if (filters.table.trim()) params.set('table', filters.table.trim())
    if (filters.amount.trim()) {
      const minor = toMinor(filters.amount, decimals)
      if (minor < 0) {
        setError('أدخل مبلغًا صحيحًا للبحث.')
        return
      }
      params.set('amount', String(minor))
    }
    void load(params.toString())
  }

  function showToday() {
    const date = data?.today ?? ''
    setFilters({ ...filters, date })
    void load(`date=${date}`)
  }

  function clear() {
    setFilters(EMPTY)
    void load('')
  }

  // Erasing a visit is the owner's alone, and only the server can enforce that:
  // the button is merely hidden for everyone else.
  async function remove(receipt: ReceiptListItem) {
    const reason = prompt(`سبب حذف الفاتورة ${receipt.number} نهائيًا؟`) || ''
    if (!reason.trim()) return
    if (
      !confirm(
        'ستُحذف الفاتورة مع كل ما يتصل بها: الجلسة وأجهزتها، الطلبات وأصنافها، الدفعات، الكوبونات، وحركة نقاط الولاء. تبقى الحركة في سجل التدقيق ويمكن التراجع عنها سبعة أيام. متابعة؟',
      )
    )
      return
    setBusy(true)
    setError('')
    try {
      await loader.run('جارٍ حذف الفاتورة…', async () => {
        await api(`/api/receipts/${receipt.id}`, {
          method: 'DELETE',
          body: JSON.stringify({ reason }),
        })
        await load(applied)
      }, { note: `نزيل الفاتورة ${receipt.number} وما يتصل بها.` })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const symbol = data?.currency.symbol ?? 'ل.س'
  const rows = data?.receipts ?? []

  return (
    <div className="stack-lg">
      <section className="card">
        <div className="section-head">
          <div>
            <h3>الفواتير</h3>
            <p className="muted tiny">
              ابحث برقم الفاتورة أو التاريخ أو الطاولة أو المبلغ الإجمالي، ثم افتح الفاتورة
              لطباعتها. كل طباعة إضافية تُسجَّل باسم من طبعها. المالك وحده يستطيع حذف
              فاتورة، ويُحذف معها كل ما يتصل بها من جلسة وطلبات ودفعات ونقاط.
            </p>
          </div>
          <span className="pill">{rows.length} فاتورة</span>
        </div>

        <form className="inline-form" onSubmit={submit}>
          <input
            className="input"
            type="date"
            aria-label="التاريخ"
            value={filters.date}
            onChange={(e) => setFilters({ ...filters, date: e.target.value })}
          />
          <input
            className="input ph-ar"
            dir="ltr"
            placeholder="رقم الفاتورة"
            aria-label="رقم الفاتورة"
            value={filters.number}
            onChange={(e) => setFilters({ ...filters, number: e.target.value })}
          />
          <input
            className="input"
            placeholder="الطاولة"
            aria-label="الطاولة"
            value={filters.table}
            onChange={(e) => setFilters({ ...filters, table: e.target.value })}
          />
          <input
            className="input"
            type="number"
            min={0}
            step={decimals ? 0.01 : 1}
            dir="ltr"
            placeholder={`المبلغ (${symbol})`}
            aria-label="الإجمالي"
            value={filters.amount}
            onChange={(e) => setFilters({ ...filters, amount: e.target.value })}
          />
          <button className="primary" disabled={busy}>
            {busy ? '…' : 'بحث'}
          </button>
          <button type="button" className="quiet" onClick={showToday} disabled={busy || !data?.today}>
            اليوم
          </button>
          <button type="button" className="quiet" onClick={clear} disabled={busy}>
            مسح
          </button>
        </form>
        {error && <p role="alert" className="error tiny">{error}</p>}
      </section>

      <section className="card">
        {rows.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>الرقم</th>
                  <th>التاريخ</th>
                  <th>الطاولة</th>
                  <th>الإجمالي</th>
                  <th>المدفوع</th>
                  <th>الموظف</th>
                  <th>نسخ</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((receipt) => (
                  <tr key={receipt.id} className={receipt.voidedAt ? 'receipt-row-void' : ''}>
                    <td dir="ltr">{receipt.number}</td>
                    <td dir="ltr">{when(receipt.issuedAt)}</td>
                    <td>
                      {receipt.tableName ??
                        (receipt.kind === 'order'
                          ? receipt.orderKind === 'takeaway'
                            ? 'سفري'
                            : 'كاشير'
                          : '—')}
                    </td>
                    <td dir="ltr">{money(receipt.totalMinor, symbol, decimals)}</td>
                    <td dir="ltr">
                      {money(receipt.paidMinor, symbol, decimals)}
                      {receipt.refundMinor > 0 && (
                        <span className="muted tiny">
                          {' '}· استرداد {money(receipt.refundMinor, symbol, decimals)}
                        </span>
                      )}
                    </td>
                    <td>{receipt.issuedBy}</td>
                    <td dir="ltr">{receipt.reprintCount || '—'}</td>
                    <td>
                      {receipt.voidedAt ? (
                        <span className="pill warn">ملغاة</span>
                      ) : (
                        <button className="quiet tiny-btn" onClick={() => onOpen(receipt.id)}>
                          فتح
                        </button>
                      )}
                      {' '}
                      {isOwner && (
                        <button
                          className="quiet tiny-btn danger"
                          disabled={busy}
                          onClick={() => void remove(receipt)}
                        >
                          حذف
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty">
            <h3>لا فواتير مطابقة</h3>
            <p className="muted tiny">
              {busy ? 'جارٍ البحث…' : 'غيّر التاريخ أو الرقم أو امسح عوامل التصفية.'}
            </p>
          </div>
        )}
      </section>

      {loader.screen}
    </div>
  )
}
