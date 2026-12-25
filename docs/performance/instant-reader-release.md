# Instant reader pilot · 25 December 2026

The previous reader was `42eff0e15ef51f6b`. Release `cbe08dfcc6986854` includes the Home pilot and the Dhammapada commentary window. Both switches belong to the reader Worker. Leave the public URL, browser history, storage and offline cache intact during a rollback.

## What readers see

A first visit to the root can search 11,242 references and Pāḷi titles before Flutter loads. Matching stays in memory. Exact references rank ahead of reference prefixes and title substrings. Results use ordinary document links. Search all passages sends the query and selection to the existing Flutter search screen. The reader can still use its normal search URL after explicit submission.

The temporary Home has a search field and links to browse the collections. The full toolbar, workspace, translated search and audio controls arrive with Flutter. Home waits for 1.5 seconds of inactivity before loading the full app. Pressing Enter before the catalog arrives queues the lookup. An explicit full search starts Flutter immediately. Composition, a focused field, text selection and open results protect the HTML surface. A session with an existing reader trail or saved session, an active service worker, offline state, reduced data, blocked storage or an incoming URL bypasses early Home.

The title file is generated after the document shells and before the reader identity is computed. Its URL contains its SHA-256 digest. The loader checks that digest, length, schema and manifest revision. A bad file starts the normal reader. If the app itself fails, the form and retry remain. There is no new query logging or shared device identifier.

## Release controls

| Worker setting | Pilot value | Disable |
|---|---|---|
| `TPR_VOLUME_WINDOW` | `pilot` | Set to `off` |
| `TPR_EARLY_HOME_PERCENT` | `5` | Set to `0` |

Change the text bindings in the reader deployment configuration, preserve the other bindings, and redeploy the same package. Verify the root response has the expected `home` Server-Timing entry and that a fresh profile assigned to the control starts Flutter immediately. The assignment uses a tab's random 0–99 bucket, independent of diagnostics. A missing or unsupported timing entry takes the ordinary startup path. The Home percentage applies only to eligible visits.

Check the server path with `/read/vol/dhp-a-4468702d61~1?from=p3848-1`. Expect the same passage and continuation links in either mode. The pilot reports `window` and 10 document pack reads. Switching it off reports `full` and 86. Counts exclude routing metadata and Library work. A fragment-only link must continue to include the complete document. The optional window table is embedded in the release catalog and includes checksummed boundaries and full translation revisions. Extend the allowlist only after validating the other volumes.

If the shell itself regresses, restore the retained previous reader package and register the rollback timestamp in the accepted release history for intake and admin. The intermediate server-only Worker version `ffef7d4b-fc3a-4d78-a16e-7476f4747512` has the previous client with the commentary pilot. Keep the intake compatible with cached clients. Do not clear saved tabs, service workers or reader preferences.

## Measurement

The existing reporting preference controls the additional observations. `home.search_ready` marks the verified in-memory index and active handlers. `home.matches` marks the first displayed match list after two animation frames. `home.action` marks Flutter's acknowledgement of a full search. `home.fallback` carries a bounded failure code. The timings are navigation-relative. Opening a link starts a separate page clock. Only the lab joins these clocks. `preview.packs_1` through `preview.packs_12` and `preview.packs_over` keep the existing storage schema. Exact counts are available on individual HTTP responses.

Keep Home at 5% until the field sample supports expanding to 25% and then 100%. Compare observed readiness, completion, errors and fallbacks by release and engine. Test physical iPhone Safari and Android Chrome, keyboard and assistive technology, offline return, and browser history before expanding. Disable the affected feature on a wrong passage, lost input, duplicated action, broken offline return or unexpected disclosure.

## Browser results

Production checks verified reader build `cbe08dfcc6986854`, the 5% response setting, the title digest and 10 pack reads on the pilot link. Chromium and WebKit each exercised an assigned pilot tab and an assigned control tab, with reporting disabled. Both opened MN 10 from a title lookup, returned to the regular workspace, handed a separate query to full search and opened the standard Home in the control. In the completed live verification run, the two pilot visits per engine reached search readiness in 263–408 ms on Chromium and 205–264 ms on WebKit. An earlier Chromium probe took 902 ms during rollout. These are individual synthetic visits from one host. Field distributions, physical phones and assistive technology still need validation.

[Download the lab summary](instant-reader-pilot.csv). Durations are in milliseconds. The resultBytes rows count compressed bytes transferred through the matching result.

Each engine ran 20 fresh searches using a shared 8 Mbps connection with 80 ms simulated latency. The harness entered MN 10 and clicked the first match. Preview and handoff measurements include the Home navigation and the click. They exclude human typing time and live Worker latency. WebKit used a 390 × 844 phone viewport on a desktop host. Chromium used a 1440 × 900 desktop viewport.

| Milestone | Chromium p50 / p75 | WebKit p50 / p75 |
|---|---:|---:|
| Title search ready | 306 / 314 ms | 314 / 318 ms |
| First matching results | 357 / 361 ms | 369 / 374 ms |
| MN 10 preview | 602 / 612 ms | 686 / 712 ms |
| Flutter verifies MN 10 | 8.58 / 8.71 s | 8.75 / 8.86 s |
| Previous Home ready in Flutter | 7.94 / 7.95 s | 8.18 / 8.20 s |

The first result used 138,105 bytes in Chromium and 138,383 bytes in WebKit. The benefit is earlier access to titles and readable text. The full application still has substantial startup work. Single 4 Mbps and 60 Mbps checks also reached the selected text on both engines.

The first separate warm batches showed a slower candidate, at 1,151 versus 924 ms in Chromium and 621 versus 547 ms in WebKit at p75. Those runs overlapped different builds and testing loads. To control for that, the paired test alternated the previous and new releases in one browser, with separate caches, for 20 reloads each. Chromium p75 was 1,034 ms before and 997 ms after. WebKit p75 was 517 ms before and 509 ms after. These comparisons support the 10% regression guard in the lab. Monitor warm visits in the field.

The direct-link comparison used 20 cold and 20 repeat visits per build and engine. Chromium opened the Dhammapada commentary at p3848-1. WebKit opened SN 1.1. The earlier batches ran under varying machine load, so treat the values as regression checks.

| Flutter handoff p75 | Previous | Pilot |
|---|---:|---:|
| Chromium commentary, cold | 8,686 ms | 8,428 ms |
| Chromium commentary, warm | 1,870 ms | 1,635 ms |
| WebKit SN 1.1, cold | 8,365 ms | 8,388 ms |
| WebKit SN 1.1, warm | 2,190 ms | 2,178 ms |

All 89 commentary boundary comparisons returned identical HTML and equivalent content, cache and indexing headers. The browser checks covered catalog corruption, search cancellation, keyboard and composition events, offline reload, script-free navigation, reduced data, opt-out, multi-language anchors, rotation, selection, a failed engine and mismatched manifests. The opening paragraph moved at most two CSS pixels vertically on the tested fixtures. The Home shell deliberately uses system fonts and a smaller set of controls during loading.

## Reproduce locally

Use the normal production candidate build with observability, country counts, reading previews, full routing and sharing. Use a separate retained client directory for the reference build. Run from the repository root.

```sh
node tools/reader_cloud/volume_windows_test.cjs
node tools/reader_cloud/full_routes_test.cjs
PREVIEW_ROOT=build/observability-release node tools/reader_cloud/automatic_handoff_test.cjs
for engine in chromium webkit
do
  node tools/reader_cloud/home_test.cjs "$engine"
  CANDIDATE=1 RUNS=20 node tools/reader_cloud/instant_lab.cjs "$engine"
  RUNS=20 node tools/reader_cloud/warm_home_lab.cjs "$engine" "$PREVIOUS_CLIENT"
done
RUNS=20 REPEAT=1 CHECK=1 node tools/reader_cloud/startup_lab.cjs chromium passage base desktop direct-after
RUNS=20 REPEAT=1 CHECK=1 node tools/reader_cloud/startup_lab.cjs webkit short base phone short-after
node --test tools/observability/{observability,rollout,startup}.test.mjs
flutter test --no-pub test/reader/cloud_corpus_test.dart test/reader/workspace_test.dart
```
