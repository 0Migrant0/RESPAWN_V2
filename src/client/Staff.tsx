import { useCallback, useEffect, useState } from 'react'
import type { ManagedStaff, StaffStatus } from '../shared/types'
import { api, errorText, formatStamp, ROLE_AR, STAFF_STATUS_AR } from './lib'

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
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // An admin sees the row but cannot change a manager's account.
  if (!canEdit)
    return (
      <div className="admin-row">
        <div className="admin-main">
          <span className="tag">{ROLE_AR[person.role]}</span>
          <strong>{person.fullName}</strong>
          <span className="muted tiny" dir="ltr">{person.email ?? person.username}</span>
          <span className="tag">{STAFF_STATUS_AR[person.status]}</span>
          {person.liveSessions > 0 && <span className="pill on">متصل الآن</span>}
          <span className="muted tiny" dir="ltr">{when(person.lastLoginAt)}</span>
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
      await api(`/api/admin/staff/${person.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      })
      setSecret('')
      setNotice(status === 'active' ? 'تم الحفظ' : `الحساب الآن ${STAFF_STATUS_AR[status]}`)
      await onSaved()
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
      await api(`/api/admin/staff/${person.id}`, {
        method: 'DELETE',
        body: JSON.stringify({ reason }),
      })
      await onSaved()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="admin-row staff-row">
      <div className="admin-main">
        <span className="tag">{ROLE_AR[person.role]}</span>
        <input
          className="input compact staff-name"
          value={name}
          aria-label="اسم الموظف"
          onChange={(e) => setName(e.target.value)}
        />
        <select
          className="select compact"
          value={role}
          aria-label="الدور"
          onChange={(e) => setRole(e.target.value as RoleOption)}
        >
          <option value="employee">موظف</option>
          <option value="admin">مشرف</option>
        </select>
        <input
          className="input compact staff-id"
          dir="ltr"
          value={identifier}
          aria-label={IDENTIFIER_AR[role]}
          placeholder={IDENTIFIER_AR[role]}
          onChange={(e) => setIdentifier(e.target.value)}
        />
        <input
          className="input compact"
          dir="ltr"
          value={phone}
          aria-label="الهاتف"
          placeholder="الهاتف (اختياري)"
          onChange={(e) => setPhone(e.target.value)}
        />
        <select
          className="select compact"
          value={status}
          aria-label="حالة الحساب"
          onChange={(e) => setStatus(e.target.value as StaffStatus)}
        >
          {STATUSES.map((key) => (
            <option key={key} value={key}>
              {STAFF_STATUS_AR[key]}
            </option>
          ))}
        </select>
        <input
          className="input compact staff-secret"
          dir="ltr"
          type="password"
          autoComplete="new-password"
          value={secret}
          aria-label={SECRET_AR(role, true)}
          placeholder={SECRET_AR(role, true)}
          onChange={(e) => setSecret(e.target.value)}
        />
        <button className="primary tiny-btn" onClick={() => void save()} disabled={busy}>
          حفظ
        </button>
        {canDelete && (
          <button className="quiet tiny-btn danger" onClick={() => void remove()} disabled={busy}>
            حذف
          </button>
        )}
        {person.liveSessions > 0 && <span className="pill on">متصل الآن</span>}
        {person.locked && <span className="pill warn">مقفل</span>}
        <span className="muted tiny" dir="ltr">{when(person.lastLoginAt)}</span>
      </div>
      <p className="muted tiny staff-hint">
        {roleChanged
          ? `تغيير الدور يحتاج ${SECRET_AR(role, true)} — اكتبها في الحقل الفارغ ثم احفظ.`
          : `لتصفير ${SECRET_AR(role)}: اكتب ${SECRET_AR(role, true)} في الحقل الفارغ ثم احفظ · ${SECRET_HINT(role)}`}
        {' '}تصفير البيانات أو تغيير الدور أو إيقاف الحساب يخرجه من كل أجهزته.
      </p>
      {notice && <p className="muted tiny">{notice}</p>}
      {error && <p role="alert" className="error tiny">{error}</p>}
    </div>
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
            className="input"
            dir="ltr"
            placeholder={IDENTIFIER_AR[form.role]}
            value={form.identifier}
            onChange={(e) => setForm({ ...form, identifier: e.target.value })}
            required
          />
          <input
            className="input"
            dir="ltr"
            type="password"
            autoComplete="new-password"
            placeholder={`${SECRET_AR(form.role)} — ${SECRET_HINT(form.role)}`}
            value={form.secret}
            onChange={(e) => setForm({ ...form, secret: e.target.value })}
            required
          />
          <input
            className="input"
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
