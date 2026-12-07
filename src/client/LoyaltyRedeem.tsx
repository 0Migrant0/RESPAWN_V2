import { useEffect, useState } from 'react'
import type { LoyaltyProgram, LoyaltyQuote } from '../shared/types'
import { CustomerCardField } from './CustomerCardField'
import {
  api,
  errorText,
  loyaltyProgressText,
  loyaltyRewardText,
  loyaltySessionStamp,
  loyaltyTriggerTitle,
  money,
} from './lib'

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

  return (
    <div className="loyalty-redeem">
      <div className="section-head">
        <div>
          <h4>بطاقة الولاء</h4>
          <p className="muted tiny">
            كل {program.stampGoal} نقطة = خصم {rewardText} على فاتورة واحدة ·{' '}
            {loyaltySessionStamp} الحجز يحتسب نقاطه {loyaltyTriggerTitle(program.stampTrigger)}.
          </p>
        </div>
        {quote && (
          <button type="button" className="quiet tiny-btn" onClick={reset}>
            إزالة البطاقة
          </button>
        )}
      </div>
      <CustomerCardField
        value={code}
        onChange={setCode}
        label="بطاقة الولاء"
        hint="اكتب الاسم أو الهاتف أو رمز البطاقة."
      />
      {loading && <p className="muted tiny">جارٍ التحقق من البطاقة…</p>}
      {error && <p role="alert" className="error">{error}</p>}
      {quote && (
        <>
          <div className="loyalty-stamp-line">
            <span>
              <strong>{quote.customer.name}</strong> ·{' '}
              <span dir="ltr">{quote.reward.stamps} / {quote.reward.goal}</span> نقطة
            </span>
            <span className={quote.reward.rewards > 0 ? 'pill on' : 'pill'}>
              {quote.reward.rewards > 0
                ? `${quote.reward.rewards} مكافأة جاهزة`
                : 'لا مكافأة بعد'}
            </span>
          </div>
          <div className="stamp-row" aria-hidden="true">
            {Array.from({ length: quote.reward.goal }, (_, index) => (
              <span
                key={index}
                className={index < quote.reward.stamps ? 'stamp filled' : 'stamp'}
              />
            ))}
            {quote.reward.rewards > 0 && <span className="stamp reward" title="مكافأة" />}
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
                  استخدام المكافأة خصم {money(quote.reward.discountMinor, symbol, decimals)}
                </strong>
                <small className="muted tiny">
                  تُستهلك مكافأة واحدة من البطاقة مع هذه الفاتورة.
                </small>
              </span>
            </label>
          ) : (
            <p className="muted tiny">
              {quote.reward.reason === 'small_ticket'
                ? 'إجمالي الفاتورة صغير جدًا لهذه المكافأة.'
                : loyaltyProgressText(quote.reward.stamps, quote.reward.goal, rewardText)}
            </p>
          )}
        </>
      )}
    </div>
  )
}
