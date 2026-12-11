import { useEffect, useId, useRef, useState } from 'react'
import type { LoyaltyBoard, LoyaltyCustomer } from '../shared/types'
import { api, errorText } from './lib'
import { nameKey } from '../shared/names'

/**
 * The one card field the desk forms share. Typing a name, a phone number or a
 * card code looks the customer up in the loyalty programme, so nobody has to
 * remember a code the card carries. Picking a suggestion fills the code (what
 * the server needs) and hands the whole customer back for forms that also keep
 * a name and a phone.
 */
export function CustomerCardField({
  value,
  onChange,
  onPick,
  label = 'بطاقة الولاء (اختياري)',
  hint,
  autoName,
  createFrom,
}: {
  value: string
  onChange: (code: string) => void
  onPick?: (customer: LoyaltyCustomer) => void
  label?: string
  hint?: string
  /**
   * The name field beside this one. When that name is a customer the programme
   * already knows, the card fills itself; a name that is not enrolled leaves
   * the field alone.
   */
  autoName?: string
  /**
   * The name to issue a new card for when the search matches nothing: the desk
   * can enrol the customer here instead of leaving the form for the card page.
   */
  createFrom?: { name: string; phone?: string }
}) {
  const listId = useId()
  const [matches, setMatches] = useState<LoyaltyCustomer[]>([])
  const [goal, setGoal] = useState(0)
  // Issuing a card by hand is the owner's exception; the server refuses it too.
  const [canIssue, setCanIssue] = useState(false)
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState('')
  const [linked, setLinked] = useState('')
  const query = value.trim()
  // The code this field filled by itself, so a later name can replace it while
  // a code typed by hand is never overwritten.
  const autoCode = useRef('')
  const valueRef = useRef(value)
  valueRef.current = value

  useEffect(() => {
    const wanted = autoName?.trim() ?? ''
    if (wanted.length < 2) return
    if (valueRef.current.trim() && valueRef.current !== autoCode.current) return
    let live = true
    const timer = setTimeout(() => {
      api<LoyaltyBoard>(`/api/loyalty?q=${encodeURIComponent(wanted)}`)
        .then((result) => {
          if (!live) return
          const found = result.customers.find(
            (customer) =>
              customer.status === 'active' &&
              nameKey(customer.name) === nameKey(wanted),
          )
          if (found) {
            autoCode.current = found.cardCode
            onChange(found.cardCode)
            onPick?.(found)
          } else if (valueRef.current === autoCode.current) {
            autoCode.current = ''
            onChange('')
          }
        })
        .catch(() => undefined)
    }, 300)
    return () => {
      live = false
      clearTimeout(timer)
    }
    // Only a new name triggers the lookup; typing in the card field does not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoName])
  // A typed name with no card behind it is a customer the programme does not
  // know yet. A card code or a phone number is not a name, so those never
  // become the new card's name — the form's own name is used instead.
  const looksLikeName = /^\p{L}[\p{L}\s'.-]*$/u.test(query)
  const createName = (looksLikeName ? query : createFrom?.name ?? '').trim()

  // Same search the loyalty desk uses, trimmed to a shortlist. A code typed in
  // full matches itself, so it is filtered out and the list closes.
  useEffect(() => {
    if (query.length < 2) {
      setMatches([])
      setLoading(false)
      return
    }
    let live = true
    setLoading(true)
    const timer = setTimeout(() => {
      api<LoyaltyBoard>(`/api/loyalty?q=${encodeURIComponent(query)}`)
        .then((result) => {
          if (!live) return
          setGoal(result.program.stampGoal)
          setCanIssue(result.canAdjust)
          setMatches(
            result.customers
              .filter((customer) => customer.cardCode.toUpperCase() !== query.toUpperCase())
              .slice(0, 6),
          )
        })
        .catch(() => live && setMatches([]))
        .finally(() => live && setLoading(false))
    }, 260)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [query])

  async function createCard() {
    if (!createFrom || createName.length < 2) return
    setCreating(true)
    setCreateError('')
    setLinked('')
    try {
      // The same name is the same customer at the desk: when the programme
      // already knows this name, its card is used instead of a second one, so
      // the stamps stay on one card and nobody retypes a code.
      const known = await api<LoyaltyBoard>(`/api/loyalty?q=${encodeURIComponent(createName)}`)
      const existing = known.customers.find(
        (customer) =>
          customer.status === 'active' &&
          nameKey(customer.name) === nameKey(createName),
      )
      if (existing) {
        onChange(existing.cardCode)
        onPick?.(existing)
        setLinked(
          `هذا الاسم مسجّل بالبطاقة ${existing.cardCode} — استُخدمت بدل إصدار بطاقة جديدة.`,
        )
        setMatches([])
        setOpen(false)
        return
      }
      const result = await api<{ customer: LoyaltyCustomer }>('/api/loyalty/customers', {
        method: 'POST',
        body: JSON.stringify({ name: createName, phone: createFrom.phone ?? '' }),
      })
      onChange(result.customer.cardCode)
      onPick?.(result.customer)
      setMatches([])
      setOpen(false)
    } catch (error) {
      setCreateError(errorText(error))
    } finally {
      setCreating(false)
    }
  }

  function pick(customer: LoyaltyCustomer) {
    onChange(customer.cardCode)
    onPick?.(customer)
    setMatches([])
    setOpen(false)
  }

  const visible = open && matches.length > 0
  const noMatch = open && !loading && query.length >= 2 && matches.length === 0

  return (
    <div className="card-field">
      <span>{label}</span>
      <input
        dir="ltr"
        role="combobox"
        aria-expanded={visible}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-label={label}
        autoComplete="off"
        value={value}
        maxLength={60}
        placeholder="الاسم أو الهاتف أو الرمز"
        // A code filled here is not typed by hand, so a new name may replace it.
        onKeyDownCapture={() => {
          autoCode.current = ''
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setOpen(false)
        }}
        onChange={(event) => {
          setOpen(true)
          onChange(event.target.value.toUpperCase())
        }}
      />
      {hint && <small>{hint}</small>}
      {visible && (
        <div className="card-field-list" role="listbox" id={listId} aria-label="بطاقات مطابقة">
          {matches.map((customer) => (
            <button
              key={customer.id}
              type="button"
              role="option"
              aria-selected={false}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(customer)}
            >
              <span>
                <strong>{customer.name}</strong>
                <small dir="ltr">
                  {customer.phone ? `${customer.phone} · ` : ''}
                  {customer.cardCode}
                  {customer.rewards > 0 ? ` · ${customer.rewards} مكافأة` : ''}
                </small>
              </span>
              <b dir="ltr">{customer.stamps}/{goal}</b>
            </button>
          ))}
        </div>
      )}
      {noMatch && <small className="muted">لا بطاقة مطابقة لهذا البحث.</small>}
      {noMatch && createFrom && canIssue && createName.length >= 2 && (
        <button
          type="button"
          className="quiet tiny-btn card-field-create"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => void createCard()}
          disabled={creating}
        >
          {creating ? 'جارٍ إصدار البطاقة…' : `إصدار بطاقة ولاء باسم «${createName}»`}
        </button>
      )}
      {linked && <small className="muted">{linked}</small>}
      {createError && <small className="error">{createError}</small>}
    </div>
  )
}
