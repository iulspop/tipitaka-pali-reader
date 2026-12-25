import test from "node:test";
import assert from "node:assert/strict";
import { reviewProbes } from "./probe-review.mjs";
const tick = 600000,
  now = Date.UTC(2027, 0, 15);
function fixture() {
  const started = now - 7 * 86400000;
  const attempts = Array.from({ length: 1008 }, (_, i) => ({
    at: started + tick * i + 60000,
    id: "private-id-" + i,
  }));
  const h = {
    started,
    arrivalSince: started,
    probeQueryMs: 522,
    checked: now,
    samples: attempts.map((a) => ({ ...a, delay: 530000 })),
    due: 1007,
    visibleByTen: 1007,
    visible: attempts.at(-1).at,
    missing: 0,
    skipped: 0,
    intervals: 1007,
    timelyIntervals: 1007,
  };
  return { attempts, h, read: (key) => (key === "health" ? h : attempts) };
}
test("the independent reviewer requires a week of completion timing, with no identifiers in output", () => {
  const { h, read } = fixture();
  const result = reviewProbes(read, now);
  assert.equal(result.status, "met");
  assert.equal(result.rate, 1);
  assert.ok(!JSON.stringify(result).includes("private-id"));
  h.arrivalSince++;
  assert.equal(reviewProbes(read, now).status, "partial");
  delete h.arrivalSince;
  assert.equal(reviewProbes(read, now).status, "legacy-timing");
  assert.throws(() => reviewProbes(read, now + 2 * tick), /Stale/);
});
test("missing intervals, stale samples, changed snapshots and inconsistent totals cannot pass", () => {
  const { attempts, h, read } = fixture();
  const check = () => reviewProbes(read, now);
  attempts.shift();
  h.samples.shift();
  assert.throws(check, /disagrees/);
  h.skipped++;
  h.due--;
  h.visibleByTen--;
  h.timelyIntervals--;
  assert.equal(check().status, "investigate");
  h.samples[0].delay = -1;
  assert.throws(check, /Unmatched/);
  h.samples[0].delay = 530000;
  let reads = 0;
  assert.throws(
    () =>
      reviewProbes(
        (key) =>
          key === "health" && reads++ ? { ...h, checked: now + 1 } : read(key),
        now,
      ),
    /changed/,
  );
});
test("successful retries cannot erase late initial probes", () => {
  const { attempts, h, read } = fixture();
  for (const a of attempts.slice(0, 51)) {
    h.samples.find((s) => s.id === a.id).delay = tick + 1;
    const retry = { at: a.at + 1000, id: a.id + "-retry" };
    attempts.push(retry);
    h.samples.push({ ...retry, delay: 1000 });
    h.due++;
    h.timelyIntervals--;
  }
  const result = reviewProbes(read, now);
  assert.ok(result.timely / result.due >= 0.95);
  assert.ok(result.rate < 0.95);
  assert.equal(result.status, "investigate");
});

test("late and still unseen attempts stay distinct even with legacy timing", () => {
  const { h, read } = fixture();
  delete h.arrivalSince;
  const clean = reviewProbes(read, now);
  assert.equal(clean.latestMissingAttempt, null);
  assert.equal(clean.latestLateAttempt, null);
  assert.equal(clean.maxLateDelayMs, null);
  const unseen = h.samples.shift();
  h.missing++;
  h.samples[0].delay = tick + 4500;
  h.samples[1].delay = tick + 1;
  h.visibleByTen -= 3;
  const review = reviewProbes(read, now);
  assert.equal(review.status, "legacy-timing");
  assert.equal(review.latestMissingAttempt, new Date(unseen.at).toISOString());
  assert.equal(review.latestLateAttempt, new Date(h.samples[1].at).toISOString());
  assert.equal(review.maxLateDelayMs, tick + 4500);
  assert.equal(review.late, 2);
  assert.equal(review.missing, 1);
  assert.equal(review.due, review.timely + review.late + review.missing);
  assert.ok(!JSON.stringify(review).includes("private-id"));
});
