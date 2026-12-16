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

The current baseline requires the local migration index and uses only immutable V2 GETs. Local samples and hashes are under build/narration. Review the same join in each format before deciding. Do not publish private source packs. Verify redistribution rights, funding and provider capacity before wider distribution. Podcasts, sponsorship, shared rooms and chant synthesis are separate future work.

## Legacy migration and reversal

Run `python3 tools/audio/snapshot.py` to read current R2 takes into ignored local storage. Export TIMINGS for all matching catalog addresses using the fixture command above with an expanded DOCUMENTS list. Use `node tools/audio/migrate.mjs` and `python3 tools/audio/publish.py` to build and check locally. The migration refuses unaccounted masters and verifies PCM reconstruction. It retains alternative previews after the preferred chapter in each entry. Passage and word starts come from provider alignment. Ends are derived from the following character or group cut, bounded to available PCM. These are estimates, not phoneme annotations.

Only use `--upload` for private immutable copies. Every upload gets a byte comparison. Before activation save the previous v2/current object if present. Adding `--activate RELEASE_SHA256` to the upload switches the document index after verification. To roll back, PUT the saved index to v2/current or an empty JSON object with an empty documents map for the initial release. V1 masters, catalogs, permissions and reader remain unchanged. No cache purge is needed for digest URLs. After a Durable Object migration, keep the binding and migration history intact when reverting code. Do not restore an older Worker that allows cache probes to start jobs.

On Dec 15 the snapshot matched 146 masters across 15 plans. All 320 group renditions reconstructed their respective masters. Three of 14,314 word ends exceeded the cut by up to 80 ms before clamping. Final release 42fa4c6ba1e79e4bca894d54dad8b984af4c9bf2f2f823443a6e595f331016b0 has 625 objects. Four Node tests passed including an isolated Miniflare GET test without provider or D1. Flutter reader tests passed 147 with one skip.

### Delivery pilot

All 625 R2 uploads passed remote readback. Worker d1837e20-85fb-442f-be20-10425712218c serves immutable assets and a mutable document pointer. The first pointer selects SN 22.59 alone. Run `node tools/audio/verify-delivery.mjs 9e5095` to verify its manifest, timing and first audio asset against V1. Flutter uses verified device storage with GET coalescing and an explicit download action. Unpublished groups still use the V1 path online. Downloads cannot request generation. Offline reading also needs the corresponding text packs.

Reader tests passed 148 with one skip. The local Flutter web build played the live V2 recording in Playwright WebKit with V1 requests blocked. A transparent selection textarea intercepted the native menu button. With the scoped CSS rule in place a trusted touch reached the button, stopped queued audio and started the selected passage. This used synthetic long-press events and emulated touch. Physical iOS verification remains open.

The production web reader version 3107a4bb-2411-478d-9e2e-5beabe3513c6 deployed from ccaeea4. WebKit against the live site fetched the pilot manifest and three audio groups over V2, with V1 blocked. The native action received the tap and audio restarted. This verifies browser scheduling and network delivery, not subjective quality. Paid paths still run V1. Do not widen paid admission based on this cache test.

## Paid work coordination

A single SQLite Durable Object named `elevenlabs:primary` grants revocable Queue offers. A fresh offer is required to claim a provider call. Queue messages contain an input hash and a random token. The consumer resolves catalog content privately, checks the hash and checks R2 again before generation. The public client cannot submit text. Old chain messages are retired. Existing chapter takes still win over previews. New short works fit one 4,500-unit performance. Longer texts use progressive batches and only the requested batch enters the pool.

One slot is configured initially. The observed maximum concurrency header can reduce capacity. The queue consumer ceiling is ten. Budget is unlimited by default. When set, the UTC daily budget reserves submitted character count, including uncertain outcomes. Provider-reported cost is a separate field. A rotating anonymous network key limits simultaneous distinct waiting jobs and is removed at completion. Waiting demand expires after 30 seconds without renewal. Running attempts have an 11-minute lease, longer than the provider timeout. Ambiguous 524s and lost responses remain on hold. Never clear one based only on elapsed time. Check the provider request ID, ledger, D1 and R2. Only a confirmed size rejection or a known oversized input authorizes splitting. Explicit 429s back off with at most three attempts in one retry cycle. Credential and credit rejections temporarily pause admission.

Ten Node tests passed with a mocked provider, including 25 simultaneous requests sharing one bilingual call, a simulated process restart with an unresolved charge, 413 split and reassembly, bounded 429 handling and budget reservations. Production synthesis is not exercised by these tests. Wrangler reads the generated SQLite migration from dist/tpr_audio/wrangler.json. Preserve its tag on later builds.

### Incident and rollback gate

On 2026-12-16 UTC the original V1 check query returned cached previews but still enqueued the entire chapter. The Daily Chanting first chapter job matched D1 attempts 173, 174 and 175 at 00:56:43, 00:59:49 and 01:02:55. All returned HTTP 524. The timing and input are consistent with the baseline probe triggering the chain. The total was 28,083 submitted characters. No conclusion about billing is possible from D1. Check ElevenLabs usage before considering any retry. The check-only hotfix a72fd7b9-aec2-43de-8f91-b219e4bdc2da deployed from cc268b1 with an early return on short hits. Both verification scripts now avoid the V1 endpoint entirely. Never roll back to the old check behavior.
