import { validate } from "../observability/contracts/events.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { Miniflare } from "miniflare";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { setTimeout as sleep } from "node:timers/promises";
import { hash } from "./catalog.mjs";
import { change } from "./versions.mjs";
for (const retry of [false, true,"adaptive"])
  test(
    retry==="adaptive" ? "adaptive playback skips gaps, ignores passive requests and withdraws on stop" : retry
      ? "a rate-limited guide retries once under concurrent demand and publishes"
      : "a guide completes across sections after disconnect and serves the next listener without synthesis",
    { timeout: 60000 },
    async (t) => {
      const calls = [],
        events = [];
      const gate = Promise.withResolvers();
      let rejectedAt;
      const mf = new Miniflare({
        modules: true,
        modulesRoot: "..",
        scriptPath: "edge.mjs",
        script: readFileSync("edge.mjs", "utf8").replace(
          "@evan/opus/wasm/opus.wasm",
          "./node_modules/@evan/opus/wasm/opus.wasm",
        ),
        modulesRules: [{ type: "CompiledWasm", include: ["**/*.wasm"] }],
        compatibilityDate: "2026-07-30",
        bindings: {
          ADAPTIVE: retry==="adaptive"?"1":"0",
          ELEVENLABS_API_KEY: "fake",
          OPUS_PUBLICATION: "1",
          COLLECT: "1",
          OBS_JOB_KEY: "test-only",
        },
        serviceBindings: {
          TELEMETRY: async (req) => {
            events.push(...(await req.json()));
            return new Response(null, { status: 202 });
          },
        },
        d1Databases: ["DB"],
        r2Buckets: ["AUDIO"],
        durableObjects: {
          POOL: { className: "CapacityPool", useSQLite: true },
        },
        queueProducers: { JOBS: "jobs" },
        queueConsumers: {
          jobs: { maxBatchSize: 1, maxBatchTimeout: 0, maxRetries: 0 },
        },
        outboundService: async (req) => {
          assert.equal(new URL(req.url).hostname, "api.elevenlabs.io");
          const text = (await req.json()).inputs[0].text;
          calls.push(text);
          await gate.promise;
          if (retry===true && !rejectedAt) {
            rejectedAt = Date.now();
            return Response.json(
              { detail: { status: "too_many_concurrent_requests" } },
              { status: 429, headers: { "retry-after": "2" } },
            );
          }
          if (retry===true && text === calls[0])
            assert.ok(Date.now() - rejectedAt >= 2000);
          return Response.json(
            {
              audio_base64: Buffer.alloc(96000, 1).toString("base64"),
              alignment: {
                characters: [...text],
                character_start_times_seconds: [...text].map(
                  (_, i) => i / text.length,
                ),
              },
            },
            { headers: { "character-cost": "15" } },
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
      const bucket = await mf.getR2Bucket("AUDIO");
      async function save(prefix, value) {
        const data = Buffer.isBuffer(value)
          ? value
          : Buffer.from(JSON.stringify(value));
        const digest = Buffer.from(
          await crypto.subtle.digest("SHA-256", data),
        ).toString("hex");
        await bucket.put(prefix + digest, data);
        return digest;
      }
      const groups = Array.from(
        { length: 3 },
        (_, i) => "Guide " + i + " " + "word ".repeat(310),
      );
      const id = await save("catalog/", groups);
      const prefix = "private/timings/";
      const block = gzipSync(
        JSON.stringify(
          groups.map((_, i) => [[i, "EN:" + i, "en", 0, [[0, 0, 4]]]]),
        ),
      );
      const archive = await save(prefix, block);
      const shard = await save(prefix, {
        archive,
        plans: {
          [id]: {
            document: "Guide",
            sections: [0, 1, 2],
            blocks: [[0, block.length, archive]],
          },
        },
      });
      await bucket.put(
        prefix + "current",
        JSON.stringify({ id: await save(prefix, { [id.slice(0, 2)]: shard }) }),
      );
      const initial = { version: 2, documents: {} };
      const setup = async (root) =>
        bucket.put("v2/current", JSON.stringify(root));
      const post = async (n) =>
        (
          await mf.dispatchFetch("https://test/v2/completion/" + id + "/" + n, {
            method: "POST",
          })
        ).json();
      const status = async () =>
        (await mf.dispatchFetch("https://test/v2/completion/" + id)).json();
      if (retry==="adaptive") {
        await setup(change(initial,"completion","live"));
        assert.equal((await post(1)).state,"adaptive");
        assert.equal((await status()).state,"unknown");
        assert.equal(calls.length,0);
        const send=(seq,payload)=>mf.dispatchFetch("https://test/v2/window/"+id,{
          method:"POST",body:JSON.stringify({session:"a".repeat(24),seq,elapsed:0,...payload})
        });
        assert.equal((await send(1,{groups:[[1,0],[2,60]]})).status,400);
        assert.equal((await send(2,{groups:[[1,0]]})).status,204);
        gate.resolve();
        for(let i=0;i<40 && (await status()).state!=="idle";i++) await sleep(500);
        assert.equal((await status()).state,"idle",JSON.stringify(await status()));
        assert.deepEqual(calls.map(t=>t.slice(0,7)),["Guide 1"]);
        await send(3,{groups:[[2,0]]});
        await send(4,{stop:true});
        await send(3,{groups:[[0,0]]});
        await sleep(2400);
        assert.equal((await status()).state,"idle");
        assert.equal(calls.length,1);
        return;
      }
      await setup(change(initial, "completion", "observe"));
      assert.equal((await post(1)).state, "observed");
      assert.equal(calls.length, 0);
      await setup(change(initial, "completion", "pilot", [id]));
      assert.equal((await post(1)).state, "queued");
      for (let i = 0; i < 20; i++)
        await Promise.all(Array.from({ length: 50 }, (_, n) => post(n % 3)));
      gate.resolve();
      let result;
      for (let i = 0; i < 95; i++) {
        result = await status();
        if (["ready", "blocked"].includes(result.state)) break;
        await sleep(500);
      }
      assert.equal(
        result.state,
        "ready",
        JSON.stringify({ result, calls: calls.length }),
      );
      assert.deepEqual(
        calls
          .slice(Number(retry))
          .map((c) => c.slice(0, 7))
          .sort(),
        ["Guide 0", "Guide 1", "Guide 2"],
      );
      assert.equal(calls[0].slice(0, 7), "Guide 1");
      assert.equal((await post(0)).state, "ready");
      const manifest = await (await bucket.get("v2/" + result.variant)).json();
      assert.equal(manifest.entries.length, 3);
      assert.ok(manifest.entries.every(([t]) => t.opus.length === 1));
      assert.equal(calls.length, 3 + Number(retry));
      const named = (name) => events.filter((e) => e.name === name);
      for (
        let i = 0;
        i < 30 &&
        !named("document.completion").some((e) => e.state === "ready");
        i++
      )
        await sleep(50);
      const states = named("document.completion").map((e) => e.state);
      assert.deepEqual(states.slice(0, 2), ["observed", "queued"]);
      assert.equal(states.at(-1), "ready");
      assert.equal(states.filter((s) => s === "queued").length, 1);
      assert.ok(states.length < 30);
      const settlements = named("generation.settled");
      assert.equal(settlements.length, 3 + Number(retry));
      const rejected = settlements.find((e) => e.charge_state === "rejected");
      assert.equal(!!rejected, retry);
      assert.ok(
        settlements
          .filter((e) => e !== rejected)
          .every(
            (e) =>
              e.retry_count === Number(e.job_ref === rejected?.job_ref) &&
              e.charge_state === "reported",
          ),
      );
      assert.ok(
        named("audio.publish").some((e) => e.artifact_state === "published"),
      );
      assert.ok(
        named("audio.encode").some((e) => e.artifact_state === "published"),
      );
      assert.ok(events.every((e) => validate(e, "audio")));
      assert.ok(!JSON.stringify(events).includes(id));
    },
  );

import { verifyGroup } from "./completion.mjs";
import { playbackLayers } from "./versions.mjs";
test("complete older recordings stay together until atomic promotion", async () => {
  const doc = "f".repeat(64),
    root = {
      paliScript: "kannada",
      documents: { [doc]: "candidate" },
      romanDocuments: { [doc]: "previous" },
    };
  const live = change(root, "completion", "live");
  const read = async () => ({
    edition: doc,
    entries: [[{ asset: "1" }], [{ asset: "2" }]],
  });
  assert.deepEqual(await playbackLayers(null, live, doc, read), ["v1"]);
  live.completed = {
    v2: {
      [doc]: {
        master: "candidate",
        delivery: "opus-32-1",
        processing: "bilingual-1",
      },
    },
  };
  assert.equal((await playbackLayers(null, live, doc, read))[0], "v2");
  assert.equal(
    (await playbackLayers(null, change(live, "rollback"), doc, read))[0],
    "v1",
  );
});
test("a missing Opus packet or timing map cannot pass verification", async () => {
  const invalid = { asset: "a".repeat(64), timing: "b".repeat(64) };
  await assert.rejects(verifyGroup({}, invalid, invalid, [[0]]), /incomplete/);
  await assert.rejects(
    verifyGroup(
      { get: async () => null },
      invalid,
      { ...invalid, opus: [["c".repeat(64), 10]] },
      [[0]],
    ),
    /Invalid recording/,
  );
});

import { runBook } from "./completion.mjs";
test("retired translations and a paused rollout stop before admission", async () => {
  const doc = "a".repeat(64),
    job = {
      id: "v2/" + doc,
      token: "scheduled",
      doc,
      version: "v2",
      total: 2,
      due: Date.now() + 60000,
    };
  const root = { version: 2, documents: {} };
  const empty = Buffer.from("{}"),
    release = await hash("{}");
  for (const [action, expected] of [
    ["paused", "paused"],
    ["live", "superseded"],
  ]) {
    let state;
    const env = {
      POOL: {
        idFromName: (x) => x,
        get: () => ({
          fetch: async (path, req) => {
            if (path.endsWith("bookStatus")) return Response.json(job);
            state = JSON.parse(req.body).state;
            return Response.json(true);
          },
        }),
      },
      AUDIO: {
        get: async (key) => {
          if (key === "v2/current")
            return Response.json(change(root, "completion", action));
          if (key === "private/timings/current")
            return Response.json({ id: release });
          assert.equal(key, "private/timings/" + release);
          return new Response(empty);
        },
      },
    };
    await runBook(env, job, () => assert.fail("paid path reached"));
    assert.equal(state, expected);
  }
});
