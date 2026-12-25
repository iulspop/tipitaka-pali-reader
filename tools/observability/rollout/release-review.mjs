import { reviewAdmission } from "../retention/admission.mjs";
import { checkPrivateBucket, inspectCatalogIdentity } from "../retention/catalog.mjs";
import { apps, checkRouting } from "./versions.mjs";
import { inspectWeek } from "./inventory.mjs";
import {
  receiptSlice,
  destination,
  weeklyBucket,
  tableRange,
} from "../ingest/rotation.mjs";

export function reviewRelease(
  input,
  resources,
  versions,
  inventory,
  now,
  files,
  read,
) {
  if (
    !Array.isArray(inventory) ||
    !inventory.length ||
    inventory.some((t) => !t?.table)
  )
    throw Error("Supply original provisioning records with --inventory");
  const tables = [];
  const privateTable = (table, bucket) => {
    checkPrivateBucket({ stage: "production", table, bucket }, read);
    tables.push(table);
  };
  const [intake, admin, reader] = versions.map(({ bindings }) => {
    const mapped = new Map(bindings.map((b) => [b.name, b]));
    if (mapped.size !== bindings.length)
      throw Error("Duplicate Worker binding");
    return mapped;
  });
  const binding = (map, name, type) => {
    const b = map.get(name);
    if (b?.type !== type)
      throw Error("Missing or invalid " + name + " binding");
    return b;
  };
  const plain = (map, name) =>
    map.has(name) ? binding(map, name, "plain_text").text : undefined;
  for (const [app, key, name] of [
    [intake, "STATE", "tpr-telemetry-state-production"],
    [admin, "STATE", "tpr-telemetry-state-production"],
    [admin, "AUDIT", "tpr-admin-audit-production"],
    [admin, "REPORTS", "tpr-private-feedback"],
    [reader, "REPORTS", "tpr-private-feedback"],
  ])
    if (binding(app, key, "r2_bucket").bucket_name !== name)
      throw Error("Unexpected " + key + " bucket");
  if (binding(reader, "TELEMETRY", "service").service !== apps[0])
    throw Error("Unexpected reader intake");
  binding(admin, "SQL_TOKEN", "secret_text");
  if (intake.has("SQL_TOKEN") || reader.has("SQL_TOKEN"))
    throw Error("Unexpected read credential");
  checkRouting(input, versions, now);
  const current = {
    TABLE: plain(intake, "TABLE"),
    NEXT_TABLE: plain(intake, "NEXT_TABLE"),
    SUNDAY_FROM: plain(intake, "SUNDAY_FROM"),
  };
  for (const [name, b] of intake)
    if (b.type === "pipelines") current[name] = b.pipeline;
  const projected = {
    ...files.intake.vars,
    ...Object.fromEntries(
      files.intake.pipelines.map((p) => [p.binding, p.stream]),
    ),
  };
  const readable = plain(admin, "TABLES")?.split(",") ?? [];
  const until = Number(projected.COLLECT_UNTIL);
  const existingStart = plain(admin, "COLLECT_FROM");
  if (existingStart !== undefined && existingStart !== String(input.start))
    throw Error("Cannot rewrite the collection start");
  const changes = [];
  // A sealed destination loses its write bindings but must still be the
  // original catalog throughout the investigation window.
  const retained = [];
  const activeStart = tableRange(receiptSlice(projected, now).name).start;
  for (let at = Math.max(input.start, now - 30 * 86400000); at < activeStart;) {
    const { name, end } = receiptSlice(projected, at);
    const bucket = weeklyBucket("production", name);
    const expected = inventory.filter((t) => t.table === name);
    const catalog = resources.catalogs.find((c) => c.bucket === bucket);
    if (
      expected.length !== 1 ||
      expected[0].bucket !== bucket ||
      !catalog?.id ||
      catalog.id !== expected[0].catalog
    )
      throw Error("Retained catalog identity changed for " + name);
    privateTable(name, bucket);
    const stillBound = versions.some(({ bindings }) =>
      bindings.some(
        (b) =>
          (b.type === "pipelines" &&
            (b.pipeline === expected[0].stream ||
              b.pipeline === "tpr_prod_" + name)) ||
          (b.type === "r2_bucket" && b.bucket_name === bucket),
      ),
    );
    retained.push({ name, stillBound, readable: readable.includes(name) });
    at = end;
  }
  let targets = 0;
  for (let at = now; at < until;) {
    const { name, end } = receiptSlice(projected, at);
    const expected = inventory.filter((t) => t.table === name);
    const found = inspectWeek(resources, name);
    if (
      expected.length !== 1 ||
      !found ||
      ["bucket", "stream", "pipeline", "catalog", "sink"].some(
        (k) => found[k] !== expected[0][k],
      )
    )
      throw Error("Destination identity changed for " + name);
    privateTable(name, found.bucket);
    if (destination(projected, at) !== found.stream)
      throw Error("Incorrect proposed routing");
    const writer = destination(current, at) === found.stream;
    const dashboard =
      readable.includes(name) &&
      receiptSlice({ SUNDAY_FROM: plain(admin, "SUNDAY_FROM") }, at).name ===
        name;
    if (!writer || !dashboard) changes.push({ name, writer, dashboard });
    targets++;
    at = end;
  }
  return {
    rollback: Object.fromEntries(versions.map(({ id }, i) => [apps[i], id])),
    targets,
    retention: reviewAdmission(projected,input.retentionBounds,now),
    tables,
    changes,
    retained,
    readCredential:
      input.readScope && until > now
        ? "policy reviewed, verify installed identity in Admin"
        : "binding present, scope unverified",
    needsReadScope: until > now && !input.readScope,
    readIdentityConfigured: Boolean(
      input.readScope &&
      plain(admin, "SQL_TOKEN_ID") === input.readScope.id &&
      plain(admin, "SQL_TOKEN_EXPIRES") === String(Date.parse(input.expiresOn)),
    ),
    needsJournalForecast: until > now && !input.journalForecast,
    deliveryJournalChanges: [intake, admin].flatMap((m, i) =>
      plain(m, "DELIVERY_JOURNAL") === "1" ? [] : [apps[i]],
    ),
    needsCollectionStart: existingStart === undefined,
    cutoffChanges: [intake, admin, reader].flatMap((m, i) =>
      Number(plain(m, "COLLECT_UNTIL")) === until ? [] : [apps[i]],
    ),
  };
}

// Discovery writes IDs only to a private file. Recheck the original IDs at
// assembly, allowing metadata revisions to advance as new events arrive.
export function reviewCatalogs(tables, pins, now, read, discovery = false) {
  const result = {};
  for (const table of tables) {
    const bucket = weeklyBucket("production", table);
    const prior = pins?.[table];
    const future = tableRange(table).start > now;
    if (prior !== undefined && (!prior?.namespaceId || !prior?.tableId))
      throw Error("Incomplete catalog pin for " + table);
    if (future && !prior) {
      const root = read(
        "basin-catalog",
        "namespaces",
        "list",
        "--return-uuids",
        "--bucket-name",
        bucket,
      );
      if (
        Array.isArray(root?.namespaces) &&
        root.namespaces.length === 0 &&
        Array.isArray(root.namespace_uuids) &&
        root.namespace_uuids.length === 0 &&
        !root.next_page_token &&
        !root["next-page-token"] &&
        !root.truncated &&
        !root.cursor
      )
        continue;
    }
    if (!prior && !discovery) throw Error("Review catalog IDs for " + table);
    const { namespaceId, tableId } = inspectCatalogIdentity(
      {
        stage: "production",
        table,
        bucket,
        namespaceId: prior?.namespaceId,
        tableId: prior?.tableId,
      },
      read,
    );
    result[table] = { namespaceId, tableId };
  }
  return result;
}
