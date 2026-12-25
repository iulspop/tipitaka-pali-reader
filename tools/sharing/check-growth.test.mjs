import { test } from "node:test";
import assert from "node:assert/strict";
import { checkGrowth } from "./check-growth.mjs";

test("growth release evidence requires corrected matching receipts, coverage and valid populations", () => {
  const date = "2026-12-25",
    now = Date.parse("2026-12-27T03:00:00Z");
  const receipts = ["reader", "audio", "feedback"].map((producer) => ({
    producer,
    status: "matched",
  }));
  const report = {
    version: 1,
    date,
    updated: now,
    corrected: true,
    intakeLoss: false,
    receipts,
    delivery: {
      journal: [...receipts, { producer: "deployment", status: "quiet" }],
      association: { complete: true },
    },
  };
  const clips = {
    version: 1,
    days: 1,
    visits: 24,
    eligible: 20,
    started: 10,
    engaged: 5,
    complete: 3,
    taps: 8,
    tapStarts: 6,
    automatic: 4,
    continued: 6,
    reshare: 3,
    afterEngagement: 2,
    publishAttempts: 4,
    published: 3,
    intents: 5,
    resolved: 1,
    copied: 1,
    cancelled: 1,
    failed: 1,
    unknown: 1,
    pending: 0,
    unmapped: 0,
  };
  const archive = {
    version: 1,
    updated: now,
    through: date,
    coverage: { days: 1 },
    clips,
  };
  const read = (k) => {
    assert.ok(["daily/v1/" + date, "daily/v1/growth/" + date].includes(k));
    return k.includes("/growth/") ? archive : report;
  };
  const check = () => checkGrowth(date, read, now);
  assert.equal(
    checkGrowth(date, () => assert.fail("read open day"), Date.parse(date)),
    "UTC day still open",
  );
  assert.equal(check(), "Consistent aggregates");
  for (const [obj, k, value] of [
    [report, "corrected", false],
    [report, "intakeLoss", true],
    [report, "receipts", []],
    [report.delivery, "journal", []],
    [archive, "updated", now - 1],
    [archive.coverage, "days", 2],
    [clips, "tapStarts", 7],
    [clips, "unmapped", 1],
    [clips, "unknown", 2],
    [clips, "eligible", 25],
    [clips, "complete", 6],
  ]) {
    const old = obj[k];
    obj[k] = value;
    assert.notEqual(check(), "Consistent aggregates", k);
    obj[k] = old;
  }
});
