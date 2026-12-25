// Control-plane inventory only. No SQL scans, token creation or mutations.
import { isDeepStrictEqual as same } from "node:util";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { checkAllWorkers } from "./account-writers.mjs";
import { columns } from "../contracts/events.mjs";
import { weeklyBucket } from "../ingest/rotation.mjs";
import {
  readCommand,
  readCloudflare,
  inspectWeek,
  inspectFencedWeek,
} from "../rollout/inventory.mjs";

const uuid = (v) =>
  typeof v === "string" &&
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const identifier = (table) => ({ namespace: ["tpr"], name: table });
const complete = (r) =>
  r && !r.next_page_token && !r["next-page-token"] && !r.truncated && !r.cursor;
const count = (n) =>
  typeof n === "string" &&
  /^(0|[1-9]\d*)$/.test(n) &&
  Number.isSafeInteger(Number(n));

// Query both public access paths. A disabled managed hostname says nothing
// about custom domains. Do not print hostnames or retain the API response.
export function checkPrivateBucket(target, read = readCommand) {
  const { bucket, stage, table } = target;
  if (bucket !== weeklyBucket(stage, table))
    throw Error("Unexpected private bucket");
  const managed = read("r2", "buckets", "domains", "managed", "get", bucket);
  const custom = read(
    "r2",
    "buckets",
    "domains",
    "custom",
    "list",
    "--bucket-name",
    bucket,
  );
  if (
    managed?.enabled !== false ||
    !complete(custom) ||
    !same(custom.domains, []) ||
    (custom.result_info &&
      (custom.result_info.cursor ||
        custom.result_info.total_pages > 1 ||
        custom.result_info.total_count !== 0))
  )
    throw Error("Public or unconfirmed bucket access");
}

// Never rely on rounded 64-bit snapshot IDs for the revision fence.
function catalogMetadata(target, read) {
  const { table, bucket, stage } = target;
  if (bucket !== weeklyBucket(stage, table))
    throw Error("Wrong catalog bucket");
  const call = (...args) =>
    read("basin-catalog", "namespaces", ...args, "--bucket-name", bucket);
  const root = call("list", "--return-uuids");
  const children = call("list", "--parent", "tpr");
  const tables = call(
    "tables",
    "list",
    "--namespace",
    "tpr",
    "--return-uuids",
    "--return-details",
  );
  const namespaceId = root.namespace_uuids?.[0];
  const tableId = tables.table_uuids?.[0];
  if (
    ![root, children, tables].every(complete) ||
    !same(root.namespaces, [["tpr"]]) ||
    !same(children.namespaces, []) ||
    !same(tables.identifiers, [identifier(table)]) ||
    !uuid(namespaceId) ||
    !uuid(tableId) ||
    root.namespace_uuids.length !== 1 ||
    tables.table_uuids.length !== 1 ||
    tables.details?.length !== 1
  )
    throw Error("Catalog inventory incomplete or shared");
  const listed = tables.details[0];
  const current = call("tables", "get", table, "--namespace", "tpr");
  const m = current.metadata;
  const revision = current.metadata_location;
  const location =
    "s3://" + bucket + "/__r2_data_catalog/" + namespaceId + "/" + tableId;
  const dir = location + "/metadata/";
  if (
    !same(current.identifier, identifier(table)) ||
    !same(listed.identifier, current.identifier) ||
    listed.table_uuid !== tableId ||
    current.table_uuid !== tableId ||
    m?.["table-uuid"] !== tableId ||
    listed.location !== location ||
    m.location !== location ||
    listed.metadata_location !== revision ||
    typeof revision !== "string" ||
    !revision.startsWith(dir) ||
    !/^[a-z0-9-]+(?:\.gz)?\.metadata\.json$/i.test(revision.slice(dir.length))
  )
    throw Error("Table identity or revision changed");
  for (const [key, value] of Object.entries({ tableId, namespaceId, revision }))
    if (target[key] !== undefined && target[key] !== value)
      throw Error("Pinned table identity changed");
  const schemas = m.schemas?.filter(
    (s) => s["schema-id"] === m["current-schema-id"],
  );
  const fields = schemas?.[0]?.fields;
  const types = {
    __ingest_ts: "timestamp",
    ...Object.fromEntries(
      Object.entries(columns).map(([name, type]) => [
        name,
        type === "int64" ? "long" : type,
      ]),
    ),
  };
  if (
    !Number.isSafeInteger(m["current-schema-id"]) ||
    schemas?.length !== 1 ||
    !Array.isArray(fields) ||
    fields.length !== Object.keys(types).length ||
    new Set(fields.map((f) => f.name)).size !== fields.length ||
    new Set(fields.map((f) => f.id)).size !== fields.length ||
    fields.some(
      (f) =>
        !Object.hasOwn(types, f.name) ||
        types[f.name] !== f.type ||
        !Number.isSafeInteger(f.id) ||
        f.id < 1 ||
        f.required !== (f.name === "__ingest_ts"),
    )
  )
    throw Error("Unexpected Iceberg schema");
  const identity = {
    namespaceId,
    tableId,
    revision,
    namespace: "tpr",
    present: true,
    isolated: true,
    schemaVerified: true,
  };
  return { identity, current, m };
}

// A newly provisioned warehouse may omit the snapshots field entirely.
// Identity is sufficient for release review. Never infer empty history from it.
export function inspectCatalogIdentity(target, read = readCommand) {
  return catalogMetadata(target, read).identity;
}

export function inspectCatalog(target, read = readCommand) {
  const { identity, current, m } = catalogMetadata(target, read);
  // A never-populated Iceberg table can have a schema but no snapshot.
  // Require an explicit zero history and empty snapshot list.
  if (
    current.total_snapshots === 0 &&
    current.returned_snapshots === 0 &&
    same(m.snapshots, []) &&
    (m["current-snapshot-id"] === -1 || m["current-snapshot-id"] == null)
  )
    return {
      ...identity,
      rows: 0,
      dataFiles: 0,
      historyTruncated: false,
      emptyHistory: true,
    };
  const snapshots = m.snapshots?.filter(
    (s) => s["snapshot-id"] === m["current-snapshot-id"],
  );
  const summary = snapshots?.[0]?.summary;
  if (
    !Number.isInteger(m["current-snapshot-id"]) ||
    m["current-snapshot-id"] <= 0 ||
    snapshots?.length !== 1 ||
    !count(summary?.["total-records"]) ||
    !count(summary?.["total-data-files"]) ||
    summary["total-delete-files"] !== "0" ||
    current.returned_snapshots !== m.snapshots.length ||
    !Number.isSafeInteger(current.total_snapshots) ||
    current.total_snapshots < current.returned_snapshots
  )
    throw Error("Missing or ambiguous current snapshot");
  return {
    ...identity,
    ...(summary["total-records"] === "0"
      ? {
          emptyHistory:
            current.total_snapshots === current.returned_snapshots &&
            m.snapshots.every(
              (s) =>
                s.summary?.["total-records"] === "0" &&
                s.summary?.["total-data-files"] === "0" &&
                s.summary?.["total-delete-files"] === "0",
            ),
        }
      : {}),
    rows: Number(summary["total-records"]),
    dataFiles: Number(summary["total-data-files"]),
    historyTruncated: current.returned_snapshots < current.total_snapshots,
  };
}

// Check exact saved writer IDs as well as references by name. An unrecognized
// sink or unreadable SQL prevents a writer-free finding.
export function writerState(resources, target) {
  return inspectWriters(resources, target, "active");
}
export function requireInactiveCatalog(resources, target) {
  if (inspectWriters(resources, target, "inactive") !== "sealed")
    throw Error("Catalog write stop unconfirmed");
}
function inspectWriters(resources, target, status) {
  const { table, account, bucket, catalog, stream, pipeline, sink } = target;
  const label = "tpr_prod_" + table;
  if (
    target.stage !== "production" ||
    resources.account !== account ||
    !account ||
    bucket !== weeklyBucket("production", table) ||
    ![catalog, stream, pipeline, sink].every(
      (v) => typeof v === "string" && v,
    ) ||
    !["buckets", "catalogs", "pipelines", "sinks", "streams"].every(
      (k) => Array.isArray(resources[k]) && resources[k].length < 100,
    ) ||
    ["catalogs", "pipelines", "sinks", "streams"].some(
      (k) =>
        new Set(resources[k].map((r) => r.id)).size !== resources[k].length,
    ) ||
    resources.buckets.filter((b) => b.name === bucket).length !== 1 ||
    resources.sinks.some((s) => !s.config?.bucket || !s.id || !s.name) ||
    resources.pipelines.some((p) => !p.id || !p.sql?.trim() || !p.name) ||
    resources.streams.some((s) => !s.id || !s.name) ||
    resources.catalogs.some((c) => !c.bucket || !c.id)
  )
    throw Error("Incomplete writer inventory");
  const attached = resources.catalogs.filter(
    (c) => c.bucket === bucket || c.id === catalog,
  );
  if (
    attached.length > 1 ||
    attached.some(
      (c) => c.bucket !== bucket || c.id !== catalog || c.status !== status,
    )
  )
    throw Error("Unexpected catalog identity");
  const writers =
    resources.sinks.some(
      (s) =>
        s.id === sink ||
        s.name === label + "_out" ||
        s.config.bucket === bucket,
    ) ||
    resources.streams.some((s) => s.name === label || s.id === stream) ||
    resources.pipelines.some(
      (p) =>
        p.id === pipeline ||
        p.name === label + "_pipeline" ||
        p.sql.toLowerCase().includes(label),
    );
  if (writers) {
    const fenced =
      resources.streams.find((s) => s.id === stream)?.worker_binding
        ?.enabled === false;
    const live = fenced
      ? inspectFencedWeek(resources, table)
      : inspectWeek(resources, table);
    if (
      !live ||
      !["stream", "pipeline", "sink", "catalog"].every(
        (k) => live[k] === target[k],
      )
    )
      throw Error("Changed writer identity");
    return fenced ? "fenced" : "writing";
  }
  return attached.length ? "sealed" : "detached";
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [config, manifest, table] = process.argv.slice(2);
  const read = (file) => {
    try {
      return JSON.parse(readFileSync(file, "utf8"));
    } catch {
      throw Error("Missing private inventory");
    }
  };
  const { account } = read(config);
  const matches = read(manifest).tables.filter((t) => t.table === table);
  if (matches.length !== 1) throw Error("Expected exactly one destination");
  const target = { ...matches[0], stage: "production", account };
  const status = writerState(readCloudflare(), target);
  checkPrivateBucket(target);
  const { schemaVerified, historyTruncated, dataFiles } =
    inspectCatalog(target);
  console.log(
    JSON.stringify({
      table,
      status,
      publicDomains: false,
      schemaVerified,
      historyTruncated,
      dataFiles,
    }),
  );
}

// The temporary maintenance credential is pinned in the original intent.
// A failed metadata lookup (including a 404) cannot establish revocation.
export function independentReviewer({
  bucket,
  read = readCommand,
  profile,
  clock = Date.now,
}) {
  return {
    async inventory(target, readCredentialId) {
      const {
        account,
        table,
        catalog,
        namespaceId,
        tableId,
        revision,
        credentialId,
        stream,
        pipeline,
        sink,
      } = target;
      if (
        typeof credentialId !== "string" ||
        !/^[a-f0-9]{32}$/.test(credentialId) ||
        ![namespaceId, tableId, catalog].every(uuid)
      )
        throw Error("Invalid review identifiers");
      const command = (...args) =>
        read(...args, ...(profile ? ["--profile", profile] : []));
      const checkWriters = () => {
        if (writerState(readCloudflare(command), target) !== "detached")
          throw Error("Writer or catalog returned");
        checkPrivateBucket(target, command);
        checkAllWorkers([target], command);
      };
      const key = "retirement.json";
      const prefix = "__r2_data_catalog/" + namespaceId + "/" + tableId + "/";
      const marker = await bucket.get(key);
      const body = await marker?.json();
      if (
        !marker?.etag ||
        body?.bucket !== target.bucket ||
        body.account !== account ||
        body.prefix !== prefix ||
        body.catalog !== catalog ||
        body.revision !== revision
      )
        throw Error("Invalid retirement marker");
      const ids = [credentialId];
      if (readCredentialId !== undefined) {
        if (
          typeof readCredentialId !== "string" ||
          !/^[a-f0-9]{32}$/.test(readCredentialId) ||
          readCredentialId === credentialId
        )
          throw Error("Invalid maintenance read identity");
        ids.push(readCredentialId);
      }
      const checkAccess = () => {
        let tokens;
        try {
          checkWriters();
          tokens = ids.map((id) => command("accounts", "tokens", "get", id));
        } catch {
          throw Error("Independent inventory unavailable");
        }
        if (
          !tokens.every(
            (token, i) =>
              token?.id === ids[i] &&
              ["disabled", "expired", "revoked"].includes(token.status),
          )
        )
          throw Error("Maintenance access revocation unconfirmed");
      };
      checkAccess();
      const page = await bucket.list({ limit: 2 });
      if (
        page?.truncated !== false ||
        !Array.isArray(page.objects) ||
        page.objects.length !== 1 ||
        page.objects[0].key !== key ||
        page.objects[0].etag !== marker.etag
      )
        throw Error("Retired inventory incomplete or nonempty");
      checkAccess();
      const final = await bucket.list({ limit: 2 });
      if (
        final?.truncated !== false ||
        !Array.isArray(final.objects) ||
        final.objects.length !== 1 ||
        final.objects[0].key !== key ||
        final.objects[0].etag !== marker.etag
      )
        throw Error("Retired inventory changed");
      return {
        account,
        table,
        bucket: target.bucket,
        catalog,
        namespaceId,
        tableId,
        revision,
        credentialId,
        stream,
        pipeline,
        sink,
        catalogAbsent: true,
        historyAbsent: true,
        writers: 0,
        completeListing: true,
        objectsRemaining: 0,
        markerVerified: true,
        accessRevoked: true,
        ...(readCredentialId ? { readCredentialId } : {}),
        checked: clock(),
      };
    },
  };
}
