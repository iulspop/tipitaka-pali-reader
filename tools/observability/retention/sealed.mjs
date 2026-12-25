import { planningBounds } from "./timing-bounds.mjs";
import { committedEvidence, committedMethod } from "./committed.mjs";
import { createHash } from "node:crypto";
import { objectDigest } from "./object-manifest.mjs";
import { checkOtherWorkers } from "./account-writers.mjs";
import { journalHistory } from "./writer-history.mjs";
import { checkPipelineMetrics } from "./pipeline-metrics.mjs";
import { readDelivery } from "../ingest/delivery.mjs";
// Read-only inspection for a single closed destination. No reader identifiers
// leave SQL. The daily reports intentionally exclude probes, but retention
// must include them and count physical duplicates.
import { isDeepStrictEqual } from "node:util";
import { tableRange, receiptSlice, weeklyBucket } from "../ingest/rotation.mjs";
import { collectionInterval, readBoundary } from "./interval.mjs";
import { retirementCounts } from "../queries/basin.mjs";
import { reconcile } from "../rollout/boundary.mjs";
import { readReleases, apps } from "../rollout/versions.mjs";
import { readCloudflare } from "../rollout/inventory.mjs";
import { writerState, inspectCatalog, checkPrivateBucket } from "./catalog.mjs";

const day = 86400000;
const origins = new Map([
  ["audio", "service"],
  ["reader", "reader"],
  ["feedback", "service"],
  ["probe", "synthetic"],
  ["deployment", "service"],
]);
export async function verifyReceipts(env, target, expected, now, journal) {
  const { start } = tableRange(target.table);
  const { name, end } = receiptSlice(env, start);
  if (
    name !== target.table ||
    target.stage !== "production" ||
    env.STAGE !== target.stage ||
    env.ACCOUNT !== target.account ||
    target.bucket !== weeklyBucket(target.stage, name) ||
    !Number.isSafeInteger(now) ||
    now < end ||
    !Number.isSafeInteger(expected) ||
    expected < 0
  )
    throw Error("Unverified storage interval");
  const interval = collectionInterval(env);
  const counts = new Map();
  let total = 0,
    newest = null;
  for (let at = start; at < end; at += day) {
    const date = new Date(at).toISOString().slice(0, 10);
    const from = Math.max(at, interval.from),
      to = Math.min(at + day, interval.to);
    if (from >= to) continue;
    if (from !== at || to !== at + day) {
      const totals = await readBoundary(env.STATE, from, to, now);
      for (const [producer, n] of Object.entries(totals))
        if (n) counts.set(date + "/" + producer, n);
      continue;
    }
    const report = await (await env.STATE.get("daily/v1/" + date))?.json();
    const { correction, totals } = reconcile(report, at, now);
    if (correction !== "corrected") throw Error("Daily correction pending");
    for (const [producer, { visible }] of Object.entries(totals))
      if (visible) counts.set(date + "/" + producer, visible);
  }
  const { rows, bytes } = await retirementCounts(env, start, end);
  const outstanding = new Map(journal?.counts);
  const seen = new Set();
  for (const {
    received_day: date,
    origin,
    producer,
    n,
    oldest,
    newest: last,
    sum_a,
    sum_b,
  } of rows) {
    const key = date + "/" + producer;
    if (
      !origins.has(producer) ||
      origins.get(producer) !== origin ||
      seen.has(key) ||
      !Number.isSafeInteger(n) ||
      n <= 0 ||
      !Number.isSafeInteger(oldest) ||
      !Number.isSafeInteger(last) ||
      oldest < Math.max(start, interval.from) ||
      last >= Math.min(end, interval.to) ||
      oldest > last ||
      date !== new Date(oldest).toISOString().slice(0, 10) ||
      date !== new Date(last).toISOString().slice(0, 10) ||
      (!["probe", "deployment"].includes(producer) && counts.get(key) !== n)
    )
      throw Error("Receipt group mismatch");
    if (journal && outstanding.get(key) !== n)
      throw Error("Delivery group mismatch");
    if (journal) {
      const expectedSums = journal.sums?.get(key);
      if (
        !expectedSums ||
        expectedSums.sumA !== sum_a ||
        expectedSums.sumB !== sum_b
      )
        throw Error("Delivery checksum mismatch");
    }
    outstanding.delete(key);
    seen.add(key);
    counts.delete(key);
    total += n;
    newest = Math.max(newest ?? 0, last);
  }
  if (
    total !== expected ||
    outstanding.size ||
    counts.size ||
    !Number.isSafeInteger(bytes) ||
    bytes < 0
  )
    throw Error("Incomplete physical receipt coverage");
  return {
    rows: total,
    newest,
    scanBytes: bytes,
    allOrigins: true,
    reconciled: true,
  };
}

export async function catalogFiles(bucket, target, files, empty) {
  const prefix =
    "__r2_data_catalog/" + target.namespaceId + "/" + target.tableId + "/";
  const path = target.revision.slice(("s3://" + target.bucket + "/").length);
  let newestUpload = 0,
    objects = 0,
    data = 0,
    found = false,
    cursor,
    previous = "";
  const manifest = [];
  const cursors = new Set();
  do {
    const page = await bucket.list({
      limit: 500,
      ...(cursor ? { cursor } : {}),
    });
    if (
      !Array.isArray(page.objects) ||
      typeof page.truncated !== "boolean" ||
      (page.truncated &&
        (!page.objects.length ||
          typeof page.cursor !== "string" ||
          !page.cursor ||
          cursors.has(page.cursor)))
    )
      throw Error("Partial object listing");
    for (const { key, uploaded } of page.objects) {
      if (typeof key !== "string" || !key.startsWith(prefix) || key <= previous)
        throw Error("Unexpected storage object");
      if (
        empty &&
        (!key.startsWith(prefix + "metadata/") || key.endsWith(".parquet"))
      )
        throw Error("Unexpected data in empty catalog");
      const at = uploaded instanceof Date ? uploaded.getTime() : NaN;
      if (!Number.isSafeInteger(at) || at <= 0)
        throw Error("Missing object upload time");
      newestUpload = Math.max(newestUpload, at);
      previous = key;
      objects++;
      if (key === path) found = true;
      if (key.endsWith(".parquet")) data++;
    }
    manifest.push(...(await Promise.all(page.objects.map(objectDigest))));
    cursor = page.truncated ? page.cursor : null;
    cursors.add(cursor);
  } while (cursor);
  if (!found || data < files) throw Error("Incomplete storage listing");
  return { objects, newestUpload, manifest: manifest.join("") };
}

// The three production Workers must no longer be able to use this stream.
// Handle old and split Sunday binding names. Do not retain binding values.
export function writerReleases(target, versions) {
  if (versions.length !== apps.length)
    throw Error("Incomplete release inventory");
  for (const { id, bindings } of versions) {
    if (
      !id ||
      !Array.isArray(bindings) ||
      new Set(bindings.map((b) => b.name)).size !== bindings.length
    )
      throw Error("Ambiguous release inventory");
    for (const b of bindings) {
      if (
        b.type === "pipelines" &&
        (!b.pipeline ||
          b.pipeline === target.stream ||
          b.pipeline === "tpr_prod_" + target.table)
      )
        throw Error("Retiring stream still bound");
      if (
        ["TABLE", "NEXT_TABLE"].includes(b.name) &&
        (b.type !== "plain_text" || !b.text || b.text === target.table)
      )
        throw Error("Retiring table still configured");
      if (
        b.type === "r2_bucket" &&
        (!b.bucket_name || b.bucket_name === target.bucket)
      )
        throw Error("Unexpected raw bucket binding");
    }
  }
  return versions.map((v) => v.id).join("/");
}

// Cloudflare removes buffered records on stream deletion. Prove delivery
// before removing the original pipeline, while its identity is observable.
// This checkpoint supplies evidence only. It grants no mutation capability.
const drainKey = (target) => "daily/v1/drain/" + target.table;
function checkpoint(target, journalVersions, rows, newest) {
  const {
    account,
    bucket,
    catalog,
    table,
    namespaceId,
    tableId,
    revision,
    stream,
    pipeline,
    sink,
    credentialId,
  } = target;
  return {
    version: 1,
    account,
    bucket,
    catalog,
    table,
    namespaceId,
    tableId,
    revision,
    stream,
    pipeline,
    sink,
    credentialId,
    journalVersions,
    rows,
    newest,
  };
}
async function verifyCheckpoint(state, target, expected, end, now) {
  const record = await state.get(drainKey(target));
  if (!/^[a-f0-9]{32}$/.test(record?.etag))
    throw Error("Missing pre-removal drain checkpoint");
  const { checked, writerVersions, deliveryMetrics, history, ...saved } =
    await record.json();
  if (
    !Number.isSafeInteger(checked) ||
    checked < end ||
    !Number.isSafeInteger(history?.releases) ||
    history.releases < 1 ||
    !/^[a-f0-9]{64}$/.test(history.digest) ||
    !Number.isSafeInteger(deliveryMetrics?.until) ||
    deliveryMetrics.until <= end ||
    deliveryMetrics.until > checked ||
    ![deliveryMetrics.input, deliveryMetrics.output].every(
      (n) => n === expected.rows || (expected.rows === 0 && n === null),
    ) ||
    checked > now ||
    typeof writerVersions !== "string" ||
    writerVersions.split("/").length !== apps.length ||
    !writerVersions
      .split("/")
      .every((id) =>
        /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id),
      ) ||
    !isDeepStrictEqual(saved, expected)
  )
    throw Error("Changed pre-removal drain evidence");
  return { etag: record.etag, checked, writerVersions, history };
}

export function sealedInspector(options) {
  return inspectDestination(options, "sealed");
}
export function recordDrain(options, target) {
  return inspectDestination(options, "record")(target);
}

// Check TPR receipts without a destructive grant or a provider queue assertion.
// The result cannot serve as the pre-removal checkpoint or authorize detach.
export function auditDeliveries(options, target) {
  return inspectDestination(options, "audit")(target);
}

function inspectDestination(
  {
    env,
    bucket,
    read,
    verifyDrain,
    deliveryProof,
    timings,
    clock = Date.now,
    metricsRequest,
  },
  mode,
) {
  const beforeRemoval = mode !== "sealed";
  const committed = deliveryProof === committedMethod;
  if (deliveryProof !== undefined && !committed)
    throw Error("Unknown delivery proof");
  return async (target) => {
    const { start } = tableRange(target.table);
    const { name, end } = receiptSlice(env, start);
    const began = clock();
    if (
      name !== target.table ||
      !Number.isSafeInteger(began) ||
      began < end ||
      !/^[a-f0-9]{32}$/.test(target.credentialId) ||
      (mode !== "audit" &&
        typeof verifyDrain !== "function" &&
        !(committed && verifyDrain === undefined))
    )
      throw Error("Missing closed interval or drain capability");
    const check = () => {
      if (
        writerState(readCloudflare(read), target) !==
        (beforeRemoval ? "fenced" : "sealed")
      )
        throw Error(
          beforeRemoval
            ? "Original writer is missing or still accepting events"
            : "Destination is not sealed",
        );
      checkPrivateBucket(target, read);
      const catalog = inspectCatalog(target, read);
      if (
        !["tableId", "namespaceId", "revision"].every(
          (k) => target[k] === catalog[k],
        )
      )
        throw Error("Missing pinned revision");
      return {
        ...catalog,
        writerVersions: writerReleases(target, readReleases(read)),
      };
    };
    const first = check();
    const journal = await readDelivery(env.STATE, target.table);
    const journalVersions = journal.versions.join("/");
    const path = drainKey(target);
    const fenceKey = "daily/v1/fence/" + target.table;
    const fence = await env.STATE.get(fenceKey);
    if (!/^[a-f0-9]{32}$/.test(fence?.etag))
      throw Error("Missing stream fence");
    const {
      started,
      checked: fencedAt,
      writerVersions,
      ...scope
    } = await fence.json();
    const {
      table,
      account,
      stream,
      bucket: bucketName,
      pipeline,
      sink,
      catalog,
    } = target;
    if (
      !isDeepStrictEqual(scope, {
        version: 1,
        phase: "fenced",
        table,
        account,
        stream,
        bucket: bucketName,
        pipeline,
        sink,
        catalog,
        close: end,
        journalVersions,
      }) ||
      !Number.isSafeInteger(started) ||
      !Number.isSafeInteger(fencedAt) ||
      started < end ||
      fencedAt < started ||
      fencedAt > began ||
      (beforeRemoval && writerVersions !== first.writerVersions)
    )
      throw Error("Invalid stream fence");
    const checkDrain = async () => {
      const drain = await verifyDrain(target, {
        phase: beforeRemoval ? "before-removal" : "sealed",
        writerVersions: first.writerVersions,
        journalVersions,
      });
      if (
        drain?.phase !== (beforeRemoval ? "before-removal" : "sealed") ||
        drain.bucket !== target.bucket ||
        drain.account !== target.account ||
        drain.revision !== target.revision ||
        drain.catalog !== target.catalog ||
        drain.table !== target.table ||
        drain.namespaceId !== target.namespaceId ||
        drain.tableId !== target.tableId ||
        drain.credentialId !== target.credentialId ||
        drain.pipeline !== target.pipeline ||
        drain.sink !== target.sink ||
        drain.stream !== target.stream ||
        drain.journalVersions !== journalVersions ||
        drain.writerVersions !== first.writerVersions ||
        drain.pending !== 0 ||
        drain.inFlight !== 0
      )
        throw Error("Missing writer drain or private storage evidence");
      return drain;
    };
    if (mode !== "audit" && verifyDrain) await checkDrain();
    const history = beforeRemoval
      ? journalHistory(
          target,
          end,
          fencedAt,
          first.writerVersions.split("/")[0],
          read,
        )
      : null;
    const metrics = () =>
      checkPipelineMetrics(
        target,
        first.rows,
        fencedAt,
        clock(),
        env.ANALYTICS_TOKEN,
        metricsRequest,
      );
    if (beforeRemoval) await metrics();
    const original = beforeRemoval ? null : await env.STATE.get(path);
    if (!beforeRemoval && !original?.etag)
      throw Error("Missing pre-removal drain checkpoint");
    const receipts = await verifyReceipts(
      env,
      target,
      first.rows,
      clock(),
      journal,
    );
    if (!first.rows && !first.emptyHistory)
      throw Error("Unverified empty history");
    const { objects, manifest, newestUpload } = await catalogFiles(
      bucket,
      target,
      first.dataFiles,
      first.rows === 0,
    );
    const deliveryMetrics = beforeRemoval ? await metrics() : null;
    checkOtherWorkers([target], read);
    const final = check();
    if (
      !isDeepStrictEqual(journal, await readDelivery(env.STATE, target.table))
    )
      throw Error("Delivery journal changed");
    if (!isDeepStrictEqual(first, final))
      throw Error("Catalog changed while reconciling");
    if (mode !== "audit" && verifyDrain) await checkDrain();
    const expected = checkpoint(
      target,
      journalVersions,
      receipts.rows,
      receipts.newest,
    );
    expected.newestUpload = newestUpload;
    expected.fenceVersion = fence.etag;
    expected.manifestDigest = createHash("sha256")
      .update(manifest)
      .digest("hex");
    if ((await env.STATE.get(fenceKey))?.etag !== fence.etag)
      throw Error("Stream fence changed");
    const checked = clock();
    if (
      !Number.isSafeInteger(checked) ||
      checked < began ||
      checked < newestUpload
    )
      throw Error("Invalid drain clock");
    if (mode === "audit") {
      if (deliveryMetrics.until > checked)
        throw Error("Invalid delivery observation time");
      return {
        phase: "receipts-reconciled",
        table,
        checked,
        fencedAt,
        history,
        deliveryMetrics,
        acknowledged: [...journal.counts.values()].reduce(
          (n, count) => n + count,
          0,
        ),
        committed: receipts.rows,
        newest: receipts.newest,
        scanBytes: receipts.scanBytes,
      };
    }
    const observation = committed
      ? await committedEvidence({
          state: env.STATE,
          expected,
          journal,
          history,
          deliveryMetrics,
          checked,
          fencedAt,
          began,
          writerVersions,
          record: beforeRemoval,
        })
      : null;
    if (observation?.phase === "awaiting-confirmation")
      return { ...observation, scanBytes: receipts.scanBytes };
    if (committed) expected.deliveryProof = observation.proof;
    if (beforeRemoval) {
      await env.STATE.put(
        path,
        JSON.stringify({
          ...expected,
          history,
          deliveryMetrics,
          checked,
          writerVersions: first.writerVersions,
        }),
        { onlyIf: { etagDoesNotMatch: "*" } },
      );
    }
    const prior = await verifyCheckpoint(
      env.STATE,
      target,
      expected,
      fencedAt,
      checked,
    );
    if (
      committed &&
      (prior.checked < observation.earliest ||
        !isDeepStrictEqual(prior.history, observation.history))
    )
      throw Error("Incomplete committed delivery confirmation");
    if (prior.writerVersions !== writerVersions)
      throw Error("Stream fence release changed");
    if (beforeRemoval) {
      if (
        !isDeepStrictEqual(history, prior.history) ||
        prior.writerVersions !== first.writerVersions
      )
        throw Error("Writer changed before removal");
      return {
        phase: "before-removal",
        ...prior,
        rows: receipts.rows,
        newest: receipts.newest,
        scanBytes: receipts.scanBytes,
      };
    }
    if (prior.etag !== original.etag)
      throw Error("Changed pre-removal drain checkpoint");
    return {
      ...final,
      drainVersion: prior.etag,
      journalVersions,
      ...receipts,
      ...(first.rows === 0 ? { emptyVerified: true } : {}),
      stream: target.stream,
      pipeline: target.pipeline,
      sink: target.sink,
      credentialId: target.credentialId,
      ...(committed ? { deliveryProof: observation.proof } : {}),
      account: target.account,
      bucket: target.bucket,
      table: target.table,
      catalog: target.catalog,
      private: true,
      sealed: true,
      drained: true,
      writers: 0,
      objects,
      newestUpload,
      manifest,
      completeListing: true,
      confirmedRevision: final.revision,
      timings: timings === undefined ? undefined : planningBounds(timings),
    };
  };
}
