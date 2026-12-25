# A continuous reading experience
## Implementation plan · four-document pilot

**Goal** — Follow a shared link and begin reading immediately. Flutter starts after the HTML has painted, then takes over at the same passage when it is ready and the reader is idle. A person can finish the text even if the application never starts.

### 1 · Match the first screen

- [x] Use the reader’s local typefaces, paper colors, text scale, translation hierarchy, margins and spacing. Respect the saved appearance and explicit link settings.
- [x] Match desktop and mobile reader controls and spacing. Keep them functional, preserve readable semantic markup, links, sharing and accessibility. Remove the ordinary startup button and spinner.

### 2 · Start Flutter quietly

- [x] Make automatic activation the default for the four local pilot routes. Start once after visible HTML paint. Defer when hidden or when reduced data is requested.
- [x] Preserve an explicit opt-in path for data saving and a quiet retry after startup failure. Keep HTML available without JavaScript, on network failure and when the release cannot be verified.

### 3 · Coordinate interactions and takeover

- [x] Keep scrolling, touch selection, copying and links responsive throughout startup. Carry an early request for a Flutter control into the active reader exactly once.
- [x] Wait for the requested text, fonts and stable visible geometry. Recheck the latest passage and relative offset after scrolling, resize and rotation. Hold during gestures, selection or menus. Preserve URL, tab, script, language order, highlights and history. Never start narration on arrival.

### 4 · Verify the experience

- [x] Compare screenshots before and after takeover on phone and desktop in light and dark themes. Check all four documents, slow and warm loads, skipped and failed startup, selection, rotation and early interaction. Record time to text and takeover, alignment and remaining visible differences.
- [x] Recheck direct links, native fallback, sharing across revisions and release recovery. Document commands, limits and device checks. Leave production unchanged.

The working build is local. Keep explicit-start and Flutter-only modes for comparison. Social card artwork, wider publication and live rollout are separate work.

## Local verification · December 24, 2026

The local preview server and frozen release server now start automatically. The packaged static deployment and production activation stay separate. Explicit request, preload and Flutter-only comparison modes remain available.

The first screen uses the local Gentium and translation fonts, a responsive library and reading toolbar, and the existing early paper selection. HTML keeps native links and selection. Library and Appearance queue one action. The last choice wins. The switch waits for a visible target with stable geometry across frames, at least 320 ms of quiet after interaction, and release of selection and menus. The document remains readable if startup fails.

### Measurements

One Chromium run per scenario on this Mac. Times are elapsed from navigation to the HTML paint marker and verified Flutter handoff. The HTML marker is a double animation frame with a visible target. It is an approximation and local fonts may still be loading. Service workers were blocked.

| Scenario | HTML | Flutter |
| --- | ---: | ---: |
| MN 10 phone, 4 Mbps, 80 ms simulated delay, cold | 188 ms | 14.33 s |
| Same address on reload | 175 ms | 0.92 s |
| MN 10 phone, 120 Mbps, 10 ms delay, cold | 61 ms | 1.92 s |
| SN 56.11 desktop, same fast profile | 36 ms | 2.02 s |

All four passages were within 2 CSS pixels of the intended HTML inset. Flutter reported zero leading offset on the stationary links. Daily Chanting moved from p5-1 to p600-1 during startup and retained p600-1 after rotation. One-pixel tolerance prevents rounding at the end of the previous paragraph from changing the anchor.

Compared light and dark desktop and phone captures in `build/reader-ready/automatic`. The text columns align closely. The app replaces the short library with the full tree, adds toolbars and sometimes shows the first-use word hint. Paragraph spacing and wrapping can still shift with fonts, saved layouts and scripts. These tests establish passage continuity, not pixel identity. Physical phones, accessibility technology and production delivery remain unverified.

Verified reduced data with an early Appearance tap, hidden-tab resumption, held selection, touch copying and bilingual sharing, disabled JavaScript, failed support script, invalid manifest, multilingual columns and stacked views, browser history, legacy and native route parsing, and exact → recovered → exact highlighting across local translation replacement and rollback. German is a test fixture. No paid audio generation or public deployment.

### Reproduce locally

Run from the repository root with the exported pilot data and dependencies.

```sh
export PATH="$PWD/build/sdk3385/bin:$PATH"
export PREVIEW_ROOT=build/reader-preview
flutter test --no-pub tools/reader_cloud/{reading_address,indexing_pilot,native_link}_test.dart -r expanded
python3 tools/reader_cloud/build_web.py --reading-preview
for test in automatic_handoff_test study_view_test reading_address_test reading_page_test discovery_test legacy_links_test route_handoff_test browser_history_test pilot_resilience_test pilot_release_test
do
  node "tools/reader_cloud/$test.cjs" || exit 1
done
ONLY=phone KBPS=4000 LATENCY=80 node tools/reader_cloud/automatic_handoff_test.cjs
AUTO_HANDOFF=1 ENGINE=chromium CHECK_SHARE=1 node tools/reader_cloud/preview_selection_check.cjs
AUTO_HANDOFF=1 ENGINE=webkit node tools/reader_cloud/preview_selection_check.cjs
PORT=8770 KBPS=120000 LATENCY=10 node tools/reader_cloud/reading_preview.cjs
```

The WebKit run used the installed Playwright WebKit executable override. The release test switches a local build pointer and restores the original translation. Rebuild frozen releases after changes to preview assets.
