import { useCallback, useEffect, useState } from 'react'
import type { ManagedStaff, StaffStatus } from '../shared/types'
import { api, errorText, formatStamp, ROLE_AR, STAFF_STATUS_AR } from './lib'
import { useActionLoader } from './ActionLoader'

type RoleOption = 'admin' | 'employee'

const IDENTIFIER_AR: Record<RoleOption, string> = {
  admin: 'البريد الإلكتروني',
  employee: 'اسم المستخدم',
}

const SECRET_AR = (role: RoleOption, reset = false) =>
  role === 'admin'
    ? reset
      ? 'كلمة مرور جديدة'
      : 'كلمة المرور'
    : reset
      ? 'رمز جديد (PIN)'
      : 'الرمز (PIN)'

const SECRET_HINT = (role: RoleOption) => (role === 'admin' ? '٨ أحرف على الأقل.' : '٤ إلى ٨ أرقام.')

const STATUSES: StaffStatus[] = ['active', 'suspended', 'archived']

const when = (iso: string | null) => (iso ? formatStamp(iso) : 'لم يدخل بعد')

function PersonRow({
  person,
  canEdit,
  canDelete,
  onSaved,
}: {
  person: ManagedStaff
  canEdit: boolean
  canDelete: boolean
  onSaved: () => Promise<void>
}) {
  const initialRole: RoleOption = person.role === 'admin' ? 'admin' : 'employee'
  const [role, setRole] = useState<RoleOption>(initialRole)
  const [name, setName] = useState(person.fullName)
  const [phone, setPhone] = useState(person.phone ?? '')
  const [identifier, setIdentifier] = useState(person.email ?? person.username ?? '')
  const [status, setStatus] = useState<StaffStatus>(person.status)
  const [secret, setSecret] = useState('')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const loader = useActionLoader()

  // An admin sees the row but cannot change a manager's account.
  if (!canEdit)
    return (
      <div className="row-line">
        <div className="row-line-main">
          <strong className="row-line-name" title={person.fullName}>{person.fullName}</strong>
          <span className="row-line-meta">
            <span className="tag">{ROLE_AR[person.role]}</span>
            <span className="muted tiny row-line-id" dir="ltr">{person.email ?? person.username}</span>
            <span className="tag">{STAFF_STATUS_AR[person.status]}</span>
            {person.liveSessions > 0 && <span className="pill on">متصل الآن</span>}
            <span className="muted tiny row-line-when" dir="ltr">{when(person.lastLoginAt)}</span>
          </span>
        </div>
      </div>
    )

  const roleChanged = role !== initialRole

  async function save() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const payload: Record<string, unknown> = {
        fullName: name,
        role,
        phone,
        status,
        [role === 'admin' ? 'email' : 'username']: identifier,
      }
      if (secret) payload[role === 'admin' ? 'password' : 'pin'] = secret
      await loader.run('جارٍ حفظ الحساب…', async () => {
        await api(`/api/admin/staff/${person.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        })
        await onSaved()
      }, { note: `نحفظ بيانات ${name}.` })
      setSecret('')
      setNotice(status === 'active' ? 'تم الحفظ' : `الحساب الآن ${STAFF_STATUS_AR[status]}`)
      setEditing(false)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  // Removing an account keeps its history: only the sign-in and the row go.
  async function remove() {
    if (
      !confirm(
        `حذف حساب ${person.fullName}؟ يتوقف عن تسجيل الدخول ويختفي من القائمة، وتبقى الفواتير والدفعات والحركات باسمه. يمكن التراجع من سجل التدقيق سبعة أيام.`,
      )
    )
      return
    const reason = prompt('سبب حذف الحساب؟') || ''
    if (!reason.trim()) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await loader.run('جارٍ حذف الحساب…', async () => {
        await api(`/api/admin/staff/${person.id}`, {
          method: 'DELETE',
          body: JSON.stringify({ reason }),
        })
        await onSaved()
      }, { note: `نزيل حساب ${person.fullName}.` })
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
          <strong className="row-line-name" title={person.fullName}>{person.fullName}</strong>
          <span className="row-line-meta">
            <span className="tag">{ROLE_AR[person.role]}</span>
            <span className="muted tiny row-line-id" dir="ltr">{person.email ?? person.username}</span>
            <span className="tag">{STAFF_STATUS_AR[person.status]}</span>
            {person.liveSessions > 0 && <span className="pill on row-line-live">متصل الآن</span>}
            {person.locked && <span className="pill warn row-line-live">مقفل</span>}
            <span className="muted tiny row-line-when" dir="ltr">{when(person.lastLoginAt)}</span>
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
          {canDelete && (
            <button
              className="quiet tiny-btn danger"
              type="button"
              onClick={() => void remove()}
              disabled={busy}
            >
              {busy ? '…' : 'حذف'}
            </button>
          )}
        </div>
      </div>
      {notice && !editing && <p className="muted tiny">{notice}</p>}
      {error && !editing && <p role="alert" className="error tiny">{error}</p>}
      {editing && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={`تعديل حساب ${person.fullName}`}>
          <form
            className="modal"
            onSubmit={(event) => {
              event.preventDefault()
              void save()
            }}
          >
            <div className="section-head">
              <div>
                <h3>تعديل الحساب</h3>
                <p className="muted tiny">{person.fullName}</p>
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
                الاسم
                <input
                  className="input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </label>
              <label>
                الدور
                <select
                  className="select"
                  value={role}
                  onChange={(e) => setRole(e.target.value as RoleOption)}
                >
                  <option value="employee">موظف</option>
                  <option value="admin">مشرف</option>
                </select>
              </label>
              <label>
                {IDENTIFIER_AR[role]}
                <input
                  className="input ph-ar"
                  dir="ltr"
                  value={identifier}
                  placeholder={IDENTIFIER_AR[role]}
                  onChange={(e) => setIdentifier(e.target.value)}
                  required
                />
              </label>
              <label>
                الهاتف (اختياري)
                <input
                  className="input"
                  dir="ltr"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </label>
              <label>
                الحالة
                <select
                  className="select"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as StaffStatus)}
                >
                  {STATUSES.map((key) => (
                    <option key={key} value={key}>{STAFF_STATUS_AR[key]}</option>
                  ))}
                </select>
              </label>
              <label className="wide">
                {SECRET_AR(role, true)}
                <input
                  className="input ph-ar"
                  dir="ltr"
                  type="password"
                  autoComplete="new-password"
                  value={secret}
                  placeholder={SECRET_HINT(role)}
                  onChange={(e) => setSecret(e.target.value)}
                />
                <small>
                  {roleChanged
                    ? `تغيير الدور يحتاج ${SECRET_AR(role, true)} — اكتبها ثم احفظ.`
                    : `اتركه فارغًا ليبقى ${SECRET_AR(role)} كما هو، واكتب ${SECRET_AR(role, true)} لتغييره · ${SECRET_HINT(role)}`}
                  {' '}تغيير الدور أو إيقاف الحساب يخرجه من كل أجهزته.
                </small>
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
      {loader.screen}
    </>
  )
}

export function StaffView({ isOwner }: { isOwner: boolean }) {
  const [people, setPeople] = useState<ManagedStaff[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({
    role: 'employee' as RoleOption,
    fullName: '',
    phone: '',
    identifier: '',
    secret: '',
  })

  const load = useCallback(async () => {
    const result = await api<{ staff: ManagedStaff[] }>('/api/admin/staff')
    setPeople(result.staff)
  }, [])

  useEffect(() => {
    load().catch((e) => setError(errorText(e)))
  }, [load])

  async function add(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const payload: Record<string, unknown> = {
        role: form.role,
        fullName: form.fullName,
        phone: form.phone,
        [form.role === 'admin' ? 'email' : 'username']: form.identifier,
      }
      payload[form.role === 'admin' ? 'password' : 'pin'] = form.secret
      await api('/api/admin/staff', { method: 'POST', body: JSON.stringify(payload) })
      setForm({ role: form.role, fullName: '', phone: '', identifier: '', secret: '' })
      await load()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  if (error && !people) return <p role="alert" className="error">{error}</p>
  if (!people) return <p className="muted">جارٍ تحميل الحسابات…</p>

  const owner = people.find((person) => person.role === 'superadmin') ?? null
  const others = people.filter((person) => person.role !== 'superadmin')
  const active = others.filter((person) => person.status === 'active').length

  return (
    <div className="stack-lg">
      <section className="card">
        <div className="section-head">
          <div>
            <h3>الحسابات</h3>
            <p className="muted tiny">
              {isOwner
                ? 'أضف مشرفًا بالبريد وكلمة المرور، أو موظف صالة باسم مستخدم ورمز. كل عملية في البوابة تُسجَّل باسم صاحب الحساب، فلا أحد يحتاج حساب المالك.'
                : 'أضف موظفي الصالة هنا وتابع حساباتهم. العُهد والتعديل على حساب مشرف آخر أو المالك يبقى للمالك.'}
            </p>
          </div>
          <span className="pill">{active} نشط من {others.length}</span>
        </div>

        <form className="inline-form" onSubmit={add}>
          {isOwner && (
            <select
              className="select"
              value={form.role}
              aria-label="الدور"
              onChange={(e) => setForm({ ...form, role: e.target.value as RoleOption, identifier: '' })}
            >
              <option value="employee">موظف صالة</option>
              <option value="admin">مشرف</option>
            </select>
          )}
          <input
            className="input"
            placeholder="الاسم الكامل"
            value={form.fullName}
            onChange={(e) => setForm({ ...form, fullName: e.target.value })}
            required
          />
          <input
            className="input ph-ar"
            dir="ltr"
            placeholder={IDENTIFIER_AR[form.role]}
            value={form.identifier}
            onChange={(e) => setForm({ ...form, identifier: e.target.value })}
            required
          />
          <input
            className="input ph-ar"
            dir="ltr"
            type="password"
            autoComplete="new-password"
            placeholder={`${SECRET_AR(form.role)} — ${SECRET_HINT(form.role)}`}
            value={form.secret}
            onChange={(e) => setForm({ ...form, secret: e.target.value })}
            required
          />
          <input
            className="input ph-ar"
            dir="ltr"
            placeholder="الهاتف (اختياري)"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
          />
          <button className="primary" disabled={busy}>
            {busy ? '…' : 'إضافة حساب'}
          </button>
        </form>
        {error && <p role="alert" className="error tiny">{error}</p>}

        <div className="admin-list">
          {owner && (
            <div className="admin-row">
              <div className="admin-main">
                <span className="tag">{ROLE_AR.superadmin}</span>
                <strong>{owner.fullName}</strong>
                <span className="muted tiny" dir="ltr">{owner.email}</span>
                {isOwner && <span className="pill on">أنت</span>}
              </div>
            </div>
          )}
          {others.length ? (
            others.map((person) => (
                              <PersonRow
                  key={person.id}
                  person={person}
                  canEdit={isOwner || person.role === 'employee'}
                  canDelete={isOwner}
                  onSaved={load}
                />
            ))
          ) : (
            <p className="muted tiny">لا حسابات أخرى بعد — أضف أول موظف من الأعلى.</p>
          )}
        </div>
      </section>
    </div>
  )
}
