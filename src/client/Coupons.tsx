import { useCallback, useEffect, useState } from 'react'
import type { Coupon, CouponCatalog, CouponScope, CouponStatus } from '../shared/types'
import { api, errorText, money, toMajor, toMinor } from './lib'
import { useActionLoader } from './ActionLoader'

const SCOPE_AR: Record<CouponScope, string> = {
  order: 'الطلب كاملًا',
  items: 'الأصناف',
  devices: 'وقت الأجهزة',
  all: 'الكل',
}

const STATUS_AR: Record<CouponStatus, string> = {
  active: 'سارٍ',
  inactive: 'موقوف',
  scheduled: 'لم يبدأ',
  expired: 'منتهٍ',
  used_up: 'استُنفد',
}

// Device-time coupons are redeemed on a play session, from its close screen.
const ACTIVE_SCOPES: CouponScope[] = ['order', 'items', 'devices', 'all']

type Body = Record<string, unknown>

/** Rebuild a request body from a stored coupon, so the same form edits it. */
function payloadOf(coupon: Coupon, overrides: Body = {}): Body {
  return {
    code: coupon.code,
    description: coupon.description ?? '',
    scope: coupon.scope,
    discountType: coupon.discountType,
    percent: coupon.percent,
    fixedMinor: coupon.fixedMinor,
    maxUses: coupon.maxUses,
    minSubtotalMinor: coupon.minSubtotalMinor,
    minQty: coupon.minQty,
    minDevices: coupon.minDevices,
    stackable: coupon.stackable,
    validFrom: coupon.validFrom,
    validTo: coupon.validTo,
    active: coupon.active,
    targets: coupon.targets.map((target) => ({ type: target.type, id: target.id })),
    ...overrides,
  }
}

function CouponForm({
  initial,
  catalog,
  onClose,
  onSaved,
}: {
  initial: Coupon | null
  catalog: CouponCatalog
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const { decimals } = catalog.currency
  const [form, setForm] = useState(() => ({
    code: initial?.code ?? '',
    description: initial?.description ?? '',
    scope: initial && ACTIVE_SCOPES.includes(initial.scope) ? initial.scope : 'order',
    discountType: initial?.discountType ?? ('percent' as 'percent' | 'fixed'),
    percent: initial?.percent != null ? String(initial.percent) : '10',
    fixed: initial?.fixedMinor != null ? toMajor(initial.fixedMinor, decimals) : '',
    maxUses: initial?.maxUses != null ? String(initial.maxUses) : '',
    minSubtotal: initial?.minSubtotalMinor ? toMajor(initial.minSubtotalMinor, decimals) : '',
    minQty: String(initial?.minQty ?? 0),
    minDevices: String(initial?.minDevices ?? 0),
    validFrom: initial?.validFrom ?? '',
    validTo: initial?.validTo ?? '',
    active: initial?.active ?? true,
  }))
  // Device-time targets are not editable here, so a legacy one is never re-sent.
  const [targets, setTargets] = useState<string[]>(
    (initial?.targets ?? [])
      .filter((target) => target.type === 'product' || target.type === 'category')
      .map((target) => `${target.type}|${target.id}`),
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const loader = useActionLoader()

  function toggleTarget(key: string) {
    setTargets((current) =>
      current.includes(key) ? current.filter((entry) => entry !== key) : [...current, key],
    )
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const percent = Number(form.percent)
      const fixedMinor = form.discountType === 'fixed' ? toMinor(form.fixed, decimals) : null
      const minSubtotalMinor = form.minSubtotal.trim()
        ? toMinor(form.minSubtotal, decimals)
        : 0
      if (minSubtotalMinor < 0) throw new Error('أدخل حدًا أدنى صحيحًا.')
      const body: Body = {
        code: form.code,
        description: form.description,
        scope: form.scope,
        discountType: form.discountType,
        percent: form.discountType === 'percent' ? percent : null,
        fixedMinor,
        maxUses: form.maxUses.trim() ? Number(form.maxUses) : null,
        minSubtotalMinor,
        minQty: Number(form.minQty || 0),
        minDevices: Number(form.minDevices || 0),
        stackable: false,
        validFrom: form.validFrom || null,
        validTo: form.validTo || null,
        active: form.active,
        targets: targets.map((key) => {
          const [type, id] = key.split('|')
          return { type, id }
        }),
      }
      await loader.run(
        initial ? 'جارٍ حفظ الكوبون…' : 'جارٍ إنشاء الكوبون…',
        async () => {
          if (initial)
            await api(`/api/coupons/${initial.id}`, {
              method: 'PATCH',
              body: JSON.stringify(body),
            })
          else await api('/api/coupons', { method: 'POST', body: JSON.stringify(body) })
          await onSaved()
        },
        { note: `الرمز ${form.code}.` },
      )
      onClose()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="كوبون">
      <form className="modal wide" onSubmit={submit}>
        <div className="section-head">
          <div>
            <h3>{initial ? `تعديل الكوبون ${initial.code}` : 'كوبون جديد'}</h3>
            <p className="muted tiny">
              حدّد نوع الخصم وما ينطبق عليه، ثم اترك الأصناف فارغة ليُطبَّق على الطلب كله.
            </p>
          </div>
          <button type="button" className="quiet tiny-btn" onClick={onClose} disabled={busy}>
            إغلاق
          </button>
        </div>

        <div className="form-grid">
          <label>
            الرمز
            <input
              dir="ltr"
              value={form.code}
              placeholder="RESPAWN10"
              maxLength={24}
              onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
              required
              autoFocus
            />
            <small>٣ إلى ٢٤ حرفًا أو رقمًا أو - _</small>
          </label>
          <label>
            الوصف
            <input
              value={form.description}
              maxLength={120}
              placeholder="عرض افتتاح، خصم موظفين…"
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </label>

          <div className="field">
            ينطبق على
            <select
              className="select"
              aria-label="ينطبق على"
              value={form.scope}
              onChange={(e) => setForm({ ...form, scope: e.target.value as CouponScope })}
            >
              {ACTIVE_SCOPES.map((scope) => (
                <option key={scope} value={scope}>{SCOPE_AR[scope]}</option>
              ))}
            </select>
            <small>
              «وقت الأجهزة» و«الكل» يُستخدمان من شاشة إغلاق الجلسة، و«الطلب» و«الأصناف» من
              شاشة الطلبات.
            </small>
          </div>
          <div className="field">
            نوع الخصم
            <select
              className="select"
              aria-label="نوع الخصم"
              value={form.discountType}
              onChange={(e) =>
                setForm({ ...form, discountType: e.target.value as 'percent' | 'fixed' })
              }
            >
              <option value="percent">نسبة مئوية</option>
              <option value="fixed">مبلغ ثابت</option>
            </select>
          </div>

          {form.discountType === 'percent' ? (
            <label>
              النسبة %
              <input
                dir="ltr"
                type="number"
                min={1}
                max={100}
                value={form.percent}
                onChange={(e) => setForm({ ...form, percent: e.target.value })}
                required
              />
            </label>
          ) : (
            <label>
              المبلغ ({catalog.currency.symbol})
              <input
                dir="ltr"
                type="number"
                min={0}
                step={decimals ? '0.01' : '1'}
                value={form.fixed}
                onChange={(e) => setForm({ ...form, fixed: e.target.value })}
                required
              />
            </label>
          )}
          <label>
            الحد الأدنى للمجموع ({catalog.currency.symbol})
            <input
              dir="ltr"
              type="number"
              min={0}
              step={decimals ? '0.01' : '1'}
              value={form.minSubtotal}
              placeholder="0"
              onChange={(e) => setForm({ ...form, minSubtotal: e.target.value })}
            />
          </label>

          <label>
            إجمالي الاستخدامات
            <input
              dir="ltr"
              type="number"
              min={1}
              value={form.maxUses}
              placeholder="بلا حد"
              onChange={(e) => setForm({ ...form, maxUses: e.target.value })}
            />
          </label>
          <label>
            أقل عدد أصناف
            <input
              dir="ltr"
              type="number"
              min={0}
              max={999}
              value={form.minQty}
              onChange={(e) => setForm({ ...form, minQty: e.target.value })}
            />
          </label>
          {(form.scope === 'devices' || form.scope === 'all') && (
            <label>
              أقل عدد أجهزة
              <input
                dir="ltr"
                type="number"
                min={0}
                max={20}
                value={form.minDevices}
                onChange={(e) => setForm({ ...form, minDevices: e.target.value })}
              />
              <small>٠ يعني بلا حد أدنى.</small>
            </label>
          )}
          <div className="field">
            الحالة
            <select
              className="select"
              aria-label="الحالة"
              value={form.active ? '1' : '0'}
              onChange={(e) => setForm({ ...form, active: e.target.value === '1' })}
            >
              <option value="1">سارٍ</option>
              <option value="0">موقوف</option>
            </select>
          </div>

          <label>
            يبدأ من
            <input
              dir="ltr"
              type="date"
              value={form.validFrom}
              onChange={(e) => setForm({ ...form, validFrom: e.target.value })}
            />
          </label>
          <label>
            ينتهي في
            <input
              dir="ltr"
              type="date"
              value={form.validTo}
              onChange={(e) => setForm({ ...form, validTo: e.target.value })}
            />
          </label>
        </div>

        <div className="stack" style={{ marginTop: 16 }}>
          <p className="muted tiny">ينطبق على هذه الأصناف فقط (اختياري)</p>
          {catalog.categories.length > 0 && (
            <div>
              <p className="muted tiny" style={{ marginBottom: 6 }}>التصنيفات</p>
              <div className="check-grid">
                {catalog.categories.map((category) => {
                  const key = `category|${category.id}`
                  return (
                    <label key={key}>
                      <input
                        type="checkbox"
                        checked={targets.includes(key)}
                        onChange={() => toggleTarget(key)}
                      />
                      {category.name}
                    </label>
                  )
                })}
              </div>
            </div>
          )}
          {catalog.products.length > 0 && (
            <div>
              <p className="muted tiny" style={{ marginBottom: 6 }}>الأصناف</p>
              <div className="check-grid">
                {catalog.products.map((product) => {
                  const key = `product|${product.id}`
                  return (
                    <label key={key}>
                      <input
                        type="checkbox"
                        checked={targets.includes(key)}
                        onChange={() => toggleTarget(key)}
                      />
                      {product.name}
                    </label>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        {error && <p role="alert" className="error" style={{ marginTop: 12 }}>{error}</p>}
        <div className="form-actions">
          <button type="button" className="quiet" onClick={onClose} disabled={busy}>إلغاء</button>
          <button className="primary" disabled={busy}>
            {busy ? 'جارٍ الحفظ…' : initial ? 'حفظ التعديل' : 'إنشاء الكوبون'}
          </button>
        </div>
        {loader.screen}
      </form>
    </div>
  )
}

export function CouponsView() {
  const [catalog, setCatalog] = useState<CouponCatalog | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<Coupon | null>(null)
  const loader = useActionLoader()

  const load = useCallback(async () => {
    const result = await api<CouponCatalog>('/api/coupons')
    setCatalog(result)
  }, [])

  useEffect(() => {
    load().catch((e) => setError(errorText(e)))
  }, [load])

  async function toggle(coupon: Coupon) {
    setBusy(coupon.id)
    setError('')
    try {
      await loader.run(coupon.active ? 'جارٍ إيقاف الكوبون…' : 'جارٍ تفعيل الكوبون…', async () => {
        await api(`/api/coupons/${coupon.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payloadOf(coupon, { active: !coupon.active })),
        })
        await load()
      }, { note: `الرمز ${coupon.code}.` })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy('')
    }
  }

  async function remove(coupon: Coupon) {
    if (!confirm(`حذف الكوبون ${coupon.code}؟ الفواتير القديمة تحتفظ بخصمه.`)) return
    setBusy(coupon.id)
    setError('')
    try {
      await loader.run('جارٍ حذف الكوبون…', async () => {
        await api(`/api/coupons/${coupon.id}`, { method: 'DELETE' })
        await load()
      }, { note: `نزيل الرمز ${coupon.code}.` })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy('')
    }
  }

  if (error && !catalog) return <p role="alert" className="error">{error}</p>
  if (!catalog) return <p className="muted">جارٍ تحميل الكوبونات…</p>

  const { currency, coupons } = catalog
  const fmt = (minor: number) => money(minor, currency.symbol, currency.decimals)
  const live = coupons.filter((coupon) => coupon.status === 'active').length

  return (
    <div className="stack-lg">
      <section className="hero">
        <div>
          <p className="eyebrow">Coupons</p>
          <h2>الكوبونات</h2>
          <p className="muted">
            خصومات بالرمز تُطبَّق على الطلبات: نسبة أو مبلغ، بحد أدنى وحدود استخدام وتواريخ،
            وعلى أصناف أو تصنيفات محددة.
          </p>
        </div>
        <div className="hero-badges">
          <span className="pill on">{live} كوبون سارٍ</span>
          <span className="pill">{coupons.length} إجمالًا</span>
          <button className="primary" onClick={() => setCreating(true)}>كوبون جديد</button>
        </div>
      </section>

      {error && <p role="alert" className="error">{error}</p>}

      {coupons.length === 0 ? (
        <section className="card empty">
          <h3>لا كوبونات بعد</h3>
          <p className="muted">أنشئ أول كوبون ثم طبّقه من شاشة الطلبات.</p>
        </section>
      ) : (
        <div className="coupon-grid">
          {coupons.map((coupon) => {
            const discount =
              coupon.discountType === 'percent'
                ? `خصم ${coupon.percent}%`
                : `خصم ${fmt(coupon.fixedMinor ?? 0)}`
            const targets = coupon.targets
            return (
              <article className="coupon-card" key={coupon.id}>
                <div className="section-head" style={{ marginBottom: 0 }}>
                  <div>
                    <span className="coupon-code" dir="ltr">{coupon.code}</span>
                    <p className="muted tiny">{coupon.description || 'بدون وصف'}</p>
                  </div>
                  <span
                    className={
                      coupon.status === 'active'
                        ? 'pill on'
                        : coupon.status === 'scheduled'
                          ? 'pill warn'
                          : 'pill'
                    }
                  >
                    {STATUS_AR[coupon.status]}
                  </span>
                </div>

                <div className="coupon-facts">
                  <span className="chip-filter">{discount}</span>
                  <span className="chip-filter">{SCOPE_AR[coupon.scope]}</span>
                  <span className="chip-filter">
                    استُخدم {coupon.usedCount}
                    {coupon.maxUses !== null ? ` / ${coupon.maxUses}` : ''}
                  </span>
                  {coupon.minSubtotalMinor > 0 && (
                    <span className="chip-filter">حد أدنى {fmt(coupon.minSubtotalMinor)}</span>
                  )}
                  {coupon.minQty > 0 && (
                    <span className="chip-filter">{coupon.minQty} صنف على الأقل</span>
                  )}
                  {(coupon.validFrom || coupon.validTo) && (
                    <span className="chip-filter" dir="ltr">
                      {coupon.validFrom || '…'} → {coupon.validTo || '…'}
                    </span>
                  )}
                </div>

                {targets.length > 0 && (
                  <div className="coupon-targets">
                    {targets.map((target) => (
                      <span className="tag" key={`${target.type}-${target.id}`}>
                        {target.name}
                      </span>
                    ))}
                  </div>
                )}

                <div className="head-actions" style={{ marginTop: 'auto' }}>
                  <button
                    className="quiet tiny-btn"
                    disabled={busy === coupon.id}
                    onClick={() => setEditing(coupon)}
                  >
                    تعديل
                  </button>
                  <button
                    className="quiet tiny-btn"
                    disabled={busy === coupon.id}
                    onClick={() => void toggle(coupon)}
                  >
                    {coupon.active ? 'إيقاف' : 'تفعيل'}
                  </button>
                  <button
                    className="quiet tiny-btn danger"
                    disabled={busy === coupon.id}
                    onClick={() => void remove(coupon)}
                  >
                    حذف
                  </button>
                </div>
              </article>
            )
          })}
        </div>
      )}

      {creating && (
        <CouponForm
          initial={null}
          catalog={catalog}
          onClose={() => setCreating(false)}
          onSaved={load}
        />
      )}
      {editing && (
        <CouponForm
          initial={editing}
          catalog={catalog}
          onClose={() => setEditing(null)}
          onSaved={load}
        />
      )}

      {loader.screen}
    </div>
  )
}
