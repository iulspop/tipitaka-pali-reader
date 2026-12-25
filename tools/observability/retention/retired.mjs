import { minimumRawDays } from "../ingest/rotation.mjs";
import { validManifest, verifyPage } from "./object-manifest.mjs";
// Runs only after an isolated weekly catalog is retired. No catalog write
// privilege, no bucket discovery, no public endpoint, no writer bindings.
import { tableRange, weeklyBucket } from "../ingest/rotation.mjs";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const day = 86400000;
// A newly replaced object must stay protected throughout a deletion claim.
// The rule covers only the detached Iceberg prefix, never the review marker.
export function replacementRule(prefix) {
  return {
    id: "protect-new-retirement-objects",
    prefix,
    enabled: true,
    condition: { type: "Age", maxAgeSeconds: day / 1000 },
  };
}
async function checkDetached(env, bucket) {
  if (!/^[a-f0-9]{32}$/.test(env.ACCOUNT) || !env.INSPECT_TOKEN)
    throw Error("missing inspection credential");
  const get = async (path, field) => {
    const response = await fetch(
      "https://api.cloudflare.com/client/v4/accounts/" + env.ACCOUNT + path,
      {
        headers: { Authorization: "Bearer " + env.INSPECT_TOKEN },
        redirect: "manual",
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!response.ok) throw Error("inventory unavailable");
    const body = await response.json();
    const items = field ? body.result?.[field] : body.result;
    if (body.success !== true || !Array.isArray(items))
      throw Error("inventory unavailable");
    if (
      body.result_info &&
      (body.result_info.total_count !== items.length ||
        body.result_info.total_pages > 1 ||
        body.result_info.cursor)
    )
      throw Error("partial inventory");
    return items;
  };
  const sinks = await get("/pipelines/v1/sinks?per_page=100");
  if (
    sinks.length >= 100 ||
    sinks.some((sink) => !sink.config?.bucket || sink.config.bucket === bucket)
  )
    throw Error("writer or unknown sink");
  const catalogs = await get("/basin-catalog", "warehouses");
  if (
    catalogs.some(
      (c) => !c.bucket || c.bucket === bucket || c.id === env.CATALOG_ID,
    )
  )
    throw Error("catalog still attached or unknown");
  if (env.STAGE === "production") {
    const expected = replacementRule(
      "__r2_data_catalog/" + env.NAMESPACE_ID + "/" + env.TABLE_ID + "/",
    );
    const rules = await get("/r2/buckets/" + bucket + "/lock", "rules");
    const [rule] = rules;
    if (
      rules.length !== 1 ||
      rule?.id !== expected.id ||
      rule.enabled !== true ||
      rule.prefix !== expected.prefix ||
      rule.condition?.type !== expected.condition.type ||
      rule.condition.maxAgeSeconds !== expected.condition.maxAgeSeconds
    )
      throw Error("Missing or conflicting replacement protection");
  }
}

export function retirementTarget(env, now) {
  const bucket = weeklyBucket(env.STAGE, env.TABLE);
  const { start, deadline } = tableRange(env.TABLE);
  // Wait for the newest verified receipt to age out. The provisioning
  // job seals the destination and records the original immutable table path.
  if (
    !Number.isSafeInteger(now) ||
    now < start + minimumRawDays * day ||
    env.BUCKET !== bucket ||
    ![env.CATALOG_ID, env.NAMESPACE_ID, env.TABLE_ID].every(
      (v) => typeof v === "string" && uuid.test(v),
    )
  )
    throw Error("invalid retirement boundary");
  const prefix =
    "__r2_data_catalog/" + env.NAMESPACE_ID + "/" + env.TABLE_ID + "/";
  return { bucket, prefix, deadline };
}

export function validateProof(env, proof, now) {
  const { bucket, prefix } = retirementTarget(env, now);
  const { start, end } = tableRange(env.TABLE);
  if (
    proof?.bucket !== bucket ||
    !proof.revision ||
    typeof proof.revision !== "string" ||
    proof.revision !== env.REVISION ||
    proof.account !== env.ACCOUNT ||
    proof.catalog !== env.CATALOG_ID ||
    proof.prefix !== prefix ||
    proof.writers !== 0 ||
    proof.drained !== true ||
    !Number.isSafeInteger(proof.detached) ||
    proof.detached < end ||
    proof.detached > now ||
    (proof.emptyVerified === true
      ? proof.rows !== 0 ||
        proof.newest !== null ||
        proof.detached < start + minimumRawDays * day
      : proof.rows === 0 ||
        !Number.isSafeInteger(proof.newest) ||
        proof.newest < start ||
        proof.newest >= end ||
        proof.detached - proof.newest < minimumRawDays * day) ||
    !Number.isSafeInteger(proof.removed) ||
    proof.removed < 0
  )
    throw Error("missing retirement evidence");
}

// The approved handoff lives independently of the mutable sweep cursor.
// A matching marker alone cannot establish that the catalog was detached.
async function confirmHandoff(env, proof) {
  if (env.STAGE !== "production") return;
  const version = env.HANDOFF_VERSION;
  const record = await env.STATE.get("handoff/v1/" + env.BUCKET);
  if (
    typeof version !== "string" ||
    !/^[a-f0-9]{32}$/.test(version) ||
    proof.intentVersion !== version ||
    record?.etag !== version
  )
    throw Error("Missing or changed handoff");
  const intent = await record.json();
  if (
    intent?.phase !== "detached" ||
    intent.stage !== env.STAGE ||
    intent.table !== env.TABLE ||
    intent.tableId !== env.TABLE_ID ||
    intent.namespaceId !== env.NAMESPACE_ID ||
    [
      "account",
      "bucket",
      "catalog",
      "revision",
      "prefix",
      "newest",
      "detached",
    ].some((k) => intent[k] !== proof[k]) ||
    !Number.isSafeInteger(intent.started) ||
    intent.started > proof.detached ||
    !Number.isSafeInteger(intent.rows) ||
    intent.rows < 0 ||
    !Number.isSafeInteger(intent.objects) ||
    intent.objects < 1 ||
    !validManifest(intent) ||
    !Number.isSafeInteger(intent.newestUpload) ||
    intent.newestUpload <= 0 ||
    intent.newestUpload + day > intent.started ||
    (intent.rows === 0) !== (proof.emptyVerified === true) ||
    intent.emptyVerified !== proof.emptyVerified ||
    !["stream", "pipeline", "sink"].every(
      (k) => typeof intent[k] === "string" && intent[k].trim(),
    ) ||
    !/^[a-f0-9]{32}$/.test(intent.credentialId) ||
    !/^[a-f0-9]{32}$/.test(intent.drainVersion) ||
    typeof intent.journalVersions !== "string" ||
    !/^[a-f0-9]{32}(?:\/[a-f0-9]{32}){4}$/.test(intent.journalVersions) ||
    typeof intent.writerVersions !== "string" ||
    intent.writerVersions.split("/").length !== 3 ||
    !intent.writerVersions.split("/").every((id) => uuid.test(id))
  )
    throw Error("Inconsistent detached handoff");
  return intent;
}

// Explicit maintenance step, never invoked by the scheduled sweeper.
// A catalog-specific object must independently identify the binding before
// its first marker is written. Empty buckets require separate review.
export async function initializeSweep(env, proof, clock = Date.now) {
  const now = clock();
  const { bucket, prefix } = retirementTarget(env, now);
  const until = Number(env.STOP_AT);
  let previous = now;
  function checkTime() {
    const at = clock();
    if (
      env.STAGE !== "production" ||
      env.RETIRE !== "1" ||
      !Number.isSafeInteger(until) ||
      until - now > day ||
      !Number.isSafeInteger(at) ||
      at < previous ||
      at >= until
    )
      throw Error("invalid maintenance window");
    previous = at;
  }
  checkTime();
  validateProof(env, proof, now);
  const marker = {
    account: proof.account,
    bucket,
    catalog: proof.catalog,
    prefix,
    revision: proof.revision,
    intentVersion: proof.intentVersion,
  };
  const initial = {
    ...marker,
    newest: proof.newest,
    detached: proof.detached,
    writers: 0,
    drained: true,
    removed: 0,
    ...(proof.emptyVerified === true ? { rows: 0, emptyVerified: true } : {}),
  };
  const key = "retired/" + bucket;
  async function guard() {
    await checkDetached(env, bucket);
    await confirmHandoff(env, initial);
    checkTime();
  }
  async function matches(store, name, expected) {
    const object = await store.get(name);
    if (!object) return false;
    const value = await object.json();
    if (!Object.keys(expected).every((k) => value?.[k] === expected[k]))
      throw Error("conflicting retirement state");
    return true;
  }
  const create = { onlyIf: { etagDoesNotMatch: "*" } };
  await guard();
  if (!(await matches(env.RETIRED, "retirement.json", marker))) {
    if (await env.STATE.get(key)) throw Error("missing original marker");
    const page = await env.RETIRED.list({ limit: 500 });
    if (
      !Array.isArray(page.objects) ||
      !page.objects.length ||
      page.objects.some((o) => !o.key.startsWith(prefix))
    )
      throw Error("unconfirmed retirement binding");
    await guard();
    await env.RETIRED.put("retirement.json", JSON.stringify(marker), create);
  }
  await guard();
  if (!(await matches(env.RETIRED, "retirement.json", marker)))
    throw Error("missing retirement marker");
  checkTime();
  await env.STATE.put(key, JSON.stringify(initial), create);
  const saved = await (await env.STATE.get(key))?.json();
  validateProof(env, saved, now);
  await confirmHandoff(env, saved);
  checkTime();
  return saved;
}

export async function retire(env, clock = Date.now) {
  if (env.RETIRE !== "1") return;
  const readTime = typeof clock === "function" ? clock : () => clock;
  const now = readTime();
  const { bucket, prefix } = retirementTarget(env, now);
  let previous = now;
  const authorizedTime = () => {
    const at = readTime();
    if (!Number.isSafeInteger(at) || at < previous)
      throw Error("invalid maintenance clock");
    previous = at;
    if (env.STAGE === "production" || env.STOP_AT !== undefined) {
      const until = Number(env.STOP_AT);
      if (!Number.isSafeInteger(until) || until <= at || until - at > day)
        throw Error("invalid maintenance window");
    }
    return at;
  };
  authorizedTime();
  const key = "retired/" + bucket;
  const record = await env.STATE.get(key);
  const proof = await record?.json();
  validateProof(env, proof, now);
  const intent = await confirmHandoff(env, proof);
  // Written only after catalog removal. A wrong/empty binding cannot certify
  // deletion. The marker contains no reader data and survives verification.
  const marker = await env.RETIRED.get("retirement.json");
  const target = await marker?.json();
  if (
    target?.bucket !== bucket ||
    (env.STAGE === "production" &&
      target.intentVersion !== proof.intentVersion) ||
    target.catalog !== proof.catalog ||
    target.revision !== proof.revision ||
    target.account !== proof.account ||
    target.prefix !== prefix
  )
    throw Error("wrong retirement binding");
  await checkDetached(env, bucket);
  // Re-read the first page on every pass. Lost replies cannot skip files.
  const page = await env.RETIRED.list({ limit: 500 });
  if (
    typeof page.truncated !== "boolean" ||
    !Array.isArray(page.objects) ||
    (!page.objects.length && page.truncated) ||
    page.objects.some(
      (o) => o.key !== "retirement.json" && !o.key.startsWith(prefix),
    )
  )
    throw Error("unexpected inventory");
  const keys = page.objects
    .map((o) => o.key)
    .filter((k) => k !== "retirement.json");
  let etag = record.etag;
  const checkpoint = async (value) => {
    if (!etag) throw Error("missing retirement version");
    authorizedTime();
    const saved = await env.STATE.put(key, JSON.stringify(value), {
      onlyIf: { etagMatches: etag },
    });
    if (!saved?.etag) throw Error("retirement changed");
    etag = saved.etag;
  };
  const confirmMarker = async () => {
    await confirmHandoff(env, proof);
    if (
      !marker.etag ||
      (await env.RETIRED.get("retirement.json"))?.etag !== marker.etag
    )
      throw Error("retirement marker changed");
  };
  if (proof.reopened) throw Error("retirement requires manual review");
  let verifiedPage;
  if (keys.length) {
    if (proof.verified) {
      await confirmMarker();
      await checkpoint({
        ...proof,
        verified: null,
        reopened: authorizedTime(),
      });
      throw Error("objects returned after retirement");
    }
    if (
      proof.emptyVerified === true &&
      page.objects.some(
        ({ key }) =>
          key !== "retirement.json" &&
          (!key.startsWith(prefix + "metadata/") || key.endsWith(".parquet")),
      )
    )
      throw Error("Unexpected data in empty catalog");
    // A timed-out pass can be resumed from a fresh listing. Never advance
    // an offset or assume how many deletes succeeded after a lost response.
    if (proof.pending && now < proof.pending.until)
      throw Error("retirement already in progress");
    if (intent) verifiedPage = await verifyPage(intent, proof, page);
    const leaseEnd = authorizedTime() + 240000;
    await checkpoint({
      ...proof,
      pending: {
        id: crypto.randomUUID(),
        until: leaseEnd,
        count: verifiedPage
          ? Math.max(
              proof.pending?.count ?? 0,
              verifiedPage.processed - (proof.processed ?? proof.removed),
            )
          : keys.length,
      },
    });
    await checkDetached(env, bucket);
    await confirmMarker();
    if ((await env.STATE.get(key))?.etag !== etag)
      throw Error("retirement changed");
    if (intent) {
      const fresh = await env.RETIRED.list({ limit: 500 });
      if (
        fresh.truncated !== page.truncated ||
        (await verifyPage(intent, proof, fresh)).hashes !== verifiedPage.hashes
      )
        throw Error("Retirement listing changed during claim");
    }
    if (authorizedTime() >= leaseEnd) throw Error("retirement claim expired");
    await env.RETIRED.delete(keys);
  }
  const remaining = await env.RETIRED.list({ limit: 2 });
  if (
    !Array.isArray(remaining.objects) ||
    typeof remaining.truncated !== "boolean" ||
    (remaining.truncated && !remaining.objects.length)
  )
    throw Error("unconfirmed inventory");
  if (intent && remaining.objects.some((o) => keys.includes(o.key)))
    throw Error("Retirement object remained after deletion");
  const empty =
    !remaining.truncated &&
    remaining.objects.length === 1 &&
    remaining.objects[0].key === "retirement.json";
  if (!remaining.objects.length || (!empty && !keys.length))
    throw Error("unconfirmed inventory");
  if (intent && !keys.length)
    verifiedPage = await verifyPage(intent, proof, page);
  if (intent && empty && verifiedPage.processed !== intent.objects)
    throw Error("Incomplete retirement inventory");
  if (empty) await checkDetached(env, bucket);
  await confirmMarker();
  // Classification against the physical deadline depends on observed absence,
  // even when a sweep starts before midnight and its last check finishes later.
  const checked = authorizedTime();
  // A completed review pins this exact ETag. A subsequent empty sweep
  // still checks for replacement objects, but must not invalidate the review.
  if (empty && proof.verified && !proof.pending) {
    if ((await env.STATE.get(key))?.etag !== etag)
      throw Error("retirement changed");
    return proof;
  }
  const updated = {
    ...proof,
    checked,
    removed: proof.removed + keys.length,
    ...(verifiedPage ? { processed: verifiedPage.processed } : {}),
    verified: empty ? proof.verified || checked : null,
  };
  delete updated.pending;
  if (proof.pending) updated.removalCountIncomplete = true;
  await checkpoint(updated);
  return updated;
}
export default {
  async scheduled(_event, env) {
    if (env.STAGE === "production" && env.RETIRE === "1") {
      const until = Number(env.STOP_AT);
      if (!Number.isSafeInteger(until) || until - Date.now() > 86400000)
        throw Error("invalid maintenance window");
      if (Date.now() >= until) return;
      // Keep checking for objects reappearing throughout the bounded window.
    }
    await retire(env);
  },
  fetch() {
    return new Response(null, { status: 404 });
  },
};
