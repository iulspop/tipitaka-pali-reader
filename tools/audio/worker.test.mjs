import { gzipSync } from "node:zlib";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Miniflare } from "miniflare";

test("keyless requests share previews and one background bilingual performance", async (t) => {
  const groups = ["Bhikkhū\n\nMonks", "Ānanda\n\nFriend"];
  const calls = [];
  let authorized = false;
  const mf = new Miniflare({
    modules: true,
    scriptPath: "worker.mjs",
    compatibilityDate: "2026-07-30",
    bindings: { ELEVENLABS_API_KEY: "fake" },
    d1Databases: ["DB"],
    r2Buckets: ["AUDIO"],
    queueProducers: { JOBS: "jobs" },
    queueConsumers: {
      jobs: { maxBatchSize: 1, maxBatchTimeout: 0, maxRetries: 0 },
    },
    outboundService: async (req) => {
      if (!authorized)
        return Response.json(
          {
            detail: {
              status: "missing_permissions",
              message: "API key private_info lacks permission text_to_speech",
            },
          },
          { status: 401 },
        );
      const { inputs, settings, model_id } = await req.json();
      assert.equal(settings.stability, 0);
      assert.equal(model_id, "eleven_v4");
      const text = inputs[0].text;
      calls.push(text);
      const full = text === groups.join("\n\n");
      const raw = Buffer.from(
        JSON.stringify({
          audio_base64: Buffer.alloc(
            full ? 2000000 : 144000,
            full ? 3 : 1,
          ).toString("base64"),
          alignment: {
            characters: [...text],
            character_start_times_seconds: [...text].map((_, i) => i / 10),
          },
        }),
      );
      return new Response(
        new ReadableStream({
          start(c) {
            for (let i = 0; i < raw.length; i += 4093)
              c.enqueue(raw.subarray(i, i + 4093));
            c.close();
          },
        }),
      );
    },
  });
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  for (const sql of ["0001_audio", "0002_failure", "0003_catalog"]
    .map((name) => readFileSync("migrations/" + name + ".sql", "utf8"))
    .join("\n")
    .split(";"))
    if (sql.trim()) await db.prepare(sql).run();
  const bucket = await mf.getR2Bucket("AUDIO");
  const raw = JSON.stringify(groups);
  const id = createHash("sha256").update(raw).digest("hex");
  const packed = gzipSync(raw);
  await bucket.put(
    "plans/test",
    Buffer.concat([Buffer.alloc(12), packed, Buffer.alloc(14)]),
  );
  await db
    .prepare("INSERT INTO catalog VALUES(?, 'test',12,?)")
    .bind(id, packed.length)
    .run();
  const get = (i) =>
    mf.dispatchFetch("https://audio.test/v1/" + id + "/" + i, {
      method: "POST",
    });
  assert.equal((await get("other")).status, 404);
  assert.equal((await get(9)).status, 404);
  assert.equal((await get("0?check=1")).status, 204);
  assert.equal(await db.prepare("SELECT * FROM attempts").first(), null);
  const denied = await get(0);
  assert.equal(denied.status, 502);
  assert.deepEqual(await denied.json(), {
    code: "provider_401_missing_permissions_text_to_speech",
  });
  assert.equal(
    (await db.prepare("SELECT failure FROM attempts").first()).failure,
    "provider_401_missing_permissions_text_to_speech",
  );
  // A rejected request must not lock playback after permissions are corrected.
  authorized = true;
  const pair = await Promise.all([get(0), get(0)]);
  const preview = pair.find((r) => r.status === 200);
  assert.ok(preview, pair.map((r) => r.status).join(","));
  assert.equal(Buffer.from(await preview.arrayBuffer()).at(-1), 1);
  for (let i = 0; i < 100; i++) {
    if ((await bucket.list({ prefix: "takes/" })).objects.length === 5) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  const response = await get("1?check=1");
  const data = Buffer.from(await response.arrayBuffer());
  const end = data.readUInt32BE() + 4;
  assert.equal(JSON.parse(data.subarray(4, end)).length, groups[1].length);
  assert.equal(data.at(-1), 3);
  assert.deepEqual(calls, [groups[0], groups.join("\n\n")]);
  await db
    .prepare("INSERT INTO attempts(job, chars) VALUES ('other',25001)")
    .run();
  assert.equal((await get(0)).status, 200);
  const changed = JSON.stringify(["New translation"]);
  const updated = createHash("sha256").update(changed).digest("hex");
  await bucket.put("catalog/" + updated, changed);
  assert.equal(
    (
      await mf.dispatchFetch("https://audio.test/v1/" + updated + "/0", {
        method: "POST",
      })
    ).status,
    200,
  );
  assert.equal(calls.at(-1), "New translation");
});

test("V2 immutable delivery needs no provider, queue, catalog or admission", async (t) => {
  let calls = 0;
  const mf = new Miniflare({
    modules: true,
    scriptPath: "worker.mjs",
    compatibilityDate: "2026-07-30",
    r2Buckets: ["AUDIO"],
    outboundService() {
      calls++;
      throw Error("Unexpected provider call");
    },
  });
  t.after(() => mf.dispose());
  const bucket = await mf.getR2Bucket("AUDIO");
  const id = "a".repeat(64);
  const bytes = Buffer.from("recording");
  const asset = createHash("sha256").update(bytes).digest("hex");
  const fetchPath = (path) => mf.dispatchFetch("https://audio.test/v2/" + path);
  const current = () => fetchPath("documents/" + id);
  assert.equal((await current()).status, 404);
  await bucket.put("v2/" + asset, bytes);
  await bucket.put(
    "v2/current",
    JSON.stringify({ documents: { [id]: asset } }),
  );
  assert.deepEqual(await (await current()).json(), { manifest: asset });
  const hit = await fetchPath("assets/" + asset);
  assert.match(hit.headers.get("cache-control"), /immutable/);
  assert.deepEqual(Buffer.from(await hit.arrayBuffer()), bytes);
  await bucket.delete("v2/current");
  assert.equal((await current()).status, 404);
  assert.equal((await fetchPath("assets/current")).status, 404);
  assert.equal(
    (await fetchPath("assets/" + id)).headers.get("cache-control"),
    "no-store",
  );
  assert.equal(calls, 0);
});
