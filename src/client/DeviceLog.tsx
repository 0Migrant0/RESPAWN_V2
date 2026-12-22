import { useCallback, useEffect, useMemo, useState } from 'react'
import type { LoginLogEntry, Role } from '../shared/types'
import { api, errorText, formatStamp, ROLE_AR } from './lib'

/** A short, honest reading of the stored user agent. */
function agentLabel(ua: string | null): string {
  if (!ua) return 'جهاز غير معروف'
  const os = /Android/i.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/i.test(ua)
      ? 'iOS'
      : /Windows/i.test(ua)
        ? 'Windows'
        : /Mac OS X|Macintosh/i.test(ua)
          ? 'macOS'
          : /Linux/i.test(ua)
            ? 'Linux'
            : 'نظام آخر'
  const browser = /Edg\//i.test(ua)
    ? 'Edge'
    : /OPR\//i.test(ua)
      ? 'Opera'
      : /Chrome\//i.test(ua)
        ? 'Chrome'
        : /Firefox\//i.test(ua)
          ? 'Firefox'
          : /Safari\//i.test(ua)
            ? 'Safari'
            : 'متصفح آخر'
  return `${browser} · ${os}`
}

type DeviceGroup = {
  key: string
  deviceId: string | null
  label: string
  ip: string | null
  entries: LoginLogEntry[]
  active: number
  lastSeenAt: string
  newDevice: boolean
}

type AccountGroup = {
  key: string
  name: string
  role: Role
  devices: DeviceGroup[]
  active: number
  lastSeenAt: string
}

/**
 * The sign-in log reads in three steps: one row per account, then the devices
 * that account used, then every sign-in on that device with the active ones
 * first. Accounts and devices with a live sign-in come first.
 */
function groupEntries(entries: LoginLogEntry[]): AccountGroup[] {
  const accounts = new Map<string, AccountGroup>()
  const devicesByAccount = new Map<string, Map<string, DeviceGroup>>()
  for (const entry of entries) {
    const accountKey = entry.staffId
    let account = accounts.get(accountKey)
    if (!account) {
      account = {
        key: accountKey,
        name: entry.staffName,
        role: entry.role,
        devices: [],
        active: 0,
        lastSeenAt: entry.lastSeenAt,
      }
      accounts.set(accountKey, account)
      devicesByAccount.set(accountKey, new Map())
    }
    const deviceMap = devicesByAccount.get(accountKey)!
    const deviceKey = entry.deviceId ?? `ua:${entry.userAgent ?? ''}`
    let device = deviceMap.get(deviceKey)
    if (!device) {
      const base = agentLabel(entry.userAgent)
      device = {
        key: deviceKey,
        deviceId: entry.deviceId,
        label: entry.deviceId ? base : `${base} · بدون معرّف`,
        ip: entry.ip,
        entries: [],
        active: 0,
        lastSeenAt: entry.lastSeenAt,
        newDevice: false,
      }
      deviceMap.set(deviceKey, device)
      account.devices.push(device)
    }
    device.entries.push(entry)
    if (entry.active) {
      device.active += 1
      account.active += 1
    }
    if (entry.newDevice) device.newDevice = true
    if (entry.lastSeenAt > device.lastSeenAt) device.lastSeenAt = entry.lastSeenAt
    if (entry.lastSeenAt > account.lastSeenAt) account.lastSeenAt = entry.lastSeenAt
  }
  const byActivity = (a: { active: number; lastSeenAt: string }, b: { active: number; lastSeenAt: string }) =>
    Number(b.active > 0) - Number(a.active > 0) || b.lastSeenAt.localeCompare(a.lastSeenAt)
  const list = [...accounts.values()]
  for (const account of list) account.devices.sort(byActivity)
  return list.sort(byActivity)
}

function ActivePill({ count }: { count: number }) {
  return count > 0 ? (
    <span className="pill on">{count} متصل الآن</span>
  ) : (
    <span className="tag">غير متصل</span>
  )
}

function SignInRow({
  entry,
  busy,
  onEnd,
}: {
  entry: LoginLogEntry
  busy?: boolean
  onEnd?: (entry: LoginLogEntry) => void
}) {
  return (
    <div className="signin-row">
      <span className="signin-main">
        <strong>دخول {formatStamp(entry.createdAt)}</strong>
        <small>
          آخر ظهور {formatStamp(entry.lastSeenAt)} · <span dir="ltr">{entry.ip || '—'}</span>
        </small>
      </span>
      <span className="signin-side">
        {onEnd ? (
          <button
            className="quiet tiny-btn danger"
            disabled={busy}
            onClick={() => onEnd(entry)}
          >
            {busy ? '…' : 'إنهاء'}
          </button>
        ) : (
          <span className="tag">منتهية</span>
        )}
      </span>
    </div>
  )
}

export function DeviceLogView() {
  const [entries, setEntries] = useState<LoginLogEntry[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [accountKey, setAccountKey] = useState<string | null>(null)
  const [deviceKey, setDeviceKey] = useState<string | null>(null)

  const load = useCallback(async () => {
    const result = await api<{ entries: LoginLogEntry[] }>('/api/admin/login-log')
    setEntries(result.entries)
  }, [])

  useEffect(() => {
    load().catch((e) => setError(errorText(e)))
  }, [load])

  const accounts = useMemo(() => groupEntries(entries ?? []), [entries])
  const activeCount = accounts.reduce((total, item) => total + item.active, 0)
  const account = accountKey ? accounts.find((item) => item.key === accountKey) ?? null : null
  const device = account && deviceKey ? account.devices.find((item) => item.key === deviceKey) ?? null : null
  const activeEntries = device ? device.entries.filter((entry) => entry.active) : []
  const endedEntries = device ? device.entries.filter((entry) => !entry.active) : []

  async function end(entry: LoginLogEntry) {
    if (!confirm(`إنهاء دخول ${entry.staffName} من هذا الجهاز؟`)) return
    setBusy(entry.id)
    setError('')
    try {
      await api(`/api/admin/login-log/${entry.id}/revoke`, { method: 'POST' })
      await load()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy('')
    }
  }

  if (error && !entries) return <p role="alert" className="error">{error}</p>
  if (!entries) return <p className="muted">جارٍ تحميل سجل الدخول…</p>

  return (
    <div className="stack-lg">
      <section className="card">
        {account && (
          <div className="signin-back">
            <button
              className="quiet tiny-btn"
              onClick={() => (device ? setDeviceKey(null) : setAccountKey(null))}
            >
              → {device ? `أجهزة ${account.name}` : 'الحسابات'}
            </button>
          </div>
        )}
        <div className="section-head">
          <div>
            {device ? (
              <>
                <h3 dir="auto">{device.label}</h3>
                <p className="muted tiny">
                  {account!.name}
                  {device.deviceId && (
                    <>
                      {' · '}
                      <span dir="ltr">{device.deviceId.slice(0, 8)}</span>
                    </>
                  )}
                  {' · '}
                  <span dir="ltr">{device.ip || '—'}</span>
                  {' · آخر ظهور '}
                  {formatStamp(device.lastSeenAt)}
                </p>
              </>
            ) : account ? (
              <>
                <h3>{account.name}</h3>
                <p className="muted tiny">
                  {ROLE_AR[account.role]} · {account.devices.length} جهاز · {account.active} متصل الآن
                </p>
              </>
            ) : (
              <>
                <h3>سجل الدخول والأجهزة</h3>
                <p className="muted tiny">
                  كل دخول يُسجَّل باسم صاحبه ومن الجهاز الذي جاء منه. المتصفح لا يسمح بقراءة عنوان
                  MAC، لذا يضع الخادم معرّفًا موقّعًا لكل جهاز في كوكي لا يستطيع المتصفح قراءته أو
                  تزييفه، ويُحفظ مع النظام و IP — يكفي لتمييز الأجهزة ومعرفة من أعطى حسابه لغيره.
                  تظهر هذه الشاشة للمالك فقط.
                </p>
              </>
            )}
          </div>
          {!account && <span className="pill">{activeCount} متصل الآن</span>}
        </div>
        {error && <p role="alert" className="error tiny">{error}</p>}

        {device ? (
          <>
            <span className="signin-group-title">الجلسات النشطة</span>
            {activeEntries.length ? (
              <div className="signin-list">
                {activeEntries.map((entry) => (
                  <SignInRow
                    key={entry.id}
                    entry={entry}
                    busy={busy === entry.id}
                    onEnd={(item) => void end(item)}
                  />
                ))}
              </div>
            ) : (
              <p className="muted tiny">لا توجد جلسات نشطة على هذا الجهاز.</p>
            )}
            {endedEntries.length > 0 && (
              <>
                <span className="signin-group-title">جلسات منتهية</span>
                <div className="signin-list">
                  {endedEntries.map((entry) => (
                    <SignInRow key={entry.id} entry={entry} />
                  ))}
                </div>
              </>
            )}
          </>
        ) : account ? (
          account.devices.length ? (
            <div className="signin-list">
              {account.devices.map((item) => (
                <button
                  key={item.key}
                  className="signin-row"
                  onClick={() => setDeviceKey(item.key)}
                >
                  <span className="signin-main">
                    <strong dir="auto">{item.label}</strong>
                    <small>
                      {item.deviceId && (
                        <>
                          <span dir="ltr">{item.deviceId.slice(0, 8)}</span>
                          {' · '}
                        </>
                      )}
                      <span dir="ltr">{item.ip || '—'}</span>
                      {' · آخر ظهور '}
                      {formatStamp(item.lastSeenAt)}
                    </small>
                  </span>
                  <span className="signin-side">
                    {item.newDevice && <span className="pill warn">جهاز جديد</span>}
                    <ActivePill count={item.active} />
                    <span className="signin-arrow" aria-hidden="true">←</span>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p className="muted tiny">لا توجد أجهزة مسجّلة لهذا الحساب.</p>
          )
        ) : accounts.length ? (
          <div className="signin-list">
            {accounts.map((item) => (
              <button
                key={item.key}
                className="signin-row"
                onClick={() => {
                  setAccountKey(item.key)
                  setDeviceKey(null)
                }}
              >
                <span className="signin-main">
                  <strong>
                    {item.name}{' '}
                    <small className="cell-muted">· {ROLE_AR[item.role]}</small>
                  </strong>
                  <small>
                    {item.devices.length} جهاز · آخر ظهور {formatStamp(item.lastSeenAt)}
                  </small>
                </span>
                <span className="signin-side">
                  <ActivePill count={item.active} />
                  <span className="signin-arrow" aria-hidden="true">←</span>
                </span>
              </button>
            ))}
          </div>
        ) : (
          <p className="muted tiny">لا عمليات دخول بعد.</p>
        )}
        <p className="muted tiny">آخر ٢٠٠ عملية دخول — تشمل دخولك أنت.</p>
      </section>
    </div>
  )
}
