import test from "node:test";
import assert from "node:assert/strict";
import { closeDelivery, deliver, readDelivery } from "./delivery.mjs";
import { closeElapsedDeliveries } from "../retention/interval.mjs";
const end = Date.UTC(2026, 11, 28),
  day = 86400000,
  table = "events_20261221";
function fixture() {
  const store = new Map();
  let seq = 0;
  const STATE = {
    get: async (k) => store.get(k),
    async put(k, s, { onlyIf }) {
      const current = store.get(k);
      if (
        current
          ? current.etag !== onlyIf.etagMatches
          : onlyIf.etagDoesNotMatch !== "*"
      )
        return null;
      const obj = { etag: String(++seq), json: async () => JSON.parse(s) };
      store.set(k, obj);
      return obj;
    },
  };
  return {
    STATE,
    DELIVERY_JOURNAL: "1",
    COLLECT_FROM: String(end - 7 * day),
    COLLECT_UNTIL: String(end + day),
    store,
  };
}
const identity = (at) => ({ received_at_ms: at, event_id: "a".repeat(32) });
test("closing during a send blocks new writes, allows its acknowledgement and preserves the next week", async () => {
  const env = fixture();
  const started = Promise.withResolvers(),
    ack = Promise.withResolvers();
  const sink = {
    send: async () => {
      started.resolve();
      await ack.promise;
    },
  };
  const pending = deliver(env, sink, "reader", end - 1, [
    identity(end - 1),
    identity(end - 1),
  ]);
  await started.promise;
  await assert.rejects(closeDelivery(env, table, end - 1), /still open/);
  await assert.rejects(closeElapsedDeliveries(env, end), /Unresolved/);
  await assert.rejects(
    deliver(env, sink, "reader", end - 1, [identity(end - 1)]),
    /closed/,
  );
  ack.resolve();
  await pending;
  const evidence = await closeDelivery(env, table, end);
  assert.equal(evidence.counts.get("2026-12-27/reader"), 2);
  assert.deepEqual(await closeDelivery(env, table, end), evidence);
  await deliver(env, sink, "reader", end, [identity(end)]);
  assert.deepEqual(await readDelivery(env.STATE, table), evidence);
});
test("uncertain sends or failed checkpoints never authorize cleanup or trigger a replay", async () => {
  for (const reason of ["send", "checkpoint"]) {
    const env = fixture();
    let calls = 0;
    const job = deliver(
      env,
      {
        send: async () => {
          calls++;
          if (reason === "send") throw Error("lost reply");
          env.STATE.put = async () => {
            throw Error("offline");
          };
        },
      },
      "deployment",
      end - 1,
      [identity(end - 1)],
    );
    const put = env.STATE.put;
    if (reason === "send") await assert.rejects(job, /lost reply/);
    else await job;
    env.STATE.put = put;
    await assert.rejects(closeDelivery(env, table, end), /Unresolved/);
    assert.equal(calls, 1);
  }
});
test("concurrent sends reconcile by producer across both split boundaries with no raw payload", async () => {
  const env = { ...fixture(), SUNDAY_FROM: "2026-12-27" };
  const sink = { send: async () => {} };
  await Promise.all(
    ["reader", "reader", "feedback", "probe", "deployment", "audio"].map((p) =>
      deliver(env, sink, p, end - day - 1, [
        { ...identity(end - day - 1), private: "never-store" },
      ]),
    ),
  );
  await deliver(env, sink, "probe", end - day, [identity(end - day)]);
  await closeElapsedDeliveries(env, end + day);
  const main = await readDelivery(env.STATE, table);
  assert.equal(main.counts.size, 5);
  assert.equal(main.counts.get("2026-12-26/reader"), 2);
  assert.equal(
    (await readDelivery(env.STATE, "events_20261227_sun")).counts.get(
      "2026-12-27/probe",
    ),
    1,
  );
  for (const entry of env.store.values())
    assert.doesNotMatch(JSON.stringify(await entry.json()), /never-store/);
  await assert.rejects(readDelivery(env.STATE, "events_20261228"), /Missing/);
});

import { createRequire } from "node:module";
import { probe, publishReleases } from "./worker.mjs";
test("isolated R2 records scheduled production sends and seals even a one-minute collection window", async (t) => {
  const { Miniflare } = createRequire(
    new URL("../../audio/package.json", import.meta.url),
  )("miniflare");
  const mf = new Miniflare({
    modules: true,
    script: "export default {}",
    compatibilityDate: "2026-07-30",
    r2Buckets: ["STATE"],
  });
  t.after(() => mf.dispose());
  const at = end - 7 * day;
  const sent = [];
  const env = {
    ...fixture(),
    STATE: await mf.getR2Bucket("STATE"),
    COLLECT_UNTIL: String(at + 60000),
    COLLECT: "1",
    PROJECTED_CENTS: "150",
    STAGE: "production",
    TABLE: table,
    RELEASE_EVENTS: "1",
    PROBES: "1",
    READER_DEPLOYMENTS: JSON.stringify([{ build: "1234567890abcdef", at }]),
    STREAM: { send: async (rows) => sent.push(...rows) },
  };
  await Promise.all([probe(env, at, true), publishReleases(env, at)]);
  assert.equal(sent.length, 2);
  await closeElapsedDeliveries(env, end + 2 * 3600000);
  const result = await readDelivery(env.STATE, table);
  assert.deepEqual(Object.fromEntries(result.counts), {
    "2026-12-21/deployment": 1,
    "2026-12-21/probe": 1,
  });
  await assert.rejects(probe(env, at), /Delivery closed/);
  assert.equal(sent.length, 2);
});

import { dailyDelivery } from "./delivery.mjs";
test("daily journal counts physical duplicates and deployment sends separately from probes and adjacent UTC dates", async () => {
  const env = fixture();
  const sink = { send: async () => {} };
  const from = end - day;
  const row = { ...identity(from), producer: "reader", origin: "reader" };
  const release = { ...row, producer: "deployment", origin: "service" };
  await deliver(env, sink, "reader", from, [row, row]);
  await deliver(env, sink, "deployment", from, [release]);
  await deliver(env, sink, "probe", from, [identity(from)]);
  const result = await dailyDelivery(env, from, [
    row,
    row,
    { ...row, received_at_ms: end },
    { ...row, received_at_ms: from - 1 },
    { ...row, origin: "synthetic", producer: "probe" },
    { ...row, origin: "service", producer: "feedback" },
  ]);
  assert.deepEqual(
    result.map((r) => [r.producer, r.status, r.visible]),
    [
      ["reader", "matched", 2],
      ["audio", "quiet", 0],
      ["feedback", "untracked", 1],
      ["deployment", "mismatch", 0],
    ],
  );
  await assert.rejects(dailyDelivery(env, from + 1, []), /midnight/);
});

test("equal volume cannot disguise a replay replacing a different receipt", async () => {
  const env = fixture();
  const from = end - day;
  const row = { ...identity(from), origin: "reader", producer: "reader" };
  const other = { ...row, event_id: "b".repeat(32) };
  const sink = { send: async () => {} };
  await deliver(env, sink, "reader", from, [row, other]);
  const status = async (rows) =>
    (await dailyDelivery(env, from, rows))[0].status;
  assert.equal(await status([other, row]), "matched");
  assert.equal(await status([row, row]), "mismatch");
  assert.equal(
    await status([row, { ...other, received_at_ms: from + 1 }]),
    "mismatch",
  );
  for (const record of env.store.values())
    assert.doesNotMatch(JSON.stringify(await record.json()), /a{32}|b{32}/);
});
