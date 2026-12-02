import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PlanRows } from '../../src/components/steps/offer/offer-controls'
import { defaultMessages } from '../../src/core/messages'
import type { PlanOption } from '../../src/core/types'

const starter: PlanOption = { id: 'starter', name: 'Starter', amount: { value: 700, currency: 'USD' }, msrp: '$20' }
const rowText = (props: Partial<Parameters<typeof PlanRows>[0]>) =>
  render(<PlanRows plans={[starter]} selectedPlanId="starter" onSelect={() => {}} msg={defaultMessages} {...props} />)
    .container.textContent

describe('plan rows in a pair with a discount', () => {
  it('take an amount off a coupon without a currency', () => {
    expect(rowText({ discount: { amountOff: 200 } })).toContain('$7$5/month')
  })

  it('show a plan the coupon makes free at $0', () => {
    expect(rowText({ discount: { percentOff: 100 } })).toContain('$7$0/month')
  })

  it('keep the MSRP when an amount off cannot be shown on a price per seat', () => {
    expect(rowText({ discount: { amountOff: 200, currency: 'usd' }, quantity: 3 })).toContain('$20$7/month')
  })
})
