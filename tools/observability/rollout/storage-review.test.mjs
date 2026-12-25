import test from "node:test";
import assert from "node:assert/strict";
import { listingPage, storageReview } from "./storage-review.mjs";
import { cleanupSlot, tableRange } from "../ingest/rotation.mjs";
const table = "events_20261221";
const { start, deadline } = tableRange(table);
const prefix = "__r2_data_catalog/ns/id/";
const revision =
  "s3://tpr-telemetry-production-20261221/" + prefix + "metadata/current.json";
const catalog = () => ({
  rows: 2239,
  dataFiles: 3,
  historyTruncated: true,
  namespaceId: "ns",
  tableId: "id",
  revision,
});
const read = () => ({
  checked: start + 7200000,
  bytes: 194593,
  samples: [{ id: "private" }],
});
const page = (_, cursor) =>
  cursor
    ? {
        objects: [{ key: prefix + "metadata/current.json", size: 7 }],
        next: null,
      }
    : {
        objects: Array.from({ length: 499 }, (_, i) => ({
          key: prefix + "data/" + String(i).padStart(3, "0") + ".parquet",
          size: 10,
        })),
        next: "next",
      };
const run = (overrides = {}) =>
  storageReview(table, {
    catalog,
    read,
    page,
    clock: () => start + 8000000,
    ...overrides,
  });
test("weekly review counts historical objects and separates probe scans from stored bytes", () => {
  const report = run();
  assert.equal(report.currentDataFiles, 3);
  assert.equal(report.objects, 500);
  assert.equal(report.parquet, 499);
  assert.equal(report.pages, 2);
  assert.equal(report.bytes, 4997);
  assert.equal(report.parquetBytes, 4990);
  assert.equal(report.lastHealthScan.bytes, 194593);
  assert.equal(report.planned, cleanupSlot(table));
  assert.equal(report.earliestCleanup, Date.UTC(2027, 11, 19, 1, 30));
  assert.equal(report.availableMs, 46.5 * 3600000);
  assert.equal(report.atRisk, false);
  assert.equal(run({ clock: () => deadline - report.estimateMs }).atRisk, true);
  assert.doesNotMatch(JSON.stringify(report), /private|metadata\/|catalog\//);
});
test("missing, future and cross-week metrics stay unknown", () => {
  for (const h of [
    {},
    { ...read(), bytes: -1 },
    { ...read(), checked: start + 8000001 },
    { ...read(), checked: start + 3600000, probeQueryMs: 1 },
  ])
    assert.equal(run({ read: () => h }).lastHealthScan, null);
  assert.equal(
    run({ read: () => ({ ...read(), bytes: 0 }) }).lastHealthScan.bytes,
    0,
  );
});
test("weekly review rejects revision changes, incomplete listings and repeated pages", () => {
  let calls = 0;
  assert.throws(
    () =>
      run({
        catalog: () => ({
          ...catalog(),
          revision: revision + (calls++ ? "x" : ""),
        }),
      }),
    /changed/,
  );
  assert.throws(() => run({ page: () => page() }), /listing/);
  assert.throws(
    () => run({ page: () => ({ ...page(), next: null }) }),
    /listing/,
  );
  for (const object of [
    { key: "elsewhere", size: 0 },
    { key: prefix + "a", size: -1 },
  ]) {
    assert.throws(
      () => run({ page: () => ({ objects: [object], next: null }) }),
      /metadata/,
    );
  }
});

test("CLI pagination cannot silently truncate the inventory or leak private keys", () => {
  const result = { status: 0, stdout: '[{"key":"private"}]', stderr: "" };
  const partial =
    "result_info: " + JSON.stringify({ is_truncated: true, cursor: "second" });
  assert.equal(listingPage({ ...result, stderr: partial }).next, "second");
  assert.equal(listingPage(result).next, null);
  for (const invalid of [
    { status: 1 },
    { stderr: "private" },
    { stderr: '{"is_truncated":true,"cursor":null}' },
    { stderr: '{"cursor":"second"}' },
    { stdout: JSON.stringify(Array(1000).fill({})) },
  ])
    assert.throws(
      () => listingPage({ ...result, ...invalid }),
      /^Error: Unconfirmed storage listing$/,
    );
});
