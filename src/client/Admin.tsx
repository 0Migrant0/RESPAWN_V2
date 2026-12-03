import { useCallback, useEffect, useState } from 'react'
import type { Catalog, DeviceView, TableView } from '../shared/types'
import { api, errorText, money, STATUS_AR, ZONE_AR } from './lib'

const ZONES = ['main', 'vip', 'outdoor', 'counter']

function DeviceRow({
  device,
  symbol,
  decimals,
  onSaved,
}: {
  device: DeviceView
  symbol: string
  decimals: number
  onSaved: () => Promise<void>
}) {
  const [label, setLabel] = useState(device.label)
  const [status, setStatus] = useState(device.status)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    setBusy(true)
    setError('')
    try {
      await api(`/api/admin/devices/${device.id}`, {
        method: 'PATCH',
        // Devices are independent; a table is only used for order items.
        body: JSON.stringify({ label, status, tableId: null }),
      })
      await onSaved()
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
      await api(`/api/admin/devices/${device.id}`, { method: 'DELETE' })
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
        <span className="tag" dir="ltr">{device.typeCode}</span>
        <input
          className="input compact"
          value={label}
          aria-label="اسم الجهاز"
          onChange={(e) => setLabel(e.target.value)}
        />
        <span className="muted tiny" dir="ltr">
          {money(device.hourlyRateMinor, symbol, decimals)}/h
        </span>
      </div>
      <div className="admin-controls">
        <select
          className="select compact"
          value={status}
          aria-label="حالة الجهاز"
          onChange={(e) => setStatus(e.target.value as DeviceView['status'])}
        >
          <option value="available">{STATUS_AR.available}</option>
          <option value="maintenance">{STATUS_AR.maintenance}</option>
          <option value="retired">{STATUS_AR.retired}</option>
        </select>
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
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    setBusy(true)
    setError('')
    try {
      await api(`/api/admin/tables/${table.id}`, {
        method: 'PATCH',
        // Tables are item holders; any old time rate is cleared.
        body: JSON.stringify({ name, zone, seats: Number(seats), hourlyRateMinor: null }),
      })
      await onSaved()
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
      await api(`/api/admin/tables/${table.id}`, { method: 'DELETE' })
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
          aria-label="اسم الطاولة"
          onChange={(e) => setName(e.target.value)}
        />
        <select className="select compact" value={zone} onChange={(e) => setZone(e.target.value)}>
          {ZONES.map((key) => (
            <option key={key} value={key}>{ZONE_AR[key]}</option>
          ))}
        </select>
        <input
          className="input compact seats"
          type="number"
          min={1}
          max={30}
          value={seats}
          aria-label="المقاعد"
          onChange={(e) => setSeats(e.target.value)}
        />
        <span className="muted tiny">أصناف فقط</span>
      </div>
      <div className="admin-controls">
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

export function AdminView() {
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const [newType, setNewType] = useState('')
  const [newLabel, setNewLabel] = useState('')
  const [newTable, setNewTable] = useState({ name: '', zone: 'main', seats: '2' })

  const load = useCallback(async () => {
    const result = await api<Catalog>('/api/admin/catalog')
    setCatalog(result)
    if (!newType) setNewType(result.types[0]?.id ?? '')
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
                {type.name} — {money(type.hourlyRateMinor, settings.currencySymbol, settings.currencyDecimals)}/h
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

      <section className="card">
        <h3>أنواع الأجهزة وأسعارها</h3>
        <div className="table-wrap">
          <table>
            <thead><tr><th>النوع</th><th>سعر الساعة</th><th>أدنى مدة</th></tr></thead>
            <tbody>
              {types.map((type) => (
                <tr key={type.id}>
                  <td><strong dir="ltr">{type.code}</strong> · {type.name}</td>
                  <td dir="ltr">
                    {money(type.hourlyRateMinor, settings.currencySymbol, settings.currencyDecimals)}
                  </td>
                  <td>{type.minMinutes} د</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted tiny">عدّل الأسعار من «الإعدادات» — تُحفظ في قاعدة البيانات وتظهر هنا.</p>
      </section>
    </div>
  )
}
