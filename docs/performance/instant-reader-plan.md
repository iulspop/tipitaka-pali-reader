# TPR web · First-load implementation plan

**Proposed for review · 25 December 2026 · Baseline 42eff0e15ef51f6b**

[System design presentation](instant-reader-design.pdf) · [Browser trials](instant-results.csv) · [Interactive comparison](instant-reader.html) · [Server trials](volume-window-results.csv)

## Decision and scope

Deliver two independent changes. First reduce work per long passage request. Then make first-visit Home useful immediately for people who know a reference or Pāḷi title. Keep automatic Flutter takeover on document pages. Preserve existing links, the reader’s appearance, saved tabs and the normal return path.

**Success means** a new reader can type “MN 10”, open the correct text and keep reading while Flutter starts. A returning reader should reach their saved context just as quickly as today. The first pilot covers web only. Full-text search, audio, downloads, notes, bookmarks, clip creation and tab management remain in Flutter. Existing HTML selection and sharing stay available. No second persistent workspace.

## Evidence and limits

Local medians from three fresh runs per version and engine, 8 Mbps shared bandwidth and 80 ms simulated response delay. The prototype uses the real public title catalog, an automated query and click, and a pre-rendered MN 10 response. Times are cumulative from Home navigation. No human reading time or live server work is included.

| Signal | Chromium desktop | WebKit phone viewport |
|---|---:|---:|
| Current Home reports ready | 7.95 s | 8.20 s |
| Prototype input handler ready | 204 ms | 212 ms |
| MN 10 result after two frames | 269 ms | 274 ms |
| MN 10 preview paint marker | 529 ms | 596 ms |
| Flutter verifies passage | 8.51 s | 8.79 s |

Home ready and passage visible describe different events. The experiment does not establish a speedup for Flutter itself. Only MN 10 was wired end to end. The ~122 kB compressed prototype embeds its data. Splitting the catalog into a separate file introduces a request and must be measured again. The WebKit runs used a desktop host. Actual iPhones and Android phones are release checks.

In a separate Node test of the Dhammapada commentary, the middle passage used 10 pack reads and 2,000 rows versus 86 reads and 17,034 rows. Median local assembly and rendering fell from 68.3 to 8.5 ms. This excludes metadata generation, Worker startup and network latency. The lab used full-work revision hashes computed in advance. Only the tested first, middle and last responses were proven byte-identical.

## Architecture and contracts

### One release, two small derived assets

Generate both assets from the validated public catalog and packs in `tools/reader_cloud/build_routes.cjs`. Include the schema, content revision, byte length and digest of each output in the matching release resources. Write the reader index reference before finalizing the shell and service-worker identities in `build_web.py`. Keep the download URLs content-addressed. Never use a new index with an old release. Retain the previous release's assets for rollback.

| Asset | Fields | Consumer and fallback |
|---|---|---|
| Public title index | Format version, release revision, ordered tuples of canonical work key, display reference, Pāḷi title | Eligible Home visits only. Verify bytes before use. Fall back to Flutter on mismatch or fetch failure. |
| Volume metadata | Revision, work key, total rows, ordered block IDs, first and last passage coordinates, cumulative row counts, full per-language revision hashes | Worker only. Load once per release or shard by volume if profiling warrants it. Fall back to full assembly on missing or inconsistent metadata. |

Use existing public routes and storage. No new database or user account. Pin resource identities to the same corpus release. Regenerate metadata whenever text, translation, ordering, cleanup rules or passage IDs change. Never include a user's notes, queries or bookmarks in either asset.

### Request dispatch

1. Let the existing routing layer resolve legacy addresses, native app links, search, shared selections and representation requests first. Only a plain online `/` navigation can start early Home. Keep the normal index response cacheable across users. Choose the path locally before starting downloads.
2. On an eligible first visit, paint the themed Home with the normal omnibox. Load the compact catalog. Queue input during fetch and display a clear loading state. Debounce or cancel stale result updates. Let a result follow its ordinary canonical address. A real navigation keeps browser Back, modifier clicks and opening in another tab available.
3. Start the regular reader immediately for returning sessions, an existing controller or cached app, unknown storage state and offline launches. Saved layouts and other reader settings retain priority. Respect data-saving preferences. Keep script-free Library and Search links usable.
4. On a document link, render the current HTML preview and start Flutter underneath it using the existing policy. For a qualifying long passage, use the server window below. Direct links never download the Home title index. Preserve the URL, language options, highlights and in-page position.

### Server window algorithm

Initial eligibility is HTML for an indexed long volume above 1,200 rows with one valid server-visible `from` anchor and the default Roman Pāḷi and English view. Start with the tested volume. Explicitly exclude ranges, marks, recovered quotes, alternative editions, extra layers, guides and nondefault settings. Plain canonical pages, fragment-only links, crawler representations and exports retain the full path. URL fragments never reach the server. Do not vary behavior by user agent.

- Resolve the anchor using ordered paragraph and line coordinates. Validate actual membership in the decoded rows. Preserve existing invalid-address behavior.
- Start with five nearby blocks, shifted inward near either end. Verify every pack through the existing store. Use real cumulative row counts to guarantee 120 rows on both sides plus the continuation neighbor wherever available. Expand within a measured read budget, then fall back to full assembly. Five blocks is a tested starting point, never a correctness rule.
- In `route_store.cjs` reuse the existing subset argument. Pass total row count and global start offset separately to `reading_page.cjs` so title promotion, grouping, excerpt thresholds and continuation links use true document boundaries. Supply full-work hashes from the pinned metadata. A subset digest must never identify a complete translation.
- Keep the original page map, app link, library neighbors, canonical URL, status, cache policy and robots directives. Do not store personalized or shared-selection HTML in a public cache. Test byte equality against the reference renderer with identical shell and metadata.

### Home and handoff

Use the current Home layout, type scale, theme and keyboard shortcuts. Show exact references before prefixes and title matches. Use the existing reference rules in `lib/reader/library_names.dart` as the reference behavior and share fixture cases with JavaScript. Retain original accents for display. Render text nodes and allow only registry-derived destinations. Avoid a remote query on each keystroke. Keep “Search all passages” available for English titles, unmatched input, full-text and advanced queries.

The prototype waits for a result click before loading Flutter. Production must still serve people who linger on Home. Trial the following policy against immediate background startup.

- With active input, keep HTML in charge. After a short idle period on Home, tentatively 1.5 s, begin Flutter once. Start immediately on an explicit app-only action. Respect reduced data and visibility. Cancel the idle timer when navigating. Gate the current DOM-ready preloads in `startup.js` too. Measure wasted bytes if an early click interrupts an in-flight bootstrap.
- Do not replace a focused input, open result list, composition session or keyboard selection. Preserve the query in memory until it is consumed or cleared. On explicit full search, pass the query and caret directly to the same-page Flutter search controller. Acknowledge before retiring HTML. No query in diagnostics or a new URL without deliberate submission. Support Escape, keyboard arrows, Enter, tap and screen readers.
- Reuse `reading_preview.js`, `lib/reader/browser_reader.dart` and `preview_handoff.dart`. Add a versioned navigation token and action sequence. Capture the latest work, anchor, row fraction, active layers, selection state, pending action and focus owner. Never use a pixel offset alone. Invalidate the token on navigation or history restoration.
- Flutter resolves the same release and visible row, holds through pointer, scroll, selection, composition or sharing activity, and confirms stable geometry. Recheck the token and latest cursor immediately before switching. Expose only one focusable surface. Consume an acknowledged action once, clear canceled actions and reject stale callbacks. Distinguish a handoff acknowledgement from a completed action.
- On engine failure, stale data or timeout keep the readable HTML or search form, an explicit retry and ordinary links. On Back or page-cache restoration reconcile the address and existing session before starting another engine. Never duplicate a history entry, bookmark, public clip or audio request.

## Work sequence

Each row is independently reviewable. Effort ranges are planning estimates for one engineer, including test work. They exclude time waiting for device access or field samples.

| Order | Work and ownership | Exit condition | Effort |
|---|---|---|---:|
| 0 | Performance and observability · define signals, control cohort, test matrix and independent switches | [ ] Reproducible baseline, opt-out test and rollback rehearsal | 1–2 days |
| 1 | Build and Worker · generate metadata, select blocks and preserve output through `routes.cjs` | [ ] Golden responses match, read savings verified, deploy independently | 2–4 days |
| 2 | Web build and search · package early catalog and implement matching, keyboard and accessible results | [ ] Every key resolves, fixture rankings match, release mismatch falls back | 2–3 days |
| 3 | HTML and Flutter · integrate Home, intent transfer, idle timing and recovery | [ ] All takeover and return tests pass on both mobile platforms and desktop | 3–5 days |
| 4 | Release engineering · canary one flag at a time, compare distributions, verify recovery | [ ] All launch gates pass or affected switch is off | 1–2 days |
| Later | Extend Library and section links in HTML, evaluate smaller fonts separately | [ ] Require evidence of remaining delay and script coverage before expanding scope | Separate estimate |

**Allow 9–16 engineering days for the core work.** Work on the title index can proceed alongside the Worker change after baseline capture. Launch Home only after the handoff contract is verified. A font experiment is independent and optional.

## Acceptance and measurement

All thresholds below are proposed pilot gates. Revisit after measuring the unchanged control. Test the same build, route, viewport and bandwidth for comparisons. Log p50 and p75 with counts. Run at least 20 fresh and 20 warm visits per key profile before using percentiles to decide. Retain failures and timeouts in the denominator.

| Check | Proposed gate |
|---|---|
| Fresh 8 Mbps / 80 ms, Chromium and WebKit | p75 functional title search ≤400 ms, automated Home → visible MN 10 ≤1 s, first search payload ≤150 kB compressed |
| Local long-volume test | Identical HTML and headers on eligible paths, ≤12 pack reads at the middle fixture, tested fallback for irregular boundaries |
| Existing users | p75 warm Home and direct-link handoff within 10% of matched controls, no title index on bypass paths, no duplicate engine |
| Interaction integrity | No lost input, duplicated actions, wrong work, missing highlight or wrong passage. Same visible anchor and ≤5 CSS px drift on stationary matched-font fixtures. |
| Live pilot | Measure user-perceived timings separately from synthetic timings. Require faster search readiness, stable completion and error rates, and no tracked regression before expanding. |

Extend the existing reporting pipeline in `tools/observability/reader.js` and its closed event contract. Keep `preview.paint`, `preview.handoff`, `preview.intent` and `reader.start`. Add bounded signals for search handler readiness, first rendered matches, action completion, fallback reason and volume read count. Measure handler readiness only when matching actually works. Use navigation-relative timings in each document. Measure Home-to-passage across navigations in the test harness, never by subtracting two different page clocks. Do not add a cross-page user identifier. Exclude raw text, queries, URLs, selections and passage identifiers. Use the existing reporting preference and verify silence when disabled.

### Verification checklist

- [ ] Rebuild the release using the documented project process. Run the commands below from the repository root with the release assets and Playwright dependencies available. The lab scripts are isolated experiments, not production switches.
- [ ] Add golden comparisons for first, middle, last, block seams, long paragraphs, tiny final blocks, invalid and missing anchors, stale revisions, disabled JavaScript and failure of each optional resource.
- [ ] Verify all published keys and representative accents, references, ranges and collisions. Test English and secondary translations, all script choices, Daily Chanting, saved textual variants and legacy/native addresses on their existing paths.
- [ ] Cover typing during takeover, slow composition, canceled actions, text selection, copying and sharing, tablet rotation, resizing, browser Back/Forward, restored tabs, offline return, reduced data, blocked storage, partial upgrades and rollback.
- [ ] Exercise iPhone Safari and Android Chrome on real devices, both themes, VoiceOver or TalkBack, desktop keyboard-only use, and slow 4 Mbps as well as 8 and 60 Mbps profiles. Compare anchor geometry before/after. Use stubbed audio and sharing endpoints.

```sh
RUNS=3 node tools/reader_cloud/instant_lab.cjs chromium
RUNS=3 node tools/reader_cloud/instant_lab.cjs webkit
node tools/reader_cloud/volume_window_lab.cjs
node tools/reader_cloud/full_routes_test.cjs
CHECK=1 REPEAT=1 node tools/reader_cloud/startup_lab.cjs webkit short base phone check-webkit
CHECK=1 node tools/reader_cloud/startup_lab.cjs chromium passage base desktop check-passage
flutter test test/reader/cloud_corpus_test.dart test/reader/workspace_test.dart
```

### Rollout and rollback

1. Ship compatible metrics first. Keep proposed switches `volumeWindow` and `earlyHome` off by default. Preserve the current renderer, startup code and previous release assets.
2. Validate one commentary internally, then expose the window to a small route allowlist. Expand by verified volume after comparing Worker CPU, reads, response time and correctness. Avoid producing full comparison responses for every live request.
3. Start early Home internally. Ramp through 5%, 25% and 100% of eligible fresh sessions only when gates hold. Use session-local assignment independent of diagnostics. Report sample sizes and hold if the evidence is sparse. Do not infer a win from rollout duration alone.
4. Any wrong passage, lost selection, duplicate side effect, disclosure of private data or broken offline return stops that rollout. Disable the affected path, restore the last known shell/Worker when needed, and verify with both an existing service worker and a fresh profile. Avoid clearing reader data. Retain the other change if independently healthy.
5. Publish results by engine, cold/returning status and route class. Retire fallback code only after a separate compatibility review.
