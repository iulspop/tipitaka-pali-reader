import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { trials, trialDemand } from "./trials.mjs";
test("approved private trial inputs are bounded and derived only from frozen editions", () => {
  let total = 0;
  for (const [name, [id, start, end, chars]] of Object.entries(trials)) {
    total += chars;
    if (!existsSync("catalog/" + id)) continue;
    const raw = readFileSync("catalog/" + id);
    assert.equal(createHash("sha256").update(raw).digest("hex"), id);
    assert.equal(JSON.parse(raw).slice(start, end).join("\n\n").length, chars);
    assert.equal(trialDemand(name).chars, chars);
  }
  assert.equal(total, 11638);
  assert.equal(trialDemand("constructor"), null);
  assert.equal(trialDemand("../public"), null);
});

import { Miniflare } from "miniflare";
for (const name of ["crossing-stream", "discourse-stream"])
  test(
    name + " uses one claim, no public artifacts and no replay",
    { skip: !existsSync("catalog/" + trialDemand(name).doc) },
    async (t) => {
      let calls = 0;
      const mf = new Miniflare({
        modules: true,
        scriptPath: "worker.mjs",
        compatibilityDate: "2026-07-30",
        bindings: { ELEVENLABS_API_KEY: "fake" },
        durableObjects: {
          POOL: { className: "CapacityPool", useSQLite: true },
        },
        d1Databases: ["DB"],
        r2Buckets: ["AUDIO"],
        queueProducers: { JOBS: "jobs" },
        queueConsumers: {
          jobs: { maxBatchSize: 1, maxBatchTimeout: 0, maxRetries: 0 },
        },
        outboundService: async (req) => {
          calls++;
          assert(req.url.includes("/stream/with-timestamps"));
          const text = (await req.json()).inputs[0].text;
          return new Response(
            [text.slice(0, 100), text.slice(100)]
              .map((s, k) =>
                JSON.stringify({
                  audio_base64: Buffer.alloc(96000, 1).toString("base64"),
                  alignment: {
                    characters: [...s],
                    character_start_times_seconds: [...s].map(
                      (_, i) => k + i / s.length,
                    ),
                  },
                }),
              )
              .join("\n"),
          );
        },
      });
      t.after(() => mf.dispose());
      const db = await mf.getD1Database("DB");
      for (const sql of ["0001_audio", "0002_failure", "0003_catalog"]
        .map((n) => readFileSync("migrations/" + n + ".sql", "utf8"))
        .join("\n")
        .split(";"))
        if (sql.trim()) await db.prepare(sql).run();
      const bucket = await mf.getR2Bucket("AUDIO");
      const { job, doc } = trialDemand(name);
      await bucket.put("catalog/" + doc, readFileSync("catalog/" + doc));
      const ns = await mf.getDurableObjectNamespace("POOL"),
        stub = ns.get(ns.idFromName("elevenlabs:primary"));
      const send = async () =>
        (
          await stub.fetch("https://internal/trial", {
            method: "POST",
            body: JSON.stringify({ name, confirm: job }),
          })
        ).json();
      await send();
      let result;
      for (let i = 0; i < 60; i++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        result = await send();
        if (result.state === "done" || result.state === "uncertain") break;
      }
      assert.equal(result.state, "done", JSON.stringify(result));
      assert.equal(result.duration, 4);
      assert.equal(calls, 1);
      if (name === "crossing-stream") assert(await bucket.get(job + "/stream"));
      else {
        const trace = await (await bucket.get(job + "/trace")).json();
        assert.equal(trace.groups.length, 13);
        assert.equal(trace.frames.length, 2);
        assert.equal(result.chars, 3916);
      }
      assert.equal((await bucket.list({ prefix: "v2/" })).objects.length, 0);
    },
  );
