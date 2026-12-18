# Changelog

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Expect breaking changes in minor versions while we're pre-1.0.

## Unreleased

### Added

- Token mode: merge fields resolve against the config's new `attributes`, what Churnkey knows about the customer, such as `SUBSCRIPTION_PRICE`, `SUBSCRIPTION_AGE`, `SUBSCRIPTION_START_DATE` and `SUBSCRIPTION_STATUS`, the fields the dashboard's builder offers. They are the lowest layer: the customer's name, email and metadata, then `customerAttributes`, win key conflicts, as in the embed.
- Custom offers: every string in `offer.data`, at any depth, now gets its merge fields substituted, like the offer's copy.
- `attributes` on `FlowState`, `CustomOfferProps` and `CustomStepProps`: every value merge fields resolve against, in its own type, so a component can format a figure itself.
- `onSkipToCancel` on `CustomOfferProps`, which `<CancelFlow>` passes to every custom offer: it cancels right away, skipping the rest of the flow and the confirm step, like the click-to-cancel button in the embed and the hosted cancel flow. The session is recorded with `usedClickToCancel: true`. The same action is `skipToCancel()` on `CancelFlowMachine`.

### Changed

- `next()` and `decline()` on the last step now cancel the subscription, where before they did nothing. A flow no longer dead-ends when no step follows the current one, for example a blueprint that is only a pause offer: declining the offer or moving on cancels, as the embed and the hosted cancel flow do, and the default UI labels that button with `confirm.cta` ("Cancel subscription"). `cancelsOnNext` says when this applies; it is on the machine, on `useCancelFlow`, and on `CustomOfferProps` and `CustomStepProps`. A step or offer with no registered component stays put instead of skipping when no step follows it, so it never cancels on its own.
- `accept()` and `cancel()` do nothing while one of them is running or once the flow has ended, so a second call no longer runs the handler again or records a second session.

### Fixed

- An offer attached to a survey reason gets its copy merged, where before its `{{FIELD|fallback}}` placeholders showed as typed.
- A list value in `customerAttributes` or metadata reads as its items joined by a comma and a space in merged copy.
- Offer steps with no offer and survey steps with no reasons are skipped instead of showing an empty step.
- Token mode: a flow with no steps to show, or only a success step, fails to load with `loadError` instead of rendering an empty survey or a cancelled screen.

## 0.12.0 - 2026-12-02

### Added

- Token mode: a discount offer carries its coupon's `duration` (`once`, `repeating` or `forever`), so a one-time coupon reads "20% off your next renewal" and a lifetime one "20% off for life" instead of "20% off".

### Changed

- The default UI shows a plan change + discount pair as one offer. The discount is stated once in the plan card, each plan is one row with its price after the discount next to the regular price struck through, and the button reads `offer.acceptCta.discount` or `offer.defaultCopy.discount.cta` ("Accept offer"). The customer's current plan is left out. An amount off is applied to the price only for a single seat, since it comes off the invoice once; with several seats, or a coupon in another currency, the row shows the regular price and the plan's MSRP.
- Plans in the other pairs with a plan change (pause or rebate) use the same rows, so they no longer show features or the current plan card.

## 0.11.1 - 2026-11-14

### Added

- `TIMING_AWARE_PATHS` is exported from `@churnkey/react/core`: the dot-paths of the catalog keys that accept an `{ immediate, atPeriodEnd }` pair. The Churnkey dashboard reads it to show those keys as pairs in its SDK translations editor.
- `PLURAL_PATHS` is exported from `@churnkey/react/core`: the dot-paths of the catalog keys that hold `PluralForms`. The Churnkey dashboard reads it to leave those keys out of its SDK translations editor, which edits plain strings only.

## 0.11.0 - 2026-11-12

### Added

- Built-in translations of the SDK's own strings (buttons, loading, confirm and success copy) in the same 50 languages the embed ships. Only the pack for the language in use is loaded, as its own chunk; English visitors download nothing extra. Dashboard SDK translations still override the pack, and `i18n.messages` still override both.
- The discount phrase ("25% off for 3 months") and the copy local mode gives an offer declared without `copy` now come from the catalog, under `offer.discount` and `offer.defaultCopy`, so they are translated with the rest. The strings with a number of months or days in them (`offer.discount.forMonths` and the discount, pause and trial-extension bodies) are `PluralForms`: one string per plural form of the language, `{ one, other }` in English, with `few` and `many` in Polish and so on, picked with `Intl.PluralRules` for the language the forms are in. An override that sets `other` (or a plain string) replaces every form; one without `other` edits only the forms it names. Code that renders one of these keys itself, such as a custom component reading `messages`, gets an object and should call `formatPlural(forms, count, locale)`; `formatPlural` and `PluralForms` are exported from `@churnkey/react/core`. The plan grid's "/month" reads `offer.planInterval`. Code that builds a full `CancelFlowMessages` object needs the new keys; a `messages` patch does not.
- `locale` on `useCancelFlow`'s result, `CancelFlowMachine` and the step component props: the language the chrome renders in, as a BCP 47 tag. It is `en` when the requested language has no translation (no built-in pack, no override for it, or a pack that failed to load), so dates and amounts match the English text around them. A regional English browser (`en-GB`, `en-IN`) with no `i18n.locale` gets its own date and number formats and its `en-GB` overrides, applied after mount. Custom steps and custom offers (`CustomStepProps`, `CustomOfferProps`) get it too, along with `messages`, the resolved catalog. The `TermExtensionOffer` and `PassthroughOffer` recipes use both.

### Changed

- The chrome follows the content. In connected mode the config response now says which language the flow copy came back in (`language`; the API echoes it when the org's Automatic Translations covered the request), and the SDK takes its own strings from that. Without an explicit `i18n.locale` the browser language is only a request: when the server keeps the source copy, the buttons stay English too, where before they followed the browser language on their own. This also applies to dashboard SDK translations and `i18n.messages` entries for the browser language: they apply once the server says the content is in that language, which needs churnkey-api#1182. An explicit `i18n.locale` is the chrome language either way, which is one place the SDK differs from the embed: the embed ignores an explicit language when Automatic Translations are on and do not cover it.
- Local mode no longer reads the browser language. Without `i18n.locale` it is English; set the locale to the language your steps are in. `buildMessages` without a locale resolves English for the same reason, where it used to read the browser language.
- Dates and amounts (period end, resume date, prices, the discount phrase) are formatted in the chrome's language rather than the browser's, so a German flow no longer reads "bis November 1, 2026". A malformed locale falls back to the runtime default instead of throwing. Whole amounts still print without a fraction, now without disturbing digit groups ("₹1,00,000").
- `offer.pauseEyebrow` takes the resume date as `{date}`, so languages that put the verb last can put the date first. An override written without the token still gets the date after it. Breaking for code that renders the string itself, such as a custom `PauseOffer`: it now contains `{date}`, so pass it through `formatMessage(messages.offer.pauseEyebrow, { date })` (from `@churnkey/react/core`) instead of appending the date.
- An `en` entry in `i18n.messages` or the dashboard translations no longer shows through in another language where a translation exists. A regional English entry (`en-GB`) still applies on top of `en`.
- In local mode `isLoading` is true while a non-English pack loads the first time; a remount in the same language starts in that language at once.

## 0.10.0 - 2026-11-03

### Added

- Token mode: when the org's plan changes wait for the end of the billing term (Plan Change Timing set to End of Term on Stripe or Chargebee), the success screen after a plan change says "Plan change scheduled." instead of "Plan changed." The config carries `settings.planChangeAtTermEnd`, flow state carries `planChangeAtTermEnd`, and the copy is `success.saved.plan_change.scheduled`. Local mode keeps the current text.

### Changed

- `CancelFlowMessages` has a new required key, `success.saved.plan_change.scheduled`. Code that builds a full `CancelFlowMessages` object needs it; a `messages` patch does not.

## 0.9.1 - 2026-10-28

### Fixed

- Connected mode now renders flow content (step titles, survey reasons, offer copy) in the customer's language when the org has Automatic Translations on. The config request sends `i18n.locale` (or the browser language) and the server resolves each node's translation, falling back to the source copy where none exists. Previously connected flows always rendered the source language, though the docs already described connected mode as localized server-side. Note the SDK ships English chrome only; set up SDK translations in the dashboard so buttons and status copy match the content.

## 0.9.0 - 2026-10-22

### Added

- Stacked offers: an offer step can carry a second offer (`offer.stackedOffer`), set up in the dashboard. `DefaultStackedOffer` shows one card per offer and one "Accept both offers" button; replace it through the new `StackedOffer` component slot.
- Token mode accepts a pair in one request when no `handle*` callback covers either offer. With handlers, each offer goes through its own handler, first offer first, except that a rebate runs last; in token mode a pair a handler covers only in part is left out. A pair that applied in part reads as the offer that applied, and `acceptedOffer.stackedOffer.failedOfferType` names the other. A pair whose second offer waits for a pause or trial to end is left out of the flow in local mode and when a handler covers either offer.
- `acceptedOffer.stackedOffer` on flow state and `SuccessStepProps`, with `stackStatus` (`'applied'`, `'scheduled'` or `'failed'`). Listeners and `onAccept` fire once per offer that applied.
- `offer.stacked.*` and `success.saved.stacked` messages.
- Token-mode requests send the `x-ck-capabilities: stacked-offers` header when the flow shows both offers of a pair, so the server serves pairs only to a UI that can show them. A custom `Offer` component, or a `customComponents` entry for a built-in offer type, gets no pairs unless a `StackedOffer` component is passed too, in local mode as well. `useCancelFlow` takes `stackedOffers: true` to get pairs.
- `StackedOfferRequest`, `StackedOfferResult`, `StackedOfferPayload` and `StackStatus` are exported with `ChurnkeyApi.acceptStackedOffer`.

### Changed

- `CancelFlowMessages` has new required keys (`offer.stacked`, `success.saved.stacked`). Code that builds a full `CancelFlowMessages` object needs them; a `messages` patch does not.

## 0.8.1 - 2026-10-09

### Fixed

- `CancelFlow` and `useCancelFlow` in token mode now run Churnkey's own action when no `handle*` callback is passed, as documented. Previously an accepted offer was not applied and Cancel did not cancel, while the session still recorded the outcome.
- Token-mode pause and plan change use the length and the plan the customer picked, both in the API call and on the session, instead of the longest pause on offer and the first plan. A pick the offer doesn't allow falls back to the old values.
- A per-type listener (`onPause` and the like) that throws synchronously no longer puts the flow into an error state.
- README pause examples read the picked length from `offer.result.months`.

### Changed

- Token-mode integrations that pass no `handle*` callbacks and do the billing in `onAccept` or `onCancel` now run it twice: Churnkey performs the action, then the listener repeats it. Move that work into the matching `handle*` callback or drop it.

## 0.8.0 — 2026-07-22

### Added

- `@churnkey/react/recipes` subpath export with prebuilt custom-offer components, registered via `customComponents` like any custom offer:
  - `TermExtensionOffer` — merchant-executed "delay your next charge by N days". Reads `offer.data.days`, shows the extension badge and the new renewal date computed from the first subscription's current period end (date omitted when unavailable), and passes `{ days }` through `onAccept`.
  - `PassthroughOffer` — renders the flow-authored copy with accept/decline and passes `offer.data` through `onAccept` verbatim. Register one component under any number of copy-only offer types and tell them apart by `offer.type` in your handler.
- `ReasonConfig.offer` now accepts an `OfferDecision`, so survey-attached offers can carry inline `copy` in local mode the same way standalone offer steps do.

### Fixed

- Local mode without an `appId` now seeds `customer` and `subscriptions` props into flow state; previously they were silently dropped, so components (including the confirm step's period-end notice) never saw subscription data.
- Connected mode no longer loses server-resolved `copy` and `decisionId` on survey-attached offers. Flows rendered synthesized default copy ("Before you go...") instead of the dashboard's for every offer type reached through a survey reason, and the presented/accepted analytics join on `decisionId` was broken.

## 0.7.2 — 2026-07-15

### Fixed

- Dashboard-authored rich text now preserves bold, italic, unordered and ordered lists, links, responsive images, and video in the default step components. Previously, the SDK's scoped CSS reset flattened text emphasis and list markers; the restored styles match the flow builder's compact content rhythm.

## 0.7.1 — 2026-07-14

### Added

- `i18n` additional props

## 0.7.0 — 2026-07-13

### Added

- `i18n` prop on `CancelFlow` / `useCancelFlow`: locale selection (browser default, exact → base-language → `en` fallback chain) and deep-partial overrides for every built-in string via a typed message catalog (`CancelFlowMessages`), with `{token}` interpolation.
- Timing-aware messages: `confirm.cta`, `confirm.periodEndNotice`, and `success.cancelled.*` accept `{ immediate, atPeriodEnd }` pairs, resolved against the flow's effective cancel timing (server-resolved in connected mode).
- `cancelAtPeriodEnd` prop: local-mode declaration of billing behavior driving timing-aware copy; ignored in connected mode.
- Per-offer success copy: accepting a discount, pause, trial extension, plan change, or rebate shows outcome-specific confirmation (widget-parity defaults); pause supports `{resumeDate}` from the accepted duration. Contact, redirect, and custom types keep the generic copy.
- Org-level overrides: dashboard-configured `sdkTranslations` arrive on the connected-mode config and merge between built-in defaults and the developer's `i18n.messages`.
- `acceptedOffer` on flow state and `SuccessStepProps`; `messages` and `cancelAtPeriodEnd` returned from `useCancelFlow`; `defaultMessages`, `buildMessages`, `selectTiming`, `formatMessage` exported from `@churnkey/react/core`.

### Changed

- Connected-mode flows with end-of-period timing now render an access-until notice on the confirm step ("Your access continues until …"). Previously documented but never rendered; local mode shows it only with an explicit `cancelAtPeriodEnd={true}`.
- Accepting a built-in offer shows type-specific success copy by default (e.g. "Discount applied." instead of "Welcome back!"). Override per type via `i18n` or restore the old copy with `savedTitle` / `savedDescription`.

## 0.6.5 — 2026-07-09

### Added

- Render description/body RichText as <div> (as="div") so block-level embeds aren't hoisted.
- Add responsive 16:9 media CSS under .ck-step-description (iframe, video, [data-youtube-video]) - fills width, overrides the inline height="480".

### Added

- add `settings.cancelAtPeriodEnd` to SDK config types, and pass configured cancellation timing into token-mode cancel actions

## 0.6.4 — 2026-07-07

### Added

- add `settings.cancelAtPeriodEnd` to SDK config types, and pass configured cancellation timing into token-mode cancel actions

## 0.6.3 — 2026-07-06

### Fixed

- `DefaultPauseOffer` no longer shows the duration chip selector when the offer only has one month to choose from.

## 0.6.2 — 2026-07-02

### Added

- Pass **custom offers** through the token-mode transform

## 0.6.0 — 2026-06-10

### Added

- **Stripe Sandbox support.** `mode` accepts `'sandbox'` on `<CancelFlow>`, `useCancelFlow`, and session tokens. [Sandboxes](https://docs.stripe.com/sandboxes) supersede Stripe's classic test mode and live under a separate Stripe account ID with their own credentials — pass `'sandbox'` when your Churnkey org is connected to one, so server-side billing actions (discounts, pauses, cancels) run against the sandbox. Sessions record as `SANDBOX`.

### Changed

- `decodeSessionToken` throws on an unrecognized mode instead of treating it as `'live'`. A missing mode still defaults to `'live'`. The old coercion meant a token signed with a mode this package didn't know about would run the flow against live billing — it now fails loudly instead. If you mint tokens with `@churnkey/node`, upgrade both packages together.

## 0.5.0 — 2026-06-10

### Added

- **`customerAttributes`** on `<CancelFlow>` and `useCancelFlow` — a client-side attribute layer for things only your app knows (usage counts, entitlements, lifecycle stage). In connected mode the attributes are sent with the config request, so segments can match on them when picking which flow to serve; the server still fetches the customer from your billing provider and layers the attributes on top. In every mode the keys resolve as merge fields in dashboard copy and are recorded on the session, winning key conflicts with `customer.metadata`. Same semantics as the embed widget's `customerAttributes`, so segments built for the embed work unchanged.

### Fixed

- `handleRebate` / `onRebate` now route through the hook's ref dispatch like every other callback. They were missing from the dispatch table, so the machine held the first render's closures — a rebate callback reading component state saw mount-time values, and one attached after mount never registered at all. In connected mode that second case meant the server-side refund ran instead of your `handleRebate`.

## 0.4.2 — 2026-06-01

### Changed

- `DefaultRebateOffer` shows the actual cash refunded. On a taxed invoice the rebate comes back with the tax paid on it, so the middle line reads "Money back" with the full refund and an "(incl. $X tax)" note, and the net reflects it. No-tax invoices are unchanged — the note is hidden and the refund equals the rebate.

## 0.4.1 — 2026-05-30

### Changed

- Clearer rebate invoice copy in `DefaultRebateOffer`. The lines now read "You paid this period" / "Cancellation rebate" / "Your net for this period" — the period charge is already paid, so the previous "Due for this period" wording was misleading.

## 0.4.0 — 2026-05-29

### Added

- **Rebate offer type.** A `rebate` is a partial refund of the customer's most recent paid invoice while their subscription stays active — aimed at money-back-guarantee windows, where a customer who would cancel to get their money back can take a partial refund and stay instead.
  - The `'rebate'` offer type joins the config union — the local shape plus the fields resolved in token mode (`amountMinor`, `currency`, `amountPaidMinor`, `netAfterRebateMinor`) — wired through the state machine, the config transform, and the offer-type map.
  - `DefaultRebateOffer` renders the offer as an itemized invoice: the period charge, the rebate being credited, and what's still due, with the rebate line accented. Overridable via `components.RebateOffer`.
  - `handleRebate` / `onRebate` callbacks, matching the other offer types. In connected mode the SDK runs the rebate server-side; defining `handleRebate` overrides that to run the refund through your own billing.
  - The accepted rebate amount is recorded on the session.

### Changed

- Offer panels now share one surface. The discount and trial-extension panels use `colorSurfaceMuted` (the neutral callout surface) instead of `colorPrimarySoft` (the indigo tint), so every offer panel reads consistently and `colorPrimarySoft` is reserved for selected-state highlights as documented. Override the relevant `--ck-*` properties to restore the previous tint.

## 0.3.0 — 2026-05-19

### Added

- `customer: DirectCustomer | null` and `subscriptions: DirectSubscription[]` are now passed to every step component, not just custom ones. `SurveyStepProps`, `OfferStepProps`, `FeedbackStepProps`, `ConfirmStepProps`, and `SuccessStepProps` all receive them. Defaults use this to render context-aware UI without consumers shuttling props through.
- Follow-up text input on survey reasons. A reason with `freeform: true` reveals a textarea below the reason list when selected. The typed text travels to the session as `followupResponse` — the same field the embed widget uses — so dashboard groupings line up across both clients.
- `useCancelFlow()` returns `setFollowupResponse` (action) and `followupResponse` (state), plus `retry` for refetching the config in token mode.
- `DefaultPlanChangeOffer` is current-plan aware: the card matching the customer's current price id renders disabled with a "Current" badge, and the initial selection seeds to the first non-current plan.
- `DefaultConfirm` derives the period-end notice from `subscriptions[0].status.currentPeriod.end`. Canceled subscriptions, missing periods, and unparseable dates omit the notice cleanly.
- `formatPeriodEnd(subscriptions)` exported from `@churnkey/react/core` for consumers reusing the logic.
- `BUILT_IN_OFFER_TYPES` exported from `@churnkey/react/core`.
- `ModalProps.overlayClassName` and `StructuralClassNames.overlay` — style the dim layer behind the modal without overriding the whole `Modal`.
- Standalone `OfferStep`s without explicit `copy` now fall back to the same default copy that survey-attached offers use. Previously a standalone offer with no copy rendered empty strings.
- Unregistered offer types (offer `type` not in `BUILT_IN_OFFER_TYPES` and no `CustomOffer` registered) auto-decline and advance, mirroring the existing fallback for unregistered step types.

### Changed

- **Session payload shape aligned with the embed widget.** `surveyChoiceValue` is now always the static reason label. Typed follow-up text travels separately on the new `followupResponse` field instead of overloading `surveyChoiceValue`. Dashboards keyed off `surveyChoiceValue` for reason groupings get more reliable buckets as a side effect.
- Default overlay color changed from a primary-tinted `color-mix(...)` to a neutral translucent ink. Set `--ck-overlay-color` to the old `color-mix(in srgb, var(--ck-color-primary) 40%, transparent)` if you want the previous behavior.
- `DefaultSurvey` no longer hijacks arrow keys for reason navigation. Native tab navigation between radio buttons works as expected; the custom roving-tabindex pattern was producing focus surprises.
- `AcceptedOffer.reasonId` is now `string | undefined`. Standalone `OfferStep`s have no reason to carry; only offers routed from a survey reason populate it.
- `decisionId` no longer leaks into the consumer-facing `AcceptedOffer` payload. It was SDK-internal.

### Removed

The following props were declared in 0.2.0 but never wired to behavior. Removing them now to keep the public surface honest:

- `PauseOffer.datePicker`
- `PlanChangeOffer.currentPlanId` — derived now from the customer's subscriptions
- `ConfirmStepProps.periodEnd` — derived now from `subscriptions[0].status.currentPeriod.end`
- `CancelFlowProps.layout`
- `CancelFlowProps.animation`

### Breaking changes

- **Step-component overrides** (`components.Survey`, `Offer`, `Feedback`, `Confirm`, `Success`): must accept the new `customer` and `subscriptions` props. TypeScript will flag every site.
- **Survey overrides**: rename `freeformText` / `onFreeformChange` to `followupResponse` / `onFollowupResponseChange`. The `SurveyClassNames.freeformInput` slot is now `followupInput`. The internal `.ck-reason-freeform` CSS class is `.ck-reason-followup`.
- **Headless consumers**: `setFreeformText` is now `setFollowupResponse`.
- **Session-analytics consumers**: typed follow-up text now arrives on `followupResponse` rather than overloading `surveyChoiceValue`. If a downstream consumer was reading the typed text from `surveyChoiceValue`, point it at `followupResponse` instead.
- Removed props above are no longer accepted.
- `AcceptedOffer.reasonId` is now optional.

### Notes

- The session payload changes match what `@churnkey/embed` already sends, so the same dashboard queries work for both clients.

## 0.2.0 — 2026-05-16

### Added

- `ConfirmStep.losses?: string[]` — optional bullet list of what the customer is giving up. `DefaultConfirm` renders a styled list between the description and the period-end notice. Naming losses concretely is more honest than waving at them in a generic line of copy.
- `ConfirmStep.lossesLabel?: string` — heading shown above the loss list. Defaults to `"You'll lose access to:"`.
- `ConfirmClassNames.lossList`, `lossLabel`, `lossItem`, `lossBullet` — className slots for the loss-list pieces, alongside the existing `title` / `description` / `confirmButton` / etc.
- `AppearanceVariables` widened from 11 to 25 typed keys: `colorSurface`, `colorSurfaceMuted`, `colorBorderStrong`, `colorTextMuted`, `colorPrimarySoft`, `colorSuccessSoft`, `colorDangerHover`, `colorDangerSoft`, `fontFamilyMono`, `fontFamilyDisplay`, `stepTitleWeight`, `stepTitleLetterSpacing`. The underlying `--ck-*` CSS custom properties have always worked; this is the JS-side typed surface catching up.
- `formatMonthDayLong(date)` exported from `@churnkey/react/core` — long-month form (`"April 30"`) for prominent date displays. Used by the redesigned `DefaultPauseOffer`.

### Changed

- **`DefaultPauseOffer` redesigned.** The resume date is now the typographic anchor — a small `We'll see you back on` kicker over a display-font date — with ink-filled month chips beneath it as the subordinate control. The previous segment-selector + calendar-callout layout is gone. Component props are unchanged; this is a visual rewrite.
- `.ck-success-icon` swapped from green-on-green to sand-disc-with-ink-check. The check itself is the success cue; the disc is just elevation.

### Removed

- CSS class names from the old pause layout: `.ck-pause-segments`, `.ck-pause-segment`, `.ck-pause-segment--selected`, `.ck-pause-resume`, `.ck-pause-resume-label`, `.ck-pause-resume-date`, `.ck-pause-resume-icon`. **Breaking** if you targeted these from your own stylesheet for additional theming — replace with `.ck-pause-card`, `.ck-pause-eyebrow`, `.ck-pause-date`, `.ck-pause-chips`, `.ck-pause-chip`, `.ck-pause-chip--selected`.

### Notes

- All breaking changes are CSS-class renames. No JS API was removed.

## 0.1.2 — 2026-05-01

### Fixed

- `import '@churnkey/react/styles.css'` no longer triggers TS2882 ("Cannot find module or type declarations for side-effect import") under `moduleResolution: "bundler" | "node16" | "nodenext"`. The `./styles.css` export now ships a `types` condition pointing at an empty `styles.css.d.ts`, satisfying TypeScript's resolver for side-effect-only imports.

## 0.1.1 — 2026-04-30

### Fixed

- `package.json#repository.url` pointed at `churnkey/churnkey-sdk` instead of `churnkey/sdk`. Metadata-only — no code changes.

## 0.1.0 — 2026-04-30

First public release.

### Added

- `<CancelFlow>` drop-in modal. Pass a `steps` array and `onAccept` / `onCancel`; nothing else is required.
- Built-in offer types: `discount`, `pause`, `plan_change`, `trial_extension`, `contact`, `redirect`. Each renders as a self-contained component and has a per-type override slot (`DiscountOffer`, `PauseOffer`, …) on the `components` prop.
- Custom step and offer types via `customComponents`. They route through the same navigation, callbacks, and session recording as built-ins — there's no separate path.
- Headless `useCancelFlow()` hook for consumers rendering their own UI.
- `appearance.colorScheme: 'light' | 'dark' | 'auto'`. `'auto'` follows OS preference and reacts to changes.
- Three customization seams that compose: `appearance.variables` (CSS custom properties), `classNames` (for Tailwind/CSS-modules), `components` (swap implementations).
- Visited-step back navigation. `back()` pops the actually-visited stack, so declining an offer and going back lands on the offer, not two steps before it.
- Integration modes:
  - **Local** — no Churnkey account, no network. Steps in code, billing in your callbacks.
  - **Analytics** — add `appId` + `customer` and sessions are recorded for save-rate, cancellation reasons, and offer performance. Billing still runs in your handlers. Pass `subscriptions` to enrich sessions with plan and price.
  - **Token** — generate a session token server-side with `@churnkey/node`, pass `session={token}`. Step config comes from the dashboard; Churnkey executes billing actions on your provider. Local handlers can override individual actions.
- `mode: 'live' | 'test'` separates staging from production analytics. The signed token's mode wins in token mode.
- Three entry points for tree-shaking: `@churnkey/react`, `@churnkey/react/headless`, `@churnkey/react/core`. Stylesheet at `@churnkey/react/styles.css`. Ships ESM + CJS, type declarations, and source maps.

### Notes

- React 18 and 19 supported as peer deps.
- Pre-1.0: minor versions may carry breaking changes; this file will call them out.
