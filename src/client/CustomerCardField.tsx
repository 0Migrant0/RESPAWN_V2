import { useEffect, useId, useState } from 'react'
import type { LoyaltyBoard, LoyaltyCustomer } from '../shared/types'
import { api } from './lib'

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
}: {
  value: string
  onChange: (code: string) => void
  onPick?: (customer: LoyaltyCustomer) => void
  label?: string
  hint?: string
}) {
  const listId = useId()
  const [matches, setMatches] = useState<LoyaltyCustomer[]>([])
  const [goal, setGoal] = useState(0)
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const query = value.trim()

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
        placeholder="الاسم أو الهاتف أو LY-XXXX-XXXX"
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
    </div>
  )
}
