# Permanent links for the Tipiṭaka
## Four-document implementation plan · 24 December 2026

Local implementation and rehearsal completed. See [the results and rollout gates](reader-routing-pilot-results.md) for measurements, reproducible tests and external checks. Checkmarks below cover the local deliverables only.

**Goal** — A reader shares a sentence. Someone else opens it on a different device after an editorial correction and sees the right passage in context. A search engine or research tool can retrieve and cite that passage without running Flutter.

Use the existing four preview documents as the release allowlist. Keep the resolver, renderer, navigation and search independent of the list. The research report in `docs/tpr-routing-research.pdf` supplies the rationale. This plan supersedes earlier proposals where they differ on export paths or translation identity.

| Pilot document | Acceptance scenario |
|---|---|
| SN 1.1 | Load a cold and warm link, follow another work, go Back and reload without duplicating tabs. |
| SN 56.11 | Parse the dotted identifier, switch Pāḷi scripts, add a second translation fixture, and preserve the requested order on a narrow screen. |
| MN 10 | Share the first 18 code points at p281-1. Find the question on feelings at p313-1 independently. Revise English and try the old link again. |
| Daily Chanting | Follow the old and new links to a late section. Scroll during startup, rotate, and keep the new position. No audio until Play. |

## 1 · Establish permanent addresses

- [x] Capture current URL, heading, range and preview behavior as regression fixtures. Extend `lib/reader/indexing_pilot.dart` and `tools/reader_cloud/indexing_pilot_test.dart`. Replace first-match lookup with reviewed work records, aliases, bounds and provenance. Keep the existing Daily Chanting path as an alias for `/read/chanting/daily`.
- [x] Define a typed parser and serializer with shared test cases across Dart, the HTML loader and server. Resolve work, language, optional source edition, passage, selection and presentation independently. Preserve dotted IDs, normalize escaping once and reject conflicting or out-of-range inputs.
- [x] Model one current translation per work and language. Keep revisions, source editions and display scripts independent. Use controlled fixtures for unreleased editions and languages. Keep the edition picker deferred.
- [x] Verify exact MN 10 versus MN 100, the Iti 43/44 correction and the two-work span of PTS M I 55 as resolver tests outside the publication allowlist. Return ambiguity explicitly.

**Exit** — Every supported URL round-trips to the same meaning. No work is selected solely by row order.

## 2 · Deliver the first complete reading path

- [x] Start with `/read/mn10/en#p313-1`. Generate full semantic HTML with stable anchors, visible credits, ordinary links and the appropriate theme. Extend the existing preview exporter and `tools/reader_cloud/reading_preview.*`.
- [x] Handle fragments locally and server-visible ranges through validated query parameters. Remove unconditional preview skipping for valid links with saved sessions, fragments or queries. Keep HTML readable during load and on failure.
- [x] Apply explicit script, primary and secondary language, layout and widths to this tab before saved preferences. Test `/read/mn10?script=sinh&primary=en&secondary=de&layout=columns&widths=40,30,30#p313-1` with a fixture. Preserve language order when columns stack.
- [x] Transfer the latest scroll anchor and relative position separately from the initial target. Switch only after Flutter paints the requested text. Respect ongoing selection. Repeat on all four documents.

**Exit** — With scripting disabled the passage is readable. With Flutter enabled no spinner replaces readable text and user scrolling survives startup.

## 3 · Share selections that survive edits

- [x] Add Copy quote with link, Copy highlight link and Share to desktop selection menus and mobile long-press. Keep ordinary copy intact. Include source and translation credit. Exclude notes and session state.
- [x] Encode an ordered range with unit, revision and grapheme-safe offsets in NFC Unicode code points. Convert DOM and Dart UTF-16 indices. Validate the proposed example `/read/mn10/en?from=p281-1&mark=0-18&src=r42#p281-1` against a test revision.
- [x] Resolve changed wording within the aligned passage using retained permitted text or reviewed migration data. Exercise splits, merges, omissions and repeated phrases. Highlight only a verified match. On ambiguity show the passage and explain why the exact selection is unavailable.
- [x] Keep highlights temporary and dismissible. Provide Open Graph cards using verified excerpts with a generic fallback. Support listening ranges without autoplay. Reserve exact revision URLs for retrievable snapshots. Video recording and hosting remain future work.

**Exit** — The old share works after replacing the translation. A quoted sentence never silently moves to a different occurrence.

## 4 · Integrate browser history, installed apps and old links

- [x] Coordinate browser and TPR tab history. Push deliberate jumps, replace settled cursor updates and restore Back or Forward without another push. Test duplicate tabs, restored sessions and concurrent windows.
- [x] Normalize legacy HTTPS, custom scheme, book/page, excerpt and query links. Keep sensitive excerpts out of redirects and logs. Preserve original intent through cold start and deduplicate platform deliveries.
- [x] Prepare platform declarations and association files from confirmed identifiers. Keep search, downloads and an explicit browser-only path outside app capture. Verify local routing with fixtures and record any dependencies on signing, legacy host ownership or real devices.

**Exit** — Old and new links resolve consistently in supported test clients. Record installed, absent and older-app outcomes separately. No forced relaunch loops.

## 5 · Publish for search engines and research tools

- [x] Generate linked library and collection pages, canonical work and language pages, reciprocal language alternates, structured metadata, sitemap and robots rules from one release. Keep experimental pages out of public indexing. Test real 404s and temporary failures.
- [x] Serve matching Markdown and JSON under `/text/`, plus versioned resolution and search operations. Include revision, attribution, rights, stable human links and surrounding context. Publish an agent guide, OpenAPI description and API catalog.
- [x] Use one grammar for advanced search across HTML, Markdown and JSON. Support language, scope, exact marks, phrase, concordance, sort and pagination. Keep typing local. Bound server work, verify hits and disclose truncation. Test cursor expiry across revisions.

**Exit** — A client can discover MN 10, find feelings, retrieve context and cite the same passage in HTML, Markdown and JSON without executing Flutter.

## 6 · Verify the release and recovery path

- [x] Run Dart fixtures, local export checks and browser tests with cold and warm caches, constrained networks, disabled scripting, failed startup and prior sessions. Compare time to visible target and scroll displacement against baseline. Use fake narration providers and assert zero generation requests on arrival.
- [x] Inspect message metadata and device routing. Record untested signed-app and actual messaging combinations explicitly. Measure manual events for resolution, first visible target, highlight outcome and handoff without raw quotes or search terms.
- [x] Build a versioned release, check dependencies and checksums, rehearse switching to a corrected translation and rolling back. Estimate publishing costs against the existing account. Record rights, domain, recovery and device checks required before launch.
- [x] Deliver a pass/fail matrix, reproducible commands, unresolved risks and an expansion recommendation. Keep production deployment, lifting noindex and publishing the full corpus separate from the local pilot.

**Completion standard** — All four local reading paths pass. Zero silent misroutes, false highlights, lost scroll positions in the tested handoffs or generation calls on arrival. Every unresolved external check has an explicit status.

## Implementation evidence · 24 December 2026

The registry matches the four release documents at 18, 46, 329 and 756 rows respectively. The Dart and Node parsers use the same valid and invalid fixtures. Flutter tests also compare the four reference-only records with the corrected catalog. The handoff test exercises local Chromium at a mobile viewport and blocks service workers. It replaces the fragment with p600-1 after a reader moves there from Daily Chanting p5-1 during startup. These checks cover basic routes and cursor handoff. They do not establish multilingual rendering, revision-aware selection, native behavior or production readiness.

Run from the repository root with the release corpus in build/content and the project Flutter SDK on PATH.

```sh
flutter test --no-pub tools/reader_cloud/reading_address_test.dart tools/reader_cloud/indexing_pilot_test.dart
node tools/reader_cloud/reading_address_test.cjs
python3 tools/reader_cloud/build_web.py --reading-preview
node tools/reader_cloud/route_handoff_test.cjs
```

### Multilingual views and quotation tests

The local publisher uses the same release as the Flutter client. The export contains Roman Pāḷi, sixteen converted scripts and English. The German test fixture covers one sentence each in SN 56.11 and MN 10 and stays outside published data. Columns use a 40/30/30 split in the test and stack on mobile. A pilot location owns the overrides. The script and layout preferences remain unchanged.

Single-language highlights use a text revision digest and NFC code-point range. A mixed selection uses a bounded list of passage, language, range and revision tuples in `sel`. The resolver accepts a single exact match within the aligned unit group. Ambiguous and withdrawn wording falls back to context. The replacement test injects a synthetic prior English revision, copies an actual preview selection and switches to the current release. It then adds a duplicate to verify that no false highlight appears. The browser fixture supplies the archive in memory. The local release rehearsal additionally retains a private prior translation on disk. Production retention requires rights review.

Run these additional checks after the export and build above.

```sh
node tools/reader_cloud/reading_page_test.cjs
node tools/reader_cloud/study_view_test.cjs
node tools/reader_cloud/quote_replacement_test.cjs
ENGINE=chromium node tools/reader_cloud/preview_selection_check.cjs
EXECUTABLE="$HOME/Library/Caches/ms-playwright/webkit-2370/pw_run.sh" ENGINE=webkit node tools/reader_cloud/preview_selection_check.cjs
```

To inspect the local publisher, run `PREVIEW_ROOT=build/reader-preview KBPS=120000 LATENCY=10 node tools/reader_cloud/reading_preview.cjs` and visit `http://127.0.0.1:8769/read/mn10/en#p313-1`. The static asset directory alone does not resolve dynamic requests. Leave the pilot unindexed. The social image currently uses the existing reader icon and the verified excerpt appears in the description.

### Local discovery check

Run `node tools/reader_cloud/discovery_test.cjs` after exporting the layers and building the preview. The local publisher serves `/library`, `/search`, `/llms.txt`, `/openapi.json` and `/.well-known/api-catalog`. Chromium with scripting disabled followed a search for “nature of feelings” to MN 10 p313-1. HTML, Markdown and JSON agreed on the wording. The test also checks the four works against the exported layers, Latin accent folding, Sinhala search, invalid input, missing works, missing release data and HTTP 409 after a revision change.

The publisher builds an in-memory word index per script and matching mode for this small allowlist. Phrase matching compares consecutive words. Concordance offsets count NFC code points with an exclusive end. A list returns one result per passage and language. Public deployment still requires a scalable index, approved rights and credits, and a separate decision to lift noindex. The original native installer at 8ed2ce5 offers 22 translation packages. Only English is in the real pilot export.

### Browser history and installed apps

The pilot uses the browser's history state to identify a TPR location. Each window keeps its tab trail in session storage and starts from the existing saved session when available. Bookmark and preference storage remains shared. Tab changes push entries, settled scroll positions replace the current entry, and browser traversal selects the matching tab and trail position. A closed or evicted entry falls back to reopening the public link. The private pilot does not assign public URLs to unpublished works.

The local publisher accepts old shortcut links, the reader query, and original book/page references. It validates the page pack digest and requires a unique Pāḷi row for an excerpt. Unresolved pages or excerpts return a local error instead of choosing a nearby text. The redirect carries only the reviewed address. It excludes notes and excerpts and sets no-referrer and no-store. At launch the legacy host operator must also suppress query logging before requests reach the resolver.

| Environment | Evidence and outstanding work |
|---|---|
| Browser without app | Chromium exercised HTML, Flutter, tab creation, Back, Forward, reload, concurrent windows and the explicit browser route. |
| Installed app | Local Dart tests verify custom protocol and HTTPS normalization and duplicate deliveries. The native reader opens the passage and offers the browser for advanced views. Test signed iOS, macOS and Android builds on devices before enabling capture. |
| Older app | Existing custom protocol remains available. An older application may ignore new routes. No automatic custom-scheme launch. Test older builds separately. |
| Platform ownership | Review artifacts only in `build/reader-associations`. Verify the Apple application prefix against the signed entitlements. Android requires the release certificate fingerprint in `ANDROID_RELEASE_SHA256`. No association files published. Confirm control of the old host and Windows registration separately. |

```sh
flutter test --no-pub tools/reader_cloud/native_link_test.dart -r expanded
node tools/reader_cloud/associations.cjs
node tools/reader_cloud/legacy_links_test.cjs
node tools/reader_cloud/browser_history_test.cjs
node tools/reader_cloud/route_handoff_test.cjs
```
