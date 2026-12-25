# TPR web observability and implementation plan

**Proposed for review · 22 December 2026 · Web reader and its Cloudflare services**

The first thing Iuliu should be able to do is open a reader's report that “Read from here did nothing,” see whether the gesture reached the player, and identify where progress stopped. The second is to find out how often the same thing happened to other readers and whether the next release fixed it.

Build those two investigations end to end before expanding the dashboard. Keep the existing reader, narration and feedback services independent of analytics availability. This document describes a proposed system. No resources, collection permissions or production settings change with this plan.

## 1. Decisions and success criteria

| Decision | Launch design |
|---|---|
| People | Plan around 10 daily readers, exercise 100 and 1,000 with synthetic events. A single failure can matter. |
| Purpose | Improve discovery, reading, listening and recovery. A short successful visit is a good outcome. |
| Instrumentation | Handwritten operations and attributes in HTML, Dart, JavaScript and Workers. Use OpenTelemetry span semantics and W3C context. No automatic collection, SDK patching, click tracking or session replay. |
| Storage | One validated stream per environment through Basin Pipelines to private R2 Iceberg tables managed by Basin Catalog. Basin SQL serves historical and recent queries. |
| Freshness | Aim for 95% of probe events queryable within 10 minutes of receipt over 7 days. Start with 5-minute file rollover. Show measured freshness. |
| Access | Extend the existing narration admin into one TPR Admin. Future agents use the same restricted query service. |
| Coverage | Keep every eligible event under normal conditions. Explicitly mark gaps from consent, transport failures, schema errors or budget protection. |
| Money | Less than US$5 per month of additional Cloudflare observability costs. Existing Workers subscription, audio production and future agent compute are separate. |
| Non-goals | No new database cluster, hot event store, external collector, immediate paging, native app changes or automatic production fixes. No change to the five provider slots or whole-document observation mode. |

All thresholds, durations, roles and consent choices below are proposed defaults. Fix them in versioned configuration after the pilot.

### How the book translates into decisions

References use printed page numbers in *Observability Engineering*, second edition, by Charity Majors, Liz Fong-Jones and George Miranda, with Austin Parker.

| Reading | Decision to implement | Test of usefulness |
|---|---|---|
| Ch. 5–6, pp. 63–112 | One structured event for each meaningful unit of work. Copy decisive results onto the parent. | Group starts by cache state, player and release without joining the entire trace. |
| Ch. 7, pp. 113–134 | Instrument domain operations manually. Propagate identity and use links for asynchronous work. | Many listeners can point at one generation without duplicating its charge. |
| Ch. 8–9, pp. 135–160 | Explore distributions, compare selected events with peers, validate a change in production. | Select a slow band, identify a distinguishing field, inspect a trace, compare the next release. |
| Ch. 10 and 17, pp. 161–172 and 311–326 | Give agents and humans the same definitions and evidence. | An agent can reproduce a saved investigation without seeing private messages. |
| Ch. 11–12, pp. 173–214 | Count good and eligible outcomes. Act when readers are affected and someone can help. | A timeout consumes budget even if the backend returned HTTP 200. |
| Ch. 13–16, pp. 215–310 | Separate the event contract from storage, validate in the pipeline and measure loss. | Replay the same fixtures locally and in Basin. Compare totals and scan cost. |
| Ch. 18–20, pp. 327–390 | Record releases, client milestones and bounded diagnostic history. | Distinguish fast preview, usable Flutter reader and audible playback. |
| Ch. 29 and 31, pp. 507–532 and 557–570 | Buy the storage engine, own TPR semantics, maintain telemetry like production code. | Every field has a question, owner, privacy class and test. Retire unused fields. |

## 2. Architecture and ownership

```text
HTML preview → Flutter web → browser audio / feedback UI
        │ optional batches                   │ normal app calls
        ▼                                    ▼
reader Worker /api/telemetry        audio Worker → CapacityPool → queue consumer
        │                           feedback Worker       │
        │ private service binding           │             │
        └─────────────────────────────┬─────┴─────────────┘
                                      ▼
                           telemetry ingest Worker
                       validate • minimize • budget
                                      │ stream binding
                                      ▼
                         Basin Pipelines → R2 / Iceberg
                                                 ▲
                                      Basin SQL  │
                                                 │
Iuliu → Cloudflare Access → TPR Admin → typed query service ← future agent identity
                                 │
                                 └→ existing live operations and private feedback
```

The synchronous application path ends at the product response. Client batches run separately. Workers use bounded background work after preparing the response. Durable Object transactions and provider leases never wait on telemetry. Reuse existing operational state for immediate answers about generation slots, budget holds and recording readiness.

| Current code | Proposed change |
|---|---|
| `tools/feedback/wrangler.reader.jsonc`, `tools/feedback/worker.mjs` | Add the exact Worker-first path `/api/telemetry` beside `/api/feedback`. Keep assets static. Give ingestion its own limit so analytics cannot exhaust the feedback allowance. |
| `tools/reader_cloud/reading_preview.js`, `lib/main_cloud.dart`, `lib/reader/browser_reader.dart` | Reuse the existing `preview-painted` mark. Transfer one startup context to Flutter. Mark readiness after an actionable frame. |
| `lib/reader/tools.dart`, `voice_menu.dart`, `cloud_audio.dart`, browser player | Keep the existing playback-totals contract and independent switch. Add separately authorized journey events around actual player state transitions. |
| `tools/audio/edge.mjs`, `worker.mjs`, `pool.mjs` | Instrument admission, lookup, work ownership, queue, generation and delivery. Use manual spans in the real deployed entry point and consumer. |
| `tools/audio/cloudflare.config.ts` | Explicitly disable automatic traces and invocation logs for the manual rollout. Verify the effective deployed configuration for each Worker. Keep platform billing and health counters separate. |
| `web/conversation.js`, feedback Worker | Add a reviewable diagnostic reference within the existing attachment menu. Keep content and the reference mapping in private feedback storage. |
| `tools/narration-admin/src/server.ts`, `src/routes/index.tsx`, `wrangler.jsonc` | Extend the existing application, preserve current operations and introduce a read-only analytics API. Keep the deployed Worker name during migration. |

### Sources of truth

- The existing pool ledger owns provider usage, reservations and job state. R2 recording manifests and existing readiness verification own playable coverage. Telemetry explains delays and outcomes. Missing spans cannot trigger generation or change billing.
- Private feedback storage owns messages, media, passage and explicitly shared support context. Basin stores delivery outcome and bounded technical classifications only.
- Valid client observations describe the participating browser's experience. Server events describe service behavior. Display them as separate populations.
- Version-controlled definitions own event names, units, SLO rules and saved investigations. A query result records which definitions produced it.

## 3. Privacy and trustworthy collection

The existing “Share playback statistics” switch promises anonymous timing, buffering and cache totals with history kept locally. Playback statistics and reader diagnostics default on in production web builds. Each honors its own saved preference. Isolated test builds default both off. Keep `/v2/metrics` unchanged at launch. Never use this switch to authorize tracing, return tracking or joining history. Never sum legacy totals and new events together.

| Scope | Proposed collection | Identity boundary |
|---|---|---|
| Service operations | Minimal technical facts from our own services, with a published disclosure. | Random request, generation and deployment identifiers. No stable reader identifier. |
| Country counts | Default on with a separate opt-out when deployed. Count successful opens including reloads. | Aggregate country and five-minute counters only. No diagnostic event or identifier. |
| Reader experience | Separate clearly described switch, on by default with opt-out. Applies to participating web clients only. | Random per-tab session, rotate after 30 minutes idle or 4 hours total. Separate action IDs. No persistent analytics cookie. |
| Returning browsers | Defer until separately reviewed. Optionally compute first visit and last active day locally with explicit permission. | Emit coarse return buckets once per active browser-day. No cross-day identifier sent. |
| Feedback diagnostics | Preserve existing opt-out for existing details. New “Include recent activity” attachment defaults off, previewable and reversible until sent. | A short-lived random support reference in private feedback storage maps to selected traces. No raw trace lookup by readers. |
| Synthetic checks | Artificial fixtures and non-generating probes with server-assigned origin. | Always exclude from product and SLO populations. |

Block raw search strings and hashes, Pāḷi and translated passages, looked-up words, URLs and query parameters, document titles, full user agents, IPs, precise location, message bodies, media, credentials, stack dumps and exception text. Avoid document IDs on session-linked traces, including server spans joined to them. Keep exact edition, document and recording lookups inside the authorized operational tools. An opaque generation ID can still reveal a text through a privileged join. Restrict that join to investigation roles and audit it.

Use an allowlist at each boundary. A generic attributes map cannot bypass it. Only allow finite error codes and approved source locations. Use coarse browser family and major version, layout, language mode, size bucket and release. No fingerprinting. A batch from a browser can be fabricated. Treat this population as evidence with known limits.

**Support example.** Keep up to 30 recent, sanitized transitions or 5 minutes in memory, whichever is smaller, only when authorized. Show the exact proposed contents. If general analytics is off, a reader can start a diagnostic capture explicitly, reproduce the issue and send it privately. Never retroactively upload past activity. Switching off clears the buffer, pending uploads and context. Expire mappings with the diagnostic retention window. Removing a report removes its mapping. State the retention policy before consent.

**What we can learn about return visits.** Initially report successful sessions and aggregate return-bucket counts only if the separate local feature ships. A count of returning browser-days cannot answer “what percentage of people who visited last Tuesday returned within a week?” Defer true cohort tracking until the value and privacy implications justify a different consent model.

## 4. Event and trace contract

Use a small hand-authored API in Dart and TypeScript/JavaScript with explicit start, annotate, link and finish calls. Use OpenTelemetry APIs where supported with zero automatic instrumentation. Otherwise implement the same boundaries and verify export against OpenTelemetry fixtures. The compact wire format below is a TPR format. Map resource, scope, span kind, timestamps, status, links and attributes to OTLP in a tested adapter. Never claim the ingestion route is a generic OTLP endpoint.

### One logical attempt

1. Mint a random interaction ID at user intent, before dispatch. Emit a small start record for SLO journeys. Reuse it across retries. Use a monotonic clock for elapsed time.
2. Assign one trace per bounded action, one span per meaningful operation. A completed operation produces one wide record. Give each emitted record a separate random event ID stable across transport retries. Start and finish share the logical span ID but are distinct records. Only the finish maps to a completed OTel span.
3. Maintain an idempotent terminal transition. Success, failure, explicit cancellation, fallback and timeout compete once. Record late progress as diagnostic evidence without rewriting the decision. A user's subsequent attempt gets a new ID.
4. Pass validated W3C `traceparent` only across first-party requests where permitted. Verify CORS and preflight costs for the audio origin. Never add it to signed URLs, static resources, cache keys or provider requests. Strip arbitrary baggage. Use a new server trace at public trust boundaries and link to validated client context. Never authorize by trace ID.
5. Use short, separate worker traces for enqueue, consumer attempts and retries. Carry internal link context in a versioned queue envelope compatible with old messages. A listener links to a shared job, which can outlive the listener. Do not append listener lists to queued payloads.
6. Summarize important child results on the root when available. Preserve unknowns. Keep server timing authoritative in the server trace. Never subtract timestamps from different machines to infer network latency.

### Physical row v1

| Group | Columns and constraints |
|---|---|
| Envelope | `schema_version`, `event_id`, `name`, `phase` (start, finish, point), `occurred_at_ms`, server `received_at_ms`, UTC `received_day`, environment, producer, origin, release, scope version |
| Correlation | Random `trace_id` (32 lowercase hex digits), `span_id` and optional parent (16 hex), `interaction_id`, optional short session, bounded linked trace/span IDs or job reference. Reject zero IDs. |
| Outcome | `duration_ms`, `outcome`, `error_code`, `retry_count`, `cancel_reason`, `measurement_version`, `sample_rate` fixed at 1 |
| Wide dimensions | Browser family/major, OS family, viewport class, visibility, entry point, language mode, edition family, size bucket, player, requested and delivered voice class, script, version, codec, hit layer, freshness, fallback, queue and decode durations |
| Extensions | Small typed fields registered per producer. Promote frequently filtered values to nullable physical columns. Use a capped validated JSON string for rare fields only after testing extraction. No unregistered keys. |

Proposed canonical projection of one terminal event, with the ingest fields already populated:

```json
{
  "schema_version": 1,
  "event_id": "76439b31ad2c4c97831967c811b96413",
  "trace_id": "29dcf95af8b34c4b8d37ee9174636fc0",
  "span_id": "8ef45b91c374ab01",
  "interaction_id": "bc7474aeb60f4955a054719ec0364378",
  "name": "narration.start",
  "phase": "finish",
  "origin": "reader",
  "producer": "flutter_web",
  "environment": "test",
  "scope_version": "1.0",
  "release": "fixture-a",
  "occurred_at_ms": 1797897601840,
  "received_at_ms": 1797897602000,
  "received_day": "2026-12-22",
  "measurement_version": 1,
  "sample_rate": 1,
  "entry_point": "selection",
  "browser_family": "safari",
  "os_family": "ios",
  "language_mode": "interleaved",
  "requested_voice": "george",
  "delivered_voice": "george",
  "cache_layer": "r2",
  "freshness": "legacy",
  "codec": "opus",
  "fallback": false,
  "duration_ms": 1840,
  "outcome": "success"
}
```

Keep one registry in `tools/observability/contracts/`. Every field gets its type, allowed values or bounds, owner, rationale, examples, origin, privacy class, query permissions and expiry. Generate Dart and TS validators from it. Require additive nullable changes within a version. For breaking changes, read both versions before switching producers, then retire old readers after retention. Keep measurement changes independent of schema changes.

## 5. Manual instrumentation map

Start with a question. Instrument the smallest operation that can answer it, including the failure path. A row is useful if it changes what the maintainer would investigate next.

| Journey and event | Start → finish | Useful dimensions and failure distinctions |
|---|---|---|
| `reader.start` | Navigation time origin → first frame with usable controls and intended route resolved | Cold/warm proxy, deep link class, device class, preview availability, asset or boot failure. Use marks before Flutter. |
| `preview.paint` | Preview requested → preview visible | Supported route, cache indicator, latency. Never count preview as interactivity. |
| `library.navigate`, `document.open` | Tap or deep link → intended list or passage visible and usable | Entry route, basket, size bucket, script, language, resolution, asset cache, render duration. |
| `search.execute`, `search.open_result` | Submitted search → results rendered or error. Separate result → open. | Advanced vs simple, scope, result count bucket, rank bucket, reformulation count. Zero results can be correct. No keystrokes. |
| `dictionary.lookup` | Explicit lookup → entry, no match or failure | Script, match strategy, local readiness. No words. |
| `selection.action` | Intent → menu action dispatched or failure | Touch vs mouse, Pāḷi/English/mixed, single vs range, copy/share/play. Record clipboard rejection and share cancellation separately. |
| `narration.start` | Play or Read from here → first observed media advancement | Entry point, requested and delivered voice, cache, local/legacy/current, streaming, codec, script, fallback, visibility. |
| `narration.window` | Up to 60 seconds of intended listening → summary on interval, pause, stop, end or hide | Intended ms, stalled ms, interruption count, position delta, mode. Distinguish background, seek, page freeze, deliberate pause and OS interruption. |
| `audio.resolve`, `audio.admit`, `audio.deliver` | First-party request → response decision | Current vs legacy vs cold, ready vs partial, capacity bucket, queue decision, range response, first byte if actually measured. No per-byte events. |
| `generation.attempt`, `audio.encode`, `audio.publish` | Claim → release, encode → artifact, publication → verification | Logical job and attempt ID, recipe, script, provider status class, queue wait, retry, codec, validation and charge state. |
| `document.completion` | State transitions only | Observe, queued, blocked, partial, verified, outdated. Use existing domain states. Keep projected demand separate from actual work. |
| `feedback.send` | Send intent → acknowledged delivery | Media kind and size bucket, retry, confirmed, rejected, unknown. Never copy the private message ID into public telemetry. |
| `release.published`, `telemetry.probe` | Trusted deployment or clock tick → point | Service, immutable build, environment, rollback target, probe time and contract version. Persist deployment annotations independently in release metadata. |

**Safari playback pilot.** Record the menu action before invoking the player. Carry its ID to the player and resolve path. Do not await telemetry before the user-gesture-dependent play call. Use the existing player position signal to observe at least 100 ms of forward progress after play, excluding seek jumps. A resolved play promise, HTTP response and first byte are intermediate evidence. Position advancement is a proxy for playback, never proof of audible sound. Device speech without a comparable signal gets its own start indicator. If background suspension prevents measurement, mark it unknown.

**Example trace.** A tap at 0 ms dispatches at 12 ms. Server resolution selects legacy Opus. First client bytes arrive at 590 ms, decoding completes at 860 ms, and media advances at 1,840 ms. The new generation job, if allowed separately, is linked. Its later completion does not add to the reader's startup latency. A device fallback is visible as recovery and still fails the requested-voice indicator.

## 6. Delivery, storage and lifecycle

### Transport

- Keep one bounded client buffer shared across bootstrap and Flutter. Start with 20 records, 24 KiB or 15 seconds per flush, whichever comes first. Maximum record 4 KiB. Cap pending memory at 64 records or 96 KiB. Never write a telemetry backlog to browser storage.
- Flush important SLO starts promptly after dispatch to limit survivorship bias. Batch the rest and attempt a small keepalive flush on page hide. On offline or overload, discard optional detail first, keep drop counters and abandon stale batches after two retries with jitter. Do not promise delivery on a killed tab.
- Same-origin POST JSON only. Check path, content type, size before parsing, actual streamed length, batch length, origin when present, clock skew, ID format and per-field bounds. Reject inappropriate producer names. Issue a separate rate limit. Restrict server submissions to service bindings. No public Basin stream URL. Keep the producer and environment authoritative at the Worker.
- Respond with 202 only after the binding accepts a valid batch. Return client errors for invalid batches, 429 for rate limits and a retriable error on transient refusal. Retries reuse IDs. Cloudflare can accept invalid structured events then drop them, so validate first, inspect pipeline error counters and send canaries through the actual route.
- Treat delivery as lossy and duplicate-prone. Deduplicate on environment, trusted origin, producer and event ID before measuring. Resolve one attempt from the earliest valid start and first valid terminal per producer, interaction and operation. Report orphan finishes, conflicts and rejected schema versions separately. Never deduplicate provider work by listener ID.

### Tables and deletion

Use physically separate development, staging and production destinations. Give SQL read credentials access only to the telemetry catalog. Use a single nullable wide schema for the pilot, compressed columnar storage and server receipt time for bounded reads. Filter by UTC receipt day before aggregation. Verify actual file pruning with scan measurements. Avoid per-session, per-document and per-release partitions.

**Raw retention** keeps the query window at 30 days. The proposed annual policy caps detailed event storage at 365 days, including the launch week. Roll writes to a new table each UTC week, using a tested stream/sink rollover procedure. Seal prior tables after draining pending writes. The query service selects the overlapping tables, uses a bounded union and filters at row level. Queue cleanup on Sunday at 01:30 UTC, 363 days after the Monday start. Verify that the newest receipt is at least 356 days old and finish by day 365. Restrict maintenance authority to the isolated retention job. Confirm no stale writers and verify object removal. Allow next-week staging headroom within account sink limits. If late writes prevent the deadline, stop ingest into that destination and alert.

Basin SQL is read-only. Snapshot expiration alone leaves current rows intact. Prove a Cloudflare-hosted, catalog-aware rollover and purge against disposable tables, including failure recovery, before accepting reader events. Never apply a blind R2 lifecycle rule to live Iceberg files. If this cannot be made reliable, keep real-user collection disabled and revise storage design. Support traces are short-lived even when a report remains open. Start without a permanent telemetry archive.

**Trend data.** After the pilot, preserve up to 12 months of the minimum necessary non-identifying daily counts as replaceable private R2 summaries. A scheduled Worker recomputes recent days from deduplicated rows. Key by date, release family, outcome and definition version. No unique IDs or rare cross-dimensional slices. Sum good and eligible counts, never percentages. Keep histograms with identical boundaries for approximate trends. Never average daily percentiles. Retain detailed historical investigations only as sanitized notes.

### Freshness and pipeline health

Send one tiny trusted probe every 10 minutes. Check recent probes on the next scheduled run, separately from natural traffic. Compare trusted sent/accepted totals against visible unique IDs and pipeline rejection counters. Record last receipt, last visible probe, oldest outstanding probe and last successful query. Use an independent small private R2 status object for the last check, available during SQL failure. A stale status object is itself a failure. A backend probe does not prove the browser is working. Use the existing headless reader tests against staging on release and periodically against public, non-generating routes.

Show **data through**, **last checked**, coverage and incomplete intervals on every report. Mark stale after two missed probes. Suspend reliability alerts during telemetry outages and surface a separate data-quality warning. Never declare an outage from a quiet day.

## 7. Reliability and product questions

### Counting rules

- Assign the attempt to its accepted start time in UTC. Use the client monotonic duration to evaluate speed. Buffer a 15-minute finalization delay after the operation deadline, and rescan the last 48 hours for late evidence. Do not label recent, unfinalized attempts failures. Include a look-ahead across midnight and table boundaries.
- An eligible attempt has a unique accepted start, the correct origin and explicit intent. Exclude synthetic probes, retries, prefetch, automatic resume and confirmed cancellation before the objective deadline. A deliberate stop after the deadline does not erase a miss. Show abandonment separately.
- Keep four visible values for mature attempts — good G, observed bad B, unresolved U and excluded X. Eligible N = G + B + U. Show the conservative fraction G/N, observed G/(G+B), coverage (G+B)/N and all counts. A missing terminal is unknown and consumes provisional headroom in the conservative view. Never present it as confirmed reader failure. No denominator means no data. Show orphan finishes separately.
- During known loss or stale periods, show incomplete coverage and suspend pass/fail judgments. Starts lost before receipt remain invisible. Cross-check with independent smoke tests and aggregate server demand, without assuming one server request per client action.
- Use a rolling 28-day window and version the definition. The overall indicator covers all eligible attempts. Report cached, legacy, cold, queued, mobile and release breakdowns as diagnostic slices. Never filter out failures before grouping. Keep an explicit unknown cache bucket.

### Initial hypotheses for shadow measurement

| Indicator | Eligible population | Good outcome | Trial target |
|---|---|---|---:|
| Reader usable | Consenting navigations with bootstrap start | Intended surface interactive within 5 s | 95% |
| Document opens | Explicit opens | Intended passage visible within 2 s | 99% |
| Search works | Submitted searches | Results or honest empty state within 2 s | 99% |
| Requested narration starts | All measured explicit George attempts | Requested playback advances within 15 s with no fallback | 95% |
| Cached start | Same attempts known to have an available playable recording at resolution | Requested playback advances within 2 s | 99% |
| Listening continuity | Measurable intended listening time, excluding deliberate pauses/seeks | Sum of intended ms minus unexpected stalled ms, divided by intended ms | 99% |
| Feedback delivered | Logical Send actions | Confirmed within 30 s, including idempotent retries | 99% |

For continuity, sum durations rather than counting windows. Show unmeasured background time separately. Do not infer that uninterrupted playback guarantees correct pronunciation or good bilingual cuts. Track quality reports alongside the existing listening review.

**Worked example.** From 26 recorded starts, two are known early cancellations. Of the remaining 24, 22 succeed, one falls back and one has no end. Observed success is 22/23 (95.7%), coverage is 23/24 (95.8%) and the conservative fraction is 22/24 (91.7%). At 95% the allowed bad count is 1.2. There is one confirmed miss and one unresolved, so inspect the two traces. If the late terminal confirms timely playback, the conservative figure becomes 23/24.

### Action and alert policy

For target T, allowed misses = N × (1 − T). Confirmed consumption = B / allowed misses. Burn rate = (B / N) / (1 − T) over the selected window. Also show the upper bound using B + U. Calculate from actual attempts. Low overnight traffic should not be extrapolated as if every hour carries equal volume.

1. First 28 days are observational. Review each confirmed failure, missing result and consent coverage weekly. No automated page. Record reader harm and a possible next action.
2. At low volume show counts and examples first. Flag a new error family or three independent failures of one journey in 24 hours for review. Never count repeated retries as independent.
3. Only after calibration, propose paired windows of 1 h and 6 h at 6× burn, plus 6 h and 24 h at 3×. Require both windows, at least 50 mature attempts in the shorter window, at least three confirmed misses, healthy probes and at least 98% coverage. Skip rules that cannot trigger for the chosen target. Deduplicate by journey, failure family and release. Begin with dashboard notices.
4. For each notice show affected counts, evidence, exclusions and a runbook. If a release is implicated, compare equivalent cohorts before changing it. No automatic rollback. Reassess thresholds after each material playback or startup change.

### Product measures alongside SLOs

| Question | Measure | Guardrail |
|---|---|---|
| Can readers find a text? | Submitted search → open within 2 min, zero-result and reformulation rates | Separate browsing, direct lookup and advanced search. A result can answer the question without an open. |
| Does the mobile redesign help? | Successful opens after library navigation, steps to open, backtracks | Compare similar device mix and entry points, show sample size. |
| Can readers listen reliably? | Requested-voice success, fallback, interrupted minutes, resumes | Separate device limitations, cold and legacy recordings. |
| Do readers return? | Optional locally computed return buckets and voluntary feedback | Label browser-days and participating coverage. No tracking across devices. |
| Did we fix it? | Before and after release by opportunity count, error family and affected platform | Show simultaneous changes. Correlation alone cannot establish cause. |

## 8. One TPR Admin

Keep the current Solid/TanStack application and its operations working. Introduce the new sections behind flags. Use one time picker, environment and release filter. Every chart must answer a question and offer the next investigative step.

```text
Overview       Reader outcomes • coverage • recent regressions • costs
Experience     Discovery • reading • listening • return evidence
Investigate    SLOs • Explore • trace detail • releases • data health
Narration      Queue • capacity • coverage • review • upgrades • costs
Feedback       Inbox • private report • authorized diagnostic reference
Administration Definitions • access audit • usage budgets • agent activity
```

**Primary workflow.** Open a report, follow its permitted reference, inspect a timeline and then open a comparison with other attempts on that release. Switch from the single interaction to a population by removing all identifying filters. Keep the time window and journey. Save a reproducible query with its definition version. After deployment compare the original failures with the new release.

### Explore and comparison behavior

1. Select a journey, interval and outcome. Default to 24 hours and counts. Present a latency histogram or time heatmap with explicit buckets in milliseconds, plus separate bars for timeout, fallback and unknown. Low volume defaults to a table of examples.
2. Select a time and latency region. Baseline is the remaining eligible population under the same filters. Show exact denominators. To investigate a release, offer the previous release over a comparable period and flag any changed definitions.
3. Compare registered categorical dimensions in small batches. For each value show selected count, baseline count, both shares and percentage-point difference. Rank by absolute share difference after requiring at least five events in each population and three occurrences overall. With fewer observations show counts, label sparse evidence and skip ranking. Treat missing as a value. Exclude identifiers, timestamps, the selection predicate and its direct derivatives. Offer sensitive breakdowns only to authorized roles.
4. Investigate an example through a waterfall grouped by producer using durations and parent links. Mark detached jobs, retries, missing spans and uncertain clock alignment. Do not infer causality from an enriched attribute.
5. Provide a saved investigation link storing a query ID, version and permitted filters. No credentials or support identifiers in URLs. Recheck permissions on open. Stop before the scan allowance is exhausted, show partial coverage and offer a smaller window.

### Query interface

Implement a narrow typed API in the admin Worker. Use a separate server-only token scoped to the telemetry bucket and tables. Restrict SQL generation to registered names and operator/type combinations. Encode values with a tested literal encoder if the endpoint lacks parameters. Reject arbitrary SQL fragments, table names, nested expressions, unbounded arrays and unexpected object keys.

```json
{
  "version": 1,
  "journey": "narration.start",
  "window": "24h",
  "measure": "attempt_counts",
  "group_by": ["browser_family", "freshness"],
  "filters": [{"field": "entry_point", "op": "eq", "value": "selection"}],
  "definition": "voice_start_v1"
}
```

| Proposed API | Allowed purpose |
|---|---|
| GET /api/analytics/schema | Field definitions, units, allowable comparisons, sample queries and SLO versions for the caller |
| POST /api/analytics/query | Bounded chart, histogram or population summary |
| POST /api/analytics/compare | Selected vs remaining groups with contributing counts and exclusions |
| POST /api/analytics/trace | Privileged, time-bounded lookup with linked work and redacted evidence |
| GET /api/analytics/health | Probe freshness, rejected and dropped records, scan consumption, estimated cost and switches |

Every response includes time range, definition version, freshness, eligibility, missing outcomes, suppressed values, query ID and scan estimate or measured bytes where available. Cache only aggregate results keyed by normalized query, role, environment and version for five minutes. Use private no-store responses for the browser. Never cache support timelines. Use small static filter windows for summary charts. Limit ad hoc queries to two groupings, 12 filters and 200 returned groups initially. A result limit does not cap bytes scanned.

### Access boundary

Proposed hostname is `admin.tipitakapalireader.org`. Put the entire admin behind Cloudflare Access before exposing traces. Validate the Access token issuer, signature, audience and expiry in the Worker, deny unrecognized identities and block alternate public endpoints. Replace shared-password-only access through a staged cutover with an independently tested operator recovery procedure. Preserve existing write protections and require authorization on every route, including releases and review.

- **Operator** can use explicitly granted narration controls. **Support** can read reports and follow authorized trace mappings. **Analyst** can see redacted aggregates. Do not infer one permission from another.
- **Future agents** get separate revocable service identities, read-only registered queries, small scan quotas and audited access. Suppress groups below five for agents and deny raw event export, arbitrary filters on IDs and messages by default. Avoid subtraction attacks through predefined coarse cohorts. Store evidence query IDs, coverage and uncertainty with each finding. No automatic replies, spending or deployment.
- Record access decisions and administrative changes in a separate restricted audit channel with short retention. Never send dashboard queries back through normal reader telemetry. Never let analytics errors disable narration controls.

## 9. Cost model and controls

Planning figures in USD, based on [Basin pricing](https://developers.cloudflare.com/basin/platform/pricing/) and [SQL billing](https://developers.cloudflare.com/basin-sql/platform/pricing/). Recheck at implementation and monthly. Shared allowances may already be consumed by other projects.

| Assumption | 10 DAU | 100 DAU | 1,000 DAU |
|---|---:|---:|---:|
| 100 events per active reader-day, 30 days | 30,000 | 300,000 | 3,000,000 |
| 2,000 bytes per row before compression | 0.06 GB | 0.6 GB | 6 GB |
| Example 5× compression, 30 days of data | 0.012 GB | 0.12 GB | 1.2 GB |

The event count includes both sides of an operation. Measure actual fan-out, probes, retries, idle time, long listening sessions and small-file overhead in the pilot. A 10-minute probe adds 4,320 events and at least 4,320 check queries per 30 days if uncached.

- Stream ingress is free. Published monthly allowances include 50 GB of transforms and 50 GB of sink delivery. Marginal charges are $0.04/GB transformed and $0.06/GB delivered to Iceberg. Measure each billing dimension separately.
- SQL costs $0.0025/GB of compressed data scanned, with 10 GB included and a 10 MB minimum per query. For 4,320 minimum-size checks, 43.2 GB costs about $0.11 ignoring the allowance. Another 500 investigations scanning 0.2 GB apiece cost $0.25. These are examples, not a bill prediction.
- Also track Workers requests and CPU, R2 storage and operations, catalog calls, compaction data and objects, and scheduled maintenance. Catalog operations above the allowance cost $9 per million. Measure actual totals including other account activity before enabling polling. Separate analytics expenses from ElevenLabs credits.
- Allocate $1.50 to scans (600 GB at the marginal rate), $1 to ingestion and transforms, $1.50 to storage, catalog, Workers and maintenance, leaving $1 unallocated. This is an operating target. A provider invoice can exceed a local estimate.

**Enforcement.** Start with one scheduled run per 10 minutes and manual dashboard refresh. Use an atomic per-period reservation for scans in a small private R2 object with conditional writes and bounded retries. Reserve at least the billing minimum and a conservative upper estimate of all files in scope per query pass. Estimate multiple comparisons separately. When estimates are unavailable, allow only bounded maintenance queries within a separate reserve. Reject optional queries if reservation fails. Compare reservations to provider usage and revise the model. Never trust an agent-provided scan estimate.

Start with a proposed 100 MB/day accepted event allowance across producers. Allocate small, expiring quotas to ingress instances against the same private budget namespace rather than writing a counter per event. Count reserved but unused bytes conservatively. Keep probe and terminal capacity separate. Apply edge limits before the Worker where available. Neither input limits nor per-request controls constitute an account-level spending cap.

| Projected monthly increment | Action |
|---|---|
| $2.50 | Review top scans, file count, ingestion growth and unused fields. |
| $3.50 | Pause scheduled agent exploration and expensive comparisons. Shorten default time ranges. |
| $4.00 | Stop discretionary queries, restrict ingestion to critical outcomes and probes. Mark partial data. |
| $4.50 or anomalous growth | Disable new telemetry ingestion and recurring analytics reads. Retain deletion and status duties. Investigate before manual re-enable. |

Maintain independent server-side switches for collection, probes, query access, agent access and each producer. Cached readers must respect an ingest shutdown. Never block reading, messaging or listening. Require a human to expand the budget.

## 10. Implementation sequence

Each phase is a separately reviewable change. Keep gates off by default, use synthetic data first, then a private consenting pilot. No production resources or paid audio requests are required to begin.

### Phase 0 · Prove the storage path and its economics

- [ ] Capture baseline startup bytes and times with `tools/reader_cloud/first_load.cjs` and `reader_ready.cjs`. Map production entry points, existing configuration, platform logs, credentials and account allowances.
- [ ] Create deterministic fixtures under `tools/observability/fixtures/`. Generate sparse 10-reader and busy 1,000-reader populations, known Safari outliers, shared work, duplicate retries and malformed rows. Use fake IDs, no real passages or user data.
- [ ] Run a local reference calculation for the worked SLO example and cohort comparison. With a separately provisioned staging budget, ingest a small fixture, measure visibility, null typing, SQL behavior, object growth, query latency and actual scanned bytes. Scale only when budget permits.
- [ ] Demonstrate two weekly tables, overlapping queries, rollover, late events, compaction, purge and cleanup after a failed rotation. Test both dashboard token isolation and maintenance permissions.

**Exit** — A short benchmark records expected vs observed counts, p50/p95 visibility and query times, worst scan, monthly projection and verified deletion. No real-user deployment if any boundary fails. Destroy staging data after the test.

### Phase 1 · Event contracts and safe ingestion

- [ ] Create `tools/observability/{contracts,ingest,queries,fixtures}/` and `lib/observability/`. Define consent categories, typed operations, OTLP mapping and version fixtures. Provide no-op implementations when disabled.
- [ ] Implement explicit begin, finish, link, failure and point methods. Verify parity between HTML, Dart, JS and Workers. Add an idempotent terminal guard, context cleanup and bounded queues.
- [ ] Add the reader route, internal bindings, isolated limits, budget controls, stream validation, health probe and status object. Configure manual-only collection and test effective Worker settings without losing existing operational counts.
- [ ] Implement query authorization, role-aware aggregate caching, scan reservations, health and cohort endpoints. Do not expose anonymous ingress as an internal producer.

**Exit** — Invalid, oversized and sensitive fixtures never reach the sink. Simulated outage, offline, stale credentials and throttling leave product interactions functional. With collection off there are no telemetry requests. The initial opt-out build adds no blocking network work.

### Phase 2 · First investigation from selection to playback

- [ ] Instrument `Read from here` and normal Play, browser position, resolver, admission, queue, provider stub, publication, delivery and feedback confirmation. Add explicit support review and sharing.
- [ ] In the existing admin, deliver a minimal health view, role-gated trace page and outcome query. Preserve release, capacity, review and library panels.
- [ ] Exercise iOS Safari on a real device, Android Chrome and desktop. Include cold and warm starts, Kannada and legacy recordings, language modes, seek, cancellation, fallback, tab hide, lock and resume.
- [ ] Use a provider stub that rejects real outbound generation, fixture recordings and test-only bindings. Simulate 100 listeners on one shared job. Compare with the existing ledger.

**Exit** — A maintainer can distinguish an unhandled menu action, failed playback permission, admission wait, decode failure and healthy start without reading the submitted passage. The shared-job fixture yields 100 reader outcomes and one simulated provider charge. Real provider calls equal zero.

### Phase 3 · Unified admin and shadow SLOs

- [ ] Finish Access cutover and test denial on the old hostname, direct Worker path, expired credentials and every write route. Run existing admin tests before and after.
- [ ] Build overview, Explore, selectable heatmap, population comparison, linked traces, release annotations, data health and cost views. Add a keyboard-accessible table for every visualization.
- [ ] Implement attempt reconciliation, provisional windows, versioned good-event definitions and daily summaries. Verify late arrivals, denominator changes, histogram boundaries and no-data states.
- [ ] Run shadow measurement for 28 days after pilot approval. Review misses with Iuliu and Bhante. Publish the thresholds that actually reflect reader harm.

**Exit** — A saved investigation reproduces the same result for a permitted colleague. A known regression surfaces in fixtures. A quiet or broken telemetry pipeline cannot produce a green SLO. No automated paging.

### Phase 4 · Reader experience and release validation

- [ ] Expand one domain per change in this order — bootstrap and document open, library and search, dictionary and selection, listening continuity, feedback delivery.
- [ ] Add release comparisons to the existing mobile library, tabs, search, preview and selection test workflows. Use disposable storage and fixture users. Verify physical iOS separately from emulation.
- [ ] Add a minimal explanation of opt-out, local activity and report diagnostics. Validate revocation while a batch is pending. Revisit return measurement only if there is a concrete research question.
- [ ] Compare cold and warm runs with instrumentation on and off on the same build and network profile. Start with 20 runs per profile. Investigate median ready-time regression above 2%, p95 above 5%, any additional blocking fetch or dropped user activation. Repeat noisy results before deciding.

**Exit** — Each dashboard measure has a named decision and a tested implementation. Remove events without an owner. Publish the coverage limitations beside the affected metrics.

### Phase 5 · Future agents and migration readiness

- [ ] Expose the schema and saved investigations through scoped read-only service credentials. Run one daily synthetic analysis with quotas and a reproducibility record before scheduling real queries.
- [ ] Require agents to state a question, time window, numerator, denominator, missing data, contrary evidence and a follow-up test. No feedback access by default.
- [ ] Test a fresh environment from configuration, export the event contract and run the same fixture queries against a local reference. Keep account IDs, credentials and endpoints out of contracts.
- [ ] Reopen the ClickHouse decision only if measured query delays repeatedly interrupt investigations, scans exceed budget after optimization or freshness needs change. A migration must preserve IDs, eligibility, deletion and permissions.

**Exit** — An agent can reproduce one permitted finding under quota. Revocation works without touching the reader. No Fly, Hetzner or ClickHouse dependency is introduced at launch.

## 11. Release and rollback checklist

| Scenario | Required evidence |
|---|---|
| Interruption or repeated tap | One terminal per intent. New deliberate attempt gets a fresh ID. |
| Midnight rollover and delayed retries | Stable UTC assignment, no double counting, bounded correction. |
| Invalid UTF-8, hostile JSON, forged trace context | No raw payload in logs, no privilege escalation, normal feedback still deliverable. |
| Pipeline accepts invalid rows or stalls | Probe and rejection discrepancy visible, no claim of complete coverage. |
| Query budget exhaustion | New discretionary reads denied, maintenance still runs, status visible. |
| Consent withdrawn | No further uploads or queued activity, existing playback preference preserved. |
| Deletion deadline | Expired rows absent from active queries, catalog history and retained objects within declared bounds. |
| Operational rollback | Disable new telemetry at ingress, disable clients by flag, revert admin route independently. Existing playback, feedback, ledger and releases still work. |

Roll out locally, then staging, then a private opt-in cohort, then general availability with an opt-out. Do not change existing users' choices. For suspected data leakage stop collection and queries, revoke affected credentials, isolate affected tables, assess and remove exposed records through the tested procedure and verify recovery before resuming. For over-budget scans suspend exploration before sacrificing core outcomes. A telemetry rollback must never switch narration generation modes.

**First implementation milestone** — demonstrate the full selection → playback → support investigation with deterministic local fixtures and the smallest disposable Basin test. Do not start by building the entire dashboard.

## Technical references

- [OpenTelemetry traces and span links](https://opentelemetry.io/docs/concepts/signals/traces/) and [W3C Trace Context](https://www.w3.org/TR/trace-context/) define the interoperability boundary.
- [Workers tracing](https://developers.cloudflare.com/workers/observability/traces/) and [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) describe automatic collection settings.
- [Basin overview](https://developers.cloudflare.com/basin/), [stream validation](https://developers.cloudflare.com/basin-pipelines/streams/writing-to-streams/), [limits](https://developers.cloudflare.com/basin-pipelines/platform/limits/) and [Iceberg sink rollover](https://developers.cloudflare.com/basin-pipelines/sinks/available-sinks/r2-data-catalog/) cover ingestion.
- [Basin SQL API](https://developers.cloudflare.com/basin-sql/query-data/), [query limitations](https://developers.cloudflare.com/basin-sql/reference/limitations-best-practices/), [table maintenance](https://developers.cloudflare.com/basin-catalog/table-maintenance/) and [deletion semantics](https://developers.cloudflare.com/basin-catalog/deleting-data/) govern analysis and retention.
- Project context includes [first-load measurements](web-first-load-results.md), [narration completion](narration-document-completion.md) and the [web launch checklist](web-launch-checklist.md).
