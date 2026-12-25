import { calendar, reviewMaintenanceWindows } from "../rollout/calendar.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {
  checkCompetingTokens,
  reviewTokenExposure,
} from "./account-tokens.mjs";
import { weeklyBucket } from "../ingest/rotation.mjs";

const account = "a".repeat(32);
const tables = ["events_20261221", "events_20261228"];
const bucket = weeklyBucket("production", tables[0]);
const target = { account, bucket, credentialId: "b".repeat(32) };
function token(c, name = "Workers R2 Storage Write", resource = "*") {
  return {
    id: c.repeat(32),
    status: "active",
    expires_on: "2027-02-02T00:00:00Z",
    policies: [
      {
        effect: "allow",
        permission_groups: [{ id: "f".repeat(32), name }],
        resources: { [resource]: "*" },
      },
    ],
  };
}
const inventory =
  (tokens) =>
  (...args) =>
    args[0] === "auth"
      ? { authenticated: true, accounts: [{ id: account }] }
      : tokens;
test("report visible deadline overlaps without returning credential metadata", () => {
  const read = inventory([
    token("b"),
    token("c", "Workers R2 Data Catalog Read"),
    { ...token("d"), expires_on: "2027-01-06T00:00:00Z" },
  ]);
  assert.deepEqual(
    reviewTokenExposure(account, tables, read),
    tables.map((table) => ({
      table,
      visibleWriters: 2,
      throughDeadline: 0,
      lastWriterExpiry: "2027-02-02T00:00:00.000Z",
    })),
  );
  assert.throws(() => checkCompetingTokens(target, read), /Competing/);
});
test("only exact unrelated buckets and inactive tokens are excluded from visible writers", () => {
  const item = (key) =>
    token(
      "c",
      "Workers R2 Storage Bucket Item Write",
      "com.cloudflare.edge.r2.bucket." + account + "_default_" + key,
    );
  const check = (t) => checkCompetingTokens(target, inventory([token("b"), t]));
  check(item("other"));
  check({ ...item(bucket), status: "disabled" });
  for (const key of [bucket, "*", "other*"])
    assert.throws(() => check(item(key)), /Competing/);
});
test("missing maintenance identity, malformed or potentially partial inventory cannot authorize detachment", () => {
  for (const rows of [
    [],
    [token("c")],
    [token("b"), token("b")],
    [{ ...token("b"), policies: [] }],
    Array.from({ length: 50 }, (_, i) => ({
      ...token("b"),
      id: i.toString(16).padStart(32, "0"),
    })),
  ])
    assert.throws(
      () => checkCompetingTokens(target, inventory(rows)),
      /unavailable/,
    );
});

test("calendar keeps closed weeks visible and rejects writers expiring within cleanup time", () => {
  const start = Date.parse("2026-12-21T00:00:00Z"),
    end = start + 7 * 86400000;
  const report = calendar(
    { sinks: [], streams: [], pipelines: [], catalogs: [], buckets: [] },
    start,
    end,
    end + 1,
  );
  const run = (rows) =>
    reviewMaintenanceWindows(report, account, undefined, inventory(rows))[0];
  const limit = Date.parse(run([]).latestStartExclusive);
  assert.equal(
    limit,
    Date.parse("2027-12-21T00:00:00Z") - report.weeks[0].timingRisk.requiredMs,
  );
  for (const offset of [-1, 0, 1]) {
    const row = run([
      { ...token("c"), expires_on: new Date(limit + offset).toISOString() },
    ]);
    assert.equal(row.credentialConflict, offset >= 0);
    assert.equal(row.lateReceiptRisk, false);
  }
  assert.equal(
    run([{ ...token("c"), expires_on: null }]).credentialConflict,
    true,
  );
  assert.equal(run([]).credentialConflict, false);
  const slot = Date.parse(report.weeks[0].plannedCleanup);
  for (const offset of [-90 * 60000, 0, 1]) {
    const row = run([{ ...token("c"), expires_on: new Date(slot + offset).toISOString() }]);
    assert.equal(row.slotConflict, offset > 0);
    assert.equal(row.remainingSlackMs, limit - Math.max(slot, slot + offset));
  }
  assert.equal(run([{ ...token("c"), expires_on: null }]).remainingSlackMs, null);
  report.checked = new Date(limit).toISOString();
  assert.equal(run([]).remainingSlackMs, 0);
});
