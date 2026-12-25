# TPR shared narration

For published recordings the reader uses immutable V2 GETs. See the [release and recovery guide](../../docs/narration-v2.md). For other groups the Flutter reader sends an empty POST to `/v1/{catalog sha256}/{group index}?check=1`.
A hit returns audio directly. On a miss the Worker returns 204 without
synthesizing. Before paid admission the reader checks verified local copies for
the same edition and group. Explicit downloads and previous playback can
survive a gap in a later catalog. If those checks also miss and generation is
enabled, the reader can post without the cache-only flag to request work or
join an existing job (202).
Only documents installed by the publisher in the private R2 bucket can trigger
synthesis. Anyone with a catalog ID can play that document and spend ElevenLabs credits. There is no listener credential or arbitrary text input.

## Run without spending credits

From the repository root, with English release packs in `build/content`, run

```sh
flutter test --no-pub tools/audio/catalog_test.dart --dart-define='DOCUMENTS=SN 22.59'
cd tools/audio
npm ci
npm test
npm run build
wrangler deploy --config dist/tpr_audio/wrangler.json --dry-run
```

The exporter accepts comma-separated references or book:paragraph:line addresses.
It prints the SHA-256 for each generated file. Export only documents you intend
to enable. The reader and exporter must use the same corpus and text cleanup.

For a saved single-take performance, run
`node replay.mjs catalog/HASH /path/to/take --serve` with Node 24 and ffmpeg.
The second argument is the common path before the .mp3 and .json extensions.
The script checks the alignment against the exact text, verifies byte-for-byte
reconstruction across every group, then serves a local, cache-only Worker on
http://127.0.0.1:8797. Omit `--serve` for a one-off verification. Use `--publish` only for approved recordings. It uploads the verified blocks, timing index and catalog to production.

## Full catalog

From the repository root, export the same release as the reader and publish
the compressed plans and their D1 range index. This enables on-demand
synthesis without generating any audio during publication.

```sh
flutter test --no-pub --dart-define=FULL=true tools/audio/catalog_test.dart &&
python3 tools/audio/pack.py --shards 1 --publish
```

For parallel export, supply `--dart-define=SHARDS=8` and run each
`--dart-define=SHARD=0` through `7`. After all eight succeed, pack with
`--shards 8`. The single-document upload below is optional.

## Release

The Worker uses D1 database `tpr-audio`, queue `tpr-narration` and private
R2 bucket `tpr-audio`. The D1 ID in cloudflare.config.ts belongs to the TPR
account. For a new database apply all SQL files in migrations in numerical order once. The build
generates the deployment configuration from cloudflare.config.ts.

After enabling R2, from tools/audio, use the project account and the catalog
hash printed by the exporter. Create the bucket only on the first release.

```sh
wrangler r2 bucket create tpr-audio
wrangler r2 object put "tpr-audio/catalog/$HASH" --file "catalog/$HASH" --remote
npm run build
wrangler deploy --config dist/tpr_audio/wrangler.json
```

The Worker can serve stored takes without a provider secret. To enable paid
synthesis, use `wrangler secret put ELEVENLABS_API_KEY --name tpr-audio` with
a dedicated service credential. TPR defaults to no daily character cap. Public
requests can consume all available credits and trigger any overage billing
enabled on the provider account. R2 storage and request costs are separate.

Both app entry points default to https://tpr-audio.polyanova.workers.dev. To override, set `TPR_AUDIO_URL` to the Worker origin without a trailing slash in the
environment for `python3 tools/reader_cloud/build_web.py`, or pass
`--dart-define=TPR_AUDIO_URL=https://your-worker-host` to Flutter on other
platforms. An explicitly empty Dart define retains the earlier voice menu.

## Playback and recovery

- A miss joins a shared job for the requested batch. Short texts use one performance. Longer inputs grow progressively toward 4,500 units. No automatic full-volume chain runs.
- The account Durable Object controls concurrency, optional budget and expiring offers. Reconcile uncertain charges before retrying. Keep the migration and binding through deployments.
- A timeout or expired paid lease holds every known passage fingerprint in that input across editions. A listener requesting a different passage can still receive a narrower batch. A confirmed unbilled decision releases the hold. Confirming billing preserves it. Verify provider evidence and look for a recoverable master before taking action. Do not change an edition or voice recipe to retry an uncertain purchase.
- Playback uses time-based buffering and offers device fallback. Export fails explicitly if the requested voice cannot be delivered.
- The Worker publishes the timing manifest only after storing all PCM blocks.
  There is no automatic eviction of obsolete takes, previews or orphan blocks.
  Monitor R2 usage and D1 attempts as the catalog grows.

## Progressive narration releases

The version in a URL describes the API. The generation version identifies a
performance. In `versions.mjs`, v1 is Roman Pāḷi and v2 is Kannada Pāḷi.
Keep existing recipes immutable and register new ones under fresh IDs.
Processing and delivery revisions are independent of the generation recipe.

The R2 object `v2/current` carries the active version, previous version, pilot,
pause state and versioned manifest maps. A pre-release index defaults to v2
active with v1 fallback and upgrades enabled. **Deploying this Worker can
start paid upgrades when readers listen.** There is no catalog sweep.
For a staged rollout, pause upgrades in the updated admin before deploying
the Worker. Verify the version and pause state after deployment.

1. Review the storage report and recorded editions in the dashboard. The
   report is read-only. Retirement removes a fallback from resolution and
   leaves stored objects intact.
2. To trial a new recipe, leave the existing recipe active and pilot the
   candidate for up to 20 catalog edition hashes. Resume upgrades when ready.
   A pilot overrides the target for those editions. Other editions continue
   to follow the active version.
3. Monitor pending jobs, failures, provider credits and listener waits.
   Activate the candidate for general use or end the pilot. Pause stops
   background upgrades while ordinary uncached playback remains eligible.
4. Roll back to restore the previous target. Submitted work can still cost
   credits and finish in its own version. Existing sessions keep their
   selected takes. Retire an incompatible fallback separately.

The reader selects the target take for each group, fills gaps from compatible
versions and signals legacy playback via `POST /v2/listened/{edition}/{group}`.
An edition hash changes when the source changes. Across editions only
unchanged matching groups can be reused. Opening the library, checking
availability and downloading recordings do not request upgrades.

Background work shares the five-call limit and uses at most one slot after
interactive demand. Short single-chapter works up to 4,500 characters are
planned together. Longer works advance up to 12 groups from the requested
position within a section. No job preempts a call already in flight.

For offline verification run `node --test rollout.test.mjs pool.test.mjs`
and `node simulate-upgrade.mjs` from this directory. The integration test
intercepts provider requests in Miniflare. The simulation disables fetch
and models five slots, 10,000 arrivals, 20% reuse and 60 seconds of listener
patience. Its separate legacy scenario tests resolution and counts distinct
upgrade keys. Simulated calls and credits are estimates only.

## Adaptive generation

The production audio Worker sets `ADAPTIVE=1`. Apply the same setting on
the CapacityPool binding's Worker. With live recording enabled, playback
advances a 60, 120, 180, then 300 second lookahead at 0, 30, 120 and
600 seconds heard. No document length exception applies. Windows use
group boundaries and estimated times for missing recordings. The reader
posts group offsets to `/v2/window/{edition}` on progress, at each group
change or tier change and every 15 seconds while playing. Normal stops
withdraw the window, lost sessions expire after 60 seconds. Short-lived
session keys never enter the dashboard. The local playback buffer can
still request an imminent group independently.

Each version and edition shares its listeners' outstanding ranges.
The scheduler takes the earliest missing group, batches only contiguous
demand and rotates documents. Stressed queues trim the horizon to 60s.
Existing paid attempts finish. Old automatic completion requests become
idle and older readers retain foreground playback. An internal bookRequest
with full=true can still authorize persistent completion. The public
player cannot request it. Publication, version fallback, Opus verification
and recording retention are independent of the window.

The dashboard's 30-day match counts refer to successful batches with a
confirmed playback of at least one group in the same edition and version.
Streaming before settlement, reused clips and offline plays can be missed.
Unmatched credits are an upper estimate of unused audio.

To pause speculation use Pause background. To restore automatic completion,
remove ADAPTIVE and redeploy the Worker. Idle documents wait for renewed
playback. No published objects need to be rebuilt.

## Whole-document completion (compatibility mode)

The passage upgrade behavior above remains the compatibility default until
the first completion mode is configured. Changing a generation recipe and
enabling document completion are independent operations.

Use **Recording versions → Whole documents** in the protected dashboard.

1. Deploy the audio Worker, dashboard and web client. With no explicit mode,
   the old bounded upgrades still work. Keep existing SQLite tables and the
   CapacityPool export. Do not recreate the object or the queue.
2. Select **Observe** to count distinct requests and estimate unrecorded
   characters without starting background completion. Ordinary foreground
   synthesis remains enabled. Observation does not backfill a library.
3. Enter catalog IDs into the edition field and use **Pilot documents**.
   This starts paid work on the next playback of a selected document. Other
   documents stay in observation. An existing partial recording is eligible.
4. Check foreground wait times, billing, stalled jobs and the document
   report. **Enable for all** applies to future requests. Existing observed
   rows only become jobs on renewed demand. Existing legacy queue tickets
   are converted as they come due, with the same account and billing guards.
5. **Pause background** prevents new completion and upgrade submissions.
   **Pause upgrades** only suspends version replacements. Claimed requests
   may still finish. Retry blocked documents after correcting the underlying
   problem. Retry never clears billing holds. A version rollback restores
   the previous target independently of the completion switch.

An explicit online Play sends POST /v2/completion/{edition}/{group}.
GET /v2/completion/{edition} reads status without scheduling. The response
for ready documents names an immutable Opus variant with ordered packet
hashes, sample counts and timing hashes. The byte count covers packets
and timing files, excluding the manifest. Offline saving is deferred.

The queue limits new document requests to 30 distinct jobs per rotating
network key per minute. Repeat requests for the same job join it. The
account limit remains five. A background batch can start when at most two
other slots are occupied, leaving two available for foreground arrivals.
Existing budget, quota and billing holds still apply. The service cannot
promise a completion time if all capacity is needed for playback.

Local verification from tools/audio uses no provider credentials.

- Run `node --test *.test.mjs` for the Worker, local SQLite and mock provider.
- Run `node simulate-upgrade.mjs` to compare foreground-only scheduling
  with a day of continuous demand and one extra unfinished batch per title.
- Run `node simulate-documents.mjs` with the local catalog and timing maps
  to check cursor coverage across real reader document boundaries.
- Run `python3 completion-inventory.py --pointer PATH --assets DIRECTORY --credits-per-character RATE`
  with a downloaded index, immutable manifest directory and explicit rate.
  These are source-character estimates before conversion and cross-edition
  reuse. Complete coverage in this report means all masters exist. The
  Worker performs separate file and timing checks before marking ready.
