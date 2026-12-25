import { generateKeyPairSync, sign } from "node:crypto";
import { prepareDetachedWeek } from "./prepare-week.mjs";
import { initializeSweep, retire, replacementRule } from "./retired.mjs";
import { detachQueuedWeek } from "./detach.mjs";
import { apps } from "../rollout/versions.mjs";
import { readDelivery } from "../ingest/delivery.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { columns } from "../contracts/events.mjs";
import { removeWriters } from "./remove-writers.mjs";
import {
  independentReviewer,
  inspectCatalog,
  writerState,
} from "./catalog.mjs";
const table = "events_20261221",
  bucket = "tpr-telemetry-production-20261221",
  account = "a".repeat(32),
  catalog = crypto.randomUUID(),
  namespaceId = crypto.randomUUID(),
  tableId = crypto.randomUUID();
const location =
  "s3://" + bucket + "/__r2_data_catalog/" + namespaceId + "/" + tableId;
const revision = location + "/metadata/001.gz.metadata.json";
const target = {
  stage: "production",
  account,
  table,
  bucket,
  catalog,
  namespaceId,
  tableId,
  revision,
  credentialId: "d".repeat(32),
  stream: "s".repeat(32),
  pipeline: "p".repeat(32),
  sink: "o".repeat(32),
};
function fixture() {
  const identifier = { namespace: ["tpr"], name: table };
  const detail = {
    identifier,
    table_uuid: tableId,
    location,
    metadata_location: revision,
  };
  const fields = Object.entries({ __ingest_ts: "timestamp", ...columns }).map(
    ([name, type], i) => ({
      name,
      id: i + 1,
      type: type === "int64" ? "long" : type,
      required: !i,
    }),
  );
  const summary = {
    "total-records": "52",
    "total-data-files": "8",
    "total-delete-files": "0",
  };
  const metadata = {
    location,
    "table-uuid": tableId,
    "current-schema-id": 0,
    schemas: [{ "schema-id": 0, fields }],
    "current-snapshot-id": 11,
    snapshots: [{ "snapshot-id": 11, summary }],
  };
  return [
    { namespaces: [["tpr"]], namespace_uuids: [namespaceId] },
    { namespaces: [] },
    { identifiers: [identifier], table_uuids: [tableId], details: [detail] },
    { ...detail, metadata, returned_snapshots: 1, total_snapshots: 142 },
  ];
}
test("catalog distinguishes exact metadata revision from truncated snapshot history", () => {
  const replies = fixture();
  const result = inspectCatalog(target, (...args) => {
    assert.equal(args.at(-1), bucket);
    return replies.shift();
  });
  assert.equal(result.rows, 52);
  assert.equal(result.dataFiles, 8);
  assert.equal(result.historyTruncated, true);
  assert.equal(result.revision, revision);
});
test("reject extra tables, incomplete listing, revision races, schema drift and missing snapshot identifiers", () => {
  for (const change of [
    ([root]) => (root.next_page_token = "more"),
    ([, children]) => children.namespaces.push(["other"]),
    ([, , tables]) => tables.identifiers.push({ name: "other" }),
    ([, , , t]) => (t.metadata_location += "2"),
    ([, , list, t]) =>
      (list.details[0].metadata_location = t.metadata_location =
        location + "/metadata/002.metadata.json"),
    ([, , , t]) => (t.metadata.schemas[0].fields[0].required = false),
    ([, , , t]) => (t.metadata.schemas[0].fields[2].name = "private"),
    ([, , , t]) =>
      (t.metadata.snapshots[0].summary["total-delete-files"] = "1"),
    ([, , , t]) => {
      delete t.metadata["current-snapshot-id"];
      delete t.metadata.snapshots[0]["snapshot-id"];
    },
    ([, , , t]) => (t.returned_snapshots = 2),
  ]) {
    const replies = fixture();
    change(replies);
    assert.throws(() => inspectCatalog(target, () => replies.shift()));
  }
});
test("writer fence rejects partial, renamed and conflicting inventories", () => {
  const resources = {
    account,
    buckets: [{ name: bucket }],
    catalogs: [{ bucket, id: catalog, status: "active" }],
    sinks: [],
    pipelines: [],
    streams: [],
  };
  assert.equal(writerState(resources, target), "sealed");
  resources.catalogs = [];
  assert.equal(writerState(resources, target), "detached");
  for (const diff of [
    { account: "other" },
    { catalogs: [{ bucket, id: "other" }] },
    { streams: [{ name: "renamed", id: target.stream }] },
    { streams: Array(2).fill({ id: "other", name: "other" }) },
    { sinks: [{ id: "other", config: { bucket }, name: "x" }] },
    {
      pipelines: [
        {
          id: "other",
          name: "x",
          sql: "SELECT * FROM TPR_PROD_EVENTS_20261221",
        },
      ],
    },
    { pipelines: [{ id: "other", name: "x" }] },
  ])
    assert.throws(() => writerState({ ...resources, ...diff }, target));
});

import { definition } from "../rollout/provision.mjs";
import { sealedInspector, recordDrain, auditDeliveries } from "./sealed.mjs";
import { reviewHandoff, planHandoff } from "./handoff.mjs";
test("sealed handoff reconciles corrected days, duplicates, probes and paginated objects under the SQL budget", async (t) => {
  const day = 86400000,
    start = Date.UTC(2026, 11, 21),
    now = start + 363 * day + 90 * 60000;
  let queued = now;
  let observation,
    fence,
    removal,
    checkpoint,
    loseReply = true;
  const config = {
    STAGE: "production",
    ACCOUNT: account,
    COLLECT_FROM: String(start),
    COLLECT_UNTIL: String(start + 7 * day),
    CATALOG_LAYOUT: "weekly",
    TABLES: table,
    PROJECTED_CENTS: "125",
    MAX_TABLE_BYTES: "1000000",
    SQL_TOKEN: "read-only-sql",
    SQL_TOKEN_ID: "c".repeat(32),
    SQL_TOKEN_EXPIRES: String(now + 3600000),
    ANALYTICS_TOKEN: "metrics-fixture",
    QUERY: "1",
    STATE: {
      async get(key) {
        if (key === "daily/v1/cleanup/" + table)
          return queued
            ? Response.json({
                table,
                planned: now,
                queued,
                deadline: start + 365 * day,
              })
            : null;
        if (key === "daily/v1/writer-removal/" + table) return removal;
        if (key === "daily/v1/committed/" + table) return observation;
        if (key === "daily/v1/fence/" + table) return fence;
        if (key === "daily/v1/drain/" + table) return checkpoint;
        if (key.startsWith("daily/v1/delivery/")) {
          const producer = key.split("/").pop();
          const days =
            producer === "reader"
              ? {
                  "2026-12-21": {
                    started: 51,
                    accepted: 51,
                    batches: 3,
                    sumA: 123,
                    sumB: 456,
                  },
                }
              : producer === "probe"
                ? {
                    "2026-12-27": {
                      started: 1,
                      accepted: 1,
                      batches: 1,
                      sumA: 123,
                      sumB: 456,
                    },
                  }
                : {};
          return {
            etag: Buffer.from(producer).toString("hex").padEnd(32, "0"),
            json: async () => ({
              version: 2,
              table,
              producer,
              closed: true,
              days,
            }),
          };
        }
        if (!key.startsWith("daily/v1/")) return null;
        const date = key.split("/").pop();
        const busy = date === "2026-12-21";
        const report = {
          version: 1,
          date,
          updated: Date.parse(date) + 2 * day,
          corrected: true,
          intakeLoss: false,
          delivery: {
            version: 1,
            releases: busy
              ? [{ producer: "reader", visible: 51, duplicates: 1 }]
              : [],
          },
          receipts: ["reader", "feedback", "audio"].map((producer) =>
            busy && producer === "reader"
              ? {
                  producer,
                  status: "matched",
                  visible: 51,
                  unique: 50,
                  submitted: 51,
                  sent: 51,
                  accepted: 51,
                }
              : {
                  producer,
                  status: "quiet",
                  visible: 0,
                  unique: 0,
                  submitted: null,
                  sent: null,
                  accepted: null,
                },
          ),
        };
        return { json: async () => report };
      },
      async put(key, value, options) {
        if (key === "daily/v1/cleanup/" + table)
          return queued
            ? Response.json({
                table,
                planned: now,
                queued,
                deadline: start + 365 * day,
              })
            : null;
        if (key === "daily/v1/writer-removal/" + table) {
          assert.deepEqual(
            options.onlyIf,
            removal ? { etagMatches: removal.etag } : { etagDoesNotMatch: "*" },
          );
          removal = {
            etag: crypto.randomUUID().replaceAll("-", ""),
            json: async () => JSON.parse(value),
          };
          return removal;
        }
        if (key === "daily/v1/committed/" + table) {
          assert.deepEqual(options, { onlyIf: { etagDoesNotMatch: "*" } });
          assert.equal(observation, undefined);
          observation = {
            etag: "a".repeat(32),
            json: async () => JSON.parse(value),
          };
          return observation;
        }
        if (key === "daily/v1/fence/" + table) return fence;
        if (key === "daily/v1/drain/" + table) {
          assert.deepEqual(options, { onlyIf: { etagDoesNotMatch: "*" } });
          if (checkpoint) return null;
          checkpoint = {
            etag: "e".repeat(32),
            json: async () => JSON.parse(value),
          };
          if (loseReply) {
            loseReply = false;
            throw Error("lost checkpoint reply");
          }
          return checkpoint;
        }
        assert.match(key, /^sql\//);
        return { etag: "ok" };
      },
    },
  };
  let calls = 0;
  const groups = [
    {
      sum_a: 123,
      sum_b: 456,
      received_day: "2026-12-21",
      producer: "reader",
      origin: "reader",
      n: 51,
      oldest: start,
      newest: start + 2,
    },
    {
      sum_a: 123,
      sum_b: 456,
      received_day: "2026-12-27",
      producer: "probe",
      origin: "synthetic",
      n: 1,
      oldest: start + 6 * day,
      newest: start + 6 * day,
    },
  ];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    if (url.endsWith("/tokens/verify")) {
      assert.equal(opts.headers.Authorization, "Bearer read-only-sql");
      return Response.json({
        success: true,
        result: {
          id: config.SQL_TOKEN_ID,
          status: "active",
          expires_on: new Date(now + 3600000).toISOString(),
        },
      });
    }
    calls++;
    assert.ok(url.endsWith("/" + bucket));
    const { query } = JSON.parse(opts.body);
    assert.match(query, /GROUP BY received_day, producer, origin/);
    assert.doesNotMatch(query, /SELECT \*|origin <>|session_id/);
    return Response.json({
      success: true,
      result: { rows: groups, metrics: { bytes_scanned: 400 } },
    });
  });
  let pending = 0,
    late = false,
    round = 0;
  const removed = new Set();
  let attached = true,
    status = "active",
    replaced = false;
  const spec = definition(table);
  spec.stream.worker_binding.enabled = false;
  const replies = fixture();
  const past = crypto.randomUUID();
  let tracked = false;
  const version = crypto.randomUUID();
  const read = (...cmd) => {
    if (cmd[0] === "workers" && cmd[1] === "list")
      return apps.map((name) => ({
        name,
        id: name,
        deployed_on: "2026-12-23T00:00:00Z",
        updated_on: "2026-12-23T00:00:00Z",
      }));
    if (cmd[0] === "workers" && cmd.at(-1) === "100")
      return [
        {
          created_on: new Date(start + 7 * day).toISOString(),
          versions: [{ percentage: 100, version_id: version }],
        },
        {
          created_on: new Date(start - day).toISOString(),
          versions: [{ percentage: 100, version_id: past }],
        },
      ];
    if (cmd[3] === past)
      return {
        id: past,
        bindings: [
          { name: "STREAM", type: "pipelines", pipeline: target.stream },
          { name: "TABLE", type: "plain_text", text: table },
          { name: "STAGE", type: "plain_text", text: "production" },
          {
            name: "DELIVERY_JOURNAL",
            type: "plain_text",
            text: tracked ? "1" : "0",
          },
          {
            name: "STATE",
            type: "r2_bucket",
            bucket_name: "tpr-telemetry-state-production",
          },
        ],
      };
    if (cmd[0] === "workers")
      return cmd[1] === "deployments"
        ? [{ versions: [{ percentage: 100, version_id: version }] }]
        : { id: version, bindings: [] };
    if (cmd[0] === "auth")
      return { authenticated: true, accounts: [{ id: account }] };
    if (cmd[2] === "domains")
      return cmd[3] === "managed" ? { enabled: false } : { domains: [] };
    if (cmd[0] === "r2")
      return {
        buckets: [
          { name: bucket },
          { name: "tpr-retirement-state-production" },
        ],
      };
    if (cmd[0] === "basin-catalog" && cmd[1] === "list")
      return {
        warehouses:
          status === "deleted" ? [] : [{ id: catalog, bucket, status }],
      };
    if (cmd[0] === "pipelines") {
      if (!attached) return [];
      const kind = cmd[1] === "list" ? "pipeline" : cmd[1].slice(0, -1);
      if (removed.has(kind)) return [];
      return [{ ...spec[kind], id: target[kind], status: "running" }];
    }
    return replies[round++ % 4];
  };
  const prefix = "__r2_data_catalog/" + namespaceId + "/" + tableId + "/";
  const storage = {
    async list({ cursor }) {
      if (cursor === "next")
        return {
          objects: [
            {
              version: replaced ? "v2" : "v1",
              etag: "meta",
              uploaded: new Date(start + 8 * day),
              size: 10,
              key: late ? "unknown" : prefix + "metadata/001.gz.metadata.json",
            },
          ],
          truncated: false,
        };
      return {
        truncated: true,
        cursor: "next",
        objects: Array.from({ length: 8 }, (_, i) => ({
          version: "v1",
          etag: "data",
          uploaded: new Date(start + 7 * day),
          size: 10,
          key: prefix + "data/" + i + ".parquet",
        })),
      };
    },
  };
  let checks = 0,
    latePending = false;
  const overrides = {};
  let metricsCalls = 0;
  const series = {
    op: [
      {
        dimensions: { pipelineId: target.pipeline, streamId: target.stream },
        sum: { recordsIn: 52, decodeErrors: 0 },
      },
    ],
    sink: [
      {
        dimensions: { pipelineId: target.pipeline, sinkId: target.sink },
        sum: { recordsWritten: 52 },
      },
    ],
    dropped: [],
  };
  const options = {
    env: config,
    metricsRequest: async (url, options) => {
      metricsCalls++;
      assert.equal(url, "https://api.cloudflare.com/client/v4/graphql");
      assert.equal(options.headers.authorization, "Bearer metrics-fixture");
      assert.equal(options.redirect, "error");
      assert.ok(JSON.parse(options.body).query.includes(target.stream));
      return Response.json({ data: { viewer: { accounts: [series] } } });
    },
    read,
    bucket: storage,
    clock: () => now,
    timings: {
      drainMs: 100,
      detachMs: 100,
      sweepMs: 100,
      retryMs: 100,
      verifyMs: 100,
    },
    verifyDrain: async (_, versions) => ({
      ...versions,
      ...target,
      ...overrides,
      private: true,
      inFlight: 0,
      pending: ++checks === 2 && latePending ? 1 : pending,
    }),
  };
  const inspect = sealedInspector(options);
  const before = () => recordDrain(options, target);
  await assert.rejects(inspect(target), /not sealed/);
  await assert.rejects(before(), /Missing stream fence/);
  const close = start + 7 * day;
  const journalVersions = (
    await readDelivery(config.STATE, table)
  ).versions.join("/");
  fence = {
    etag: "e".repeat(32),
    json: async () => ({
      version: 1,
      phase: "fenced",
      table,
      account,
      bucket,
      catalog,
      close,
      pipeline: target.pipeline,
      sink: target.sink,
      stream: target.stream,
      started: close,
      checked: close,
      journalVersions,
      writerVersions: Array(3).fill(version).join("/"),
    }),
  };
  pending = 1;
  await assert.rejects(before(), /drain/);
  assert.equal(checkpoint, undefined);
  pending = 0;
  await assert.rejects(before(), /journal coverage/);
  assert.equal(metricsCalls, 0);
  tracked = true;
  const audit = await auditDeliveries(
    { ...options, verifyDrain: undefined },
    target,
  );
  assert.equal(audit.phase, "receipts-reconciled");
  assert.equal(audit.acknowledged, 52);
  assert.equal(audit.committed, 52);
  assert.equal(audit.history.releases, 2);
  assert.equal(audit.drained, undefined);
  assert.equal(checkpoint, undefined);
  await assert.rejects(
    recordDrain({ ...options, verifyDrain: undefined }, target),
    /drain capability/,
  );
  assert.equal(checkpoint, undefined);
  series.sink[0].sum.recordsWritten--;
  await assert.rejects(before(), /metrics disagree/);
  series.sink[0].sum.recordsWritten++;
  series.dropped.push({ count: 1 });
  await assert.rejects(before(), /metrics disagree/);
  series.dropped.pop();
  assert.equal(checkpoint, undefined);
  metricsCalls = 0;
  await assert.rejects(before(), /lost checkpoint reply/);
  assert.equal(metricsCalls, 2);
  const first = await before();
  assert.equal(first.phase, "before-removal");
  assert.deepEqual(await before(), first);
  attached = false;
  await assert.rejects(before(), /missing/);
  fence.etag = "d".repeat(32);
  await assert.rejects(inspect(target), /Changed pre-removal/);
  fence.etag = "e".repeat(32);
  const original = checkpoint;
  checkpoint = undefined;
  await assert.rejects(inspect(target), /Missing pre-removal/);
  checkpoint = {
    ...original,
    json: async () => ({ ...(await original.json()), rows: 51 }),
  };
  await assert.rejects(inspect(target), /Changed pre-removal/);
  checkpoint = original;
  checks = 0;
  calls = 0;
  const result = await inspect(target);
  assert.equal(result.drainVersion, first.etag);
  assert.equal(result.newest, start + 6 * day);
  assert.equal(result.rows, 52);
  assert.equal(result.objects, 9);
  assert.equal(result.newestUpload, start + 8 * day);
  assert.equal(result.scanBytes, 400);
  assert.equal(checks, 2);
  assert.equal(
    planHandoff(target, result, now).window.eligible,
    start + 362 * day,
  );
  for (const field of [
    "catalog",
    "table",
    "namespaceId",
    "tableId",
    "credentialId",
    "writerVersions",
    "journalVersions",
  ]) {
    overrides[field] = "wrong";
    await assert.rejects(inspect(target), /drain/);
    delete overrides[field];
  }
  pending = 1;
  await assert.rejects(inspect(target), /drain/);
  pending = 0;
  config.PROJECTED_CENTS = "450";
  await assert.rejects(inspect(target), /paused/);
  assert.equal(calls, 1);
  config.PROJECTED_CENTS = "125";
  checks = 0;
  latePending = true;
  await assert.rejects(inspect(target), /drain/);
  latePending = false;
  late = true;
  await assert.rejects(inspect(target), /Unexpected storage/);
  late = false;
  groups[1].sum_a++;
  await assert.rejects(inspect(target), /checksum mismatch/);
  groups[1].sum_a--;
  groups[1].n = 2;
  await assert.rejects(inspect(target), /Delivery group mismatch/);
  groups[1].n = 1;
  groups[0].n = 50;
  await assert.rejects(inspect(target), /group mismatch/);
  groups[0].n = 51;
  const committedOptions = {
    ...options,
    deliveryProof: "committed-receipts-v1",
    verifyDrain: undefined,
  };
  await t.test(
    "two independent committed snapshots without simulated pending counts",
    async () => {
      attached = true;
      checkpoint = undefined;
      let time = start + 10 * day;
      const observe = () =>
        recordDrain({ ...committedOptions, clock: () => time }, target);
      const first = await observe();
      assert.equal(first.phase, "awaiting-confirmation");
      assert.equal(first.acknowledged, 52);
      time = first.earliest - 1;
      assert.equal((await observe()).phase, "awaiting-confirmation");
      assert.equal(checkpoint, undefined);
      time++;
      replaced = true;
      await assert.rejects(observe(), /committed receipt observation/);
      replaced = false;
      assert.equal(checkpoint, undefined);
      series.sink[0].sum.recordsWritten--;
      await assert.rejects(observe(), /metrics disagree/);
      series.sink[0].sum.recordsWritten++;
      assert.equal((await observe()).phase, "before-removal");
      const grant = {
        action: "remove-writers",
        scope: {
          account,
          table,
          catalog,
          revision,
          stream: target.stream,
          pipeline: target.pipeline,
          sink: target.sink,
          bucket,
          drainVersion: checkpoint.etag,
        },
        expires: time + 60000,
      };
      const calls = [];
      const run = (authority = grant) =>
        removeWriters({
          ...committedOptions,
          target,
          clock: () => time,
          grant: authority,
          update: async (...cmd) => {
            const kind = ["pipeline", "sink", "stream"][calls.length];
            assert.deepEqual(cmd, [
              "pipelines",
              ...(kind === "pipeline" ? [] : [kind + "s"]),
              "delete",
              target[kind],
            ]);
            calls.push(kind);
            removed.add(kind);
            if (kind === "pipeline") throw Error("lost response");
          },
        });
      await assert.rejects(run({ ...grant, expires: time }), /authority/);
      replaced = true;
      await assert.rejects(run(), /changed|Changed|observation/);
      replaced = false;
      assert.equal(calls.length, 0);
      await assert.rejects(run(), /Unconfirmed removal/);
      spec.stream.worker_binding.enabled = true;
      await assert.rejects(run(), /Stream reopened/);
      spec.stream.worker_binding.enabled = false;
      assert.deepEqual(calls, ["pipeline"]);
      assert.equal((await run()).phase, "sealed");
      assert.equal((await run()).phase, "sealed");
      assert.deepEqual(calls, ["pipeline", "sink", "stream"]);
      const confirmed = sealedInspector(committedOptions);
      const snapshot = await confirmed(target);
      assert.equal(snapshot.deliveryProof.acknowledged, 52);
      assert.equal(snapshot.deliveryProof.observationVersion, observation.etag);
      assert.equal(snapshot.deliveryProof.pending, undefined);
      observation.etag = "b".repeat(32);
      await assert.rejects(confirmed(target), /Changed pre-removal/);
      observation.etag = "a".repeat(32);
      await assert.rejects(inspect(target), /Changed pre-removal/);
    },
  );
  for (const scenario of [
    "expired",
    "shared",
    "tampered",
    "unavailable",
    "wrong-revision",
    "short-freeze",
    "wrong-drain",
    "lost-exclusion",
    "broad-read",
    "read-policy-drift",
    "competing-token",
    "lost-request",
    "reactivated",
    "late-reopen",
    "reopen-during-approval",
    "replace-during-approval",
    "replace-before-disable",
    "replaced",
    "lost",
    "success",
  ]) {
    await t.test("maintenance adapter " + scenario, async (t) => {
      status = "active";
      queued = now;
      replaced = false;
      const entries = new Map(),
        posts = [];
      const ledger = {
        get: async (k) => entries.get(k),
        async put(k, value, { onlyIf }) {
          if (
            entries.has(k)
              ? entries.get(k).etag !== onlyIf.etagMatches
              : onlyIf.etagDoesNotMatch !== "*"
          )
            return null;
          const record = {
            etag: crypto.randomUUID().replaceAll("-", ""),
            json: async () => JSON.parse(value),
          };
          entries.set(k, record);
          if (scenario === "late-reopen" && k.startsWith("catalog-removal/"))
            status = "active";
          return record;
        },
      };
      const { publicKey, privateKey } = generateKeyPairSync("ed25519");
      const body = JSON.stringify({
        action: "exclusive-detach",
        scope: {
          ...target,
          revision: scenario === "wrong-revision" ? "other" : revision,
        },
        from: now - 1,
        until: now + 3600000 - (scenario === "short-freeze" ? 1 : 0),
        drainVersion:
          scenario === "wrong-drain" ? "f".repeat(32) : checkpoint.etag,
      });
      const signature = sign(null, Buffer.from(body), privateKey).toString(
        "base64",
      );
      let approvals = 0,
        policyReads = 0;
      const run = () =>
        detachQueuedWeek({
          ...committedOptions,
          read: (...cmd) => {
            if (cmd[0] !== "accounts") return read(...cmd);
            if (cmd[2] === "get") {
              assert.equal(cmd[3], config.SQL_TOKEN_ID);
              policyReads++;
              const broad =
                scenario === "broad-read" ||
                (scenario === "read-policy-drift" && policyReads === 2);
              return {
                id: config.SQL_TOKEN_ID,
                status: "active",
                expires_on: new Date(now + 3600000).toISOString(),
                policies: [
                  {
                    effect: "allow",
                    permission_groups: [
                      { id: "6a018a9f2fc74eb6b293b0c548f38b39" },
                    ],
                    resources: {
                      [broad
                        ? "*"
                        : "com.cloudflare.edge.r2.bucket." +
                          account +
                          "_default_" +
                          bucket]: "*",
                    },
                  },
                  {
                    effect: "allow",
                    permission_groups: [
                      { id: "45db74139a62490b9b60eb7c4f34994b" },
                      { id: "f45430d92e2b4a6cb9f94f2594c141b8" },
                    ],
                    resources: {
                      ["com.cloudflare.api.account." + account]: "*",
                    },
                  },
                ],
              };
            }
            assert.equal(cmd[2], "list");
            const ids = [target.credentialId];
            if (scenario === "competing-token" && posts.length)
              ids.push("e".repeat(32));
            return ids.map((id) => ({
              id,
              status: "active",
              policies: [
                {
                  effect: "allow",
                  permission_groups: [
                    {
                      id: "d229766a2f7f4d299f20eaa8c9b1fde9",
                      name: "Workers R2 Data Catalog Write",
                    },
                  ],
                  resources: { "*": "*" },
                },
              ],
            }));
          },
          ledger,
          target,
          grant: {
            ...target,
            action: "detach",
            expires: now + 3600000,
            freezeAccount: account,
            freezeSignature: signature,
            freezeBucket: "custodian",
            freezeVersion: "1".repeat(32),
          },
          exclusion:
            scenario === "shared"
              ? undefined
              : {
                  account,
                  publicKey: publicKey.export({ type: "spki", format: "pem" }),
                  bucket: "custodian",
                  token: "read-only",
                },
          exclusionRequest: async (url, opts) => {
            assert.equal(
              url,
              "https://api.cloudflare.com/client/v4/accounts/" +
                account +
                "/r2/buckets/custodian/objects/catalog-freeze/v1/" +
                account +
                "/" +
                bucket,
            );
            assert.equal(opts.method, "GET");
            assert.equal(opts.redirect, "error");
            assert.equal(opts.headers.authorization, "Bearer read-only");
            assert.equal(opts.headers["if-match"], '"' + "1".repeat(32) + '"');
            approvals++;
            if (scenario === "lost-request" && approvals === 3) queued = null;
            if (scenario === "reopen-during-approval" && approvals === 3)
              status = "active";
            if (
              (scenario === "replace-during-approval" && approvals === 3) ||
              (scenario === "replace-before-disable" && approvals === 2)
            )
              replaced = true;
            if (scenario === "unavailable")
              return new Response(null, { status: 503 });
            return new Response(scenario === "tampered" ? body + " " : body, {
              headers: {
                etag:
                  scenario === "lost-exclusion" && posts.length
                    ? "2".repeat(32)
                    : "1".repeat(32),
              },
            });
          },
          maintenanceToken: "fixture",
          maintenanceRequest: async (url, request) => {
            assert.equal(request.redirect, "error");
            assert.equal(request.headers.authorization, "Bearer fixture");
            if (request.method === "GET") {
              assert.ok(url.endsWith("/tokens/verify"));
              return Response.json({
                success: true,
                result: {
                  id: target.credentialId,
                  status: "active",
                  expires_on: new Date(
                    scenario === "expired" ? now : now + 3600000,
                  ).toISOString(),
                },
              });
            }
            assert.equal(request.method, "POST");
            assert.ok(entries.get("handoff/v1/" + bucket));
            if (url.endsWith("/" + bucket + "/disable")) {
              posts.push("disable");
              status = scenario === "reactivated" ? "active" : "inactive";
              replaced = scenario === "replaced";
            } else {
              assert.ok(url.endsWith("/" + bucket + "/delete?force=true"));
              assert.equal(status, "inactive");
              assert.ok(entries.get("catalog-removal/v1/" + bucket));
              posts.push("delete");
              status = "deleted";
              if (scenario === "lost") throw Error("lost");
            }
            return Response.json({ success: true });
          },
        });
      if (
        [
          "shared",
          "tampered",
          "unavailable",
          "wrong-drain",
          "wrong-revision",
          "short-freeze",
          "lost-exclusion",
        ].includes(scenario)
      ) {
        await assert.rejects(run(), /Exclusive catalog/);
        assert.deepEqual(
          posts,
          scenario === "lost-exclusion" ? ["disable"] : [],
        );
        if (!posts.length) assert.equal(entries.size, 0);
      } else if (
        scenario === "broad-read" ||
        scenario === "read-policy-drift"
      ) {
        await assert.rejects(run(), /read-only access/);
        assert.equal(entries.size, scenario === "broad-read" ? 0 : 1);
        assert.deepEqual(posts, []);
      } else if (scenario === "lost-request") {
        await assert.rejects(run(), /request changed/);
        await assert.rejects(run(), /not queued/);
        assert.deepEqual(posts, ["disable"]);
      } else if (scenario === "competing-token") {
        await assert.rejects(run(), /Competing account token/);
        await assert.rejects(run(), /removal intent/);
        assert.deepEqual(posts, ["disable"]);
      } else if (scenario === "expired") {
        await assert.rejects(run(), /credential/);
        assert.equal(entries.size, 0);
        assert.deepEqual(posts, []);
      } else if (
        [
          "reactivated",
          "replaced",
          "late-reopen",
          "replace-during-approval",
          "reopen-during-approval",
          "replace-before-disable",
        ].includes(scenario)
      ) {
        await assert.rejects(run(), /identity|changed|Lost inactive/);
        await assert.rejects(
          run(),
          scenario === "replace-during-approval"
            ? /Unexpected catalog identity/
            : /removal intent|Unexpected catalog state/,
        );
        assert.deepEqual(
          posts,
          scenario === "replace-before-disable" ? [] : ["disable"],
        );
      } else {
        if (scenario === "lost") await assert.rejects(run(), /unconfirmed/);
        const result = await run();
        assert.equal(result.phase, "detached");
        assert.deepEqual(await run(), result);
        assert.deepEqual(posts, ["disable", "delete"]);
        const pack = (clock = () => now) =>
          prepareDetachedWeek({ target, ledger, result, read, clock });
        const plan = await pack();
        await assert.rejects(
          pack(() => plan.deadline),
          /Unsafe|expired/,
        );
        const files = [
          ...(await storage.list({})).objects,
          ...(await storage.list({ cursor: "next" })).objects,
        ];
        let marker;
        const retired = {
          async get(name) {
            assert.equal(name, "retirement.json");
            return marker;
          },
          async put(name, value, { onlyIf }) {
            assert.equal(name, "retirement.json");
            assert.equal(onlyIf.etagDoesNotMatch, "*");
            assert.equal(marker, undefined);
            marker = {
              key: name,
              etag: "marker",
              json: async () => JSON.parse(value),
            };
            return marker;
          },
          async list({ limit }) {
            const all = marker ? [...files, marker] : files;
            return {
              objects: all.slice(0, limit),
              truncated: all.length > limit,
            };
          },
          async delete(keys) {
            assert.deepEqual(
              keys,
              files.map((o) => o.key),
            );
            files.length = 0;
          },
        };
        t.mock.method(globalThis, "fetch", async (url) => {
          if (url.endsWith("/lock"))
            return Response.json({
              success: true,
              result: { rules: [replacementRule(prefix)] },
            });
          if (url.endsWith("/basin-catalog"))
            return Response.json({ success: true, result: { warehouses: [] } });
          assert.ok(url.endsWith("/pipelines/v1/sinks?per_page=100"));
          return Response.json({ success: true, result: [] });
        });
        const worker = {
          ...plan.vars,
          STATE: ledger,
          RETIRED: retired,
          INSPECT_TOKEN: "fixture",
        };
        await initializeSweep(worker, plan.proof, () => now);
        const finished = await retire(worker, now);
        assert.equal(finished.removed, 9);
        assert.equal(finished.verified, now);
        assert.equal(files.length, 0);
        let readStatus = "active";
        const reviewer = independentReviewer({
          bucket: retired,
          clock: () => now,
          read: (...cmd) => {
            if (cmd[0] !== "accounts") return read(...cmd);
            const id = cmd[3];
            return {
              id,
              status: id === config.SQL_TOKEN_ID ? readStatus : "revoked",
            };
          },
        });
        const review = () =>
          reviewHandoff({ target, ledger, reviewer, clock: () => now });
        await assert.rejects(review(), /revocation/);
        readStatus = "expired";
        const verified = await review();
        assert.equal(verified.phase, "verified");
        assert.equal(verified.removed, 9);
        assert.doesNotMatch(JSON.stringify(verified), /read-only-sql|cccccccc/);
      }
    });
  }
});

import { checkPrivateBucket } from "./catalog.mjs";
test("check both public endpoints without exposing hostnames", () => {
  const check = (managed, custom) =>
    checkPrivateBucket(target, (...args) => {
      assert.equal(args.at(-1), target.bucket);
      return args[3] === "managed" ? managed : custom;
    });
  check({ enabled: false }, { domains: [] });
  for (const managed of [{}, { enabled: true }, { enabled: "false" }])
    assert.throws(() => check(managed, { domains: [] }), /unconfirmed/);
  for (const custom of [
    {},
    { domains: [{ domain: "private.invalid" }] },
    { domains: [], cursor: "next" },
    { domains: [], result_info: { total_count: 1 } },
  ])
    assert.throws(() => check({ enabled: false }, custom), /unconfirmed/);
});

test("zero rows must be supported by the complete snapshot history", () => {
  const replies = fixture();
  const info = replies[3];
  const snap = info.metadata.snapshots[0];
  snap.summary["total-records"] = "0";
  snap.summary["total-data-files"] = "0";
  const inspect = () => {
    const copy = structuredClone(replies);
    return inspectCatalog(target, () => copy.shift());
  };
  assert.equal(inspect().emptyHistory, false);
  info.total_snapshots = 1;
  assert.equal(inspect().emptyHistory, true);
  info.metadata.snapshots = [];
  info.metadata["current-snapshot-id"] = -1;
  info.total_snapshots = info.returned_snapshots = 0;
  assert.equal(inspect().emptyHistory, true);
  delete info.total_snapshots;
  assert.throws(inspect, /snapshot/);
});

import { writerReleases } from "./sealed.mjs";
test("retiring stream cannot remain on any active reader, admin or intake release", () => {
  const versions = [1, 2, 3].map(() => ({
    id: crypto.randomUUID(),
    bindings: [],
  }));
  const token = writerReleases(target, versions);
  versions[1].id = crypto.randomUUID();
  assert.notEqual(writerReleases(target, versions), token);
  for (const version of versions) {
    for (const binding of [
      {
        type: "pipelines",
        name: "STREAM_20261227_sun",
        pipeline: target.stream,
      },
      {
        type: "pipelines",
        name: "OTHER",
        pipeline: "tpr_prod_" + target.table,
      },
      { type: "r2_bucket", name: "UNKNOWN", bucket_name: target.bucket },
      { type: "plain_text", name: "NEXT_TABLE", text: target.table },
    ]) {
      version.bindings = [binding];
      assert.throws(() => writerReleases(target, versions));
      version.bindings = [];
    }
  }
});

import { reviewCatalogs } from "../rollout/release-review.mjs";
test("release discovery preserves IDs, enforces pins and permits only unborn future catalogs", () => {
  const now = Date.parse("2026-12-23");
  const before = Date.parse("2026-12-20");
  const read = () => {
    const replies = fixture();
    return () => replies.shift();
  };
  const pins = reviewCatalogs([table], undefined, now, read(), true);
  assert.deepEqual(pins, { [table]: { namespaceId, tableId } });
  assert.deepEqual(reviewCatalogs([table], pins, now, read()), pins);
  assert.throws(
    () => reviewCatalogs([table], {}, now, read()),
    /Review catalog/,
  );
  const empty = () => ({ namespaces: [], namespace_uuids: [] });
  assert.deepEqual(reviewCatalogs([table], {}, before, empty), {});
  assert.throws(() =>
    reviewCatalogs([table], {}, before, () => ({ ...empty(), cursor: "more" })),
  );
  assert.throws(() => reviewCatalogs([table], pins, before, empty));
  pins[table].tableId = crypto.randomUUID();
  assert.throws(
    () => reviewCatalogs([table], pins, now, read(), true),
    /Pinned/,
  );
});

test("schema-only future tables can be pinned but cannot prove an empty history", () => {
  const replies = fixture();
  const detail = replies[3];
  detail.total_snapshots = detail.returned_snapshots = 0;
  delete detail.metadata.snapshots;
  delete detail.metadata["current-snapshot-id"];
  const pins = { [table]: { namespaceId, tableId } };
  const read = () => {
    const copy = replies.slice();
    return () => copy.shift();
  };
  assert.deepEqual(
    reviewCatalogs([table], pins, Date.parse("2026-12-20"), read()),
    pins,
  );
  assert.throws(() => inspectCatalog(target, read()), /snapshot/);
});
