// Merge field substitution for dashboard-authored copy. Placeholders look
// like `{{CUSTOMER_NAME.FIRST|Jane}}` — field name, optional fallback after
// the pipe. Copy can also arrive wrapped in `<merge-field>` tags (the
// dashboard editor uses them for its own UI); browsers render unknown tags
// as their text content, so the wrapper is transparent and only the inner
// `{{…}}` needs substitution.

import type {
  CustomOfferConfig,
  DirectCustomer,
  FeedbackStep,
  OfferConfig,
  OfferDecision,
  OfferStep,
  ReasonConfig,
  Step,
  SurveyStep,
} from './types'
import { BUILT_IN_OFFER_TYPES } from './utils'

export type MergeAttrs = Record<string, string>

const MERGE_FIELD_PATTERN = /{{([a-zA-Z0-9_.]+)\|([^}]*)}}/g

/**
 * The attribute values merge fields and custom components read, in layers:
 * the server's `attributes` (token mode: what Churnkey knows about the
 * customer, such as their subscription's price and age), then Direct.Customer
 * fields (name with `.FIRST`/`.LAST` variants, email) and metadata, then the
 * consumer's `customerAttributes`. Each layer wins key conflicts over the one
 * before it, the same precedence as the embed. Values keep their type, so a
 * component can format a number itself.
 */
export function buildAttributes(
  customer: DirectCustomer | null | undefined,
  customerAttributes?: Record<string, unknown> | null,
  serverAttributes?: Record<string, unknown> | null,
): Record<string, unknown> {
  const attrs: Record<string, unknown> = {}
  const layer = (values: Record<string, unknown> | null | undefined) => {
    for (const [key, value] of Object.entries(values ?? {})) {
      if (value != null) attrs[key] = value
    }
  }

  layer(serverAttributes)

  if (customer) {
    // Build full name from Direct.Customer's separate first/last name fields.
    const first = customer.name
    const last = customer.lastName
    const fullName = [first, last].filter(Boolean).join(' ') || undefined
    if (fullName) attrs.CUSTOMER_NAME = fullName
    if (first) attrs['CUSTOMER_NAME.FIRST'] = first
    if (last) attrs['CUSTOMER_NAME.LAST'] = last

    if (customer.email) attrs.CUSTOMER_EMAIL = customer.email

    layer(customer.metadata)
  }

  layer(customerAttributes)

  return attrs
}

/**
 * Build the attribute map merge fields are resolved against: the layers of
 * `buildAttributes`, as strings. Dashboards emit merge fields into HTML, and
 * HTML only speaks strings, so other values are coerced; a list reads as its
 * items joined by commas.
 */
export function buildMergeAttrs(
  customer: DirectCustomer | null | undefined,
  customerAttributes?: Record<string, unknown> | null,
  serverAttributes?: Record<string, unknown> | null,
): MergeAttrs {
  const attrs: MergeAttrs = {}
  for (const [key, value] of Object.entries(buildAttributes(customer, customerAttributes, serverAttributes))) {
    attrs[key] = Array.isArray(value) ? value.join(', ') : String(value)
  }
  return attrs
}

/**
 * Replace `{{FIELD|fallback}}` placeholders in `text` with values from `attrs`.
 * Missing keys fall back to the `|…}}` segment (which may be empty). The
 * enclosing `<merge-field>` wrapper, if any, is left as-is — browsers ignore
 * unknown tags and render their children, so the visible output is correct.
 */
export function applyMergeFields(text: string, attrs: MergeAttrs): string {
  if (!text?.includes('{{')) return text
  return text.replace(MERGE_FIELD_PATTERN, (_match, field: string, fallback: string) => attrs[field] ?? fallback)
}

/**
 * Substitute merge fields across a Step[] tree. Called once at machine init
 * so the runtime carries already-resolved copy — components stay unaware of
 * merge fields entirely.
 */
export function applyMergeFieldsToSteps(
  steps: Step[],
  customer: DirectCustomer | null | undefined,
  customerAttributes?: Record<string, unknown> | null,
  serverAttributes?: Record<string, unknown> | null,
): Step[] {
  const attrs = buildMergeAttrs(customer, customerAttributes, serverAttributes)
  return steps.map((step) => mergeStep(step, attrs))
}

function mergeStep(step: Step, attrs: MergeAttrs): Step {
  // CustomStepConfig.type is `string`, so a literal-string switch doesn't
  // narrow it out of the union — each branch needs an explicit cast.
  switch (step.type) {
    case 'survey': {
      const s = step as SurveyStep
      return {
        ...s,
        title: maybeMerge(s.title, attrs),
        description: maybeMerge(s.description, attrs),
        reasons: s.reasons.map((r) => mergeReason(r, attrs)),
      }
    }
    case 'offer': {
      const s = step as OfferStep
      return {
        ...s,
        title: maybeMerge(s.title, attrs),
        description: maybeMerge(s.description, attrs),
        offer: s.offer ? mergeOffer(s.offer, attrs) : undefined,
      }
    }
    case 'feedback': {
      const s = step as FeedbackStep
      return {
        ...s,
        title: maybeMerge(s.title, attrs),
        description: maybeMerge(s.description, attrs),
        placeholder: maybeMerge(s.placeholder, attrs),
      }
    }
    case 'success':
      // savedTitle/cancelledTitle/etc. are picked at render time based on the
      // outcome; merge substitution can be added there if it's ever needed.
      return step
    default: {
      const s = step as { title?: string; description?: string }
      return { ...step, title: maybeMerge(s.title, attrs), description: maybeMerge(s.description, attrs) }
    }
  }
}

// An offer attached to a reason gets the same merge as one on its own step.
function mergeReason(r: ReasonConfig, attrs: MergeAttrs): ReasonConfig {
  return { ...r, label: applyMergeFields(r.label, attrs), ...(r.offer && { offer: mergeOffer(r.offer, attrs) }) }
}

// Standalone OfferSteps may arrive without copy (the step graph synthesizes
// defaults later); merging copy is a no-op when there's nothing to merge.
// A custom offer's `data` is the builder's config for the component, so its
// strings are merged too, at any depth.
function mergeOffer(o: OfferConfig | OfferDecision, attrs: MergeAttrs): OfferConfig | OfferDecision {
  const custom = o as CustomOfferConfig
  const data = isCustomOffer(o) && custom.data ? { data: mergeData(custom.data, attrs) } : {}
  if (!('copy' in o)) return 'data' in data ? { ...o, ...data } : o
  return {
    ...o,
    ...data,
    copy: {
      headline: applyMergeFields(o.copy.headline, attrs),
      body: applyMergeFields(o.copy.body, attrs),
      cta: applyMergeFields(o.copy.cta, attrs),
      declineCta: applyMergeFields(o.copy.declineCta, attrs),
    },
  }
}

function isCustomOffer(o: OfferConfig | OfferDecision): boolean {
  return !BUILT_IN_OFFER_TYPES.includes(o.type)
}

function mergeData(data: Record<string, unknown>, attrs: MergeAttrs): Record<string, unknown> {
  return mergeValue(data, attrs) as Record<string, unknown>
}

function mergeValue(value: unknown, attrs: MergeAttrs): unknown {
  if (typeof value === 'string') return applyMergeFields(value, attrs)
  if (Array.isArray(value)) return value.map((item) => mergeValue(item, attrs))
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mergeValue(item, attrs)]))
  }
  return value
}

function maybeMerge(text: string | undefined, attrs: MergeAttrs): string | undefined {
  return text ? applyMergeFields(text, attrs) : text
}
