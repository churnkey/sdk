import { describe, expect, it } from 'vitest'
import {
  applyMergeFields,
  applyMergeFieldsToSteps,
  buildAttributes,
  buildMergeAttrs,
} from '../../src/core/merge-fields'
import type { Step } from '../../src/core/types'

describe('applyMergeFields', () => {
  it('substitutes fields with values from attrs', () => {
    const result = applyMergeFields('Hi {{CUSTOMER_NAME.FIRST|there}}, welcome back!', {
      'CUSTOMER_NAME.FIRST': 'Jane',
    })
    expect(result).toBe('Hi Jane, welcome back!')
  })

  it('falls back to the pipe segment when the field is missing', () => {
    const result = applyMergeFields('Hi {{CUSTOMER_NAME.FIRST|there}}', {})
    expect(result).toBe('Hi there')
  })

  it('falls back to empty string when no fallback is provided', () => {
    const result = applyMergeFields('Hi {{CUSTOMER_NAME.FIRST|}}', {})
    expect(result).toBe('Hi ')
  })

  it('substitutes the {{…}} template inside a <merge-field> wrapper', () => {
    // The wrapper tag stays — browsers render unknown tags as their children,
    // so the visible output is just the substituted name.
    const input = `<p><merge-field id="CUSTOMER_NAME.FIRST" fallback="">{{CUSTOMER_NAME.FIRST|}}</merge-field>, welcome!</p>`
    const result = applyMergeFields(input, { 'CUSTOMER_NAME.FIRST': 'Jane' })
    expect(result).toContain('>Jane</merge-field>')
    expect(result).not.toContain('{{CUSTOMER_NAME.FIRST')
  })

  it('is a no-op when the string has no merge fields', () => {
    const input = 'Just some text'
    expect(applyMergeFields(input, { FOO: 'bar' })).toBe(input)
  })

  it('handles multiple merge fields in one string', () => {
    const result = applyMergeFields('{{A|-}} and {{B|-}}', { A: 'one', B: 'two' })
    expect(result).toBe('one and two')
  })
})

describe('buildMergeAttrs', () => {
  it('returns an empty map when customer is null', () => {
    expect(buildMergeAttrs(null)).toEqual({})
  })

  it('derives name variants from first + last name', () => {
    const attrs = buildMergeAttrs({
      id: 'cus_1',
      name: 'Jane',
      lastName: 'Smith',
    })
    expect(attrs.CUSTOMER_NAME).toBe('Jane Smith')
    expect(attrs['CUSTOMER_NAME.FIRST']).toBe('Jane')
    expect(attrs['CUSTOMER_NAME.LAST']).toBe('Smith')
  })

  it('omits LAST when only first name is provided', () => {
    const attrs = buildMergeAttrs({ id: 'cus_1', name: 'Cher' })
    expect(attrs.CUSTOMER_NAME).toBe('Cher')
    expect(attrs['CUSTOMER_NAME.FIRST']).toBe('Cher')
    expect(attrs['CUSTOMER_NAME.LAST']).toBeUndefined()
  })

  it('includes email and metadata', () => {
    const attrs = buildMergeAttrs({
      id: 'cus_1',
      email: 'jane@acme.com',
      metadata: { PLAN: 'pro', TEAM_SIZE: 12 },
    })
    expect(attrs.CUSTOMER_EMAIL).toBe('jane@acme.com')
    expect(attrs.PLAN).toBe('pro')
    expect(attrs.TEAM_SIZE).toBe('12')
  })

  it('layers customerAttributes over metadata, winning key conflicts', () => {
    const attrs = buildMergeAttrs(
      { id: 'cus_1', metadata: { PLAN: 'pro', TEAM_SIZE: 12 } },
      { PLAN: 'enterprise', videosCreated: 28 },
    )
    expect(attrs.PLAN).toBe('enterprise')
    expect(attrs.TEAM_SIZE).toBe('12')
    expect(attrs.videosCreated).toBe('28')
  })

  it('resolves customerAttributes without a customer', () => {
    const attrs = buildMergeAttrs(null, { PLAN: 'pro' })
    expect(attrs.PLAN).toBe('pro')
  })
})

describe('applyMergeFieldsToSteps', () => {
  const customer = { id: 'cus_1', name: 'Jane', lastName: 'Smith', email: 'jane@acme.com' }

  it('substitutes placeholders in step title and description', () => {
    const steps: Step[] = [
      { type: 'feedback', title: 'Hi {{CUSTOMER_NAME.FIRST|there}}', description: '<p>Email: {{CUSTOMER_EMAIL|}}</p>' },
    ]
    const [out] = applyMergeFieldsToSteps(steps, customer)
    const feedback = out as Extract<Step, { type: 'feedback' }>
    expect(feedback.title).toBe('Hi Jane')
    expect(feedback.description).toBe('<p>Email: jane@acme.com</p>')
  })

  it('substitutes placeholders in offer copy', () => {
    const steps: Step[] = [
      {
        type: 'offer',
        offer: {
          type: 'contact',
          copy: {
            headline: 'Get in touch!',
            body: '{{CUSTOMER_NAME.FIRST|}}, our support channel is ready',
            cta: 'Contact',
            declineCta: 'No thanks',
          },
        },
      },
    ]
    const [out] = applyMergeFieldsToSteps(steps, customer)
    const offerStep = out as Extract<Step, { type: 'offer' }>
    // The fixture provides copy inline, so this is the decision-shape branch.
    const offer = offerStep.offer
    if (!offer || !('copy' in offer)) throw new Error('Expected offer with copy')
    expect(offer.copy.body).toBe('Jane, our support channel is ready')
    expect(offer.copy.headline).toBe('Get in touch!')
  })

  it('substitutes placeholders in survey reason labels', () => {
    const steps: Step[] = [
      { type: 'survey', reasons: [{ id: 'r1', label: 'Hi {{CUSTOMER_NAME.FIRST|}}, why leave?' }] },
    ]
    const [out] = applyMergeFieldsToSteps(steps, customer)
    const survey = out as Extract<Step, { type: 'survey' }>
    expect(survey.reasons[0].label).toBe('Hi Jane, why leave?')
  })

  it('falls back to placeholder fallback when customer is null', () => {
    const steps: Step[] = [{ type: 'feedback', title: 'Hi {{CUSTOMER_NAME.FIRST|there}}' }]
    const [out] = applyMergeFieldsToSteps(steps, null)
    expect((out as Extract<Step, { type: 'feedback' }>).title).toBe('Hi there')
  })

  it('leaves strings without placeholders untouched', () => {
    const steps: Step[] = [{ type: 'confirm', title: 'Confirm cancellation' }]
    const [out] = applyMergeFieldsToSteps(steps, customer)
    const confirm = out as Extract<Step, { type: 'confirm' }>
    expect(confirm.title).toBe('Confirm cancellation')
  })

  it('passes SuccessStep through unchanged', () => {
    const steps: Step[] = [{ type: 'success', savedTitle: 'Welcome {{CUSTOMER_NAME.FIRST|}}!' }]
    const [out] = applyMergeFieldsToSteps(steps, customer)
    // SuccessStep titles aren't merge-substituted today (rendered via outcome
    // branching at render time). Verify the helper is a no-op for this type.
    expect((out as { savedTitle: string }).savedTitle).toBe('Welcome {{CUSTOMER_NAME.FIRST|}}!')
  })
})

describe('server attributes', () => {
  const customer = { id: 'cus_1', name: 'Jane', email: 'jane@acme.com', metadata: { PLAN: 'team' } }

  it('sit under the customer fields, metadata and customerAttributes', () => {
    const attrs = buildMergeAttrs(
      customer,
      { SEATS: 3 },
      { SUBSCRIPTION_AGE: '2 years', CUSTOMER_EMAIL: 'old@acme.com', PLAN: 'free', SEATS: 1 },
    )
    expect(attrs).toEqual({
      SUBSCRIPTION_AGE: '2 years',
      CUSTOMER_NAME: 'Jane',
      'CUSTOMER_NAME.FIRST': 'Jane',
      CUSTOMER_EMAIL: 'jane@acme.com',
      PLAN: 'team',
      SEATS: '3',
    })
  })

  it('keep their types for components, and read as strings in copy', () => {
    expect(buildAttributes(null, null, { KEPT_USD: 1500, STAYED: ['ana', 'bo'] })).toEqual({
      KEPT_USD: 1500,
      STAYED: ['ana', 'bo'],
    })
    expect(buildMergeAttrs(null, null, { KEPT_USD: 1500, STAYED: ['ana', 'bo'] })).toEqual({
      KEPT_USD: '1500',
      STAYED: 'ana, bo',
    })
  })

  it('merge into step copy', () => {
    const [step] = applyMergeFieldsToSteps(
      [{ type: 'feedback', title: 'After {{SUBSCRIPTION_AGE|a while}} with us' }],
      customer,
      null,
      { SUBSCRIPTION_AGE: '2 years' },
    )
    expect((step as Extract<Step, { type: 'feedback' }>).title).toBe('After 2 years with us')
  })
})

describe('custom offer data', () => {
  const attrs = { SUBSCRIPTION_PRICE: '$49.00 / month', 'CHURNKEY.TOTAL_KEPT': '$1,500' }
  const offerStep = (offer: Record<string, unknown>): Step[] => [{ type: 'offer', offer: offer as never }]
  const offerOf = (steps: Step[]) =>
    (steps[0] as Extract<Step, { type: 'offer' }>).offer as unknown as Record<string, unknown>

  it('merges every string in data, at any depth, and leaves other values alone', () => {
    const out = offerOf(
      applyMergeFieldsToSteps(
        offerStep({
          type: 'letter',
          data: {
            headline: 'We kept {{CHURNKEY.TOTAL_KEPT|revenue}} for you',
            rows: [{ label: 'Plan', value: '{{SUBSCRIPTION_PRICE|}}' }, 'Missing: {{NOPE|none}}'],
            months: 3,
            show: true,
          },
          copy: { headline: 'Before you go', body: '', cta: 'Stay', declineCta: 'Continue' },
        }),
        null,
        null,
        attrs,
      ),
    )
    expect(out.data).toEqual({
      headline: 'We kept $1,500 for you',
      rows: [{ label: 'Plan', value: '$49.00 / month' }, 'Missing: none'],
      months: 3,
      show: true,
    })
    expect((out.copy as { headline: string }).headline).toBe('Before you go')
  })

  it('merges data on a custom offer that has no copy', () => {
    const out = offerOf(
      applyMergeFieldsToSteps(
        offerStep({ type: 'letter', data: { line: '{{SUBSCRIPTION_PRICE|}}' } }),
        null,
        null,
        attrs,
      ),
    )
    expect(out.data).toEqual({ line: '$49.00 / month' })
  })

  it('merges an offer attached to a survey reason, copy and data', () => {
    const steps: Step[] = [
      {
        type: 'survey',
        reasons: [
          {
            id: 'r1',
            label: 'Too expensive',
            offer: {
              type: 'letter',
              data: { line: '{{SUBSCRIPTION_PRICE|}}' },
              copy: { headline: 'You pay {{SUBSCRIPTION_PRICE|}}', body: '', cta: 'Stay', declineCta: 'Continue' },
            } as never,
          },
        ],
      },
    ]
    const [survey] = applyMergeFieldsToSteps(steps, null, null, attrs)
    const offer = (survey as Extract<Step, { type: 'survey' }>).reasons[0].offer as unknown as Record<string, unknown>
    expect(offer.data).toEqual({ line: '$49.00 / month' })
    expect((offer.copy as { headline: string }).headline).toBe('You pay $49.00 / month')
  })

  it('leaves built-in offers as they were', () => {
    const offer = { type: 'pause', months: 2 }
    expect(offerOf(applyMergeFieldsToSteps(offerStep(offer), null, null, attrs))).toBe(offer)
  })
})
