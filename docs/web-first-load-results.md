# TPR web · First-load checkpoint

22 December 2026 · Local release builds only

The combined candidate reached the home screen **17.4 seconds sooner** at the 75th percentile on a simulated 1.6 Mbps connection. The speed improvement came from loading fewer fonts. Deferring search protected bandwidth after the screen appeared.

| Candidate | Cold p75 | Warm p75 | MB before home | Fonts | Unrequested search shards observed by 1.5 s after home |
|---|---:|---:|---:|---:|---:|
| A · Previous policy | 57.42 s | 3.66 s | 10.36 | 29 | 4 |
| B · On-demand search | 57.38 s | 3.69 s | 10.36 | 29 | 0 |
| C · Selective fonts | 40.04 s | 3.54 s | 7.16 | 9 | 4 |
| D · Both changes | 40.01 s | 3.65 s | 7.16 | 9 | 0 |

- Cold p75 improved 30.3%. Warm performance was essentially unchanged. Bytes fell 30.9%, short of the proposed 40% target. First home screenshots matched byte for byte across all four variants.
- A separate fast SN 1.1 comparison with Khmer selected saw all 119 Pāḷi search shards requested in A and zero in the final build. A user who searches now needs the relevant shards on first use. Previously cached shards remain usable. An offline reader who never searched may lack that data.
- The normal web build keeps the original reader, dictionary, UI and icon files. It restores the saved script in parallel with the corpus. The script picker requests fonts to display the names in their own scripts. Installed apps keep eager fonts and their previous search policy.
- After the four-way comparison, the web downloader gained a 15-second inactivity timeout. Previously the entire transfer had to finish in 15 seconds. With just the content endpoints limited to 256 kbps the home screen loaded in 34.14 s and reloaded in 17.07 s. The shell was fast in that test. A full 256 kbps run on the earlier D build was stopped after more than four minutes without a usable frame. Full end-to-end 256 kbps startup remains unverified on the final build. Interrupting the title download and immediately going offline produced a Pāḷi title fallback notice covering the bottom bar. The benchmark now checks for a larger visual change so this notice cannot count as an opened menu.
- A final normal build check at 1.6 Mbps reached home in 40.39 s with 7.16 MB delivered, 7.65 MB at 30 seconds after home and zero index requests. The 485 KB of later traffic was mainly the translated title pack.
- SN 1.1 in Sinhala and SN 22.59 in Roman opened and reopened offline with zero additional offline bytes. All 17 saved script choices reached the SN 1.1 screen and responded to a menu tap. This checks navigation, not glyph accuracy. Khmer initially showed placeholders on both builds. The screenshots after three seconds matched and showed Khmer text. Scripts relying on external fallback fonts still need connectivity and visual review.
- Focused Dart analysis and all three cloud corpus tests passed. The tests cover a slow stream, a stalled stream, cache integrity, offline restart, and individual Pāḷi and English queries fetching one shard each.

## Method and limitations

Four cold profiles per variant, each followed by immediate warm navigation. Nearest-rank p75 uses the third sorted observation. Local headless Chromium, 390 × 844 CSS pixels, touch input, light theme, desktop CPU. Four independent test servers ran concurrently. Each origin shared a 1.6 Mbps cap across its page and service worker with an 80 ms response delay. The timer can deliver below the cap. Counts include response bodies sent by the local server with gzip for compressible assets, excluding headers, TLS and external font servers.

The timer starts before navigation and stops at the first screenshot with substantial text in two regions. A tap opens More and supplies a separate screenshot check. Sampling adds timing uncertainty. This is a home screen proxy. It does not measure word lookup, playback readiness, the public CDN, real mobile CPU performance or iOS Safari. Script and passage screenshots require inspection. These small samples do not establish a production regression.

## Reproduce

Use the existing exported content, Flutter SDK and narration-admin Playwright installation with Chromium. From the repository root run the following commands.

```sh
for v in A B C D; do
  python3 tools/reader_cloud/build_web.py --benchmark-variant "$v"
done
RUNS=4 KBPS=1600 LATENCY=80 node tools/reader_cloud/first_load.cjs
python3 tools/reader_cloud/build_web.py
VARIANTS=R SETTLE=29500 OFFLINE=1 node tools/reader_cloud/first_load.cjs
VARIANTS=R READ=sn1.1 SCRIPT=si KBPS=80000 OFFLINE=1 node tools/reader_cloud/first_load.cjs
VARIANTS=R KBPS=80000 CONTENT_KBPS=256 node tools/reader_cloud/first_load.cjs
flutter test --no-pub test/reader/cloud_corpus_test.dart
```

The harness prints JSON lines and writes screenshots and request logs under `build/first-load-results`. R uses the normal local build. A–D use separate directories. Rebuilding now includes the timeout and picker refinements in the applicable candidates. Keep a previous deployment available for rollback. No content export, stored recordings, or production settings changed.

## Next decision

The reader still needs about 7 MB to show home. Chromium CanvasKit and main.dart.js account for about 3.5 MB together. Profile the shell and renderer next, alongside the 478 KB manifest fetched on every connected restart. Test actual word taps, search latency, cached audio, upgrades, and physical mobile browsers before rollout.
