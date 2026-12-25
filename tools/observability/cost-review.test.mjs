import test from "node:test";
import assert from "node:assert/strict";
import { meters, reviewCost } from "./rollout/cost-review.mjs";
const from = Date.UTC(2026, 10, 1),
  to = Date.UTC(2026, 11, 1);
const sample = {
  from,
  to,
  through: to,
  finalized: true,
  forecastMicros: 0,
  lines: meters.map((meter) => ({
    meter,
    billed: 100000,
    baseline: 50000,
    maintenanceMicros: 30000,
    agentMicros: 10000,
    evidence: "private receipt",
  })),
};
test("maintenance and agent shares count once, partial evidence cannot pass a cycle", () => {
  const report = reviewCost(sample, to);
  assert.equal(report.actualMicros, 350000);
  assert.equal(report.maintenanceMicros, 210000);
  assert.equal(report.agentMicros, 70000);
  assert.equal(report.underMonthlyTarget, true);
  assert.ok(!JSON.stringify(report).includes("private receipt"));
  assert.equal(
    reviewCost({ ...sample, through: to - 1, finalized: false }, to)
      .underMonthlyTarget,
    null,
  );
  for (const forecastMicros of [2499999, 2500000, 3500000, 4000000, 4500000])
    assert.equal(
      reviewCost({ ...sample, forecastMicros }, to).action,
      {
        2499999: "normal",
        2500000: "review",
        3500000: "limited",
        4000000: "partial",
        4500000: "paused",
      }[forecastMicros],
    );
  const expensive = structuredClone(sample);
  expensive.lines[0].billed += 4650000;
  assert.equal(reviewCost(expensive, to).underMonthlyTarget, false);
  assert.equal(reviewCost(expensive, to).action, "paused");
});
test("incomplete or inconsistent billing evidence is rejected", () => {
  for (const patch of [
    { through: to - 1 },
    { lines: sample.lines.slice(1) },
    { forecastMicros: null },
    { to: to + 1 },
  ])
    assert.throws(() => reviewCost({ ...sample, ...patch }, to));
  for (const patch of [
    { maintenanceMicros: 45000 },
    { baseline: 100001 },
    { agentMicros: -1 },
    { evidence: "" },
    { meter: meters[1] },
  ]) {
    const broken = structuredClone(sample);
    Object.assign(broken.lines[0], patch);
    assert.throws(() => reviewCost(broken, to));
  }
});
