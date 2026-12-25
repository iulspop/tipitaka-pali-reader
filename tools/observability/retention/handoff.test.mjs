import { storageSchedule } from "../queries/storage.mjs";
import { reviewRequest } from "./review-worker.mjs";
import { objectDigest } from "./object-manifest.mjs";
import { apps } from "../rollout/versions.mjs";
import { fenceStream } from "./fence.mjs";
import { initializeSweep } from "./retired.mjs";
import { provisionPlan } from "../rollout/provision.mjs";
import { inspectWeek } from "../rollout/inventory.mjs";
import { probe } from "../ingest/worker.mjs";
import { closeDelivery } from "../ingest/delivery.mjs";
import { independentReviewer, writerState } from "./catalog.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { handoff, planHandoff } from "./handoff.mjs";
import { receiptSlice, weeklyBucket } from "../ingest/rotation.mjs";
const day = 86400000;
function fixture(
  start = Date.UTC(2026, 11, 21),
  stage = "staging",
  routing = {},
) {
  const now = start + 362 * day;
  const { name: table, end } = receiptSlice(routing, start);
  const target = {
    account: "a".repeat(32),
    stage,
    stream: "c".repeat(32),
    pipeline: "pipeline",
    sink: "sink",
    credentialId: "d".repeat(32),
    bucket: weeklyBucket(stage, table),
    table,
    catalog: crypto.randomUUID(),
    namespaceId: crypto.randomUUID(),
    tableId: crypto.randomUUID(),
    revision: "v1",
  };
  const snapshot = {
    ...target,
    drainVersion: "a".repeat(32),
    journalVersions: Array(5).fill("a".repeat(32)).join("/"),
    writerVersions: Array.from({ length: 3 }, () => crypto.randomUUID()).join(
      "/",
    ),
    namespace: "tpr",
    private: true,
    isolated: true,
    present: true,
    schemaVerified: true,
    reconciled: true,
    sealed: true,
    drained: true,
    writers: 0,
    rows: 3,
    objects: 5,
    newestUpload: end,
    manifest: "a".repeat(64 * 5),
    completeListing: true,
    allOrigins: true,
    newest: Math.min(start + 6 * day, end - 1),
    confirmedRevision: "v1",
    timings: {
      drainMs: 100,
      detachMs: 50,
      sweepMs: 50,
      retryMs: 100,
      verifyMs: 100,
    },
  };
  const evidence = {
    ...target,
    catalogAbsent: true,
    historyAbsent: true,
    writers: 0,
    drained: true,
    completeListing: true,
    detached: now,
  };
  const records = new Map();
  const ledger = {
    async get(key) {
      return records.get(key);
    },
    async put(key, value, { onlyIf }) {
      const prev = records.get(key);
      if (
        prev
          ? prev.etag !== onlyIf.etagMatches
          : onlyIf.etagDoesNotMatch !== "*"
      )
        return null;
      const saved = {
        etag: crypto.randomUUID(),
        json: async () => JSON.parse(value),
      };
      records.set(key, saved);
      return saved;
    },
  };
  const calls = [];
  const control = {
    inspect: async () => ({ ...snapshot }),
    verifyDetached: async () => evidence,
    async detachIfCurrent(scope, { etag, journalVersions, drainVersion }) {
      assert.equal(drainVersion, snapshot.drainVersion);
      assert.equal(journalVersions, snapshot.journalVersions);
      assert.equal(scope.revision, snapshot.revision);
      assert.equal(snapshot.writers, 0);
      assert.equal(
        (await args.ledger.get("handoff/v1/" + scope.bucket)).etag,
        etag,
      );
      calls.push(scope.table);
    },
  };
  const args = {
    clock: () => now,
    grant: { ...target, action: "detach", expires: now + 3600000 },
    target,
    ledger,
    control,
  };
  return { args, calls, snapshot, evidence, records, now };
}
test("two consecutive weekly handoffs preserve intent across lost replies and never repeat detachment", async () => {
  for (const start of [Date.UTC(2026, 11, 21), Date.UTC(2026, 11, 28)]) {
    const { args, calls, evidence, records } = fixture(start);
    const detach = args.control.detachIfCurrent;
    args.control.detachIfCurrent = async (...a) => {
      await detach(...a);
      throw Error("lost reply");
    };
    await assert.rejects(handoff(args), /lost reply/);
    assert.equal((await [...records.values()][0].json()).phase, "intent");
    evidence.historyAbsent = false;
    await assert.rejects(handoff(args), /unconfirmed/);
    evidence.historyAbsent = true;
    const result = await handoff(args);
    assert.equal(result.phase, "detached");
    assert.equal(result.proof.bucket, args.target.bucket);
    assert.deepEqual(await handoff(args), result);
    evidence.writers = 1;
    await assert.rejects(handoff(args), /unconfirmed/);
    assert.deepEqual(calls, [args.target.table]);
  }
});
test("writer, revision, late receipts, missing scope and unsafe deadlines fail closed", async () => {
  for (const change of [
    { writers: 1 },
    { revision: "v2" },
    { rows: 4 },
    { private: false },
    { schemaVerified: false },
    { newest: Date.UTC(2026, 11, 28) - 1 },
  ]) {
    const { args, calls, snapshot } = fixture();
    let reads = 0;
    args.control.inspect = async () =>
      ++reads === 1 ? snapshot : { ...snapshot, ...change };
    await assert.rejects(handoff(args));
    assert.deepEqual(calls, []);
  }
  const { args, now, snapshot, calls } = fixture();
  assert.equal(
    planHandoff(args.target, snapshot, now - 1).window.status,
    "waiting",
  );
  await assert.rejects(handoff({ ...args, clock: () => now - 1 }), /Unsafe/);
  await assert.rejects(
    handoff({ ...args, grant: { ...args.grant, expires: now } }),
    /authority/,
  );
  await assert.rejects(
    handoff({
      ...args,
      grant: { ...args.grant, tableId: crypto.randomUUID() },
    }),
    /authority/,
  );
  assert.deepEqual(calls, []);
});
test("racing maintainers get at most one mutation", async () => {
  const { args, calls } = fixture();
  const results = await Promise.allSettled([handoff(args), handoff(args)]);
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(calls.length, 1);
});

import { reviewHandoff } from "./handoff.mjs";
import { retire, replacementRule } from "./retired.mjs";
import { createRequire } from "node:module";

for (const [layout, start, routing] of [
  ["weekly", Date.UTC(2026, 11, 21), {}],
  ["Monday to Saturday", Date.UTC(2026, 11, 21), { SUNDAY_FROM: "2026-12-27" }],
  ["Sunday", Date.UTC(2026, 11, 27), { SUNDAY_FROM: "2026-12-27" }],
]) {
  test(
    layout + " detachment, sweep and independent review on isolated R2",
    (t) => rehearse(t, start, routing),
  );
}

async function rehearse(t, start, routing) {
  const { Miniflare } = createRequire(
    new URL("../../audio/package.json", import.meta.url),
  )("miniflare");
  const mf = new Miniflare({
    modules: true,
    script: "export default {fetch(){return new Response()}}",
    compatibilityDate: "2026-07-30",
    r2Buckets: ["LEDGER", "OLD", "NEXT", "STATE"],
  });
  t.after(() => mf.dispose());
  const [ledger, old, next] = await Promise.all(
    ["LEDGER", "OLD", "NEXT"].map((k) => mf.getR2Bucket(k)),
  );
  const { args, now, snapshot } = fixture(start, "production", routing);
  const { target } = args;
  const { end } = receiptSlice(routing, start);
  const after = receiptSlice(routing, end).name;
  const resources = {
    account: target.account,
    buckets: [],
    catalogs: [],
    streams: [],
    sinks: [],
    pipelines: [],
  };
  const through = new Date(
    end + (new Date(end).getUTCDay() === 0 ? 1 : 7) * day,
  ).toISOString();
  const plan = provisionPlan(
    {
      account: target.account,
      start,
      through,
      expiresOn: through,
      sundayFrom: routing.SUNDAY_FROM,
    },
    resources,
    undefined,
    start - 1,
  );
  for (const { table, definition: d } of plan.destinations) {
    const id = (field) =>
      table === target.table ? target[field] : crypto.randomUUID();
    resources.buckets.push(d.bucket);
    resources.catalogs.push({
      ...d.catalog,
      id: id("catalog"),
      status: "active",
    });
    resources.streams.push({ ...d.stream, id: id("stream") });
    resources.sinks.push({ ...d.sink, id: id("sink") });
    resources.pipelines.push({
      ...d.pipeline,
      id: id("pipeline"),
      status: "running",
    });
  }
  assert.equal(writerState(resources, target), "writing");
  const nextIdentity = inspectWeek(resources, after);
  const prefix =
    "__r2_data_catalog/" + target.namespaceId + "/" + target.tableId + "/";
  const writer = {
    ...routing,
    STAGE: "production",
    PROJECTED_CENTS: "100",
    COLLECT_UNTIL: String(Date.parse(through)),
    COLLECT: "1",
    PROBES: "1",
    DELIVERY_JOURNAL: "1",
    STATE: await mf.getR2Bucket("STATE"),
    TABLE: target.table,
    NEXT_TABLE: after,
    STREAM: { send: (rows) => old.put(prefix + "one", JSON.stringify(rows)) },
    NEXT_STREAM: {
      send: (rows) => next.put("still-live", JSON.stringify(rows)),
    },
  };
  await probe(writer, snapshot.newest);
  await probe(writer, end);
  const journal = await closeDelivery(writer, target.table, end);
  const [row] = await (await old.get(prefix + "one")).json();
  assert.equal(row.received_at_ms, snapshot.newest);
  snapshot.rows = journal.counts.get(
    new Date(snapshot.newest).toISOString().slice(0, 10) + "/probe",
  );
  assert.equal(snapshot.rows, 1);
  snapshot.objects = 1;
  snapshot.manifest = await objectDigest((await old.list()).objects[0]);
  snapshot.journalVersions = journal.versions.join("/");
  {
    const version = crypto.randomUUID();
    const read = (...cmd) => {
      if (cmd[0] === "workers" && cmd[1] === "list")
        return apps.map((name) => ({
          name,
          id: name,
          deployed_on: "2026-12-23T00:00:00Z",
          updated_on: "2026-12-23T00:00:00Z",
        }));
      if (cmd[0] === "workers")
        return cmd[1] === "deployments"
          ? [{ versions: [{ percentage: 100, version_id: version }] }]
          : { id: version, bindings: [] };
      if (cmd[0] === "auth")
        return { authenticated: true, accounts: [{ id: target.account }] };
      if (cmd[2] === "domains")
        return cmd[3] === "managed" ? { enabled: false } : { domains: [] };
      if (cmd[0] === "r2") return { buckets: resources.buckets };
      if (cmd[0] === "basin-catalog") return { warehouses: resources.catalogs };
      if (cmd[0] === "pipelines")
        return cmd[1] === "list" ? resources.pipelines : resources[cmd[1]];
      throw Error("Unexpected inventory request");
    };
    const { table, account, stream, bucket, pipeline, sink, catalog } = target;
    const grant = {
      action: "disable-ingestion",
      expires: end + 60000,
      scope: {
        table,
        account,
        stream,
        bucket,
        pipeline,
        sink,
        catalog,
        close: end,
      },
    };
    let mutations = 0;
    const current = resources.streams.find((s) => s.id === stream);
    const fence = {
      target,
      grant,
      read,
      env: { ...writer, ACCOUNT: account },
      clock: () => end,
      update: async (...cmd) => {
        assert.deepEqual(cmd, [
          "pipelines",
          "streams",
          "update",
          stream,
          "--http-authentication=true",
          "--http-enabled=false",
          "--worker-binding-enabled=false",
        ]);
        mutations++;
        current.worker_binding.enabled = false;
        throw Error("lost response");
      },
    };
    await assert.rejects(
      fenceStream({ ...fence, clock: () => end - 1 }),
      /authority/,
    );
    await assert.rejects(
      fenceStream({ ...fence, clock: () => grant.expires }),
      /authority/,
    );
    await assert.rejects(
      fenceStream({
        ...fence,
        grant: { ...grant, scope: { ...grant.scope, close: end - 1 } },
      }),
      /authority/,
    );
    assert.equal(mutations, 0);
    await assert.rejects(fenceStream(fence), /Unconfirmed/);
    assert.equal(writerState(resources, target), "fenced");
    assert.throws(() => inspectWeek(resources, table), /misconfigured/);
    assert.deepEqual(await fenceStream(fence), {
      phase: "fenced",
      checked: end,
    });
    assert.deepEqual(await fenceStream(fence), {
      phase: "fenced",
      checked: end,
    });
    current.worker_binding.enabled = true;
    await assert.rejects(fenceStream(fence), /reopened/);
    current.worker_binding.enabled = false;
    assert.equal(mutations, 1);
    assert.deepEqual(inspectWeek(resources, after), nextIdentity);
  }
  for (const kind of ["streams", "sinks", "pipelines"])
    resources[kind] = resources[kind].filter(
      (x) => x.id !== target[kind.slice(0, -1)],
    );
  assert.equal(writerState(resources, target), "sealed");
  const detach = args.control.detachIfCurrent;
  args.control.detachIfCurrent = async (...params) => {
    assert.equal(writerState(resources, target), "sealed");
    await detach(...params);
    resources.catalogs = resources.catalogs.filter(
      (x) => x.id !== target.catalog,
    );
    assert.equal(writerState(resources, target), "detached");
  };
  args.ledger = ledger;
  const { env } = planHandoff(target, await args.control.inspect(target), now);
  const rules = [replacementRule(prefix)];
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.endsWith("/r2/buckets/" + target.bucket + "/lock"))
      return Response.json({ success: true, result: { rules } });
    assert.ok(url.includes("/accounts/" + target.account + "/"));
    if (url.endsWith("/basin-catalog"))
      return Response.json({
        success: true,
        result: { warehouses: resources.catalogs },
      });
    assert.ok(url.endsWith("/pipelines/v1/sinks?per_page=100"));
    return Response.json({ success: true, result: resources.sinks });
  });
  const { proof } = await handoff(args);
  const marker = "retirement.json";

  const worker = {
    ...env,
    HANDOFF_VERSION: proof.intentVersion,
    STATE: ledger,
    RETIRED: old,
    RETIRE: "1",
    INSPECT_TOKEN: "fixture",
    STOP_AT: now + 600000,
  };
  const init = (override = {}) =>
    initializeSweep({ ...worker, ...override }, proof, () => now);
  await assert.rejects(
    init({ RETIRED: next }),
    /unconfirmed retirement binding/,
  );
  assert.equal(await next.get(marker), null);
  await assert.rejects(init({ STOP_AT: now }), /maintenance window/);
  await assert.rejects(
    init({ HANDOFF_VERSION: "0".repeat(32) }),
    /changed handoff/,
  );
  assert.equal(await old.get(marker), null);
  await assert.rejects(
    init({
      STATE: {
        get: (k) => ledger.get(k),
        put: async () => {
          throw Error("interrupted setup");
        },
      },
    }),
    /interrupted setup/,
  );
  const originalMarker = (await old.get(marker)).version;
  rules[0].enabled = false;
  await assert.rejects(init(), /replacement protection/);
  rules[0].enabled = true;
  assert.deepEqual(await init(), proof);
  assert.equal((await old.get(marker)).version, originalMarker);
  let sweepTime = now;
  args.clock = () => sweepTime;
  let status = "active",
    lateWriter = false,
    boundWorker,
    reviews = 0;
  const versionId = crypto.randomUUID();
  const read = (...cmd) => {
    if (cmd[0] === "workers") {
      if (cmd[1] === "list")
        return [...apps, "retirement-sweeper"].map((name) => ({
          name,
          id: name,
          deployed_on: "2026-12-23T00:00:00Z",
          updated_on: "2026-12-23T00:00:00Z",
        }));
      if (cmd[1] === "deployments")
        return [{ versions: [{ version_id: versionId, percentage: 100 }] }];
      assert.equal(cmd[1], "versions");
      const name = cmd.at(-1);
      if (name === apps[1]) reviews++;
      const attached =
        name === boundWorker ||
        (boundWorker === "late" && reviews === 2 && name === apps[1]);
      return {
        id: versionId,
        bindings: attached
          ? [{ type: "r2_bucket", name: "RETIRED", bucket_name: target.bucket }]
          : [],
      };
    }
    if (cmd[0] === "auth")
      return { authenticated: true, accounts: [{ id: target.account }] };
    if (cmd[2] === "domains")
      return cmd[3] === "managed" ? { enabled: false } : { domains: [] };
    if (cmd[0] === "r2") return { buckets: resources.buckets };
    if (cmd[0] === "basin-catalog") return { warehouses: resources.catalogs };
    if (cmd[0] === "pipelines")
      return lateWriter && cmd[1] === "streams"
        ? [{ id: target.stream, name: "renamed" }]
        : resources[cmd[1] === "list" ? "pipelines" : cmd[1]];
    assert.deepEqual(cmd, ["accounts", "tokens", "get", target.credentialId]);
    if (status === "missing") throw Error("secret");
    return { id: target.credentialId, status };
  };
  const reviewer = independentReviewer({
    bucket: old,
    read,
    clock: args.clock,
  });
  const audit = () =>
    reviewHandoff({ target, ledger, reviewer, clock: args.clock });
  await assert.rejects(audit(), /sweep/);
  const key = "handoff/v1/" + target.bucket;
  const originalIntent = await (await ledger.get(key)).text();
  await ledger.delete(key);
  await assert.rejects(retire(worker, now), /changed handoff/);
  await ledger.put(key, originalIntent);
  await assert.rejects(
    retire({ ...worker, HANDOFF_VERSION: "f".repeat(32) }, now),
    /changed handoff/,
  );
  await old.put(marker, JSON.stringify({ ...proof, intentVersion: "old" }));
  await assert.rejects(retire(worker, now), /binding/);
  await old.put(marker, JSON.stringify(proof));
  const mismatched = { ...proof, newest: proof.newest - 1 };
  await ledger.put("retired/" + target.bucket, JSON.stringify(mismatched));
  await assert.rejects(retire(worker, now), /Inconsistent detached handoff/);
  await ledger.put("retired/" + target.bucket, JSON.stringify(proof));
  rules[0].prefix = "wrong/";
  await assert.rejects(retire(worker, now), /replacement protection/);
  rules[0] = replacementRule(prefix);
  const replacement = {
    list: async (opts) => {
      const page = await old.list(opts);
      return {
        ...page,
        objects: page.objects.map((o) =>
          o.key === marker
            ? o
            : {
                key: o.key,
                version: "replacement",
                etag: o.etag,
                size: o.size,
              },
        ),
      };
    },
    get: (k) => old.get(k),
    delete: () => assert.fail("unexpected removal"),
  };
  await assert.rejects(
    retire({ ...worker, RETIRED: replacement }, now),
    /object changed/,
  );
  assert.deepEqual(await (await old.get(proof.prefix + "one")).json(), [row]);
  const interrupted = target.table.endsWith("_sun");
  if (interrupted) {
    const changingState = {
      get: (k) => ledger.get(k),
      async put(...params) {
        const saved = await ledger.put(...params);
        await ledger.put(
          key,
          JSON.stringify({ ...JSON.parse(originalIntent), phase: "intent" }),
        );
        return saved;
      },
    };
    await assert.rejects(
      retire({ ...worker, STATE: changingState }, now),
      /changed handoff/,
    );
    assert.deepEqual(await (await old.get(proof.prefix + "one")).json(), [row]);
    await ledger.put(key, originalIntent);
    await assert.rejects(retire(worker, now), /in progress/);
    sweepTime += 240001;
  }
  const replacedDuringClaim = !interrupted && !!routing.SUNDAY_FROM;
  if (replacedDuringClaim) {
    let reads = 0;
    const changedAfterClaim = {
      ...replacement,
      list: (opts) => (++reads === 1 ? old.list(opts) : replacement.list(opts)),
    };
    await assert.rejects(
      retire({ ...worker, RETIRED: changedAfterClaim }, now),
      /object changed/,
    );
    assert.equal(reads, 2);
    assert.deepEqual(await (await old.get(proof.prefix + "one")).json(), [row]);
    await assert.rejects(retire(worker, now), /in progress/);
    sweepTime += 240001;
  }
  const finished = await retire(worker, sweepTime);
  assert.deepEqual(
    await initializeSweep(worker, proof, () => sweepTime),
    finished,
  );
  await assert.rejects(audit(), /revocation/);
  status = "missing";
  await assert.rejects(audit(), /inventory unavailable/);
  status = "disabled";
  lateWriter = true;
  await assert.rejects(audit(), /inventory unavailable/);
  lateWriter = false;
  for (boundWorker of [...apps, "retirement-sweeper", "late"]) {
    reviews = 0;
    await assert.rejects(audit(), /inventory unavailable|Another Worker/);
    assert.equal(await ledger.get("handoff-review/v1/" + target.bucket), null);
  }
  boundWorker = undefined;
  const original = target.credentialId;
  target.credentialId = "e".repeat(32);
  await assert.rejects(audit(), /sweep/);
  target.credentialId = original;
  const result = await audit();
  assert.equal(result.phase, "verified");
  assert.equal(result.removed, interrupted || replacedDuringClaim ? null : 1);
  assert.equal(result.onTime, true);
  assert.equal((await ledger.get("retired/" + target.bucket)) !== null, true);
  const checkpoint = await (
    await ledger.get("handoff-review/v1/" + target.bucket)
  ).json();
  assert.equal(
    checkpoint.sweepVersion,
    (await ledger.get("retired/" + target.bucket)).etag,
  );
  assert.deepEqual(await audit(), result);
  const ownerReview = async () => {
    const report = await storageSchedule(
      {
        ...routing,
        STAGE: "production",
        CATALOG_LAYOUT: "weekly",
        COLLECT_FROM: String(start),
        STREAM_UNTIL: String(end),
        STATE: writer.STATE,
        RETIREMENT_REVIEW: {
          fetch: (req) =>
            reviewRequest(
              req,
              { STAGE: "production", LEDGER: ledger },
              sweepTime,
            ),
        },
      },
      sweepTime,
    );
    return report.rows[0].review;
  };
  assert.equal(await ownerReview(), "reviewed");
  boundWorker = "retirement-sweeper";
  await assert.rejects(audit(), /inventory unavailable/);
  assert.equal(await ownerReview(), "unknown");
  boundWorker = undefined;
  assert.deepEqual(await audit(), result);
  assert.equal(await ownerReview(), "reviewed");
  sweepTime += 300000;
  assert.deepEqual(await retire(worker, sweepTime), finished);
  assert.equal(await ownerReview(), "reviewed");
  await old.put(proof.prefix + "late", "late");
  await assert.rejects(audit(), /inventory/);
  assert.equal(await ownerReview(), "unknown");
  await assert.rejects(retire(worker, sweepTime + 1), /objects returned/);
  await assert.rejects(retire(worker, sweepTime + 2), /manual review/);
  assert.equal(await ownerReview(), "unknown");
  await assert.rejects(audit(), /sweep/);
  assert.equal(await (await old.get(proof.prefix + "late")).text(), "late");
  assert.deepEqual(inspectWeek(resources, after), nextIdentity);
  assert.equal(
    (await (await next.get("still-live")).json())[0].received_at_ms,
    end,
  );
}

test("metadata-only handoff requires independent zero history and keeps newest null", async () => {
  const { args, snapshot, calls } = fixture();
  Object.assign(snapshot, {
    newest: null,
    rows: 0,
    dataFiles: 0,
    emptyHistory: true,
    emptyVerified: true,
  });
  for (const change of [
    { emptyHistory: false },
    { dataFiles: 1 },
    { emptyVerified: false },
    { reconciled: false },
    { newest: 1 },
  ]) {
    await assert.rejects(
      handoff({
        ...args,
        control: {
          ...args.control,
          inspect: async () => ({ ...snapshot, ...change }),
        },
      }),
    );
  }
  assert.equal(calls.length, 0);
  const { proof } = await handoff(args);
  assert.equal(proof.newest, null);
  assert.equal(proof.rows, 0);
  assert.equal(proof.emptyVerified, true);
});

test("production release drift persists intent without allowing detachment", async () => {
  const { args, snapshot, records, calls } = fixture(undefined, "production");
  let reads = 0;
  args.control.inspect = async () =>
    ++reads === 1
      ? snapshot
      : {
          ...snapshot,
          writerVersions: Array.from({ length: 3 }, () =>
            crypto.randomUUID(),
          ).join("/"),
        };
  await assert.rejects(handoff(args), /Inventory changed/);
  const saved = await [...records.values()][0].json();
  assert.equal(saved.phase, "intent");
  assert.equal(saved.writerVersions, snapshot.writerVersions);
  assert.deepEqual(calls, []);
  const other = fixture(undefined, "production");
  delete other.snapshot.writerVersions;
  await assert.rejects(handoff(other.args), /Unverified/);
  assert.equal(other.records.size, 0);
});

test("production inspection and recovery require matching pipeline and credential evidence", async () => {
  for (const field of ["stream", "pipeline", "sink", "credentialId"]) {
    const { args, evidence, calls, snapshot, records } = fixture(
      undefined,
      "production",
    );
    const original = snapshot[field];
    snapshot[field] = "other";
    await assert.rejects(handoff(args), /Unverified/);
    assert.equal(records.size, 0);
    assert.deepEqual(calls, []);
    snapshot[field] = original;
    delete evidence[field];
    await assert.rejects(handoff(args), /unconfirmed/);
    assert.equal((await [...records.values()][0].json()).phase, "intent");
    evidence[field] = original;
    assert.equal((await handoff(args)).phase, "detached");
    assert.deepEqual(calls, [args.target.table]);
  }
});

test("identical receipt totals cannot mask journal replacement before detach", async () => {
  const { args, snapshot, calls, records } = fixture(undefined, "production");
  let reads = 0;
  args.control.inspect = async () =>
    ++reads === 1
      ? snapshot
      : {
          ...snapshot,
          journalVersions: snapshot.journalVersions.replace(/^a/, "b"),
        };
  await assert.rejects(handoff(args), /Inventory changed/);
  assert.deepEqual(calls, []);
  assert.equal(
    (await [...records.values()][0].json()).journalVersions,
    snapshot.journalVersions,
  );
});

test("a replaced pre-removal drain checkpoint blocks catalog detach", async () => {
  const { args, snapshot, calls, records } = fixture(undefined, "production");
  let reads = 0;
  args.control.inspect = async () =>
    ++reads === 1 ? snapshot : { ...snapshot, drainVersion: "b".repeat(32) };
  await assert.rejects(handoff(args), /Inventory changed/);
  assert.deepEqual(calls, []);
  assert.equal(
    (await [...records.values()][0].json()).drainVersion,
    snapshot.drainVersion,
  );
});
