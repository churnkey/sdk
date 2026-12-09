# Changelog

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## 2.6.0 - 2026-12-09

### Added

- `test_routing`: which cancel flow or payment recovery campaign a customer gets today, per live subscription, with plan, price and start date. It answers "why did this customer see that flow" without the dashboard.
- `estimate_audience`: what publishing audience rules would do, from the org's own customers: how many match, how many the flow or campaign would get once Churnkey orders it, which live flows or campaigns lose customers, and whether one already has the same audience. Under automatic routing the agent no longer sets the order, so this is how it sees where a new or edited audience lands before publishing.
- `get_account` describes `automaticRouting`, the products Churnkey orders itself, and `list_segments` says that their order is computed and cannot be changed.
- `publish_blueprint` takes `placeBelow`: where a flow with new or changed audience rules goes among the flows `estimate_audience` lists as `incomparable` (`[]` above them, or the ids of the ones it goes below). Under automatic routing the API refuses the publish without it while that list is not empty, so the agent asks the user which flow customers who match both should see. The response's `placeBelow` keeps only the requested ids that decide the place, the ones among the flows to ask about.
- `recommend_segments`: Churnkey's cancel flow segment library (trial, monthly subscriptions by age, annual and quarterly) checked against the org's own subscriptions. Each segment comes with its conditions, how many live subscriptions match, how many matching ones were canceled voluntarily in the last 90 days, why the data doesn't support it when it doesn't (including when live flows already cover it), and where its customers are best served otherwise. Up to 3 segments with the most voluntary cancellations are marked `recommended`. A supported segment also carries the estimate_audience preview of adding it alone, so the agent can propose segment flows backed by the org's data without estimating each one.

### Changed

- `set_recovery_blueprint_enabled` no longer publishes the campaign. It switches the campaign on or off, the campaign runs its last published version, and unpublished edits stay unpublished, as with the dashboard toggle. A campaign that has never been published cannot be switched on: the API answers 422, and the description tells the agent to publish it with `publish_recovery_blueprint` first. Switching on is also refused when an active email in the published version has no sender address.
- Audience conditions take `LT` (less than) on numbers, in `update_segment_filter`, `create_segment_flow`, `estimate_audience` and `update_recovery_audience`, as the dashboard builder now does. Age bands such as "at least 2 and under 4 months" need it.
- `update_segment_filter` saves the new audience rules as a draft. Routing keeps using the segment's published rules until `publish_blueprint` publishes its flow, as the dashboard builder now does. That publish makes the draft rules live whoever saved them, the dashboard included, and `publish_blueprint` says so. The tool no longer takes `confirmLiveChange`: an edit can't change who sees a live flow until it is published.
- `list_segments` describes `publishedFilter`, the rules routing uses now, next to `filter`, which includes unpublished edits.
- `reorder_segments` says that an org on automatic routing rejects reorders with 409, since Churnkey sets its order, so the agent tells the user instead of retrying.

## 2.5.0 - 2026-11-09

### Added

- `update_blueprint_offer` takes `stackedOffer`, the second offer of a [stacked offer](https://docs.churnkey.co/cancel-flows/offers/stacked-offers) pair. Pass its `offerType` and `config` to add it or change its type, `config` alone to edit it, or `null` to remove it. The tool description lists the allowed pairs and the billing provider limits, says when the second offer starts, what a pair needs before it can be published, and which clients skip pairs. The response carries `stackedOffer` (`offerGuid` and `offerType`, or null). Before this, an agent could not add, edit or remove a pair, and nothing told it what the `stackedOffer` it read in `get_blueprint` was.
- `get_blueprint` describes `stackedOffer`, whose coupon or plans arrive resolved like those of any other offer.

### Changed

- Changing an offer's type with `update_blueprint_offer` keeps its second offer when the new pair is still allowed, as the dashboard builder does. It used to remove the second offer on any type change.
- `publish_blueprint` refuses a flow with a pair whose discount has no coupon or whose plan change has no plan, as the dashboard builder does.

## 2.4.1 - 2026-11-03

### Changed

- `update_stripe_settings` describes `planChangeImmediate` as applying cancel flow plan changes at the end of the billing term when false, and names the providers that read it: Stripe, Chargebee and Paddle Billing. It used to say "end of cycle" with no provider, while Stripe ignored the setting, so an agent could tell a Stripe merchant their plan changes would wait when they did not. Stripe now honours it. `planChangeProrate` notes that on Stripe, while `planChangeImmediate` is false, it applies only to annual upsell, which switches plans immediately.

## 2.4.0 - 2026-10-27

### Changed

- Tool annotations follow OpenAI's directory guidance. `openWorldHint` is now `false` on every tool except the four DNS tools (`set_hosted_subdomain`, `add_custom_domain`, `check_domain_status`, `remove_custom_domain`), since everything else reads or writes only the org's own Churnkey workspace. `destructiveHint` is now `true` on the tools that overwrite existing content: `update_blueprint_draft`, `update_blueprint_step`, `update_blueprint_offer`, `update_recovery_email`, `update_recovery_email_offers`, `update_recovery_sms` and `update_recovery_audience`. Hosts may ask for confirmation on those writes.

- Tool descriptions now cover payment recovery readiness. `get_account` returns `paymentRecovery.readiness` and `get_recovery_blueprint` returns `readiness`: whether recovery emails can be sent, plus `blockers` and `warnings`, each with a `nextStep`. The descriptions tell the agent to check `ready` and `blockers` before publishing or enabling, and that a null `readiness` means it could not be computed. `publish_recovery_blueprint` (for an enabled campaign) and `set_recovery_blueprint_enabled` (when enabling) explain that the API refuses them (422) while `NO_RECOVERY_LINK` is a blocker, point to `set_hosted_subdomain` as the fix, and say to retry the same call afterwards. They also warn that a custom domain satisfies readiness as soon as it is registered, so the agent should wait for `check_domain_status` to report it live. `get_dns_config` names the `recoveryLinkNote` field it returns when no subdomain or custom domain is configured, and `set_hosted_subdomain` asks the agent to agree the name with the user first.

  Without a recovery page domain, payment recovery emails fail to send. Before this, an agent could read the DNS config, see no subdomain, and have no reason to think that mattered before publishing. Responses are passed through as-is, so nothing changes against an API that does not send these fields yet.

### Added

- Groundwork for Churnkey's internal support tooling on the hosted server.
- `open_retention_dashboard`, an [MCP App](https://github.com/modelcontextprotocol/ext-apps). It returns save rate, customers saved, boosted revenue, outcomes by offer type, a monthly trend and per-segment save rates for a window, as `structuredContent` plus a text summary. Hosts that render MCP Apps show an interactive view that re-queries the tool when the user changes the window or segment. Every other client gets the text, so nothing changes for Claude Code or Cursor beyond one more read-only tool.
- OpenAI [plugin extensions](https://github.com/openai/mcp-extensions) metadata, so ChatGPT can open the dashboard from its sidebar (global entrypoint) or as a tab in a thread (thread entrypoint) without a model call. The view also shares what the user is looking at as model context and can send a question with the numbers attached.
- **Open in Churnkey** in the dashboard header opens the Churnkey web app through the host's `openLink`. With a segment selected it opens that segment's cancel flow in the builder (the draft blueprint, as the Flows page does); otherwise it opens cancel-flow analytics. Set `CHURNKEY_WEB_URL` for a non-production web app.
- `search_mentions`, an app-only tool that backs ChatGPT composer @-mentions over segments and A/B tests, plus a `churnkey://{kind}/{id}` resource template that resolves a mention. If the A/B test list is forbidden, segment suggestions still come back. A forbidden read on a mentioned link surfaces the scope error rather than a misleading "not found".
- The `initialize` response now carries a server icon: a monochrome `currentColor` SVG sent as a data URI, so there is no `src` that can break. ChatGPT falls back to it for sidebar entrypoints because the MCP SDK cannot yet attach `icons` to a tool.

## 2.3.0 - 2026-09-09

### Changed

- `get_blueprint` now returns each offer's payment-provider objects resolved, not just their ids. A DISCOUNT offer carries `discountConfig.coupon` (`name`, `percentOff` or `amountOff` in the currency's smallest unit, `currency`, `duration`, `durationInMonths`); a PLAN_CHANGE offer carries `planChangeConfig.plans`, one entry per resolvable id in `options`, with the customer-facing plan name (the workspace's plan nickname, else the provider product name, else the price nickname) plus amount, currency and billing interval.

  An agent asked what a flow offers could previously only answer with a coupon id and a list of price ids, which is unusable in an explanation to a human and gave the model nothing to reason about when comparing offers. The raw `couponId` and `options` are unchanged, so nothing that read them breaks.

  Both objects are read-only: they are not `update_blueprint_offer` config fields, and the description says so, because an agent that just read an offer will otherwise send the whole config object back and take a 422. The description also explains why an adaptive discount (`autoOptimize`) resolves nothing: its coupon is picked per customer at flow time from an org-level pool, so it is not in the blueprint at all.

  Resolution is best-effort and mode-aware: ids the provider no longer has are absent from the resolved fields rather than failing the read, and the lookup runs in the session's mode, so a live coupon id can come back unresolved in a test-mode session. The blueprint itself stays shared across modes.

## 2.2.0 — 2026-08-13

### Added

- The `initialize` response now carries `title`, `description` and `websiteUrl` alongside name and version. Directories build their listing from these, and sending only name and version is why Smithery rendered the server as a lowercase "churnkey" with no description. Every crawler that scans the endpoint reads the same fields, so this fixes the listing everywhere rather than in each directory's own form.

  No icon yet — a broken `src` would be worse than an absent field.

## 2.1.0 — 2026-08-12

### Changed

- Remote clients connecting to the hosted endpoint are no longer asked to approve `cancel_flows.sessions.read_pii` or `payment_recovery.campaigns.read_pii`. Sessions and recovery campaigns come back with customer identity fields redacted until one of those scopes is granted; every tool still works. Existing grants keep the scopes they were issued.

  To read identity fields from a remote session, reauthorize with `npx @churnkey/mcp auth login --scopes` naming the scope. The consent screen cannot add scopes the client did not request.

- `DEFAULT_SCOPES` is renamed `SUPPORTED_SCOPES` — it is the full catalog, and the new `BASELINE_SCOPES` is what a remote client requests. Breaking for anyone importing the old name.

### Added

- `scope` on the `WWW-Authenticate` challenge, so clients that never fetch the protected-resource metadata still request the right set.
- Missing-scope tool errors now say how to obtain the scope, not just which one is missing.

## 2.0.0 — 2026-08-12

### Removed

- **`dsr_delete`.** Erasing every record Churnkey holds for a customer is irreversible, takes effect immediately, and usually runs against a legal deadline. The confirmation literal the other destructive tools use is not a real gate here: the model writes the token itself, so it catches a malformed call but not an unwanted one. That trade is fine for a write you can undo by declining to publish it, and wrong for deleting a person's records. Right-to-erasure now runs through the Churnkey dashboard or `POST /v1/data/dsr/delete` on the Data API, where a human or a script that meant it drives the call.

  `dsr_access` is unchanged. Right-to-know is a read, it is reversible, and fulfilling an Article 15 request by asking an assistant is worth keeping.

- **`dsr.write` from the scopes this client requests.** With no tool that can exercise it, requesting the grant asked for authority the server would never use.

  Existing grants keep the scope until the user reauthorizes; nothing in this package acts on it. Revoke and reconnect from Your MCP Sessions in account settings to drop it.

## 1.1.2 — 2026-08-11

### Changed

- `create_ab_test` now rejects an `enrollmentDays` below 7 instead of accepting values down to 1, and states the accepted 7 to 120 day range in the field description. The API used to raise anything under 7 to 7 silently and now answers `422`, so an agent got a server error where the schema can catch it and correct itself. The upper bound is unchanged.

## 1.1.1 — 2026-07-30

### Fixed

- Hosted HTTP transport: the OAuth bearer token is now read from every request instead of being captured once on `initialize` and reused for the life of the session. A session pinned to an expired access token kept failing even after the client sent a refreshed one, so hosted connectors stopped working an hour after connecting and only recovered when the user re-authorized. The transport is now stateless (no `Mcp-Session-Id`), which also removes the per-session server accumulation and the sticky-routing requirement. Clients connected before the upgrade migrate without reconnecting — an unrecognized session id is ignored rather than rejected.
- Only a genuine missing-credentials failure answers `401` with `WWW-Authenticate`; other errors now answer `500`. The previous catch-all returned `401` for any thrown error, which told OAuth clients their token was invalid when it was fine.
- The `401` hint for hosted bearer tokens no longer suggests running `npx @churnkey/mcp auth login`. That path has no local token store, so the advice was not actionable and pushed connector users into re-authorizing by hand.

Local stdio users were unaffected by all three — that path refreshes its own token and retries on `401`.

## 1.1.0 — 2026-07-15

### Added

- Rebate offers in `update_blueprint_offer`, with fixed or percentage amounts, currency-specific `fixedAmounts`, money-back guarantee windows, and invoice scope. Fixed rebate amounts are validated as non-negative minor units with unique three-letter currency codes.
- Restored blueprint and segment tools dropped during the MCP reslice: `create_blueprint` (default organization flow with `empty`/`BASIC`/`B2B`/`MERGEFIELDS` templates), `create_segment_flow` (segment plus editable draft), `archive_segment`, and `list_segment_attributes` (targetable attributes with value types, valid operands, and fixed-enum values).

### Changed

- `update_segment_filter` accepts the API-required `confirmLiveChange` acknowledgement when editing the audience of a live segment.
- Segment audience operands now match the Data API. String and boolean attributes use `INCLUDES`/`NOT_INCLUDES`; number and date attributes use `GTE`/`LTE`/`BETWEEN`/`NOT_BETWEEN`. Removed `GT`/`LT`, which the API rejects.

## 1.0.0 — 2026-07-02

### Added

- `get_account` tool (no scope required): identity & session-context preflight — the acting workspace (org), authenticated user, coarse entitlements (active subscription, Intelligence access), granted OAuth scopes, and the **effective live/test mode**. Agents are nudged to call it first to confirm which org and mode they're operating in (and to read their scopes before hitting a guaranteed 403). Backed by the new `GET /v1/data/account`.
- Effective-mode visibility: `list_sessions` / `aggregate_sessions` now append the active mode (`Mode: LIVE|TEST`) to their results and carry a mode-sensitivity note in their descriptions — they're the only mode-partitioned surface, so an agent never has to infer live-vs-test from empty data. Configuration, payment-recovery analytics, flow metrics, and DSR are mode-independent and are documented as such.

- Payment recovery dashboard parity (XDEV-2332 follow-up): `update_recovery_email_offers` (one DISCOUNT coupon + one INVOICE_DISCOUNT per email, null removes, CTA text auto-fills/resets and offers mirror to the paired SMS exactly like the dashboard), `update_recovery_sms` (org SMS feature gate, 160-text-char cap, dunning merge-field validation, magic-link warning, shared-schedule propagation to the paired email), `add_recovery_email` / `remove_recovery_email` (steps are email+SMS pairs sharing a guid; add inherits the last step one day later; remove is confirm-gated and keeps ≥1 step), `update_recovery_audience` + `list_recovery_audience_attributes` (rename + filter rules validated against the dunning palette incl. decline type/reason and payment-method category; filter edits blocked during an active A/B test), and `set_recovery_blueprint_enabled` (confirm-gated; saves **and** publishes in one step, matching the dashboard toggle). `update_recovery_email` now enforces the dashboard editor's length limits server-side and propagates `sendOnDay`/`timeToSend` to the paired SMS. Deferred (dashboard-only for now): exclusion lists, one-time `sendOnDate` sends.
- `get_audit_log` tool (scope `account.audit_log.read`, owner/admin ceiling): the attributed workspace audit trail with per-entry summaries, source filtering (agent vs dashboard actions), and before/after diffs — backed by the new `GET /v1/data/audit-log`.
- A/B test suite tools (XDEV-2333; scopes `ab_test.read/.write`): `create_ab_test` clones a segment flow as the editable variant, `start/pause/complete_ab_test` drive the lifecycle, `get_ab_test_metrics` returns per-arm performance + significance (n≥30 rule surfaced), and `pick_ab_test_winner` is confirm-gated, audit-logged with `action: pick_winner`, disables the losing arm, and refuses pre-enrollment-window decisions without `acknowledgeEarlyDecision`. Two-arm/implicit-50-50 documented as a hard limit.
- Payment recovery campaign tools (XDEV-2332): blueprint config CRUD (`list/get_recovery_blueprint`, `clone_recovery_blueprint` as the template-library path, `update_recovery_email` with CTA/merge-tag validation and sender-change deliverability warnings, confirm-gated `publish_recovery_blueprint` that rebuilds pending sends on in-flight sequences), running-instance visibility (`list_recovery_campaigns`, `get_recovery_campaign_messages`, `get_recovery_engagement` open/click rates), and the irreversible `stop_recovery_campaign` interrupt with audit reason. New scopes: `payment_recovery.blueprints.read/.write`, `payment_recovery.campaigns.read/.read_pii`; `.campaigns.write` now covers interrupts.
- DNS setup tools (`get_dns_config`, `set_hosted_subdomain`, `add_custom_domain`, `check_domain_status`, `remove_custom_domain`; scopes `dns.read/.write`): idempotent registration, the exact customer-side DNS records in every response, propagation polling with human-readable next steps, and an explicit "the records live at the customer's DNS provider" boundary in the tool prompts. XDEV-2330.
- Stripe settings tools (`get_stripe_settings` / `update_stripe_settings`, scopes `stripe_settings.read/.write`): every setting ships with an LLM-readable description + recommendation; writes require a confirm literal, explain conflicting combinations (e.g. `pauseEndOfTerm` × `annualPauseExtendTerm`), and audit-log before/after values. XDEV-2336.
- Adaptive offers tools (`get_adaptive_offers` / `update_adaptive_offers`, scopes `cancel_flows.adaptive_offers.read/.write`): strategy presets (conservative/balanced/aggressive), 5–95%-in-5%-steps guardrails, Intelligence gating, learning-period warnings, and a compound-scope rule — attaching an adaptive offer to a flow step via `update_blueprint_offer` requires `cancel_flows.adaptive_offers.write` **and** `cancel_flows.blueprints.write`. XDEV-2335.
- `get_flow_metrics` tool: per-flow performance metrics (total sessions, customers saved, save rate, boosted revenue in USD + per-currency, session outcomes by offer type, Intelligence-gated Feedback AI themes) scoped by segment, published blueprint version, or A/B test, with date-range windowing. Includes a `sampleSizeWarning` for small windows and a one-line `summary` for quoting. Backed by the new `GET /v1/data/flow-metrics` endpoint (`cancel_flows.metrics.read`).
- Session reads over OAuth now write a per-call audit entry (actor, client, scopes used, session count, redaction state) per the XDEV-2338 spec.

- **Per-user OAuth 2.1 authentication** (authorization code + PKCE, S256). New CLI: `npx @churnkey/mcp auth login` opens the browser, walks the Churnkey consent screen (scopes pre-checked within your role ceiling, PII scopes flagged, uncheck anything), and stores tokens in `~/.churnkey/mcp-auth.json` (chmod 600, `CHURNKEY_CONFIG_DIR` to relocate). `auth status` and `auth logout` (logout revokes the server-side grant via RFC 7009) included. `--scopes a,b` narrows the requested scopes.
- Access tokens (~1h) refresh automatically with refresh-token rotation; a 401 mid-session triggers one transparent refresh + retry. Revocation (dashboard "Active MCP sessions", admin disable, `auth logout`) takes effect immediately.
- Every MCP action is now attributable: the API audit log records the acting user, client, and scope for configuration writes made over OAuth.
- `CHURNKEY_MODE=test` (or `x-ck-mode: test` per HTTP request) selects test-mode data over OAuth — with key auth, mode stays encoded in the key prefix.
- Streamable HTTP transport accepts `Authorization: Bearer <ck_oat_…>` OAuth access tokens per request — no app id required; user, org, and scopes resolve from the token.
- Streamable HTTP transport implements MCP-spec OAuth discovery: `GET /.well-known/oauth-protected-resource` (RFC 9728, resource = `CHURNKEY_MCP_PUBLIC_URL`, authorization server = the Churnkey API origin) and a `WWW-Authenticate: Bearer resource_metadata="…"` header on 401s, so OAuth-capable MCP clients can run the sign-in flow themselves against a hosted endpoint.

### Changed (BREAKING)

- **The Data API key is no longer the MCP authentication mechanism.** `CHURNKEY_APP_ID`/`CHURNKEY_API_KEY` continue to work for read-only data tools (with a deprecation warning), but the API rejects configuration writes (blueprint/segment edits, publish, etc.) without an OAuth user session. Data API keys are unaffected for non-MCP server-to-server `/v1/data/*` use.
- A user must have MCP access enabled by a workspace admin (Churnkey → Team) before `auth login` will issue tokens.
- 401 handling distinguishes auth schemes: descriptive server messages (e.g. "this operation requires OAuth") surface verbatim; bare unauthorized bodies map to a sign-in hint for the active scheme.

## 0.3.0 — 2026-05-07

### Added

- `aggregate_payment_recoveries` and `list_payment_recoveries` tools, backed by `/v1/data/warehouse/recovery-aggregation` and `/v1/data/warehouse/recoveries`. Aggregation returns count, invoice/recovered/pending/lost amounts in original currency and USD, with breakdowns by time, card brand, decline reason, outcome, blueprint, currency, and recovered/active state.
- Cancel-flow configuration tools: `list_blueprints`, `get_blueprint`, `update_blueprint_draft`, `update_blueprint_step`, `publish_blueprint`, `list_segments`, and `reorder_segments`. Draft updates are kept separate from confirmed live-impacting publish/reorder actions, sparse step edits avoid full `steps` payloads, and the API writes audit logs for configuration changes.
- Granular cancel-flow mutation tools: `update_blueprint_offer` (offer type + discount/pause/trial/redirect/plan-change config, addressable on a step, survey choice, or structured follow-up option), `edit_survey_structure` (`add_choice`/`remove_choice`/`reorder_choices`/`set_followup`), and `add_blueprint_step` / `remove_blueprint_step` (by canonical `place` / `stepGuid`). `update_blueprint_step` also gained survey behavior (`randomize`, `followupRequired`, `minLength`) and freeform/confirm config. All are draft-only and audit-logged; none require a `confirm` (publish remains the live gate).
- Segment mutation tools: `set_segment_enabled` (toggle a segment's live targeting) and `update_segment_filter` (replace audience rules). Both act on live config, so each requires a `confirm` literal and writes an audit log.

### Changed

- Error messages from the Data API now surface to the agent. The server returns error bodies as plain text; the client previously only read a JSON `message` field and discarded them, so every validation/authorization failure showed as a generic `Churnkey API error <status>`. The client now relays the server's message verbatim and adds clearer fallbacks for 403/404.
- `list_blueprints` now returns every non-deleted segment flow (previously segments without a resolvable blueprint were dropped) and the default org flow always appears, matching the dashboard. Each flow gained a `hasUnpublishedChanges` boolean (draft edited since last publish). Tool/README copy no longer claims `status` exactly mirrors the dashboard badges — it is a documented coarse subset.
- `list_segments` now returns each segment's audience `filter` rules and a 0-based `priority` (replacing the vestigial, never-written `order` field), includes disabled segments, and drops the duplicate `_id` (use `id`).
- `update_blueprint_draft` no longer accepts a full `steps` array on the Data API. Step content is mutated only via `update_blueprint_step`, which validates and clears stale translations. (Top-level draft fields: `name`, `brandImage`, `primaryColor`, `translatedLanguages`.)
- `brandImage` validation now mirrors the server (URL path must end in `.png`/`.jpg`/`.jpeg`/`.gif`/`.webp`, or be hosted on `images.churnkey.co`) instead of accepting any URL.
- `list_sessions` and `aggregate_sessions` now point at the new warehouse-backed routes (`/v1/data/warehouse/sessions` and `/v1/data/warehouse/session-aggregation`). The legacy `/v1/data/sessions` and `/v1/data/session-aggregation` routes are unchanged on the API side and continue to serve real-time Mongo data; the MCP just chooses the warehouse path because lag is acceptable for agent use cases and warehouse queries scale better. Tool descriptions surface the ~3-hour lag.

### Removed (BREAKING)

- `get_api_usage` tool. All remaining tools read from the warehouse; API request logs are not synced there. The `/v1/data/api-usage` REST endpoint is unchanged.

## 0.1.1 — 2026-05-06

### Fixed

- Bin no longer silently exits when invoked via `npx` or installed as a dependency. The 0.1.0 entrypoint relied on `process.argv[1] === fileURLToPath(import.meta.url)` to decide whether to start the server, but `npm`/`pnpm`/`yarn` install the bin as a symlink, so the comparison failed and `main()` never ran. Split into a dedicated `dist/bin.js` entry that always runs.

## 0.1.0 — 2026-05-06

First public release.

### Added

- MCP server (`npx -y @churnkey/mcp`) authenticating with a Churnkey Data API key (`x-ck-app` + `x-ck-api-key`).
- Read-only tools backed by `/v1/data/*`:
  - `list_sessions` — session-level detail with structured filters (enums for `saveType`/`offerType`/`billingInterval`, typed booleans/integers, ID lookups) and a `not` exclusion object for negation.
  - `aggregate_sessions` — counts grouped by one or more breakdown dimensions (time series via `day`/`week`/`month`).
  - `get_api_usage` — API call volume by date range.
- Compliance tools:
  - `dsr_access` — GDPR/CCPA right-to-know.
  - `dsr_delete` — GDPR/CCPA right-to-delete (destructive).
- Programmatic exports (`createServer`, `loadConfig`) for embedding the server in another Node process.
