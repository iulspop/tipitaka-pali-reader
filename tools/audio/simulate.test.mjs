import { test } from "node:test";
import assert from "node:assert/strict";
import { simulate } from "./simulate.mjs";
test("warm load costs zero, joins coalesce and peak capacity holds", () => {
  const hot = simulate({ listeners: 1000, burst: 1000, reuse: 1 });
  assert.equal(hot.calls, 0);
  assert.equal(hot.fallback, 0);
  const cold = simulate({
    listeners: 1000,
    burst: 1000,
    popular: true,
    slots: 5,
  });
  assert(cold.joined >= 990);
  assert(cold.peak <= 5);
  assert.equal(cold.calls, 10 * 48);
  assert.equal(cold.completed, 1000);
});
test("progressive batches account for all played minutes", () => {
  const r = simulate({ listeners: 10, progressive: true, slots: 10 });
  assert.equal(r.servedMinutes, 200);
  assert.equal(r.chars, 152200);
  assert.equal(r.hitPct, 0);
  assert.ok(r.calls < 480);
  assert.ok(r.queueP95 >= 0);
});

test("pilot throughput charges only unique cold work and retains the five-slot ceiling", () => {
  const params = {
    listeners: 1000,
    burst: 1000,
    popular: true,
    slots: 5,
    progressive: true,
    measured: true,
  };
  const hot = simulate({ ...params, reuse: 1 });
  assert.equal(hot.estimatedCredits, 0);
  const cold = simulate(params);
  assert.equal(cold.peak, 5);
  assert.equal(cold.completed, 1000);
  assert(
    cold.estimatedCredits / cold.chars > 0.439 &&
      cold.estimatedCredits / cold.chars < 0.441,
  );
});

import { starts } from "./simulate-starts.mjs";
test("early starts never release provider slots or charge a joined listener", () => {
  const p = { listeners: 1000, burst: 1000, slots: 1 };
  const hot = starts({ ...p, reuse: 1 });
  assert.equal(hot.credits, 0);
  assert.equal(hot.fast, 1000);
  const cold = starts(p);
  assert.equal(cold.fast, 1);
  assert.equal(cold.calls, 10);
  assert.equal(cold.fallback, 990);
  const shared = starts({ ...p, popular: true, slots: 5 });
  assert.equal(shared.calls, 10);
  assert.equal(shared.joined, 990);
  assert.equal(shared.fast, 500);
  assert.equal(shared.fallback, 0);
  assert.throws(() => starts({ ...p, slots: 6 }));
});
