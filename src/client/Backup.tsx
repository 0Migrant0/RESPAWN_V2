import { useState } from 'react'
import type { BackupFile } from '../shared/types'
import { api, errorText, formatStamp } from './lib'
import { useActionLoader } from './ActionLoader'

export function BackupView() {
  const [info, setInfo] = useState<{ at: string; rows: number } | null>(null)
  const [file, setFile] = useState<{ name: string; backup: BackupFile } | null>(null)
  const [confirmText, setConfirmText] = useState('')
  const [busy, setBusy] = useState(false)
  const loader = useActionLoader()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  async function download() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const backup = await api<BackupFile>('/api/admin/backup')
      const rows = Object.values(backup.counts).reduce((sum, count) => sum + count, 0)
      const blob = new Blob([JSON.stringify(backup, null, 2)], {
        type: 'application/json',
      })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `respawn-backup-${backup.exportedAt.slice(0, 10)}.json`
      link.click()
      URL.revokeObjectURL(url)
      setInfo({ at: backup.exportedAt, rows })
      setNotice(`نُزّلت نسخة كاملة (${rows} سجلًا). احفظها خارج الجهاز.`)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  async function pick(event: React.ChangeEvent<HTMLInputElement>) {
    setError('')
    setNotice('')
    setConfirmText('')
    const chosen = event.target.files?.[0]
    if (!chosen) {
      setFile(null)
      return
    }
    if (chosen.size > 8 * 1024 * 1024) {
      setError('الملف أكبر من ٨ ميغابايت.')
      setFile(null)
      return
    }
    try {
      const backup = JSON.parse(await chosen.text()) as BackupFile
      if (backup?.app !== 'respawn-portal' || !backup.tables)
        throw new Error('هذا ليس ملف نسخة احتياطية من البوابة.')
      const rows = Object.values(backup.counts ?? {}).reduce((sum, count) => sum + count, 0)
      setFile({ name: chosen.name, backup })
      setNotice(`جاهز للاستعادة: ${rows} سجلًا من ${backup.exportedAt.slice(0, 10)}.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذّر قراءة الملف.')
      setFile(null)
    }
  }

  async function restore() {
    if (!file) return
    if (confirmText !== 'RESTORE') {
      setError('اكتب RESTORE بحروف كبيرة لتأكيد الاستعادة.')
      return
    }
    if (!window.confirm('سيُستبدل كل بيانات البوابة الحالية ببيانات هذه النسخة. متابعة؟'))
      return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await loader.run('جارٍ استعادة البيانات…', () =>
        api<{ rows: number }>('/api/admin/restore', {
          method: 'POST',
          body: JSON.stringify({ confirm: 'RESTORE', data: file.backup }),
        }),
        { note: 'نستبدل البيانات كاملة، أو لا يتغيّر شيء.' },
      )
      setNotice(`تمت الاستعادة (${result.rows} سجلًا). أعد تحميل الصفحة لرؤية البيانات.`)
      setFile(null)
      setConfirmText('')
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
            <h3>النسخ الاحتياطي</h3>
            <p className="muted tiny">
              ملف JSON واحد يضم الحسابات والإعدادات والأجهزة والطاولات والمنيو والحجوزات
              والجلسات والطلبات والمدفوعات والفواتير والكوبونات وسجل التدقيق.
            </p>
          </div>
          <button className="primary" onClick={() => void download()} disabled={busy}>
            {busy ? '…' : 'تنزيل نسخة'}
          </button>
        </div>
        {info && (
          <p className="muted tiny">
            آخر نسخة نُزّلت الآن: {formatStamp(info.at)} · {info.rows} سجلًا.
          </p>
        )}
        <p className="muted tiny">
          لا يُضمَّن ملف النسخة كوكي الأجهزة ولا جلسات الدخول الحالية.
        </p>
      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <h3>استعادة نسخة</h3>
            <p className="muted tiny">
              تُستبدل البيانات الحالية كاملة في عملية واحدة: إما تنجح كلها أو لا يتغيّر شيء.
              استخدمها عند نقل البوابة أو بعد فقدان البيانات فقط.
            </p>
          </div>
        </div>

        <label>
          ملف النسخة (.json)
          <input
            className="input"
            type="file"
            accept="application/json,.json"
            onChange={(event) => void pick(event)}
          />
        </label>

        {file && (
          <div className="stack" style={{ marginTop: 12 }}>
            <p className="muted tiny">
              الملف: <span dir="ltr">{file.name}</span> · صدّر في{' '}
              {formatStamp(file.backup.exportedAt)}.
            </p>
            <label>
              اكتب RESTORE للتأكيد
              <input
                className="input"
                dir="ltr"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="RESTORE"
              />
            </label>
            <button
              className="primary"
              onClick={() => void restore()}
              disabled={busy || confirmText !== 'RESTORE'}
            >
              {busy ? 'جارٍ الاستعادة…' : 'استبدال البيانات بهذه النسخة'}
            </button>
          </div>
        )}

        {notice && <p className="muted tiny" style={{ marginTop: 10 }}>{notice}</p>}
        {error && <p role="alert" className="error" style={{ marginTop: 10 }}>{error}</p>}
      </section>

      {loader.screen}
    </div>
  )
}
