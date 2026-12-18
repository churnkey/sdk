import { describe, expect, it, vi } from 'vitest'
import type { ApiOfferType, SessionPayload, StackedOfferRequest, StackedOfferResult } from '../../src/core/api'
import type { SdkConfig, SdkOffer, SdkStep } from '../../src/core/api-types'
import { CancelFlowMachine } from '../../src/core/machine'
import type { FlowCallbacks } from '../../src/core/types'

/** Minimal SdkConfig for token-mode tests; override fields per-test. */
function sdkConfig(overrides: Partial<SdkConfig> = {}): SdkConfig {
  return {
    blueprintId: 'bp_1',
    steps: [],
    customer: { id: 'c' },
    subscriptions: [],
    settings: { clickToCancelEnabled: false, strictFTCComplianceEnabled: false },
    ...overrides,
  }
}

const baseConfig = {
  steps: [
    {
      type: 'survey' as const,
      reasons: [
        {
          id: 'expensive',
          label: 'Too expensive',
          offer: { type: 'discount' as const, percentOff: 20, durationInMonths: 3 },
        },
        {
          id: 'not-using',
          label: 'Not using it enough',
          offer: { type: 'pause' as const, months: 2 },
        },
        { id: 'missing', label: 'Missing features' },
      ],
    },
    { type: 'feedback' as const },
    { type: 'confirm' as const },
  ],
}

describe('CancelFlowMachine', () => {
  describe('initialization', () => {
    it('starts on survey step', () => {
      const machine = new CancelFlowMachine(baseConfig)
      expect(machine.getSnapshot().step).toBe('survey')
    })

    it('exposes reasons from config', () => {
      const machine = new CancelFlowMachine(baseConfig)
      expect(machine.reasons).toHaveLength(3)
      expect(machine.reasons[0].id).toBe('expensive')
    })

    it('has null selected reason initially', () => {
      const machine = new CancelFlowMachine(baseConfig)
      expect(machine.getSnapshot().selectedReason).toBeNull()
    })

    it('has null currentOffer initially', () => {
      const machine = new CancelFlowMachine(baseConfig)
      expect(machine.currentOffer).toBeNull()
    })

    // Regression: these props used to be stored only when appId was set, so
    // pure local-mode components never saw customer or subscription data.
    it('seeds customer and subscriptions into state in local mode without appId', () => {
      const machine = new CancelFlowMachine({
        ...baseConfig,
        customer: { id: 'cus_1', email: 'c@example.com' },
        subscriptions: [
          {
            id: 'sub_1',
            start: '2026-01-01T00:00:00Z',
            status: { name: 'active', currentPeriod: { start: '2026-07-01T00:00:00Z', end: '2026-08-01T00:00:00Z' } },
            items: [],
          },
        ],
      })
      const state = machine.getSnapshot()
      expect(state.customer?.id).toBe('cus_1')
      expect(state.subscriptions).toHaveLength(1)
      expect(state.subscriptions[0].id).toBe('sub_1')
    })
  })

  describe('selectReason', () => {
    it('records the selected reason', () => {
      const machine = new CancelFlowMachine(baseConfig)
      machine.selectReason('expensive')
      expect(machine.getSnapshot().selectedReason).toBe('expensive')
    })

    it('ignores unknown reason ids', () => {
      const machine = new CancelFlowMachine(baseConfig)
      machine.selectReason('nonexistent')
      expect(machine.getSnapshot().selectedReason).toBeNull()
    })

    it('advances to the survey choice offer on next() when offer exists', () => {
      const machine = new CancelFlowMachine(baseConfig)
      machine.selectReason('expensive')
      machine.next()
      expect(machine.getSnapshot().step).toBe('offer')
      expect(machine.currentOffer!.type).toBe('discount')
    })

    it('generates default copy for discount offer', () => {
      const machine = new CancelFlowMachine(baseConfig)
      machine.selectReason('expensive')
      machine.next() // advance to the synthetic offer step
      const copy = machine.currentOffer!.copy
      expect(copy.headline).toContain('20%')
      expect(copy.cta).toBeTruthy()
      expect(copy.declineCta).toBeTruthy()
    })

    it('generates default copy for pause offer', () => {
      const machine = new CancelFlowMachine(baseConfig)
      machine.selectReason('not-using')
      machine.next()
      const copy = machine.currentOffer!.copy
      expect(copy.headline).toContain('break')
      expect(copy.body).toContain('2 months')
    })
  })

  describe('navigation - next', () => {
    it('skips offer step when reason has no offer', () => {
      const machine = new CancelFlowMachine(baseConfig)
      machine.selectReason('missing')
      machine.next()
      expect(machine.getSnapshot().step).toBe('feedback')
    })

    it('navigates from offer to feedback', () => {
      const machine = new CancelFlowMachine(baseConfig)
      machine.selectReason('expensive')
      machine.next() // -> offer
      machine.next() // -> feedback
      expect(machine.getSnapshot().step).toBe('feedback')
    })

    it('navigates from feedback to confirm', () => {
      const machine = new CancelFlowMachine(baseConfig)
      machine.selectReason('missing')
      machine.next() // -> feedback
      machine.next() // -> confirm
      expect(machine.getSnapshot().step).toBe('confirm')
    })
  })

  describe('navigation - back', () => {
    it('goes back from offer to survey', () => {
      const machine = new CancelFlowMachine(baseConfig)
      machine.selectReason('expensive')
      machine.next() // -> offer
      machine.back()
      expect(machine.getSnapshot().step).toBe('survey')
    })

    it('goes back from feedback to the offer that was displayed', () => {
      // The synthetic offer step was the actually-visited view, so back
      // returns there rather than skipping straight to the survey. Earlier
      // behavior (graph-based defaultPreviousStep) is kept as fallback for
      // initial-state edge cases; the visited-step stack is authoritative
      // during a normal forward → back walk.
      const machine = new CancelFlowMachine(baseConfig)
      machine.selectReason('expensive')
      machine.next() // -> synthetic offer
      machine.next() // -> feedback
      machine.back()
      expect(machine.getSnapshot().step).toBe('offer')
    })

    it('goes back from feedback to survey when no offer', () => {
      const machine = new CancelFlowMachine(baseConfig)
      machine.selectReason('missing')
      machine.next() // -> feedback
      machine.back()
      expect(machine.getSnapshot().step).toBe('survey')
    })

    it('goes back from confirm to feedback', () => {
      const machine = new CancelFlowMachine(baseConfig)
      machine.selectReason('missing')
      machine.next() // -> feedback
      machine.next() // -> confirm
      machine.back()
      expect(machine.getSnapshot().step).toBe('feedback')
    })

    it('does nothing when on survey', () => {
      const machine = new CancelFlowMachine(baseConfig)
      machine.back()
      expect(machine.getSnapshot().step).toBe('survey')
    })
  })

  describe('skip feedback step', () => {
    const noFeedbackConfig = {
      steps: [
        {
          type: 'survey' as const,
          reasons: [{ id: 'missing', label: 'Missing features' }],
        },
        { type: 'confirm' as const },
      ],
    }

    it('skips feedback step when not in steps array', () => {
      const machine = new CancelFlowMachine(noFeedbackConfig)
      machine.selectReason('missing')
      machine.next()
      expect(machine.getSnapshot().step).toBe('confirm')
    })

    it('goes back from confirm to survey when no feedback and no offer', () => {
      const machine = new CancelFlowMachine(noFeedbackConfig)
      machine.selectReason('missing')
      machine.next() // -> confirm
      machine.back()
      expect(machine.getSnapshot().step).toBe('survey')
    })
  })

  describe('accept', () => {
    it('calls onAccept and transitions to success', async () => {
      const onAccept = vi.fn()
      const machine = new CancelFlowMachine({ ...baseConfig, onAccept })
      machine.selectReason('expensive')
      machine.next() // -> offer
      await machine.accept()

      expect(onAccept).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'discount',
          percentOff: 20,
          durationInMonths: 3,
          reasonId: 'expensive',
        }),
        null, // customer is null in local mode
      )
      expect(machine.getSnapshot().step).toBe('success')
      expect(machine.getSnapshot().outcome).toBe('saved')
    })

    it('sets isProcessing during accept', async () => {
      let resolveAccept: () => void
      const onAccept = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolveAccept = resolve
          }),
      )
      const machine = new CancelFlowMachine({ ...baseConfig, onAccept })
      machine.selectReason('expensive')
      machine.next()

      const acceptPromise = machine.accept()
      expect(machine.getSnapshot().isProcessing).toBe(true)

      resolveAccept!()
      await acceptPromise
      expect(machine.getSnapshot().isProcessing).toBe(false)
    })

    it('handles accept errors', async () => {
      const error = new Error('Payment failed')
      const onAccept = vi.fn(() => Promise.reject(error))
      const machine = new CancelFlowMachine({ ...baseConfig, onAccept })
      machine.selectReason('expensive')
      machine.next()
      await machine.accept()

      expect(machine.getSnapshot().isProcessing).toBe(false)
      expect(machine.getSnapshot().error).toBe(error)
      expect(machine.getSnapshot().step).toBe('offer') // stays on offer
    })

    it('reaches success when a per-type listener throws synchronously', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      const onDiscount = vi.fn(() => {
        throw new Error('Analytics down')
      })
      const machine = new CancelFlowMachine({ ...baseConfig, onDiscount })
      machine.selectReason('expensive')
      machine.next()
      await machine.accept()
      consoleError.mockRestore()

      expect(onDiscount).toHaveBeenCalled()
      expect(machine.getSnapshot().error).toBeNull()
      expect(machine.getSnapshot().step).toBe('success')
    })

    it('does nothing when no offer is on the current step', async () => {
      const onAccept = vi.fn()
      const machine = new CancelFlowMachine({ ...baseConfig, onAccept })
      await machine.accept()
      expect(onAccept).not.toHaveBeenCalled()
    })

    it('moves currentStepId onto a declared success step after accept', async () => {
      const successStep = { type: 'success' as const, guid: 'success-1', savedTitle: 'Sweet!' }
      const machine = new CancelFlowMachine({
        steps: [
          {
            type: 'survey',
            reasons: [
              { id: 'r1', label: 'Too expensive', offer: { type: 'discount', percentOff: 10, durationInMonths: 1 } },
            ],
          },
          { type: 'confirm' },
          successStep,
        ],
      })
      machine.selectReason('r1')
      machine.next() // -> synthetic offer
      await machine.accept()

      expect(machine.getSnapshot().step).toBe('success')
      expect(machine.getSnapshot().outcome).toBe('saved')
      expect(machine.currentStep?.guid).toBe('success-1')
      expect(machine.currentStep?.savedTitle).toBe('Sweet!')
    })

    it('stays on prior step when no success step is declared', async () => {
      const machine = new CancelFlowMachine({
        steps: [
          {
            type: 'survey',
            reasons: [
              { id: 'r1', label: 'Too expensive', offer: { type: 'discount', percentOff: 10, durationInMonths: 1 } },
            ],
          },
          { type: 'confirm' },
        ],
      })
      machine.selectReason('r1')
      machine.next() // -> synthetic offer
      const offerStepId = machine.getSnapshot().currentStepId
      await machine.accept()

      expect(machine.getSnapshot().step).toBe('success')
      expect(machine.getSnapshot().currentStepId).toBe(offerStepId)
    })

    // Pins the contract that token mode commits the action server-side BEFORE
    // the consumer's onAccept fires.
    it('token mode calls action endpoint before onAccept callback', async () => {
      const calls: string[] = []
      const onAccept = vi.fn(async () => {
        calls.push('onAccept')
      })
      const mockApi = {
        applyDiscount: vi.fn(async () => {
          calls.push('action')
        }),
        cancelSubscription: vi.fn(async () => {}),
        createSession: vi.fn(async () => {}),
      }
      const machine = new CancelFlowMachine({
        session: 'ck_placeholder',
        steps: [
          {
            type: 'survey',
            reasons: [
              {
                id: 'r1',
                label: 'Too expensive',
                offer: { type: 'discount', percentOff: 10, durationInMonths: 1, couponId: 'c_1' },
              },
            ],
          },
          { type: 'confirm' },
        ],
        onAccept,
      })
      machine.initializeFromConfig(sdkConfig({ blueprintId: 'bp_1' }), mockApi as any, {
        appId: 'a',
        customerId: 'c',
        authHash: 'h',
        mode: 'live' as const,
        issuedAt: 0,
      })
      machine.selectReason('r1')
      machine.next()
      await machine.accept()

      expect(calls).toEqual(['action', 'onAccept'])
      expect(mockApi.applyDiscount).toHaveBeenCalledWith('c_1', 'bp_1')
    })
  })

  describe('pause and plan change in token mode', () => {
    const creds = { appId: 'a', customerId: 'c', authHash: 'h', mode: 'live' as const, issuedAt: 0 }
    const plan = (id: string, value: number) => ({ id, amount: { value, currency: 'usd' } })
    const tokenMachine = (offer: object) => {
      const mockApi = {
        pause: vi.fn(async () => {}),
        changePlan: vi.fn(async () => {}),
        createSession: vi.fn(async (_payload: SessionPayload) => {}),
      }
      const machine = new CancelFlowMachine({
        session: 'ck_placeholder',
        steps: [{ type: 'offer', offer: offer as any }, { type: 'confirm' }],
      })
      machine.initializeFromConfig(sdkConfig(), mockApi as any, creds)
      return { machine, mockApi }
    }

    it('pauses for the length the customer picked, not the longest on offer', async () => {
      const { machine, mockApi } = tokenMachine({ type: 'pause', months: 3 })
      await machine.accept({ months: 1 })

      expect(mockApi.pause).toHaveBeenCalledWith({ duration: 1, interval: 'month' })
      expect(mockApi.createSession.mock.calls[0][0].acceptedOffer).toMatchObject({ pauseDuration: 1 })
    })

    it.each([5, 1.5, 0])('pauses for the longest length on offer when the pick is %s', async (months) => {
      const { machine, mockApi } = tokenMachine({ type: 'pause', months: 3 })
      await machine.accept({ months })

      expect(mockApi.pause).toHaveBeenCalledWith({ duration: 3, interval: 'month' })
    })

    it('switches to the plan the customer picked, not the first on offer', async () => {
      const { machine, mockApi } = tokenMachine({ type: 'plan_change', plans: [plan('basic', 900), plan('pro', 2900)] })
      await machine.accept({ planId: 'pro' })

      expect(mockApi.changePlan).toHaveBeenCalledWith('pro')
      expect(mockApi.createSession.mock.calls[0][0].acceptedOffer).toMatchObject({
        newPlanId: 'pro',
        newPlanPrice: 2900,
      })
    })
  })

  describe('pairs', () => {
    const creds = { appId: 'a', customerId: 'c', authHash: 'h', mode: 'live' as const, issuedAt: 0 }
    const copy = { headline: 'Stay', body: '', cta: 'Accept', declineCta: 'No thanks' }
    const discount: SdkOffer = { type: 'discount', decisionId: 'd1', couponId: 'PAIR20', percentOff: 20, copy }
    const planChange: SdkOffer = {
      type: 'plan_change',
      decisionId: 'p1',
      plans: [
        { id: 'basic', amount: { value: 900, currency: 'usd' } },
        { id: 'pro', amount: { value: 2900, currency: 'usd' } },
      ],
      copy,
    }
    const pause: SdkOffer = { type: 'pause', decisionId: 'pause1', months: 3, interval: 'month', copy }
    const rebate: SdkOffer = {
      type: 'rebate',
      decisionId: 'r1',
      amountMinor: 500,
      currency: 'usd',
      amountPaidMinor: 2000,
      netAfterRebateMinor: 1500,
      copy,
    }
    const pairStep = (first: SdkOffer, second: SdkOffer): SdkStep => ({
      guid: 'pair-step',
      type: 'offer',
      offer: { ...first, stackedOffer: second },
    })
    const serverMachine = (
      step: SdkStep,
      answer: StackedOfferResult | Error,
      callbacks: Partial<FlowCallbacks> = {},
    ) => {
      const mockApi = {
        acceptStackedOffer: vi.fn(async (_body: StackedOfferRequest) => {
          if (answer instanceof Error) throw answer
          return answer
        }),
        createSession: vi.fn(async (_payload: SessionPayload) => {}),
      }
      const machine = new CancelFlowMachine({ session: 'ck_placeholder', ...callbacks })
      machine.initializeFromConfig(
        sdkConfig({ steps: [step, { guid: 'confirm', type: 'confirm' }] }),
        mockApi as any,
        creds,
      )
      return { machine, mockApi, session: () => mockApi.createSession.mock.calls[0]?.[0] }
    }
    const parts = (...statuses: [string, StackedOfferResult['parts'][number]['status'], string?][]) => ({
      acceptanceId: 'acc_1',
      parts: statuses.map(([offerType, status, failureReason]) => ({
        offerType: offerType as ApiOfferType,
        status,
        failureReason,
      })),
    })

    it('accepts both offers in one request and records the acceptance on the session', async () => {
      const onPlanChange = vi.fn()
      const onDiscount = vi.fn()
      const onAccept = vi.fn()
      const { machine, mockApi, session } = serverMachine(
        pairStep(planChange, discount),
        parts(['PLAN_CHANGE', 'APPLIED'], ['DISCOUNT', 'APPLIED']),
        { onPlanChange, onDiscount, onAccept },
      )
      expect(machine.currentOffer?.stackedOffer?.type).toBe('discount')

      await machine.accept({ planId: 'pro' })

      expect(mockApi.acceptStackedOffer).toHaveBeenCalledWith({
        blueprintId: 'bp_1',
        offerGuid: 'p1',
        coupon: 'PAIR20',
        planId: 'pro',
      })
      expect(machine.getSnapshot().step).toBe('success')
      expect(machine.getSnapshot().acceptedOffer?.stackedOffer).toMatchObject({
        type: 'discount',
        stackStatus: 'applied',
      })
      expect(session()?.acceptedOffer).toMatchObject({
        guid: 'p1',
        offerType: 'PLAN_CHANGE',
        newPlanId: 'pro',
        stackedOffer: {
          guid: 'd1',
          offerType: 'DISCOUNT',
          couponId: 'PAIR20',
          acceptanceId: 'acc_1',
          stackStatus: 'APPLIED',
        },
      })
      expect(session()?.presentedOffers?.[0]).toMatchObject({
        guid: 'p1',
        accepted: true,
        stackedOffer: { guid: 'd1', offerType: 'DISCOUNT' },
      })
      expect(onPlanChange).toHaveBeenCalledWith(expect.objectContaining({ type: 'plan_change' }), expect.anything())
      expect(onPlanChange.mock.calls[0][0].stackedOffer).toBeUndefined()
      expect(onDiscount).toHaveBeenCalledWith(expect.objectContaining({ type: 'discount' }), expect.anything())
      expect(onDiscount.mock.calls[0][0].result).toBeUndefined()
      expect(onAccept).toHaveBeenCalledTimes(2)
    })

    it('gives each offer of a pair only its own pick and keeps the other keys on both', async () => {
      const onRebate = vi.fn()
      const onPause = vi.fn()
      const { machine } = serverMachine(pairStep(rebate, pause), parts(['REBATE', 'APPLIED'], ['PAUSE', 'APPLIED']), {
        onRebate,
        onPause,
      })

      await machine.accept({ months: 2, planId: 'pro', source: 'card' })

      expect(onRebate.mock.calls[0][0].result).toEqual({ source: 'card' })
      expect(onPause.mock.calls[0][0].result).toEqual({ months: 2, source: 'card' })
    })

    it('completes when one offer failed after the other applied, and reports only the applied one', async () => {
      const onRebate = vi.fn()
      const onPause = vi.fn()
      const { machine, session } = serverMachine(
        pairStep(rebate, pause),
        parts(['REBATE', 'FAILED', 'Refund refused'], ['PAUSE', 'APPLIED']),
        { onRebate, onPause },
      )

      await machine.accept({ months: 2 })

      expect(machine.getSnapshot().step).toBe('success')
      expect(machine.getSnapshot().acceptedOffer?.stackedOffer).toMatchObject({
        stackStatus: 'failed',
        failedOfferType: 'rebate',
      })
      expect(session()?.acceptedOffer?.stackedOffer).toMatchObject({
        stackStatus: 'FAILED',
        stackFailureReason: 'REBATE: Refund refused',
        pauseDuration: 2,
      })
      expect(onPause).toHaveBeenCalledOnce()
      expect(onRebate).not.toHaveBeenCalled()
    })

    it('reports a second offer that waits for the pause to end as scheduled, without its listener', async () => {
      const onDiscount = vi.fn()
      const { machine, mockApi, session } = serverMachine(
        pairStep(pause, discount),
        parts(['PAUSE', 'APPLIED'], ['DISCOUNT', 'SCHEDULED']),
        { onDiscount },
      )

      await machine.accept({ months: 2 })

      expect(mockApi.acceptStackedOffer.mock.calls[0][0]).toMatchObject({
        pause: { duration: 2, interval: 'month' },
        coupon: 'PAIR20',
      })
      expect(machine.getSnapshot().acceptedOffer?.stackedOffer?.stackStatus).toBe('scheduled')
      expect(session()?.acceptedOffer?.stackedOffer?.stackStatus).toBe('SCHEDULED')
      expect(onDiscount).not.toHaveBeenCalled()
    })

    it('shows the error and records no outcome when the request fails', async () => {
      const { machine, session } = serverMachine(pairStep(planChange, discount), new Error('Plan was not offered'))

      await machine.accept({ planId: 'pro' })

      expect(machine.getSnapshot().step).toBe('offer')
      expect(machine.getSnapshot().error?.message).toBe('Plan was not offered')
      expect(session()).toBeUndefined()
    })

    it('runs merchant handlers in order and completes when the second one fails', async () => {
      const calls: string[] = []
      const { machine, mockApi, session } = serverMachine(pairStep(planChange, discount), parts(), {
        handlePlanChange: async () => {
          calls.push('plan')
        },
        handleDiscount: async () => {
          calls.push('discount')
          throw new Error('Coupon expired')
        },
      })

      await machine.accept({ planId: 'pro' })

      expect(calls).toEqual(['plan', 'discount'])
      expect(mockApi.acceptStackedOffer).not.toHaveBeenCalled()
      expect(machine.getSnapshot().step).toBe('success')
      expect(session()?.acceptedOffer?.stackedOffer).toMatchObject({
        stackStatus: 'FAILED',
        stackFailureReason: 'DISCOUNT: Coupon expired',
      })
    })

    it('runs a refund last, so a failing other offer leaves no refund behind', async () => {
      const handleRebate = vi.fn()
      const { machine, session } = serverMachine(pairStep(rebate, discount), parts(), {
        handleRebate,
        handleDiscount: async () => {
          throw new Error('Coupon expired')
        },
      })

      await machine.accept()

      expect(machine.getSnapshot().error?.message).toBe('Coupon expired')
      expect(handleRebate).not.toHaveBeenCalled()
      expect(session()).toBeUndefined()
    })

    it('fails the accept when the first handler fails, without running the second', async () => {
      const handleDiscount = vi.fn()
      const { machine, session } = serverMachine(pairStep(planChange, discount), parts(), {
        handlePlanChange: async () => {
          throw new Error('No such plan')
        },
        handleDiscount,
      })

      await machine.accept({ planId: 'pro' })

      expect(machine.getSnapshot().error?.message).toBe('No such plan')
      expect(handleDiscount).not.toHaveBeenCalled()
      expect(session()).toBeUndefined()
    })

    it('leaves out a pair that waits for a pause when a handler covers either offer, or in local mode', () => {
      const bothHandled = { handlePause: vi.fn(), handleDiscount: vi.fn() }
      expect(serverMachine(pairStep(pause, discount), parts(), bothHandled).machine.getSnapshot().step).toBe('confirm')
      const local = new CancelFlowMachine({
        steps: [{ type: 'offer', offer: { ...pause, stackedOffer: discount } as any }, { type: 'confirm' }],
      })
      expect(local.getSnapshot().step).toBe('confirm')
    })

    it('leaves out a pair a handler covers only in part, unless no server takes the other offer', () => {
      const handleDiscount = vi.fn()
      expect(
        serverMachine(pairStep(planChange, discount), parts(), { handleDiscount }).machine.getSnapshot().step,
      ).toBe('confirm')
      const whole = serverMachine(pairStep(planChange, discount), parts(), {
        handleDiscount,
        handlePlanChange: vi.fn(),
      })
      expect(whole.machine.currentOffer?.stackedOffer?.type).toBe('discount')

      const local = new CancelFlowMachine({
        steps: [{ type: 'offer', offer: { ...planChange, stackedOffer: discount } as any }, { type: 'confirm' }],
        handleDiscount,
      })
      expect(local.currentOffer?.stackedOffer?.type).toBe('discount')
    })
  })

  describe('rebate offer', () => {
    const rebateSteps = {
      steps: [
        {
          type: 'survey' as const,
          reasons: [
            {
              id: 'price',
              label: 'Too expensive',
              offer: { type: 'rebate' as const, amountMinor: 1000, currency: 'usd' },
            },
          ],
        },
        { type: 'confirm' as const },
      ],
    }

    it('routes the accepted offer to handleRebate in local mode', async () => {
      const handleRebate = vi.fn()
      const machine = new CancelFlowMachine({ ...rebateSteps, handleRebate })
      machine.selectReason('price')
      machine.next()
      await machine.accept()

      expect(handleRebate).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'rebate', amountMinor: 1000, currency: 'usd', reasonId: 'price' }),
        null,
      )
      expect(machine.getSnapshot().step).toBe('success')
    })

    it('token mode calls applyRebate with the blueprint id', async () => {
      const mockApi = {
        applyRebate: vi.fn(async (_blueprintId?: string, _offerGuid?: string) => {}),
        cancelSubscription: vi.fn(async () => {}),
        createSession: vi.fn(async () => {}),
      }
      const machine = new CancelFlowMachine({ ...rebateSteps, session: 'ck_placeholder' })
      machine.initializeFromConfig(sdkConfig({ blueprintId: 'bp_1' }), mockApi as any, {
        appId: 'a',
        customerId: 'c',
        authHash: 'h',
        mode: 'live' as const,
        issuedAt: 0,
      })
      machine.selectReason('price')
      machine.next()
      await machine.accept()

      expect(mockApi.applyRebate).toHaveBeenCalledOnce()
      expect(mockApi.applyRebate.mock.calls[0][0]).toBe('bp_1')
    })
  })

  describe('decline', () => {
    it('moves to the declared next step after the offer', () => {
      const machine = new CancelFlowMachine(baseConfig)
      machine.selectReason('expensive')
      machine.next() // -> offer
      machine.decline()
      expect(machine.getSnapshot().step).toBe('feedback')
    })

    it('cancels when the declined offer is the last step (token mode)', async () => {
      const api = { cancelSubscription: vi.fn(async () => {}), createSession: vi.fn(async () => {}) }
      const machine = new CancelFlowMachine({ session: 'ck_placeholder' })
      machine.initializeFromConfig(
        sdkConfig({
          steps: [
            {
              guid: 'pause',
              type: 'offer',
              offer: {
                type: 'pause',
                months: 2,
                copy: { headline: 'Pause', body: '', cta: 'Pause', declineCta: 'No thanks' },
                decisionId: 'd1',
              } as SdkOffer,
            },
          ],
        }),
        api as any,
        { customerId: 'c', subscriptionId: 's' } as any,
      )
      expect(machine.cancelsOnNext).toBe(true)
      machine.decline()
      await vi.waitFor(() => expect(machine.getSnapshot().outcome).toBe('cancelled'))
      expect(api.cancelSubscription).toHaveBeenCalledOnce()
    })

    it('cancels when a choice offer on a last survey is declined', async () => {
      const onCancel = vi.fn()
      const machine = new CancelFlowMachine({
        steps: [{ type: 'survey', reasons: [{ id: 'r', label: 'R', offer: { type: 'pause', months: 1 } }] }],
        onCancel,
      })
      machine.selectReason('r')
      expect(machine.cancelsOnNext).toBe(false)
      machine.next() // -> choice offer
      expect(machine.getSnapshot().step).toBe('offer')
      machine.decline()
      await vi.waitFor(() => expect(onCancel).toHaveBeenCalledOnce())
    })
  })

  describe('last step', () => {
    it.each([
      ['feedback', [{ type: 'feedback' as const }]],
      ['survey', [{ type: 'survey' as const, reasons: [{ id: 'r', label: 'R' }] }]],
      ['custom', [{ type: 'my-step' }]],
    ])('next() on a last %s step cancels', async (_name, steps) => {
      const onCancel = vi.fn()
      const machine = new CancelFlowMachine({ steps: steps as any, onCancel })
      machine.selectReason('r')
      expect(machine.cancelsOnNext).toBe(true)
      machine.next()
      await vi.waitFor(() => expect(machine.getSnapshot().outcome).toBe('cancelled'))
      expect(onCancel).toHaveBeenCalledOnce()
    })

    it('treats a declared success step as the end, not a step to move to', async () => {
      const onCancel = vi.fn()
      const machine = new CancelFlowMachine({ steps: [{ type: 'feedback' }, { type: 'success' }], onCancel })
      expect(machine.cancelsOnNext).toBe(true)
      machine.next()
      await vi.waitFor(() => expect(onCancel).toHaveBeenCalledOnce())
      expect(machine.getSnapshot().outcome).toBe('cancelled')
    })

    it('cancels once when moving on is pressed twice', async () => {
      const handleCancel = vi.fn(async () => {})
      const machine = new CancelFlowMachine({ steps: [{ type: 'feedback' }], handleCancel })
      machine.next()
      machine.next()
      await vi.waitFor(() => expect(machine.getSnapshot().outcome).toBe('cancelled'))
      expect(handleCancel).toHaveBeenCalledOnce()
    })

    it('runs the cancel once when decline() is followed by cancel()', async () => {
      const handleCancel = vi.fn(async () => {})
      const machine = new CancelFlowMachine({
        steps: [{ type: 'offer', offer: { type: 'pause', months: 2 } }],
        handleCancel,
      })
      machine.decline()
      await machine.cancel()
      await vi.waitFor(() => expect(machine.getSnapshot().outcome).toBe('cancelled'))
      expect(handleCancel).toHaveBeenCalledOnce()
    })

    it('does not cancel a saved customer when decline() follows an accept', async () => {
      const handleCancel = vi.fn(async () => {})
      const handlePause = vi.fn(async () => {})
      const machine = new CancelFlowMachine({
        steps: [{ type: 'offer', offer: { type: 'pause', months: 2 } }],
        handleCancel,
        handlePause,
      })
      await machine.accept()
      expect(machine.getSnapshot().outcome).toBe('saved')
      machine.decline()
      await machine.cancel()
      expect(handleCancel).not.toHaveBeenCalled()
      expect(machine.getSnapshot().outcome).toBe('saved')
    })

    it('runs the accept once when pressed twice', async () => {
      const handlePause = vi.fn(async () => {})
      const machine = new CancelFlowMachine({
        steps: [{ type: 'offer', offer: { type: 'pause', months: 2 } }],
        handlePause,
      })
      await Promise.all([machine.accept(), machine.accept()])
      expect(handlePause).toHaveBeenCalledOnce()
    })

    it('does not cancel from a step that has one after it', () => {
      const onCancel = vi.fn()
      const machine = new CancelFlowMachine({ ...baseConfig, onCancel })
      machine.selectReason('missing')
      expect(machine.cancelsOnNext).toBe(false)
      machine.next()
      expect(machine.getSnapshot().step).toBe('feedback')
      expect(onCancel).not.toHaveBeenCalled()
    })
  })

  describe('cancel', () => {
    it('calls onCancel and transitions to success', async () => {
      const onCancel = vi.fn()
      const machine = new CancelFlowMachine({ ...baseConfig, onCancel })
      machine.selectReason('missing')
      machine.next() // -> feedback
      machine.next() // -> confirm
      await machine.cancel()

      expect(onCancel).toHaveBeenCalled()
      expect(machine.getSnapshot().step).toBe('success')
      expect(machine.getSnapshot().outcome).toBe('cancelled')
    })

    it('handles cancel errors', async () => {
      const error = new Error('Cancel failed')
      const onCancel = vi.fn(() => Promise.reject(error))
      const machine = new CancelFlowMachine({ ...baseConfig, onCancel })
      machine.selectReason('missing')
      machine.next()
      machine.next()
      await machine.cancel()

      expect(machine.getSnapshot().error).toBe(error)
      expect(machine.getSnapshot().step).toBe('confirm') // stays on confirm
    })

    it('token mode calls cancelSubscription before onCancel callback', async () => {
      const calls: string[] = []
      const onCancel = vi.fn(async () => {
        calls.push('onCancel')
      })
      const mockApi = {
        cancelSubscription: vi.fn(async () => {
          calls.push('action')
        }),
        createSession: vi.fn(async () => {}),
      }
      const machine = new CancelFlowMachine({
        session: 'ck_placeholder',
        steps: [{ type: 'survey', reasons: [{ id: 'r1', label: 'Missing features' }] }, { type: 'confirm' }],
        onCancel,
      })
      machine.initializeFromConfig(
        sdkConfig({
          blueprintId: 'bp_1',
          settings: {
            clickToCancelEnabled: false,
            strictFTCComplianceEnabled: false,
            cancelAtPeriodEnd: false,
          },
        }),
        mockApi as any,
        {
          appId: 'a',
          customerId: 'c',
          authHash: 'h',
          mode: 'live' as const,
          issuedAt: 0,
        },
      )
      machine.selectReason('r1')
      machine.next()
      await machine.cancel()

      expect(calls).toEqual(['action', 'onCancel'])
      expect(mockApi.cancelSubscription).toHaveBeenCalledWith(false, 'bp_1')
    })
  })

  describe('feedback', () => {
    it('updates feedback text', () => {
      const machine = new CancelFlowMachine(baseConfig)
      machine.setFeedback('Great product but too expensive')
      expect(machine.getSnapshot().feedback).toBe('Great product but too expensive')
    })
  })

  describe('subscriptions', () => {
    it('notifies subscribers on state change', () => {
      const machine = new CancelFlowMachine(baseConfig)
      const listener = vi.fn()
      machine.subscribe(listener)
      machine.selectReason('expensive')
      expect(listener).toHaveBeenCalledTimes(1)
    })

    it('unsubscribes correctly', () => {
      const machine = new CancelFlowMachine(baseConfig)
      const listener = vi.fn()
      const unsub = machine.subscribe(listener)
      unsub()
      machine.selectReason('expensive')
      expect(listener).not.toHaveBeenCalled()
    })

    it('clears all listeners on destroy', () => {
      const machine = new CancelFlowMachine(baseConfig)
      const listener = vi.fn()
      machine.subscribe(listener)
      machine.destroy()
      machine.selectReason('expensive')
      expect(listener).not.toHaveBeenCalled()
    })
  })

  describe('step tracking', () => {
    it('reports correct step index', () => {
      // baseConfig: [survey, feedback, confirm]. Synthetic offer steps are
      // off-graph (share the survey's index) so a progress bar doesn't jitter
      // based on whether a reason had an attached offer.
      const machine = new CancelFlowMachine(baseConfig)
      expect(machine.stepIndex).toBe(0)
      machine.selectReason('expensive')
      machine.next() // -> synthetic offer (still reports survey's index)
      expect(machine.stepIndex).toBe(0)
      machine.next() // -> feedback
      expect(machine.stepIndex).toBe(1)
    })

    it('totalSteps reflects user-declared steps, not synthetic ones', () => {
      const machine = new CancelFlowMachine(baseConfig)
      // survey + feedback + confirm = 3, regardless of reason selection
      expect(machine.totalSteps).toBe(3)
      machine.selectReason('expensive')
      expect(machine.totalSteps).toBe(3)
    })
  })

  describe('onStepChange callback', () => {
    it('fires on step transitions', () => {
      const onStepChange = vi.fn()
      const machine = new CancelFlowMachine({ ...baseConfig, onStepChange })
      machine.selectReason('expensive')
      machine.next()
      expect(onStepChange).toHaveBeenCalledWith('offer', 'survey')
    })
  })

  describe('getStepConfig', () => {
    it('returns step config by type, undefined for unknown', () => {
      const machine = new CancelFlowMachine({
        steps: [
          { type: 'survey', title: 'Custom title', reasons: [{ id: 'a', label: 'A' }] },
          { type: 'confirm', title: 'Custom confirm' },
        ],
      })
      expect(machine.getStepConfig('survey')?.type).toBe('survey')
      expect(machine.getStepConfig('confirm')?.type).toBe('confirm')
      expect(machine.getStepConfig('feedback')).toBeUndefined()
    })
  })

  // Token-mode wire-shape tests: deferred. The previous fixtures used the old
  // /embed shape (BlueprintStep with stepType:'SURVEY' etc.); the wire is now
  // SdkConfig with pre-resolved SdkStep entries. Token-mode behavior is still
  // exercised via the `analytics mode` describe and the contract test on the
  // new /cancel-flow/config endpoint. These describe blocks are skipped pending
  // a rewrite against SdkConfig fixtures.
  describe.skip('token mode initialization', () => {
    it('initializes from embed data via initializeFromConfig', () => {
      const machine = new CancelFlowMachine({ session: 'ck_placeholder' })
      // Machine starts with empty config
      expect(machine.reasons).toHaveLength(0)

      const embedData = {
        blueprint: {
          _id: 'bp_1',
          steps: [
            {
              stepType: 'SURVEY' as const,
              enabled: true,
              header: 'Why cancel?',
              survey: {
                choices: [
                  { guid: 'r1', value: 'Too expensive' },
                  { guid: 'r2', value: 'Not using it' },
                ],
              },
            },
            {
              stepType: 'CONFIRM' as const,
              enabled: true,
            },
          ],
        },
        coupons: [],
        offerPlans: [],
        customer: null,
        sessions: [],
      }

      const mockApi = {} as any
      const mockCreds = {
        appId: 'app_1',
        customerId: 'cus_1',
        authHash: 'hash',
        mode: 'live' as const,
        issuedAt: 0,
      }

      machine.initializeFromConfig(embedData as unknown as SdkConfig, mockApi, mockCreds)

      expect(machine.reasons).toHaveLength(2)
      expect(machine.reasons[0].id).toBe('r1')
      expect(machine.reasons[0].label).toBe('Too expensive')
      expect(machine.getSnapshot().step).toBe('survey')
    })

    it('exposes currentOffer from a standalone OFFER step (no preceding survey)', () => {
      const machine = new CancelFlowMachine({ session: 'ck_placeholder' })

      const embedData = {
        blueprint: {
          _id: 'bp_1',
          steps: [
            {
              stepType: 'OFFER' as const,
              enabled: true,
              header: 'Take a break?',
              description: '<p>Pause instead of cancelling.</p>',
              offer: {
                offerType: 'PAUSE' as const,
                header: 'Take a break?',
                description: '<p>Pause instead of cancelling.</p>',
                pauseConfig: { maxPauseLength: 2, pauseInterval: 'MONTH' },
              },
            },
            { stepType: 'CONFIRM' as const, enabled: true },
          ],
        },
        coupons: [],
        offerPlans: [],
        customer: null,
        sessions: [],
      }
      machine.initializeFromConfig(embedData as never, {} as never, {
        appId: 'a',
        customerId: 'c',
        authHash: 'h',
        mode: 'live' as const,
        issuedAt: 0,
      })

      expect(machine.getSnapshot().step).toBe('offer')
      expect(machine.currentOffer).not.toBeNull()
      expect(machine.currentOffer?.type).toBe('pause')
    })

    it('exposes currentOffer when stepping into an offer step mid-flow', () => {
      // Survey → Offer (standalone) → Confirm. Reason has no attached offer,
      // so next() from survey falls through to the offer step.
      const machine = new CancelFlowMachine({ session: 'ck_placeholder' })
      machine.initializeFromConfig(
        {
          blueprint: {
            _id: 'bp_1',
            steps: [
              {
                stepType: 'SURVEY' as const,
                enabled: true,
                survey: { choices: [{ guid: 'r1', value: 'No comment' }] },
              },
              {
                stepType: 'OFFER' as const,
                enabled: true,
                offer: {
                  offerType: 'PAUSE' as const,
                  pauseConfig: { maxPauseLength: 2, pauseInterval: 'MONTH' },
                },
              },
              { stepType: 'CONFIRM' as const, enabled: true },
            ],
          },
          coupons: [],
          offerPlans: [],
          customer: null,
          sessions: [],
        } as never,
        {} as never,
        { appId: 'a', customerId: 'c', authHash: 'h', mode: 'live' as const, issuedAt: 0 },
      )

      expect(machine.getSnapshot().step).toBe('survey')
      expect(machine.currentOffer).toBeNull()

      machine.selectReason('r1') // reason has no offer
      machine.next() // falls through to offer step

      expect(machine.getSnapshot().step).toBe('offer')
      expect(machine.currentOffer?.type).toBe('pause')
    })

    it('resets state when initialized from embed', () => {
      const machine = new CancelFlowMachine({
        steps: [{ type: 'survey' as const, reasons: [{ id: 'a', label: 'A' }] }, { type: 'confirm' as const }],
      })
      machine.selectReason('a')
      machine.next() // -> confirm

      const embedData = {
        blueprint: {
          _id: 'bp_1',
          steps: [
            {
              stepType: 'SURVEY' as const,
              enabled: true,
              survey: { choices: [{ guid: 'x', value: 'X' }] },
            },
            { stepType: 'CONFIRM' as const, enabled: true },
          ],
        },
        coupons: [],
        offerPlans: [],
        customer: null,
        sessions: [],
      }

      machine.initializeFromConfig(embedData as unknown as SdkConfig, {} as any, {
        appId: 'a',
        customerId: 'c',
        authHash: 'h',
        mode: 'live' as const,
        issuedAt: 0,
      })

      expect(machine.getSnapshot().step).toBe('survey')
      expect(machine.getSnapshot().selectedReason).toBeNull()
    })
  })

  // Same deferral as 'token mode initialization' — fixtures are old /embed
  // wire shape. Merge logic still exists in machine.ts via mergeLocalSteps;
  // when these tests are rewritten they should use SdkConfig fixtures.
  describe.skip('steps + session merge', () => {
    const mockCreds = { appId: 'a', customerId: 'c', authHash: 'h', mode: 'live' as const, issuedAt: 0 }

    const embedData = {
      blueprint: {
        _id: 'bp_1',
        steps: [
          {
            stepType: 'SURVEY' as const,
            enabled: true,
            header: 'Server title',
            survey: { choices: [{ guid: 'r1', value: 'Too expensive' }] },
          },
          { stepType: 'FREEFORM' as const, enabled: true, header: 'Server feedback' },
          { stepType: 'CONFIRM' as const, enabled: true, header: 'Server confirm' },
        ],
      },
      coupons: [],
      offerPlans: [],
      customer: null,
      sessions: [],
    }

    it('local steps override server step config by type', () => {
      const machine = new CancelFlowMachine({
        session: 'ck_placeholder',
        steps: [{ type: 'confirm' as const, title: 'Are you really sure?' }],
      })
      machine.initializeFromConfig(embedData as unknown as SdkConfig, {} as any, mockCreds)

      const confirmConfig = machine.getStepConfig('confirm')
      expect(confirmConfig).toBeDefined()
      expect((confirmConfig as any).title).toBe('Are you really sure?')
    })

    it('server steps not overridden are preserved', () => {
      const machine = new CancelFlowMachine({
        session: 'ck_placeholder',
        steps: [{ type: 'confirm' as const, title: 'Custom confirm' }],
      })
      machine.initializeFromConfig(embedData as unknown as SdkConfig, {} as any, mockCreds)

      // Survey and feedback should come from server
      expect(machine.getStepConfig('survey')).toBeDefined()
      expect(machine.getStepConfig('feedback')).toBeDefined()
      expect(machine.reasons).toHaveLength(1)
      expect(machine.reasons[0].label).toBe('Too expensive')
    })

    it('local custom steps are appended after server steps', () => {
      const machine = new CancelFlowMachine({
        session: 'ck_placeholder',
        steps: [{ type: 'nps', title: 'Rate us', data: { scale: 10 } }],
      })
      machine.initializeFromConfig(embedData as unknown as SdkConfig, {} as any, mockCreds)

      const npsConfig = machine.getStepConfig('nps')
      expect(npsConfig).toBeDefined()
      expect((npsConfig as any).title).toBe('Rate us')

      // Server steps still present
      expect(machine.getStepConfig('survey')).toBeDefined()
      expect(machine.getStepConfig('confirm')).toBeDefined()
    })

    it('does not merge when only session is provided (no local steps)', () => {
      const machine = new CancelFlowMachine({ session: 'ck_placeholder' })
      machine.initializeFromConfig(embedData as unknown as SdkConfig, {} as any, mockCreds)

      const confirmConfig = machine.getStepConfig('confirm')
      expect((confirmConfig as any).title).toBe('Server confirm')
    })
  })

  describe('custom steps', () => {
    const customConfig = {
      steps: [
        {
          type: 'survey' as const,
          reasons: [
            { id: 'seats', label: 'Too many seats', offer: { type: 'change-seats', data: { minSeats: 1 } } },
            { id: 'other', label: 'Other' },
          ],
        },
        { type: 'nps', title: 'Quick question', data: { scale: 10 } },
        { type: 'feedback' as const },
        { type: 'confirm' as const },
      ],
    }

    it('navigates through custom steps in order', () => {
      const machine = new CancelFlowMachine(customConfig)
      machine.selectReason('other')
      machine.next() // survey → nps (no offer, so skip offer)
      expect(machine.getSnapshot().step).toBe('nps')

      machine.next() // nps → feedback
      expect(machine.getSnapshot().step).toBe('feedback')

      machine.next() // feedback → confirm
      expect(machine.getSnapshot().step).toBe('confirm')
    })

    it('inserts implicit offer step before custom steps when reason has offer', () => {
      const machine = new CancelFlowMachine(customConfig)
      machine.selectReason('seats')
      machine.next() // survey → offer (implicit)
      expect(machine.getSnapshot().step).toBe('offer')

      machine.next() // offer → nps
      expect(machine.getSnapshot().step).toBe('nps')
    })

    it('back navigation works through custom steps', () => {
      const machine = new CancelFlowMachine(customConfig)
      machine.selectReason('other')
      machine.next() // → nps
      machine.next() // → feedback
      machine.back() // → nps
      expect(machine.getSnapshot().step).toBe('nps')

      machine.back() // → survey
      expect(machine.getSnapshot().step).toBe('survey')
    })

    it('totalSteps reflects declared steps (synthetic offers excluded)', () => {
      const machine = new CancelFlowMachine(customConfig)
      machine.selectReason('seats')
      // survey + nps + feedback + confirm = 4. The synthetic offer step
      // created for the 'seats' reason isn't part of the user-declared order.
      expect(machine.totalSteps).toBe(4)
    })

    it('fires onStepChange for custom step transitions', () => {
      const onStepChange = vi.fn()
      const machine = new CancelFlowMachine({ ...customConfig, onStepChange })
      machine.selectReason('other')
      machine.next()
      expect(onStepChange).toHaveBeenCalledWith('nps', 'survey')
    })

    it('captures custom step results via next()', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123' },
        steps: [
          { type: 'survey' as const, reasons: [{ id: 'a', label: 'A' }] },
          { type: 'nps', title: 'Rate us', data: { scale: 10 } },
          { type: 'confirm' as const },
        ],
      })
      machine.selectReason('a')
      machine.next() // survey → nps
      machine.next({ npsScore: 8 }) // nps → confirm (with result)
      await machine.cancel()

      const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string)
      expect(body.customStepResults).toEqual({ nps: { npsScore: 8 } })
      fetchSpy.mockRestore()
    })

    it('ignores non-plain-object results (e.g. events passed via onClick={next})', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123' },
        steps: [{ type: 'survey' as const, reasons: [{ id: 'a', label: 'A' }] }, { type: 'confirm' as const }],
      })
      machine.selectReason('a')
      // Native DOM event (React 16 / non-React callers)
      machine.next(new Event('click') as unknown as Record<string, unknown>)
      // Class instance — mirrors React 17+ SyntheticEvent, which is NOT instanceof Event
      class SyntheticEvent {
        target = {}
      }
      machine.next(new SyntheticEvent() as unknown as Record<string, unknown>)
      await machine.cancel()

      // Payload must serialize cleanly — no circular structure from an event leaking in
      const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string)
      expect(body.customStepResults).toBeUndefined()
      fetchSpy.mockRestore()
    })
  })

  describe('custom offer types', () => {
    it('creates OfferDecision for custom offer types', () => {
      const config = {
        steps: [
          {
            type: 'survey' as const,
            reasons: [
              {
                id: 'seats',
                label: 'Too many seats',
                offer: { type: 'change-seats', data: { minSeats: 1, pricePerSeat: 10 } },
              },
            ],
          },
          { type: 'confirm' as const },
        ],
      }
      const machine = new CancelFlowMachine(config)
      machine.selectReason('seats')
      machine.next() // advance to the synthetic custom offer step

      const rec = machine.currentOffer
      expect(rec).not.toBeNull()
      expect(rec!.type).toBe('change-seats')
      expect((rec as any).data).toEqual({ minSeats: 1, pricePerSeat: 10 })
      expect(rec!.copy.headline).toBeTruthy() // gets default copy
    })

    it('accept builds AcceptedOffer for custom types', async () => {
      const onAccept = vi.fn()
      const config = {
        steps: [
          {
            type: 'survey' as const,
            reasons: [{ id: 'seats', label: 'Too many seats', offer: { type: 'change-seats', data: { minSeats: 1 } } }],
          },
          { type: 'confirm' as const },
        ],
        onAccept,
      }
      const machine = new CancelFlowMachine(config)
      machine.selectReason('seats')
      machine.next() // → offer
      await machine.accept()

      expect(onAccept).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'change-seats',
          reasonId: 'seats',
        }),
        null,
      )
    })

    it('ignores non-plain-object accept(result) (e.g. onClick={accept} passing a MouseEvent)', async () => {
      const onAccept = vi.fn()
      const machine = new CancelFlowMachine({
        steps: [
          {
            type: 'survey' as const,
            reasons: [
              { id: 'a', label: 'A', offer: { type: 'discount' as const, percentOff: 20, durationInMonths: 3 } },
            ],
          },
          { type: 'confirm' as const },
        ],
        onAccept,
      })
      machine.selectReason('a')
      machine.next()
      // Class-instance with a non-Object prototype — same shape isPlainObject
      // rejects when a React SyntheticEvent is accidentally passed.
      class FakeSyntheticEvent {
        nativeEvent = {}
        preventDefault() {}
      }
      await machine.accept(new FakeSyntheticEvent() as unknown as Record<string, unknown>)

      const acceptedOffer = onAccept.mock.calls[0][0]
      expect(acceptedOffer.result).toBeUndefined()
    })

    it('forwards accept(result) through to onAccept as acceptedOffer.result', async () => {
      const onAccept = vi.fn()
      const machine = new CancelFlowMachine({
        steps: [
          {
            type: 'survey' as const,
            reasons: [{ id: 'seats', label: 'Too many seats', offer: { type: 'change-seats', data: {} } }],
          },
          { type: 'confirm' as const },
        ],
        onAccept,
      })
      machine.selectReason('seats')
      machine.next() // → offer
      await machine.accept({ seats: 3, previousSeats: 10 })

      expect(onAccept).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'change-seats',
          reasonId: 'seats',
          result: { seats: 3, previousSeats: 10 },
        }),
        null,
      )
    })

    it('omits result field on acceptedOffer when accept() is called without args', async () => {
      const onAccept = vi.fn()
      const machine = new CancelFlowMachine({
        steps: [
          {
            type: 'survey' as const,
            reasons: [
              { id: 'a', label: 'A', offer: { type: 'discount' as const, percentOff: 20, durationInMonths: 3 } },
            ],
          },
          { type: 'confirm' as const },
        ],
        onAccept,
      })
      machine.selectReason('a')
      machine.next()
      await machine.accept()

      const acceptedOffer = onAccept.mock.calls[0][0]
      expect(acceptedOffer.result).toBeUndefined()
    })
  })

  describe('skipToCancel', () => {
    const skipSteps = [
      {
        type: 'survey' as const,
        reasons: [{ id: 'seats', label: 'Too many seats', offer: { type: 'change-seats', data: {} } }],
      },
      { type: 'feedback' as const },
      { type: 'confirm' as const },
    ]

    it('cancels right away from an offer, skipping the confirm step', async () => {
      const onCancel = vi.fn()
      const machine = new CancelFlowMachine({ steps: skipSteps, onCancel })
      machine.selectReason('seats')
      machine.next() // -> offer
      expect(machine.getSnapshot().step).toBe('offer')

      await machine.skipToCancel()
      expect(onCancel).toHaveBeenCalledOnce()
      expect(machine.getSnapshot().step).toBe('success')
      expect(machine.getSnapshot().outcome).toBe('cancelled')
    })

    it('records usedClickToCancel and leaves the offer as presented, as the embed does', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123' },
        steps: skipSteps,
      })
      machine.selectReason('seats')
      machine.next()
      await machine.skipToCancel()

      const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string)
      expect(body.canceled).toBe(true)
      expect(body.usedClickToCancel).toBe(true)
      expect(body.presentedOffers).toHaveLength(1)
      expect(body.presentedOffers[0].accepted).toBe(false)
      expect(body.presentedOffers[0].declinedAt).toBeUndefined()
      fetchSpy.mockRestore()
    })

    it('does not record usedClickToCancel for a regular cancel', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123' },
        steps: skipSteps,
      })
      machine.selectReason('seats')
      machine.next() // -> offer
      machine.decline() // -> feedback
      machine.next() // -> confirm
      await machine.cancel()

      const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string)
      expect(body.canceled).toBe(true)
      expect(body.usedClickToCancel).toBeUndefined()
      fetchSpy.mockRestore()
    })

    it('cancels from any step in token mode and records usedClickToCancel', async () => {
      const mockApi = {
        cancelSubscription: vi.fn(async () => {}),
        createSession: vi.fn(async () => {}),
      }
      const machine = new CancelFlowMachine({
        session: 'ck_placeholder',
        steps: [
          { type: 'survey', reasons: [{ id: 'r1', label: 'Missing features' }] },
          { type: 'feedback' },
          { type: 'confirm' },
        ],
      })
      machine.initializeFromConfig(sdkConfig(), mockApi as any, {
        appId: 'a',
        customerId: 'c',
        authHash: 'h',
        mode: 'live' as const,
        issuedAt: 0,
      })
      await machine.skipToCancel()

      expect(mockApi.cancelSubscription).toHaveBeenCalled()
      const payload = (mockApi.createSession.mock.calls as unknown as [SessionPayload][])[0][0]
      expect(payload.canceled).toBe(true)
      expect(payload.usedClickToCancel).toBe(true)
    })

    it('leaves nothing behind when the cancel fails', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const handleCancel = vi.fn().mockRejectedValueOnce(new Error('card declined')).mockResolvedValue(undefined)
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123' },
        steps: skipSteps,
        handleCancel,
      })
      machine.selectReason('seats')
      machine.next()
      await machine.skipToCancel()
      expect(machine.getSnapshot().step).toBe('offer')
      expect(machine.getSnapshot().error?.message).toBe('card declined')

      // A regular cancel afterwards is not recorded as click to cancel.
      machine.decline()
      machine.next()
      await machine.cancel()
      const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string)
      expect(body.canceled).toBe(true)
      expect(body.usedClickToCancel).toBeUndefined()
      expect(body.presentedOffers[0].declinedAt).toEqual(expect.any(String))
      fetchSpy.mockRestore()
    })

    it('does nothing once the flow has ended', async () => {
      const onCancel = vi.fn()
      const machine = new CancelFlowMachine({ steps: skipSteps, onCancel })
      machine.selectReason('seats')
      machine.next()
      await machine.accept()
      expect(machine.getSnapshot().step).toBe('success')

      await machine.skipToCancel()
      expect(machine.getSnapshot().step).toBe('success')
      expect(machine.getSnapshot().outcome).toBe('saved')
      expect(onCancel).not.toHaveBeenCalled()
    })
  })

  describe('analytics mode (appId + customer)', () => {
    it('records session with only appId and customer.id (no subscriptions)', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123' },
        steps: [{ type: 'survey' as const, reasons: [{ id: 'a', label: 'A' }] }, { type: 'confirm' as const }],
      })
      machine.selectReason('a')
      machine.next()
      await machine.cancel()

      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/sessions/sdk'),
        expect.objectContaining({ method: 'POST' }),
      )
      const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string)
      expect(body.customer.id).toBe('cus_123')
      expect(body.customer.currency).toBeUndefined()
      expect(body.customer.onTrial).toBeUndefined()
      expect(body.canceled).toBe(true)
      fetchSpy.mockRestore()
    })

    it('records abort session when modal is closed before completion', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123' },
        steps: [{ type: 'survey' as const, reasons: [{ id: 'a', label: 'A' }] }, { type: 'confirm' as const }],
      })
      machine.selectReason('a')
      machine.close()

      await new Promise((r) => setTimeout(r, 0))
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/sessions/sdk'),
        expect.objectContaining({ method: 'POST' }),
      )
      const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string)
      expect(body.aborted).toBe(true)
      expect(body.canceled).toBe(false)
      fetchSpy.mockRestore()
    })

    it('does not record abort after outcome is already set', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123' },
        steps: [{ type: 'survey' as const, reasons: [{ id: 'a', label: 'A' }] }, { type: 'confirm' as const }],
      })
      machine.selectReason('a')
      machine.next()
      await machine.cancel()
      expect(fetchSpy).toHaveBeenCalledTimes(1)

      machine.close()
      await new Promise((r) => setTimeout(r, 0))
      expect(fetchSpy).toHaveBeenCalledTimes(1) // no abort after cancel
      fetchSpy.mockRestore()
    })

    it('records session when appId and customer are present', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123', email: 'test@example.com' },
        subscriptions: [
          {
            id: 'sub_456',
            start: '2024-06-01',
            status: { name: 'active' as const, currentPeriod: { start: '2025-04-01', end: '2025-05-01' } },
            items: [{ price: { id: 'price_pro', amount: { value: 2999 } } }],
          },
        ],
        steps: [
          { type: 'survey' as const, reasons: [{ id: 'expensive', label: 'Too expensive' }] },
          { type: 'confirm' as const },
        ],
      })
      machine.selectReason('expensive')
      machine.next() // → confirm
      await machine.cancel()

      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/sessions/sdk'),
        expect.objectContaining({ method: 'POST' }),
      )

      const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string)
      expect(body.customer.id).toBe('cus_123')
      expect(body.customer.email).toBe('test@example.com')
      expect(body.customer.subscriptionId).toBe('sub_456')
      expect(body.customer.planId).toBe('price_pro')
      expect(body.customer.planPrice).toBe(2999)
      expect(body.canceled).toBe(true)
      expect(body.embedVersion).toBe('sdk-react')
      fetchSpy.mockRestore()
    })

    it('maps subscription billing interval to session field', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123' },
        subscriptions: [
          {
            id: 'sub_456',
            start: '2024-06-01',
            status: { name: 'active' as const, currentPeriod: { start: '2025-04-01', end: '2025-05-01' } },
            items: [
              { price: { id: 'price_pro', amount: { value: 9900, currency: 'eur' }, duration: { interval: 'year' } } },
            ],
          },
        ],
        steps: [{ type: 'survey' as const, reasons: [{ id: 'a', label: 'A' }] }, { type: 'confirm' as const }],
      })
      machine.selectReason('a')
      machine.next()
      await machine.cancel()

      const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string)
      expect(body.customer.billingInterval).toBe('YEAR')
      expect(body.customer.currency).toBe('eur')
      expect(body.customer.planPrice).toBe(9900)
      fetchSpy.mockRestore()
    })

    it('detects trial status from subscription', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123' },
        subscriptions: [
          {
            id: 'sub_456',
            start: '2024-06-01',
            status: { name: 'trial' as const, trial: { start: '2025-04-01', end: '2025-04-14' } },
            items: [{ price: { id: 'price_pro', amount: { value: 2999 } } }],
          },
        ],
        steps: [{ type: 'survey' as const, reasons: [{ id: 'a', label: 'A' }] }, { type: 'confirm' as const }],
      })
      machine.selectReason('a')
      machine.next()
      await machine.cancel()

      const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string)
      expect(body.customer.onTrial).toBe(true)
      fetchSpy.mockRestore()
    })

    it('does not record session without appId', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        steps: [{ type: 'survey' as const, reasons: [{ id: 'a', label: 'A' }] }, { type: 'confirm' as const }],
      })
      machine.selectReason('a')
      machine.next()
      await machine.cancel()

      expect(fetchSpy).not.toHaveBeenCalled()
      fetchSpy.mockRestore()
    })

    it('records accepted offer in analytics mode', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123' },
        subscriptions: [
          {
            id: 'sub_456',
            start: '2024-06-01',
            status: { name: 'active' as const, currentPeriod: { start: '2025-04-01', end: '2025-05-01' } },
            items: [{ price: { id: 'price_pro', amount: { value: 2999 } } }],
          },
        ],
        steps: [
          {
            type: 'survey' as const,
            reasons: [
              {
                id: 'expensive',
                label: 'Too expensive',
                offer: { type: 'discount' as const, percentOff: 20, durationInMonths: 3 },
              },
            ],
          },
          { type: 'confirm' as const },
        ],
        onAccept: vi.fn(),
      })
      machine.selectReason('expensive')
      machine.next() // → offer
      await machine.accept()

      const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string)
      expect(body.canceled).toBe(false)
      expect(body.acceptedOffer.offerType).toBe('DISCOUNT')
      expect(body.acceptedOffer.couponAmount).toBe(20)
      fetchSpy.mockRestore()
    })

    it('maps stepsViewed to API enum values (feedback→FREEFORM, custom→CUSTOM, skips success)', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123' },
        steps: [
          { type: 'survey' as const, reasons: [{ id: 'a', label: 'A' }] },
          { type: 'feedback' as const },
          { type: 'nps' as any },
          { type: 'confirm' as const },
        ],
      })
      machine.selectReason('a')
      machine.next() // → feedback
      machine.next() // → nps (custom)
      machine.next() // → confirm
      await machine.cancel() // → success

      const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string)
      expect(body.stepsViewed.map((s: { stepType: string }) => s.stepType)).toEqual([
        'SURVEY',
        'FREEFORM',
        'CUSTOM',
        'CONFIRM',
      ])
      const custom = body.stepsViewed.find((s: { stepType: string }) => s.stepType === 'CUSTOM')
      expect(custom.customStepType).toBe('nps')
      fetchSpy.mockRestore()
    })

    it('populates numChoices on SURVEY stepsViewed entries', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123' },
        steps: [
          {
            type: 'survey' as const,
            reasons: [
              { id: 'a', label: 'A' },
              { id: 'b', label: 'B' },
              { id: 'c', label: 'C' },
            ],
          },
          { type: 'confirm' as const },
        ],
      })
      machine.selectReason('a')
      machine.next()
      await machine.cancel()

      const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string)
      const survey = body.stepsViewed.find((s: { stepType: string }) => s.stepType === 'SURVEY')
      expect(survey.numChoices).toBe(3)
      // guid is always populated — the step graph generates a stable id even
      // when there's no server blueprint to inherit one from.
      expect(survey.guid).toEqual(expect.any(String))
      fetchSpy.mockRestore()
    })

    it('records presented offers with full shape and accepted flag', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123' },
        steps: [
          {
            type: 'survey' as const,
            reasons: [
              { id: 'a', label: 'A', offer: { type: 'discount' as const, percentOff: 20, durationInMonths: 3 } },
            ],
          },
          { type: 'confirm' as const },
        ],
        onAccept: vi.fn(),
      })
      machine.selectReason('a')
      machine.next() // → offer
      await machine.accept()

      const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string)
      expect(body.presentedOffers).toHaveLength(1)
      expect(body.presentedOffers[0]).toMatchObject({
        offerType: 'DISCOUNT',
        discountConfig: { customAmount: 20 },
        accepted: true,
        presentedAt: expect.any(String),
        acceptedAt: expect.any(String),
      })
      expect(body.presentedOffers[0].declinedAt).toBeUndefined()
      fetchSpy.mockRestore()
    })

    it('nests offer config under per-type keys (pause → pauseConfig)', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123' },
        steps: [
          {
            type: 'survey' as const,
            reasons: [{ id: 'a', label: 'A', offer: { type: 'pause' as const, months: 2, interval: 'month' } }],
          },
          { type: 'confirm' as const },
        ],
      })
      machine.selectReason('a')
      machine.next()
      machine.decline()
      await machine.cancel()

      const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string)
      expect(body.presentedOffers[0]).toMatchObject({
        offerType: 'PAUSE',
        pauseConfig: { maxPauseLength: 2, pauseInterval: 'MONTH' },
      })
      fetchSpy.mockRestore()
    })

    it('marks presented offer declined when user declines', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123' },
        steps: [
          {
            type: 'survey' as const,
            reasons: [
              { id: 'a', label: 'A', offer: { type: 'discount' as const, percentOff: 20, durationInMonths: 3 } },
            ],
          },
          { type: 'confirm' as const },
        ],
      })
      machine.selectReason('a')
      machine.next() // → offer
      machine.decline() // → confirm
      await machine.cancel()

      const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string)
      expect(body.presentedOffers).toHaveLength(1)
      expect(body.presentedOffers[0].accepted).toBe(false)
      expect(body.presentedOffers[0].declinedAt).toEqual(expect.any(String))
      fetchSpy.mockRestore()
    })

    it('routes custom offers through CUSTOM sentinel with customOfferType', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123' },
        steps: [
          {
            type: 'survey' as const,
            reasons: [
              {
                id: 'seats',
                label: 'Too many seats',
                offer: { type: 'change-seats', data: { minSeats: 1 } } as any,
              },
            ],
          },
          { type: 'confirm' as const },
        ],
        onAccept: vi.fn(),
      })
      machine.selectReason('seats')
      machine.next() // → offer
      await machine.accept({ seats: 3, previousSeats: 10 })

      const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string)
      expect(body.acceptedOffer.offerType).toBe('CUSTOM')
      expect(body.acceptedOffer.customOfferType).toBe('change-seats')
      expect(body.acceptedOffer.customOfferResult).toEqual({ seats: 3, previousSeats: 10 })
      expect(body.acceptedOffer.couponId).toBeUndefined()
      expect(body.presentedOffers[0].offerType).toBe('CUSTOM')
      expect(body.presentedOffers[0].customOfferType).toBe('change-seats')
      fetchSpy.mockRestore()
    })

    it('uppercases pauseInterval on accepted pause offer', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123' },
        steps: [
          {
            type: 'survey' as const,
            reasons: [{ id: 'a', label: 'A', offer: { type: 'pause' as const, months: 2, interval: 'month' } }],
          },
          { type: 'confirm' as const },
        ],
        onAccept: vi.fn(),
      })
      machine.selectReason('a')
      machine.next()
      await machine.accept()

      const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string)
      expect(body.acceptedOffer.offerType).toBe('PAUSE')
      expect(body.acceptedOffer.pauseInterval).toBe('MONTH')
      expect(body.acceptedOffer.pauseDuration).toBe(2)
      fetchSpy.mockRestore()
    })

    it('populates couponDuration on accepted discount offer from offer.months', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123' },
        steps: [
          {
            type: 'survey' as const,
            reasons: [
              { id: 'a', label: 'A', offer: { type: 'discount' as const, percentOff: 25, durationInMonths: 6 } },
            ],
          },
          { type: 'confirm' as const },
        ],
        onAccept: vi.fn(),
      })
      machine.selectReason('a')
      machine.next()
      await machine.accept()

      const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string)
      expect(body.acceptedOffer.couponDuration).toBe(6)
      fetchSpy.mockRestore()
    })

    it('defaults session mode to LIVE in analytics mode', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123' },
        steps: [{ type: 'survey' as const, reasons: [{ id: 'a', label: 'A' }] }, { type: 'confirm' as const }],
      })
      machine.selectReason('a')
      machine.next()
      await machine.cancel()

      const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string)
      expect(body.mode).toBe('LIVE')
      fetchSpy.mockRestore()
    })

    it('honors mode="test" on analytics-mode sessions', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123' },
        mode: 'test',
        steps: [{ type: 'survey' as const, reasons: [{ id: 'a', label: 'A' }] }, { type: 'confirm' as const }],
      })
      machine.selectReason('a')
      machine.next()
      await machine.cancel()

      const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string)
      expect(body.mode).toBe('TEST')
      fetchSpy.mockRestore()
    })

    it('honors mode="sandbox" on analytics-mode sessions', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123' },
        mode: 'sandbox',
        steps: [{ type: 'survey' as const, reasons: [{ id: 'a', label: 'A' }] }, { type: 'confirm' as const }],
      })
      machine.selectReason('a')
      machine.next()
      await machine.cancel()

      const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string)
      expect(body.mode).toBe('SANDBOX')
      fetchSpy.mockRestore()
    })

    it('records SANDBOX when the token is signed with sandbox mode', async () => {
      const sessions: any[] = []
      const mockApi = {
        createSession: vi.fn(async (payload: any) => {
          sessions.push(payload)
        }),
        cancelSubscription: vi.fn(async () => {}),
      }
      const machine = new CancelFlowMachine({ session: 'ck_placeholder' })
      machine.initializeFromConfig(sdkConfig({ steps: [{ type: 'confirm', guid: 'c1' }] }), mockApi as any, {
        appId: 'a',
        customerId: 'c',
        authHash: 'h',
        mode: 'sandbox' as const,
        issuedAt: 0,
      })
      await machine.cancel()

      expect(sessions[0].mode).toBe('SANDBOX')
    })

    it('token mode overrides FlowConfig.mode (signed token is authoritative)', async () => {
      const sessions: any[] = []
      const mockApi = {
        createSession: vi.fn(async (payload: any) => {
          sessions.push(payload)
        }),
        cancelSubscription: vi.fn(async () => {}),
      }
      // Config says 'test' but token says 'live' — token should win.
      const machine = new CancelFlowMachine({ session: 'ck_placeholder', mode: 'test' })
      machine.initializeFromConfig(sdkConfig({ steps: [{ type: 'confirm', guid: 'c1' }] }), mockApi as any, {
        appId: 'a',
        customerId: 'c',
        authHash: 'h',
        mode: 'live' as const,
        issuedAt: 0,
      })
      await machine.cancel()

      expect(sessions[0].mode).toBe('LIVE')
    })

    it('includes token-mode passthrough fields and blueprint guids in token mode', async () => {
      const sessions: any[] = []
      const mockApi = {
        createSession: vi.fn(async (payload: any) => {
          sessions.push(payload)
        }),
        cancelSubscription: vi.fn(async () => {}),
      }
      const machine = new CancelFlowMachine({ session: 'ck_placeholder' })
      machine.initializeFromConfig(
        sdkConfig({
          autoOptimizationKey: 'variant-b',
          settings: {
            clickToCancelEnabled: true,
            strictFTCComplianceEnabled: true,
            discountCooldown: 30,
            pauseCooldown: 60,
          },
          steps: [
            {
              type: 'survey',
              guid: 'step_survey_1',
              reasons: [{ id: 'r1', label: 'Too expensive' }],
            },
            { type: 'confirm', guid: 'step_confirm_1' },
          ],
        }),
        mockApi as any,
        { appId: 'app_1', customerId: 'cus_1', authHash: 'h', mode: 'live' as const, issuedAt: 0 },
      )
      machine.selectReason('r1')
      machine.next() // → confirm
      await machine.cancel()

      expect(sessions).toHaveLength(1)
      const payload = sessions[0]
      expect(payload.surveyId).toBe('step_survey_1')
      expect(payload.clickToCancelEnabled).toBe(true)
      expect(payload.strictFTCComplianceEnabled).toBe(true)
      expect(payload.usedClickToCancel).toBe(false)
      expect(payload.autoOptimizationUsed).toBe(true)
      expect(payload.autoOptimizationKey).toBe('variant-b')
      expect(payload.discountCooldown).toBe(30)
      expect(payload.pauseCooldown).toBe(60)
      expect(payload.discountCooldownApplied).toBe(false)
      expect(payload.pauseCooldownApplied).toBe(false)
      const survey = payload.stepsViewed.find((s: any) => s.stepType === 'SURVEY')
      const confirm = payload.stepsViewed.find((s: any) => s.stepType === 'CONFIRM')
      expect(survey.guid).toBe('step_survey_1')
      expect(confirm.guid).toBe('step_confirm_1')
    })

    it('does not include token-mode passthrough fields in analytics mode', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
      const machine = new CancelFlowMachine({
        appId: 'app_test',
        customer: { id: 'cus_123' },
        steps: [{ type: 'survey' as const, reasons: [{ id: 'a', label: 'A' }] }, { type: 'confirm' as const }],
      })
      machine.selectReason('a')
      machine.next()
      await machine.cancel()

      const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string)
      expect(body.surveyId).toBeUndefined()
      expect(body.clickToCancelEnabled).toBeUndefined()
      expect(body.strictFTCComplianceEnabled).toBeUndefined()
      expect(body.autoOptimizationUsed).toBeUndefined()
      expect(body.discountCooldown).toBeUndefined()
      fetchSpy.mockRestore()
    })

    // Pins the token + direct-customer enrichment path. The token's signed
    // customerId / subscriptionId are authoritative; consumer-supplied direct
    // data fills in extras (email, plan, currency, custom metadata) on the
    // recorded session. Regressing this would silently drop client-side
    // context from session records.
    it('merges direct customer data over token-derived ids in token mode', async () => {
      const sessions: any[] = []
      const mockApi = {
        createSession: vi.fn(async (payload: any) => {
          sessions.push(payload)
        }),
        cancelSubscription: vi.fn(async () => {}),
      }
      const machine = new CancelFlowMachine({
        session: 'ck_placeholder',
        appId: 'app_test',
        customer: { id: 'will-be-overridden', email: 'jane@acme.com' },
        subscriptions: [
          {
            id: 'will-be-overridden-too',
            start: '2024-06-01',
            status: { name: 'active' as const, currentPeriod: { start: '2025-04-01', end: '2025-05-01' } },
            items: [{ price: { id: 'price_pro', amount: { value: 4999, currency: 'usd' } } }],
          },
        ],
      })
      machine.initializeFromConfig(sdkConfig({ steps: [{ type: 'confirm', guid: 'c1' }] }), mockApi as any, {
        appId: 'app_test',
        customerId: 'token_cus',
        subscriptionId: 'token_sub',
        authHash: 'h',
        mode: 'live' as const,
        issuedAt: 0,
      })
      await machine.cancel()

      expect(sessions).toHaveLength(1)
      const customer = sessions[0].customer
      // Token wins on identity:
      expect(customer.id).toBe('token_cus')
      expect(customer.subscriptionId).toBe('token_sub')
      // Direct data fills in client-side context the server didn't have:
      expect(customer.email).toBe('jane@acme.com')
      expect(customer.planId).toBe('price_pro')
      expect(customer.planPrice).toBe(4999)
      expect(customer.currency).toBe('usd')
    })

    // The customerAttributes layer is recorded on the session like the
    // embed's, winning key conflicts with customer.metadata.
    it('records customerAttributes on the session customer in token mode', async () => {
      const sessions: any[] = []
      const mockApi = {
        createSession: vi.fn(async (payload: any) => {
          sessions.push(payload)
        }),
        cancelSubscription: vi.fn(async () => {}),
      }
      const machine = new CancelFlowMachine({
        session: 'ck_placeholder',
        appId: 'app_test',
        customer: { id: 'cus_123', metadata: { plan: 'pro', seats: 4 } },
        customerAttributes: { plan: 'enterprise', videosCreated: 28 },
      })
      machine.initializeFromConfig(sdkConfig({ steps: [{ type: 'confirm', guid: 'c1' }] }), mockApi as any, {
        appId: 'app_test',
        customerId: 'cus_123',
        authHash: 'h',
        mode: 'live' as const,
        issuedAt: 0,
      })
      await machine.cancel()

      expect(sessions).toHaveLength(1)
      expect(sessions[0].customer.customAttributes).toEqual({
        plan: 'enterprise',
        seats: 4,
        videosCreated: 28,
      })
    })

    it('records customerAttributes on the session customer without a customer prop', async () => {
      const sessions: any[] = []
      const mockApi = {
        createSession: vi.fn(async (payload: any) => {
          sessions.push(payload)
        }),
        cancelSubscription: vi.fn(async () => {}),
      }
      const machine = new CancelFlowMachine({
        session: 'ck_placeholder',
        customerAttributes: { videosCreated: 28 },
      })
      machine.initializeFromConfig(sdkConfig({ steps: [{ type: 'confirm', guid: 'c1' }] }), mockApi as any, {
        appId: 'app_test',
        customerId: 'cus_123',
        authHash: 'h',
        mode: 'live' as const,
        issuedAt: 0,
      })
      await machine.cancel()

      expect(sessions).toHaveLength(1)
      expect(sessions[0].customer.id).toBe('cus_123')
      expect(sessions[0].customer.customAttributes).toEqual({ videosCreated: 28 })
    })

    describe('segment, A/B test and customer data endpoint', () => {
      const creds = {
        appId: 'app_test',
        customerId: 'cus_123',
        subscriptionId: 'sub_token',
        authHash: 'h',
        mode: 'live' as const,
        issuedAt: 0,
      }
      const tokenFlow = (config: Partial<SdkConfig>, customerAttributes?: Record<string, unknown>) => {
        const sessions: SessionPayload[] = []
        const mockApi = {
          createSession: vi.fn(async (payload: SessionPayload) => {
            sessions.push(payload)
          }),
          cancelSubscription: vi.fn(async () => {}),
          setSubscription: vi.fn(),
        }
        const machine = new CancelFlowMachine({ session: 'ck_placeholder', customerAttributes })
        machine.initializeFromConfig(sdkConfig(config), mockApi as any, creds)
        return { machine, mockApi, sessions }
      }

      it('records the segment and A/B test the config names on the session', async () => {
        const { machine, sessions } = tokenFlow({
          steps: [{ type: 'confirm', guid: 'c1' }],
          segmentId: 'seg_1',
          abtest: 'ab_1',
        })
        await machine.cancel()

        expect(sessions[0]).toMatchObject({ segmentId: 'seg_1', abtest: 'ab_1' })
      })

      it('leaves them off the session when the config has none', async () => {
        const { machine, sessions } = tokenFlow({ steps: [{ type: 'confirm', guid: 'c1' }] })
        await machine.cancel()

        expect(sessions[0].segmentId).toBeUndefined()
        expect(sessions[0].abtest).toBeUndefined()
      })

      it('acts on the subscription the customer data endpoint picked', async () => {
        const { machine, mockApi, sessions } = tokenFlow({
          steps: [{ type: 'confirm', guid: 'c1' }],
          subscriptionId: 'sub_endpoint',
        })
        await machine.cancel()

        expect(mockApi.setSubscription).toHaveBeenCalledWith('sub_endpoint')
        expect(sessions[0].customer?.subscriptionId).toBe('sub_endpoint')
      })

      it("keeps the token's subscription when the endpoint picked none", async () => {
        const { machine, mockApi, sessions } = tokenFlow({ steps: [{ type: 'confirm', guid: 'c1' }] })
        await machine.cancel()

        expect(mockApi.setSubscription).not.toHaveBeenCalled()
        expect(sessions[0].customer?.subscriptionId).toBe('sub_token')
      })

      it("uses the endpoint's attributes in merge fields and on the session, under the developer's", async () => {
        const { machine, sessions } = tokenFlow(
          {
            steps: [{ type: 'confirm', guid: 'c1', title: 'Leaving {{TEAM|your team}} on {{TIER|free}}?' }],
            customerAttributes: { TEAM: 'Acme', TIER: 'gold' },
          },
          { TIER: 'platinum' },
        )
        expect((machine.getStepConfig('confirm') as any).title).toBe('Leaving Acme on platinum?')

        await machine.cancel()
        expect(sessions[0].customer?.customAttributes).toEqual({ TEAM: 'Acme', TIER: 'platinum' })
      })

      it("replaces the endpoint's attributes when the config loads again", async () => {
        const { machine, mockApi, sessions } = tokenFlow({
          steps: [{ type: 'confirm', guid: 'c1' }],
          customerAttributes: { TEAM: 'Acme', OLD: 'yes' },
        })
        machine.initializeFromConfig(
          sdkConfig({ steps: [{ type: 'confirm', guid: 'c1' }], customerAttributes: { TEAM: 'Initech' } }),
          mockApi as any,
          creds,
        )
        await machine.cancel()

        expect(sessions[0].customer?.customAttributes).toEqual({ TEAM: 'Initech' })
      })
    })
  })

  describe('customer exposure', () => {
    it('exposes customer as null in local mode', () => {
      const machine = new CancelFlowMachine(baseConfig)
      expect(machine.getSnapshot().customer).toBeNull()
    })

    it('exposes customer from sdk config in token mode', () => {
      const machine = new CancelFlowMachine({ session: 'ck_placeholder' })
      const mockCustomer = { id: 'cus_123', email: 'test@example.com' }

      machine.initializeFromConfig(
        sdkConfig({
          customer: mockCustomer,
          steps: [
            { type: 'survey', guid: 's1', reasons: [{ id: 'r1', label: 'Test' }] },
            { type: 'confirm', guid: 'c1' },
          ],
        }),
        {} as any,
        { appId: 'a', customerId: 'c', authHash: 'h', mode: 'live' as const, issuedAt: 0 },
      )

      expect(machine.getSnapshot().customer).toEqual(mockCustomer)
    })
  })

  describe('state.subscriptions and state.customer', () => {
    const subscription = {
      id: 's',
      start: '2024-01-01',
      status: { name: 'active' as const, currentPeriod: { start: '2025-04-01', end: '2025-05-01' } },
      items: [{ price: { id: 'p', amount: { value: 100, currency: 'USD' } } }],
    }

    it('exposes the customer and subscriptions from analytics-mode props', () => {
      // Regression: state.customer used to be null in analytics mode despite
      // the customer prop being set, because buildInitialState was passed
      // null at construction time.
      const machine = new CancelFlowMachine({
        ...baseConfig,
        appId: 'a',
        customer: { id: 'cus_1', email: 'jane@acme.com' },
        subscriptions: [subscription],
      })
      const snap = machine.getSnapshot()
      expect(snap.customer).toEqual({ id: 'cus_1', email: 'jane@acme.com' })
      expect(snap.subscriptions).toEqual([subscription])
    })

    it('defaults to no customer and empty subscriptions in open-source mode', () => {
      const machine = new CancelFlowMachine(baseConfig)
      const snap = machine.getSnapshot()
      expect(snap.customer).toBeNull()
      expect(snap.subscriptions).toEqual([])
    })

    it('populates state.subscriptions from the server config in token mode', () => {
      const machine = new CancelFlowMachine({ session: 'ck_placeholder' })
      machine.initializeFromConfig(
        sdkConfig({
          customer: { id: 'cus_1' },
          subscriptions: [subscription],
          steps: [
            { type: 'survey', guid: 's1', reasons: [{ id: 'r1', label: 'Test' }] },
            { type: 'confirm', guid: 'c1' },
          ],
        }),
        {} as any,
        { appId: 'a', customerId: 'c', authHash: 'h', mode: 'live' as const, issuedAt: 0 },
      )
      expect(machine.getSnapshot().subscriptions).toEqual([subscription])
    })
  })

  describe('freeform reasons', () => {
    const withFreeform = {
      steps: [
        {
          type: 'survey' as const,
          reasons: [
            { id: 'other', label: 'Other', freeform: true },
            { id: 'expensive', label: 'Too expensive' },
          ],
        },
        { type: 'confirm' as const },
      ],
    }

    it('initial followupResponse is empty', () => {
      const machine = new CancelFlowMachine(withFreeform)
      expect(machine.getSnapshot().followupResponse).toBe('')
    })

    it('setFollowupResponse updates state', () => {
      const machine = new CancelFlowMachine(withFreeform)
      machine.setFollowupResponse('Switching to a competitor')
      expect(machine.getSnapshot().followupResponse).toBe('Switching to a competitor')
    })

    it('resets followupResponse when switching reasons', () => {
      const machine = new CancelFlowMachine(withFreeform)
      machine.selectReason('other')
      machine.setFollowupResponse('typed something')
      machine.selectReason('expensive')
      expect(machine.getSnapshot().followupResponse).toBe('')
    })
  })

  describe('standalone OfferStep accepts', () => {
    it('omits reasonId when the offer was not routed from a survey', async () => {
      const onAccept = vi.fn()
      const machine = new CancelFlowMachine({
        steps: [
          {
            type: 'offer',
            guid: 'pause_prompt',
            offer: {
              type: 'pause',
              months: 2,
              copy: { headline: 'Pause?', body: '', cta: 'Pause', declineCta: 'No' },
            },
          },
          { type: 'confirm' },
        ],
        onAccept,
      })

      await machine.accept()

      expect(onAccept).toHaveBeenCalledTimes(1)
      const [accepted] = onAccept.mock.calls[0]
      expect(accepted.type).toBe('pause')
      expect(accepted.reasonId).toBeUndefined()
    })
  })
})

describe('i18n / messages', () => {
  it('resolves default messages with no i18n config', () => {
    const machine = new CancelFlowMachine(baseConfig)
    expect(machine.messages.common.continue).toBe('Continue')
    expect(machine.messages.confirm.cta).toBe('Cancel subscription')
  })

  it('layers i18n overrides onto the defaults', () => {
    const machine = new CancelFlowMachine({
      ...baseConfig,
      i18n: {
        locale: 'en',
        messages: {
          en: {
            common: { continue: 'Keep going' },
            confirm: { cta: { immediate: 'Cancel', atPeriodEnd: 'Turn off auto-renew' } },
          },
        },
      },
    })
    expect(machine.messages.common.continue).toBe('Keep going')
    expect(machine.messages.confirm.cta).toEqual({ immediate: 'Cancel', atPeriodEnd: 'Turn off auto-renew' })
    expect(machine.messages.common.back).toBe('Back')
  })

  it('local-mode offers without copy take it from the catalog, in the language that settles', () => {
    const machine = new CancelFlowMachine({
      ...baseConfig,
      steps: [{ type: 'offer', offer: { type: 'pause', months: 2 } }, { type: 'confirm' }],
    })
    expect(machine.currentOffer?.copy.declineCta).toBe('No thanks')
    machine.setLocale('es', {
      offer: { defaultCopy: { pause: { headline: '¿Una pausa?' }, declineCta: 'No, gracias' } },
    })
    expect(machine.locale).toBe('es')
    expect(machine.currentOffer?.copy).toMatchObject({ headline: '¿Una pausa?', declineCta: 'No, gracias' })
    expect(machine.getSnapshot().currentStepId).toBe('step-0-offer')
  })

  it('stays English, durations and all, when the requested language has no translation', () => {
    const machine = new CancelFlowMachine({
      ...baseConfig,
      i18n: { locale: 'sv' },
      steps: [{ type: 'offer', offer: { type: 'pause', months: 3 } }, { type: 'confirm' }],
    })
    // No Swedish pack and no Swedish overrides: "3 months", not "3 månader".
    machine.setLocale('sv', undefined)
    expect(machine.locale).toBe('en')
    expect(machine.currentOffer?.copy.body).toBe('Pause your subscription for up to 3 months.')
  })

  it('leaves cancelAtPeriodEnd null in local mode', () => {
    const machine = new CancelFlowMachine(baseConfig)
    expect(machine.getSnapshot().cancelAtPeriodEnd).toBeNull()
  })

  it('threads the server-resolved cancelAtPeriodEnd into state in token mode', () => {
    for (const value of [true, false]) {
      const machine = new CancelFlowMachine({ session: 'ck_placeholder' })
      machine.initializeFromConfig(
        sdkConfig({
          settings: {
            clickToCancelEnabled: false,
            strictFTCComplianceEnabled: false,
            cancelAtPeriodEnd: value,
          },
        }),
        {} as any,
        { appId: 'a', customerId: 'c', authHash: 'h', mode: 'live' as const, issuedAt: 0 },
      )
      expect(machine.getSnapshot().cancelAtPeriodEnd).toBe(value)
    }
  })
})

describe('org-level translations (token mode)', () => {
  function initWith(config: Partial<SdkConfig>, i18n?: import('../../src/core/messages').I18nConfig) {
    const machine = new CancelFlowMachine(i18n ? { session: 'ck_placeholder', i18n } : { session: 'ck_placeholder' })
    machine.initializeFromConfig(sdkConfig(config), {} as any, {
      appId: 'a',
      customerId: 'c',
      authHash: 'h',
      mode: 'live' as const,
      issuedAt: 0,
    })
    return machine
  }

  it('applies config.translations onto the defaults', () => {
    const machine = initWith({
      translations: { en: { common: { continue: 'Org continue' }, confirm: { goBack: 'Org go back' } } },
    })
    expect(machine.messages.common.continue).toBe('Org continue')
    expect(machine.messages.confirm.goBack).toBe('Org go back')
    expect(machine.messages.common.back).toBe('Back')
  })

  it('developer i18n messages beat org translations', () => {
    const machine = initWith(
      { translations: { en: { common: { continue: 'Org continue', done: 'Org done' } } } },
      { locale: 'en', messages: { en: { common: { continue: 'Developer continue' } } } },
    )
    expect(machine.messages.common.continue).toBe('Developer continue')
    expect(machine.messages.common.done).toBe('Org done')
  })

  it('leaves the pre-fetch resolution untouched when the config has no translations', () => {
    const machine = initWith({})
    expect(machine.messages.common.continue).toBe('Continue')
  })
})

describe('local-mode cancelAtPeriodEnd declaration', () => {
  it('threads the declared timing into state', () => {
    for (const value of [true, false]) {
      const machine = new CancelFlowMachine({ ...baseConfig, cancelAtPeriodEnd: value })
      expect(machine.getSnapshot().cancelAtPeriodEnd).toBe(value)
    }
  })

  it('stays null when undeclared', () => {
    const machine = new CancelFlowMachine(baseConfig)
    expect(machine.getSnapshot().cancelAtPeriodEnd).toBeNull()
  })

  it('token-mode server value overrides the local declaration', () => {
    const machine = new CancelFlowMachine({ session: 'ck_placeholder', cancelAtPeriodEnd: true })
    machine.initializeFromConfig(
      sdkConfig({
        settings: { clickToCancelEnabled: false, strictFTCComplianceEnabled: false, cancelAtPeriodEnd: false },
      }),
      {} as any,
      { appId: 'a', customerId: 'c', authHash: 'h', mode: 'live' as const, issuedAt: 0 },
    )
    expect(machine.getSnapshot().cancelAtPeriodEnd).toBe(false)
  })
})

// Pavel's review on #34: the local declaration must not leak into token mode
// even when the server omits settings.cancelAtPeriodEnd — display would
// otherwise diverge from the cancel action's own end-of-period fallback.
describe('token mode ignores the local timing declaration', () => {
  it('stays null when the server omits cancelAtPeriodEnd despite a local declaration', () => {
    const machine = new CancelFlowMachine({ session: 'ck_placeholder', cancelAtPeriodEnd: false })
    machine.initializeFromConfig(
      sdkConfig({ settings: { clickToCancelEnabled: false, strictFTCComplianceEnabled: false } }),
      {} as any,
      { appId: 'a', customerId: 'c', authHash: 'h', mode: 'live' as const, issuedAt: 0 },
    )
    expect(machine.getSnapshot().cancelAtPeriodEnd).toBeNull()
  })

  it('stays null pre-fetch in token mode', () => {
    const machine = new CancelFlowMachine({ session: 'ck_placeholder', cancelAtPeriodEnd: false })
    expect(machine.getSnapshot().cancelAtPeriodEnd).toBeNull()
  })
})
