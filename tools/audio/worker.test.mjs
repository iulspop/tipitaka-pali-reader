import { gzipSync } from "node:zlib";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sharedJob } from "../observability/fixtures/shared-job.mjs";
import { validate } from "../observability/contracts/events.mjs";
import { createHmac, createHash } from "node:crypto";
import { Miniflare } from "miniflare";
import { review } from "../narration-admin/src/review.ts";

async function englishMap(bucket, id) {
  const save = async (value) => {
    const bytes = Buffer.isBuffer(value)
      ? value
      : Buffer.from(JSON.stringify(value));
    const key = createHash("sha256").update(bytes).digest("hex");
    await bucket.put("private/timings/" + key, bytes);
    return key;
  };
  const block = gzipSync(JSON.stringify([[[0, "EN", "en", 0, [[0, 0, 4]]]]]));
  const archive = await save(block);
  const shard = await save({
    archive,
    plans: { [id]: { document: "EN", blocks: [[0, block.length, archive]] } },
  });
  await bucket.put(
    "private/timings/current",
    JSON.stringify({ id: await save({ [id.slice(0, 2)]: shard }) }),
  );
}

test("concurrent keyless listeners share one bounded bilingual performance", (t) => sharedPerformance(t, false));
test("100 listeners share a rate-limited retry and a single cost report", (t) => sharedPerformance(t, true));

async function sharedPerformance(t, retry) {
  const groups = ["Bhikkhū\n\nMonks", "Ānanda\n\nFriend"];
  const spoken = "ಭಿಕ್ಖೂ\n\nMonks\n\nಆನನ್ದ\n\nFriend";
  const calls = [];
  const events = [];
  const rehearsal = sharedJob(t);
  const listeners = rehearsal.clients.map((c) => c.token);
  const gate = Promise.withResolvers();
  let active = 0,
    peak = 0;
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
      ELEVENLABS_API_KEY: "fake",
      OPUS_PUBLICATION: "1",
      COLLECT: "1",
      OBS_JOB_KEY: "fixture",
    },
    serviceBindings: {
      TELEMETRY: async (req) => {
        events.push(...(await req.json()));
        return new Response(null, { status: 202 });
      },
    },
    durableObjects: { POOL: { className: "CapacityPool", useSQLite: true } },
    d1Databases: ["DB"],
    r2Buckets: ["AUDIO"],
    queueProducers: { JOBS: "jobs" },
    queueConsumers: {
      jobs: { maxBatchSize: 1, maxBatchTimeout: 0, maxRetries: 0 },
    },
    outboundService: async (req) => {
      peak = Math.max(++active, peak);
      await gate.promise;
      active--;
      const { inputs, settings, model_id } = await req.json();
      assert.equal(settings.stability, 0);
      assert.equal(model_id, "eleven_v4");
      const text = inputs[0].text;
      calls.push(text);
      if (retry && calls.length === 1)
        return Response.json({detail:{status:"too_many_concurrent_requests"}}, {status:429, headers:{"retry-after":"2"}});
      const full = text === spoken;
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
        {headers:{"character-cost":"15"}},
      );
    },
  });
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  for (const sql of [
    "0001_audio",
    "0002_failure",
    "0003_catalog",
    "0004_reusable",
  ]
    .map((name) => readFileSync("migrations/" + name + ".sql", "utf8"))
    .join("\n")
    .split(";"))
    if (sql.trim()) await db.prepare(sql).run();
  const bucket = await mf.getR2Bucket("AUDIO");
  const raw = JSON.stringify(groups);
  const id = createHash("sha256").update(raw).digest("hex");
  const save = async (data) => {
    const bytes = Buffer.isBuffer(data)
      ? data
      : Buffer.from(JSON.stringify(data));
    const key = createHash("sha256").update(bytes).digest("hex");
    await bucket.put("private/timings/" + key, bytes);
    return key;
  };
  const block = gzipSync(
    JSON.stringify(
      groups.map((g, i) => [
        [i, "SN:" + i, "pi", 0, [[0, 0, 4]]],
        [i, "SN:" + i, "en", g.indexOf("\n\n") + 2, [[0, 0, 4]]],
      ]),
    ),
  );
  const alt = gzipSync(
    JSON.stringify(
      groups.map((g, i) => [[i, "Commentary:" + i, "pi", 0, [[0, 42, 46]]]]),
    ),
  );
  const archive = await save(Buffer.concat([block, alt]));
  const shard = await save({
    archive,
    plans: {
      [id]: {
        document: "SN:0",
        address: "SN:0",
        blocks: [[0, block.length, await save(block)]],
        variants: {
          "Commentary:0": {
            blocks: [[block.length, alt.length, await save(alt)]],
          },
        },
      },
    },
  });
  const release = await save({ [id.slice(0, 2)]: shard });
  await bucket.put("private/timings/current", JSON.stringify({ id: release }));
  await bucket.put("v2/current", JSON.stringify({ version: 2, documents: {} }));
  const packed = gzipSync(raw);
  await bucket.put(
    "plans/test",
    Buffer.concat([Buffer.alloc(12), packed, Buffer.alloc(14)]),
  );
  await db
    .prepare("INSERT INTO catalog VALUES(?, 'test',12,?)")
    .bind(id, packed.length)
    .run();
  const get = (i, traceparent) =>
    mf.dispatchFetch("https://audio.test/v1/" + id + "/" + i, {
      method: "POST",
      headers: traceparent ? { traceparent } : {},
    });
  assert.equal((await get("other")).status, 404);
  assert.equal((await get(9)).status, 404);
  assert.equal((await get("0?check=1")).status, 204);
  assert.equal(await db.prepare("SELECT * FROM attempts").first(), null);
  const report = (values) =>
    mf.dispatchFetch("https://audio.test/v2/metrics", {
      method: "POST",
      body: JSON.stringify(values),
    });
  assert.equal((await report([5000, 5000, 1, 400, 0, 0, 0, 0])).status, 204);
  assert.equal((await report({ document: id })).status, 400);
  assert.equal(
    (await report([1, 0, 0, 0, 0, 0, 0, 0, "metadata"])).status,
    400,
  );
  assert.equal(calls.length, 0);
  await rehearsal.start();
  const receipts = await Promise.all(
    rehearsal.clients.map(async ({ header }, i) => {
      const response = await get(i % 2, header);
      // Synthesis is held behind the gate, so every listener must join.
      assert.equal(response.status, 202);
      const { receipt } = await response.json();
      assert.ok(receipt);
      return receipt;
    }),
  );
  const receipt = receipts[0];
  assert.ok(receipts.every((x) => x === receipt));
  const poll = (token) =>
    mf.dispatchFetch("https://audio.test/v2/wait", {
      method: "POST",
      body: token,
    });
  const waiting = await poll(receipt);
  assert.equal(waiting.status, 202);
  assert.equal((await waiting.json()).receipt, receipt);
  gate.resolve();
  assert.equal((await poll("invalid")).status, 400);
  assert.equal((await poll(crypto.randomUUID())).status, 204);
  const options = await mf.dispatchFetch("https://audio.test/v2/wait", {
    method: "OPTIONS",
  });
  assert.match(
    options.headers.get("access-control-allow-headers"),
    /Content-Type/i,
  );
  async function untilReady(url) {
    for (let i = 0; i < 150; i++) {
      const response = await mf.dispatchFetch(url + "?check=1", {
        method: "POST",
      });
      if (response.status === 200) return response;
      await new Promise((r) => setTimeout(r, 40));
    }
    assert.fail("Recording did not appear");
  }
  const response = await untilReady("https://audio.test/v1/" + id + "/1");
  for (let i = 0; i < 50; i++) {
    const reply = await poll(receipt);
    if (reply.status === 204) break;
    assert.equal(reply.status, 202);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal((await poll(receipt)).status, 204);
  const data = Buffer.from(await response.arrayBuffer());
  const end = data.readUInt32BE() + 4;
  assert.equal(JSON.parse(data.subarray(4, end)).length, groups[1].length);
  assert.equal(data.at(-1), 3);
  let rev;
  for (let tries = 0; tries < 80 && !rev; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 40));
    rev = (await (await bucket.get("v2/current")).json()).documents[id];
  }
  assert(rev, "No published recording");
  const manifest = await (await bucket.get("v2/" + rev)).json();
  const entry = manifest.entries[1][0];
  const document = async (query = "") =>
    (
      await mf.dispatchFetch("https://audio.test/v2/documents/" + id + query)
    ).json();
  let variant;
  for (let tries = 0; tries < 100; tries++) {
    const response = await document("?audio=opus");
    if (response.manifest !== rev) {
      variant = response.manifest;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  assert(variant, "No Opus variant");
  assert.deepEqual(await document(), { manifest: rev });
  const opusManifest = await (await bucket.get("v2/" + variant)).json();
  const packets = [];
  for (const row of opusManifest.entries) {
    const [[digest, count]] = row[0].opus;
    const packet = Buffer.from(
      await (await bucket.get("v2/" + digest)).arrayBuffer(),
    );
    assert.equal(packet.readUInt32LE(), count);
    assert.equal(packet.toString("ascii", 968, 972), "OggS");
    assert.equal(createHash("sha256").update(packet).digest("hex"), digest);
    packets.push(digest);
    delete row[0].opus;
  }
  assert.deepEqual(opusManifest, manifest);
  const attempts = retry ? 2 : 1;
  assert.equal(calls.length, attempts);
  assert.equal(
    entry.audio,
    createHash("sha256").update(Buffer.alloc(2000000, 3)).digest("hex"),
  );
  assert.equal(
    (await (await bucket.get("v2/" + entry.timing)).json()).passages[0].place,
    "SN:1",
  );
  assert.deepEqual(
    Buffer.from(await (await bucket.get("v2/" + entry.asset)).arrayBuffer()),
    data,
  );
  const altTiming = (await (await bucket.get("v2/" + entry.timing)).json())
    .alternatives["Commentary:0"][0];
  assert.equal(altTiming.place, "Commentary:1");
  assert.equal(altTiming.words[0][0], 42);
  assert.deepEqual(calls, Array(attempts).fill(spoken));
  // Reconcile real Worker emissions against the local D1 reservation before
  // the rest of this test deliberately requests additional candidates.
  const ledger = (await db.prepare("SELECT job, failure FROM attempts ORDER BY id").all()).results;
  assert.equal(ledger.length, attempts);
  if (retry) assert.match(ledger[0].failure, /^provider_429_/);
  assert.equal(ledger.at(-1).failure, null);
  const ref = createHmac("sha256", "fixture")
    .update(ledger[0].job)
    .digest("hex")
    .slice(0, 32);
  for (
    let n = 0;
    n < 100 &&
    events.filter(
      (e) =>
        e.job_ref === ref &&
        ["audio.admit", "generation.attempt", "generation.settled"].includes(e.name),
    ).length <
      listeners.length + 2 * attempts;
    n++
  )
    await new Promise((resolve) => setTimeout(resolve, 20));
  const admitted = events.filter(
    (e) => e.job_ref === ref && e.name === "audio.admit",
  );
  assert.equal(admitted.length, listeners.length);
  assert.deepEqual(
    new Set(admitted.map((e) => e.linked_trace_id)),
    new Set(listeners),
  );
  const generated = events.filter((e) => e.name === "generation.attempt");
  assert.equal(generated.length, attempts);
  assert.equal(generated[0].job_ref, ref);
  assert.equal(generated.filter(e => e.outcome === "success").length, 1);
  assert.ok(events.every((e) => validate(e, "audio")));
  assert.ok(!JSON.stringify(events).includes(ledger[0].job));
  const preflight = await mf.dispatchFetch("https://audio.test/v2/assets/" + packets[0], {
    method: "OPTIONS",
    headers: { Origin: "https://fixture.invalid", "Access-Control-Request-Headers": "traceparent", "Access-Control-Request-Method": "GET" },
  });
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get("access-control-allow-headers"), /traceparent/i);
  assert.match(preflight.headers.get("access-control-allow-methods"), /GET/);
  for (let start = 0; start < listeners.length; start += 10) {
    await Promise.all(
      listeners.slice(start, start + 10).map(async (_, i) => {
        const digest = packets[(start + i) % 2];
        const delivery = await mf.dispatchFetch(
          "https://audio.test/v2/assets/" + digest,
          { headers: { traceparent: rehearsal.clients[start + i].header } },
        );
        assert.equal(delivery.status, 200);
        assert.equal(
          createHash("sha256")
            .update(Buffer.from(await delivery.arrayBuffer()))
            .digest("hex"),
          digest,
        );
      }),
    );
  }
  for (let n = 0; n < 100 && events.filter(e => e.name === "audio.deliver" && e.linked_trace_id).length < listeners.length; n++)
    await new Promise(resolve => setTimeout(resolve, 10));
  await rehearsal.verify(events.slice(), retry);
  if (retry) return;
  assert.equal(calls.length, 1);
  const ns = await mf.getDurableObjectNamespace("POOL");
  const stub = ns.get(ns.idFromName("elevenlabs:primary"));
  const candidate = async (opts) =>
    (
      await stub.fetch("https://internal/candidate", {
        method: "POST",
        body: JSON.stringify({
          edition: id,
          revision: rev,
          group: 1,
          from: "Ānanda",
          to: "Aa-nan-da",
          ...opts,
        }),
      })
    ).json();
  assert((await candidate({ from: "Missing" })).error);
  const { estimate, confirm } = await candidate({});
  assert.equal(estimate, "Aa-nan-da\n\nFriend".length);
  assert.equal(calls.length, 1);
  await Promise.all([candidate({ confirm }), candidate({ confirm })]);
  let proposal;
  for (let i = 0; i < 80 && !proposal; i++) {
    await new Promise((r) => setTimeout(r, 40));
    proposal = (
      await bucket.list({ prefix: "private/proposals/" + id + "/1/" })
    ).objects[0];
  }
  assert(proposal);
  const draft = await (await bucket.get(proposal.key)).json();
  assert.equal(await bucket.get("v2/" + draft.entry.asset), null);
  const preview = Buffer.from(
    await (
      await bucket.get("private/candidates/" + draft.entry.asset)
    ).arrayBuffer(),
  );
  assert.equal(
    JSON.parse(preview.subarray(4, 4 + preview.readUInt32BE())).length,
    groups[1].length,
  );
  assert.equal(
    (await (await bucket.get("v2/current")).json()).documents[id],
    rev,
  );
  assert.deepEqual(calls, [spoken, "ಅಅ-ನನ್-ದ\n\nFriend"]);

  // Exercise the same approval handler used by the dashboard against the
  // Worker fixture. An older chapter master must not mask a preferred edit.
  const prefer = async (revision, asset) => {
    const res = await review(
      new Request("https://admin.test/api/review", {
        method: "POST",
        body: JSON.stringify({
          action: "prefer",
          edition: id,
          revision,
          group: 1,
          asset,
        }),
      }),
      bucket,
    );
    assert.equal(res.status, 200);
    return (await res.json()).revision;
  };
  const checkPreferred = async (expected) => {
    for (const path of [1, "1?check=1"]) {
      const res = await get(path);
      assert.equal(res.status, 200);
      const bytes = Buffer.from(await res.arrayBuffer());
      assert.equal(createHash("sha256").update(bytes).digest("hex"), expected);
    }
    assert.equal(calls.length, 2);
  };
  await checkPreferred(entry.asset);
  const approved = await prefer(rev, draft.entry.asset);
  await checkPreferred(draft.entry.asset);
  await prefer(approved, entry.asset);
  await checkPreferred(entry.asset);

  const edited = [groups[0], "Only this changed", groups[1]];
  const editRaw = JSON.stringify(edited);
  const editId = createHash("sha256").update(editRaw).digest("hex");
  await bucket.put("catalog/" + editId, editRaw);
  const revisedBlock = gzipSync(
    JSON.stringify(
      edited.map((_, i) => [
        [i, "Edited:" + i, i === 1 ? "en" : "pi", 0, [[0, 7, 11]]],
        ...(i === 1
          ? []
          : [
              [
                i,
                "Edited:" + i,
                "en",
                edited[i].indexOf("\n\n") + 2,
                [[0, 0, 4]],
              ],
            ]),
      ]),
    ),
  );
  const blockId = await save(revisedBlock);
  const revisedShard = await save({
    archive: blockId,
    plans: {
      [editId]: {
        document: "Edited:0",
        blocks: [[0, revisedBlock.length, blockId]],
      },
    },
  });
  const revisedRelease = await save({ [editId.slice(0, 2)]: revisedShard });
  await bucket.put(
    "private/timings/current",
    JSON.stringify({ id: revisedRelease }),
  );
  const url = "https://audio.test/v1/" + editId + "/";
  const compressed = gzipSync(editRaw);
  await bucket.put("plans/edited", compressed);
  await db
    .prepare("INSERT INTO catalog VALUES(?, 'edited',0,?)")
    .bind(editId, compressed.length)
    .run();
  const lookup = "https://audio.test/v2/reuse/" + editId + "/";
  const page = await mf.dispatchFetch(lookup + "0");
  assert.equal(page.status, 200);
  assert.deepEqual(await page.json(), {
    edition: editId,
    start: 0,
    total: 3,
    assets: [manifest.entries[0][0].asset, null, entry.asset],
  });
  assert.equal((await mf.dispatchFetch(lookup + "1")).status, 404);
  assert.equal(
    (await mf.dispatchFetch(lookup + "0", { method: "POST" })).status,
    404,
  );
  assert.equal(
    (await (await bucket.get("v2/current")).json()).documents[editId],
    undefined,
  );
  assert.equal(calls.length, 2);
  const reused = await mf.dispatchFetch(url + "2?check=1", { method: "POST" });
  assert.equal(reused.status, 200);
  assert.deepEqual(Buffer.from(await reused.arrayBuffer()), data);
  assert.equal(calls.length, 2);
  assert.equal(
    (await mf.dispatchFetch(url + "1", { method: "POST" })).status,
    202,
  );
  await untilReady(url + "1");
  let attached;
  for (let tries = 0; tries < 100 && !attached; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 40));
    const revision = (await (await bucket.get("v2/current")).json()).documents[
      editId
    ];
    if (revision)
      attached = (await (await bucket.get("v2/" + revision)).json())
        .entries[2][0];
  }
  assert.equal(attached?.asset, entry.asset);
  assert.notEqual(attached.timing, entry.timing);
  const relocated = (await (await bucket.get("v2/" + attached.timing)).json())
    .passages[0];
  assert.equal(relocated.place, "Edited:2");
  assert.equal(relocated.words[0][0], 7);
  assert.deepEqual(calls.slice(2), ["Only this changed"]);
  await bucket.delete("private/timings/current");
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
    503,
  );
  await englishMap(bucket, updated);
  assert.equal(
    (
      await mf.dispatchFetch("https://audio.test/v1/" + updated + "/0", {
        method: "POST",
      })
    ).status,
    202,
  );
  await untilReady("https://audio.test/v1/" + updated + "/0");
  assert.equal(peak, 1);
  assert.equal(calls.at(-1), "New translation");
}

test("V2 immutable delivery needs no provider, queue, catalog or admission", async (t) => {
  let calls = 0;
  const resolutions = [];
  const mf = new Miniflare({
    modules: true,
    modulesRoot: "..",
    scriptPath: "worker.mjs",
    compatibilityDate: "2026-07-30",
    r2Buckets: ["AUDIO"],
    bindings: { COLLECT: "1" },
    serviceBindings: {
      TELEMETRY: async (req) => {
        for (const event of await req.json())
          if (event.name === "audio.resolve") resolutions.push(event);
        return new Response(null, { status: 202 });
      },
    },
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
  await bucket.put("v2/current", JSON.stringify({ documents: { [id]: asset } }));
  assert.deepEqual(await (await current()).json(), { manifest: asset, legacy: true });
  await bucket.put("v2/current", JSON.stringify({
    documents: { [id]: asset },
    rollout: { active: "v1", released: ["v1", "v2"], retired: [] },
  }));
  assert.deepEqual(await (await current()).json(), { manifest: asset });
  await bucket.put(
    "v2/current",
    JSON.stringify({ paliScript: "kannada", documents: { [id]: asset } }),
  );
  assert.deepEqual(await (await current()).json(), { manifest: asset });
  for (let n = 0; n < 100 && resolutions.length < 4; n++)
    await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(
    resolutions.map(e => [e.freshness, e.script, e.outcome].join("/")).sort(),
    ["//failure", "current/kannada/success", "current/roman/success", "legacy/roman/success"],
  );
  assert.ok(resolutions.every(e => validate(e, "audio")));
  assert.ok(!JSON.stringify(resolutions).includes(asset));
  const compact = async () =>
    (await fetchPath("documents/" + id + "?audio=opus")).json();
  assert.deepEqual(await compact(), { manifest: asset });
  const variant = "b".repeat(64);
  await bucket.put("v2/opus-current", JSON.stringify({ [asset]: variant }));
  assert.deepEqual(await compact(), { manifest: variant });
  assert.deepEqual(await (await current()).json(), { manifest: asset });
  await bucket.put(
    "v2/current",
    JSON.stringify({ paliScript: "kannada", documents: { [id]: id } }),
  );
  assert.deepEqual(await compact(), { manifest: id });
  await bucket.put("v2/opus-current", "corrupt");
  assert.deepEqual(await compact(), { manifest: id });
  assert.equal((await fetchPath("assets/opus-current")).status, 404);
  const hit = await fetchPath("assets/" + asset);
  assert.match(hit.headers.get("cache-control"), /immutable/);
  assert.deepEqual(Buffer.from(await hit.arrayBuffer()), bytes);
  const layered = async () =>
    (await fetchPath("documents/" + id + "?layers=1")).json();
  await bucket.put("v2/current", JSON.stringify({
    paliScript: "kannada", documents: { [id]: id }, romanDocuments: { [id]: asset },
  }));
  assert.deepEqual(await layered(), {
    manifest: id, fallbacks: [asset], scripts: ["kannada", "roman"],
  });
  await bucket.put("v2/current", JSON.stringify({ documents: { [id]: asset } }));
  assert.deepEqual(await layered(), {
    manifest: asset, legacy: true, scripts: ["roman"],
  });
  await bucket.delete("v2/current");
  assert.equal((await current()).status, 404);
  assert.equal((await fetchPath("assets/current")).status, 404);
  assert.equal(
    (await fetchPath("assets/" + id)).headers.get("cache-control"),
    "no-store",
  );
  assert.equal(calls, 0);
});

test("413 re-plans only the rejected input and assembles a replay without additional calls", async (t) => {
  await checkSplit(t, 500, [1002, 500, 500]);
});

test("oversized groups reuse published audio across editions without the source masters", async (t) => {
  await checkSplit(t, 2500, [2500, 2500]);
});

test("a second edition resumes a partial split without resubmitting the first piece", async (t) => {
  await checkSplit(t, 500, [1002, 500, 500], true);
});

async function checkSplit(t, half, expectedCalls, interrupt = false) {
  const calls = [];
  const inputs = [];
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
    queueConsumers: { jobs: { maxBatchSize: 1, maxBatchTimeout: 0 } },
    outboundService: async (req) => {
      const {
        inputs: [{ text }],
      } = await req.json();
      calls.push(text.length);
      inputs.push(text);
      if (text.length > half) return Response.json({}, { status: 413 });
      return Response.json({
        audio_base64: Buffer.alloc(48000, 1).toString("base64"),
        alignment: {
          characters: [...text],
          character_start_times_seconds: [...text].map(
            (_, i) => i / (2 * half),
          ),
        },
      });
    },
  });
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  for (const name of [
    "0001_audio",
    "0002_failure",
    "0003_catalog",
    "0004_reusable",
  ])
    for (const sql of readFileSync("migrations/" + name + ".sql", "utf8").split(
      ";",
    ))
      if (sql.trim()) await db.prepare(sql).run();
  const text = "a".repeat(half) + "\n\n" + "b".repeat(half);
  const raw = JSON.stringify([text]);
  const id = createHash("sha256").update(raw).digest("hex");
  await (await mf.getR2Bucket("AUDIO")).put("catalog/" + id, raw);
  const bucket = await mf.getR2Bucket("AUDIO");
  const digest = (data) => createHash("sha256").update(data).digest("hex");
  const save = async (data) => {
    const bytes = Buffer.isBuffer(data)
      ? data
      : Buffer.from(JSON.stringify(data));
    const key = digest(bytes);
    await bucket.put("private/timings/" + key, bytes);
    return key;
  };
  const block = gzipSync(
    JSON.stringify([
      [
        [0, "SN:1", "pi", 0, [[0, 0, half]]],
        [0, "SN:1", "en", half + 2, [[0, 0, half]]],
      ],
    ]),
  );
  const archive = await save(block);
  const shard = await save({
    archive,
    plans: { [id]: { document: "SN:1", blocks: [[0, block.length, archive]] } },
  });
  const target = JSON.stringify([text, "Extra"]);
  const targetId = digest(target);
  const packed = gzipSync(target);
  await bucket.put("plans/target", packed);
  await db
    .prepare("INSERT INTO catalog VALUES(?, 'target',0,?)")
    .bind(targetId, packed.length)
    .run();
  const targetBlock = gzipSync(
    JSON.stringify([
      [
        [0, "Other:1", "pi", 0, [[0, 0, half]]],
        [0, "Other:1", "en", half + 2, [[0, 0, half]]],
      ],
      [[1, "Other:2", "en", 0, [[0, 0, 5]]]],
    ]),
  );
  const data = await save(targetBlock);
  const targetShard = await save({
    archive: data,
    plans: {
      [targetId]: {
        document: "Other:1",
        blocks: [[0, targetBlock.length, data]],
      },
    },
  });
  assert.notEqual(id.slice(0, 2), targetId.slice(0, 2));
  const release = await save({
    [id.slice(0, 2)]: shard,
    [targetId.slice(0, 2)]: targetShard,
  });
  await bucket.put("private/timings/current", JSON.stringify({ id: release }));
  await bucket.put("v2/current", JSON.stringify({ version: 2, documents: {} }));
  const read = () =>
    mf.dispatchFetch("https://test/v1/" + id + "/0", { method: "POST" });
  if (interrupt) {
    // Stop after the first split master. Another edition wraps this same
    // passage in a larger chapter that has never been rejected.
    for (let i = 0; i < 120 && calls.length < 2; i++) {
      assert.equal((await read()).status, 202);
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    const { job } = await db
      .prepare("SELECT job FROM attempts WHERE chars=500")
      .first();
    for (let i = 0; i < 120 && !(await bucket.head(job)); i++)
      await new Promise((resolve) => setTimeout(resolve, 40));
    assert(await bucket.head(job));
    assert.deepEqual(calls, [1002, 500]);
    for (let i = 0; i < 120 && calls.length < 3; i++) {
      await mf.dispatchFetch("https://test/v1/" + targetId + "/0", {
        method: "POST",
      });
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    assert.deepEqual(calls, expectedCalls);
    for (let i = 0; i < 120; i++) {
      const r = await mf.dispatchFetch("https://test/v1/" + targetId + "/0", {
        method: "POST",
      });
      if (r.status === 200) {
        const bytes = Buffer.from(await r.arrayBuffer());
        assert.equal(bytes.length - bytes.readUInt32BE() - 4, 96000);
        assert.deepEqual(calls, expectedCalls);
        assert.deepEqual(inputs, [
          "ಅ".repeat(half) + "\n\n" + "b".repeat(half),
          "ಅ".repeat(half),
          "b".repeat(half),
        ]);
        return;
      }
      assert.equal(r.status, 202);
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    assert.fail("second edition never assembled the recording");
  }
  for (let i = 0; i < 120; i++) {
    const r = await read();
    if (r.status === 200) break;
    assert.equal(r.status, 202);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  const response = await read();
  assert.equal(response.status, 200);
  const bytes = Buffer.from(await response.arrayBuffer());
  const end = bytes.readUInt32BE() + 4;
  const times = JSON.parse(bytes.subarray(4, end));
  assert.equal(times.length, text.length);
  assert.equal(times[half + 2], 1);
  assert.equal(bytes.length - end, 96000);
  const get = (path) => mf.dispatchFetch("https://test/v2/" + path);
  let current;
  for (let i = 0; i < 80; i++) {
    current = await get("documents/" + id);
    if (current.ok) break;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  assert.equal(current.status, 200);
  const manifest = await (
    await get("assets/" + (await current.json()).manifest)
  ).json();
  const [entry] = manifest.entries[0];
  assert.deepEqual(
    entry.inputs.map(([offset]) => offset),
    [0, half + 2],
  );
  assert.equal(entry.audio, digest(bytes.subarray(end)));
  assert.equal(entry.asset, digest(bytes));
  assert.deepEqual(
    Buffer.from(await (await get("assets/" + entry.asset)).arrayBuffer()),
    bytes,
  );
  const timing = await (await get("assets/" + entry.timing)).json();
  assert.equal(timing.passages[1].start, 1);
  for (let i = 0; i < 80; i++) {
    const record = await db
      .prepare(
        "SELECT asset FROM reusable_groups WHERE edition=? AND position=0",
      )
      .bind(id)
      .first();
    if (record) {
      assert.equal(record.asset, entry.asset);
      break;
    }
    if (i === 79) assert.fail("assembled audio missing from the reuse index");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }

  // Simulate a different edition and unavailable private source pieces.
  // Only the previously verified public asset should be needed.
  for (const [, key] of entry.inputs) await bucket.delete("takes/" + key);
  const download = await get("reuse/" + targetId + "/0");
  assert.deepEqual((await download.json()).assets, [entry.asset, null]);
  const replay = () =>
    mf.dispatchFetch("https://test/v1/" + targetId + "/0?check=1", {
      method: "POST",
    });
  const hit = await replay();
  assert.equal(hit.status, 200);
  assert.deepEqual(Buffer.from(await hit.arrayBuffer()), bytes);
  await bucket.put("v2/current", JSON.stringify({ version: 2, documents: {} }));
  assert.equal((await replay()).status, 204);
  assert.deepEqual(calls, expectedCalls);
}

test("compatibility playback shares immutable GET cache but rechecks the selection", async (t) => {
  const mf = new Miniflare({
    modules: true,
    modulesRoot: "..",
    scriptPath: "worker.mjs",
    compatibilityDate: "2026-07-30",
    r2Buckets: ["AUDIO"],
    outboundService() {
      throw Error("unexpected provider request");
    },
  });
  t.after(() => mf.dispose());
  const bucket = await mf.getR2Bucket("AUDIO");
  const edition = "a".repeat(64);
  const put = async (data) => {
    const key = createHash("sha256").update(data).digest("hex");
    await bucket.put("v2/" + key, data);
    return key;
  };
  const select = async (asset) => {
    const revision = await put(
      JSON.stringify({ version: 2, edition, entries: [[{ asset }]] }),
    );
    await bucket.put(
      "v2/current",
      JSON.stringify({
        paliScript: "kannada",
        documents: { [edition]: revision },
      }),
    );
  };
  const get = (asset) =>
    mf.dispatchFetch("https://audio.test/v2/assets/" + asset);
  const post = () =>
    mf.dispatchFetch("https://audio.test/v1/" + edition + "/0?check=1", {
      method: "POST",
    });
  const original = await put("original");
  await select(original);
  const first = await get(original);
  assert.equal(await first.text(), "original");
  const cached = async (asset) => {
    const cache = (await mf.getCaches()).default;
    for (let n = 0; n < 100; n++) {
      const hit = await cache.match("https://audio.test/v2/assets/" + asset);
      if (hit) return hit.text();
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail("asset missing from cache");
  };
  assert.equal(await cached(original), "original");
  await bucket.delete("v2/" + original);
  const hit = await post();
  assert.equal(await hit.text(), "original");
  assert.equal(hit.headers.get("cache-control"), "private, no-store");
  const replacement = await put("replacement");
  await select(replacement);
  const updated = await post();
  assert.equal(await updated.text(), "replacement");
  assert.equal(await cached(replacement), "replacement");
  await bucket.delete("v2/" + replacement);
  const reverse = await get(replacement);
  assert.match(reverse.headers.get("cache-control"), /immutable/);
  assert.equal(await reverse.text(), "replacement");
  await select(original);
  assert.equal(await (await post()).text(), "original");
});

for (const { timeout, adaptive } of [
  { timeout: 524 },
  { timeout: 413 },
  {},
  { adaptive: true },
])
  test(
    timeout
      ? "an unresolved " +
          timeout +
          " cannot be repurchased by an overlapping edition"
      : adaptive
        ? "adaptive playback streams a single group's first line before the take is cached"
        : "two listeners receive an early group on one running receipt before final PCM",
    { timeout: 20000 },
    async (t) => {
      const groups = [
        "Kamma Kamma Kamma Kamma\n\nTeaching Teaching",
        "Sati\n\nMindfulness",
        "Sukha\n\nHappiness",
      ];
      const raw = JSON.stringify(groups);
      const id = createHash("sha256").update(raw).digest("hex");
      const release = Promise.withResolvers();
      const passage = Promise.withResolvers();
      let calls = 0;
      const spoken =
        "ಕಮ್ಮ ಕಮ್ಮ ಕಮ್ಮ ಕಮ್ಮ\n\nTeaching Teaching" +
        (adaptive ? "" : "\n\nಸತಿ\n\nMindfulness\n\nಸುಖ\n\nHappiness");
      const submitted = [];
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
          ELEVENLABS_API_KEY: "fake",
          STREAM_MAX_CHARS: "4500",
          OPUS_PREVIEW: "1",
          ADAPTIVE: adaptive ? "1" : "0",
        },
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
          assert.match(
            req.url,
            timeout && calls > 1
              ? /dialogue\/with-timestamps/
              : /dialogue\/stream\/with-timestamps/,
          );
          const text = (await req.json()).inputs[0].text;
          if (timeout) {
            submitted.push(text);
            await release.promise;
            return new Response("failure", {
              status: timeout,
              headers: timeout === 413 ? { "character-cost": "22" } : {},
            });
          }
          assert.equal(text, spoken);
          const split = text.indexOf("ಸತಿ") + 1;
          function frame(start, end) {
            const characters = [...text.slice(start, end)];
            return Buffer.from(
              JSON.stringify({
                audio_base64: Buffer.alloc(
                  characters.length * 4800,
                  3,
                ).toString("base64"),
                alignment: {
                  characters,
                  character_start_times_seconds: characters.map(
                    (_, i) => (start + i) / 10,
                  ),
                },
              }) + "\n",
            );
          }
          return new Response(
            new ReadableStream({
              async start(controller) {
                controller.enqueue(frame(0, 36));
                if (adaptive) {
                  await release.promise;
                  controller.enqueue(frame(36, text.length));
                  controller.close();
                  return;
                }
                await passage.promise;
                controller.enqueue(frame(36, split));
                await release.promise;
                controller.enqueue(frame(split, text.length));
                controller.close();
              },
            }),
          );
        },
      });
      t.after(async () => {
        passage.resolve();
        release.resolve();
        await mf.dispose();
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
      await bucket.put("catalog/" + id, raw);
      // The shared group is first in the source and last in the target.
      // The target also has an equal-length passage with different text.
      const target = ["X".repeat(groups[0].length), groups[0]];
      const targetRaw = JSON.stringify(target);
      const digest = (bytes) =>
        createHash("sha256").update(bytes).digest("hex");
      const targetId = digest(targetRaw);
      await bucket.put("catalog/" + targetId, targetRaw);
      const save = async (data) => {
        const bytes = Buffer.isBuffer(data)
          ? data
          : Buffer.from(JSON.stringify(data));
        const key = digest(bytes);
        await bucket.put("private/timings/" + key, bytes);
        return key;
      };
      const shards = {};
      for (const [edition, texts] of [
        [id, groups],
        [targetId, target],
      ]) {
        const block = gzipSync(
          JSON.stringify(
            texts.map((text, i) =>
              text
                .split("\n\n")
                .map((_, j) => [
                  i,
                  edition + ":" + i,
                  j ? "en" : "pi",
                  j ? text.indexOf("\n\n") + 2 : 0,
                  [[0, 0, 4]],
                ]),
            ),
          ),
        );
        const archive = await save(block);
        const shard = await save({
          archive,
          plans: {
            [edition]: {
              document: edition,
              blocks: [[0, block.length, archive]],
            },
          },
        });
        assert.ok(!shards[edition.slice(0, 2)]);
        shards[edition.slice(0, 2)] = shard;
      }
      await bucket.put(
        "private/timings/current",
        JSON.stringify({ id: await save(shards) }),
      );
      await bucket.put(
        "v2/current",
        JSON.stringify({ version: 2, documents: {} }),
      );
      const post = (path, body) =>
        mf.dispatchFetch("https://audio.test/" + path, {
          method: "POST",
          body,
        });
      const path = "v1/" + id + "/0";
      const { receipt, part, previewThrough } = await (await post(path)).json();
      assert.equal(previewThrough, adaptive ? undefined : 1);
      if (!adaptive) {
        const next = await (await post("v1/" + id + "/1")).json();
        assert.equal(next.receipt, receipt);
        assert.equal(next.part, groups[0].length + 2 + "-" + groups[1].length);
        assert.equal(next.previewThrough, undefined);
      }
      assert.equal(part, "0-" + groups[0].length);
      const poll = "v2/wait?part=" + part;
      async function ready(path, token) {
        for (let i = 0; i < 100; i++) {
          const r = await post(path, token);
          if (r.status === 200) return Buffer.from(await r.arrayBuffer());
          assert([202, 204].includes(r.status), String(r.status));
          await new Promise((resolve) => setTimeout(resolve, 35));
        }
        assert.fail("no response for " + path);
      }
      if (timeout) {
        const targetPath = "v1/" + targetId + "/";
        const waiting = await (await post(targetPath + 1)).json();
        assert.equal(waiting.state, "waiting");
        release.resolve();
        async function settle(token) {
          for (let i = 0; i < 100; i++) {
            if ((await post("v2/wait", token)).status === 204) return;
            await new Promise((resolve) => setTimeout(resolve, 25));
          }
          assert.fail("receipt still open");
        }
        await settle(receipt);
        await settle(waiting.receipt);
        const audio = await mf.getR2Bucket("AUDIO");
        assert.equal(
          (await audio.list({ prefix: "splits/" })).objects.length,
          0,
        );
        const held = await post(targetPath + 1);
        assert.equal(held.status, 503);
        assert.deepEqual(await held.json(), { state: "uncertain" });
        assert.deepEqual(submitted, [spoken]);
        const unrelated = await post(targetPath + 0);
        assert.equal(unrelated.status, 202);
        await settle((await unrelated.json()).receipt);
        assert.deepEqual(submitted, [spoken, target[0]]);
        return;
      }
      const prefix = await ready(poll + "&after=0", receipt);
      async function packed(cursor, after) {
        const r = await post(
          poll + "&after=" + after + "&opus=both&cursor=" + cursor,
          receipt,
        );
        assert.equal(r.headers.get("content-type"), "application/x-tpr-opus");
        const b = Buffer.from(await r.arrayBuffer()),
          at = 4 + b.readUInt32BE();
        const h = JSON.parse(b.subarray(4, at));
        assert.equal(h.packets.length, 1);
        assert.equal(h.packets[0][1], b.length - at);
        assert.equal(
          h.packets[0][0],
          (await import("node:crypto"))
            .createHash("sha256")
            .update(b.subarray(at))
            .digest("hex"),
        );
        return h;
      }
      const firstPacket = await packed(0, 0);
      assert.equal(firstPacket.done, false);
      assert.deepEqual(firstPacket.previous, []);
      assert.equal(firstPacket.after, prefix.length);
      assert.equal(
        (await post(poll + "&after=0&opus=en", receipt)).status,
        202,
      );
      const again = await post(poll + "&after=0", receipt);
      assert.deepEqual(Buffer.from(await again.arrayBuffer()), prefix);
      assert.equal(
        again.headers.get("Content-Type"),
        "application/x-tpr-prefix",
      );
      assert.equal(prefix.length - 4 - prefix.readUInt32BE(), 36 * 4800);
      assert.equal(
        (await post(poll + "&after=" + prefix.length, receipt)).status,
        202,
      );
      assert.equal((await post(poll, receipt)).status, 202);
      if (adaptive) {
        const second = await (await post(path)).json();
        assert.equal(second.receipt, receipt);
        assert.equal(second.part, part);
        assert.equal((await post(path + "?check=1")).status, 204);
        release.resolve();
        const cached = await ready(path + "?check=1");
        assert.equal(
          cached.length - 4 - cached.readUInt32BE(),
          spoken.length * 4800,
        );
        assert.deepEqual(await ready(path), cached);
        assert.equal(calls, 1);
        return;
      }
      const other = await (await post("v1/" + targetId + "/1")).json();
      assert.notEqual(other.receipt, receipt);
      assert.equal(other.state, "waiting");
      assert.equal(other.part, target[0].length + 2 + "-" + groups[0].length);
      const cross = "v2/wait?part=" + other.part;
      assert.equal((await post(cross + "&after=0", other.receipt)).status, 202);
      passage.resolve();
      const early = await ready(poll, receipt);
      const secondPacket = await packed(1, prefix.length);
      assert.deepEqual(secondPacket.previous, [firstPacket.packets[0][0]]);
      assert.equal(secondPacket.done, true);
      const shared = await post(cross, other.receipt);
      assert.equal(shared.status, 200);
      assert.equal(
        shared.headers.get("Content-Type"),
        "application/octet-stream",
      );
      assert.deepEqual(Buffer.from(await shared.arrayBuffer()), early);
      assert.equal((await post(poll, other.receipt)).status, 202);
      assert.equal(
        (await post(cross + "&after=100&pcm=100", other.receipt)).status,
        202,
      );
      assert.equal((await post(cross, crypto.randomUUID())).status, 204);
      assert.equal((await post("v1/" + targetId + "/1?check=1")).status, 204);
      const delta = await post(
        poll + "&after=" + prefix.length + "&pcm=" + 36 * 4800,
        receipt,
      );
      assert.equal(
        delta.headers.get("Content-Type"),
        "application/x-tpr-group-delta",
      );
      const packet = Buffer.from(await delta.arrayBuffer());
      assert.equal(packet.length, early.length - 36 * 4800 + 32);
      assert.deepEqual(
        packet.subarray(0, 32),
        createHash("sha256").update(early).digest(),
      );
      const end = 36 + packet.readUInt32BE(32);
      assert.deepEqual(
        Buffer.concat([
          packet.subarray(32, end),
          prefix.subarray(4 + prefix.readUInt32BE()),
          packet.subarray(end),
        ]),
        early,
      );
      for (const pcm of ["9999999", "33", "-2", "NaN"]) {
        assert.deepEqual(await ready(poll + "&pcm=" + pcm, receipt), early);
      }
      assert.equal((await post(path + "?check=1")).status, 204);
      assert.equal((await post(poll, crypto.randomUUID())).status, 204);
      assert.equal((await post("v2/wait?part=0-1", receipt)).status, 202);
      assert.equal((await post("v2/wait", receipt)).status, 202);
      const second = await (await post(path)).json();
      assert.equal(second.receipt, receipt);
      assert.deepEqual(await ready(poll, second.receipt), early);
      release.resolve();
      assert.deepEqual(await ready(path + "?check=1"), early);
      assert.equal(calls, 1);
    },
  );

test("streaming can be narrowed or switched off without changing admission", async () => {
  const { streamEnabled } = await import("./pool.mjs");
  for (const value of [undefined, "", "-1", "oops", "4501", "0", "1.5"])
    assert.equal(streamEnabled({ STREAM_MAX_CHARS: value }, "a", 1), false);
  const env = { STREAM_MAX_CHARS: "3916" };
  assert(streamEnabled(env, "a", 3916));
  assert(streamEnabled({ STREAM_MAX_CHARS: "4500" }, "b", 4500));
  assert(!streamEnabled({ STREAM_MAX_CHARS: "4500" }, "b", 4501));
  assert(streamEnabled(env, "b", 3000));
  assert(!streamEnabled(env, "b", 3917));
  assert(!streamEnabled({ ...env, STREAM_EDITION: "a" }, "b", 3000));
  assert(streamEnabled({ STREAM_EDITION: "a" }, "a", 4500));
  assert(
    !streamEnabled({ STREAM_EDITION: "a", STREAM_MAX_CHARS: "0" }, "a", 123),
  );
});

test("a queued edit rechecks a newly published overlapping edition before synthesis", async (t) => {
  const { remember } = await import("./reuse.mjs");
  const { recipe } = await import("./provider.mjs");
  const gate = Promise.withResolvers();
  const calls = [];
  const mf = new Miniflare({
    modules: true,
    modulesRoot: "..",
    scriptPath: "worker.mjs",
    compatibilityDate: "2026-07-30",
    bindings: { ELEVENLABS_API_KEY: "fake" },
    durableObjects: { POOL: { className: "CapacityPool", useSQLite: true } },
    d1Databases: ["DB"],
    r2Buckets: ["AUDIO"],
    queueProducers: { JOBS: "jobs" },
    queueConsumers: {
      jobs: { maxBatchSize: 1, maxBatchTimeout: 0, maxRetries: 0 },
    },
    outboundService: async (req) => {
      const text = (await req.json()).inputs[0].text;
      calls.push(text);
      await gate.promise;
      // No successful publication from the blocker or the final test call.
      return new Response("rejected", { status: 400 });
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
    for (const sql of readFileSync("migrations/" + name + ".sql", "utf8").split(
      ";",
    ))
      if (sql.trim()) await db.prepare(sql).run();
  const bucket = await mf.getR2Bucket("AUDIO");
  const save = async (prefix, value) => {
    const bytes = Buffer.isBuffer(value)
      ? value
      : Buffer.from(JSON.stringify(value));
    const id = createHash("sha256").update(bytes).digest("hex");
    await bucket.put(prefix + id, bytes);
    return id;
  };
  const post = (path, body) =>
    mf.dispatchFetch("https://test/" + path, { method: "POST", body });
  const blocker = await save("catalog/", ["blocker"]);
  await englishMap(bucket, blocker);
  assert.equal((await post("v1/" + blocker + "/0")).status, 202);
  for (let n = 0; n < 100 && !calls.length; n++)
    await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(calls, ["blocker"]);
  const groups = ["same", "edited"];
  const id = await save("catalog/", groups);
  const rows = groups.map((_, i) => [[i, "Edited:" + i, "en", 0, [[0, 0, 4]]]]);
  const block = gzipSync(JSON.stringify(rows));
  const root = "private/timings/";
  const archive = await save(root, block);
  const shard = await save(root, {
    archive,
    plans: {
      [id]: { document: "Edited", blocks: [[0, block.length, archive]] },
    },
  });
  const release = await save(root, { [id.slice(0, 2)]: shard });
  await bucket.put(root + "current", JSON.stringify({ id: release }));
  const select = (documents) =>
    bucket.put(
      "v2/current",
      JSON.stringify({ version: 2, paliScript: "kannada", documents }),
    );
  await select({});
  const path = "v1/" + id + "/";
  const queued = await (await post(path + 1)).json();
  assert.equal(queued.state, "waiting");
  assert.equal((await (await post(path + 0)).json()).receipt, queued.receipt);
  const origin = await save("catalog/", ["same"]);
  const asset = await save("v2/", Buffer.from("existing recording"));
  const performance = createHash("sha256")
    .update(JSON.stringify(recipe))
    .digest("hex");
  const revision = await save("v2/", {
    version: 2,
    performance,
    edition: origin,
    entries: [[{ asset }]],
  });
  await remember(db, origin, ["same"], 0, { rows: [rows[0]] }, [
    [0, { asset }],
  ]);
  await select({ [origin]: revision });
  gate.resolve();
  async function released(receipt) {
    for (let i = 0; i < 100; i++) {
      const reply = await post("v2/wait", receipt);
      if (reply.status === 204) return;
      assert.equal(reply.status, 202);
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    assert.fail("receipt did not release");
  }
  await released(queued.receipt);
  assert.deepEqual(calls, ["blocker"]);
  assert.equal((await post(path + "0?check=1")).status, 200);
  const retry = await (await post(path + 1)).json();
  assert.notEqual(retry.receipt, queued.receipt);
  await released(retry.receipt);
  assert.deepEqual(calls, ["blocker", "edited"]);
  assert.equal(
    (await db.prepare("SELECT count(*) n FROM attempts").first()).n,
    2,
  );
});

test("skipped and failed audio jobs preserve trace linkage without synthesis", async () => {
  const { default: worker } = await import("./worker.mjs");
  const catalog = JSON.stringify(["A short passage"]);
  const doc = createHash("sha256").update(catalog).digest("hex");
  const job = "b".repeat(64);
  const ref = createHmac("sha256", "fixture").update(job).digest("hex").slice(0, 32);
  for (const kind of ["compact", "assemble"]) {
    for (const unavailable of [false, true]) {
      const events = [], pending = [];
      const env = {
        COLLECT: "1", OBS_JOB_KEY: "fixture", OPUS_PUBLICATION: "1",
        AUDIO: {
          async get(key) {
            if (unavailable) throw Error("private storage error");
            if (key === "v2/current") return Response.json({version:2, documents:{}});
            if (key === "catalog/" + doc) return new Response(catalog);
            return null;
          },
        },
        TELEMETRY: {
          async fetch(url, init) {
            events.push(...JSON.parse(init.body));
            return new Response(null, {status:202});
          },
        },
      };
      const result = worker.queue(
        {messages:[{body:{kind, doc, job, start:0, end:1, index:0}}]},
        env, {waitUntil: (promise) => pending.push(promise)},
      );
      if (unavailable) await assert.rejects(result, /private storage error/);
      else await result;
      await Promise.all(pending);
      assert.equal(events.length, 1);
      const [row] = events;
      assert.ok(validate(row, "audio"));
      assert.equal(row.name, kind === "compact" ? "audio.encode" : "audio.publish");
      assert.equal(row.codec, kind === "compact" ? "opus" : "pcm");
      assert.equal(row.outcome, unavailable ? "failure" : "cancel");
      assert.equal(row.artifact_state, unavailable ? "failed" : "skipped");
      assert.equal(row.job_ref, ref);
      assert.doesNotMatch(JSON.stringify(events), /private storage error|A short passage|b{64}/);
    }
  }
});

test("a missing Opus queue is visible without failing PCM or counting a send as an encode", async () => {
  const { enqueueOpus } = await import("./opus-publication.mjs");
  const pending = [], events = [];
  const ctx = {waitUntil: (task) => pending.push(task)};
  const ticket = {kind:"compact", job:"c".repeat(64)};
  const env = {
    COLLECT:"1", OBS_JOB_KEY:"fixture",
    JOBS: {async send() {}},
    TELEMETRY: {async fetch(url, init) {
      events.push(...JSON.parse(init.body));
      return new Response(null, {status:202});
    }},
  };
  await enqueueOpus(env, ctx, ticket);
  assert.equal(pending.length, 0);
  env.JOBS.send = async () => { throw Error("queue unavailable"); };
  await enqueueOpus(env, ctx, ticket);
  await Promise.all(pending);
  assert.equal(events.length, 1);
  const [row] = events;
  assert.ok(validate(row, "audio"));
  assert.equal(row.name, "audio.encode");
  assert.equal(row.outcome, "failure");
  assert.equal(row.error_code, "unavailable");
  assert.equal(row.artifact_state, "skipped");
  assert.match(row.job_ref, /^[a-f0-9]{32}$/);
  await enqueueOpus({...env, COLLECT:"0"}, ctx, ticket);
  assert.equal(pending.length, 1);
});
