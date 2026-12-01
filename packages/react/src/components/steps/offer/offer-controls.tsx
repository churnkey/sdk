import { formatPriceFromMinor } from '../../../core/format'
import { type CancelFlowMessages, formatMessage } from '../../../core/messages'
import type { OfferClassNames, PlanOption } from '../../../core/types'
import { cn } from '../../../core/utils'
import { Checkmark } from '../shared'

// `offer.pauseEyebrow` carries the date as `{date}`, so a language that puts
// the verb last can put the date first. An override written before the
// token existed gets the date after it, as it always did.

/** The eyebrow and date as one line. */
export function pauseResumeLine(template: string, date: string): string {
  return template.includes('{date}') ? formatMessage(template, { date }) : `${template} ${date}`
}

/**
 * The words before and after the date, for a card that shows the date on its
 * own line; null when a word is glued to the date (Korean "{date}에", Amharic
 * "በ{date}"), which can't be split without leaving a particle on its own line.
 */
export function pauseResumeParts(template: string): [string, string] | null {
  const at = template.indexOf('{date}')
  if (at < 0) return [template, '']
  const before = template.slice(0, at)
  const after = template.slice(at + '{date}'.length)
  if (/\S$/.test(before) || /^[^\s.,!?。、！？]/.test(after)) return null
  return [before.trim(), after.trim()]
}

export function PauseChips({
  max,
  months,
  onSelect,
  classNames,
  msg,
}: {
  max: number
  months: number
  onSelect: (months: number) => void
  classNames?: OfferClassNames
  msg: CancelFlowMessages
}) {
  return (
    <div className={cn('ck-pause-chips', classNames?.pauseSlider)}>
      {Array.from({ length: max }, (_, i) => i + 1).map((m) => (
        <button
          key={m}
          type="button"
          onClick={() => onSelect(m)}
          className={cn('ck-pause-chip', m === months && 'ck-pause-chip--selected')}
          aria-pressed={m === months}
        >
          {m} {m === 1 ? msg.common.month : msg.common.months}
        </button>
      ))}
    </div>
  )
}

type PairDiscount = { percentOff?: number; amountOff?: number; currency?: string }

// A price with the pair's coupon applied, or undefined when the price cannot carry it: an amount off in another
// currency, or on several seats (it comes off the invoice once). A coupon without a currency is in the customer's.
function discountedMinor(
  value: number,
  currency: string,
  discount: PairDiscount,
  quantity: number,
): number | undefined {
  if (discount.percentOff) return Math.round((value * (100 - discount.percentOff)) / 100)
  const sameCurrency = !discount.currency || discount.currency.toLowerCase() === currency.toLowerCase()
  return discount.amountOff && sameCurrency && quantity === 1 ? Math.max(value - discount.amountOff, 0) : undefined
}

/** The plans of a pair as one line each, with the pair's discount applied where the price can carry it. */
export function PlanRows({
  plans,
  selectedPlanId,
  onSelect,
  discount,
  quantity = 1,
  label,
  msg,
  locale,
}: {
  plans: PlanOption[]
  selectedPlanId: string | null
  onSelect: (planId: string) => void
  discount?: PairDiscount
  quantity?: number
  label?: string
  msg: CancelFlowMessages
  locale?: string
}) {
  const choice = plans.length > 1
  return (
    <div className="ck-offer-details ck-plan-rows" role="group" aria-label={label}>
      {plans.map((plan) => {
        const interval = plan.duration?.interval ?? 'month'
        const currency = plan.amount.currency ?? 'USD'
        const discounted = discount ? discountedMinor(plan.amount.value, currency, discount, quantity) : undefined
        const struck = discounted !== undefined ? formatPriceFromMinor(plan.amount.value, currency, locale) : plan.msrp
        const isSelected = plan.id === selectedPlanId
        const content = (
          <>
            {choice && <span className="ck-plan-row-radio" aria-hidden="true" />}
            <span className="ck-plan-row-text">
              <span className="ck-plan-row-name">{plan.name ?? plan.id}</span>
              {plan.tagline && <span className="ck-plan-row-tagline">{plan.tagline}</span>}
            </span>
            <span className="ck-plan-row-price">
              {struck && <s className="ck-plan-row-struck">{struck}</s>}
              <span className="ck-plan-row-amount">
                {formatPriceFromMinor(discounted ?? plan.amount.value, currency, locale)}
              </span>
              <span>/{msg.offer.planInterval[interval] ?? interval}</span>
            </span>
          </>
        )
        return choice ? (
          <button
            type="button"
            key={plan.id}
            onClick={() => onSelect(plan.id)}
            className={cn('ck-plan-row', isSelected && 'ck-plan-row--selected')}
            aria-pressed={isSelected}
          >
            {content}
          </button>
        ) : (
          <div key={plan.id} className="ck-plan-row">
            {content}
          </div>
        )
      })}
    </div>
  )
}

export function PlanGrid({
  plans,
  currentPlanId,
  selectedPlanId,
  onSelect,
  msg,
  locale,
}: {
  plans: PlanOption[]
  currentPlanId?: string
  selectedPlanId: string | null
  onSelect: (planId: string) => void
  msg: CancelFlowMessages
  locale?: string
}) {
  return (
    <div className="ck-offer-details ck-plan-grid">
      {plans.map((plan) => {
        const interval = plan.duration?.interval ?? 'month'
        const currency = plan.amount.currency ?? 'USD'
        const isSelected = plan.id === selectedPlanId
        const isCurrent = plan.id === currentPlanId

        return (
          <button
            type="button"
            key={plan.id}
            onClick={() => onSelect(plan.id)}
            disabled={isCurrent}
            className={cn('ck-plan-card', isSelected && 'ck-plan-card--selected', isCurrent && 'ck-plan-card--current')}
            aria-pressed={isSelected}
          >
            <div className="ck-plan-name">
              {plan.name ?? plan.id}
              {isCurrent && <span className="ck-plan-current-badge">{msg.offer.currentPlanBadge}</span>}
            </div>
            {plan.tagline && <div className="ck-plan-tagline">{plan.tagline}</div>}

            <div className="ck-plan-price-row">
              <span className="ck-plan-amount">{formatPriceFromMinor(plan.amount.value, currency, locale)}</span>
              <span className="ck-plan-period">/{msg.offer.planInterval[interval] ?? interval}</span>
              {plan.msrp && <span className="ck-plan-msrp">{plan.msrp}</span>}
            </div>

            {plan.features && plan.features.length > 0 && (
              <ul className="ck-plan-features">
                {plan.features.map((feature, i) => (
                  <li key={`${plan.id}-feature-${i}`} className="ck-plan-feature">
                    <span className="ck-plan-feature-check">
                      <Checkmark size={11} />
                    </span>
                    {feature}
                  </li>
                ))}
              </ul>
            )}
          </button>
        )
      })}
    </div>
  )
}
