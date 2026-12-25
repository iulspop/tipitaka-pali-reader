import { reviewRequest } from "../retention/review-worker.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { storageSchedule } from "./storage.mjs";
const day = 86400000,
  start = Date.UTC(2026, 11, 21),
  deadline = start + 365 * day;
const env = {
  STAGE: "production",
  CATALOG_LAYOUT: "weekly",
  COLLECT_FROM: String(start + 2 * day),
  STREAM_UNTIL: String(start + 42 * day),
  QUERY: "0",
  TABLES: "events_20270125",
  STATE: { get: async () => null },
};

test("owner sees all six deadlines even after SQL stops and readable storage rotates", async () => {
  const { rows } = await storageSchedule(env, deadline);
  assert.equal(rows.length, 6);
  assert.equal(rows[0].review, "unavailable");
  assert.equal(rows[0].deadline, Date.UTC(2027, 11, 21));
  assert.equal(rows[0].overdue, true);
  assert.equal(rows[0].remainingMs, 0);
  const queued = await storageSchedule(env, Date.UTC(2027, 11, 19, 2));
  assert.equal(queued.rows[0].remainingMs, 46 * 3600000);
  assert.equal(queued.rows[0].earliestCleanup, Date.UTC(2027, 11, 19, 1, 30));
  assert.equal(queued.rows[1].earliestCleanup, queued.rows[1].plannedCleanup);
  assert.equal(rows[1].remainingMs, 46.5 * 3600000);
  const delayed = await storageSchedule(env, deadline - 600000);
  assert.equal(delayed.rows[0].remainingMs, 600000);
  assert.ok(delayed.rows[0].remainingMs < delayed.minimumCleanupMs);
  assert.equal(rows[0].minimumWindowMs, 2 * day + 1);
  assert.equal(rows[5].deadline, Date.UTC(2028, 0, 25));
  assert.equal(rows[5].phase, "closed");
  assert.equal(rows.filter((r) => r.overdue).length, 1);
  const split = await storageSchedule(
    {
      ...env,
      SUNDAY_FROM: "2026-12-27",
      COLLECT_UNTIL: String(start + 7 * day),
    },
    start + 6 * day,
  );
  assert.equal(split.rows[0].minimumWindowMs, 3 * day + 1);
  assert.equal(split.rows[1].minimumWindowMs, 8 * day + 1);
  assert.equal(split.rows[2].phase, "held");
  assert.equal(split.rows[2].minimumWindowMs, null);
  assert.equal(
    await storageSchedule({ ...env, STREAM_UNTIL: "" }, start),
    null,
  );
});

test("only a completed independent review tied to both current versions clears an overdue deadline", async () => {
  const bucket = "tpr-telemetry-production-20261221";
  const record = {
    bucket,
    deadline,
    phase: "verified",
    detached: deadline - 100,
    verified: deadline - 1,
    checked: deadline,
    onTime: true,
    accessRevoked: true,
    objectsRemaining: 0,
    intentVersion: "original",
    sweepVersion: "complete",
  };
  const STATE = {
    get: async (key) =>
      key === "handoff-review/v1/" + bucket ? Response.json(record) : null,
    head: async (key) => ({
      etag: key.startsWith("retired/") ? "complete" : "original",
    }),
  };
  const RETIREMENT_REVIEW = {
    fetch: (req) =>
      reviewRequest(req, { STAGE: env.STAGE, LEDGER: STATE }, deadline + 100),
  };
  const read = async () =>
    (await storageSchedule({ ...env, RETIREMENT_REVIEW }, deadline + 100))
      .rows[0];
  assert.equal((await read()).review, "reviewed");
  assert.doesNotMatch(
    JSON.stringify(await read()),
    /tpr-telemetry|original|complete/,
  );
  for (const patch of [
    { intentVersion: "changed" },
    { sweepVersion: "changed" },
    { objectsRemaining: 1 },
    { accessRevoked: false },
    { checked: deadline + 101 },
  ]) {
    const old = { ...record };
    Object.assign(record, patch);
    assert.equal((await read()).review, "unknown");
    assert.equal((await read()).overdue, true);
    Object.assign(record, old);
  }
  Object.assign(record, {
    onTime: false,
    verified: deadline + 1,
    checked: deadline + 2,
  });
  assert.equal((await read()).review, "late");
});

import { analytics } from "./basin.mjs";
test("an explicit SQL pause leaves owner oversight available without opening exploration or agent access", async () => {
  let reads = 0;
  const run = (path, role = "owner", config = env) =>
    analytics(
      new Request(
        "https://example.org/api/analytics/" + path,
        ["health", "schema"].includes(path)
          ? {}
          : { method: "POST", body: "{}" },
      ),
      { ...config, PROBES: "1", AGENTS: "1", PROJECTED_CENTS: "100" },
      role,
      start + 3 * day,
      () => {
        reads++;
        throw Error("unexpected scan");
      },
    );
  for (const path of ["schema", "health", "storage"]) {
    assert.equal((await run(path)).status, 200);
    assert.equal((await run(path, "agent")).status, 404);
    assert.equal(
      (await run(path, "owner", { ...env, QUERY: undefined })).status,
      404,
    );
  }
  const report = await (await run("health")).json();
  assert.equal(report.fresh, false);
  assert.equal(report.canReviewStorage, true);
  assert.equal(report.canVerifyReadIdentity, false);
  assert.equal(report.probesEnabled, false);
  assert.equal(report.agentsEnabled, false);
  for (const path of [
    "query",
    "trace",
    "read-identity",
    "browser",
    "compare",
    "growth",
  ])
    assert.equal((await run(path)).status, 404);
  assert.equal(reads, 0);
});

test("private review service rejects writes, non-week keys, future dates and query strings before ledger reads", async () => {
  let reads = 0;
  const worker = {
    STAGE: "production",
    LEDGER: {
      get() {
        reads++;
        return null;
      },
    },
  };
  for (const [path, method = "GET"] of [
    ["events_20261221", "POST"],
    ["events_20261221?key=other"],
    ["events_20261222"],
    ["events_20280207"],
    ["events_20261221/secret"],
  ]) {
    const res = await reviewRequest(
      new Request("https://retirement.internal/review/" + path, { method }),
      worker,
      deadline,
    );
    assert.equal(res.status, 404);
  }
  assert.equal(reads, 0);
});
test("a reply from the wrong service stage or week cannot certify a deadline", async () => {
  for (const [stage, table] of [
    ["staging", "events_20261221"],
    ["production", "events_20261228"],
  ]) {
    const RETIREMENT_REVIEW = {
      fetch: async () => Response.json({ stage, table, review: "reviewed" }),
    };
    const report = await storageSchedule(
      { ...env, RETIREMENT_REVIEW },
      deadline,
    );
    assert.equal(report.minimumCleanupMs, 1115114);
    assert.equal(report.rows[0].review, "unknown");
    assert.equal(report.rows[0].overdue, true);
  }
});

test("intermediate cleanup checkpoints never clear a deadline or leak ledger metadata", async () => {
  const bucket = "tpr-telemetry-production-20261221";
  const intent = { bucket, phase: "intent", started: deadline - 1000 };
  const ledger = new Map();
  const response = (body) => ({
    etag: "private-version",
    json: async () => body,
  });
  const service = {
    fetch: (req) =>
      reviewRequest(
        req,
        {
          STAGE: "production",
          LEDGER: { get: async (key) => ledger.get(key) },
        },
        deadline,
      ),
  };
  const expect = async (review) => {
    const row = (
      await storageSchedule({ ...env, RETIREMENT_REVIEW: service }, deadline)
    ).rows[0];
    assert.equal(row.review, review);
    assert.equal(row.overdue, true);
    assert.doesNotMatch(JSON.stringify(row), /private-version|tpr-telemetry/);
  };
  ledger.set("handoff/v1/" + bucket, response(intent));
  await expect("claimed");
  Object.assign(intent, { phase: "detached", detached: deadline - 900 });
  await expect("detached");
  const sweep = {
    bucket,
    intentVersion: "private-version",
    detached: intent.detached,
    pending: { until: deadline + 1 },
  };
  ledger.set("retired/" + bucket, response(sweep));
  await expect("sweeping");
  sweep.pending.until = deadline;
  await expect("interrupted");
  delete sweep.pending;
  sweep.verified = deadline - 10;
  await expect("awaiting-review");
  sweep.reopened = deadline;
  await expect("unknown");
});
