# TPR agent infrastructure · Implementation and release

25 December 2026 · [WebMCP](webmcp.md) and Agents experience · Reader build `7bd17c95a4bcdf59`

## Production observability

All three Workers serve 100% of traffic. Keep the agent reporting release aligned across them. The private D1 database `tpr-agent-aggregates` is bound to intake and Admin. The reader sends fixed categories via a private service binding. Keep the shared `AGENT_SECRET` in Worker secrets. Use `tools/observability/rollout/agent-bindings.mjs` to preserve the production settings across releases.

### How to read the dashboard

- The Activity tab counts recognized automated requests on the canonical reader. Cloudflare verification describes the request. Operator and declared purpose are inferred from the user agent and cannot establish how the content was used. The initial deployment burst was unsampled and exhausted the general allowance for one interval. From 23:41 UTC, bulk crawlers are sampled at 1 in 2,048. Counts are never extrapolated. Historical comparisons spanning the change are limited.
- Referrals count successful reader arrivals with a recognized HTTPS referrer host. Hidden referrers cannot be measured. These counts do not measure citations. The handler excludes WebMCP tool calls, marked probes, DNT and GPC. Raw headers, URLs, queries, selections, IP addresses and user IDs are absent from this event contract. The redirect domain and upstream firewall actions are outside this feed.
- Delivery covers eligible handler requests from all clients. Intake checks coverage every five minutes. A heartbeat describes the receiver only. The report excludes the unfinished interval. Gaps and daily quota exhaustion affect coverage. The 1 MB daily allowance reserves its final fifth for referrals. Collection stops at 350 projected cents. Keep maintenance running when collection is off. Receipts expire after seven days and aggregates after 35.
- Scheduled probes at minutes 01 and 31 UTC run 12 research cases and four HTTP readiness checks against the public reader. Missing editorial links remain pending. These results are the latest run across all windows. Real browser results are separate, stamped with the release run time. The independent assistant task remains pending.
- For a new release run the commands below from the repository root after verifying that all Workers target that release. The browser check uses installed Chrome without experimental flags and WebKit. Review the generated batch before applying it to the private database with the authorized project CLI. The collector never accepts arbitrary browser writes.

```sh
node tools/reader_cloud/webmcp_live.cjs
node tools/observability/rollout/agent-results.mjs "$AGENT_RELEASE" > build/agent-lab/agent-batch.json
cf d1 query "$AGENT_DATABASE_ID" --body:file build/agent-lab/agent-batch.json
```

The checked-in schema is for a new database. When upgrading an older prototype, migrate the receipt columns and recreate its count trigger before switching bindings. Verify the four windows in Admin after deployment. To pause collection disable `AGENT_TELEMETRY` at both producer and receiver. To hide the report disable `AGENT_DASHBOARD`. Retain the cleanup schedule and database until expiry.

## Earlier production verification · Reader build `b88c858b307d3fc9`

The reader, telemetry intake and Admin Workers each reached 100% traffic. The deployment retained existing schedules, secrets and previous release pins. Research, bounded alternates, verse aliases and the Admin tab are enabled. At that earlier release the agent event producer was disabled pending storage and retention review. Existing reader reporting continues. No editorial relationships were published.

Production checks passed for the short-domain redirect, four-span selection, JSON and Markdown evidence, quote verification, adjacent-line search, SN 43 resolution and structured errors. Chromium and WebKit followed the root and direct commentary links through Flutter handoff. Both engines exercised the 404 search without JavaScript at 390, 768 and 1440 px in both themes. The Admin sign-in page loaded and anonymous requests to the agents and schema endpoints received 403. Signed-in dashboard testing was local.

Rollback must record the actual reader rollback timestamp in the release history and synchronize intake and Admin. The previous reader build was `d75d273fec873db3`.

A client can open a shared passage without a browser, recover its exact selection, resolve the source and request related evidence. The pilot distinguishes “we have the text” from “an editor has confirmed this explanation.” New research surfaces, sharing of editorial links, telemetry and the Admin tab require separate switches.

## What works and what remains

| Phase | Implemented and exercised locally | Release requirements |
|---|---|---|
| 0 · Baseline | Pinned the existing catalog, evaluation fixtures, corpus audit and version checks. See [baseline](research/baseline.txt). | Check both domains in staging and inspect the Cloudflare event for the previous Python 403/1010. No access rules changed. |
| 1 · Discovery | Bounded JSON and Markdown alternates, Link headers, guide, OpenAPI, clip transcript discovery and the reader 404. The four spans in the original Dhp 183 share round-trip in order. | Validate actual crawler and clip unfurl responses after publication. Non-Roman Pāḷi offset selections that cannot be verified return a conflict. |
| 2 · Identity | 423 verse IDs and checked spans. Verse lookup reaches the verse in Flutter and quick Home. Chapter references retain their heading. SN groups, colon syntax, qualified TPR anchors and temporary aliases are covered. | These anchors describe this edition. No guessed cross-edition or external segment mappings. |
| 3 · Review | Immutable evidence files, dictionary index, private queue, reviewed decisions, invalidation, withdrawal and two-reviewer checks. | There are zero approved commentary links in the checked-in decisions. Review the 25-item sample, 130 gaps, 102 ambiguous rows, 142, 416 and conflicting links. These sets overlap. |
| 4 · Research | Resolve, exact quote checking, related evidence, scoped lexical search, language, release and row hashes, Markdown, JSON, typed errors and local read-only MCP. | Verify traffic ceilings, upstream publication policy and real clients. Verification makes no semantic paraphrase claim. |
| 5 · Measurement | Restricted service ingest, deduplication, five-minute aggregates, freshness, budget and retention controls, aggregate import and coverage checks. | Live for the canonical reader. Monitor sampling, grants and cleanup. |
| 6 · Agents experience | Activity, Library, Checks and Delivery. Owner and analyst access, synthetic data, period and operator filters, drilldowns and degraded states. | Real work-level volume stays unavailable until a privacy-safe source exists. Validate with maintainers and a physical iPhone. |
| 7 · Checks | All 12 deterministic fixtures, 423 verse round trips, two browser tasks in both engines and scoring for 18 manual trials. | Repeat on staging and production. Scheduled research and readiness checks are live. Paid evaluations and the seven-day shadow report remain separate. |
| 8 · Experiments | Local tool protocol, ten matched chapter pairs, budget model and retrieval trial on MN 10, SN 43.1 and Vinaya. | Run public trials and independent editorial assessment before expanding scope. No remote MCP, embedding index or new landing pages activated. |

## One worked example

Use the following requests on a candidate with unit data and research enabled.

```text
GET /api/v1/resolve?ref=Dhp%20183
GET /api/v1/research?ref=dhp183&lang=en&include=story,repetition,gloss
GET /api/v1/research.md?ref=dhp183&lang=en
GET /api/v1/locate?lang=en&q=undertaking%20the%20good%20purifying
POST /api/v1/verify
Content-Type: application/json

{"ref":"dhp183","lang":"pi","quote":"Sabbapāpassa akaraṇaṃ"}
```

For a shared link use `url` instead of `ref`. Encode the complete HTTPS reader URL as one parameter. The service parses supported TPR addresses locally. Cite only the returned selection when quoting, with its reader link and revision. A work page can have up to 32 evidence rows and 64 KiB. Follow `evidence[0].next` unchanged. A 413 means narrow the request or use the text alternate for an oversized row. Verification checks up to the first 100 rows for an unbounded work. Use a precise passage for later text.

Dhp 183 resolves to Dhp 598:1–599:1. In the test fixture the story is Dhp-a 2901:1–2903:10, the repetition 2905:1–2906:1 and the explanation 2916:1–4. The closing phrase at 2918:9 is outside that explanation. The test injects these three links in memory. The actual package reports missing relationships pending approval. Direct passage URLs remain usable.

## Reproduce

Start at the project root with the matching local content export, Flutter, Node with SQLite support, Python 3 with FTS5, the repository dependencies and Playwright Chromium and WebKit installed.

```sh
set -e
export PREVIEW_ROOT=build/observability-release TPR_BUILD_UNITS=on
python3 tools/reader_cloud/build_web.py --production-candidate --observability --country-counts --reading-preview --full-routing --sharing
python3 -B tools/reader_cloud/agent_compiler_test.py
python3 -B tools/reader_cloud/agent_corpus.py "$PREVIEW_ROOT"
node -e 'require("./tools/reader_cloud/build_routes.cjs").bundle("build/reader-routes.mjs")'
for t in agent_suite agent_experiments_test agent_browser reading_page_test discovery_test legacy_links_test full_routes_test route_handoff_test automatic_handoff_test home_test
do
  node "tools/reader_cloud/$t.cjs"
done
node tools/reader_cloud/agent_experiments.cjs
python3 -B tools/reader_cloud/agent_retrieval.py
node tools/observability/contracts/generate.mjs --check
node --test tools/observability/agent-delivery.test.mjs
(cd tools/narration-admin && node_modules/.bin/tsc --noEmit && npm run build && npm test && npm run e2e)
```

- The web candidate built with 11,242 routes. Source manifest SHA-256 is `a240c880c7c21d07d62d34dbb2fd197e7cd18095b501d97e60be25d49a32a98d`. The empty-approval unit manifest is `6062da4d620b993596f4a91e8d5159454f13d35590a326bb7ba100f25bfbe2df`.
- Reader, discovery, legacy, handoff, quick Home and browser checks passed. Both root and explanation opened within the ten-second local budget. The browser harness checks HTML, JSON, visible target, preview removal and Flutter trail. Screenshots are in `build/agent-lab`.
- 161 observability and sharing tests, 42 Admin unit tests and 50 Admin browser tests passed. The three responsive Admin tests were rerun after formatting.
- The Flutter reader suite passed 304 tests with three skips in an isolated copy. A native Objective-C hook blocked the normal invocation here. The temporary harness used path_provider_foundation 2.4.2 instead of 2.6.0 and omitted packaged native database asset declarations. App dependencies were unchanged. Repeat `flutter test test/reader` on a host with the native toolchain before native signoff.

## Review, trial and release controls

1. Generate a private draft with `python3 -B tools/reader_cloud/agent_review.py dhp183 gloss p2916-1 p2916-4`. Inspect both contexts. Record reviewer, reason, decision and version in `tools/reader_cloud/agent_approvals.json`. Resolve ties with an independent reviewer. Rebuild after corrections. Keep `build/agent-review.json` outside served assets. Use `--refresh-anchors` only after reviewing a change in source order.
2. Enable `TPR_ALTERNATES=on`, `TPR_RESEARCH=on`, `TPR_ALIASES=on` and `TPR_RELATIONS=on` independently. Set `TPR_PILOT=dhp183` to restrict aliases and reviewed relations, then expand to `dhp179-196`. Omission permits all available units when enabled. Existing reader URLs and underlying work text remain accessible. Bind `AGENT_LIMIT` for request limits. Test rollback by disabling each switch and restoring the prior immutable assets, catalog and Worker together.
3. To run the optional offline adapter use `TPR_MCP=on node tools/reader_cloud/agent_mcp.cjs`. It provides local stdio only, with read-only tools and the guide. Use [the compact retrieval instructions](retrieval-guide.md) as a comparison arm.
4. Create private D1 storage with `tools/observability/contracts/agent-delivery.sql` and bind `AGENT_DB` to ingest and Admin. Use the same 16-character lowercase hex `AGENT_RELEASE`, private service binding `AGENT_INGEST`, a private `AGENT_SECRET` of at least 32 characters and `AGENT_TELEMETRY=on` on the producer and ingest. Collection also requires the existing grant store, open window, `COLLECT=1`, valid `PROJECTED_CENTS` and `AGENT_RETENTION=approved`. Schedule maintenance every five minutes. Proposed retention is seven days for deduplication receipts and 35 days for aggregates. The daily grant is 1 MB and agent ingest stops at 350 projected cents. Never place secrets in client code.
5. Use the reader signal aggregates for traffic and referrals. Import optional upstream edge and security reports and controlled-check snapshots via `snapshot` in `tools/observability/queries/agent-reports.mjs` from validated, authorized aggregate exports. Missing sources must remain visibly unavailable. Enable `AGENT_DASHBOARD=on` with `QUERY=1` behind existing Admin auth. Verify actual collection and deletion before relying on any counts. Disable the dashboard and collection separately. Leave cleanup scheduled.
6. `build/agent-experiments.json` contains assignments and illustrative costs. Use `node tools/reader_cloud/agent_experiments.cjs local RESULTS.json` to validate scored manual trials. Intake rejects incomplete batches and over-budget reviews. It cannot control spending on a provider account. Arrange the $5 batch limit before any funded trial.
7. The offline comparison in `build/agent-retrieval.json` sampled nine known-line prefixes among 591 aligned rows. Top-one hits were 7/9 for both Pāḷi phrase and BM25, 6/9 for English phrase, 5/9 for English BM25 and 6/9 for paired reciprocal-rank fusion. The paired method uses both language prompts. This narrow test cannot establish semantic recall or justify a paid index.

The checked-in browser harness uses local Miniflare. The deployment checks above used the public reader. No external analytics feeds or paid model calls were activated.
