// Local operator only. Disable stops catalog writes. Do not remove metadata
// until the inactive catalog still proves the original revision and files.
// No automatic retry of either POST, including after an ambiguous reply.
import { checkMaintenanceRead } from "./read-access.mjs";
import { queuedAt } from "./weekly.mjs";
import { checkCompetingTokens } from "./account-tokens.mjs";
import { checkExclusion, requestTimeout } from "./exclusion.mjs";
import { handoff } from "./handoff.mjs";
import { catalogFiles, sealedInspector, writerReleases } from "./sealed.mjs";
import {
  inspectCatalog,
  checkPrivateBucket,
  requireInactiveCatalog,
  writerState,
} from "./catalog.mjs";
import { checkOtherWorkers } from "./account-writers.mjs";
import { readCommand, readCloudflare } from "../rollout/inventory.mjs";
import { readReleases } from "../rollout/versions.mjs";
import { readDelivery } from "../ingest/delivery.mjs";

// Operator entry point for the Sunday schedule. The queue contains no
// target identifiers beyond table name and cannot supply the grant.
// Manual recovery still uses detachWeek to verify an existing intent.
export async function detachQueuedWeek(options) {
  const { env, target, clock = Date.now } = options;
  const queued = await queuedAt(env.STATE, target.table, clock());
  if (queued === null) throw Error("Weekly cleanup is not queued");
  return detachWeek({ ...options, queued });
}

export async function detachWeek(options) {
  const {
    target,
    ledger,
    grant,
    bucket,
    env,
    read = readCommand,
    clock = Date.now,
    maintenanceToken,
    maintenanceRequest = fetch,
  } = options;
  const { account, table, credentialId } = target;
  if (
    target.stage !== "production" ||
    env.STAGE !== target.stage ||
    env.ACCOUNT !== account ||
    !/^[a-f0-9]{32}$/.test(account) ||
    ledger === env.STATE
  )
    throw Error("Invalid maintenance context");
  const key = "handoff/v1/" + target.bucket;
  const removal = "catalog-removal/v1/" + target.bucket;
  const url = "https://api.cloudflare.com/client/v4/accounts/" + account;
  const path = "/basin-catalog/" + encodeURIComponent(target.bucket);
  const load = async () => {
    const record = await ledger.get(key);
    const intent = await record?.json();
    if (
      !record?.etag ||
      !["intent", "detached"].includes(intent?.phase) ||
      ![
        "account",
        "stage",
        "table",
        "bucket",
        "catalog",
        "revision",
        "namespaceId",
        "tableId",
        "stream",
        "pipeline",
        "sink",
        "credentialId",
      ].every((k) => target[k] && intent[k] === target[k])
    )
      throw Error("Missing pinned catalog intent");
    return { etag: record.etag, intent };
  };
  const unchanged = async ({ intent, etag }) => {
    const journal = await readDelivery(env.STATE, table);
    if (
      journal.versions.join("/") !== intent.journalVersions ||
      (await env.STATE.get("daily/v1/drain/" + table))?.etag !==
        intent.drainVersion ||
      (await ledger.get(key))?.etag !== etag
    )
      throw Error("Changed catalog evidence");
  };
  const check = (state, intent) => {
    const resources = readCloudflare(read);
    if (state === "inactive") requireInactiveCatalog(resources, target);
    else if (writerState(resources, target) !== state)
      throw Error("Unexpected catalog state");
    checkPrivateBucket(target, read);
    if (writerReleases(target, readReleases(read)) !== intent.writerVersions)
      throw Error("Release changed during detachment");
  };
  const files = async (intent) => {
    const listing = await catalogFiles(bucket, target, 0, intent.rows === 0);
    if (
      !["manifest", "objects", "newestUpload"].every(
        (k) => listing[k] === intent[k],
      )
    )
      throw Error("Catalog files changed during detachment");
  };
  async function call(endpoint, method) {
    try {
      const response = await maintenanceRequest(url + endpoint, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(requestTimeout),
        headers: { authorization: "Bearer " + maintenanceToken },
      });
      const reply = await response.json();
      if (!response.ok || reply.success !== true || reply.errors?.length)
        throw Error();
      return reply.result;
    } catch {
      throw Error("Catalog request unconfirmed. Inspect before recovery");
    }
  }
  async function checkToken(started, expires) {
    if (!maintenanceToken) throw Error("Missing maintenance credential");
    checkCompetingTokens(target, read, options.policyProfile);
    const token = await call("/tokens/verify", "GET");
    const now = clock();
    if (
      token?.id !== credentialId ||
      token.status !== "active" ||
      !(Date.parse(token.expires_on) >= expires) ||
      !Number.isSafeInteger(now) ||
      now < started ||
      now + requestTimeout >= expires
    )
      throw Error("Expired or mismatched maintenance credential");
  }
  const confirmQueue = async () => {
    if (
      options.queued !== undefined &&
      (await queuedAt(env.STATE, table, clock())) !== options.queued
    )
      throw Error("Weekly cleanup request changed");
  };
  const readCredentialId = env.SQL_TOKEN_ID;
  const inspect = sealedInspector(options);
  const control = {
    async beforeIntent(snapshot, expires) {
      await confirmQueue();
      await checkExclusion(options, snapshot.drainVersion, expires);
      await checkToken(clock(), expires);
      return { readCredentialId };
    },
    async inspect(scope) {
      if (env.SQL_TOKEN_ID !== readCredentialId)
        throw Error("Changed read credential");
      await checkMaintenanceRead(options);
      return inspect(scope);
    },
    async detachIfCurrent(_, claim) {
      const pinned = await load();
      const { intent, etag } = pinned;
      if (
        !maintenanceToken ||
        intent.phase !== "intent" ||
        claim.etag !== etag ||
        (await ledger.get(removal))
      )
        throw Error("Missing unique maintenance claim");
      const exclusive = () =>
        checkExclusion(options, intent.drainVersion, claim.expires);
      const authorize = () => checkToken(intent.started, claim.expires);
      // An approval fetch can stall. Recheck the target after it returns,
      // including the pinned revision, even if the warehouse ID is unchanged.
      const finalCheck = async (status, marker) => {
        await confirmQueue();
        await files(intent);
        await unchanged(pinned);
        if ((await ledger.get(removal))?.etag !== marker)
          throw Error("Lost catalog deletion claim");
        const catalog = inspectCatalog(target, read);
        if (
          catalog.rows !== intent.rows ||
          (catalog.rows === 0 && !catalog.emptyHistory)
        )
          throw Error("Catalog changed before mutation");
        const last = read("basin-catalog", "list");
        const matches = last?.warehouses?.filter(
          (c) => c.id === target.catalog || c.bucket === target.bucket,
        );
        const now = clock();
        if (
          matches?.length !== 1 ||
          matches[0].id !== target.catalog ||
          matches[0].bucket !== target.bucket ||
          matches[0].status !== status ||
          last.cursor ||
          last.truncated ||
          last.next_page_token ||
          last["next-page-token"] ||
          last.result_info?.cursor ||
          last.result_info?.total_pages > 1 ||
          (last.result_info?.total_count != null &&
            last.result_info.total_count !== last.warehouses.length) ||
          !Number.isSafeInteger(now) ||
          now < intent.started ||
          now + requestTimeout >= claim.expires
        )
          throw Error("Lost " + status + " catalog before mutation");
      };
      await unchanged(pinned);
      await authorize();
      await exclusive();
      await finalCheck("active");
      await call(path + "/disable", "POST");
      check("inactive", intent);
      checkOtherWorkers([target], read);
      // A disabled catalog is not a deleted one. If its revision cannot be
      // read, stop here and preserve the metadata for manual recovery.
      const catalog = inspectCatalog(target, read);
      if (
        catalog.rows !== intent.rows ||
        (catalog.rows === 0 && !catalog.emptyHistory)
      )
        throw Error("Inactive catalog changed");
      await files(intent);
      check("inactive", intent);
      await unchanged(pinned);
      await authorize();
      const planned = {
        intentVersion: etag,
        started: clock(),
        catalog: target.catalog,
      };
      const saved = await ledger.put(removal, JSON.stringify(planned), {
        onlyIf: { etagDoesNotMatch: "*" },
      });
      if (
        !saved?.etag ||
        (await ledger.get(removal))?.etag !== saved.etag ||
        (await ledger.get(key))?.etag !== etag ||
        !(clock() < claim.expires)
      )
        throw Error("Lost catalog deletion claim");
      await exclusive();
      await finalCheck("inactive", saved.etag);
      await call(path + "/delete?force=true", "POST");
    },
    async verifyDetached() {
      const pinned = await load();
      const { intent, etag } = pinned;
      const marker = await ledger.get(removal);
      const plan = await marker?.json();
      if (
        !marker?.etag ||
        plan?.catalog !== target.catalog ||
        !Number.isSafeInteger(plan.started) ||
        plan.started < intent.started ||
        (intent.phase === "intent" && plan.intentVersion !== etag)
      )
        throw Error("Missing catalog removal intent");
      check("detached", intent);
      await files(intent);
      await unchanged(pinned);
      check("detached", intent);
      if (
        (await ledger.get(removal))?.etag !== marker.etag ||
        clock() < plan.started
      )
        throw Error("Unstable catalog removal evidence");
      return {
        ...target,
        catalogAbsent: true,
        historyAbsent: true,
        completeListing: true,
        writers: 0,
        drained: true,
        detached: intent.detached ?? clock(),
      };
    },
  };
  return handoff({ target, grant, ledger, clock, control });
}
