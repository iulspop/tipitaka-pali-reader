import { test } from "node:test";
import assert from "node:assert/strict";
import { clipDay, clipWeek } from "./queries/clips.mjs";
import { validate } from "./contracts/events.mjs";
test("24 visible visits, 20 eligible, across midnight without duplicate credit", () => {
  const rows = [],
    to = 86400000,
    at = to - 1500,
    bindings = new Map([["s", true]]);
  function emit(id, event, ms = 0, extra = {}) {
    rows.push({
      name: "clip." + event,
      origin: "reader",
      producer: "reader",
      environment: "staging",
      visibility: "visible",
      session_id: "s",
      trace_id: String(id),
      event_id: String(rows.length),
      received_at_ms: at + ms + 500,
      occurred_at_ms: at + ms,
      ...extra,
    });
  }
  for (let i = 0; i < 24; i++) {
    emit(i, "landing");
    if (i < 20) emit(i, "eligible", 1);
    if (i < 12) emit(i, "play", 20);
    if (i < 10) emit(i, "started", 100);
    if (i < 5) emit(i, "engaged", 2000);
    if (i < 3) {
      emit(i, "complete", 3000);
      emit(i, "reshare", 4000);
      emit(i, "reshare", 5000);
    }
    if (i < 6) emit(i, "continue", 5000);
  }
  emit(1, "context");
  emit(12, "complete", 5000);
  emit(12, "play", 1200001);
  emit(3, "landing", 1, { environment: "production" });
  emit(32, "landing", 0, { session_id: "unmapped" });
  emit(34, "landing", 0, { visibility: "hidden" });
  for (const [id, result] of ["cancel", "success", null].entries()) {
    const attrs = {
      phase: "start",
      span_id: "x",
      entry_point: "selection",
      action: "share",
    };
    emit(id, "share", 3, attrs);
    if (result)
      emit(id, "share", 5, { ...attrs, phase: "finish", outcome: result });
  }
  const day = clipDay(
    [...rows, ...rows],
    bindings,
    "staging",
    0,
    to,
    to + 1800000,
  );
  for (const [k, n] of Object.entries({
    visits: 24,
    eligible: 20,
    play: 12,
    started: 10,
    engaged: 5,
    complete: 3,
    continued: 6,
    reshare: 3,
    afterEngagement: 3,
    context: 1,
    intents: 3,
    resolved: 1,
    cancelled: 1,
    unknown: 1,
    unmapped: 1,
  }))
    assert.equal(day[k], n, k);
  assert.equal(clipDay(rows, bindings, "staging", 0, to, to + 100).pending, 24);
  assert.equal(clipWeek([{}]), null);
  assert.deepEqual(clipWeek([{}, { clips: day }]), day);
});
test("closed clip contract rejects identifiers, wrong phases, free text and unrelated dimensions", () => {
  const id = "a".repeat(32),
    row = {
      schema_version: 1,
      event_id: id,
      session_id: id,
      interaction_id: id,
      trace_id: id,
      span_id: id.slice(0, 16),
      occurred_at_ms: Date.now(),
      phase: "point",
      name: "clip.landing",
    };
  const ok = (attrs) => validate({ ...row, ...attrs }, "reader");
  assert.ok(ok({}));
  for (const name of ["clip.play", "clip.started"]) {
    assert.ok(ok({ name }));
    assert.ok(ok({ name, entry_point: "play" }));
    assert.equal(ok({ name, entry_point: "direct" }), name === "clip.started");
    assert.equal(ok({ name, entry_point: "search" }), false);
  }
  for (const bad of [
    { phase: "start" },
    { note: "PRIVATE-NOTE" },
    { document: "mn10" },
    { url: "https://palireader.org/c/id" },
    { name: "clip.share" },
    { action: "copy" },
    { name: "clip.editor", entry_point: "direct" },
  ])
    assert.equal(ok(bad), false);
  assert.ok(
    ok({
      phase: "start",
      name: "clip.share",
      entry_point: "direct",
      action: "share",
      media_kind: "none",
    }),
  );
  const failure = {
    phase: "finish",
    name: "clip.publish",
    outcome: "failure",
    duration_ms: 250,
  };
  for (const error_code of ["denied", "invalid", "capacity", "missing", "unavailable", "network", "other"])
    assert.ok(ok({ ...failure, error_code }));
  assert.equal(ok({ ...failure, error_code: "PRIVATE-ERROR" }), false);
  assert.equal(ok({ ...failure, outcome: "success", error_code: "invalid" }), false);
  assert.ok(
    ok({
      phase: "finish",
      name: "clip.publish",
      outcome: "success",
      duration_ms: 250,
    }),
  );
});

test("separate autoplay, manual starts, failed taps and legacy media events", () => {
  const rows = [];
  const event = (trace, name, method) => rows.push({
    origin: "reader", producer: "reader", environment: "staging",
    session_id: "s", trace_id: trace, event_id: String(rows.length),
    name: "clip." + name, visibility: "visible", occurred_at_ms: 50,
    received_at_ms: 1000 - rows.length, entry_point: method,
  });
  for (const trace of ["auto", "tap", "failed", "old", "incomplete"]) {
    event(trace, "landing");
    event(trace, "eligible");
  }
  event("auto", "started", "direct");
  event("auto", "engaged");
  event("auto", "complete");
  event("tap", "play", "play");
  event("tap", "started", "play");
  event("failed", "play", "play");
  event("failed", "error");
  event("old", "play");
  event("old", "started");
  event("incomplete", "started", "play");
  const day = clipDay(rows, new Map([["s", true]]), "staging", 0, 500, 1800000);
  assert.equal(day.taps, 2);
  assert.equal(day.tapStarts, 1);
  assert.equal(day.automatic, 1);
  assert.equal(day.started, 4);
  assert.equal(day.errors, 1);
  assert.equal(day.complete, 1);
  const mixed = clipWeek([{ clips: day }, { clips: { version: 1, days: 1, play: 8, started: 6 } }]);
  assert.equal(mixed.started, 10);
  assert.equal(mixed.taps, 2);
  assert.equal(mixed.tapStarts, 1);
});
