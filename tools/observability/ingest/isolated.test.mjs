// Exercise actual Worker-to-Worker routing and the separate limits in workerd.
// Miniflare's pipeline acknowledges sends without storing or forwarding rows.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { id } from "../contracts/events.mjs";

import { buildAudio } from "../fixtures/audio-build.mjs";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";

const require = createRequire(
  new URL("../../audio/package.json", import.meta.url),
);
const { Miniflare, Request, Response } = require("miniflare");
const { buildSync } = require("esbuild");
const file = (path) => fileURLToPath(new URL(path, import.meta.url));
function bundle(path) {
  return buildSync({
    entryPoints: [file(path)],
    write: false,
    platform: "browser",
    format: "esm",
    bundle: true,
  }).outputFiles[0].text;
}

test("isolated reader and intake enforce separate rate limits and private producer routing", async (t) => {
  const { config, staging } = JSON.parse(
    execFileSync(process.execPath, [file("../fixtures/pilot.mjs")], {
      env: {},
      encoding: "utf8",
    }),
  );
  const reader = staging.reader;
  const common = {
    modules: true,
    compatibilityDate: "2026-07-30",
    outboundService: () => new Response(null, { status: 503 }),
  };
  const r2 = (worker) =>
    Object.fromEntries(
      worker.r2_buckets.map((b) => [b.binding, b.bucket_name]),
    );
  const source = bundle("../../feedback/worker.mjs");
  const front = {
    ...common,
    name: "reader",
    script: source,
    bindings: { ...reader.vars, GEOGRAPHY: "1", COLLECT: "1" },
    r2Buckets: r2(reader),
    serviceBindings: Object.fromEntries(
      reader.services.map((b) => [b.binding, b.service]),
    ),
    ratelimits: Object.fromEntries(
      reader.ratelimits.map(({ name, ...limit }) => [name, limit]),
    ),
  };
  const mf = new Miniflare({
    workers: [
      front,
      {
        ...front,
        name: "unavailable",
        routes: ["unavailable.invalid/*"],
        serviceBindings: {
          TELEMETRY: () => new Response(null, { status: 503 }),
        },
      },
      {
        ...front,
        name: "disabled",
        routes: ["disabled.invalid/*"],
        bindings: reader.vars,
      },
      {
        ...common,
        name: config.name,
        script: bundle("./worker.mjs"),
        r2Buckets: r2(config),
        bindings: {
          ...config.vars,
          PROJECTED_CENTS: "0",
          GEOGRAPHY: "1",
          RECEIPTS: "1",
          COLLECT: "1",
        },
        pipelines: config.pipelines.map((b) => b.binding),
      },
    ],
  });
  t.after(() => mf.dispose());
  // Keep the full request burst inside one Miniflare rate-limit window.
  await mf.ready;
  const period = front.ratelimits.OBS_LIMIT.simple.period * 1000;
  const remaining = period - (Date.now() % period);
  if (remaining < 5000) await delay(remaining + 50);
  const origin = "https://reader.invalid";
  const post = (path, data, from = origin, target = origin) =>
    new Request(target + path, {
      method: "POST",
      headers: { Origin: from, "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  const event = () => ({
    name: "reader.start",
    phase: "start",
    schema_version: 1,
    occurred_at_ms: Date.now(),
    trace_id: id(),
    event_id: id(),
    interaction_id: id(),
    span_id: id(16),
  });
  const send = (data, from) =>
    mf.dispatchFetch(post("/api/telemetry", data, from));
  const at = (host, path, data) =>
    mf.dispatchFetch(post(path, data, host, host));
  assert.equal(
    (await at("https://disabled.invalid", "/api/telemetry", [event()])).status,
    404,
  );
  assert.equal((await send([event()], "https://other.invalid")).status, 403);
  assert.equal((await mf.dispatchFetch(post("/audio", [event()]))).status, 404);
  assert.equal((await send([{ ...event(), producer: "audio" }])).status, 400);
  assert.equal((await send([{ ...event(), text: "private" }])).status, 400);
  assert.equal((await send(Array(21).fill(event()))).status, 400);
  const cap = front.ratelimits.OBS_LIMIT.simple.limit;
  assert.equal(cap, 30);
  assert.equal(front.ratelimits.LIMIT.simple.limit, 12);
  assert.notEqual(
    front.ratelimits.LIMIT.namespace_id,
    front.ratelimits.OBS_LIMIT.namespace_id,
  );
  const counted = await mf.dispatchFetch(origin + "/api/telemetry?country", {
    method: "POST",
    cf: { country: "CA" },
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
      "X-TPR-Edge-Country": "US",
    },
  });
  assert.equal(counted.status, 202);
  const counters = await mf.getR2Bucket("STATE", config.name);
  const { objects } = await counters.list({ prefix: "geography/v2/" });
  assert.equal(objects.length, 1);
  const [[country, slot, opens]] = await (
    await counters.get(objects[0].key)
  ).json();
  assert.equal(country, "CA");
  assert.ok(Number.isInteger(slot));
  assert.equal(opens, 1);
  for (let i = 4; i < cap; i++)
    assert.equal((await send([event()])).status, 202);
  assert.equal((await send([event()])).status, 429);
  const message = {
    action: "send",
    id: crypto.randomUUID(),
    key: crypto.randomUUID(),
    text: "private fixture",
  };
  const reply = await mf.dispatchFetch(post("/api/feedback", message));
  assert.equal(reply.status, 201);
  assert.equal((await reply.json()).messages[0].text, message.text);
  const outage = "https://unavailable.invalid";
  const second = {
    ...message,
    id: crypto.randomUUID(),
    text: "outage fixture",
  };
  const stored = await at(outage, "/api/feedback", second);
  assert.equal(stored.status, 201);
  assert.equal((await stored.json()).messages.length, 2);
  const repeated = await at(outage, "/api/feedback", second);
  assert.equal(repeated.status, 200);
  assert.equal((await repeated.json()).messages.length, 2);
  const state = await mf.getR2Bucket("STATE", config.name);
  async function accepted(producer) {
    const date = new Date().toISOString().slice(0, 10);
    return (
      (
        await (
          await state.get("ingest/receipts/" + date + "/" + producer)
        )?.json()
      )?.accepted ?? 0
    );
  }
  for (let i = 0; i < 60 && (await accepted("feedback")) < 1; i++)
    await delay(25);
  assert.equal(await accepted("reader"), cap - 4);
  assert.equal(await accepted("feedback"), 1);
  assert.equal(await accepted("audio"), 0);
});

test("isolated audio build exercises the queue, ledger and playback with no outbound generation", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "tpr-audio-pilot-"));
  const config = await buildAudio(root);
  assert.equal(config.workers_dev, false);
  assert.equal(config.preview_urls, false);
  assert.equal(config.vars.COLLECT, "0");
  assert.equal(config.d1_databases[0].database_id, "<STAGING_DATABASE_ID>");
  assert.equal(config.services[0].service, "tpr-telemetry-staging");
  const events = [];
  let outbound = 0;
  const mf = new Miniflare({
    modules: true,
    modulesRoot: root,
    scriptPath: join(root, config.main),
    modulesRules: [{ type: "CompiledWasm", include: ["**/*.wasm"] }],
    compatibilityDate: "2026-07-30",
    bindings: { ...config.vars, COLLECT: "1", OBS_JOB_KEY: "fixture" },
    durableObjects: { POOL: { className: "CapacityPool", useSQLite: true } },
    r2Buckets: ["AUDIO"],
    d1Databases: ["DB"],
    queueProducers: { JOBS: config.queues.producers[0].queue },
    queueConsumers: {
      [config.queues.consumers[0].queue]: {
        maxBatchSize: 1,
        maxBatchTimeout: 0,
        maxRetries: 0,
      },
    },
    serviceBindings: {
      TELEMETRY: async (req) => {
        events.push(...(await req.json()));
        return new Response(null, { status: 202 });
      },
    },
    outboundService: () => {
      outbound++;
      return new Response(null, { status: 503 });
    },
  });
  t.after(async () => {
    await mf.dispose();
    await rm(root, { recursive: true, force: true });
  });
  const bucket = await mf.getR2Bucket("AUDIO");
  const db = await mf.getD1Database("DB");
  for (const file of (await readdir(join(root, "migrations"))).sort()) {
    const script = await readFile(join(root, "migrations", file), "utf8");
    for (const sql of script.split(";"))
      if (sql.trim()) await db.prepare(sql).run();
  }
  const raw = JSON.stringify(["Fixture sentence."]);
  const digest = createHash("sha256").update(raw).digest("hex");
  async function save(data) {
    const bytes = Buffer.isBuffer(data)
      ? data
      : Buffer.from(JSON.stringify(data));
    const key = createHash("sha256").update(bytes).digest("hex");
    await bucket.put("private/timings/" + key, bytes);
    return key;
  }
  const block = gzipSync(JSON.stringify([[[0, "EN", "en", 0, [[0, 0, 7]]]]]));
  const archive = await save(block);
  const shard = await save({
    archive,
    plans: {
      [digest]: { document: "EN", blocks: [[0, block.length, archive]] },
    },
  });
  const release = await save({ [digest.slice(0, 2)]: shard });
  await bucket.put("private/timings/current", JSON.stringify({ id: release }));
  const packed = gzipSync(raw);
  await bucket.put("plans/test", packed);
  await db
    .prepare("INSERT INTO catalog VALUES(?, 'test',0,?)")
    .bind(digest, packed.length)
    .run();
  await bucket.put("v2/current", JSON.stringify({ version: 2, documents: {} }));
  const play = () =>
    mf.dispatchFetch("https://audio.invalid/v1/" + digest + "/0", {
      method: "POST",
    });
  const first = await play();
  assert.equal(first.status, 202);
  const { receipt } = await first.json();
  for (let i = 0; i < 60; i++) {
    await delay(100);
    const poll = await mf.dispatchFetch("https://audio.invalid/v2/wait", {
      method: "POST",
      body: receipt,
    });
    if (poll.status !== 202) break;
  }
  const next = await play();
  assert.equal(next.status, 200);
  assert.ok((await next.arrayBuffer()).byteLength > 100);
  assert.equal(
    await db.prepare("SELECT COUNT(*) AS n FROM attempts").first("n"),
    1,
  );
  assert.ok(
    events.some(
      (e) => e.name === "generation.attempt" && e.outcome === "success",
    ),
  );
  assert.equal(outbound, 0);
});
