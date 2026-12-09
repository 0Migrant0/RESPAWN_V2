import { useCallback, useEffect, useRef, useState } from 'react'

// A fast write must not blink the screen: it waits a moment before it shows,
// and then stays long enough to read as motion.
const SHOW_AFTER_MS = 180
const MIN_VISIBLE_MS = 520

type LoaderAction = { title: string; note: string }

export function ActionLoader({ title, note }: LoaderAction) {
  return (
    <div className="action-loader" role="status" aria-live="polite">
      <div className="action-loader-card">
        <div className="action-loader-stack" aria-hidden="true">
          {[0, 1, 2, 3].map((index) => (
            <span key={index} style={{ animationDelay: `${index * 0.12}s` }} />
          ))}
        </div>
        <strong>{title}</strong>
        {note && <p className="muted tiny">{note}</p>}
      </div>
    </div>
  )
}

type RunOptions = {
  note?: string
  // Runs when the screen leaves, in the same step, so the list behind it
  // changes only after the screen has gone.
  onDone?: () => void
}

// One loader for every save, edit and delete: the page shows `screen` and
// wraps its write in `run`, and the delay and minimum time are handled here.
export function useActionLoader() {
  const [action, setAction] = useState<LoaderAction | null>(null)
  const showTimer = useRef<number | null>(null)
  const shownAt = useRef(0)
  const started = useRef(false)

  useEffect(() => () => {
    if (showTimer.current !== null) window.clearTimeout(showTimer.current)
  }, [])

  async function run<T>(title: string, task: () => Promise<T>, options: RunOptions = {}): Promise<T> {
    const { note = '', onDone } = options
    // A second click during the delay must not start a second screen.
    if (started.current) return task()
    started.current = true
    showTimer.current = window.setTimeout(() => {
      showTimer.current = null
      shownAt.current = Date.now()
      setAction({ title, note })
    }, SHOW_AFTER_MS)

    try {
      return await task()
    } finally {
      if (showTimer.current !== null) {
        // The write was fast, so the screen never showed: no blink at all.
        window.clearTimeout(showTimer.current)
        showTimer.current = null
      } else {
        const left = MIN_VISIBLE_MS - (Date.now() - shownAt.current)
        if (left > 0) await new Promise((resolve) => window.setTimeout(resolve, left))
      }
      onDone?.()
      setAction(null)
      started.current = false
    }
  }

  const screen = action ? <ActionLoader title={action.title} note={action.note} /> : null
  return { run, screen, busy: action !== null }
}
