import { useCallback, useEffect, useState } from 'react'
import type { CounterOrder, OrderBoard } from '../shared/types'
import { api, errorText, formatTime, METHOD_AR, money, rtlJoin, toMajor, toMinor, withOwnerApproval } from './lib'
import { useOwnerApproval } from './OwnerApproval'
import { emptySelection, LoyaltyRedeem, type LoyaltySelection } from './LoyaltyRedeem'
import { useActionLoader } from './ActionLoader'

const timeShort = (iso: string) => formatTime(iso)

type TenderRow = { amount: string; method: string; reference: string }

function SettleDialog({
  order,
  symbol,
  decimals,
  onClose,
  onSettled,
}: {
  order: CounterOrder
  symbol: string
  decimals: number
  onClose: () => void
  onSettled: (receiptId: string, board: OrderBoard) => void
}) {
  const [rows, setRows] = useState<TenderRow[]>(() =>
    order.totalMinor > 0
      ? [{ amount: toMajor(order.totalMinor, decimals), method: 'cash', reference: '' }]
      : [],
  )
  const [loyalty, setLoyalty] = useState<LoyaltySelection>(emptySelection)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const loader = useActionLoader()
  // The card reward is applied by the server after the coupon; the desk sees
  // the same discounted total so the rows add up to what will be collected.
  const discountedTotal = Math.max(0, order.totalMinor - loyalty.discountMinor)
  const sumMinor = rows.reduce(
    (total, row) => total + Math.max(0, toMinor(row.amount, decimals)),
    0,
  )
  const remainingMinor = discountedTotal - sumMinor

  useEffect(() => {
    setRows((current) =>
      current.length === 1
        ? [
            {
              ...current[0],
              amount: discountedTotal > 0 ? toMajor(discountedTotal, decimals) : '',
            },
          ]
        : current,
    )
  }, [discountedTotal, decimals])

  function update(index: number, patch: Partial<TenderRow>) {
    setRows((current) =>
      current.map((row, position) => (position === index ? { ...row, ...patch } : row)),
    )
  }

  function addRow() {
    if (rows.length >= 4) return
    setRows((current) => [
      ...current,
      {
        amount: remainingMinor > 0 ? toMajor(remainingMinor, decimals) : '',
        method: 'cash',
        reference: '',
      },
    ])
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const tenders = rows.map((row) => ({
        amountMinor: toMinor(row.amount, decimals),
        method: row.method,
        reference: row.reference,
      }))
      // A ticket fully covered by a card reward is settled without a tender row.
      const paying = discountedTotal > 0 && tenders.length > 0
      if (paying && tenders.some((tender) => tender.amountMinor <= 0))
        throw new Error('أدخل مبلغًا أكبر من صفر في كل سطر دفع.')
      if (paying && sumMinor !== discountedTotal)
        throw new Error('مجموع الدفعات يجب أن يساوي إجمالي الطلب.')
      const payload: Record<string, unknown> = paying ? { payments: tenders } : {}
      if (loyalty.cardCode) {
        payload.loyaltyCode = loyalty.cardCode
        // The card rides the ticket either way; this only says whether its
        // reward is spent here or kept for next time.
        payload.loyaltyReward = loyalty.rewardUsed === 1
      }
      await loader.run('جارٍ تحصيل الطلب…', async () => {
        const result = await api<{ receiptId: string; board: OrderBoard }>(
          `/api/orders/${order.id}/settle`,
          { method: 'POST', body: JSON.stringify(payload) },
        )
        onSettled(result.receiptId, result.board)
      }, { note: 'نسجّل الدفعات ونصدر الفاتورة.' })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="تحصيل الطلب">
      {loader.screen}
      <form className="modal" onSubmit={submit}>
        <div className="section-head">
          <div>
            <h3>تحصيل الطلب</h3>
            <p className="muted tiny">
              {timeShort(order.createdAt)} · {order.itemsCount} صنف
            </p>
          </div>
          <button type="button" className="quiet tiny-btn" onClick={onClose} disabled={busy}>
            إغلاق
          </button>
        </div>

        <div className="pay-summary">
          <div><span>الإجمالي</span><strong dir="ltr">{money(order.totalMinor, symbol, decimals)}</strong></div>
          {order.discountMinor > 0 && (
            <div><span>الخصم {order.coupon ? `· ${order.coupon.code}` : ''}</span>
              <strong dir="ltr">{money(order.discountMinor, symbol, decimals)}</strong></div>
          )}
          {loyalty.discountMinor > 0 && (
            <div>
              <span>مكافأة بطاقة الولاء · {loyalty.cardCode}</span>
              <strong dir="ltr">−{money(loyalty.discountMinor, symbol, decimals)}</strong>
            </div>
          )}
          {loyalty.discountMinor > 0 && (
            <div><span>المطلوب</span>
              <strong dir="ltr">{money(discountedTotal, symbol, decimals)}</strong></div>
          )}
        </div>

        <LoyaltyRedeem
          eligibleMinor={order.totalMinor}
          symbol={symbol}
          decimals={decimals}
          onSelection={setLoyalty}
        />

        {discountedTotal === 0 ? (
          <p className="muted tiny">إجمالي الطلب صفر — يُحصّل ويُطبع دون دفعة.</p>
        ) : (
          <div className="stack" style={{ marginTop: 12 }}>
            {rows.map((row, index) => (
              <div className="form-grid" key={index}>
                <label>
                  المبلغ
                  <input
                    dir="ltr"
                    type="number"
                    min={0}
                    step={decimals ? '0.01' : '1'}
                    value={row.amount}
                    onChange={(e) => update(index, { amount: e.target.value })}
                    required
                  />
                </label>
                <div className="field">
                  الطريقة
                  <select
                    className="select"
                    aria-label="الطريقة"
                    value={row.method}
                    onChange={(e) => update(index, { method: e.target.value })}
                    required
                  >
                    {Object.entries(METHOD_AR).map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                </div>
                <label className="wide">
                  المرجع (اختياري)
                  <input
                    className="ph-ar"
                    dir="ltr"
                    value={row.reference}
                    onChange={(e) => update(index, { reference: e.target.value })}
                    placeholder="رقم الحوالة أو البطاقة"
                  />
                </label>
                {rows.length > 1 && (
                  <button
                    type="button"
                    className="quiet tiny-btn danger"
                    onClick={() => setRows((current) => current.filter((_, position) => position !== index))}
                  >
                    حذف السطر
                  </button>
                )}
              </div>
            ))}
            <div className="head-actions">
              <button
                type="button"
                className="quiet tiny-btn"
                onClick={addRow}
                disabled={rows.length >= 4}
              >
                + طريقة دفع أخرى
              </button>
              <span className={remainingMinor === 0 ? 'pill on' : 'pill warn'} dir="ltr">
                المتبقي {money(remainingMinor, symbol, decimals)}
              </span>
            </div>
          </div>
        )}

        {error && <p role="alert" className="error" style={{ marginTop: 12 }}>{error}</p>}
        <div className="form-actions">
          <button type="button" className="quiet" onClick={onClose} disabled={busy}>إلغاء</button>
          <button
            className="primary"
            disabled={busy || (discountedTotal > 0 && (remainingMinor !== 0 || rows.length === 0))}
          >
            {busy ? 'جارٍ التحصيل…' : 'تحصيل وطباعة الفاتورة'}
          </button>
        </div>
      </form>
    </div>
  )
}

export function OrdersView({ onReceipt }: { onReceipt: (id: string) => void }) {
  const askOwner = useOwnerApproval()
  const [board, setBoard] = useState<OrderBoard | null>(null)
  const [selectedId, setSelectedId] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [productId, setProductId] = useState('')
  const [qty, setQty] = useState('1')
  const [custom, setCustom] = useState({ name: '', qty: '1', price: '' })
  const [couponCode, setCouponCode] = useState('')
  const [settling, setSettling] = useState<CounterOrder | null>(null)
  const loader = useActionLoader()

  const load = useCallback(async () => {
    const result = await api<OrderBoard>('/api/orders')
    setBoard(result)
    setProductId((current) => current || result.menu[0]?.id || '')
    return result
  }, [])

  useEffect(() => {
    load().catch((e) => setError(errorText(e)))
  }, [load])

  // One label per write, so the screen shows what is happening.
  function runTitle(label: string) {
    if (label === 'create') return 'جارٍ فتح الطلب…'
    if (label === 'coupon') return 'جارٍ تطبيق الكوبون…'
    if (label === 'coupon-remove') return 'جارٍ إزالة الكوبون…'
    if (label === 'void-order') return 'جارٍ إلغاء الطلب…'
    if (label.startsWith('void-')) return 'جارٍ إلغاء الصنف…'
    if (label.startsWith('add-')) return 'جارٍ إضافة الصنف…'
    return 'جارٍ حفظ الطلب…'
  }

  async function run(label: string, action: () => Promise<void>) {
    setBusy(label)
    setError('')
    try {
      await loader.run(runTitle(label), action)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy('')
    }
  }

  async function createOrder() {
    await run('create', async () => {
      const result = await api<{ id: string; board: OrderBoard }>('/api/orders', {
        method: 'POST',
        // Orders never hold a table: tables belong to the Floor screen.
        body: JSON.stringify({ kind: 'counter' }),
      })
      setBoard(result.board)
      setSelectedId(result.id)
    })
  }

  async function addItem(formEvent: React.FormEvent) {
    formEvent.preventDefault()
    if (!selected) return
    await run('item', async () => {
      const result = await api<{ board: OrderBoard }>(`/api/orders/${selected.id}/items`, {
        method: 'POST',
        body: JSON.stringify({ productId, qty: Number(qty) }),
      })
      setBoard(result.board)
      setQty('1')
    })
  }

  async function addCustom(formEvent: React.FormEvent) {
    formEvent.preventDefault()
    if (!selected || !board) return
    await run('custom', async () => {
      const unit = toMinor(custom.price, board.currency.decimals)
      if (unit < 0) throw new Error('أدخل سعرًا صحيحًا.')
      const result = await api<{ board: OrderBoard }>(`/api/orders/${selected.id}/items`, {
        method: 'POST',
        body: JSON.stringify({
          name: custom.name,
          qty: Number(custom.qty),
          unitPriceMinor: unit,
        }),
      })
      setBoard(result.board)
      setCustom({ name: '', qty: '1', price: '' })
    })
  }

  async function voidItem(order: CounterOrder, itemId: string, name: string) {
    if (!confirm(`إلغاء الصنف «${name}»؟`)) return
    const reason = prompt('سبب الإلغاء (اختياري):') || ''
    await run(`void-${itemId}`, async () => {
      const result = await withOwnerApproval(askOwner, (approvalSecret) =>
        api<{ board: OrderBoard }>(`/api/orders/${order.id}/items/${itemId}/void`, {
          method: 'POST',
          body: JSON.stringify({ reason, approvalSecret }),
        }),
      )
      setBoard(result.board)
    })
  }

  async function applyCoupon(formEvent: React.FormEvent) {
    formEvent.preventDefault()
    if (!selected) return
    await run('coupon', async () => {
      const result = await api<{ board: OrderBoard }>(`/api/orders/${selected.id}/coupon`, {
        method: 'POST',
        body: JSON.stringify({ code: couponCode }),
      })
      setBoard(result.board)
      setCouponCode('')
    })
  }

  async function removeCoupon(order: CounterOrder) {
    await run('coupon-remove', async () => {
      const result = await api<{ board: OrderBoard }>(
        `/api/orders/${order.id}/coupon/remove`,
        { method: 'POST' },
      )
      setBoard(result.board)
    })
  }

  async function voidOrder(order: CounterOrder) {
    const reason = prompt('سبب إلغاء الطلب؟')
    if (!reason || !reason.trim()) return
    if (!confirm('إلغاء الطلب بالكامل؟ لا يمكن التراجع.')) return
    await run('void-order', async () => {
      const result = await withOwnerApproval(askOwner, (approvalSecret) =>
        api<{ board: OrderBoard }>(`/api/orders/${order.id}/void`, {
          method: 'POST',
          body: JSON.stringify({ reason, approvalSecret }),
        }),
      )
      setBoard(result.board)
    })
  }

  if (error && !board) return <p role="alert" className="error">{error}</p>
  if (!board) return <p className="muted">جارٍ تحميل الطلبات…</p>

  const { currency } = board
  const fmt = (minor: number) => money(minor, currency.symbol, currency.decimals)
  const selected =
    board.orders.find((order) => order.id === selectedId) ?? board.orders[0] ?? null

  return (
    <div className="stack-lg">
      <section className="card orders-bar">
        <div className="orders-bar-info">
          <span className="pill on">{board.counts.open} طلب مفتوح</span>
          <span className="pill">{board.counts.settledToday} فاتورة اليوم</span>
          <span className="muted tiny">
            كل طلب يُفتح بدون طاولة. الطاولات تُدار من صفحة «الصالة».
          </span>
        </div>
        <button
          className="primary orders-new"
          onClick={() => void createOrder()}
          disabled={busy !== ''}
        >
          {busy === 'create' ? '…' : '+ فتح طلب'}
        </button>
      </section>

      {error && <p role="alert" className="error">{error}</p>}

      {board.orders.length === 0 ? (
        <section className="card empty">
          <h3>لا طلبات مفتوحة</h3>
          <p className="muted">افتح طلبًا جديدًا من الأعلى ليظهر هنا حتى التحصيل.</p>
        </section>
      ) : (
        <div className="order-grid">
          <section className="card">
            <div className="section-head">
              <h3>الطلبات المفتوحة</h3>
              <span className="pill">{board.orders.length}</span>
            </div>
            <div className="order-list">
              {board.orders.map((order) => (
                <button
                  key={order.id}
                  className={selected?.id === order.id ? 'order-pick active' : 'order-pick'}
                  onClick={() => setSelectedId(order.id)}
                >
                  <span className="order-pick-time" dir="ltr">{timeShort(order.createdAt)}</span>
                  <span className="order-pick-name">
                    {order.itemsCount} صنف · {order.createdBy}
                  </span>
                  <span className="order-pick-total" dir="ltr">{fmt(order.totalMinor)}</span>
                </button>
              ))}
            </div>
          </section>

          {selected && (
            <section className="card">
              <div className="section-head">
                <div>
                  <h3>طلب {timeShort(selected.createdAt)}</h3>
                  <p className="muted tiny">
                    {selected.itemsCount} صنف · فُتح بواسطة {selected.createdBy}
                  </p>
                </div>
                <span className="pill" dir="ltr">{fmt(selected.totalMinor)}</span>
              </div>

              <form className="add-item" onSubmit={addItem}>
                {board.menu.length ? (
                  <>
                    <select
                      className="select"
                      value={productId}
                      aria-label="الصنف"
                      onChange={(e) => setProductId(e.target.value)}
                    >
                      {/* One list in the owner's order, across every category. */}
                      {board.menu.map((item) => (
                        <option key={item.id} value={item.id}>
                          {rtlJoin([item.name, item.category, fmt(item.priceMinor)], ' — ')}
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
                    <button className="primary" disabled={busy !== '' || !productId}>
                      إضافة
                    </button>
                  </>
                ) : (
                  <p className="muted tiny">
                    لا أصناف متوفرة في المنيو. أضفها من «المنيو» أو استخدم صنفًا مخصصًا.
                  </p>
                )}
              </form>

              {board.canManage && (
                <details className="orders-fold">
                  <summary>صنف مخصص · لطلب خارج المنيو</summary>
                  <form className="custom-item" onSubmit={addCustom}>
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
                    dir="ltr"
                    placeholder="السعر"
                    value={custom.price}
                    onChange={(e) => setCustom({ ...custom, price: e.target.value })}
                    required
                  />
                  <button className="quiet" disabled={busy !== ''}>إضافة</button>
                  </form>
                </details>
              )}

              <div className="table-wrap items-table">
                <table>
                  <thead>
                    <tr><th className="items-seq">#</th><th>الصنف</th><th>الكمية</th><th className="items-unit">السعر</th><th>الإجمالي</th><th /></tr>
                  </thead>
                  <tbody>
                    {selected.items.length ? (
                      selected.items.map((item) => (
                        <tr key={item.id} className={item.status === 'void' ? 'void-row' : ''}>
                          <td className="muted tiny items-seq">{item.seq}</td>
                          <td>
                            <strong>{item.name}</strong>
                            {item.status === 'void' && (
                              <small className="void-tag">
                                ملغى{item.voidReason ? ` — ${item.voidReason}` : ''}
                              </small>
                            )}
                          </td>
                          <td>{item.qty}</td>
                          <td className="items-unit" dir="ltr">{fmt(item.unitPriceMinor)}</td>
                          <td dir="ltr">{fmt(item.lineTotalMinor)}</td>
                          <td>
                            {item.status === 'active' && board.canManage && (
                              <button
                                type="button"
                                className="quiet tiny-btn danger"
                                disabled={busy !== ''}
                                onClick={() => void voidItem(selected, item.id, item.name)}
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

              <form className="coupon-apply coupon-form" onSubmit={applyCoupon}>
                {selected.coupon ? (
                  <>
                    <span className="tag" dir="ltr">{selected.coupon.code}</span>
                    <span className="muted tiny">
                      خصم {fmt(selected.coupon.amountMinor)}
                    </span>
                    <button
                      type="button"
                      className="quiet tiny-btn danger"
                      disabled={busy !== ''}
                      onClick={() => void removeCoupon(selected)}
                    >
                      إزالة الكوبون
                    </button>
                  </>
                ) : (
                  <>
                    <input
                      className="input ph-ar"
                      dir="ltr"
                      placeholder="رمز الكوبون"
                      aria-label="رمز الكوبون"
                      value={couponCode}
                      onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                    />
                    <button className="quiet" disabled={busy !== '' || !couponCode.trim()}>
                      تطبيق كوبون
                    </button>
                  </>
                )}
              </form>

              <div className="totals">
                <div><span>المجموع</span><strong dir="ltr">{fmt(selected.subtotalMinor)}</strong></div>
                <div><span>الخصم</span><strong dir="ltr">{fmt(selected.discountMinor)}</strong></div>
                <div><span>الضريبة</span><strong dir="ltr">{fmt(selected.taxMinor)}</strong></div>
                <div className="grand"><span>الإجمالي</span><strong dir="ltr">{fmt(selected.totalMinor)}</strong></div>
              </div>

              <div className="order-actions">
                <button
                  className="primary"
                  disabled={busy !== '' || !selected.itemsCount}
                  onClick={() => setSettling(selected)}
                >
                  تحصيل الطلب
                </button>
                {board.canManage && (
                  <button
                    className="quiet danger"
                    disabled={busy !== ''}
                    onClick={() => void voidOrder(selected)}
                  >
                    إلغاء الطلب
                  </button>
                )}
              </div>
            </section>
          )}
        </div>
      )}

      <section className="card">
        <details className="orders-fold receipts-fold">
          <summary>فواتير الطلبات اليوم · {board.recent.length}</summary>
          <p className="muted tiny">آخر فواتير الطلبات لهذا اليوم.</p>
        {board.recent.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>الرقم</th><th>النوع</th><th>الوقت</th><th>الإجمالي</th><th>الموظف</th><th /></tr>
              </thead>
              <tbody>
                {board.recent.map((receipt) => (
                  <tr key={receipt.receiptId}>
                    <td dir="ltr">{receipt.number}</td>
                    <td>
                      {receipt.tableName ||
                        (receipt.kind === 'takeaway' ? 'سفري' : 'مباشر')}
                      {receipt.voidedAt && <span className="muted tiny"> · ملغاة</span>}
                    </td>
                    <td dir="ltr">{timeShort(receipt.issuedAt)}</td>
                    <td dir="ltr">{fmt(receipt.totalMinor)}</td>
                    <td>{receipt.issuedBy}</td>
                    <td>
                      <button
                        className="quiet tiny-btn"
                        onClick={() => onReceipt(receipt.receiptId)}
                      >
                        فتح
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted tiny">لا فواتير طلبات بعد اليوم.</p>
        )}
        </details>
      </section>

      {settling && (
        <SettleDialog
          order={settling}
          symbol={currency.symbol}
          decimals={currency.decimals}
          onClose={() => setSettling(null)}
          onSettled={(receiptId, next) => {
            setSettling(null)
            setBoard(next)
            setSelectedId('')
            onReceipt(receiptId)
          }}
        />
      )}

      {loader.screen}
    </div>
  )
}
