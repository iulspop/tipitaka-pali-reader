# TPR shared narration

The Flutter reader sends an empty POST to `/v1/{catalog sha256}/{group index}`.
Only documents installed by the publisher in the private R2 bucket can trigger
synthesis. Anyone with a catalog ID can play that document and trigger spending
within the shared limit. There is no listener credential or arbitrary text input.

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
a dedicated, capped service credential. Review DAILY_CHARS before activation.
The pilot setting is 25,000 input characters per UTC day across all previews,
complete takes and retries. This is a character allowance, not a dollar cap.
Set it to zero to pause synthesis. R2 storage and request costs are separate.

Both app entry points default to https://tpr-audio.polyanova.workers.dev. To override, set `TPR_AUDIO_URL` to the Worker origin without a trailing slash in the
environment for `python3 tools/reader_cloud/build_web.py`, or pass
`--dart-define=TPR_AUDIO_URL=https://your-worker-host` to Flutter on other
platforms. An explicitly empty Dart define retains the earlier voice menu.

## Playback and recovery

- A cold request generates a short bilingual group and waits for its timestamps.
  The reader prefetches one group and keeps up to three in memory. A warm
  request uses the full take when available. Previously buffered groups finish
  before the switch. One-language playback uses the same recording.
- Queue jobs start with the requested part of a book, then wrap around. Each
  take fits 9,500 UTF-16 units unless a single group requires up to 10,000.
  A changed text, model, voice, settings, or recipe revision gets a fresh key.
- In-flight reservations suppress duplicates for up to 15 minutes. A reported failure releases the lock and records a sanitized code in attempts.failure. Failed calls
  still count against the daily allowance. The queue processes one take at
  a time. After budget exhaustion, request an uncached group again on a
  later day. Ordinary playback falls back to device speech. Recording reports
  errors so a failed request cannot silently change the voice in an MP4.
- The Worker publishes the timing manifest only after storing all PCM blocks.
  There is no automatic eviction of obsolete takes, previews or orphan blocks.
  Monitor R2 usage and D1 attempts as the catalog grows.
