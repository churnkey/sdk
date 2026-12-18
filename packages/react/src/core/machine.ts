import type {
  AcceptedOfferPayload,
  ApiOfferType,
  ApiPauseInterval,
  ApiStepType,
  ChurnkeyApi,
  PresentedOffer,
  SessionPayload,
  StackedOfferPayload,
  StackedOfferRequest,
  StackedOfferResult,
  StackStatus,
  StepViewed,
} from './api'
import { AnalyticsClient, directDataToSessionCustomer, toApiMode } from './api'
import type { SdkConfig } from './api-types'
import { applyMergeFieldsToSteps } from './merge-fields'
import { buildMessages, type CancelFlowMessages, catalogLocale, type I18nConfig, type MessagesPatch } from './messages'
import { buildStepGraph, type ResolvedStep, type StepGraph } from './step-graph'
import type { SessionCredentials } from './token'
import { defaultOfferCopy, transformSdkConfig } from './transform'
import type {
  AcceptedOffer,
  BuiltInOfferConfig,
  BuiltInStepType,
  DirectCustomer,
  DirectSubscription,
  FlowCallbacks,
  FlowConfig,
  FlowState,
  Mode,
  OfferConfig,
  OfferCopy,
  OfferDecision,
  OfferStep,
  PauseOffer,
  PlanChangeOffer,
  PlanOption,
  ReasonConfig,
  Step,
  SurveyStep,
} from './types'

type OfferCallback = (offer: AcceptedOffer, customer: DirectCustomer | null) => Promise<void> | void

function handlerFor(offerType: string, cb: FlowCallbacks): OfferCallback | undefined {
  switch (offerType) {
    case 'discount':
      return cb.handleDiscount
    case 'pause':
      return cb.handlePause
    case 'plan_change':
      return cb.handlePlanChange
    case 'trial_extension':
      return cb.handleTrialExtension
    case 'rebate':
      return cb.handleRebate
    default:
      return undefined
  }
}

function listenerFor(offerType: string, cb: FlowCallbacks): OfferCallback | undefined {
  switch (offerType) {
    case 'discount':
      return cb.onDiscount
    case 'pause':
      return cb.onPause
    case 'plan_change':
      return cb.onPlanChange
    case 'trial_extension':
      return cb.onTrialExtension
    case 'rebate':
      return cb.onRebate
    default:
      return undefined
  }
}

// Listener errors are swallowed — they're side effects, not part of the
// success path, and shouldn't flip the flow into an error state.
async function runListener(
  listener: OfferCallback,
  offer: AcceptedOffer,
  customer: DirectCustomer | null,
): Promise<void> {
  try {
    await listener(offer, customer)
  } catch (e) {
    console.error('Error in offer listener:', e)
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false
  const proto = Object.getPrototypeOf(value)
  return proto === null || proto === Object.prototype
}

// --- Wire translation ---
//
// SDK types use lowercase identifiers; the API expects uppercase enums.
// Both maps are typed as exhaustive Records so adding a new built-in step
// or offer type fails the build until its wire mapping is set.
const STEP_TYPE_API_MAP: Record<Exclude<BuiltInStepType, 'success'>, Exclude<ApiStepType, 'CUSTOM'>> = {
  survey: 'SURVEY',
  offer: 'OFFER',
  feedback: 'FREEFORM',
  confirm: 'CONFIRM',
}

const OFFER_TYPE_API_MAP: Record<BuiltInOfferConfig['type'], Exclude<ApiOfferType, 'CUSTOM'>> = {
  discount: 'DISCOUNT',
  pause: 'PAUSE',
  plan_change: 'PLAN_CHANGE',
  trial_extension: 'TRIAL_EXTENSION',
  contact: 'CONTACT',
  redirect: 'REDIRECT',
  rebate: 'REBATE',
}

// 'success' isn't a stepsViewed entry — the session's outcome/canceled/
// acceptedOffer already captures the terminal state, and recording it
// separately would double-count the funnel's last hop.
function toApiStepType(step: string): { stepType: ApiStepType; customStepType?: string } | null {
  if (step === 'success') return null
  const builtIn = STEP_TYPE_API_MAP[step as Exclude<BuiltInStepType, 'success'>]
  if (builtIn) return { stepType: builtIn }
  return { stepType: 'CUSTOM', customStepType: step }
}

function toApiOfferType(type: string): { offerType: ApiOfferType; customOfferType?: string } {
  const builtIn = OFFER_TYPE_API_MAP[type as BuiltInOfferConfig['type']]
  if (builtIn) return { offerType: builtIn }
  return { offerType: 'CUSTOM', customOfferType: type }
}

function toApiPauseInterval(interval: 'month' | 'week' | undefined): ApiPauseInterval {
  return interval === 'week' ? 'WEEK' : 'MONTH'
}

// The built-in pause and plan-change offers pass the customer's pick to onAccept; the offer
// itself holds the longest pause and every plan on offer. The server grants whole lengths up
// to that longest one, so any other pick falls back to it.
function chosenPauseLength(offer: PauseOffer, result?: Record<string, unknown>): number {
  const months = result?.months
  const fits = typeof months === 'number' && Number.isInteger(months) && months >= 1 && months <= offer.months
  return fits ? months : offer.months
}

function chosenPlan(offer: PlanChangeOffer, result?: Record<string, unknown>): PlanOption | undefined {
  return offer.plans?.find((plan) => plan.id === result?.planId) ?? offer.plans?.[0]
}

// --- Pairs ---
//
// Only the server can hold the second offer while a pause or trial runs, and it takes an offer of a pair only
// together with the other one; a pair either rule would break is left out of the flow.

type PartStatus = StackedOfferResult['parts'][number]['status']

interface PairOutcome {
  statuses: PartStatus[]
  acceptanceId?: string
  failureReason?: string
}

const WAITING_FIRST_OFFERS = ['pause', 'trial_extension']

function isLeftOutPair(
  offer: ReasonConfig['offer'],
  cb: FlowCallbacks,
  viaServer: boolean,
  showsPairs: boolean,
): boolean {
  const second = (offer as OfferDecision | undefined)?.stackedOffer
  if (!(offer && second)) return false
  if (!showsPairs) return true
  const [first, last] = [handlerFor(offer.type, cb), handlerFor(second.type, cb)].map(Boolean)
  if (WAITING_FIRST_OFFERS.includes(offer.type)) return !viaServer || first || last
  return viaServer && first !== last
}

function withoutLeftOutPairs(steps: Step[], cb: FlowCallbacks, viaServer: boolean, showsPairs = true): Step[] {
  return steps.flatMap((step): Step[] => {
    if (step.type === 'offer') return isLeftOutPair((step as OfferStep).offer, cb, viaServer, showsPairs) ? [] : [step]
    if (step.type !== 'survey') return [step]
    const survey = step as SurveyStep
    return [
      {
        ...survey,
        reasons: survey.reasons.map((r) =>
          isLeftOutPair(r.offer, cb, viaServer, showsPairs) ? { ...r, offer: undefined } : r,
        ),
      },
    ]
  })
}

function pairStatus(statuses: PartStatus[]): StackStatus {
  if (statuses.some((status) => status === 'FAILED' || status === 'CANCELED')) return 'FAILED'
  return statuses.includes('SCHEDULED') ? 'SCHEDULED' : 'APPLIED'
}

// A pair is accepted with one result that holds the pause length and the plan; each offer keeps only its own pick.
function ownPick(offer: OfferDecision, result?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!result) return undefined
  const { months, planId, ...rest } = result
  const own = {
    ...rest,
    ...(offer.type === 'pause' && months !== undefined && { months }),
    ...(offer.type === 'plan_change' && planId !== undefined && { planId }),
  }
  return Object.keys(own).length > 0 ? own : undefined
}

function stackedRequestFields(offer: AcceptedOffer): Partial<StackedOfferRequest> {
  const o = offer as BuiltInOfferConfig
  switch (o.type) {
    case 'discount':
      return { coupon: o.couponId }
    case 'pause':
      return { pause: { duration: chosenPauseLength(o, offer.result), interval: o.interval ?? 'month' } }
    case 'plan_change':
      return { planId: chosenPlan(o, offer.result)?.id }
    case 'trial_extension':
      return { days: o.days }
    default:
      return {}
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// --- Offer shape builders ---
//
// Sessions record offers two ways: presentedOffers keeps the nested config
// shape (discountConfig, pauseConfig, …); acceptedOffer flattens the fields.
// Two builders, one source of truth.

function toPresentedOfferConfig(rec: OfferDecision): Partial<PresentedOffer> {
  const base = toApiOfferType(rec.type)
  if (base.offerType === 'CUSTOM') return base
  const o = rec as BuiltInOfferConfig
  switch (o.type) {
    case 'discount':
      return {
        ...base,
        discountConfig: { couponId: o.couponId, customAmount: o.percentOff },
      }
    case 'pause':
      return {
        ...base,
        pauseConfig: {
          maxPauseLength: o.months,
          pauseInterval: toApiPauseInterval(o.interval),
        },
      }
    case 'plan_change':
      return { ...base, planChangeConfig: {} }
    case 'trial_extension':
      return { ...base, trialExtensionConfig: { trialExtensionDays: o.days } }
    case 'redirect':
      return {
        ...base,
        redirectConfig: { redirectUrl: o.url, redirectLabel: o.label },
      }
    case 'contact':
      return { ...base, contactConfig: {} }
    default:
      return base
  }
}

function toAcceptedOfferPayload(rec: OfferDecision, result?: Record<string, unknown>): AcceptedOfferPayload {
  const base: AcceptedOfferPayload = { guid: rec.decisionId, ...toApiOfferType(rec.type) }
  if (base.offerType === 'CUSTOM') {
    return result ? { ...base, customOfferResult: result } : base
  }
  const o = rec as BuiltInOfferConfig
  switch (o.type) {
    case 'discount':
      return {
        ...base,
        couponId: o.couponId,
        couponAmount: o.percentOff,
        couponType: 'PERCENT',
        couponDuration: o.durationInMonths,
      }
    case 'pause':
      return {
        ...base,
        pauseDuration: chosenPauseLength(o, result),
        pauseInterval: toApiPauseInterval(o.interval),
      }
    case 'plan_change': {
      const plan = chosenPlan(o, result)
      return {
        ...base,
        newPlanId: plan?.id,
        newPlanPrice: plan?.amount.value,
      }
    }
    case 'trial_extension':
      return { ...base, trialExtensionDays: o.days }
    case 'redirect':
      return { ...base, redirectUrl: o.url }
    case 'rebate':
      return { ...base, rebateAmount: o.amountMinor }
    default:
      return base
  }
}

// --- Machine ---

export class CancelFlowMachine {
  private state: FlowState
  private cachedSnapshot: FlowState
  private callbacks: FlowCallbacks
  private graph: StepGraph = { stepMap: {}, firstStepId: '', orderedStepIds: [] }
  private listeners: Set<() => void> = new Set()

  private apiClient: ChurnkeyApi | null = null
  private analyticsClient: AnalyticsClient | null = null
  private directCustomer: DirectCustomer | null = null
  private directSubscriptions: DirectSubscription[] | null = null
  private customerAttributes: Record<string, unknown> | null = null
  // From the org's customer data endpoint, in token mode. Kept apart from the
  // developer's layer so a reload replaces them instead of stacking.
  private serverAttributes: Record<string, unknown> | null = null
  private creds: SessionCredentials | null = null
  private config: SdkConfig | null = null
  private blueprintId: string | null = null
  private localSteps: Step[] | null = null
  // Known from the start, unlike isTokenMode, which waits for the config.
  private readonly tokenFlow: boolean
  // Local mode shows pairs unless told not to; token mode tells the server instead.
  private localPairs = false
  private stepsViewed: StepViewed[] = []
  private presentedOffers: PresentedOffer[] = []
  private customStepResults: Record<string, unknown> = {}
  // True only while skipToCancel's cancel runs; recorded as usedClickToCancel.
  private clickToCancel = false
  private configMode: Mode = 'live'
  private i18nConfig: I18nConfig | undefined
  // Starts as the explicit `i18n.locale` or English; the hook settles it once
  // it knows what the content is in.
  private currentLocale: string
  private localePack: MessagesPatch | undefined
  // The language resolvedMessages is actually in; see catalogLocale.
  private textLocale = 'en'
  private localCancelAtPeriodEnd: boolean | null = null
  private resolvedMessages: CancelFlowMessages
  private stepEnteredAt: number = Date.now()
  private aborted = false
  // Visited-step stack. `back` pops this so it lands on the actually-seen
  // previous step (including synthetic offers a survey choice spawned),
  // not the previous step in declared graph order.
  private history: string[] = []

  constructor(config: FlowConfig) {
    // FlowConfig extends FlowCallbacks; storing the whole config covers
    // every callback by name without a separate copy.
    this.callbacks = config
    this.tokenFlow = Boolean(config.session)
    this.i18nConfig = config.i18n
    this.currentLocale = config.i18n?.locale ?? 'en'
    this.resolvedMessages = this.resolveMessages()
    // Local mode only — in token mode the server-resolved value is
    // authoritative, and when the server omits it the timing must stay
    // unknown rather than silently adopting the local claim. `null` copy
    // reads as period-end, matching the token cancel action's fallback, so
    // display and execution stay consistent either way.
    if (!config.session && typeof config.cancelAtPeriodEnd === 'boolean') {
      this.localCancelAtPeriodEnd = config.cancelAtPeriodEnd
    }
    if (config.mode) this.configMode = config.mode
    if (config.customerAttributes) this.customerAttributes = config.customerAttributes
    // Customer/subscription data seeds component props and merge fields in
    // local modes, and enriches the session payload in token mode (see
    // resolveSessionCustomer); analytics additionally needs an appId.
    this.directCustomer = config.customer ?? null
    this.directSubscriptions = config.subscriptions ?? null
    if (config.appId && config.customer) {
      this.analyticsClient = new AnalyticsClient(config.appId, config.apiBaseUrl)
    }

    // Token mode defers graph construction until initializeFromConfig runs
    // with the server-supplied steps and merges the local ones in then. Local
    // mode builds now, and again when the language settles (see setLocale).
    if (config.steps) this.localSteps = config.steps
    if (!config.session && config.steps) {
      this.localPairs = config.stackedOffers !== false
      this.graph = this.buildLocalGraph()
    }

    // Seed state from local props for open-source and analytics modes. Token
    // mode overwrites both fields once initializeFromConfig settles, so these
    // values only matter for the pre-fetch render.
    this.state = this.buildInitialState(this.directCustomer, this.directSubscriptions ?? [])
    this.cachedSnapshot = { ...this.state }

    // Defer entry tracking in token mode — firing trackStepEnter before the
    // graph is built would record a stale (empty) guid.
    const first = this.firstStep()
    if (!config.session && first) this.trackStepEnter(first)
  }

  // Public methods are arrow-bound so consumers can pass them directly
  // (`<button onClick={flow.next}>`) and so useSyncExternalStore sees
  // stable references between renders.

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): FlowState => {
    return this.cachedSnapshot
  }

  get reasons(): ReasonConfig[] {
    return this.surveyStep()?.reasons ?? []
  }

  get currentStep(): ResolvedStep | undefined {
    return this.graph.stepMap[this.state.currentStepId]
  }

  /** The offer on the current step, or null. Always derived — no separate slot to drift. */
  get currentOffer(): OfferDecision | null {
    return this.currentStep?.offer ?? null
  }

  /**
   * The fully resolved message catalog (defaults layered with the config's
   * `i18n` overrides). Timing-aware values are still unresolved — pick a
   * variant with `selectTiming(value, state.cancelAtPeriodEnd)`.
   */
  get messages(): CancelFlowMessages {
    return this.resolvedMessages
  }

  /**
   * Language the chrome renders in, as a BCP 47 tag: `i18n.locale`, else the
   * language the server translated the content into, else `en`; and `en`
   * when there is no translation for it (no built-in pack, no override), so
   * dates and amounts match the English around them.
   */
  get locale(): string {
    return this.textLocale
  }

  /** Whether `next()` / `decline()` on the current step cancels the subscription, because no step follows it. */
  get cancelsOnNext(): boolean {
    return this.state.step !== 'success' && !this.forwardStepId()
  }

  /** Whether `back()` would move anywhere — false on the first step and on success. */
  get canGoBack(): boolean {
    if (this.state.step === 'success') return false
    return this.history.length > 0 || Boolean(this.currentStep?.defaultPreviousStep)
  }

  /**
   * First step of a given type. Fine for the common "one step per type" case;
   * flows with multiple of a type should key on currentStepId instead.
   */
  getStepConfig(stepType: string): ResolvedStep | undefined {
    return Object.values(this.graph.stepMap).find((s) => s.type === stepType)
  }

  /** Progress indicator index. Synthetic offers share their survey's slot. */
  get stepIndex(): number {
    const current = this.currentStep
    if (!current) return 0
    if (current.surveyOffer) {
      const surveyId = current.defaultPreviousStep
      return surveyId ? this.graph.orderedStepIds.indexOf(surveyId) : 0
    }
    return Math.max(0, this.graph.orderedStepIds.indexOf(current.guid))
  }

  get totalSteps(): number {
    return this.graph.orderedStepIds.length
  }

  selectReason = (id: string): void => {
    if (!this.reasons.find((r) => r.id === id)) return
    // Clear follow-up text on reason change so it doesn't carry across selections.
    this.setState({ selectedReason: id, followupResponse: '' })
  }

  setFollowupResponse = (text: string): void => {
    this.setState({ followupResponse: text })
  }

  next = (result?: Record<string, unknown>): void => {
    // `onClick={next}` would otherwise pass a SyntheticEvent through as result
    // — has circular refs, breaks JSON.stringify. Only accept plain objects.
    if (isPlainObject(result)) {
      this.customStepResults[this.state.step] = result
    }
    if (this.state.step === 'success') return
    this.advanceOrCancel()
  }

  back = (): void => {
    const popped = this.history.pop()
    if (popped) {
      this.transitionTo(popped)
      return
    }
    // History is empty when the consumer triggered back without a prior
    // forward navigation (e.g. starting state). Fall back to declared order.
    const prevId = this.currentStep?.defaultPreviousStep
    if (prevId) this.transitionTo(prevId)
  }

  accept = async (result?: Record<string, unknown>): Promise<void> => {
    // Once an accept or cancel is running or the flow has ended, a second call
    // would run the merchant's handler again and record another session.
    if (this.state.isProcessing || this.state.outcome) return
    // Capture before any state transition — the 'success' transition may
    // move currentStepId off the offer step, depending on whether a success
    // step is declared in the graph.
    const offer = this.currentOffer
    if (!offer) return
    const safeResult = isPlainObject(result) ? result : undefined
    this.setState({ isProcessing: true, error: null })
    try {
      if (offer.stackedOffer) {
        await this.acceptPair(offer, offer.stackedOffer, safeResult)
        return
      }
      const acceptedOffer = this.buildAcceptedOffer(offer, safeResult)
      const customer = this.state.customer

      // Handler wins over the server-side action. With no handler, token mode
      // hits the server endpoint and local mode is a no-op (relying on
      // onAccept's catch-all if anything).
      const handler = handlerFor(offer.type, this.callbacks)
      if (handler) {
        await handler(acceptedOffer, customer)
      } else if (this.isTokenMode()) {
        await this.executeTokenAction(acceptedOffer, offer.decisionId)
      }

      // Listeners fire after the action succeeded, regardless of who ran it.
      // Per-type listener first, then the catch-all onAccept.
      const listener = listenerFor(offer.type, this.callbacks)
      if (listener) await runListener(listener, acceptedOffer, customer)
      await this.callbacks.onAccept?.(acceptedOffer, customer)

      this.markCurrentOfferAccepted()
      this.enterSuccessStep('saved', acceptedOffer)
      this.recordOutcome('saved', offer, safeResult)
    } catch (error) {
      this.setState({ isProcessing: false, error: error as Error })
    }
  }

  decline = (): void => {
    this.markCurrentOfferDeclined()
    this.advanceOrCancel()
  }

  /**
   * Cancel right away from any step, skipping the rest of the flow and the
   * confirm step, like the click-to-cancel button in the embed and the hosted
   * flow. The session records usedClickToCancel. As there, the offer on
   * screen is left as presented, not declined.
   */
  skipToCancel = async (): Promise<void> => {
    if (this.state.step === 'success' || this.state.isProcessing) return
    this.clickToCancel = true
    try {
      await this.cancel()
    } finally {
      this.clickToCancel = false
    }
  }

  setFeedback = (text: string): void => {
    this.setState({ feedback: text })
  }

  cancel = async (): Promise<void> => {
    if (this.state.isProcessing || this.state.outcome) return
    this.setState({ isProcessing: true, error: null })
    try {
      const customer = this.state.customer

      if (this.callbacks.handleCancel) {
        await this.callbacks.handleCancel(customer)
      } else if (this.isTokenMode()) {
        await this.apiClient!.cancelSubscription(
          this.config?.settings.cancelAtPeriodEnd ?? true,
          this.blueprintId ?? undefined,
        )
      }

      await this.callbacks.onCancel?.(customer)
      this.enterSuccessStep('cancelled')
      this.recordOutcome('cancelled')
    } catch (error) {
      this.setState({ isProcessing: false, error: error as Error })
    }
  }

  close = (): void => {
    if (this.state.outcome === null && !this.aborted) {
      this.aborted = true
      this.recordAbort()
    }
    this.callbacks.onClose?.()
  }

  destroy(): void {
    this.listeners.clear()
  }

  // Callbacks are wired through the constructor; this only takes the
  // server-supplied config so callers can't accidentally clobber them.
  initializeFromConfig(config: SdkConfig, apiClient: ChurnkeyApi, creds: SessionCredentials): void {
    // The org's customer data endpoint can pick another subscription of the
    // customer than the token's. Actions and the session follow it, as in the embed.
    let sessionCreds = creds
    if (config.subscriptionId && config.subscriptionId !== creds.subscriptionId) {
      sessionCreds = { ...creds, subscriptionId: config.subscriptionId }
      apiClient.setSubscription(config.subscriptionId)
    }
    this.apiClient = apiClient
    this.creds = sessionCreds
    this.config = config
    this.serverAttributes = config.customerAttributes ?? null

    // Re-resolve with the org's dashboard-configured overrides, which ride
    // along on the config payload. Developer i18n.messages still win.
    if (config.translations) this.resolvedMessages = this.resolveMessages()

    const result = transformSdkConfig(config)
    this.blueprintId = result.blueprintId

    const merged = this.localSteps ? mergeLocalSteps(result.steps, this.localSteps) : result.steps
    const steps = applyMergeFieldsToSteps(merged, config.customer ?? null, this.attributeLayer)
    this.graph = buildStepGraph(withoutLeftOutPairs(steps, this.callbacks, true), this.offerCopy)

    this.state = this.buildInitialState(config.customer ?? null, config.subscriptions ?? [])
    this.cachedSnapshot = { ...this.state }
    const first = this.firstStep()
    if (first) this.trackStepEnter(first)
    this.notify()
  }

  /**
   * Switch the chrome to `locale`, with its built-in translation (a separate
   * chunk, so it lands after construction). Called by the hook once the
   * language is settled; the catalog is re-resolved with the pack under the
   * org and developer layers.
   * @internal
   */
  setLocale(locale: string, pack: MessagesPatch | undefined): void {
    this.currentLocale = locale
    this.localePack = pack
    this.resolvedMessages = this.resolveMessages()
    // Local-mode offers without copy took theirs from the catalog, so the
    // graph is built again. Step ids are stable, so the current step stays.
    if (!this.tokenFlow && this.localSteps) this.graph = this.buildLocalGraph()
    // Messages live outside FlowState, so a fresh snapshot is what makes
    // useSyncExternalStore subscribers re-render.
    this.cachedSnapshot = { ...this.state }
    this.notify()
  }

  private resolveMessages(): CancelFlowMessages {
    const org = this.config?.translations
    this.textLocale = catalogLocale(this.currentLocale, org, this.i18nConfig?.messages, this.localePack)
    return buildMessages({ ...this.i18nConfig, locale: this.currentLocale }, org, this.localePack)
  }

  // Read at build time, so the copy is in whatever language the catalog is in then.
  private offerCopy = (offer: OfferConfig): OfferCopy => defaultOfferCopy(offer, this.resolvedMessages, this.textLocale)

  private buildLocalGraph(): StepGraph {
    const merged = applyMergeFieldsToSteps(this.localSteps ?? [], this.directCustomer, this.attributeLayer)
    return buildStepGraph(withoutLeftOutPairs(merged, this.callbacks, false, this.localPairs), this.offerCopy)
  }

  // --- Internal helpers ---

  private isTokenMode(): boolean {
    return this.apiClient != null
  }

  private firstStep(): ResolvedStep | undefined {
    return this.graph.stepMap[this.graph.firstStepId]
  }

  private surveyStep(): ResolvedStep | undefined {
    return this.graph.surveyStepId ? this.graph.stepMap[this.graph.surveyStepId] : undefined
  }

  private buildInitialState(customer: DirectCustomer | null, subscriptions: DirectSubscription[]): FlowState {
    const first = this.firstStep()
    return {
      step: first?.type ?? 'survey',
      currentStepId: this.graph.firstStepId,
      selectedReason: null,
      followupResponse: '',
      feedback: '',
      outcome: null,
      isProcessing: false,
      error: null,
      customer,
      subscriptions,
      cancelAtPeriodEnd: this.config?.settings.cancelAtPeriodEnd ?? this.localCancelAtPeriodEnd,
      planChangeAtTermEnd: this.config?.settings.planChangeAtTermEnd ?? false,
      acceptedOffer: null,
    }
  }

  // On a survey step with a selected reason that has an attached offer,
  // jump to that offer's synthetic step; otherwise follow the default
  // forward pointer.
  private projectedNextStepId(): string | undefined {
    const current = this.currentStep
    if (!current) return undefined
    if (current.offersAttached && this.state.selectedReason) {
      const override = current.offersAttached[this.state.selectedReason]
      if (override) return override
    }
    return current.defaultNextStep
  }

  // With no step after this one, moving on cancels, as in the embed and the
  // hosted flow. A success step is reached by outcome, never by navigation.
  private forwardStepId(): string | undefined {
    const nextId = this.projectedNextStepId()
    return nextId && this.graph.stepMap[nextId]?.type !== 'success' ? nextId : undefined
  }

  private advanceOrCancel(): void {
    const nextId = this.forwardStepId()
    if (nextId) this.transitionTo(nextId, { recordHistory: true })
    else void this.cancel()
  }

  // Single entry point for step changes. All navigation flows through here so
  // view-timing and presentation tracking stay in one place. Forward callers
  // pass recordHistory; `back` omits it so popping isn't reversed.
  private transitionTo(stepId: string, opts: { recordHistory?: boolean } = {}): void {
    const step = this.graph.stepMap[stepId]
    if (!step) return
    if (opts.recordHistory && this.state.currentStepId && this.state.currentStepId !== stepId) {
      this.history.push(this.state.currentStepId)
    }
    this.setState({ step: step.type, currentStepId: stepId })
  }

  private setState(partial: Partial<FlowState>): void {
    const prevStep = this.state.step
    this.state = { ...this.state, ...partial }
    this.cachedSnapshot = { ...this.state }
    if (partial.step && partial.step !== prevStep) {
      this.finalizeStepView(prevStep)
      // enterSuccessStep can set state.step='success' without moving currentStepId
      // (when no success step is declared). Only feed the new graph node into
      // trackStepEnter when its type actually matches — otherwise the prior
      // step would be re-recorded.
      const step = this.graph.stepMap[this.state.currentStepId]
      if (step?.type === partial.step) this.trackStepEnter(step)
      else this.trackStepView(partial.step)
      this.callbacks.onStepChange?.(partial.step, prevStep)
    }
    this.notify()
  }

  private trackStepEnter(step: ResolvedStep): void {
    this.trackStepView(step.type, step.guid, step.numChoices)
    if (step.type === 'offer') this.recordOfferPresented()
  }

  private recordOfferPresented(): void {
    const offer = this.currentOffer
    if (!offer) return
    const second = offer.stackedOffer
    this.presentedOffers.push({
      ...toPresentedOfferConfig(offer),
      ...(second && { stackedOffer: { ...toPresentedOfferConfig(second), guid: second.decisionId } }),
      guid: offer.decisionId,
      accepted: false,
      presentedAt: new Date().toISOString(),
    })
  }

  private markCurrentOfferAccepted(): void {
    const last = this.presentedOffers[this.presentedOffers.length - 1]
    if (!last || last.acceptedAt || last.declinedAt) return
    last.accepted = true
    last.acceptedAt = new Date().toISOString()
  }

  private markCurrentOfferDeclined(): void {
    const last = this.presentedOffers[this.presentedOffers.length - 1]
    if (!last || last.acceptedAt || last.declinedAt) return
    last.declinedAt = new Date().toISOString()
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener()
    }
  }

  // Each offer of a pair runs the way a single offer does in accept().
  private async runOfferAction(offer: AcceptedOffer, decisionId?: string): Promise<void> {
    const handler = handlerFor(offer.type, this.callbacks)
    if (handler) {
      await handler(offer, this.state.customer)
    } else if (this.isTokenMode()) {
      await this.executeTokenAction(offer, decisionId)
    }
  }

  private async notifyAccepted(offer: AcceptedOffer): Promise<void> {
    const listener = listenerFor(offer.type, this.callbacks)
    if (listener) await runListener(listener, offer, this.state.customer)
    await this.callbacks.onAccept?.(offer, this.state.customer)
  }

  // Listeners and onAccept fire once per offer that applied, not for one that waits or failed.
  private async acceptPair(
    offer: OfferDecision,
    second: OfferDecision,
    result?: Record<string, unknown>,
  ): Promise<void> {
    const parts = [offer, second].map((part) => this.buildAcceptedOffer(part, ownPick(part, result)))
    const outcome =
      this.isTokenMode() && !parts.some((part) => handlerFor(part.type, this.callbacks))
        ? await this.acceptPairOnServer(offer, parts)
        : await this.acceptPairInTurn(parts, [offer.decisionId, second.decisionId])
    for (const [i, part] of parts.entries()) {
      if (outcome.statuses[i] === 'APPLIED') await this.notifyAccepted(part)
    }

    const stackStatus = pairStatus(outcome.statuses)
    const failed = parts[outcome.statuses.findIndex((status) => status === 'FAILED' || status === 'CANCELED')]
    this.markCurrentOfferAccepted()
    this.enterSuccessStep('saved', {
      ...parts[0],
      stackedOffer: {
        ...parts[1],
        stackStatus: stackStatus.toLowerCase() as 'applied' | 'scheduled' | 'failed',
        ...(failed && { failedOfferType: failed.type }),
      },
    })
    this.recordOutcome('saved', offer, result, {
      ...toAcceptedOfferPayload(second, result),
      ...(outcome.acceptanceId && { acceptanceId: outcome.acceptanceId }),
      stackStatus,
      ...(outcome.failureReason && { stackFailureReason: outcome.failureReason }),
    })
  }

  // A request error means nothing applied; a part that failed after the other applied comes back in the answer.
  private async acceptPairOnServer(offer: OfferDecision, parts: AcceptedOffer[]): Promise<PairOutcome> {
    const response = await this.apiClient!.acceptStackedOffer({
      blueprintId: this.blueprintId ?? undefined,
      offerGuid: offer.decisionId,
      ...Object.assign({}, ...parts.map(stackedRequestFields)),
    })
    const failed = response.parts.find((part) => part.status === 'FAILED')
    return {
      statuses: response.parts.map((part) => part.status),
      acceptanceId: response.acceptanceId,
      failureReason: failed && `${failed.offerType}: ${failed.failureReason ?? ''}`,
    }
  }

  // The offer that runs first failing fails the accept as for a single offer; the other failing leaves the first
  // applied. A refund cannot be taken back, so it runs last, as on the server.
  private async acceptPairInTurn(parts: AcceptedOffer[], decisionIds: (string | undefined)[]): Promise<PairOutcome> {
    const [before, after] = parts[0].type === 'rebate' ? [1, 0] : [0, 1]
    await this.runOfferAction(parts[before], decisionIds[before])
    try {
      await this.runOfferAction(parts[after], decisionIds[after])
      return { statuses: ['APPLIED', 'APPLIED'] }
    } catch (error) {
      const statuses: PartStatus[] = ['APPLIED', 'APPLIED']
      statuses[after] = 'FAILED'
      const { offerType } = toApiOfferType(parts[after].type)
      return { statuses, failureReason: `${offerType}: ${errorMessage(error)}` }
    }
  }

  private async executeTokenAction(offer: AcceptedOffer, decisionId?: string): Promise<void> {
    if (!this.apiClient) return

    // Only built-in offer types have a server action; custom types route
    // entirely through the consumer's handler/onAccept.
    const o = offer as BuiltInOfferConfig
    switch (o.type) {
      case 'discount':
        if (o.couponId) {
          await this.apiClient.applyDiscount(o.couponId, this.blueprintId ?? undefined)
        }
        break
      case 'pause':
        await this.apiClient.pause({ duration: chosenPauseLength(o, offer.result), interval: o.interval ?? 'month' })
        break
      case 'plan_change':
        await this.apiClient.changePlan(chosenPlan(o, offer.result)?.id as string)
        break
      case 'trial_extension':
        await this.apiClient.extendTrial(o.days, this.blueprintId ?? undefined)
        break
      case 'rebate':
        await this.apiClient.applyRebate(this.blueprintId ?? undefined, decisionId)
        break
    }
  }

  private trackStepView(stepType: string, guid?: string, numChoices?: number): void {
    this.stepEnteredAt = Date.now()
    const mapped = toApiStepType(stepType)
    if (!mapped) return

    const entry: StepViewed = {
      ...mapped,
      start: new Date().toISOString(),
    }
    if (guid) entry.guid = guid
    if (numChoices != null) entry.numChoices = numChoices

    this.stepsViewed.push(entry)
  }

  private finalizeStepView(step: string): void {
    const mapped = toApiStepType(step)
    if (!mapped) return
    // Match the most recent entry for this step. Custom steps share
    // stepType='CUSTOM', so disambiguate on customStepType.
    const entry = [...this.stepsViewed]
      .reverse()
      .find((s) => s.stepType === mapped.stepType && s.customStepType === mapped.customStepType)
    if (entry) {
      entry.end = new Date().toISOString()
      entry.duration = Date.now() - this.stepEnteredAt
    }
  }

  // Offer passed in so accept() can capture it before enterSuccessStep
  // potentially moves currentStepId off the offer step. copy and decisionId
  // are SDK-internal — strip them from the consumer-facing payload.
  private buildAcceptedOffer(offer: OfferDecision, result?: Record<string, unknown>): AcceptedOffer {
    const { copy: _copy, decisionId: _decisionId, stackedOffer: _stackedOffer, ...offerConfig } = offer
    const accepted: AcceptedOffer = offerConfig
    if (this.state.selectedReason) accepted.reasonId = this.state.selectedReason
    if (result) accepted.result = result
    return accepted
  }

  // Terminal transition. Prefer moving currentStepId to a declared success
  // step so the developer's savedTitle / classNames / custom component
  // applies; otherwise stay put and the renderer's defaults cover it.
  // The accepted offer is snapshotted into state here because currentOffer
  // derives from currentStepId, which a declared success step moves off the
  // offer — per-offer success copy needs a stable source.
  private enterSuccessStep(outcome: 'saved' | 'cancelled', acceptedOffer?: AcceptedOffer): void {
    const success = this.getStepConfig('success')
    const partial: Partial<FlowState> = {
      step: 'success',
      outcome,
      isProcessing: false,
      acceptedOffer: acceptedOffer ?? null,
    }
    if (success) partial.currentStepId = success.guid
    this.setState(partial)
  }

  // Endpoint attributes under the developer's, as the embed merges them.
  private get attributeLayer(): Record<string, unknown> | null {
    if (!this.serverAttributes) return this.customerAttributes
    return { ...this.serverAttributes, ...this.customerAttributes }
  }

  private resolveSessionCustomer(): SessionPayload['customer'] {
    const direct = this.directCustomer
      ? directDataToSessionCustomer(this.directCustomer, this.directSubscriptions ?? undefined)
      : undefined
    // The consumer's attribute layer wins key conflicts with customer.metadata,
    // matching merge-field precedence and the embed's session shape.
    const attributes = this.attributeLayer
    const customAttributes = attributes ? { ...direct?.customAttributes, ...attributes } : direct?.customAttributes
    // Token identifies the customer authoritatively; direct data fills in
    // extras (email, plan, metadata) but never overrides id/subscriptionId.
    if (this.creds) {
      return { ...direct, customAttributes, id: this.creds.customerId, subscriptionId: this.creds.subscriptionId }
    }
    return direct ? { ...direct, customAttributes } : undefined
  }

  private buildBasePayload(): SessionPayload {
    const selectedReason = this.reasons.find((r) => r.id === this.state.selectedReason)
    // surveyChoiceValue is always the static label so dashboard groupings
    // by reason stay stable. Typed text from `freeform: true` reasons
    // travels separately on followupResponse, mirroring the embed payload.
    const followupResponse =
      selectedReason?.freeform && this.state.followupResponse ? this.state.followupResponse : undefined
    const payload: SessionPayload = {
      blueprintId: this.blueprintId ?? undefined,
      customer: this.resolveSessionCustomer(),
      canceled: false,
      surveyChoiceId: this.state.selectedReason ?? undefined,
      surveyChoiceValue: selectedReason?.label,
      followupResponse,
      feedback: this.state.feedback || undefined,
      presentedOffers: this.presentedOffers,
      stepsViewed: this.stepsViewed,
      customStepResults: Object.keys(this.customStepResults).length > 0 ? this.customStepResults : undefined,
      // Token's signed mode wins — the client can't override it.
      mode: toApiMode(this.creds?.mode ?? this.configMode),
      provider: this.isTokenMode() ? undefined : 'sdk-react',
      embedVersion: 'sdk-react',
    }

    // Token-mode session-record fields. Required by downstream analytics
    // and compliance reporting on the dashboard.
    if (this.config) {
      const surveyStep = this.config.steps.find((s) => s.type === 'survey')
      payload.surveyId = surveyStep?.guid
      payload.clickToCancelEnabled = this.config.settings.clickToCancelEnabled
      payload.strictFTCComplianceEnabled = this.config.settings.strictFTCComplianceEnabled
      payload.usedClickToCancel = false
      payload.autoOptimizationUsed = !!this.config.autoOptimizationKey
      payload.autoOptimizationKey = this.config.autoOptimizationKey
      payload.discountCooldown = this.config.settings.discountCooldown
      payload.pauseCooldown = this.config.settings.pauseCooldown
      payload.discountCooldownApplied = false
      payload.pauseCooldownApplied = false
      // Segment and A/B test stats count the session only with these.
      payload.segmentId = this.config.segmentId
      payload.abtest = this.config.abtest
    }

    return payload
  }

  private recordAbort(): void {
    const client = this.apiClient ?? this.analyticsClient
    if (!client) return
    this.finalizeStepView(this.state.step)
    client.createSession({ ...this.buildBasePayload(), aborted: true }).catch(() => {})
  }

  // acceptedOffer is a parameter so callers capture it before enterSuccessStep
  // moves currentStepId off the offer step. setState already finalized the
  // step view on the way to 'success', so no extra finalize call here.
  private recordOutcome(
    outcome: 'saved' | 'cancelled',
    acceptedOffer?: OfferDecision,
    result?: Record<string, unknown>,
    stackedOffer?: StackedOfferPayload,
  ): void {
    const client = this.apiClient ?? this.analyticsClient
    if (!client) return

    const payload = this.buildBasePayload()
    payload.canceled = outcome === 'cancelled'
    if (payload.canceled && this.clickToCancel) payload.usedClickToCancel = true

    if (outcome === 'saved' && acceptedOffer) {
      payload.acceptedOffer = toAcceptedOfferPayload(acceptedOffer, result)
      if (stackedOffer) payload.acceptedOffer.stackedOffer = stackedOffer
    }

    client.createSession(payload).catch(() => {})
  }
}

// Local steps override server steps by type. Unmatched local steps append
// at the end. Server order is preserved so the dashboard stays in charge of
// flow shape while developers can swap in their own copy / custom steps.
function mergeLocalSteps(serverSteps: Step[], localSteps: Step[]): Step[] {
  const localByType = new Map(localSteps.map((s) => [s.type, s]))
  const merged = serverSteps.map((serverStep) => {
    const local = localByType.get(serverStep.type)
    if (!local) return serverStep
    localByType.delete(serverStep.type)
    return { ...serverStep, ...local } as Step
  })
  for (const [, step] of localByType) merged.push(step)
  return merged
}
