import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { id, toOTLP, validate } from "./contracts/events.mjs";
import { fixtures, fixtureClock as now } from "./fixtures/synthetic.mjs";
import {
  reconcile,
  score,
  compare,
  summarize,
  burnNotice,
  balances,
  reviewSignals,
} from "./queries/analysis.mjs";
import { analytics, query, week } from "./queries/basin.mjs";
import { identity } from "./queries/access.mjs";
import { operation } from "./ingest/manual.mjs";
import worker, { reserve, forward } from "./ingest/worker.mjs";
function bucket() {
  const data = new Map();
  return {
    async get(key) {
      const v = data.get(key);
      if (v)
        return {
          etag: v,
          text: async () => v,
          json: async () => JSON.parse(v),
        };
    },
    async put(key, v, opt) {
      if (opt && data.get(key) !== opt.onlyIf.etagMatches) return null;
      data.set(key, v);
      return { etag: v };
    },
  };
}
const sample = [...fixtures(1)];
function request(path, obj) {
  return new Request("https://example.org/" + path, {
    method: "POST",
    body: JSON.stringify(obj),
    headers: {
      "Content-Type": "application/json",
      Origin: "https://example.org",
    },
  });
}
test("worked example, deduplication and pending outcomes", () => {
  const rows = sample.slice(0, 52).map((r) => ({
    ...r,
    duration_ms: r.phase === "finish" ? 1200 : undefined,
  }));
  rows[1].outcome = rows[3].outcome = "cancel";
  rows[5].outcome = "fallback";
  const late = rows.pop();
  const res = reconcile([...rows, rows[1]], now);
  assert.equal(res.duplicates, 1);
  const s = score(res.results);
  assert.deepEqual(
    [s.good, s.bad, s.unknown, s.excluded, s.n],
    [22, 1, 1, 2, 24],
  );
  assert.equal(s.observed, 22 / 23);
  assert.equal(s.conservative, 22 / 24);
  assert.equal(
    score(reconcile([...rows, late], now).results).conservative,
    23 / 24,
  );
  assert.equal(reconcile([rows[0]], rows[0].received_at_ms + 1000).pending, 1);
  assert.equal(score([]).conservative, null);
});
test("sparse comparisons, synthetic isolation and browser regression", () => {
  const rows = [...fixtures(10)];
  const report = summarize(
    [...rows, { ...rows[0], origin: "synthetic", event_id: id() }],
    now,
    0,
    now,
  );
  assert.equal(report.indicators[3].bad, 100);
  assert.equal(report.indicators[5].n, 400);
  const comparison = compare(report.results, (r) => r.grade === "bad");
  assert.equal(comparison.values.find((r) => r.value === "safari").delta, 1);
  assert.ok(comparison.values.every((r) => !r.field.endsWith("_id")));
  assert.equal(
    compare(report.results.slice(0, 3), (r) => r.grade === "bad").sparse,
    true,
  );
  assert.equal(burnNotice(report.results, 0.99, now, false), false);
});
test("malformed data, browser impersonation and unregistered fields are rejected", async () => {
  const sent = [],
    env = {
      TABLE: week(Date.now()),
      STATE: bucket(),
      COLLECT: "1",
      STREAM: { send: async (rows) => sent.push(...rows) },
    };
  const row = {
    schema_version: 1,
    name: "reader.start",
    phase: "start",
    trace_id: id(),
    span_id: id(16),
    event_id: id(),
    interaction_id: id(),
    occurred_at_ms: Date.now(),
  };
  for (const extra of [
    { url: "private" },
    { name: "generation.attempt" },
    { origin: "service" },
    { trace_id: "0".repeat(32) },
    { release: "bogus" },
    { error_code: "free text" },
    { job_ref: id() },
    { action: "other" },
  ])
    assert.equal(
      (await worker.fetch(request("reader", [row, { ...row, ...extra }]), env))
        .status,
      400,
    );
  assert.equal(
    (await worker.fetch(request("reader", Array(21).fill(row)), env)).status,
    400,
  );
  assert.equal(
    (await worker.fetch(request("reader", ["a".repeat(30000)]), env)).status,
    400,
  );
  assert.equal(sent.length, 0);
  assert.equal((await worker.fetch(request("reader", [row]), env)).status, 202);
  assert.equal(sent[0].origin, "reader");
  assert.equal((await worker.fetch(request("reader", [row]), {})).status, 503);
  assert.equal(
    (await forward(request("api/telemetry", [row]), {})).status,
    404,
  );
});
test("instant reader events stay bounded and reject search or passage data", () => {
  const base = {
    schema_version:1, phase:"point", trace_id:id(), span_id:id(16),
    event_id:id(), interaction_id:id(), occurred_at_ms:Date.now(),
  };
  for (const name of ["home.search_ready","home.matches","home.action",
      "home.fallback","preview.packs_1","preview.packs_10","preview.packs_over"]) {
    const row = {...base, name, ...(name.startsWith("home.") ? {duration_ms:300} : {}),
      ...(name === "home.fallback" ? {error_code:"invalid"} : {})};
    assert.ok(validate(row, "reader"), name);
    for (const key of ["query","selection","url","passage"])
      assert.equal(validate({...row,[key]:"test"}, "reader"),false);
  }
  assert.equal(validate({...base,name:"preview.packs_1337"},"reader"),false);
});
test("atomic reservations stop at limit", async () => {
  const b = bucket();
  const r = await Promise.all(
    Array.from({ length: 5 }, () => reserve(b, "k", 10, 20)),
  );
  assert.equal(r.filter(Boolean).length, 2);
});
test("client opt-in, revocation, explicit propagation and private support history", async () => {
  const calls = [],
    listeners = {},
    storage = new Map();
  const win = {
    window: {},
    crypto,
    document: { hidden: false },
    performance,
    navigator: { userAgent: "iPhone Safari" },
    setTimeout,
    clearTimeout,
    AbortController,
    addEventListener: (k, cb) => (listeners[k] = cb),
    localStorage: {
      getItem: (k) => storage.get(k),
      setItem: (k, v) => storage.set(k, v),
    },
    fetch: async (url, init) => {
      calls.push(JSON.parse(init.body));
      return { status: 202 };
    },
  };
  vm.runInNewContext(
    readFileSync(new URL("./reader.js", import.meta.url), "utf8"),
    win,
  );
  const run = win.window.tprObserve;
  assert.equal(run("begin", "reader.start"), "");
  run("consent", "1");
  try {
    const trace = run("begin", "narration.start");
    assert.ok(run("header", trace).includes(trace));
    run("end", trace, '{"outcome":"success"}');
    run("end", trace, '{"outcome":"failure"}');
    assert.ok(run("history", "").includes(trace));
    listeners.pagehide();
    assert.equal(calls.flat().length, 2);
    assert.ok(calls.flat().every((r) => validate(r, "reader")));
    // A saved bookmark must not depend on a subsequent pagehide.
    await new Promise((resolve) => setTimeout(resolve, 10));
    const save = () => run("point", "workspace.action",
      JSON.stringify({action: "bookmark_create", outcome: "success"}));
    save();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(calls.flat().at(-1).action, "bookmark_create");
    save();
    run("consent", "0");
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(calls.flat().length, 3);
  } finally {
    run("consent", "0");
  }
  assert.equal(run("history", ""), "");
  assert.equal(run("enabled", ""), "0");
});
test("100 listeners link to one fake provider attempt without exporting job text", async () => {
  const pending = [],
    rows = [];
  const env = {
    COLLECT: "1",
    OBS_JOB_KEY: "fixture",
    TELEMETRY: {
      fetch: async (_, opts) => {
        rows.push(...JSON.parse(opts.body));
        return new Response(null);
      },
    },
  };
  const ctx = { waitUntil: (p) => pending.push(p) };
  for (let i = 0; i < 100; i++)
    operation(
      env,
      ctx,
      "audio",
      "audio.admit",
      "00-" + id() + "-" + id(16) + "-01",
      "private",
    )("success");
  const end = operation(
    env,
    ctx,
    "audio",
    "generation.attempt",
    null,
    "private",
  );
  end("success");
  end("failure");
  await Promise.all(pending);
  assert.equal(rows.length, 101);
  assert.equal(new Set(rows.map((r) => r.job_ref)).size, 1);
  assert.equal(rows.filter((r) => r.linked_trace_id).length, 100);
  assert.ok(rows.every((r) => validate(r, "audio")));
  assert.ok(!JSON.stringify(rows).includes("private"));
  assert.equal(toOTLP(rows.find((r) => r.linked_trace_id)).links.length, 1);
});
test("restricted agent summary, invalid query denial, UTC table rollover", async (t) => {
  const env = {
    AGENTS: "1",
    QUERY: "1",
    SQL_TOKEN: "fixture",
    STATE: bucket(),
    TABLES: "events_20261214,events_20261221",
    MAX_TABLE_BYTES: 1000000,
  };
  const post = (data, key = "query") =>
    analytics(request("api/analytics/" + key, data), env, "agent", now);
  assert.equal(week(now), "events_20261221");
  assert.equal(
    (await post({ window: "24h", trace: id() }, "trace")).status,
    403,
  );
  assert.equal((await post({ window: "24h", sql: "SELECT *" })).status, 400);
  assert.equal(
    (await post({ window: "24h", journey: "reader.start" })).status,
    403,
  );
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.ok(url.includes("basin-sql/query"));
    return Response.json({
      success: true,
      result: { rows: sample, metrics: { bytes_scanned: 42 } },
    });
  });
  const res = await post({ window: "24h" });
  assert.equal(res.status, 200);
  assert.ok(!(await res.text()).includes("trace_id"));
  await query(env, now - 7 * 86400000, now);
  assert.ok(fetch.mock.calls[1].arguments[1].body.includes("UNION ALL"));
  assert.equal(await identity(request("api/analytics/query", {}), env), null);
});

import { destination, rotation } from "./ingest/rotation.mjs";
import { support } from "./queries/support.mjs";
import { refreshDaily, scheduledDaily } from "./queries/daily.mjs";
import feedback from "../feedback/worker.mjs";
const day = 86400000;
const staging = () => ({
  QUERY: "1",
  STATE: bucket(),
  STAGE: "test",
  TABLES: "events_20261214,events_20261221",
  MAX_TABLE_BYTES: 1000000,
  SQL_TOKEN: "fixture",
});
function sqlFixture(t, rows) {
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.match(url, /^https:\/\/api.sql.cloudflarestorage.com\//);
    const sql = JSON.parse(opts.body).query;
    const [, from, to] = sql.match(
      /received_at_ms >= (\d+) AND received_at_ms < (\d+)/,
    );
    return Response.json({
      success: true,
      result: {
        rows: rows
          .filter((r) => r.received_at_ms >= +from && r.received_at_ms < +to)
          .slice(0, 5001),
        metrics: { bytes_scanned: 42 },
      },
    });
  });
}
test("weekly destinations fail closed and only drained sealed tables expire", () => {
  const start = Date.UTC(2026, 11, 21);
  const env = {
    TABLE: week(start - 1),
    NEXT_TABLE: week(start),
    STREAM: "old",
    NEXT_STREAM: "new",
  };
  assert.equal(destination(env, start - 1), "old");
  assert.equal(destination(env, start), "new");
  assert.equal(destination(env, start + 7 * day), undefined);
  const table = {
    name: week(start),
    newest: start + 7 * day - 1,
    drained: true,
    sealed: true,
  };
  assert.deepEqual(
    rotation([table, { ...table, drained: false }], start + 365 * day).map(
      (t) => t.action,
    ),
    ["purge-and-verify", "investigate"],
  );
  assert.equal(rotation([table], start + 362 * day)[0].action, "retain");
});
test("conditional permissions and approved activity survive feedback retries", async () => {
  const env = {
    REPORTS: bucket(),
    LIMIT: { limit: async () => ({ success: true }) },
    SUPPORT_LINKS: "1",
  };
  const data = {
    key: crypto.randomUUID(),
    id: crypto.randomUUID(),
    text: "fixture",
    action: "send",
    activity: [id()],
  };
  const send = () => feedback.fetch(request("api/feedback", data), env, {});
  assert.equal((await send()).status, 201);
  assert.ok(!(await (await send()).text()).includes("activityRef"));
  const thread = Buffer.from(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(data.key)),
  ).toString("hex");
  const read = (role, at) =>
    support(request("api/analytics/support", { thread }), env, role, at);
  for (const role of ["operator", "agent", "analyst"])
    assert.equal((await read(role)).status, 403);
  assert.deepEqual(
    (await (await read("support")).json()).rows[0].refs,
    data.activity,
  );
  assert.deepEqual(
    (await (await read("owner", Date.now() + 31 * day)).json()).rows[0].refs,
    [],
  );
});
test("Access verifies issuer, signature, subject, audience, expiry and host", async (t) => {
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const env = {
    ADMIN_HOST: "admin.test",
    ACCESS_ISSUER: "https://test.cloudflareaccess.com",
    ACCESS_AUD: "test",
    ACCESS_ROLES: '{"sub:owner":"owner"}',
  };
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, env.ACCESS_ISSUER + "/cdn-cgi/access/certs");
    return Response.json({ keys: [{ ...jwk, kid: "1" }] });
  });
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  async function auth(overrides = {}, host = env.ADMIN_HOST) {
    const text =
      enc({ kid: "1", alg: "RS256" }) +
      "." +
      enc({
        iss: env.ACCESS_ISSUER,
        aud: ["test"],
        sub: "owner",
        type: "app",
        exp: Date.now() / 1000 + 60,
        ...overrides,
      });
    const signature = await crypto.subtle.sign(
      pair.privateKey.algorithm.name,
      pair.privateKey,
      Buffer.from(text),
    );
    return identity(
      new Request("https://" + host, {
        headers: {
          "Cf-Access-Jwt-Assertion":
            text + "." + Buffer.from(signature).toString("base64url"),
        },
      }),
      env,
    );
  }
  assert.equal((await auth()).role, "owner");
  for (const invalid of [
    { aud: ["old"] },
    { type: "org" },
    { sub: ["owner"] },
    { exp: 1 },
    { iss: "invalid" },
    { sub: "unknown" },
  ])
    assert.equal(await auth(invalid), null);
  assert.equal(await auth({}, "direct.workers.dev"), null);
});
test("a full page splits at the time boundary and cannot hide missing weeks", async (t) => {
  const env = staging(),
    rows = [...fixtures(60)];
  sqlFixture(t, rows);
  const output = await query(env, now - day, now);
  assert.equal(output.rows.length, 6000);
  assert.equal(new Set(output.rows.map((r) => r.event_id)).size, 6000);
  await assert.rejects(query(env, now - 28 * day, now), /coverage/);
});
test("daily summaries are replaceable, privacy-safe and account for late evidence", async (t) => {
  const env = staging(),
    rows = [...fixtures(1, now - day)];
  sqlFixture(t, rows);
  const key = "daily/v1/2026-12-21";
  const late = rows.pop();
  await refreshDaily(env, now);
  assert.equal((await (await env.STATE.get(key)).json()).groups[0].unknown, 1);
  rows.push(late);
  await refreshDaily(env, now);
  const data = await (await env.STATE.get(key)).json();
  assert.equal(data.groups[0].unknown, 0);
  assert.equal(data.groups[0].n, 50);
  assert.equal(data.scanBytes, 42);
  assert.ok(!JSON.stringify(data).includes("trace"));
});
test("drill down by time and duration, restrict agents, stop expensive reads", async (t) => {
  const env = staging();
  sqlFixture(t, sample);
  const post = (role, params) =>
    analytics(
      request("api/analytics/query", { window: "24h", ...params }),
      env,
      role,
      now,
    );
  const view = await (await post("analyst", { band: 15000, slot: 11 })).json();
  assert.equal(view.comparison.selected, 10);
  assert.equal(view.examples.length, 0);
  assert.equal((await post("agent")).status, 403);
  env.AGENTS = "1";
  for (let i = 0; i < 4; i++) assert.equal((await post("agent")).status, 200);
  assert.equal((await post("agent")).status, 429);
  env.PROJECTED_CENTS = 450;
  await assert.rejects(query(env, now - day, now), /paused/);
});

test("local-only capture, deferred preview, playback samples and revocation", async () => {
  const calls = [],
    listeners = {};
  let clock = 0;
  const context = {
    window: {},
    crypto,
    document: { head: { hasAttribute: () => true }, hidden: false },
    performance: { now: () => clock },
    navigator: { userAgent: "iPhone Safari" },
    setTimeout,
    clearTimeout,
    AbortController,
    addEventListener: (k, cb) => (listeners[k] = cb),
    localStorage: { getItem: () => "yes", setItem() {} },
    fetch: async (url, init) => {
      calls.push(JSON.parse(init.body));
      return { status: 202 };
    },
  };
  vm.runInNewContext(
    readFileSync(new URL("./reader.js", import.meta.url), "utf8"),
    context,
  );
  const run = context.window.tprObserve;
  try {
    listeners.pagehide();
    assert.equal(calls.length, 0);
    clock = 120000;
    run("activate", "");
    clock += 300;
    run("cancelActivation", "");
    clock += 10000;
    run("activate", "");
    clock += 800;
    run("ready", "success");
    const token = run(
      "begin",
      "narration.start",
      JSON.stringify({
        entry_point: "selection",
        selection_kind: "word",
        input_kind: "touch",
      }),
    );
    const queue = () =>
      run(
        "annotate",
        token,
        '{"state":"queued","cache_layer":"miss","extra":"private"}',
      );
    queue();
    clock += 400;
    queue();
    clock += 500;
    run("annotate", token, '{"state":"pending"}');
    clock += 200;
    queue();
    clock += 300;
    run("annotate", token, '{"state":"ready","codec":"opus","decode_ms":27,"freshness":"legacy","script":"roman"}');
    const tick = (position) =>
      run("progress", token, JSON.stringify({ position, clip: 0, rate: 1 }));
    tick(0);
    run("end", token, '{"outcome":"success"}');
    clock += 2000;
    tick(600);
    context.document.hidden = true;
    listeners.visibilitychange();
    assert.equal(calls.length, 1);
    await new Promise((resolve) => setImmediate(resolve));
    clock += 30000;
    tick(30000);
    context.document.hidden = false;
    listeners.visibilitychange();
    run("stop", token);
    listeners.pagehide();
    assert.equal(
      calls[0].filter((r) => r.name === "narration.window").length,
      1,
    );
    assert.equal(calls[0].at(-1).intended_ms, 2000);
    const boots = calls[0].filter(r => r.name === "reader.start");
    assert.deepEqual(boots.map(r => r.outcome ?? r.phase),
      ["start", "cancel", "start", "success"]);
    assert.notEqual(boots[0].interaction_id, boots[2].interaction_id);
    assert.equal(boots[1].duration_ms, 300);
    assert.equal(boots[3].duration_ms, 800);
    const finish = calls[0].find(
      (e) => e.name === "narration.start" && e.phase === "finish",
    );
    assert.equal(finish.queue_ms, 1200);
    assert.equal(finish.duration_ms, 1400);
    assert.equal(finish.state, "ready");
    assert.equal(finish.cache_layer, "miss");
    assert.equal(finish.codec, "opus");
    assert.equal(finish.extra, undefined);
    assert.equal(calls[0].at(-1).stalled_ms, 1400);
    assert.equal(finish.decode_ms, 27);
    assert.equal(finish.freshness, "legacy");
    assert.equal(finish.script, "roman");
    const selected = calls[0].find((r) => r.name === "selection.action");
    assert.equal(selected.selection_kind, "word");
    assert.equal(selected.input_kind, "touch");
    const summary = calls[0].at(-1);
    assert.equal(summary.parent_span_id, finish.span_id);
    assert.equal(summary.advanced_ms, 600);
    assert.equal(summary.window_end, "hidden");
    assert.equal(summary.interruption_count, 1);
    assert.equal(summary.position, undefined);
    assert.equal(summary.clip, undefined);
    assert.equal(calls[1].length, 1);
    assert.equal(calls[1][0].name, "narration.hidden");
    assert.equal(calls[1][0].duration_ms, 30000);
    assert.equal(calls[1][0].trace_id, finish.trace_id);
    assert.equal(calls[1][0].parent_span_id, finish.span_id);
    assert.notEqual(calls[1][0].span_id, summary.span_id);
    assert.equal(validate({ ...summary, advanced_ms: 601 }, "reader", Date.now()), false);
    assert.equal(validate(summary, "reader", Date.now()), true);
    assert.equal(validate(calls[1][0], "reader", Date.now()), true);
    run("consent", "0");
    run("capture", "1");
    const action = run("begin", "search.execute");
    assert.equal(run("header", action), "");
    run("end", action, '{"outcome":"success"}');
    assert.equal(run("history", ""), "search.execute · success");
    listeners.pagehide();
    assert.equal(calls.length, 2);
    run("capture", "0");
    assert.equal(run("history", ""), "");
    run("consent", "1");
    run("begin", "document.open");
    listeners.storage({ key: "tpr.experience.v1", newValue: "no" });
    listeners.pagehide();
    assert.equal(calls.length, 2);
  } finally {
    run("consent", "0");
  }
});
test("public intake cannot route a browser into a trusted producer", async () => {
  const sent = [];
  const env = {
    COLLECT: "1",
    STATE: bucket(),
    TABLE: week(Date.now()),
    STREAM: { send: async (rows) => sent.push(...rows) },
    OBS_LIMIT: { limit: async () => ({ success: true }) },
  };
  env.TELEMETRY = {
    fetch: async (url, init) =>
      worker.fetch(new Request(url, { ...init, duplex: "half" }), env),
  };
  const row = {
    schema_version: 1,
    name: "reader.start",
    phase: "start",
    trace_id: id(),
    span_id: id(16),
    event_id: id(),
    interaction_id: id(),
    occurred_at_ms: Date.now(),
  };
  const post = (r) => forward(request("api/telemetry", [r]), env);
  assert.equal(
    (await post({ ...row, name: "generation.attempt" })).status,
    400,
  );
  assert.equal((await post(row)).status, 202);
  assert.equal(sent[0].producer, "reader");
  env.OBS_LIMIT.limit = async () => ({ success: false });
  assert.equal((await post(row)).status, 429);
  assert.equal(sent.length, 1);
});

import { seed, seedPair, poll } from "./fixtures/benchmark.mjs";
test("bounded staging rehearsal measures only the ten known probes", async (t) => {
  const rows = [];
  const env = {
    ...staging(),
    STAGE: "staging",
    PROJECTED_CENTS: "0",
    BUCKET: "tpr-synthetic-staging",
    COLLECT: "1",
    PROBES: "1",
    TABLE: week(now),
    STREAM: { send: async (batch) => rows.push(...batch) },
  };
  await assert.rejects(seed({ ...env, STAGE: "production" }, now));
  const series = await seed(env, now);
  sqlFixture(t, rows);
  const result = await poll(env, series, now + 1000);
  assert.equal(result.visible, 10);
  assert.equal(result.visibilityMs.p95, 1000 + Math.ceil(result.sqlMs.p95));
  assert.equal(result.worstScanBytes, 42);
});

import { sampleQuery } from "./queries/population.mjs";
test("registered investigation filters after pairing and retains the release at intent", async (t) => {
  const env = staging();
  const rows = sample.map((r) =>
    r.phase === "finish" ? { ...r, release: "after" } : r,
  );
  sqlFixture(t, rows);
  const post = (extra) =>
    analytics(
      request("api/analytics/query", { ...sampleQuery, ...extra }),
      env,
      "analyst",
      now,
    );
  const report = await (await post({ release: "fixture-a" })).json();
  assert.equal(report.eligible, 50);
  assert.equal(report.indicators[3].unknown, 0);
  assert.deepEqual(
    report.groups.map((g) => [
      g.values.browser_family,
      g.values.freshness,
      g.n,
    ]),
    [
      ["chrome", null, 40],
      ["safari", null, 10],
    ],
  );
  const filtered = await (
    await post({
      release: "fixture-a",
      filters: [{ field: "browser_family", op: "eq", value: "chrome" }],
    })
  ).json();
  assert.equal(filtered.eligible, 40);
  assert.equal(filtered.comparison.selected, 0);
  const reads = fetch.mock.calls.length;
  for (const invalid of [
    { version: 2 },
    { measure: "raw" },
    { definition: "other" },
    { group_by: ["session_id"] },
    { group_by: ["freshness", "cache_layer", "entry_point"] },
    {
      filters: [
        { field: "entry_point", op: "eq", value: "selection", other: 1 },
      ],
    },
    { filters: [{ field: "trace_id", op: "eq", value: id() }] },
  ])
    assert.equal((await post(invalid)).status, 400);
  assert.equal(fetch.mock.calls.length, reads);
});
test("support requires a current report grant, excludes unrelated listeners, and revokes on removal", async (t) => {
  const env = { ...staging(), REPORTS: bucket() };
  const trace = id(),
    mapping = id(),
    thread = "a".repeat(64),
    message = crypto.randomUUID(),
    job_ref = id();
  const post = (overrides = {}, role = "support") =>
    analytics(
      request("api/analytics/trace", {
        window: "24h",
        trace,
        mapping,
        ...overrides,
      }),
      env,
      role,
      now,
    );
  await env.REPORTS.put(
    "activity/" + mapping,
    JSON.stringify({
      thread,
      id: message,
      expires: now + 1000,
      traces: [trace],
    }),
  );
  const key = "threads/" + thread;
  await env.REPORTS.put(
    key,
    JSON.stringify([
      {
        id: message,
        activityRef: mapping,
        from: "reader",
        at: new Date(now - 100).toISOString(),
      },
    ]),
  );
  const rows = [
    { ...sample[0], trace_id: trace, release: "b".repeat(16) },
    {
      ...sample[1],
      trace_id: id(),
      job_ref,
      origin: "service",
      linked_trace_id: trace,
    },
    {
      ...sample[2],
      trace_id: id(),
      job_ref,
      origin: "service",
      linked_trace_id: id(),
    },
  ];
  sqlFixture(t, rows);
  assert.equal((await post({ trace: id() })).status, 403);
  assert.equal((await post({ mapping: undefined })).status, 403);
  assert.equal(fetch.mock.calls.length, 0);
  const result = await (await post({ window: "28d" })).json();
  assert.equal(result.from, now - 100 - day);
  assert.equal(result.rows.length, 2);
  assert.ok(!JSON.stringify(result).includes(rows[2].trace_id));
  assert.equal(result.relatedQuery, undefined);
  const owner = await (await post({}, "owner")).json();
  assert.equal(result.readerSession, undefined);
  assert.equal(owner.readerSession, undefined);
  assert.deepEqual(owner.relatedQuery, {
    version: 1,
    window: "24h",
    until: now,
    group: "entry_point",
    release: "b".repeat(16),
    journey: "narration.start",
    definition: "voice_start_v1",
  });
  await env.REPORTS.put(key, "[]");
  assert.equal((await post({}, "owner")).status, 403);
  assert.equal((await post()).status, 403);
});

test("selection, playback, feedback retry and worker decision join across the validated ingress", async (t) => {
  const at = Date.now();
  const rows = [],
    pending = [],
    listeners = {};
  const env = {
    ...staging(),
    COLLECT: "1",
    TABLE: week(at),
    TABLES: [week(at - day), week(at)].join(","),
    STREAM: { send: async (batch) => rows.push(...batch) },
    OBS_LIMIT: { limit: async () => ({ success: true }) },
  };
  env.TELEMETRY = {
    fetch: async (url, init) =>
      worker.fetch(new Request(url, { ...init, duplex: "half" }), env),
  };
  const context = {
    window: {},
    crypto,
    performance,
    navigator: { userAgent: "Version/18.2 Safari" },
    document: { hidden: false },
    setTimeout,
    clearTimeout,
    AbortController,
    addEventListener: (name, fn) => (listeners[name] = fn),
    localStorage: {
      getItem(k) {
        return this[k] ?? "no";
      },
      setItem(k, v) {
        this[k] = v;
      },
    },
    fetch: async (path, init) => {
      assert.equal(path, "/api/telemetry");
      const p = forward(request("api/telemetry", JSON.parse(init.body)), env);
      pending.push(p);
      return p;
    },
  };
  vm.runInNewContext(
    readFileSync(new URL("./reader.js", import.meta.url), "utf8"),
    context,
  );
  const run = context.window.tprObserve;
  try {
    run("consent", "1");
    const trace = run(
      "begin",
      "narration.start",
      JSON.stringify({ entry_point: "selection", requested_voice: "george" }),
    );
    const header = run("header", trace);
    operation(
      env,
      { waitUntil: (p) => pending.push(p) },
      "audio",
      "audio.resolve",
      header,
    )("success", { status_class: "2xx" });
    run(
      "end",
      trace,
      JSON.stringify({
        outcome: "success",
        delivered_voice: "george",
        codec: "opus",
        cache_layer: "hit",
      }),
    );
    const message = run("begin", "feedback.send", '{"media_kind":"audio"}');
    run("unconfirmed", message);
    run("end", message, '{"outcome":"success","retry_count":1}');
    listeners.pagehide();
    await Promise.all(pending);
    assert.equal(rows.length, 6);
    const tap = rows.find((r) => r.name === "selection.action");
    assert.equal(tap.trace_id, trace);
    assert.equal(tap.parent_span_id, header.split("-")[2]);
    assert.equal(
      rows.find((r) => r.name === "audio.resolve").linked_trace_id,
      trace,
    );
    assert.equal(
      rows.filter((r) => r.name === "feedback.send" && r.phase === "start")
        .length,
      1,
    );
    assert.equal(
      rows.find((r) => r.name === "feedback.send" && r.phase === "finish")
        .retry_count,
      1,
    );
    sqlFixture(t, rows);
    const clock = Date.now() + 600000;
    env.TABLES = [week(clock - day - 300000), week(clock)].join(",");
    const report = await (
      await analytics(
        request("api/analytics/query", { window: "24h" }),
        env,
        "owner",
        clock,
      )
    ).json();
    assert.equal(
      report.indicators.find((s) => s.name === "feedback.send").good,
      1,
    );
    assert.equal(
      report.indicators.find((s) => s.name === "narration.cached").good,
      1,
    );
    assert.equal(report.examples[0].trace_id, trace);
  } finally {
    run("consent", "0");
  }
});

import { probe } from "./ingest/worker.mjs";
import { checkHealth } from "./queries/basin.mjs";
test("health counts failed sends, deduplicates SQL rows and preserves late arrivals", async (t) => {
  const rows = [];
  const env = {
    ...staging(),
    STAGE: "staging",
    PROJECTED_CENTS: "0",
    COLLECT: "1",
    PROBES: "1",
    TABLE: week(now),
    STREAM: { send: async ([row]) => rows.push(row, row) },
  };
  sqlFixture(t, rows);
  await probe(env, now, true);
  await probe(env, now, true);
  const late = rows.pop();
  rows.pop();
  env.STREAM.send = async () => {
    throw Error("outage");
  };
  await assert.rejects(probe(env, now, true), /outage/);
  async function counts(age) {
    await checkHealth(env, now + age);
    const h = await (await env.STATE.get("health")).json();
    return [h.due, h.visibleByTen, h.missing, h.samples.length];
  }
  assert.deepEqual(await counts(544640), [0, 0, 0, 1]);
  assert.match(
    JSON.parse(fetch.mock.calls[0].arguments[1].body).query,
    /^SELECT event_id, received_at_ms FROM .*name='telemetry.probe' AND origin='synthetic'/,
  );
  // First poll at nine minutes plus measured scheduler skew. The next
  // poll must preserve that observation when the attempts become due.
  assert.equal(
    (await (await env.STATE.get("health")).json()).samples[0].delay,
    544640,
  );
  assert.deepEqual(await counts(600000), [3, 1, 2, 1]);
  rows.push(late);
  assert.deepEqual(await counts(700000), [3, 1, 1, 2]);
});

test("health remains available without SQL and records only refusal counts", async () => {
  const env = {
    ...staging(),
    COLLECT: "1",
    TABLE: week(Date.now()),
    STREAM: {},
    SQL_TOKEN: undefined,
  };
  const pending = [];
  const response = await worker.fetch(
    request("reader", [{ private: "do not persist" }]),
    env,
    { waitUntil: (p) => pending.push(p) },
  );
  assert.equal(response.status, 400);
  await Promise.all(pending);
  const status = await analytics(
    new Request("https://example.org/api/analytics/health"),
    env,
    "owner",
  );
  const data = await status.json();
  assert.deepEqual(data.refusedToday, {
    invalid: 1,
    limited: 0,
    unavailable: 0,
  });
  assert.equal(data.fresh, false);
  assert.equal(data.reservedBytes, 0);
  assert.ok(!JSON.stringify(data).includes("do not persist"));
});

test("paired burn notices require complete, mature, healthy windows", () => {
  const hour = 3600000;
  const rows = Array.from({ length: 50 }, (_, i) => ({
    grade: i < 20 ? "bad" : "good",
    started: now - 1000,
  }));
  assert.equal(burnNotice(rows, 0.95, now, true, now - 6 * hour), true);
  assert.equal(burnNotice(rows, 0.95, now, true, now - hour), false);
  assert.equal(burnNotice(rows, 0.95, now, false, now - 6 * hour), false);
  assert.equal(
    burnNotice(rows, 0.95, now - 2000, true, now - 24 * hour),
    false,
  );
  assert.equal(
    burnNotice(rows.slice(1), 0.95, now, true, now - 6 * hour),
    false,
  );
});

import { normalize } from "./contracts/events.mjs";
test("cached readers retain their registered build through deployments and rollback", async (t) => {
  const older = "a".repeat(16),
    newer = "b".repeat(16);
  const history = [
    { build: older, at: now - 5000 },
    { build: newer, at: now - 3000 },
    { build: older, at: now - 1000, rollback: true },
  ];
  const env = {
    ...staging(),
    STAGE: "staging",
    PROJECTED_CENTS: "0",
    RELEASE: "ingestion",
    READER_DEPLOYMENTS: JSON.stringify(history),
  };
  const start = {
    name: "reader.start",
    phase: "start",
    schema_version: 1,
    event_id: id(),
    trace_id: id(),
    interaction_id: id(),
    span_id: id(16),
    occurred_at_ms: now - 2000,
  };
  const row = (reader_build, at) =>
    normalize({ ...start, reader_build }, "reader", env, at);
  assert.equal(row(older, now - 2000).release, older);
  assert.equal(row(newer, now - 4000).release, "unknown");
  assert.equal(row(newer, now - 500).release, newer);
  assert.equal(normalize(start, "reader", env, now).release, "unknown");
  assert.ok(!JSON.stringify(row("c".repeat(16), now)).includes("c".repeat(16)));
  assert.throws(() => row("free text", now));
  assert.throws(() => row(["a".repeat(16)], now));
  assert.throws(() =>
    normalize(
      { ...start, reader_build: older },
      "reader",
      { ...env, READER_DEPLOYMENTS: [history[1], history[0]] },
      now,
    ),
  );
  sqlFixture(t, [row(older, now - 2000)]);
  const data = await (
    await analytics(
      request("api/analytics/query", {
        window: "24h",
        journey: "reader.start",
      }),
      env,
      "analyst",
      now,
    )
  ).json();
  assert.deepEqual(
    data.deployments,
    history.map((d) => ({ ...d, rollback: d.rollback || false })),
  );
  assert.equal(data.releases[0].name, older);
});

import { traceExport } from "./contracts/events.mjs";
test("OTLP JSON separates resources, preserves span links and omits unregistered attributes", () => {
  const [start, end] = sample;
  const job = {
    ...end,
    name: "generation.attempt",
    producer: "audio",
    origin: "service",
    phase: "point",
    trace_id: id(),
    span_id: id(16),
    event_id: id(),
    linked_trace_id: start.trace_id,
    linked_span_id: start.span_id,
    outcome: "failure",
  };
  const result = JSON.parse(
    JSON.stringify(
      traceExport([start, { ...end, secret: "do not export" }, job]),
    ),
  );
  assert.equal(result.resourceSpans.length, 2);
  const [client, provider] = result.resourceSpans;
  assert.deepEqual(client.scopeSpans[0].scope, {
    name: "tpr.manual",
    version: "1",
  });
  assert.equal(client.scopeSpans[0].spans.length, 1);
  const span = client.scopeSpans[0].spans[0];
  assert.equal(span.kind, 1);
  assert.equal(span.status.code, 1);
  assert.equal(
    span.startTimeUnixNano,
    String(BigInt(start.occurred_at_ms) * 1000000n),
  );
  assert.equal(provider.resource.attributes[0].value.stringValue, "tpr.audio");
  const call = provider.scopeSpans[0].spans[0];
  assert.equal(call.status.code, 2);
  assert.equal(call.kind, 3);
  assert.deepEqual(call.links, [
    { traceId: start.trace_id, spanId: start.span_id },
  ]);
  assert.ok(!JSON.stringify(result).includes("do not export"));
});

test("the staging poll budget includes missing tables during initial rollover", async (t) => {
  const env = {
    ...staging(),
    STAGE: "staging",
    PROJECTED_CENTS: "0",
    BUCKET: "tpr-probe-staging",
    PROBES: "1",
    COLLECT: "1",
  };
  const series = {
    start: now - 30000,
    times: [],
    scans: [],
    delays: {},
    ids: [],
  };
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("missing", { status: 404 }),
  );
  for (let i = 1; i <= 12; i++) {
    const status = await poll(env, series, now);
    assert.equal(status.status, "waiting for table");
    assert.equal(status.attempts, i);
  }
  await assert.rejects(poll(env, series, now), /series closed/);
  assert.equal(fetch.mock.calls.length, 12);
  assert.equal(series.times.length, 0);
});

test("a conflicting feedback write cannot persist an unattached activity grant", async () => {
  const keys = [];
  const env = {
    REPORTS: {
      async get() {
        return null;
      },
      async put(key) {
        keys.push(key);
        return null;
      },
    },
    LIMIT: { limit: async () => ({ success: true }) },
    SUPPORT_LINKS: "1",
  };
  const data = {
    key: crypto.randomUUID(),
    id: crypto.randomUUID(),
    text: "fixture",
    action: "send",
    activity: [id()],
  };
  const result = await feedback.fetch(request("api/feedback", data), env, {});
  assert.equal(result.status, 409);
  assert.equal(keys.length, 1);
  assert.match(keys[0], /^threads\//);
});

test("maintenance fences old revisions, refuses ambiguous removal and recovers lost replies", async () => {
  const { maintain } = await import("./ingest/rotation.mjs");
  const monday = Date.UTC(2026, 11, 21);
  const day = 86400000;
  for (const start of [monday, monday + 7 * day]) {
    const name = week(start);
    const state = {
      name,
      namespace: "tpr",
      present: true,
      revision: "one",
      sealed: false,
      writers: 1,
      drained: false,
      newest: start + 7 * day - 1,
    };
    const proof = {
      name,
      revision: "two",
      catalogAbsent: true,
      historyAbsent: true,
      objectsRemaining: 10,
      completeListing: true,
      writers: 0,
    };
    let mutations = 0;
    const catalog = {
      inspect: async () => ({ ...state }),
      async seal(table, revision) {
        assert.equal(table, name);
        assert.equal(revision, state.revision);
        state.sealed = true;
      },
      async purge(table, revision) {
        if (revision !== state.revision) throw Error("revision changed");
        assert.equal(table, name);
        mutations++;
        state.purgeRecorded = true;
        state.present = false;
        throw Error("lost reply");
      },
      verifyRemoval: async () => ({ ...proof }),
    };
    const after = async (days) =>
      (await maintain(catalog, name, start + days * day)).action;
    await assert.rejects(after(6), /active/);
    assert.equal(await after(7), "recheck");
    assert.equal(await after(8), "investigate");
    state.drained = true;
    assert.equal(await after(363), "investigate");
    state.writers = 0;
    assert.equal(await after(362), "retain");
    const readonly = { inspect: catalog.inspect };
    await assert.rejects(maintain(readonly, name, start + 363 * day), /purge/);
    const stale = {
      ...catalog,
      inspect: async () => {
        const previous = { ...state };
        state.revision = "two";
        return previous;
      },
    };
    await assert.rejects(
      maintain(stale, name, start + 363 * day),
      /revision changed/,
    );
    assert.equal(mutations, 0);
    await assert.rejects(after(363), /lost reply/);
    assert.equal(await after(363), "investigate");
    proof.objectsRemaining = 0;
    for (const [key, unsafe] of Object.entries({
      present: true,
      sealed: false,
      drained: false,
      writers: 1,
    })) {
      const original = state[key];
      state[key] = unsafe;
      assert.equal(await after(363), "investigate");
      state[key] = original;
    }
    for (const key of ["historyAbsent", "completeListing", "catalogAbsent"]) {
      proof[key] = false;
      assert.equal(await after(363), "investigate");
      proof[key] = true;
    }
    assert.equal(await after(363), "verified");
    assert.equal(mutations, 1);
  }
});

test("health requires mature probes and suppresses cached notices after data loss", async (t) => {
  const env = staging();
  sqlFixture(t, sample);
  const read = async (changes = {}, delay = 0) => {
    const times = [now, now + delay];
    await env.STATE.put(
      "health",
      JSON.stringify({
        due: 1, visibleByTen: 1, skipped: 0,
        missing: 0,
        checked: now,
        visible: now - 600000,
        ...changes,
      }),
    );
    const res = await analytics(
      request("api/analytics/query", { window: "24h" }),
      env,
      "analyst",
      now, undefined, () => times.shift(),
    );
    assert.equal(res.status, 200);
    return res.json();
  };
  const save = env.STATE.put;
  env.STATE.put = async (k, v, opts) => {
    if (k.includes("/summary/")) {
      const summary = JSON.parse(v);
      summary.indicators[0].notice = true;
      summary.indicators[0].reviews = [{ family: "offline" }];
      v = JSON.stringify(summary);
    }
    return save(k, v, opts);
  };
  assert.equal((await read()).fresh, true);
  assert.equal((await read({}, 599999)).indicators[0].notice, true);
  const delayed = await read({}, 600000);
  assert.equal(delayed.fresh, false);
  assert.equal(delayed.indicators[0].notice, false);
  assert.deepEqual(delayed.indicators[0].reviews, []);
  assert.equal((await read()).indicators[0].notice, true);
  assert.equal((await read({ due: 20, visibleByTen: 19 })).fresh, true);
  for (const changes of [
    { due: 0 },
    { due: 20, visibleByTen: 18 },
    { visibleByTen: undefined },
    { visibleByTen: 2 },
    { skipped: undefined },
    { missing: 1 },
    { visible: now - 1200000 },
    { checked: now + 1 },
  ]) {
    const data = await read(changes);
    assert.equal(data.fresh, false);
    assert.equal(data.indicators[0].notice, false);
    assert.deepEqual(data.indicators[0].reviews, []);
  }
  assert.equal(fetch.mock.calls.length, 1);
});

test("28-day totals distinguish missing and quiet days, aggregate releases and never scan SQL", async (t) => {
  const env = { ...staging(), AGENTS: "1", SQL_TOKEN: undefined };
  t.mock.method(globalThis, "fetch", () => {
    throw Error("unexpected SQL");
  });
  const get = (role) =>
    analytics(
      new Request("https://admin.invalid/api/analytics/daily"),
      env,
      role,
      now,
    );
  for (const role of ["agent", "support", "operator"])
    assert.equal((await get(role)).status, 403);
  const write = (date, groups, corrected = false) =>
    env.STATE.put(
      "daily/v1/" + date,
      JSON.stringify({ date, groups, corrected, updated: now, version: 1 }),
    );
  const a = {
    name: "reader.start",
    release: "a",
    n: 3,
    good: 1,
    bad: 1,
    unknown: 1,
    excluded: 2,
  };
  await write("2026-12-21", [a, { ...a, release: "b", good: 10, n: 12 }]);
  await write("2026-12-20", [], true);
  const { days } = await (await get("analyst")).json();
  assert.equal(days.length, 28);
  assert.equal(days[0].status, "missing");
  assert.equal(days.at(-2).status, "corrected");
  assert.equal(days.at(-2).counts["reader.start"].good, 0);
  assert.equal(days.at(-1).status, "provisional");
  assert.deepEqual(days.at(-1).counts["reader.start"], {
    good: 11,
    bad: 2,
    unknown: 2,
    excluded: 4,
  });
  await write("2026-12-21", [a, a]);
  await assert.rejects(get("owner"), /daily counts/);
  assert.equal(fetch.mock.calls.length, 0);
});

test("paired Basin rehearsal measures submission latency independently of receipt week", async (t) => {
  const first = [],
    second = [];
  const env = {
    ...staging(),
    STAGE: "staging",
    PROJECTED_CENTS: "0",
    BUCKET: "tpr-synthetic-staging",
    COLLECT: "1",
    PROBES: "1",
    TABLE: week(now - 7 * day),
    NEXT_TABLE: week(now),
    STREAM: { send: async (rows) => first.push(rows) },
    NEXT_STREAM: { send: async (rows) => second.push(rows) },
  };
  await assert.rejects(
    seedPair({ ...env, NEXT_STREAM: env.STREAM }, () => now),
  );
  for (const cost of [undefined, "invalid", "450"]) {
    await assert.rejects(
      seedPair({ ...env, PROJECTED_CENTS: cost }, () => now),
      /PROJECTED_CENTS/,
    );
  }
  assert.equal(first.length + second.length, 0);
  const ticks = [now, now + 10, now + 100];
  const series = await seedPair(env, () => ticks.shift());
  assert.deepEqual(
    [first.length, second.length, first[0].length, second[0].length],
    [1, 1, 5, 5],
  );
  sqlFixture(t, [...first[0], ...second[0]]);
  const res = await poll(env, series, now + 125000);
  assert.equal(res.visible, 10);
  assert.equal(res.visibilityMs.p95, 124990 + Math.ceil(res.sqlMs.p95));
  assert.equal(res.visibilityMs.p50, 124900 + Math.ceil(res.sqlMs.p50));
  assert.match(fetch.mock.calls[0].arguments[1].body, /UNION ALL/);
  delete second[0][0].rank_bucket;
  await assert.rejects(poll(env, series, now + 126000), /rank_bucket/);
  second[0][0].rank_bucket =
    series.expectedRows[second[0][0].event_id].rank_bucket;
  first[0][1].search_scope = "collection";
  await assert.rejects(poll(env, series, now + 127000), /search_scope/);
});

test("cached and overall deadlines independently grade abandonment, success and resume", () => {
  const rows = [];
  const add = (outcome, duration_ms, entry_point = "play") => {
    const [start, finish] = sample.slice(rows.length, rows.length + 2);
    rows.push(
      { ...start, entry_point },
      {
        ...finish,
        entry_point: "selection",
        outcome,
        duration_ms,
        cache_layer: "hit",
      },
    );
  };
  add("cancel", 1999);
  add("cancel", 2000);
  add("cancel", 3000);
  add("cancel", 15000);
  add("success", 2000);
  add("success", 15000);
  add("success", 18000, "resume");
  const { indicators } = summarize(rows, now, 0, now);
  const counts = (name) => {
    const { good, bad, excluded, cancelled } = indicators.find(
      (x) => x.name === name,
    );
    return [good, bad, excluded, cancelled];
  };
  assert.deepEqual(counts("narration.start"), [2, 1, 4, 4]);
  assert.deepEqual(counts("narration.cached"), [1, 4, 2, 4]);
  const old = { ...rows[1], received_at_ms: now };
  assert.equal(reconcile([old], now, 0, now).orphans, 0);
  assert.equal(reconcile([old], now, 0, now + 1, "other").orphans, 0);
});

test("budget burn at the exact 6x threshold and time weighted listening", () => {
  const group = Array.from({ length: 50 }, (_, i) => ({
    started: now - 5000,
    grade: i < 15 ? "bad" : "good",
  }));
  assert.equal(score(group).burn, 6);
  assert.equal(burnNotice(group, 0.95, now, true, now - 6 * 3600000), true);
  group[14].grade = "good";
  assert.equal(burnNotice(group, 0.95, now, true, now - 6 * 3600000), false);
  const windows = [
    [1000, 1000],
    [9000, 0],
  ].map(([intended_ms, stalled_ms], i) => ({
    ...sample[2 * i],
    phase: "point",
    name: "narration.window",
    intended_ms,
    stalled_ms,
    interruption_count: i === 0 ? 1 : 0,
  }));
  windows.push({
    ...sample[4],
    phase: "point",
    name: "narration.hidden",
    duration_ms: 30000,
  });
  const report = summarize(windows, now, 0, now);
  assert.equal(report.continuity, 0.9);
  assert.deepEqual(report.listening, {
    windows: 2,
    interruptions: 1,
    hidden: 30000,
    intended: 10000,
    stalled: 1000,
  });
  assert.equal(summarize([], now, 0, now).continuity, null);
});

test("search attribution uses explicit session and span links across the report cutoff", () => {
  const rows = [];
  const cutoff = now - 3600000;
  function search(mode, bucket, when = cutoff - 2000) {
    const start = {
      ...sample[0],
      name: "search.execute",
      search_mode: mode,
      search_scope: "library",
      trace_id: id(),
      interaction_id: id(),
      span_id: id(16),
      event_id: id(),
      session_id: id(),
      received_at_ms: when,
    };
    rows.push(start, {
      ...start,
      event_id: id(),
      phase: "finish",
      received_at_ms: when + 100,
      outcome: "success",
      duration_ms: 100,
      result_bucket: bucket,
    });
    return {
      ...start,
      phase: "point",
      name: "search.open_result",
      received_at_ms: when + 120000,
      duration_ms: 120000,
      event_id: id(),
      rank_bucket: "first",
      parent_span_id: start.span_id,
      span_id: id(16),
    };
  }
  const click = search("advanced", "few");
  rows.push(click, click);
  rows.push({ ...search("advanced", "none"), name: "search.resubmit" });
  rows.push({ ...search("simple", "many"), session_id: id() });
  rows.push({ ...search("simple", "many"), duration_ms: 120001 });
  rows.push({ ...search("simple", "one"), parent_span_id: id(16) });
  rows.push({ ...search("direct", "one"), release: "new" });
  search("simple", "few", now - 1000);
  const { searches } = summarize(
    rows,
    now,
    cutoff - 5000,
    cutoff,
    false,
    sample[0].release,
  );
  assert.deepEqual(searches.groups, [
    {
      mode: "advanced",
      submitted: 2,
      known: 2,
      empty: 1,
      resubmitted: 1,
      opened: 1,
      first: 1,
    },
    {
      mode: "direct",
      submitted: 1,
      known: 1,
      empty: 0,
      resubmitted: 0,
      opened: 1,
      first: 1,
    },
    {
      mode: "simple",
      submitted: 3,
      known: 3,
      empty: 0,
      resubmitted: 0,
      opened: 0,
      first: 0,
    },
  ]);
  assert.equal(summarize(rows, now, cutoff, now).searches.pending, 1);
  assert.equal(summarize(rows, now, cutoff, now).searches.groups.length, 0);
  assert.ok(!JSON.stringify(searches).includes(click.trace_id));
});

test("a search token cannot bridge revoked consent, expired windows or a second choice", async () => {
  const listeners = {},
    events = [];
  let clock = 0;
  const context = {
    window: {},
    document: { head: { hasAttribute: () => true } },
    crypto,
    navigator: { userAgent: "Safari" },
    performance: { now: () => clock },
    localStorage: { getItem: () => "yes", setItem() {} },
    AbortController,
    setTimeout: () => 0,
    clearTimeout: () => {},
    addEventListener: (n, fn) => (listeners[n] = fn),
    fetch: async (_, init) => {
      events.push(...JSON.parse(init.body));
      return { status: 202 };
    },
  };
  vm.runInNewContext(
    readFileSync(new URL("./reader.js", import.meta.url), "utf8"),
    context,
  );
  const run = context.window.tprObserve;
  const start = () =>
    run(
      "begin",
      "search.execute",
      '{"search_mode":"simple","search_scope":"library"}',
    );
  const previous = start();
  run("consent", "0");
  run("consent", "1");
  run("openResult", previous);
  const expired = start();
  clock += 120001;
  run("openResult", expired);
  const valid = start();
  run("end", valid, '{"outcome":"success","result_bucket":"one"}');
  clock += 120000;
  run("openResult", valid, '{"rank_bucket":"first","query":"private"}');
  run("resubmit", valid);
  listeners.pagehide();
  const clicks = events.filter((e) => e.name === "search.open_result");
  assert.equal(clicks.length, 1);
  assert.equal(clicks[0].trace_id, valid);
  assert.equal(clicks[0].duration_ms, 120000);
  assert.equal(
    events.some((e) => e.name === "search.resubmit"),
    false,
  );
  assert.ok(events.every((e) => validate(e, "reader")));
  assert.ok(!JSON.stringify(events).includes("private"));
});

test("review groups count independent settled attempts and require evidence for novelty", () => {
  const day = 86400000;
  const miss = {
    grade: "bad",
    error_code: "decode",
    release: "a",
    started: now - 1500,
  };
  const prior = { ...miss, started: now - day - 100 };
  const review = (rows) => reviewSignals(rows, now - 2 * day, now, true);
  assert.deepEqual(review([miss]), []);
  assert.deepEqual(review([prior, miss]), []);
  assert.deepEqual(review([{ ...prior, grade: "good" }, miss]), [
    { release: "a", family: "decode", count: 1, newFamily: true },
  ]);
  const rows = [...fixtures(1, now)].slice(0, 22);
  const signals = (events, fresh = true) =>
    summarize(events, now, now - day, now, fresh).indicators.find(
      (r) => r.name === "narration.start",
    ).reviews;
  assert.deepEqual(signals([...rows.slice(0, 20), ...rows.slice(0, 2)]), []);
  assert.deepEqual(signals(rows, false), []);
  assert.deepEqual(signals(rows), [
    {
      release: "fixture-a",
      family: "late or wrong voice",
      count: 3,
      newFamily: false,
    },
  ]);
});

test("library opens include bounded steps without carrying them across consent or inactivity", async () => {
  const rows = [],
    handlers = {};
  let clock = 0;
  const context = {
    window: {},
    document: { head: { hasAttribute: () => true } },
    crypto,
    performance: { now: () => clock },
    navigator: { userAgent: "Android Chrome" },
    setTimeout,
    clearTimeout,
    AbortController,
    addEventListener: (k, cb) => (handlers[k] = cb),
    localStorage: { getItem: () => "yes", setItem() {} },
    fetch: async (_, init) => {
      rows.push(...JSON.parse(init.body));
      return { status: 202 };
    },
  };
  vm.runInNewContext(
    readFileSync(new URL("./reader.js", import.meta.url), "utf8"),
    context,
  );
  const run = context.window.tprObserve;
  const action = (a) =>
    run("point", "library.navigate", JSON.stringify({ library_action: a }));
  const open = (outcome) => {
    const token = run("begin", "document.open", '{"entry_point":"library"}');
    run("end", token, JSON.stringify({ outcome }));
  };
  try {
    action("enter");
    run("consent", "0");
    run("consent", "1");
    action("enter");
    action("back");
    open("success");
    action("enter");
    clock += 120001;
    open("failure");
    handlers.pagehide();
    assert.ok(rows.length > 0 && rows.every((r) => validate(r, "reader")));
    const opens = rows.filter((r) => r.phase === "start");
    assert.deepEqual(
      opens.map((r) => [r.library_steps, r.library_backtracks]),
      [
        [3, 1],
        [1, 0],
      ],
    );
    assert.equal(
      validate({ ...opens[0], library_backtracks: 3 }, "reader"),
      false,
    );
    const report = summarize(
      rows.map((r) => ({
        ...r,
        producer: "reader",
        origin: "reader",
        received_at_ms: now - 3000,
      })),
      now,
      0,
      now,
    );
    assert.deepEqual(report.library, [
      {
        platform: "android",
        attempts: 2,
        opened: 1,
        unknown: 0,
        steps: 4,
        backtracks: 1,
      },
    ]);
  } finally {
    run("consent", "0");
  }
});

test("synthetic overview keeps budgets, usage and geography consistent without a live read", async (t) => {
  const { sampleDashboard } = await import("./fixtures/dashboard.mjs");
  t.mock.method(globalThis, "fetch", () => {
    throw Error("unexpected live request");
  });
  const report = await (
    await sampleDashboard(
      request("api/analytics/query", { window: "24h" }),
      now,
    )
  ).json();
  assert.equal(report.environment, "synthetic");
  assert.deepEqual(report.generation, {
    jobs: 10, reported: 9, repeated: 0, retried: 2, unresolved: 1, unlinked: 0,
  });
  assert.equal(report.activity["audio.deliver"], 500);
  assert.equal(report.activity["generation.attempt"], 12);
  const trace = await (await sampleDashboard(
    request("api/analytics/trace", { window: "24h", trace: "1".padStart(32, "0") }), now,
  )).json();
  assert.deepEqual(trace.rows.filter(r => r.name === "generation.settled").map(r => r.charge_state),
    ["rejected", "reported"]);
  assert.equal(trace.rows.filter(r => r.name === "audio.deliver").length, 1);
  assert.ok(trace.rows.every(r => !r.session_id && !r.job_ref));
  assert.deepEqual(report.usage, {
    sessions: 128,
    opens: 175,
    searches: 63,
    requested: 500,
  });
  assert.equal(
    report.geography.countries.reduce((n, g) => n + g.active, 0),
    128,
  );
  for (const i of report.indicators) {
    const points = report.burndown[i.name];
    assert.equal(points.length, 28);
    assert.ok(Math.abs(points.at(-1).remaining - (1 - i.burn)) < 1e-8);
    assert.ok(Math.abs(points.at(-1).lower - (1 - i.upper)) < 1e-8);
  }
  assert.equal(fetch.mock.calls.length, 0);
});

test("cached report never carries a disabled or filtered geography cohort", async (t) => {
  const env = { ...staging(), GEOGRAPHY: "1" };
  sqlFixture(t, sample);
  await env.STATE.put("growth/v1/day/2026-12-22-map", JSON.stringify(Object.fromEntries(
    Array.from({length:9},(_,i)=>[String(i).padStart(32,"0")+"/1",[i<5?"IN":"LK",now-3600000]])
  )));
  const read = async (spec = {}) =>
    (
      await analytics(
        request("api/analytics/query", { window: "24h", ...spec }),
        env,
        "analyst",
        now,
      )
    ).json();
  const visible = await read();
  assert.deepEqual(visible.geography, {
    active: 9, countries: [{ code: "IN", active: 5 }, { code: "LK", active: 4 }],
    suppressed: 0,
  });
  assert.equal((await read({ group_by: ["os_family"] })).geography, undefined);
  assert.equal(
    (
      await read({
        filters: [{ field: "entry_point", op: "eq", value: "selection" }],
      })
    ).geography,
    undefined,
  );
  const calls = fetch.mock.calls.length;
  env.GEOGRAPHY = "0";
  assert.equal((await read()).geography, undefined);
  assert.equal(fetch.mock.calls.length, calls);
});

test("field metadata matches every persisted column and stays out of agent and support responses", async () => {
  const { columns } = await import("./contracts/events.mjs");
  const schema = async (role) =>
    (
      await analytics(
        new Request("https://admin.invalid/api/analytics/schema"),
        { ...staging(), AGENTS: "1" },
        role,
        now,
      )
    ).json();
  const { fields } = await schema("analyst");
  assert.deepEqual(Object.keys(fields).sort(), Object.keys(columns).sort());
  for (const [name, type] of Object.entries(columns)) {
    assert.equal(fields[name].type, type);
    for (const key of [
      "decision",
      "owner",
      "privacy",
      "queryDays",
      "source",
      "access",
      "example",
    ])
      assert.ok(fields[name][key], name + " " + key);
  }
  for (const role of ["agent", "support"])
    assert.equal((await schema(role)).fields, undefined);
});

test("daily continuity weights foreground milliseconds across releases and preserves gaps", async (t) => {
  const env = staging();
  const rows = [...fixtures(1, now - day)];
  const short = {
    ...rows[0],
    phase: "point",
    name: "narration.window",
    intended_ms: 1000,
    stalled_ms: 500,
  };
  const long = {
    ...rows[2],
    phase: "point",
    release: "second",
    name: "narration.window",
    intended_ms: 9000,
    stalled_ms: 0,
  };
  const hidden = {
    ...rows[4],
    phase: "point",
    name: "narration.hidden",
    duration_ms: 30000,
  };
  sqlFixture(t, [short, short, long, hidden]);
  await refreshDaily(env, now);
  const { trend } = await import("./queries/trend.mjs");
  const read = async () => (await trend(env.STATE, now)).days;
  const dates = await read();
  assert.deepEqual(dates.at(-1).listening, {
    intended: 10000,
    stalled: 500,
    hidden: 30000,
    windows: 2,
  });
  assert.equal(dates.at(-1).budget?.continuity, undefined);
  const save = (date, playback) =>
    env.STATE.put(
      "daily/v1/" + date,
      JSON.stringify({ date, version: 1, groups: [], playback, corrected: true, updated: now }),
    );
  for (const { date } of dates.slice(0, -2)) await save(date, []);
  const previous = dates.at(-2).date;
  const row = {
    release: "a",
    intended: 10000,
    stalled: 0,
    hidden: 0,
    windows: 1,
  };
  await save(previous, [row]);
  const totals = await read();
  assert.equal(totals.at(-2).budget.continuity.remaining, 1);
  assert.equal(totals.at(-1).budget.continuity.allowed, 200);
  assert.equal(totals.at(-1).budget.continuity.remaining, -1.5);
  await save(previous, undefined);
  assert.equal((await read()).at(-1).budget?.continuity, undefined);
  await save(previous, [row, row]);
  await assert.rejects(read(), /daily playback/);
  await save(previous, [{ ...row, stalled: 10001 }]);
  await assert.rejects(read(), /daily playback/);
});

test("agent reserves a sub-budget before each SQL page and hides small complementary groups", async (t) => {
  const env = { ...staging(), AGENTS: "1" };
  const rows = [...fixtures(1, now - day)].slice(0, 20);
  for (const row of rows) {
    if (row.phase === "finish") row.cache_layer = "hit";
  }
  rows[1].cache_layer = "miss";
  sqlFixture(t, rows);
  const read = () =>
    analytics(
      request("api/analytics/query", { window: "24h" }),
      env,
      "agent",
      now,
    );
  const result = await (await read()).json();
  assert.deepEqual(
    result.indicators.map((i) => i.name),
    ["narration.start"],
  );
  assert.equal(result.indicators[0].n, 10);
  const prefix = "sql/" + new Date().toISOString().slice(0, 7) + "/";
  const reserved = async (key) =>
    Number(await (await env.STATE.get(prefix + key)).text());
  assert.equal(await reserved("agents"), 10000000);
  assert.equal(await reserved("explore"), 10000000);
  assert.equal((await (await read()).json()).queryId, result.queryId);
  assert.equal(fetch.mock.calls.length, 1);
  await env.STATE.put(prefix + "agents", "10000000000");
  await assert.rejects(query(env, now - day, now, "agent"), /agent budget/);
  assert.equal(fetch.mock.calls.length, 1);
  assert.equal(await reserved("explore"), 10000000);
  await query(env, now - day, now);
  assert.equal(fetch.mock.calls.length, 2);
});

test("ingestion reserves completion capacity and records partial batches", async () => {
  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  const sent = [],
    pending = [];
  const env = {
    ...staging(),
    TABLE: week(now),
    COLLECT: "1",
    STREAM: { send: async (rows) => sent.push(...rows) },
  };
  const start = {
    schema_version: 1,
    name: "reader.start",
    phase: "start",
    trace_id: id(),
    span_id: id(16),
    event_id: id(),
    interaction_id: id(),
    occurred_at_ms: now,
  };
  const finish = {
    ...start,
    phase: "finish",
    event_id: id(),
    duration_ms: 200,
    outcome: "success",
  };
  const send = (rows) =>
    worker.fetch(request("reader", rows), env, {
      waitUntil: (p) => pending.push(p),
    });
  await env.STATE.put("ingest/" + day + "/reader", "48000000");
  assert.equal((await send([start])).status, 429);
  const partial = await send([start, finish]);
  assert.equal(partial.status, 202);
  assert.equal(partial.headers.get("X-TPR-Partial"), "1");
  assert.deepEqual(
    sent.map((r) => r.phase),
    ["finish"],
  );
  await Promise.all(pending);
  const status = await (
    await analytics(
      new Request("https://example.org/api/analytics/health"),
      env,
      "owner",
    )
  ).json();
  assert.equal(status.partialToday, 1);
  assert.equal(status.refusedToday.limited, 1);
  env.PROJECTED_CENTS = "450";
  assert.equal((await send([finish])).status, 503);
  assert.equal(sent.length, 1);
});

test("operator spend levels shorten defaults and keep status available through shutdown", async () => {
  const env = { ...staging(), STAGE: "staging", AGENTS: "1", PROBES: "1" };
  const get = async (path) =>
    (
      await analytics(
        new Request("https://example.org/api/analytics/" + path),
        env,
        "owner",
        now,
      )
    ).json();
  const read = (window) =>
    analytics(
      request("api/analytics/query", { window }),
      env,
      "owner",
      now,
      () => {
        throw Error("unexpected SQL");
      },
    );
  for (const [estimate, level] of [
    [undefined, "invalid"],
    ["oops", "invalid"],
    ["-1", "invalid"],
    ["250", "review"],
    ["350", "limited"],
    ["400", "partial"],
    ["450", "paused"],
  ]) {
    env.PROJECTED_CENTS = estimate;
    const health = await get("health");
    assert.equal(health.budgetState, level);
    assert.equal(
      health.probesEnabled,
      ["review", "limited", "partial"].includes(level),
    );
    assert.equal(health.agentsEnabled, level === "review");
    assert.equal(
      (await get("schema")).defaultWindow,
      level === "review" ? "28d" : "1h",
    );
    if (level !== "review") assert.equal((await read("7d")).status, 429);
    if (!["review", "limited"].includes(level))
      assert.equal((await read("1h")).status, 429);
  }
});

test("release comparison uses deployment times, preserves denominators and separates rollback", async (t) => {
  const a = "a".repeat(16),
    b = "b".repeat(16);
  const change = now - 7200000;
  const env = {
    ...staging(),
    READER_DEPLOYMENTS: [
      { build: a, at: change - 2000 },
      { build: b, at: change },
      { build: a, at: change + 1000, rollback: true },
    ],
  };
  const rows = sample.slice(0, 34).map((r, i) => {
    const j = Math.floor(i / 2);
    const release = j < 5 || j >= 10 ? a : b;
    const at =
      change +
      (j < 5
        ? -900 + j
        : j < 10
          ? j - 5
          : j < 15
            ? 1000 + j
            : j === 15
              ? 200
              : -1500);
    return {
      ...r,
      release,
      occurred_at_ms: at,
      received_at_ms: at,
      duration_ms: i % 2 ? (j < 5 ? 18000 : 1000) : undefined,
    };
  });
  sqlFixture(t, rows);
  const run = async (s) =>
    (
      await analytics(
        request("api/analytics/query", { window: "24h", ...s }),
        env,
        "owner",
        now,
      )
    ).json();
  const report = await run({
    release: b,
    filters: [{ field: "outcome", op: "eq", value: "success" }],
  });
  assert.equal(report.releaseComparisons.length, 1);
  const [pair] = report.releaseComparisons;
  assert.equal(pair.before.n, 5);
  assert.equal(pair.before.bad, 5);
  assert.equal(pair.after.n, 5);
  assert.equal(pair.change, 1);
  assert.equal(pair.before.from, change - 1000);
  assert.equal(pair.after.to, change + 1000);
  assert.equal(fetch.mock.calls.length, 1);
  const [rollback] = (await run({})).releaseComparisons;
  assert.equal(rollback.rollback, true);
  assert.equal(rollback.change, 0);
  rows[0].measurement_version = 2;
  const incompatible = (await run({ release: b })).releaseComparisons[0];
  assert.equal(incompatible.incompatible, true);
  assert.equal(incompatible.change, null);
  rows[0].measurement_version = 1;
  rows[0].entry_point = "resume";
  const sparse = (await run({ release: b })).releaseComparisons[0];
  assert.equal(sparse.sparse, true);
  assert.equal(sparse.change, null);
  const key = "refused/" + new Date(now).toISOString().slice(0, 10) + "/503";
  await env.STATE.put(key, "1");
  const affected = await run({ release: b });
  assert.deepEqual(affected.releaseComparisons, []);
  assert.equal(affected.comparison, null);
  assert.ok(affected.eligible > 0);
  await env.STATE.put(key, "0");
  assert.equal((await run({release:b})).releaseComparisons.length,1);
  env.PROJECTED_CENTS = 350;
  assert.deepEqual((await run({})).releaseComparisons, []);
});

test("delivery reconciles accepted rows, duplicates and late arrival without persisting identifiers", async (t) => {
  const { receipt } = await import("./ingest/receipts.mjs");
  const env = { ...staging(), RECEIPTS: "1" };
  const at = now - day;
  const rows = [...fixtures(1, at)].slice(0, 2);
  const late = rows.pop();
  rows.push({ ...rows[0] });
  sqlFixture(t, rows);
  await Promise.all([
    receipt(env.STATE, "reader", at, 2, 2, 2),
    receipt(env.STATE, "reader", at, 1, 1, 1),
  ]);
  await env.STATE.put(
    "health",
    JSON.stringify({ visible: now - 60000, checked: now, due: 1, visibleByTen: 1, skipped: 0, missing: 0 }),
  );
  const status = async () =>
    (
      await analytics(
        new Request("https://example.org/api/analytics/health"),
        env,
        "owner",
        now,
      )
    ).json();
  assert.equal((await status()).receipts.overdue, true);
  await refreshDaily(env, now);
  const initial = await status();
  assert.equal(initial.fresh, false);
  const { trend } = await import("./queries/trend.mjs");
  assert.equal((await trend(env.STATE, now)).days.at(-1).status, "incomplete");
  assert.equal(initial.receipts.previous[0].status, "mismatch");
  rows.push(late);
  await refreshDaily(env, now);
  const corrected = await status();
  assert.equal(corrected.fresh, true);
  assert.deepEqual(corrected.receipts.previous[0], {
    producer: "reader",
    submitted: 3,
    sent: 3,
    accepted: 3,
    visible: 3,
    unique: 2,
    status: "matched",
  });
  assert.equal(corrected.receipts.previous[1].status, "quiet");
  assert.equal(corrected.receipts.delivery.releases[0].duplicates, 1);
  assert.equal(corrected.receipts.delivery.releases[0].paired, 1);
  assert.equal(corrected.receipts.delivery.releases[0].missingFinish, 0);
  assert.ok(!JSON.stringify(corrected.receipts).includes(late.trace_id));
  // The destination can fail before the ingest handler records a batch.
  const priorDate = new Date(at).toISOString().slice(0, 10);
  await env.STATE.put("refused/" + priorDate + "/503", "1");
  await refreshDaily(env, now);
  const unavailable = await status();
  assert.equal(unavailable.fresh, false);
  assert.equal(unavailable.receipts.previousLoss, true);
  assert.equal(unavailable.receipts.delivery.requests.unavailable, 1);
  assert.equal((await trend(env.STATE, now)).days.at(-1).status, "incomplete");
  await env.STATE.put(
    "daily/v1/" + priorDate,
    JSON.stringify({
      date: priorDate,
      version: 1,
      receipts: corrected.receipts.previous,
    }),
  );
  assert.equal((await status()).fresh, true);
  await receipt(env.STATE, "audio", now, 3, 2, 0);
  assert.equal((await status()).fresh, false);
});

test("clip batch keeps delivery and receipt alive when the caller disconnects during send", async () => {
  const at = Date.now();
  const date = new Date(at).toISOString().slice(0, 10);
  const table = week(at);
  const started = Promise.withResolvers();
  const response = Promise.withResolvers();
  const pending = [];
  const sent = [];
  const env = {
    ...staging(), TABLE: table, COLLECT: "1", RECEIPTS: "1", DELIVERY_JOURNAL: "1",
    STREAM: { send: async (rows) => {
      sent.push(...rows);
      started.resolve();
      await response.promise;
    }},
  };
  const trace_id = id();
  const session_id = id();
  const rows = ["landing", "eligible", "started"].map(name => ({
    schema_version: 1, name: "clip." + name, phase: "point",
    occurred_at_ms: at, session_id, trace_id, event_id: id(), interaction_id: id(),
    span_id: id(16), visibility: "visible",
    ...(name === "started" ? { entry_point: "direct" } : {}),
  }));
  const req = request("reader", rows);
  const result = worker.fetch(req, env, {waitUntil: task => pending.push(task)});
  await Promise.race([started.promise, result.then(r => assert.fail("early status " + r.status))]);
  // Keep only tasks registered before a response, as if the caller went away.
  const live = pending.slice();
  response.resolve();
  await Promise.all(live);
  assert.equal(live.length, 1);
  const read = async key => (await env.STATE.get(key)).json();
  const journal = await read("daily/v1/delivery/" + table + "/reader");
  assert.equal(journal.days[date].accepted, 3);
  assert.equal((await read("ingest/receipts/" + date + "/reader")).accepted, 3);
  assert.equal(sent.length, 3);
  assert.equal(sent[2].entry_point, "direct");
  assert.equal((await result).status, 202);
});

test("receipt accounting records sink failures and stays independent of delivery", async () => {
  const at = Date.now(),
    date = new Date(at).toISOString().slice(0, 10);
  const env = {
    ...staging(),
    TABLE: week(at),
    COLLECT: "1",
    RECEIPTS: "1",
    STREAM: {
      send: async () => {
        throw Error("offline");
      },
    },
  };
  const row = {
    schema_version: 1,
    name: "reader.start",
    phase: "start",
    trace_id: id(),
    span_id: id(16),
    event_id: id(),
    interaction_id: id(),
    occurred_at_ms: at,
  };
  const send = () => worker.fetch(request("reader", [row]), env);
  assert.equal((await send()).status, 503);
  env.STREAM.send = async () => {};
  assert.equal((await send()).status, 202);
  const key = "ingest/receipts/" + date + "/reader";
  const counts = await (await env.STATE.get(key)).json();
  assert.equal(counts.accepted, 1);
  assert.equal(counts.sent, 2);
  assert.equal(counts.submitted, 2);
  assert.deepEqual(Object.values(counts.builds), [{submitted:2,sent:2,accepted:1}]);
  assert.equal(counts.last % 60000, 0);
  assert.ok(!JSON.stringify(counts).includes(row.event_id));
  const get = env.STATE.get;
  env.STATE.get = (k) => {
    if (k === key) throw Error("ledger offline");
    return get(k);
  };
  assert.equal((await send()).status, 202);
});

test("foreground continuity counts a freeze once across ticks, windows and media pauses", () => {
  const rows = [],
    listeners = {};
  let clock = 0;
  const context = {
    window: {},
    crypto,
    document: { hidden: false },
    performance: { now: () => clock },
    navigator: { userAgent: "Safari" },
    addEventListener: (key, fn) => (listeners[key] = fn),
    localStorage: { getItem: () => "yes" },
    setTimeout: () => 1,
    clearTimeout() {},
    AbortController,
    fetch: async (_, init) => {
      rows.push(...JSON.parse(init.body));
      return { status: 202 };
    },
  };
  vm.runInNewContext(
    readFileSync(new URL("./reader.js", import.meta.url), "utf8"),
    context,
  );
  const run = context.window.tprObserve;
  run("activate", "");
  run("ready", "success");
  const token = run("begin", "narration.start");
  function tick(ms, position, clip = 1, rate = 1) {
    clock += ms;
    run("progress", token, JSON.stringify({ position, clip, rate }));
  }
  tick(0, 0);
  run("end", token, '{"outcome":"success"}');
  tick(59500, 59500);
  for (let i = 0; i < 10; i++) tick(250, 59500);
  run("media", "interrupted");
  tick(15000, 59500);
  run("media", "playing");
  tick(0, 59500);
  tick(400, 59500); // short jitter followed by recovery
  tick(400, 60300);
  tick(1200, 400, 2, 2); // one second between sentences
  tick(500, 1400, 2, 2);
  tick(60001, 1400, 2, 2); // unobserved gap
  tick(300, 1400, 2, 2);
  tick(100, 0, 2, 2); // seek resets the pending deficit
  tick(300, 0, 2, 2);
  run("stop", token);
  listeners.pagehide();
  const windows = rows.filter((row) => row.name === "narration.window");
  assert.deepEqual(
    windows.map((w) => [
      w.window_end,
      w.intended_ms,
      w.stalled_ms,
      w.interruption_count,
    ]),
    [
      ["interval", 60000, 500, 1],
      ["interrupted", 2000, 2000, 0],
      ["gap", 2500, 1000, 1],
      ["seek", 300, 0, 0],
      ["stop", 300, 0, 0],
    ],
  );
  for (const row of windows) {
    assert.equal(validate(row, "reader", Date.now()), true);
    assert.ok(row.advanced_ms + row.stalled_ms <= row.intended_ms);
    assert.equal(row.position, undefined);
    assert.equal(row.clip, undefined);
  }
});

test("daily coverage starts at the first full verification day without dropping earlier activity", async () => {
  const midnight = Math.floor(now / day) * day;
  const start = midnight - day - 3600000;
  const env = { ...staging(), RECEIPTS: "1", COLLECT_FROM: String(start), GROWTH_START: String(midnight) };
  const report = async () => (await analytics(
    request("api/analytics/query", { window: "28d" }), env, "analyst", now,
    async () => ({ rows: [], bytes: 42 }),
  )).json();
  await env.STATE.put("health", JSON.stringify({
    visible: now - 60000, checked: now, due: 1, visibleByTen: 1, skipped: 0, missing: 0,
  }));
  const first = await report();
  assert.equal(first.awaitingFirstCheck, true);
  assert.equal(first.monitoringOnly, true);
  const probes = { visible: now-60000, checked: now, due: 234, visibleByTen: 230, skipped: 0, missing: 1 };
  await env.STATE.put("health", JSON.stringify({...probes, oldestOutstanding: now-7200000}));
  const recovered = await report();
  assert.equal(recovered.monitoringOnly, true);
  assert.equal(recovered.fresh, false);
  await env.STATE.put("health", JSON.stringify({...probes, oldestOutstanding: now-900000}));
  assert.equal((await report()).monitoringOnly, undefined);
  assert.equal(first.from, start);
  assert.deepEqual(first.incompleteDates, []);
  assert.equal(first.fresh, false);
  assert.equal(first.receipts.firstReport, midnight + day + 5400000);
  env.GROWTH_START = String(midnight - day);
  assert.deepEqual((await report()).incompleteDates, [new Date(midnight - day).toISOString().slice(0, 10)]);
});

test("historical coverage tracks closed days even when a healthy report is cached", async () => {
  const env = { ...staging(), RECEIPTS: "1" };
  const midnight = Math.floor(now / day) * day;
  const producers = ["reader", "audio", "feedback"];
  const quiet = producers.map((producer) => ({ producer, status: "quiet" }));
  const date = (n) => new Date(midnight - n * day).toISOString().slice(0, 10);
  const save = (n, receipts, corrected = true) =>
    env.STATE.put(
      "daily/v1/" + date(n),
      JSON.stringify({ version: 1, date: date(n), groups: [], receipts, corrected, updated: now }),
    );
  await env.STATE.put(
    "health",
    JSON.stringify({
      visible: now - 60000,
      checked: now,
      due: 1, visibleByTen: 1, skipped: 0,
      missing: 0,
    }),
  );
  for (let n = 1; n <= 28; n++) await save(n, quiet);
  let reads = 0;
  async function report(until = midnight) {
    return (
      await analytics(
        request("api/analytics/query", { window: "7d", until }),
        env,
        "analyst",
        now,
        async () => {
          reads++;
          return { rows: [], bytes: 42 };
        },
      )
    ).json();
  }
  assert.equal((await report()).fresh, true);
  await save(6, quiet.slice(0, 2));
  await save(7, undefined);
  await save(8, [
    { producer: "reader", status: "mismatch" },
    ...quiet.slice(1),
  ]);
  const cached = await report();
  assert.equal(reads, 1);
  assert.equal(cached.fresh, false);
  assert.equal(cached.comparison, null);
  assert.deepEqual(cached.releaseComparisons, []);
  assert.deepEqual(cached.incompleteDates, [date(7), date(6)]);
  assert.deepEqual((await report(midnight - day)).incompleteDates, [
    date(8),
    date(7),
    date(6),
  ]);
  const daily = await (
    await analytics(
      new Request("https://example.org/api/analytics/daily"),
      env,
      "analyst",
      now,
    )
  ).json();
  assert.deepEqual(
    daily.days.filter((d) => d.status === "incomplete").map((d) => d.date),
    [date(8), date(7), date(6)],
  );
  await save(6, quiet);
  await save(7, quiet);
  assert.equal((await report()).fresh, true);
  await save(8, quiet);
  const beforeRecovery = reads;
  assert.equal((await report(midnight - day)).fresh, true);
  assert.equal((await report(midnight - day)).fresh, true);
  assert.equal(reads, beforeRecovery + 1);
  await save(4, quiet, false);
  const overdue = await report();
  assert.equal(overdue.fresh, false);
  assert.deepEqual(overdue.incompleteDates, [date(4)]);
  const { trend } = await import("./queries/trend.mjs");
  const series = await trend(env.STATE, now, true);
  assert.equal(series.days.at(-4).status, "incomplete");
  assert(series.days.every(d => !d.budget));
});

test("SQL scan overruns increase future reservations and settle both agent pools before splitting", async (t) => {
  const env = staging();
  const prefix = "sql/" + new Date().toISOString().slice(0, 7) + "/";
  const used = async (key) =>
    Number(await (await env.STATE.get(prefix + key)).text());
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json({
      success: true,
      result: {
        rows:
          calls === 1 ? Array(5001).fill({ received_at_ms: now - 500 }) : [],
        metrics: { bytes_scanned: calls === 1 ? 25000000 : 200 },
      },
    });
  });
  for (const bound of [undefined, "", 0, -5, 1.5, "unknown"]) {
    await assert.rejects(
      query({ ...env, MAX_TABLE_BYTES: bound }, now - 1000, now),
      /scan bound/,
    );
  }
  assert.equal(calls, 0);
  const result = await query(env, now - 1000, now, "agent");
  assert.equal(result.bytes, 25000400);
  assert.equal(calls, 3);
  assert.equal(await used("agents"), 75000000);
  assert.equal(await used("explore"), 75000000);
  const health = await (
    await analytics(
      new Request("https://example.org/api/analytics/health"),
      env,
      "owner",
      now,
    )
  ).json();
  assert.equal(health.observedTableBytes, 25000000);
  assert.equal(health.configuredTableBytes, 1000000);
  await query(env, now - 1000, now, "probe");
  assert.equal(await used("health"), 25000000);
  await env.STATE.put(prefix + "agents", String(10e9 - 20000000));
  await assert.rejects(query(env, now - 1000, now, "agent"), /agent budget/);
  assert.equal(calls, 4);
});

test("health forecasts remaining UTC checks with the weekly rollover and monthly reset", async () => {
  const env = { ...staging(), PROBES: "1", CATALOG_LAYOUT: "weekly" };
  const forecast = async (time) =>
    (
      await (
        await analytics(
          new Request("https://example.org/api/analytics/health"),
          env,
          "owner",
          time,
        )
      ).json()
    ).remainingProbeBytes;
  // 30 November 2026 falls on Monday, with six overlapping ten-minute checks.
  const monday = Date.UTC(2026, 10, 30);
  assert.equal(await forecast(monday - 1), 150 * 1e7);
  assert.equal(await forecast(monday + 30 * 60000), 142 * 1e7);
  assert.equal(await forecast(monday + day - 1), 0);
  const sunday = monday - day;
  assert.equal(await forecast(sunday - 1), 294 * 1e7);
  env.SUNDAY_FROM = "2026-11-29";
  assert.equal(await forecast(sunday - 1), 300 * 1e7);
  env.COLLECT_UNTIL = String(sunday + 30 * 60000);
  assert.equal(await forecast(sunday - 1), 6 * 1e7);
  assert.equal(await forecast(sunday + 10 * 60000), 2 * 1e7);
  env.COLLECT_UNTIL = String(sunday + 30 * 60000 + 1);
  assert.equal(await forecast(sunday + 10 * 60000), 4 * 1e7);
  assert.equal(await forecast(sunday + 30 * 60000), 0);
  delete env.COLLECT_UNTIL;
  env.MAX_TABLE_BYTES = "25000000";
  assert.equal(await forecast(monday - 1), 150 * 25e6);
  env.PROBES = "0";
  assert.equal(await forecast(monday - 1), null);
});

test("owner trace keeps the saved population cutoff and includes late finishes", async (t) => {
  const env = staging();
  const until = now - 2 * day;
  const [start, finish] = [...fixtures(1, until)].slice(0, 2);
  start.received_at_ms = until - 500;
  finish.received_at_ms = until + 500;
  sqlFixture(t, [start, finish]);
  const open = (role, end) =>
    analytics(
      request("api/analytics/trace", {
        window: "1h",
        trace: start.trace_id,
        until: end,
      }),
      env,
      role,
      now,
    );
  assert.equal((await open("analyst", until)).status, 403);
  assert.equal((await open("support", until)).status, 403);
  assert.equal((await open("owner", until + 1)).status, 400);
  assert.equal((await open("owner", now - 30 * day)).status, 400);
  assert.equal(fetch.mock.calls.length, 0);
  const report = await (await open("owner", until)).json();
  assert.equal(report.from, until - 3600000);
  assert.equal(report.to, until);
  assert.equal(report.through, until + 3600000);
  assert.deepEqual(
    report.rows.map((r) => r.phase),
    ["start", "finish"],
  );
  assert.equal((await (await open("owner")).json()).rows.length, 0);
});

test("the overview can read single-reader countries before the first diagnostic table exists", async (t) => {
  const env = {
    QUERY: "1",
    GEOGRAPHY: "1",
    PROJECTED_CENTS: "0",
    STATE: bucket(),
    AGENTS: "1",
  };
  await env.STATE.put("growth/v1/day/2026-12-22-map", JSON.stringify(Object.fromEntries(
    Array.from({length:1},(_,i)=>[String(i).padStart(32,"0")+"/1",["CA",now-3600000]])
  )));
  t.mock.method(globalThis, "fetch", async () => {
    throw Error("no SQL expected");
  });
  const read = (role, query = "") =>
    analytics(
      new Request("https://admin.invalid/api/analytics/geography" + query),
      env,
      role,
      now,
    );
  for (const role of ["owner", "analyst"])
    assert.deepEqual(await (await read(role)).json(), {
      active: 1, countries: [{ code: "CA", active: 1 }],
      suppressed: 0,
    });
  for (const role of ["agent", "support"])
    assert.equal((await read(role)).status, 403);
  assert.equal((await read("owner", "?from=1")).status, 400);
  env.PROJECTED_CENTS = "400";
  assert.equal((await read("owner")).status, 404);
  env.PROJECTED_CENTS = "0";
  env.GEOGRAPHY = "0";
  assert.equal((await read("owner")).status, 404);
  assert.equal(fetch.mock.calls.length, 0);
});

test("production diagnostics honor opt-out on startup, across tabs and on reload", () => {
  const source = readFileSync(
    new URL("./reader.js", import.meta.url),
    "utf8",
  ).replace("__TPR_DIAGNOSTICS_DEFAULT__", "on");
  const key = "tpr.experience.v1";
  const storage = new Map();
  const open = () => {
    const listeners = {};
    const win = {
      window: {},
      crypto,
      performance,
      document: { hidden: false },
      navigator: { userAgent: "Safari" },
      setTimeout,
      clearTimeout,
      localStorage: {
        getItem: (k) => storage.get(k) ?? null,
        setItem: (k, v) => storage.set(k, v),
      },
      addEventListener: (k, cb) => (listeners[k] = cb),
    };
    vm.runInNewContext(source, win);
    return { run: win.window.tprObserve, listeners };
  };
  const first = open(),
    second = open();
  assert.equal(first.run("enabled", ""), "1");
  assert.ok(first.run("begin", "narration.start"));
  first.run("consent", "0");
  second.listeners.storage({ key, newValue: "no" });
  assert.equal(second.run("enabled", ""), "0");
  assert.equal(second.run("history", ""), "");
  const reload = open();
  assert.equal(reload.run("begin", "reader.start"), "");
  reload.run("consent", "1");
  assert.equal(reload.run("enabled", ""), "1");
  reload.run("consent", "0");
});

test("scheduled retry resumes only the unfinished UTC date, then stops scanning", async (t) => {
  const env = staging();
  let reads = 0;
  t.mock.method(globalThis, "fetch", async () => {
    if (++reads === 2) return new Response(null, { status: 503 });
    return Response.json({
      success: true,
      result: { rows: [], metrics: { bytes_scanned: 0 } },
    });
  });
  await assert.rejects(scheduledDaily(env, now), /basin/);
  assert.ok(await env.STATE.get("daily/v1/2026-12-20"));
  assert.equal(await env.STATE.get("daily/v1/2026-12-21"), undefined);
  await scheduledDaily(env, now + 2700000);
  assert.ok(await env.STATE.get("daily/v1/2026-12-21"));
  await scheduledDaily(env, now + 2800000);
  assert.equal(reads, 3);
});

test("inbox pages preserve all conversations and earlier messages while new replies arrive", async () => {
  const thread = "f".repeat(64);
  const messages = Array.from({ length: 41 }, (_, i) => ({
    text: String(i),
    from: "reader",
  }));
  const env = {
    REPORTS: {
      get: async (key) => {
        assert.equal(key, "threads/" + thread);
        return { etag: "current", json: async () => messages };
      },
      list: async ({ cursor }) => ({
        truncated: !cursor,
        cursor: cursor ? undefined : "next",
        objects: [
          {
            key: "threads/" + (cursor ? "b" : "a").repeat(64),
            uploaded: new Date(now),
          },
        ],
      }),
    },
  };
  const load = async (data) =>
    support(request("api/analytics/support", data), env, "owner", now);
  const first = await (await load({})).json();
  const second = await (await load({ cursor: first.cursor })).json();
  assert.equal(first.cursor, "next");
  assert.equal(second.cursor, undefined);
  assert.notEqual(first.threads[0].thread, second.threads[0].thread);
  const latest = await (await load({ thread })).json();
  assert.equal(latest.revision, "current");
  messages.push({ text: "new", from: "reader" });
  const previous = await (await load({ thread, before: latest.before })).json();
  const earliest = await (
    await load({ thread, before: previous.before })
  ).json();
  assert.equal(earliest.before, undefined);
  assert.deepEqual(
    [...earliest.rows, ...previous.rows, ...latest.rows].map((m) => m.text),
    messages.slice(0, 41).map((m) => m.text),
  );
  assert.equal((await load({ thread, before: -1 })).status, 400);
});

test("a missing scheduled run survives later successes and duplicate sends", async (t) => {
  const tick = 600000;
  const base = Math.floor(now / tick) * tick;
  const rows = [];
  const env = {
    ...staging(),
    STAGE: "staging",
    PROJECTED_CENTS: "0",
    COLLECT: "1",
    PROBES: "1",
    TABLE: week(base),
    STREAM: { send: async ([row]) => rows.push(row) },
  };
  sqlFixture(t, rows);
  const read = async (at) => {
    await checkHealth(env, at);
    return (
      await analytics(
        new Request("https://example.org/api/analytics/health"),
        env,
        "owner",
        at,
      )
    ).json();
  };
  await probe(env, base + 60000, true);
  await probe(env, base + 61000, true);
  assert.equal((await read(base + tick)).skippedProbes, 0);
  assert.equal((await read(base + 2 * tick)).skippedProbes, 0);
  await probe(env, base + 2 * tick + 60000, true);
  const h = await read(base + 3 * tick);
  assert.equal(h.skippedProbes, 1);
  assert.equal(h.missingProbes, 0);
  assert.equal(h.visibleByTen, 2);
  assert.equal(h.probeCount, 2);
  assert.deepEqual(h.scheduledCoverage, {timely: 1, intervals: 2});
  assert.equal(h.probeWindowComplete, false);
  assert.equal(h.fresh, false);
  await env.STATE.put("probe-attempts", "[]");
  const lost = await read(base + 4 * tick);
  assert.equal(lost.skippedProbes, 3);
});

test("a seven-day schedule gap ages out without hiding a missing interval", async (t) => {
  const env = staging();
  const tick = 600000;
  const start = now - 7 * 86400000;
  const attempts = Array.from({ length: 1008 }, (_, i) => ({
    id: String(i),
    at: start + i * tick + 60000,
  }));
  const samples = attempts.map((a) => ({ ...a, delay: 540000 }));
  await env.STATE.put(
    "health",
    JSON.stringify({ started: start - tick, arrivalSince:start, samples }),
  );
  await env.STATE.put("probe-attempts", JSON.stringify(attempts.slice(1)));
  sqlFixture(t, []);
  async function check(at) {
    await checkHealth(env, at);
    const response = await analytics(
      new Request("https://example.org/api/analytics/health"),
      env,
      "owner",
      at,
    );
    return response.json();
  }
  const gap = await check(now);
  assert.equal(gap.probeWindowComplete, true);
  assert.equal(gap.skippedProbes, 1);
  assert.equal(gap.visibleByTen, 1006);
  assert.equal(gap.fresh, false);
  const recovered = await check(now + tick);
  assert.equal(recovered.skippedProbes, 0);
  assert.equal(recovered.probeCount, 1007);
  assert.equal(recovered.visibleByTen, 1007);
  assert.equal(recovered.fresh, true);
});

test("owner sees session continuity without session IDs or false terminal joins", async () => {
  const session = id();
  const start = { ...sample[0], session_id: session };
  const finish = { ...sample[1], session_id: session };
  for (const [change, expected] of [
    [{}, "single"],
    [{ session_id: id() }, "mixed"],
    [{ session_id: undefined }, "unknown"],
    [{ span_id: id(16) }, "single"],
    [{ trace_id: id() }, "unknown"],
  ]) {
    const rows = [start, { ...finish, ...change }];
    const response = await analytics(
      request("api/analytics/trace", { window: "24h", trace: start.trace_id }),
      staging(),
      "owner",
      now,
      async () => ({ rows, bytes: 10 }),
    );
    const data = await response.json();
    assert.equal(data.readerSession, expected);
    assert.ok(!JSON.stringify(data).includes(session));
    assert.ok(!JSON.stringify(data).includes("session_id"));
    const report = reconcile(rows, now);
    assert.equal(report.orphans, Object.keys(change).length);
    assert.equal(
      report.results[0].outcome,
      Object.keys(change).length ? "unknown" : "success",
    );
  }
});

test("intake recovers from four concurrent write conflicts without doubling counters", async () => {
  const at = Date.now(),
    date = new Date(at).toISOString().slice(0, 10);
  const env = {
    ...staging(),
    TABLE: week(at),
    COLLECT: "1",
    RECEIPTS: "1",
    STREAM: { send: async () => {} },
  };
  const tries = new Map(),
    put = env.STATE.put;
  env.STATE.put = async (k, ...args) => {
    const n = (tries.get(k) ?? 0) + 1;
    tries.set(k, n);
    if (n <= 4) return null;
    return put(k, ...args);
  };
  const event = {
    schema_version: 1,
    name: "reader.start",
    phase: "start",
    trace_id: id(),
    span_id: id(16),
    event_id: id(),
    interaction_id: id(),
    occurred_at_ms: at,
  };
  assert.equal(
    (await worker.fetch(request("reader", [event]), env)).status,
    202,
  );
  assert.equal(
    await (await env.STATE.get("ingest/" + date + "/reader")).text(),
    "65536",
  );
  const key = "ingest/receipts/" + date + "/reader";
  const counts = await (await env.STATE.get(key)).json();
  assert.equal(counts.batches, 1);
  assert.equal(counts.accepted, 1);
  assert.equal(tries.get(key), 5);
});

test("intake health separates withheld events, failed sends and the first daily report", async () => {
  const { receipt } = await import("./ingest/receipts.mjs");
  const start = Math.floor(now / day) * day + day;
  const env = { ...staging(), RECEIPTS: "1", GROWTH_START: String(start) };
  await receipt(env.STATE, "audio", now, 13, 12, 12);
  await receipt(env.STATE, "reader", now, 16, 16, 15);
  const status = async (at) =>
    (
      await (
        await analytics(
          new Request("https://example.org/api/analytics/health"),
          env,
          "owner",
          at,
        )
      ).json()
    ).receipts;
  const live = await status(now);
  assert.equal(live.overdue, false);
  assert.equal(live.firstReport, start + day + 5400000);
  assert.equal(live.incomplete, true);
  assert.deepEqual(live.today[1], {
    producer: "audio",
    batches: 1,
    submitted: 13,
    sent: 12,
    accepted: 12,
    capped: false,
  });
  assert.equal(live.today[0].accepted, 15);
  assert.equal(live.today[2].accepted, null);
  env.BATCH_FORECAST_AUDIO = "0";
  assert.equal((await status(now)).today[1].forecast,0);
  assert.equal((await status(start + day + 5400000)).incomplete, true);
  assert.equal((await status(start + day + 7200000)).retryPending, true);
  assert.equal((await status(start + day + 9900000)).overdue, true);
});

test("workspace actions have a separate bounded breakdown and never include bookmark details", async () => {
  const env = staging();
  const rows = [
    "tab_open",
    "tab_switch",
    "tab_close",
    "tab_restore",
    "choose_preview",
    "choose_open",
    "bookmark_create",
    "bookmark_open",
    "bookmark_remove",
    "bookmark_undo",
  ].map((action) => ({
    schema_version: 1,
    phase: "point",
    name: "workspace.action",
    event_id: id(),
    trace_id: id(),
    interaction_id: id(),
    span_id: id(16),
    occurred_at_ms: now - 300000,
    action,
    outcome: action === "choose_preview" ? "failure" : "success",
  }));
  for (const row of rows) assert.equal(validate(row, "reader", now), true);
  for (const bad of [
    { title: "private" },
    { action: "copy" },
    { action: "arbitrary" },
    { name: "selection.action" },
  ])
    assert.equal(validate({ ...rows[0], ...bad }, "reader", now), false);
  const result = await analytics(
    request("api/analytics/query", { window: "1h", journey: "document.open" }),
    env,
    "owner",
    now,
    async () => ({
      rows: rows.map((r) => normalize(r, "reader", env, r.occurred_at_ms)),
      bytes: 10,
    }),
  );
  const data = await result.json();
  assert.equal(
    data.breakdown.filter((r) => r.name === "workspace.action").length,
    rows.length,
  );
  assert.equal(
    data.breakdown.find((r) => r.value === "choose_preview").failed,
    1,
  );
  assert.equal(data.usage.opens, 0);
});

test("continuity burn uses deduplicated foreground time and complete windows", () => {
  const hour = 3600000;
  const rows = [...fixtures(1, now)].slice(0, 4).map((r, i) => ({
    ...r,
    phase: "point",
    name: "narration.window",
    received_at_ms: now - [1, 2, 6, 24][i] * hour,
    intended_ms: [1000, 9000, 10000, 20000][i],
    stalled_ms: i === 0 ? 1000 : 0,
  }));
  const from = now - 24 * hour;
  const report = summarize([...rows, rows[0]], now, from, now);
  assert.deepEqual(report.continuityWindows.map(w => w.burn), [100, 5, 2.5]);
  const chart = balances([], [], [], from, now, report.points).continuity;
  assert.equal(chart.length, 28);
  assert.equal(chart[0].remaining, 1);
  assert.deepEqual(chart.at(-1), { allowed: 400, remaining: -1.5, lower: -1.5 });
  const empty = summarize([], now, now - hour, now);
  assert.deepEqual(empty.continuityWindows, [
    { hours: 1, intended: 0, stalled: 0, burn: null }, null, null,
  ]);
  assert.equal(balances([], [], [], from, now, []).continuity, undefined);
});

test("recent probes cannot mask a rolled back production binding or expired destination", async () => {
  const env = {...staging(), STAGE:"production", PROJECTED_CENTS:"0",
    SQL_TOKEN:"fixture", CATALOG_LAYOUT:"weekly", TABLES:week(now),
    PROBES:"1", RECEIPTS:"1", DAILY:"1", MAX_TABLE_BYTES:"10000000",
    ACCOUNT:"a".repeat(32), COLLECT_UNTIL:String(now+day),
    COLLECT_FROM:String(now-day*1.5), GROWTH_START:String(now-day*1.5),
    SINK_EXPIRES:String(now+day), STREAM_UNTIL:String(now+day)};
  const date=new Date(now-day).toISOString().slice(0,10);
  await env.STATE.put("daily/v1/"+date, JSON.stringify({
    date,version:1,receipts:["reader","audio","feedback"].map(producer=>({producer,status:"quiet"}))
  }));
  const record = {visible:now-1000,checked:now,due:10,visibleByTen:10,missing:0,skipped:0};
  for (const [bytes, expected] of [[undefined,null],[-1,null],[0,0],[194593,194593]]) {
    await env.STATE.put("health",JSON.stringify({...record,bytes}));
    const response = await analytics(new Request("https://example.org/api/analytics/health"),
      env, "owner", now, undefined, () => now);
    const data = await response.json();
    assert.equal(data.probeScanBytes,expected);
    assert.equal(data.probeQueryMs,null);
  }
  await env.STATE.put("health",JSON.stringify(record));
  const status = async (patch, elapsed = 0) => {
    const times = [now, now + elapsed];
    const res = await analytics(new Request("https://example.org/api/analytics/health"),
      {...env,...patch}, "owner", now, undefined, () => times.shift());
    return (await res.json()).fresh;
  };
  assert.equal(await status({}),false);
  await env.STATE.put("health",JSON.stringify({...record,arrivalSince:now,probeQueryMs:51,intervals:10,timelyIntervals:10}));
  assert.equal(await status({}),true);
  for (const key of ["SINK_EXPIRES", "STREAM_UNTIL", "COLLECT_UNTIL"]) {
    const expiring = { [key]: String(now + 1000) };
    assert.equal(await status(expiring, 999), true, key);
    assert.equal(await status(expiring, 1000), false, key);
  }
  for (const patch of [
    {ACCOUNT:undefined}, {COLLECT_UNTIL:undefined},
    {COLLECT_FROM:undefined}, {COLLECT_FROM: String(now+1)}, {GROWTH_START:undefined},
    {PROBES:"0"}, {RECEIPTS:"0"}, {DAILY:"0"}, {TABLES:week(now-7*day)},
    {SQL_TOKEN:""}, {MAX_TABLE_BYTES:"0"}, {SINK_EXPIRES:String(now)},
    {STREAM_UNTIL:String(now)}, {COLLECT_UNTIL:String(now)}, {CATALOG_LAYOUT:undefined},
  ]) assert.equal(await status(patch),false, Object.keys(patch)[0]);
  assert.equal(await status({QUERY:"0"}), false);
  for (const patch of [{QUERY:undefined}, {STATE:undefined}]) {
    const result = await analytics(new Request("https://example.org/api/analytics/health"),
      {...env,...patch}, "owner", now);
    assert.equal(result.status, 404);
  }
});

test("probe arrival uses query completion and retries cannot repair a late first attempt", async (t) => {
  const env = staging();
  const tick = 600000;
  const base = Math.floor(now / tick) * tick;
  const attempts = [60000, 120000].map(offset => ({id:id(), at:base+offset}));
  await env.STATE.put("probe-attempts", JSON.stringify(attempts));
  sqlFixture(t, attempts.map(a=>({event_id:a.id,received_at_ms:a.at})));
  const times = [base+tick, base+tick+61000];
  await checkHealth(env, ()=>times.shift());
  const first = await (await env.STATE.get("health")).json();
  assert.equal(first.probeQueryMs,61000);
  assert.deepEqual(first.samples.map(r=>r.delay), [601000,541000]);
  await checkHealth(env, base+2*tick);
  const h = await (await env.STATE.get("health")).json();
  assert.equal(h.visibleByTen,1);
  assert.equal(h.intervals,1);
  assert.equal(h.timelyIntervals,0);
});

test("duplicate successes cannot inflate interval coverage above the health threshold", async (t) => {
  const env = staging(), tick = 600000;
  const base = Math.floor(now/tick)*tick;
  const attempts = Array.from({length:21},(_,i)=>({id:id(),at:base-(Math.min(i,9)+2)*tick+60000+i}));
  const samples=attempts.map((a,i)=>({...a, delay:i===9?tick+1:1000}));
  await env.STATE.put("probe-attempts",JSON.stringify(attempts));
  await env.STATE.put("health",JSON.stringify({samples}));
  sqlFixture(t,[]);
  await checkHealth(env,base);
  const h=await (await analytics(new Request("https://example.org/api/analytics/health"),env,"owner",base)).json();
  assert.ok(h.visibleByTen/h.probeCount>=0.95);
  assert.equal(h.skippedProbes,0);
  assert.equal(h.missingProbes,0);
  assert.deepEqual(h.scheduledCoverage,{timely:9,intervals:10});
  assert.equal(h.fresh,false);
});

test("daily agent cache rechecks scope, strips extra fields and withholds small groups without rescanning", async (t) => {
  sqlFixture(t, []);
  const to = Math.floor((now - 3600000) / day) * day;
  const key = "agents/daily/v1/aggregate-staging/" + to;
  const metric = {name:"narration.start", release:"mixed", n:10, good:8, bad:2, unknown:0, alias:"private"};
  const stored = {version:1, from:to-day, to, environment:"staging", queryId:crypto.randomUUID(),
    fresh:true, pending:0, suppressed:5, indicators:[metric], trace_id:"private"};
  const read = async (patch, elapsed = 0) => {
    const env = {...staging(), STAGE:"staging", PROJECTED_CENTS:"0", AGENTS:"1",
      AGENT_CLIENT_ID:"daily.access", AGENT_EXPIRES:String(now + 1000)};
    await env.STATE.put(key,JSON.stringify({...stored,...patch}));
    const times = [now, now + elapsed];
    return analytics(request("api/analytics/query",{window:"24h"}),env,"agent",now,
      undefined, () => times.shift());
  };
  assert.equal((await read({}, 999)).status, 200);
  const expired = await read({}, 1000);
  assert.equal(expired.status, 403);
  assert.equal(await expired.text(), "");
  const result = await (await read({})).json();
  assert.equal(result.indicators[0].coverage,1);
  assert.equal(result.fresh, false, "no current probe evidence despite a previously healthy cache");
  assert.doesNotMatch(JSON.stringify(result),/alias|private|trace_id/);
  for(const change of [
    {environment:"production"}, {from:to}, {pending:1}, {suppressed:4},
    {indicators:[{...metric,name:"feedback.send"}]},
    {indicators:[{...metric,n:4,good:2}]},
    {indicators:[metric,{...metric,n:6,good:4,name:"narration.cached"}],suppressed:4},
    {indicators:[metric,metric],suppressed:4},
  ]) assert.equal((await read(change)).status,503);
  assert.equal(fetch.mock.calls.length,0);
});

test("scheduled correction recovers late duplicate events without rescanning a settled day", async t => {
  const { receipt, receiptStatus } = await import("./ingest/receipts.mjs");
  const first = Date.UTC(2026, 11, 21);
  const run = first + day + 90 * 60000;
  const env = { ...staging(), GROWTH: "1", RECEIPTS: "1", GROWTH_START: String(first) };
  const state = env.STATE;
  state.list = async () => ({objects: [], truncated: false});
  state.delete = async keys => { for (const key of keys) await state.put(key, ""); };
  const session = id();
  const [begin, finish] = [...fixtures(1, first + day / 2)].slice(0, 2).map(r => ({
    ...r, name: "reader.start", visibility: "visible", producer: "reader",
    release: "a".repeat(16), session_id: session,
  }));
  await state.put("associations/v1/2026-12-21/" + session[0],
    JSON.stringify({[session]: {alias: id(), firstDay: first / day}}));
  const batch = [begin, finish, {...finish}];
  await receipt(state, "reader", first + day / 2, 3, 3, 3, {original: batch, forwarded: batch});
  const rows = [begin];
  sqlFixture(t, rows);
  const report = async () => (await state.get("daily/v1/2026-12-21")).json();
  await scheduledDaily(env, run);
  assert.equal((await report()).receipts[0].status, "mismatch");
  assert.equal(await state.get("daily/v1/growth/2026-12-21"), undefined);
  await scheduledDaily(env, run + day);
  const deadline = run + day + 75 * 60000;
  assert.equal((await receiptStatus(state, deadline - 1, first)).correctionGap, undefined);
  assert.equal((await receiptStatus(state, deadline, first)).correctionGap, "2026-12-21");
  const before = fetch.mock.calls.length;
  rows.push(finish, {...finish});
  await scheduledDaily(env, run + day + 45 * 60000);
  await scheduledDaily(env, deadline);
  assert.equal(fetch.mock.calls.length, before + 1);
  const fixed = await report();
  assert.equal(fixed.corrected, true);
  assert.equal(fixed.delivery.releases[0].duplicates, 1);
  assert.equal(fixed.delivery.releases[0].paired, 1);
  assert.equal((await (await state.get("daily/v1/growth/2026-12-21")).json()).dau, 1);
  assert.equal((await receiptStatus(state, deadline, first)).incomplete, false);
});

test("the final full day is corrected without an unapproved next table or ongoing probe scans", async t => {
  const { checkHealth } = await import("./queries/basin.mjs");
  const end = Date.UTC(2026,11,28);
  const env = {...staging(), TABLES: week(end-1), STREAM_UNTIL: String(end),
    GROWTH_START: String(end-day), RECEIPTS: "1"};
  sqlFixture(t, []);
  const key = "daily/v1/2026-12-27";
  const run = end + 90 * 60000;
  await scheduledDaily(env, run);
  assert.equal((await (await env.STATE.get(key)).json()).corrected, false);
  await scheduledDaily(env, run + day);
  assert.equal((await (await env.STATE.get(key)).json()).corrected, true);
  await checkHealth(env, end);
  await scheduledDaily(env, run + 2 * day);
  assert.equal(await env.STATE.get("daily/v1/2026-12-28"), undefined);
  assert.equal(await env.STATE.get("ingest/rollup/2026-12-30"), undefined);
  const paused = {...env, STATE: bucket(), COLLECT_UNTIL: String(end-1)};
  await scheduledDaily(paused, run);
  assert.equal(await paused.STATE.get(key), undefined);
  assert.equal(fetch.mock.calls.length, 2);
  for (const call of fetch.mock.calls) {
    const sql = JSON.parse(call.arguments[1].body).query;
    assert.ok(sql.includes("received_at_ms < " + end));
    assert.ok(!sql.includes(week(end)));
  }
});

test("job counts retain repeated reports and distinguish incomplete cost evidence", async () => {
  const { generationSummary } = await import("./queries/analysis.mjs");
  const attempt = (job_ref) => ({
    name: "generation.attempt", producer: "audio", origin: "service", job_ref,
  });
  const settle = (job, charge_state) => ({
    ...attempt(job), name: "generation.settled", charge_state,
  });
  const summary = generationSummary([
    attempt("one"), settle("one", "reported"),
    attempt("one"), settle("one", "reported"),
    attempt("two"), settle("two", "uncertain"),
    attempt("three"), settle("three", "unmeasured"),
    attempt("four"), settle("five", "reported"),
    settle("six", "cached"), settle("seven", "not_submitted"),
    attempt(null), { ...attempt("ignored"), producer: "reader" },
  ]);
  assert.deepEqual(summary, {
    jobs: 7, reported: 2, repeated: 1, retried: 0, unresolved: 4, unlinked: 1,
  });
});

test("trace numbers only the requested listener's jobs and discards unrelated job keys", async () => {
  const trace = id(), other = id();
  const [first, second, unrelated] = [id(), id(), id()];
  const point = (job_ref, linked_trace_id) => ({
    ...sample[0], producer: "audio", origin: "service", phase: "point",
    name: linked_trace_id ? "audio.admit" : "generation.attempt",
    trace_id: id(), event_id: id(), job_ref, linked_trace_id,
  });
  const rows = [
    point(unrelated, other), point(first, trace), point(second, trace),
    point(first, other), point(unrelated), point(second), point(first),
  ];
  const lookups = [];
  const response = await analytics(
    request("api/analytics/trace", { window: "24h", trace }),
    staging(), "owner", now,
    async (_, from, to, mode, requested, refs) => {
      assert.equal(mode, "trace");
      assert.equal(requested, trace);
      lookups.push(refs);
      return { rows, bytes: 10 };
    },
  );
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.deepEqual(lookups, [undefined, [first, second]]);
  assert.deepEqual(data.rows.map(r => r.trace_job), [1, 2, 2, 1]);
  for (const token of [other, first, second, unrelated])
    assert.ok(!JSON.stringify(data).includes(token));
});

test("selected passage version and script survive pairing without counting a repeated finish", async () => {
  const env = staging();
  const rows = sample.map(r => r.phase === "finish" && r.name === "narration.start"
    ? {...r, freshness: "legacy", script: "roman"} : r);
  const result = await analytics(
    request("api/analytics/query", {...sampleQuery, group_by: ["freshness", "script"]}),
    env, "owner", now, async () => ({rows: [...rows, ...rows], bytes: 10}),
  );
  const data = await result.json();
  assert.deepEqual(data.groups.map(g => [g.values.freshness, g.values.script, g.n]), [["legacy", "roman", 50]]);
  const details = data.breakdown.filter(r => r.name === "narration.start");
  const total = rows.filter(r => r.phase === "finish" && r.name === "narration.start").length;
  assert.equal(details.find(r => r.value === "legacy").total, total);
  assert.equal(details.find(r => r.value === "selection").total, total);
});

test("a send lost before its receipt blocks a quiet-day report and growth until the retry", async t => {
  const { deliver } = await import("./ingest/delivery.mjs");
  const { receipt, receiptStatus } = await import("./ingest/receipts.mjs");
  const first = Date.UTC(2026, 11, 21);
  const run = first + day + 90 * 60000;
  const date = "2026-12-21";
  const env = { ...staging(), GROWTH: "1", RECEIPTS: "1", DELIVERY_JOURNAL: "1",
    GROWTH_START: String(first), COLLECT_FROM: String(first), COLLECT_UNTIL: String(first + 7 * day) };
  const state = env.STATE;
  state.list = async () => ({objects: [], truncated: false});
  state.delete = async () => {};
  const rows = [];
  sqlFixture(t, rows);
  const sending = Promise.withResolvers();
  const release = Promise.withResolvers();
  const [event] = fixtures(1, first + day / 2);
  const pending = deliver(env, {send: () => {
    sending.resolve();
    return release.promise;
  }}, "audio", first + day/2, [event]);
  await sending.promise;
  await scheduledDaily(env, run);
  const status = () => receiptStatus(state, run + 45 * 60000, first, true);
  const initial = await status();
  assert.ok(initial.previous.every(row => row.status === "quiet"));
  assert.equal(initial.previousLoss, true);
  assert.equal(initial.incomplete, true);
  assert.deepEqual(initial.delivery.journal.find(row => row.producer === "audio"), {
    producer:"audio", started:1, acknowledged:0, visible:0, status:"unconfirmed"
  });
  assert.equal(await state.get("daily/v1/growth/" + date), undefined);
  const { trend } = await import("./queries/trend.mjs");
  assert.equal((await trend(state, run)).days.at(-1).status, "incomplete");
  release.resolve();
  await pending;
  await receipt(state, "audio", first + day/2, 1, 1, 1);
  rows.push({...event, name:"audio.deliver", producer:"audio", origin:"service", phase:"point"});
  await scheduledDaily(env, run + 45 * 60000);
  const final = await status();
  assert.equal(final.previousLoss,false);
  assert.equal(final.incomplete,false);
  assert.equal(final.delivery.journal.find(row => row.producer === "audio").status, "matched");
  assert.equal((await (await state.get("daily/v1/growth/"+date)).json()).dau,0);
  assert.equal(fetch.mock.calls.length,2);
});

test("equal-count substitution withholds growth until the corrected retry", async t => {
  const { deliver } = await import("./ingest/delivery.mjs");
  const { receipt } = await import("./ingest/receipts.mjs");
  const first = Date.UTC(2026,11,21);
  const at = first + day/2, run = first + day + 90*60000;
  const env = {...staging(), GROWTH:"1", RECEIPTS:"1", DELIVERY_JOURNAL:"1",
    GROWTH_START:String(first), COLLECT_FROM:String(first), COLLECT_UNTIL:String(first+7*day)};
  const state = env.STATE;
  state.list = async () => ({objects:[],truncated:false});
  state.delete = async () => {};
  const [sample] = fixtures(1,at);
  const event = {...sample,name:"audio.deliver",producer:"audio",origin:"service",phase:"point"};
  const rows = [{...event,event_id:"c".repeat(32)}];
  sqlFixture(t,rows);
  await deliver(env,{send:async()=>{}},"audio",at,[event]);
  await receipt(state,"audio",at,1,1,1);
  const journal = async () => (await (await state.get("daily/v1/2026-12-21")).json()).delivery.journal.find(r=>r.producer==="audio");
  await scheduledDaily(env,run);
  assert.equal((await journal()).status,"mismatch");
  assert.equal(await state.get("daily/v1/growth/2026-12-21"),undefined);
  rows[0]=event;
  await scheduledDaily(env,run+45*60000);
  assert.equal((await journal()).status,"matched");
  assert.ok(await state.get("daily/v1/growth/2026-12-21"));
});

test("pagehide drains a queued finish after a pending start without a timer unless revoked", async () => {
  for (const revoke of [false, true]) {
    const requests = [], listeners = {};
    let choice = "yes";
    const pending = Promise.withResolvers();
    const win = {
      window: {}, crypto, performance, AbortController,
      document: { hidden: false },
      navigator: { userAgent: "Chrome" },
      localStorage: {
        getItem: () => choice,
        setItem: (_, value) => { choice = value; },
      },
      // Simulate frozen timers. Only the in-flight response can make progress.
      setTimeout: () => 1, clearTimeout() {},
      addEventListener: (key, cb) => (listeners[key] = cb),
      fetch: (_, init) => {
        requests.push(JSON.parse(init.body));
        return pending.promise;
      },
    };
    vm.runInNewContext(
      readFileSync(new URL("./reader.js", import.meta.url), "utf8"), win,
    );
    listeners.pagehide();
    win.window.tprObserve("ready", "success");
    listeners.pagehide();
    listeners.pagehide();
    assert.equal(requests.length, 1);
    if (revoke) win.window.tprObserve("consent", "0");
    pending.resolve({ status: 202 });
    await new Promise(resolve => setImmediate(resolve));
    const events = requests.flat();
    assert.deepEqual(events.map(r => r.phase), revoke ? ["start"] : ["start", "finish"]);
    if (!revoke) assert.equal(events[0].interaction_id, events[1].interaction_id);
  }
});

test("dashboard distinguishes automatic restarts from explicit George requests", async () => {
  const entries = ["selection", "play", "resume"];
  const rows = sample.slice(0, 6).map((row, i) => ({
    ...row, entry_point: entries[Math.floor(i / 2)], cache_layer: "hit",
  }));
  const result = await analytics(
    request("api/analytics/query", { ...sampleQuery, filters: [] }),
    staging(), "owner", now, async () => ({ rows: [...rows, ...rows], bytes: 10 }),
  );
  const data = await result.json();
  assert.equal(data.usage.requested, 2);
  for (const name of ["narration.start", "narration.cached"]) {
    const metric = data.indicators.find(r => r.name === name);
    assert.equal(metric.n, 2);
    assert.equal(metric.excluded, 1);
  }
  for (const value of entries)
    assert.equal(data.breakdown.find(r => r.name === "narration.start" && r.value === value)?.total, 1);
});

test("daily handoff pairs midnight finishes and deduplicates retried starts with growth off", async t => {
  const midnight = Date.UTC(2026, 11, 21);
  const env = { ...staging(), STAGE: "staging", PROJECTED_CENTS: 150, RECEIPTS: "1", GROWTH: "0", CATALOG_LAYOUT: "weekly" };
  const [a, b, c, d, e, f] = sample;
  const rows = [
    { ...a, received_at_ms: midnight - 3000 },
    { ...b, received_at_ms: midnight + 1000 },
    { ...c, received_at_ms: midnight - 2000 },
    { ...c, received_at_ms: midnight + 2000 },
    { ...d, received_at_ms: midnight + 3000 },
    { ...e, received_at_ms: midnight + 4000, entry_point: "resume" },
    { ...f, received_at_ms: midnight + 5000, entry_point: "resume" },
  ];
  sqlFixture(t, rows);
  const read = async date => (await env.STATE.get("daily/v1/" + date)).json();
  await refreshDaily(env, now);
  const sunday = await read("2026-12-20");
  const monday = await read("2026-12-21");
  const voice = report => report.groups.find(row => row.name === "narration.start");
  assert.equal(voice(sunday).n, 2);
  assert.equal(voice(monday).n, 0);
  assert.equal(voice(monday).excluded, 1);
  const reader = report => report.delivery.releases.find(row => row.producer === "reader");
  assert.equal(reader(sunday).paired, 2);
  assert.equal(reader(monday).paired, 1);
  assert.equal(reader(monday).missingStart, 0);
  assert.equal(reader(monday).visible, 5);
  await refreshDaily(env, now + day);
  assert.deepEqual((await read("2026-12-21")).groups, monday.groups);
});

test("pinned investigation uses boundary context without displaying preceding starts", async t => {
  const from = now - day;
  const [a, b, c, d] = sample;
  const rows = [
    { ...a, release: "old", received_at_ms: from - 900000 },
    { ...a, release: "old", received_at_ms: from - 700000 },
    { ...a, release: "old", received_at_ms: from + 100 },
    { ...b, release: "old", received_at_ms: from + 200 },
    { ...c, release: "new", received_at_ms: from + 300 },
    { ...d, release: "new", received_at_ms: from + 400 },
  ];
  sqlFixture(t, rows);
  const report = await (await analytics(
    request("api/analytics/query", { ...sampleQuery, until: now }),
    staging(), "owner", now,
  )).json();
  assert.deepEqual(report.releases, [{ name: "new", starts: 1, first: from + 300 }]);
  assert.equal(report.health.duplicates, 1);
  assert.equal(report.health.orphans, 0);
  assert.equal(report.eligible, 1);
  assert.equal(report.usage.requested, 1);
  assert.deepEqual(report.examples.map(r => r.trace_id), [c.trace_id]);
});

test("context scans stop at collection start and the 30-day query boundary", async t => {
  const { pairingStart } = await import("./queries/basin.mjs");
  const from = now - 30 * day;
  assert.equal(pairingStart({}, from, now), from);
  assert.equal(pairingStart({}, from + 1, now), from);
  const first = Date.UTC(2026, 11, 21);
  const env = { ...staging(), COLLECT_FROM: String(first), GROWTH_START: String(first),
    TABLES: week(first), RECEIPTS: "1" };
  sqlFixture(t, []);
  await refreshDaily(env, now);
  assert.equal(fetch.mock.calls.length, 1);
  assert.ok(JSON.parse(fetch.mock.calls[0].arguments[1].body).query.includes("received_at_ms >= " + first));
});

test("audio dashboard distinguishes a rejected enqueue, missing master and storage error", async () => {
  const { enqueueOpus } = await import("../audio/opus-publication.mjs");
  const { default: worker } = await import("../audio/worker.mjs");
  const env = staging();
  const pending = [], rows = [];
  const ctx = { waitUntil: task => pending.push(task) };
  const at = now - 600000;
  const audio = {
    COLLECT: "1", OPUS_PUBLICATION: "1", OBS_JOB_KEY: "fixture",
    JOBS: { async send() { throw Error("no queue"); } },
    AUDIO: { async get() { return Response.json({version: 2, documents: {}}); } },
    TELEMETRY: { async fetch(url, init) {
      const [row] = JSON.parse(init.body);
      rows.push(normalize({...row, occurred_at_ms: at}, "audio", env, at));
      return new Response(null, {status:202});
    } },
  };
  const body = {kind: "compact", job: "b".repeat(64), doc: "a".repeat(64), start: 0, end: 1};
  const consume = () => worker.queue({messages:[{body}]}, audio, ctx);
  await enqueueOpus(audio, ctx, body);
  await consume();
  audio.AUDIO.get = async () => { throw Error("unavailable"); };
  await assert.rejects(consume(), /unavailable/);
  await Promise.all(pending);
  assert.equal(rows.length, 3);
  const response = await analytics(
    request("api/analytics/query", {window:"1h", journey:"narration.start"}),
    env, "owner", now, async () => ({rows:[...rows, rows[0]], bytes: 100}),
  );
  const {breakdown, usage} = await response.json();
  const counts = breakdown.filter(row => row.name === "audio.encode")
    .map(row => [row.value, row.total, row.failed, row.cancelled]).sort();
  assert.deepEqual(counts, [["failed",1,1,0], ["skipped",2,1,1]]);
  assert.equal(usage.requested, 0);
});

test("agent retries share a single deadline and retain the cost of the last completed page", async t => {
  const env = staging();
  const begin = Date.now();
  let elapsed = 0;
  t.mock.method(Date, "now", () => begin + elapsed);
  t.mock.method(globalThis, "fetch", async () => {
    elapsed += 500;
    return Response.json({
      success: true,
      result: {rows: Array(5001).fill({received_at_ms: now - 500}), metrics: {bytes_scanned: 25000000}},
    });
  });
  const read = until => query(env, now - 1000, now, "agent", "", [], until);
  await assert.rejects(read(begin), /deadline/);
  assert.equal(fetch.mock.calls.length, 0);
  await assert.rejects(read(begin + 500), /deadline/);
  assert.equal(fetch.mock.calls.length, 1);
  const prefix = "sql/" + new Date().toISOString().slice(0, 7) + "/";
  for (const pool of ["agents","explore"])
    assert.equal(await (await env.STATE.get(prefix + pool)).text(), "25000000");
});

test("billing summaries stay owner-only and missing evidence never becomes zero", async () => {
  const env = staging();
  const health = async role => (await analytics(
    new Request("https://example.org/api/analytics/health"),env,role,now)).json();
  assert.equal((await health("owner")).billing,null);
  const report = { from:now-30*86400000,through:now,to:now,finalized:true,
    actualMicros:200000,forecastMicros:100000,agentMicros:2000,maintenanceMicros:3000 };
  env.BILLING_REVIEW = JSON.stringify({...report,evidence:"private"});
  assert.deepEqual((await health("owner")).billing,report);
  assert.equal((await health("analyst")).billing,undefined);
  for (const patch of [{through:now-1},{actualMicros:4999},{agentMicros:-1},{through:now+1}]) {
    env.BILLING_REVIEW=JSON.stringify({...report,...patch});
    assert.equal((await health("owner")).billing,null);
  }
});

test("document time joins accepted events, honors report boundaries, and only enriches owner traces", async () => {
  const at=Date.now(), rows=[], trace=id();
  const env={...staging(), TABLE:week(at), COLLECT:"1", STREAM:{send:async batch=>rows.push(...batch)}};
  const row=(document,attrs)=>({
    document, schema_version:1, name:"reader.active", phase:"point", visibility:"visible",
    event_id:id(), span_id:id(16), trace_id:trace, interaction_id:trace, occurred_at_ms:at, ...attrs,
  });
  const batch=[row("M-i:280",{active_ms:8000}),row("M-i:280",{name:"narration.window",advanced_ms:3000,intended_ms:5000,stalled_ms:2000}),
    row("Dhp:4",{active_ms:500}),row("private user note",{active_ms:1000})];
  for(let i=0;i<2;i++) assert.equal((await worker.fetch(request("reader",batch),env)).status,202);
  assert.equal(rows.length,8);
  assert.ok(rows.every(r=>!Object.hasOwn(r,"document")));
  const query=async (role,spec={},path="query")=>analytics(request("api/analytics/"+path,{window:"1h",...spec}),
    env,role,at+600000,async()=>({rows,bytes:1}));
  const report=await (await query("analyst")).json();
  assert.deepEqual(report.documents.items.map(d=>[d.code,d.reading,d.listening]),[["MN 10",8000,3000],["DHP 1-20",500,0]]);
  assert.equal(report.documents.unattributed,1);
  assert.deepEqual((await (await query("analyst",{release:"other"})).json()).documents.items,[]);
  const detail=await (await query("owner",{trace},"trace")).json();
  assert.equal(detail.rows.find(r=>r.active_ms===8000).document.code,"MN 10");
  assert.ok(!JSON.stringify(detail).includes("private user note"));
  assert.equal((await query("analyst",{trace},"trace")).status,403);
});
