import { useCallback, useEffect, useState } from 'react'
import type { Catalog, DeviceTypeView, DeviceView, TableView } from '../shared/types'
import { api, errorText, money, rtlJoin, STATUS_AR, toMajor, toMinor, ZONE_AR } from './lib'
import { useActionLoader } from './ActionLoader'

const ZONES = ['main', 'vip', 'outdoor', 'counter']

function DeviceRow({
  device,
  types,
  symbol,
  decimals,
  onSaved,
}: {
  device: DeviceView
  types: DeviceTypeView[]
  symbol: string
  decimals: number
  onSaved: () => Promise<void>
}) {
  const [label, setLabel] = useState(device.label)
  const [status, setStatus] = useState(device.status)
  const [typeId, setTypeId] = useState(device.typeId)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const loader = useActionLoader()
  // The price shown is the one the device will have once saved.
  const type = types.find((entry) => entry.id === typeId)
  const rateMinor = type?.hourlyRateMinor ?? device.hourlyRateMinor
  const typeName = type?.name ?? ''

  async function save() {
    setBusy(true)
    setError('')
    try {
      await loader.run('جارٍ حفظ الجهاز…', async () => {
        await api(`/api/admin/devices/${device.id}`, {
          method: 'PATCH',
          // Devices are independent; a table is only used for order items.
          body: JSON.stringify({ label, status, typeId, tableId: null }),
        })
        await onSaved()
      }, { note: `نحفظ «${label}».` })
      setEditing(false)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!confirm(`إزالة الجهاز «${device.label}»؟`)) return
    setBusy(true)
    setError('')
    try {
      await loader.run('جارٍ حذف الجهاز…', async () => {
        await api(`/api/admin/devices/${device.id}`, { method: 'DELETE' })
        await onSaved()
      }, { note: `نزيل «${device.label}».` })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="row-line">
        <div className="row-line-main">
          <strong className="row-line-name" title={device.label}>{label}</strong>
          <span className="row-line-meta">
            <span className="tag">{typeName}</span>
            <span className="muted tiny" dir="ltr">{money(rateMinor, symbol, decimals)}/h</span>
            <span className={device.status === 'available' ? 'pill on' : 'pill'}>
              {STATUS_AR[device.status]}
            </span>
          </span>
        </div>
        <div className="row-line-actions">
          <button
            className="quiet tiny-btn"
            type="button"
            onClick={() => setEditing(true)}
            disabled={busy}
          >
            تعديل
          </button>
          <button
            className="quiet tiny-btn danger"
            type="button"
            onClick={() => void remove()}
            disabled={busy}
          >
            {busy ? '…' : 'حذف'}
          </button>
        </div>
      </div>
      {editing && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={`تعديل ${device.label}`}>
          <form
            className="modal"
            onSubmit={(event) => {
              event.preventDefault()
              void save()
            }}
          >
            <div className="section-head">
              <div>
                <h3>تعديل الجهاز</h3>
                <p className="muted tiny">{device.label}</p>
              </div>
              <button
                type="button"
                className="quiet tiny-btn"
                onClick={() => setEditing(false)}
                disabled={busy}
              >
                إغلاق
              </button>
            </div>
            <div className="form-grid">
              <label className="wide">
                اسم الجهاز
                <input
                  className="input"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  required
                />
              </label>
              <label>
                النوع
                <select
                  className="select"
                  value={typeId}
                  onChange={(e) => setTypeId(e.target.value)}
                >
                  {types.map((entry) => (
                    <option key={entry.id} value={entry.id}>{entry.name}</option>
                  ))}
                </select>
              </label>
              <label>
                الحالة
                <select
                  className="select"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as DeviceView['status'])}
                >
                  <option value="available">{STATUS_AR.available}</option>
                  <option value="maintenance">{STATUS_AR.maintenance}</option>
                  <option value="retired">{STATUS_AR.retired}</option>
                </select>
              </label>
            </div>
            {error && <p role="alert" className="error" style={{ marginTop: 12 }}>{error}</p>}
            <div className="form-actions">
              <button type="button" className="quiet" onClick={() => setEditing(false)} disabled={busy}>
                إلغاء
              </button>
              <button className="primary" disabled={busy}>
                {busy ? 'جارٍ الحفظ…' : 'حفظ التعديل'}
              </button>
            </div>
          </form>
        </div>
      )}
      {!editing && error && <p role="alert" className="error tiny">{error}</p>}
      {loader.screen}
    </>
  )
}

function TableRow({
  table,
  onSaved,
}: {
  table: TableView
  onSaved: () => Promise<void>
}) {
  const [name, setName] = useState(table.name)
  const [zone, setZone] = useState(table.zone)
  const [seats, setSeats] = useState(String(table.seats))
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const loader = useActionLoader()

  async function save() {
    setBusy(true)
    setError('')
    try {
      await loader.run('جارٍ حفظ الطاولة…', async () => {
        await api(`/api/admin/tables/${table.id}`, {
          method: 'PATCH',
          // Tables are item holders; any old time rate is cleared.
          body: JSON.stringify({ name, zone, seats: Number(seats), hourlyRateMinor: null }),
        })
        await onSaved()
      }, { note: `نحفظ «${name}».` })
      setEditing(false)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!confirm(`حذف الطاولة «${table.name}»؟`)) return
    setBusy(true)
    setError('')
    try {
      await loader.run('جارٍ حذف الطاولة…', async () => {
        await api(`/api/admin/tables/${table.id}`, { method: 'DELETE' })
        await onSaved()
      }, { note: `نزيل «${table.name}».` })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="row-line">
        <div className="row-line-main">
          <strong className="row-line-name" title={table.name}>{name}</strong>
          <span className="row-line-meta">
            <span className="tag">{ZONE_AR[table.zone] ?? table.zone}</span>
            <span className="muted tiny">{table.seats} مقعد</span>
            <span className="muted tiny row-line-when">أصناف فقط</span>
          </span>
        </div>
        <div className="row-line-actions">
          <button
            className="quiet tiny-btn"
            type="button"
            onClick={() => setEditing(true)}
            disabled={busy}
          >
            تعديل
          </button>
          <button
            className="quiet tiny-btn danger"
            type="button"
            onClick={() => void remove()}
            disabled={busy}
          >
            {busy ? '…' : 'حذف'}
          </button>
        </div>
      </div>
      {editing && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={`تعديل ${table.name}`}>
          <form
            className="modal"
            onSubmit={(event) => {
              event.preventDefault()
              void save()
            }}
          >
            <div className="section-head">
              <div>
                <h3>تعديل الطاولة</h3>
                <p className="muted tiny">{table.name}</p>
              </div>
              <button
                type="button"
                className="quiet tiny-btn"
                onClick={() => setEditing(false)}
                disabled={busy}
              >
                إغلاق
              </button>
            </div>
            <div className="form-grid">
              <label className="wide">
                اسم الطاولة
                <input
                  className="input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </label>
              <label>
                المنطقة
                <select
                  className="select"
                  value={zone}
                  onChange={(e) => setZone(e.target.value)}
                >
                  {ZONES.map((key) => (
                    <option key={key} value={key}>{ZONE_AR[key]}</option>
                  ))}
                </select>
              </label>
              <label>
                المقاعد
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={30}
                  value={seats}
                  onChange={(e) => setSeats(e.target.value)}
                  required
                />
              </label>
            </div>
            {error && <p role="alert" className="error" style={{ marginTop: 12 }}>{error}</p>}
            <div className="form-actions">
              <button type="button" className="quiet" onClick={() => setEditing(false)} disabled={busy}>
                إلغاء
              </button>
              <button className="primary" disabled={busy}>
                {busy ? 'جارٍ الحفظ…' : 'حفظ التعديل'}
              </button>
            </div>
          </form>
        </div>
      )}
      {!editing && error && <p role="alert" className="error tiny">{error}</p>}
      {loader.screen}
    </>
  )
}

export function AdminView() {
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const [newType, setNewType] = useState('')
  const [newLabel, setNewLabel] = useState('')
  const [newTable, setNewTable] = useState({ name: '', zone: 'main', seats: '2' })
  const [saved, setSaved] = useState('')
  const loader = useActionLoader()
  const [rates, setRates] = useState<
    Record<string, { name: string; rate: string; minutes: string }>
  >({})
  const [typeDraft, setTypeDraft] = useState({ code: '', name: '', rate: '', minutes: '0' })

  const load = useCallback(async () => {
    const result = await api<Catalog>('/api/admin/catalog')
    setCatalog(result)
    if (!newType) setNewType(result.types[0]?.id ?? '')
    // Seed each type's price once, so refreshing after a device save cannot wipe
    // a rate the manager is in the middle of typing.
    setRates((previous) => {
      const next = { ...previous }
      for (const type of result.types)
        if (!next[type.id])
          next[type.id] = {
            name: type.name,
            rate: toMajor(type.hourlyRateMinor, result.settings.currencyDecimals),
            minutes: String(type.minMinutes),
          }
      return next
    })
  }, [newType])

  useEffect(() => {
    load().catch((e) => setError(errorText(e)))
  }, [load])

  if (error) return <p role="alert" className="error">{error}</p>
  if (!catalog) return <p className="muted">جارٍ تحميل الأجهزة…</p>
  const { settings, types, devices, tables } = catalog

  async function addDevice(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api('/api/admin/devices', {
        method: 'POST',
        body: JSON.stringify({ typeId: newType, label: newLabel }),
      })
      setNewLabel('')
      await load()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  async function saveRates() {
    setBusy(true)
    setError('')
    setSaved('')
    try {
      const payload = types.map((type) => {
        const entry = rates[type.id] ?? { name: type.name, rate: '0', minutes: '0' }
        return {
          id: type.id,
          name: entry.name.trim(),
          hourlyRateMinor: toMinor(entry.rate, settings.currencyDecimals),
          minMinutes: Number(entry.minutes || 0),
        }
      })
      const invalid = payload.find(
        (rate) =>
          rate.name.length < 2 ||
          rate.name.length > 40 ||
          !Number.isInteger(rate.hourlyRateMinor) ||
          rate.hourlyRateMinor < 0 ||
          !Number.isFinite(rate.minMinutes),
      )
      if (invalid) throw new Error('أدخل اسمًا من حرفين إلى ٤٠ حرفًا وسعرًا صالحًا من ٠ أو أكثر.')
      await loader.run('جارٍ حفظ الأسعار…', async () => {
        await api('/api/admin/types', {
          method: 'POST',
          body: JSON.stringify({ rates: payload }),
        })
        await load()
      }, { note: 'نحفظ أسماء الأنواع وأسعار الساعة.' })
      setSaved('تم حفظ الأنواع والأسعار.')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  async function addType(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setSaved('')
    try {
      await api('/api/admin/types/new', {
        method: 'POST',
        body: JSON.stringify({
          code: typeDraft.code,
          name: typeDraft.name,
          hourlyRateMinor: toMinor(typeDraft.rate || '0', settings.currencyDecimals),
          minMinutes: Number(typeDraft.minutes || 0),
        }),
      })
      setTypeDraft({ code: '', name: '', rate: '', minutes: '0' })
      await load()
      setSaved('تمت إضافة نوع الجهاز.')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  async function addTable(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api('/api/admin/tables', {
        method: 'POST',
        body: JSON.stringify({
          name: newTable.name,
          zone: newTable.zone,
          seats: Number(newTable.seats),
          hourlyRateMinor: null,
        }),
      })
      setNewTable({ name: '', zone: 'main', seats: '2' })
      await load()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack-lg">
      {saved && <p className="notice">{saved}</p>}

      <section className="card">
        <div className="section-head">
          <div>
            <h3>أنواع الأجهزة وأسعار الساعة</h3>
            <p className="muted tiny">
              أضف نوعًا أو عدّل اسمه وسعر ساعته وأدنى مدة له، ويُطبَّق ذلك على كل أجهزة هذا
              النوع في الجلسات والحجوزات. الأجهزة نفسها في البطاقة التالية.
            </p>
          </div>
          <span className="pill" dir="ltr">{settings.currencySymbol}</span>
        </div>
        <div className="rate-grid">
          {types.map((type) => (
            <div className="rate-row" key={type.id}>
              <div className="rate-name">
                <span className="tag" dir="ltr">{type.code}</span>
                <input
                  className="input compact"
                  value={rates[type.id]?.name ?? type.name}
                  aria-label={`اسم نوع ${type.code}`}
                  maxLength={40}
                  onChange={(e) =>
                    setRates((previous) => ({
                      ...previous,
                      [type.id]: {
                        name: e.target.value,
                        rate: previous[type.id]?.rate ?? '0',
                        minutes: previous[type.id]?.minutes ?? '0',
                      },
                    }))
                  }
                />
              </div>
              <label>
                سعر الساعة
                <input
                  className="input"
                  type="number"
                  min="0"
                  step={settings.currencyDecimals === 0 ? '1' : '0.01'}
                  dir="ltr"
                  value={rates[type.id]?.rate ?? '0'}
                  onChange={(e) =>
                    setRates((previous) => ({
                      ...previous,
                      [type.id]: {
                        name: previous[type.id]?.name ?? type.name,
                        rate: e.target.value,
                        minutes: previous[type.id]?.minutes ?? '0',
                      },
                    }))
                  }
                />
                <small dir="ltr">
                  {money(
                    toMinor(rates[type.id]?.rate ?? '0', settings.currencyDecimals),
                    settings.currencySymbol,
                    settings.currencyDecimals,
                  )}
                </small>
              </label>
              <label>
                أدنى مدة (دقيقة)
                <input
                  className="input"
                  type="number"
                  min="0"
                  max="240"
                  step="5"
                  dir="ltr"
                  value={rates[type.id]?.minutes ?? '0'}
                  onChange={(e) =>
                    setRates((previous) => ({
                      ...previous,
                      [type.id]: {
                        name: previous[type.id]?.name ?? type.name,
                        rate: previous[type.id]?.rate ?? '0',
                        minutes: e.target.value,
                      },
                    }))
                  }
                />
              </label>
            </div>
          ))}
        </div>
        <form className="type-add" onSubmit={addType}>
          <p className="muted tiny">إضافة نوع جهاز</p>
          <div className="inline-form">
            <input
              className="input code"
              dir="ltr"
              placeholder="PS5"
              maxLength={12}
              value={typeDraft.code}
              aria-label="رمز النوع"
              onChange={(e) => setTypeDraft({ ...typeDraft, code: e.target.value.toUpperCase() })}
              required
            />
            <input
              className="input"
              placeholder="اسم النوع، مثال بلايستيشن ٥"
              maxLength={40}
              value={typeDraft.name}
              aria-label="اسم النوع"
              onChange={(e) => setTypeDraft({ ...typeDraft, name: e.target.value })}
              required
            />
            <input
              className="input price"
              type="number"
              min={0}
              step={settings.currencyDecimals === 0 ? '1' : '0.01'}
              dir="ltr"
              placeholder={`السعر (${settings.currencySymbol})`}
              aria-label="سعر الساعة"
              value={typeDraft.rate}
              onChange={(e) => setTypeDraft({ ...typeDraft, rate: e.target.value })}
            />
            <input
              className="input price"
              type="number"
              min={0}
              max={240}
              step={5}
              dir="ltr"
              placeholder="دقائق"
              aria-label="أدنى مدة"
              value={typeDraft.minutes}
              onChange={(e) => setTypeDraft({ ...typeDraft, minutes: e.target.value })}
            />
            <button className="primary" disabled={busy}>إضافة نوع</button>
          </div>
        </form>
        <div className="form-actions">
          <button className="primary" type="button" onClick={() => void saveRates()} disabled={busy}>
            حفظ الأنواع والأسعار
          </button>
        </div>
      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <h3>الأجهزة</h3>
            <p className="muted tiny">
              أضف أجهزة وغيّر حالتها. كل جهاز مستقل بجلسته وطلبيته، وسعر الساعة من نوعه.
            </p>
          </div>
          <span className="pill">{devices.length}</span>
        </div>
        <form className="inline-form" onSubmit={addDevice}>
          <select
            className="select"
            value={newType}
            onChange={(e) => setNewType(e.target.value)}
            aria-label="نوع الجهاز"
          >
            {types.map((type) => (
              <option key={type.id} value={type.id}>
                {rtlJoin(
                  [
                    type.name,
                    `${money(type.hourlyRateMinor, settings.currencySymbol, settings.currencyDecimals)}/h`,
                  ],
                  ' — ',
                )}
              </option>
            ))}
          </select>
          <input
            className="input"
            placeholder="اسم الجهاز، مثال PS5 #1"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            required
          />
          <button className="primary" disabled={busy || !types.length}>إضافة جهاز</button>
        </form>
        <div className="admin-list">
          {devices.length ? (
            devices.map((device) => (
              <DeviceRow
                key={device.id}
                device={device}
                types={types}
                symbol={settings.currencySymbol}
                decimals={settings.currencyDecimals}
                onSaved={load}
              />
            ))
          ) : (
            <p className="muted tiny">لا أجهزة بعد.</p>
          )}
        </div>
      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <h3>الطاولات</h3>
            <p className="muted tiny">
              أضف طاولات الصالة للأصناف: الاسم والمنطقة والمقاعد. الجلسة تخزّن أصنافها فقط
              وتُصدر فاتورة بها، بلا سعر وقت.
            </p>
          </div>
          <span className="pill">{tables.length}</span>
        </div>
        <form className="inline-form" onSubmit={addTable}>
          <input
            className="input"
            placeholder="اسم الطاولة، مثال VIP 1"
            value={newTable.name}
            onChange={(e) => setNewTable({ ...newTable, name: e.target.value })}
            required
          />
          <select
            className="select"
            value={newTable.zone}
            onChange={(e) => setNewTable({ ...newTable, zone: e.target.value })}
          >
            {ZONES.map((key) => (
              <option key={key} value={key}>{ZONE_AR[key]}</option>
            ))}
          </select>
          <input
            className="input seats"
            type="number"
            min={1}
            max={30}
            value={newTable.seats}
            aria-label="المقاعد"
            onChange={(e) => setNewTable({ ...newTable, seats: e.target.value })}
          />
          <button className="primary" disabled={busy}>إضافة طاولة</button>
        </form>
        <div className="admin-list">
          {tables.length ? (
            tables.map((table) => (
              <TableRow key={table.id} table={table} onSaved={load} />
            ))
          ) : (
            <p className="muted tiny">لا طاولات بعد.</p>
          )}
        </div>
      </section>

      {loader.screen}
    </div>
  )
}
