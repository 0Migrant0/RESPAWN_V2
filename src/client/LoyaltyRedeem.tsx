import { useEffect, useState } from 'react'
import type { LoyaltyProgram, LoyaltyQuote } from '../shared/types'
import { CustomerCardField } from './CustomerCardField'
import { api, errorText, loyaltyRewardText, money, rtlJoin } from './lib'

export type LoyaltySelection = {
  cardCode: string
  customerName: string
  discountMinor: number
  rewardUsed: number
  stamps: number
  goal: number
  rewards: number
}

export const emptySelection: LoyaltySelection = {
  cardCode: '',
  customerName: '',
  discountMinor: 0,
  rewardUsed: 0,
  stamps: 0,
  goal: 0,
  rewards: 0,
}

// A card is five stamps, not one circle per point: each stamp covers a fifth of
// the goal, so a 100-point card reads 20 · 40 · 60 · 80 · مكافأة.
const STAMP_COUNT = 5

function stampSteps(stamps: number, goal: number) {
  const step = Math.max(1, goal) / STAMP_COUNT
  return Array.from({ length: STAMP_COUNT }, (_, index) => {
    const from = step * index
    const ratio = Math.min(1, Math.max(0, (stamps - from) / step))
    return {
      at: Math.round(step * (index + 1)),
      full: ratio >= 1,
      percent: Math.round(ratio * 100),
    }
  })
}

/**
 * The card as five stamps, shared by every screen that shows a card so the same
 * balance reads the same way wherever it appears.
 */
export function StampRow({ stamps, goal }: { stamps: number; goal: number }) {
  return (
    <div className="seal-row" role="img" aria-label={`${stamps} من ${goal} نقطة`}>
      {stampSteps(stamps, goal).map((step, index) => (
        <span
          key={index}
          className={step.full ? 'seal full' : step.percent > 0 ? 'seal part' : 'seal'}
          style={{
            background: `linear-gradient(to left, rgba(111, 227, 180, ${
              step.full ? 0.3 : 0.22
            }) ${step.percent}%, rgba(255, 255, 255, 0.02) ${step.percent}%)`,
          }}
        >
          <b>{step.at}</b>
          <i>{index === STAMP_COUNT - 1 ? 'مكافأة' : 'نقطة'}</i>
        </span>
      ))}
    </div>
  )
}

/**
 * The stamp-card block both payment dialogs share: read a card, show how far it
 * has come, and hand the reward discount back to the dialog so its totals match
 * what the server will charge. A session that already carries a card opens with
 * its code filled in, so closing it needs no retyping.
 */
export function LoyaltyRedeem({
  eligibleMinor,
  symbol,
  decimals,
  initialCode = '',
  onSelection,
}: {
  eligibleMinor: number
  symbol: string
  decimals: number
  initialCode?: string
  onSelection: (selection: LoyaltySelection) => void
}) {
  const [program, setProgram] = useState<LoyaltyProgram | null>(null)
  const [code, setCode] = useState(initialCode)
  const [quote, setQuote] = useState<LoyaltyQuote | null>(null)
  const [useReward, setUseReward] = useState(true)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let live = true
    api<{ program: LoyaltyProgram }>('/api/loyalty/status')
      .then((result) => live && setProgram(result.program))
      .catch(() => live && setProgram(null))
    return () => {
      live = false
    }
  }, [])

  const normalized = code.trim().toUpperCase()
  useEffect(() => {
    if (!program?.enabled || normalized.length < 4) {
      setQuote(null)
      return
    }
    let live = true
    setLoading(true)
    const timer = setTimeout(() => {
      api<LoyaltyQuote>('/api/loyalty/quote', {
        method: 'POST',
        body: JSON.stringify({ code: normalized, eligibleMinor }),
      })
        .then((result) => {
          if (!live) return
          setQuote(result)
          setError('')
          setUseReward(true)
        })
        .catch((e) => {
          if (!live) return
          setQuote(null)
          setError(errorText(e))
        })
        .finally(() => live && setLoading(false))
    }, 320)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [normalized, eligibleMinor, program?.enabled])

  // Hand the parent the same arithmetic the server will apply.
  useEffect(() => {
    if (!quote) {
      onSelection({ ...emptySelection })
      return
    }
    const applied = useReward && quote.reward.available
    onSelection({
      cardCode: quote.customer.cardCode,
      customerName: quote.customer.name,
      discountMinor: applied ? quote.reward.discountMinor : 0,
      rewardUsed: applied ? 1 : 0,
      stamps: quote.reward.stamps,
      goal: quote.reward.goal,
      rewards: quote.reward.rewards,
    })
    // onSelection is a local setter in the parent; re-running on it would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quote, useReward])

  function reset() {
    setCode('')
    setQuote(null)
    setError('')
    setUseReward(true)
    onSelection({ ...emptySelection })
  }

  if (!program?.enabled) return null

  const rewardText = loyaltyRewardText(program, symbol, decimals)
  const left = quote ? Math.max(0, quote.reward.goal - quote.reward.stamps) : 0

  return (
    <div className="loyalty-redeem">
      <div className="section-head">
        <div>
          <h4>بطاقة الولاء</h4>
          <p className="muted tiny">
            {rtlJoin([`${program.stampGoal} نقطة`, rewardText], ' = ')}
          </p>
        </div>
        {quote && (
          <button type="button" className="quiet tiny-btn" onClick={reset}>
            إزالة البطاقة
          </button>
        )}
      </div>
      <CustomerCardField value={code} onChange={setCode} label="بطاقة العميل" />
      {loading && <p className="muted tiny">جارٍ التحقق من البطاقة…</p>}
      {error && <p role="alert" className="error">{error}</p>}
      {quote && (
        <>
          <div className="loyalty-stamp-line">
            <strong>{quote.customer.name}</strong>
            <span className={quote.reward.rewards > 0 ? 'pill on' : 'pill'}>
              {quote.reward.rewards > 0
                ? `${quote.reward.rewards} مكافأة جاهزة`
                : 'لا مكافأة بعد'}
            </span>
          </div>
          <StampRow stamps={quote.reward.stamps} goal={quote.reward.goal} />
          <div className="muted tiny">
            {rtlJoin([
              `${quote.reward.stamps} / ${quote.reward.goal} نقطة`,
              left === 0 ? 'البطاقة كاملة' : `باقي ${left} نقطة`,
            ])}
          </div>
          {quote.reward.available ? (
            <label className="toggle-row">
              <input
                type="checkbox"
                checked={useReward}
                onChange={(event) => setUseReward(event.target.checked)}
              />
              <span>
                <strong>
                  {rtlJoin([
                    'استخدام المكافأة',
                    `خصم ${money(quote.reward.discountMinor, symbol, decimals)}`,
                  ], ' — ')}
                </strong>
                <small className="muted tiny">
                  تُستهلك مكافأة واحدة من البطاقة مع هذه الفاتورة.
                </small>
              </span>
            </label>
          ) : quote.reward.reason === 'small_ticket' ? (
            <p className="muted tiny">إجمالي الفاتورة صغير جدًا لهذه المكافأة.</p>
          ) : null}
        </>
      )}
    </div>
  )
}
