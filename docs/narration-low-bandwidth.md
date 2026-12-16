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

Open `build/narration/pronunciation/listen.html` in a browser. This self-contained local file is the only file a reviewer needs. The first set includes Cittaṃ and Cetopadosahetu. Use **Replay focus line** for the latter. The second set checks whether the preference carries over to the opening of SN 1.1. Score A–D independently in each set and press **Save scores** before closing the page. Compare the saved scores against the separate `answer-key.json` in the same folder only after listening. Each set uses a separate permutation, in A–D order. Keep that key with the corresponding copy of the HTML.

George Creative used the same voice, model, settings, seed and unchanged English lines in every version. Roman Pāḷi was preserved. The existing TPR converter received lowercased Pāḷi words for Kannada, Sinhala and Devanagari, with punctuation retained outside conversion. The comparison covers the whole conversion process including any spelling artifacts. It cannot separate script effects from variation between performances on a single take. No winner has been declared.

The Roman SN 1.1 case reuses crossing-1. Seven private jobs completed once each via the production capacity pool, with 3,299 submitted UTF-16 units, 1,450 reported credits and 264 seconds of new audio. Worker version `4280a93f-40f5-4fdb-a24e-b5d81def7297` checked the allowlisted digests and English pairing. Dashboard `554d6aaf-d83b-40e8-b3ab-0f162fdb0b43` closed the temporary route after completion. An authenticated POST to the removed route returned 404. No public replacement was made.

To rebuild with private artifacts present, run from the repository root.

```sh
dart --packages=.dart_tool/package_config.json tools/audio/script_inputs.dart
node tools/audio/script-study.mjs
node tools/audio/check-script-study.mjs
```

The builder uses the frozen local catalogs and private take metadata and PCM blocks. It reuses the local answer key when present. Do not include these files in a reader deployment. Both mobile Chromium and WebKit profiles played all eight focus clips offline, fit the viewport and exported a test score sheet. The Worker suite passed 121 tests, dashboard 14 unit and 14 browser tests. Browser checks verify mechanics only. Pronunciation requires listening review.
