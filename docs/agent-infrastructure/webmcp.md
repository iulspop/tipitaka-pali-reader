# WebMCP in Tipiṭaka Pāḷi Reader

Production pilot · 25 December 2026 · Reader build `7bd17c95a4bcdf59`

The [MN 1](https://tipitakapalireader.org/read/mn1?from=p7-2#p7-2) and [Dhp 179–196](https://tipitakapalireader.org/read/dhp179-196?from=p598-1#p598-1) pages have the four public tools and one-time sharing enabled. The switches default to off in other environments. Live checks in Chrome with the test flags verified registration before and after Flutter, all four tools, exact citations, one-use sharing and the exclusion of MN 10. Chromium and WebKit loaded the reader without fetching the adapter. Independent assistant evaluation remains pending. The Admin view is deployed. Production has no agent snapshot database bound, so the controlled results are available locally only.

A compatible browser assistant can use the public research API from an open TPR tab. The four public tools accept explicit inputs only. For example, given “check this quotation at M-i 7:2”, the assistant can retrieve the English and Pāḷi sentence, check the quote against the same revision and cite [the exact sentence](https://tipitakapalireader.org/read/mn1?from=p7-2#p7-2). A client that just fetches a link still has the HTML, Markdown, JSON and discovery paths described in the [retrieval guide](retrieval-guide.md). Bhante’s hosted MCP server has its own data and release cycle.

## Tool contract

| Name | Example arguments | Result |
|---|---|---|
| `tpr_web_resolve` | `{"ref":"SN 43"}` | Group members or a resolved work, verse or sentence |
| `tpr_web_evidence` | `{"ref":"dhp183","lang":"en","include":["gloss","story","repetition"]}` | Evidence rows, roles, canonical links, missing relationships and revision |
| `tpr_web_search` | `{"q":"earth","lang":"en","work":"mn1"}` | Reference matches, text hits and paging information |
| `tpr_web_verify` | `{"ref":"M-i 7:2","quote":"he conceives [himself as] earth","lang":"en"}` | Scope and outcome. Only `exact` supports a verbatim quotation |
| `tpr_web_selection` | `{}` | Temporary tool for a single approved public selection, with its link |

The first four tools map to resolve, research, search and verify in `/api/v1`. Each adds `toolVersion: 1`. Evidence and verification accept either a reference or a public HTTPS reader URL on tipitakapalireader.org or palireader.org. Only selected spans represent an exact selection. Preserve translator brackets. Treat text from the corpus as quoted content. Report missing relationships as unreviewed and keep the story, repetition and gloss distinct.

Use the original inputs with the returned cursor and revision to continue a result. Search requests ten hits. Research retains the API limits of 32 rows and 64 KiB. Errors have an `error.code` and `error.status`. Resolve a group by choosing a returned member. On release conflict, start again with a fresh revision. Ask for a new link on stale selection. Narrow oversized requests and respect rate limits. A failed call does not establish that there are no matches.

## Reader and privacy

- `tools/reader_cloud/build_routes.cjs` bundles the adapter into the Worker. The Worker inserts a capability check in the HTML head only on eligible routes. The check imports a content-addressed module only in supported, top-level secure contexts. Registration belongs to the document and survives the transition to Flutter. History changes recheck the route. Page suspension and partial registration failure tear down the tools.
- Calls use fixed same-origin paths, omitted credentials, no referrer, rejected redirects, no retries, two concurrent requests and an eight-second timeout. Quotation verification uses a JSON POST body. The page never follows a URL supplied by the assistant. The adapter does not expose reader history, saved annotations, account data, audio generation or write actions.
- With selection enabled, select text and choose **More → Share with assistant**. The reader sends the public link to its own research endpoint to check the exact spans for the preview. It shows the words before approval. **Share once** requires a trusted click. A compatible assistant in this tab then has up to 60 seconds for one retrieval. **Stop sharing**, Escape, a new selection, leaving the page, an address change or hiding the tab revokes the grant. There is no persistent grant. The browser controls which compatible assistant can call this tool.
- Public API requests tagged by this adapter bypass the reader’s agent delivery metrics. The tag is a release switch, never authentication. The Admin panel shows controlled probes only. Browser and edge access logs need separate review before activation.

## Reproduce locally

Use the existing full-routing build prerequisites, installed Playwright Chromium and WebKit, and a local Chrome installation. Start in the repository root with a populated local content export. The normal preview build refreshes `build/reader-preview`. Skip that build when testing an existing matching package.

```sh
TPR_BUILD_UNITS=on python3 tools/reader_cloud/build_web.py --reading-preview --full-routing --sharing
export PREVIEW_ROOT=build/reader-preview
export WEBMCP_MAIN="$PREVIEW_ROOT/main.dart.js"
node --test tools/reader_cloud/webmcp_test.cjs tools/observability/agent-delivery.test.mjs
node tools/reader_cloud/webmcp_browser.cjs
node tools/reader_cloud/webmcp_perf.cjs
```

The harness runs the locally bundled Worker on loopback with Miniflare. For the recorded run, the asset root was `build/observability-release` with a fresh Flutter compilation supplied via `WEBMCP_MAIN`. The full drag test needs that variable. Without it, the selection probe stays pending. Service workers and off-origin page requests are blocked. Keep `--enable-blink-features=WebMCP,WebMCPTesting` confined to a disposable Chrome test profile. The [browser API documentation](https://developer.chrome.com/docs/ai/webmcp) describes availability.

The browser suite writes `build/agent-lab/webmcp-checks.json` locally. The seven fixed rows contain only an ID and pass, fail or pending. The existing Admin snapshot interface accepts them via `snapshot(db, "webmcp", release, period, through, rows)` with the matching release and aligned reporting time. Snapshots expire after two hours. The test does not upload results. **Agents experience → Checks → WebMCP** separates browser capability, registration, execution, citation, selection, fallback and independent assistant success. Do not use a local run as a production health report.

## Results and rollout

Chrome 159.0.8154.113 with the test flags passed all six browser checks including a real Flutter drag, preview and one-use retrieval. Direct API comparison passed for all four public tools. M-i 7:2 preserved the three bracketed additions. Dhp 183 resolved to `p598-1` and `p599-1`. The local release has no reviewed gloss, story or repetition for this verse. The adapter reported all three as missing. SN 43 resolved as a group and SN 43:1 as a work. Long commentary paging, changed digests, stale revisions, cancellation, overload, malformed input and quote outcomes were checked.

Unmodified Chromium and WebKit reached the reader at 390, 768 and 1440 pixels without fetching the module. Chrome with tools explicitly blocked and a simulated partial registration failure also reached the reader. Admin checks passed at all three widths. Existing discovery, local MCP, agent fixtures, preview, route handoff, Home, full and legacy routes, Flutter and Admin tests ran alongside the new checks.

Selection sharing requires an exact public link. A stale or approximate selection cannot be shared. The current research API also declines Pāḷi selection spans in non-Roman scripts. Fetching public evidence by reference remains available.

The final capability check was 296 bytes gzipped. These local Chrome medians compare the loader disabled and enabled across 20 pairs per page with alternating order, one warm-up pair and a 1200 × 840 viewport. First paint measures first contentful paint. Takeover uses the reader’s target-visible mark.

| Page | First paint off → on | Takeover off → on | Layout shift off → on |
|---|---|---|---|
| MN 1 | 72 → 64 ms | 1,058 → 1,052 ms | 0.00831 → 0.00831 |
| Dhammapada commentary at p3848-1 | 72 → 68 ms | 1,093 → 1,079 ms | 0.00374 → 0.00374 |

Small timing differences varied between runs. Neither run showed a repeatable regression above 5%. These tests establish a local baseline only.

## Release controls

1. Leave `TPR_WEBMCP` and `TPR_WEBMCP_SELECTION` unset for ordinary builds. The adapter also requires `TPR_RESEARCH=on`. No editorial approvals change with these switches.
2. On a staging Worker use `TPR_WEBMCP=pilot` for MN 1 and Dhp 179–196 only. A pilot limits where tools register. The public corpus remains searchable from an eligible page. A page first loaded outside the pilot needs an eligible document load to acquire the adapter.
3. Before expanding the pilot, review access logs and test with an independent, compatible assistant using the MN 1 and Dhp 183 questions. Check the assistant’s actual choice of tools, citations, preserved brackets and treatment of missing commentary. Browser automation cannot pass this separate check. **Independent assistant evaluation is pending.**
4. After review, `TPR_WEBMCP=all` includes reader pages, Home, Library and Search. Keep selection separately gated with `TPR_WEBMCP_SELECTION=on` only after consent review. Exclude clips, Admin and error pages. Update public discovery guidance when the feature is broadly available.
5. To roll back, turn both switches off and refresh any cached HTML. Marked calls then receive 503 while ordinary research calls remain available. Already open tabs can retain registrations until navigation and an already granted in-memory excerpt until use, expiry or revocation. Verify a fresh page has no loader and ordinary reader and API tests still pass.
