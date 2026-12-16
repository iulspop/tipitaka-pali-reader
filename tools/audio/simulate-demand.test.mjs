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

test("four warm chapters finish with no provider work or gaps", async () => {
  const r = await replay({
    listeners: 1000,
    burst: 1000,
    chapters: 4,
    reuse: 1,
  });
  assert.equal(r.peakSessions, 1000);
  assert.equal(r.finished, 1000);
  assert.equal(r.listenMs, r.reusedMs);
  assert.equal(r.hits, 4000);
  assert.equal(r.transitions, 3000);
  for (const key of ["stalled", "exits", "polls", "credits", "calls"])
    assert.equal(r[key], 0, key);
});
test("synchronized listeners share every continuation and preserve their audio time", async () => {
  const r = await replay({
    listeners: 100,
    burst: 100,
    titles: 1,
    chapters: 4,
    slots: 5,
  });
  assert.equal(r.calls, 4);
  assert.equal(r.joined, 396);
  assert.equal(r.peak, 1);
  assert.equal(r.credits, 1342 * 2 + 1478 + 1959);
  assert.equal(r.listenMs, (236480 * 2 + 274080 + 354000) * 100);
  assert.equal(r.interrupted, 0);
  assert.equal(r.finished, 100);
});
test("cold transitions wait for complete groups and distinguish recovery from exit", async () => {
  const o = { listeners: 1, slots: 5, chapters: 2, lead: 5000 };
  const r = await replay(o);
  assert.equal(r.finished, 1);
  assert.equal(r.interrupted, 1);
  assert.equal(r.gapP95, 12602 + 250 - 5000);
  const exit = await replay({ ...o, lead: 0, promote: 0, patience: 10000 });
  assert.equal(exit.abandoned, 0);
  assert.equal(exit.exits, 1);
  assert.equal(exit.stalled, 1);
  assert.equal(exit.listenMs, 236480);
  assert.equal(exit.finished, 0);
});
test("equal initial coverage supports complete titles and scattered chapters", async () => {
  const o = { listeners: 10, chapters: 4, reuse: 0.2, slots: 5 };
  const whole = await replay(o);
  const partial = await replay({ ...o, scattered: true });
  assert.equal(whole.hits, 8);
  assert.equal(partial.hits, 8);
  assert.notEqual(whole.reusedMs, partial.reusedMs);
  assert.equal(partial.calls, 32);
});

test("an eligible sentence can bridge a short lead without another paid call", async () => {
  const o = { listeners: 1, slots: 5, chapters: 2, lead: 12500, mono: true };
  const before = await replay(o),
    after = await replay({ ...o, early: true });
  assert.equal(before.gapP95, 352);
  assert.equal(after.stalled, 0);
  assert.equal(after.credits, before.credits);
  assert.equal(after.calls, 2);
});
