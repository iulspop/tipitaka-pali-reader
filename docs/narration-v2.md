# TPR Narration V2

## Release contract

Flutter stays the sole reader. George Creative records the bilingual performance once. Display scripts, language selection, highlights and clips reuse its timing map. System speech works independently. No listener key, account or fixed listening quota. Never overwrite an approved performance during generation. Keep personal listening history on device. Solid and TanStack Start are for administration only.

| Stage | Acceptance gate | Evidence so far |
|---|---|---|
| Quality | Compare SN 1.1, SN 22.59 and Daily Chanting. Require listening review before replacing a preferred take. | Cached samples and batch plans below |
| Catalog | Match every usable legacy recording, validate alignment and PCM, publish immutable assets before a reversible manifest switch. | Flutter timing source exported for fixtures |
| Synthesis | Route all public synthesis through one persistent scheduler per capacity pool. Identical misses share work. Recover after a crash without blindly retrying uncertain charges. | Pending |
| Delivery | Cacheable GET independent of admission. Downloads, resume, adaptive buffering, seek and offline tests across playback modes. | Pending |
| Admission | Protect current listeners. Fair expiring anonymous tickets on misses, wait estimates and device fallback. | Pending |
| Operations | Authenticated dashboard, aggregate minute reuse and alerts, cost reconciliation, queue controls, kill switch and recording review. | Pending |
| Scale | Simulate 1k and 10k daily users independently of peak sessions, 0–20% initial reuse, popular and distinct demand. Report stalls, waits and costs. | Pending |
| Rollout | Pilot before expansion. Verify live versions, playback and rollback. Retest iOS selection, follow, locate, repeat, continuous playback, preferences and video export. | V1 remains live |

Keep catalog addresses and edition identifiers separate from the performance recipe. Hash the exact synthesis input plus recipe for reuse. Record a separate digest of actual output. Use R2 for masters and immutable delivery objects, D1 for indexes and attempt accounting. The Worker must resolve only publisher-supplied inputs. Use a Durable Object to coordinate provider capacity across requests and queue deliveries. A new start should request a bounded window. Defer speculation when listeners leave or foreground demand grows. Credits and an optional generation budget gate misses only.

## Baseline on 2026-12-15

Reader source d852ef3. Production audio Worker 5931c7d4-5745-490f-ae29-f279168505be. V1 sends a cache-only POST, then a generation POST on miss. A short preview can enqueue a chain through the entire document. Queue concurrency one does not cover foreground calls. D1 had 147 rows without failure, 23 HTTP 524 errors covering 215,075 submitted characters and two other failures. These counts cannot establish billing. The earlier 21:39 UTC inventory had 146 takes with 249 blocks. Daily Chanting had 68 of 227 groups available.

| Work | Characters including separators | Stable / progressive / section-aware batches | First two cached group downloads, ms | Seconds joined |
|---|---:|---:|---:|---:|
| SN 1.1 | 2,105 | 1 / 3 / 1 | 704, 408 | 42.56 |
| SN 22.59 | 8,156 | 2 / 5 / 2 | 317, 355 | 47.12 |
| Daily Chanting | 73,701 | 22 / 24 / 41 | 825, 437 | 41.76 |

All six requests returned PCM with ordered timestamps and matching UTF-16 lengths. These are single network transfer measurements on a Mac. They exclude player startup. Absolute full-scale sample steps at the first join were 0.0210, 0 and 0.00018 respectively. This catches some discontinuities but cannot establish prosody or word accuracy. SN 22.59 occupied 2,261,838 bytes as WAV, 409,965 as AAC/M4A, 377,708 as MP3 and 402,512 as Opus at nominal 64 kbps. Retain PCM pending listening and mobile decoding tests.

Batch counts are simulations. No paid comparison was run. Stable boundaries select a content hash after 55% of a 4,500 UTF-16 unit target. Progressive targets start at 350, 800 and 2,000. Section-aware planning cuts before the group containing a heading or the first spoken line after a silent heading. A group may straddle that heading. Whole-document synthesis is infeasible for Daily Chanting. Keep the approved SN 22.59 performance intact.

### Reproduce without synthesis

With release packs and the sharded catalog installed, run from the repository root

```sh
flutter test --no-pub tools/audio/catalog_test.dart --dart-define=TIMINGS=true --dart-define='DOCUMENTS=S-i:6:1,S-iii:322:1,annya_chant_daily:1:1'
node tools/audio/baseline.mjs
cd tools/audio && npm test
```

The baseline uses only the V1 check query. Local samples and hashes are under build/narration. Review the same join in each format before deciding. Do not publish private source packs. Verify redistribution rights, funding and provider capacity before wider distribution. Podcasts, sponsorship, shared rooms and chant synthesis are separate future work.
