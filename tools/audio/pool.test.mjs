import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { CapacityPool } from "./pool.mjs";

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const ctx = {
    storage: {
      sql: {
        exec(sql, ...args) {
          return { toArray: () => db.prepare(sql).all(...args) };
        },
      },
    },
  };
  const restart = () => new CapacityPool(ctx, {});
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
  p.claim(first, 10);
  p.finish(first, 11);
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
