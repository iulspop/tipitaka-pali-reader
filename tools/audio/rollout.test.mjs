import test from "node:test";
import assert from "node:assert/strict";
import { Miniflare } from "miniflare";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { setTimeout as sleep } from "node:timers/promises";
import { hash } from "./catalog.mjs";
import { change, versions, layers, documents, target } from "./versions.mjs";
import { upgradeRange } from "./worker.mjs";
import { fingerprint } from "./reuse.mjs";

test("pilot, switch, rollback, and retirement are independent of text identity", async () => {
  const a = await hash("a"),
    b = await hash("b");
  const root = { version: 2, documents: { [a]: "old", [b]: "other" } };
  assert.equal(
    await hash(JSON.stringify(versions.v1)),
    "fa504ef96f10e911bf08cf63de5c7f4797b95846c18906ea2f3c724fe570b741",
  );
  assert.equal(target(change(root, "rollback"), a), "v1");
  const pilot = change(root, "pilot", "v1", [a]);
  assert.equal(target(pilot, a), "v1");
  assert.equal(target(pilot, b), "v2");
  const rolled = change(change(pilot, "activate", "v1"), "rollback");
  assert.deepEqual(layers(rolled, a), ["v2", "v1"]);
  assert.deepEqual(layers(change(rolled, "retire", "v1"), a), ["v2"]);
  assert.equal(documents(rolled, "v1")[a], "old");
  const line = [[0, "S", "en", 0]];
  assert.notEqual(
    await fingerprint("thus", line, versions.v1),
    await fingerprint("thus", line, versions.v2),
  );
  assert.notEqual(
    await fingerprint("thus", line),
    await fingerprint("so", line),
  );
  assert.deepEqual(
    upgradeRange({ chapters: [{}, {}], groups: Array(100) }, 32, [0, 30, 36]),
    [32, 36],
  );
  assert.deepEqual(
    upgradeRange({ chapters: [{}, {}], groups: Array(100) }, 0, []),
    [0, 12],
  );
});

test(
  "real Worker serves legacy through concurrent demand, background publish and rollback",
  { timeout: 30000 },
  async (t) => {
    const calls = [];
    const gate = Promise.withResolvers();
    const mf = new Miniflare({
      modules: true,
      modulesRoot: "..",
      scriptPath: "worker.mjs",
      compatibilityDate: "2026-07-30",
      bindings: { ELEVENLABS_API_KEY: "fake" },
      d1Databases: ["DB"],
      r2Buckets: ["AUDIO"],
      durableObjects: { POOL: { className: "CapacityPool", useSQLite: true } },
      queueProducers: { JOBS: "jobs" },
      queueConsumers: {
        jobs: { maxBatchSize: 1, maxBatchTimeout: 0, maxRetries: 0 },
      },
      outboundService: async (req) => {
        assert.equal(new URL(req.url).hostname, "api.elevenlabs.io");
        const text = (await req.json()).inputs[0].text;
        calls.push(text);
        await gate.promise;
        return Response.json(
          {
            audio_base64: Buffer.alloc(96000, 1).toString("base64"),
            alignment: {
              characters: [...text],
              character_start_times_seconds: [...text].map((_, i) => i / 20),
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
    const id = await save("catalog/", ["Evaṃ\n\nThus"]);
    const asset = await save("v2/", Buffer.from("prior"));
    const revision = await save("v2/", {
      version: 2,
      performance: await hash(JSON.stringify(versions.v1)),
      edition: id,
      entries: [[{ asset }]],
    });
    const root = { version: 2, documents: { [id]: revision } };
    const update = async (index) =>
      bucket.put("v2/current", JSON.stringify(index));
    await update(root);
    const prefix = "private/timings/";
    const block = gzipSync(
      JSON.stringify([
        [
          [0, "SN:1", "pi", 0, [[0, 0, 4]]],
          [0, "SN:1", "en", 6, [[0, 0, 4]]],
        ],
      ]),
    );
    const archive = await save(prefix, block);
    const shard = await save(prefix, {
      archive,
      plans: {
        [id]: { document: "SN:1", blocks: [[0, block.length, archive]] },
      },
    });
    await bucket.put(
      prefix + "current",
      JSON.stringify({ id: await save(prefix, { [id.slice(0, 2)]: shard }) }),
    );
    const doc = async () =>
      (await mf.dispatchFetch("https://test/v2/documents/" + id)).json();
    const post = (path) =>
      mf.dispatchFetch("https://test/" + path, { method: "POST" });
    const play = () => post("v2/listened/" + id + "/0");
    const cached = async () => (await post("v1/" + id + "/0?check=1")).text();
    assert.deepEqual(await doc(), { manifest: revision, legacy: true });
    assert.equal(await cached(), "prior");
    await update(change(root, "pause"));
    await play();
    assert.equal(calls.length, 0);
    await update(change(root, "resume"));
    for (let i = 0; i < 20; i++)
      await Promise.all(Array.from({ length: 50 }, play));
    for (let n = 0; n < 140 && !calls.length; n++) await sleep(50);
    assert.deepEqual(calls, ["ಏವಂ\n\nThus"]);
    assert.equal(await cached(), "prior");
    // Switch away while the provider already has the request.
    await update(change(root, "activate", "v1"));
    gate.resolve();
    let index;
    for (let n = 0; n < 150; n++) {
      index = await (await bucket.get("v2/current")).json();
      if (index.documents[id]) break;
      await sleep(30);
    }
    assert.ok(index.documents[id]);
    assert.equal((await doc()).manifest, revision);
    assert.equal(await cached(), "prior");
    await update(change(index, "rollback"));
    assert.equal((await doc()).manifest, index.documents[id]);
    assert.equal(index.romanDocuments[id], revision);
    assert.equal(calls.length, 1);
  },
);
