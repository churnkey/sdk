import { useState } from 'react'
import { discountPhrase, formatMonthDayLong, formatPriceFromMinor } from '../../../core/format'
import { type CancelFlowMessages, defaultMessages, formatMessage } from '../../../core/messages'
import type { OfferDecision, OfferStepProps, PlanOption } from '../../../core/types'
import { cn } from '../../../core/utils'
import { RichText } from '../../rich-text'
import { PauseChips, PlanRows, pauseResumeLine } from './offer-controls'

type PartDecision = OfferDecision & {
  months?: number
  plans?: PlanOption[]
  days?: number
  percentOff?: number
  amountOff?: number
  currency?: string
  duration?: 'once' | 'repeating' | 'forever'
  durationInMonths?: number
  amountMinor?: number
  amountPaidMinor?: number
  netAfterRebateMinor?: number
}

// A pair: one card per offer and one accept; a plan change with a discount reads as one offer in the plan card.
export function DefaultStackedOffer({
  title,
  description,
  subscriptions,
  offer,
  onAccept,
  onDecline,
  isProcessing,
  classNames,
  messages,
  locale,
}: OfferStepProps) {
  const msg = messages ?? defaultMessages
  const parts = (offer.stackedOffer ? [offer, offer.stackedOffer] : [offer]) as PartDecision[]
  const pause = parts.find((part) => part.type === 'pause')
  const currentPlanId = subscriptions[0]?.items[0]?.price.id
  const plans = parts.find((part) => part.type === 'plan_change')?.plans?.filter((p) => p.id !== currentPlanId)
  const discountInPlan = plans ? parts.find((part) => part.type === 'discount') : undefined
  const [months, setMonths] = useState<number>(1)
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(plans?.[0]?.id ?? null)

  const headline = title ?? offer.copy.headline
  const body = description ?? offer.copy.body
  const timing = secondOfferTiming(offer.type, msg)
  const resume = new Date()
  resume.setMonth(resume.getMonth() + months)

  const accept = () =>
    onAccept({ ...(pause && { months }), ...(plans && selectedPlanId && { planId: selectedPlanId }) })

  return (
    <div className={cn('ck-step ck-step-offer', classNames?.root)}>
      {headline && <h2 className={cn('ck-step-title', classNames?.title)}>{headline}</h2>}
      {body && <RichText as="div" html={body} className={cn('ck-step-description', classNames?.description)} />}

      {parts.map(
        (part, i) =>
          part !== discountInPlan && (
            <div key={part.decisionId ?? part.type} className={cn('ck-offer-card ck-stacked-part', classNames?.card)}>
              <div className="ck-stacked-part-title">{partTitle(part, msg, locale)}</div>
              {part.type === 'plan_change' && discountInPlan && (
                <div className="ck-stacked-part-detail">{partTitle(discountInPlan, msg, locale)}</div>
              )}
              {part.type === 'pause' && (
                <>
                  <div className="ck-stacked-part-detail">
                    {pauseResumeLine(msg.offer.pauseEyebrow, formatMonthDayLong(resume, locale))}
                  </div>
                  {(part.months ?? 1) > 1 && (
                    <PauseChips
                      max={part.months ?? 1}
                      months={months}
                      onSelect={setMonths}
                      classNames={classNames}
                      msg={msg}
                    />
                  )}
                </>
              )}
              {part.type === 'plan_change' && (
                <PlanRows
                  plans={plans ?? []}
                  selectedPlanId={selectedPlanId}
                  onSelect={setSelectedPlanId}
                  discount={discountInPlan}
                  quantity={subscriptions[0]?.items[0]?.quantity}
                  label={partTitle(part, msg, locale)}
                  msg={msg}
                  locale={locale}
                />
              )}
              {i === 1 && timing && <div className="ck-stacked-part-timing">{timing}</div>}
            </div>
          ),
      )}

      <button
        type="button"
        className={cn('ck-button ck-button-primary', classNames?.acceptButton)}
        onClick={accept}
        disabled={isProcessing || Boolean(plans && !selectedPlanId)}
      >
        {isProcessing
          ? msg.common.processing
          : discountInPlan
            ? msg.offer.acceptCta.discount || msg.offer.defaultCopy.discount.cta
            : msg.offer.stacked.acceptCta}
      </button>
      <button type="button" className={cn('ck-button-link', classNames?.declineButton)} onClick={onDecline}>
        {msg.offer.declineCta || offer.copy.declineCta}
      </button>
    </div>
  )
}

function partTitle(part: PartDecision, msg: CancelFlowMessages, locale?: string): string {
  switch (part.type) {
    case 'discount':
      return discountPhrase(part, msg, locale)
    case 'pause':
      return msg.offer.stacked.pauseTitle
    case 'plan_change':
      return msg.offer.stacked.planChangeTitle
    case 'trial_extension': {
      const days = part.days ?? 0
      return formatMessage(msg.offer.stacked.trialTitle, { days, unit: days === 1 ? msg.common.day : msg.common.days })
    }
    case 'rebate': {
      // Paid minus net is the rebate plus the tax refunded on it, as on the single rebate offer.
      const refund =
        part.amountPaidMinor != null && part.netAfterRebateMinor != null
          ? part.amountPaidMinor - part.netAfterRebateMinor
          : (part.amountMinor ?? 0)
      return formatMessage(msg.offer.stacked.rebateTitle, {
        amount: formatPriceFromMinor(refund, part.currency ?? 'usd', locale),
      })
    }
    default:
      return part.copy.headline
  }
}

function secondOfferTiming(firstType: string, msg: CancelFlowMessages): string | undefined {
  switch (firstType) {
    case 'pause':
      return msg.offer.stacked.afterPause
    case 'trial_extension':
      return msg.offer.stacked.afterTrial
    case 'plan_change':
      return msg.offer.stacked.withPlanChange
    default:
      return undefined
  }
}
