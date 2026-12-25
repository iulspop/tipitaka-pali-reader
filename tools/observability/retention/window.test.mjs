import test from "node:test";
import assert from "node:assert/strict";
import { retirementWindow } from "./window.mjs";
const start = Date.UTC(2026, 11, 28),
  day = 86400000,
  end = start + 7 * day,
  deadline = start + 365 * day;
const input = {
  table: "events_20261228",
  sealed: true,
  writers: 0,
  drained: true,
  completeListing: true,
  allOrigins: true,
  rows: 10,
  objects: 500,
  newest: end - 3600000,
  revision: "r1",
  confirmedRevision: "r1",
  timings: {
    drainMs: 1000,
    detachMs: 1000,
    sweepMs: 3000,
    retryMs: 10000,
    verifyMs: 1000,
  },
};
test("weekly maintenance uses the newest receipt, marker slot, retry and actual remaining time", () => {
  const early = retirementWindow(input, end);
  assert.equal(early.deadline, deadline);
  assert.equal(early.eligible, end + 356 * day - 3600000);
  assert.equal(early.pages, 2);
  assert.equal(early.requiredMs, 922000);
  assert.equal(early.status, "waiting");
  assert.equal(retirementWindow(input, early.eligible).status, "eligible");
  assert.equal(
    retirementWindow(input, deadline - early.requiredMs).status,
    "at-risk",
  );
  assert.equal(retirementWindow(input, deadline).status, "overdue");
  assert.equal(
    retirementWindow({ ...input, timings: undefined }, end).status,
    "unmeasured",
  );
  const sunday = retirementWindow({ ...input, newest: end - 1 }, end);
  assert.equal(sunday.availableMs, 2 * day + 1);
  assert.equal(sunday.status, "waiting");
});
test("empty week needs complete evidence, stable revision and closed writers", () => {
  const empty = { ...input, rows: 0, newest: null };
  assert.equal(retirementWindow(empty, end).eligible, start + 356 * day);
  for (const bad of [
    { newest: end - 1 },
    { newest: undefined },
    { allOrigins: false },
    { writers: 1 },
    { confirmedRevision: "r2" },
    { drained: false },
    { completeListing: false },
    { timings: {} },
  ])
    assert.throws(() => retirementWindow({ ...empty, ...bad }, end));
  assert.throws(() => retirementWindow(input, end - 1));
});

import { timingRisk } from "./rehearsal.mjs";
import { cleanupDuration } from "./window.mjs";

test("weekly reviews reserve two days even if the probe is the final row", () => {
  const risk = timingRisk(end);
  assert.equal(risk.scheduledLastProbe, "2027-01-03T23:51:00.000Z");
  assert.equal(risk.slackAfterProbeMs, 2 * day - 575114);
  assert.equal(Date.parse(risk.receiptRiskFrom) + risk.requiredMs, end + 2 * day);
  assert.equal(risk.lastMillisecondSlackMs, 2 * day - 1115113);
  assert.throws(() => timingRisk(end - 1));
  assert.equal(cleanupDuration(1, input.timings, 60000), 379000);
  assert.throws(() => cleanupDuration(0, input.timings));
});

import { checkAdmission } from "./admission.mjs";
test("release requires positive slack after the weekly queue even for an early stop", () => {
  const run = (until, bounds, now = start) =>
    checkAdmission({ COLLECT_UNTIL: String(until) }, bounds, now);
  const timings = { ...input.timings, drainMs: 46.5 * 3600000 - 980836 };
  const bounds = { [input.table]: { maxObjects: 500, timings } };
  assert.deepEqual(run(start), []);
  assert.throws(() => run(end), /Missing cleanup bounds/);
  assert.throws(() => run(end, bounds), /after the weekly slot/);
  assert.throws(() => run(start + day, bounds), /after the weekly slot/);
  assert.equal(reviewAdmission({COLLECT_UNTIL:String(end)}, bounds, start).stopCollectionAt, new Date(start).toISOString());
  timings.drainMs--;
  assert.equal(run(end, bounds)[0].slackMs, 1);
  assert.equal(run(end, bounds)[0].pages, 2);
  bounds[input.table].maxObjects = 0;
  assert.throws(() => run(end, bounds), /Missing cleanup bounds/);
});
test("split release checks each destination and can stop before a missing Sunday", () => {
  const plan = { maxObjects: 499, timings: input.timings };
  const bounds = { [input.table]: plan };
  const run = (until) =>
    checkAdmission(
      { SUNDAY_FROM: "2027-01-03", COLLECT_UNTIL: String(until) },
      bounds,
      start,
    );
  assert.equal(run(end - day).length, 1);
  assert.throws(() => run(end), /events_20270103_sun/);
  bounds.events_20270103_sun = plan;
  assert.deepEqual(
    run(end).map((r) => r.table),
    [input.table, "events_20270103_sun"],
  );
  assert.throws(() => run(end + 1), /events_20270104/);
  bounds.events_20270103_sun = { ...plan, maxObjects: 1000000 };
  assert.throws(() => run(end), /Insufficient cleanup time/);
});

test("Sunday retention slack cannot extend the 24-hour sweep authority", () => {
  const table = "events_20270103_sun";
  const now = end - day;
  const timings = { ...input.timings, sweepMs: 1, retryMs: 1, verifyMs: 1 };
  const intake = { SUNDAY_FROM: "2027-01-03", COLLECT_UNTIL: String(end) };
  const run = (pages) =>
    checkAdmission(
      intake,
      { [table]: { maxObjects: 499 * pages, timings } },
      now,
    );
  assert.equal(run(282)[0].pages, 282);
  assert.throws(() => run(283), /24-hour sweep/);
  const risk = retirementWindow(
    { ...input, table, timings, newest: end - 1, objects: 499 * 287 },
    end + 356 * day,
  );
  assert.ok(risk.slackMs > 0);
  assert.equal(risk.status, "at-risk");
});

test("a late metadata upload delays cleanup without moving the physical deadline", () => {
  const now = deadline - 3600000;
  const recent = retirementWindow({ ...input, newestUpload: now - 1000 }, now);
  assert.equal(recent.status, "at-risk");
  assert.equal(recent.deadline, deadline);
  assert.equal(recent.eligible, now - 1000 + day);
  assert.equal(
    retirementWindow({ ...input, newestUpload: now - day }, now).status,
    "eligible",
  );
  assert.throws(
    () => retirementWindow({ ...input, newestUpload: now + 1 }, now),
    /upload/,
  );
});

import { reviewAdmission } from "./admission.mjs";
test("inspect all weekly deadlines and reproduce the proposed exclusive cutoff at assembly", () => {
  const bounds = {
    [input.table]: {
      maxObjects: 1,
      timings: { drainMs: 1, detachMs: 1, sweepMs: 1, retryMs: 1, verifyMs: 1 },
    },
  };
  const intake = { COLLECT_UNTIL: String(end + 7 * day) };
  const review = reviewAdmission(intake, bounds, start);
  assert.equal(review.status, "blocked");
  assert.equal(review.destinations.length, 2);
  assert.match(review.destinations[1].reason, /Missing cleanup bounds/);
  const stop = Date.parse(review.stopCollectionAt);
  assert.equal(stop, end);
  const run = (until) =>
    checkAdmission({ COLLECT_UNTIL: String(until) }, bounds, start);
  assert.throws(() => run(stop + 1), /Missing cleanup bounds/);
  const [plan] = run(stop);
  assert.equal(plan.timings.drainMs, 445958);
  assert.equal(plan.receiptSlackMs, 2 * day + 1 - 1115114);
  assert.equal(plan.slackMs, 46.5 * 3600000 - 1115114);
  assert.equal(
    reviewAdmission(intake, {}, start).stopCollectionAt,
    new Date(start).toISOString(),
  );
  assert.equal(
    reviewAdmission({ COLLECT_UNTIL: String(start) }, undefined, start).status,
    "stopped",
  );
});
