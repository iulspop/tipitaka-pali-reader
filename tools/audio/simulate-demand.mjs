// Replay one chapter start per listener through the production SQLite scheduler.
// No credentials, network, synthesis or listener data. All times in ms.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { CapacityPool } from "./pool.mjs";
import { accountCeiling } from "./account.mjs";

// DHP pilots in docs/narration-v2.md. First schedule already includes polling.
// [characters, credits, generation ms, first schedule ms, warm ms, audio s]
const samples = [
  [3049, 1342, 53814, 8601, 461, 236.48],
  [3359, 1478, 60628, 9266, 378, 274.08],
  [4453, 1959, 80916, 8571, 332, 354],
];
const day = 86400000;
export async function replay({
  listeners,
  slots = 1,
  reuse = 0,
  burst = 0,
  titles = listeners,
  patience = 60000,
  dispatch = 250,
  mixed = false,
}) {
  for (const x of [listeners, slots, titles, patience])
    assert(Number.isSafeInteger(x) && x > 0);
  assert(
    slots <= accountCeiling && reuse >= 0 && reuse <= 1 && titles <= listeners,
  );
  assert(
    Number.isInteger(burst) &&
      burst >= 0 &&
      burst <= listeners &&
      dispatch >= 0,
  );
  const db = new DatabaseSync(":memory:");
  const statements = new Map();
  let now = day,
    alarm = null;
  const storage = {
    sql: {
      exec(sql, ...args) {
        if (!statements.has(sql)) statements.set(sql, db.prepare(sql));
        return { toArray: () => statements.get(sql).all(...args) };
      },
    },
    getAlarm: async () => alarm,
    setAlarm: async (at) => {
      alarm = at;
    },
  };
  let seed = 91;
  const random = (n) =>
    Math.floor(
      ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296) * n,
    );
  // Keep daily arrivals separate so insertion costs depend on concurrent work.
  const events = [];
  function schedule(at, run) {
    let lo = 0,
      hi = events.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (events[mid].at >= at) lo = mid + 1;
      else hi = mid;
    }
    events.splice(lo, 0, { at, run });
  }
  const arrivals = Array.from({ length: listeners }, (_, i) => ({
    at: day + (i < burst ? 0 : random(day)),
    key: String(i % titles),
    owner: String(i),
  })).sort((a, b) => b.at - a.at);
  const jobs = new Map(),
    starts = [],
    waits = [];
  let pending = 0,
    peakPending = 0,
    busy = 0,
    peak = 0,
    calls = 0,
    late = 0,
    credits = 0,
    lateCredits = 0,
    hits = 0,
    joined = 0,
    polls = 0,
    abandoned = 0;
  const pool = new CapacityPool(
    { storage },
    {
      JOBS: {
        sendBatch: async (batch) => {
          for (const { body } of batch) {
            if (body.kind === "release") {
              // Publication is instantaneous and always succeeds in this model.
              pool.q("DELETE FROM releases WHERE token=?", body.token);
            } else schedule(now + dispatch, () => claim(body));
          }
        },
      },
    },
  );
  assert(
    !pool.configure({ capacity: slots, budget: null, enabled: true }, now)
      .error,
  );
  async function claim(ticket) {
    pool.expire(now);
    const result = pool.claim(ticket, now);
    if (result) {
      const job = jobs.get(ticket.job);
      assert.equal(job.claim, null, "duplicate provider submission");
      const [, cost, service, first, , duration] = job.sample;
      job.claim = now;
      calls++;
      credits += cost;
      if (!job.live.size) {
        late++;
        lateCredits += cost;
      }
      peak = Math.max(peak, ++busy);
      assert(busy <= slots);
      schedule(now + first, () => {
        job.ready = true;
        for (const client of job.live) start(client, job);
        job.live.clear();
      });
      schedule(now + service, async () => {
        busy--;
        job.done = true;
        pool.expire(now);
        assert(pool.finish({ ...ticket, duration, actual: cost }, now));
        await pool.pump(now);
      });
    }
    await pool.pump(now);
  }
  function start(client, job) {
    client.closed = true;
    pending--;
    starts.push(Math.max(job.sample[4], now - client.at));
    waits.push(Math.max(0, job.claim - client.at));
  }
  function follow(client, status) {
    const { state, receipt, seconds } = status;
    assert(["waiting", "offered", "running"].includes(state));
    const unknown = state === "waiting" && seconds == null;
    client.unknown = unknown ? client.unknown + 1 : 0;
    const delay =
      state === "running"
        ? 1
        : seconds != null
          ? Math.min(8, Math.max(1, Math.floor(seconds / 4)))
          : client.unknown >= 3
            ? 8
            : client.unknown === 2
              ? 5
              : 3;
    const spread =
      delay === 8 || unknown
        ? random(1000)
        : !client.receipt
          ? random(delay === 1 ? 500 : 1000)
          : 0;
    client.receipt = receipt;
    schedule(now + delay * 1000 - spread, () => {
      if (client.closed) return;
      polls++;
      follow(client, pool.renew({ receipt, priority: 1 }, now));
    });
  }
  async function arrive(client) {
    const { key, owner } = client;
    const sample = samples[Number(key) % samples.length];
    let job = jobs.get(key);
    if (
      Math.floor((Number(key) + 1) * reuse) > Math.floor(Number(key) * reuse) ||
      job?.done
    ) {
      hits++;
      starts.push(sample[4]);
      return;
    }
    if (!job) {
      job = { sample, claim: null, live: new Set() };
      jobs.set(key, job);
    } else if (job.claim !== null || job.live.size) joined++;
    peakPending = Math.max(peakPending, ++pending);
    pool.expire(now);
    pool.enter(
      { job: key, chars: sample[0], doc: key, idx: 0, priority: 1, owner },
      now,
    );
    await pool.pump(now);
    if (job.ready) {
      start(client, job);
      return;
    }
    job.live.add(client);
    client.unknown = 0;
    // Independent sequence keeps the same arrivals, sample and poll jitter model.
    // Spread waiting tolerance between a quarter and 1.75 times the mean.
    const tolerance = mixed
      ? Math.round(
          patience * (0.25 + 1.5 * ((Number(owner) * 0.61803398875 + 0.5) % 1)),
        )
      : patience;
    schedule(now + tolerance, () => {
      if (client.closed) return;
      client.closed = true;
      job.live.delete(client);
      abandoned++;
      pending--;
    });
    follow(client, pool.progress(key, now));
  }
  try {
    while (events.length || arrivals.length || alarm !== null) {
      const due = events.at(-1)?.at ?? Infinity,
        next = arrivals.at(-1)?.at ?? Infinity;
      now = Math.min(due, next, alarm ?? Infinity);
      if (now === alarm) {
        alarm = null;
        pool.expire(now);
        await pool.pump(now);
      } else if (now === due) await events.pop().run();
      else await arrive(arrivals.pop());
    }
    assert.equal(starts.length + abandoned, listeners);
    assert.equal(pending, 0);
    assert.equal(busy, 0);
    assert.equal(pool.q("SELECT count(*) n FROM ledger")[0].n, calls);
    assert.equal(
      pool.q(
        "SELECT count(*) n FROM jobs WHERE state IN ('running','waiting','offered')",
      )[0].n,
      0,
    );
    const p95 = (xs) =>
      xs.sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1] ?? null;
    return {
      listeners,
      slots,
      reuse,
      burst,
      titles,
      patience,
      mixed,
      peakPending,
      peak,
      hits,
      joined,
      abandoned,
      calls,
      late,
      credits,
      lateCredits,
      polls,
      fast: starts.filter((x) => x <= 10000).length,
      startP95: p95(starts),
      queueP95: p95(waits),
    };
  } finally {
    db.close();
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  for (const listeners of [1000, 10000])
    for (const slots of [1, accountCeiling]) {
      for (const params of process.argv.includes("--patience")
        ? [
            { mixed: true, patience: 30000 },
            { mixed: true },
            { mixed: true, patience: 120000 },
          ]
        : [
            {},
            { reuse: 0.2 },
            { burst: listeners / 10, titles: 10 },
            { burst: listeners / 10, reuse: 0.2 },
          ]) {
        console.log(
          JSON.stringify(await replay({ listeners, slots, ...params })),
        );
      }
    }
}
