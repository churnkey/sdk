// Wire shape returned from the cancel-flow config endpoint in token mode.
// Customer and subscription data uses the same Direct shape the SDK accepts
// as input, so consumers see one consistent type. Steps and offers arrive
// fully resolved — coupon ids already hydrated, plan ids already inlined.

import type { MessagesPatch } from './messages'
import type { DirectCustomer, DirectSubscription, PlanOption } from './types'

export interface SdkConfig {
  blueprintId: string
  steps: SdkStep[]
  customer: DirectCustomer
  subscriptions: DirectSubscription[]
  settings: SdkSettings
  /**
   * Org-level message overrides configured in the dashboard, keyed by
   * language. All configured languages ship; the client picks via its locale
   * chain. Merged between the built-in defaults and the developer's
   * `i18n.messages`.
   */
  translations?: Record<string, MessagesPatch>
  /**
   * Language the flow copy came back in, when the request asked for one and
   * the org's Automatic Translations covered it. Absent when the copy is in
   * the source language; the chrome then stays English unless `i18n.locale`
   * is explicit.
   */
  language?: string
  /** Bandit key used for auto-optimization, if it ran. */
  autoOptimizationKey?: string
  /** Segment the customer matched, recorded on the session for segment stats. */
  segmentId?: string
  /** A/B test the flow belongs to, recorded on the session for the test's stats. */
  abtest?: string
  /**
   * Attributes from the org's customer data endpoint. They feed merge fields
   * and the session record; the developer's `customerAttributes` win key
   * conflicts.
   */
  customerAttributes?: Record<string, unknown>
  /**
   * Subscription the org's customer data endpoint picked. Actions and the
   * session use it instead of the token's.
   */
  subscriptionId?: string
}

export interface SdkSettings {
  clickToCancelEnabled: boolean
  strictFTCComplianceEnabled: boolean
  cancelAtPeriodEnd?: boolean
  /** A plan change waits for the end of the billing term instead of applying now. */
  planChangeAtTermEnd?: boolean
  discountCooldown?: number
  pauseCooldown?: number
}

export type SdkStep = SdkSurveyStep | SdkOfferStep | SdkFeedbackStep | SdkConfirmStep

interface SdkStepBase {
  guid: string
  title?: string
  description?: string
}

export interface SdkSurveyStep extends SdkStepBase {
  type: 'survey'
  reasons: SdkReason[]
}

export interface SdkOfferStep extends SdkStepBase {
  type: 'offer'
  offer: SdkOffer
}

export interface SdkFeedbackStep extends SdkStepBase {
  type: 'feedback'
  placeholder?: string
  required?: boolean
  minLength?: number
}

export interface SdkConfirmStep extends SdkStepBase {
  type: 'confirm'
}

export interface SdkReason {
  id: string
  label: string
  freeform?: boolean
  offer?: SdkOffer
}

export type SdkOffer =
  | SdkDiscountOffer
  | SdkPauseOffer
  | SdkPlanChangeOffer
  | SdkTrialExtensionOffer
  | SdkRedirectOffer
  | SdkContactOffer
  | SdkRebateOffer

interface SdkOfferBase {
  /** Per-offer guid — used for analytics joins between presented and accepted offers. */
  decisionId?: string
  copy: SdkOfferCopy
  /** The second offer of a pair, accepted together with this one. Sent only to clients that declare pair support. */
  stackedOffer?: SdkOffer
}

/**
 * A merchant-defined offer: `type` is the registered key (matched against
 * `customComponents`), `data` the config values from the flow builder. Kept
 * out of the SdkOffer union — a `type: string` member would break the
 * narrowing the transform's switch relies on, so the transform detects it by
 * checking the type against the built-in list instead.
 */
export interface SdkCustomOffer extends SdkOfferBase {
  type: string
  data?: Record<string, unknown>
}

export interface SdkDiscountOffer extends SdkOfferBase {
  type: 'discount'
  couponId?: string
  percentOff?: number
  /** Smallest currency unit (cents for USD, etc.). */
  amountOff?: number
  currency?: string
  duration?: 'once' | 'repeating' | 'forever'
  durationInMonths?: number
}

export interface SdkPauseOffer extends SdkOfferBase {
  type: 'pause'
  months: number
  interval: 'month' | 'week'
  datePicker?: boolean
}

export interface SdkPlanChangeOffer extends SdkOfferBase {
  type: 'plan_change'
  plans: PlanOption[]
}

export interface SdkTrialExtensionOffer extends SdkOfferBase {
  type: 'trial_extension'
  days: number
}

export interface SdkRedirectOffer extends SdkOfferBase {
  type: 'redirect'
  url: string
  label?: string
}

export interface SdkContactOffer extends SdkOfferBase {
  type: 'contact'
  url?: string
  label?: string
}

export interface SdkRebateOffer extends SdkOfferBase {
  type: 'rebate'
  /** The rebate amount (pre-tax). The card is refunded this plus any tax charged on it. */
  amountMinor: number
  currency: string
  /** Gross amount paid on the target invoice — the "you paid" row. */
  amountPaidMinor: number
  /** amountPaidMinor minus the full refund (rebate plus its tax) — the "your net" row. */
  netAfterRebateMinor: number
  paymentMethodBrand?: string
  paymentMethodLast4?: string
}

export interface SdkOfferCopy {
  headline: string
  body: string
  cta: string
  declineCta: string
}
