import { useCallback, useEffect, useState } from 'react'
import type { LoginLogEntry } from '../shared/types'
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

export function DeviceLogView() {
  const [entries, setEntries] = useState<LoginLogEntry[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')

  const load = useCallback(async () => {
    const result = await api<{ entries: LoginLogEntry[] }>('/api/admin/login-log')
    setEntries(result.entries)
  }, [])

  useEffect(() => {
    load().catch((e) => setError(errorText(e)))
  }, [load])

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
        <div className="section-head">
          <div>
            <h3>سجل الدخول والأجهزة</h3>
            <p className="muted tiny">
              كل دخول يُسجَّل باسم صاحبه ومن الجهاز الذي جاء منه. المتصفح لا يسمح بقراءة عنوان
              MAC، لذا يضع الخادم معرّفًا موقّعًا لكل جهاز في كوكي لا يستطيع المتصفح قراءته أو
              تزييفه، ويُحفظ مع النظام و IP — يكفي لتمييز الأجهزة ومعرفة من أعطى حسابه لغيره.
              تظهر هذه الشاشة للمالك فقط.
            </p>
          </div>
          <span className="pill">{entries.filter((entry) => entry.active).length} متصل الآن</span>
        </div>
        {error && <p role="alert" className="error tiny">{error}</p>}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>الموظف</th>
                <th>الجهاز</th>
                <th>IP</th>
                <th>الدخول</th>
                <th>آخر ظهور</th>
                <th>الحالة</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {entries.length ? (
                entries.map((entry) => (
                  <tr key={entry.id}>
                    <td>
                      <strong>{entry.staffName}</strong>
                      <small className="cell-muted"> · {ROLE_AR[entry.role]}</small>
                    </td>
                    <td>
                      <span dir="ltr">{agentLabel(entry.userAgent)}</span>
                      {entry.deviceId && (
                        <small className="cell-muted" dir="ltr">
                          {' '}· {entry.deviceId.slice(0, 8)}
                        </small>
                      )}
                      {entry.newDevice && <span className="pill warn">جهاز جديد</span>}
                    </td>
                    <td dir="ltr">{entry.ip || '—'}</td>
                    <td>{formatStamp(entry.createdAt)}</td>
                    <td>{formatStamp(entry.lastSeenAt)}</td>
                    <td>
                      {entry.active ? (
                        <span className="pill on">نشطة</span>
                      ) : (
                        <span className="tag">منتهية</span>
                      )}
                    </td>
                    <td>
                      {entry.active && (
                        <button
                          className="quiet tiny-btn danger"
                          disabled={busy === entry.id}
                          onClick={() => void end(entry)}
                        >
                          إنهاء
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={7} className="muted tiny">لا عمليات دخول بعد.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="muted tiny">آخر ٢٠٠ عملية دخول — تشمل دخولك أنت.</p>
      </section>
    </div>
  )
}
