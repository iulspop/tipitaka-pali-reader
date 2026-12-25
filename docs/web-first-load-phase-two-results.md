# TPR web · Faster returns and readable links

Local decision record · 22 December 2026 · redesign/reader-workspace

**Keep the two asset deferrals as a web release candidate.** They saved 999,799 compressed bytes and five seconds on the first visit. Keep ordinary conditional requests for the corpus. Keep the HTML route private and load Flutter only on request. No deployment, native release, public routing change, paid synthesis or added production measurement.

## What readers experience

Chromium p75 at 1.6 Mbps, in seconds. Eight independent cold and warm pairs per build and screen. Each run measures from navigation through the verified screen or interaction, including time spent checking pixels.

| Milestone | Control | Deferred assets |
|---|---:|---:|
| Home readable | 37.253 | 32.217 |
| Home More menu working | 37.696 | 32.666 |
| Return home readable | 0.973 | 0.957 |
| Return home menu working | 1.421 | 1.407 |
| SN 1.1 bilingual text | 37.559 | 32.555 |
| SN 1.1 Evaṃ definition visible | 38.458 | 33.455 |
| Return SN 1.1 text | 1.137 | 1.109 |
| Return SN 1.1 definition | 1.410 | 1.379 |

Home used **6.164 MB** at first text and **6.243 MB** by first interaction. The 6.216 MB target applies to first text. A separate observation through 30 seconds after text counted 7.649 → 6.649 MB at home and 7.719 → 6.719 MB on SN 1.1, including worker traffic. Zero unrequested search shards. One end-to-end 256 kbps home visit still took **195.233 seconds** to show text, 195.708 to interact, 1.121 and 1.580 on return, 0.823 and 1.250 offline. A full Flutter cold start remains impractical on that link.

## Decisions

1. **Keep conditional validation.** A read-only check of the live manifest returned no-cache with an ETag. A matching conditional request returned 304 with zero body bytes in 106 ms. The older local benchmark sent 478,309 bytes again. Its 3.65 s warm result cannot establish a production regression. The pinned build saved only 36 ms in one 1.6 Mbps comparison and about 90 ms across three fast pairs. It requires a coordinated shell release for each corpus change. Leave it disabled. No independent background refresh or new release protocol. A stale shell cannot discover new-only links through a pinned manifest.
2. **Defer Literata and individual guides.** Replace the 485 KB startup bundle with a 9,637 byte directory. First Daily Chanting use fetched 25,032 bytes. The largest guide is 106,666 bytes. Allow about 0.21 s for Daily at 1.6 Mbps or 0.86 s at 256 kbps including one response delay. A saved Literata selection still pays for the font at launch. A new selection or full dictionary can incur roughly 0.52 MB, about 2.6 s transfer at 1.6 Mbps. Picker opening starts the load. The small mobile definition met the timing gate. Full dictionary, footnote and picker latency still need device review. A never-opened guide may be unavailable on a new offline install. Preserve previously cached bundles. Keep these switches opt-in pending those tradeoffs.
3. **Keep on-request HTML private.** SN 1.1 at 7,775 bytes was readable at p75 **157 ms** at 1.6 Mbps and **359 ms** at 256 kbps. Prewarming after paint barely changed cold results and slowed 256 kbps returns from 360 to 797 ms. A separate same-path Flutter control showed the passage at 37.686 s and definition at 38.565 s. On request, the HTML appeared at 0.152 s, the tap was at 0.330 s, Flutter text at 37.746 s and definition at 38.628 s. This pilot uses the original asset set. It still shows Flutter's loading state during handoff. It helps people who just want to read.
4. **Hold renderer changes.** Main JS and Chromium CanvasKit cost 1.301 and 2.184 MB gzip. Generic CanvasKit costs 2.881 MB. Node Brotli quality 6 gave 1.157, 1.895 and 2.578 MB respectively. These are local file sizes. Actual edge encoding, browser CPU and compile costs need device traces before any runtime switch. Fast-link first Flutter frame for the candidate took 1.812 s in Chromium and 1.519 s in WebKit in one compatibility run. The first frame can still be a spinner.
5. **Next investigate the catalog.** A cold trace had sequential 478,309 byte manifest and 446,937 byte catalog requests taking about 4.8 s together. The catalog alone delivered 1.61 Mbps over 2.22 s, consistent with the configured shaper within chunk rounding. Benchmark a smaller verified startup directory before changing the release format. No catalog rewrite in this milestone.

## Checks and limitations

- Apple M4 Pro, macOS 26.7.3, local Flutter 3.38.5, Playwright Chromium 159.0.8154.6 and WebKit 27.2. Phone-sized 390 × 844 browser contexts. No physical Safari or Android evidence. One shared body bandwidth budget per visitor, 80 ms per response, gzip where applicable. Concurrent runs used independent servers. No DNS, TLS, radio or device CPU simulation. Browser caches and real worker installs count. A warm visit follows the interaction immediately, so some previous work may still be in flight.
- The control was frozen from the existing local reader-site. Main JS SHA-256 prefixes were c0884f5508d58bf7 for control, 3ddc3fe5a7b5b377 for the measured candidate and f9ba512a57654019 for the indexing pilot. Samples below precede a final change limiting legacy fallback to the requested guide and keeping eager native reads synchronous within their existing tasks. The rebuilt bc506a6be826f1ed passed fast cold, warm and offline checks on both screens, with 6,163,928 bytes before home text.
- All 64 headline Flutter visits and 64 HTML visits passed after fixes. Exact Chromium crops verify the page, bilingual opening and real definition or menu. HTML checks match the source text, visible opening, stable position and selection. Early trials exposed a base URL reset, simulated click scrolling and WebKit prefetching hidden scripts. Preserve the path, use direct touch coordinates and store inactive URLs as data. Three scrolled MN 10 handoffs matched the target line. Handoff restores the row at the top. The within-row offset can change. Saved sessions, script preferences, layouts and URL overrides bypass the preview. Pilot export checked 1,149 rows across four documents. Preview input hashes must match the Flutter assets.
- A live second tab upgraded the local shell while the old one stayed readable. The upgraded shell reopened offline. Tests covered failed promotion, stale release, corruption, offline refusal, stalled requests, and shared concurrent reads. A legacy-only bundle fixture served two simultaneous guide reads. Daily Chanting reopened with zero network bytes in both browser engines. Chromium screenshots were identical between builds for Daily, MN 10, SN 22.59, Sinhala and saved Literata.
- 127 Flutter tests passed plus separate guide and indexing checks. First title search for oghatara through the SN 1.1 opening took 804 → 814 ms at 80 Mbps. This is a title lookup, not a full-corpus search benchmark. WebKit replay of local bilingual SN 1.1 Opus fixtures at 128 kbps scheduled audio at 6.949 → 6.931 s without stalls. Single comparisons are smoke tests. No paid or live audio calls.

## Reproduce and roll back

Use the existing content export and Flutter SDK on PATH. Keep a separate copy of the previous build before rebuilding. The exact original snapshot depends on local edits. Use the narration-admin Playwright installation. Run from the repository root.

```sh
cp -cR build/reader-site build/phase2-control  # only when first freezing on APFS
python3 tools/reader_cloud/build_web.py --verified-start
python3 tools/reader_cloud/build_web.py --split-guides --defer-literata
python3 tools/reader_cloud/build_web.py --indexing-pilot
flutter test --no-pub tools/reader_cloud/indexing_pilot_test.dart
flutter test --no-pub --dart-define=TPR_SPLIT_GUIDES=true tools/reader_cloud/guide_assets_test.dart
flutter test --no-pub test/reader/chanting_test.dart test/reader/cloud_corpus_test.dart test/reader/workspace_test.dart test/reader/compact_audio_test.dart
KBPS=1600 RUNS=8 BUILDS=phase2-control,phase2-guides-literata node tools/reader_cloud/reader_ready.cjs >build/paired.log
KBPS=256 SCREENS=home OBSERVE=1 OFFLINE=1 BUILDS=phase2-guides-literata node tools/reader_cloud/reader_ready.cjs
KBPS=80000 BUILD=phase2-control UPGRADE=1 node tools/reader_cloud/release_check.cjs
KBPS=80000 node tools/reader_cloud/release_check.cjs
KBPS=80000 node tools/reader_cloud/search_check.cjs
KBPS=1600 RUNS=8 node tools/reader_cloud/preview_test.cjs >build/html1600.log
KBPS=256 RUNS=8 node tools/reader_cloud/preview_test.cjs >build/html256.log
python3 tools/reader_cloud/summarize_ready.py build/paired.log build/html1600.log build/html256.log
OPEN=1 MODES=flutter,request,paint node tools/reader_cloud/preview_test.cjs
OPEN=1 SCROLL=1 DOCS=mn10 KBPS=80000 node tools/reader_cloud/preview_test.cjs
ENGINE=webkit KBPS=80000 node tools/reader_cloud/release_check.cjs
LOCAL_READER=build/phase2-guides-literata PAIR=1 FIXTURE=sn1_1 node tools/audio/check-slow.mjs --local --compact
```

Set EXECUTABLE for the alternate Playwright WebKit binary and WEBKIT_PATH for audio. Compare with LOCAL_READER=build/phase2-control. The HTML server binds only to loopback. Omit each experimental flag to disable it. The default build still targets reader-site. Leave production routing, corpus caches and the existing worker alone. Revisit mobile evidence and offline policy before promotion.

## Paired samples

Times in milliseconds, sizes in decimal bytes. Nearest-rank p75 is the sixth sorted value. Each row lists runs 0 through 7. Order alternated between variants. The recorded home and lookup jobs were split into two groups of four, with reverse starting order on lookup.

| Build | Screen | kbps | Visit | Metric | Median | p75 | Samples in run order |
|---|---|---:|---|---|---:|---:|---|
| paint | sn1.1 | 256 | cold | text | 361.5 | 365 | 354, 365, 360, 361, 358, 362, 374, 373 |
| paint | sn1.1 | 256 | cold | bytes | 7774.0 | 7774 | 7774, 7774, 7774, 7774, 7774, 7774, 7774, 7774 |
| paint | sn1.1 | 256 | warm | text | 786.5 | 797 | 807, 775, 792, 781, 781, 797, 779, 797 |
| paint | sn1.1 | 256 | warm | bytes | 24914.0 | 25306 | 25484, 24376, 25146, 24682, 24448, 25306, 24609, 25356 |
| paint | sn1.1 | 1600 | cold | text | 158.0 | 159 | 164, 157, 158, 158, 159, 157, 160, 154 |
| paint | sn1.1 | 1600 | cold | bytes | 7774.0 | 7774 | 7774, 7774, 7774, 7774, 7774, 7774, 7774, 7774 |
| paint | sn1.1 | 1600 | warm | text | 225.5 | 226 | 222, 224, 226, 225, 233, 226, 223, 227 |
| paint | sn1.1 | 1600 | warm | bytes | 38015.5 | 40061 | 41655, 40061, 38125, 37906, 37809, 37727, 36336, 40332 |
| phase2-control | home | 1600 | cold | text | 37232.0 | 37253 | 37451, 37188, 37253, 37216, 37432, 37202, 37248, 37183 |
| phase2-control | home | 1600 | cold | interactive | 37673.5 | 37696 | 37901, 37617, 37683, 37649, 37873, 37664, 37696, 37615 |
| phase2-control | home | 1600 | cold | beforeText | 7163659.0 | 7163659 | 7163659, 7163659, 7163659, 7163659, 7163659, 7163659, 7163659, 7163659 |
| phase2-control | home | 1600 | cold | beforeInteraction | 7242081.0 | 7244134 | 7246424, 7235793, 7241623, 7244847, 7242539, 7240105, 7244134, 7238668 |
| phase2-control | home | 1600 | warm | text | 947.5 | 973 | 939, 940, 1076, 1011, 922, 923, 973, 955 |
| phase2-control | home | 1600 | warm | interactive | 1379.0 | 1421 | 1356, 1371, 1509, 1442, 1343, 1355, 1421, 1387 |
| phase2-control | home | 1600 | warm | beforeText | 1026.0 | 1026 | 1026, 1026, 1026, 1026, 1026, 1026, 1026, 1026 |
| phase2-control | home | 1600 | warm | beforeInteraction | 79357.0 | 80783 | 76547, 78253, 82155, 80373, 76478, 78341, 81665, 80783 |
| phase2-control | sn1 | 1600 | cold | text | 37531.0 | 37559 | 37653, 37521, 37518, 37559, 37660, 37541, 37506, 37510 |
| phase2-control | sn1 | 1600 | cold | interactive | 38440.5 | 38458 | 38552, 38437, 38397, 38458, 38539, 38444, 38388, 38408 |
| phase2-control | sn1 | 1600 | cold | beforeText | 7251205.0 | 7252161 | 7252161, 7250190, 7251551, 7250859, 7253547, 7252768, 7250378, 7249110 |
| phase2-control | sn1 | 1600 | cold | beforeInteraction | 7428262.0 | 7429747 | 7430949, 7429747, 7426074, 7428879, 7427645, 7431429, 7424282, 7425971 |
| phase2-control | sn1 | 1600 | warm | text | 1117.0 | 1137 | 1198, 1124, 1110, 1137, 1108, 1153, 1093, 999 |
| phase2-control | sn1 | 1600 | warm | interactive | 1390.5 | 1410 | 1442, 1374, 1345, 1372, 1359, 1410, 1407, 1423 |
| phase2-control | sn1 | 1600 | warm | beforeText | 50735.0 | 58511 | 60666, 39731, 56978, 44492, 42112, 61770, 58511, 31471 |
| phase2-control | sn1 | 1600 | warm | beforeInteraction | 107219.5 | 113479 | 109413, 90762, 105026, 89546, 91466, 113479, 120870, 116729 |
| phase2-guides-literata | home | 1600 | cold | text | 32201.0 | 32217 | 32389, 32193, 32197, 32174, 32371, 32217, 32205, 32139 |
| phase2-guides-literata | home | 1600 | cold | interactive | 32649.5 | 32666 | 32838, 32650, 32633, 32613, 32821, 32666, 32649, 32581 |
| phase2-guides-literata | home | 1600 | cold | beforeText | 6163860.0 | 6163860 | 6163860, 6163860, 6163860, 6163860, 6163860, 6163860, 6163860, 6163860 |
| phase2-guides-literata | home | 1600 | cold | beforeInteraction | 6241312.0 | 6243117 | 6249341, 6240563, 6234345, 6242061, 6245353, 6243117, 6239075, 6238186 |
| phase2-guides-literata | home | 1600 | warm | text | 935.5 | 957 | 925, 932, 924, 958, 932, 1001, 939, 957 |
| phase2-guides-literata | home | 1600 | warm | interactive | 1377.5 | 1407 | 1358, 1384, 1353, 1407, 1363, 1437, 1371, 1407 |
| phase2-guides-literata | home | 1600 | warm | beforeText | 1026.0 | 1026 | 1026, 1026, 1026, 1026, 1026, 1026, 1026, 1026 |
| phase2-guides-literata | home | 1600 | warm | beforeInteraction | 78572.5 | 80505 | 78277, 81688, 80505, 76414, 78868, 74025, 80524, 76684 |
| phase2-guides-literata | sn1 | 1600 | cold | text | 32547.0 | 32555 | 32709, 32518, 32543, 32551, 32704, 32525, 32555, 32532 |
| phase2-guides-literata | sn1 | 1600 | cold | interactive | 33453.0 | 33455 | 33625, 33415, 33455, 33451, 33653, 33420, 33455, 33432 |
| phase2-guides-literata | sn1 | 1600 | cold | beforeText | 6251865.5 | 6253808 | 6251748, 6254102, 6251922, 6253808, 6255072, 6251809, 6251487, 6251598 |
| phase2-guides-literata | sn1 | 1600 | cold | beforeInteraction | 6430834.5 | 6431274 | 6435458, 6431274, 6431224, 6430445, 6443545, 6429350, 6429580, 6429176 |
| phase2-guides-literata | sn1 | 1600 | warm | text | 1093.5 | 1109 | 1109, 1109, 962, 954, 1094, 1093, 950, 1134 |
| phase2-guides-literata | sn1 | 1600 | warm | interactive | 1341.0 | 1379 | 1379, 1340, 1208, 1215, 1510, 1342, 1193, 1424 |
| phase2-guides-literata | sn1 | 1600 | warm | beforeText | 36631.0 | 41831 | 37651, 57143, 35611, 31640, 35257, 41831, 31133, 61053 |
| phase2-guides-literata | sn1 | 1600 | warm | beforeInteraction | 92659.0 | 104932 | 92251, 104932, 85881, 83320, 119055, 93067, 81011, 118356 |
| request | sn1.1 | 256 | cold | text | 359.0 | 359 | 359, 359, 355, 361, 359, 378, 356, 354 |
| request | sn1.1 | 256 | cold | bytes | 7775.0 | 7775 | 7775, 7775, 7775, 7775, 7775, 7775, 7775, 7775 |
| request | sn1.1 | 256 | warm | text | 360.0 | 360 | 357, 355, 360, 356, 365, 360, 364, 360 |
| request | sn1.1 | 256 | warm | bytes | 7775.0 | 7775 | 7775, 7775, 7775, 7775, 7775, 7775, 7775, 7775 |
| request | sn1.1 | 1600 | cold | text | 157.0 | 157 | 150, 155, 153, 160, 157, 159, 157, 157 |
| request | sn1.1 | 1600 | cold | bytes | 7775.0 | 7775 | 7775, 7775, 7775, 7775, 7775, 7775, 7775, 7775 |
| request | sn1.1 | 1600 | warm | text | 161.0 | 163 | 163, 163, 164, 160, 160, 160, 162, 159 |
| request | sn1.1 | 1600 | warm | bytes | 7775.0 | 7775 | 7775, 7775, 7775, 7775, 7775, 7775, 7775, 7775 |
