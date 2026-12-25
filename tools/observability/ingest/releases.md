# Reader deployment annotations

Use one deployment history per environment. After verifying the deployed reader build, export its existing `READER_DEPLOYMENTS` value in the release shell. Only initialize it to `[]` for a new environment. From the repository root, run the command below with the actual deployed HTML path, publication time in UTC including milliseconds and action.

```sh
node tools/observability/contracts/record-release.mjs build/observability-pilot/index.html 2026-12-22T18:00:00.000Z publish
```

Review the resulting JSON array and set it as `READER_DEPLOYMENTS` on both the private ingestion Worker and admin in the same environment. Keep the confirmed manifest with the deployment record. A rollback appends a new entry using the restored build's HTML and `rollback`. Keep entries ordered and retain active builds and all entries needed for historical reporting. The helper fails above 256 entries so a maintainer can review compaction.

The admin reads the history independently of event delivery. Set `RELEASE_EVENTS=1` only in an approved stage with `COLLECT=1`, private state and weekly streams. Each scheduled run sends at most 20 outstanding reader release points from the last seven days. The event release is the published or restored build. Delivery stops at a projected 400 cents. Receipt checkpoints use a single bounded key under the existing seven-day ingest policy. Lost responses can produce duplicate raw events with identical IDs. Queries deduplicate those events. There is no release submission endpoint.

Run `node --test tools/observability/ingest/releases.test.mjs` to exercise publication, rollback, forged input rejection and retry handling offline.
