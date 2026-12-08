import { useEffect, useState } from 'react'

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

// Chrome fires beforeinstallprompt once it considers the portal installable.
// Keeping the event lets the app offer its own «ثبّت التطبيق» button instead of
// sending staff through the browser menu. Chrome stays quiet for a while after
// the first visit, inside embedded frames, and once the app is installed, so
// the button is always shown and falls back to the menu instructions.
let deferred: InstallPromptEvent | null = null
const listeners = new Set<() => void>()

function notify() {
  for (const listener of listeners) listener()
}

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault()
  deferred = event as InstallPromptEvent
  notify()
})

window.addEventListener('appinstalled', () => {
  deferred = null
  notify()
})

function runningInstalled() {
  if (typeof window === 'undefined') return false
  const modes = ['standalone', 'fullscreen', 'minimal-ui']
  if (modes.some((mode) => window.matchMedia(`(display-mode: ${mode})`).matches)) return true
  return (navigator as Navigator & { standalone?: boolean }).standalone === true
}

function isAppleHandheld() {
  const ua = navigator.userAgent
  if (/iPad|iPhone|iPod/.test(ua)) return true
  // iPadOS reports itself as a Mac; only a touch screen gives it away.
  return /Macintosh/.test(ua) && navigator.maxTouchPoints > 1
}

function useInstall() {
  const [available, setAvailable] = useState(deferred !== null)
  const [installed, setInstalled] = useState(runningInstalled)

  useEffect(() => {
    const sync = () => {
      setAvailable(deferred !== null)
      setInstalled(runningInstalled())
    }
    listeners.add(sync)
    sync()
    return () => {
      listeners.delete(sync)
    }
  }, [])

  async function install() {
    const event = deferred
    if (!event) return false
    // The event is single-use: hide the prompt path until Chrome offers another.
    deferred = null
    notify()
    await event.prompt()
    await event.userChoice.catch(() => null)
    return true
  }

  return { available, installed, install }
}

/** Where to find the install item in the browser this portal is open in. */
function hintSteps(): { lead: string; steps: string[] } {
  if (isAppleHandheld()) {
    return {
      lead: 'من iPhone أو iPad: افتح البوابة في Safari، ثم:',
      steps: ['اضغط زر المشاركة في شريط Safari.', 'اختر «إضافة إلى الشاشة الرئيسية».'],
    }
  }
  return {
    lead: 'من Chrome على الأندرويد أو الكمبيوتر:',
    steps: [
      'اضغط قائمة المتصفح الثلاث نقاط (⋮) أعلى الصفحة.',
      'اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».',
      'أكّد «تثبيت» فيظهر رمز RESPAWN على الشاشة الرئيسية.',
    ],
  }
}

function InstallHint({ onClose }: { onClose: () => void }) {
  const { lead, steps } = hintSteps()
  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="تثبيت التطبيق"
      onClick={onClose}
    >
      <div className="modal" onClick={(event) => event.stopPropagation()}>
        <div className="section-head">
          <h3>تثبيت البوابة على الهاتف</h3>
          <button className="quiet tiny-btn" onClick={onClose}>
            إغلاق
          </button>
        </div>
        <p className="muted">{lead}</p>
        <ol>
          {steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <p className="muted tiny">
          إن لم يظهر الخيار فافتح البوابة في Chrome مباشرة (وليس داخل تطبيق آخر) ثم أعد
          المحاولة.
        </p>
      </div>
    </div>
  )
}

export function InstallButton({ className = 'quiet' }: { className?: string }) {
  const { available, installed, install } = useInstall()
  const [hint, setHint] = useState(false)

  if (installed) return null

  return (
    <>
      <button
        className={className}
        onClick={() => {
          if (available) void install()
          else setHint(true)
        }}
      >
        ثبّت التطبيق
      </button>
      {hint && <InstallHint onClose={() => setHint(false)} />}
    </>
  )
}
