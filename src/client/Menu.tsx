import { useCallback, useEffect, useRef, useState } from 'react'
import type { MenuCatalog, MenuProductRow } from '../shared/types'
import { api, errorText, money, toMajor, toMinor } from './lib'

function EditProductDialog({
  product,
  decimals,
  symbol,
  onClose,
  onSaved,
}: {
  product: MenuProductRow
  decimals: number
  symbol: string
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const [name, setName] = useState(product.name)
  const [price, setPrice] = useState(toMajor(product.priceMinor, decimals))
  const [available, setAvailable] = useState(product.available ? '1' : '0')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save(event: React.FormEvent) {
    event.preventDefault()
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
      onClose()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={`تعديل ${product.name}`}>
      <form className="modal" onSubmit={save}>
        <div className="section-head">
          <div>
            <h3>تعديل الصنف</h3>
            <p className="muted tiny">{product.category}</p>
          </div>
          <button type="button" className="quiet tiny-btn" onClick={onClose} disabled={busy}>
            إغلاق
          </button>
        </div>

        <div className="form-grid">
          <label className="wide">
            اسم الصنف
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </label>
          <label>
            السعر ({symbol})
            <input
              className="input"
              type="number"
              min={0}
              step={decimals ? 0.01 : 1}
              dir="ltr"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              required
            />
          </label>
          <label>
            التوفر
            <select
              className="select"
              value={available}
              onChange={(e) => setAvailable(e.target.value)}
            >
              <option value="1">متوفر</option>
              <option value="0">غير متوفر</option>
            </select>
          </label>
        </div>

        {error && <p role="alert" className="error" style={{ marginTop: 12 }}>{error}</p>}
        <div className="form-actions">
          <button type="button" className="quiet" onClick={onClose} disabled={busy}>
            إلغاء
          </button>
          <button className="primary" disabled={busy}>
            {busy ? 'جارٍ الحفظ…' : 'حفظ التعديل'}
          </button>
        </div>
      </form>
    </div>
  )
}

function ProductRow({
  product,
  decimals,
  symbol,
  dragging,
  editing,
  onSaved,
  onEdit,
  onDragStart,
  onDragMove,
  onDragEnd,
}: {
  product: MenuProductRow
  decimals: number
  symbol: string
  dragging: boolean
  editing: boolean
  onSaved: () => Promise<void>
  onEdit: () => void
  onDragStart: (event: React.PointerEvent<HTMLButtonElement>) => void
  onDragMove: (event: React.PointerEvent<HTMLButtonElement>) => void
  onDragEnd: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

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
    <div className={dragging ? "row-line dragging" : "row-line"} data-id={product.id}>
      <button
        className="drag-handle"
        type="button"
        aria-label={`اسحب ${product.name} لتغيير ترتيبه`}
        title="اضغط مطولًا واسحب لتغيير الترتيب"
        onPointerDown={onDragStart}
        onPointerMove={onDragMove}
        onPointerUp={onDragEnd}
        onPointerCancel={onDragEnd}
      >
        ⠿
      </button>
      <div className="row-line-main">
        <strong className="row-line-name" title={product.name}>{product.name}</strong>
        <span className="row-line-meta">
          <span className="tag">{product.category}</span>
          <span className="muted tiny" dir="ltr">{money(product.priceMinor, symbol, decimals)}</span>
          <span className={product.available ? 'pill on' : 'pill'}>
            {product.available ? 'متوفر' : 'غير متوفر'}
          </span>
        </span>
      </div>
      <div className="row-line-actions">
        {editing ? (
          <span className="muted tiny">…</span>
        ) : (
          <button className="quiet tiny-btn" type="button" onClick={onEdit} disabled={busy}>
            تعديل
          </button>
        )}
        <button className="quiet tiny-btn danger" type="button" onClick={() => void remove()} disabled={busy}>
          {busy ? '…' : 'حذف'}
        </button>
      </div>
      {error && <p role="alert" className="error tiny">{error}</p>}
    </div>
  )
}

// A fast save must not blink the loader: it waits a moment before it shows,
// and then stays long enough to read as motion.
const ORDER_LOADER_DELAY_MS = 180
const ORDER_LOADER_MIN_MS = 520

export function MenuView() {
  const [catalog, setCatalog] = useState<MenuCatalog | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ categoryId: '', name: '', price: '' })
  const [editingId, setEditingId] = useState('')
  // The order on screen while a row is held, so the item moves under the
  // finger before it is saved.
  const [dragId, setDragId] = useState('')
  const [preview, setPreview] = useState<string[]>([])
  // True from the drop until the server order comes back, so the loader
  // covers the list instead of leaving the old order on screen.
  const [savingOrder, setSavingOrder] = useState(false)
  const listRef = useRef<HTMLDivElement | null>(null)
  const loaderTimer = useRef<number | null>(null)
  const loaderShownAt = useRef(0)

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

  useEffect(() => () => {
    if (loaderTimer.current !== null) window.clearTimeout(loaderTimer.current)
  }, [])

  async function add(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setNotice('')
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

  const products = catalog?.products ?? []
  const editing = products.find((product) => product.id === editingId) ?? null
  const shown: MenuProductRow[] = preview.length
    ? (preview
        .map((id) => products.find((product) => product.id === id))
        .filter((product): product is MenuProductRow => Boolean(product)))
    : products

  function startDrag(event: React.PointerEvent<HTMLButtonElement>, id: string) {
    event.preventDefault()
    // Capture on the handle so the drag keeps working over the other rows.
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragId(id)
    setPreview(products.map((product) => product.id))
    setError('')
    setNotice('')
  }

  function moveDrag(event: React.PointerEvent<HTMLButtonElement>) {
    if (!dragId || !listRef.current) return
    const rows = Array.from(listRef.current.querySelectorAll<HTMLElement>('[data-id]'))
    // The row under the finger decides where the held item goes.
    const hit = rows.find((row) => {
      const rect = row.getBoundingClientRect()
      return event.clientY >= rect.top && event.clientY <= rect.bottom
    })
    const overId = hit?.dataset.id
    if (!overId || overId === dragId) return
    const current = preview.length ? preview : products.map((product) => product.id)
    const from = current.indexOf(dragId)
    const to = current.indexOf(overId)
    if (from < 0 || to < 0 || from === to) return
    const next = [...current]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    setPreview(next)
  }

  function startOrderLoader() {
    loaderTimer.current = window.setTimeout(() => {
      loaderTimer.current = null
      loaderShownAt.current = Date.now()
      setSavingOrder(true)
    }, ORDER_LOADER_DELAY_MS)
  }

  function finishOrderLoader() {
    // Drop the drag preview and the loader in the same step, so the rows move
    // to the saved order behind the screen that is leaving.
    const hide = () => {
      setPreview([])
      setSavingOrder(false)
    }
    const timer = loaderTimer.current
    if (timer !== null) {
      // The save was fast, so the loader never showed: no blink at all.
      window.clearTimeout(timer)
      loaderTimer.current = null
      hide()
      return
    }
    const left = ORDER_LOADER_MIN_MS - (Date.now() - loaderShownAt.current)
    if (left <= 0) {
      hide()
      return
    }
    window.setTimeout(hide, left)
  }

  async function endDrag() {
    const held = dragId
    const next = preview
    setDragId('')
    if (!held || !next.length) {
      setPreview([])
      return
    }
    const saved = products.map((product) => product.id)
    if (next.every((id, index) => id === saved[index])) {
      setPreview([])
      return
    }
    // Keep the preview until the new order is loaded, so the rows never jump
    // back to the old order for a moment under the loader.
    startOrderLoader()
    setError('')
    setNotice('')
    try {
      await api('/api/admin/menu/order', {
        method: 'PATCH',
        body: JSON.stringify({ ids: next }),
      })
      await load()
      setNotice('حُفظ ترتيب الأصناف. هذا هو الترتيب الذي يراه الموظف في الطلبات والجلسات.')
    } catch (e) {
      setError(errorText(e))
      await load()
    } finally {
      finishOrderLoader()
    }
  }

  if (error && !catalog) return <p role="alert" className="error">{error}</p>
  if (!catalog) return <p className="muted">جارٍ تحميل المنيو…</p>

  const { categories, currency } = catalog
  const offered = products.filter((product) => product.available).length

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
            <p className="muted tiny">
              اضغط مطولًا على المقبض ⠿ واسحب الصنف لأعلى أو لأسفل. ترتيب واحد لكل المنيو، ويظهر بهذا
              الترتيب في الطلبات والجلسات.
            </p>
          </div>
          <span className="pill">{offered} متوفر من {products.length}</span>
        </div>
        <form className="inline-form menu-add" onSubmit={add}>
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
        <p className="muted tiny">
          {categories.map((category) => `${category.name} ${category.count}`).join(' · ')}
        </p>
        {error && <p role="alert" className="error tiny">{error}</p>}
        {notice && <p className="notice tiny">{notice}</p>}
        {!categories.length && (
          <p className="muted tiny">لا تصنيفات بعد — أضف تصنيفًا في قاعدة البيانات أولًا.</p>
        )}
      </section>

      <section className="card">
        <div className="section-head">
          <h3>ترتيب الأصناف</h3>
          <span className="pill">{shown.length} صنف</span>
        </div>
        <div className="menu-list" ref={listRef} aria-busy={savingOrder}>
          {shown.length ? (
            shown.map((product) => (
              <ProductRow
                key={product.id}
                product={product}
                decimals={currency.decimals}
                symbol={currency.symbol}
                dragging={dragId === product.id}
                editing={editingId === product.id}
                onSaved={load}
                onEdit={() => setEditingId(product.id)}
                onDragStart={(event) => startDrag(event, product.id)}
                onDragMove={moveDrag}
                onDragEnd={() => void endDrag()}
              />
            ))
          ) : (
            <p className="muted tiny">لا أصناف بعد — أضف صنفًا من الأعلى.</p>
          )}
        </div>
      </section>

      {savingOrder && (
        <div className="order-loader" role="status" aria-live="polite">
          <div className="order-loader-card">
            <div className="order-loader-stack" aria-hidden="true">
              {[0, 1, 2, 3].map((index) => (
                <span key={index} style={{ animationDelay: `${index * 0.12}s` }} />
              ))}
            </div>
            <strong>جارٍ حفظ ترتيب الأصناف…</strong>
            <p className="muted tiny">نثبّت الترتيب الجديد في الطلبات والجلسات.</p>
          </div>
        </div>
      )}

      {editing && (
        <EditProductDialog
          product={editing}
          decimals={currency.decimals}
          symbol={currency.symbol}
          onClose={() => setEditingId('')}
          onSaved={load}
        />
      )}
    </div>
  )
}
