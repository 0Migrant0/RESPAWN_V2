import { useCallback, useEffect, useState } from 'react'
import type { MenuCatalog, MenuProductRow } from '../shared/types'
import { api, errorText, money, toMajor, toMinor } from './lib'

function ProductRow({
  product,
  decimals,
  symbol,
  onSaved,
}: {
  product: MenuProductRow
  decimals: number
  symbol: string
  onSaved: () => Promise<void>
}) {
  const [name, setName] = useState(product.name)
  const [price, setPrice] = useState(toMajor(product.priceMinor, decimals))
  const [available, setAvailable] = useState(product.available ? '1' : '0')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    setBusy(true)
    setError('')
    try {
      const priceMinor = toMinor(price, decimals)
      if (priceMinor < 0) throw new Error('أدخل سعرًا صحيحًا.')
      await api(`/api/admin/products/${product.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name, priceMinor, available: available === '1' }),
      })
      await onSaved()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!confirm(`حذف «${product.name}» من المنيو؟ الفواتير القديمة تحتفظ باسمه وسعره.`)) return
    setBusy(true)
    setError('')
    try {
      await api(`/api/admin/products/${product.id}`, { method: 'DELETE' })
      await onSaved()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="admin-row">
      <div className="admin-main">
        <input
          className="input compact"
          value={name}
          aria-label="اسم الصنف"
          onChange={(e) => setName(e.target.value)}
        />
        <input
          className="input compact product-price"
          type="number"
          min={0}
          step={decimals ? 0.01 : 1}
          dir="ltr"
          value={price}
          aria-label="السعر"
          onChange={(e) => setPrice(e.target.value)}
        />
        <span className="muted tiny" dir="rtl">{symbol}</span>
        <select
          className="select compact"
          value={available}
          aria-label="التوفر"
          onChange={(e) => setAvailable(e.target.value)}
        >
          <option value="1">متوفر</option>
          <option value="0">غير متوفر</option>
        </select>
        <span className="muted tiny">{money(product.priceMinor, symbol, decimals)}</span>
        <button className="primary tiny-btn" onClick={() => void save()} disabled={busy}>
          حفظ
        </button>
        <button className="quiet tiny-btn danger" onClick={() => void remove()} disabled={busy}>
          حذف
        </button>
      </div>
      {error && <p role="alert" className="error tiny">{error}</p>}
    </div>
  )
}

export function MenuView() {
  const [catalog, setCatalog] = useState<MenuCatalog | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ categoryId: '', name: '', price: '' })

  const load = useCallback(async () => {
    const result = await api<MenuCatalog>('/api/admin/menu')
    setCatalog(result)
    setForm((current) => ({
      ...current,
      categoryId: current.categoryId || result.categories[0]?.id || '',
    }))
  }, [])

  useEffect(() => {
    load().catch((e) => setError(errorText(e)))
  }, [load])

  async function add(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const priceMinor = toMinor(form.price, catalog?.currency.decimals ?? 0)
      if (priceMinor < 0) throw new Error('أدخل سعرًا صحيحًا.')
      await api('/api/admin/products', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          categoryId: form.categoryId,
          priceMinor,
        }),
      })
      setForm({ ...form, name: '', price: '' })
      await load()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  if (error && !catalog) return <p role="alert" className="error">{error}</p>
  if (!catalog) return <p className="muted">جارٍ تحميل المنيو…</p>

  const { categories, currency } = catalog
  const total = categories.reduce((sum, category) => sum + category.products.length, 0)
  const offered = categories.reduce(
    (sum, category) => sum + category.products.filter((product) => product.available).length,
    0,
  )

  return (
    <div className="stack-lg">
      <section className="card">
        <div className="section-head">
          <div>
            <h3>المنيو</h3>
            <p className="muted tiny">
              الأسعار بالوحدة الصغرى في قاعدة البيانات وتظهر هنا بعملة الإعدادات. الصنف غير المتوفر
              يبقى في المنيو لكنه لا يظهر للموظفين داخل الجلسة.
            </p>
          </div>
          <span className="pill">{offered} متوفر من {total}</span>
        </div>
        <form className="inline-form" onSubmit={add}>
          <select
            className="select"
            value={form.categoryId}
            aria-label="التصنيف"
            onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
            required
          >
            {categories.map((category) => (
              <option key={category.id} value={category.id}>{category.name}</option>
            ))}
          </select>
          <input
            className="input"
            placeholder="اسم الصنف، مثال: قهوة عربية"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            required
          />
          <input
            className="input product-price"
            type="number"
            min={0}
            step={currency.decimals ? 0.01 : 1}
            dir="ltr"
            placeholder={`السعر (${currency.symbol})`}
            value={form.price}
            onChange={(e) => setForm({ ...form, price: e.target.value })}
            required
          />
          <button className="primary" disabled={busy || !categories.length}>
            {busy ? '…' : 'إضافة صنف'}
          </button>
        </form>
        {error && <p role="alert" className="error tiny">{error}</p>}
        {!categories.length && (
          <p className="muted tiny">لا تصنيفات بعد — أضف تصنيفًا في قاعدة البيانات أولًا.</p>
        )}
      </section>

      {categories.map((category) => (
        <section className="card" key={category.id}>
          <div className="section-head">
            <div>
              <h3>{category.name}</h3>
              <p className="muted tiny">
                {category.products.length} صنف
                {category.nameEn ? ` · ${category.nameEn}` : ''}
                {category.active ? '' : ' · تصنيف موقوف'}
              </p>
            </div>
            <span className="pill">
              {category.products.filter((product) => product.available).length}/
              {category.products.length}
            </span>
          </div>
          <div className="admin-list">
            {category.products.length ? (
              category.products.map((product) => (
                <ProductRow
                  key={product.id}
                  product={product}
                  decimals={currency.decimals}
                  symbol={currency.symbol}
                  onSaved={load}
                />
              ))
            ) : (
              <p className="muted tiny">لا أصناف هنا بعد.</p>
            )}
          </div>
        </section>
      ))}
    </div>
  )
}
