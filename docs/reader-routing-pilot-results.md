# Permanent links · local pilot results

24 December 2026 · Tipiṭaka Pāḷi Reader

**Decision** — The four works are ready for local review. Keep public indexing and native link capture off. No production changes or paid narration were needed.

## What a reader can do

Open a sentence directly, read the initial HTML without JavaScript, then choose **Open reader here**. If the reader scrolls while Flutter starts, the visible position takes precedence. An active selection keeps HTML on screen. Explicit script, translation order and layout apply to the linked location. The default public identity refers to a work and language. A highlight also records the revision used to select the words.

| Scenario | Local result | Evidence |
|---|---|---|
| SN 1.1 · 18 rows | Pass | Chromium opened a passage, traversed Back and Forward, reloaded, visited SN 56.11 and returned to the original tab. A second window kept a separate trail. Duplicate locations received separate history IDs. |
| SN 56.11 · 46 rows | Pass | Dotted reference, Sinhala Pāḷi, English and a one-sentence German fixture. Wide columns used 40/30/30. A 390 px viewport stacked the layers in order. Saved defaults stayed untouched. |
| MN 10 · 329 rows | Pass | Search for “nature of feelings” found p313-1. A client fetched adjacent rows and the same wording in HTML, JSON and Markdown. The share at p281-1 survived an English correction and rollback. |
| Daily Chanting · 756 rows | Pass | The old alias and canonical route opened in Chromium. Scrolling from p5-1 to p600-1 and rotating to landscape during startup retained p600-1 in the URL and saved tab. |
| Reference boundaries | Pass | MN 10 and MN 100, corrected Iti 43/44, PTS M I 55 spanning two works, conflicting IDs, reversed ranges and invalid selectors. Nonpilot works stayed outside the publication list. |
| Sharing and metadata | Pass | Desktop context menu, simulated touch selection in Chromium and WebKit, plain copy and a stubbed share sheet. The bilingual link restored two marks. HTML supplied the verified excerpt, canonical link, Open Graph image and language alternates. No exact quote was shown on ambiguity. |
| Failure and privacy | Pass | Blocking a startup script left the text readable. Selection delayed handoff. A listening range opened without generation. Tests intercepted outbound requests or used a closed proxy. No audio was purchased. |
| Discovery | Pass | Library and collection links, sitemap, robots, JSON-LD, agent guide, API catalog, OpenAPI, search pagination and revision expiry. Unknown works returned 404 and missing data returned 503. Experimental HTML remains noindex. |
| Native routing | Local pass | Dart normalized HTTPS and custom schemes, suppressed duplicate delivery and excluded browser-only links. Original page 70 of mula_ma_01 matched the MN 10 excerpt in raw and Base64 forms. A nonunique excerpt does not produce a web redirect. |
| Signed apps and message clients | Unverified | No OS association was deployed. No third-party preview cache, physical phone, signed build, installed older app or real messaging client was tested. |

## Time to readable text

One local Chromium run per condition at 390 × 844, 4 Mbps shared bandwidth and 80 ms server delay. Both variants opened MN 10 at p313-1. The browser cache was retained for reload. The service worker was blocked. These are lab samples, not production percentiles.

| Load | HTML visible | Flutter alone | Flutter takeover after HTML |
|---|---:|---:|---:|
| Cold | 183 ms | 14,141 ms | 14,413 ms |
| Warm | 178 ms | 926 ms | 1,041 ms |

The preview used a second animation frame with a visible target. The Flutter baseline measured the first layout report for that row. In all four samples the target row started at the top of the Flutter reading pane, a leading fraction of 0. The difference in final row displacement was 0 viewport heights. This measures passage alignment, not pixel identity between the two typefaces. The preview trades a little extra loading time for much earlier access to the passage.

The local User Timing marks under `tpr.reader.` record resolution, visibility, highlight and handoff outcomes plus a numeric position. These marks contain no quotes, URL parameters or search terms. The pilot does not send them to production analytics.

## Release rehearsal

The local release contains the reader, packs, private snapshots, publisher code and a checksum inventory. It verified 11,465 files totaling 220,634,130 bytes. The public asset directory contains 11,448 files. The largest is CanvasKit at 7,083,768 bytes. The original release starts with `6a8ce46825`, the test correction with `a334005062`. The full identifiers and translation pack hashes are in `build/reader-ready/pilot-rollback.json`.

1. The original selection used NFC code points 0 through 18, end exclusive, at MN 10 p281-1. The fixture also exercised the short revision key r42.
2. The corrected release inserted “Test revision.” before the selected text, changed the Flutter English pack, updated its manifest and retained the old translation privately. The same URL recovered “Thus have I heard.” and highlighted it in Flutter. The pilot search and exports showed the correction.
3. Switching the local pointer back restored the original checksum, quotation and pack. An invalid release ID could not replace it. A separate ambiguity test repeated the sentence and verified fallback without highlighting. Split, merge and omission cases used explicit alignment fixtures.
4. Original data is active locally. Only the four works have public-style reading endpoints. The correction is a test fixture and must never be published. The test updates the pilot search index. A real translation release must also regenerate the main app's corpus-wide search packs from source.

### Reproduce

Use the project Flutter SDK, installed dependencies and exported release corpus. Run from the repository root. The tests write only to local build directories.

```sh
export PATH="$PWD/build/sdk3385/bin:$PATH"
flutter test --no-pub tools/reader_cloud/{reading_address,indexing_pilot,native_link}_test.dart -r expanded
python3 tools/reader_cloud/build_web.py --reading-preview
node tools/reader_cloud/associations.cjs
for name in reading_address_test reading_page_test discovery_test legacy_links_test study_view_test quote_replacement_test browser_history_test route_handoff_test pilot_resilience_test pilot_performance pilot_release_test
do
  node "tools/reader_cloud/$name.cjs" || exit 1
done
for share in "" 1
do
  CHECK_SHARE="$share" ENGINE=chromium node tools/reader_cloud/preview_selection_check.cjs
  CHECK_SHARE="$share" ENGINE=webkit EXECUTABLE="$HOME/Library/Caches/ms-playwright/webkit-2370/pw_run.sh" node tools/reader_cloud/preview_selection_check.cjs
done
```

The WebKit executable above is the installed local version. The timing samples are in `build/reader-ready/routing-timings.json`. The screenshots `revision-0.png`, `revision-1.png` and `revision-2.png` in the same directory show the original, corrected and restored readers.

For local review run `KBPS=120000 LATENCY=10 node tools/reader_cloud/pilot_release.cjs serve` and open http://127.0.0.1:8769/library. To roll back, stop this local server, run `node tools/reader_cloud/pilot_release.cjs switch FULL_RELEASE_ID` and restart. The switch verifies files before changing the pointer. Keep previous known-good directories until review finishes. The server reads its release once at startup.

## Publishing cost and next decision

The existing Cloudflare account reports Workers Paid. [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) includes 10 million dynamic requests and 30 million CPU milliseconds per month. [Static asset requests](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/) are free. The subscription is shared with the other services.

At 10 daily readers making 20 dynamic requests each day over 30 days, the pilot would add 6,000 requests. Assuming 10 ms CPU per request gives 60,000 CPU ms. Estimated incremental Workers cost is $0 with that headroom, or about $0.003 if both allowances were already used. This is a scenario, not a measured Worker CPU bill. It excludes storage, telemetry, narration, crawler bursts and other projects. No new subscription is needed for local review.

**Before public rollout**

- Confirm web, snippet, archive and machine-readable redistribution rights and translator credits separately for ePitaka and the chanting collection. German and alternate source editions are fixtures. Only English and Pāḷi are release data.
- Adapt the local Node publisher for the production Worker. Keep snapshots private, avoid query logging at both hosts, prebuild indexes, limit expensive searches and verify actual CPU, cache keys, current account headroom and crawler behavior. Do not deploy the static preview directory by itself.
- Verify the Apple signed application prefix and Android release fingerprint. The generator withholds assetlinks.json without the fingerprint. Confirm legacy host ownership, desktop protocol registration and OS routing with installed, absent and older apps. Retain the explicit browser-only path for unsupported views.
- Test real message cards, copied links and in-app browsers. Check iOS Safari and Android Chrome on hardware. Keep the site out of public indexing until approved.
- Expand one collection at a time after these checks. Require a clean boundary audit, retained permitted revisions, a correction rehearsal, corpus search regeneration and a rollback for every release. Public activation and corpus-wide publication remain separate decisions.
