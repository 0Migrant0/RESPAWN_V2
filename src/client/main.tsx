import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { SessionState, Staff } from '../shared/types'
import { Logo } from './Brand'
import { FloorView } from './Floor'
import { AdminView } from './Admin'
import { SettingsView } from './Settings'
import { SessionView } from './Session'
import { ReceiptView } from './Receipt'
import { ReceiptsView } from './Receipts'
import { BookingsView } from './Bookings'
import { QueueView } from './Queue'
import { StaffView } from './Staff'
import { MenuView } from './Menu'
import { OrdersView } from './Orders'
import { CouponsView } from './Coupons'
import { LoyaltyView } from './Loyalty'
import { DeviceLogView } from './DeviceLog'
import { AuditLogView } from './AuditLog'
import { BackupView } from './Backup'
import { OwnerApprovalProvider } from './OwnerApproval'
import { InstallButton } from './InstallApp'
import { ReportsView } from './Reports'
import {
  api,
  errorText,
  rememberSessionToken,
  ROLE_AR,
  SESSION_EXPIRED_EVENT,
  setBusinessTimeZone,
} from './lib'
import './style.css'

function Setup({ onDone }: { onDone: (staff: Staff, token: string) => void }) {
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const result = await api<{ staff: Staff; sessionToken: string }>('/api/setup', {
        method: 'POST',
        body: JSON.stringify({ fullName, email, password }),
      })
      onDone(result.staff, result.sessionToken)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="gate">
      <div className="gate-art" aria-hidden="true" />
      <div className="gate-card">
        <Logo />
        <p className="eyebrow">الإعداد الأول</p>
        <h1>أنشئ حساب المالك</h1>
        <p className="muted">
          حساب واحد فقط. يتحكّم بالأدوار والإعدادات وسجل التدقيق، ويضيف المشرفين والموظفين.
        </p>
        <form onSubmit={submit} className="stack">
          <label>
            الاسم الكامل
            <input value={fullName} onChange={(e) => setFullName(e.target.value)} required autoFocus />
          </label>
          <label>
            البريد الإلكتروني
            <input type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <label>
            كلمة المرور
            <input
              type="password"
              dir="ltr"
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <small>٨ أحرف على الأقل.</small>
          </label>
          {error && <p role="alert" className="error">{error}</p>}
          <button className="primary" disabled={busy}>
            {busy ? 'جارٍ الإنشاء…' : 'إنشاء حساب المالك'}
          </button>
        </form>
        <p className="muted tiny">يظهر هذا النموذج مرة واحدة فقط.</p>
      </div>
    </div>
  )
}

function Login({
  onDone,
  notice,
}: {
  onDone: (staff: Staff, token: string) => void
  notice?: string
}) {
  const [tab, setTab] = useState<'admin' | 'employee'>('admin')
  const [identifier, setIdentifier] = useState('')
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const result = await api<{ staff: Staff; sessionToken: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ provider: tab, identifier, secret }),
      })
      onDone(result.staff, result.sessionToken)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="gate">
      <div className="gate-art" aria-hidden="true" />
      <div className="gate-card">
        <Logo />
        <p className="eyebrow">بوابة الموظفين</p>
        <h1>تسجيل الدخول</h1>
        <div className="segmented" role="tablist" aria-label="نوع الحساب">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'admin'}
            className={tab === 'admin' ? 'active' : ''}
            onClick={() => {
              setTab('admin')
              setError('')
            }}
          >
            مدير
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'employee'}
            className={tab === 'employee' ? 'active' : ''}
            onClick={() => {
              setTab('employee')
              setError('')
            }}
          >
            موظف صالة
          </button>
        </div>
        {notice && !error && <p className="muted tiny">{notice}</p>}
        <form onSubmit={submit} className="stack">
          <label>
            {tab === 'admin' ? 'البريد الإلكتروني' : 'اسم المستخدم'}
            <input
              dir="ltr"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              autoComplete="username"
              required
              autoFocus
            />
          </label>
          <label>
            {tab === 'admin' ? 'كلمة المرور' : 'الرمز (PIN)'}
            <input
              type="password"
              dir="ltr"
              inputMode={tab === 'employee' ? 'numeric' : undefined}
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              autoComplete="current-password"
              required
            />
            <small>
              {tab === 'admin' ? 'المدراء والمالك يدخلون بالبريد وكلمة المرور.' : '٤ إلى ٨ أرقام.'}
            </small>
          </label>
          {error && <p role="alert" className="error">{error}</p>}
          <button className="primary" disabled={busy}>
            {busy ? 'جارٍ الدخول…' : 'دخول'}
          </button>
        </form>
        <p className="muted tiny">Respawn staff portal · v1.0 orders · coupons · reports</p>
      </div>
    </div>
  )
}

type NavGroup = 'ops' | 'manage' | 'owner'

type NavItem = {
  key: string
  ar: string
  en: string
  stage: number
  group: NavGroup
  roles?: Staff['role'][]
}

// The four screens a shift actually touches; the phone tab bar keeps them at
// thumb height and puts everything else behind "المزيد".
const DAILY_KEYS = ['floor', 'orders', 'queue', 'bookings', 'loyalty']

const NAV_GROUPS: { key: NavGroup; ar: string }[] = [
  { key: 'ops', ar: 'التشغيل' },
  { key: 'manage', ar: 'الإدارة' },
  { key: 'owner', ar: 'المالك' },
]

// Ordered by daily use: the floor first, then the back office, then owner-only records.
const NAV: NavItem[] = [
  { key: 'floor', ar: 'الصالة', en: 'Floor', stage: 1, group: 'ops' },
  { key: 'orders', ar: 'الطلبات', en: 'Orders', stage: 2, group: 'ops' },
  { key: 'queue', ar: 'الدور', en: 'Queue', stage: 4, group: 'ops' },
  { key: 'loyalty', ar: 'الولاء', en: 'Loyalty', stage: 9, group: 'ops' },
  { key: 'bookings', ar: 'الحجوزات', en: 'Bookings', stage: 4, group: 'ops' },
  { key: 'receipts', ar: 'الفواتير', en: 'Receipts', stage: 3, group: 'ops' },
  { key: 'admin', ar: 'الأجهزة', en: 'Devices', stage: 1, group: 'manage', roles: ['superadmin', 'admin'] },
  { key: 'menu', ar: 'المنيو', en: 'Menu', stage: 2, group: 'manage', roles: ['superadmin', 'admin'] },
  { key: 'coupons', ar: 'الكوبونات', en: 'Coupons', stage: 5, group: 'manage', roles: ['superadmin', 'admin'] },
  { key: 'staff', ar: 'الموظفون', en: 'Staff', stage: 1, group: 'manage', roles: ['superadmin', 'admin'] },
  { key: 'reports', ar: 'التقارير', en: 'Reports', stage: 7, group: 'manage', roles: ['superadmin', 'admin'] },
  { key: 'settings', ar: 'الإعدادات', en: 'Settings', stage: 1, group: 'manage', roles: ['superadmin', 'admin'] },
  { key: 'login-log', ar: 'سجل الدخول', en: 'Sign-ins', stage: 8, group: 'owner', roles: ['superadmin'] },
  { key: 'audit', ar: 'سجل التدقيق', en: 'Audit', stage: 8, group: 'owner', roles: ['superadmin'] },
  { key: 'backup', ar: 'النسخ الاحتياطي', en: 'Backup', stage: 8, group: 'owner', roles: ['superadmin'] },
]

function Shell({
  session,
  onSignOut,
  onRefresh,
}: {
  session: SessionState
  onSignOut: () => void
  onRefresh: () => Promise<void>
}) {
  const staff = session.staff!
  const items = NAV.filter((item) => !item.roles || item.roles.includes(staff.role))
  const groups = NAV_GROUPS.map((group) => ({
    ...group,
    items: items.filter((item) => item.group === group.key),
  })).filter((group) => group.items.length > 0)
  // Everyone lands on the floor; the rest of the tabs are grouped by purpose.
  const [view, setView] = useState('floor')
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [receiptId, setReceiptId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const daily = items.filter((item) => DAILY_KEYS.includes(item.key))
  const onTab = !sessionId && !receiptId

  // Every navigation starts at the top: a tab tapped at the bottom of a long
  // floor must not land half-way down the screen it opens.
  function startAtTop() {
    window.scrollTo({ top: 0 })
  }
  function go(key: string) {
    setView(key)
    setSessionId(null)
    setReceiptId(null)
    setMoreOpen(false)
    startAtTop()
  }
  function openSession(id: string) {
    setSessionId(id)
    startAtTop()
  }
  function openReceipt(id: string) {
    setReceiptId(id)
    startAtTop()
  }
  const current = NAV.find((item) => item.key === view) || NAV[0]
  const built = [
    'floor',
    'admin',
    'settings',
    'bookings',
    'queue',
    'staff',
    'menu',
    'receipts',
    'orders',
    'coupons',
    'loyalty',
    'reports',
    'login-log',
    'audit',
    'backup',
  ]

  async function signOut() {
    setBusy(true)
    try {
      await api('/api/auth/logout', { method: 'POST' })
    } finally {
      onSignOut()
    }
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <Logo small />
        <div className="who">
          <strong>{staff.fullName}</strong>
          <span className="pill">{ROLE_AR[staff.role]}</span>
        </div>
        <nav aria-label="أقسام البوابة">
          {groups.map((group) => (
            <div className="nav-group" role="group" aria-label={group.ar} key={group.key}>
              <span className="nav-group-label">{group.ar}</span>
              {group.items.map((item) => (
                <button
                  key={item.key}
                  className={view === item.key ? 'nav active' : 'nav'}
                  onClick={() => go(item.key)}
                >
                  <span>{item.ar}</span>
                  <small>{item.en}</small>
                </button>
              ))}
            </div>
          ))}
        </nav>
        <InstallButton />
        <button className="quiet" onClick={() => void signOut()} disabled={busy}>
          {busy ? '…' : 'تسجيل الخروج'}
        </button>
      </aside>
      <main className="main">
        <header className="topbar">
          <div>
            <h1>{receiptId ? 'الفاتورة' : sessionId ? 'الجلسة' : current.ar}</h1>
            <p className="muted tiny">
              {session.settings?.cafeName} ·{' '}
              {receiptId ? 'Receipt' : sessionId ? 'Session' : current.en}
            </p>
          </div>
          <span className="pill on" dir="ltr">
            {session.settings?.currency} · {session.settings?.currencySymbol}
          </span>
        </header>

        {receiptId ? (
          <ReceiptView receiptId={receiptId} onBack={() => setReceiptId(null)} />
        ) : sessionId ? (
          <SessionView
            sessionId={sessionId}
            onBack={() => setSessionId(null)}
            onReceipt={openReceipt}
          />
        ) : (
          <>
            {view === 'floor' && <FloorView onOpenSession={openSession} />}
            {view === 'admin' && <AdminView />}
            {view === 'settings' && (
              <SettingsView
                onSessionChanged={onRefresh}
                isOwner={staff.role === 'superadmin'}
              />
            )}
            {view === 'bookings' && (
              <BookingsView isOwner={staff.role === 'superadmin'} />
            )}
            {view === 'queue' && <QueueView />}
            {view === 'receipts' && (
              <ReceiptsView onOpen={openReceipt} isOwner={staff.role === 'superadmin'} />
            )}
            {view === 'menu' && <MenuView />}
            {view === 'staff' && <StaffView isOwner={staff.role === 'superadmin'} />}
            {view === 'orders' && <OrdersView onReceipt={openReceipt} />}
            {view === 'coupons' && <CouponsView />}
            {view === 'loyalty' && (
              <LoyaltyView
                canManage={staff.role !== 'employee'}
                isOwner={staff.role === 'superadmin'}
              />
            )}
            {view === 'reports' && <ReportsView />}
            {view === 'login-log' && <DeviceLogView />}
            {view === 'audit' && <AuditLogView />}
            {view === 'backup' && <BackupView />}
            {!built.includes(view) && (
              <section className="card empty">
                <span className="stage">المرحلة {current.stage}</span>
                <h3>{current.ar} تُبنى في المرحلة {current.stage}</h3>
                <p className="muted">
                  الأساس والصالة والجلسات وإدارة الأجهزة والإعدادات جاهزة. هذا القسم يصل في
                  المرحلة {current.stage}.
                </p>
              </section>
            )}
          </>
        )}
      </main>

      {/* Phone only (hidden by CSS above 560px): five daily screens, the rest
          behind المزيد, so nothing needs a sideways scroll to reach. */}
      <nav className="tabbar" aria-label="أقسام سريعة">
        {daily.map((item) => (
          <button
            key={item.key}
            className={view === item.key && onTab ? 'tab active' : 'tab'}
            onClick={() => go(item.key)}
          >
            {item.ar}
          </button>
        ))}
        <button
          className={moreOpen ? 'tab active' : 'tab'}
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen(true)}
        >
          المزيد
        </button>
      </nav>
      {moreOpen && (
        <div
          className="sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="كل الأقسام"
          onClick={() => setMoreOpen(false)}
        >
          <div className="sheet" onClick={(event) => event.stopPropagation()}>
            <div className="section-head">
              <h3>كل الأقسام</h3>
              <button className="quiet tiny-btn" onClick={() => setMoreOpen(false)}>إغلاق</button>
            </div>
            {groups.map((group) => (
              <div className="sheet-group" role="group" aria-label={group.ar} key={group.key}>
                <span>{group.ar}</span>
                <div className="sheet-grid">
                  {group.items.map((item) => (
                    <button
                      key={item.key}
                      className={view === item.key && onTab ? 'sheet-item active' : 'sheet-item'}
                      onClick={() => go(item.key)}
                    >
                      {item.ar}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <InstallButton className="quiet full" />
            <button className="quiet full" onClick={() => void signOut()} disabled={busy}>
              {busy ? '…' : 'تسجيل الخروج'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function App() {
  const [session, setSession] = useState<SessionState | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function loadSession() {
    const state = await api<SessionState>('/api/session')
    setSession(state)
    setBusinessTimeZone(state.settings?.timezone)
    return state
  }

  useEffect(() => {
    let live = true
    loadSession().catch((e) => live && setError(errorText(e)))
    return () => {
      live = false
    }
  }, [])

  // Any 401 while signed in means the stored credential is gone (expired,
  // revoked, or a browser that dropped the cookie): fall back to sign-in
  // instead of leaving every screen showing "Sign in to continue."
  useEffect(() => {
    const onExpired = () => {
      setSession((previous) => (previous ? { ...previous, staff: null } : previous))
      setNotice('انتهت الجلسة. سجّل الدخول من جديد.')
    }
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired)
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired)
  }, [])

  if (error)
    return (
      <div className="gate">
        <div className="gate-card">
          <Logo />
          <p role="alert" className="error">{error}</p>
          <button className="primary" onClick={() => location.reload()}>إعادة المحاولة</button>
        </div>
      </div>
    )
  if (!session)
    return (
      <div className="gate">
        <div className="gate-card"><Logo /><p className="muted">جارٍ التحميل…</p></div>
      </div>
    )
  if (session.setupRequired)
    return (
      <Setup
        onDone={(staff, token) => {
          rememberSessionToken(token)
          setNotice('')
          setSession((previous) => (previous ? { ...previous, staff } : previous))
        }}
      />
    )
  if (!session.staff)
    return (
      <Login
        notice={notice}
        onDone={(staff, token) => {
          rememberSessionToken(token)
          setNotice('')
          setSession((previous) => (previous ? { ...previous, staff } : previous))
        }}
      />
    )
  return (
    <Shell
      session={session}
      onSignOut={() => {
        rememberSessionToken(null)
        setSession({ ...session, staff: null })
      }}
      onRefresh={async () => {
        await loadSession()
      }}
    />
  )
}

createRoot(document.getElementById('root')!).render(
  <OwnerApprovalProvider>
    <App />
  </OwnerApprovalProvider>,
)

// Installed from Android's "Install app" menu, the portal opens standalone.
// The worker only keeps the shell and static assets; development is left
// unregistered so `bun run dev` never serves a cached bundle.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {
      /* installability does not depend on the worker */
    })
  })
}
