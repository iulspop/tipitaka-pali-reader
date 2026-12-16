# Narration on slow connections

## Baseline with a fresh device cache

The deployed Flutter reader at revision `313048c` could not schedule George within 22 seconds in any of 18 throttled mobile WebKit cases. Each of three openings was played in Pāḷi, English and interleaved mode at two speeds. All requested the same bilingual opening within each document. No synthesis requests were attempted and the speechSynthesis probe observed no device utterance during the window. The latter observation only covers this emulated browser.

| Opening | Manifest bytes | First asset bytes | Audio duration | Transfer at 128 kbps | At 256 kbps |
|---|---:|---:|---:|---:|---:|
| SN 1.1 | 3,726 | 1,063,183 | 22.12 s | 66.4 s | 33.2 s |
| SN 22.59 | 9,836 | 1,300,816 | 27.06 s | 81.3 s | 40.7 s |
| Daily Chanting | 22,502 | 1,018,999 | 21.20 s | 63.7 s | 31.8 s |

Transfer times are lower bounds calculated from body size alone. The immutable fetch in NarrationStore has a 15 second timeout. PCM alone needs 384 kbps even before metadata or muted speech. Extending the timeout would still leave a sustained deficit. The unthrottled live SN 22.59 control scheduled Pāḷi, English and both in 322, 289 and 327 ms respectively, with zero measured scheduling gaps in the opening.

Run from the repository root with the [migration snapshot](narration-v2.md#legacy-migration-and-reversal), Playwright dependencies and WebKit installed. Set WEBKIT_PATH if using a custom executable.

```sh
node --test tools/audio/slow-link.test.mjs
node tools/audio/check-buffer.mjs --live
node tools/audio/check-slow.mjs
FIXTURE=daily node tools/audio/check-slow.mjs --local --outage
```

The controlled test serves original recording bytes from disk. Each browser gets one shared downstream across all simultaneous narration requests. It applies 180 ms delay with deterministic jitter up to 40 ms and optionally suspends transfers from second three through eight. Flutter and book data load before the timer. The model counts payload bytes, excludes headers, and releases a complete response to the browser after its modeled transfer. The byte count includes partial transfers at observation time. It cannot show whether an abandoned transport would continue transferring after a timeout. A null scheduled time is an observed failure or timeout. The harness asserts that the expected audio request occurred and blocks all writes. Use FIXTURE=sn22_59, sn1_1 or daily to run one opening.

## Pronunciation sample

Bhante flagged the initial c of Cetopadosahetu in the final spoken sentence at A-i:56:5. Keep the complete Pāḷi and English sentence pair and separately score the expected “ch” onset, particularly against the unaspirated c in Cittaṃ at A-i:56:4. Keep the blind key private and preserve the current public take.

### Blind listening pack

Open `build/narration/pronunciation/listen.html` in a browser. This self-contained local file is the only file a reviewer needs. The first set includes Cittaṃ and Cetopadosahetu. Use **Replay focus line** for the latter. The second set checks whether the preference carries over to the opening of SN 1.1. Rate each version **Good** or **Bad**. Add an optional note about pronunciation, vowel length, consonants, rhythm or naturalness. Choose **Copy results** to paste into a message or **Save as text** to download a file. The page stores drafts locally when browser storage is available. There is no automatic submission. Compare the saved scores against the separate `answer-key.json` in the same folder only after listening. Each set uses a separate permutation, in A–D order. Keep that key with the corresponding copy of the HTML.

George Creative used the same voice, model, settings, seed and unchanged English lines in every version. Roman Pāḷi was preserved. The existing TPR converter received lowercased Pāḷi words for Kannada, Sinhala and Devanagari, with punctuation retained outside conversion. The comparison covers the whole conversion process including any spelling artifacts. It cannot separate script effects from variation between performances on a single take. No winner has been declared.

The Roman SN 1.1 case reuses crossing-1. Seven private jobs completed once each via the production capacity pool, with 3,299 submitted UTF-16 units, 1,450 reported credits and 264 seconds of new audio. Worker version `4280a93f-40f5-4fdb-a24e-b5d81def7297` checked the allowlisted digests and English pairing. Dashboard `554d6aaf-d83b-40e8-b3ab-0f162fdb0b43` closed the temporary route after completion. An authenticated POST to the removed route returned 404. No public replacement was made.

To rebuild with private artifacts present, run from the repository root.

```sh
dart --packages=.dart_tool/package_config.json tools/audio/script_inputs.dart
node tools/audio/script-study.mjs
node tools/audio/check-script-study.mjs
```

The owner authorized a separate Cloudflare review link for Bhante on 16 December. Only the blind HTML and a generic 404 page are served by `tpr-listening-study`. Anyone with the unlisted URL can listen. Keep the random path and answer key outside version control. The operator copy of the URL is in `build/narration/review-site/url`. Check it with `STUDY_URL=$(cat build/narration/review-site/url) node tools/audio/check-script-study.mjs`. To retire the link remove the randomized subdirectory from the standalone assets and redeploy the 404 page and headers alone. This cannot retract previously saved copies.

The builder uses the frozen local catalogs and private take metadata and PCM blocks. It reuses the local answer key when present. Do not include these files in a reader deployment. Both mobile Chromium and WebKit profiles played all eight focus clips offline, fit the viewport and exported a test score sheet. The Worker suite passed 121 tests, dashboard 14 unit and 14 browser tests. Browser checks verify mechanics only. Pronunciation requires listening review.

## Opt-in web pilot

Web playback now prefers Opus automatically. Open [SN 1.1](https://tipitaka-pali-reader.polyanova.workers.dev/?read=sn1.1) or [SN 22.59](https://tipitaka-pali-reader.polyanova.workers.dev/?read=sn22.59) normally. Use [the PCM control](https://tipitaka-pali-reader.polyanova.workers.dev/?read=sn22.59&audio=pcm) for comparison. The reader chooses the format preference when the narration store initializes. Reload when changing it. Existing links containing `audio=opus` still work.

Each optional manifest carries one digest and sample count per spoken line in the preferred asset. A line may contain more than one grammatical sentence. Each digest covers the original sample count, two 10 ms PCM edges, signed 24 kHz word positions relative to that cut and a mono Opus stream. Decode at 24 kHz, restore 5 ms exactly at either edge and blend over the next 5 ms. Verify digest and length before use. On an unsupported decoder, corrupt packet or absent variant, use the existing master path. Playback queues only audible lines, using the original text offsets for highlighting. The reader retains up to eight sentence futures in memory, with verified immutable assets in the existing device cache.

The first two-line strategy produced one 1,404 ms gap during SN 1.1 because its third line runs for 9.28 seconds. The revised reader measures the first packet's download and decode cost per second of audio, then compares the next two estimated arrivals with their playback deadlines. It waits up to five seconds for the predicted deficit while already requesting subsequent speech. Later lookahead is two or three audible lines based on observed transfer time, playback rate and buffered duration.

### Local results on 16 December

The offline package audit decoded all 520 packets in mobile Chromium and WebKit profiles at the correct sample lengths and checked 4,834 word starts and both original edge ranges. The three manifests reduced preferred audio bodies from 123,533,723 to 22,723,940 bytes (81.61%). This counts repeated references and timing data in the packets, excluding manifests, network headers and TLS. Two local builds produced identical manifest digests. These checks do not prove subjective equivalence.

The same 18 emulated fresh-device cases as the baseline each scheduled five audible lines with no muted audio downloads, fallback or writes. These measurements cover 72 transitions at 1×. They are browser scheduling measurements, not physical playback or complete sessions.

| Shared downstream | Runs | Startup range | Median | Payload at startup | Gaps |
|---|---:|---:|---:|---:|---:|
| 128 kbps | 9 | 5.14–7.28 s | 6.44 s | 61,269–104,800 B | 0 |
| 256 kbps | 9 | 1.74–4.09 s | 3.30 s | 36,296–104,800 B | 0 |

A persistent mobile WebKit profile replayed cached bilingual SN 22.59 after reloading in 175 ms with one selector request. After another reload with networking disabled before pressing Play, it scheduled in 88 ms with zero requests. Ephemeral WebKit did not preserve the cache reliably across navigation. This check assumes the reader page has loaded already.

### Reproduction and rollback

Use the frozen migration snapshot, catalog groups, timing maps, FFmpeg with libopus, and the local Flutter web build. No paid synthesis is involved.

```sh
node tools/audio/build-compact.mjs
node tools/audio/check-compact.mjs
python3 tools/audio/publish.py --compact
SENTENCES=5 node tools/audio/check-slow.mjs --local --compact
FIXTURE=sn22_59 PAIR=1 SENTENCES=3 node tools/audio/check-slow.mjs --local --compact --repeat
```

Only publish after checking that each source digest still identifies a public preferred manifest. The pilot release is `76334ccc5f466ef300b281953b910585441f9f6d8d7801f9a712ed157f323e74`. All 512 distinct objects passed remote readback. For subsequent releases, save the prior `v2/opus-current` before running `python3 tools/audio/publish.py --compact --upload --activate RELEASE_DIGEST`. The optional lookup is keyed by the current master manifest digest. Any published change disables its previous variant. To disable the pilot globally, replace only `v2/opus-current` with an empty JSON object and check that the plain and flagged selector responses agree. Retain immutable assets and `v2/current`. Existing sessions may retain their current selection until refresh. Explicit downloads, native playback and incremental generation still use the existing PCM path.

### Deployment checks

Cloudflare routed 100% of requests to audio `a2d4f603-f8ae-48f7-a229-9bbf4eec210e` and reader `0ea70945-1bf2-465f-acc6-88373c0d19ec`. Only the query flag opts into compressed playback. The three live alternate manifests matched the local bytes, the regular selectors retained their original digests, and the live JavaScript and service worker matched the build. For code rollback the preceding reader was `2289c9b3-609a-4097-bae3-5bbd44ddb7ac` and audio was `4280a93f-40f5-4fdb-a24e-b5d81def7297`.

A first unthrottled SN 22.59 check saw the first asset requested but no Web Audio event for its initial Pāḷi line. The original probe could not detect playback via the HTML media element. The revised probe observes both APIs and checks the actual sample lengths in order. A complete rerun scheduled the expected three opening lines in all nine combinations of document and language in 331–984 ms with zero measured gaps. All nine used Web Audio. The first discrepancy remains unexplained. The regular SN 22.59 control passed in all three modes. A fresh mobile WebKit process launched offline using the service worker, then scheduled the expected 1.80 and 6.04 second Pāḷi clips in 139 ms with no narration requests and no master in the device cache.

```sh
SENTENCES=3 node tools/audio/check-slow.mjs --compact --live
node tools/audio/check-offline-start.mjs --webkit --live --replay --compact
node tools/audio/check-buffer.mjs --live
```

The Flutter reader suite passed 240 tests including FFmpeg, and the audio suite passed 121 tests. The ledger stayed at 30 attempts and 23,870 reported credits during the playback pilot. The throttled tests use intercepted audio GETs. The live checks use real GETs without network shaping. No physical phone was tested.

### Interruptions and skips in mobile WebKit

Before adding cancellation, the ten-sentence run at 128 and 256 kbps covered 18 combinations of the three openings and three language modes. All 162 scheduled transitions measured zero gap. With the local cancellation build, cutting the shared 128 kbps link from second 5 to 10 in bilingual SN 22.59 caused gaps of 3,407 and 107 ms. The remaining six transitions were gapless without device speech or master requests.

During the opening packet an ArrowRight seek moved to the next bilingual passage. WebKit signaled abort after 7 ms. The model counted 4,140 discarded body bytes, including 113 after the key press, and 13,352 bytes avoided. The next three scheduled lines matched the destination and had zero gaps. The calculation stops the modeled transfer on the browser abort signal. Actual bytes already buffered by a carrier may differ. Flutter tests separately cover cancelling prefetch, switching to device speech, muted lines, bounded lookahead and cache verification. The reader suite passed 243 tests. These cancellation results use the local build.

```sh
SENTENCES=10 node tools/audio/check-slow.mjs --local --compact
FIXTURE=sn22_59 PAIR=1 OUTAGE_AT=5000 SENTENCES=9 node tools/audio/check-slow.mjs --local --compact --outage
FIXTURE=sn22_59 PAIR=1 SENTENCES=3 node tools/audio/check-slow.mjs --local --compact --skip
```

### Worker encoder and incremental replay

The isolated WebAssembly encoder uses libopus at 64 kbps with 20 ms mono frames. It writes Ogg pages with a 312-sample pre-skip on the 48 kHz clock and trims the final page to the source duration. Miniflare and Node produced the same bytes on a test tone. The library is pinned in the audio package lockfile. Rebuilding all 520 pilot packets took 11.36 seconds locally and produced 21,541,441 bytes (82.56% below the masters). Both browser engines decoded every packet at the original length. The verifier checked 4,834 word offsets and both edges. Rebuilding through the shared packetizer reproduced both the original FFmpeg index and the separate WASM index byte for byte. Neither result establishes perceptual quality. The online pilot still uses its original FFmpeg assets.

Run from the repository root. Keep the private captures and resulting audio outside deployments.

```sh
node tools/audio/build-compact.mjs --wasm
node tools/audio/check-compact.mjs --wasm
node tools/audio/check-incremental.mjs
```

The incremental replay sends the original 3,916-character SN 22.59 trial through the Worker’s prefix and group splitter at its recorded frame times. The first packet became available at 1.347 s. All 52 early packets matched the corresponding completed packets byte for byte. The last eight became available at completion (76.818 s). All 60 together contain the original 306.96 seconds of speech.

The following transport simulation starts on the second audible packet and downloads up to three ahead. It models the same shared downstream and jitter as the browser tests. Times begin at the start of the provider trial. They exclude queue wait, admission, polling, encoding CPU, headers and client decoding. These are estimates, not observed tap latencies. The PCM comparison optimistically assumes PCM can also be split into individual audible sentences.

| Mode | First two packets (bytes) | 128 kbps start | 256 kbps start | Opus MB per listening hour |
|---|---:|---:|---:|---:|
| Pāḷi | 66,273 | 7.148 s | 5.578 s | 30.13 |
| English | 81,942 | 9.196 s | 7.546 s | 30.21 |
| Both | 45,133 | 4.714 s | 3.804 s | 30.17 |

Starting on one packet caused an initial stall in five of six stable Opus simulations. Two audible packets eliminated those stalls in all six, including a repeat with an interruption from second 15 to second 20. The one-packet PCM baseline used 172.8 MB per hour and stalled for 621.17 s at 128 kbps in bilingual mode. These findings support a two-line buffer for generation. Only SN 22.59 has this long-form private generation trace.

### Reader checkpoint, 16 December

Reader version `f905ecf8-f7c8-42bb-954f-dc315ce2093f` deployed the cancellation changes from `fa2ea03`. Both main.dart.js and the service worker matched the local build. A live, unthrottled mobile WebKit check scheduled the first two interleaved SN 22.59 lines in order, starting at 454 ms with no measured gap. Roll back to `0ea70945-1bf2-465f-acc6-88373c0d19ec` if needed.

### Incremental Opus pilot, 16 December

This pilot initially required an explicit opt-in. The current web default is described below. Native clients keep their existing delivery path. Both paths use the same underlying George performance.

The queue consumer prepares completed sentence cuts as the provider stream grows. It reuses finished packets within that attempt. The existing 20 MiB ephemeral window counts both formats. An opted-in reader polls its existing receipt for up to two audible lines at a time. It checks prior hashes, packet digests, sample counts and timing before appending. A bad packet retries PCM on that receipt. Receipt bytes stay out of the persistent cache. Completed public recordings get a separate queue job to publish immutable derivatives. An exact master match gates selection. The job cannot enter provider admission. There is no bulk conversion of old recordings.

The reader starts a partial compact preview at two audible lines or eight seconds of playable audio at the chosen speed. Complete groups can start earlier. Previously cached compact assets retain adaptive lookahead. Generation may still require waiting for a provider slot, sufficient alignment, a final group, or publication. A missing derivative, an unsupported codec, or an overlapping edition can still require PCM.

- All 126 Worker tests and 245 Flutter reader tests passed. The Worker tests include concurrent rebases, failed writes, master replacement and shared generation. Flutter tested corruption recovery with one admission.
- Mobile WebKit replay on the deployed JavaScript used the local SN 22.59 master and intercepted every audio request. The first two Pāḷi lines used 66,479 bytes and the third used 40,905. Together they used 91.7% fewer bytes than the 1,300,816-byte bilingual PCM group. This comparison includes skipping English. Scheduling crossed into the next group within 1 ms of the expected boundary. No fresh paid synthesis was run.
- A separate test used the live cached bilingual variant. First scheduling took 1.203 s unthrottled and 4.933 s in the local 128 kbps simulation. In each case one HTML audio element played three lines with Now Playing metadata and transport handlers registered. The hidden-page test cannot establish physical iPhone lock-screen continuity or measure sample-level gaps in HTML audio.

Reproduce with the private snapshot and WebKit environment above.

```sh
node tools/audio/check-wait.mjs --opus-preview
FIXTURE=sn22_59 PAIR=1 SENTENCES=3 node tools/audio/check-slow.mjs --local --compact --lock
FIXTURE=sn22_59 PAIR=1 SENTENCES=3 node tools/audio/check-slow.mjs --live --compact --lock
```

Cloudflare reported 100% traffic on audio Worker `65b46e56-7a83-4ed0-a875-da0f03580e7a` and reader `7d53c286-5a39-4f8f-a786-537818246e93`. Both deployed reader scripts matched the build. The scheduler still reported one effective slot, an account ceiling of five, no application budget cap and no outstanding billing holds.

To stop incremental encoding set `OPUS_PREVIEW` to 0. To stop derivative jobs and ignore generated selectors set `OPUS_PUBLICATION` to 0. Rebuild and deploy the audio Worker. Static pilot variants remain available to opted-in clients. For full version rollback restore reader `2eb43439-38db-4c88-98f3-da2c9419e248` and audio Worker `a2d4f603-f8ae-48f7-a229-9bbf4eec210e`. No master deletion or database migration is needed.

### Web default, 16 December

Reader revision `3c4ec9c` deployed as `e495ad48-a7eb-4da8-84a2-df147ceb628f`. The reader requests an Opus variant from the audio service even when the page URL contains no audio parameter. The API still returns the original master to clients that omit the variant parameter. Older clients can continue to play their cached recordings. To roll back the web default restore reader version `7d53c286-5a39-4f8f-a786-537818246e93`.

George Creative continues to generate 24 kHz mono PCM. This preserves the exact waveform and timestamps for future boundary adjustments. The original masters also allow new encodings without another provider call. [ElevenLabs pricing](https://elevenlabs.io/pricing) lists character-based v4 usage. Encoding, storage and transfer are separate operational costs.

Web downloads check the hash, decode and storage of each available Opus packet before committing a group to the offline index. Missing variants and unsupported decoders retain the master path. Legacy PCM remains available for native playback. The format override is for online comparisons and may require network access if only Opus is saved.

All 247 Flutter reader tests passed. A deployed mobile WebKit check of SN 22.59 scheduled the first three lines in each language mode without gaps or master requests. First scheduling took 545 ms for Pāḷi, 524 ms for English and 867 ms interleaved. These are individual unthrottled runs. The test intercepts network requests and verifies live packet hashes. These measurements cannot detect audible cut artefacts.

```sh
FIXTURE=sn22_59 SENTENCES=3 node tools/audio/check-slow.mjs --live --compact
node tools/audio/check-offline-start.mjs --live --replay --compact --webkit
```

The deployment audit found 450 groups missing compressed variants across 53 of 56 published documents. Delivery-only queue jobs converted those groups using the current timing release. After the queue drained, all 555 populated groups had Opus variants. Their master hashes matched the ordinary API, and 2,798 packet entries matched the number of expected lines, totaling 312,441,600 samples. This measures published coverage only. Provider attempts remained at 68.

The first three English lines of SN 1.7, SN 1.8 and SN 1.9 played from the deployed compressed variants without a PCM fetch. SN 22.59 replayed the first two Pāḷi clips in a new offline WebKit process without network reads. The explicit PCM control passed a separate intercepted receipt replay. No sentence cuts were changed.

### Native delivery and bilingual join review, 16 December

The native reader now requests the same Opus packets as the web reader. The bundled libopus decoder accepts complete 20 ms mono frames, removes pre-skip and terminal padding using the 48 kHz granule clock, and outputs 24 kHz samples. The existing reader restores packet edges and uses the signed word offsets. Unsupported streams or platforms retain PCM recovery. Native users need an updated app. There was no store release.

The unsigned macOS debug build succeeded. The packaged arm64 library decoded synthetic Worker and FFmpeg streams and all 250 private comparison packets. The web build passed separately. The iOS simulator build could not run because Xcode lacks the iOS 26.2 platform. Android, Windows and Linux have not been run here. The native change can be reverted independently at revision 9ec96e2.

#### What caused the leaks

The old within-group splitter searches for a quiet 20 ms window. At group joins the master exporter instead uses the midpoint of newline timestamps. In SN 1.7, 1.8 and 1.9 the beginning of the next Pāḷi line was already present in the tail of the first English group. Encoding that slice more accurately cannot remove the leak.

The private candidate builder joins contiguous PCM ranges only when the take and input hashes match. It searches 5 ms frames within 300 ms of the old boundary for sustained quiet with a peak limit. It prefers up to 80 ms clearance on both sides, checks word timing constraints and moves the splice close to zero. If evidence is insufficient it keeps the old cut. It redistributes existing samples without deleting pauses, reconstructs each word's original absolute position and verifies sample identity before encoding. Thresholds are tuned on clean George masters. Breaths, background noise and continuous speech remain listening risks. The production preview and published selections are unchanged.

| First group join | Shift | Original 20 ms RMS | Revised 20 ms RMS |
|---|---:|---:|---:|
| SN 1.7 | −121 ms | −30 dBFS | −88 dBFS |
| SN 1.8 | −109 ms | −38 dBFS | −87 dBFS |
| SN 1.9 | −121 ms | −30 dBFS | −87 dBFS |

#### Bitrate study

The comparison covers 50 lines and 198.72 seconds across these three recordings. Sizes include the packet edges and word offsets. They exclude HTTP headers, manifests and any prefetched lines skipped by the listener. Savings are relative to the same revised cuts at 64 kbps. The last column is a single mobile WebKit simulation of six English lines of SN 1.8 at 128 kbps, with no scheduled gaps in the three runs. Timing and size do not establish perceived quality.

| Target kbps | MB per listening hour | Savings | First scheduled audio |
|---:|---:|---:|---:|
| 64 | 30.41 | — | 3.485 s |
| 48 | 21.62 | 29% | — |
| 40 | 18.22 | 40% | 1.428 s |
| 32 | 14.84 | 51% | 1.319 s |
| 24 | 11.42 | 62% | — |

Run from the repository root with the private catalog index and maps. The comparison script fetches only published assets and writes local files under build/narration/splits. The listening page runs locally, including shuffle and reveal, without serving private recordings. Both Chrome and WebKit passed all 24 join excerpts and five codec buttons. Use the first English join and Pāḷi onset for each document before evaluating compression separately. Listening review found slight roughness at 24 kbps and no noticeable change at 32 kbps compared with 64 kbps.

```sh
node tools/audio/compare-cuts.mjs
node tools/audio/check-cuts.mjs
CUT_RATE=40 CITATION=sn1.8 SENTENCES=6 node tools/audio/check-slow.mjs --local --compact
TPR_TEST_LIBOPUS="$PWD/build/macos/Build/Products/Debug/tipitaka_pali_reader.app/Contents/Frameworks/opus.framework/opus" flutter test --no-pub --dart-define=TPR_TEST_CUTS=true test/reader/opus_native_test.dart
```

### 32 kbps delivery default

Worker `f9c3aebe-8534-4aa4-96cd-ef1c0c9eff00` uses 32 kbps mono Opus VBR for new incremental previews and published packets. The local FFmpeg preview uses the same target. Existing variants and offline caches retain their original bitrate. PCM masters, timing and production cuts are unchanged. To revert future encodes, restore DEFAULT_OPUS_BITRATE to 64000 and redeploy the audio Worker.

#### Existing recordings

The December 16 conversion used the delivery-only `compact` queue path, starting with SN 1.8. Each job read the selected PCM groups and timing maps. No provider requests or master replacements were needed. The scope is the primary recording of each populated group. Alternate takes, previous immutable packets and offline copies are retained. A new download can use the smaller packets.

To verify from the repository root, pass a local copy of the R2 `v2/current` index to the following command with the matching private catalog maps available. Node 24 and the audio package dependencies are required. The verifier downloads any missing PCM assets, checks their hashes, reproduces every 32 kbps packet, compares references and sample counts, and downloads one packet per document as a retrieval check. It writes only to the local build directory.

```sh
node tools/audio/verify-recode.mjs path/to/current.json
```

At queue drain all 56 documents and 555 populated groups matched the independently encoded 32 kbps references. All 2,798 packet hashes and lengths matched, totaling 53,049,248 bytes and 312,441,600 samples. A public fetch of one packet per document passed SHA-256 and sample count checks. The master index was unchanged.

For a delivery rollback, use the previous variant manifest for each unchanged master. Check the live master hash first and condition the selector write on the current ETag so newer recordings stay selected. To bypass Opus on a single client use the PCM override.

#### Private separation review

After verification run `node tools/audio/audit-cuts.mjs build/narration/recode/verified.json` and open `build/narration/recode/review/listen.html`. The offline page pairs original and revised English endings with the corresponding Pāḷi openings. Keep the page and the accompanying joins.json private. Production retains its original cuts.

The candidate preserves joins with 40 ms of quiet on both sides. If the ordinary search fails at a loud splice, it looks up to 600 ms back for at least 120 ms of sustained quiet. Two joins required this wider search. Review them for a misplaced final English syllable or missing Pāḷi onset before rollout.

The December 16 audit covered 190 contiguous runs. It excluded 134 boundaries between runs. All PCM samples reconstructed exactly and 24,405 word starts kept their absolute positions. Of 2,608 language changes, 1,544 moved. The count above −45 dBFS RMS in a 20 ms window fell from 176 to one. The remaining join was Daily Chanting 227:1. Thirty original joins conflicted with word timestamps and stayed unchanged. These measures detect risk, but only listening can confirm syllable ownership. Chrome and WebKit loaded all 20 clip durations at a 375 px viewport on macOS.
