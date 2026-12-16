import { test } from "node:test";
import assert from "node:assert/strict";
import { replay } from "./simulate-demand.mjs";

test("one thousand simultaneous listeners share one paid start", async () => {
  const result = await replay({
    listeners: 1000,
    burst: 1000,
    titles: 1,
    slots: 5,
  });
  assert.equal(result.calls, 1);
  assert.equal(result.joined, 999);
  assert.equal(result.fast, 1000);
  assert.equal(result.peakPending, 1000);
  assert.equal(result.credits, 1342);
});
test("warm demand bypasses generation and the configured ceiling holds", async () => {
  const warm = await replay({ listeners: 1000, burst: 1000, reuse: 1 });
  assert.equal(warm.calls, 0);
  assert.equal(warm.polls, 0);
  assert.equal(warm.hits, 1000);
  const cold = await replay({ listeners: 20, burst: 20, slots: 5 });
  assert.equal(cold.peak, 5);
  await assert.rejects(replay({ listeners: 10, slots: 6 }));
});
