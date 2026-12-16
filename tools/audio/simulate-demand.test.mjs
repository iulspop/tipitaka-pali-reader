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

test("delayed delivery after abandonment spends no credits", async () => {
  const result = await replay({
    listeners: 10,
    burst: 10,
    dispatch: 14000,
    patience: 1000,
  });
  assert.equal(result.abandoned, 10);
  assert.equal(result.credits, 0);
});

test("mixed patience separates early exits from listeners who hear shared audio", async () => {
  const options = {
    listeners: 100,
    burst: 100,
    titles: 1,
    mixed: true,
    patience: 10000,
  };
  const first = await replay(options);
  assert.deepEqual(await replay(options), first);
  assert.equal(first.calls, 1);
  assert.equal(first.late, 0);
  assert(first.abandoned > 0 && first.fast > 0);
  assert.equal(first.abandoned + first.fast, 100);
});

test("a burst of persistent listeners drains despite long polling intervals", async () => {
  const result = await replay({
    listeners: 100,
    burst: 100,
    slots: 5,
    patience: 7200000,
  });
  assert.equal(result.calls, 100);
  assert.equal(result.peak, 5);
  assert.equal(result.abandoned, 0);
  assert.equal(result.late, 0);
  assert.equal(result.fast, 5);
});
