import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CancelFlow } from '../../src/components/cancel-flow'
import type { AcceptedOffer, CancelFlowProps, CustomOfferProps, Step } from '../../src/core/types'

const steps: Step[] = [
  {
    type: 'survey',
    title: 'Why are you leaving?',
    description: 'Your feedback helps us improve.',
    reasons: [
      {
        id: 'expensive',
        label: 'Too expensive',
        offer: { type: 'discount', percentOff: 20, durationInMonths: 3 },
      },
      {
        id: 'not-using',
        label: 'Not using it enough',
        offer: { type: 'pause', months: 2 },
      },
      { id: 'missing', label: 'Missing features' },
    ],
  },
  { type: 'feedback', title: 'Any feedback?' },
  {
    type: 'confirm',
    title: 'Confirm cancellation',
    description: 'Access continues until end of billing period.',
  },
]

function renderFlow(overrides: Partial<Parameters<typeof CancelFlow>[0]> = {}) {
  const onAccept = vi.fn<(offer: AcceptedOffer) => Promise<void>>().mockResolvedValue(undefined)
  const onCancel = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  const onClose = vi.fn()

  const result = render(
    <CancelFlow steps={steps} onAccept={onAccept} onCancel={onCancel} onClose={onClose} {...overrides} />,
  )

  return { ...result, onAccept, onCancel, onClose }
}

describe('CancelFlow', () => {
  it('renders the survey step with reasons', () => {
    renderFlow()
    expect(screen.getByText('Why are you leaving?')).toBeInTheDocument()
    expect(screen.getByText('Too expensive')).toBeInTheDocument()
    expect(screen.getByText('Not using it enough')).toBeInTheDocument()
    expect(screen.getByText('Missing features')).toBeInTheDocument()
  })

  it('renders inside a modal with dialog role', () => {
    renderFlow()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('continue button is disabled until a reason is selected', () => {
    renderFlow()
    const continueBtn = screen.getByText('Continue')
    expect(continueBtn).toBeDisabled()
  })

  it('selects a reason and enables continue', async () => {
    const user = userEvent.setup()
    renderFlow()

    await user.click(screen.getByText('Too expensive'))
    expect(screen.getByText('Continue')).toBeEnabled()
  })

  it('navigates to offer step when reason has an offer', async () => {
    const user = userEvent.setup()
    renderFlow()

    await user.click(screen.getByText('Too expensive'))
    await user.click(screen.getByText('Continue'))

    // Should show the offer step with discount copy
    expect(screen.getByText('Accept offer')).toBeInTheDocument()
    expect(screen.getByText('No thanks')).toBeInTheDocument()
  })

  it('skips offer when reason has no offer', async () => {
    const user = userEvent.setup()
    renderFlow()

    await user.click(screen.getByText('Missing features'))
    await user.click(screen.getByText('Continue'))

    // Should skip to feedback since 'missing' has no offer
    expect(screen.getByText('Any feedback?')).toBeInTheDocument()
  })

  it('accepts an offer and shows success', async () => {
    const user = userEvent.setup()
    const { onAccept } = renderFlow()

    await user.click(screen.getByText('Too expensive'))
    await user.click(screen.getByText('Continue'))
    await user.click(screen.getByText('Accept offer'))

    // Built-in offer types get type-specific success copy (embed parity);
    // the generic "Welcome back!" remains the fallback for other types.
    await waitFor(() => {
      expect(screen.getByText('Discount applied.')).toBeInTheDocument()
    })
    expect(onAccept).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'discount', percentOff: 20, durationInMonths: 3 }),
      null,
    )
  })

  it('declines an offer and goes to feedback', async () => {
    const user = userEvent.setup()
    renderFlow()

    await user.click(screen.getByText('Too expensive'))
    await user.click(screen.getByText('Continue'))
    await user.click(screen.getByText('No thanks'))

    expect(screen.getByText('Any feedback?')).toBeInTheDocument()
  })

  it('completes the full cancel path', async () => {
    const user = userEvent.setup()
    const { onCancel } = renderFlow()

    await user.click(screen.getByText('Missing features'))
    await user.click(screen.getByText('Continue'))

    // Feedback step — click continue
    await user.click(screen.getByText('Continue'))

    // Confirm step
    expect(screen.getByText('Confirm cancellation')).toBeInTheDocument()
    await user.click(screen.getByText('Cancel subscription'))

    await waitFor(() => {
      expect(screen.getByText('Subscription cancelled')).toBeInTheDocument()
    })
    expect(onCancel).toHaveBeenCalled()
  })

  it('closes on Escape key', async () => {
    const user = userEvent.setup()
    const { onClose } = renderFlow()

    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalled()
  })

  it('closes on overlay click', async () => {
    const user = userEvent.setup()
    const { onClose } = renderFlow()

    // Click the overlay (first child of ck-cancel-flow)
    const overlay = document.querySelector('.ck-overlay')!
    await user.click(overlay)
    expect(onClose).toHaveBeenCalled()
  })

  it('applies appearance variables as CSS custom properties', () => {
    renderFlow({
      appearance: {
        variables: {
          colorPrimary: '#ff0000',
          borderRadius: '20px',
        },
      },
    })

    const root = document.querySelector('.ck-cancel-flow') as HTMLElement
    expect(root.style.getPropertyValue('--ck-color-primary')).toBe('#ff0000')
    expect(root.style.getPropertyValue('--ck-border-radius')).toBe('20px')
  })

  it('uses custom ReasonButton component', () => {
    renderFlow({
      components: {
        ReasonButton: ({ reason, isSelected, onSelect }) => (
          <button type="button" data-testid={`custom-${reason.id}`} onClick={() => onSelect(reason.id)}>
            Custom: {reason.label}
          </button>
        ),
      },
    })

    expect(screen.getByTestId('custom-expensive')).toBeInTheDocument()
    expect(screen.getByText('Custom: Too expensive')).toBeInTheDocument()
  })

  it('navigates back from confirm to feedback', async () => {
    const user = userEvent.setup()
    renderFlow()

    await user.click(screen.getByText('Missing features'))
    await user.click(screen.getByText('Continue'))
    // Skip feedback
    await user.click(screen.getByText('Continue'))
    // On confirm step
    expect(screen.getByText('Confirm cancellation')).toBeInTheDocument()

    await user.click(screen.getByText('Go back'))
    expect(screen.getByText('Any feedback?')).toBeInTheDocument()
  })

  it('shows close button in header', () => {
    renderFlow()
    expect(screen.getByLabelText('Close')).toBeInTheDocument()
  })

  // If a developer declares a custom step but
  // forgets to register a component, the fallback warns and skips via effect
  // rather than crashing the render.
  it('warns and skips a custom step with no registered component', async () => {
    const user = userEvent.setup()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const stepsWithUnregistered: Step[] = [
      { type: 'survey', reasons: [{ id: 'a', label: 'Pick me' }] },
      { type: 'nps' }, // no customComponents.nps registered
      { type: 'confirm', title: 'Confirm cancellation' },
    ]
    render(
      <CancelFlow
        steps={stepsWithUnregistered}
        onAccept={vi.fn().mockResolvedValue(undefined)}
        onCancel={vi.fn().mockResolvedValue(undefined)}
      />,
    )

    await user.click(screen.getByText('Pick me'))
    await user.click(screen.getByText('Continue'))

    // nps step is skipped; we land on confirm
    await waitFor(() => {
      expect(screen.getByText('Confirm cancellation')).toBeInTheDocument()
    })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('No component registered for step type "nps"'))
    warn.mockRestore()
  })

  it('renders a registered custom offer component at the offer step', async () => {
    const user = userEvent.setup()
    const customSteps: Step[] = [
      {
        type: 'survey',
        reasons: [
          {
            id: 'seats',
            label: 'Too many seats',
            offer: { type: 'change-seats', data: { currentSeats: 10 } },
          },
        ],
      },
      { type: 'confirm' },
    ]

    const onAccept = vi.fn<(offer: AcceptedOffer) => Promise<void>>().mockResolvedValue(undefined)
    render(
      <CancelFlow
        steps={customSteps}
        onAccept={onAccept}
        onCancel={vi.fn().mockResolvedValue(undefined)}
        customComponents={{
          'change-seats': ({ onAccept: accept }: CustomOfferProps) => (
            <button type="button" data-testid="custom-offer" onClick={() => accept({ seats: 3 })}>
              Reduce to 3 seats
            </button>
          ),
        }}
      />,
    )

    await user.click(screen.getByText('Too many seats'))
    await user.click(screen.getByText('Continue'))
    expect(screen.getByTestId('custom-offer')).toBeInTheDocument()

    await user.click(screen.getByTestId('custom-offer'))
    await waitFor(() =>
      expect(onAccept).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'change-seats', result: { seats: 3 } }),
        null,
      ),
    )
  })

  it('gives a custom offer its merged data and the attributes behind it', async () => {
    const user = userEvent.setup()
    render(
      <CancelFlow
        customer={{ id: 'cus_1', name: 'Ana' }}
        customerAttributes={{ SEATS: 3 }}
        steps={[
          {
            type: 'survey',
            reasons: [
              {
                id: 'seats',
                label: 'Too many seats',
                offer: {
                  type: 'change-seats',
                  data: { headline: 'Keep {{SEATS|your}} seats, {{CUSTOMER_NAME.FIRST|friend}}' },
                },
              },
            ],
          },
          { type: 'confirm', title: 'Confirm cancellation' },
        ]}
        onCancel={vi.fn().mockResolvedValue(undefined)}
        customComponents={{
          'change-seats': ({ offer, attributes }: CustomOfferProps) => (
            <div data-testid="custom-offer">
              {(offer as { data?: { headline?: string } }).data?.headline} | {typeof attributes?.SEATS}
            </div>
          ),
        }}
      />,
    )

    await user.click(screen.getByText('Too many seats'))
    await user.click(screen.getByText('Continue'))
    expect(screen.getByTestId('custom-offer')).toHaveTextContent('Keep 3 seats, Ana | number')
  })

  it('lets a custom offer cancel right away, skipping the rest of the flow and confirm', async () => {
    const user = userEvent.setup()
    const onCancel = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
    render(
      <CancelFlow
        steps={[
          { type: 'survey', reasons: [{ id: 'seats', label: 'Too many seats', offer: { type: 'change-seats' } }] },
          { type: 'feedback', title: 'Any feedback?' },
          { type: 'confirm', title: 'Confirm cancellation' },
        ]}
        onCancel={onCancel}
        customComponents={{
          'change-seats': ({ onSkipToCancel }: CustomOfferProps) => (
            <button type="button" data-testid="skip" onClick={() => onSkipToCancel?.()}>
              Cancel now
            </button>
          ),
        }}
      />,
    )

    await user.click(screen.getByText('Too many seats'))
    await user.click(screen.getByText('Continue'))
    await user.click(screen.getByTestId('skip'))

    await waitFor(() => expect(onCancel).toHaveBeenCalledOnce())
    expect(screen.queryByText('Any feedback?')).not.toBeInTheDocument()
    expect(screen.queryByText('Confirm cancellation')).not.toBeInTheDocument()
  })

  it('hands custom offers the resolved messages and the chrome language', async () => {
    const user = userEvent.setup()
    render(
      <CancelFlow
        steps={[{ type: 'survey', reasons: [{ id: 'a', label: 'Pick me', offer: { type: 'change-seats' } }] }]}
        onCancel={vi.fn().mockResolvedValue(undefined)}
        i18n={{ locale: 'en-GB', messages: { 'en-GB': { common: { processing: 'Hang on' } } } }}
        customComponents={{
          'change-seats': ({ messages, locale }: CustomOfferProps) => (
            <p data-testid="custom-offer">
              {locale} {messages?.common.processing}
            </p>
          ),
        }}
      />,
    )
    await user.click(screen.getByText('Pick me'))
    await user.click(screen.getByText('Continue'))
    expect(screen.getByTestId('custom-offer')).toHaveTextContent('en-GB Hang on')
  })

  it('renders the close button alongside step content', () => {
    renderFlow()
    // Close button is the only chrome — always present at the modal level.
    expect(screen.getByLabelText('Close')).toBeInTheDocument()
    // Body content renders below it.
    expect(screen.getByText('Too expensive')).toBeInTheDocument()
  })

  it('forwards classNames.overlay to the overlay element', () => {
    renderFlow({ classNames: { overlay: 'my-overlay-class' } })
    // The overlay is the outermost dialog wrapper. Walk up from the dialog
    // node to find it; querying by class would couple the test to the SDK's
    // own class names.
    const dialog = screen.getByRole('dialog')
    const overlay = dialog.parentElement
    expect(overlay).not.toBeNull()
    expect(overlay).toHaveClass('my-overlay-class')
  })

  it('warns and skips an unregistered custom offer type', async () => {
    const user = userEvent.setup()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const stepsWithUnknownOffer: Step[] = [
      {
        type: 'survey',
        reasons: [
          {
            id: 'pick',
            label: 'Pick me',
            // Custom offer type with no customComponents entry; the SDK
            // should warn and advance via decline rather than render blank.
            offer: { type: 'mystery-offer', data: {} },
          },
        ],
      },
      { type: 'confirm', title: 'Confirm cancellation' },
    ]
    render(
      <CancelFlow
        steps={stepsWithUnknownOffer}
        onAccept={vi.fn().mockResolvedValue(undefined)}
        onCancel={vi.fn().mockResolvedValue(undefined)}
      />,
    )

    await user.click(screen.getByText('Pick me'))
    await user.click(screen.getByText('Continue'))

    await waitFor(() => {
      expect(screen.getByText('Confirm cancellation')).toBeInTheDocument()
    })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('No component registered for offer type "mystery-offer"'))
    warn.mockRestore()
  })

  it('renders a freeform textarea when the selected reason has freeform: true', async () => {
    const user = userEvent.setup()
    const freeformSteps: Step[] = [
      {
        type: 'survey',
        reasons: [
          { id: 'other', label: 'Other', freeform: true },
          { id: 'expensive', label: 'Too expensive' },
        ],
      },
      { type: 'confirm', title: 'Confirm cancellation' },
    ]
    render(
      <CancelFlow
        steps={freeformSteps}
        onAccept={vi.fn().mockResolvedValue(undefined)}
        onCancel={vi.fn().mockResolvedValue(undefined)}
      />,
    )

    // No textarea before any reason is selected.
    expect(screen.queryByLabelText('Additional detail')).toBeNull()

    await user.click(screen.getByText('Other'))
    const textarea = await screen.findByLabelText('Additional detail')

    await user.type(textarea, 'switching to a competitor')
    expect(textarea).toHaveValue('switching to a competitor')

    // Switching to a non-freeform reason hides the textarea and clears state.
    await user.click(screen.getByText('Too expensive'))
    expect(screen.queryByLabelText('Additional detail')).toBeNull()
  })

  it('does not render an "access continues" notice on the confirm step', () => {
    render(
      <CancelFlow
        appId="app_test"
        customer={{ id: 'cus_1' }}
        subscriptions={[
          {
            id: 'sub_1',
            start: '2024-01-01',
            status: { name: 'active', currentPeriod: { start: '2025-04-01', end: '2025-05-01' } },
            items: [{ price: { id: 'p', amount: { value: 100, currency: 'USD' } } }],
          },
        ]}
        steps={[{ type: 'confirm', title: 'Confirm cancellation' }]}
        onCancel={vi.fn().mockResolvedValue(undefined)}
      />,
    )

    // Local mode doesn't know the flow's cancel timing, so the notice must
    // stay silent — a wrong "access continues" claim contradicts the
    // merchant's setting. Token mode renders it when the server-resolved
    // timing is period-end.
    expect(screen.queryByText(/access continues until/i)).not.toBeInTheDocument()
  })

  it('labels each plan interval from the catalog', async () => {
    const user = userEvent.setup()
    render(
      <CancelFlow
        steps={[
          {
            type: 'survey',
            reasons: [
              {
                id: 'r',
                label: 'Too pricey',
                offer: {
                  type: 'plan_change',
                  plans: [
                    { id: 'm', name: 'Monthly', amount: { value: 900, currency: 'USD' } },
                    {
                      id: 'y',
                      name: 'Yearly',
                      amount: { value: 9000, currency: 'USD' },
                      duration: { interval: 'year' },
                    },
                  ],
                },
              },
            ],
          },
        ]}
        onCancel={vi.fn().mockResolvedValue(undefined)}
        i18n={{ locale: 'en-GB', messages: { 'en-GB': { offer: { planInterval: { month: 'mth', year: 'yr' } } } } }}
      />,
    )
    await user.click(screen.getByText('Too pricey'))
    await user.click(screen.getByText('Continue'))
    expect(screen.getByText('/mth')).toBeInTheDocument()
    expect(screen.getByText('/yr')).toBeInTheDocument()
  })

  it("marks the customer's current plan and excludes it from preselection", async () => {
    const user = userEvent.setup()
    const planChangeSteps: Step[] = [
      {
        type: 'survey',
        reasons: [
          {
            id: 'too-many-features',
            label: 'Paying for too much',
            offer: {
              type: 'plan_change',
              plans: [
                { id: 'pro', name: 'Pro', amount: { value: 2900, currency: 'USD' } },
                { id: 'starter', name: 'Starter', amount: { value: 900, currency: 'USD' } },
              ],
            },
          },
        ],
      },
      { type: 'confirm' },
    ]
    const onAccept = vi.fn<(offer: AcceptedOffer) => Promise<void>>().mockResolvedValue(undefined)
    // Customer's current plan is 'pro', via subscriptions[0].items[0].price.id.
    render(
      <CancelFlow
        steps={planChangeSteps}
        onAccept={onAccept}
        onCancel={vi.fn().mockResolvedValue(undefined)}
        appId="app_test"
        customer={{ id: 'cus_1' }}
        subscriptions={[
          {
            id: 'sub_1',
            start: '2024-01-01',
            status: { name: 'active', currentPeriod: { start: '2025-04-01', end: '2025-05-01' } },
            items: [{ price: { id: 'pro', amount: { value: 2900, currency: 'USD' } } }],
          },
        ]}
      />,
    )

    await user.click(screen.getByText('Paying for too much'))
    await user.click(screen.getByText('Continue'))

    const proCard = screen.getByText('Pro').closest('button')
    expect(proCard).toBeDisabled()
    expect(proCard?.textContent).toContain('Current')

    // Preselection skips 'pro' so the accept button targets 'starter' without
    // further interaction.
    const acceptButton = await screen.findByText('Switch to Starter')
    await user.click(acceptButton)

    await waitFor(() => {
      expect(onAccept).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'plan_change', result: { planId: 'starter' } }),
        expect.objectContaining({ id: 'cus_1' }),
      )
    })
  })
})

// ─── i18n ─────────────────────────────────────────────────────────────────────

function sessionToken(): string {
  const payload = JSON.stringify({ a: 'app_1', c: 'cus_1', h: 'hash' })
  return `ck_${btoa(payload).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`
}

function stubConfigFetch(settings: Record<string, unknown>) {
  const config = {
    blueprintId: 'bp_1',
    steps: [{ type: 'confirm', guid: 'c1', title: 'Confirm cancellation' }],
    customer: { id: 'cus_1' },
    subscriptions: [
      {
        id: 'sub_1',
        start: '2024-01-01',
        status: { name: 'active', currentPeriod: { start: '2026-06-01', end: '2026-07-01' } },
        items: [{ price: { id: 'p', amount: { value: 100, currency: 'USD' } } }],
      },
    ],
    settings: { clickToCancelEnabled: false, strictFTCComplianceEnabled: false, ...settings },
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      json: async () => (String(url).includes('cancel-flow/config') ? config : {}),
    })),
  )
}

describe('last step', () => {
  it('labels the decline as a cancel and cancels on click', async () => {
    const user = userEvent.setup()
    const onCancel = vi.fn()
    render(<CancelFlow steps={[{ type: 'offer', offer: { type: 'pause', months: 2 } }]} onCancel={onCancel} />)
    await user.click(screen.getByText('Cancel subscription'))
    await waitFor(() => expect(onCancel).toHaveBeenCalledOnce())
  })

  it('does not cancel when the last step is a custom offer with no registered component', async () => {
    const user = userEvent.setup()
    const onCancel = vi.fn()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(
      <CancelFlow
        steps={[
          { type: 'survey', reasons: [{ id: 'seats', label: 'Too many seats', offer: { type: 'change-seats' } }] },
        ]}
        onCancel={onCancel}
      />,
    )
    await user.click(screen.getByText('Too many seats'))
    await user.click(screen.getByText('Continue'))
    await waitFor(() => expect(warn).toHaveBeenCalled())
    expect(onCancel).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('does not cancel on mount when the only step has no registered component', async () => {
    const onCancel = vi.fn()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(<CancelFlow steps={[{ type: 'my-step' }]} onCancel={onCancel} />)
    await waitFor(() => expect(warn).toHaveBeenCalled())
    expect(onCancel).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('tells custom offers that declining cancels', async () => {
    const user = userEvent.setup()
    render(
      <CancelFlow
        steps={[
          { type: 'survey', reasons: [{ id: 'seats', label: 'Too many seats', offer: { type: 'change-seats' } }] },
        ]}
        customComponents={{
          'change-seats': ({ cancelsOnNext }: CustomOfferProps) => (
            <span data-testid="cancels">{String(cancelsOnNext)}</span>
          ),
        }}
      />,
    )
    await user.click(screen.getByText('Too many seats'))
    await user.click(screen.getByText('Continue'))
    expect(await screen.findByTestId('cancels')).toHaveTextContent('true')
  })

  it('keeps the usual labels while a step follows', () => {
    render(<CancelFlow steps={[{ type: 'feedback' }, { type: 'confirm' }]} />)
    expect(screen.getByText('Continue')).toBeInTheDocument()
  })
})

describe('CancelFlow i18n', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('applies message overrides to chrome strings in local mode', async () => {
    renderFlow({
      i18n: {
        locale: 'en',
        messages: { en: { common: { continue: 'Keep going' }, survey: { title: 'Tell us why' } } },
      },
      steps: [{ type: 'survey', reasons: [{ id: 'r1', label: 'Too expensive' }] }, { type: 'confirm' }],
    })
    expect(screen.getByText('Tell us why')).toBeInTheDocument()
    expect(screen.getByText('Keep going')).toBeInTheDocument()
  })

  it('renders the immediate variant of timing-aware messages in token mode', async () => {
    stubConfigFetch({ cancelAtPeriodEnd: false })
    render(
      <CancelFlow
        session={sessionToken()}
        i18n={{
          messages: {
            en: { confirm: { cta: { immediate: 'Cancel now', atPeriodEnd: 'Turn off auto-renew' } } },
          },
        }}
      />,
    )
    expect(await screen.findByText('Cancel now')).toBeInTheDocument()
    // Immediate timing must not claim continued access.
    expect(screen.queryByText(/access continues until/i)).not.toBeInTheDocument()
  })

  it('renders the period-end variant and the access notice in token mode', async () => {
    stubConfigFetch({ cancelAtPeriodEnd: true })
    render(
      <CancelFlow
        session={sessionToken()}
        i18n={{
          messages: {
            en: { confirm: { cta: { immediate: 'Cancel now', atPeriodEnd: 'Turn off auto-renew' } } },
          },
        }}
      />,
    )
    expect(await screen.findByText('Turn off auto-renew')).toBeInTheDocument()
    // The period end formats in the runner's local timezone, so the UTC
    // midnight boundary can land on either side of July 1.
    expect(screen.getByText(/Your access continues until (June 30|July 1), 2026\./)).toBeInTheDocument()
  })

  it('formats dates in the language the chrome is in, not the browser language', async () => {
    stubConfigFetch({ cancelAtPeriodEnd: true })
    render(
      <CancelFlow
        session={sessionToken()}
        i18n={{ locale: 'de', messages: { de: { confirm: { periodEndNotice: { atPeriodEnd: 'Bis {periodEnd}.' } } } } }}
      />,
    )
    expect(await screen.findByText(/Bis (30\. Juni|1\. Juli) 2026\./)).toBeInTheDocument()
  })

  it('puts the resume date where the pause eyebrow says, and after an eyebrow written without the token', () => {
    const pause: Step[] = [{ type: 'offer', offer: { type: 'pause', months: 2 } }]
    const resume = new Date()
    resume.setMonth(resume.getMonth() + 1)
    const date = resume.toLocaleDateString('en', { month: 'long', day: 'numeric' })
    const first = renderFlow({
      steps: pause,
      i18n: { locale: 'en', messages: { en: { offer: { pauseEyebrow: '{date} is when we see you back' } } } },
    })
    expect(screen.getByText(date)).toBeInTheDocument()
    expect(screen.getByText('is when we see you back')).toBeInTheDocument()
    first.unmount()
    renderFlow({ steps: pause, i18n: { locale: 'en', messages: { en: { offer: { pauseEyebrow: 'See you on' } } } } })
    expect(screen.getByText('See you on')).toBeInTheDocument()
    expect(screen.getByText(date)).toBeInTheDocument()
  })
})

describe('local-mode timing declaration', () => {
  const timingSteps: Step[] = [{ type: 'confirm' }]
  const i18n = {
    messages: {
      en: { confirm: { cta: { immediate: 'Cancel now', atPeriodEnd: 'Turn off auto-renew' } } },
    },
  }

  it('cancelAtPeriodEnd={false} selects the immediate variant in local mode', () => {
    renderFlow({ steps: timingSteps, cancelAtPeriodEnd: false, i18n })
    expect(screen.getByText('Cancel now')).toBeInTheDocument()
    expect(screen.queryByText(/access continues until/i)).not.toBeInTheDocument()
  })

  it('cancelAtPeriodEnd={true} selects the period-end variant and renders the notice', () => {
    // appId + customer are required for subscriptions to reach flow state —
    // the notice needs the current period end from there.
    renderFlow({
      steps: timingSteps,
      cancelAtPeriodEnd: true,
      i18n,
      appId: 'app_test',
      customer: { id: 'cus_1' },
      subscriptions: [
        {
          id: 'sub_1',
          start: '2024-01-01',
          status: { name: 'active', currentPeriod: { start: '2026-06-01', end: '2026-07-01' } },
          items: [{ price: { id: 'p', amount: { value: 100, currency: 'USD' } } }],
        },
      ],
    })
    expect(screen.getByText('Turn off auto-renew')).toBeInTheDocument()
    expect(screen.getByText(/Your access continues until (June 30|July 1), 2026\./)).toBeInTheDocument()
  })
})

describe('a pair of offers in local mode', () => {
  const pairSteps: Step[] = [
    {
      type: 'offer',
      offer: {
        type: 'rebate',
        amountMinor: 500,
        currency: 'USD',
        stackedOffer: {
          type: 'discount',
          percentOff: 20,
          durationInMonths: 3,
          copy: { headline: 'Stay for less', body: '', cta: 'Accept', declineCta: 'No thanks' },
        },
      },
    },
    { type: 'confirm', title: 'Confirm cancellation' },
  ]
  const SingleOffer = () => <p>Single offer</p>

  it('leaves a pair out of the flow for a custom Offer, as token mode does', () => {
    renderFlow({ steps: pairSteps, components: { Offer: SingleOffer } })

    expect(screen.queryByText('Single offer')).not.toBeInTheDocument()
    expect(screen.getByText('Confirm cancellation')).toBeInTheDocument()
  })

  it('shows a pair to a StackedOffer next to a custom Offer', () => {
    renderFlow({ steps: pairSteps, components: { Offer: SingleOffer, StackedOffer: () => <p>Both offers</p> } })

    expect(screen.getByText('Both offers')).toBeInTheDocument()
  })
})

describe('per-offer success copy', () => {
  const offerSteps: Step[] = [
    {
      type: 'survey',
      reasons: [
        { id: 'expensive', label: 'Too expensive', offer: { type: 'discount', percentOff: 20, durationInMonths: 3 } },
        { id: 'busy', label: 'Too busy', offer: { type: 'pause', months: 3 } },
      ],
    },
    { type: 'confirm' },
  ]

  it('accepting a discount shows discount-specific copy', async () => {
    const user = userEvent.setup()
    renderFlow({ steps: offerSteps })
    await user.click(screen.getByText('Too expensive'))
    await user.click(screen.getByText('Continue'))
    await user.click(screen.getByText('Accept offer'))
    expect(await screen.findByText('Discount applied.')).toBeInTheDocument()
    expect(screen.getByText("We're so happy you're still here.")).toBeInTheDocument()
  })

  it('accepting a pause shows the resume date', async () => {
    const user = userEvent.setup()
    renderFlow({ steps: offerSteps })
    await user.click(screen.getByText('Too busy'))
    await user.click(screen.getByText('Continue'))
    // Pick the max pause length so the asserted date is deterministic.
    await user.click(screen.getByText('3 months'))
    await user.click(screen.getByText('Pause subscription'))
    expect(await screen.findByText('Subscription paused.')).toBeInTheDocument()
    const resume = new Date()
    resume.setMonth(resume.getMonth() + 3)
    const formatted = resume.toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' })
    expect(screen.getByText(`You won't be billed again until ${formatted}.`)).toBeInTheDocument()
  })

  it('per-offer copy loses to an explicit savedTitle', async () => {
    const user = userEvent.setup()
    renderFlow({ steps: [...offerSteps, { type: 'success', savedTitle: 'Custom saved title' }] })
    await user.click(screen.getByText('Too expensive'))
    await user.click(screen.getByText('Continue'))
    await user.click(screen.getByText('Accept offer'))
    expect(await screen.findByText('Custom saved title')).toBeInTheDocument()
  })

  it('i18n can override one offer type without touching the others', async () => {
    const user = userEvent.setup()
    renderFlow({
      steps: offerSteps,
      i18n: { messages: { en: { success: { saved: { discount: { title: 'Deal locked in!' } } } } } },
    })
    await user.click(screen.getByText('Too expensive'))
    await user.click(screen.getByText('Continue'))
    await user.click(screen.getByText('Accept offer'))
    expect(await screen.findByText('Deal locked in!')).toBeInTheDocument()
    expect(screen.getByText("We're so happy you're still here.")).toBeInTheDocument()
  })
})

describe('offer CTA catalog overrides', () => {
  const rebateSteps: Step[] = [
    {
      type: 'survey',
      reasons: [
        {
          id: 'guarantee',
          label: 'Money-back window',
          offer: { type: 'rebate', amountMinor: 500, currency: 'USD' },
        },
      ],
    },
    { type: 'confirm' },
  ]

  it('acceptCta and declineCta override the offer copy when set', async () => {
    const user = userEvent.setup()
    renderFlow({
      steps: rebateSteps,
      i18n: {
        messages: { en: { offer: { acceptCta: { rebate: 'Claim my refund' }, declineCta: 'Keep my plan' } } },
      },
    })
    await user.click(screen.getByText('Money-back window'))
    await user.click(screen.getByText('Continue'))
    expect(await screen.findByText('Claim my refund')).toBeInTheDocument()
    expect(screen.getByText('Keep my plan')).toBeInTheDocument()
    expect(screen.queryByText('Accept refund')).not.toBeInTheDocument()
  })

  it('unset keys fall through to the offer copy', async () => {
    const user = userEvent.setup()
    renderFlow({ steps: rebateSteps })
    await user.click(screen.getByText('Money-back window'))
    await user.click(screen.getByText('Continue'))
    expect(await screen.findByText('Accept refund')).toBeInTheDocument()
    expect(screen.getByText('No thanks')).toBeInTheDocument()
  })
})

describe('a pair of offers in token mode', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const copy = { headline: 'Before you go', body: '', cta: 'Pause subscription', declineCta: 'No thanks' }
  const pairConfig = (offer: Record<string, unknown>, settings: Record<string, unknown> = {}) => ({
    blueprintId: 'bp_1',
    steps: [
      { guid: 'pair-step', type: 'offer', offer },
      { guid: 'c1', type: 'confirm' },
    ],
    customer: { id: 'cus_1' },
    subscriptions: [
      {
        id: 'sub_1',
        start: '2024-01-01',
        status: { name: 'active', currentPeriod: { start: '2026-06-01', end: '2026-07-01' } },
        items: [{ price: { id: 'current', amount: { value: 3900, currency: 'USD' } } }],
      },
    ],
    settings: { clickToCancelEnabled: false, strictFTCComplianceEnabled: false, ...settings },
  })
  const stubPairFetch = (
    offer: Record<string, unknown>,
    parts: Record<string, unknown>[],
    settings: Record<string, unknown> = {},
  ) => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => ({
      ok: true,
      status: 200,
      json: async () => {
        if (String(url).includes('cancel-flow/config')) return pairConfig(offer, settings)
        if (String(url).includes('cancel-flow/actions/stacked')) return { acceptanceId: 'acc_1', parts }
        return {}
      },
    }))
    vi.stubGlobal('fetch', fetchMock)
    const call = (path: string) => fetchMock.mock.calls.find(([url]) => String(url).includes(path))
    return {
      body: (path: string) => JSON.parse(String(call(path)?.[1]?.body)),
      headers: (path: string) => call(path)?.[1]?.headers as Record<string, string>,
    }
  }

  it('shows both offers, accepts them in one request and says when the second one starts', async () => {
    const user = userEvent.setup()
    const requests = stubPairFetch(
      {
        type: 'pause',
        decisionId: 'pause1',
        months: 3,
        interval: 'month',
        copy,
        stackedOffer: {
          type: 'discount',
          decisionId: 'd1',
          couponId: 'PAIR20',
          percentOff: 20,
          durationInMonths: 3,
          copy,
        },
      },
      [
        { offerType: 'PAUSE', status: 'APPLIED' },
        { offerType: 'DISCOUNT', status: 'SCHEDULED' },
      ],
    )
    render(<CancelFlow session={sessionToken()} />)

    expect(await screen.findByText('Pause your subscription')).toBeInTheDocument()
    expect(screen.getByText('20% off for 3 months')).toBeInTheDocument()
    expect(screen.getByText('Starts when your subscription resumes.')).toBeInTheDocument()
    expect(requests.headers('cancel-flow/config')['x-ck-capabilities']).toBe('stacked-offers')

    await user.click(screen.getByText('2 months'))
    await user.click(screen.getByText('Accept both offers'))

    expect(await screen.findByText('Offers applied.')).toBeInTheDocument()
    expect(screen.getByText('Your second offer starts when your subscription resumes.')).toBeInTheDocument()
    expect(requests.body('cancel-flow/actions/stacked')).toEqual({
      blueprintId: 'bp_1',
      offerGuid: 'pause1',
      coupon: 'PAIR20',
      pause: { duration: 2, interval: 'month' },
    })
    await waitFor(() =>
      expect(requests.body('api/sessions/sdk').acceptedOffer).toMatchObject({
        offerType: 'PAUSE',
        pauseDuration: 2,
        stackedOffer: { offerType: 'DISCOUNT', acceptanceId: 'acc_1', stackStatus: 'SCHEDULED' },
      }),
    )
  })

  it('sends the plan picked in the pair and tells the customer when only part applied', async () => {
    const user = userEvent.setup()
    const requests = stubPairFetch(
      {
        type: 'plan_change',
        decisionId: 'p1',
        plans: [
          { id: 'current', name: 'Pro', amount: { value: 3900, currency: 'USD' } },
          { id: 'starter', name: 'Starter', amount: { value: 900, currency: 'USD' } },
          { id: 'basic', name: 'Basic', amount: { value: 1900, currency: 'USD' } },
        ],
        copy,
        stackedOffer: {
          type: 'discount',
          decisionId: 'd1',
          couponId: 'PAIR20',
          percentOff: 20,
          duration: 'once',
          copy,
        },
      },
      [
        { offerType: 'PLAN_CHANGE', status: 'APPLIED' },
        { offerType: 'DISCOUNT', status: 'FAILED', failureReason: 'No such coupon' },
      ],
    )
    render(<CancelFlow session={sessionToken()} />)

    expect(await screen.findByText('Switch to a new plan')).toBeInTheDocument()
    expect(screen.getByText('20% off your next renewal')).toBeInTheDocument()
    expect(screen.queryByText('Applies to your new plan.')).not.toBeInTheDocument()
    expect(screen.queryByText('Pro')).not.toBeInTheDocument()
    expect(screen.getByText('Basic').closest('button')).toHaveTextContent('$19$15.20')

    await user.click(screen.getByText('Basic'))
    await user.click(screen.getByText('Accept offer'))

    expect(await screen.findByText('Plan changed.')).toBeInTheDocument()
    expect(screen.getByText("We couldn't apply your discount. We'll handle it and let you know.")).toBeInTheDocument()
    expect(requests.body('cancel-flow/actions/stacked')).toMatchObject({ planId: 'basic', coupon: 'PAIR20' })
  })

  it('says the plan change is scheduled when only it applied and it waits for the end of the term', async () => {
    const user = userEvent.setup()
    stubPairFetch(
      {
        type: 'plan_change',
        decisionId: 'p1',
        plans: [
          { id: 'current', name: 'Pro', amount: { value: 3900, currency: 'USD' } },
          { id: 'basic', name: 'Basic', amount: { value: 1900, currency: 'USD' } },
        ],
        copy,
        stackedOffer: { type: 'discount', decisionId: 'd1', couponId: 'PAIR20', percentOff: 20, copy },
      },
      [
        { offerType: 'PLAN_CHANGE', status: 'APPLIED' },
        { offerType: 'DISCOUNT', status: 'FAILED', failureReason: 'No such coupon' },
      ],
      { planChangeAtTermEnd: true },
    )
    render(<CancelFlow session={sessionToken()} />)

    expect(await screen.findByText('Basic')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Basic/ })).not.toBeInTheDocument()
    await user.click(screen.getByText('Accept offer'))

    expect(await screen.findByText('Plan change scheduled.')).toBeInTheDocument()
    expect(screen.getByText("We couldn't apply your discount. We'll handle it and let you know.")).toBeInTheDocument()
  })

  const discount = { type: 'discount', decisionId: 'd1', couponId: 'PAIR20', percentOff: 20, copy }
  const pausePair = { type: 'pause', decisionId: 'pause1', months: 3, interval: 'month', copy, stackedOffer: discount }
  const SingleOffer = () => <p>Single offer</p>

  it.each<[string, Partial<CancelFlowProps>, string | undefined]>([
    ['the default offer UI', {}, 'stacked-offers'],
    [
      'a custom component for a custom offer type',
      { customComponents: { 'change-seats': SingleOffer } },
      'stacked-offers',
    ],
    ['a custom Offer', { components: { Offer: SingleOffer } }, undefined],
    ['a custom component for a built-in offer type', { customComponents: { pause: SingleOffer } }, undefined],
    [
      'a StackedOffer next to a custom Offer',
      { components: { Offer: SingleOffer, StackedOffer: SingleOffer } },
      'stacked-offers',
    ],
  ])('with %s, asks for pairs: %s', async (_ui, props, capability) => {
    const requests = stubPairFetch(pausePair, [])
    render(<CancelFlow session={sessionToken()} {...props} />)

    await waitFor(() => expect(requests.headers('cancel-flow/config')).toBeDefined())
    expect(requests.headers('cancel-flow/config')['x-ck-capabilities']).toBe(capability)
  })

  it('gives a pair to the StackedOffer slot before a custom Offer or a custom component for its type', async () => {
    stubPairFetch(pausePair, [])
    render(
      <CancelFlow
        session={sessionToken()}
        components={{
          Offer: SingleOffer,
          StackedOffer: ({ offer }) => <p>{`Pair of ${offer.type} and ${offer.stackedOffer?.type}`}</p>,
        }}
        customComponents={{ pause: SingleOffer }}
      />,
    )

    expect(await screen.findByText('Pair of pause and discount')).toBeInTheDocument()
  })

  it('promises the resume date when a refund and a pause both applied', async () => {
    const user = userEvent.setup()
    stubPairFetch(
      {
        type: 'rebate',
        decisionId: 'r1',
        amountMinor: 500,
        currency: 'USD',
        copy,
        stackedOffer: { type: 'pause', decisionId: 'p1', months: 3, interval: 'month', copy },
      },
      [
        { offerType: 'REBATE', status: 'APPLIED' },
        { offerType: 'PAUSE', status: 'APPLIED' },
      ],
    )
    render(<CancelFlow session={sessionToken()} />)

    await user.click(await screen.findByText('2 months'))
    await user.click(screen.getByText('Accept both offers'))

    expect(await screen.findByText('Offers applied.')).toBeInTheDocument()
    expect(screen.getByText(/You won't be billed again until/)).toBeInTheDocument()
  })

  it('counts a one-day trial extension in the singular', async () => {
    stubPairFetch({ type: 'trial_extension', decisionId: 't1', days: 1, copy, stackedOffer: discount }, [])
    render(<CancelFlow session={sessionToken()} />)

    expect(await screen.findByText('1 more day of your trial')).toBeInTheDocument()
  })
})

describe('token-mode actions from the component', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const stubFlow = (steps: Record<string, unknown>[], settings: Record<string, unknown> = {}) => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => ({
      ok: true,
      status: 200,
      json: async () =>
        String(url).includes('cancel-flow/config')
          ? {
              blueprintId: 'bp_1',
              steps,
              customer: { id: 'cus_1' },
              subscriptions: [],
              settings: {
                clickToCancelEnabled: false,
                strictFTCComplianceEnabled: false,
                cancelAtPeriodEnd: true,
                ...settings,
              },
            }
          : {},
    }))
    vi.stubGlobal('fetch', fetchMock)
    return () => fetchMock.mock.calls.map(([url]) => String(url).replace('https://api.churnkey.co/v1/api/', ''))
  }
  const copy = { headline: 'Stay', body: '', cta: 'Accept offer', declineCta: 'No thanks' }

  it('applies an accepted offer on the server when the consumer has no handler for it', async () => {
    const urls = stubFlow([
      { guid: 's', type: 'offer', offer: { type: 'discount', decisionId: 'd', couponId: 'C20', percentOff: 20, copy } },
      { guid: 'c', type: 'confirm' },
    ])
    render(<CancelFlow session={sessionToken()} />)

    await userEvent.setup().click(await screen.findByText('Accept offer'))

    await screen.findByText('Discount applied.')
    expect(urls()).toContain('orgs/app_1/cancel-flow/actions/discount')
  })

  it('says a plan change is scheduled when it waits for the end of the term', async () => {
    stubFlow(
      [
        {
          guid: 's',
          type: 'offer',
          offer: {
            type: 'plan_change',
            decisionId: 'p',
            plans: [{ id: 'basic', name: 'Basic', amount: { value: 1900, currency: 'USD' } }],
            copy,
          },
        },
        { guid: 'c', type: 'confirm' },
      ],
      { planChangeAtTermEnd: true },
    )
    render(<CancelFlow session={sessionToken()} />)

    await userEvent.setup().click(await screen.findByText('Switch to Basic'))

    expect(await screen.findByText('Plan change scheduled.')).toBeInTheDocument()
    expect(screen.getByText('Your new plan starts at the end of your current billing period.')).toBeInTheDocument()
  })

  it('cancels on the server without a handler, and leaves it to the handler when there is one', async () => {
    const user = userEvent.setup()
    const urls = stubFlow([{ guid: 'c', type: 'confirm' }])
    const { unmount } = render(<CancelFlow session={sessionToken()} />)
    await user.click(await screen.findByText('Cancel subscription'))
    await waitFor(() => expect(urls()).toContain('orgs/app_1/cancel-flow/actions/cancel'))
    unmount()

    const handleCancel = vi.fn()
    const handled = stubFlow([{ guid: 'c', type: 'confirm' }])
    render(<CancelFlow session={sessionToken()} handleCancel={handleCancel} />)
    await user.click(await screen.findByText('Cancel subscription'))
    await waitFor(() => expect(handleCancel).toHaveBeenCalledOnce())
    expect(handled()).not.toContain('orgs/app_1/cancel-flow/actions/cancel')
  })

  it('uses a handler passed after the first render instead of cancelling on the server', async () => {
    const urls = stubFlow([{ guid: 'c', type: 'confirm' }])
    const token = sessionToken()
    const { rerender } = render(<CancelFlow session={token} />)
    await screen.findByText('Cancel subscription')

    const handleCancel = vi.fn()
    rerender(<CancelFlow session={token} handleCancel={handleCancel} />)
    await userEvent.setup().click(screen.getByText('Cancel subscription'))

    await waitFor(() => expect(handleCancel).toHaveBeenCalledOnce())
    expect(urls()).not.toContain('orgs/app_1/cancel-flow/actions/cancel')
  })
})
