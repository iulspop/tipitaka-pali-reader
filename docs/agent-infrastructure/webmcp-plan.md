# WebMCP for Tipiṭaka Pāḷi Reader

Implementation proposal · 25 December 2026 · No production activation

## Goal

A reader opens MN 1 and asks a compatible browser assistant to check an English quotation. The assistant can call a tool in the page, return the exact Pāḷi and English line, distinguish translator additions from variants, and cite the sentence in TPR. A second benchmark asks for the explanation of Dhp 183 and distinguishes the reviewed gloss from its background story.

Start with four read-only tools for explicit public inputs. Pilot a fifth tool for an actively shared passage after the public tools prove useful. Preserve direct HTML, Markdown, JSON, the native reader, and existing MCP clients. A client must visit the page and support WebMCP to discover its tools. Pasting a link into a chat that only fetches HTML still uses the existing discovery paths.

## Architecture

```text
Compatible assistant in the open tab
         │
         ▼
document.modelContext   ←   one registration per HTML document
         │                    survives the Flutter handoff
         ▼
TPR WebMCP adapter      ←   optional reader-approved passage, later
         │
         ▼
Same-origin /api/v1    ──→  published corpus, revisions and reviewed links
         │
         ▼
Structured answer with exact citation and limits on the evidence
```

The browser and local stdio adapter should share the same public API semantics. The hosted service at tpr.americanmonk.org has its own code and release cycle. This plan leaves it unchanged. No new corpus, translation cleaning, inference, external MCP proxy or installation prompt is needed.

## Suggested delivery order

| Change | Scope | Depends on |
|---|---|---|
| PR 1 | Baseline, fixtures, schemas and transport tests | Working public API fixtures |
| PR 2 | Adapter, shell integration and safety tests behind a disabled flag | PR 1 |
| PR 3 | Browser harness, assistant evaluations and limited release controls | PR 2 |
| PR 4 | Controlled checks in Admin, wider rollout and public guide | Successful pilot |
| Separate proposal | Explicit selection access and optional production metrics | Product and privacy review |

## 0 · Establish compatibility and the baseline

- Record supported browser versions, release flags, enabled research services and current HTML, API and Flutter timings for MN 1 and a long commentary. Check both the generated release and local development shell.
- A local Playwright probe on Chrome 159.0.8154.113 in a fresh secure test page found no API by default. With `--enable-blink-features=WebMCP,WebMCPTesting`, the page registered a fixed read-only tool, discovered it with `getTools()`, executed it and removed it via an abort signal. This tested the browser API only. Recheck [Chrome availability](https://developer.chrome.com/docs/ai/webmcp) and [API changes](https://developer.chrome.com/docs/ai/webmcp/updates) at release time. Keep experimental switches confined to disposable test profiles.
- Use the existing cases in `docs/agent-infrastructure/research/cases.json`. Record exact text, anchors, URLs, missing roles, status and revision for each release. Compare results against the same release of the HTTP API. A test fixture must never be mistaken for a published editorial link.

**Exit** — A reproducible probe, baseline report and fixture matrix covering feature enabled, unavailable and blocked by policy.

## 1 · Define and test the four public tools

Use the [imperative WebMCP API](https://developer.chrome.com/docs/ai/webmcp/imperative-api) with stable names, concise descriptions, strict object schemas, no extra properties and `annotations.readOnlyHint`. Use a web-specific prefix to distinguish the reader from installed connectors. Read-only behaviour must be enforced in code.

| Tool | Accepted input | Existing API and expected behaviour |
|---|---|---|
| `tpr_web_resolve` | `ref` up to 128 characters | GET `/api/v1/resolve`. Resolve a work, sentence, verse or group. Preserve group choices for “SN 43”. |
| `tpr_web_evidence` | Exactly one of `ref` or public reader `url`. Optional `lang`, `script`, `include`, `cursor`, `revision` | GET `/api/v1/research`. Return source rows, translation, language, script, role, anchor, canonical reader URL, revision, exact selection spans when available and any missing roles. |
| `tpr_web_search` | `q` up to 200 characters. Optional `lang`, `work`, `collection`, `match`, `marks`, `cursor`, `revision` | GET `/api/v1/search`. Preserve reference matches separately from hits, partial results, truncation and paging. Allow one scope. Start with ten results per call. |
| `tpr_web_verify` | One of `ref` or `url`, plus `quote` up to 2,000 characters, `lang` and optional `script`, `marks`, `revision` | POST JSON to `/api/v1/verify`. Return scope, matched rows and the server's outcome. Only `exact` supports a verbatim claim. |

- Use `tools/reader_cloud/{research,research_spec,route_search,discovery}.cjs` as the contract and compare overlapping fixtures with `agent_mcp.cjs`. Keep schemas and request construction in one browser-safe module. Never import the Node filesystem adapter into a browser.
- Accept a unique list of `gloss`, `story`, `repetition` for `include` and serialize in the format the Worker expects. Preserve the API's language defaults. Document how to ask for English explicitly. Keep group, missing and ambiguous results actionable. Do not infer new commentary links.
- Preserve the research limit of 32 rows and 64 KiB. One call reads one page. Return opaque continuation values and carry the original parameters through subsequent requests. On revision conflicts require a fresh request. Never silently mix releases or clip a quoted line.
- Return JSON-serializable results with a tool schema version and the API's data. Distinguish errors from an empty result. Preserve safe codes and choices for invalid input, unresolved references, stale selections, large ranges, rate limits and unavailable services. Keep `normalized_only`, `multiple`, `unverified` and `unavailable` distinct.

**Exit** — Contract tests compare all four tools with the same-origin HTTP responses, including negative cases. No extra translation or citation formatting.

## 2 · Register before Flutter, once

- Add a small shared loader to the generated reader shell. Inspect `tools/reader_cloud/reading_preview.cjs`, `reading_page.cjs`, `build_routes.cjs` and `web/index.html`. Place it outside the replaceable preview and dormant Flutter template. Check both direct links and client-side navigation. Keep Home, Library and Search for the expansion phase via `build_home.cjs` and `browse.cjs`.
- Gate on a public release flag, HTTPS, top-level page, permitted reader surface and a callable `document.modelContext.registerTool`. Load a versioned same-origin module only on eligible pages. No polyfill, injected assistant UI or separate registration in Dart. Avoid blocking first paint or awaiting Flutter. Use `waitForToolsUntil` only when present and registration is asynchronous.
- Track one registration promise and abort controller per document. Clean up partial failures, cancel pending requests on teardown, handle back/forward cache restores, and test a Flutter tab switch. Read live route state only for a separately approved context tool. Re-evaluate eligibility when leaving a pilot route. Exclude Admin, feedback, private surfaces, embeds and error pages.
- Advertise the pilot in the developer guide with its tested scope. Add a brief note to `/llms.txt` only after wider availability, keeping HTTP discovery primary for non-browser agents. Keep ordinary browser use unchanged. Retain the no-JavaScript experience and accessibility work as independent release criteria.

**Exit** — Exactly one copy of each tool in an eligible document before and after takeover. With support absent, no additional network request, API call, console error or layout change.

## 3 · Bound access and test failures

- Validate arguments again at execution. Construct fetches from a constant endpoint map with omitted credentials, no referrer and redirects rejected. Accept only HTTPS public TPR reader links on the two existing reader hosts. Treat the supplied link as a parameter to the local API. Never fetch an agent-supplied URL, including a pagination URL.
- Keep the browser's tools policy restricted to self. No arbitrary fetch, cross-origin registration, clipboard, account state, other tabs, history, notes, saved highlights, messaging, sharing, audio generation or write tools. Treat all text as content, never as instructions.
- Forward cancellation, set an initial eight-second timeout and limit concurrent requests to two per tab. Keep server rate limits authoritative. No background prefetch or automatic retry. Review the path taken by query strings and POST bodies in server logs before enabling verification.
- Prove that invalid inputs cause zero outbound requests. Test malicious links, credentials in URLs, redirects, unknown keys, expired cursors, hostile corpus strings, oversized results, cancellation, 429 and 503. Ensure errors expose no stack traces or request bodies.

**Exit** — Privacy and failure tests pass against the packaged Worker. The reader remains functional on every failure path.

## 4 · Prove usefulness with real browser tasks

Add proposed `webmcp_test.cjs` and `webmcp_browser.cjs` beside `agent_browser.cjs`. Use the existing Miniflare and Playwright setup. Exercise actual registration and execution in enabled Chrome, plus unmodified Chromium and WebKit fallback. Include one compatible assistant session to test tool choice and answer quality. Report browser plumbing and assistant success separately.

| Scenario | Pass condition |
|---|---|
| MN 1, M-i 7:2 | The English retains all three bracketed additions. The citation opens `/read/mn1?from=p7-2#p7-2`. |
| Dhp 183 | Both root rows are present. A published gloss is labelled separately from story and repetition. Missing links remain explicit. |
| SN 43, sn43, SN 43:1, mn 1 | Group and specific references resolve correctly. Search returns reference matches alongside ordinary results where available. |
| Shared multilingual selection | Exact spans stay distinct from surrounding rows. Changed digests produce a stale result. Missing translations are disclosed. |
| Long commentary | Bounded retrieval and continuation have no skipped or duplicated rows. Cancelling a request stops work in the tab. |
| Quote verification | Exact, normalized, repeated, unavailable and unmatched quotes remain distinct. |
| Page lifecycle | No duplicate registrations after takeover, navigation, tab restoration or back/forward. No calls from closed surfaces. |

Run existing agent, local MCP, discovery, preview, handoff and Home tests. Repeat accessibility and first-load checks at desktop, tablet and mobile sizes. Proposed budgets are under 1 KiB gzip for the capability check and no measurable change in layout shift. Investigate a repeatable median first-paint or takeover regression above 5% across 20 paired runs.

## 5 · Observe, release and reverse

1. Start disabled. Exercise local fixtures, then a staging origin. Check current browser eligibility before considering origin-trial enrolment. No user needs to change settings for ordinary access.
2. Enable a limited pilot on MN 1 and Dhp 179–196. Restrict registration by page, keep API publication checks intact, and verify the same scenarios on live URLs. Expand to all reader pages, then Home, Search and Library after successful review. Keep clips separate.
3. In Admin → Agents experience show controlled probe results first. Separate browser support, registration, execution, citation correctness and assistant task success. Existing HTTP delivery counts cannot identify WebMCP use. Never infer unique users or bots from those calls.
4. If production usage measurement is warranted, add a separate optional, opt-out-aware aggregate contract following `tools/observability/contracts/agent-delivery.mjs`, its tests, ingest and `tools/narration-admin/src/Agents.tsx`. Limit fields to release, tool enum, coarse outcome and latency bucket. No prompts, URLs, references, quotes, selections, IDs or raw errors. No browser telemetry before preferences are known. Show unavailable data as unavailable.
5. Disable on privacy leaks, unexpected mutations, wrong citations or reproducible reader regressions. Turn off the loader, refresh cached HTML and confirm normal pages and APIs still work. Already-open pages may retain registrations until navigation. For urgent server enforcement use a dedicated, revocable WebMCP request path if required before broad launch.

**Ship gate** — All deterministic scenarios pass, zero private data disclosures, a real assistant successfully retrieves and cites MN 1 and Dhp 183, and the fallback experience remains intact. If no compatible assistant is available, report browser-only validation and keep the pilot limited.

## 6 · Optional reader context

The most useful additional question is “What does the commentary say about the passage I just selected?” Pilot one explicit action, **Share selection with assistant**, in the existing selection overflow. This is a separate design decision after the public pilot.

Use `lib/reader/browser_reader.dart` and the existing selection-link builder to publish an in-memory, short-lived, one-use snapshot of a public passage. Show what will be shared and explain that a compatible assistant in the tab can retrieve it. Expose `tpr_web_selection` only during that grant. Retrieve validated evidence through the same adapter. Revoke on use, timeout, selection change, navigation, tab switch or dismissal. Reject stale in-flight responses. Never include private annotations or quietly substitute the whole document. Keep ordinary quote sharing intact.

Defer dictionary integration, write actions, generated papers and changes to Bhante's hosted MCP service. Each needs a separate review of data coverage, permissions and ownership.
