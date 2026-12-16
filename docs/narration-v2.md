# TPR Narration V2

## Operator summary, 16 December 2026

[Open the dashboard](https://tpr-narration-admin.polyanova.workers.dev/) to check generation, capacity and publication. [Check recovery steps](#incident-and-rollback-gate) before intervening in a failed job. [Review the latest demand replay](#confirming-active-demand-under-pressure) before increasing traffic.

The reader, audio service and admin dashboard are live. Cached playback and incremental generation are enabled. The last verified configuration had one effective synthesis slot, a hard account ceiling of five and no daily character budget. Preserve that ceiling until the owner confirms a change. Stop new generation with the dashboard switch if failed jobs, costs or unexpected traffic accumulate. Keep delivery online. Reconcile uncertain charges before considering another submission.

**Capacity decision.** Keep the pilot conservative. The three measured chapters averaged 65.12 seconds of provider time. At 10,000 uniformly distributed starts per day with one distinct chapter per cold listener, even 20% warm starts require 6.03 continuously busy slots on average. At zero reuse the requirement is 7.54. These figures exclude subsequent chapters, bursts, publication delays and retry overhead. Seek confirmed Enterprise capacity and funding before promising immediate cold starts at that scale. Verify redistribution permissions before wider distribution.

**Checks still requiring people or hardware.** Review the [private comparisons](#private-quality-study-16-december-2026-utc) by ear before replacing preferred recordings. Confirm selection, playback, lock-screen behavior and resume on a physical iPhone. Mobile WebKit results below are emulation.

## Production verification

On 16 December, Cloudflare routed 100% of traffic for each service to the following versions. Generation admission remains at one slot. Routing all traffic to the new code does not increase admission.

| Service | Source commit | Cloudflare version |
|---|---|---|
| [Flutter reader](https://tipitaka-pali-reader.polyanova.workers.dev/) | `313048c` | `2289c9b3-609a-4097-bae3-5bbd44ddb7ac` |
| Audio | `fc86526` | `23b858db-40c6-4913-9405-18c6b5973198` |
| [Dashboard](https://tpr-narration-admin.polyanova.workers.dev/) | `e89cca3` | `85b5cef8-8afb-4f27-8db7-8c4fda429e77` |

The [full delivery audit](#audit-all-live-takes-and-measure-continuous-coverage) checked 867 distinct objects, 436 takes including all 320 migrated takes, and 19,571 word spans. No legacy asset was missing. The selector SHA-256 stayed `128b4d7d1d45ee6d45afa27cfae457be5a5ea42a6aa3cf666d7a13663850e87e` across the audit. The dashboard and public manifests agreed on 20 complete and six partial editions, 401 of 2,600 passage groups and 9,583.36 seconds of preferred audio. These counts cover the published editions only.

The JavaScript bundle and service worker matched the local build byte for byte. Mobile WebKit emulation scheduled cached SN 22.59 in 304 ms for Pāḷi, 394 ms for English and 367 ms for both. The sampled transitions had zero scheduling gaps. Read from here scheduled in 253 ms and the subsequent offline seek in 53 ms. Neither check issued writes. These single runs measure browser scheduling, not audible startup on hardware or population percentiles.

Unauthenticated dashboard, status and coverage requests returned 401. Authorized checks passed. There were no open billing reviews or pending publications. The ledger remained at 23 attempts and 22,420 reported credits. The verification used existing audio.

The release rerun passed 237 Flutter reader tests with FFmpeg enabled, 115 audio tests, 14 Vitest tests and 14 Playwright dashboard tests. Dashboard type checking and build passed.

## Release contract

Flutter stays the sole reader. George Creative records the bilingual performance once. Display scripts, language selection, highlights and clips reuse its timing map. System speech works independently. No listener key, account or fixed listening quota. Never overwrite an approved performance during generation. Keep personal listening history on device. Solid and TanStack Start are for administration only.

| Stage | Acceptance gate | Release evidence |
|---|---|---|
| Quality | Compare SN 1.1, SN 22.59 and Daily Chanting. Require listening review before replacing a preferred take. | [Private comparisons](#private-quality-study-16-december-2026-utc) and [long streaming trial](#long-private-stream-and-dhammapada-pilot). Preferred takes retained |
| Catalog | Match every usable legacy recording, validate alignment and PCM, publish immutable assets before a reversible manifest switch. | 146 original masters migrated. [All 320 migrated takes verified](#production-verification) |
| Synthesis | Route all public synthesis through one persistent scheduler per capacity pool. Identical misses share work. Recover after a crash without blindly retrying uncertain charges. | Single pool live with simulated fault tests |
| Delivery | Cacheable GET independent of admission. Downloads, resume, adaptive buffering, seek and offline tests across playback modes. | Immutable GET, downloads and buffered playback live. Local resume tested in all three modes |
| Admission | Protect current listeners. Fair expiring anonymous tickets on misses, wait estimates and device fallback. | Expiring waits and device fallback live. Priority adapts to buffer pressure, age and measured speed |
| Operations | Authenticated dashboard, aggregate minute reuse and alerts, cost reconciliation, queue controls, kill switch and recording review. | Authenticated controls live. Recording review live. Optional analytics live. Retakes and pronunciation revisions tested with mocks |
| Scale | Simulate 1k and 10k daily users independently of peak sessions, 0–20% initial reuse, popular and distinct demand. Report stalls, waits and costs. | [Daily demand](#confirming-active-demand-under-pressure) and [continuous listening](#continuous-listening-under-limited-capacity) simulations. Five slots cannot sustain 10,000 distinct cold chapter starts per day |
| Rollout | Pilot before expansion. Verify live versions, playback and rollback. Retest iOS selection, follow, locate, repeat, continuous playback, preferences and video export. | Cached pilot widened. Physical iOS pending |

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

One slot is configured initially. The observed maximum concurrency header can reduce capacity. The account owner confirmed a maximum of five concurrent calls. The Queue consumer, admin form and Durable Object enforce this ceiling. A higher provider header cannot lift it. Budget is unlimited by default. When set, the UTC daily budget reserves submitted character count, including uncertain outcomes. Provider-reported cost is a separate field. A rotating anonymous network key limits simultaneous distinct waiting jobs and is removed at completion. Waiting demand expires after 30 seconds without renewal. Running attempts have an 11-minute lease, longer than the provider timeout. Ambiguous 524s and lost responses remain on hold. Never clear one based only on elapsed time. Check the provider request ID, ledger, D1 and R2. Only a confirmed size rejection or a known oversized input authorizes splitting. Explicit 429s back off with at most three attempts in one retry cycle. Credential and credit rejections temporarily pause admission.

Ten Node tests passed with a mocked provider, including 25 simultaneous requests sharing one bilingual call, a simulated process restart with an unresolved charge, 413 split and reassembly, bounded 429 handling and budget reservations. Production synthesis is not exercised by these tests. Wrangler reads the generated SQLite migration from dist/tpr_audio/wrangler.json. Preserve its tag on later builds.

### Incident and rollback gate

On 2026-12-16 UTC the original V1 check query returned cached previews but still enqueued the entire chapter. The Daily Chanting first chapter job matched D1 attempts 173, 174 and 175 at 00:56:43, 00:59:49 and 01:02:55. All returned HTTP 524. The timing and input are consistent with the baseline probe triggering the chain. The total was 28,083 submitted characters. No conclusion about billing is possible from D1. Check ElevenLabs usage before considering any retry. The check-only hotfix a72fd7b9-aec2-43de-8f91-b219e4bdc2da deployed from cc268b1 with an early return on short hits. Both verification scripts now avoid the V1 endpoint entirely. Never roll back to the old check behavior.


## Widening and operations

After the SN 22.59 pilot the cached index expanded to 15 plans. The verification script matched one group and its timings per plan. Retain build/narration/before-widen.json as the previous index. Before restoring, check v2/current still matches the release being reversed. Stop if it has since changed. Restore the previous index with a conditional PUT against the checked ETag. Rerun the pilot verification. Paid capacity remains one.

| Live service | Verified version after the waiting room reader update |
|---|---|
| [Reader](https://tipitaka-pali-reader.polyanova.workers.dev/?read=sn22.59) | e5ae89f7-2e94-4e69-8688-99148605de7f |
| Audio | ed5e0936-bf47-4067-8031-454dd381ec4e |
| [Admin](https://tpr-narration-admin.polyanova.workers.dev) | f7183c02-e4ff-4327-8fea-421ad3136932 |

Anonymous page and API requests returned 401. Authenticated requests returned 200. Sign in as admin with the separately provisioned password. Rotate ADMIN_PASSWORD through Wrangler if compromised. Disable generation in the console for unexpected spend, unresolved charges or sustained failures. Already claimed attempts may finish. Check queue age, actual usage against the provider, unknown ledger outcomes and available credits before resuming. Re-enable conservatively and verify delivery independently with the GET script. Keep the daily budget blank for unlimited generation within provider billing settings.

Reader tests passed 151 with one skip. Emulated WebKit verified production selection and cached playback with V1 blocked. Six admin unit tests and three mocked Playwright flows passed. The audio suite passed 18 tests including Miniflare and capacity simulation.

## Capacity experiment

Run `node tools/audio/simulate.mjs`. Each simulated listener requests 20 minutes. Arrivals are uniform over a day except the shared case where 10% arrive together at noon across ten books. Peak includes waiting listeners. Distinct sessions each request a different book. A session switches to device speech after 600 seconds waiting for any batch. This patience assumption is only for simulation.

Generation takes 5–9.6 seconds per 25 seconds of bilingual audio rounded up to seconds. Mono assumes twice the source audio per listening minute. Progressive batches use 350, 800, 2,000 then 4,500 characters at 761 characters per bilingual minute. Other scenarios use fixed 25-second units. One batch is requested ahead. Transfer takes one second or 3–30 seconds on slow networks. Linear generation speed, constant transfer per batch, no retries and perfect storage simplify the model. This estimates capacity and excludes Worker CPU, database throughput and actual provider billing.

| Daily | Case | Initial % | Slots | Peak | Completed | Calls | Minutes served | Hit % | Start p95 s | Queue p95 s | Stalled transitions % | Million chars |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1000 | distinct | 0 | 1 | 94 | 43 | 12161 | 4723 | 0 | 590 | 585 | 99.7 | 3.86 |
| 1000 | progressive | 20 | 5 | 24 | 1000 | 4836 | 20000 | 19.4 | 46 | 41 | 5.5 | 12.27 |
| 1000 | distinct | 20 | 1 | 92 | 300 | 13646 | 9305 | 41.7 | 583 | 583 | 57.3 | 4.33 |
| 1000 | distinct | 20 | 5 | 24 | 1000 | 38688 | 20000 | 19.4 | 12 | 11 | 1.9 | 12.27 |
| 1000 | popular | 0 | 1 | 117 | 1000 | 480 | 20000 | 98.6 | 1 | 50 | 1.2 | 0.15 |
| 1000 | slow | 100 | 1 | 24 | 1000 | 0 | 20000 | 100 | 29 | — | 18.1 | 0.0 |
| 1000 | mono | 20 | 5 | 205 | 728 | 31542 | 16912 | 22.9 | 581 | 564 | 76.5 | 20.0 |
| 10000 | distinct | 0 | 1 | 162 | 29 | 12461 | 2940 | 0 | 599 | 591 | 99.9 | 3.95 |
| 10000 | progressive | 20 | 5 | 202 | 1976 | 14772 | 53418 | 73.6 | 581 | 559 | 40 | 18.61 |
| 10000 | distinct | 20 | 1 | 177 | 1990 | 12177 | 42552 | 92.5 | 595 | 591 | 3.8 | 3.86 |
| 10000 | distinct | 20 | 5 | 485 | 2032 | 58293 | 60698 | 64.8 | 568 | 568 | 32.3 | 18.48 |
| 10000 | popular | 0 | 1 | 1134 | 10000 | 480 | 200000 | 98.5 | 1 | 76 | 1.5 | 0.15 |
| 10000 | slow | 100 | 1 | 177 | 10000 | 0 | 200000 | 100 | 29 | — | 17.8 | 0.0 |
| 10000 | mono | 20 | 5 | 300 | 2139 | 36488 | 51923 | 75.8 | 569 | 554 | 20.6 | 23.14 |

Start and queue percentiles exclude abandoned requests. Hit rate counts served minutes already cached at request time. Heavy abandonment inflates it because warm sessions finish while cold ones leave. Track completion and stalls alongside reuse. Multiply submitted characters by the contracted credits per character and effective cost per credit for an illustrative spend. Reconcile charges with provider reports. Neither one nor five slots sustains the simulated 10,000 distinct mostly cold sessions. Protect active playback, show waits and offer device speech. Keep the pilot slot setting until live observations and provider capacity justify expansion.


## Listener and operator checks

Voice and speed offers **Resume last passage** for an interrupted George reading. The checkpoint contains an edition digest, passage address and language in local preferences. Playback restarts at that passage, respecting the current language setting. Finishing removes the checkpoint. Explicit word selection and recording a clip bypass the resume action. The reader suite exercises all three language modes. The live WebKit test on reader 4c6ceb7e confirmed a trusted menu tap, audio restart and successful asset GET with legacy requests blocked.

In Recording review choose the edition by the first twelve characters of its plan digest. SN 22.59 starts with 9e5095421a81. Choose a group and audition each alternative, pausing to record notes at the playhead. The panel loads the latest 20 group notes and shows those for the selected take. Notes are private and remain outside the public digest namespace. Confirm approval only after listening across both joins in all three modes. Reopening the same group and approving its prior take restores it. A concurrent index change rejects the write. Reopen the edition before trying again. Previously downloaded offline copies can remain on the older take.

Production review returned the 30-group SN 22.59 manifest and a matching asset digest. Publication, reversal, stale writes, invalid assets and private notes were tested with fixtures only. No preferred recording changed in this check.


## Playback statistics and admission

The production dashboard reported account ceiling 5, effective capacity 1 and no daily budget after deployment. The configured slot count applies to TPR. Keep headroom if other software shares the same account. Confirm a changed plan with the owner before editing tools/audio/account.mjs and rebuilding the Queue configuration. Cached GETs, local downloads and system speech bypass these limits.

Voice and speed has an opt-in playback statistics switch, off by default. The reader counts completed audio milliseconds adjusted for playback rate, reused milliseconds, starts, first-group loading time, group transitions, waits over 250 ms, time spent in those waits and device fallbacks. It sends batches after about a minute of listening or when playback exits. Offline listening and clip export skip reporting. Closing the browser can lose unsent samples. The eight counters contain no document, account, session, location or language fields. Like other HTTP endpoints, the network receives the connection IP. The scheduler uses a rotating network hash for an in-memory report rate limit. It keeps SQLite minute totals, querying the latest day and pruning older totals on the next report.

The dashboard distinguishes missing cost headers from zero charges. First-group latency excludes device output and does not establish audible startup. Sampled waits indicate buffer pressure. The five-minute uncached listening rate, last 30 successful audio generation speeds, queue age and stall ratio adjust the priority window from 5 to 30 seconds under pressure. Admission still enforces configured slots, provider maximum, pauses and optional budget before paid claims. Anonymous samples cannot increase those limits. Provider credit exhaustion is detected reactively. No live credit balance is assumed.

The compiled production JavaScript matched the local build byte for byte. WebKit emulation again exercised cached playback and the native Read from here button. No production sample counts were available during verification.


## Automatic publication and private revisions

The private timing release `91635cc57270a462d25166c137cb100cf4432cccda05d20997f4172e98e2069f` contains 513 objects and 414,175,228 bytes. All objects passed remote readback and the private selector matched the local pointer. The eight shard indexes exactly matched the installed catalog. There are 26,038 addresses for 25,757 distinct plans and 2,083,106 groups. These are alignment instructions. They do not represent 2 million playable recordings. The 151 plans with multiple addresses retain separate offsets for all 432 aliases. The live review check still showed 15 published editions, and GET verification matched one available group in each. Recomputing all 320 local timing assets gave identical results.

Successful claims record a publication task alongside the completed ledger entry. It reads verified private map ranges and existing PCM, checks sample lengths, alignment and audio presence, writes digest assets and conditionally updates the catalog pointer. Competing publications retry independently of synthesis. Existing preferred entries stay first. For split work, each task resolves the same cuts as V1. It waits for every part before streaming the joined wire bytes into immutable storage with verified digests. The manifest keeps the contributing inputs and their offsets. The pool reissues unacknowledged publication messages at 15-minute intervals for up to three sends. They have no paid claim path. The dashboard alerts after the third acknowledgement deadline. A crash before completion or exhausted retries can still leave V1 ahead of V2. Never regenerate to repair publication. Check the master, delivery index and job state separately. Review elevated publication errors before increasing admission. The shared pointer can become a write bottleneck.

To rebuild from matching private release packs and the existing eight build/audio-catalog shards, run serially from the root. Parallel Flutter invocations can conflict during native asset compilation.

```sh
for i in 0 1 2 3 4 5 6 7
do
  flutter test --no-pub tools/audio/catalog_test.dart --dart-define=FULL=true --dart-define=TIMINGS=true --dart-define=SHARDS=8 --dart-define=SHARD="$i" || exit 1
done
flutter test --no-pub tools/audio/catalog_test.dart --dart-define=ALIASES=true --dart-define=TIMINGS=true
node tools/audio/pack-maps.mjs
python3 tools/audio/publish.py --timings
node tools/audio/verify-maps.mjs
```

The last check uses the local legacy migration snapshot. Save the prior private/timings/current before activation. After verifying the digest, add `--upload --activate DIGEST` to the private timing publish command. Keep `--timings` present. The public legacy snapshot publisher should never be used to overwrite a live catalog that has accumulated approvals. Restore the previous private pointer to roll back. On the first rollout there was no prior selector. Storing the JSON value `null` there stops dispatching new automatic publications while preserving public recordings. Already queued publication tasks use their original release.

In the authenticated review panel select a published group and expand the regeneration controls. Leave both fields blank for a new take or replace one exact word with a spoken spelling. The revision applies to all occurrences in that group. The displayed text stays unchanged. Estimate the characters before confirming a paid job. The same revision and edit reuse the same key. Waiting drafts expire after 30 seconds without demand. Check private takes to audition and annotate. Listen across joins before approving. A prior approved take can be restored with the same approval control. The candidate uses one group of at most 4,500 characters. In-word positions for a changed spelling are interpolated.

The simulated provider verified one call for duplicate confirmations, a private draft with original coordinate length and an unchanged public index. Browser tests exercised cancellation and confirmation. Approval and reversal used fixture storage. No production retake was requested. No new paid attempts were visible in the scheduler ledger at the check. That ledger does not settle historical 524 billing.

## Publication recovery and capacity verification

The 22 audio tests include an in-process SQLite burst through the production scheduler. At time zero 500 listeners shared one job and another 500 requested different passages. With five slots and 10-second synthetic calls, 15 jobs completed in three waves with one claim for the popular passage. The other 486 reservations expired without heartbeats. The test reopens the scheduler between waves and repeats claim delivery. It exercises the scheduling logic, excluding production network latency and storage throughput. A separate regression covers a new listener behind a prefetch when only one slot remains. A mocked 413 produced two pieces and an identical immutable replay. A lost queue send recovered after a scheduler restart with one attempt in the ledger. Silence is rejected before a provider master becomes reusable.

The reader now rechecks missing groups on demand after 30 seconds or on returning online from an offline lookup. Available groups continue using the in-memory manifest. A download requests a refresh. Flutter reader tests passed 151 with one skip. Admin checks passed six Vitest tests and three Playwright flows. The deployed reader bundle matched SHA-256 `1a0628c744bc91c8b68c1c7cdfc736e72b2f4f8d11fd55727a7022379c3f9d5d`. Mobile WebKit emulation scheduled cached SN 22.59 audio after a trusted Read from here click with V1 traffic blocked.

Run `node tools/audio/check-codecs.mjs` after baseline generation with Playwright installed in the admin project. Set WEBKIT_PATH for a custom WebKit executable. All three cached openings decoded in Chrome and WebKit mobile profiles. Numbers below are single-run decode times in milliseconds and duration differences from source PCM, rounded to milliseconds. Browser profiles run on macOS.

| Format | Chrome decode | WebKit decode | Chrome duration difference | WebKit duration difference |
|---|---:|---:|---:|---:|
| WAV | 5–6 | 6–18 | 0 | 0 |
| AAC in M4A | 16–18 | 26–37 | 0 | +11 to +27 |
| MP3 | 17–19 | 21–30 | 0 | +48 to +64 |
| Ogg Opus | 52–61 | 65–88 | 0 | 0 |

Keep PCM for now. Opus is a candidate for physical device and listening tests. Matching duration alone cannot verify word alignment or perceived quality. The [timestamped dialogue stream documentation](https://elevenlabs.io/docs/api-reference/text-to-dialogue/stream-with-timestamps) recommends staying within 2,000 characters and lists v3 as the default. George Creative v4 streaming support and latency remain unverified. The deployed provider parses a chunked response from the existing non-streaming dialogue endpoint. A live streaming comparison needs separate paid approval.

Cloudflare reported 100% traffic to each version below on December 16 UTC. A read-only check matched one group per migrated edition across all 15 editions. Production status returned five as the hard ceiling, one configured and effective slot, no daily budget, zero pending publications and zero scheduler attempts over the prior day.

| Worker | Verified version | Earlier rollback target |
|---|---|---|
| tpr-audio | 861a064a-00a3-4b5a-abf5-354c350d3a41 | 7c664720-fa93-4a4d-8c0b-88b8c98f5d64 |
| tpr-narration-admin | 86e855d3-3c49-40c9-8f54-0bb0df879396 | 618631a9-baec-44a5-908e-e8760103df10 |
| tipitaka-pali-reader | f9903a25-55d2-464c-890d-696008e8b884 | 8622bf24-d5d4-49b2-ac3f-6ade2fc41ee6 |

Before reverting audio, pause new paid work and check that running jobs and pending publications have drained. Earlier builds do not acknowledge release tickets. Keep the SQLite tables, current R2 selectors and immutable assets intact. Use the deployment history for the affected Worker and verify its version, authenticated status and cached GETs afterwards. Confirm a live version still matches the table before using these rollback targets.

## Waiting room checks

A pending V1 response now supplies an anonymous receipt shared by listeners waiting for the same recording. Flutter posts it as plain text to /v2/wait with the current playback intent. No document text, identity or paid claim token appears in that request. A running synthesizer needs one indexed status lookup. Waiting listeners renew the 30-second reservation and may promote the next passage when playback runs out of buffer. Polling cannot start a new job. Leaving stops future renewals. A completed or expired receipt returns HTTP 204. The reader resolves the group again to pick up the recording or remaining split work. HTTP 404 falls back to the original request flow during server rollback. Earlier clients can continue using V1.

The displayed time estimates when generation may **begin**. The estimate uses up to 30 successful provider timings within 24 hours, submitted character counts, elapsed work on each busy slot, the configured budget and scheduler ordering. At least three observations are required. A provider cooldown, overdue active work, deferred prefetch or position outside the first 128 eligible jobs suppresses the estimate. Jobs may move as new requests arrive. This is a forecast under current conditions and assumes roughly linear generation time per character.

The SQLite tests cover receipt reuse after restart, priority promotion, expiry, rejected claim attempts, two slots with unequal outstanding work, and absent estimates when conditions change. The Miniflare test holds one mocked provider call open while 25 requests share a receipt, then verifies the handle stops serving status on completion. Flutter tests simulate both completion and server rollback.

Cloudflare reported 100% traffic to audio version `59e2f4a9-d1f6-4e47-861c-4e173b2978db` and reader version `8ba769fc-1e83-4545-97cc-9391e6791050`. The previous versions in the publication recovery table are the immediate rollback targets. The reader JavaScript matched the local build. The dashboard still reported one effective slot, a ceiling of five and no daily budget. All 24 Worker tests and 153 Flutter reader tests passed with one Flutter skip. Immutable GET verification passed for a group in each of 15 migrated editions.

Run `node tools/audio/check-wait.mjs` with the migration snapshot and admin Playwright dependencies. Set WEBKIT_PATH if using a custom WebKit executable. The deployed UI in mobile WebKit emulation performed one probe, one admission, two status checks and then scheduled two buffers from local SN 22.59 audio. All audio network traffic was intercepted. A separate live cached playback check blocked V1 and observed successful V2 GETs and a trusted Read from here click followed by rescheduled audio. Neither check measures physical speaker output or live generation latency.

## Coverage and publication repair

Open **Check coverage** in the authenticated console. This reads up to 20 current manifests per page, only on request. The digest and edition must match. Totals count the preferred recording for each published group, including repeats in reading order. The first gap is one-based. Missing groups elsewhere in a partial edition can follow a recorded opening. A group is an audio unit of variable length, so a group fraction is not a time or text percentage. This view measures publication. To verify the actual bytes of the migrated edition set, run the checks below. An intentional change to a migrated edition will fail the snapshot comparison. Investigate version history before updating the baseline.

```sh
node tools/audio/verify-maps.mjs
node tools/audio/verify-delivery.mjs --all
```

The admin build uses the optional local build/identity-documents.json audit to include reference and title labels in the server bundle. Unmatched addresses, including the opening of S-i, show their catalog address. Clicking a title opens its edition for recording review. The dashboard disables links to changed revisions until refreshed.

The December 16 UTC authenticated production response matched the local migration snapshot for all 15 editions, with 285 of 2,466 groups published and 6,754.24 seconds of preferred bilingual audio. Ten editions were complete. These totals cover only editions with published manifests.

| Partial edition | Groups published | Total groups | First missing group |
|---|---:|---:|---:|
| Daily Chanting | 68 | 227 | 9 |
| A Chanting Guide (Dhammayut Order) | 37 | 801 | 4 |
| Safeguard Recitals | 11 | 979 | 1 |
| Chanting for Meditators | 10 | 295 | 1 |
| S-i:1:1 | 3 | 8 | 1 |

After the third automated publication deadline, check queue logs, the private timing selector and the saved master. Correct the underlying issue. Use **Retry publication** on the matching expired row, even if paid work is paused. The server accepts only the current token and deadline, loads the original document and edit from its stored receipt and queues one release message. This action cannot request synthesis or approve a draft. A concurrent retry or stale confirmation is rejected. A send failure restores eligibility. If no acknowledgement arrives after another 15 minutes, investigate before trying again. Setting the timing selector to null now leaves pending receipts outstanding. Treat missing receipts after a pre-completion crash as a separate investigation.

Tests covered a paused scheduler, duplicate confirmations, saved private edits, stale deadlines, queue failure, coverage pagination, digest mismatches and mobile layout. No production repair or paid synthesis was requested. The dashboard returned 401 without credentials, and an authenticated Chrome check opened all 30 groups of SN 22.59 from the coverage table. Cloudflare reported 100% traffic to tpr-audio `e8ace412-1b3b-4773-8b52-bbf7ddd6d7f5` and tpr-narration-admin `05c3e3ab-0bf9-402b-b328-1a1708cfa3ea`. Previous versions are `59e2f4a9-d1f6-4e47-861c-4e173b2978db` and `86e855d3-3c49-40c9-8f54-0bb0df879396` respectively. Revert the admin first if needed.

Full verification matched all 625 immutable objects and 335,217,072 bytes, including the release root, 15 manifests, audio and timing files. The independent timing reconstruction matched 320 renditions including alternatives. The final dashboard check showed zero pending or overdue publications, one effective generation slot, a hard ceiling of five and no daily budget. The Worker suite passed 25 tests. Admin TypeScript checks, eight Vitest tests and four Playwright tests passed.

### Reusing existing performances across editions

From `tools/audio`, run `node seed-reuse.mjs --audit` against the original migration snapshot, private maps and packed corpus. The script writes `build/narration/reuse.sql` locally. Apply migration 0004 and the idempotent inserts before switching Workers. The table holds public recording references and SHA-256 digests only. A match requires the same provider recipe, exact text and ordered language offsets, plus a still-preferred asset in the current source manifest. Edited pronunciation candidates never seed the index. A superseded reference is skipped. See the alternate source policy below.

The original 285 preferred groups produced 253 distinct keys. Scanning 2,083,106 groups in 25,757 plans identified 14 additional compatible positions in eight plans. This measures available reuse at migration, not listener hit rate. In Miniflare a three-group revision reused both neighbors, submitted only the middle change and rebuilt target word positions. A cache probe makes no publication or synthesis request. For a new bounded recording, publication also attaches up to 32 compatible missing neighbors within the same original window. Reuse alone can serve playback without creating a downloadable edition. Different cold windows arriving before either publishes may still synthesize shared fragments. Identical job keys share one claim.

Keep the original short bilingual performance together when wholly missing. For longer works, respect section cuts inside progressive windows. Existing chapter and batch recordings stay playable. To roll back, drain outstanding bounded jobs and release receipts first, then restore the prior Worker. Earlier Workers cannot decode the optional fifth locator field. Leave the additive lookup table and immutable assets intact.

Deployment `0be573a` passed 28 Worker tests, build and dry run. Verified the 253 seeded D1 records by exact comparison before rollout. Cloudflare reported 100% traffic on `e194faaf-efef-42b1-98f3-2f279b4d4102` at 02:11:39 UTC on 16 December 2026. All 625 migration objects matched (335,217,072 bytes). Mobile WebKit emulation with V1 blocked fired the native Read from here button and scheduled cached SN 22.59 audio. Physical iPhone verification remains open.

A live request started at 02:11:09 UTC, before deployment and the browser test, and completed across the rollout. The ledger reported 2,762 submitted characters, 1,215 provider-reported usage units and 218.48 seconds. Verified all nine audio and timing pairs in the sixteenth edition over immutable GETs by digest and duration. The index grew to 262 references with zero pending or overdue publications. This was an observation of normal traffic. No synthesis experiment was initiated for this change. The pilot remains at one effective slot with a hard ceiling of five.

### Offline downloads across editions

Reader `2439a5b` uses `GET /v2/reuse/{edition}/{page}` only when an explicit download has gaps. Each page covers 64 groups. The endpoint returns compatible public asset digests or null entries, never passage text, private edits or source coordinates. It cannot claim generation or publish a recording. A preferred target asset takes precedence. Playback uses the original wire timing and target reader offsets. The reader saves a separate offline index after verifying the assets. An incomplete replacement leaves the previous completed index available. Browser eviction can still remove downloads. Download the text separately.

For a repeatable check against the original migration snapshot, run `node seed-reuse.mjs --verify-downloads` from tools/audio. From the repository root run `flutter test --no-pub tools/audio/check_download_test.dart`. These live checks use only public GETs and compare preferred assets with the migration snapshot. Investigate intentional changes to preferred recordings before updating expectations.

Cloudflare reported 100% traffic on Worker `97c52797-3c13-4702-80ae-a765b2821524` and web `118eff1a-ae11-4cd7-8ace-9d40ff535a82`. The web bundle matched SHA-256 `fafb0969d5f32652a4cd3f53ed565bac593fa199972967a28078d80c8641f714`. Two initial GET checks returned 404 after deployment. A subsequent full check verified 14 matching positions across eight plans, nine pages and nine unique asset hashes. Flutter retrieved a real shared passage after reopening the local store with HTTP blocked. Mobile WebKit emulation scheduled audio after a trusted Read from here tap on SN 22.59 with V1 blocked. This did not test physical iPhone output. Reader tests passed 154 with one skip. All 28 Worker tests passed. The dashboard reported no outstanding releases and a provider limit of five with one effective pilot slot.

For rollback restore web `8ba769fc-1e83-4545-97cc-9391e6791050` then Worker `e194faaf-efef-42b1-98f3-2f279b4d4102`. Existing manifests and the prior reader cache remain compatible. Older clients ignore the separate download index.

### Credit exhaustion and recovery

An insufficient-credit response closes new admissions for at least five minutes. Authentication or permission refusals close admissions for at least a minute. Honor longer numeric or HTTP-date Retry-After values. For these incidents and rate limits of 30 seconds or more, release queued listeners to the existing device fallback, revoke pending offers and let already claimed work finish. Short throttles retain the bounded retry behavior. The operator can still pause all new paid requests. Cached delivery and publication recovery continue independently.

The dashboard shows the cause and earliest retry time. Verify credits or credentials before relying on recovery. There is no timer-triggered probe. After cooldown only one fresh request can run until successful synthesis confirms recovery. Neither a cache hit nor a late pre-outage response can reopen the pool. The hold survives restart in a separate SQLite table. Keep the table in place on rollback. Previous versions ignore the hold after the original resume timestamp, so pause first during a live incident.

Verification included a simulated exhausted account with an active listener and a waiter, a stale queue offer, a restart, conflicting retry deadlines, recovery after cache hits and Flutter receipt fallback. Before private trials, Worker `a783ec56-5679-4fc0-a845-8969ae9fc4d5` and dashboard `5cc06e15-338a-4e30-915f-bcdbaf882aef` served all traffic. Tests passed 31 Worker, six Flutter waiting room, eight Vitest and five Playwright cases. Dashboard authentication and cached SN 22.59 playback passed in mobile WebKit emulation.

### Pilot-calibrated capacity sensitivity

Run `node tools/audio/simulate.mjs --pilot`. The first four completed production jobs before the private study processed 8,670 characters for 3,814 reported credits. They produced 687.52 seconds of audio in 181.128 seconds of combined claim time, or 3.80× real time. This is a small sample of successful requests. The model samples observed time per audio second and cost per character, retains the earlier session and abandonment assumptions, and excludes failures. Costs are estimates of work submitted in each run, including abandoned sessions. No subscription price is assumed.

| Daily listeners | Demand | Initial cache | Slots | Peak sessions | Completed | Start p95 | Wait p95 | Stalled transitions | Served minute reuse | Estimated credits |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1,000 | Distinct progressive | 20% | 5 | 24 | 1,000 | 32 s | 27 s | 2.4% | 19.4% | 5,365,335 |
| 10,000 | Distinct progressive | 20% | 5 | 205 | 1,982 | 586 s | 562 s | 41.7% | 71.6% | 8,969,289 |
| 1,000 | Ten popular books | 0% | 1 | 117 | 1,000 | 1 s | 41 s | 1.0% | 98.7% | 66,720 |
| 10,000 | Ten popular books | 0% | 1 | 1,134 | 10,000 | 1 s | 62 s | 1.2% | 98.7% | 66,720 |

The congested 10,000-listener case illustrates selection bias. A high share of served minutes comes from cache because uncached sessions abandon. Track completion and fallback alongside reuse. Queue percentiles describe served misses, startup includes cache hits. Avoid widening based solely on the reuse percentage.

### Private quality study, 16 December 2026 UTC

The owner approved a maximum of 12,000 submitted characters. All ten fixed George Creative v4 trials completed through the same scheduler. The authenticated ledger showed 10 distinct jobs, 11,638 characters, 5,121 reported credits, 922.96 seconds of audio and no pending release. Each trial reserved one claim, even for provider rejection. All outputs are private. The remainder of the allowance is unused. Do not rerun or extend this study without new authorization.

| Treatment | Characters | Claim to completion | Audio | Reported credits |
|---|---:|---:|---:|---:|
| SN 1.1 opening, streamed | 257 | 7.276 s | 21.60 s | 113 |
| SN 1.1 progressive | 257 / 602 / 1,242 | 5.865 / 11.801 / 24.626 s | 166.40 s | 924 |
| SN 22.59 progressive opening | 343 / 559 / 1,956 | 6.845 / 14.273 / 42.896 s | 233.04 s | 1,258 |
| SN 22.59 first stable batch | 3,916 | 76.618 s | 306.96 s | 1,723 |
| Daily Chanting next two sections | 1,266 / 1,240 | 25.976 / 23.494 s | 194.96 s | 1,103 |

For listening, open `build/narration/quality/listen.html` locally. The page is self-contained and contains private MP3 audio. Never include it in a site build or commit. Select an underlined passage to start two seconds before the join. Switching versions preserves the approximate relative passage position. The SN 1.1 comparison covers all seven groups. The SN 22.59 alternatives are trimmed to the same first 11 groups and Daily Chanting to the first eight available groups, with the original opening shared. The original one-shot timings and cache are preserved. To regenerate the page with FFmpeg and the local snapshots, run `node quality.mjs` in tools/audio. The input logs, timing data, PCM blocks and raw stream arrival trace are in build/narration/quality. The private R2 prefix is `private/trials/george-1/`. The generated report.json contains hashes, frame analysis, duration and join measurements.

SN 1.1 took 162.32 seconds in the original and 166.40 seconds progressively. The matched SN 22.59 opening took 226.12 seconds in the original, 226.34 seconds in the stable batch and 233.04 seconds progressively. The matched Daily Chanting opening was 193.84 seconds with individual groups versus 190.38 seconds with section breaks. The absolute full-scale PCM steps at new progressive joins were below 0.001 for both suttas. Daily Chanting's new section boundaries measured 0.0004 and 0.0025. These signal checks cannot establish natural pauses, pronunciation, perceived continuity or absolute word accuracy. Review the samples before switching any preferred performances.

The [timestamped dialogue stream](https://elevenlabs.io/docs/api-reference/text-to-dialogue/stream-with-timestamps) returned 13 frames for the 257-character opening. The Worker received its first complete audio frame after 711 ms and the last after 5,773 ms. Replaying observed arrivals against a continuous 24 kHz decoder gives 467.5 ms minimum remaining audio before any subsequent frame, without transport from Worker to listener. Streamed and standard requests each produced 21.60 seconds. Character starts matched within 4e-15 seconds, but PCM hashes differed. This is one successful provider-side measurement. Reader startup, buffering under network jitter, long inputs and quality with alternate inputs still need testing. Keep regular production synthesis unchanged.

The study Worker `2856b91e-54ae-4296-b39e-260a80c6cfdb` served 100% of traffic. The temporary authenticated submission endpoint was closed after completion in commit `3967463`, dashboard `c214eb82-b670-4aaf-a642-90c8b75b21a5`. For rollback use the pre-study dashboard and Worker in the credit recovery section. Do not reactivate the temporary submission route. Both Chrome and WebKit played and switched all nine previews across four selections locally. No physical-device or subjective listening verdict is implied.

### Web playback and private stream replay

Reader commit `adf51aa` lets Web Audio schedule an existing prefetch that completes during the preceding sentence. A missing prefetch creates no demand. A canceled or superseded clip cannot join the schedule. The reader tests passed 157 cases with one skip. Cloudflare reported 100% traffic on `57be2292-ce65-4f80-bdde-f210c3166734`. The live versioned JavaScript matched the build SHA-256 `70fb4a239d5a506bc332a57e2e2ae3364f782271702d831269be050bddd07c0b`. Mobile WebKit emulation played cached SN 22.59, tapped the native Read from here button and scheduled four consecutive clips with V1 blocked. Roll back the reader alone to `118eff1a-ae11-4cd7-8ace-9d40ff535a82` if needed. The authenticated status check showed one active generation slot configured, a five-slot ceiling, no daily budget and zero pending or overdue publications.

The separate local experiment uses the private SN 1.1 trace, the reader's Web Audio implementation and a muted output. From the repository root with Flutter, dashboard Playwright dependencies, Chrome and WebKit installed, run

```sh
python3 tools/reader_cloud/build_web.py --stream-probe
node tools/audio/check-stream.mjs
```

Set WEBKIT_PATH if using a non-default Playwright WebKit executable. The probe writes only to build/stream-probe and serves the capture on loopback. It replays observed frame times, adds a fixed delay, serializes NDJSON frames at the specified bitrate and optionally delays frame three by one second. The probe checks 257 UTF-16 units with ordered starts and hashes the PCM reconstructed from scheduled Web Audio buffers against the 21.60 s original.

| Simulated transport | Minimum initial audio | WebKit start / gap | Chrome start / gap |
|---|---:|---:|---:|
| 4 Mbps, 80 ms | First frame | 878 / 0 ms | 1,081 / 0 ms |
| 800 kbps, 250 ms, delayed third frame | First frame | 1,319 / 807 ms | 1,511 / 813 ms |
| Same delayed connection | 800 ms | 2,764 / 0 ms | 2,845 / 0 ms |

These are individual emulated runs from click to first scheduling call and gaps on the audio clock. The 800 ms threshold actually collected 1.58 s because the decoder waits for complete frames. On this trace the third frame absorbed the delay. The results support testing adaptive startup buffering. They do not establish the best threshold across texts, end-to-end speaker latency, background behavior or real iPhone performance. Production synthesis and preferred recordings remain unchanged.

### Shared reservation expiry and foreground playback

An offer can be created late in the listener's 30-second reservation. In a regression test, an offer at second 29 scheduled cleanup at second 59 even though demand expired at second 30. The scheduler now wakes at the earlier deadline, clears the anonymous receipt when demand expires and checks both deadlines at claim time. A valid heartbeat can keep shared demand alive and allow a new offer. It cannot extend the original queue token. A claimed attempt retains its provider lease for billing reconciliation. Listener departure is inferred from missing heartbeats, so an offer may still be claimed within the 30-second window.

When playback reaches a queued prefetch, the reader now interrupts its background sleep once and sends a stall update with the same receipt. This also works if promotion happened while the response was in flight. Later polls retain the server-based delay. The Flutter tests covered both races and fallback cancellation. Before the change both tests observed only the initial cache check and prefetch. With the fix both observed the additional stall update without advancing the test clock.

The 37 Worker tests passed, including expired and renewed offers after restart. Reader tests passed 159 cases with one skip. Live read-only verification matched one cached group per migrated edition across all 15 editions. The authenticated dashboard showed one configured slot, five observed, no daily budget and zero overdue publications. The deployed reader matched the local JavaScript SHA-256 `d68410c5cc563b88428727240ba9a99dc852b6cac497b0946e87d61379e6eae2`. Mobile WebKit emulation using the deployed reader and mocked queue responses observed one prefetch admission and one promotion about 4.65 seconds into an eight-second wait. The test verified a new Web Audio buffer was scheduled after serving the second group. This saves about 3.35 seconds of client polling delay in this example. Provider time and queue service time are separate.

| Service | Commit | Verified at 100% | Previous version |
|---|---|---|---|
| Audio | `a010675` | `98b46ac1-2d96-4990-8f36-a3fddcab5b08` | `2856b91e-54ae-4296-b39e-260a80c6cfdb` |
| Reader | `1282dd6` | `efdbced0-7af4-48e0-b001-14c1853f17f7` | `57be2292-ce65-4f80-bdde-f210c3166734` |

No schema or catalog change is required for rollback. Follow the existing drain procedure for the audio service.

### Five concurrent recording publications

Run `cd tools/audio && node --test burst.test.mjs publication.test.mjs` with the installed Node dependencies. The Miniflare test uses local D1, R2, SQLite Durable Objects and the Worker HTTP and queue handlers. It captures the emulator's serialized queue deliveries and dispatches the tickets concurrently to the production handler in a test-only wrapper. All outbound synthesis is mocked.

Before the fix, one of five simultaneous automatic catalog writes failed with `Concurrent publication`. Recovery required redelivery. Commit `abe2add` allows up to five conditional writes for automatic additions. Each conflict rereads the catalog. If the target edition changed, rebuild the manifest with the latest preferred recording first. If another edition changed, reuse the staged manifest. Updates pinned to a specific source ETag still fail immediately on conflict. Persistent contention still falls back to the existing publication recovery path. No synthesis call occurs inside a merge.

The run issued 1,000 cold HTTP requests for ten short bilingual editions in 20 waves of 50 requests. Five mock calls were held open while 950 more listeners joined the ten shared jobs. Their local request latency p95 was 171 ms. The first five tickets were each delivered twice. Peak simultaneous calls were five, with ten distinct provider calls and ten D1 attempts overall. Two waves of five release handlers published all ten editions with no pending releases. With paid work disabled and the budget set to zero, all ten recordings replayed through the compatibility endpoint and immutable GET with identical bytes, correct edition and language timings, and no further calls. The separate same-edition race preserved all five additions and the original preferred asset. All 39 audio tests passed. These are local request measurements with synthetic media. They do not predict provider speed, live queue timing or the capacity for 1,000 simultaneous distinct starts.

Cloudflare reported 100% traffic to audio Worker `8afd75fc-6dbe-4a17-baf0-21c73d84a7e5`. Live verification matched one migration sample in each of 15 editions. The dashboard required authentication and reported one configured slot, a ceiling of five, no daily budget and no pending or overdue releases. The prior audio version is `98b46ac1-2d96-4990-8f36-a3fddcab5b08`. Follow the drain procedure before rollback. No data migration is involved.

### Queue outcomes and admission decisions

The admin dashboard now separates anonymous scheduler counts from opt-in reader statistics. The new table starts empty at deployment. Older ledger entries lack the original enqueue times, so no backfill is possible. A dash means no admitted jobs were observed in that category.

The SQLite table `admissions` stores minute, priority, bucket and count. No address, job key, text, identity or playback history is stored in these counters. The scheduler prunes old buckets on the first maintenance pass in each active minute. Status covers the current minute and the preceding 1,439 minutes. Every public job is counted once at its first claim, expiry before claim or removal before claim by an operator pause or provider hold. Private jobs, retry claims, cache hits and refusals before enqueue are excluded. Count time to first claim from original enqueue, even when the job is promoted from prefetch to playback waiting. A claim can still fail at the provider. Group by priority at the time of the outcome. Wait p95 uses the nearest rank across admitted jobs, rounded up to seconds through ten minutes and to minutes beyond that.

When deciding whether to widen generation, compare the waiting and new-start rows over a representative busy period. Check expired jobs alongside wait p95 because an expired job contributes no wait sample. Inspect provider holds, actual credit use, outstanding uncertain charges and publication backlog before raising capacity. Keep room for other tools on the same account. If demand justifies expansion, increase by one slot, monitor the next comparable period and return to the previous setting if throttling, expiry or stalls worsen. Use the existing kill switch for unexplained charges. Empty counters do not justify widening. The five-slot ceiling and unlimited default remain unchanged. The pilot stayed at one slot.

Worker commit `f8e9e50` and dashboard commit `5778762` passed three runs of 41 audio tests, eight dashboard unit tests and six browser tests. The 1,000-request fixture recorded ten admissions. Cloudflare reported 100% on Worker `319f3ad2-e5c8-4077-ac93-d26f5cfcf29e` and dashboard `d493d54a-ad05-4eb5-9fb3-7138632a3277`. Authenticated Chrome verified all three rows and a 375-pixel viewport. Live immutable GET checks matched one sample per migrated edition across 15 editions. The production counters had no observations at verification. If needed, roll back the dashboard to `c214eb82-b670-4aaf-a642-90c8b75b21a5` and drain before rolling audio back to `8afd75fc-6dbe-4a17-baf0-21c73d84a7e5`. Leave the additive table and expiry index in place.

### Preferred recording consistency

Approval used to change the public manifest while the compatibility endpoint still returned the original chapter master. A Miniflare test reproduced the hash mismatch by using the real dashboard review handler to approve a mock pronunciation retake. Worker commit `745d905` checks the edition's verified public manifest before legacy chapter, group, batch and split masters. Both compatibility requests and cache probes now follow the selected asset. A private draft leaves the original selected. The test verified approval, rollback and unchanged mock provider call count. If no preferred asset exists the legacy and reusable recording paths are still available.

Reader commit `4ddbe50` rechecks online selections at the next playback start when the cached manifest is at least 30 seconds old. Playback already in progress keeps its scheduled audio. The reader discards decoded clips whose manifest has expired or been replaced. It keeps immutable files to avoid downloading audio again on rollback. Explicit offline downloads retain their saved selections until refreshed. The local Flutter test exercised a preferred edit, rollback, a new download and offline playback using only GETs. The 41 Worker tests passed and the reader suite passed 160 cases with one skip. No live recording was edited to test the change.

Cloudflare reported 100% traffic on audio `cc7f76c1-5c43-4f53-9b99-bf9872fdb11d` and reader `2c901239-9c96-4642-9d74-49e6d5c57b10`. One immutable sample matched per migrated edition across 15 editions. The deployed reader JavaScript matched the build hash. With V1 blocked, mobile WebKit emulation scheduled cached SN 22.59 audio, accepted a Read from here tap, canceled the prior schedule and started at the selected passage. For rollback the previous reader is `efdbced0-7af4-48e0-b001-14c1853f17f7` and the previous audio Worker is `319f3ad2-e5c8-4077-ac93-d26f5cfcf29e`. Drain before reverting the audio Worker. No catalog change is necessary.

### Partial offline recordings

Reader commit `56d6629` keeps a verified local group when a refresh for the same edition omits it. The latest available selection wins. The reader checks the old group's SHA-256 on the device and never requests that older take to fill a hole. The combined index is local to downloads. A successful online manifest lookup still uses the server's current selections. An interrupted transfer leaves the previous download index intact. Retry the download to reuse already verified bytes.

In the reader's explicit offline mode, a missing group triggers device speech for that group. The reader checks for George again at the next group and displays the fallback notice once per playback. Skipping the queue still selects device speech for the session. Movie recording still stops on missing audio. The following update covers connection loss outside explicit offline mode.

The regression test interrupted a three-group update, restarted offline, retried against a partial catalog, corrupted one local group and decoded the surrounding recordings without network requests. The production read-only download test verified a reused passage after an offline restart. Static analysis passed for the four changed files. The Flutter reader suite passed 161 tests with one skipped.

Cloudflare reported 100% of reader traffic on `3a40f9a2-c4fb-4ce3-abf2-6894939c0298`. The deployed JavaScript matched the build hash. Mobile WebKit emulation with V1 blocked scheduled cached SN 22.59 playback and a trusted Read from here click stopped two scheduled clips and started a new sequence. Physical iPhone verification remains open. Roll back just the reader to `2c901239-9c96-4642-9d74-49e6d5c57b10` if needed. No server migration or cache format change was required.

### Connection loss and provider holds

Reader commit `4b1281d` treats a transport failure or timeout during playback as a temporary loss of access to the audio service. For 30 seconds the reader uses local recordings and device speech for missing groups. The next lookup after that interval can use the network again. This does not change the offline preference. Explicit downloads can retry immediately. A partial download takes precedence locally, and empty slots can use verified bytes from a newer listening session. The text still needs to be available to the reader, and a device voice that itself requires connectivity can fail.

A 429 or 503 response on the generation path suppresses new admissions for the rest of the playback session. Subsequent groups still check the published catalog and legacy cache. The reader can request generation again at the next playback start, subject to the server's own admission rules. Choosing to skip the wait still selects device speech for the session. Recording export retains its existing failure behavior for missing audio.

Static analysis passed and Flutter passed 167 reader tests with one skipped. The tests simulated a dropped document request, asset timeout, dropped legacy cache check and dropped queue poll. Each case recovered a downloaded selection, honored a gap, played a later cached group and rechecked the server after the interval. Two provider hold tests verified one admission attempt, a subsequent miss with no admission, playback of a cached group and fresh admission after restart.

To exercise the UI, run `node tools/audio/check-disconnect.mjs` from the project root with Playwright WebKit and the local migration snapshot. Set `WEBKIT_PATH` to override the WebKit executable. Use `--local` to substitute the built reader JavaScript. The check blocks the audio service, seeds one SN 22.59 recording in browser Cache Storage after an empty group, simulates completion of device speech and observes the next recording being scheduled in muted Web Audio. It permits only one failed audio GET and blocks writes. This verifies scheduling without evaluating sound or requiring an installed system voice.

Cloudflare reported 100% of reader traffic on `baafd44a-786c-478a-abb5-b2e8c8890224`. The deployed script matched SHA-256 `fad1bdd6ec23fa25e96ef6f99001bd69a6da2fbb79d888b91b3336bcb25cfa94`. Mobile WebKit emulation observed three simulated device utterances followed by two recorded clips in the disconnect test. The mocked waiting room delivered both audio groups after a single promotion. In a separate live cached SN 22.59 run with generation blocked, Read from here stopped the old schedule and started at the selected passage. Physical device verification remains open. Roll back the reader to `3a40f9a2-c4fb-4ce3-abf2-6894939c0298` if necessary. No Worker, data or capacity changes accompanied this reader release.

### Polling cost for distinct cold requests

Worker commit `82ee502` shares one in-memory estimate table for the first 128 eligible waiting jobs in each wall-clock second. New arrivals can see an unknown wait until their next poll. Promotions, offers, claims, finishes, setting changes and billing reconciliation invalidate estimates. Live receipt state, expiry, funding, ranking for actual offers and paid claims remain independent of the table. Restart discards the estimates and keeps the SQLite queue. The maintenance alarm uses the earliest indexed waiting expiry and checks offered and running deadlines separately.

Run `node --test --test-name-pattern='1,000 distinct waiters' tools/audio/pool.test.mjs` with Node 24. This case is separate from the 1,000-listener test sharing ten jobs. It starts one active job with three measured service samples, issues 1,000 distinct receipts, restarts the scheduler and polls every receipt in three consecutive simulated seconds. It verifies one ranking per round, the estimate boundary, immediate promotion, offer and completion, live budget rejection and cancellation. The alarm test also covers mixed waiting and running deadlines.

Before the change, three local rounds of 1,000 renewals took 400, 405 and 424 ms and each executed 1,000 queue rankings. After the change the same standalone harness took 21, 21 and 28 ms with one ranking each. The final full test run measured 28, 32 and 39 ms under concurrent test load. These timings cover synchronous local SQLite and scheduler code only. Cloudflare request overhead, durable writes, network delays and synthesis are excluded. No public load generator was used.

All 43 Worker tests passed. Cloudflare reported 100% on `534a7274-4cc4-4678-ae80-18fa6edaa608`. The dashboard and status route required authentication, the pool was idle, and a read-only check verified one audio and timing sample per migrated edition across all 15 editions. No new provider calls were needed. The pilot remains at one slot, with five as the account ceiling and no daily cap. If necessary, drain and revert the audio Worker to `cc7f76c1-5c43-4f53-9b99-bf9872fdb11d`. No storage migration is needed.

### Long waits during active playback

Reader commit `e35729e` keeps an active foreground receipt alive across the previous ten-minute cutoff. When an overdue receipt ends, the reader makes a final cache-only lookup. A miss or expired receipt cannot create another paid job at that point. Missing groups use device speech and later groups can still use recordings. Unpromoted prefetch stops at ten minutes. A legacy service without receipts retains the ten-minute limit and gets only a final cache check. A poll now uses one interruptible timer, so a long wait does not accumulate callbacks on the fallback future. The server still expires abandoned demand after 30 seconds. A suspended browser may lose its reservation.

The player distinguishes the initial request from queueing and actual generation. Estimates of one minute or more are rounded to minutes and indicate time to admission. An estimate excludes synthesis time and can change with priority or load. The optional aggregate playback reports still cap startup and cumulative stall time at 600 seconds per report. The scheduler counts admissions after ten minutes separately and records their wait rounded up to minutes. Neither metric gives the exact duration of very long waits.

The Flutter suite passed 173 tests with one skipped and analysis passed for the three changed Dart files. Tests advanced the clock through 75 eight-second renewals and covered success, expiry, device selection, seeking, background prefetch and a server without receipts. The player widget test verified a twelve-minute estimate and the transition to the generation timer. Run `node tools/audio/check-wait.mjs --long` to advance the browser stopwatch by 601 seconds at admission while leaving the polling and Web Audio timers at normal speed. Add `--local` to exercise the built bundle before deployment. The test intercepts all audio requests.

Cloudflare reported 100% on reader `76538216-649f-4cd6-bbc5-d59bf0aed48f` with JavaScript SHA-256 `b4c2f2076633dbd726cbca43bf58fe471f4d3154c87df26b546fbe505b0131eb` matching the build. Mobile WebKit emulation passed the simulated long wait, final cache check and promotion of the next passage. A separate test used live cached SN 22.59 audio with generation blocked and verified Read from here stopped and replaced the schedule. The dashboard showed no recent admission samples. The one-slot pilot remains unchanged. To revert this change, restore reader version `baafd44a-786c-478a-abb5-b2e8c8890224`. No backend migration is required.

### Reading queue pressure

Worker `f62de65` and dashboard `1cf073c` separate outstanding waits from completed admissions. **Waiting now** shows the number of public jobs still awaiting a first claim, the oldest age at the server and the count older than ten minutes. Waiting and offered jobs are included while demand is live. Shared requests count once. A promotion moves the job to its current priority without restarting its age. Private requests and retries are excluded, so the all-work total at the top of the page may be higher. The dashboard refreshes every 30 seconds. No new listener reporting or stored identifiers are involved.

Compare the current playback and new-start backlog with **Generation queue** before widening the pilot. A low admission p95 can hide a large backlog because a job contributes to that percentile only after a claim. The separate count above ten minutes also reveals slow admissions below the five-percent tail. For example, a wait of 12 minutes and one second belongs to the 13-minute bucket. If a priority still has legacy bucket 601 in the 24-hour window, a p95 above ten minutes displays only “>10 min” until those observations age out. Legacy counts cannot be reconstructed more precisely.

All 44 Worker tests, eight Vitest tests, seven Playwright tests and dashboard type checking passed. Fixtures covered a long shared wait across promotion, restart, offer, claim and provider retry, plus mixed old and new buckets. Cloudflare reported 100% on audio `8858cb92-5abb-4729-ba97-6c781427ccec` and dashboard `8227c204-08a9-493c-9806-f9295e605d91`. Authenticated Chrome verified both tables and a 375-pixel viewport. Anonymous dashboard and API requests returned 401. Read-only checks matched one recording per migrated edition across all 15 editions. The public queue had no observations at verification, so these checks do not establish live wait percentiles. The pilot remains at one slot, with a hard ceiling of five and no daily cap.

To revert, restore dashboard `d493d54a-ad05-4eb5-9fb3-7138632a3277` and drain before restoring audio `534a7274-4cc4-4678-ae80-18fa6edaa608`. The prior dashboard displays longer buckets as “>10 min”. Preserve the existing table.

### Alternate sources for exact matches

Worker commit `5952206` keeps a primary public reference and at most one alternate per fingerprint. Automatic publication inserts both in a D1 batch. Duplicate delivery of the same position cannot occupy the alternate slot. A single indexed query retrieves both keys. The Worker reads the alternate manifest only when the first reference is absent, withdrawn, incompatible or superseded. Both must independently pass the current preferred asset and performance checks. Rolling back a preference restores first choice. A corrupt manifest still fails closed.

Run `node seed-reuse.mjs` from tools/audio after restoring the verified migration snapshot. Apply the original seed first, then the additive `build/narration/reuse-alternates.sql` during an idle window. The seed prefers a separate edition where available. Local SQLite replay inserted zero extra rows. The production table grew from 281 primary rows to 305 total with 24 alternates, including 19 across editions. This protects existing matches. It does not increase the number of distinct texts covered. If both sources are superseded, a third source requires reindexing. Reuse requires a complete group. A translation that changes group boundaries can still invalidate adjacent speech.

All 45 Worker tests passed, including simulated withdrawal, retake, rollback and duplicate publication. Cloudflare reported 100% on `75bc2fd3-1bb9-4b08-85ce-f4052694c062`. Read-only delivery checks verified one recording in each of 15 migrated editions and 14 compatible positions across eight plans on nine download pages. No public preferences changed. The pilot remains at one slot, maximum five. To roll back, drain the queue and restore `8858cb92-5abb-4729-ba97-6c781427ccec`. The older Worker ignores the prefixed keys.

### Preserve neighboring groups when updating English

Reader commit `0bd68bf` records group starts for the 18 editions in the live selector at verification. The Flutter reader and publisher both use these starts when the entire ordered list of passage addresses matches. A longer passage can split its group. A shorter one cannot pull in the next group. The resulting cleaned text still determines the catalog ID, and the Worker still checks language and line offsets for reuse. A changed address sequence falls back to ordinary grouping unless it has its own saved layout.

Before editing the release packs, save the current selector (`v2/current`, or just the documents field of the authenticated dashboard status as a JSON object) in `build/narration/live-layout-index.json`. Use the matching outgoing packs and eight audio catalog shards. The exporter verifies every selected edition against those inputs and checks that its boundaries preserve the catalog ID and position map. Investigate any missing or mismatched edition before replacing the generated file.

```sh
flutter test --no-pub --dart-define=FREEZE_GROUPS=true --dart-define=RELEASE_INDEX=build/narration/live-layout-index.json tools/audio/catalog_test.dart
cp build/narration/narration_boundaries.dart lib/reader/narration_boundaries.dart
flutter test --no-pub --dart-define=FREEZE_GROUPS=true --dart-define=AUDIT_EDITS=true --dart-define=RELEASE_INDEX=build/narration/live-layout-index.json tools/audio/catalog_test.dart test/reader/narration_boundaries_test.dart
```

Keep this generated file in both builds when exporting the new packs and publishing the corresponding catalog and timing maps. Update the saved starts before each translation release so newly recorded editions are covered. The file contains passage coordinates, layout digests and row offsets. It grows with the number of published groups. Monitor bundle size and move these offsets into release packs before freezing the entire corpus.

The offline audit sampled eight spoken English positions per edition, independently shortening and extending each one. Across 288 trials, greedy packing changed the input of 979 neighboring groups in total, up to 75 per edit. The saved starts preserved all neighboring group texts. These counts describe repeated simulated edits, not unique recordings, actual charges or measured cache hits. Changes within the edited group can still require a fresh performance. The reader suite passed 175 tests with one skipped. Analysis passed on the four changed Dart files.

Cloudflare reported 100% on reader `9d36e5b4-a94f-41da-97a0-3a91fa2d1493`. The live and local JavaScript SHA-256 matched at `3f01c77327fb1091410cfe7d9f92ceb6b3588828490d40d94ea7dad91f2d9813`. Mobile WebKit emulation fetched the existing SN 22.59 assets and confirmed that tapping Read from here stopped the prior schedule and started a new one with generation blocked. No physical iPhone was tested. Restore reader `76538216-649f-4cd6-bbc5-d59bf0aed48f` to roll back before a translation release. After a translation release, roll back the matching content packs and catalog together.

### Delayed queue deliveries and slow rate limits

Worker commit `abbfb58` rechecks each unclaimed start or prefetch against waiting jobs before creating a paid attempt. If an eligible higher priority request takes its place in the age-adjusted ranking, the ticket goes back to waiting with its original creation time, receipt and attempt count. A new ticket gets a different token. Running work continues. This change cannot shorten an already submitted provider call or remove Cloudflare queue delivery time.

While a provider request runs, polling now renews the shared demand deadline at most once every ten seconds unless the priority increases. It never extends the paid lease. Previously a late 429 could lose the receipt and retry count even with a listener still polling. Tests simulated three successive 40-second rate rejections with restarts, preserved the original receipt through both retries and stopped at three claims. Abandoned demand expired. Turning off paid generation also cancels automatic retries for in-flight calls even if the operator re-enables the pool before a rejection arrives. Successful requests can still publish.

All 51 Worker tests passed. In Miniflare, 50 initial requests shared ten jobs and five offers. After one waiting listener promoted their receipt to a stall, duplicate delivery of the original tickets started four calls. Duplicate delivery of the replacement started exactly one more for the stalled passage. Another 950 requests joined those jobs with a local p95 of 196 ms. All ten jobs completed with ten mock calls, peak five, one stall admission and nine starts. The cached replay made no extra calls. These measurements cover local request processing, not production startup latency.

Cloudflare reported 100% on audio `90b0649b-3d2a-4ae7-a6e4-bd4cad2b9b0b`. The scheduler was idle with no pending publications, one configured slot, five observed, a five-slot ceiling and no daily cap. Mobile WebKit emulation replayed cached SN 22.59 and replaced the audio schedule via Read from here with generation blocked. Run `node tools/audio/verify-delivery.mjs --selector build/narration/live-layout-index.json` against a saved selector and the original migration snapshot to include newer editions. One preferred group per edition passed across all 18, including digest, ordered character times, PCM duration and comparison to legacy bytes for unchanged migrated editions. Production rate limits and queue displacement were not induced. To revert, drain first and restore audio `75bc2fd3-1bb9-4b08-85ce-f4052694c062`. No schema change is required.

### Listening mode and section-aware buffering

Reader commit `a1b049a` counts audible groups when filling the buffer. Previously an English listener could wait for a Pāḷi-only group, or vice versa. A prefetch could also submit or renew demand past the end of a section on repeat. The first group with an audible line can request generation. The next two audible groups can join existing work or load verified recordings within the time target. A completed verified download no longer contributes just its decode time to the network estimate. The reader rechecks the loop boundary while polling and after a cache miss. This does not interrupt an already submitted provider request or change the bilingual contents of a shared performance.

The two muted-language regressions failed before the change. New tests skip four consecutive muted groups, join the next audible prefetch, block requests at a loop boundary and enable a loop during a pending cache check. A workspace test played two sentences and wrapped to the first with one recording request. The reader suite passed 180 tests with one skipped. Analysis passed on the six changed Dart files.

Run `node tools/audio/check-buffer.mjs` from the repository root with the migration snapshot and Playwright dependencies. Set WEBKIT_PATH for a custom WebKit install. Use `--local` for the built JavaScript before deployment. The test loads SN 22.59 in three separate mobile WebKit contexts, intercepts recording requests using the original asset bytes, adds 3.2 seconds to the second group's response and blocks network writes. It measures scheduled Web Audio boundaries through the first sentence of the second group, including whether each successor was scheduled before its start. This checks the browser clock at normal speed. It cannot establish physical output quality, background behavior on a locked phone or cold synthesis latency.

Cloudflare reported 100% on reader `ea8cc547-31bc-41df-bece-f22572393bdd`. The live JavaScript matched local SHA-256 `d32dfcdd152b463d15d2fab8f8402a8a8badbfea7cac9016abf699f91845bf45`. All 12 measured transitions rounded to zero milliseconds of scheduling gap. Pāḷi and English played 12.68 and 14.38 seconds respectively in the first group. Interleaving preserved all six segments in order for 27.06 seconds. Each mode requested the second group once with no generation requests. A separate live WebKit check fetched public assets with generation blocked and successfully replaced the active schedule using Read from here. To roll back restore reader `9d36e5b4-a94f-41da-97a0-3a91fa2d1493`.

### Edge reuse and playback before publication

Audio commit `64f2e8b` resolves the current preference before sharing the immutable asset cache between public GET and compatibility playback. The compatibility response remains private. A cache read failure falls back to storage. The Worker suite passed 52 tests, including warming each route from the other, changing the preferred recording and rolling back. Before the change three successive SN 22.59 GETs at YYZ were Cloudflare hits with 94–103 ms to first byte. These warm timings do not measure collapse of simultaneous cold requests. Cloudflare reported 100% on audio `32e61421-d9d6-46b8-9724-b2f186b5544e`. GET checks verified one group from each of 18 live editions. Compatibility POST checks used local mocks only. To revert, drain the pool and restore `90b0649b-3d2a-4ae7-a6e4-bd4cad2b9b0b`.

Reader commit `4e5a6b9` saves decoded compatibility responses under the SHA-256 of their original bytes. A small device-only pointer for the edition and group is written after the asset. It fills an offline gap while the catalog catches up. Online playback still resolves the current selection. An identical published asset reuses the local bytes. Explicit downloads count only catalog or reuse selections and retained downloads. Writes are best effort. Closing immediately, eviction, private browsing or a full device can still lose playback. An available app shell and text are required.

Flutter passed 181 reader tests with one skipped. Analysis passed for the three changed Dart files. Run `node tools/audio/check-disconnect.mjs --restart` with the release snapshot and WebKit to simulate an unpublished SN 22.59 group, confirm the pointer, reload, and block audio service access. Use `--local` for the built JavaScript. The initial ephemeral session lost cache entries on reload. The persistent WebKit profile passed, as did the separate partial download test without `--restart`. This simulates an audio outage while the reader site remains reachable. Physical iOS and private browsing persistence remain unverified.

Cloudflare reported 100% on reader `10c72712-bee1-4a4b-855e-e4eaf5ad939e`. JavaScript SHA-256 matched the build at `f1e2700bb951fc42126624e4f1c3a0f8b679f27b679978ccea3e7027b8b10272`. The restart check passed against deployed JavaScript with mocked audio. A separate mobile WebKit run fetched public SN 22.59 audio and confirmed Read from here replaced the schedule with synthesis blocked. Admin status required authentication and showed one effective slot, account ceiling five, no daily cap, no queued work and no pending publications. Restore reader `ea8cc547-31bc-41df-bece-f22572393bdd` to revert. Older builds ignore the new pointers.

### Audit all live takes and measure continuous coverage

Use the authenticated status response to save just the current documents mapping under a top-level documents key in build/narration/audit-live.json. Keep it local. With the original migration snapshot and matching publisher exports under build/audio-catalog and build/narration/catalog-maps, run the following from the repository root.

```sh
node tools/audio/verify-delivery.mjs --selector build/narration/audit-live.json --all
```

Commit `f9a3427` checks every listed take via public GET, including alternatives. The audit checks the edition digest, group count, wire digest, character count, ordered starts, nonzero PCM, duration and the full bilingual word map recomputed with the publisher's timing function. It also compares migrated bytes to the snapshot and checks that the input, asset and timing references remain together at their original positions. The audit intentionally flags withdrawals for review. It rechecks each pointer after reading the assets. Compare the documents mapping with a fresh status response afterwards to catch new editions.

On December 15 the before and after selectors matched. All 320 migrated group takes survived at their original positions. The 18 live editions contained 348 takes across 313 published groups and 15,591 word spans including alternatives. All 683 distinct manifest, audio and timing objects passed. The verifier read 402,113,789 object bytes counting repeated references. The Worker suite passed 54 tests. This checks structural integrity and delivery. It cannot independently establish perceived alignment or pronunciation quality.

Twelve editions had full coverage and six were partial. Preferred bilingual audio totaled 7,441.76 seconds in reading order, counting repeated passages. Of the 2,512 groups across those editions, 313 were published. This fraction is neither a corpus-wide estimate nor a listener cache hit rate. Unpublished groups can still benefit from exact reuse elsewhere. Four editions had no published opening group. Daily Chanting had 68 of 227 groups available, with 3m14s before the first gap and 29m08s total. SN 22.59 had all 30 groups and 10m57s of audio.

Admin commit `2edb8a7` shows uninterrupted duration from the opening alongside total preferred duration and first missing group. These figures use existing manifests only. TypeScript, 9 Vitest tests, 7 Playwright tests, build and deployment dry run passed. Cloudflare reported 100% on admin `f7183c02-e4ff-4327-8fea-421ad3136932`. An authenticated GET-only Chrome check verified 18 rendered rows, the Daily Chanting figures, group 9 as its first gap, 12 complete editions and page width at 375 pixels. Restore admin `8227c204-08a9-493c-9806-f9295e605d91` to roll back. No changes to synthesis or stored recordings were needed.

### Reuse of assembled recordings

Two integration regressions reproduced the absence of assembled groups from the reuse index. Worker `2991b34` indexes the exact public asset after successful assembly and checks matching groups before requesting oversized pieces. Tests simulated a provider 413 and a 5,002-character group. Both played in a second edition and resolved through download lookup after removing the mock source masters. Withdrawing the public reference stopped reuse. All 55 Worker tests passed. Existing private recordings and preferences were left intact. No retroactive indexing was performed.

After the active job and its publication drained, Cloudflare reported 100% on audio `347bb55b-2340-4cc8-8380-73ea653280bf`. Restore `32e61421-d9d6-46b8-9724-b2f186b5544e` after draining for rollback. The read-only audit now covered 19 editions, 13 complete, 324 preferred groups and 359 total takes, including all 320 migrated references. All 706 distinct objects passed.

Run `node seed-reuse.mjs --selector ../../build/narration/audit-latest.json` from tools/audio with a saved status documents mapping and matching local shards. Commit `1e96f31` verifies live sources and downloads without writing seed SQL. The original seed command still produced identical SHA-256 values for both SQL files. Across 25,757 plans and 2,083,106 groups, nine distinct assets could fill 14 additional positions in eight plans, covering 4,042 characters. None started at group zero. These are potential exact matches, not measured credit savings. No synthesis was initiated for verification.

### Shared foreground priority

Scheduler commit `578b3f4` keeps independent 30-second deadlines for starts and stalls on the same job. Previously a background listener could retain a departed listener's priority indefinitely. The scheduler now removes stale priority before admission or claim and keeps the original queue age, receipt, attempt limit and paid lease. The shared receipt intentionally cannot cancel another person's demand. A recently departed listener can still influence admission until the heartbeat expires.

Three regressions failed before the change. Tests cover a stall becoming a start and then a prefetch, displacement of an old offer and a slow 429 with mixed heartbeats across restart. A simulated upgrade retained an active offer and cleaned up on pause. In a thousand mixed joins and polls on one running job, SQLite reported four row changes, two foreground deadlines and one paid claim. In the distinct waiter test three rounds of 1,000 status checks took 23.7, 28.5 and 37.7 ms locally. The Miniflare test measured 170 ms p95 for 950 additional joins. These figures exclude production network and generation time.

All 60 Worker tests passed. Cloudflare served audio `051e0ba0-a639-42fe-89f8-147b033dd2eb` at 100%. Status required authentication, with no pending work, one effective slot, account maximum five and no daily cap. Public GET checks passed for one recording in each of 19 editions. Mobile WebKit emulation replayed SN 22.59 and replaced the schedule through Read from here with generation blocked. After draining, restore `347bb55b-2340-4cc8-8380-73ea653280bf` to roll back. The previous Worker ignores the additive foreground table. Leave the delete trigger in place.

### Browser recording export

Run `node tools/audio/check-clip.mjs` from the repository root with the admin Playwright dependencies, Chrome, ffmpeg and ffprobe installed. It opens the deployed Flutter reader at SN 22.59 in fresh profiles, enables bilingual narration, blocks non-GET requests, and uses the menu and download button. It prints the temporary directories containing local MP4s. It compares decoded AAC against the recorder's input using the cosine similarity of successive 10 ms RMS levels. That comparison checks speech presence, order and duration, without certifying pronunciation or listening quality.

On reader `97c39bf2-6c0d-4c2b-bbcd-1a2098dcbc56` both downloads were 720 × 1280 H.264 with AAC. After this sentence produced a 2.53 s movie with one spoken segment and 0.53 s of trailing audio after that segment. After next sentence produced a 5.94 s movie with two segments and 0.51 s after the last one. Similarities were 0.989 and 0.995 for the bilingual pair. The last 200 ms of both files passed the quiet ending check. Six frames from the second movie showed the Pāḷi highlight, English word movement, and a final frame without highlighting. Neither run attempted a network write. This covers desktop Chrome with cached narration. Physical mobile recording and native export remain separate checks.

### Apple recording timeline

On macOS run `node tools/audio/check-clip.mjs --apple` with Xcode installed. This runs the Chrome checks above, then passes the same original WAVs and selected portrait frames into the shared macOS and iOS Swift encoder. The harness delays speech by 1.2 seconds. It checks every decoded frame timestamp, the start and energy envelope of each sentence and the final hold. AVFoundation ends the AAC track after speech, so the check counts the remaining video time as silence after verifying the decoded AAC length.

Before the fix, the one-sentence H.264 track reported three samples but only two decoded. The opening keyframe was discarded during trimming. The final unhighlighted frame started at 0.908 s while speech continued until 2.0 s. The encoder now retains one opening still and sets the clock at first sound, keeping up to 200 ms of lead-in without cutting through a video sample.

The Mac retest decoded frames at 0, 1.105 and 2.010 s in a 2.515 s movie. The bilingual movie decoded all four frames at 0, 1.103, 3.735 and 5.462 s in 5.965 s. Visual review showed the opening text, Pāḷi highlight, English highlight and clear ending. Similarities were 0.999 and 0.996. This exercises the real Swift encoder with controlled input timing. Native Flutter capture, the save dialog and physical iOS playback remain unverified by this harness.

### FFmpeg recording timeline

Run `node tools/audio/check-clip.mjs --ffmpeg` with Flutter and FFmpeg on PATH. On a Mac add `--apple` to compare both native encoders with the same browser inputs. The file encoder test uses real SN 22.59 WAVs, changed PNG frames and a 1.2 s startup wait. It locates the strongest changes in brightness between consecutive decoded frames and compares them with the scheduled highlight changes. The separate mixed-speed regression runs with `flutter test --no-pub --dart-define=TPR_TEST_FFMPEG=true test/reader/clip_encoder_test.dart`.

On macOS with FFmpeg 9.0.2 the old file encoder produced 3.040 s of video and 2.319 s of audio for a roughly 2.5 s reading. The last still inherited extra display time and trimming by audio timestamps lost samples after filtering. The encoder now counts samples before trimming, skips tempo filtering at normal speed and caps the movie at the recording clock. The corrected single-sentence tracks measured 2.520 s and 2.516 s. The bilingual tracks measured 5.960 s and 5.973 s, with decoded audio similarities of 1.000 and 0.998. Highlight changes occurred at 1.12, 3.72 and 5.48 s. The highlight cleared and the movie ended with about half a second of silence.

This checks the production Dart file encoder with desktop FFmpeg on the Mac. It does not exercise Windows or Linux packaging, Android FFmpegKit, hardware codecs or the Android software fallback. The web and Apple encoders do not use this FFmpeg command.

### Deep queue lookup cost

Commit `91a4708` indexes outstanding work by rotating network key and state. When a daily budget is configured, one in-memory UTC-day total serves arrivals and polls until a reservation, completion, reconciliation or day change. An expired lease stays reserved. Each paid claim independently rechecks the ledger. With the default unlimited budget the scheduler skips this sum.

Run `cd tools/audio && node --test pool.test.mjs`. With 10,000 synthetic waiting jobs and 10,000 ledger entries, the initial local SQLite benchmark took 578 ms for 500 polls and 1,560 ms for 500 distinct joins with a saturated slot. The same script after the update took 13 ms and 73 ms. The committed regression also exercises the offer path and asserts one aggregate read across the burst, then forces a stale snapshot and checks that the next claim fails closed. These elapsed times exclude the network, Cloudflare runtime and provider. They do not establish live listener throughput.

All 62 Worker tests passed. Audio version `ed5e0936-bf47-4067-8031-454dd381ec4e` reached 100% with zero queued jobs or pending publications. Authenticated status showed one effective slot, an account ceiling of five and no daily budget. No playback samples justified widening. Public GET checks verified one preferred recording in each of 19 editions. Mobile WebKit emulation replayed SN 22.59 and changed playback via Read from here with generation blocked. To reverse, drain before restoring `051e0ba0-a639-42fe-89f8-147b033dd2eb`. The added SQLite index is compatible with the previous version.

### Published playback after waiting

Reader commit `7646295` refreshes a missed edition when a receipt ends with HTTP 204. Concurrent completions share the refresh. A published recording loads through verified immutable GETs, with the loading indicator replacing the generation timer. An unpublished group still uses the legacy resolver for pending publication or further split pieces. This adds a pointer lookup for an unpublished group. A receipt ending after ten minutes retains the cache-only fallback.

All 183 reader tests passed with FFmpeg enabled. Analysis passed. Cloudflare reported reader `277c4546-fc07-4176-b75f-e05d8e2ff427` at 100% before the Toronto edge returned the new script. After propagation, the index, bootstrap and main script matched the local hashes. Run `node tools/audio/check-wait.mjs --published --long` to exercise the deployed reader with a mocked waiting room, published first group and unpublished second group. Mobile WebKit emulation passed that check and a separate live cached SN 22.59 Read from here test with generation blocked. Restore reader `97c39bf2-6c0d-4c2b-bbcd-1a2098dcbc56` to roll back.

### First play and actual reuse

Commit `4bf1afa` counts a prefetched miss as uncached on first play even if generation completed early. Subsequent plays and loops within that group count toward reuse. The reader still reports only eight opt-in counters. This measures availability at the initial probe, not whether an individual listener was billed or shared another listener's job.

All 185 reader tests passed. In mobile WebKit emulation, `node tools/audio/check-buffer.mjs --local --metrics` intercepted all audio requests. The bilingual report counted 63,744 ms played, 43,684 ms reused and exactly 20,060 ms for the simulated cold prefetch with no stalls or fallback. The Pāḷi and English controls sent no reports. Cloudflare served reader `e5ae89f7-2e94-4e69-8688-99148605de7f` at 100% with a matching main script hash. Roll back to `277c4546-fc07-4176-b75f-e05d8e2ff427` if needed.

The Dhammapada chapter Daṇḍavaggo exposed the cost of waiting for a complete performance. Its 4,233-character job spent 88.363 seconds from claim to completion and produced 339.52 seconds of speech. The published chapter now has all 14 groups. Public GETs verified the manifest and 28 audio and timing objects by digest. Production still waits for a complete batch on a miss. The private stream experiment has not been promoted.

### Incremental provider replay

The private stream trial now processes timestamped records as they arrive. The first SN 1.1 record contains 506 ms of PCM and alignment through 1.12 seconds, and the second contains only audio. The parser defers future timestamps until their samples arrive. It emits provisional frames with absolute byte and UTF-16 offsets, writes the same fixed-size PCM blocks as regular generation and publishes the master pointer only after complete validation.

Run `cd tools/audio && node --test provider.test.mjs`. With the private capture available, replay matched every byte and character start of the original master. Synthetic tests withhold the second frame until the first is delivered and cover split UTF-8, malformed tails and block boundaries. All 65 Worker tests and the build passed locally. No new provider calls. The public worker still uses completed batches. Next steps are shared delivery under the existing ticket, reader buffering and verification of long bilingual streams before enabling a pilot.

### Early passage delivery

At this stage the default was completed takes. See the incremental rollout below for the current switches. An operator can select one edition by setting STREAM_EDITION on the audio Worker after reviewing long streamed output. Remove it to revert. Only normal multi-group synthesis for that edition uses the timestamped stream. The scheduler still issues one claim. Trials, edits, oversized pieces and single groups retain their existing paths. An old client can wait for the normal finished master.

The initial admission response includes an optional group offset and length. The reader echoes that selector on subsequent receipt polls. The scheduler only returns a provisional group for the current running attempt behind that receipt. It drops the data on completion. The ephemeral pool holds up to 20 MiB across attempts and the producer buffers at most 4 MiB of pending PCM. Eviction, overflow or delivery failure leaves normal completion available. The client skips persistent storage of receipt bytes. A later failure cannot retract audio already heard. The full performance must still validate before publication.

Each group becomes playable once the next group's first timestamp and the corresponding PCM have arrived. The last group waits for completion. This preserves sentence boundaries and language selection. Startup still includes queue time, time to generate through that boundary and polling delay. A long first group or a seek near the end can still be slow.

Local checks passed with 67 Worker tests, 186 Flutter reader tests, Dart analysis and both deployment dry runs. Miniflare held the second frame while two listeners played the first group from one synthetic request. A different receipt and an incorrect selector received no audio. Early and completed bytes matched. Run `node tools/audio/check-wait.mjs --local --early` and `node tools/audio/check-wait.mjs --local --long --published` for mobile WebKit emulation. Both scheduled the first group and resumed after the second group's simulated stall. No physical device or live long stream was tested here.

Commit `ce7192d` reached 100% on audio `508ecd76-dc72-4d44-8fb1-f5927c6868c8` and reader `0b16a3d5-28ff-4a62-8298-ff7b0f3d7c2d` with the switch unset. Verified the deployed script hash, 22 preferred group samples via read-only GET, simulated early playback in deployed mobile WebKit and cached SN 22.59 Read from here with generation blocked. To roll back, drain and restore audio `ed5e0936-bf47-4067-8031-454dd381ec4e` and reader `e5ae89f7-2e94-4e69-8688-99148605de7f`. The 68th Worker test replays the saved 306.96-second SN 22.59 recording in simulated frames. All 13 early cuts matched their final bytes.

### Long private stream and Dhammapada pilot

On December 15 the owner separately approved one private 3,916-character SN 22.59 stream and subsequently authorized additional necessary generation trials. The original ten-case study remains frozen. The scheduler recorded one private claim, 1,723 credits and 306.96 seconds of speech in 76.818 seconds. The first PCM frame arrived at 808 ms. The first complete group was ready at 7,629 ms. All subsequent groups would have been available before their playback deadlines at 1× in the absence of network or client delays. The 128 frames reconstructed 14,734,080 bytes. Compared with the nonstreaming take, the maximum character timing difference was under one picosecond. The PCM differed. The 20 ms volume envelopes correlated at 0.9872. Peaks were 31,569 and 29,157 on a signed 16-bit scale. These checks cannot establish equivalent pronunciation or expression. Run `node quality.mjs` in tools/audio with the private files present. Select SN 22.59 · 14 passages in the local listening page. No public replacement was made.

The first administrative admission reached an older object and returned Unknown comparison. The ledger showed no claim. [Cloudflare documents deferred Durable Object updates](https://developers.cloudflare.com/durable-objects/deployments/durable-objects-code-updates/). Check authenticated status.streaming before testing. After checking that the pool and release queue were idle, an immediate code update made protocol 1 available. The temporary admin submission route closed after one admission. Authenticated POST with an empty object returned 404. Admin version `ff31ab59-c520-40b4-ae55-fd189f0c1be6` reached 100%.

Audio `97db0a2e-99c2-4db7-825b-78f740f2a04c` at 100% selects only DHP 197–208. The previously uncached chapter had no public pointer. In mobile WebKit emulation the deployed reader made one 2,964-character claim for 1,304 credits, producing 243.6 seconds of audio in 60.765 seconds from claim. From tap, the first group arrived in 13.744 seconds and Web Audio started scheduling at 13.818 seconds. All 17 scheduled buffers in the monitored interval were contiguous. Five provisional groups matched their final assets byte for byte. The sixth came from the finished master. The public pointer was briefly absent while publication finished. Verified all ten audio and timing digest pairs after publication. On a fresh browser session with POST blocked the same chapter started scheduling at 652 ms. This is a single muted emulation run. Physical playback and sustained peak demand remain unverified.

The combined new cost was 3,027 credits. Postflight showed 23 editions, one effective slot, ceiling five and no pending publication. All 69 Worker tests passed before deployment. To disable this pilot, remove STREAM_EDITION or drain and roll the audio Worker back to `4b26387d-3cc3-4e4e-8b3e-96711d091b9d`. Do not remove the finished assets. The edition is now cached, so future replays will exercise cache delivery. Next measure earlier sentence or frame playback without losing bilingual cuts, and reduce the two sequential catalog checks before admission.

### Sentence delivery pilot, DHP 209–220

Commit `271f38b` moved the pilot to the next uncached chapter. Protocol 2 lets a foreground client request progressively longer previews of the first group using the existing receipt and the previous response size. Older clients, prefetch and later groups use complete groups. A preview needs the first timestamp of the next sentence and at least 310 ms beyond it so the full quiet-point search is possible. The first play waits for at least 2.5 seconds of playable speech after language, speed and repeat settings. A complete group can always start. The client preserves queued slices across updates and keeps partial data out of the device store.

Both production versions reached 100%. Audio `2313c2e2-ed9c-4a91-aec1-f06d496b8759` reported protocol 2 and only the DHP 209–220 edition. Reader `0c1e2abd-74d9-400d-ad10-570b1bcc2900` returned the expected SHA-256 `c6a05b50373b949af50b969c7b1ebb517ef3ed6ee744b365eba61e48533f4f24`. For rollback drain the pool, restore audio `97db0a2e-99c2-4db7-825b-78f740f2a04c` and, if needed, reader `0b16a3d5-28ff-4a62-8298-ff7b0f3d7c2d`. Existing published groups stay available.

The real cold mobile WebKit emulation on [The Chapter on What is Dear](https://tipitaka-pali-reader.polyanova.workers.dev/?read=dhp209-220) used one 3,049-character request, 1,342 credits and 53.814 seconds from claim to produce 236.48 seconds of speech. Measured from tap, the first preview arrived after 7.388 seconds. The second arrived at 8.563 seconds. Pāḷi playback scheduled at 8.601 seconds, 4.392 seconds before the first full group arrived. All 18 Web Audio buffers in the observed interval were contiguous. Verified all 10 audio and timing pairs by digest and matched the three partial prefixes and six early group responses to the published bytes. A new browser profile with POST disabled scheduled playback in 461 ms. The combined pilot and private long comparison cost reached 4,369 credits. These runs were muted browser emulations. Further trials need a fresh cache miss. Never delete an existing recording to create one.

The first group cost 2,587,134 response bytes, including 1,425,402 redundant PCM bytes across three previews. Returning only missing samples with continuity verification could save about 55% here. Each receipt currently repeats the header. Polls and provider queue latency still matter.

All 188 Flutter reader tests and 69 Worker tests passed. Dart analysis passed. Run `node tools/audio/check-wait.mjs --local --prefix` to withhold the full group until two Pāḷi lines schedule from a partial response, then compare all three line durations with complete playback. The deployed browser test `node tools/audio/check-buffer.mjs --metrics` exercised all three language modes with simulated network delay and writes blocked. It reported 63,744 ms played, 43,684 ms reused, zero stalls and zero fallbacks.

### Verified incremental downloads

Protocol 3 allows a reader to send its previous PCM byte count with a preview receipt. When possible, the Worker returns the current timing header, only new samples and a SHA-256 digest of the full packet. A mismatch disables this optimization for that receipt and requests the complete packet from the same job. Older clients and servers still exchange complete packets. Only matching samples and cuts retain their queued Web Audio buffers.

Run `node tools/audio/check-delta.mjs prefix1 prefix2 prefix3 full` on local captures in chronological order. The DHP 209–220 replay reconstructed every packet exactly and transferred 1,161,828 bytes instead of 2,587,134 excluding HTTP headers. Mobile WebKit emulation with `node tools/audio/check-wait.mjs --local --delta` scheduled the same first three Pāḷi durations across the handoff. All 190 Flutter reader tests and 69 Worker tests passed, including corrupt preview recovery. Dart analysis passed.

### Incremental rollout

The [DHP 221–234](https://tipitaka-pali-reader.polyanova.workers.dev/?read=dhp221-234) pilot ran on audio `1cc73389-69bf-4d5e-84f4-7f382e68df6e` and reader `24d7dd62-16dd-4bc9-87bb-65cda218e550`, both at 100%. The live reader script matched the build. One George Creative job used 3,359 characters and 1,478 credits for 274.08 seconds of audio. The three DHP pilots and the private long comparison total 5,847 credits. The earlier ten-case study was separate.

Muted iPhone WebKit emulation scheduled Pāḷi at 9.266 seconds from tap. The complete first group arrived at 12.602 seconds and the job took 60.628 seconds after claim. All 17 observed buffer start times were contiguous. Two partial responses and six early groups matched the published audio. The first group transferred 1,199,290 bytes including previews, saving 1,196,120 bytes. The selector still returned 404 just after the test window while publication finished. After the backlog cleared, all 11 audio and timing pairs passed digest checks. A fresh profile with all writes blocked scheduled playback in 378 ms. This measures scheduling, not subjective sound or physical phone behavior.

The next stage sets STREAM_MAX_CHARS to 3916, the longest live stream tested. This limits early delivery by synthesis batch size across editions. It changes neither the generation budget nor the account ceiling. Longer requests, single groups, split pieces and edits still use completed audio. Set STREAM_MAX_CHARS to 0 to disable streaming. To narrow the rollout, also set STREAM_EDITION to a single edition identifier. An edition alone retains the earlier pilot behavior. Drain before deploying or reverting the scheduler. For rollback restore the pilot version above. The previous reader was `0c1e2abd-74d9-400d-ad10-570b1bcc2900`. Leave published recordings intact.

Commit `cc84231` reached 100% on audio `f5d7c47a-3f5a-4ea6-ba75-dfcd553241cf`. Authenticated status confirmed protocol 3, no edition filter, 3,916 characters, one effective slot, account ceiling five, no active jobs and no pending publications. The deployed reader replayed DHP 221–234 in a new WebKit profile in 267 ms with POST blocked. The ledger still showed the same single chapter attempt. The new limit applies to future misses. The paid test above ran under the single-edition pilot.

All 70 Worker tests passed. The deployed WebKit handoff test passed. The delayed-network fixture covered all three language modes with contiguous buffers. Its bilingual metrics showed 63,744 ms played, 43,684 ms reused and no stalls or fallback. A read-only audit of the publication snapshot with `node tools/audio/verify-delivery.mjs --selector build/narration/audit-latest.json --all` checked 25 editions, 19 complete, 387 recorded groups, 422 renditions, 18,923 timed words and 838 objects totalling 488,479,330 bytes. No legacy assets were missing. Preferred recordings amount to 9,229.36 seconds across these editions.

### Full multi-group batch range and adjacent previews

Commit `3fd91d3` raised STREAM_MAX_CHARS to 4500. A six-minute synthetic stream at exactly 4,500 characters preserved all 14 early cuts and the initial previews across PCM blocks. Audio `d85b5524-a825-4c3e-8ab5-fef153119523` reached 100% with the live scheduler reporting 4500. Single groups, splits and edits retain completed delivery.

In muted mobile WebKit [DHP 179–196](https://tipitaka-pali-reader.polyanova.workers.dev/?read=dhp179-196) scheduled Pāḷi at 8.571 seconds from tap. Its first complete group arrived at 13.075 seconds. One 4,453-character claim took 80.916 seconds for 354 seconds of bilingual audio and cost 1,959 credits. The four public DHP trials and the long private comparison total 7,806 credits. The first group transferred 1,240,790 bytes including previews instead of 2,789,054 with full packets. All 28 observed Web Audio buffers were contiguous. Three previews and eight early groups matched their published bytes and timestamps. All 14 asset pairs passed digest checks. A new profile with POST blocked started in 332 ms.

This trace still showed two extra POST requests for each subsequent group during generation. For example group 1 spent 1.648 seconds rechecking the cache and requesting admission. The Worker now supplies the last previewable group index in the current missing run. After a complete early group the reader can reuse its receipt for the immediately following group, only on the same plan and after checking local and published audio. The last group still uses the normal path. Expired receipts return to the cache probe. Provider holds leave legacy cache playback available. Older clients and servers can continue without the optional field.

All 195 Flutter reader and 71 Worker tests passed. Dart analysis passed. Run `node tools/audio/check-wait.mjs --local --adjacent` to verify the handoff in a built reader with intercepted requests. The mock checks that the second group schedules using the first receipt with no second probe or admission. Allow enough time for the 6.04-second line before the next Web Audio scheduling callback. This test uses zero paid requests.


### Deployment and measured startup capacity

After commit `368156a` Cloudflare reported 100% for audio `f430368f-cf82-4395-95bb-0777101f0602` and reader `16040ded-a837-437a-b3e3-90c6a9862562`. The first browser check still took the old path. For verification set EXPECT_READER_SHA256 to the local main.dart.js digest when running `node tools/audio/check-wait.mjs --adjacent`. The deployed WebKit test then confirmed digest `f7c356192de6b1c41778aca116fa53fcb7717882519c954c20f6811724c45b10` and handed off using one receipt with intercepted requests. A separate live cached DHP 179–196 playback with writes blocked scheduled at 525 ms. The ledger retained one attempt. Verification across 26 editions found 20 complete, 401 recorded groups, 436 renditions, 19,571 timed words and 867 digest-checked objects, with no missing legacy assets. No physical iOS device was connected. To reverse the adjacent handoff, drain and restore audio `d85b5524-a825-4c3e-8ab5-fef153119523` and reader `24d7dd62-16dd-4bc9-87bb-65cda218e550`.

Run `node tools/audio/simulate-starts.mjs` to estimate the effect of early playback on one chapter request per daily listener. The earlier 20-minute model covers sustained listening and stalls. This separate deterministic model cycles through the last three cold DHP timings and costs. It gives each generation lane the full claim duration even though playback can begin earlier. Distinct arrivals are uniform over 24 hours. The shared scenario begins with 10% of listeners simultaneously requesting ten cold chapters and the remainder arriving uniformly for the same titles. No real requests or listener data are involved.

| Daily | Slots | Demand | Starts within 10 s | Unclaimed at 10 min | Start p95 s | Paid jobs | Credits |
|---:|---:|---|---:|---:|---:|---:|---:|
| 1000 | 1 | Distinct, 0% warm | 240 | 0 | 368.37 | 1000 | 1,592,749 |
| 1000 | 1 | Distinct, 20% warm | 521 | 0 | 217.27 | 800 | 1,274,515 |
| 1000 | 1 | Shared | 902 | 0 | 318.37 | 10 | 15,679 |
| 1000 | 5 | Distinct, 0% warm | 999 | 0 | 9.27 | 1000 | 1,592,749 |
| 1000 | 5 | Distinct, 20% warm | 1000 | 0 | 9.27 | 800 | 1,274,515 |
| 1000 | 5 | Shared | 950 | 0 | 9.27 | 10 | 15,679 |
| 10000 | 1 | Distinct, 0% warm | 1 | 8673 | 608.32 | 1327 | 2,127,599 |
| 10000 | 1 | Distinct, 20% warm | 2001 | 6668 | 607.13 | 1332 | 2,127,721 |
| 10000 | 1 | Shared | 9059 | 0 | 318.37 | 10 | 15,679 |
| 10000 | 5 | Distinct, 0% warm | 5 | 3332 | 607.69 | 6668 | 10,639,525 |
| 10000 | 5 | Distinct, 20% warm | 2008 | 1329 | 605.64 | 6671 | 10,638,124 |
| 10000 | 5 | Shared | 9495 | 0 | 48.89 | 10 | 15,679 |

Start p95 excludes requests abandoned before claim. The simulation assumes equal priority and a ten-minute patience limit, sufficient credit, immediate publication on completion, and no competing workloads, retries or network variation beyond the three samples. The shared case assumes a late join can start from the current preview. Treat these as sensitivity estimates. Five slots at 10,000 distinct daily starts and 20% reuse still leave 1,329 requests unclaimed at ten minutes. At the observed mean service time of 65.119 seconds, five continuously busy slots can handle about 6,634 such jobs per day. Over 33.6% of 10,000 starts would need to avoid new work even before allowing for peaks. Measure actual unique claims and abandonment alongside minute reuse before increasing admission. No concurrency or budget setting changed. All 72 audio tests passed.

### Waiting-room recovery under contention

Readers with a receipt and repeated waiting responses without an estimate check again after 2–3 seconds, then 4–5 seconds, then 7–8 seconds. Long estimates also use a randomized 7–8 second delay. A newly promoted foreground passage can still wake the timer immediately. Once running, one-second polling resumes. Receipts expire after 30 seconds without renewed demand.

A failed status poll can retry once per passage receipt after 300–699 ms. The request carries the same receipt, group, prefix and PCM offset. Before retrying the reader checks cancellation, promotion, offline mode and the prefetch deadline. An uncertain admission never gets replayed by this mechanism. Provider holds (429 and 503) continue to use the existing cache and device fallback handling.

Run the waiting room tests in `test/reader/waiting_room_test.dart`. A seeded 1,000-client simulation with a shared receipt, no ETA and immediate mock responses recorded 8,710 polls over one minute. Peak was 124 in a 100 ms bin. A synchronized three-second timer would cause 20,000 polls including the 60-second boundary and peak at 1,000. No more polls occurred in the 30 seconds after device fallback. This measures client behavior, excluding admission and initial cache lookups. It is not a production throughput measurement.

All 204 Flutter reader tests passed with FFmpeg enabled. Targeted Dart analysis passed. In `node tools/audio/check-wait.mjs --local --lost-poll` mobile WebKit scheduled two preview lines before the intercepted network reset. The reader recovered at the same offsets using one probe and one admission, then played the next group on the shared receipt. All four scheduled starts matched the preceding boundaries within one millisecond. The browser test blocks external writes.

Reader commit `6350e4d` reached 100% on version `e5a10efe-247c-4656-951a-5ff561f8f7b9`. WebKit loaded the expected deployed SHA-256 `1f389ea7af0d6b5b4f2f8ec8ff91b3071b046dde3aed87b30a48114618f4e52f`. The deployed build passed the intercepted lost-poll test, offline gap test and reload test (`check-disconnect.mjs` with and without `--restart`). A separate live GET-only replay of DHP 179–196 scheduled the first audio after 305 ms. The latest generation ledger entry was unchanged. No new paid trial was needed. Restore reader `16040ded-a837-437a-b3e3-90c6a9862562` to reverse this change. The audio service and stored recordings are unchanged.

### Checking published coverage

Open Library coverage in the admin dashboard and select Check coverage. Counts cover checked editions in the public selector. They exclude unpublished documents and count only the preferred take of each group. From start stops at the first missing group. Total also includes later recordings. Filter With gaps and expand Recorded stretches to see missing ranges and open any recorded range in the reviewer. Group numbers start at one.

Each click checks up to 100 editions in pages of 20, reading up to four manifests concurrently without fetching audio. Changed revisions leave the totals when status updates. Refresh coverage reuses unchanged results in memory. An intervening publication can interrupt a scan. Refresh to continue with the current selection. Vitest and Playwright cover revision changes, invalid selections, gap navigation and recovery across 105 editions.

Cloudflare served dashboard commit `875c731` at 100% on version `23b67a70-873e-479f-9424-93bc000dc32b`. Restore `ff31ab59-c520-40b4-ae55-fd189f0c1be6` to reverse this dashboard change. Type checking, 11 unit tests, nine browser tests, the production build and deployment dry run passed. In a GET-only live Chrome session two requests covered 26 editions. Refreshing the unchanged selection made zero further coverage requests. The page fit a 375-pixel emulated viewport. Daily Chanting showed six recorded stretches, 3:14 from the start and 29:08 overall.

From the repository root run `node tools/audio/verify-coverage.mjs --snapshot` with the operator password in `~/.config/tpr/admin-password`. This checks access controls, fetches the authenticated coverage pages and compares all ranges, counts and durations against digest-checked public manifests. It fails on a changed selector. The optional snapshot saves only the document mapping under a new local filename. Pass that filename to `node tools/audio/verify-delivery.mjs --selector FILE --all` for the larger audio and alignment audit. Both commands use GET requests only.

Live verification matched 48 stretches across 26 editions, 20 complete, 401 of 2,600 groups and 9,583.36 preferred seconds. The same snapshot passed the full delivery audit with 436 renditions, 19,571 timed words, 867 distinct objects, all 320 migrated takes and zero missing legacy assets. No synthesis was requested.

### Scheduler wakeups during a burst

When listeners arrive during saturation, retain the earlier Durable Object alarm. Each maintenance pass reads the persisted alarm, including after eviction. A missing, elapsed or later alarm still gets set. A failed write cannot leave a false in-memory deadline. No change to admission order, paid claims, account limits or the UTC budget.

In `tools/audio`, run `npm test`. With five mock claims and 1,000 distinct arrivals over one second, the SQLite harness counted 1,001 alarm writes before the change and two after it. One scheduled lease expiry and the other brought the next check forward to two seconds after the first arrival. This counts writes, not end-to-end latency or total storage operations. In Miniflare, a two-slot pool held back the second prefetch until an actual alarm fired. That alarm offered the aged job without a new listener request, scheduled the next deadline and created no paid claims. All 75 tests passed.

Commit `d472b61` reached 100% on audio Worker `32c86957-ddc8-4e81-9632-be566c343149`. The queue and publication backlog were empty before and after deployment. The live service retained protocol 3 and the 4,500-character stream maximum. GET verification checked a published group per edition across 26 editions. To roll back, drain work as above and restore `f430368f-cf82-4395-95bb-0777101f0602`. No migration is involved.

Run `node tools/audio/check-buffer.mjs --live` with the migration snapshot and WebKit installed. Live mode blocks writes and requires successful GETs for the real SN 22.59 selector, pinned manifest and first two audio groups. If the preferred performance changes, review the baseline before retesting. Three fresh WebKit contexts emulating an iPhone scheduled the first buffer 334 ms after tapping Play in Pāḷi, 341 ms in English and 305 ms interleaved. The first group and transition to the next had no scheduling gaps at millisecond resolution. Each mode retrieved the second group once and attempted zero audio writes. These are single measurements after page startup, with muted output. Physical iPhone testing and listening review remain separate.

### Synchronized listeners with the same wait estimate

Flutter now staggers the first receipt check after admission. For a one-second interval, it schedules the first poll 501–1,000 ms after the response. For longer intervals it advances that check by 0–999 ms. Running jobs then keep their one-second cadence. Long and unknown waits retain per-poll jitter. No changes to cache probes, admission, payment or the existing promotion signal.

In `test/reader/waiting_room_test.dart`, 1,000 simulated listeners simultaneously receive the same receipt and state. The first poll returns running. Further polls return running until device fallback at six seconds. The seeded simulation uses immediate responses and counts polls in 100 ms bins.

| Initial response | Previous peak | Updated peak | Six-second polls, both versions |
|---|---:|---:|---:|
| Waiting, eight-second estimate | 1,000 | 118 | 5,000 |
| Offered | 1,000 | 118 | 4,000 |
| Running | 1,000 | 216 | 6,000 |

Each listener made one admission. This reduces simultaneous status requests after a synchronized start. It does not reduce sustained polling traffic or measure real network capacity. The separate unknown-wait test retained its peak of 124. Targeted Dart analysis, 207 Flutter reader tests with FFmpeg enabled, the local mobile WebKit lost-poll scenario and the Cloudflare dry run passed.

Cloudflare served reader commit `5166896` at 100% on version `1e3d4444-e537-41d3-9aa1-286092c4edb1`. The mobile WebKit lost-poll check verified JavaScript SHA-256 `04f6fd0255e96b242a9e8efdf7550adf15d2cdb41bb70feb4b6630112d9b2450` and recovered from an intercepted disconnect with a single admission and shared receipt. In separate live SN 22.59 contexts the first buffers were scheduled after 485 ms in Pāḷi, 328 ms in English and 468 ms interleaved with no measured scheduling gaps at the first group transition. No generation requests were made. These were browser emulations. To reverse the polling change restore reader `e5a10efe-247c-4656-951a-5ff561f8f7b9`. No audio service or schema change is required.

### Reconciling credits and the optional daily limit

The Capacity panel shows the same UTC-day character reservations that govern claims. The default remains unlimited. Running attempts and uncertain charges count until reconciled. Rejections, cached jobs and confirmed unbilled attempts do not. Remaining characters never display below zero after a limit reduction. Reaching zero prevents new generation while saved audio remains playable.

Listening shows a rolling 24-hour window. Reported credits sum provider cost headers, including explicit zeros. If successful or confirmed billed attempts have no price, their input characters receive a separate cost estimate only after at least three successful positively priced recordings in the window. Multiply the unpriced characters by the total reported credits on those samples divided by their total submitted characters. Round once to the nearest credit. The estimate excludes unresolved and running jobs and never changes the ledger or the queue. It cannot determine the account balance. A change to model, pricing or discounts can make historical rates inaccurate.

Worker and dashboard tests cover missing and zero reports, the UTC boundary, reconciliation, visible limit exhaustion and the unlimited default. The admin page accepts a previous Worker response without the new fields.

Cloudflare served audio commit `a343710` at 100% on `6427a934-0df9-46f0-a561-b1b381bc2426` and admin commit `5d8c51b` at 100% on `6700a235-e960-4634-8934-83d0c4b92b94`. All 76 Worker tests, 11 admin unit tests and 10 browser tests passed, as did type checking, builds and dry runs. A GET-only Chrome session at 375 pixels showed the unlimited default without page overflow. Recomputing from the entire live attempt list matched UTC reservations, submitted characters, measured count and reported credits. All attempts in the rolling window had cost reports. The missing-cost branch was tested with fixtures. Read-only delivery verification passed one group in each of 26 editions. No provider calls or settings changes were needed. For rollback restore admin `23b67a70-873e-479f-9424-93bc000dc32b` and, after draining work, audio `32c86957-ddc8-4e81-9632-be566c343149`. No schema migration is involved.

### Keep saved audio playable beyond a failed passage

A simulated HTTP 502 at the first cache probe previously sent the rest of SN 22.59 to device speech. WebKit played twenty synthetic device lines without consulting the second downloaded group. For non-success responses after receipt recovery, the reader now disables further generation for the playback session, permits subsequent cache probes and uses device speech for gaps. Explicitly choosing device voice still switches the session. A new playback start clears the generation pause.

When normal resolution fails, the reader checks the local download, local edition and previous playback by exact edition and group. Each fallback verifies its content digest. A damaged local download can therefore fall back to a verified previous playback. Recovered clips leave memory on the next playback start so a new preferred recording can take effect. A partial stream never switches performances during this recovery.

All 213 Flutter reader tests passed with FFmpeg enabled. Regression cases cover HTTP 404, 429, 500, 502 and 503, a damaged download, recovery after restart and an ambiguous admission with exactly one submission. Targeted Dart analysis and the web build dry run passed. Run `node tools/audio/check-disconnect.mjs --outage` with a migration snapshot to intercept a failed cache probe and test actual Flutter playback in mobile WebKit. It requires a transition from simulated device speech to local PCM and rejects generation attempts. Use `--local` before deployment and set EXPECT_READER_SHA256 to pin the tested JavaScript.

Cloudflare served reader commit `605ddfb` at 100% on version `69527f63-8ca1-40d9-8102-e21b252c1e69`. Mobile WebKit verified deployed JavaScript SHA-256 `699a36148c723d74e67b0c97af3f5355cc9c69ca949ad8bfe77cf7d76271252b`. The outage and offline gap checks each observed three device lines followed by recorded playback. Reload resumed local audio, and interrupted streaming recovered using the same receipt. All four checks intercepted audio requests and blocked external writes. To undo this change restore reader `1e3d4444-e537-41d3-9aa1-286092c4edb1`. No stored data or backend versions changed.

### Daily demand and abandoned starts

Run `node tools/audio/simulate-demand.mjs` at commit `648bde3` for the baseline and again at commit `8fb0bfb`. The seeded replay uses the production CapacityPool in local SQLite. Each listener wants one chapter, has a separate network identity and stops polling after 60 seconds without audio. This patience assumption is synthetic. Flutter has no such foreground deadline. Arrivals are uniform over a day except for the indicated simultaneous burst. Shared runs cycle through ten chapters. Other runs request distinct chapters. Warm requests bypass the queue.

The model cycles through the three Dhammapada samples above for credits, service time and first scheduled playback. It assumes successful generation, 250 ms queue delivery, instantaneous publication and no subsequent listening or failures. Pending counts only listeners still waiting for first audio, including those sharing work. Late counts submissions made after the last listener left. Work already started finishes and becomes reusable. Both wait and startup p95 exclude abandonments. Wait also excludes warm starts. Credits are projections, with no real synthesis during replay.

| Daily | Slots | Initially warm | Burst | Chapters | Peak pending | Late before → after | Started by 60 s before → after | Within 10 s | Queue / startup p95 (s) | Calls | Credits (late subset) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1,000 | 1 | 0% | 0 | 1,000 | 167 → 65 | 610 → 668 | 379 | 45.81 / 54.76 | 803 | 1,277,108 (105,992) |
| 1,000 | 1 | 20% | 0 | 1,000 | 98 → 38 | 775 → 805 | 576 | 45.59 / 53.67 | 688 | 1,093,202 (60,994) |
| 1,000 | 1 | 0% | 100 | 10 | 0 → 0 | 910 → 910 | 909 | 5.81 / 0.46 | 10 | 15,679 (0) |
| 1,000 | 1 | 20% | 100 | 1,000 | 75 → 32 | 758 → 774 | 574 | 45.47 / 51.93 | 640 | 1,018,642 (51,091) |
| 1,000 | 5 | 0% | 0 | 1,000 | 0 → 0 | 1,000 → 1,000 | 1,000 | 0.25 / 9.52 | 1,000 | 1,592,749 (0) |
| 1,000 | 5 | 20% | 0 | 1,000 | 0 → 0 | 1,000 → 1,000 | 1,000 | 0.25 / 9.52 | 800 | 1,274,515 (0) |
| 1,000 | 5 | 0% | 100 | 10 | 3 → 1 | 950 → 950 | 950 | 0.25 / 8.82 | 10 | 15,679 (1,959) |
| 1,000 | 5 | 20% | 100 | 1,000 | 3 → 1 | 925 → 925 | 925 | 0.25 / 9.52 | 728 | 1,159,819 (1,342) |
| 10,000 | 1 | 0% | 0 | 10,000 | 1,255 → 842 | 30 → 181 | 1 | 50.69 / 59.63 | 1,324 | 2,107,093 (1,341,829) |
| 10,000 | 1 | 20% | 0 | 10,000 | 1,192 → 719 | 2,048 → 2,258 | 2,003 | 50.67 / 53.15 | 1,320 | 2,106,472 (1,142,659) |
| 10,000 | 1 | 0% | 1,000 | 10 | 3 → 1 | 9,077 → 9,080 | 9,071 | 10.75 / 0.46 | 10 | 15,679 (1,959) |
| 10,000 | 1 | 20% | 1,000 | 10,000 | 1,171 → 699 | 2,074 → 2,308 | 2,004 | 50.28 / 53.50 | 1,335 | 2,108,271 (1,107,828) |
| 10,000 | 5 | 0% | 0 | 10,000 | 5,087 → 2,653 | 856 → 2,412 | 96 | 50.23 / 59.06 | 6,605 | 10,510,376 (4,222,183) |
| 10,000 | 5 | 20% | 0 | 10,000 | 3,335 → 1,439 | 4,406 → 5,902 | 2,483 | 49.65 / 57.63 | 6,505 | 10,352,322 (2,278,022) |
| 10,000 | 5 | 0% | 1,000 | 10 | 0 → 0 | 9,500 → 9,500 | 9,497 | 0.25 / 8.82 | 10 | 15,679 (0) |
| 10,000 | 5 | 20% | 1,000 | 10,000 | 2,234 → 979 | 5,455 → 6,557 | 2,854 | 48.67 / 56.42 | 6,353 | 10,129,311 (1,550,114) |

A public receipt retains its queue age for 30 seconds. After 12 seconds without a recorded renewal, the scheduler skips that job when ranking offers and checks again before a paid claim. The interval covers eight seconds between polls, two seconds of write coalescing and two seconds of network delay. Any shared listener can renew. Private operator jobs and jobs without a receipt keep their earlier lease behavior. Monitoring exposes `config.freshDemandMs`.

This improves who gets served when slots are scarce. At saturation the next listener takes the available slot, so total spend can stay high. Even at five slots, only 2,412 of 10,000 distinct cold listeners heard a start within the assumed minute. In the ten-chapter burst scenario 9,500 did. Keep admission conservative and track actual queue ages, joins and listening-minute reuse before widening. These are capacity scenarios, not a prediction of production abandonment or a mobile stall measurement.

Cloudflare routed 100% of audio traffic to `cf017aa5-6c4b-46a1-87d3-bebddcc3250d` from commit `8fb0bfb`. All 82 Worker tests, build and dry run passed. Authenticated status reported 12,000 ms freshness, one effective slot, a five-slot ceiling, unlimited daily budget and no active work or pending publications. Unauthenticated dashboard and status requests returned 401. Live GET checks passed across 26 editions. Mobile WebKit emulation on cached SN 22.59 scheduled first playback in 368 ms for Pāḷi, 381 ms for English and 283 ms for both, with zero gaps across sampled transitions and zero writes. To revert, drain work and restore audio `6427a934-0df9-46f0-a561-b1b381bc2426`. No schema, recording or client changes are needed.

### How much does the abandonment assumption matter?

At commit `763d681`, run `node tools/audio/simulate-demand.mjs --patience`. Each scenario spreads waiting tolerance uniformly from 25% to 175% of the indicated mean using a deterministic sequence independent of arrival order. Requests are distinct and cold with no initial burst. Started counts listeners who reach first scheduled audio before leaving. Late excludes listeners who left between claim and first audio.

| Daily | Slots | Mean patience | Peak pending | Started | Late claims / all claims | First audio p95 among starts |
|---:|---:|---:|---:|---:|---:|---:|
| 1,000 | 1 | 30 s | 4 | 556 | 86 / 712 | 33.0 s |
| 1,000 | 1 | 60 s | 5 | 691 | 62 / 798 | 70.3 s |
| 1,000 | 1 | 120 s | 5 | 818 | 29 / 874 | 120.2 s |
| 1,000 | 5 | 30 s | 3 | 966 | 0 / 1,000 | 9.5 s |
| 1,000 | 5 | 60 s | 3 | 1,000 | 0 / 1,000 | 9.5 s |
| 1,000 | 5 | 120 s | 3 | 1,000 | 0 / 1,000 | 9.5 s |
| 10,000 | 1 | 30 s | 12 | 337 | 601 / 1,321 | 48.0 s |
| 10,000 | 1 | 60 s | 19 | 535 | 492 / 1,322 | 98.6 s |
| 10,000 | 1 | 120 s | 28 | 701 | 372 / 1,326 | 198.5 s |
| 10,000 | 5 | 30 s | 11 | 3,278 | 1,749 / 6,491 | 44.7 s |
| 10,000 | 5 | 60 s | 17 | 4,616 | 1,028 / 6,579 | 83.7 s |
| 10,000 | 5 | 120 s | 26 | 5,560 | 574 / 6,619 | 146.0 s |

With 10,000 starts and five slots, changing from a fixed minute to a 15–105 second range raised successful starts from 2,412 to 4,616. The latter run still spent a projected 1,657,211 of 10,479,259 credits on claims without a waiting listener. Both runs kept completed audio for future reuse. Report successful starts alongside latency because early exits remove the slowest listeners from the percentile. The 83 Worker tests include a deterministic mixed-patience replay with a shared recording.

### Confirming active demand under pressure

At commit `9565645`, run `node tools/audio/simulate-demand.mjs` and repeat with `--patience`. Compare to `763d681`. The [daily replay assumptions](#daily-demand-and-abandoned-starts) still apply. Each row below models distinct chapters, uniformly distributed arrivals and one chapter requested per listener. The fixed case assumes everyone waits up to one minute. Mixed cases give the range of waiting tolerance in seconds.

When the scheduler detects pressure, a start or prefetch normally needs a recorded poll or join in the preceding three seconds to receive a new offer. Maintenance checks every two seconds. A newer request can pass someone between polls. Any shared listener can restore eligibility without changing queue age. After twice the mean duration of recent generation calls, bounded to 60–120 seconds, the listener qualifies under the usual 12-second rule. That rule also protects stalled playback and queue deliveries already in transit. The final seat stays available when a foreground request between polls would normally outrank a prefetch. Forecasts still include everyone within the ordinary window, since excluding slow pollers would understate queue length. No extra client requests are needed.

| Daily | Slots | Warm | Patience (s) | Started before → after | Late before → after | Started within 10 s | Startup p95 (s) | Total credits (late subset) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1,000 | 1 | 0% | 60 | 668 → 708 | 65 → 13 | 398 | 55.1 | 1,249,302 (22,173) |
| 1,000 | 1 | 20% | 60 | 805 → 821 | 38 → 12 | 587 | 54.0 | 1,076,425 (18,844) |
| 1,000 | 5 | 0% | 60 | 1,000 → 1,000 | 0 → 0 | 1,000 | 9.5 | 1,592,749 (0) |
| 1,000 | 5 | 20% | 60 | 1,000 → 1,000 | 0 → 0 | 1,000 | 9.5 | 1,274,515 (0) |
| 10,000 | 1 | 0% | 60 | 181 → 715 | 842 → 145 | 13 | 58.8 | 2,104,457 (226,813) |
| 10,000 | 1 | 20% | 60 | 2,258 → 2,774 | 719 → 116 | 2,023 | 56.6 | 2,102,700 (181,692) |
| 10,000 | 5 | 0% | 60 | 2,412 → 4,153 | 2,653 → 548 | 155 | 59.0 | 10,492,610 (874,930) |
| 10,000 | 5 | 20% | 60 | 5,902 → 6,880 | 1,439 → 386 | 2,552 | 57.6 | 10,316,216 (610,631) |
| 10,000 | 1 | 0% | 7.5–52.5 | 337 → 698 | 601 → 125 | 79 | 46.7 | 2,091,371 (195,674) |
| 10,000 | 1 | 0% | 15–105 | 535 → 851 | 492 → 86 | 7 | 95.9 | 2,106,879 (137,594) |
| 10,000 | 1 | 0% | 30–210 | 701 → 702 | 372 → 349 | 1 | 198.4 | 2,109,710 (555,351) |
| 10,000 | 5 | 0% | 7.5–52.5 | 3,278 → 3,987 | 1,749 → 915 | 823 | 43.1 | 10,273,703 (1,461,884) |
| 10,000 | 5 | 0% | 15–105 | 4,616 → 5,328 | 1,028 → 338 | 256 | 79.0 | 10,465,706 (537,796) |
| 10,000 | 5 | 0% | 30–210 | 5,560 → 5,947 | 574 → 188 | 45 | 142.5 | 10,535,039 (301,314) |

Across 28 seeded scenarios the number of successful starts held steady or increased. In the fixed 10,000-listener, five-slot cold scenario, credits for starts with no remaining listener fell from 4,222,183 to 874,930. Total credits fell only from 10,510,376 to 10,492,610 as other listeners used those slots. With ten shared chapters and a simultaneous burst of 1,000 among 10,000 arrivals, the same five slots still served 9,500 listeners with ten calls. In a separate regression with 100 simultaneous distinct listeners willing to wait two hours, all 100 started, five within ten seconds, with p95 startup of 1,212.571 seconds. This shows how long a deep queue can take even when nobody leaves. These simulations use no paid provider calls.

All 89 Worker tests passed. Build and Wrangler dry run succeeded. Cloudflare served audio commit `9565645` at 100% on `99730a99-c728-4ffc-992b-04d9ad789dde`. The first status response lacked the new field immediately after deployment. The subsequent authenticated response confirmed `busyDemandMs` 3,000, `freshDemandMs` 12,000, one effective slot, a ceiling of five and unlimited daily budget. The rolling ledger still showed 23 attempts and 22,420 reported credits. No paid requests were made for this rollout. Unauthenticated dashboard and status requests returned 401. No queued work or publications were pending.

GET checks verified a preferred recording from each of 26 editions. The separate coverage check matched dashboard data to manifests for 20 complete editions, 401 of 2,600 groups and 9,583.36 seconds. Mobile WebKit emulation on cached SN 22.59 scheduled Pāḷi in 337 ms, English in 407 ms and both in 302 ms with no writes and no gaps on the sampled audio clock. Production contention was not induced. For rollback drain work and restore audio version `cf017aa5-6c4b-46a1-87d3-bebddcc3250d`. This rollout leaves storage and reader installations unchanged.

### Publication changes while listeners wait

An integration test reproduced a redundant submission for a shared passage. Two listeners queued a batch containing an unchanged passage and a new translation while the sole slot was occupied. Another edition then published the unchanged passage. Previously the mock provider received both passages when the slot opened.

Audio commit `6d4c259` includes the public selector ETag in new public job locators. Existing locators still work. After a claim and a miss on the exact master, the consumer conditionally reads the selector before creating a provider attempt. If the selector changed, it checks the target window for a published group and looks for compatible matches in other editions using the existing performance, language and boundary checks. Split jobs check their original group. Trials and private retakes keep their own inputs.

Any overlap retires the obsolete job, refunds its reservation and releases the shared receipt. The next poll returns HTTP 204. Each active listener resolves the passage again, so a narrower missing run gets its own hash and the unchanged audio stays playable. There is no automatic submission for listeners who left. The old job creates no publication repair ticket because it never produced a master. The revised test observed one submission containing only the edited text after the initial blocking call. A separate restart test verified zero pending releases, no submitted characters and a restored budget.

A failure before entering the provider adapter records `not_submitted` and cools down for five minutes. Transport failures after entering the adapter remain uncertain until reconciled. Dashboard commit `5fd6abc` displays zero submitted characters for preflight failures and cached claims. The internal ledger retains planned input length.

This guard covers completed publications visible to the consumer at the final check. Overlapping but different inputs already in flight can still overlap in cost, as can a source whose reuse index is still being written. Identical job hashes continue to share a claim. The test uses local Miniflare, SQLite, R2, D1 and a mock provider. It deliberately avoids inducing a paid race in production.

All 92 Worker tests, 11 Vitest tests, 10 Playwright tests, TypeScript checks, builds and both deployment dry runs passed. Cloudflare served 100% of traffic on audio `b295005f-bdc9-4efa-ad49-cfdbbbf1781d` and admin `70740c86-1552-40f4-8d59-b99dec46a9ab`. Before and after deployment there were 23 reported attempts and 22,420 credits, no active work, one effective slot, a five-slot ceiling and unlimited daily characters. Unauthenticated dashboard and status requests returned 401. Authenticated Chrome at 375 pixels showed the expected totals. Read-only verification checked one preferred recording per edition across 26 editions. Mobile WebKit emulation scheduled cached SN 22.59 at 422 ms for Pāḷi, 324 ms for English and 264 ms for both with zero writes and no gaps across the sampled transitions.

To roll back, drain the queue and restore audio `99730a99-c728-4ffc-992b-04d9ad789dde` and admin `6700a235-e960-4634-8934-83d0c4b92b94`. No data migration is required. The previous version counts any preflight failures recorded as `not_submitted` toward the optional character budget until UTC midnight and toward rolling totals for 24 hours.

### Concurrent requests for overlapping editions

Audio commit `2f889d8` coordinates different paid batches that share a whole passage. It uses the existing recipe, text, language and boundary fingerprints computed for reuse. The new SQLite table `job_passages` contains job and passage digests only. Duplicate occurrences inside one performance share a row. A narrowed run reserves only its missing groups. A split piece carries its parent group's fingerprint. Private retakes, trials and jobs without timing metadata remain separate.

The scheduler ranks each free seat after reserving the preceding seat. A waiting job cannot take a seat while one of its passages is offered, running or awaiting publication in a completed job. It keeps its original queue time and shared receipt. Other jobs remain eligible. Estimates omit these blocked jobs until the dependency clears. The dashboard's **Waiting now** counter reports a subset of public first attempts waiting for shared audio. It counts each waiting job once regardless of the number of listeners or shared passages.

A publication acknowledgement clears the dependency. The next scheduler pass can then offer the waiting job. The consumer checks the current preferred recordings and D1 references again, including when the selector was already visible during indexing. It can retire the obsolete request without submitting anything. Listeners then resolve their passages normally. This can require waiting for a whole batch to publish before the shared group is playable across editions. Identical requests continue to share one receipt and can receive early audio.

Job deletion cleans up its passage keys. Abandoned offers, failed generation and canceled reservations cannot leave permanent locks. The existing 30-second completed-job lifetime bounds the hold if publication is lost or slow. A publication delayed beyond that window may still cause redundant synthesis. Differently segmented text, partial matches inside a group and legacy jobs without fingerprints cannot use this coordination.

Run `cd tools/audio && node --test pool.test.mjs burst.test.mjs worker.test.mjs`. In the five-slot Miniflare fixture, both overlapping editions previously received simultaneous offers. With coordination the second receipt waited through the release message even with four free slots. The mock provider received the first complete batch and only the edited passage from the second. Tests also cover restart at offer and publication, failed generation, lost acknowledgement, abandoned demand, duplicate delivery and simultaneous independent work. A local SQLite run with 10,000 jobs sharing a passage plus four unrelated jobs selected one shared and four independent jobs in 16 ms. This timing covers one selection pass.

The 28 seeded daily scenarios model identical or distinct requests without partial overlaps. On the new scheduler, 26 matched the prior output exactly. Ranking separately for each seat can change the pressure calculation during a multi-seat offer. With 10,000 listeners and five slots, the 20% warm burst of 1,000 had 7,165 successful starts instead of 7,167. The cold case with mixed 7.5–52.5 second patience had 4,058 instead of 3,987. These comparisons check general queue behavior. The overlapping editions test above supplies the evidence for avoiding a redundant submission.

Cloudflare routed 100% to audio `faca83ad-a28c-49d0-a869-968b8cf38565` and admin `97d6986e-22d7-4c44-b79b-f5f7aab4b55f`. All 95 Worker tests, 11 Vitest tests, 10 Playwright tests, type checking, builds and both dry runs passed. Dashboard commits `319f7e2` and `eac0a92` include the new counter and its inline layout. The first check after the layout change still showed the old line breaks. A fresh authenticated Chrome session at 375 pixels verified the count inline with no overflow. Unauthenticated dashboard and status requests returned 401 during rollout. Live usage remained at 23 attempts and 22,420 credits, one effective slot, ceiling five and no daily limit. No new paid audio was requested. Live verification checked a preferred recording in each of 26 editions. Mobile WebKit emulation scheduled cached SN 22.59 at 324 ms in Pāḷi, 307 ms in English and 329 ms interleaved with no writes or gaps across the sampled transitions.

For rollback drain work and restore audio `b295005f-bdc9-4efa-ad49-cfdbbbf1781d` and admin `70740c86-1552-40f4-8d59-b99dec46a9ab`. The new SQLite table, index and cleanup trigger are additive and can stay in place. No recordings or reader preferences change.

### Starting from overlapping editions

Audio commit `4ffbdc4` lets a waiting listener hear a complete passage as soon as another live batch produces it. Each occurrence in the waiting batch maps its own offset and length to the server's passage fingerprint. The two editions can differ before or after that passage. Prefixes and resumed transfers stay with the original performance. Shared bytes live only in memory. If the scheduler restarts, the receipt can continue waiting for publication. A preview never moves a preferred recording pointer.

All 96 Worker tests passed. Miniflare held the source stream open and verified identical bytes for a matching group at another offset, with one provider submission. A different passage of equal length, an unknown receipt, a partial source and a resumed request could not retrieve those bytes. SQLite tests cover repeated passages, restart and expiry. Cloudflare routed 100% to `bcdd49f6-0297-40a0-8bef-5a64fada8638`. The scheduler reported shared groups enabled up to 4,500 characters, one effective slot, five maximum and no daily budget. The dashboard required authentication. A preferred recording from each of 26 editions passed delivery checks. Usage remained at 23 attempts and 22,420 reported credits.

Use `node tools/audio/check-wait.mjs --overlap` with the local migration snapshot and Playwright WebKit. This uses the deployed Flutter app with intercepted audio requests and an in-memory SQLite scheduler. It keeps the source running and withholds the next group until the reader raises its priority. The old reader waited until playback caught up, leaving a gap in the Web Audio schedule. The updated reader promotes an existing receipt at the start of the preceding line when scheduling the next one. Ordinary buffer checks stay at background priority. Playback still depends on the provider delivering the next passage in time.

For rollback, restore reader `69527f63-8ca1-40d9-8102-e21b252c1e69` and, after draining jobs, audio `faca83ad-a28c-49d0-a869-968b8cf38565`. The additive stream_parts table and cleanup trigger can remain.

Reader commit `eba4308` reached 100% on version `d60b975c-32c7-427e-8588-951d2aaae6ac`. Dart analysis and 214 reader tests passed with FFmpeg enabled. Test cleanup now awaits asynchronous cache writes. Local WebKit checks covered a lost poll and an extended wait. The deployed reader matched SHA-256 `b45bb514778c57c3b5abf974ed1f749fc93ca68ff550e621591809e2fdf7756d`. With intercepted audio the first four scheduled lines crossed the shared passage boundary within 1 ms of continuous playback. In a separate GET-only run against live cached SN 22.59, WebKit first scheduled Pāḷi at 349 ms, English at 314 ms and bilingual at 336 ms. The sampled transitions had no scheduled gaps. No paid submissions occurred. These measurements cover emulation and scheduling. Real listeners sharing a newly generated batch and physical iPhone playback remain unverified.

### Continuous listening under limited capacity

**Rollout decision.** Track completed listening sessions alongside cache reuse when evaluating expansion. In the 10,000-listener replay with a single slot and 20% scattered coverage, 74% of played minutes came from cache but only 69 listeners finished. A high ratio can reflect people leaving at the first gap. Complete titles make a substantial difference. With five slots and 20% initial coverage, 3,340 finished when whole titles were available and 1,428 finished when coverage was scattered. The favorable ten-title case depends on extreme repetition. Keep live capacity unchanged.

Reproduce with `node tools/audio/simulate-demand.mjs --sessions` at `c6623da`. Each scenario runs the production CapacityPool against local SQLite and has an empty queue at the start. Arrivals span one day. Sessions drain past midnight. Each listener attempts four sequential synthetic chapters. A chapter cycles through the three measured DHP workloads, including billed credits, duration, cold startup, first complete group and warm startup. A listener waits 15–105 seconds per interruption, with a fixed individual tolerance. The model assumes successful synthesis, 250 ms dispatch, immediate publication, continuous playback inside each chapter and no seeks or provider errors. It measures between-chapter interruptions. The timing model approximates polling using observed arrival times of playable audio. It cannot predict network tails, perceived quality or exact production traffic.

- **Cold** assigns a distinct uncached title to every listener. **Popular** starts cold with ten shared titles and 10% of daily listeners arriving simultaneously.
- **Whole** starts with one in five distinct titles fully cached. **Scattered** rotates the same 20% coverage by one title per chapter. **Late** uses Whole coverage and raises priority only at the boundary.
- Bilingual sessions request the next chapter with 25 seconds left and raise priority with 4.8 seconds left unless marked Late. **Mono** halves playback length and lead time, keeps the same synthesis work and waits for a complete group. **Early** models a favorable single-language case where each first group can supply an audible sentence at the measured Pāḷi start time once promoted. Neither timing is guaranteed for a specific text or language.

Peak counts overlapping sessions from first playback through completion or exit, including mid-session waits. Stalled counts unique starters with a gap or mid-session exit. Start p95 covers successful starts only. Gap p95 covers recovered gaps only. Both are in seconds. Reuse is the percentage of played time already cached at request, excluding in-flight sharing. Calls and credits are modeled totals. No real provider requests are made.

| Daily | Slots | Case | Peak | Started | Finished | Stalled | Start p95 | Gap p95 | Reuse % | Calls | Credits |
|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1000 | 1 | Cold | 6 | 361 | 178 | 358 | 81.27 | 78.57 | 0.0 | 1193 | 1898985 |
| 1000 | 1 | Whole | 13 | 542 | 370 | 335 | 74.25 | 74.16 | 45.0 | 1132 | 1797064 |
| 1000 | 1 | Late | 13 | 532 | 378 | 320 | 68.15 | 72.7 | 44.8 | 1126 | 1788395 |
| 1000 | 1 | Popular | 22 | 909 | 906 | 16 | 0.46 | 54.12 | 97.3 | 40 | 63469 |
| 1000 | 1 | Mono | 8 | 522 | 398 | 322 | 75.42 | 76.37 | 44.7 | 1109 | 1759620 |
| 1000 | 1 | Scattered | 10 | 502 | 211 | 489 | 68.95 | 80.92 | 27.9 | 1161 | 1841472 |
| 1000 | 1 | Early | 8 | 523 | 399 | 312 | 71.47 | 77.49 | 44.2 | 1121 | 1777784 |
| 1000 | 5 | Cold | 22 | 970 | 955 | 302 | 23.46 | 35.53 | 0.0 | 3882 | 6182520 |
| 1000 | 5 | Whole | 23 | 994 | 991 | 129 | 9.52 | 28.91 | 20.2 | 3175 | 5057869 |
| 1000 | 5 | Late | 23 | 994 | 991 | 129 | 9.52 | 28.91 | 20.2 | 3175 | 5057869 |
| 1000 | 5 | Popular | 76 | 967 | 967 | 0 | 8.82 | — | 93.0 | 40 | 63469 |
| 1000 | 5 | Mono | 15 | 993 | 982 | 793 | 10.14 | 10.53 | 20.3 | 3163 | 5039234 |
| 1000 | 5 | Scattered | 24 | 990 | 984 | 172 | 9.94 | 28.39 | 20.1 | 3167 | 5045763 |
| 1000 | 5 | Early | 15 | 993 | 985 | 317 | 10.14 | 25.95 | 20.2 | 3166 | 5044149 |
| 10000 | 1 | Cold | 6 | 380 | 126 | 380 | 97.68 | 94.47 | 0.0 | 1333 | 2124369 |
| 10000 | 1 | Whole | 47 | 2383 | 2131 | 383 | 80.55 | 94.47 | 89.3 | 1331 | 2120607 |
| 10000 | 1 | Late | 47 | 2394 | 2119 | 394 | 81.9 | 94.47 | 89.6 | 1325 | 2116141 |
| 10000 | 1 | Popular | 163 | 9104 | 8892 | 227 | 0.46 | 96.7 | 99.3 | 40 | 63469 |
| 10000 | 1 | Mono | 29 | 2398 | 2115 | 398 | 84.16 | 96.65 | 89.5 | 1334 | 2116622 |
| 10000 | 1 | Scattered | 24 | 2125 | 69 | 2125 | 38.15 | 92.34 | 74.2 | 1330 | 2114664 |
| 10000 | 1 | Early | 30 | 2384 | 2130 | 384 | 82.54 | 92.15 | 89.4 | 1329 | 2109013 |
| 10000 | 5 | Cold | 28 | 1516 | 1341 | 1516 | 97.31 | 72.33 | 0.0 | 6658 | 10598529 |
| 10000 | 5 | Whole | 64 | 3536 | 3340 | 1536 | 89.23 | 70.85 | 58.3 | 6638 | 10574502 |
| 10000 | 5 | Late | 66 | 3564 | 3344 | 1560 | 90.47 | 71.36 | 58.2 | 6648 | 10582840 |
| 10000 | 5 | Popular | 780 | 9662 | 9662 | 0 | 8.82 | — | 93.0 | 40 | 63469 |
| 10000 | 5 | Mono | 41 | 3537 | 3332 | 1537 | 89.7 | 76.32 | 58.6 | 6644 | 10566721 |
| 10000 | 5 | Scattered | 42 | 2842 | 1428 | 2842 | 91.2 | 79.51 | 33.0 | 6652 | 10594514 |
| 10000 | 5 | Early | 41 | 3528 | 3359 | 1528 | 90.56 | 73.63 | 58.2 | 6651 | 10569245 |

### Starting the next passage with a partial recording

When the preceding line is playing, the reader can request timed prefixes of the upcoming batch's first group on the existing receipt. The reader checks for at least 2.5 seconds of audible speech at normal speed before scheduling a partial opening. Muted lines do not count. Ordinary prefetch still waits for the full group. A prefix never transfers between performances.

In the five-slot, 1,000-listener single-language replay, the favorable Early assumption reduced the number of sessions encountering a stall from 793 to 317. At 10,000 listeners the corresponding change was only 1,537 to 1,528. Early delivery cannot solve long queue waits. In particular, the p95 for recovered gaps can rise when many short gaps disappear. Results depend on the sampled timing, arrival order and available complete sentences.

All 216 reader tests including MP4 export and 101 Worker tests passed. Dart analysis passed for the changed files. Reader `dfca481` reached 100% on Cloudflare version `1ccfdf25-0d37-473a-9479-bb937886d0f0`. The first WebKit run returned the previous build. Two fresh runs confirmed SHA-256 `f876cf7ebfbfb7750b850c50611daef9ae420216aefa15845f1967685c2d2938` with `EXPECT_READER_SHA256`. Run `node tools/audio/check-wait.mjs --imminent` and repeat with `--overlap`. Both intercepted audio scenarios scheduled the first four lines continuously. The imminent case withheld the complete second group until its first line was scheduled. A separate live GET-only check of SN 22.59 scheduled Pāḷi at 343 ms, English at 325 ms and interleaved at 421 ms without measured gaps in the sample. Usage stayed at 23 attempts and 22,420 credits. These are muted mobile WebKit checks, with physical iPhone verification still pending. Roll back the reader to `d60b975c-32c7-427e-8588-951d2aaae6ac` if needed. No server change or migration is required.

### Planning missing audio

In the [admin dashboard](https://tpr-narration-admin.polyanova.workers.dev/), choose **Check coverage** and then **Plan missing audio** under Library coverage. Sort by least text remaining, shortest opening gap or most recorded time immediately following the first gap. Select a stretch to review its preferred take. The list covers only editions with published manifests and shows checked editions as pages load. It never submits synthesis. Time is bilingual at normal speed.

For partial editions the authenticated Worker reads the corresponding hash-verified catalog and returns only two additional counts. They measure missing text in UTF-16 units before reuse, without separators between groups. They are useful for comparison, but don't forecast billed credits or account for other listeners generating the text. If the catalog is unavailable the counts show as unknown. Refresh coverage to retry.

Run `node tools/audio/verify-coverage.mjs --gaps` with local catalog shards to cross-check published gaps. Use `--reuse` instead to additionally check public reuse pages and verify the SHA-256 of every borrowed asset. Only GET requests are issued. Check for newer editions of the same text before prioritizing an older recording.

The December 16 snapshot covered 26 published editions, including 20 complete editions and 401 published groups out of 2,600. Of 2,199 unpublished groups in these editions, three could already be served through reuse. The time column excludes any audio that would need to be generated.

| Edition | First gap | Characters in gap | Recorded time immediately after | All missing characters | After reuse |
|---|---|---:|---:|---:|---:|
| S-i:1:1 | 1–2 | 542 | 1:12 | 1,495 | 542 |
| BI PJ 6 · Dutiyapārājikaṃ | 1 | 235 | 2:49 | 5,966 | 5,966 |
| Daily Chanting | 9–55 | 15,360 | 5:49 | 51,594 | 51,594 |
| Chanting for Meditators | 1–165 | 53,216 | 0:22 | 91,685 | 91,685 |
| A Chanting Guide (Dhammayut Order) | 4–11 | 2,528 | 0:27 | 272,613 | 272,613 |
| Safeguard Recitals | 1–11 | 3,637 | 0:27 | 313,237 | 313,237 |

Admin commit `6ee850c` passed type checking, 12 Vitest tests, 11 Playwright tests, production build and Wrangler dry run. Cloudflare routed 100% of admin traffic to `3fe72330-2a7b-4755-b759-c68354c4e224`. An authenticated Chrome session at 375 pixels verified all three sort orders with writes blocked and no page overflow. Unauthenticated dashboard, status and coverage checks returned 401. Usage held at 23 attempts and 22,420 reported credits. Roll back only the admin Worker to `97d6986e-22d7-4c44-b79b-f5f7aab4b55f` if needed. There is no data migration.

### Recovering interrupted downloads

Reader commit `fbaaed8` reached 100% on Cloudflare version `d0ca2043-8995-4d62-ae4c-e54192943bd2`. Each verified passage reused from another edition now gets a local recovery entry before the next download. A failed transfer leaves the previous complete download index intact. Recovery rechecks the digest and never requests a remote asset from a local recovery entry. Local storage quotas and eviction can still prevent recovery.

- Run `flutter test --no-pub tools/audio/check_download_test.dart` for the live read-only fixture. In S-i:1:1, interrupting group 7 left group 6 playable offline. Retrying fetched only missing assets. The regression failed before the fix. Dart analysis and all 217 reader tests passed with FFmpeg enabled.
- Run `node tools/audio/check-disconnect.mjs --borrowed` with `EXPECT_READER_SHA256=519913584ac35cdfc2042d4f94fd30e543af4b1e35e54a335d79d59b8523d235` for this release. Mobile WebKit matched the deployed build. The test interrupted a simulated shared download through the reader UI and reloaded with audio requests blocked. Three device utterances preceded two scheduled recorded lines. The reader shell still loaded online.
- Run `node tools/audio/check-buffer.mjs --live` for SN 22.59. The muted WebKit sample scheduled Pāḷi in 474 ms, English in 361 ms and both in 391 ms, with zero measured scheduling gaps or writes. Usage remained at 23 attempts and 22,420 reported credits. Physical iPhone playback still needs verification.

Roll back only the reader to `1ccfdf25-0d37-473a-9479-bb937886d0f0` if necessary. The older build ignores the additional local entries.

### Opening a saved link after a browser restart

Reader `2938c6f` is at 100% on Cloudflare version `7a5cbd61-f021-4aea-b148-ab7972472e39`. Same-origin root navigations with a query try the network first and fall back to the cached shell. Flutter receives the original reading parameters. The worker also precaches playback controls so they can appear for the first time offline. The first unversioned worker request during rollout returned a different digest. Subsequent checks of both the bare and versioned worker matched SHA-256 `3f69be8f6e580d4b0f7cab30d72ebfe2f3137ffac96e5ada1a634d3c6e2d1b7b`.

Run `node tools/audio/check-offline-start.mjs` after building the reader and staging the migration fixtures. Repeat with `--live` to use the deployed web shell. Both tests supply existing SN 22.59 audio from disk through intercepted GET requests and use the reader's Download action. They close Chromium, reopen the profile offline, navigate to a previously unvisited query for that discourse and tap Listen. The local test also stops the HTTP server. Before the change, the new query timed out and an exact revisit could lose the controls. Both fixed runs scheduled 1.80 and 6.04 second buffers without page errors. The optional Roboto font and online catalog refreshes were unavailable. Generation attempts held at 23.

This covers mobile Chromium emulation with muted output. It requires a prior online visit, downloaded audio and retained site data. It does not establish iPhone behavior. For rollback restore reader `d0ca2043-8995-4d62-ae4c-e54192943bd2` and reload online to update the worker.

### Downloaded playback on an unresponsive connection

After 500 ms waiting for published audio, Flutter also checks the explicit download for the exact edition and group. The first usable result wins. An absent or damaged download leaves the original request running. A local winner stays in place for the playing clip, then the next start can use a newly confirmed selection. Only the publication lookup participates in this race. The browser now also precaches the app manifest and clip export script after intermittent WebKit resource failures on offline restart.

Reader commit `c4b69c7` reached 100% on Cloudflare version `9d2a17c7-8583-4fe0-9e69-14e65543c0b9`. Deployed JavaScript and service worker SHA-256 digests matched the build. Dart analysis and 217 reader tests passed, including a delayed rollback that previously timed out. Roll back only the reader to `7a5cbd61-f021-4aea-b148-ab7972472e39` if needed.

Run `node tools/audio/check-offline-start.mjs --webkit --live --slow` to restart with service workers blocked and the catalog request held open, then omit `--slow` for a service-worker restart offline. The slow test requires evidence of an intercepted request. On the previous release it took 3,033 ms from tapping Listen to scheduling two SN 22.59 buffers. The new build took 577 ms locally and 580 ms deployed. Fully offline restart took 128 ms locally and 139 ms deployed from tapping Listen. Both modes scheduled 1.80 and 6.04 second buffers. These are individual muted mobile WebKit runs with existing recordings, excluding browser startup and document loading. Physical Safari still needs testing. Usage remained at 23 attempts and 22,420 reported credits.

### Avoiding admission after a server cache miss

When the catalog has no playable take and the compatibility cache responds 204, the reader checks verified local audio for the exact edition and group before requesting generation. A public hit still wins. The local recovery never replaces an active prefix and its decoded clip expires on the next playback start. Missing or damaged local audio remains eligible for generation.

Run `node tools/audio/check-offline-start.mjs --webkit --miss --live` for the deployed reader with intercepted audio endpoints. The test downloads SN 22.59, restarts WebKit and responds 404 to catalog reads and 204 to cache probes. Before the fix the reader tried to admit group 0. The test blocked that request. After the fix both groups 0 and 1 used cache-only probes with zero admissions. The two muted buffers were scheduled in 135 ms locally and 125 ms on the deployed page. This is browser emulation with simulated misses. Production usage held at 23 attempts and 22,420 reported credits.

Dart analysis and 218 Flutter reader tests passed, including a damaged digest, previous playback, borrowed audio, explicit download and subsequent online replacement. Reader commit `5ef2155` reached 100% on version `18845e02-5937-4635-9141-07fcaaee3d6b`. Live JavaScript matched SHA-256 `257f894514bdff72942b14f0e08c89b40895a1f74bfe284b560f1ab8d2c7cbba`. For rollback restore reader version `9d2a17c7-8583-4fe0-9e69-14e65543c0b9`.

### Shared arrivals during a burst

The scheduler can return an existing anonymous receipt when the job and requested intent have fresh demand within the last two seconds. It reads SQLite and rechecks the active state, offer or running deadline, and any waiting budget or pause. It skips global expiry, queue ranking for new offers and alarm maintenance on these joins. Higher urgency, stale demand or a new intent still takes the ordinary path. A running claim remains available through a generation pause.

Run `cd tools/audio && node --test --test-name-pattern='burst of identical arrivals|shared joins recheck' pool.test.mjs`. The local SQLite fixture sends 1,000 additional joins over one simulated second split between one waiting and one offered job. Against the prior pool, starts alone caused 2,000 SQLite changes. Mixing in prefetch every third arrival caused 1,666. Both read the alarm 1,000 times. The updated code produced zero additional changes or alarm reads for those joins. This excludes initial setup and subsequent promotion. The test verifies one queued offer, immediate displacement by a stall, a single claim and eventual receipt expiry. A second test covers restart, budget and lease boundaries. These measurements exclude HTTP, ordinary SQL reads and production latency.

All 103 Worker tests passed. Build and dry run passed. Commit `318d5b3` reached 100% on audio Worker `1ee5c2d4-dccb-45b9-9ad9-1ee7975b0c06`. Status showed one effective slot, ceiling five and unlimited daily budget. A live GET-only SN 22.59 mobile WebKit sample scheduled Pāḷi in 380 ms, English in 319 ms and both in 344 ms with no measured gaps. No production burst was issued. Roll back only audio to `bcdd49f6-0297-40a0-8bef-5a64fada8638` if needed. No schema change.

### Planning daily demand from recent recordings

In the [dashboard](https://tpr-narration-admin.polyanova.workers.dev/), open **Capacity → Estimate daily listening capacity**. Changing the assumed number of new batches per uncached listener only recomputes the table locally. The estimate uses completed `takes/` jobs among the latest 100 attempts, including retakes. It needs at least three valid samples and withholds credit amounts if any sample lacks a reported cost. It excludes private benchmark jobs, failures and cache hits.

The first live sample contained 12 completed recordings. With 20% of listeners fully cached and one distinct batch for everyone else, 1,000 daily listeners require an estimated 0.55 average slots and 1,038,400 credits. At 10,000 listeners this becomes 5.54 slots and 10,384,000 credits. Two batches each raise those figures to 1.11 and 11.07 slots respectively. The sample differs from the three-chapter replay. These estimates assume uniform arrivals over 24 hours. Popular material can reduce distinct work and bursts can cause waits even below the average capacity limit. The UTC character comparison uses a full day's configured limit, independent of the remaining provider balance.

Leave the pilot at one effective slot. At verification there were eight new-start admissions, p95 four seconds, no expired starts, no backlog and no opt-in playback sample in the current dashboard window. This is insufficient evidence for widening.

Dashboard commit `e5a7a7a` reached 100% on version `1c6f1321-b425-4d4f-9108-6ddb06be6b2b`. Type checking, 14 Vitest tests, 12 Playwright tests, build and dry run passed. The live unauthenticated page returned 401. Authenticated Chrome verified both batch scenarios without writes or page overflow at 375 px. For rollback restore only dashboard version `3fe72330-2a7b-4755-b759-c68354c4e224`.

### Which measurements affect admission

The scheduler uses up to 30 completed recordings started in the last 24 hours. It excludes private benchmark jobs before applying the sample limit. Those jobs still count for billing. Admission forecasts need three valid jobs with character counts and elapsed time. Generation speed and the adaptive ageing threshold need three samples with audio durations. With fewer samples, speed remains unknown and the scheduler uses its existing conservative ageing fallback.

The dashboard now lists the causes of queue pressure. With at least as many waiting jobs as slots, any of these triggers protective scheduling.

- The oldest queued job has waited over 15 seconds.
- Reported listening time minus reused listening time over five minutes reaches 80% of estimated synthesis capacity.
- More than 5% of at least 20 reported transitions stalled over five minutes.

Playback reports are opt-in. A quiet dashboard alone cannot establish low demand. The live status matched a separate ledger calculation across 12 recordings at 3.94× real time and 59.8 seconds mean elapsed time. Benchmark inclusion previously reduced the mean to 45.0 seconds. The pilot remains at one slot with a ceiling of five.

Audio `4098824` and admin `8ced506` reached 100% on versions `bcc27b13-cf45-4347-baf1-5a5299fdf904` and `60aa627b-4da7-4fb9-ac4f-b5a6948a1c09`. All 104 Worker, 14 Vitest and 13 Playwright tests passed, along with type checking, builds and dry runs. Authenticated Chrome verified the live sample count and no page overflow at 375 px. A muted mobile WebKit sample of SN 22.59 scheduled Pāḷi, English and both at 373, 297 and 396 ms with no measured gaps or writes. For rollback restore audio `1ee5c2d4-dccb-45b9-9ad9-1ee7975b0c06` and admin `1c6f1321-b425-4d4f-9108-6ddb06be6b2b`. Neither change requires a data migration.

### Native sentence playback

The iOS runner and macOS window now register the same 24 kHz PCM player. It retains the mixer between successive sentences and applies the same pitch-preserving rate adjustment. On iOS the spoken-audio session stops on interruption or output disconnect and releases after one idle second. A late channel failure from a cancelled sentence cannot stop its replacement. Video export still receives a WAV for each sentence. Other native targets and older shells without the PCM channel pass WAV bytes directly to the temporary file player, skipping the Base64 round trip.

The unsigned macOS debug target built with Xcode. The normal signed build lacked a local development profile. All 221 Flutter reader tests passed with FFmpeg enabled. The three new channel tests simulate Apple targets and verify rate, raw bytes, recording capture and replacement after interruption. The iOS app delegate, shared player and exporter compiled together to an arm64 object targeting iOS 15 with the iPhoneOS SDK and Flutter framework. The full iOS build stopped because Xcode lacked the iOS 26.2 destination component. No simulator runtime was available. No native release was distributed.

Before iOS release, verify rapid sentence transitions, pauses on calls and headset removal, resume, speed changes, silent mode, lock screen and exported audio on hardware. Test file playback on Android, Linux and Windows separately.

### Apple playback lookahead

At normal speed the Apple player can schedule a buffered George sentence while the current one plays. It accepts at most two buffers and reuses the second by identity. A seek to a different sentence cancels the queue. A generation counter discards late conversion results after stop. Lookahead only reads buffered or already requested audio. Recording and speed adjustments retain single-sentence playback. Older shells fall back to ordinary PCM when the queue method is unavailable.

All 226 Flutter reader tests passed with FFmpeg, including eight Apple channel tests. The unsigned macOS debug app built and the iOS bridge compiled to an arm64 object. Offline AVAudioEngine rendering matched 48,000 consecutive frames across two synthetic clips with no missing or repeated frames at the join. Cancellation also prevented queued conversions from restarting the engine. Offline rendering cannot verify hardware completion callbacks, Bluetooth latency or network stalls. No native build was distributed.

To reproduce on macOS with FLUTTER_ROOT set to the tested Flutter SDK, run from the repository root.

```sh
framework="$FLUTTER_ROOT/bin/cache/artifacts/engine/darwin-x64/FlutterMacOS.xcframework/macos-arm64_x86_64"
xcrun swiftc -F "$framework" -Xlinker -rpath -Xlinker "$framework" \
  macos/Runner/ReaderAudioStream.swift tools/audio/check-apple-queue.swift \
  -o /tmp/check-apple-queue && /tmp/check-apple-queue
```

### Replaying previously heard audio on an unreliable connection

A previous listen now qualifies for the same slow-network recovery as an explicit download. The catalog lookup and compatibility cache probe share one 500 ms head start. If either is still pending, the reader checks local audio for this exact edition and group, verifies the SHA-256 digest and decodes the timings. A local winner never advances to paid admission. A late remote result cannot interrupt playback. The next start checks the preferred take again. This fallback does not race synthesis, receipt polling or an active prefix.

Use `node tools/audio/check-offline-start.mjs --webkit --live --replay` to warm the ordinary playback cache without downloading, close WebKit and restart offline. Add one flag per run to simulate a stalled catalog (`--slow`), a missing catalog plus stalled compatibility check (`--slow-probe`) or both checks missing (`--miss`). These tests intercept narration requests and use the SN 22.59 migration fixture. They time the first two scheduled buffers from the Listen tap, excluding page load.

| Restart scenario | Deployed WebKit result |
| --- | ---: |
| Stalled compatibility check | 540 ms |
| Stalled catalog | 562 ms |
| Both checks missed | 145 ms |
| Offline through service worker | 129 ms |

The previous local build exceeded the 12 s timeout on the stalled compatibility check. The fix took 532 ms locally. Neither simulated cache miss nor stalled probe attempted admission. Offline WebKit reported failed fetches for a font and manifests, then played local audio. A separate muted `node tools/audio/check-buffer.mjs --live` run fetched real production assets. First scheduling took 290 ms Pāḷi, 331 ms English and 331 ms interleaved with no measured scheduling gaps or writes. These are individual emulated runs, not physical iPhone timing.

Dart analysis and all 228 reader tests passed with FFmpeg enabled. Commit `9d6c5bf` reached 100% of reader traffic at `01c19cfd-fe69-47ce-89e5-2d6f545abd81`. Both main.dart.js and flutter_service_worker.js matched the build byte for byte. Roll back the reader alone to `18845e02-5937-4635-9141-07fcaaee3d6b` if necessary. No provider, schema or audio service change accompanied this release.

### Browser-reported outages and queue recovery

The browser's current offline signal now suppresses content fetches, background index downloads, narration requests and optional listening reports. It leaves the saved offline preference untouched. Each queue iteration rechecks connectivity before opening or renewing demand. Requests already submitted may still finish. A 202 response received offline returns to verified local playback or device speech. If the browser already reports a disconnect when a transport error arrives, reconnecting allows a new lookup immediately. Other transport failures retain the 30-second cooldown. The web build also registers Flutter's SDK copy of Roboto and bundles its license, avoiding a Google font fetch at startup.

On the previous release, the WebKit offline restart check detected requests for the text manifest and narration catalog. With commits `490acf4` and `283f138`, `node tools/audio/check-offline-start.mjs --live --replay` with and without `--webkit` saw neither request and no external font requests. From tapping Listen, two SN 22.59 buffers were scheduled in 104 ms in WebKit and 199 ms in Chromium. Each test warmed ordinary playback with fixture audio before closing the browser and restarting offline. A separate `node tools/audio/check-buffer.mjs --live` used actual production GETs. First scheduling took 345 ms Pāḷi, 330 ms English and 344 ms interleaved, with no measured gaps or writes. These were single muted mobile browser emulations.

All 232 Flutter reader tests passed with FFmpeg. Four tests cover reconnection after a probe, admission, queue delay or transport error. Dart analysis passed for the changed files. Cloudflare routed 100% of reader traffic to `a9be3d99-d96b-4e7e-8c8b-ce4ba7b5fdf2`. The deployed JavaScript, service worker, font and license matched local files byte for byte. Restore reader `01c19cfd-fe69-47ce-89e5-2d6f545abd81` for rollback. This release did not change stored data or provider capacity.

### Protecting uncertain charges across editions

Previously an ambiguous provider failure held the exact job but released all its passage fingerprints. In two SQLite regressions, an overlapping edition received a second offer after either a simulated 524 or the 11-minute lease expiry. Both reproduced after restarting the scheduler.

The scheduler now retires unpaid offers and waiting requests that intersect a newly uncertain submission. It also checks older offers when the object starts. An affected receipt refreshes so listeners can use the normal cache path. New requests check the same persistent passage fingerprints before admission. When only neighbouring groups are held, the Worker narrows the request once to the contiguous unaffected text around the requested group and repeats cache, split and admission checks. For a held target it returns 503 without exposing fingerprint positions. A client may use saved audio or device speech.

Use the dashboard's billing reconciliation only with provider evidence. A confirmed unbilled outcome releases the fingerprints with the job. Confirming billing keeps them protected as with the original job. Check for a recoverable master. Time alone cannot establish whether a charge occurred. This safeguard requires matching fingerprints and does not infer overlap for legacy jobs without maps, private trials, differently segmented passages or a changed performance recipe. A split input conservatively protects its entire group.

All 108 Worker tests passed, along with build and deployment dry run. A Miniflare test submitted a source batch once, simulated a timeout, verified that the held group could not be purchased through a second edition, then observed only the unrelated text on the next mock provider call. Reproduce with `cd tools/audio && npm test`. The 10,000-job overlap fixture selected its five offers in 15 ms in this run. This measures one local scheduling pass.

Audio commit `0a87aef` reached 100% of traffic on `fdd76ac6-4756-4484-99ae-717f229575a0`. Authenticated production checks showed no queue or publication backlog. Usage stayed at 23 attempts and 22,420 reported credits. Live cached SN 22.59 scheduled in 312 ms Pāḷi, 337 ms English and 428 ms interleaved without writes or measured gaps in mobile WebKit emulation. Production failure injection was not used. For rollback, pause paid generation if unresolved charges exist and restore audio `bcc27b13-cf45-4347-baf1-5a5299fdf904`. That release only protects exact jobs. No schema migration is needed.

## Delayed publication and passage recovery

A paid recording could outlive the scheduler's 30-second completion window before its publication message was recovered. An overlapping edition could then buy the same text again. The scheduler now retains the fingerprints of complete groups while the release awaits acknowledgement. It retires overlapping unpaid offers and refreshes their waiting receipts. The Worker can still narrow a request to unaffected neighbouring groups. Readers can play existing recordings throughout. The hold grants no access to unpublished masters.

A matching acknowledgement clears the hold. If automatic publication retries run out, inspect the pending release in the dashboard and repair publication using the existing master. Avoid submitting another synthesis request. Partial split recordings cannot stand in for a complete group. This protection also requires indexed fingerprints. Ambiguous charges still require billing reconciliation.

The reader uses device speech for the affected group when admission identifies delayed publication or an uncertain charge. It checks George again at the following group. Generic service failures still suspend generation for the session while allowing cached playback.

All 110 Worker and 236 Flutter tests passed. The scheduler tests include restart, delayed delivery beyond 15 minutes, mismatched and repeated acknowledgements, and overlapping demand. With the release snapshot available, run `node tools/audio/check-disconnect.mjs --publishing` and repeat with `--uncertain`. Both local and deployed Flutter bundles scheduled three device utterances followed by recorded audio in mobile WebKit. These tests intercept all audio requests and simulate device completion. No production fault was injected.

Cloudflare routed 100% of audio traffic to `be3ad316-fe77-4495-a02e-50c738a73186` (commit `e38b6bc`) and reader traffic to `2d803461-c56d-4b5a-a18a-3fe4931ae067` (commit `67b7594`). The served JavaScript and service worker matched the local build byte for byte. For rollback restore reader `a9be3d99-d96b-4e7e-8c8b-ce4ba7b5fdf2` and audio `fdd76ac6-4756-4484-99ae-717f229575a0`. Pause new generation until pending publications are cleared if reverting the scheduler. No schema migration is required.

Live cached SN 22.59 scheduled its first audio in 403 ms for Pāḷi, 302 ms for English and 382 ms for interleaved playback. Mobile WebKit measured zero scheduling gaps and zero writes across these samples. The dashboard reported no publication backlog and usage stayed at 23 attempts and 22,420 reported credits.

## Resuming interrupted splits across editions

A provider size rejection can force one passage into smaller pieces. Another edition may place the same passage inside a larger chapter with a different input hash. Before this fix a Miniflare test recorded a 500-character piece, switched editions, and observed a fresh 1,009-character submission including the already recorded text.

At the first claim for a split piece the scheduler now records its passage fingerprint in the additive SQLite table `split_groups`. This creates a persistent batch boundary, independent of the short completion window or publication acknowledgements. Intersecting unpaid work refreshes while unrelated listeners keep their places. A new request for the passage resolves the existing cuts and submits only a missing piece. Requests next to it can proceed independently. Uncertain billing still takes precedence. The table stores no listener identifiers or raw text.

This is prospective and requires matching fingerprints, original split markers and retained masters for partial recovery. Completed public assets continue to bypass admission. There is no scan of pre-deployment partial work. A boundary can persist even when the first claim failed, so re-planning may produce a smaller batch.

Run `cd tools/audio && npm test`. All 112 tests passed. The mock provider saw the rejected 1,002-character input followed by exactly the two different 500-character pieces across editions. The second edition assembled 96,000 bytes of PCM. SQLite tests verified survival across restart, repeated positions and preservation of an unrelated waiter. Build and deployment dry run passed. No live provider rejection was induced.

Audio commit `19d7151` reached 100% of Cloudflare traffic on `97d3e056-88dd-43a7-b010-7ada7a4b252c`. To revert restore `be3ad316-fe77-4495-a02e-50c738a73186` and leave the extra table in place. Pause new generation if overlapping partial jobs are active during rollback.

After deployment mobile WebKit emulation scheduled cached SN 22.59 in 305 ms Pāḷi, 325 ms English and 343 ms interleaved with zero measured scheduling gaps or writes. Authenticated dashboard checks showed no publication backlog and unchanged usage of 23 attempts and 22,420 reported credits.

## Mobile selection during playback

Run `node tools/audio/check-selection.mjs` and then `node tools/audio/check-selection.mjs --offline-seek` from the repository root with the release snapshot and admin Playwright dependencies. Supply `WEBKIT_PATH` for a custom WebKit executable. The check loads live SN 22.59 in a fresh mobile WebKit context, blocks writes and mutes output. It simulates the hold with pointer events and uses a trusted touchscreen tap on the HTML button. The offline variant disconnects after the first selection loads, before the second hold.

Both runs on reader `2d803461-c56d-4b5a-a18a-3fe4931ae067` closed the menu twice. Selecting “Blessed” started at 12.87 s in the approved recording. Selecting “kho” during playback interrupted that buffer and cancelled its queued successor. The new playback began at 18.15 s. The test finds a unique sequence of 256 samples from each scheduled buffer in the original PCM and checks the two word offsets against published timing data, allowing the intended 50 ms lead-in. Each following sentence joined at the next sample without a scheduling gap. No writes occurred.

The test targets the initial 369 × 654 layout and the pinned recording. Review the coordinates if the layout changes. This covers browser event dispatch and scheduling. A physical iPhone is still needed to verify the actual long-press gesture, audible output, interruptions and lock-screen behavior.

In a paired run the first click scheduled audio after 324 ms and 328 ms respectively. The second click scheduled the replacement after 3 ms online and 15 ms offline. These are individual measurements with the group already loaded for the second click.

## Billing review beyond the recent ledger

An HTTP rejection accompanied by a positive character cost is contradictory evidence. The scheduler now retains the reservation, records the reported cost and requires a billing decision. It still respects the provider cooldown. A 429 with a positive cost cannot schedule an automatic retry. A 413 with a positive cost cannot create a split marker. This is defensive handling verified with mock responses. No such production incident was observed. Credit exhaustion still depends on the provider response. TPR does not assume subscription headroom or require new API permissions.

In the authenticated dashboard follow **Review provider charges**. Match the provider request ID, timestamp, character count and reported credits with the provider's records. Leave the case open if the evidence is inconclusive. **Confirm billed** closes the review and keeps the job on hold. Look for a recoverable master before considering a replacement. **Confirm unbilled** releases the hold and permits another paid request. The displayed cost remains the original provider report. This decision cannot reverse a charge.

The queue shows the oldest 50 open decisions first and advances after each decision. It survives more than 100 newer attempts without displacing the recent sample used for capacity estimates. The job count on hold includes confirmed billed jobs. The billing review count excludes them. An older scheduler without the separate queue falls back to recent cases only.

Worker tests passed 115 cases including simulated charged 401, 413 and 429 responses, overlapping editions and a restart after 125 newer attempts. Type checking, 14 Vitest tests and 14 Playwright tests passed. The decision flow used a local fixture. Production checks made no billing decisions. Authenticated status returned zero open reviews, no pending publication, one effective slot, ceiling five, no daily budget and unchanged usage at 23 attempts and 22,420 reported credits. Anonymous access returned 401. Mobile WebKit scheduled live cached SN 22.59 after 393 ms Pāḷi, 347 ms English and 339 ms interleaved with zero writes and no measured scheduling gaps.

Cloudflare routed 100% to audio `23b858db-40c6-4913-9405-18c6b5973198` (commit `fc86526`) and dashboard `85b5cef8-8afb-4f27-8db7-8c4fda429e77` (commit `e89cca3`). To revert restore dashboard `60aa627b-4da7-4fb9-ac4f-b5a6948a1c09` and audio `97d3e056-88dd-43a7-b010-7ada7a4b252c`. Pause paid work if contradictory responses are occurring. No database migration is required.

## Private codec comparison and timing audit

Open `build/narration/quality/codecs.html` locally. Choose SN 1.1, SN 22.59 or Daily Chanting and a compressed format. Listen to A, B and X, then choose which version matches X. Switch at the same position in an eight-second loop. Use the slider to change the excerpt, or center it on the join. The page reassigns A and B randomly each round and scores eight decisions. No answers or audio leave the page. Keep the generated file private. Changing formats or recordings clears the score.

Rebuild from the three cached baseline openings with `node tools/audio/codec-study.mjs` from the repository root. It checks each source group against its recorded PCM digest. Then run `node tools/audio/check-study.mjs` with Chrome and the admin Playwright dependencies installed. Set WEBKIT_PATH for a custom executable. The test drives the standalone page with network access blocked and audio muted. It verifies that known positive and negative sample offsets and a gain change are recovered. It supplies seven correct answers and one deliberate miss to verify scoring. This is separate from human listening.

Each decoder outputs mono samples at 24 kHz. For each third of the recording, find a high-energy 40 ms window and maximize normalized waveform correlation within 100 ms. The comparison corrects the median offset, trims to common length, matches RMS levels and applies the same switching fade on every choice. The table covers 18 combinations of the three openings, three nominal 64 kbps formats and Chrome Pixel 5 and WebKit iPhone 13 profiles on a Mac.

| Format | Size relative to WAV | Speech offset in Chrome / WebKit | Extra decoded duration | Aligned signal to error ratio |
| --- | ---: | ---: | ---: | ---: |
| Ogg Opus | 17.8–18.4% | 0 / 0 ms | 0 ms | 22.9–23.2 dB |
| MP3 | 16.7% | 0 / 24 ms | 0–64 ms | 24.3–24.5 dB |
| AAC in M4A | 18.0–18.2% | 0 / 0 ms | 0–26.7 ms | 22.2–23.5 dB |

All nine WebKit MP3 windows had the same 576-sample delay. Scheduling independent files by untrimmed decoded duration can accumulate padding. Opus retained both duration and alignment here, saving about 82% of WAV bytes before packaging. The signal to error ratio compares reference energy with squared sample error after alignment and level matching. It cannot establish listener preference or audibility. Keep PCM masters and current delivery until listening and physical device checks support a change. These measurements cover contiguous two-group files. Independently encoded segments need their own join test.

### Independently encoded Opus groups

Choose **Opus · split** for the unmodified decoder output. FFmpeg with libopus encodes the two source groups independently at 64 kbps. The browser decodes each file separately and joins the decoded samples directly. Six additional comparisons passed across the same three openings and two browser profiles. All 36 timing anchors aligned to the original sample and all six pairs preserved both group lengths. Combined size was 17.8–18.4% of WAV.

The SN 1.1 join at 22.12 s deserves listening review. The absolute change between adjacent samples increased from 0.0210 full scale in PCM to 0.0400 in Chrome and 0.0412 in WebKit. The other two joins stayed below 0.0002. A sample discontinuity alone cannot establish whether a click is audible. Start with SN 1.1 and **Center on join**. Keep the original available for direct comparison.

### Preserving passage edges

The local comparison now starts with **Opus · PCM edges**. Each independent Opus group carries an extra 964 bytes comprising a little-endian sample count and the original first and last 240 signed 16-bit samples. At each end preserve 5 ms of PCM and blend into the decoder output over the next 5 ms with a raised cosine. This preserves the original boundary even after a seek to an independently downloaded group. The SN 1.1 opening now measures 0.0210266 full scale at the join in both engines, matching PCM. Any discontinuity already in the original remains.

Run these from the repository root with FFmpeg, libopus, the ignored migration snapshot, the baseline files and the two Playwright browsers available.

```sh
node tools/audio/codec-study.mjs
node tools/audio/check-study.mjs
node tools/audio/audit-opus.mjs
```

All 30 browser comparisons passed, including a synthetic check for the two mirrored fades, unchanged interior samples and rejection of invalid lengths. The broader test traversed every unique preferred and alternate group in the migration snapshot. It verified the SHA-256 of each manifest and group, encoded the source PCM once, and decoded the result in both browser engines. The local output is `build/narration/quality/opus-audit.json`.

| Measurement | Result |
| --- | ---: |
| Unique groups | 292 |
| Original audio | 6,949.6 seconds |
| PCM bytes | 333,580,800 |
| Opus bytes including both edges and sample count | 60,260,129 |
| Audio byte savings | 81.94% |
| Exact lengths across both browsers | 584 of 584 |
| Maximum absolute sample error in outer 5 ms before / after restoration | 0.07959 / 0 |
| Speech windows with a measured timing shift | 0 of 1,752 |
| Lowest normalized correlation in those windows | 0.99626 |

The byte comparison excludes shared timing maps, transport headers and HTML base64 overhead. Window correlation measures timing at selected high-energy points. It cannot prove pronunciation, subjective quality or the absence of other artifacts. This is a local delivery experiment only. Retain PCM as the master and production format pending listening and physical device checks.

## Retaining playback across catalog gaps

A published group used to rely on the latest local manifest as its only index. A newer manifest with an empty row could orphan the existing audio. A regression test reproduced a second admission attempt after the compatibility cache also missed.

Reader `313048c` keeps a local edition and group pointer when the verified asset is already stored or its cache write succeeds. The pointer contains the asset digest and uses the same on-device fallback as playback before publication. An unsuccessful write leaves the previous pointer intact. A local pointer cannot initiate a network fetch. Reuse requires another digest check. An available new public selection takes precedence during the normal lookup. Existing explicit downloads retain their own index.

This is prospective. Playing a cached asset again can establish the pointer, but the reader does not scan storage to reconstruct links already lost. Clearing site data, eviction and unavailable device storage can still prevent recovery.

Dart analysis passed for both changed files. The reader suite passed 236 tests and the opt-in FFmpeg export test passed separately. Run `node tools/audio/check-disconnect.mjs --catalog-gap` with the migration snapshot and mobile WebKit. The test plays an approved group, reloads, serves a partial replacement manifest, returns an empty compatibility cache response and checks that recorded speech starts without a fresh asset transfer or paid admission. All audio requests are intercepted.

Cloudflare served reader `2289c9b3-609a-4097-bae3-5bbd44ddb7ac` at 100%. The JavaScript and service worker matched the local build. Both local and deployed bundles passed the simulated catalog gap. With actual cached SN 22.59 audio, mobile WebKit scheduled Pāḷi in 424 ms, English in 335 ms and interleaved speech in 316 ms without writes or measured scheduling gaps. Offline selection rescheduled in 46 ms. Usage remained 23 attempts and 22,420 reported credits. Roll back to reader `2d803461-c56d-4b5a-a18a-3fe4931ae067` if needed. No storage migration is required.
