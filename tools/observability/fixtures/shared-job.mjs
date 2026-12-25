// The audio Worker test supplies the actual job, recording and admissions.
// Each listener runs the manual reader bridge with a simulated playback clock.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { Script } from "node:vm";
import { loadWeeks } from "./weekly-sqlite.mjs";
import { forward, ingest } from "../ingest/worker.mjs";
import { analytics, week } from "../queries/basin.mjs";

export function sharedJob(t) {
  const code = new Script(
    readFileSync(new URL("../reader.js", import.meta.url), "utf8"),
  );
  const rows = [],
    uploads = [],
    state = new Map();
  const origin = "https://fixture.invalid";
  const env = {
    STAGE: "test",
    RELEASE: "local",
    COLLECT: "1",
    QUERY: "1",
    SQL_TOKEN: "offline",
    ACCOUNT: "offline",
    BUCKET: "offline",
    MAX_TABLE_BYTES: 1e7,
    TABLE: week(Date.now()),
    STREAM: {
      async send(batch) {
        rows.push(...batch);
      },
    },
    STATE: {
      async get(k) {
        return state.has(k) ? new Response(state.get(k)) : null;
      },
      async put(k, v) {
        state.set(k, v);
        return { etag: "fixture" };
      },
    },
    OBS_LIMIT: { limit: async () => ({ success: true }) },
    TELEMETRY: {
      fetch: (url, init) =>
        ingest(new Request(url, { ...init, duplex: "half" }), env),
    },
  };
  env.NEXT_TABLE = week(Date.now() + 7 * 86400000);
  env.NEXT_STREAM = env.STREAM;
  const clients = Array.from({ length: 100 }, (_, i) => {
    let clock = 0;
    const handlers = {},
      window = {};
    code.runInNewContext({
      window,
      crypto,
      AbortController,
      document: { head: { hasAttribute: () => true }, hidden: false },
      navigator: { userAgent: "Safari" },
      performance: { now: () => clock },
      addEventListener: (key, fn) => (handlers[key] = fn),
      localStorage: { getItem: () => "yes" },
      // Deliver batches explicitly via the pagehide flush.
      setTimeout: () => 0,
      clearTimeout: () => {},
      fetch: async (path, init) => {
        const req = new Request(origin + path, {
          ...init,
          headers: { ...init.headers, Origin: origin },
        });
        const send = forward(req, env);
        uploads.push(send);
        return send;
      },
    });
    const run = window.tprObserve;
    const token = run(
      "begin",
      "narration.start",
      JSON.stringify({
        requested_voice: "george",
        entry_point: i % 2 ? "play" : "selection",
        language_mode: ["pali", "english", "interleaved"][i % 3],
      }),
    );
    const header = run("header", token);
    assert.equal(header.split("-")[1], token);
    return {
      token,
      header,
      flush: handlers.pagehide,
      finish(retry) {
        const outcome =
          i < 85
            ? "success"
            : i < 90
              ? "fallback"
              : i < 95
                ? "cancel"
                : "unknown";
        clock = i >= 80 && i < 85 ? 16000 : retry ? 4400 : 1400;
        const fields = { outcome, cache_layer: "miss", codec: "opus" };
        if (outcome === "success") fields.delivered_voice = "george";
        if (outcome === "fallback") fields.error_code = "denied";
        run("end", token, JSON.stringify(fields));
        run("end", token, '{"outcome":"failure"}');
        handlers.pagehide();
      },
    };
  });

  return {
    clients,
    async start() {
      for (const client of clients) client.flush();
      assert.equal(uploads.length, 100);
      for (const res of await Promise.all(uploads.splice(0)))
        assert.equal(res.status, 202);
      assert.equal(rows.filter((r) => r.phase === "start").length, 100);
    },
    async verify(events, retry) {
      const attempts = retry ? 2 : 1;
      for (const client of clients) client.finish(retry);
      assert.equal(uploads.length, 100);
      for (const res of await Promise.all(uploads))
        assert.equal(res.status, 202);
      for (let i = 0; i < events.length; i += 20) {
        const res = await ingest(
          new Request("https://ingest/audio", {
            method: "POST",
            body: JSON.stringify(events.slice(i, i + 20)),
          }),
          env,
        );
        assert.equal(res.status, 202);
      }
      const starts = rows.filter(
        (r) => r.name === "narration.start" && r.phase === "start",
      );
      assert.equal(new Set(starts.map((r) => r.session_id)).size, 100);
      assert.equal(rows.filter((r) => r.phase === "finish").length, 100);
      // Replay one delivered terminal as a pipeline retry.
      rows.push(rows.find((r) => r.phase === "finish"));
      rows.push(rows.find((r) => r.charge_state === "reported"));
      const now = Date.now() + 1200000;
      const db = new DatabaseSync(":memory:");
      const names = [...new Set([week(now - 3600000), week(now)])];
      env.TABLES = names.join(",");
      loadWeeks(db, names, rows);
      const sql = t.mock.method(globalThis, "fetch", async (url, opts) => {
        assert.equal(
          url,
          "https://api.sql.cloudflarestorage.com/api/v1/accounts/offline/basin-sql/query/offline",
        );
        const statement = JSON.parse(opts.body).query;
        assert.match(statement, /^SELECT /);
        const records = db.prepare(statement).all();
        // Ensure the SQL itself keeps unrelated admissions out of each trace.
        if (statement.includes("job_ref IN"))
          assert.equal(
            records.filter((r) => r.name === "audio.admit").length,
            1,
          );
        return Response.json({
          success: true,
          result: { rows: records },
        });
      });
      try {
        const ask = async (path, spec, role) => {
          const response = await analytics(
            new Request(origin + "/api/analytics/" + path, {
              method: "POST",
              body: JSON.stringify({ window: "1h", ...spec }),
            }),
            env,
            role,
            now,
          );
          assert.equal(response.status, 200);
          return response.json();
        };
        const report = await ask(
          "query",
          { journey: "narration.start", group_by: ["language_mode"] },
          "analyst",
        );
        const s = report.indicators.find((r) => r.name === "narration.start");
        assert.deepEqual(
          [s.good, s.bad, s.unknown, s.excluded, s.n],
          [80, 10, 5, 5, 95],
        );
        assert.equal(report.health.duplicates, 2);
        assert.equal(report.outcomes.fallback, 5);
        assert.equal(report.activity["generation.attempt"], attempts);
        assert.equal(report.activity["generation.settled"], attempts);
        assert.equal(
          report.breakdown.find((r) => r.name === "generation.settled")?.total,
          1,
        );
        assert.deepEqual(report.generation, {
          jobs: 1,
          reported: 1,
          repeated: 0,
          retried: Number(retry),
          unresolved: 0,
          unlinked: 0,
        });
        const deliveries = report.breakdown.filter(
          (r) => r.name === "audio.deliver",
        );
        assert.ok(deliveries.some((r) => r.value === "hit"));
        assert.ok(deliveries.some((r) => r.value === "r2"));
        assert.ok(deliveries.reduce((total, r) => total + r.total, 0) >= 100);
        assert.equal(report.activity["audio.admit"], 100);
        assert.equal(report.activity["selection.action"], 50);
        assert.equal(report.groups.length, 3);
        assert.deepEqual(report.examples, []);
        assert.ok(!JSON.stringify(report).includes(clients[0].token));
        for (const client of clients) {
          const trace = await ask("trace", { trace: client.token }, "owner");
          const count = (name) =>
            trace.rows.filter((r) => r.name === name).length;
          assert.equal(count("generation.attempt"), attempts);
          assert.equal(count("generation.settled"), attempts);
          assert.deepEqual(
            trace.rows
              .filter((r) => r.name === "generation.settled")
              .map((r) => [r.retry_count, r.charge_state]),
            retry
              ? [
                  [0, "rejected"],
                  [1, "reported"],
                ]
              : [[0, "reported"]],
          );
          for (const stage of ["audio.publish", "audio.encode"]) {
            assert.ok(
              trace.rows.some(
                (r) =>
                  r.name === stage &&
                  r.outcome === "success" &&
                  r.artifact_state === "published",
              ),
              stage,
            );
          }
          assert.equal(count("audio.deliver"), 1);
          const delivery = trace.rows.find((r) => r.name === "audio.deliver");
          assert.equal(delivery.linked_span_id, client.header.split("-")[2]);
          assert.equal(delivery.outcome, "success");
          assert.equal(delivery.status_class, "2xx");
          assert.ok(["r2", "hit"].includes(delivery.cache_layer));
          assert.equal(count("audio.admit"), 1);
          const admission = trace.rows.find((r) => r.name === "audio.admit");
          assert.equal(admission.linked_span_id, client.header.split("-")[2]);
          assert.equal(admission.trace_job, 1);
          assert.equal(delivery.trace_job, undefined);
          assert.ok(trace.rows.filter(r => r.name.startsWith("generation."))
            .every(r => r.trace_job === admission.trace_job));
          assert.equal(count("narration.start"), 2);
          for (const row of trace.rows) {
            assert.ok(!row.session_id && !row.job_ref);
            if (row.origin === "reader")
              assert.equal(row.trace_id, client.token);
            if (row.linked_trace_id)
              assert.equal(row.linked_trace_id, client.token);
          }
        }
      } finally {
        sql.mock.restore();
        db.close();
      }
    },
  };
}
