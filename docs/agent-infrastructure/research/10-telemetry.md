# Measuring agent access to TPR

Start with a weekly review of three questions. Can crawlers reach TPR? Can a client retrieve a citable passage? Do AI platforms send readers back? Keep separate counts for each question. A fetch proves neither a citation nor a human visit. No account entitlements, production traffic or collection settings were verified for this proposal.

## Establish an edge baseline

For the proxied host `tipitakapalireader.org`, use [AI Crawl Control metrics](https://developers.cloudflare.com/ai-crawl-control/features/analyze-ai-traffic/) for a first pass. Cloudflare counts 2xx as allowed. Break out redirects, 304s, 404s, 409s, 429s and 5xx before interpreting unsuccessful requests. A revision conflict can indicate a working safeguard.

For reproducible daily totals, use [Cloudflare’s GraphQL recipe](https://developers.cloudflare.com/ai-crawl-control/reference/graphql-api/) with `httpRequestsAdaptiveGroups`, `requestSource: "eyeball"`, exact host and disjoint path filters for discovery, search, resolve, text and reader pages. This excludes internal subrequests. Group by UTC hour and edge status and sum counts and response bytes. Query totals separately from top paths to avoid truncation. Check `maxDuration` and `notOlderThan` via Settings before backfilling. Cloudflare documents at least 31 days of history. [Adaptive sampling](https://developers.cloudflare.com/analytics/graphql-api/sampling/) can yield estimates. Label them and never multiply returned estimates by another sampling factor.

* Treat user-agent matches on any plan as claims. Use Bot Management detection IDs where entitled for verified crawler attribution. Keep the two series separate because they can overlap. The [verified category rule field](https://developers.cloudflare.com/ruleset-engine/rules-language/fields/reference/cf.verified_bot_category/) describes purpose. Its availability in rules does not guarantee a matching GraphQL dimension or Worker property.
* Inspect [Security Events](https://developers.cloudflare.com/waf/analytics/security-events/) by action and rule for suspected blocks. Free exposes sampled logs only. One request can generate multiple events. Never divide firewall events by HTTP requests or assume every 403 was a firewall block.
* Report strict cache hit share as `HIT / (HIT + MISS)` where cache status is available. Show excluded statuses alongside it. [Worker responses](https://developers.cloudflare.com/cache/concepts/cache-responses/) can show unknown even when a subrequest hits cache. Keep application cache metrics separate.

## Add one bounded event only where needed

`tools/reader_cloud/build_routes.cjs` generates Worker-first routes including `/text/*` and `/api/v1/*`. Wrap `routes.serve` there for selected endpoints, including exceptions. [Asset-first requests](https://developers.cloudflare.com/workers/static-assets/binding/) and upstream blocks can bypass this code. Avoid routing more traffic through the Worker just to count it.

Propose one `public.delivery` point per handled request. Use `tools/observability/ingest/manual.mjs` with no parent or job, random event identifiers, elapsed milliseconds, outcome and these closed fields.

| Field | Allowed values |
| --- | --- |
| Operation | discovery, search, resolve, text, read |
| Method | GET, HEAD, other |
| Representation | HTML, Markdown, JSON, other |
| Result | body, empty, unchanged, redirect, invalid, denied, missing, conflict, limited, fault, other |

Derive results from handler state and response status without reading bodies. Distinguish an empty search from a successful passage response. Omit IPs, user agents, referrers, URLs, queries, passage IDs, text, credentials, incoming trace context and reader identifiers. Treat these as all-client service counts.

Under `tools/observability/`, extend `contracts/events.mjs` with a dedicated producer and strict field checks. Explicitly exclude the new event from audio and its fields from browser input. Update the field catalog, generated bindings, Pipeline and Iceberg schemas, `ingest/worker.mjs` admission and byte allowance, receipt checks and retention tests together. Add a bounded aggregate to `queries/basin.mjs` behind existing scan reservations. Its agent role governs internal analytics access. It identifies no public crawler.

Keep `sample_rate=1` initially. Use existing collection gates and background delivery. Flag budget cuts, missing receipts and stale windows. Deduplicate by event ID and exclude synthetic traffic. Report `body / all GET text attempts` by format, failure counts and p95 duration. Show unavailable for empty denominators.

## Verify attribution with Dhp 183

In an isolated fixture, resolve `dhp179-196` from `home_test.cjs` through `/api/v1/resolve?ref=dhp179-196`. Find verse 183 in `/text/dhp179-196/pi.json`. Use the returned passage ID and revision to request that verse as Markdown. Assert matching text and citation URL. Retry with a stale revision and expect 409 per `discovery.cjs`. Expect three text GETs, two bodies and one conflict. Replay a delivery batch and verify unchanged totals. Disable telemetry and verify identical responses.

Separately, on paid plans count successful reader-page GETs with a recognized AI referrer host divided by all successful reader-page GETs. Missing or spoofed referrers limit attribution. Never join a crawl to a later visit by timestamp or infer citations from that ratio.
