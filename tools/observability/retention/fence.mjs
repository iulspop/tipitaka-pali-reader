import { checkOtherWorkers } from "./account-writers.mjs";
// Local maintenance process only. Disable ingestion on the retired stream.
// Leave its pipeline and sink running until committed receipts reconcile.
import { isDeepStrictEqual } from "node:util";
import { receiptSlice, tableRange } from "../ingest/rotation.mjs";
import { readDelivery } from "../ingest/delivery.mjs";
import { readCommand, readCloudflare } from "../rollout/inventory.mjs";
import { readReleases } from "../rollout/versions.mjs";
import { checkPrivateBucket, writerState } from "./catalog.mjs";
import { writerReleases } from "./sealed.mjs";

export async function fenceStream({
  env,
  target,
  grant,
  clock = Date.now,
  read = readCommand,
  update = readCommand,
}) {
  const { table, account, stream, bucket, pipeline, sink, catalog } = target;
  const { start } = tableRange(table);
  const slice = receiptSlice(env, start);
  const scope = {
    table,
    account,
    stream,
    bucket,
    pipeline,
    sink,
    catalog,
    close: slice.end,
  };
  const authorize = () => {
    const now = clock();
    if (
      !Number.isSafeInteger(now) ||
      slice.name !== table ||
      now < slice.end ||
      env.ACCOUNT !== account ||
      env.STAGE !== "production" ||
      target.stage !== "production" ||
      !/^[a-f0-9]{32}$/.test(account) ||
      !/^[a-zA-Z0-9_-]{32}$/.test(stream) ||
      grant?.action !== "disable-ingestion" ||
      !isDeepStrictEqual(grant.scope, scope) ||
      !Number.isSafeInteger(grant.expires) ||
      grant.expires <= now
    )
      throw Error("Missing authority for closed stream");
    return now;
  };
  authorize();
  const key = "daily/v1/fence/" + table;
  const inspect = async () => {
    const phase = writerState(readCloudflare(read), target);
    if (!["writing", "fenced"].includes(phase))
      throw Error("Original pipeline unavailable");
    checkPrivateBucket(target, read);
    const writerVersions = writerReleases(target, readReleases(read));
    const journal = await readDelivery(env.STATE, table);
    const journalVersions = journal.versions.join("/");
    return { phase, writerVersions, journalVersions };
  };
  checkOtherWorkers([target], read);
  const first = await inspect();
  const expected = {
    version: 1,
    ...scope,
    writerVersions: first.writerVersions,
    journalVersions: first.journalVersions,
  };
  const prior = await env.STATE.get(key);
  if (!prior) {
    if (first.phase !== "writing")
      throw Error("Stream fenced without recorded intent");
    const intent = { ...expected, phase: "intent", started: authorize() };
    const saved = await env.STATE.put(key, JSON.stringify(intent), {
      onlyIf: { etagDoesNotMatch: "*" },
    });
    if (!saved?.etag) throw Error("Concurrent fence intent");
  }
  const record = await env.STATE.get(key);
  if (!record?.etag) throw Error("Missing fence intent");
  const { phase, started, checked, ...scopeSaved } = await record.json();
  if (
    !isDeepStrictEqual(expected, scopeSaved) ||
    !Number.isSafeInteger(started) ||
    started < slice.end ||
    started > authorize() ||
    !["intent", "fenced"].includes(phase)
  )
    throw Error("Stream fence scope changed");
  if (phase === "fenced") {
    if (
      first.phase !== "fenced" ||
      !Number.isSafeInteger(checked) ||
      checked < started ||
      checked > authorize()
    )
      throw Error("Stream reopened or invalid fence time");
    return { phase, checked };
  }
  if (first.phase === "writing") {
    if (prior)
      throw Error("Unconfirmed stream update. Inspect before retrying");
    if (
      !isDeepStrictEqual(await inspect(), first) ||
      (await env.STATE.get(key))?.etag !== record.etag
    )
      throw Error("Stream changed before fence");
    authorize();
    try {
      await update(
        "pipelines",
        "streams",
        "update",
        stream,
        "--http-authentication=true",
        "--http-enabled=false",
        "--worker-binding-enabled=false",
      );
    } catch {
      throw Error("Unconfirmed stream update. Inspect before retrying");
    }
  }
  if (!isDeepStrictEqual(await inspect(), { ...first, phase: "fenced" }))
    throw Error("Unconfirmed stream fence");
  const confirmed = { phase: "fenced", checked: authorize() };
  const saved = await env.STATE.put(
    key,
    JSON.stringify({ ...expected, started, ...confirmed }),
    { onlyIf: { etagMatches: record.etag } },
  );
  if (!saved?.etag) throw Error("Concurrent fence confirmation");
  return confirmed;
}
