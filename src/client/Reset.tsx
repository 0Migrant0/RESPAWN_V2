import { useCallback, useEffect, useState } from 'react'
import { api, errorText } from './lib'

type ResetGroup = { id: string; ar: string; count: number }

export function ResetView() {
  const [groups, setGroups] = useState<ResetGroup[]>([])
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [confirmText, setConfirmText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    try {
      const data = await api<{ groups: ResetGroup[] }>('/api/admin/reset')
      setGroups(data.groups)
      setError('')
    } catch (e) {
      setError(errorText(e))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  function toggle(id: string) {
    setPicked((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function pickAll() {
    setPicked(new Set(groups.map((group) => group.id)))
  }

  function clearAll() {
    setPicked(new Set())
  }

  async function reset() {
    if (!picked.size) {
      setError('اختر نوع بيانات واحدًا على الأقل.')
      return
    }
    if (confirmText !== 'RESET') {
      setError('اكتب RESET بحروف كبيرة للتأكيد.')
      return
    }
    const names = groups
      .filter((group) => picked.has(group.id))
      .map((group) => `• ${group.ar}`)
      .join('\n')
    if (!window.confirm(`سيُحذف نهائيًا ما يلي:\n${names}\n\nلا يمكن الرجوع بعد الحذف. متابعة؟`))
      return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await api('/api/admin/reset', {
        method: 'POST',
        body: JSON.stringify({ confirm: 'RESET', groups: [...picked] }),
      })
      setNotice('تمت إعادة تعيين البيانات المختارة.')
      setPicked(new Set())
      setConfirmText('')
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
            <h3>إعادة تعيين البيانات</h3>
            <p className="muted tiny">
              اختر البيانات التي تريد حذفها. تبقى الحسابات والإعدادات والأجهزة والطاولات
              والمنيو كما هي. هذا الإجراء للمالك فقط ولا يمكن الرجوع عنه.
            </p>
          </div>
        </div>
        <div className="chips">
          <button type="button" className="chip-filter" onClick={pickAll} disabled={busy || !groups.length}>
            تحديد الكل
          </button>
          <button type="button" className="chip-filter" onClick={clearAll} disabled={busy || !picked.size}>
            مسح التحديد
          </button>
        </div>
        <div className="stack" style={{ marginTop: 12 }}>
          {groups.map((group) => (
            <label
              key={group.id}
              style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer' }}
            >
              <input
                type="checkbox"
                checked={picked.has(group.id)}
                onChange={() => toggle(group.id)}
                disabled={busy}
                style={{ marginTop: 3 }}
              />
              <span>
                {group.ar}{' '}
                <span className="pill" dir="ltr">{group.count}</span>
              </span>
            </label>
          ))}
        </div>
        {!groups.length && !error && <p className="muted tiny">جارٍ التحميل…</p>}
      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <h3>تأكيد إعادة التعيين</h3>
            <p className="muted tiny">
              اكتب <strong dir="ltr">RESET</strong> ثم اضغط الزر. سيُحذف المختار نهائيًا،
              ويُسجَّل الإجراء في سجل التدقيق.
            </p>
          </div>
        </div>
        <div className="inline-form">
          <input
            className="input"
            dir="ltr"
            placeholder="RESET"
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            disabled={busy}
            aria-label="اكتب RESET للتأكيد"
          />
          <button
            type="button"
            className="primary"
            onClick={() => void reset()}
            disabled={busy || !picked.size || confirmText !== 'RESET'}
          >
            {busy ? 'جارٍ إعادة التعيين…' : 'إعادة تعيين البيانات المختارة'}
          </button>
        </div>
        {notice && <p className="fin-notice" style={{ marginTop: 10 }}>{notice}</p>}
        {error && <p role="alert" className="error" style={{ marginTop: 10 }}>{error}</p>}
      </section>
    </div>
  )
}
