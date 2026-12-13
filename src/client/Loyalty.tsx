import { useCallback, useEffect, useState } from 'react'
import type { LoyaltyBoard, LoyaltyCustomerDetail } from '../shared/types'
import { StampRow } from './LoyaltyRedeem'
import {
  api,
  errorText,
  formatStamp,
  loyaltyProgressText,
  loyaltyRewardText,
    loyaltySessionStamp,
  loyaltyTriggerTitle,
  money,
  rtlJoin,

} from './lib'
import { useActionLoader } from './ActionLoader'

const KIND_AR: Record<string, string> = {
  stamp: 'نقاط زيارة',
  reward: 'اكتملت البطاقة',
  redeem: 'استُخدمت المكافأة',
  adjust: 'تعديل يدوي',
}

export function LoyaltyView({ canManage, isOwner }: { canManage: boolean; isOwner: boolean }) {
  const [board, setBoard] = useState<LoyaltyBoard | null>(null)
  const [query, setQuery] = useState('')
  const [detail, setDetail] = useState<LoyaltyCustomerDetail | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')
  const loader = useActionLoader()
  const [form, setForm] = useState({ name: '', phone: '' })
  const [adjust, setAdjust] = useState({ stamps: '', rewards: '', note: '' })

  const load = useCallback(async (search: string) => {
    const result = await api<LoyaltyBoard>(
      `/api/loyalty${search.trim() ? `?q=${encodeURIComponent(search.trim())}` : ''}`,
    )
    setBoard(result)
    return result
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => {
      load(query).catch((e) => setError(errorText(e)))
    }, 220)
    return () => clearTimeout(timer)
  }, [query, load])

  async function open(id: string) {
    setBusy(id)
    setError('')
    try {
      setDetail(await api<LoyaltyCustomerDetail>(`/api/loyalty/customers/${id}`))
      setAdjust({ stamps: '', rewards: '', note: '' })
      setNotice('')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy('')
    }
  }

  async function createCard(event: React.FormEvent) {
    event.preventDefault()
    setBusy('create')
    setError('')
    setNotice('')
    try {
      await loader.run('جارٍ إصدار البطاقة…', async () => {
        const created = await api<{ customer: { id: string } | null }>(
          '/api/loyalty/customers',
          {
            method: 'POST',
            body: JSON.stringify({ name: form.name, phone: form.phone }),
          },
        )
        setForm({ name: '', phone: '' })
        await load(query)
        // The list is sorted by points, so the new card is not the first one.
        if (created.customer) await open(created.customer.id)
      }, { note: `نصدر بطاقة باسم ${form.name}.` })
      setNotice('أُصدرت البطاقة. اربطها بحجز أو بجلسة العميل ليبدأ جمع النقاط.')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy('')
    }
  }

  async function adjustCard(event: React.FormEvent) {
    event.preventDefault()
    if (!detail) return
    setBusy('adjust')
    setError('')
    setNotice('')
    try {
      await loader.run('جارٍ تسجيل التعديل…', async () => {
        await api(`/api/loyalty/customers/${detail.customer.id}/adjust`, {
          method: 'POST',
          body: JSON.stringify({
            stamps: Number(adjust.stamps || 0),
            rewards: Number(adjust.rewards || 0),
            note: adjust.note,
          }),
        })
        setAdjust({ stamps: '', rewards: '', note: '' })
        await open(detail.customer.id)
        await load(query)
      }, { note: 'نضيف التعديل إلى كشف البطاقة.' })
      setNotice('سُجّل التعديل في كشف البطاقة.')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy('')
    }
  }

  async function toggleStatus() {
    if (!detail) return
    setBusy('status')
    setError('')
    try {
      await loader.run('جارٍ تحديث حالة البطاقة…', async () => {
        await api(`/api/loyalty/customers/${detail.customer.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: detail.customer.status === 'active' ? 'blocked' : 'active',
          }),
        })
        await open(detail.customer.id)
        await load(query)
      }, { note: detail.customer.name })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy('')
    }
  }

  // Erasing a card takes the person out of the programme for good: their
  // ledger and their unspent rewards go with it. Only the owner may do it, and
  // the audit page can put the card back for seven days.
  async function removeCard() {
    if (!detail) return
    const name = detail.customer.name
    const reason = prompt(`سبب حذف بطاقة ${name} نهائيًا؟`) || ''
    if (!reason.trim()) return
    if (
      !confirm(
        'ستُحذف البطاقة وكل حركات نقاطها ومكافآتها، وتُفصل عن حجوزاتها وجلساتها وفواتيرها. يبقى الحذف في سجل التدقيق ويمكن التراجع عنه سبعة أيام. متابعة؟',
      )
    )
      return
    setBusy('delete')
    setError('')
    setNotice('')
    try {
      await loader.run('جارٍ حذف البطاقة…', async () => {
        await api(`/api/loyalty/customers/${detail.customer.id}`, {
          method: 'DELETE',
          body: JSON.stringify({ reason }),
        })
        setDetail(null)
        await load(query)
      }, { note: `نزيل بطاقة ${name}.` })
      setNotice(`حُذفت بطاقة ${name}. يبقى الحذف في سجل التدقيق للتراجع عنه سبعة أيام.`)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy('')
    }
  }

  if (!board) return <p className="muted">جارٍ تحميل بطاقات الولاء…</p>

  const { program, currency } = board
  const rewardText = loyaltyRewardText(program, currency.symbol, currency.decimals)
  const detailProgram = detail?.program ?? program

  return (
    <div className="stack-lg">
      <section className="hero loyalty-hero">
        <div>
          <p className="eyebrow">Loyalty</p>
          <h2>بطاقات الولاء</h2>
          <p className="muted">
            نقاط لكل زيارة: الجلسة تمنح {program.pointsPerSession} نقاط ونقطة عن كل ساعة
            بعد الأولى، والحجز يحتسب نقاطه {loyaltyTriggerTitle(program.stampTrigger)}، وكل{' '}
            {program.stampGoal} نقطة تُكمل البطاقة فتمنح العميل خصمًا على فاتورة جلسة أو طلب.{' '}
            {loyaltySessionStamp}
          </p>
        </div>
        <div className="hero-badges">
          <span className={program.enabled ? 'pill on' : 'pill warn'}>
            {program.enabled ? 'البرنامج مفعّل' : 'البرنامج متوقف'}
          </span>
          <span className="pill">{board.counts.cards} بطاقة</span>
          <span className="pill">{board.counts.rewardsOutstanding} مكافأة جاهزة</span>
        </div>
      </section>

      {!program.enabled && (
        <section className="card">
          <h3>البرنامج متوقف</h3>
          <p className="muted">
            البطاقات والنقاط والمكافآت محفوظة، لكن لا نقاط جديدة ولا استبدال حتى يفعّل المالك
            البرنامج من الإعدادات ويضبط عدد النقاط وقيمة الخصم.
          </p>
        </section>
      )}

      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p className="notice">{notice}</p>}

      <section className="card">
        <div className="section-head">
          <div>
            <h3>البحث والإصدار</h3>
            <p className="muted tiny">ابحث بالاسم أو الهاتف أو رمز البطاقة.</p>
          </div>
          <span className="pill">
            {rtlJoin([`${program.stampGoal} نقطة`, rewardText], ' = ')}
          </span>
        </div>
        <label>
          بحث
          <input
            value={query}
            placeholder="اسم أو هاتف أو رمز البطاقة"
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </section>


      <div className="loyalty-grid">
        <section className="card">
          <div className="section-head">
            <h3>البطاقات</h3>
            <span className="pill">{board.customers.length}</span>
          </div>
          <p className="muted tiny">الأعلى نقاطًا أولًا.</p>
          {board.customers.length === 0 ? (
            <p className="muted tiny">
              {query.trim() ? 'لا بطاقة تطابق البحث.' : 'لا بطاقات بعد — أصدر أول بطاقة من النموذج.'}
            </p>
          ) : (
            <div className="loyalty-list">
              {board.customers.map((customer) => (
                <button
                  key={customer.id}
                  className={
                    detail?.customer.id === customer.id ? 'loyalty-pick active' : 'loyalty-pick'
                  }
                  onClick={() => void open(customer.id)}
                  disabled={busy === customer.id}
                >
                  <span>
                    <strong>{customer.name}</strong>
                    <small dir="ltr">{customer.cardCode}</small>
                  </span>
                  <span className="loyalty-points">
                    <strong dir="ltr">
                      {customer.stamps}/{program.stampGoal}
                    </strong>
                    <small>
                      {customer.rewards > 0
                        ? `${customer.rewards} مكافأة`
                        : `باقي ${Math.max(0, program.stampGoal - customer.stamps)} نقطة`}
                    </small>
                  </span>
                </button>
              ))}
            </div>
          )}

          {program.enabled && canManage && (
            <form className="loyalty-new" onSubmit={createCard}>
              <p className="eyebrow">بطاقة جديدة</p>
              <label>
                الاسم
                <input
                  value={form.name}
                  maxLength={60}
                  required
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                />
              </label>
              <label>
                الهاتف
                <input
                  className="ph-ar"
                  dir="ltr"
                  value={form.phone}
                  maxLength={24}
                  placeholder="الهاتف (اختياري)"
                  onChange={(event) => setForm({ ...form, phone: event.target.value })}
                />
              </label>
              <button className="primary" disabled={busy === 'create'}>
                {busy === 'create' ? 'جارٍ الإصدار…' : 'إصدار بطاقة'}
              </button>
            </form>
          )}
        </section>

        <section className="card">
          {!detail ? (
            <div className="empty">
              <h3>اختر بطاقة</h3>
              <p className="muted">تظهر هنا أختام البطاقة ومكافآتها وكشف حركاتها.</p>
            </div>
          ) : (
            <>
              <div className="section-head">
                <div>
                  <h3>{detail.customer.name}</h3>
                  <p className="muted tiny" dir="ltr">
                    {detail.customer.cardCode}
                    {detail.customer.phone ? ` · ${detail.customer.phone}` : ''}
                  </p>
                </div>
                <span className={detail.customer.status === 'active' ? 'pill on' : 'pill warn'}>
                  {detail.customer.status === 'active' ? 'نشطة' : 'موقوفة'}
                </span>
              </div>

              {detailProgram && (
                <div className="loyalty-stamp-line">
                  <span>
                    {detail.customer.stamps} من {detailProgram.stampGoal} نقطة
                  </span>
                  <span className={detail.customer.rewards > 0 ? 'pill on' : 'pill'}>
                    {detail.customer.rewards > 0
                      ? `${detail.customer.rewards} مكافأة جاهزة`
                      : 'لا مكافأة جاهزة'}
                  </span>
                </div>
              )}
              {detailProgram && (
                <StampRow
                  stamps={detail.customer.stamps}
                  goal={detailProgram.stampGoal}
                />
              )}

              {detailProgram && (
                <p className="loyalty-progress">
                  {loyaltyProgressText(
                    detail.customer.stamps,
                    detailProgram.stampGoal,
                    loyaltyRewardText(
                      detailProgram,
                      detail.currency.symbol,
                      detail.currency.decimals,
                    ),
                  )}
                </p>
              )}

              <div className="loyalty-stats">
                <div>
                  <span>المكافآت الجاهزة</span>
                  <strong dir="ltr">{detail.customer.rewards}</strong>
                  <small>تُستخدم في فاتورة واحدة</small>
                </div>
                <div>
                  <span>إجمالي النقاط</span>
                  <strong dir="ltr">{detail.customer.lifetimeStamps}</strong>
                  <small>منذ إصدار البطاقة</small>
                </div>
                <div>
                  <span>إجمالي إنفاقه</span>
                  <strong dir="ltr">
                    {money(
                      detail.customer.lifetimeSpendMinor,
                      detail.currency.symbol,
                      detail.currency.decimals,
                    )}
                  </strong>
                  <small>{detail.customer.lastVisitAt ? 'آخر زيارة' : 'لا زيارة بعد'}</small>
                </div>
              </div>

              {canManage && (
                <div className="head-actions">
                  <button
                    className="quiet tiny-btn"
                    type="button"
                    onClick={() => void toggleStatus()}
                    disabled={busy === 'status'}
                  >
                    {detail.customer.status === 'active' ? 'إيقاف البطاقة' : 'تفعيل البطاقة'}
                  </button>
                  {isOwner && (
                    <button
                      className="quiet tiny-btn danger"
                      type="button"
                      onClick={() => void removeCard()}
                      disabled={busy === 'delete'}
                    >
                      {busy === 'delete' ? 'جارٍ الحذف…' : 'حذف البطاقة نهائيًا'}
                    </button>
                  )}
                </div>
              )}

              {detail.canAdjust && (
                <form className="loyalty-adjust" onSubmit={adjustCard}>
                  <p className="eyebrow">تعديل يدوي موثّق</p>
                  <div className="form-grid">
                    <label>
                      النقاط (+ أو −)
                      <input
                        dir="ltr"
                        type="number"
                        step={1}
                        value={adjust.stamps}
                        placeholder="0"
                        onChange={(event) => setAdjust({ ...adjust, stamps: event.target.value })}
                      />
                    </label>
                    <label>
                      المكافآت (+ أو −)
                      <input
                        dir="ltr"
                        type="number"
                        step={1}
                        value={adjust.rewards}
                        placeholder="0"
                        onChange={(event) => setAdjust({ ...adjust, rewards: event.target.value })}
                      />
                    </label>
                    <label className="wide">
                      السبب
                      <input
                        value={adjust.note}
                        maxLength={160}
                        required
                        placeholder="مثال: تعويض عن حجز لم يُسجَّل"
                        onChange={(event) => setAdjust({ ...adjust, note: event.target.value })}
                      />
                    </label>
                  </div>
                  <div className="form-actions">
                    <button className="primary" disabled={busy === 'adjust'}>
                      {busy === 'adjust' ? 'جارٍ التسجيل…' : 'تسجيل التعديل'}
                    </button>
                  </div>
                </form>
              )}

              <div className="section-head" style={{ marginTop: 16 }}>
                <h4>كشف البطاقة</h4>
                <span className="pill">{detail.ledger.length}</span>
              </div>
              {detail.ledger.length === 0 ? (
                <p className="muted tiny">لا حركات بعد.</p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>التاريخ</th>
                        <th>الحركة</th>
                        <th>النقاط</th>
                        <th>المكافآت</th>
                        <th>القيمة</th>
                        <th>المرجع</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.ledger.map((entry) => (
                        <tr key={entry.id}>
                          <td className="cell-muted">{formatStamp(entry.createdAt)}</td>
                          <td>{KIND_AR[entry.kind] ?? entry.kind}</td>
                          <td dir="ltr">{entry.stampsAfter}</td>
                          <td dir="ltr">{entry.rewardsAfter}</td>
                          <td dir="ltr">
                            {entry.valueMinor > 0
                              ? money(
                                  entry.valueMinor,
                                  detail.currency.symbol,
                                  detail.currency.decimals,
                                )
                              : '—'}
                          </td>
                          <td className="cell-muted">
                            {entry.bookingCode ?? entry.receiptNumber ?? entry.note ?? '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {loader.screen}
    </div>
  )
}
