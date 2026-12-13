import { useCallback, useEffect, useRef, useState } from 'react'
import type { MenuCatalog, MenuProductRow } from '../shared/types'
import { api, errorText, money, toMajor, toMinor } from './lib'
import { useActionLoader } from './ActionLoader'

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
  const loader = useActionLoader()

  async function save(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const priceMinor = toMinor(price, decimals)
      if (priceMinor < 0) throw new Error('أدخل سعرًا صحيحًا.')
      await loader.run('جارٍ حفظ التعديل…', async () => {
        await api(`/api/admin/products/${product.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ name, priceMinor, available: available === '1' }),
        })
        await onSaved()
      }, { note: `نحفظ «${name}» في المنيو.` })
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
        {loader.screen}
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
  reorder,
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
  reorder: boolean
  onSaved: () => Promise<void>
  onEdit: () => void
  onDragStart: (event: React.PointerEvent<HTMLButtonElement>) => void
  onDragMove: (event: React.PointerEvent<HTMLButtonElement>) => void
  onDragEnd: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const loader = useActionLoader()

  async function remove() {
    if (!confirm(`حذف «${product.name}» من المنيو؟ الفواتير القديمة تحتفظ باسمه وسعره.`)) return
    setBusy(true)
    setError('')
    try {
      await loader.run('جارٍ حذف الصنف…', async () => {
        await api(`/api/admin/products/${product.id}`, { method: 'DELETE' })
        await onSaved()
      }, { note: `نزيل «${product.name}» من المنيو.` })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
    <div className={dragging ? "row-line dragging" : "row-line"} data-id={product.id}>
      {reorder && (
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
      )}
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
    {loader.screen}
    </>
  )
}

// A fast save must not blink the loader: the shared screen waits a moment
// before it shows, and then stays long enough to read as motion.

export function MenuView() {
  const [catalog, setCatalog] = useState<MenuCatalog | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ categoryId: '', name: '', price: '' })
  const [editingId, setEditingId] = useState('')
  // The list only takes a new order in reorder mode, and it keeps the order on
  // screen until the button saves it or the desk cancels.
  const [reorder, setReorder] = useState(false)
  // The order on screen while a row is held, so the item moves under the
  // finger before it is saved.
  const [dragId, setDragId] = useState('')
  const [preview, setPreview] = useState<string[]>([])
  // Keep the preview until the new order is loaded, so the rows never jump
  // back to the old order for a moment under the loader.
  const listRef = useRef<HTMLDivElement | null>(null)
  // A held row follows the finger, and the page scrolls while the finger rests
  // near the top or bottom edge. Without this the drag stops at the last row
  // on the screen and never reaches the end of the list.
  const dragRef = useRef('')
  const pointerY = useRef(0)
  const frame = useRef(0)
  const loader = useActionLoader()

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
    if (frame.current) cancelAnimationFrame(frame.current)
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

  // The row under the finger decides where the held item goes. The order on
  // screen is read from the rows themselves, so a scroll frame and a pointer
  // move always work on the current order.
  function moveToPointer() {
    const list = listRef.current
    const id = dragRef.current
    if (!id || !list) return
    const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-id]'))
    const hit = rows.find((row) => {
      const rect = row.getBoundingClientRect()
      return pointerY.current >= rect.top && pointerY.current <= rect.bottom
    })
    const overId = hit?.dataset.id
    if (!overId || overId === id) return
    const current = rows.map((row) => row.dataset.id ?? '')
    const from = current.indexOf(id)
    const to = current.indexOf(overId)
    if (from < 0 || to < 0 || from === to) return
    const next = [...current]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    setPreview(next)
  }

  // Scroll while the finger stays near an edge, so the list keeps moving under
  // it until the last row. The nearer the edge, the faster the scroll.
  function scrollLoop() {
    const viewport = window.innerHeight
    const edge = 110
    const y = pointerY.current
    let delta = 0
    if (y > viewport - edge) delta = Math.ceil((y - (viewport - edge)) / 4) + 3
    else if (y < edge) delta = -(Math.ceil((edge - y) / 4) + 3)
    if (delta) {
      const before = window.scrollY
      window.scrollBy(0, Math.max(-26, Math.min(26, delta)))
      if (window.scrollY !== before) moveToPointer()
    }
    frame.current = requestAnimationFrame(scrollLoop)
  }

  function startDrag(event: React.PointerEvent<HTMLButtonElement>, id: string) {
    event.preventDefault()
    // Capture on the handle so the drag keeps working over the other rows.
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = id
    pointerY.current = event.clientY
    setDragId(id)
    // A second drag must keep the changes of the first one. The preview only
    // starts from the saved order once, on the first drag.
    setPreview((current) => (current.length ? current : products.map((product) => product.id)))
    setError('')
    setNotice('')
    if (!frame.current) frame.current = requestAnimationFrame(scrollLoop)
  }

  function moveDrag(event: React.PointerEvent<HTMLButtonElement>) {
    pointerY.current = event.clientY
    moveToPointer()
  }

  // Dropping a row only moves it on screen. The order is saved by the button.
  function endDrag() {
    dragRef.current = ''
    setDragId('')
    if (frame.current) {
      cancelAnimationFrame(frame.current)
      frame.current = 0
    }
  }

  function startReorder() {
    setError('')
    setNotice('')
    setPreview(products.map((product) => product.id))
    setReorder(true)
  }

  function cancelReorder() {
    endDrag()
    setPreview([])
    setReorder(false)
  }

  async function saveOrder() {
    const next = preview
    const saved = products.map((product) => product.id)
    setError('')
    setNotice('')
    if (!next.length || next.every((id, index) => id === saved[index])) {
      cancelReorder()
      setNotice('لم يتغير ترتيب الأصناف.')
      return
    }
    // Keep the preview until the new order is loaded, so the rows never jump
    // back to the old order for a moment under the loader.
    try {
      await loader.run(
        'جارٍ حفظ ترتيب الأصناف…',
        async () => {
          await api('/api/admin/menu/order', {
            method: 'PATCH',
            body: JSON.stringify({ ids: next }),
          })
          await load()
          setNotice('حُفظ ترتيب الأصناف. هذا هو الترتيب الذي يراه الموظف في الطلبات والجلسات.')
        },
        { note: 'نثبّت الترتيب الجديد في الطلبات والجلسات.', onDone: () => setPreview([]) },
      )
      setReorder(false)
    } catch (e) {
      setError(errorText(e))
      await load()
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
              اضغط «تعديل الترتيب»، ثم اضغط مطولًا على المقبض ⠿ واسحب الصنف لأعلى أو لأسفل، ثم اضغط
              «حفظ الترتيب». ترتيب واحد لكل المنيو، ويظهر بهذا الترتيب في الطلبات والجلسات.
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
          <div>
            <h3>ترتيب الأصناف</h3>
            <p className="muted tiny">
              {reorder
                ? 'اسحب الأصناف من المقبض ⠿، ثم اضغط «حفظ الترتيب». لا يتغير الترتيب قبل الحفظ.'
                : 'الترتيب يظهر كما يراه الموظف. اضغط «تعديل الترتيب» لتغييره.'}
            </p>
          </div>
          <div className="row-line-actions">
            <span className="pill">{shown.length} صنف</span>
            {reorder ? (
              <>
                <button
                  className="quiet tiny-btn"
                  type="button"
                  onClick={cancelReorder}
                  disabled={loader.busy}
                >
                  إلغاء
                </button>
                <button
                  className="primary tiny-btn"
                  type="button"
                  onClick={() => void saveOrder()}
                  disabled={loader.busy}
                >
                  {loader.busy ? 'جارٍ الحفظ…' : 'حفظ الترتيب'}
                </button>
              </>
            ) : (
              <button
                className="quiet tiny-btn"
                type="button"
                onClick={startReorder}
                disabled={!products.length}
              >
                تعديل الترتيب
              </button>
            )}
          </div>
        </div>
        <div className="menu-list" ref={listRef} aria-busy={loader.busy}>
          {shown.length ? (
            shown.map((product) => (
              <ProductRow
                key={product.id}
                product={product}
                decimals={currency.decimals}
                symbol={currency.symbol}
                dragging={dragId === product.id}
                editing={editingId === product.id}
                reorder={reorder}
                onSaved={load}
                onEdit={() => setEditingId(product.id)}
                onDragStart={(event) => startDrag(event, product.id)}
                onDragMove={moveDrag}
                onDragEnd={endDrag}
              />
            ))
          ) : (
            <p className="muted tiny">لا أصناف بعد — أضف صنفًا من الأعلى.</p>
          )}
        </div>
      </section>

      {loader.screen}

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
