# TPR sharing and narrated clips

**Implementation plan · 24 December 2026 · Proposed for review**

Companion [system design and research](./tpr-sharing-system-design.pdf) · Reader, narration, publishing, data and admin

## The first milestone

Select a short passage in the web reader. Tap **Share** to send the existing quote immediately, or tap **Clip** to review a recorded passage and create a public link. In a clean browser, open the link, play it, read the exact passage in context and share it again. Verify the corresponding aggregate counts in TPR Admin. Revoke the pilot clip and verify the page and every media route.

**Release boundary.** Start with reviewed source units and existing approved recordings. An image can accompany a link. Defer automatic creation of new speech, public uploads, a video library, changes to signed app associations and automatic MP4 rendering. None of those is necessary for this milestone.

| Decision | Proposed behaviour |
|---|---|
| Share | One deliberate tap opens the OS share sheet with text, citation and one URL. Offline, use a locally constructible reader link. |
| Clip | A separate labelled action opens a private preview. Clip this line in the expanded player opens the same editor. |
| Publication | Create public records only on an explicit action. Never publish notes, the creator’s identity or an arbitrary user-supplied transcript. |
| Short host | Keep `https://palireader.org` for outgoing sharing. Keep the existing single redirect to `https://tipitakapalireader.org`. API writes use the final origin directly. |
| Address stability | `/read/…` follows the current reader. Proposed `/q/{id}` freezes a quote. Proposed `/c/{id}` publishes one presentation of a quote. Several clips may reference the same quote. |
| Operating model | No synthesis when creating, fetching or replaying a pilot clip. No permanent full-document generation. No dependence on analytics for sharing. |

## Delivery order and ownership

The roles below describe responsibilities. No people have been assigned. Stages 1 and 2 can start together once stage 0 fixtures exist. Stage 4 spans the entire pilot, beginning with the baseline. Ship collection contract changes before emitting new events.

| Stage | Lead | Depends on | Reviewable output |
|---|---|---|---|
| 0 | Editorial + QA | Existing reader | Cleared fixtures and a reference capture of the current journey |
| 1 | Reader + telemetry | 0 | One-tap sharing works with full selections and measurable marked arrivals |
| 2 | Publishing | 0 | Durable quote and clip records, independent static pages, revocation |
| 3 | Audio + reader | 2 and verified recording | Private editor and a playable hosted link |
| 4 | Data + admin | Baseline alongside 1, clip events alongside 3 | Sharing & Clips in Browser growth, synthetic and staging proof |
| 5 | Design + release | 1–4 | Physical-device checks, controlled pilot and rollback rehearsal |
| 6 | Media + native | Measured demand | Independent decisions about image variants, video, new speech and app linking |

## Stage 0 · Reproduce and bound the pilot

- [ ] Record the current source revision, dirty-tree state, registry version, tested browser versions and the deployed reader release. Keep the review isolated from unrelated work.
- [ ] Use MN 10 at `p281-1` for a single range, a second MN 10 selection to expose cache collisions, DHP 290 for paired verse, SN 1.1 for a multi-range quote and Daily Chanting for an independent collection. These are candidates. Check rights and coverage before publishing any of them.
- [ ] Preserve existing punctuation and source numbers. Keep the Pāḷi and its translations together. Separate each spoken pair with one blank line and put the citation and URL below the quote. Verify private notes are excluded.
- [ ] Record the difference between a full `/read` selection and the legacy `?read=…&via=share` fallback. Check the redirect, initial HTML, Open Graph fields, final highlight and Flutter handoff. Capture one fixture with a missing translation, one with changed wording and one with a repeated phrase.
- [ ] Build a **use-specific permission record**. Track source pack and revision, edition, contributors, exact credit, language, AI disclosure, clip review, generation date and plan, voice/model, recording digest, font and artwork rights. Separately approve text, hosted audio, card, download and redistribution. Keep evidence private and public credits readable.
- [ ] Have a reviewer check the preceding and following lines, speaker, missing negatives, heading boundaries, pronunciation, attribution and root text versus commentary. Flag mixed-script regression examples in Japanese SN 1.1 and Bengali SN 56.11.
- [ ] Confirm font and provider terms. The source notes on PDF pages 15 and 25 identify the unresolved checks. Exclude unverified system voices and any recording with unclear publication scope. Fall back to existing source links.

**Exit test** — A reviewed fixture has at least one allowed Pāḷi or English spoken pair, explicit credits and an approved hosted use. If that is unavailable, proceed with an internal fixture and the ordinary quote improvements only. No media enters public storage on an assumption.

## Stage 1 · Preserve fast sharing and repair coverage

**Existing surfaces** — `lib/reader/passage_selection.dart`, `tools.dart`, `study_view.dart`, `tools/reader_cloud/share_selection.cjs`, `reading_preview.js`, `reading_page.cjs`, `reading_address.cjs`, `routes.cjs` and `tools/observability/reader.js`.

- [ ] Centralize outbound link decoration for direct quote shares and deliberate link copies in the HTML and Dart paths. Keep `readerShareHost` and the current quote payload. Reuse an already published exact short quote if available. Never await a publishing request inside the immediate Share tap.
- [ ] Add a single fixed `via=share` at handoff. Preserve query parameters, percent encoding and fragment. For a large selection keep existing URL and 32-span limits. Measure the expanded canonical form against 4,096 characters. Drop attribution first. When a range cannot be represented, clearly label the less precise passage link.
- [ ] Preserve only allowed marker values through legacy resolution. `tools/reader_cloud/legacy_links_test.cjs` currently expects removal. Replace that expectation with an allowlist test, a duplicate-marker test and a no-marker control. Unknown inputs must never alter the destination.
- [ ] Classify an arrival before recording any preview or workspace URL. Remove the marker with history replacement. Leave `from`, `sel`, `mark`, `src`, script, translations and the fragment untouched. Never put the marker in canonical, Open Graph or saved links. The same document must emit at most one landing across HTML and Flutter.
- [ ] Keep Share, Clip, Copy quote and Highlight available when space permits. Move secondary items to More at narrow widths. Preserve desktop Copy link and keyboard focus. No permanent paragraph icon, instructional banner or extra modal for ordinary Share.
- [ ] Match observability on HTML and Flutter paths. Distinguish explicit clipboard writes, OS handoff, cancellation or no target, failure, timeout and fallback. Never automatically copy after an intentional cancellation. Offer Copy when sharing is unsupported.
- [ ] Update old URL assertions in `quote_flow_test.cjs`, `selection_check.cjs`, `study_view_test.cjs`, `preview_selection_check.cjs` and `quote_replacement_test.cjs` where the browser now removes a marker. Assert outgoing and final URLs independently.

**Exit test** — Opening a copied bilingual quote from both HTML and Flutter preserves each selected word in a clean browser. A reporting-enabled marked journey yields one landing across takeover. Reporting off yields none. Unsupported share APIs retain a useful copy path.

## Stage 2 · Build durable public addresses

**Proposed components** — A small publishing service behind explicit routes on the canonical origin, a D1 registry, private R2 objects and a bounded preparation job. Keep existing production bindings and credentials separate. The reader route matcher in `tools/reader_cloud/routes.cjs` currently limits methods to GET and HEAD. Dispatch the new writer explicitly and preserve that restriction for all existing read routes.

### API contract

| Method and path | Contract |
|---|---|
| `POST /api/v1/shares` | Require an idempotency key, bounded JSON and a valid origin. Accept source references, language order, allowed theme and kind. Validate every field before any compute. |
| `GET /api/v1/share-jobs/{handle}` | Require a scoped draft capability in an authorization header. Return a bounded status and retry interval. Never expose content to an unauthenticated poll. |
| `GET /q/{id}` | Server-render the published quote with the exact source, credits, version status and Read in context. No new job. |
| `GET /c/{id}` | Serve a small HTML player and the approved transcript. No automatic Flutter takeover. HTML alone is useful. |
| `GET /share-media/{id}/{revision}/{kind}` | Resolve the approved rendition from the registry. Check withdrawal first. Support HEAD, MIME, ETag, ranges and 416. Never proxy a caller URL or allow arbitrary bucket keys. |

```json
{
  "kind": "clip",
  "work": "mn10",
  "edition": "vri",
  "ranges": [
    {"id": "p281-1", "lang": "en", "start": 0, "end": 18, "revision": "<published digest>"}
  ],
  "script": "Latn",
  "spoken": ["en"],
  "theme": "midnight-v1"
}
```

The digest is illustrative. Reconstruct the text from the publisher’s archive. Map publication language and script values explicitly to current route values. Use Unicode NFC code-point boundaries, end exclusive, validated against grapheme clusters. Convert to UTF-16 only for rendering. Preserve the different raw-offset semantics of existing `line-` selectors.

### Data and transitions

| Record | Minimum fields and invariants |
|---|---|
| Quote | Public random ID, unique normalized definition key, work, edition, ordered source units and revisions, credits, script-specific approved excerpt and recovery context, rights record, status. |
| Clip | Independent ID, quote FK, ordered spoken units, exact approved recording IDs, decoded sample intervals, pauses, cues, presentation revision, status. |
| Rendition | Parent, format, dimensions, renderer and font revisions, immutable object digest and byte length. Enforce one active approved pointer per variant. |
| Publication job | Scoped request key, payload fingerprint, pending/leased/ready/failed state, lease expiry, attempt count, failure enum and transactional outbox entry. |
| Editorial history | Scope, reviewer, receipt, original and replacement IDs, reason and dates. Withdrawal takes priority over all served variants. |

- [ ] Generate 16 random bytes encoded as 22 unpadded base64url characters. Retry a uniqueness collision. Never recycle an address. Treat links as public even when hard to guess.
- [ ] Claim the request and normalized definition atomically. An identical retry joins existing work. Return 409 for changed content under a reused key or an obsolete source, 422 for invalid selection, 403 for blocked rights and 429 with Retry-After for limits.
- [ ] Return 202 while preparing. Reconcile unsent queue entries. Expect duplicate delivery. Use conditional leases, bounded retries and dead-letter review. A stale completion cannot overwrite a newer decision. Verify size, digest, duration, permissions and cues before one conditional transition to ready. Return 201 for creation or 200 for an approved existing definition.
- [ ] Keep all unpublished pages private. Use 404 for unknown IDs, 410 for withdrawn and 503 with Retry-After when state cannot be checked. Validate revocation independently of any cached bytes. Test direct image, full audio and range URLs after withdrawal.
- [ ] Keep frozen wording and immutable versions beyond analytics retention. Extend `reader_publisher.cjs` to retain referenced revisions and alignment data. `passage_selector.cjs` currently has recovery logic, but tests supplying archives do not prove cross-release retention. A new translation gets a new revision. Ambiguity opens current context with a clear explanation and no false highlight.
- [ ] Set per-object `og:url`, title, description, type, absolute image, dimensions, MIME and alt text in initial HTML. Default to crawlable `noindex` on user publications. Exclude them from sitemaps. Keep canonical scripture, indexing, JSON and Markdown paths stable. Test no JS, a corrected card, a missing poster and two selections from one work.
- [ ] Back up the registry, withdrawal ledger, approved excerpts and media together. Rehearse quarterly restoration into an isolated environment and compare pinned digests after a source upgrade. Record ownership for both domain renewals.

**Exit test** — Deliver two simultaneous equal requests, kill a worker after its asset write, redeliver the job, then withdraw the result. Verify one approved public record, no dangling media access and zero generation calls.

## Stage 3 · Compose from approved audio

**Existing code** — `lib/reader/cloud_audio.dart`, `narration_store.dart`, `compact_audio.dart`, `reading_clip.dart`, `voice_menu.dart`, `workspace.dart`, `tools/audio/versions.mjs`, `sentence-cuts.mjs`, `performance-cuts.mjs`, `kannada.mjs` and `provider.mjs`.

### Read-only media path

- [ ] Start with precompiled pilot units in a restricted publisher job. Reuse the full-edition AudioPlan, never a hash of the selected text alone. Map positions through actual group ordinals. Skip silent rows. A device’s cached recording can preview locally only if it matches the permitted source. Public playback requires a server-verified asset.
- [ ] Resolve compatible, approved takes through the published document manifest. Verify every immutable asset digest. Preserve provenance for reused recordings. A read-only resolver must have no credential or route to trigger synthesis. A cache-only miss stops. Never call `reader.play`, `CloudAudio.playFrom`, listened, completion or adaptive listening-window operations to prepare a clip.
- [ ] Share tested packet decoding semantics with the publisher. Verify Opus pre-skip, restored edges, PCM header and sample count against reader fixtures. Decode complete packets before applying half-open cuts. Keep Kannada pronunciation input and textual variants out of display-independent recording identity.
- [ ] Start at 1× with complete spoken units. Quiet cuts must preserve final consonants. Keep a contiguous bilingual take together when possible. Map each cue as cumulative measured output samples plus its offset within a retained interval. Keep per-script text ranges and language-aware shaping. If exact mapping fails, emphasize the whole passage.
- [ ] Store the approved derivative, cue map and caption credit once per definition. Test actual browser codecs. If a compatible media format is unavailable or the recording is missing, offer a readable quote. Never substitute another language or voice without an explicit choice.
- [ ] Keep speech limited to Pāḷi and English. Other approved languages remain visual. State what will be spoken before publishing. Do not send a different translation through the English speech path.

### Editor and recipient experience

- [ ] Use a new feature flag independent of the old disabled recorder. Start privately with selected words or the current player line. Pause and preserve the original position. Allow Add previous line, Add next line and Remove line using buttons and keyboard. Restore prior state and focus on close.
- [ ] Show what will be added when a partial phrase expands to a spoken line. Require confirmation, preserve the saved selection and offer Share exact quote. Recommend 15–45 seconds initially. Use a configurable pilot maximum, proposed at 60 seconds, and an explicit shortening choice.
- [ ] Show the source, credit, duration, spoken languages and disclosure. Create public link changes to Share clip and Copy link once ready. A cancelled sheet leaves the link reusable. Never publish on opening the preview. Never require a file-capable browser for a link.
- [ ] Use native controls or accessible equivalents with selectable HTML. Start on explicit Play. Drive highlighting from actual media progression, restore after seek and foreground return, avoid live announcements for every word and respect reduced motion. No forced Flutter takeover. Read in context is the explicit transition back into the reader.
- [ ] Start with one theme and a tested fallback. Reuse Flutter typography for a local still. Produce a verified preview from a trusted template and pinned fonts at publication. Never let a crawler choose a URL to screenshot. Retain the existing generic image when artwork is still unavailable.

**Exit test** — Review both ends of bilingual cuts by ear using approved recordings. Verify seek, repeat, pause, one missing group, malformed bytes, changing script, hidden tabs, cancellation and a second recipient. Assert zero synthesis and window calls and no public leakage of neighbouring words.

## Stage 4 · Product analytics and link tracking

This work starts in stage 0. Ship the baseline repair independently of clip creation. Use TPR’s existing reporting and Admin access controls. No third-party tracker or new identity store is needed.

### Event contract

Keep `selection.action` and `share.landing` for ordinary quotes. A visible short quote can qualify without a marker. For clips, distinguish deliberate operations from page milestones. All new event names below are proposed.

| Event | Type | Trigger and constraint |
|---|---|---|
| `clip.editor` | Point | Once per opened private editor. Entry bucket limited to selection, player or saved highlight. |
| `clip.publish` | Pair | Start at confirmation, finish on ready, blocked, missing, error, cancel or timeout. Record failure through a closed reason enum. |
| `clip.share` | Pair | One per deliberate copy or OS share. Restrict media kind to none, image or video. Separate creator and recipient operations. |
| `clip.fallback` | Point | Result of a fallback clipboard action. Never a second share intent. |
| `clip.landing` | Point | First valid visible public clip render per page, after prerender activation. Exclude editor and technical preview requests. |
| `clip.eligible` | Point | At landing only when diagnostics and playback reporting are both enabled. |
| `clip.play` / `clip.started` | Points | First explicit Play and first actual advance after Play. Report only in the eligible population. |
| `clip.error` | Point | Bounded playback failure category. No raw exception, path or media ID. |
| `clip.engaged` / `clip.complete` | Points | Once on covering 50% and 90% of distinct media time while visible. Never count jumps, buffering, hidden intervals or repeats twice. |
| `clip.continue` / `clip.context` | Points | First context tap on a clip, then an independent reader observation for a successful `via=clip` target render. |
| `clip.reshare` | Point | First deliberate copy or share on this public page. Link its local operation, exclude from creator totals. |

A pair means one start and a matching finish with the existing operation identifiers. “Share sheet resolved” is the strongest reliable label for Web Share success. Treat AbortError as cancelled or no target. A download request is not a verified save. Keep unknown and missing finishes visible.

### Instrumentation and ingestion

1. Extend `tools/observability/contracts/events.mjs` and `generate.mjs`. Today the phase guard makes non-journey events point-only except selection actions. Explicitly allow pairs for the two new operations and require points for the rest. Check the client, ingestion and admin enum allowlists. If adding a dimension requires a schema change, migrate the pipeline and Basin reader before producers. Reject unknown fields.
2. Regenerate bindings. Update `docs/observability-coverage.md`. Deploy support for existing and new versions to intake first. Confirm older releases remain accepted. Exercise the new payloads in isolated staging before enabling clients.
3. Use the reader’s asynchronous `/api/telemetry` batching. Factor out the reporting bootstrap so a clip page avoids reader.start. Preserve current Help improve TPR choices across the final host. Recheck permission per event, expose the control on the standalone page, drop queued observations and visit state on withdrawal and never backfill. Playback disabled excludes both numerator and denominator.
4. Classify `via=share` and `via=clip` only once. Never emit raw marker values. Derive the public path type locally without transmitting the ID. Strip query, referrer, message content, selected text, document and recording identifiers from clip events and operational error logs. Set `Referrer-Policy: no-referrer`. Do not append sender, recipient, destination or per-send tracking data.
5. The generic point helper allocates new traces. Follow `linkedPlaybackPoint` for a shared in-memory landing trace, parent span and local operation IDs. Bound this state to one page and reporting session. A fresh reload may count again. A page restored from the back-forward cache must not re-emit an existing landing. Exclude GETs, HEADs, asset requests and prefetches from visits.
6. Extend `tools/observability/queries/daily.mjs`, `basin.mjs` and `growth.mjs`. Reuse the bounded daily query. Deduplicate by event ID, keep associated sessions in the right environment and order events by occurrence within a landing trace. Follow a proposed 20-minute window from landing, including across midnight using the existing query margin. Assign to landing UTC day. Rebuild late days within the existing 48-hour correction process. Keep missing or truncated visits pending.
7. Add a versioned aggregate block to the owner/analyst `GET /api/analytics/growth` response and `tools/narration-admin/src/Growth.tsx`. Do not add clip events to individual timelines or change the existing active browser definition. Respect period and release filters only where the data supports them. Use the existing snapshot cache, freshness and coverage disclosure. If the snapshot covers seven days, label it seven days even when the dashboard period is longer.

### Dashboard acceptance

Show two separate sections for creator actions and visits. For the recipient section, count each milestone at most once per qualifying visit. Match the numerator and denominator population and follow-up window. All figures here are synthetic.

| Metric | Fixture | Display |
|---|---|---|
| Playback initiation | 10 visits with progress / 12 Play visits | 83% |
| Engaged visit rate | 5 reaching 50% / 20 eligible visits | 25% |
| Completion after start | 3 reaching 90% / 10 starts | 30% |
| Context intent | 6 context taps / 24 diagnostic visits | 25% |
| Reshare intent | 3 reshare visits / 24 diagnostic visits | 12.5% |

Keep actual context arrivals separate. Display counts, coverage, freshness and unknown outcomes. Show a dash for an empty denominator or pre-instrumentation period. Do not infer delivery, distinct recipients, new users, a platform split or a viral coefficient from these events.

For staging only, adapt the following reconciliation query to the configured test table and UTC window. The raw counts precede session filtering. They are a transport check, not the dashboard calculation.

```sql
SELECT name, phase, outcome, COUNT(DISTINCT event_id) AS events
FROM tpr.events_continuous
WHERE environment = 'staging' AND origin = 'reader'
  AND producer = 'reader' AND name LIKE 'clip.%'
  AND received_day >= '2026-12-17' AND received_day < '2026-12-24'
GROUP BY name, phase, outcome
```

**Exit test** — Extend `fixtures/selection-recovery.mjs`, `growth.test.mjs`, `ingest/browser-identity.test.mjs` and `tools/narration-admin/e2e/growth.spec.ts`. Reconcile the table above, retries, no-target cancellation, duplicate page initialization, seek overlaps, midnight, opt-out mid-play, delayed receipts and old snapshots. Seed fixtures with a private note, public ID and unique quotation. Fail if any reach telemetry or error reports. Fail if the private note appears anywhere public. Test synthetic isolation, including caches.

## Stage 5 · Verification, rollout and recovery

### Test matrix

| Check | Minimum evidence |
|---|---|
| Desktop | Keyboard and pointer on Chrome and Safari. Share unavailable, denied clipboard, selection recovery and return focus. |
| Mobile | Physical iPhone Safari, iPad split view and Android Chrome. Test small screens, native sheet placement, tab interruption and preview in the receiving app. |
| Delivery | With authorized test accounts compare short and direct URLs, plain URL, quote plus URL, JPEG and caption, and later MP4. Include WhatsApp, Messages, Telegram, Signal, Messenger and Gmail. Check social feed targets separately. Record observed app versions and actual results on a second device. |
| Accessibility | 320 CSS pixels, 200% text, keyboard alternatives to dragging, screen reader, reduced motion and theme contrast. Aim for 44 pt iOS and 48 dp Android controls. Test Sinhala, Myanmar, Thai, combining marks, Chinese and bilingual pages. |
| Recovery | Change one translation and its paragraph alignment. Verify exact, ambiguous, missing and split ranges, fallback, token removal, signed-app fallback, disabled JS, broken media and no network. |
| Operations | Concurrent duplicate publishing, interrupted jobs, cache stampede, oversize input, revocation and recovery with analytics down. Verify no payment path on clip reads and no accidental narration admission. |

### Repository checks

Run from the repository root with the project’s Flutter SDK, Node dependencies, Playwright and matching generated reader assets. These are existing regression checks to extend. The research verified the four audio suites and the reader-page selector fixtures. The remaining commands are planned checks for implementation.

```sh
node tools/reader_cloud/reading_page_test.cjs
node --test tools/audio/{adaptive,kannada,performance-cuts,sentence-cuts}.test.mjs
flutter test --no-pub test/reader/passage_actions_test.dart test/reader/workspace_test.dart tools/reader_cloud/reading_address_test.dart tools/reader_cloud/native_link_test.dart
node tools/observability/contracts/generate.mjs --check
node --test tools/observability/{observability,coverage,growth}.test.mjs tools/observability/ingest/browser-identity.test.mjs
node tools/reader_cloud/full_routes_test.cjs
node tools/reader_cloud/quote_flow_test.cjs
PREVIEW_ROOT=build/observability-release node tools/reader_cloud/quote_replacement_test.cjs
PREVIEW_ROOT=build/observability-release ENGINE=chromium CHECK_SHARE=1 node tools/reader_cloud/preview_selection_check.cjs
```

- [ ] Add new registry and API tests, a no-spend integration suite, cross-release archive tests and accessibility assertions. Run with locally simulated share destinations and no provider credentials.
- [ ] Run a moderated pilot with six first-time participants starting from selection and six from playback. Ask them to let someone hear two lines without naming the control. Proposed gate is five of six in each group finding preview unaided within 20 seconds. Zero unintended publications or inaccessible core actions.
- [ ] Test real playback quality separately from analytics. Confirm a recipient can still copy or read when telemetry fails. Inventory queue age, modelled CPU, cache hits, retry volume and publication errors before opening access.

### Rollout order

1. Apply additive storage and contract changes in isolated staging. Preserve the last good release, association files, worker versions, bindings and schedules. Simulate dependencies and block synthesis.
2. Release tolerant intake, queries and Admin first. Deploy marked quote repair independently. Note the baseline change date and avoid comparing it directly to unmarked historical traffic.
3. Release read routes and revocation checks before publication. Publish only reviewed test records. Exercise short URLs through real redirects with no JS and with a fresh browser.
4. Enable the editor to collaborators, then a small eligible web cohort, then general availability only after the checks pass. Require a complete daily correction cycle before relying on analytics. Keep existing links operational throughout.
5. Roll back immediately for any privacy leak, wrong citation, an unapproved rendition, unintended synthesis or broken opt-out. Disable new writes and exports first. Stop affected jobs, revoke compromised assets, purge owned caches and re-run independent GET checks. For an analytics-only fault, disable reporting and retain playback. Preserve existing readers, records and withdrawal state. Never roll back to a Worker that cannot resolve issued IDs without keeping a compatible resolver in front.

## Stage 6 · Optional work and evidence to collect

| Option | Evidence needed | First experiment |
|---|---|---|
| Static social cards | Approved artwork and redistribution terms | Test a 1200 × 630 preview under 300 KB and a 1080 × 1350 portrait. Native file sharing and Copy caption remain independent. |
| MP4 export | Demand for social files, verified license and a measured render budget | Compare current local pieces with a queued, pinned Chromium and FFmpeg render. Start at 720 × 1280 and measure 1080 × 1920. Verify frame drift within one frame and audio joins by ear. |
| New narration | Recorded, aggregate evidence of missing approved groups blocking publication | Consider a separate explicit creation request through the existing audio admission controls. Deduplicate source groups. Do not turn on generation for recipients. |
| Native automatic opening | Signed builds that handle both new routes and web fallback | Verify both domains, serve association files directly and test cold and warm launch before expanding automatic capture. |
| Experience experiment | Sufficient eligible visits | Compare Play against Play with duration. Keep the offer and transcript constant. Predefine the sample and end date. Use interviews while volume is low. |

## Operating cost worksheet

For the PDF’s illustrative 30-second visit, use three Worker calls at 2 ms CPU each, a 150 KB image and one 250 KB audio object. At one million plays and 90% media cache hits, the delivery estimate is $5 per month with unused Workers Paid allowances. At 100 million plays the estimate is $107 or $171.80 with cold media. Recompute with combined account use, static assets, actual range requests, regional cache hits, storage, render traffic, telemetry and logs before approving budgets.

Benchmark a burst against one popular clip and a long tail of cold clips. Set daily compute admission and a retry ceiling for new rendering. Measure added provider credits separately. In the pilot the required count is zero. A failure of cost containment should pause new work without taking existing shared pages offline.

## Handoff checklist

- [ ] Editorial owner supplies evidence by source and use type.
- [ ] Reader owner verifies short-domain redirects and all previous passage links.
- [ ] Audio owner signs off on source identity, sample timing and zero new synthesis.
- [ ] Data owner verifies eligible denominators, late corrections and opt-outs.
- [ ] Release owner records the restore rehearsal, domain renewal owner, post-release smoke checks and rollback mechanism.
- [ ] Update `docs/reading-clips.md` when the new creation flow actually ships. Preserve the old recording documentation for supported versions until then.
