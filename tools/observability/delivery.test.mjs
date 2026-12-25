import test from "node:test";
import assert from "node:assert/strict";
import { deliveryBreakdown } from "./queries/delivery.mjs";

test("receipt day and attempt day handle duplicates, cross-release midnight pairs and orphaned spans", () => {
  const build = "a".repeat(16),
    next = "b".repeat(16);
  const event = (
    event_id,
    phase,
    received_at_ms,
    span_id,
    release = build,
  ) => ({
    event_id,
    phase,
    received_at_ms,
    span_id,
    release,
    producer: "reader",
    origin: "reader",
    session_id: "not-for-aggregate",
    trace_id: "private",
    name: "document.open",
  });
  const rows = [
    event(1, "start", 99, 1),
    event(2, "finish", 101, 1),
    event(3, "start", 110, 2),
    event(3, "start", 120, 2),
    event(4, "finish", 200, 2, next),
    event(5, "start", 130, 3),
    event(6, "start", 140, 3),
    event(7, "point", 150, 4),
    { ...event(8, "finish", 160, 3, next), session_id: "different" },
    { ...event(9, "finish", 170, 6), origin: "synthetic" },
  ];
  const report = deliveryBreakdown(rows.reverse(), 100, 200);
  assert.deepEqual(report, [
    {
      producer: "reader",
      release: build,
      visible: 6,
      duplicates: 1,
      paired: 1,
      missingStart: 0,
      missingFinish: 1,
      conflicts: 1,
    },
    {
      producer: "reader",
      release: next,
      visible: 1,
      duplicates: 0,
      paired: 0,
      missingStart: 1,
      missingFinish: 0,
      conflicts: 0,
    },
  ]);
});

test("a missing handoff count cannot match even when submitted and visible agree", async () => {
  const { reconcileReceipts, receiptStatus } =
    await import("./ingest/receipts.mjs");
  const now = Date.UTC(2026, 11, 24, 1);
  const state = {
    async get(key) {
      return key.endsWith("/reader")
        ? Response.json({ batches: 1, submitted: 1, sent: 0, accepted: 1 })
        : null;
    },
  };
  const reports = await reconcileReceipts(state, "2026-12-24", [
    {
      producer: "reader",
      origin: "reader",
      received_at_ms: now,
      event_id: "one",
    },
  ]);
  assert.equal(reports[0].status, "mismatch");
  assert.equal((await receiptStatus(state, now)).incomplete, true);
});

test("release mismatches cannot cancel out across builds and absent builds stay visible", async () => {
  const { receipt, reconcileReceipts } = await import("./ingest/receipts.mjs");
  const at = Date.UTC(2026, 11, 24);
  const event = (release, i) => ({
    producer: "reader",
    origin: "reader",
    release: release.repeat(16),
    event_id: String(i),
    received_at_ms: at,
    phase: "point",
  });
  const a = event("a", 1),
    b = event("b", 2);
  let stored;
  const state = {
    get: async (key) =>
      stored && key.endsWith("/reader") ? Response.json(stored) : null,
    async put(key, body) {
      stored = JSON.parse(body);
      return { etag: "ok" };
    },
  };
  await receipt(state, "reader", at, 2, 2, 2, {
    original: [a, b],
    forwarded: [a, b],
  });
  const read = async (rows) =>
    await reconcileReceipts(state, "2026-12-24", rows);
  const rows = [a, event("a", 3)];
  const wrong = await read(rows);
  assert.equal(wrong[0].status, "mismatch");
  assert.equal(wrong[0].accepted, wrong[0].visible);
  assert.deepEqual(
    deliveryBreakdown(rows, at, at + 1, wrong).map((r) => [
      r.release,
      r.accepted,
      r.visible,
    ]),
    [
      [a.release, 1, 2],
      [b.release, 1, 0],
    ],
  );
  assert.equal((await read([a, b]))[0].status, "matched");
  await receipt(state, "reader", at, 2, 1, 0, {
    original: [a, b],
    forwarded: [b],
  });
  const partial = await read([a, b]);
  assert.deepEqual(
    deliveryBreakdown([a, b], at, at + 1, partial).map((r) => [
      r.submitted,
      r.sent,
      r.accepted,
    ]),
    [
      [2, 1, 1],
      [2, 2, 1],
    ],
  );
  assert.equal(partial[0].status, "mismatch");
  stored.submitted++;
  assert.equal((await read([a, b]))[0].builds, undefined);
  stored.submitted--;
  await receipt(state, "reader", at, 1, 1, 1);
  assert.equal((await read([a, b]))[0].builds, undefined);
  assert.ok(!JSON.stringify(stored).includes("event_id"));
});
