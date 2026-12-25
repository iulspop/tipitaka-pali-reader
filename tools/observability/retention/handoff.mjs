import { validManifest } from "./object-manifest.mjs";
// The maintenance process owns these capabilities. The reader, dashboard and
// residual sweeper never receive the catalog mutation capability.
import { retirementWindow } from "./window.mjs";
import { retirementTarget, validateProof } from "./retired.mjs";

const fields = [
  "account",
  "bucket",
  "catalog",
  "namespaceId",
  "tableId",
  "table",
  "revision",
];
const productionFields = ["stream", "pipeline", "sink", "credentialId"];
function pinned(scope, target) {
  return (
    target.stage !== "production" ||
    (typeof target.credentialId === "string" &&
      /^[a-f0-9]{32}$/.test(target.credentialId) &&
      productionFields.every(
        (k) =>
          typeof target[k] === "string" &&
          target[k].trim() &&
          scope?.[k] === target[k],
      ))
  );
}
const same = (a, b, keys = fields) => keys.every((k) => a?.[k] === b[k]);

function verifiedWriters(scope, target) {
  if (target.stage !== "production") return true;
  const ids = scope?.writerVersions;
  return (
    validManifest(scope) &&
    Number.isSafeInteger(scope.newestUpload) &&
    scope.newestUpload > 0 &&
    /^[a-f0-9]{32}$/.test(scope?.drainVersion) &&
    typeof scope?.journalVersions === "string" &&
    /^[a-f0-9]{32}(?:\/[a-f0-9]{32}){4}$/.test(scope.journalVersions) &&
    typeof ids === "string" &&
    ids.split("/").length === 3 &&
    ids
      .split("/")
      .every((id) => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id))
  );
}

function bindings(target) {
  const env = {
    STAGE: target.stage,
    ACCOUNT: target.account,
    TABLE: target.table,
    BUCKET: target.bucket,
    CATALOG_ID: target.catalog,
    REVISION: target.revision,
    NAMESPACE_ID: target.namespaceId,
    TABLE_ID: target.tableId,
  };
  if (
    typeof env.ACCOUNT !== "string" ||
    !/^[a-f0-9]{32}$/.test(env.ACCOUNT) ||
    typeof env.REVISION !== "string" ||
    !env.REVISION.trim()
  )
    throw Error("Invalid maintenance scope");
  return env;
}

export function planHandoff(target, snapshot, now = Date.now()) {
  const env = bindings(target);
  if (
    !same(snapshot, target) ||
    !pinned(snapshot, target) ||
    !verifiedWriters(snapshot, target) ||
    snapshot.namespace !== "tpr" ||
    snapshot.present !== true ||
    snapshot.isolated !== true ||
    snapshot.private !== true ||
    snapshot.schemaVerified !== true ||
    snapshot.reconciled !== true
  )
    throw Error("Unverified handoff target");
  const window = retirementWindow(snapshot, now);
  if (
    !snapshot.objects ||
    (snapshot.rows === 0 &&
      !(
        snapshot.emptyVerified === true &&
        snapshot.emptyHistory === true &&
        snapshot.dataFiles === 0
      ))
  )
    throw Error("Empty inventory requires review");
  retirementTarget(env, window.deadline);
  return { env, window };
}

// detachIfCurrent must enforce the exact revision and writer fence atomically.
// Without that capability, this module can only prepare a read-only plan.
// Re-entry after an ambiguous reply is inspection-only until proof is available.
export async function handoff({
  target,
  grant,
  ledger,
  control,
  clock = Date.now,
}) {
  const checkGrant = () => {
    const now = clock();
    if (
      !Number.isSafeInteger(now) ||
      !same(grant, target) ||
      !pinned(grant, target) ||
      grant.stage !== target.stage ||
      grant.action !== "detach" ||
      !Number.isSafeInteger(grant.expires) ||
      now >= grant.expires
    )
      throw Error("Missing or expired maintenance authority");
    return now;
  };
  retirementTarget(bindings(target), checkGrant());
  const key = "handoff/v1/" + target.bucket;
  const saved = await ledger.get(key);
  let intent = await saved?.json(),
    etag = saved?.etag;
  const write = async (value) => {
    const result = await ledger.put(key, JSON.stringify(value), {
      onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: "*" },
    });
    if (!result?.etag) throw Error("Concurrent maintenance");
    etag = result.etag;
    intent = value;
  };
  if (!saved) {
    const first = await control.inspect(target);
    const { env, window } = planHandoff(target, first, checkGrant());
    if (window.status !== "eligible") throw Error("Unsafe retirement window");
    if (typeof control.detachIfCurrent !== "function")
      throw Error("Missing fenced detach");
    const authorization = await control.beforeIntent?.(
      first,
      Math.min(grant.expires, window.deadline - window.requiredMs),
    );
    const { prefix } = retirementTarget(env, checkGrant());
    const keys =
      target.stage === "production" ? fields.concat(productionFields) : fields;
    const scope = Object.fromEntries(keys.map((k) => [k, target[k]]));
    await write({
      ...scope,
      ...(authorization?.readCredentialId
        ? { readCredentialId: authorization.readCredentialId }
        : {}),
      stage: target.stage,
      prefix,
      phase: "intent",
      started: checkGrant(),
      newest: first.newest,
      sealed: first.sealed,
      allOrigins: first.allOrigins,
      completeListing: first.completeListing,
      confirmedRevision: first.confirmedRevision,
      timings: first.timings,
      reconciled: first.reconciled,
      emptyHistory: first.emptyHistory,
      dataFiles: first.dataFiles,
      rows: first.rows,
      ...(first.drainVersion ? { drainVersion: first.drainVersion } : {}),
      ...(first.journalVersions
        ? { journalVersions: first.journalVersions }
        : {}),
      ...(first.writerVersions ? { writerVersions: first.writerVersions } : {}),
      ...(first.rows === 0 ? { emptyVerified: true } : {}),
      objects: first.objects,
      manifest: first.manifest,
      newestUpload: first.newestUpload,
    });
    const current = await control.inspect(target);
    const fresh = planHandoff(target, current, checkGrant());
    if (
      !same(current, intent, [
        "newest",
        "rows",
        "objects",
        "manifest",
        "newestUpload",
        "writerVersions",
        "journalVersions",
        "drainVersion",
      ]) ||
      fresh.window.status !== "eligible" ||
      (await ledger.get(key))?.etag !== etag
    )
      throw Error("Inventory changed");
    const expires = Math.min(
      grant.expires,
      fresh.window.deadline - fresh.window.requiredMs,
    );
    if (checkGrant() >= expires) throw Error("Insufficient remaining time");
    await control.detachIfCurrent(target, {
      expires,
      etag,
      writerVersions: intent.writerVersions,
      journalVersions: intent.journalVersions,
      drainVersion: intent.drainVersion,
      newest: intent.newest,
      rows: intent.rows,
      objects: intent.objects,
      manifest: intent.manifest,
      newestUpload: intent.newestUpload,
    });
  }
  if (
    !etag ||
    !same(intent, target) ||
    !pinned(intent, target) ||
    !verifiedWriters(intent, target) ||
    intent.stage !== target.stage ||
    !["intent", "detached"].includes(intent.phase)
  )
    throw Error("Invalid handoff record");
  const evidence = await control.verifyDetached(target);
  const now = checkGrant();
  if (
    !same(evidence, target) ||
    !pinned(evidence, target) ||
    evidence.catalogAbsent !== true ||
    evidence.historyAbsent !== true ||
    evidence.writers !== 0 ||
    evidence.drained !== true ||
    evidence.completeListing !== true ||
    !Number.isSafeInteger(intent.started) ||
    !(evidence.detached >= intent.started) ||
    (intent.phase === "detached" && intent.detached !== evidence.detached)
  )
    throw Error("Detachment unconfirmed");
  const proof = {
    account: intent.account,
    bucket: intent.bucket,
    catalog: intent.catalog,
    prefix: intent.prefix,
    revision: intent.revision,
    newest: intent.newest,
    ...(intent.rows === 0 && intent.emptyVerified === true
      ? { rows: 0, emptyVerified: true }
      : {}),
    detached: evidence.detached,
    writers: 0,
    drained: true,
    removed: 0,
  };
  validateProof(bindings(target), proof, now);
  if (intent.phase === "intent")
    await write({ ...intent, phase: "detached", detached: evidence.detached });
  // The independent sweeper still needs its own marker and inventory checks.
  // Never reset its removal counters on retry.
  if (target.stage === "production") proof.intentVersion = etag;
  return { phase: "detached", proof };
}

// Called by an independent read-only reviewer after the temporary mutation
// credential has been revoked. Never substitute the detach response for a
// complete absence check. A later review always rechecks live evidence.
export async function reviewHandoff({
  target,
  ledger,
  reviewer,
  clock = Date.now,
}) {
  const now = clock(),
    env = bindings(target);
  const { bucket, deadline, prefix } = retirementTarget(env, now);
  const key = "handoff/v1/" + bucket,
    sweepKey = "retired/" + bucket;
  const intentObject = await ledger.get(key);
  const intent = await intentObject?.json();
  const sweepObject = await ledger.get(sweepKey);
  const sweep = await sweepObject?.json();
  validateProof(env, sweep, now);
  if (
    !intentObject?.etag ||
    !sweepObject?.etag ||
    (target.stage === "production" &&
      sweep.intentVersion !== intentObject.etag) ||
    !same(intent, target) ||
    !pinned(intent, target) ||
    !verifiedWriters(intent, target) ||
    intent.stage !== target.stage ||
    intent.phase !== "detached" ||
    intent.prefix !== prefix ||
    intent.newest !== sweep.newest ||
    (sweep.emptyVerified === true &&
      (intent.rows !== 0 || intent.emptyVerified !== true)) ||
    intent.detached !== sweep.detached ||
    sweep.pending ||
    !Number.isSafeInteger(sweep.verified) ||
    !Number.isSafeInteger(sweep.checked) ||
    sweep.verified < sweep.detached ||
    sweep.verified > sweep.checked ||
    sweep.checked > now
  )
    throw Error("Missing or inconsistent sweep evidence");
  const reviewKey = "handoff-review/v1/" + bucket;
  const previous = await ledger.get(reviewKey);
  const prior = await previous?.json();
  if (
    previous &&
    (!previous.etag ||
      prior?.revision !== intent.revision ||
      prior?.bucket !== bucket ||
      prior?.detached !== intent.detached ||
      !Number.isSafeInteger(prior.checked) ||
      prior.checked > now)
  )
    throw Error("Conflicting review checkpoint");
  // A failed or interrupted refresh must not keep advertising a successful
  // review after a writer or residual object reappears. Keep its evidence.
  let expected = previous?.etag;
  if (prior?.phase === "verified") {
    const pending = await ledger.put(
      reviewKey,
      JSON.stringify({ ...prior, phase: "rechecking", recheckingAt: now }),
      { onlyIf: { etagMatches: expected } },
    );
    if (!pending?.etag) throw Error("Concurrent retirement review");
    expected = pending.etag;
  }
  const evidence = await reviewer.inventory(target, intent.readCredentialId);
  if (
    !same(evidence, target) ||
    !pinned(evidence, target) ||
    evidence.catalogAbsent !== true ||
    evidence.historyAbsent !== true ||
    evidence.writers !== 0 ||
    evidence.completeListing !== true ||
    evidence.objectsRemaining !== 0 ||
    evidence.markerVerified !== true ||
    evidence.accessRevoked !== true ||
    evidence.readCredentialId !== intent.readCredentialId ||
    !Number.isSafeInteger(evidence.checked) ||
    evidence.checked < now ||
    evidence.checked > clock() ||
    (await ledger.get(key))?.etag !== intentObject.etag ||
    (await ledger.get(sweepKey))?.etag !== sweepObject.etag
  )
    throw Error("Final inventory unconfirmed");
  const result = {
    bucket,
    revision: intent.revision,
    phase: "verified",
    detached: intent.detached,
    verified: sweep.verified,
    checked: evidence.checked,
    deadline,
    onTime: sweep.verified <= deadline,
    objectsRemaining: 0,
    removed: sweep.removalCountIncomplete ? null : sweep.removed,
    accessRevoked: true,
  };
  // Historical evidence is bound to the inspected ledger versions. Always
  // fetch fresh external inventory, including on a retry after a lost reply.
  const record = {
    ...result,
    intentVersion: intentObject.etag,
    sweepVersion: sweepObject.etag,
  };
  const saved = await ledger.put(reviewKey, JSON.stringify(record), {
    onlyIf: expected ? { etagMatches: expected } : { etagDoesNotMatch: "*" },
  });
  if (
    !saved?.etag ||
    (await ledger.get(reviewKey))?.etag !== saved.etag ||
    (await ledger.get(key))?.etag !== record.intentVersion ||
    (await ledger.get(sweepKey))?.etag !== record.sweepVersion
  )
    throw Error("Concurrent retirement review");
  return result;
}
