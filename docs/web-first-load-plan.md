# TPR web · First-load performance plan

22 December 2026 · Proposal for Iuliu and Bhante Subhuti

**Success means a new reader on a slow phone can follow a link, see the intended passage in the right script, and start reading or listening promptly.** Keep one Flutter reader. Preserve offline access to previously cached material, accurate typography, selection, audio and privacy.

## 1. What we know

The December 22 Chrome sample used a desktop machine with a phone-sized viewport. We timed navigation through two animation frames after the workspace registered its feedback listener and checked a screenshot. This is a rough estimate for the home screen. It does not prove when a specific passage was usable.

| Observation | Interpretation |
|---|---|
| Root domain at a specified Cloudflare IP took 1.65–1.66 s cold and 0.36–0.40 s warm. The Workers hostname took 1.85 s cold and about 0.3–0.4 s warm. | A large first-visit penalty. The sample is too small to rank hosts or prove a regression. Both served the same build. |
| Ordinary DNS on the test Mac still failed at 12:01 PM while direct DNS queries returned addresses. | Track failed visits separately. A test pinned to an IP cannot pass the public availability check. |
| The web build declares 29 font files totaling 10.33 MB on disk. A fresh run requested all 29. | Measure compressed bytes and font readiness. Disk size overstates network savings. |
| The Pāḷi index has 119 shards totaling 14.63 MB. One run saw 121 content packs totaling 15.56 MB by four seconds after the screen appeared. | The automatic index download starts after corpus initialization. Most of it arrived after the first screen. It can compete with the next tap and audio. |
| One run finished HTML at 105 ms and started the page's Flutter and CanvasKit requests around 750 ms. | Trace service-worker installation and cache hits inside this interval. The gap is not a proven 645 ms saving. |

The domain change created a separate browser cache. Recent releases also changed the application shell. Reproduce both events independently before attributing slowdowns to new UI code.

## 2. Measure the reader's actual experience

**Primary metric** — time from navigation start to usable content. On the home screen require the library and a working search or navigation control. On a deep link require the correct passage, chosen script and translation with a working word tap. On resume require the saved reading position. Emit a mark after the appropriate Flutter frame and verify with a screenshot and automated interaction. Track first visual feedback separately.

- Test home, SN 1.1, SN 22.59, and a long chanting guide. Include a non-Roman script and an interleaved view. Compare an empty profile, immediate reload, restart after the index settles, first visit after a deployment, and offline restart.
- Use a small smoke matrix per change. For final comparisons alternate baseline and candidate runs on the same hardware and network. Run at least 20 samples per primary condition and report median, p75, range and failures. Use 100+ samples before relying on p95.
- Run unthrottled, 10 Mbps / 60 ms RTT, 1.6 Mbps / 150 ms RTT, and 256 kbps / 300 ms RTT. Test a brief disconnect on the slow profile. Limit the entire connection, including service-worker traffic. Verify throttling with a known transfer. Separate CPU slowdown from network slowdown.
- Use Chromium and WebKit for repeatability, then a physical iPhone in Safari and a mid-range Android phone. Check ordinary DNS, HTTPS, redirects, and at least one connection outside the developer's network.
- Record DNS, connection, HTML, shell update, renderer, fonts, manifest, catalog, passage loading, first usable frame, first successful tap, and time to first audio from an existing recording. Count requests and compressed bytes at first use and 30 seconds. Include worker requests and avoid double-counting cache responses.
- Use local traces initially. For field measurements, aggregate timings by release, platform, cache state and page type. Exclude URLs, queries, passage IDs, reading text, feedback content and credentials. Browser telemetry misses failed DNS visits, so monitor availability externally.

## 3. Run experiments in order

Scores are planning judgments from 1 to 5. Higher effort and risk mean more work and more care. The order favors measurable changes that can be reversed independently.

| Order | Experiment | First-read impact | Data saving | Effort | Risk |
|---|---|---:|---:|---:|---:|
| 1 | Fetch search shards on demand | 2 | 5 | 1 | 2 |
| 2 | Load only required fonts | 5 | 4 | 3 | 3 |
| 3 | Shorten the shell and renderer startup sequence | 4 | 2 | 3 | 3 |
| 4 | Fetch the selected passage sooner | 4 | 3 | 4 | 3 |
| 5 | Reuse verified data across visits and releases | 1 | 3 | 3 | 4 |

### 1 · Remove the automatic index download on web

Gate the startup download in `lib/main_cloud.dart`. Keep the query-driven shard selection in `lib/reader/cloud_corpus.dart`. Retain existing cached shards. Compare immediate search, opening a discourse, and pressing Play during the first 10 seconds. Measure the delay to first results for common and rare Pāḷi and English queries. Check prefix searches, cancellation and offline behavior. Never show a definitive empty result when data is missing. If first search suffers, test warming only the relevant shard on query input.

### 2 · Make fonts follow the selected script

Use `tools/reader_cloud/build_web.py` to vary the web font manifest independently of installed apps. Trace the fonts actually needed for the interface, chosen typeface, translation, icons and saved script. Start with full original files for those fonts. Load other families on selection. Keep the active font visible until its replacement is ready. Check all 17 scripts, combining marks, bold and italic, fallback glyphs, script picker labels, text selection, minimap geometry and audio highlighting. Consider subsetting only after coverage and licensing checks.

### 3 · Separate first navigation from an update

Trace `web/index.html`, Flutter bootstrap and the generated service worker. Compare current startup with parallel requests for the selected renderer and app, and with nonessential feedback and recording code outside the critical path. Test each independently. Preserve immediate feedback links and existing chat state. Check duplicate transfers and measure a real upgrade from the previous shell. Keep the previous working shell until the new one is complete. Avoid invalidating stable assets on every deployment.

### 4 · Prioritize the document behind the link

Trace the serial manifest, catalog, chanting data and passage requests in `lib/reader/pack_store.dart` and `lib/reader/cloud_corpus.dart`. First try overlapping independent fetches and deferring unrelated chanting work. If measurements justify it, publish a small versioned lookup for direct links and fetch the first needed content pack while the rest of the library initializes. Reuse the same resolver and validated packs for search, navigation and future indexing. Test missing translations, grouped citations and restored tabs.

### 5 · Keep repeat visits fast

Open a verified cached manifest and matching catalog when available. Check for updates in the background and switch only to a complete compatible release. Preserve the reading position and avoid replacing text under active playback. Test interrupted updates, integrity failures, stale caches, storage eviction and recovery. A cached corpus change cannot help a reader with an empty cache.

## 4. Targets and release decisions

These are proposed targets to validate after the baseline. Keep separate results for home and direct links.

- Aim for at least 30% faster cold p75 to usable content on the 1.6 Mbps profile and 40% fewer bytes before that point. Aim for zero unrequested index shards on a reading-only visit.
- Keep warm p75 within 10% of baseline. Investigate first search, word lookup and cached-audio startup regressions above 10% or 200 ms, whichever is larger. Require correct content, script rendering, offline restart and upgrade recovery.
- At 256 kbps each decimal MB takes at least 31 seconds to transfer. Report actual waits and bytes. If Flutter's required runtime dominates after the first three experiments, compare renderer builds and a small same-page loading shell. Count progress indicators only as visual feedback.
- Keep a baseline artifact, one change per candidate and a rollback version. Test privately on a stable origin with synthetic data. Compare after a real upgrade. Promote only verified improvements and revert if correctness or availability regresses.
- Publish a short scorecard per candidate with build ID, device, network, sample count, failure count, cold and warm p75, bytes at first use and 30 seconds, search and playback latency, and a keep or revert decision.

**First checkpoint** — establish a reproducible baseline and compare the current reader, on-demand search only, selective fonts only, and both together. This distinguishes time saved before reading from bandwidth saved afterward.
