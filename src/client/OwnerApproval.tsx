import { createContext, useCallback, useContext, useState } from 'react'

// A money action above the owner's threshold needs the owner password. The
// dialog only collects it; the caller retries the same request exactly once, so
// a rejected request never writes anything before the approval.
type AskOwner = () => Promise<string | null>

const ApprovalContext = createContext<AskOwner>(async () => null)

export function useOwnerApproval(): AskOwner {
  return useContext(ApprovalContext)
}

export function OwnerApprovalProvider({ children }: { children: React.ReactNode }) {
  const [pending, setPending] = useState<{ resolve: (value: string | null) => void } | null>(
    null,
  )
  const [secret, setSecret] = useState('')

  const ask = useCallback<AskOwner>(
    () =>
      new Promise<string | null>((resolve) => {
        setSecret('')
        setPending({ resolve })
      }),
    [],
  )

  function finish(value: string | null) {
    pending?.resolve(value)
    setPending(null)
    setSecret('')
  }

  return (
    <ApprovalContext.Provider value={ask}>
      {children}
      {pending && (
        <div
          className="modal-backdrop approval-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="موافقة المالك"
        >
          <form
            className="modal"
            onSubmit={(event) => {
              event.preventDefault()
              if (secret) finish(secret)
            }}
          >
            <div className="section-head">
              <div>
                <h3>موافقة المالك مطلوبة</h3>
                <p className="muted tiny">
                  هذا الإجراء المالي يتجاوز الحد المسموح للمشرف. أدخل كلمة مرور المالك
                  لإتمامه. لن تُنفَّذ العملية قبل الموافقة.
                </p>
              </div>
            </div>

            <label>
              كلمة مرور المالك
              <input
                type="password"
                dir="ltr"
                autoComplete="current-password"
                value={secret}
                onChange={(event) => setSecret(event.target.value)}
                autoFocus
                required
              />
              <small>
                لا تُحفظ كلمة المرور. المحاولات الخاطئة تُقيَّد مؤقتًا بعد خمس محاولات.
              </small>
            </label>

            <div className="form-actions">
              <button type="button" className="quiet" onClick={() => finish(null)}>
                إلغاء
              </button>
              <button className="primary" disabled={!secret}>
                موافقة وإتمام العملية
              </button>
            </div>
          </form>
        </div>
      )}
    </ApprovalContext.Provider>
  )
}
