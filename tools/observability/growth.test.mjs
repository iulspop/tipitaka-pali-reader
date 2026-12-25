import test from "node:test";
import assert from "node:assert/strict";
import {
  updateGrowthDay,
  publishGrowth,
  readGrowth,
  browserTimeline,
} from "./queries/growth.mjs";
const day = 86400000;
const start = 20000;
const date = (d) => new Date(d * day).toISOString().slice(0, 10);
const clock = (d) => (d + 1) * day + 7200000;
const id = (i) => Number(i).toString(16).padStart(12, "0") + "a".repeat(20);
function fixture() {
  const objects = new Map();
  const env = {
    STAGE: "test",
    STATE: {
      put: async (k, v) => objects.set(k, v),
      get: async (k) =>
        objects.has(k)
          ? { json: async () => JSON.parse(objects.get(k)) }
          : null,
      list: async ({ prefix }) => ({
        objects: [...objects.keys()]
          .filter((k) => k.startsWith(prefix))
          .map((key) => ({ key })),
      }),
      delete: async (keys) => keys.forEach((k) => objects.delete(k)),
    },
  };
  let event = 1;
  const row = (d, i, extra = {}) => ({
    origin: "reader",
    producer: "reader",
    environment: "test",
    phase: "finish",
    visibility: "visible",
    name: "reader.start",
    outcome: "success",
    trace_id: id(400),
    session_id: id(i),
    event_id: id(500 + event++),
    occurred_at_ms: d * day + 90000,
    received_at_ms: d * day + 95000,
    ...extra,
  });
  const binding = (i, alias = i, firstDay = start) => ({
    session: id(i),
    alias: id(alias),
    firstDay,
  });
  const write = (d, rows = [], links = [], complete = true) =>
    updateGrowthDay(env, date(d), rows, links, clock(d), complete);
  const publish = (d) => publishGrowth(env, clock(d));
  return { env, row, binding, write, publish, objects };
}
test("growth counts distinct mature cohorts, replay and missing follow-up", async () => {
  const { env, row, binding, write, publish } = fixture();
  const ten = Array.from({ length: 10 }, (_, i) => i + 1);
  await write(
    start,
    ten.map((i) => row(start, i)),
    ten.map((i) => binding(i)),
  );
  for (let d = 1; d < 7; d++) await write(start + d);
  const d = start + 7;
  const prior = await publish(d - 1);
  assert.equal(prior.retention.d7.status, "pending");
  assert.equal(prior.retention.d1.n, 10);
  await write(d, [], [], false);
  assert.deepEqual(await publish(d), prior);
  await write(d + 1);
  assert.equal((await publish(d + 1)).retention.d7.status, "incomplete");
  const rows = [1, 2, 3, 11, 12].map((i) => row(d, i));
  const links = [
    binding(1),
    binding(2),
    binding(3),
    binding(11, 1),
    binding(12, 2),
  ];
  for (let i = 0; i < 2; i++) {
    await updateGrowthDay(env, date(d), rows.concat(rows), links, clock(d + 1));
    const result = await publish(d + 1);
    assert.equal(result.wau, 3);
    assert.equal(result.mau, null);
    assert.deepEqual(result.retention.d7, {
      n: 10,
      returned: 3,
      incomplete: 0,
      status: "ready",
    });
    assert.equal(result.retention.d30.status, "pending");
    assert.deepEqual(await readGrowth(env), result);
    assert.ok(!JSON.stringify(result).includes(id(1)));
  }
  for (let k = 9; k <= 30; k++) await write(start + k);
  const mature = await publish(start + 30);
  assert.equal(mature.retention.d30.n, 10);
  assert.equal(mature.retention.d30.returned, 0);
  assert.equal(mature.retention.w2.returned, 3);
});
test("growth unions tabs, preserves first-session paths, excludes unbound and synthetic traffic", async () => {
  const { row, binding, write, publish } = fixture();
  const d = start;
  const rows = [
    row(d, 1),
    row(d, 2),
    row(d, 3),
    row(d, 4, {
      name: "reader.active",
      phase: "point",
      active_ms: 60000,
      visibility: "hidden",
    }),
    row(d, 5, { origin: "synthetic" }),
    row(d, 6, { environment: "staging" }),
    row(d, 1, { name: "share.landing", phase: "point" }),
    row(d, 1, { name: "document.open" }),
    row(d, 2, { name: "dictionary.lookup", phase: "point" }),
    row(d, 1, { name: "reader.active", phase: "point", active_ms: 45000 }),
    row(d, 2, { name: "reader.active", phase: "point", active_ms: 45000 }),
    row(d, 2, {
      name: "narration.window",
      phase: "point",
      advanced_ms: 40000,
      occurred_at_ms: d * day + 110000,
    }),
    row(d, 2, {
      name: "selection.action",
      action: "share",
      phase: "start",
      outcome: undefined,
    }),
    row(d, 2, {
      name: "selection.action",
      action: "share",
      phase: "finish",
      outcome: "cancel",
    }),
  ];
  await write(d, rows, [binding(1), binding(2, 1), binding(4)]);
  const result = await publish(d);
  assert.equal(result.dau, 1);
  assert.deepEqual(result.coverage, { sessions: 4, mapped: 3, days: 1 });
  assert.equal(result.engagement.combined_ms, 65000);
  assert.equal(result.engagement.reading_ms, 45000);
  assert.equal(result.engagement.listening_ms, 40000);
  assert.equal(result.activation.open, 1);
  assert.equal(result.activation.lookup, 0);
  assert.equal(result.activation.activated, 1);
  assert.deepEqual(result.sharing, {
    intent: 1,
    cancel: 1,
    landing: 1,
    activated: 1,
    copy: 0,
    handoff: 0,
  });
});
test("owner timeline is bounded, revocation resets do not merge, stale objects expire", async () => {
  const { env, row, binding, write, publish, objects } = fixture();
  const d = start;
  await write(
    d,
    [
      ...Array.from({ length: 35 }, () =>
        row(d, 1, { name: "search.execute", query: "private" }),
      ),
      row(d, 2),
      row(d, 3),
      row(d, 4, { occurred_at_ms: (d + 1) * day }),
      row(d, 5, { received_at_ms: (d + 1) * day + 3600000 }),
    ],
    [binding(1), binding(2), binding(3), binding(3, 4), binding(4), binding(5)],
  );
  const now = clock(d);
  await assert.rejects(browserTimeline(env, "analyst", "", now));
  await assert.rejects(browserTimeline(env, "owner", "bad", now));
  const { browsers } = await browserTimeline(env, "owner", "", now);
  assert.equal(browsers.length, 2);
  assert.equal(browsers[0].events.length, 30);
  assert.ok(!JSON.stringify(browsers).includes("private"));
  assert.ok(!JSON.stringify(browsers).includes(id(1)));
  assert.equal(
    (await browserTimeline(env, "owner", id(2).slice(0, 12), now)).browsers
      .length,
    1,
  );
  await assert.rejects(updateGrowthDay(env, date(d), [], [], clock(d + 2)));
  await publish(d + 34);
  assert.equal(objects.size, 0);
});
test("weekly growth separates new, retained and reactivated browsers", async () => {
  const { row, binding, write, publish } = fixture();
  for (let i = 0; i < 14; i++) {
    const d = start + i;
    const readers = i === 0 ? [1] : i === 12 || i === 13 ? [1, 2, 3] : [];
    await write(
      d,
      readers.map((n) =>
        row(d, n, { name: "dictionary.lookup", phase: "point" }),
      ),
      readers.map((n) => binding(n, n, n === 3 ? start + 12 : start - 1)),
    );
  }
  const result = await publish(start + 13);
  assert.deepEqual(result.weekly, {
    new: 1,
    retained: 1,
    reactivated: 1,
    previous: 1,
  });
  assert.equal(result.returning, 3);
  assert.equal(result.previousReturning, 0);
});

test("total association outage keeps last snapshot, later reset counts a fresh browser", async () => {
  const { row, binding, write, publish } = fixture();
  await write(start, [row(start, 1)], [binding(1)]);
  const previous = await publish(start);
  await write(start + 1, [row(start + 1, 2)], []);
  assert.deepEqual(await publish(start + 1), previous);
  await write(start + 2, [row(start + 2, 3)], [binding(3, 3, start + 2)]);
  const current = await publish(start + 2);
  assert.equal(current.activation.n, 2);
  assert.equal(current.retention.d1.status, "incomplete");
  assert.equal(current.retention.d1.n, 0);
  assert.equal(current.wau, null);
});

test("daily archive only retains anonymous totals for completed dates", async () => {
  const { row, binding, write, publish, objects } = fixture();
  await write(start, [row(start, 12)], [binding(12, 7)]);
  await publish(start);
  const report = await publish(start);
  await write(start + 1, [], [], false);
  await publish(start + 1);
  const archive = [...objects.keys()].filter((k) =>
    k.startsWith("daily/v1/growth/"),
  );
  assert.deepEqual(archive, ["daily/v1/growth/" + date(start)]);
  const body = objects.get(archive[0]);
  assert.deepEqual(JSON.parse(body), report);
  for (const identifier of [id(12), id(7), id(400)])
    assert(!body.includes(identifier));
});

for (const size of [10, 100, 1000]) {
  test(
    "D30 reference with multiple tabs, retries and long gaps for " +
      size +
      " browsers",
    async () => {
      const { row, binding, write, publish } = fixture();
      // Closed-form reference. Everyone starts on day 0. Half return on
      // day 1, a fifth on day 7 and a tenth on day 30. The last group is
      // already a subset of both earlier groups.
      for (let offset = 0; offset <= 30; offset++) {
        const day = start + offset;
        const divisor = { 0: 1, 1: 2, 7: 5, 30: 10 }[offset];
        const rows = [],
          links = [];
        if (divisor)
          for (let i = divisor; i <= size; i += divisor) {
            for (const tab of [0, 1]) {
              const session = 2 * size * offset + tab * size + i;
              const event = row(day, session);
              links.push(binding(session, i));
              rows.push(event, { ...event });
            }
          }
        await write(day, rows.reverse(), links);
      }
      const r = await publish(start + 30);
      assert.equal(r.dau, size / 10);
      assert.equal(r.wau, size / 10);
      assert.equal(r.mau, size * 0.6);
      assert.equal(r.coverage.sessions, size / 5);
      assert.equal(r.coverage.mapped, size / 5);
      for (const [name, divisor] of [
        ["d1", 2],
        ["d7", 5],
        ["d30", 10],
      ]) {
        assert.deepEqual(r.retention[name], {
          n: size,
          returned: size / divisor,
          incomplete: 0,
          status: "ready",
        });
      }
      assert.equal(r.weekly.reactivated, size / 10);
      assert.equal(r.weekly.retained, 0);
      assert.equal(r.weekly.new, 0);
    },
  );
}

test("only successful bookmark creation counts as a saved and engaged day", async () => {
  const { row, binding, write, publish } = fixture();
  for (let i = 0; i < 7; i++) {
    const d = start + i;
    const bookmark = (action, outcome = "success") =>
      row(d, 1, { name: "workspace.action", phase: "point", action, outcome });
    await write(
      d,
      [
        bookmark("bookmark_open"),
        bookmark("bookmark_create", "failure"),
        ...(i < 2
          ? [bookmark("bookmark_create"), bookmark("bookmark_create")]
          : []),
      ],
      [binding(1)],
    );
  }
  const result = await publish(start + 6);
  assert.equal(result.engagement.save, 2);
  assert.equal(result.engagement.engaged, 2);
  assert.equal(result.returning, 1);
  assert.equal(result.activation.activated, 0);
});

test("late corrections replace prior totals and withdraw invalid snapshots", async () => {
  const { env, row, binding, write, publish, objects } = fixture();
  const first = start,
    prior = first + 1,
    last = prior + 1;
  const archive = (d) => "daily/v1/growth/" + date(d);
  await write(first, [row(first, 1)], [binding(1)]);
  const fallback = await publish(first);
  await write(prior);
  await publish(prior);
  const fix = () => publishGrowth(env, clock(last), true);
  await write(prior, [row(prior, 1)], [binding(1)]);
  await write(
    last,
    [row(last, 2), row(last, 3)],
    [binding(2, 2, last), binding(3, 3, last)],
  );
  const current = await fix();
  assert.equal(current.dau, 2);
  const revised = JSON.parse(objects.get(archive(prior)));
  assert.equal(revised.dau, 1);
  assert.equal(revised.retention.d1.returned, 1);
  assert.equal(revised.activation.n, 1);
  assert.equal(current.activation.n, 3);
  assert.deepEqual(await fix(), current);
  await write(last, [], [], false);
  assert.deepEqual(await fix(), revised);
  assert(!objects.has(archive(last)));
  await write(prior, [], [], false);
  assert.deepEqual(await fix(), fallback);
  assert.deepEqual(await readGrowth(env), fallback);
  assert(!objects.has(archive(prior)));
});

test("daily coverage counts unique linked sessions and browsers without identifiers", async () => {
  const { write, row, binding } = fixture();
  const result = await write(
    start,
    [row(start, 1), row(start, 1), row(start, 2), row(start, 3)],
    [binding(1), binding(2, 1)],
  );
  assert.deepEqual(result, {
    sessions: 3,
    associated: 2,
    browsers: 1,
    active: 1,
    complete: true,
  });
});

test("independent browser calendars reproduce rolling growth, activation and exact-day retention", async () => {
  const { row, binding, write, publish } = fixture();
  // One calendar per browser. Every visit opens a document in the first tab
  // and saves in a second tab. The independent reference never sees events.
  const calendars = [
    [0, 1, 7, 30, 31],
    [0, 2, 8, 29],
    [1, 2, 8, 31],
    [10, 31],
    [18, 26],
    [25, 26, 31],
    [26],
    [29, 30],
    [31],
  ];
  for (let d = 0; d <= 31; d++) {
    const rows = [],
      links = [];
    calendars.forEach((visits, browser) => {
      if (!visits.includes(d)) return;
      for (const tab of [0, 1]) {
        const session = 100 * d + 2 * browser + tab + 1;
        links.push(binding(session, browser + 1, start + visits[0]));
        const at = (start + d) * day + 100 + 100 * tab;
        const event = row(start + d, session, {
          occurred_at_ms: at,
          received_at_ms: at + 50,
          ...(tab
            ? {
                name: "workspace.action",
                action: "bookmark_create",
                phase: "point",
              }
            : { name: "document.open" }),
        });
        rows.push(event, event);
      }
    });
    await write(start + d, rows.reverse(), links);
  }
  const result = await publish(start + 31);
  const count = (predicate) => calendars.filter(predicate).length;
  const visitsSince = (first) => (visits) =>
    visits.filter((d) => d >= first).length;
  assert.equal(result.dau, count(visitsSince(31)));
  assert.equal(result.wau, count(visitsSince(25)));
  assert.equal(result.mau, count(visitsSince(2)));
  assert.equal(
    result.returning,
    count((v) => visitsSince(25)(v) >= 2),
  );
  assert.equal(
    result.activation.n,
    count((v) => v[0] >= 25),
  );
  assert.equal(result.activation.activated, result.activation.n);
  for (const offset of [1, 7, 30]) {
    const cohort = result.retention["d" + offset];
    assert.equal(
      cohort.n,
      count((v) => v[0] + offset <= 31),
    );
    assert.equal(
      cohort.returned,
      count((v) => v.includes(v[0] + offset)),
    );
  }
  assert.deepEqual(result.weekly, {
    previous: count((v) => v.some((d) => d >= 18 && d < 25)),
    new: count((v) => v[0] >= 25),
    retained: count(
      (v) => visitsSince(25)(v) && v.some((d) => d >= 18 && d < 25),
    ),
    reactivated: count(
      (v) =>
        visitsSince(25)(v) && v[0] < 18 && !v.some((d) => d >= 18 && d < 25),
    ),
  });
});

test("missing first-visit dates hold back only mature retention windows", async () => {
  const { env, row, binding, write, publish } = fixture();
  env.GROWTH_START = String(start * day);
  await write(start + 1, [row(start + 1, 1)], [binding(1, 1, start + 1)]);
  await write(start + 2, [row(start + 2, 1)], [binding(1, 1, start + 1)]);
  const partial = await publish(start + 2);
  assert.equal(partial.retention.d1.status, "incomplete");
  assert.equal(partial.retention.d1.missingCohortDays, 1);
  assert.equal(partial.retention.d7.status, "pending");
  assert.equal(partial.dau, 1);
  await write(start);
  assert.equal((await publish(start + 2)).retention.d1.status, "ready");
});

test("growth requires paired daily publications and corrected prior days", async () => {
  const { env, row, binding, objects, publish } = fixture();
  env.GROWTH_START = String(start * day);
  env.RECEIPTS = "1";
  const updated = clock(start + 1);
  for (const d of [start, start + 1]) {
    const association = await updateGrowthDay(
      env,
      date(d),
      [row(d, 1)],
      [binding(1)],
      updated,
    );
    objects.set(
      "daily/v1/" + date(d),
      JSON.stringify({
        version: 1,
        date: date(d),
        updated,
        corrected: d === start,
        intakeLoss: false,
        receipts: ["reader", "audio", "feedback"].map((producer) => ({
          producer,
          status: "matched",
        })),
        delivery: { version: 1, association },
      }),
    );
  }
  const key = "daily/v1/" + date(start);
  const original = objects.get(key);
  for (const change of [
    (r) => r.updated--,
    (r) => (r.corrected = false),
    (r) => (r.intakeLoss = true),
    (r) => r.delivery.association.active++,
    (r) => r.receipts.pop(),
  ]) {
    const report = JSON.parse(original);
    change(report);
    objects.set(key, JSON.stringify(report));
    const partial = await publish(start + 1);
    assert.equal(partial.coverage.days, 1);
    assert.equal(partial.retention.d1.status, "incomplete");
  }
  objects.set(key, original);
  assert.equal((await publish(start + 1)).retention.d1.status, "ready");
});

test("clip corrections stay on the landing day and out of reader activity", async () => {
  const { env, row, binding, write, objects, publish } = fixture();
  const midnight = (start + 1) * day;
  const event = (name, offset, attrs = {}) =>
    row(start, 1, {
      phase: "point", name: "clip." + name,
      occurred_at_ms: midnight + offset,
      received_at_ms: midnight + offset + 400,
      ...attrs,
    });
  const first = [
    event("landing", -6000), event("eligible", -5990),
    event("play", -4000), event("started", -3600),
    event("share", -900, {
      phase: "start", action: "share", span_id: "e".repeat(16), entry_point: "selection",
    }),
  ];
  await write(start, first, [binding(1)]);
  const initial = await publish(start);
  assert.equal(initial.clips.visits, 1);
  assert.equal(initial.clips.unknown, 1);
  assert.equal(initial.clips.complete, 0);
  assert.equal(initial.dau, 0);
  const arrivals = [
    event("engaged", 5300), event("complete", 14200),
    event("share", 800, {
      phase: "finish", action: "share", span_id: "e".repeat(16),
      entry_point: "selection", outcome: "cancel",
    }),
    event("reshare", 15000), event("continue", 16000), event("context", 17000),
    event("landing", 100, { environment: "synthetic" }),
  ];
  const correctedRows = [...arrivals, ...first, ...arrivals];
  const now = clock(start + 1);
  await updateGrowthDay(env, date(start), correctedRows, [binding(1)], now);
  await write(start + 1, arrivals, [binding(1)]);
  const corrected = await publishGrowth(env, now, true);
  const previous = JSON.parse(objects.get("daily/v1/growth/" + date(start)));
  assert.equal(previous.clips.complete, 1);
  assert.equal(previous.clips.context, 0);
  for (const field of ["visits", "eligible", "play", "started", "engaged",
    "complete", "reshare", "afterEngagement", "continued", "context", "intents", "cancelled"])
    assert.equal(corrected.clips[field], 1, field);
  assert.equal(corrected.clips.unknown, 0);
  assert.equal(corrected.clips.days, 2);
  assert.equal(corrected.dau, 0);
  assert.deepEqual(await publishGrowth(env, now, true), corrected);
  assert.ok(!JSON.stringify(corrected).includes(id(1)));
  assert.deepEqual(JSON.parse(objects.get("growth/v1/day/" + date(start))).facts, []);
  const old = JSON.parse(objects.get("growth/v1/day/" + date(start)));
  delete old.clips;
  objects.set("growth/v1/day/" + date(start), JSON.stringify(old));
  const mixed = await publish(start + 1);
  assert.equal(mixed.clips.days, 1);
  assert.equal(mixed.clips.visits, 0);
  assert.equal(mixed.clips.context, 1);
});
