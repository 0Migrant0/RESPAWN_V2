import { useEffect, useId, useState } from 'react'
import type { LoyaltyBoard, LoyaltyCustomer } from '../shared/types'
import { nameKey } from '../shared/names'
import { api } from './lib'

/**
 * The name typed at the desk is the one that enrols the customer, so the field
 * offers the names the programme already knows: «ro» lists «Roel» and picking
 * one keeps the exact spelling (and the same card) instead of a near miss.
 */
export function CustomerNameField({
  value,
  onChange,
  onPick,
  label,
  placeholder,
  maxLength = 80,
  autoFocus,
}: {
  value: string
  onChange: (name: string) => void
  onPick?: (customer: LoyaltyCustomer) => void
  label: string
  placeholder?: string
  maxLength?: number
  autoFocus?: boolean
}) {
  const listId = useId()
  const [matches, setMatches] = useState<LoyaltyCustomer[]>([])
  const [goal, setGoal] = useState(0)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const query = value.trim()

  // The same search the card field uses, narrowed to names that contain what is
  // typed. The folded key makes «ro» find «Roel» on every database, and a name
  // typed in full matches nothing left to pick.
  useEffect(() => {
    if (query.length < 2) {
      setMatches([])
      return
    }
    let live = true
    const timer = setTimeout(() => {
      api<LoyaltyBoard>(`/api/loyalty?q=${encodeURIComponent(query)}`)
        .then((result) => {
          if (!live) return
          const wanted = nameKey(query)
          setGoal(result.program.stampGoal)
          setMatches(
            result.customers
              .filter((customer) => {
                const key = nameKey(customer.name)
                return key !== wanted && key.includes(wanted)
              })
              .slice(0, 6),
          )
          setActive(-1)
        })
        .catch(() => live && setMatches([]))
    }, 220)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [query])

  function pick(customer: LoyaltyCustomer) {
    onChange(customer.name)
    onPick?.(customer)
    setOpen(false)
    setActive(-1)
  }

  const visible = open && matches.length > 0

  return (
    <div className="name-suggest">
      <input
        className="input"
        role="combobox"
        aria-expanded={visible}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={visible && active >= 0 ? `${listId}-${active}` : undefined}
        aria-label={label}
        autoComplete="off"
        autoFocus={autoFocus}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && matches.length) {
            event.preventDefault()
            setOpen(true)
            setActive((current) => Math.min(current + 1, matches.length - 1))
          } else if (event.key === 'ArrowUp' && matches.length) {
            event.preventDefault()
            setActive((current) => Math.max(current - 1, 0))
          } else if (event.key === 'Enter' && visible && active >= 0) {
            event.preventDefault()
            pick(matches[active])
          } else if (event.key === 'Escape') {
            setOpen(false)
          }
        }}
        onChange={(event) => {
          setOpen(true)
          onChange(event.target.value)
        }}
      />
      {visible && (
        <div className="card-field-list" role="listbox" id={listId} aria-label="أسماء مسجّلة">
          {matches.map((customer, index) => (
            <button
              key={customer.id}
              type="button"
              role="option"
              id={`${listId}-${index}`}
              aria-selected={index === active}
              className={index === active ? 'active' : ''}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActive(index)}
              onClick={() => pick(customer)}
            >
              <span>
                <strong>{customer.name}</strong>
                <small dir="ltr">
                  {customer.phone ? `${customer.phone} · ` : ''}
                  {customer.cardCode}
                </small>
              </span>
              <b dir="ltr">
                {customer.stamps}/{goal}
              </b>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
