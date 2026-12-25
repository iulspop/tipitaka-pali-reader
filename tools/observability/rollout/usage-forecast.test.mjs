import test from "node:test";
import assert from "node:assert/strict";
import { usageForecast } from "./usage-forecast.mjs";
const sample = {
  from: "2026-11-22T00:00:00Z",
  to: "2026-12-23T12:00:00Z",
  operations: [
    ["2026-12-21", "GetObject", 1000],
    ["2026-12-22", "PutObject", 2000],
    ["2026-12-23", "UploadPart", 1300],
    ["2026-12-23", "NewAction", 50],
  ],
};
const now = Date.parse(sample.to);
const input = { projectedCents: 150 };
test("forecast scales partial days, reserves twice each peak, and exposes over-budget capacity", () => {
  const plan = usageForecast(input, sample, now);
  assert.deepEqual(plan.peak, [2700, 1000]);
  assert.equal(plan.journalForecast.classAHeadroom, 1000000 - 2700 * 62);
  assert.equal(plan.forecast.projectedCents, 150);
  const busy = usageForecast(
    input,
    {
      ...sample,
      operations: [...sample.operations, ["2026-12-21", "PutObject", 8100]],
    },
    now,
  );
  assert.equal(busy.capacity.projectedCents, 600);
  assert.equal(busy.capacity.action, "paused");
  assert.equal(busy.allAttempts.projectedCents, 150);
});
test("no forecast from stale, empty, duplicate or incomplete analytics", () => {
  for (const patch of [
    { operations: [] },
    { operations: [...sample.operations, ...sample.operations] },
    { from: "2026-12-01" },
    { to: "2026-12-25" },
  ])
    assert.throws(() => usageForecast(input, { ...sample, ...patch }, now));
  assert.throws(() => usageForecast(input, sample, now + 86400001));
});
