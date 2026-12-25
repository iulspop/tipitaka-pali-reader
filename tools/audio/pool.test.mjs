import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { CapacityPool } from "./pool.mjs";
import { validate } from "../observability/contracts/events.mjs";

function fixture(t, env = {}, waitUntil) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const ctx = {
    waitUntil,
    storage: {
      getAlarm: async () => null,
      sql: {
        exec(sql, ...args) {
          return { toArray: () => db.prepare(sql).all(...args) };
        },
      },
    },
  };
  const restart = () => new CapacityPool(ctx, env);
  return { pool: restart(), restart };
}
const demand = (job, priority = 1) => ({
  job,
  owner: job,
  chars: 50,
  doc: job,
  idx: 0,
  priority,
});

test("a delayed retry survives restart and emits exactly one paid settlement", async (t) => {
  const pending = [],
    rows = [];
  const { pool, restart } = fixture(
    t,
    {
      COLLECT: "1",
      OBS_JOB_KEY: "local-only",
      TELEMETRY: {
        async fetch(url, init) {
          rows.push(...JSON.parse(init.body));
          return new Response(null, { status: 202 });
        },
      },
    },
    (p) => pending.push(p),
  );
  const job = "private-document-name";
  pool.enter(demand(job), 0);
  const [first] = pool.offer(1);
  assert.ok(pool.claim(first, 2));
  assert.ok(
    pool.finish({ ...first, failure: "provider_429_busy", retryAfter: 5 }, 3),
  );
  const next = restart();
  assert.deepEqual(next.offer(5002), []);
  const [second] = next.offer(5003);
  assert.ok(next.claim(second, 5004));
  assert.equal(next.finish({ ...first, actual: 50 }, 5005), false);
  assert.ok(next.finish({ ...second, actual: 50 }, 5006));
  assert.equal(next.finish({ ...second, actual: 50 }, 5007), false);
  await Promise.all(pending);
  assert.ok(
    rows.every(
      (row) => validate(row, "audio") && row.name === "generation.settled",
    ),
  );
  assert.ok(rows[0]?.job_ref);
  assert.equal(new Set(rows.map((r) => r.job_ref)).size, 1);
  assert.ok(!JSON.stringify(rows).includes(job));
  assert.deepEqual(
    rows
      .sort((a, b) => a.retry_count - b.retry_count)
      .map((r) => [r.retry_count, r.outcome, r.charge_state]),
    [
      [0, "failure", "rejected"],
      [1, "success", "reported"],
    ],
  );
  assert.equal(
    next.status(5007).attempts.filter((a) => a.actual === 50).length,
    1,
  );
});

test("a single paid claim survives retries, expiry, restart and a lost completion", (t) => {
  const { pool: p, restart } = fixture(t);
  for (let i = 0; i < 100; i++) p.enter(demand("shared"), 0);
  const [offer] = p.offer(1);
  assert.deepEqual(p.claim(offer, 2), { doc: "shared", idx: 0 });
  assert.equal(p.claim(offer, 2), null);
  const next = restart();
  assert.equal(next.enter(demand("shared"), 30001).state, "running");
  next.expire(670000);
  assert.equal(next.enter(demand("shared"), 670000).state, "uncertain");
  assert.deepEqual(next.offer(670000), []);
  assert.equal(next.status().attempts.length, 1);
  assert.equal(next.status().attempts[0].state, "uncertain");
});
test("reserve the last slot for foreground, prefer stalls, age starts and expire abandoned work", (t) => {
  const { pool: p } = fixture(t);
  p.q("UPDATE settings SET capacity=2");
  p.enter(demand("background", 2), 0);
  p.enter(demand("discard", 2), 0);
  const [first] = p.offer(1);
  assert.equal(first.job, "background");
  assert.deepEqual(p.offer(2), []);
  p.enter(demand("start"), 3);
  p.enter(demand("stall", 0), 4);
  const [stall] = p.offer(5);
  assert.equal(stall.job, "stall");
  assert.deepEqual(p.offer(6), []);
  p.claim(stall, 7);
  p.finish({ ...stall, maximum: 1 }, 8);
  assert.deepEqual(p.offer(9), []);
  assert.equal(p.claim(first, 10), null);
  assert.equal(p.status(11).usage.attempts, 1);
  p.enter(demand("later", 0), 6000);
  assert.equal(p.offer(6000)[0].job, "start");
  p.expire(37000);
  assert.deepEqual(p.offer(37000), []);
  assert.equal(p.claim(first, 37001), null);
});
test("optional daily reservation budget rechecks on claim and holds uncertain charges", (t) => {
  const { pool: p } = fixture(t);
  p.q("UPDATE settings SET capacity=2,budget=50");
  for (const job of ["a", "b"]) p.enter(demand(job), 0);
  const [a, b] = p.offer(0);
  assert(p.claim(a, 1));
  assert.equal(p.claim(b, 1), null);
  p.finish({ ...a, failure: "provider_524_unknown" }, 2);
  assert.equal(p.enter(demand("a"), 3).state, "uncertain");
  assert.equal(p.enter(demand("b"), 3).state, "paused");
  assert.equal(p.enter(demand("c"), 86400001).state, "waiting");
  p.q("UPDATE settings SET enabled=0");
  assert.deepEqual(p.offer(86400002), []);
});
test("rate rejection backs off across the pool, retries are bounded and credentials stay private", (t) => {
  const { pool: p } = fixture(t);
  p.enter(demand("test"), 0);
  for (let i = 0; i < 3; i++) {
    const now = i * 5000;
    const [ticket] = p.offer(now);
    assert(p.claim(ticket, now));
    p.finish(
      {
        ...ticket,
        failure: "provider_429_too_many_concurrent_requests",
        retryAfter: 3,
      },
      now,
    );
    assert.deepEqual(p.offer(now + 2999), []);
  }
  assert.equal(p.enter(demand("test"), 21000).state, "failed");
  assert.equal(p.status().attempts.length, 3);
});

test("admin pause revokes unclaimed tickets and uncertain jobs require billing evidence", (t) => {
  const { pool: p } = fixture(t);
  assert(p.configure({ capacity: 11, enabled: true, budget: null }).error);
  p.enter(demand("a"), 1);
  const [revoked] = p.offer(2);
  p.configure({ capacity: 1, enabled: false, budget: null });
  assert.equal(p.claim(revoked, 3), null);
  assert.equal(p.enter(demand("a"), 4).state, "paused");
  p.configure({ capacity: 1, enabled: true, budget: 50 });
  p.enter(demand("a"), 5);
  const [ticket] = p.offer(6);
  p.claim(ticket, 7);
  p.finish({ ...ticket, failure: "provider_524_unknown" }, 8);
  assert(p.reconcile({ ...ticket, decision: "retry" }).error);
  assert.equal(p.enter(demand("a"), 10).state, "uncertain");
  assert(p.reconcile({ ...ticket, decision: "confirmed_unbilled" }).ok);
  assert.equal(p.enter(demand("a"), 11).state, "waiting");
  assert.equal(p.limits(11).remaining, 50);
});
test("minute totals retain no identity, expire and cannot exceed bounded inputs", (t) => {
  const { pool: p, restart } = fixture(t);
  const report = {
    network: "sensitive",
    values: [60000, 15000, 1, 3200, 3, 1, 890, 0],
  };
  assert.equal(
    p.measure({ ...report, values: [2, 3, 1, 0, 0, 0, 0, 0] }, 0).accepted,
    false,
  );
  assert.equal(p.measure(report, 0).accepted, true);
  assert.equal(restart().status(1).playback.reused, 15000);
  assert(!JSON.stringify(p.status(1)).includes("sensitive"));
  for (let n = 1; n < 120; n++) assert(p.measure(report, 0).accepted);
  assert(!p.measure(report, 0).accepted);
  assert(p.measure(report, 86400000).accepted);
  assert.equal(p.status(86400000).playback.played, 60000);
});
test("observed generation speed and reuse adjust priority without starvation", (t) => {
  for (const reused of [0, 60000]) {
    const { pool: p } = fixture(t);
    for (let i = 0; i < 3; i++) {
      p.enter(demand("done" + i), i * 1000);
      const [ticket] = p.offer(i * 1000);
      p.claim(ticket, i * 1000);
      p.finish({ ...ticket, duration: 1 }, i * 1000 + 1000);
    }
    for (let i = 0; i < 6; i++)
      p.measure(
        { network: "test", values: [60000, reused, 1, 10, 5, 0, 0, 0] },
        3000,
      );
    p.enter(demand("fresh"), 3000);
    p.enter(demand("listen", 0), 10000);
    assert.equal(p.pressure(10000, 1).stressed, !reused);
    assert.equal(p.offer(10000)[0].job, reused ? "fresh" : "listen");
  }
});
test("five is the hard account ceiling even after restart or a higher advertised limit", (t) => {
  const { pool: p, restart } = fixture(t);
  assert(p.configure({ capacity: 6, budget: null, enabled: true }).error);
  assert.equal(
    p.configure({ capacity: 5, budget: null, enabled: true }).capacity,
    5,
  );
  p.q("UPDATE settings SET capacity=10,observed=12");
  const pool = restart();
  assert.equal(pool.status().config.accountCeiling, 5);
  assert.equal(pool.status().config.effective, 5);
  for (let i = 0; i < 25; i++) pool.enter(demand("job" + i), 0);
  const offers = pool.offer(1);
  assert.equal(offers.length, 5);
  for (const offer of offers) assert(pool.claim(offer, 2));
  assert.equal(pool.offer(3).length, 0);
  pool.finish({ ...offers[0], maximum: 2 }, 4);
  assert.equal(pool.status().config.effective, 2);
  assert.equal(pool.offer(5).length, 0);
});

test("lost release messages survive restart without reissuing a provider claim", async (t) => {
  const { pool: p, restart } = fixture(t);
  p.enter({ ...demand("master"), idx: "[1]" }, 0);
  const [ticket] = p.offer(1);
  p.claim(ticket, 2);
  p.finish(ticket, 3);
  let alarm;
  p.ctx.storage.setAlarm = async (time) => {
    alarm = time;
  };
  p.env.JOBS = {
    sendBatch: async () => {
      throw Error("unavailable");
    },
  };
  await assert.rejects(p.pump(4), /unavailable/);
  assert.equal(alarm, 900004);
  const next = restart();
  const sent = [];
  next.env.JOBS = { sendBatch: async (rows) => sent.push(...rows) };
  next.expire(alarm);
  await next.pump(alarm);
  assert.deepEqual(sent, [
    { body: { ...ticket, kind: "release", doc: "master", idx: "[1]" } },
  ]);
  assert.equal(next.claim(ticket, alarm), null);
  assert.equal(next.status(alarm).usage.attempts, 1);
  await next.fetch(
    new Request("https://internal/published", {
      method: "POST",
      body: JSON.stringify(ticket),
    }),
  );
  await next.pump(alarm + 900000);
  assert.equal(sent.length, 1);
  assert.equal(next.status().releases.pending, 0);
});

test("the reserved slot finds foreground work behind an older prefetch", (t) => {
  const { pool: p } = fixture(t);
  p.configure({ capacity: 2, enabled: true, budget: null });
  p.enter(demand("playing", 0), 0);
  p.enter(demand("next", 2), 0);
  const [ticket] = p.offer(0);
  p.claim(ticket, 1);
  p.enter(demand("listener"), 7000);
  assert.equal(p.offer(7000)[0]?.job, "listener");
});

test("a 1000-listener burst shares popular work and never exceeds five claims", (t) => {
  const { pool: p, restart } = fixture(t);
  p.configure({ capacity: 5, enabled: true, budget: null });
  for (let i = 0; i < 1000; i++)
    p.enter(
      { ...demand(i < 500 ? "popular" : "other" + i), owner: "network" + i },
      0,
    );
  assert.equal(p.status(0).counts[0].n, 501);
  let current = p;
  for (let i = 0; i < 3; i++) {
    const now = i * 10000 + 1;
    const tickets = current.offer(now);
    assert.equal(tickets.length, 5);
    for (const ticket of tickets) {
      assert.ok(current.claim(ticket, now));
      assert.equal(current.claim(ticket, now), null);
    }
    current = restart();
    assert.equal(current.offer(now + 1).length, 0);
    for (const ticket of tickets) current.finish(ticket, now + 9999);
  }
  current.expire(30001);
  assert.equal(current.offer(30001).length, 0);
  assert.equal(current.status(30001).usage.attempts, 15);
  assert.equal(
    current.status(30001).attempts.filter((a) => a.job === "popular").length,
    1,
  );
});

test("shared wait receipts survive restart, promote a stall, and expire without creating work", (t) => {
  const { pool: p, restart } = fixture(t);
  p.enter(demand("shared", 2), 0);
  const { receipt, seconds } = p.progress("shared", 1);
  assert.equal(seconds, null);
  assert.equal(p.progress("shared", 2).receipt, receipt);
  const next = restart();
  next.enter(demand("start"), 24000);
  assert.equal(next.renew({ receipt, priority: 0 }, 25000).state, "waiting");
  next.expire(31000);
  const [ticket] = next.offer(31000);
  assert.equal(ticket.job, "shared");
  assert.notEqual(ticket.token, receipt);
  assert.equal(next.claim({ job: "shared", token: receipt }, 31000), null);
  assert.ok(next.claim(ticket, 31000));
  assert.equal(next.renew({ receipt, priority: 1 }, 32000).state, "running");
  next.finish(ticket, 33000);
  assert.equal(next.renew({ receipt, priority: 1 }, 34000).state, "refresh");
  next.expire(64000);
  assert.equal(next.renew({ receipt, priority: 1 }, 64000).state, "refresh");
  assert.equal(next.q("SELECT count(*) n FROM polls")[0].n, 0);
  assert.deepEqual(next.offer(64000), []);
  assert.equal(next.status(64000).usage.attempts, 1);
});

test("admission estimate follows stall order, remaining work and concurrent lanes", (t) => {
  const { pool: p } = fixture(t);
  for (let i = 0; i < 3; i++) {
    const now = i * 10000;
    p.enter(demand("sample" + i), now);
    const [ticket] = p.offer(now);
    p.claim(ticket, now);
    p.finish({ ...ticket, duration: 20 }, now + 10000);
  }
  p.configure({ capacity: 2, enabled: true, budget: null });
  p.enter(demand("short"), 30000);
  p.enter({ ...demand("long"), chars: 150 }, 30000);
  for (const ticket of p.offer(30000)) p.claim(ticket, 30000);
  p.enter(demand("start"), 31000);
  p.enter(demand("stall", 0), 32000);
  assert.equal(p.progress("stall", 34000).seconds, 6);
  assert.equal(p.progress("start", 34000).seconds, 16);
  assert.equal(p.progress("start", 41000).seconds, null);
  p.q("UPDATE settings SET resume=60000");
  assert.equal(p.progress("start", 35000).seconds, null);
});

test("overdue repair replays only the saved release while paid work is paused", async (t) => {
  const { pool: p, restart } = fixture(t);
  const idx = JSON.stringify([4, 0, 0, { from: "private", to: "spelling" }]);
  p.enter({ ...demand("draft"), idx }, 0);
  const [ticket] = p.offer(0);
  p.claim(ticket, 1);
  p.finish(ticket, 2);
  p.configure({ capacity: 1, enabled: false, budget: null });
  const due = 100;
  p.q("UPDATE releases SET tries=3,due=?", due);
  const next = restart();
  const sent = [];
  next.env.JOBS = { send: async (body) => sent.push(body) };
  assert.equal(next.status(99).overduePublications.length, 0);
  const [repair] = next.status(100).overduePublications;
  assert.deepEqual(repair, {
    token: ticket.token,
    doc: "draft",
    group: 4,
    due,
    draft: true,
  });
  assert.ok((await next.republish(repair, 99)).error);
  const results = await Promise.all([
    next.republish({ ...repair, doc: "wrong", idx: "[6]" }, 101),
    next.republish(repair, 101),
  ]);
  assert.equal(results.filter((x) => x.ok).length, 1);
  assert.deepEqual(sent, [{ kind: "release", ...ticket, doc: "draft", idx }]);
  assert.equal(next.status(102).releases.overdue, 0);
  assert.ok((await next.republish(repair, 1000000)).error);
  const [retry] = next.status(1000000).overduePublications;
  next.env.JOBS.send = async () => {
    throw Error("delivery failed");
  };
  assert.ok((await next.republish(retry, 1000000)).error);
  assert.deepEqual(next.status(1000000).overduePublications, [retry]);
  assert.equal(next.status(1000000).usage.attempts, 1);
  assert.equal(next.config.enabled, 0);
});

test("exhaustion frees waiters, preserves live work and requires fresh demand to recover", (t) => {
  const { pool: p, restart } = fixture(t);
  p.configure({ capacity: 3, budget: null, enabled: true });
  for (const job of ["empty", "live", "offered", "waiting"])
    p.enter(demand(job), 1);
  const [empty, live, offered] = p.offer(2);
  const receipt = (job) => p.progress(job, 2).receipt;
  const receipts = ["empty", "live", "offered", "waiting"].map(receipt);
  assert(p.claim(empty, 3));
  assert(p.claim(live, 3));
  p.finish({ ...empty, failure: "provider_401_quota_exceeded" }, 4);
  const q = restart();
  assert.equal(q.config.hold, "credits");
  assert.equal(q.config.resume, 300004);
  assert.equal(q.claim(offered, 5), null);
  assert.deepEqual(
    receipts.map((receipt) => q.renew({ receipt, priority: 1 }, 6).state),
    ["paused", "running", "paused", "paused"],
  );
  const credits = { state: "paused", reason: "credits" };
  assert.deepEqual(q.enter(demand("new"), 7), credits);
  assert.deepEqual(q.enter(demand("empty"), 7), credits);
  assert.deepEqual(q.renew({ receipt: receipts[0], priority: 1 }, 7), credits);
  q.finish(live, 8);
  assert.equal(
    q.renew({ receipt: receipts[1], priority: 1 }, 9).state,
    "refresh",
  );
  assert.equal(q.config.hold, "credits");
  q.expire(300004);
  assert.deepEqual(q.offer(300004), []);
  assert.equal(q.status(300004).usage.attempts, 2);
  for (const job of ["a", "b", "c", "d"]) q.enter(demand(job), 300005);
  const tickets = q.offer(300006);
  assert.equal(tickets.length, 1);
  assert(q.claim(tickets[0], 300007));
  q.finish({ ...tickets[0], cached: true }, 300008);
  assert.equal(q.limits(300009).slots, 1);
  const [trial] = q.offer(300010);
  assert(q.claim(trial, 300011));
  q.finish(trial, 300012);
  assert.equal(q.config.hold, null);
  assert.equal(q.limits(300013).slots, 3);
  assert.equal(q.offer(300014).length, 2);
});

test("a long Retry-After survives restart and a second rejection", (t) => {
  const { pool: p, restart } = fixture(t);
  p.configure({ capacity: 2, budget: null, enabled: true });
  p.enter(demand("first"), 1);
  p.enter(demand("second"), 1);
  const [first, second] = p.offer(2);
  p.claim(first, 3);
  p.claim(second, 3);
  p.finish({ ...first, failure: "provider_429_unknown", retryAfter: 600 }, 4);
  p.finish({ ...second, failure: "provider_403_missing_permissions" }, 5);
  const q = restart();
  assert.equal(q.config.hold, "rate");
  assert.equal(q.config.resume, 600004);
  assert.equal(q.enter(demand("other"), 600003).state, "paused");
  q.expire(600004);
  assert.deepEqual(q.offer(600004), []);
});

test("private comparisons cannot publish or retry after restart even on 429", async (t) => {
  const { pool: p, restart } = fixture(t);
  const { trialDemand } = await import("./trials.mjs");
  for (const [i, name] of ["crossing-1", "crossing-stream"].entries()) {
    const demand = trialDemand(name);
    const start = i * 1000000;
    p.enter(demand, start);
    const [ticket] = p.offer(start);
    assert(p.claim(ticket, start));
    p.finish(
      { ...ticket, failure: i ? "provider_429_unknown" : null },
      start + 1,
    );
    const after = restart();
    after.expire(start + 400000);
    assert.equal(after.status(start + 400000).releases.pending, 0);
    after.enter(demand, start + 400000);
    const [again] = after.offer(start + 400000);
    assert.equal(after.claim(again, start + 400000), null);
    after.expire(start + 500000);
  }
});

test("an abandoned offer releases its slot and receipt at the demand deadline", async (t) => {
  const { pool, restart } = fixture(t);
  const alarms = [],
    messages = [];
  pool.ctx.storage.setAlarm = async (time) => alarms.push(time);
  pool.env.JOBS = { sendBatch: async (batch) => messages.push(...batch) };
  pool.enter(demand("abandoned", 2), 0);
  const { receipt } = pool.progress("abandoned", 1);
  await pool.pump(11000);
  const stale = messages[0].body;
  assert.equal(alarms[0], 30000);
  const p = restart();
  p.expire(30000);
  p.enter(demand("foreground"), 30000);
  const [first] = p.offer(30000);
  assert.equal(first.job, "foreground");
  p.enter(demand("abandoned"), 30001);
  assert.notEqual(p.progress("abandoned", 30001).receipt, receipt);
  assert.equal(p.renew({ receipt, priority: 0 }, 30001).state, "refresh");
  assert.equal(p.claim(stale, 30002), null);
  assert.ok(p.claim(first, 30002));
  assert.equal(p.status(30002).usage.attempts, 1);
});

test("renewed shared demand keeps an offer alive but cannot extend its queue token", (t) => {
  const { pool: p } = fixture(t);
  p.enter(demand("shared"), 0);
  const { receipt } = p.progress("shared", 1);
  const [old] = p.offer(10000);
  assert.equal(p.renew({ receipt, priority: 0 }, 25000).state, "offered");
  p.expire(30000);
  assert.equal(p.progress("shared", 30000).state, "offered");
  assert.equal(p.claim(old, 40000), null);
  p.expire(40000);
  assert.deepEqual(p.offer(40000), []);
  assert.equal(p.renew({ receipt, priority: 0 }, 40000).state, "waiting");
  const [replacement] = p.offer(40000);
  assert.notEqual(old.token, replacement.token);
  assert.ok(p.claim(replacement, 40001));
  p.expire(56000);
  assert.equal(p.progress("shared", 56000).state, "running");
  assert.equal(p.status(56000).usage.attempts, 1);
});

test("admission counts are anonymous per shared job and survive restart without counting retries", (t) => {
  const { pool: p, restart } = fixture(t);
  p.enter(demand("popular", 2), 0);
  const { receipt } = p.progress("popular", 1);
  for (let i = 0; i < 100; i++) p.enter(demand("popular", 2), i);
  p.renew({ receipt, priority: 0 }, 1000);
  const [offer] = p.offer(1000);
  p.claim(offer, 1501);
  p.finish({ ...offer, failure: "provider_429_unknown" }, 1600);
  const [retry] = p.offer(4000);
  p.claim(retry, 4100);
  p.finish(retry, 4200);
  p.enter({ ...demand("trial"), owner: "admin" }, 5000);
  const [trial] = p.offer(5000);
  p.claim(trial, 5001);
  p.finish(trial, 5002);
  p.enter(demand("gone", 2), 6000);
  p.offer(6001);
  const next = restart();
  next.expire(36000);
  next.enter(demand("paused"), 37000);
  next.configure({ enabled: false, capacity: 1, budget: null }, 37500);
  assert.deepEqual(next.status(38000).admissions, [
    {
      intent: "stall",
      admitted: 1,
      expired: 0,
      cleared: 0,
      p95: 2,
      overTen: 0,
    },
    {
      intent: "start",
      admitted: 0,
      expired: 0,
      cleared: 1,
      p95: null,
      overTen: 0,
    },
    {
      intent: "prefetch",
      admitted: 0,
      expired: 1,
      cleared: 0,
      p95: null,
      overTen: 0,
    },
  ]);
  assert.deepEqual(Object.keys(next.q("SELECT * FROM admissions LIMIT 1")[0]), [
    "minute",
    "priority",
    "bucket",
    "n",
  ]);
  next.expire(86400000);
  assert.equal(next.q("SELECT count(*) n FROM admissions")[0].n, 0);
});
test("admission p95 is weighted by jobs and excludes expired, private and cleared work", (t) => {
  const { pool: p } = fixture(t);
  for (let i = 0; i < 20; i++) {
    const now = i * 20000;
    p.enter(demand("start" + i), now);
    const [ticket] = p.offer(now);
    p.claim(ticket, now + (i === 19 ? 15001 : i === 18 ? 2001 : 500));
    p.finish(ticket, now + 16000);
  }
  p.enter(demand("lost"), 400000);
  p.expire(430000);
  assert.deepEqual(p.status(430001).admissions[1], {
    intent: "start",
    admitted: 20,
    expired: 1,
    cleared: 0,
    p95: 3,
    overTen: 0,
  });
});

test("1,000 distinct waiters share bounded estimates without sharing live admission decisions", (t) => {
  const { pool: p, restart } = fixture(t);
  for (let i = 0; i < 3; i++) {
    p.enter(demand("sample" + i), i * 10000);
    const [ticket] = p.offer(i * 10000);
    p.claim(ticket, i * 10000);
    p.finish({ ...ticket, duration: 50 }, i * 10000 + 10000);
  }
  p.enter(demand("active"), 30000);
  const [active] = p.offer(30000);
  p.claim(active, 30000);
  const jobs = Array.from({ length: 1000 }, (_, i) => "listener" + i);
  for (const id of jobs) p.enter(demand(id), 31000);
  const receipts = jobs.map((id) => p.progress(id, 31000).receipt);
  const q = restart();
  const ranked = q.ranked.bind(q);
  let rankings = 0;
  q.ranked = (...args) => {
    rankings++;
    return ranked(...args);
  };
  for (let i = 0; i < 3; i++) {
    const started = performance.now();
    const waits = receipts.map((receipt) =>
      q.renew({ receipt, priority: 1 }, 32000 + i * 1000),
    );
    t.diagnostic(
      `1000 polls in ${(performance.now() - started).toFixed(1)} ms`,
    );
    assert.equal(rankings, i + 1);
    assert.equal(waits[0].seconds, 8 - i);
    assert.equal(waits[127].seconds, 8 - i + 1270);
    assert.ok(waits.slice(128).every((row) => row.seconds === null));
    assert.ok(
      waits.every(
        (row, j) => row.receipt === receipts[j] && row.state === "waiting",
      ),
    );
  }
  const promoted = { receipt: receipts.at(-1), priority: 0 };
  assert.equal(q.renew(promoted, 34100).seconds, 6);
  assert.equal(
    q.renew({ receipt: receipts[0], priority: 1 }, 34100).seconds,
    16,
  );
  assert.equal(rankings, 4);
  assert.deepEqual(q.offer(34100), []);
  q.finish(active, 34200);
  assert.equal(q.renew(promoted, 34200).seconds, null);
  const [offer] = q.offer(34200);
  assert.equal(offer.job, jobs.at(-1));
  assert.equal(q.renew(promoted, 34201).state, "offered");
  q.configure({ capacity: 1, budget: 0, enabled: true }, 34202);
  assert.equal(q.renew(promoted, 34203).state, "paused");
  assert.equal(q.claim(offer, 34204), null);
  q.configure({ capacity: 1, budget: null, enabled: false }, 34205);
  assert.equal(q.renew(promoted, 34206).state, "refresh");
  assert.equal(q.status(34207).usage.attempts, 4);
});

test("maintenance wakes for the earliest live demand or claim deadline", async (t) => {
  const { pool } = fixture(t);
  const alarms = [];
  pool.ctx.storage.setAlarm = async (time) => alarms.push(time);
  await pool.pump(0);
  assert.deepEqual(alarms, []);
  pool.enter(demand("running"), 0);
  const [ticket] = pool.offer(0);
  pool.claim(ticket, 1);
  await pool.pump(2);
  assert.equal(alarms.at(-1), 660001);
  pool.enter(demand("earliest"), 100);
  pool.enter(demand("later"), 5000);
  await pool.pump(5001);
  assert.equal(alarms.at(-1), 7001);
  await pool.pump(29000);
  assert.equal(alarms.at(-1), 30100);
  pool.expire(30100);
  await pool.pump(30100);
  assert.equal(alarms.at(-1), 32100);
  pool.expire(35000);
  await pool.pump(35000);
  assert.equal(alarms.at(-1), 660001);
});

test("live waits survive promotion and restart, then move once into long admission counts", (t) => {
  const { pool, restart } = fixture(t);
  pool.enter(demand("shared", 2), 0);
  const { receipt } = pool.progress("shared", 0);
  for (let time = 20000; time <= 720000; time += 20000) {
    pool.renew({ receipt, priority: time >= 600000 ? 0 : 2 }, time);
  }
  pool.enter(demand("lost", 1), 690000);
  pool.enter({ ...demand("private", 0), owner: "admin" }, 710000);
  pool.enter(demand("new"), 719000);
  pool.enter(demand("shared", 1), 720000);
  const p = restart();
  const [offer] = p.offer(720000);
  assert.equal(offer.job, "shared");
  assert.deepEqual(p.status(720000).backlog, [
    { intent: "stall", pending: 1, oldestSeconds: 720, overTen: 1 },
    { intent: "start", pending: 1, oldestSeconds: 1, overTen: 0 },
    { intent: "prefetch", pending: 0, oldestSeconds: null, overTen: 0 },
  ]);
  assert.ok(p.claim(offer, 720001));
  p.finish({ ...offer, failure: "provider_429_unknown" }, 720010);
  assert.equal(p.status(720011).backlog[0].pending, 0);
  const row = p.status(720011).admissions[0];
  assert.equal(row.admitted, 1);
  assert.equal(row.overTen, 1);
  assert.equal(row.p95, 780);
  p.q("INSERT INTO admissions VALUES(0,0,601,1)");
  assert.equal(p.status(720011).admissions[0].p95, 601);
  assert.equal(p.status(720011).admissions[0].overTen, 2);
  assert.equal(p.status(86400000).admissions[0].p95, 780);
});

test("a late stall displaces only an unclaimed start, preserving receipt and age", (t) => {
  const { pool: p, restart } = fixture(t);
  p.enter(demand("start"), 0);
  const [original] = p.offer(0);
  const { receipt } = p.progress("start", 1);
  p.enter(demand("next", 2), 2);
  const next = p.progress("next", 2);
  const q = restart();
  q.renew({ receipt: next.receipt, priority: 0 }, 3);
  assert.equal(q.claim(original, 4), null);
  assert.equal(q.status(4).usage.attempts, 0);
  assert.equal(q.progress("start", 5).receipt, receipt);
  const [replacement] = q.offer(5);
  assert.equal(replacement.job, "next");
  assert(q.claim(replacement, 6));
  assert.equal(q.claim(original, 7), null);
  q.enter(demand("another", 0), 6001);
  assert.deepEqual(q.offer(6001), []);
  q.finish(replacement, 6002);
  const [resumed] = q.offer(6003);
  assert.equal(resumed.job, "start");
  assert.notEqual(resumed.token, original.token);
  assert(q.claim(resumed, 6004));
  assert.equal(q.admissions(6004)[1].p95, 7);
  assert.equal(q.status(6004).usage.attempts, 2);
});

test("five delayed offers give up exactly one seat for a new stall", (t) => {
  const { pool: p } = fixture(t);
  p.configure({ capacity: 5, enabled: true, budget: null });
  for (let i = 0; i < 5; i++) p.enter(demand("start" + i), i);
  const tickets = p.offer(6);
  p.enter(demand("urgent", 0), 7);
  for (const ticket of tickets.slice(0, 4)) assert(p.claim(ticket, 8));
  assert.equal(p.claim(tickets[4], 9), null);
  const [urgent] = p.offer(10);
  assert.equal(urgent.job, "urgent");
  assert(p.claim(urgent, 11));
  assert.equal(p.status(12).usage.attempts, 5);
  assert.deepEqual(p.offer(12), []);
});

test("age, budget, expiry and promotion protect eligible tickets", (t) => {
  for (const reason of ["age", "budget", "expired", "promoted"]) {
    const { pool: p } = fixture(t);
    p.configure({ capacity: 1, enabled: true, budget: 50 });
    p.enter(demand("start"), 0);
    const [ticket] = p.offer(0);
    const now = reason === "age" ? 6000 : 100;
    p.enter(
      { ...demand("stall", 0), chars: reason === "budget" ? 51 : 50 },
      now,
    );
    if (reason === "expired")
      p.q("UPDATE jobs SET expires=? WHERE job='stall'", now);
    if (reason === "promoted") p.enter(demand("start", 0), now);
    assert(p.claim(ticket, now + 1), reason);
  }
});

test("slow 429s retain live demand, stall priority and the three-attempt limit", (t) => {
  let { pool: p, restart } = fixture(t);
  p.enter(demand("slow", 2), 0);
  const { receipt } = p.progress("slow", 1);
  for (let attempt = 0; attempt < 3; attempt++) {
    const start = attempt * 50000;
    p.expire(start);
    if (attempt)
      assert.equal(p.renew({ receipt, priority: 0 }, start).state, "waiting");
    const [ticket] = p.offer(start);
    assert(ticket);
    assert(p.claim(ticket, start));
    const deadline = p.q("SELECT deadline FROM jobs WHERE job='slow'")[0]
      .deadline;
    for (let i = 1; i <= 4; i++) {
      p = restart();
      assert.equal(
        p.renew({ receipt, priority: 0 }, start + i * 10000).state,
        "running",
      );
    }
    assert.equal(
      p.q("SELECT deadline FROM jobs WHERE job='slow'")[0].deadline,
      deadline,
    );
    p.finish({ ...ticket, failure: "provider_429_busy" }, start + 40001);
    p.expire(start + 40002);
    if (attempt < 2) {
      assert.equal(p.progress("slow", start + 40002).receipt, receipt);
      assert.equal(
        p.q("SELECT priority FROM jobs WHERE job='slow'")[0].priority,
        0,
      );
    }
  }
  assert.deepEqual(p.offer(151000), []);
  assert.equal(p.enter(demand("slow"), 151000).state, "failed");
  assert.equal(p.status(151000).usage.attempts, 3);
});

test("a slow rate rejection never restarts abandoned work", (t) => {
  const { pool: p } = fixture(t);
  p.enter(demand("gone"), 0);
  const [ticket] = p.offer(1);
  assert(p.claim(ticket, 2));
  p.finish({ ...ticket, failure: "provider_429_busy" }, 40000);
  p.expire(40001);
  assert.deepEqual(p.offer(50000), []);
  assert.equal(p.status(50000).usage.attempts, 1);
});

test("a pause cancels retries even if a delayed rejection arrives after re-enabling", (t) => {
  const { pool: p, restart } = fixture(t);
  p.enter(demand("old"), 0);
  const [ticket] = p.offer(1);
  assert(p.claim(ticket, 2));
  const { receipt } = p.progress("old", 3);
  p.configure({ capacity: 1, enabled: false, budget: null }, 4);
  const q = restart();
  q.configure({ capacity: 1, enabled: true, budget: null }, 5);
  assert.equal(q.renew({ receipt, priority: 0 }, 15000).state, "running");
  q.finish({ ...ticket, failure: "provider_429_busy" }, 15001);
  q.expire(18000);
  assert.deepEqual(q.offer(18000), []);
  assert.equal(q.renew({ receipt, priority: 0 }, 18001).state, "refresh");
  assert.equal(q.enter(demand("old"), 18002).state, "waiting");
  assert.equal(q.status(18002).usage.attempts, 1);
});

test("a shared prefetch cannot keep an absent foreground listener's priority", (t) => {
  const { pool, restart } = fixture(t);
  pool.enter(demand("shared", 0), 0);
  const { receipt } = pool.progress("shared", 1);
  pool.renew({ receipt, priority: 1 }, 10000);
  pool.renew({ receipt, priority: 2 }, 20000);
  const p = restart();
  const pending = (time) => {
    p.expire(time);
    return p.status(time).backlog.map((r) => r.pending);
  };
  assert.deepEqual(pending(29999), [1, 0, 0]);
  assert.deepEqual(pending(30000), [0, 1, 0]);
  assert.deepEqual(pending(40000), [0, 0, 1]);
  assert.equal(p.progress("shared", 40001).receipt, receipt);
  assert.equal(p.status(40001).backlog[2].oldestSeconds, 40);
  assert.deepEqual(pending(50000), [0, 0, 0]);
  assert.equal(p.renew({ receipt, priority: 0 }, 50001).state, "refresh");
  assert.equal(p.status(50001).usage.attempts, 0);
});

test("a delayed offer yields to a live stall when only background demand remains", (t) => {
  const { pool: p, restart } = fixture(t);
  p.enter(demand("early", 1), 0);
  p.enter(demand("shared", 0), 1000);
  const { receipt } = p.progress("shared", 1001);
  p.enter(demand("shared", 2), 18000);
  p.enter(demand("early", 1), 18001);
  const [ticket] = p.offer(19000);
  assert.equal(ticket.job, "shared");
  p.enter(demand("live", 0), 25000);
  const q = restart();
  q.expire(31000);
  assert.equal(q.claim(ticket, 31000), null);
  assert.equal(q.progress("shared", 31000).receipt, receipt);
  assert.equal(q.offer(31001)[0].job, "live");
  assert.equal(q.status(31002).usage.attempts, 0);
});

test("foreground heartbeats remain independent under mixed polling through a slow retry", (t) => {
  const { pool: p, restart } = fixture(t);
  p.enter(demand("shared", 0), 0);
  const { receipt } = p.progress("shared", 1);
  const [ticket] = p.offer(2);
  assert(p.claim(ticket, 3));
  p.renew({ receipt, priority: 2 }, 15000);
  p.renew({ receipt, priority: 0 }, 15001);
  p.renew({ receipt, priority: 1 }, 26000);
  const q = restart();
  const priority = (now) => {
    q.expire(now);
    return q.q("SELECT priority FROM jobs WHERE job='shared'")[0].priority;
  };
  assert.equal(priority(30000), 0);
  q.renew({ receipt, priority: 2 }, 40000);
  q.finish({ ...ticket, failure: "provider_429_busy" }, 41000);
  assert.equal(priority(45001), 1);
  assert.equal(priority(56000), 2);
  assert.equal(q.progress("shared", 56000).receipt, receipt);
  assert.equal(q.status(56000).usage.attempts, 1);
});

test("upgrading an old offer preserves demand and cleans it up on pause", (t) => {
  const { pool: p, restart } = fixture(t);
  p.enter(demand("old", 0), 0);
  const { receipt } = p.progress("old", 1);
  const [ticket] = p.offer(2);
  p.q("DROP TRIGGER clear_foreground");
  p.q("DROP TABLE foreground");
  const q = restart();
  q.renew({ receipt, priority: 2 }, 10000);
  q.expire(29000);
  assert.equal(q.status(29000).backlog[0].pending, 1);
  q.configure({ enabled: false, capacity: 1, budget: null }, 29001);
  assert.equal(q.q("SELECT count(*) n FROM foreground")[0].n, 0);
  assert.equal(q.claim(ticket, 29002), null);
});

test("one thousand listeners share at most two foreground deadlines and one job", (t) => {
  const { pool: p } = fixture(t);
  p.enter(demand("popular", 2), 0);
  const { receipt } = p.progress("popular", 1);
  const [ticket] = p.offer(3);
  assert(p.claim(ticket, 4));
  const changes = () => p.q("SELECT total_changes() AS n")[0].n;
  const initial = changes();
  for (let i = 0; i < 1000; i++) {
    const priority = i % 3;
    const now = 1000 + i;
    if (i % 2) p.renew({ receipt, priority }, now);
    else p.enter(demand("popular", priority), now);
  }
  assert.equal(changes() - initial, 4);
  assert.equal(p.q("SELECT count(*) n FROM foreground")[0].n, 2);
  assert.equal(p.status(2000).usage.attempts, 1);
  p.finish(ticket, 2001);
  p.expire(33000);
  assert.equal(p.q("SELECT count(*) n FROM foreground")[0].n, 0);
});

test("deep waiting rooms share the daily total but claims recheck the ledger", async (t) => {
  const { pool: p } = fixture(t);
  p.q(`WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<10000)
    INSERT INTO ledger(token,job,started,ended,state,chars,duration)
    SELECT 't'||i,'a'||i,i,i+100,'done',50,1 FROM seq`);
  p.q(`WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<10000)
    INSERT INTO jobs(job,state,created,expires,ready,priority,owner,chars)
    SELECT 'j'||i,'waiting',i,40000,i,1,'own'||i,50 FROM seq`);
  p.q("UPDATE settings SET budget=500050");
  const query = p.q;
  let totals = 0;
  p.q = (sql, ...args) => {
    if (sql.includes("sum(chars),0")) totals++;
    return query(sql, ...args);
  };
  const [offer] = p.offer(14000);
  const { receipt } = p.progress("j2", 15000);
  const start = performance.now();
  for (let i = 0; i < 500; i++) {
    assert.equal(p.renew({ receipt, priority: 1 }, 15001 + i).state, "waiting");
  }
  const joined = performance.now();
  p.ctx.storage.setAlarm = async () => {};
  for (let i = 0; i < 500; i++) {
    p.expire(16000);
    assert.equal(p.enter(demand("new" + i), 16000).state, "waiting");
    await p.pump(16000);
  }
  t.diagnostic(
    `500 polls ${Math.round(joined - start)} ms, 500 distinct joins ${Math.round(performance.now() - joined)} ms`,
  );
  assert.equal(totals, 1);
  // Even if the in-memory snapshot is stale, a fresh claim must fail closed.
  p.q(
    "INSERT INTO ledger(token,started,state,chars) VALUES('extra',16001,'uncertain',50)",
  );
  assert.equal(p.claim(offer, 16002), null);
  assert.equal(totals, 2);
  assert.equal(p.renew({ receipt, priority: 1 }, 16003).state, "paused");
});

test("reservation snapshots follow refunds, reconciliation, budget edits and UTC rollover", (t) => {
  const { pool: p, restart } = fixture(t);
  p.configure({ capacity: 1, budget: 50, enabled: true }, 0);
  for (const [i, outcome] of [
    { cached: true },
    { failure: "provider_400_invalid" },
    { failure: "provider_524_unknown" },
  ].entries()) {
    const now = i * 100;
    assert.equal(p.limits(now).remaining, 50);
    p.enter(demand("job" + i), now);
    const [ticket] = p.offer(now);
    assert(p.claim(ticket, now + 1));
    assert.equal(p.limits(now + 2).remaining, 0);
    p.finish({ ...ticket, ...outcome }, now + 3);
    if (i === 2) {
      assert.equal(p.limits(now + 4).remaining, 0);
      assert.equal(restart().limits(now + 4).remaining, 0);
      assert(p.reconcile({ ...ticket, decision: "confirmed_unbilled" }).ok);
    }
    assert.equal(p.limits(now + 5).remaining, 50);
  }
  p.enter(demand("final"), 300);
  const [ticket] = p.offer(300);
  assert(p.claim(ticket, 301));
  p.finish(ticket, 302);
  assert.equal(p.limits(303).remaining, 0);
  p.configure({ capacity: 1, budget: 100, enabled: true }, 304);
  assert.equal(p.limits(305).remaining, 50);
  assert.equal(p.limits(86400000).remaining, 100);
});

test("five busy lanes retain the earliest wakeup across a burst of distinct arrivals", async (t) => {
  const { pool: p, restart } = fixture(t);
  p.configure({ capacity: 5, budget: null, enabled: true });
  for (let i = 0; i < 5; i++) p.enter(demand("active" + i), 0);
  for (const ticket of p.offer(0)) assert(p.claim(ticket, 1));
  const alarms = [];
  p.ctx.storage.getAlarm = async () => alarms.at(-1) ?? null;
  p.ctx.storage.setAlarm = async (at) => alarms.push(at);
  await p.pump(2);
  for (let i = 0; i < 1000; i++) {
    const now = 100 + i;
    p.expire(now);
    p.enter(demand("listener" + i), now);
    await p.pump(now);
  }
  assert.equal(p.status(1100).usage.attempts, 5);
  t.diagnostic(alarms.length + " alarm writes including the initial lease");
  assert.equal(alarms.length, 2);
  assert.deepEqual(alarms, [660001, 2100]);
  await p.pump(2100);
  assert.equal(alarms.at(-1), 4100);
  const q = restart();
  await q.pump(2110);
  assert.deepEqual(alarms, [660001, 2100, 4100]);
});

test("a rejected alarm write never suppresses a subsequent maintenance attempt", async (t) => {
  const { pool: p } = fixture(t);
  p.enter(demand("active"), 0);
  assert(p.claim(p.offer(0)[0], 1));
  let calls = 0,
    alarm = null;
  p.ctx.storage.getAlarm = async () => alarm;
  p.ctx.storage.setAlarm = async (at) => {
    if (++calls === 1) throw Error("storage failure");
    alarm = at;
  };
  await assert.rejects(p.pump(10), /storage failure/);
  await p.pump(11);
  await p.pump(12);
  assert.equal(calls, 2);
});

test("usage separates rolling costs, missing reports and today's actual reservations", (t) => {
  const { pool: p, restart } = fixture(t);
  const midnight = 86400000,
    now = midnight + 100;
  p.configure({ budget: 2000, capacity: 5, enabled: true }, now);
  let n = 0;
  function add(state, chars, actual = null, at = midnight) {
    p.q(
      "INSERT INTO ledger(token,job,started,state,chars,actual) VALUES(?,?,?,?,?,?)",
      String(++n),
      "job" + n,
      at,
      state,
      chars,
      actual,
    );
  }
  add("done", 1000, 1000, 99); // outside the rolling window
  add("done", 100, 40, midnight - 1);
  add("done", 200, 80);
  add("done", 200, 0);
  add("done", 400);
  add("confirmed_billed", 100);
  add("confirmed_unbilled", 500);
  add("cached", 500);
  add("rejected", 500);
  add("uncertain", 50);
  add("running", 60);
  assert.equal(p.status(now).usage.estimatedExtra, null);
  add("done", 100, 60);
  const q = restart();
  const { usage } = q.status(now);
  assert.equal(usage.samples, 3);
  assert.equal(usage.reported, 180);
  assert.equal(usage.measured, 4);
  assert.equal(usage.estimatedExtra, 225);
  assert.equal(usage.unpriced, 500);
  assert.equal(usage.pendingChars, 110);
  assert.equal(usage.reservedToday, 1110);
  assert.equal(q.limits(now, true).remaining, 2000 - usage.reservedToday);
  assert.equal(q.status(midnight * 2).usage.reservedToday, 0);
  assert.equal(q.status(midnight * 2).usage.estimatedExtra, null);
});

test("stale public demand keeps its place without spending a free slot until renewed", (t) => {
  const { pool: p, restart } = fixture(t);
  p.enter(demand("old"), 0);
  const { receipt } = p.progress("old", 1);
  p.enter(demand("fresh"), 13000);
  const q = restart();
  const [ticket] = q.offer(13001);
  assert.equal(ticket.job, "fresh");
  assert(q.claim(ticket, 13002));
  q.enter(demand("next"), 14000);
  assert.equal(q.renew({ receipt, priority: 1 }, 15000).state, "waiting");
  q.finish(ticket, 15001);
  assert.equal(q.offer(15002)[0].job, "old");
  assert.equal(q.progress("old", 15003).receipt, receipt);
});

test("a delayed consumer needs fresh public demand, independent of the receipt lifetime", (t) => {
  const { pool: p } = fixture(t);
  p.enter(demand("book"), 0);
  const [ticket] = p.offer(1);
  const { receipt } = p.progress("book", 2);
  assert.equal(p.claim(ticket, 14000), null);
  assert.equal(p.status(14000).usage.attempts, 0);
  assert.deepEqual(p.offer(14001), []);
  assert.equal(p.renew({ receipt, priority: 0 }, 19000).state, "waiting");
  const [fresh] = p.offer(19001);
  assert.notEqual(fresh.token, ticket.token);
  assert(p.claim(fresh, 19002));
  assert.equal(p.claim(ticket, 19003), null);
  assert.equal(p.status(19004).usage.attempts, 1);
});

test("private requests have no heartbeat and public polling tolerates coalescing", (t) => {
  const { pool: p } = fixture(t);
  p.enter({ ...demand("private"), owner: "admin" }, 0);
  p.progress("private", 1);
  const [ticket] = p.offer(20000);
  assert(p.claim(ticket, 20001));
  p.finish(ticket, 20002);
  p.enter(demand("public"), 21000);
  const { receipt } = p.progress("public", 21001);
  p.renew({ receipt, priority: 1 }, 23000);
  assert.equal(p.status(23000).config.freshDemandMs, 12000);
  assert(p.claim(p.offer(32999)[0], 33000));
});

test("busy offers wait for a poll without resetting a shared listener's queue age", (t) => {
  const { pool: p, restart } = fixture(t);
  p.enter(demand("earlier"), 0);
  const { receipt } = p.progress("earlier", 0);
  p.renew({ receipt, priority: 1 }, 12000);
  p.enter(demand("recent"), 15000);
  p.progress("recent", 15000);
  const q = restart();
  assert.equal(q.status(16000).config.busyDemandMs, 3000);
  const [ticket] = q.offer(16000);
  assert.equal(ticket.job, "recent");
  assert(q.claim(ticket, 16001));
  q.enter(demand("latest"), 16100);
  assert.equal(q.renew({ receipt, priority: 1 }, 16200).state, "waiting");
  q.finish(ticket, 16300);
  const [next] = q.offer(16400);
  assert.equal(next.job, "earlier");
  assert(q.claim(next, 16401));
  assert.equal(q.admissions(16401)[1].p95, 17);
});

test("a slow polling listener regains normal eligibility even under sustained pressure", (t) => {
  const { pool: p, restart } = fixture(t);
  p.enter(demand("slow"), 0);
  const { receipt } = p.progress("slow", 0);
  for (let at = 8000; at <= 112000; at += 8000)
    p.renew({ receipt, priority: 1 }, at);
  assert.deepEqual(p.offer(119999), []);
  const q = restart();
  q.enter(demand("new"), 120000);
  const [ticket] = q.offer(120000);
  assert.equal(ticket.job, "slow");
  assert(q.claim(ticket, 120001));
});

test("a busy slot still protects a stalled listener between polls", (t) => {
  const { pool: p } = fixture(t);
  p.enter(demand("buffer", 2), 0);
  const { receipt } = p.progress("buffer", 0);
  p.renew({ receipt, priority: 0 }, 10000);
  p.enter(demand("new"), 16000);
  const [ticket] = p.offer(16000);
  assert.equal(ticket.job, "buffer");
  assert(p.claim(ticket, 16001));
});

test("a queued delivery keeps the ordinary heartbeat window under pressure", (t) => {
  const { pool: p, restart } = fixture(t);
  p.enter(demand("book"), 0);
  const { receipt } = p.progress("book", 0);
  p.renew({ receipt, priority: 1 }, 14000);
  const [ticket] = p.offer(17000);
  const q = restart();
  q.enter(demand("later"), 20000);
  assert(q.claim(ticket, 22000));
  assert.equal(q.claim(ticket, 22001), null);
});

test("a fresh prefetch cannot take the last seat from a start between polls", (t) => {
  const { pool: p } = fixture(t);
  p.enter(demand("start"), 0);
  const { receipt } = p.progress("start", 0);
  p.renew({ receipt, priority: 1 }, 12000);
  p.enter(demand("prefetch", 2), 16000);
  p.progress("prefetch", 16000);
  assert.deepEqual(p.offer(16000), []);
  p.renew({ receipt, priority: 1 }, 18000);
  const [ticket] = p.offer(18001);
  assert.equal(ticket.job, "start");
  assert(p.claim(ticket, 18002));
});

test("a replan releases reservations and shared receipts without publishing a missing master", (t) => {
  const { pool: p, restart } = fixture(t);
  p.configure({ capacity: 1, budget: 50, enabled: true }, 0);
  p.enter(demand("full"), 1);
  const { receipt } = p.progress("full", 2);
  const [first] = p.offer(3);
  assert(p.claim(first, 4));
  assert.equal(p.limits(5).remaining, 0);
  assert(p.finish({ ...first, replan: true }, 6));
  const q = restart();
  assert.equal(q.renew({ receipt, priority: 1 }, 7).state, "refresh");
  assert.equal(q.status(7).releases.pending, 0);
  assert.equal(q.status(7).usage.attempts, 0);
  assert.equal(q.limits(7).remaining, 50);
  assert.equal(q.enter(demand("full"), 8).state, "waiting");
  assert.notEqual(q.progress("full", 9).receipt, receipt);
  assert.equal(q.finish({ ...first, replan: true }, 10), false);
  assert(q.claim(q.offer(11)[0], 12));
});

test("failed preflight releases credits, cools down and leaves later transport failures uncertain", (t) => {
  const { pool: p, restart } = fixture(t);
  p.configure({ capacity: 1, budget: 50, enabled: true }, 0);
  p.enter(demand("before"), 1);
  const [first] = p.offer(2);
  assert(p.claim(first, 3));
  const failure = "transport_or_storage";
  assert(p.finish({ ...first, notSubmitted: true, failure }, 4));
  const q = restart();
  assert.equal(q.status(5).usage.attempts, 0);
  assert.equal(q.status(5).attempts[0].state, "not_submitted");
  assert.equal(q.limits(5).remaining, 50);
  assert.equal(q.enter(demand("before"), 6).state, "failed");
  q.enter(demand("after"), 7);
  const [second] = q.offer(8);
  assert(q.claim(second, 9));
  assert(q.finish({ ...second, failure }, 10));
  assert.equal(q.limits(11).remaining, 0);
  assert.equal(q.status(11).usage.attempts, 1);
  assert.equal(q.status(11).attempts[0].state, "uncertain");
  assert.equal(q.status(11).releases.pending, 0);
});

test("overlap excludes only intersecting jobs, across restart, claim and publication", (t) => {
  const { pool: p, restart } = fixture(t);
  p.configure({ capacity: 5, budget: null, enabled: true }, 0);
  for (const [job, passages] of [
    ["a", ["x", "x", "y"]],
    ["b", ["y", "z"]],
    ["c", ["z"]],
    ["d", ["w"]],
  ]) {
    p.enter({ ...demand(job), passages }, 0);
    p.progress(job, 0);
  }
  const offers = p.offer(1);
  assert.deepEqual(
    offers.map((x) => x.job),
    ["a", "c", "d"],
  );
  const q = restart();
  const [a, c, d] = offers;
  assert.deepEqual(q.claim(a, 2).passages.sort(), ["x", "y"]);
  assert(q.claim(c, 2));
  assert(q.claim(d, 2));
  assert.deepEqual(q.offer(3), []);
  assert(q.finish(a, 4));
  assert(q.finish(c, 4));
  assert.deepEqual(q.offer(5), []);
  const r = restart();
  r.q("DELETE FROM releases WHERE token=?", a.token);
  assert.deepEqual(r.offer(6), []);
  r.q("DELETE FROM releases WHERE token=?", c.token);
  const [b] = r.offer(7);
  assert.equal(b.job, "b");
  assert(r.claim(b, 8));
  assert.equal(r.claim(b, 9), null);
  assert(r.finish({ ...b, replan: true }, 10));
  assert.equal(
    r.q("SELECT count(*) n FROM job_passages WHERE job='b'")[0].n,
    0,
  );
});

test("failed and expired offers cannot strand another edition", (t) => {
  for (const phase of ["rejected", "expired"]) {
    const { pool: p, restart } = fixture(t);
    p.configure({ capacity: 5, budget: null, enabled: true }, 0);
    const shared = (job) => ({ ...demand(job), passages: ["common"] });
    p.enter(shared("first"), 0);
    const [held] = p.offer(0);
    if (phase !== "expired") {
      assert(p.claim(held, 1));
      p.finish(
        phase === "rejected"
          ? { ...held, failure: "provider_400_unknown" }
          : held,
        2,
      );
    }
    p.enter(shared("second"), 27000);
    if (phase !== "rejected") assert.deepEqual(p.offer(27001), []);
    const q = restart();
    q.expire(30003);
    const [next] = q.offer(30003);
    assert.equal(next.job, "second");
    assert(q.claim(next, 30004));
    assert.equal(q.claim(held, 30005), null);
    q.expire(400000);
    assert.deepEqual(
      q.q("SELECT job FROM job_passages").map((x) => x.job),
      ["second"],
    );
  }
});

test("a paid passage stays protected until its delayed publication is acknowledged", async (t) => {
  const { pool: p, restart } = fixture(t);
  p.configure({ capacity: 5, budget: null, enabled: true }, 0);
  const edited = { ...demand("edited"), passages: ["shared", "different"] };
  p.enter({ ...demand("source"), idx: "[0]", passages: ["shared"] }, 0);
  const [ticket] = p.offer(0);
  assert(p.claim(ticket, 1));
  assert(p.finish(ticket, 2));
  p.enter(edited, 27000);
  const { receipt } = p.progress("edited", 27000);
  assert.deepEqual(p.offer(27001), []);
  p.expire(30003);
  assert.deepEqual(p.offer(30003), []);
  assert.equal(p.renew({ receipt, priority: 1 }, 30004).state, "refresh");

  const q = restart();
  q.expire(900004);
  assert.deepEqual(q.enter(edited, 900004), {
    state: "publishing",
    blocked: [0],
  });
  assert.equal(
    q.enter({ ...demand("independent"), passages: ["different"] }, 900004)
      .state,
    "waiting",
  );
  assert.deepEqual(
    q.offer(900005).map((r) => r.job),
    ["independent"],
  );
  assert.equal(q.status(900005).usage.attempts, 1);
  assert.equal(q.status(900005).releases.pending, 1);
  const ack = (token) =>
    q.fetch(
      new Request("https://internal/published", {
        method: "POST",
        body: JSON.stringify({ token }),
      }),
    );
  await ack("wrong-token");
  assert.equal(q.enter(edited, 900006).state, "publishing");
  await ack(ticket.token);
  await ack(ticket.token);
  assert.equal(q.enter(edited, 900007).state, "waiting");
  assert.equal(q.status(900007).releases.pending, 0);
  assert.equal(
    q.q("SELECT count(*) n FROM job_passages WHERE job='source'")[0].n,
    0,
  );
});

test("a partial split master does not hold the rest of the passage indefinitely", (t) => {
  const { pool: p } = fixture(t);
  p.enter({ ...demand("piece"), idx: "[0,0,50]", passages: ["shared"] }, 0);
  const [ticket] = p.offer(0);
  assert(p.claim(ticket, 1));
  assert(p.finish(ticket, 2));
  p.expire(30003);
  p.enter({ ...demand("next"), idx: "[0,50,50]", passages: ["shared"] }, 30004);
  assert.deepEqual(
    p.offer(30005).map((r) => r.job),
    ["next"],
  );
});

test("a large set of overlapping waiters still admits independent work", (t) => {
  const { pool: p } = fixture(t);
  p.configure({ capacity: 5, budget: null, enabled: true }, 0);
  p.q(`WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<10000)
    INSERT INTO jobs(job,state,created,expires,ready,priority,owner,chars)
    SELECT 'j'||i,'waiting',i,40000,i,1,'own'||i,50 FROM seq`);
  p.q("INSERT INTO job_passages SELECT job,'common' FROM jobs");
  for (let i = 0; i < 4; i++)
    p.enter({ ...demand("other" + i), passages: ["other" + i] }, 10001);
  const before = performance.now();
  const offers = p.offer(10002);
  t.diagnostic(
    "10k overlapping offers took " +
      Math.round(performance.now() - before) +
      " ms",
  );
  assert.deepEqual(
    offers.map((x) => x.job),
    ["j1", "other0", "other1", "other2", "other3"],
  );
});

test("repeated shared groups keep separate selectors and lose transient bytes on restart", async (t) => {
  const { pool: p, restart } = fixture(t);
  const now = Date.now();
  p.enter({ ...demand("source"), passages: ["same"], parts: ["2-4"] }, now);
  const [ticket] = p.offer(now);
  assert(p.claim(ticket, now));
  p.enter(
    {
      ...demand("other"),
      passages: ["same", "same", "different"],
      parts: ["0-4", "6-4", "12-4"],
    },
    now,
  );
  const { receipt } = p.progress("other", now);
  const poll = (obj, part) =>
    obj.fetch(
      new Request("https://internal/poll", {
        method: "POST",
        body: JSON.stringify({ receipt, priority: 1, part }),
      }),
    );
  const packet = new Uint8Array([0, 0, 0, 2, 91, 93, 1, 2]);
  await p.fetch(
    new Request("https://internal/preview?part=2-4", {
      method: "POST",
      headers: { "X-Attempt": ticket.token },
      body: packet,
    }),
  );
  for (const part of ["0-4", "6-4"])
    assert.deepEqual(
      new Uint8Array(await (await poll(p, part)).arrayBuffer()),
      packet,
    );
  assert.equal((await (await poll(p, "12-4")).json()).state, "waiting");
  const q = restart();
  assert.equal((await (await poll(q, "0-4")).json()).state, "waiting");
  q.expire(Date.now() + 31000);
  assert.equal(
    q.q("SELECT count(*) n FROM stream_parts WHERE job='other'")[0].n,
    0,
  );
});

test("a burst of identical arrivals shares waiting and offered work without repeated queue maintenance", async (t) => {
  const { pool: p } = fixture(t);
  let now = 1000;
  t.mock.method(Date, "now", () => now);
  const sent = [];
  p.env.JOBS = { sendBatch: async (items) => sent.push(...items) };
  let reads = 0,
    alarm = null;
  p.ctx.storage.getAlarm = async () => {
    reads++;
    return alarm;
  };
  p.ctx.storage.setAlarm = async (at) => {
    alarm = at;
  };
  const join = async (job, priority = 1) =>
    (
      await p.fetch(
        new Request("https://pool/enter", {
          method: "POST",
          body: JSON.stringify({
            ...demand(job, priority),
            owner: "listener" + now,
          }),
        }),
      )
    ).json();
  const first = await join("first");
  const second = await join("second");
  assert.equal(first.state, "offered");
  assert.equal(second.state, "waiting");
  const changes = () => p.q("SELECT total_changes() n")[0].n;
  const before = changes();
  const beforeReads = reads;
  for (let i = 0; i < 1000; i++) {
    now++;
    const job = i % 2 ? "first" : "second";
    assert.deepEqual(await join(job, i % 3 ? 1 : 2), i % 2 ? first : second);
  }
  t.diagnostic(
    `1,000 joins: ${changes() - before} SQLite changes, ${reads - beforeReads} alarm reads`,
  );
  assert.equal(sent.length, 1);
  assert.equal(changes(), before);
  assert.equal(reads, beforeReads);
  // A stall still promotes immediately and can take the unclaimed seat.
  assert.equal((await join("second", 0)).receipt, second.receipt);
  assert.equal(p.claim(sent[0].body, now), null);
  const [offer] = p.offer(now);
  assert.equal(offer.job, "second");
  assert(p.claim(offer, now));
  assert.equal((await join("second", 0)).state, "running");
  assert.equal(p.status(now).usage.attempts, 1);
  now += 31000;
  assert.notEqual((await join("first")).receipt, first.receipt);
});

test("shared joins recheck live budget, intent freshness and claim deadlines after restart", (t) => {
  const { pool: p, restart } = fixture(t);
  const start = demand("shared");
  p.enter(start, 0);
  const waiting = p.progress(start.job, 0);
  const q = restart();
  assert.deepEqual(q.recentJoin(start, 2000), waiting);
  assert.equal(q.recentJoin(start, 2001), null);
  assert.equal(q.recentJoin({ ...start, priority: 0 }, 500), null);
  q.configure({ capacity: 1, budget: 49, enabled: true }, 501);
  assert.deepEqual(q.recentJoin(start, 502), { state: "paused" });
  q.configure({ capacity: 1, budget: null, enabled: true }, 503);
  const [ticket] = q.offer(504);
  assert.equal(q.recentJoin(start, 505).state, "offered");
  q.enter(start, 30000 - 1);
  assert.equal(q.recentJoin(start, 30504), null);
  q.expire(30504);
  const [newTicket] = q.offer(30505);
  assert.notEqual(newTicket.token, ticket.token);
  assert(q.claim(newTicket, 30506));
  q.enter(start, 690505);
  assert.equal(q.recentJoin(start, 690505).state, "running");
  assert.equal(q.recentJoin(start, 690506), null);
  q.expire(690506);
  assert.equal(q.enter(start, 690507).state, "uncertain");
});

test("private benchmarks cannot supply missing public wait samples or mask stalls", (t) => {
  const { pool: p } = fixture(t);
  const add = (job, ms, duration) =>
    p.q(
      "INSERT INTO ledger(token,job,started,ended,state,chars,duration) VALUES(?,?,0,?,'done',50,?)",
      job,
      job,
      ms,
      duration,
    );
  for (let i = 0; i < 30; i++) add("private/trials/george-1/" + i, 5000, 200);
  p.enter(demand("running"), 30000);
  assert(p.claim(p.offer(30000)[0], 30000));
  p.enter(demand("pending"), 31000);
  assert.equal(p.progress("pending", 31000).seconds, null);
  for (let i = 0; i < 3; i++) add("takes/" + i, 10000, 10);
  assert.equal(p.progress("pending", 32000).seconds, 8);
  for (let i = 0; i < 5; i++)
    p.measure({ network: "test", values: [60000, 0, 1, 2, 5, 0, 0, 0] }, 32000);
  const pressure = p.pressure(32000, 1);
  assert.equal(pressure.speed, 1);
  assert.equal(pressure.samples, 3);
  assert.deepEqual(pressure.reasons, ["demand"]);
  p.measure(
    { network: "test", values: [60000, 60000, 1, 2, 5, 2, 5000, 0] },
    33000,
  );
  assert.deepEqual(p.pressure(47000, 1).reasons, ["age", "demand", "stalls"]);
  assert.deepEqual(p.pressure(47000, 2).reasons, []);
  const stale = p.pressure(86400001, 1);
  assert.equal(stale.speed, null);
  assert.equal(stale.ms, null);
  assert.equal(stale.samples, 0);
  assert.deepEqual(stale.reasons, []);
});

for (const failure of ["provider_524_unknown", "lease_expired"]) {
  test(
    "an uncertain " +
      failure +
      " holds matching passages across editions and restarts",
    (t) => {
      const { pool: p, restart } = fixture(t);
      p.configure({ capacity: 5, budget: null, enabled: true }, 0);
      const original = { ...demand("first"), passages: ["x", "y"] };
      const edit = { ...demand("edited"), passages: ["y", "z", "y"] };
      p.enter(original, 0);
      const [ticket] = p.offer(0);
      assert(p.claim(ticket, 1));
      const at = failure === "lease_expired" ? 660001 : 3;
      p.enter(edit, at - 1);
      const { receipt } = p.progress(edit.job, at - 1);
      if (failure === "lease_expired") p.expire(at);
      else assert(p.finish({ ...ticket, failure }, at));

      // Test the live transition before restart can apply upgrade cleanup.
      assert.deepEqual(p.offer(at + 1), []);
      const q = restart();
      assert.deepEqual(q.offer(at + 1), []);
      assert.equal(q.renew({ receipt, priority: 1 }, at + 2).state, "refresh");
      assert.deepEqual(q.enter(edit, at + 3), {
        state: "uncertain",
        blocked: [0, 2],
      });
      assert.equal(
        q.enter({ ...demand("other"), passages: ["z"] }, at + 3).state,
        "waiting",
      );
      const [independent] = q.offer(at + 4);
      assert.equal(independent.job, "other");
      assert.equal(q.status(at + 4).attempts.length, 1);
      assert(q.reconcile({ ...ticket, decision: "confirmed_unbilled" }).ok);
      assert.equal(q.enter(edit, at + 5).state, "waiting");
    },
  );
}

test("upgrade revokes overlapping legacy offers even after confirmed billing", (t) => {
  const { pool: p, restart } = fixture(t);
  p.enter({ ...demand("blocked"), passages: ["x"] }, 0);
  const [source] = p.offer(1);
  assert(p.claim(source, 2));
  assert(p.finish({ ...source, failure: "provider_524_unknown" }, 3));
  assert(p.reconcile({ ...source, decision: "confirmed_billed" }).ok);
  p.enter(demand("older"), 4);
  const [legacy] = p.offer(5);
  p.q("INSERT INTO job_passages VALUES('older','x')");
  const q = restart();
  assert.equal(q.claim(legacy, 6), null);
  assert.equal(
    q.enter({ ...demand("next"), passages: ["x"] }, 7).state,
    "uncertain",
  );
  assert.equal(q.status(7).attempts.length, 1);
});

test("split boundaries survive restart and only retire intersecting waiters", (t) => {
  const { pool: p, restart } = fixture(t);
  p.configure({ capacity: 1, enabled: true, budget: null }, 0);
  p.q("INSERT INTO split_groups VALUES('other')");
  p.enter({ ...demand("first"), idx: "[0,0,50]", passages: ["shared"] }, 0);
  const [ticket] = p.offer(1);
  const overlap = {
    ...demand("overlap"),
    passages: ["before", "shared", "after", "shared"],
  };
  p.enter(overlap, 2);
  p.enter({ ...demand("unrelated"), idx: "[0,50,50]", passages: ["other"] }, 2);
  assert(p.claim(ticket, 3));
  assert.deepEqual(
    p.q("SELECT job FROM jobs WHERE state='waiting'").map((r) => r.job),
    ["unrelated"],
  );
  assert(p.finish(ticket, 4));
  const next = restart();
  next.expire(30005);
  assert.deepEqual(next.enter(overlap, 30006), {
    state: "split",
    blocked: [],
    isolated: [1, 3],
  });
  next.enter(
    { ...demand("second"), idx: "[0,50,50]", passages: ["shared"] },
    30007,
  );
  assert.deepEqual(
    next.offer(30008).map((t) => t.job),
    ["second"],
  );
});

test("a cost on a rejected request prevents automatic retries and preserves its reservation", (t) => {
  for (const code of [413, 429, 401]) {
    const { pool: p, restart } = fixture(t);
    p.configure({ capacity: 2, enabled: true, budget: 100 }, 0);
    p.enter({ ...demand("paid"), passages: ["shared"] }, 0);
    const [ticket] = p.offer(1);
    assert(p.claim(ticket, 2));
    const failure =
      code === 401
        ? "provider_401_quota_exceeded"
        : "provider_" + code + "_unknown";
    assert(p.finish({ ...ticket, failure, actual: 22 }, 3));
    const q = restart();
    assert.equal(q.status(4).attempts[0].state, "uncertain");
    assert.equal(q.limits(4).remaining, 50);
    if (code === 401) assert.equal(q.config.hold, "credits");
    assert.deepEqual(q.offer(3000), []);
    q.expire(400000);
    assert.equal(
      q.enter({ ...demand("other"), passages: ["shared"] }, 400001).state,
      "uncertain",
    );
    assert.equal(q.status(400002).usage.reported, 22);
  }
});

test("old billing reviews remain accessible after 100 newer attempts", (t) => {
  const { pool: p, restart } = fixture(t);
  p.enter(demand("pending"), 0);
  const [ticket] = p.offer(1);
  p.claim(ticket, 2);
  p.finish({ ...ticket, failure: "provider_524_unknown" }, 3);
  p.q(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<125)
    INSERT INTO ledger(token,job,started,state,chars) SELECT 'new'||n,'take'||n,n+10,'done',50 FROM seq`);
  const q = restart();
  const status = q.status(1000);
  assert.equal(status.attempts.length, 100);
  assert.equal(status.billing.open, 1);
  assert.deepEqual(
    status.billing.oldest.map((a) => a.token),
    [ticket.token],
  );
  assert(q.reconcile({ token: ticket.token, decision: "confirmed_billed" }).ok);
  assert.deepEqual(q.status(1001).billing, { open: 0, oldest: [] });
  assert.equal(q.enter(demand("pending"), 1002).state, "uncertain");
});

test("one upgrade seat, interactive requests win before claim and five active calls block upgrades", (t) => {
  const { pool: p } = fixture(t);
  p.q("UPDATE settings SET capacity=5");
  const back = (name) => ({
    ...demand(name, 3),
    idx: JSON.stringify([0, null, null, null, null, null, "v2", true]),
  });
  p.enter(back("a"), 1);
  p.enter(back("b"), 1);
  const offers = p.offer(2);
  assert.equal(offers.length, 1);
  for (let i = 0; i < 5; i++) p.enter(demand("live" + i, 0), 3);
  assert.equal(p.claim(offers[0], 4), null);
  const live = p.offer(5);
  assert.equal(live.length, 5);
  for (const item of live) assert.ok(p.claim(item, 6));
  assert.deepEqual(p.offer(7), []);
  p.finish({ ...live[0], cached: true }, 8);
  assert.deepEqual(p.offer(9), []);
  p.finish({ ...live[1], cached: true }, 9);
  assert.deepEqual(p.offer(9), []);
  p.finish({ ...live[2], cached: true }, 9);
  const [next] = p.offer(9);
  assert.ok(p.claim(next, 10));
  assert.deepEqual(p.offer(12), []);
  p.finish({ ...next, failure: "provider_401_quota_exceeded" }, 13);
  assert.deepEqual(p.offer(14), []);
});

import {
  requestBook,
  scheduleBook,
  finishBook,
  bookReport,
} from "./completion-queue.mjs";
test("document checkpoints survive restarts, pauses, duplicate delivery and bounded failures", (t) => {
  const { pool: p, restart } = fixture(t);
  const input = {
    doc: "guide",
    version: "v2",
    total: 140,
    position: 76,
    legacy: false,
    address: "Guide",
    remaining: 10000,
    chars: 10000,
  };
  const first = requestBook(p.q, input, 1);
  const q = restart().q;
  for (let i = 0; i < 1000; i++)
    assert.equal(
      requestBook(q, { ...input, position: i % 140 }, i + 2).id,
      first.id,
    );
  assert.equal(bookReport(q, 5000).counts[0].n, 1);
  const offers = [];
  scheduleBook(q, 5000, false, offers);
  assert.equal(offers.length, 0);
  scheduleBook(q, 5000, true, offers);
  const old = offers.pop();
  scheduleBook(q, 130000, true, offers);
  assert.equal(finishBook(q, { ...old, state: "ready" }, 130001), false);
  assert.ok(
    finishBook(
      q,
      { ...offers.pop(), published: 45, state: "recording" },
      130002,
    ),
  );
  assert.equal(bookReport(restart().q, 130003).rows[0].published, 45);
  for (let i = 1; i <= 4; i++) {
    const now = i * 1000000;
    scheduleBook(q, now, true, offers);
    assert.ok(
      finishBook(q, { ...offers.pop(), failed: true, state: "waiting" }, now),
    );
  }
  scheduleBook(q, 6000000, true, offers);
  assert.deepEqual(offers, []);
  assert.equal(requestBook(q, input, 7000000).state, "blocked");
});
test("observation never dispatches; a live request prioritizes completion, then rotates", (t) => {
  const {
      pool: { q },
    } = fixture(t),
    offers = [];
  const book = {
    doc: "a",
    version: "v2",
    total: 12,
    position: 3,
    legacy: true,
    address: "A",
    remaining: 100,
    chars: 100,
  };
  requestBook(q, { ...book, observe: true }, 1);
  scheduleBook(q, 2000, true, offers);
  assert.deepEqual(offers, []);
  requestBook(q, book, 3000);
  requestBook(q, { ...book, doc: "b", legacy: false }, 3001);
  scheduleBook(q, 5500, true, offers);
  assert.equal(offers[0].id, "v2/b");
  finishBook(q, { ...offers.pop(), state: "recording" }, 5555);
  scheduleBook(q, 700000, true, offers);
  assert.equal(offers[0].id, "v2/a");
});

test("recording activity follows real claims through settlement and restart", t => {
  const {pool,restart} = fixture(t);
  pool.enter({...demand("take"),idx:JSON.stringify([1,0,0,null,null,null,"v2"])},0);
  const [offer] = pool.offer(1);
  assert.deepEqual(pool.recordingActivity(1),[]);
  assert.ok(pool.claim(offer,2));
  assert.deepEqual({...pool.recordingActivity(3)[0]}, {doc:"take",version:"v2",started:2,ended:null});
  pool.finish({...offer,actual:50},4);
  assert.equal(restart().recordingActivity(5)[0].ended,4);
  assert.deepEqual(pool.recordingActivity(3600005),[]);
});
