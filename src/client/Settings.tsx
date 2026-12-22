import { useEffect, useState } from 'react'
import type { Catalog } from '../shared/types'
import {
  api,
  ApiError,
  errorText,
  loyaltyTriggerHelp,
  loyaltyTriggerTitle,
  toMajor,
  toMinor,
} from './lib'
import { useActionLoader } from './ActionLoader'

// Matches the worker limit, so an oversized QR fails here before any upload.
const QR_MAX_BYTES = 300 * 1024

export function SettingsView({
  onSessionChanged,
  isOwner,
}: {
  onSessionChanged: () => Promise<void>
  isOwner: boolean
}) {
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const [busy, setBusy] = useState(false)
  const loader = useActionLoader()

  const [cafeName, setCafeName] = useState('')
  const [currency, setCurrency] = useState('')
  const [symbol, setSymbol] = useState('')
  const [decimals, setDecimals] = useState('0')
  const [timezone, setTimezone] = useState('')
  const [approval, setApproval] = useState('')
  const [walletName, setWalletName] = useState('')
  const [walletAddress, setWalletAddress] = useState('')
  const [hasQr, setHasQr] = useState(false)
  const [qrVersion, setQrVersion] = useState(0)
  const [loyalty, setLoyalty] = useState({
    enabled: false,
    goal: '80',
    trigger: 'honored' as 'honored' | 'created',
    kind: 'percent' as 'percent' | 'fixed',
    percent: '10',
    amount: '0',
  })

  useEffect(() => {
    let live = true
    api<Catalog>('/api/admin/catalog')
      .then((result) => {
        if (!live) return
        setCatalog(result)
        const s = result.settings
        setCafeName(s.cafeName)
        setCurrency(s.currency)
        setSymbol(s.currencySymbol)
        setDecimals(String(s.currencyDecimals))
        setTimezone(s.timezone)
        setApproval(toMajor(s.approvalThresholdMinor, s.currencyDecimals))
        setWalletName(s.ewalletName ?? '')
        setWalletAddress(s.ewalletAddress ?? '')
        setHasQr(s.hasQr)
        setLoyalty({
          enabled: s.loyaltyEnabled,
          goal: String(s.loyaltyStampGoal),
          trigger: s.loyaltyStampTrigger,
          kind: s.loyaltyRewardKind,
          percent: String(s.loyaltyRewardBp / 100),
          amount: toMajor(s.loyaltyRewardMinor, s.currencyDecimals),
        })
      })
      .catch((e) => live && setError(errorText(e)))
    return () => {
      live = false
    }
  }, [])

  if (error) return <p role="alert" className="error">{error}</p>
  if (!catalog) return <p className="muted">جارٍ تحميل الإعدادات…</p>

  const prefix = `${currency || 'SYP'} · ${symbol || 'ل.س'}`

  async function saveSettings(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setSaved('')
    try {
      const approvalThresholdMinor = toMinor(approval, Number(decimals))
      if (isOwner && approvalThresholdMinor < 0)
        throw new Error('أدخل حد موافقة صالحًا، أو ٠ لتعطيل الشرط.')
      await loader.run('جارٍ حفظ الإعدادات…', async () => {
        await api('/api/settings', {
          method: 'PATCH',
          body: JSON.stringify({
            cafeName,
            currency,
            currencySymbol: symbol,
            currencyDecimals: Number(decimals),
            timezone,
            ewalletName: walletName,
            ewalletAddress: walletAddress,
            ...(isOwner ? { approvalThresholdMinor } : {}),
          }),
        })
        await onSessionChanged()
      }, { note: 'نحفظ هوية النشاط والعملة والمحفظة.' })
      setSaved('تم حفظ الإعدادات.')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  async function saveLoyalty() {
    setBusy(true)
    setError('')
    setSaved('')
    try {
      const percent = Number(loyalty.percent)
      const stampGoal = Number(loyalty.goal)
      const rewardBp = Number.isFinite(percent) && percent > 0 ? Math.round(percent * 100) : 1000
      const rewardMinor = toMinor(loyalty.amount, Number(decimals))
      if (!Number.isInteger(stampGoal) || stampGoal < 1 || stampGoal > 1000)
        throw new Error('عدد نقاط البطاقة يجب أن يكون بين ١ و ١٠٠٠.')
      if (loyalty.kind === 'percent' && (rewardBp < 100 || rewardBp > 10000))
        throw new Error('أدخل نسبة خصم بين ١٪ و ١٠٠٪.')
      if (loyalty.kind === 'fixed' && rewardMinor < 1)
        throw new Error('أدخل قيمة خصم أكبر من صفر.')
      await loader.run('جارٍ حفظ إعدادات الولاء…', async () => {
        await api('/api/loyalty/settings', {
          method: 'PATCH',
          body: JSON.stringify({
            enabled: loyalty.enabled,
            stampGoal,
            stampTrigger: loyalty.trigger,
            rewardKind: loyalty.kind,
            rewardBp,
            rewardMinor,
          }),
        })
      }, { note: 'نحفظ نقاط البطاقة ونوع المكافأة.' })
      setSaved('تم حفظ إعدادات الولاء.')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  async function uploadQr(file: File | null) {
    if (!file) return
    setError('')
    setSaved('')
    if (file.size > QR_MAX_BYTES) {
      const size = Math.ceil(file.size / 1024).toLocaleString('ar-SY')
      setError(`حجم الصورة ${size} كيلوبايت، والحد الأقصى ٣٠٠ كيلوبايت. اختر صورة أصغر ثم ارفعها.`)
      return
    }
    setBusy(true)
    const form = new FormData()
    form.append('file', file)
    try {
      const response = await fetch('/api/settings/ewallet-qr', { method: 'POST', body: form })
      const body = await response.json().catch(() => null)
      if (!response.ok)
        throw new ApiError(
          body?.error?.message || 'تعذّر رفع الصورة.',
          body?.error?.code || 'unknown',
          body?.error?.details ?? null,
        )
      setHasQr(true)
      setQrVersion((value) => value + 1)
      setSaved('تم رفع رمز QR.')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  async function removeQr() {
    setBusy(true)
    setError('')
    try {
      await loader.run('جارٍ إزالة رمز QR…', async () => {
        await api('/api/settings/ewallet-qr', { method: 'DELETE' })
      }, { note: 'نمسح صورة رمز المحفظة.' })
      setHasQr(false)
      setQrVersion((value) => value + 1)
      setSaved('تمت إزالة رمز QR.')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack-lg">
      {saved && <p className="notice">{saved}</p>}
      {error && <p role="alert" className="error">{error}</p>}

      <form className="card" onSubmit={saveSettings}>
        <div className="section-head">
          <div>
            <h3>هوية النشاط والعملة</h3>
            <p className="muted tiny">هذه القيم تحدد الأسعار والفواتير والتقارير.</p>
          </div>
          <span className="pill" dir="ltr">{prefix}</span>
        </div>
        <div className="form-grid">
          <label className="wide">
            اسم النشاط
            <input value={cafeName} onChange={(e) => setCafeName(e.target.value)} required />
          </label>
          <label>
            رمز العملة
            <input
              dir="ltr"
              maxLength={4}
              value={currency}
              onChange={(e) => setCurrency(e.target.value.toUpperCase())}
              required
            />
            <small>ثلاثة أحرف، مثل SYP.</small>
          </label>
          <label>
            رمز العرض
            <input value={symbol} maxLength={6} onChange={(e) => setSymbol(e.target.value)} required />
          </label>
          <div className="field">
            المنازل العشرية
            <select
              className="select"
              aria-label="المنازل العشرية"
              value={decimals}
              onChange={(e) => setDecimals(e.target.value)}
            >
              <option value="0">٠ — ليرة كاملة</option>
              <option value="1">١</option>
              <option value="2">٢ — قروش</option>
            </select>
          </div>
          <label>
            المنطقة الزمنية
            <input dir="ltr" value={timezone} onChange={(e) => setTimezone(e.target.value)} required />
            <small>منطقة IANA، مثل Asia/Damascus.</small>
          </label>
          {isOwner && (
            <label>
              حد موافقة المالك
              <input
                dir="ltr"
                type="number"
                min={0}
                step={decimals === '0' ? '1' : '0.01'}
                value={approval}
                onChange={(e) => setApproval(e.target.value)}
              />
              <small>
                أي استرجاع أو إلغاء بهذا المبلغ أو أكثر يتطلب كلمة مرور المالك. ٠ يعطّل الشرط.
              </small>
            </label>
          )}
        </div>
        <div className="form-actions">
          <button className="primary" disabled={busy}>حفظ الإعدادات</button>
        </div>
      </form>

      <section className="card">
        <div className="section-head">
          <div>
            <h3>المحفظة الإلكترونية</h3>
            <p className="muted tiny">
              يظهر العنوان ورمز QR عند اختيار الدفع بالمحفظة في الجلسات والطلبات.
            </p>
          </div>
          <span className={hasQr ? 'pill on' : 'pill'}>{hasQr ? 'QR مرفوع' : 'بدون QR'}</span>
        </div>
        <div className="form-grid">
          <label>
            اسم المحفظة
            <input
              value={walletName}
              maxLength={60}
              placeholder="مثال: Syriatel Cash"
              onChange={(e) => setWalletName(e.target.value)}
            />
          </label>
          <label className="wide">
            عنوان المحفظة
            <input
              className="ph-ar"
              dir="ltr"
              maxLength={120}
              value={walletAddress}
              placeholder="رقم المحفظة أو معرّف الدفع"
              onChange={(e) => setWalletAddress(e.target.value)}
            />
          </label>
        </div>
        <p className="muted tiny">احفظ الإعدادات بعد تعديل الاسم أو العنوان.</p>

        <div className="qr-block">
          {hasQr ? (
            <img
              className="qr-preview"
              src={`/api/settings/ewallet-qr?v=${qrVersion}`}
              alt="رمز QR للمحفظة"
            />
          ) : (
            <div className="qr-preview empty-qr">لا رمز QR</div>
          )}
          <div className="qr-actions">
            <label className="file-label">
              رفع صورة QR
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => void uploadQr(e.target.files?.[0] ?? null)}
              />
            </label>
            <small className="muted tiny">PNG أو JPEG أو WebP، حتى ٣٠٠ كيلوبايت.</small>
            {hasQr && (
              <button className="quiet danger" type="button" onClick={() => void removeQr()} disabled={busy}>
                إزالة رمز QR
              </button>
            )}
          </div>
        </div>
      </section>

      {isOwner && (
        <section className="card">
          <div className="section-head">
            <div>
              <h3>برنامج الولاء</h3>
              <p className="muted tiny">
                بطاقة نقاط: الجلسة تمنح ١٠ نقاط ونقطة عن كل ساعة بعد الأولى، والحجز يحتسب
                نقاطه مرة واحدة، وعند اكتمال البطاقة يحصل العميل على خصم في فاتورة جلسة أو
                طلب. البرنامج متوقف حتى تشغّله هنا.
              </p>
            </div>
            <span className={loyalty.enabled ? 'pill on' : 'pill warn'}>
              {loyalty.enabled ? 'مفعّل' : 'متوقف'}
            </span>
          </div>
          <label className="toggle-row">
            <input
              type="checkbox"
              checked={loyalty.enabled}
              onChange={(event) => setLoyalty({ ...loyalty, enabled: event.target.checked })}
            />
            <span>
              <strong>تشغيل برنامج الولاء</strong>
              <small className="muted tiny">
                عند الإيقاف تبقى البطاقات والنقاط والمكافآت محفوظة، ولا نقاط جديدة ولا استبدال.
              </small>
            </span>
          </label>
          <div className="form-grid">
            <label>
              نقاط إكمال البطاقة
              <input
                dir="ltr"
                type="number"
                min={1}
                max={1000}
                step={1}
                value={loyalty.goal}
                onChange={(event) => setLoyalty({ ...loyalty, goal: event.target.value })}
              />
              <small>بعد هذا العدد من النقاط تصبح البطاقة كاملة ويأخذ العميل مكافأة.</small>
            </label>
            <div className="field">
              متى يحتسب الحجز نقاطه
              <select
                className="select"
                aria-label="متى يحتسب الحجز نقاطه"
                value={loyalty.trigger}
                onChange={(event) =>
                  setLoyalty({
                    ...loyalty,
                    trigger: event.target.value === 'created' ? 'created' : 'honored',
                  })
                }
              >
                <option value="honored">{loyaltyTriggerTitle('honored')} (الموصى به)</option>
                <option value="created">{loyaltyTriggerTitle('created')}</option>
              </select>
              <small>{loyaltyTriggerHelp(loyalty.trigger)}</small>
            </div>
            <div className="field">
              نوع المكافأة
              <select
                className="select"
                aria-label="نوع المكافأة"
                value={loyalty.kind}
                onChange={(event) =>
                  setLoyalty({
                    ...loyalty,
                    kind: event.target.value === 'fixed' ? 'fixed' : 'percent',
                  })
                }
              >
                <option value="percent">نسبة من الفاتورة</option>
                <option value="fixed">مبلغ ثابت</option>
              </select>
            </div>
            <label>
              نسبة الخصم (%)
              <input
                dir="ltr"
                type="number"
                min={1}
                max={100}
                step={1}
                value={loyalty.percent}
                onChange={(event) => setLoyalty({ ...loyalty, percent: event.target.value })}
              />
              <small>يُستخدم عند اختيار «نسبة من الفاتورة».</small>
            </label>
            <label>
              مبلغ الخصم الثابت
              <input
                dir="ltr"
                type="number"
                min={0}
                step={Number(decimals) === 0 ? '1' : '0.01'}
                value={loyalty.amount}
                onChange={(event) => setLoyalty({ ...loyalty, amount: event.target.value })}
              />
              <small>يُستخدم عند اختيار «مبلغ ثابت»، ولا يتجاوز إجمالي الفاتورة.</small>
            </label>
          </div>
          <p className="muted tiny">
            مثال: كل {loyalty.goal || '0'} نقطة مكتملة ={' '}
            {loyalty.kind === 'percent'
              ? `خصم ${loyalty.percent || '0'}% على فاتورة واحدة`
              : `خصم ${loyalty.amount || '0'} ${symbol || 'ل.س'} على فاتورة واحدة`}
            ، ويُستخدم في جلسة أو طلب قبل التحصيل.
          </p>
          <div className="form-actions">
            <button
              className="primary"
              type="button"
              onClick={() => void saveLoyalty()}
              disabled={busy}
            >
              حفظ إعدادات الولاء
            </button>
          </div>
        </section>
      )}

      {loader.screen}
    </div>
  )
}
