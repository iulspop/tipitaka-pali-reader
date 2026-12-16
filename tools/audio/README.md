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
