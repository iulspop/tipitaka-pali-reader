# TPR agent infrastructure · Implementation plan

**Implementation and rollout checklist · 25 December 2026**

See the [local implementation results and release gates](implementation-status.md). An open box may include checks requiring a real deployment, human review or an external service.
[System design](TPR-agent-system-design.pdf) · [Figma prototype](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=312-82883) · [Evaluation cases](research/cases.json)

**Outcome.** From a TPR share, a plain HTTP client can retrieve exactly the selected words, distinguish commentary from quotation and cite the right evidence. A reader following that citation lands on the same text. TPR Admin distinguishes a delivery failure from a wrong answer, delayed data and a missing editorial relationship.

**Scope.** First release covers selection-preserving alternates across supported works, 423 Dhammapada verse identities and reviewed Dhp commentary links. Only approved links ship as explanations. Integrate all supported translation layers where permitted. Keep existing reader, clip, native and offline behavior. No new default tracking, paid inference, speech synthesis or external publication is required by the design.

## The first pull request

- [ ] **Reader web owner** captures the current Dhp 183 mismatch with a test in `tools/reader_cloud/reading_page_test.cjs`. The bounded HTML currently advertises chapter-wide alternate URLs. Assert that the first Pāḷi Markdown and JSON alternates identify both rows and no extras.
- [ ] Generate the links from one validated structured range in `reading_page.cjs` and `routes.cjs`. Add the corresponding HTTP Link header and a describedby link to the guide. Leave canonical and language navigation separate. Test with the discovery handler and the legacy link suite.
- [ ] Update `discovery.cjs` and its tests to include the exact selected reader backlink in compact outputs. Preserve existing line URLs and key names. Make a missing translation explicit. Allowlist options instead of echoing the raw query.
- [ ] Capture the change in a staging probe. Version the expected results. Check the chapter fallback on the public page without JavaScript, the selected text before and after Flutter takeover, and a second unselected request for cache isolation. Only then enable the new alternates.

**First acceptance example**

| Role | Required output |
|---|---|
| Verse 183 | [Dhp 598:1–599:1](https://tipitakapalireader.org/read/dhp179-196?from=p598-1&to=p599-1#p598-1), two complete source rows |
| Machine read | [Pāḷi Markdown](https://tipitakapalireader.org/text/dhp179-196/pi.md?from=p598-1&to=p599-1) and [JSON](https://tipitakapalireader.org/text/dhp179-196/pi.json?from=p598-1&to=p599-1) agree on ordered text, revision and citation links |
| Background | Dhp-a 2901–2903, the story of Ānanda’s question |
| Quotation | Dhp-a 2905–2906. Authentic repetition, insufficient to answer a request for explanation |
| Explanation | [Dhp-a 2916:1–4](https://tipitakapalireader.org/read/vol/dhp-a-4468702d61~1?from=p2916-1&to=p2916-4#p2916-1). The third gloss names the five hindrances. Exclude 2918:9, which explains verse 185 |
| Failure | An ambiguous closing phrase alone returns both candidates, or asks for a reference. Never choose by first occurrence |

## Delivery sequence

Estimates are planning ranges for engineering effort, excluding editorial review, vendor lead time and observation periods. Roles name responsibilities, not assigned people.

| Stage | Owner | Depends on | Engineering days | Exit |
|---|---|---|---:|---|
| 0 · Baseline | QA and operations | Current release | 2–3 | Pinned source, controls and access baseline |
| 1 · Discovery | Reader web | 0 | 3–5 | Exact bounded alternates and compatible URLs |
| 2 · Identity | Corpus and routing | 0 | 5–8 | 423 durable IDs, aliases and round trips |
| 3 · Evidence | Pāḷi editor and corpus | 2 | 7–12 | Reviewed slice, queue and revision invalidation |
| 4 · Service | API and search | 1, 2, approved subset of 3 | 6–10 | Typed evidence and verification endpoints |
| 5 · Measurement | Observability and privacy | 0, shared vocabulary with 4 | 5–9 | Separate reports with reconciled fixtures |
| 6 · Admin | Dashboard | 5 for live data | 5–8 | Mobile and desktop passes plus stale states |
| 7 · Evaluation | QA and research | Start at 0, gate 1–6 as applicable | 4–7 | Repeatable suite and release decision |
| 8 · Optional expansion | Integrations | 4, 5, 7 | Estimate after pilot | Each experiment earns rollout independently |

Run 1, 2 and the measurement contract in parallel. Prototype 6 using fixtures. Launch 1 without waiting for the graph. Evaluate 4 on a reviewed slice while the remaining verses await an editor. Estimate editorial capacity from a timed, stratified first 25 verses. Include multi-verse stories, repeated refrains and examples with no source links. Avoid claiming 100% coverage from candidate generation.

## 0 · Reproduce the baseline

From the repository root with the matching local export and Node, Python 3 and curl installed, run the following. The final command contacts the public site with ordinary GET requests.

```sh
R=docs/agent-infrastructure/research
python3 -B "$R/alignment_audit.py" --details 142 183 185 416
python3 -B "$R/retrieval_test.py"
python3 -B "$R/resolve_probe.py"
```

- [ ] Pin the catalog and per-language hashes. The audited manifest is `a240c880c7c21d07d62d34dbb2fd197e7cd18095b501d97e60be25d49a32a98d`. Regenerate assertions explicitly when it changes. Use the [recorded baseline](research/baseline.txt) to distinguish drift from failures.
- [ ] Recheck the short and canonical domains, robots, redirects, cache behavior, language variants, current routing flags, app association paths, release size and edge entitlements. Preserve the previous good manifest and a switch for each independent change.
- [ ] Reproduce the ordinary Python client’s 403/1010 alongside an identified research client and curl. Check the matching Cloudflare event, rules and affected paths before testing a narrow adjustment. Keep private and write endpoints protected. Do not grant access based solely on an agent name.
- [ ] Record template, browser, tool mode, timestamp, bytes transferred and decoded, redirects and final anchors for each test. Do not store personal conversations. Treat provider capabilities as unknown until tested directly.

## 1 · Discovery, links and indexing

- [x] Serve a reader-themed, accessible 404 for missing reader and Library pages such as `/read/x`. Offer search and Library navigation without JavaScript. Check light and dark layouts on phone and desktop, HEAD parity, noindex, and machine-readable errors for API and text requests.

- [ ] Keep `palireader.org` as the share domain and `tipitakapalireader.org` as the canonical host. Resolve aliases in one redirect where possible. Retain the reader's legacy handlers. Never depend on a fragment reaching the server.
- [ ] For a valid `sel` with no `to`, derive the inclusive envelope of **all** selected rows from the validated selection. Preserve per-line language, offsets and hashes separately. For disjoint or partial selections expose exact selected substrings via a typed selection view. Until available, label enclosing rows as context and keep the original selection link. Never label excess text as an exact quote.
- [ ] Serialize a versioned selection with only public IDs, allowed language options, exclusive offsets and digests. Parse query limits before opening packs. On text drift, compare the stored digest and return a stale-selection warning. Offer re-anchoring only for a unique validated match. Never export a personal note, highlight label or session ID.
- [ ] Add /llms.txt examples for ranges, clips, commentary roles, evidence verification, errors and search. Link the guide from HTML, HTTP headers and the API catalog. Document the exact /text paths and typed errors in /openapi.json. Keep the guide small. Defer bulk llms-full and WebMCP pending client trials.
- [ ] For published clips, round-trip the transcript, canonical source, selection and revisions with JavaScript disabled. Keep the context CTA. Purge alternates when a clip is withdrawn. Verify link unfurl does not start media, tracking or paid generation.
- [ ] Keep unbounded chapters indexable with language self-canonicals, reciprocal hreflang and accurate sitemap changes. Leave arbitrary ranges, search combinations and transient selections crawlable with noindex. Do not index separate layout or script permutations. Use matched chapter groups to evaluate internal links and citation quality before creating additional landing pages.
- [ ] Regression suite covers unbounded, one and multiple rows, mixed Pāḷi and two translations, non-Roman script, variants, repeated text, full words, partial words, stale hashes, legacy links and unsupported languages. Include shared Dhp 183, SN 43, MN 10, Daily Chanting and a long commentary. Accept only if location and existing preferences survive handoff and back navigation.

## 2 · Canonical identity and resolution

- [ ] Extend the export and route registry in `tools/reader_cloud`. Generate a separate idempotent manifest of work, unit and alias records. Validate uniqueness, parent order, inclusive source spans, allowed languages and collisions against existing public keys. Fail generation on an unexplained ID change.
- [ ] Keep `dhp183` independent of the chapter key, language and export paragraph. Map its current revision to `Dhp 598:1–599:1`. Offer `/dhp183` and `/dhp183/commentary` as proposed aliases. Start with temporary redirects until verified. Reuse existing reader routes and return choices for ambiguous relations.
- [ ] Prefer explicit legacy and qualified external syntax, then exact work or verse, then ranges and groups. SN 43:1, sn43.1 and SN 43.1 agree. SN43 lists the ordered group. SN4 excludes SN40. Keep the qualified Bilara segment grammar separate. Share fixtures across Dart, Worker, quick Home and MCP. Preserve saved links and native routing.
- [ ] Store crosswalks as typed spans with source and revision. Mark inferred print pages, parallels and different editions explicitly. Recheck all 423 boundaries against the source sequence including headings, colophons and missing lines. A changed translation must never change the public verse ID.

## 3 · Evidence compiler and editorial workflow

- [ ] Convert the read-only audit into a deterministic build step. Import source links with their original provenance, identify section boundaries, align numbered body quotations and rank matching bold terms within that story. Preserve mappings from original text through punctuation removal and script conversion. Keep normalized matching separate from verbatim rendering.
- [ ] Emit relation records with stable source and destination units, precise spans, role, extraction method and version, supporting context, endpoint revisions, review state, correction history and evidence source. Model stories, repetitions, glosses, parallels, subcommentaries and dictionary entries separately. Support overlapping and one-to-many edges.
- [ ] Generate review queues for the 130 direct-link gaps, 102 ambiguous rows, duplicate 416, unmarked 142 and conflicts with existing links. Deduplicate review items. Existing links can be inaccurate. Include a stratified sample of the 293 linked verses.
- [ ] A Pāḷi editor compares both contexts, confirms the exact span or records unresolved, and enters a reason. Require another reviewer for ties and edition mismatches. Keep corrections in a version-controlled approval manifest initially. Admin is read-only in the pilot. An authenticated authoring service is a separate future change.
- [ ] Invalidate affected decisions when source hashes change. Rebuild derived responses, replace active manifest atomically and retain the previous version. Test a disputed edge, removed translation, chapter reorder and restoration. Track review queue size separately from accepted accuracy.

## 4 · Research service and search

**API owner.** Reuse `route_store.cjs`, `route_search.cjs`, `search_blocks.cjs`, `discovery.cjs` and `routes.cjs`. Offer additive contracts. Keep today's work-level `/api/v1/resolve` behavior for existing keys.

| Proposed operation | Minimum behavior |
|---|---|
| `GET /api/v1/resolve?ref=Dhp%20183` | Return stable unit ID, kind, work, ordered span, release, exact reader and machine URLs |
| `GET /api/v1/research?ref=dhp183&include=gloss,story&lang=en` | Resolve once and return one level of reviewed evidence and labeled missing layers. Support a known TPR share link as a mutually exclusive input. Parse it locally and never use it as a network destination |
| Existing text and search | Preserve schemas, exact range and script controls. Document result limits, search scope, ordering and revision-bound pagination |
| Proposed verification operation | Compare pinned text to bounded caller-supplied wording without logging the input. Distinguish exact, normalized only, paraphrase candidate, multiple, changed, unverified and unavailable |
| Optional MCP adapter | Expose read-only resources and a combined `tpr_evidence` tool alongside individual tools. Scope requests to the same resolver and permissions |

- [ ] Return language, script, version, text source, translation provenance and disclosure, rights by representation, row digests and evidence roles. Do not reproduce withdrawn or unapproved wording. If old text is unavailable, identify the revision conflict and link to the current work.
- [ ] Start at two translations, one relation hop, 32 rows, 64 KiB serialized response and one release per evidence request. Use stable release-bound continuation, with explicit truncation and documented behavior for an oversized single row. Bound query length, nested parsing, pagination, total pack reads and work per request. Keep current whole-work endpoints compatible.
- [ ] Use machine-readable errors for invalid selectors (400), unknown references (404), ambiguity or revision mismatch (409, distinct types), abuse limits (429) and unavailable dependencies (503). Supply retry guidance only when meaningful. Keep empty search different from missing content.
- [ ] Start with deterministic reference resolution, quotation matching across adjacent rows and explicit diacritic-folded fallback. Separate word-family expansion from thematic retrieval. Keep multiple locations for the refrain in Dhp 183 and 185. Compare existing results against BM25, multilingual retrieval and hybrid ranking on held-out works before purchasing any index.
- [ ] For a future MCP release, test protocol negotiation on supported clients, origin and audience validation, rate limits, unauthenticated public reads and restricted writes. Keep paper saving, admin, account and generation tools out of the public surface. A GET status on /mcp alone cannot establish compatibility. Require real initialization, tool invocation and citation round-trip tests.

## 5 · Observability and operator controls

**Service and privacy owners.** Maintain independent inputs. Do not reconstruct private agent sessions or claim a causal chain from crawling to citation.

| Source | Allowed signal | Exclusions and interpretation |
|---|---|---|
| Zone HTTP aggregates | Host, registered route family, sampled volume, status, cache state, verified role or client claim | Query each domain separately. Show short-host redirects separately from final content deliveries. Partition overlapping identities using verified, then claimed, then unknown |
| Security analytics | Action and coarse reason by time window | An action count can exceed request count. Show outside the delivery denominator |
| Service-side event | Bounded handler outcome for GET or HEAD, representation, operation, time band, size band, release and event ID | All clients reaching the handler. Omit raw addresses, IP, agent strings, referrers, queries, passage IDs, text, trace context and browser identifiers |
| Benchmarks | Fixed fixture ID, suite version, release, client version, outcome, elapsed time and approved public evidence IDs | Synthetic only. Restrict evidence to the fixture catalog. Keep prompts and raw completions outside reporting |
| Impact | Recognized AI referrer group on eligible successful reader requests. Optional provider-reported citations | Verify plan and policy first. No personal attribution or join by timestamp. Do not sum provider reports into referral or request totals |

- [ ] Inventory GraphQL dataset access, limits, sampling, bot verification, retention, referral entitlements and zone coverage. If verified status is unavailable, identify client claims as such. A missing capability produces an unavailable panel.
- [ ] Define a named service producer under `tools/observability/contracts`. Add schema, field catalog, fixtures and generator bindings. Reject unknown values at admission in `ingest/worker.mjs`. Block reader-originated service events. Add private table, schema migration and deletion tests before writing any live data. Use successful and rejected fixture counts to reconcile each stage.
- [ ] Emit once after classification using background work. Deduplicate by opaque event ID. Avoid handler body reads and retries on the critical path. Start with all eligible pilot events within budget. Label sampling and suppress incomplete judgments. Do not bypass reader choices or repurpose existing consent for additional tracking.
- [ ] Group UTC service summaries by five minutes, then hour and day. Use the existing authorized report service under `queries/` with fixed SQL templates and report snapshots. Set raw service data to a proposed maximum of 7 days and retain aggregate summaries for 35 days, subject to privacy review. Test deletion including expired snapshots. If unavailable, disable collection until bounded storage is possible.
- [ ] Keep work-level map counts isolated from event rows. Evaluate disjoint daily public-work totals from verified automation only, with a proposed minimum of 20 observations per displayed cell and complementary suppression. Prevent differencing via arbitrary windows or filters. Review with privacy owner. Do not collect or show these counts if the source cannot meet the guardrails.
- [ ] Add one controlled fixture covering a matching Markdown and JSON pair, a stale revision, HEAD, 304, redirect, denied access, 429, 5xx, a duplicate and a dropped interval. The two bodies among three GET text requests must report 2/3 in that subfixture. A request lost before the Worker must not create a service event. Distinguish delayed, missing and empty coverage.
- [ ] Enforce `budget.mjs` review at $2.50 forecast, limited at $3.50, partial at $4, paused at $4.50 and fail closed on invalid values. These are shared observability amounts. Track CPU, static asset share, transforms, sink bytes, SQL minimums, catalog operations, storage and maintenance. Protect core reading independently. Rate-limit costly routes and avoid cache fragmentation by private options. Simulate 10K, 1M and 100M reads using [the model](research/09-delivery.md) before enabling static aliases or opting into alternate cache products.

## 6 · Agents experience in TPR Admin

**Admin owner.** Add the tab after Audio experience in `tools/narration-admin/src/Dashboard.tsx`. Wire routes, initial report and authorization through `router.tsx`, `server.ts`, `Reports.tsx` and `reportCache.ts`. Reuse existing theme tokens, compact controls, first-render preferences, period and synthetic-data state. Use a separate report type from human experience SLIs.

| Figma path | What to implement | Acceptance test |
|---|---|---|
| [Activity](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=312-82883) | Role history with operator and period filters, controlled checks and referrals | Default 28 days. Keep synthetic data unmistakable and excluded from live totals. Selecting a day retains period and source scope |
| [Library](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=312-83018) | Format split, proportionate bubble areas, equivalent sortable table, independent source coverage | Counts match the same eligible population, including an explicit suppressed remainder. Without a safe source, show the audit alone |
| [Checks](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=312-83146) → [Review](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=312-83344) | Pin fixture and release, show returned and expected evidence, open context and compare the closing phrase | A reviewer can distinguish 2905–2906, 2916 and 2918:9 and return without losing the case |
| [Delivery](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=312-83242) → [Delayed report](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=312-83398) | Separate zone overview and five-minute handler summary with drilldown | Replace stale sections with last-complete timestamps. Keep healthy sources visible. No raw request feed |
| [Phone](https://www.figma.com/design/7lEAlcWGQ1RD2rBrgnMpoz/Proposed-Redesign?node-id=312-83515) | Touch investigation from Activity to Check detail, then the source and back | Preserve selection and focus across navigation. Provide adequate touch targets, keyboard access and a text alternative for charts |

- [ ] Cover complete, filtered, delayed, unavailable, forbidden, empty and synthetic states in Vitest and Playwright. Invalidate cached reports by scope, mode, release and schema version. Test direct unauthorized URLs. Test 390, 768 and 1440 px, reduced motion and named controls. Include physical iPhone Safari before signoff.
- [ ] Test the main tasks with maintainers and editors using the [UX protocol](research/11-dashboard.md). Require correct separation of referral and citation, quotation and explanation, zero and missing data before rollout. The designs demonstrate navigation and do not implement live filtering or SQL.

## 7 · Verification and launch

**QA owner.** Implement a versioned runner for [20 cases](research/cases.json). Capture baseline before adding adapters. The scripts above are measurements, not a passing result for the proposed suite.

1. Execute all 12 deterministic cases locally on every candidate. Assert exact ordered source rows, release digest, text roles, mismatch behavior and serialization. Validate the expected answers independently of candidate code. For the unmarked quotation in 142, distinguish missing opening quotation marks from a missing verse number.
2. Exercise two live reader paths on staging, then on release. Check HTML, text selection, visible position after Flutter hydration and final source boundaries on Chromium and WebKit. Use a ten-second task budget and one retry after a minute. Future hourly probes must be labeled and excluded from activity. Alert on repeated failure or two consecutive missed reports.
3. If funded, run six public model tasks three times in independent sessions with blinded review. Start manually. Cap each at eight calls, 30 seconds and 8,000 tokens. Hard-stop at a separately approved $5 per evaluation batch. Incomplete trials cannot count as successes. Require 17/18 perfect responses and none below three of four on passage, interpretation, citation and uncertainty. Any fabricated citation or wrong source layer blocks the adapter.
4. Run a provider matrix covering direct URL paste, ordinary search, explicit Markdown, JSON and native tools where supported. Record provider, mode, release, date, retrieved scope, calls, outcome, elapsed time, final citation and whether a browser was required. Keep unknown combinations unclaimed. Use only permitted test accounts and ordinary access paths.
5. Compare versions on unchanged inputs. Test a prior translation, partial selection, conflicting passage, withdrawn clip, blocked probe, empty index and unauthorized service event. Validate no regressions in offline reading, stored tabs, playback, shared link selection, warm launch and first encounter. Gate each surface on its own checks.

### Rollout and rollback

- [ ] Ship the additive artifacts to staging. Diff the generated routes and sitemap, verify all links, test malformed selectors and cache separation. Run reader tests including `reading_page_test.cjs`, `discovery_test.cjs`, `legacy_links_test.cjs`, `full_routes_test.cjs`, `route_handoff_test.cjs` and `automatic_handoff_test.cjs` against the packaged candidate. Run admin `npm test` and `npm run e2e` in an isolated environment.
- [ ] Canary by explicit work allowlist, starting with Dhp 183 and boundary fixtures, then one chapter, then 423 verses. Keep canonical choices deterministic for all clients. Shadow-check reporting for seven complete days before using it for alerts. Hold on unexpected denial, cost ceiling, mismatched content, stale evidence or privacy failures. Require no new crash, wrong passage, cross-language cache leak or silent selection drift.
- [ ] Provide independent controls for bounded alternates, alias routing, reviewed relationships, research API, MCP, agent telemetry, document aggregates and the admin tab. Default new controls off until validated. On an incident, withdraw the affected surface, restore the previous manifest pointer and invalidate derived caches. Preserve existing public links and keep the core reader serving. Verify reversal on both hosts before recording the release as recovered.

## 8 · Experiments after the pilot

- [ ] Trial chapter improvements on 10 matched pairs. Measure provider search exposure, sampled correct citations and referred arrivals separately. Never add overlapping reports. Test a canonical verse landing page only if chapter anchors are inadequate.
- [ ] Compare the combined tool, individual MCP operations, REST and a compact skill using equal evidence and budgets. Require measurable savings in successful task cost or time without changing accuracy before adopting a new interface.
- [ ] Extend to one prose work, one repeated-discourse group and one Vinaya case. Rerun the alignment audit and assign fresh editorial samples. Add subcommentaries and external parallels only after their own validation. Consider a Study action in the reader using exactly the same approved relations.

## Research record


1. [Agent access](research/01-access.md)
2. [Discovery](research/02-discovery.md)
3. [Distribution](research/03-distribution.md)
4. [Addressing](research/04-addressing.md)
5. [Commentary alignment](research/05-alignment.md)
6. [Retrieval](research/06-retrieval.md)
7. [Trust](research/07-trust.md)
8. [Interfaces](research/08-interfaces.md)
9. [Delivery and cost](research/09-delivery.md)
10. [Telemetry](research/10-telemetry.md)
11. [Dashboard](research/11-dashboard.md)
12. [Evaluation](research/12-evaluation.md)
