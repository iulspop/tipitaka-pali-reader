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
