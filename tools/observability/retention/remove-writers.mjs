// Operator only. The grant must identify the independently reviewed, complete
// delivery checkpoint. No deletion is attempted by the scheduled intake job.
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { readCloudflare, readCommand } from "../rollout/inventory.mjs";
import { readReleases } from "../rollout/versions.mjs";
import { readDelivery } from "../ingest/delivery.mjs";
import { committedMethod } from "./committed.mjs";
import { catalogFiles, recordDrain, writerReleases } from "./sealed.mjs";
import { writerState, checkPrivateBucket, inspectCatalog } from "./catalog.mjs";
import { checkOtherWorkers } from "./account-writers.mjs";

const order = ["pipeline", "sink", "stream"];
const hash = (value) => createHash("sha256").update(value).digest("hex");
export async function removeWriters(options) {
  const {
    target,
    grant,
    env,
    bucket,
    read = readCommand,
    update = readCommand,
    clock = Date.now,
  } = options;
  const { account, table, catalog, revision, stream, pipeline, sink } = target;
  const state = env.STATE;
  const key = "daily/v1/drain/" + table;
  const record = await state.get(key);
  const drain = await record?.json();
  const scope = {
    account,
    table,
    catalog,
    revision,
    stream,
    pipeline,
    sink,
    bucket: target.bucket,
    drainVersion: record?.etag,
  };
  const authorize = () => {
    const now = clock();
    if (
      target.stage !== "production" ||
      env.STAGE !== target.stage ||
      env.ACCOUNT !== account ||
      options.deliveryProof !== committedMethod ||
      drain?.deliveryProof?.method !== committedMethod ||
      !/^[a-f0-9]{32}$/.test(record?.etag) ||
      !order.every((k) => /^[a-zA-Z0-9_-]{32}$/.test(target[k])) ||
      ![
        "account",
        "table",
        "catalog",
        "revision",
        "stream",
        "pipeline",
        "sink",
        "bucket",
        "namespaceId",
        "tableId",
        "credentialId",
      ].every((k) => target[k] && target[k] === drain[k]) ||
      grant?.action !== "remove-writers" ||
      !isDeepStrictEqual(grant.scope, scope) ||
      !Number.isSafeInteger(now) ||
      !Number.isSafeInteger(grant.expires) ||
      !Number.isSafeInteger(drain.checked) ||
      now < drain.checked ||
      now >= grant.expires
    )
      throw Error("Missing writer removal authority");
    return now;
  };
  authorize();
  const path = "daily/v1/writer-removal/" + table;
  const inspect = async () => {
    const resources = readCloudflare(read);
    const residual = { ...resources };
    const present = [];
    for (const kind of order) {
      const items = resources[kind + "s"];
      const found = items.filter((item) => item.id === target[kind]);
      if (found.length > 1) throw Error("Ambiguous writer");
      if (found.length) {
        const item = found[0];
        if (
          kind === "stream" &&
          (item.http?.enabled !== false ||
            item.worker_binding?.enabled !== false)
        )
          throw Error("Stream reopened");
        if (
          kind === "sink" &&
          (item.config?.bucket !== target.bucket ||
            item.config?.table_name !== table ||
            item.config?.namespace !== "tpr")
        )
          throw Error("Changed sink");
        present.push(kind);
      }
      residual[kind + "s"] = items.filter((item) => item.id !== target[kind]);
    }
    if (
      writerState(residual, target) !== "sealed" ||
      !isDeepStrictEqual(order.slice(order.length - present.length), present) ||
      (present.length === order.length &&
        writerState(resources, target) !== "fenced")
    )
      throw Error("Unexpected writer inventory");
    checkPrivateBucket(target, read);
    if (writerReleases(target, readReleases(read)) !== drain.writerVersions)
      throw Error("Changed releases");
    const snapshot = inspectCatalog(target, read);
    const listing = await catalogFiles(
      bucket,
      target,
      snapshot.dataFiles,
      snapshot.rows === 0,
    );
    if (
      snapshot.rows !== drain.rows ||
      hash(listing.manifest) !== drain.manifestDigest ||
      listing.newestUpload !== drain.newestUpload ||
      (await readDelivery(state, table)).versions.join("/") !==
        drain.journalVersions ||
      (await state.get("daily/v1/fence/" + table))?.etag !==
        drain.fenceVersion ||
      (await state.get("daily/v1/committed/" + table))?.etag !==
        drain.deliveryProof.observationVersion ||
      (await state.get(key))?.etag !== record.etag
    )
      throw Error("Writer removal evidence changed");
    return order.length - present.length;
  };
  let saved = await state.get(path);
  if (!saved) {
    const proof = await recordDrain(options, target);
    if (
      proof.phase !== "before-removal" ||
      proof.etag !== record.etag ||
      (await inspect()) !== 0
    )
      throw Error("Writer drain unconfirmed");
  } else checkOtherWorkers([target], read);
  let step = 0;
  if (saved) {
    const intent = await saved.json();
    if (
      !saved.etag ||
      !isDeepStrictEqual(intent.scope, scope) ||
      !order.includes(intent.kind) ||
      !Number.isSafeInteger(intent.started) ||
      intent.started < drain.checked ||
      intent.started > authorize()
    )
      throw Error("Changed writer removal claim");
    step = order.indexOf(intent.kind) + 1;
    if ((await inspect()) !== step)
      throw Error("Unconfirmed removal. Inspect before retrying");
  }
  for (; step < order.length; step++) {
    const kind = order[step];
    const intent = { scope, kind, started: authorize() };
    const next = await state.put(path, JSON.stringify(intent), {
      onlyIf: saved ? { etagMatches: saved.etag } : { etagDoesNotMatch: "*" },
    });
    if (!next?.etag || (await state.get(path))?.etag !== next.etag)
      throw Error("Concurrent writer removal");
    saved = next;
    if ((await inspect()) !== step) throw Error("Changed writer inventory");
    authorize();
    try {
      await update(
        "pipelines",
        ...(kind === "pipeline" ? [] : [kind + "s"]),
        "delete",
        target[kind],
      );
    } catch {
      throw Error("Unconfirmed removal. Inspect before retrying");
    }
    if ((await inspect()) !== step + 1)
      throw Error("Writer removal unconfirmed");
  }
  return { phase: "sealed", table, drainVersion: record.etag };
}
