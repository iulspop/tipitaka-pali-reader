import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { rules, verify, withActivityExpiry } from "./policies.mjs";
import { analytics } from "../queries/basin.mjs";
import { sweep } from "./worker.mjs";
const { Miniflare } = createRequire(
  new URL("../../audio/package.json", import.meta.url),
)("miniflare");

test("lifecycle readback excludes raw tables, reports and unbounded deletion", () => {
  for (const binding of ["STATE", "AUDIT", "REPORTS"]) {
    const config = { rules: rules(binding) };
    verify(binding, config);
    const first = config.rules[0];
    const invalid = () => assert.throws(() => verify(binding, config));
    config.rules.push(first);
    invalid();
    config.rules.pop();
    first.enabled = false;
    invalid();
    first.enabled = true;
    first.deleteObjectsTransition.condition.maxAge++;
    invalid();
    first.deleteObjectsTransition.condition.maxAge--;
    for (const prefix of ["", "threads/", "media/", "tpr/", "events_"]) {
      first.conditions.prefix = prefix;
      invalid();
    }
  }
  assert.throws(() => rules("BASIN"));
  assert.throws(() => verify("REPORTS", { rules: [] }));
  assert.equal(
    rules("REPORTS")[0].deleteObjectsTransition.condition.maxAge,
    2592000,
  );
});

test("local R2 sweep resumes across pages, removes expired and detached links, preserves reports", async (t) => {
  const mf = new Miniflare({
    modules: true,
    script: "export default {fetch(){return new Response()}}",
    compatibilityDate: "2026-07-30",
    r2Buckets: ["REPORTS", "STATE"],
  });
  t.after(() => mf.dispose());
  const REPORTS = await mf.getR2Bucket("REPORTS");
  const STATE = await mf.getR2Bucket("STATE");
  const env = { REPORTS, STATE, CLEANUP: "1" };
  const now = Date.UTC(2026, 11, 22);
  const thread = "a".repeat(64);
  const ref = (i) => i.toString(16).padStart(32, "0");
  const key = (i) => "activity/" + ref(i);
  const messages = [];
  for (let i = 0; i < 23; i++) {
    await REPORTS.put(
      key(i),
      JSON.stringify({
        thread,
        id: ref(i),
        expires: i === 1 ? now : now + 1000,
      }),
    );
    if (i !== 2 && i !== 21)
      messages.push({
        from: "reader",
        id: ref(i),
        activityRef: ref(i),
        at: new Date(now).toISOString(),
      });
  }
  const body = JSON.stringify(messages);
  await REPORTS.put("threads/" + thread, body);
  await REPORTS.put("media/" + thread, "unchanged");
  assert.equal(await sweep({ ...env, CLEANUP: "0" }, now), undefined);
  assert.equal(await STATE.get("retention/activity-v1"), null);
  const page = await sweep(env, now);
  assert.equal(page.removed, 2);
  assert.equal(page.after, key(19));
  const next = await sweep(env, now);
  assert.equal(next.scanned, 3);
  assert.equal(next.removed, 1);
  assert.equal(next.completed, now);
  assert.equal(await REPORTS.get(key(21)), null);
  assert.equal(
    (await REPORTS.list({ prefix: "activity/" })).objects.length,
    20,
  );
  assert.equal(await (await REPORTS.get("threads/" + thread)).text(), body);
  await REPORTS.delete("threads/" + thread);
  assert.equal((await sweep(env, now)).removed, 20);
  assert.equal((await REPORTS.list({ prefix: "activity/" })).objects.length, 0);
  assert.equal(
    await (await REPORTS.get("media/" + thread)).text(),
    "unchanged",
  );
});

test("incomplete removal, malformed inventory and interrupted reads never advance cleanup", async () => {
  const key = "activity/" + "b".repeat(32);
  let saved = false;
  const env = {
    CLEANUP: "1",
    STATE: {
      get: async () => null,
      put: async () => {
        saved = true;
      },
    },
    REPORTS: {
      list: async () => ({ objects: [{ key }] }),
      get: async () =>
        Response.json({ thread: "a".repeat(64), id: "x", expires: 1 }),
      delete: async () => {},
      head: async () => ({ key }),
    },
  };
  await assert.rejects(sweep(env), /unconfirmed/);
  env.REPORTS.get = async () => {
    throw Error("read failure");
  };
  await assert.rejects(sweep(env), /read failure/);
  env.REPORTS.list = async () => ({ objects: [{ key: "threads/anything" }] });
  await assert.rejects(sweep(env), /unexpected key/);
  assert.equal(saved, false);
});

test("cleanup status shows missed schedules without sharing the resume key", async () => {
  const now = Date.UTC(2026, 11, 22);
  let record = { checked: now, completed: now, after: "activity/private" };
  const env = {
    QUERY: "1",
    STATE: {
      get: async (key) =>
        key === "retention/activity-v1" ? Response.json(record) : null,
    },
  };
  const status = async (time) =>
    (
      await analytics(
        new Request("https://example.org/api/analytics/health"),
        env,
        "owner",
        time,
      )
    ).json();
  const result = await status(now);
  assert.equal(result.cleanup.current, true);
  assert.ok(!JSON.stringify(result).includes("private"));
  assert.equal((await status(now + 7200001)).cleanup.current, false);
  record.completed -= 86400001;
  assert.equal((await status(now)).cleanup.current, false);
  record = null;
  assert.equal((await status(now)).cleanup.current, false);
});

import { retire } from "./retired.mjs";
import { weeklyBucket, week } from "../ingest/rotation.mjs";

test("retired weekly buckets require independent evidence and resume after a lost reply", async (t) => {
  const mf = new Miniflare({
    modules: true,
    script: "export default {fetch(){return new Response()}}",
    compatibilityDate: "2026-07-30",
    r2Buckets: ["STATE", "RETIRED", "OTHER"],
  });
  t.after(() => mf.dispose());
  const STATE = await mf.getR2Bucket("STATE"),
    RETIRED = await mf.getR2Bucket("RETIRED");
  const day = 86400000,
    now = Date.UTC(2026, 11, 22);
  const id = () => crypto.randomUUID();
  const env = {
    STATE,
    RETIRED,
    STAGE: "staging",
    RETIRE: "1",
    ACCOUNT: "a".repeat(32),
    INSPECT_TOKEN: "fixture",
    REVISION: "snapshot1",
    CATALOG_ID: id(),
    NAMESPACE_ID: id(),
    TABLE_ID: id(),
  };
  let sinks = [],
    warehouses = [],
    total = 0;
  let redirected = false;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.redirect, "manual");
    if (redirected) return Response.redirect("https://redirect.invalid");
    assert.ok(
      url.startsWith(
        "https://api.cloudflare.com/client/v4/accounts/" + env.ACCOUNT + "/",
      ),
    );
    if (url.endsWith("/basin-catalog"))
      return Response.json({ success: true, result: { warehouses } });
    assert.ok(url.endsWith("/pipelines/v1/sinks?per_page=100"));
    return Response.json({
      success: true,
      result: sinks,
      result_info: { total_count: total, total_pages: 1 },
    });
  });
  for (const offset of [359, 366]) {
    const start = now - (offset + 6) * day;
    const bucket = weeklyBucket("staging", week(start));
    const prefix =
      "__r2_data_catalog/" + env.NAMESPACE_ID + "/" + env.TABLE_ID + "/";
    Object.assign(env, {
      BUCKET: bucket,
      TABLE: week(start),
      RETIRED: offset === 359 ? RETIRED : await mf.getR2Bucket("OTHER"),
    });
    const store = env.RETIRED;
    const proof = {
      bucket,
      account: env.ACCOUNT,
      revision: env.REVISION,
      catalog: env.CATALOG_ID,
      prefix,
      detached: start + 363 * day,
      newest: start + 7 * day - 1,
      writers: 0,
      drained: true,
      removed: 0,
    };
    const key = "retired/" + bucket;
    await STATE.put(key, JSON.stringify(proof));
    await store.put(prefix + "a", "fixture");
    await assert.rejects(retire(env, now), /binding/);
    await store.put("retirement.json", JSON.stringify(proof));
    await assert.rejects(retire(env, start + 362 * day), /evidence/);
    await assert.rejects(
      retire({ ...env, STAGE: "production" }, now),
      /boundary/,
    );
    await STATE.put(
      key,
      JSON.stringify({ ...proof, emptyVerified: true, rows: 0, newest: null }),
    );
    await assert.rejects(retire(env, now), /Unexpected data in empty catalog/);
    assert.ok(await store.get(prefix + "a"));
    await STATE.put(key, JSON.stringify(proof));
    // Crossing either expiry while waiting for the second marker check
    // must leave every file intact and preserve the pending claim.
    for (const delay of [1000, 240000]) {
      let time = now;
      let reads = 0;
      await assert.rejects(
        retire(
          {
            ...env,
            STOP_AT: String(now + (delay === 1000 ? 1000 : day)),
            RETIRED: {
              async get(k) {
                if (++reads === 2) time += delay;
                return store.get(k);
              },
              list: (o) => store.list(o),
              delete: () => assert.fail("expired delete"),
            },
          },
          () => time,
        ),
        delay === 1000 ? /maintenance window/ : /claim expired/,
      );
      assert.ok(await store.get(prefix + "a"));
      assert.equal((await (await STATE.get(key)).json()).pending.count, 1);
      await STATE.put(key, JSON.stringify(proof));
    }
    redirected = true;
    await assert.rejects(retire(env, now), /inventory unavailable/);
    assert.ok(await store.get(prefix + "a"));
    redirected = false;
    warehouses = [{ bucket, id: env.CATALOG_ID }];
    await assert.rejects(retire(env, now), /catalog/);
    warehouses = [];
    total = 1;
    await assert.rejects(retire(env, now), /partial/);
    sinks = [{ config: { bucket } }];
    await assert.rejects(retire(env, now), /writer/);
    sinks = [];
    total = 0;
    await store.put("foreign", "unexpected");
    await assert.rejects(retire(env, now), /inventory/);
    await store.delete("foreign");
    await assert.rejects(
      retire({ ...env, REVISION: "changed" }, now),
      /evidence/,
    );
    await assert.rejects(
      retire(
        {
          ...env,
          STATE: {
            get: (k) => STATE.get(k),
            put: async () => null,
          },
        },
        now,
      ),
      /changed/,
    );
    await assert.rejects(
      retire(
        {
          ...env,
          RETIRED: {
            get: (k) => store.get(k),
            async list(o) {
              await store.put("retirement.json", "{}");
              return store.list(o);
            },
          },
        },
        now,
      ),
      /marker changed/,
    );
    await store.put("retirement.json", JSON.stringify(proof));
    await assert.rejects(retire(env, now), /in progress/);
    await STATE.put(key, JSON.stringify(proof));
    assert.ok(await store.get(prefix + "a"));
    await assert.rejects(
      retire(
        {
          ...env,
          RETIRED: {
            get: (k) => store.get(k),
            list: (o) => store.list(o),
            async delete(keys) {
              await store.delete(keys);
              throw Error("lost reply");
            },
          },
        },
        now,
      ),
      /lost reply/,
    );
    assert.equal((await (await STATE.get(key)).json()).pending.count, 1);
    let time = now;
    const resumed = await retire(
      {
        ...env,
        RETIRED: {
          get: (k) => store.get(k),
          async list(o) {
            const page = await store.list(o);
            if (o.limit === 2) time += 7000;
            return page;
          },
        },
      },
      () => time,
    );
    assert.equal(resumed.verified, now + 7000);
    assert.equal(resumed.checked, resumed.verified);
    assert.equal(resumed.removalCountIncomplete, true);
    assert.equal(resumed.pending, undefined);
    assert.deepEqual(
      (await store.list()).objects.map((o) => o.key),
      ["retirement.json"],
    );
    await store.put(prefix + "late", "unexpected");
    await assert.rejects(retire(env, now), /returned/);
  }
});

test("fresh pilot isolates private bindings and defaults to denied access", async () => {
  const { stagingBindings } = await import("../fixtures/bindings.mjs");
  const { readFileSync } = await import("node:fs");
  const config = JSON.parse(
    readFileSync(new URL("../ingest/wrangler.jsonc", import.meta.url)),
  );
  const plan = stagingBindings(config);
  const retention = JSON.parse(
    readFileSync(new URL("./wrangler.jsonc", import.meta.url)),
  );
  for (const resource of retention.r2_buckets) {
    assert.ok(
      plan.admin.r2_buckets.some(
        (b) =>
          b.binding === resource.binding &&
          b.bucket_name === resource.bucket_name,
      ),
    );
    const producer = resource.binding === "REPORTS" ? plan.reader : config;
    assert.deepEqual(
      producer.r2_buckets.find((b) => b.binding === resource.binding),
      resource,
    );
  }
  assert.deepEqual(plan.admin.vars.ACCESS_ROLES, "{}");
  assert.equal(plan.admin.vars.QUERY, "0");
  assert.equal(plan.admin.vars.AGENTS, "0");
  for (const producer of [plan.reader, plan.audio]) {
    assert.equal(producer.services[0].service, config.name);
    assert.equal(producer.vars.COLLECT, "0");
    assert.equal(producer.workers_dev, false);
  }
  for (const binding of plan.admin.r2_buckets) {
    assert.match(binding.bucket_name, /-staging$/);
    verify(
      binding.binding,
      plan.lifecycle.find((r) => r.bucket_name === binding.bucket_name),
    );
  }
  config.vars.STAGE = "production";
  assert.throws(() => stagingBindings(config), /isolated/);
});

test("activity expiry preserves other protections and rejects scope changes", () => {
  const multipart = {
    id: "multipart",
    enabled: true,
    abortMultipartUploadsTransition: {
      condition: { type: "Age", maxAge: 604800 },
    },
  };
  const prior = { rules: [multipart] };
  const next = withActivityExpiry(prior);
  assert.deepEqual(next.rules, [multipart, ...rules("REPORTS")]);
  assert.deepEqual(prior.rules, [multipart]);
  assert.deepEqual(withActivityExpiry(next), next);
  assert.throws(() =>
    withActivityExpiry({ rules: [{ ...multipart, id: next.rules[1].id }] }),
  );
  assert.throws(() =>
    withActivityExpiry({
      rules: [{ ...next.rules[1], conditions: { prefix: "media/" } }],
    }),
  );
});

import { mkdtemp, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { prepareWeek, writeWeek } from "./prepare-week.mjs";
import retiredJob from "./retired.mjs";
test("production cleanup assembly requires independent inventory and age evidence", async () => {
  const day = 86400000,
    start = Date.UTC(2026, 11, 21),
    now = start + 365 * day;
  const bucket = weeklyBucket("production", week(start));
  const input = {
    account: "a".repeat(32),
    table: week(start),
    bucket,
    catalog: crypto.randomUUID(),
    namespaceId: crypto.randomUUID(),
    tableId: crypto.randomUUID(),
    newest: start + 7 * day - 1,
    detached: now,
    writers: 0,
    drained: true,
    stream: "stream",
    pipeline: "pipeline",
    sink: "sink",
    token: "never-serialize-this",
    intentVersion: "b".repeat(32),
    sealed: true,
    completeListing: true,
    allOrigins: true,
    revision: "snapshot1",
    confirmedRevision: "snapshot1",
    rows: 1,
    objects: 1,
  };
  const inventory = {
    account: input.account,
    buckets: [{ name: bucket }, { name: "tpr-retirement-state-production" }],
    catalogs: [],
    streams: [],
    sinks: [],
    pipelines: [],
  };
  const result = prepareWeek(input, inventory, now);
  const temp = await mkdtemp(join(tmpdir(), "tpr-maintenance-"));
  try {
    const dir = join(temp, "worker");
    await writeWeek(dir, result);
    const packaged = await import(
      pathToFileURL(join(dir, "retention/retired.mjs")).href
    );
    assert.equal(typeof packaged.default.scheduled, "function");
    const lock = JSON.parse(
      await readFile(join(dir, "replacement-lock.json"), "utf8"),
    );
    assert.deepEqual(lock.rules, [
      packaged.replacementRule(result.marker.prefix),
    ]);
    assert.equal(lock.rules[0].condition.maxAgeSeconds, 86400);
    await assert.rejects(writeWeek(dir, result), /EEXIST/);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
  assert.equal(result.deadline, now);
  assert.equal(result.window.status, "overdue");
  assert.equal(result.marker.prefix, result.proof.prefix);
  assert.ok(result.config.includes(bucket));
  assert.ok(result.config.includes(input.intentVersion));
  assert.equal(result.marker.intentVersion, result.proof.intentVersion);
  assert.throws(
    () => prepareWeek({ ...input, intentVersion: undefined }, inventory, now),
    /handoff version/,
  );
  assert.ok(!JSON.stringify(result).includes(input.token));
  for (const change of [
    { writers: 1 },
    { drained: false },
    { confirmedRevision: "changed" },
    { allOrigins: false },
    { newest: start + 7 * day },
    { detached: input.newest + 356 * day - 1 },
    { bucket: "tpr-private-feedback" },
    { account: "b".repeat(32) },
  ])
    assert.throws(() => prepareWeek({ ...input, ...change }, inventory, now));
  for (const change of [
    { buckets: [{ name: bucket }] },
    { catalogs: [{ bucket, id: input.catalog }] },
    { sinks: [{ config: { bucket } }] },
    { streams: [{ name: "renamed", id: input.stream }] },
    { streams: [{ name: "tpr_prod_" + input.table }] },
    { pipelines: [{ sql: "SELECT * FROM tpr_prod_" + input.table }] },
  ])
    assert.throws(() => prepareWeek(input, { ...inventory, ...change }, now));
  const env = { STAGE: "production", RETIRE: "1" };
  await assert.rejects(retiredJob.scheduled(null, env), /window/);
  await retiredJob.scheduled(null, { ...env, STOP_AT: String(Date.now() - 1) });
});
