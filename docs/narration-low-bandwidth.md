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
