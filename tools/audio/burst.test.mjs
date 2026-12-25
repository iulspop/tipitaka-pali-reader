import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { Miniflare } from "miniflare";

const hash = (data) => createHash("sha256").update(data).digest("hex");

// Miniflare serializes queue batches. Hold its actual messages, then run the
// production handler concurrently, including duplicate delivery. The wrapper
// exists only in this in-memory test Worker.
const script = `
import worker from "./worker.mjs";
import { CapacityPool as Scheduler } from "./pool.mjs";
export class CapacityPool extends Scheduler {
  async fetch(req) {
    if (new URL(req.url).pathname === "/ageRelease") {
      const {token} = await req.json();
      this.q("UPDATE jobs SET expires=? WHERE state='done' AND token=?", Date.now()-1, token);
      this.expire(Date.now());
      return Response.json(true);
    }
    return super.fetch(req);
  }
}
export default {
  async queue(batch,env){
    for(const msg of batch.messages)
      await fetch("https://tickets.invalid/", {method:"POST", body: JSON.stringify(msg.body)});
  },
  async fetch(req,env,ctx){
    if(new URL(req.url).pathname === "/dispatch"){
      try {
        await worker.queue({messages:[{body:await req.json()}]},env);
        return new Response("ok");
      } catch(e) {return new Response(e.message,{status:500});}
    }
    return worker.fetch(req,env,ctx);
  }
};`;

test(
  "five parallel consumers publish distinct editions without losing shared work",
  { timeout: 30000 },
  async (t) => {
    const tickets = [],
      calls = [];
    const gate = Promise.withResolvers();
    let peak = 0,
      active = 0;
    const mf = new Miniflare({
      modules: true,
      modulesRoot: "..",
      script,
      scriptPath: "burst-entry.mjs",
      compatibilityDate: "2026-07-30",
      durableObjects: { POOL: { className: "CapacityPool", useSQLite: true } },
      bindings: { ELEVENLABS_API_KEY: "fake" },
      r2Buckets: ["AUDIO"],
      d1Databases: ["DB"],
      queueProducers: { JOBS: "jobs" },
      queueConsumers: {
        jobs: { maxBatchSize: 1, maxBatchTimeout: 0, maxRetries: 0 },
      },
      outboundService: async (req) => {
        if (req.url === "https://tickets.invalid/") {
          tickets.push(await req.json());
          return new Response("ok");
        }
        assert.equal(new URL(req.url).hostname, "api.elevenlabs.io");
        const { inputs } = await req.json();
        const text = inputs[0].text;
        calls.push(text);
        peak = Math.max(++active, peak);
        await gate.promise;
        active--;
        return Response.json(
          {
            audio_base64: Buffer.alloc(96000, 1 + Number(text.at(-1))).toString(
              "base64",
            ),
            alignment: {
              characters: [...text],
              character_start_times_seconds: [...text].map((_, i) => i / 20),
            },
          },
          {
            headers: {
              "maximum-concurrent-requests": "5",
              "character-cost": String(text.length),
            },
          },
        );
      },
    });
    t.after(() => {
      gate.resolve();
      return mf.dispose();
    });
    const db = await mf.getD1Database("DB");
    for (const name of [
      "0001_audio",
      "0002_failure",
      "0003_catalog",
      "0004_reusable",
    ])
      for (const sql of readFileSync(
        "migrations/" + name + ".sql",
        "utf8",
      ).split(";"))
        if (sql.trim()) await db.prepare(sql).run();
    const ns = await mf.getDurableObjectNamespace("POOL");
    const stub = ns.get(ns.idFromName("elevenlabs:primary"));
    const admin = async (method, body = {}) =>
      (
        await stub.fetch("https://internal/" + method, {
          method: "POST",
          body: JSON.stringify(body),
        })
      ).json();
    assert.equal(
      (await admin("configure", { capacity: 5, budget: null, enabled: true }))
        .capacity,
      5,
    );
    const bucket = await mf.getR2Bucket("AUDIO");
    async function save(v) {
      const data = Buffer.isBuffer(v) ? v : Buffer.from(JSON.stringify(v));
      const key = hash(data);
      await bucket.put("private/timings/" + key, data);
      return key;
    }
    const ids = [],
      shards = {};
    for (let i = 0; i < 10; i++) {
      const raw = JSON.stringify(["Evaṃ " + i + "\n\nThus " + i]);
      const id = hash(raw);
      ids.push(id);
      await bucket.put("catalog/" + id, raw);
      const document = "SN:" + i;
      const block = gzipSync(
        JSON.stringify([
          [
            [0, document, "pi", 0, [[0, 0, 4]]],
            [1, document, "en", 8, [[0, 0, 4]]],
          ],
        ]),
      );
      const archive = await save(block);
      const shard = await save({
        archive,
        plans: {
          [id]: {
            document,
            address: document,
            blocks: [[0, block.length, archive]],
          },
        },
      });
      assert.ok(!shards[id.slice(0, 2)]);
      shards[id.slice(0, 2)] = shard;
    }
    await bucket.put(
      "private/timings/current",
      JSON.stringify({ id: await save(shards) }),
    );
    await bucket.put(
      "v2/current",
      JSON.stringify({ version: 2, documents: {} }),
    );
    const post = (path, n, body) =>
      mf.dispatchFetch("https://audio.test/" + path, {
        method: "POST",
        body,
        headers: { "CF-Connecting-IP": "192.0.2." + (n + 1) },
      });
    const dispatch = async (ticket) => {
      const r = await post("dispatch", 0, JSON.stringify(ticket));
      assert.equal(r.status, 200, await r.text());
    };
    async function until(predicate) {
      for (let i = 0; i < 300; i++) {
        if (predicate()) return;
        await sleep(20);
      }
      assert.fail(
        JSON.stringify({ tickets: tickets.length, calls, peak, active }),
      );
    }
    const responses = await Promise.all(
      Array.from({ length: 50 }, (_, i) => post("v1/" + ids[i % 10] + "/0", i)),
    );
    const receipts = new Map();
    for (const [i, r] of responses.entries()) {
      const status = await r.json();
      assert.equal(r.status, 202, JSON.stringify(status));
      assert.ok(status.receipt);
      if (i >= 10) assert.equal(receipts.get(i % 10), status.receipt);
      receipts.set(i % 10, status.receipt);
    }
    assert.equal(new Set(receipts.values()).size, 10);
    await until(() => tickets.length === 5);
    const first = tickets.splice(0);
    // The next passage becomes urgent after five tickets have left the
    // scheduler but before delivery. Promote a real waiting receipt.
    let urgent;
    for (const [i, receipt] of receipts) {
      const r = await post("v2/wait", i, receipt);
      if ((await r.json()).state === "waiting") {
        urgent = i;
        const promotion = await post("v2/wait?intent=stall", i, receipt);
        assert.equal((await promotion.json()).receipt, receipt);
        break;
      }
    }
    assert.notEqual(urgent, undefined);
    const stream = await stub.fetch("https://internal/recordingStream", {
      headers: { Upgrade: "websocket" },
    });
    assert.equal(stream.status, 101);
    const messages = [];
    stream.webSocket.addEventListener("message", e => messages.push(e.data));
    stream.webSocket.accept();
    stream.webSocket.send("ping");
    await until(() => messages.includes("pong"));
    const original = Promise.all([...first, ...first].map(dispatch));
    await until(() => active === 4 && tickets.length === 1);
    await until(() => messages.includes("change"));
    assert.ok(messages.every(m => m === "pong" || m === "change"));
    stream.webSocket.close(1000);
    const replacement = tickets.shift();
    assert(!first.some((t) => t.job === replacement.job));
    const wave = Promise.all([
      original,
      dispatch(replacement),
      dispatch(replacement),
    ]);
    await until(() => active === 5);
    assert.ok(calls.includes("ಏವಂ " + urgent + "\n\nThus " + urgent));
    // Remaining listeners join the ten existing jobs during saturation.
    const joined = [];
    for (let batch = 0; batch < 19; batch++) {
      await Promise.all(
        Array.from({ length: 50 }, async (_, i) => {
          const start = performance.now();
          const r = await post("v1/" + ids[i % 10] + "/0", i);
          assert.equal(r.status, 202);
          assert.equal((await r.json()).receipt, receipts.get(i % 10));
          joined.push(performance.now() - start);
        }),
      );
    }
    joined.sort((a, b) => a - b);
    t.diagnostic(
      "950 additional joins, local p95 " +
        Math.round(joined[Math.ceil(0.95 * joined.length) - 1]) +
        " ms",
    );
    assert.equal(calls.length, 5);
    assert.equal(tickets.length, 0);
    gate.resolve();
    await wave;
    await until(() => tickets.length === 10);
    const second = tickets.filter((x) => !x.kind);
    assert.equal(second.length, 5);
    await Promise.all(second.map(dispatch));
    await until(() => tickets.length === 15);
    const releases = tickets.filter((x) => x.kind === "release");
    assert.equal(releases.length, 10);
    for (let i = 0; i < 10; i += 5)
      await Promise.all(releases.slice(i, i + 5).map(dispatch));
    assert.equal(peak, 5);
    assert.equal(calls.length, 10);
    assert.equal(new Set(calls).size, 10);
    const index = await (await bucket.get("v2/current")).json();
    assert.deepEqual(Object.keys(index.documents).sort(), [...ids].sort());
    await admin("configure", { capacity: 1, budget: 0, enabled: false });
    for (const [i, id] of ids.entries()) {
      const res = await post("v1/" + id + "/0", i);
      assert.equal(res.status, 200);
      const bytes = Buffer.from(await res.arrayBuffer());
      const manifest = await (
        await bucket.get("v2/" + index.documents[id])
      ).json();
      const [take] = manifest.entries[0];
      assert.equal(hash(bytes), take.asset);
      assert.equal(bytes.at(-1), i + 1);
      const timing = await (await bucket.get("v2/" + take.timing)).json();
      assert.deepEqual(
        timing.passages.map((p) => [p.place, p.lang]),
        [
          ["SN:" + i, "pi"],
          ["SN:" + i, "en"],
        ],
      );
      const get = await mf.dispatchFetch(
        "https://audio.test/v2/assets/" + take.asset,
      );
      assert.equal(get.status, 200);
      assert.ok(bytes.equals(Buffer.from(await get.arrayBuffer())));
    }
    const status = await admin("status");
    assert.equal(status.releases.pending, 0);
    assert.equal(
      status.admissions.find((row) => row.intent === "start").admitted,
      9,
    );
    assert.equal(
      status.admissions.find((row) => row.intent === "stall").admitted,
      1,
    );
    assert.equal(
      status.admissions.reduce(
        (sum, row) => sum + row.expired + row.cleared,
        0,
      ),
      0,
    );
    assert.equal(
      (await db.prepare("SELECT count(*) n FROM attempts").first()).n,
      10,
    );
    assert.equal(calls.length, 10);
    // Two new editions overlap while four lanes remain free. Hold both
    // synthesis and publication messages to test the two race windows.
    await admin("configure", { capacity: 5, budget: null, enabled: true });
    tickets.splice(0); // All messages from the previous two waves were dispatched.
    for (const [common, original, edit, delayed] of [
      ["Shared 1", "Original 2", "Edited 3", false],
      ["Shared 4", "Original 5", "Edited 6", true],
    ]) {
      const overlapping = [];
      for (const suffix of [original, edit]) {
        const raw = JSON.stringify([common, suffix]);
        const id = hash(raw);
        overlapping.push(id);
        await bucket.put("catalog/" + id, raw);
        const block = gzipSync(
          JSON.stringify(
            [0, 1].map((i) => [[i, suffix, "en", 0, [[0, 0, 4]]]]),
          ),
        );
        const archive = await save(block);
        const shard = await save({
          archive,
          plans: {
            [id]: { document: suffix, blocks: [[0, block.length, archive]] },
          },
        });
        assert.ok(!shards[id.slice(0, 2)]);
        shards[id.slice(0, 2)] = shard;
      }
      await bucket.put(
        "private/timings/current",
        JSON.stringify({ id: await save(shards) }),
      );
      const [source, target] = overlapping.map((id) => "v1/" + id + "/");
      assert.equal((await (await post(source + 0, 1)).json()).state, "offered");
      const joining = await (await post(target + 1, 2)).json();
      assert.equal(joining.state, "waiting");
      assert.equal((await admin("status")).overlapWaits, 1);
      await until(() => tickets.length === 1);
      await dispatch(tickets.shift());
      await until(() => tickets.length === 1);
      assert.equal(tickets[0].kind, "release");
      assert.equal(
        (await (await post("v2/wait", 2, joining.receipt)).json()).state,
        "waiting",
      );
      const publication = tickets.shift();
      if (delayed) {
        // Age only the completed source. All other receipts remain fresh.
        await admin("ageRelease", publication);
        assert.equal((await post("v2/wait", 2, joining.receipt)).status, 204);
        const held = await post(target + 0, 2);
        assert.equal(held.status, 503);
        assert.deepEqual(await held.json(), { state: "publishing" });
        assert.equal(tickets.length, 0);
      } else {
        await dispatch(publication);
        await until(() => tickets.length === 1);
        await dispatch(tickets.shift());
        assert.equal((await post("v2/wait", 2, joining.receipt)).status, 204);
        assert.equal((await post(target + "0?check=1", 2)).status, 200);
      }
      assert.equal((await post(target + 1, 2)).status, 202);
      await until(() => tickets.length === 1);
      await dispatch(tickets.shift());
      await until(() => tickets.length === 1);
      await dispatch(tickets.shift());
      if (delayed) {
        await dispatch(publication);
        assert.equal((await post(target + "0?check=1", 2)).status, 200);
      }
      assert.deepEqual(calls.slice(-2), [common + "\n\n" + original, edit]);
      assert.equal(calls.length, delayed ? 14 : 12);
      assert.equal((await admin("status")).releases.pending, 0);
      assert.equal((await admin("status")).overlapWaits, 0);
      assert.equal((await post(target + "1?check=1", 2)).status, 200);
    }
  },
);

test(
  "a reserved lane wakes for aged prefetch without another listener request",
  { timeout: 15000 },
  async (t) => {
    // Only the test object can seed an aged request or inspect the alarm.
    // Let the runtime fire the real alarm. Never claim the resulting offers.
    const mf = new Miniflare({
      modules: true,
      modulesRoot: "..",
      scriptPath: "alarm-entry.mjs",
      script: `
      import { CapacityPool } from "./pool.mjs";
      export class TestPool extends CapacityPool {
        constructor(ctx) {
          super(ctx, {JOBS:{sendBatch:async () => {}}});
        }
        async fetch(request) {
          if (request.method==="POST"){
            const now=Date.now();
            this.configure({capacity:2,budget:null,enabled:true},now);
            for(const job of ["first","second"]){
              this.enter({job,owner:job,chars:50,doc:job,idx:0,priority:2},now-9000);
            }
            await this.pump(now);
          }
          return Response.json({
            alarm:await this.ctx.storage.getAlarm(),
            offers:this.q("SELECT job FROM jobs WHERE state='offered' ORDER BY job").map(r=>r.job),
            claims:this.q("SELECT count(*) n FROM ledger")[0].n
          });
        }
      }
      export default { fetch(){return new Response(null,{status:404})} };
    `,
      compatibilityDate: "2026-07-30",
      durableObjects: { POOL: { className: "TestPool", useSQLite: true } },
    });
    t.after(() => mf.dispose());
    const ns = await mf.getDurableObjectNamespace("POOL");
    const stub = ns.get(ns.idFromName("alarm"));
    const inspect = async (method) =>
      (await stub.fetch("https://internal/", { method })).json();
    const initial = await inspect("POST");
    assert.deepEqual(initial.offers, ["first"]);
    assert(initial.alarm > 0);
    let state = initial;
    for (let i = 0; i < 80 && state.offers.length === 1; i++) {
      await sleep(100);
      state = await inspect("GET");
    }
    assert.deepEqual(state.offers, ["first", "second"]);
    assert(state.alarm > initial.alarm);
    assert.equal(state.claims, 0);
  },
);
