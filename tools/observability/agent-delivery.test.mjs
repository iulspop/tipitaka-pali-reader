import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { classify, valid } from "./contracts/agent-delivery.mjs";
import { ingest, body } from "./ingest/worker.mjs";
import {
  admit,
  bucket,
  slot,
  day,
  maintain,
  delivery,
  summarize,
} from "./queries/agent-delivery.mjs";
import { acceptable, agentReport, snapshot } from "./queries/agent-reports.mjs";
function fixture() {
  const sql = new DatabaseSync(":memory:");
  const schema = readFileSync(
    new URL("./contracts/agent-delivery.sql", import.meta.url),
    "utf8",
  );
  sql.exec(schema);
  sql.exec(schema);
  const db = {
    prepare(query) {
      const stmt = sql.prepare(query);
      return {
        bind(...args) {
          return {
            run: async () => stmt.run(...args),
            all: async () => ({ results: stmt.all(...args) }),
          };
        },
      };
    },
    batch: async (operations) => Promise.all(operations.map((op) => op.all())),
  };
  const env = {
    AGENT_DB: db,
    AGENT_RETENTION: "approved",
    AGENT_TELEMETRY: "on",
    AGENT_SECRET: "s".repeat(32),
    AGENT_RELEASE: "a".repeat(16),
    COLLECT: "1",
    PROJECTED_CENTS: "100",
    STATE: {},
  };
  return { sql, db, env };
}
test("agent producer, private admission, aggregate counters, retention", async () => {
  const { sql, db, env } = fixture(),
    now = bucket(Date.now()),
    release = env.AGENT_RELEASE;
  const make = (status = 200, method = "GET", format = "text/markdown") =>
    classify(
      new Request("https://example.test/text/private?sel=private", {
        method,
        headers: { "User-Agent": "private" },
      }),
      new Response(status === 304 ? null : "private", {
        status,
        headers: { "Content-Type": format },
      }),
      now,
      release,
    );
  const send = (event, auth = true) =>
    new Request("https://internal/agent-delivery", {
      method: "POST",
      headers: auth ? { authorization: "Bearer " + env.AGENT_SECRET } : {},
      body: JSON.stringify(event),
    });
  const accept = async (event, settings = env) =>
    (await admit(send(event), settings, now - slot, body, async () => true))
      .status;
  const md = make();
  assert(valid(md, release));
  assert(!JSON.stringify(md).includes("private"));
  assert.equal(
    classify(
      new Request("https://site/read/x", { headers: { "X-TPR-Probe": "1" } }),
      new Response(),
      now,
      release,
    ),
    undefined,
  );
  assert.equal((await ingest(send(md, false), env)).status, 403);
  for (const bad of [
    { url: "private" },
    { outcome: "OK" },
    { method: "POST" },
    { release: "123" },
  ])
    assert.equal(await accept({ ...md, ...bad }), 400);
  for (const forecast of ["350", "400", "450", "-1", "", undefined])
    assert.equal(await accept(md, { ...env, PROJECTED_CENTS: forecast }), 403);
  assert.equal((await delivery(env, "1h", now)).state, "missing");
  for (let i = 12; i > 1; i--) await maintain(env, now - i * slot, true);
  assert.equal((await delivery(env, "1h", now)).state, "delayed");
  await maintain(env, now - slot, true);
  assert.equal((await delivery(env, "1h", now)).state, "empty");
  for (const row of [
    md,
    md,
    make(200, "GET", "application/json"),
    make(409),
    make(200, "HEAD"),
  ])
    assert.equal(await accept(row), 202);
  const ok = await delivery(env, "1h", now);
  assert.equal(ok.state, "complete");
  assert.deepEqual(summarize(ok.rows), { requests: 4, text: 3, bodies: 2 });
  for (const status of [304, 302, 403, 429, 503])
    assert.equal(await accept(make(status)), 202);
  assert.equal(summarize((await delivery(env, "1h", now)).rows).requests, 9);
  sql.exec("DELETE FROM agent_intervals WHERE bucket=" + (now - 4 * slot));
  assert.equal((await delivery(env, "1h", now)).state, "partial");
  assert(
    !acceptable("checks", [
      { id: "private", result: "pass", evidence: "other" },
    ]),
  );
  await snapshot(db, "checks", release, "1h", now, [
    { id: "root-183", result: "pass", evidence: "other" },
  ]);
  const probes = [
    "support",
    "registration",
    "execution",
    "citation",
    "selection",
    "fallback",
    "assistant",
  ].map((name) => ({
    id: "wm-" + name,
    result: name === "assistant" ? "pending" : "pass",
  }));
  assert(!acceptable("webmcp", probes.slice(1)));
  assert(!acceptable("webmcp", [...probes.slice(1), probes[1]]));
  assert(
    !acceptable(
      "webmcp",
      probes.map((r) => ({ ...r, quote: "private" })),
    ),
  );
  await snapshot(db, "webmcp", release, "1h", now, probes);
  assert.deepEqual(
    (await agentReport(env, "1h", now)).sources.webmcp.rows,
    probes,
  );
  assert.equal(
    (await agentReport(env, "1h", now + day)).sources.webmcp.state,
    "delayed",
  );
  assert.equal(
    (await agentReport(env, "1h", now)).sources.checks.state,
    "complete",
  );
  assert.equal(
    (await agentReport(env, "1h", now + day)).sources.checks.state,
    "delayed",
  );
  const size = (table) =>
    sql.prepare("SELECT COUNT(*) AS n FROM " + table).get().n;
  await maintain(env, now + 7 * day, false);
  assert.equal(size("agent_receipts"), 0);
  assert(size("agent_totals") > 0);
  await maintain(env, now + 35 * day, false);
  for (const table of ["agent_totals", "agent_reports", "agent_intervals"])
    assert.equal(size(table), 0);
});

test("agent categories use only bounded labels and never retain headers", async () => {
  const { env, sql } = fixture(),
    now = bucket(Date.now());
  env.AGENT_SIGNALS = "on";
  const make = (headers, cf = {}) => {
    const req = new Request(
      "https://tipitakapalireader.org/read/mn10?sel=private",
      { headers },
    );
    Object.defineProperty(req, "cf", { value: cf });
    return classify(req, new Response("private"), now, env.AGENT_RELEASE);
  };
  for (const k of ["DNT", "Sec-GPC", "X-TPR-WebMCP", "X-TPR-Probe"])
    assert.equal(make({ [k]: "1" }), undefined);
  const bot = make({
    "user-agent": "ChatGPT-User/1.0",
    referer: "https://chatgpt.com/private",
  });
  assert.equal(bot.trust, "claimed");
  assert.equal(bot.purpose, "Retrieval");
  const verified = make(
    { "user-agent": "Googlebot/2.1" },
    { botManagement: { verifiedBot: true } },
  );
  assert.equal(verified.trust, "verified");
  const ref = make({ referer: "https://claude.ai/private/path" });
  assert.equal(ref.operator, "Anthropic");
  assert.equal(ref.trust, "referral");
  assert.equal(
    make({ referer: "https://claude.ai.example.com/" }).trust,
    "none",
  );
  assert.equal(
    make({ referer: "https://claude.ai/", "sec-purpose": "prefetch" }).trust,
    "none",
  );
  await maintain(env, now - slot, true);
  for (const event of [bot, bot, verified, ref, make({})]) {
    assert(!JSON.stringify(event).includes("private"));
    const req = new Request("https://internal/agent-delivery", {
      method: "POST",
      headers: { authorization: "Bearer " + env.AGENT_SECRET },
      body: JSON.stringify(event),
    });
    assert.equal(
      (await admit(req, env, now - slot, body, async () => true)).status,
      202,
    );
  }
  for (const win of ["1h", "24h", "7d", "28d"]) {
    const { sources } = await agentReport(env, win, now);
    assert.equal(sources.edge.state, "partial");
    for (const row of [...sources.edge.rows, ...sources.delivery.rows])
      assert.equal(row.at % sources.delivery.step, 0);
    assert.equal(sources.edge.rows.length, 2);
    assert.equal(
      sources.edge.rows.reduce((s, r) => s + r.n, 0),
      2,
    );
    assert.deepEqual(sources.referrals.rows, [{ operator: "Anthropic", n: 1 }]);
    assert.equal(summarize(sources.delivery.rows).requests, 4);
  }
  await maintain(env, now + day * 35, false);
  assert.equal(
    sql.prepare("SELECT count(*) AS n FROM agent_signals").get().n,
    0,
  );
});

test("scheduled agent checks use marked requests and retain actual failures", async () => {
  const { scheduledAgents } = await import("./ingest/agent-probes.mjs");
  const { env } = fixture(),
    now = bucket(Date.now());
  let calls = 0;
  const send = async (url, opts) => {
    assert.equal(new URL(url).origin, "https://tipitakapalireader.org");
    assert.equal(opts.headers["X-TPR-Probe"], "1");
    calls++;
    return new Response(null, { status: 503 });
  };
  env.PROBES = "1";
  await scheduledAgents({ ...env, PROJECTED_CENTS: "350" }, now, send);
  assert.equal(calls, 0);
  await scheduledAgents(env, now, send);
  assert(calls > 0);
  const { sources } = await agentReport(env, "28d", now);
  assert.equal(sources.checks.rows.length, 12);
  assert(sources.checks.rows.every((r) => r.result === "fail"));
  assert.equal(sources.readiness.rows.length, 4);
  assert(sources.readiness.rows.every((r) => r.result === "fail"));
  assert.equal(sources.webmcp, undefined);
});
