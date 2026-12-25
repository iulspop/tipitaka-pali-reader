// Operator planning only. An active bucket listing is not a sealed inventory.
// Never request raw event bodies, retain keys, issue SQL or change a credential.
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { readState } from "./boundary.mjs";
import { inspectCatalog } from "../retention/catalog.mjs";
import { weeklyBucket, cleanupSlot, cleanupStart, tableRange } from "../ingest/rotation.mjs";
import { cleanupDuration, fitsSweepWindow } from "../retention/duration.mjs";
import {
  measuredIntervals,
  planningBounds,
} from "../retention/timing-bounds.mjs";

function list(bucket, cursor) {
  const result = spawnSync(
    "cf",
    [
      "r2",
      "objects",
      "list",
      "--bucket-name",
      bucket,
      "--per-page",
      "1000",
      ...(cursor ? ["--cursor", cursor] : []),
    ],
    {
      encoding: "utf8",
      timeout: 30000,
      maxBuffer: 4000000,
      env: { ...process.env, CI: "true", CF_TELEMETRY_DISABLED: "1" },
    },
  );
  return listingPage(result);
}

export function listingPage(result) {
  try {
    if (result.status !== 0) throw Error();
    const info = result.stderr.trim();
    const meta = info ? JSON.parse(info.replace(/^result_info: /, "")) : {};
    const objects = JSON.parse(result.stdout);
    if (info && typeof meta.is_truncated !== "boolean") throw Error();
    if (meta.is_truncated && (typeof meta.cursor !== "string" || !meta.cursor))
      throw Error();
    if (
      meta.is_truncated !== true &&
      (meta.cursor || (objects.length === 1000 && !info))
    )
      throw Error();
    return { objects, next: meta.is_truncated ? meta.cursor : null };
  } catch {
    throw Error("Unconfirmed storage listing");
  }
}

export function storageReview(
  table,
  {
    catalog = inspectCatalog,
    page = list,
    read = readState,
    clock = Date.now,
  } = {},
) {
  const stage = "production";
  const bucket = weeklyBucket(stage, table);
  const target = { table, bucket, stage };
  const before = catalog(target);
  const prefix =
    "__r2_data_catalog/" + before.namespaceId + "/" + before.tableId + "/";
  let prior = "",
    objects = 0,
    parquet = 0,
    bytes = 0,
    parquetBytes = 0,
    found = false;
  const cursors = new Set();
  let cursor;
  do {
    const { objects: items, next } = page(bucket, cursor);
    if (
      !Array.isArray(items) ||
      !items.length ||
      items.length > 1000 ||
      (next !== null &&
        (typeof next !== "string" || !next || cursors.has(next))) ||
      cursors.size >= 200
    )
      throw Error("Incomplete storage listing");
    for (const { key, size } of items) {
      if (
        typeof key !== "string" ||
        key <= prior ||
        !key.startsWith(prefix) ||
        !Number.isSafeInteger(size) ||
        size < 0 ||
        !Number.isSafeInteger(bytes + size)
      )
        throw Error("Unexpected storage metadata");
      prior = key;
      objects++;
      bytes += size;
      if ("s3://" + bucket + "/" + key === before.revision) found = true;
      if (key.endsWith(".parquet")) {
        parquet++;
        parquetBytes += size;
      }
    }
    cursor = next;
    cursors.add(cursor);
  } while (cursor);
  if (
    !found ||
    parquet < before.dataFiles ||
    !isDeepStrictEqual(before, catalog(target))
  )
    throw Error("Incomplete listing or catalog changed during review");
  const { start, end, deadline } = tableRange(table);
  const planned = cleanupSlot(table);
  const timings = planningBounds(measuredIntervals);
  const pages = Math.ceil(objects / 499);
  const estimateMs = cleanupDuration(pages, timings);
  const health = read("health");
  const checked = clock();
  const earliestCleanup = cleanupStart(table);
  const availableMs = Math.max(0, deadline - Math.max(checked, earliestCleanup));
  // Health scans cover the hour before launch. Older workers recorded only
  // the launch timestamp. Do not attribute a cross-week scan to one week.
  const duration = health?.probeQueryMs ?? 0;
  const scan =
    Number.isSafeInteger(health?.checked) &&
    health.checked <= checked &&
    Number.isSafeInteger(duration) &&
    duration >= 0 &&
    health.checked - duration - 3600000 >= start &&
    health.checked - duration <= end &&
    Number.isSafeInteger(health.bytes) &&
    health.bytes >= 0
      ? { checked: health.checked, bytes: health.bytes }
      : null;
  return {
    table,
    checked,
    currentRows: before.rows,
    currentDataFiles: before.dataFiles,
    historyTruncated: before.historyTruncated,
    objects,
    bytes,
    parquet,
    parquetBytes,
    lastHealthScan: scan,
    planned,
    earliestCleanup,
    deadline,
    pages,
    estimateMs,
    availableMs,
    estimatedSlackMs: availableMs - estimateMs,
    atRisk: !fitsSweepWindow(estimateMs, timings) || availableMs <= estimateMs,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const report = storageReview(process.argv[2]);
    console.log(JSON.stringify(report, null, 2));
    if (report.atRisk) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
