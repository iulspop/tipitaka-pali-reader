// Replay intercepted browser requests through the real Worker entry points.
// Everything here is ephemeral. No external fetches, buckets or streams.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { forward, ingest } from "../ingest/worker.mjs";
import { week } from "../ingest/rotation.mjs";
import { associations } from "../ingest/association.mjs";
import {
  updateGrowthDay,
  publishGrowth,
  readGrowth,
} from "../queries/growth.mjs";
import { loadWeeks } from "./weekly-sqlite.mjs";

const day = 86400000;

export async function stagedClips(build, requests) {
  const objects = new Map(),
    sent = [],
    expected = new Map();
  const now = Date.now(),
    table = week(now);
  const env = {
    STAGE: "staging",
    PROJECTED_CENTS: "0",
    GROWTH: "1",
    COLLECT: "1",
    BROWSER_SECRET: crypto.randomUUID(),
    READER_DEPLOYMENTS: [{ build, at: now - 3600000 }],
    TABLE: table,
    NEXT_TABLE: week(now + day * 7),
    OBS_LIMIT: { limit: async () => ({ success: true }) },
    TELEMETRY: {
      fetch: (url, options) =>
        ingest(new Request(url, { ...options, duplex: "half" }), env),
    },
    STREAM: { send: async (rows) => sent.push(...rows) },
    STATE: {
      get: async (key) =>
        objects.has(key) ? new Response(objects.get(key)) : null,
      put: async (key, value) => {
        objects.set(key, value);
        return true;
      },
      list: async ({ prefix }) => ({
        objects: [...objects.keys()]
          .filter((key) => key.startsWith(prefix))
          .map((key) => ({ key })),
      }),
      delete: async (keys) => keys.forEach((key) => objects.delete(key)),
    },
  };
  env.NEXT_STREAM = env.STREAM;
  for (const req of requests) {
    const url = new URL(req.url());
    assert.equal(url.origin, "https://tipitakapalireader.org");
    assert.equal(url.pathname, "/api/telemetry");
    assert.ok(["", "?association"].includes(url.search));
    assert.equal(req.method(), "POST");
    assert.ok(!req.headers().referer && !req.headers().cookie);
    if (!url.search)
      for (const e of req.postDataJSON()) {
        if (e.name.startsWith("clip."))
          expected.set(e.event_id, [e.name, e.phase, e.outcome ?? null]);
      }
    const response = await forward(
      new Request(url, {
        method: "POST",
        headers: req.headers(),
        body: req.postData(),
      }),
      env,
    );
    assert.equal(
      response.status,
      202,
      "Staging intake " + (url.search || "events"),
    );
    assert.ok(!response.headers.has("X-TPR-Partial"));
  }
  assert.ok(expected.size);
  assert.ok(sent.every((row) => row.release === build));
  const db = new DatabaseSync(":memory:");
  let rows;
  try {
    const tables = [...new Set(sent.map((row) => week(row.received_at_ms)))];
    loadWeeks(db, tables, sent);
    const source = tables
      .map((t) => "SELECT * FROM tpr." + t)
      .join(" UNION ALL ");
    const days = sent.map((row) => row.received_day).sort();
    const tally = db
      .prepare(
        `SELECT name,phase,outcome,COUNT(DISTINCT event_id) AS n
      FROM (${source}) WHERE environment='staging' AND origin='reader'
      AND producer='reader' AND name LIKE 'clip.%' AND received_day BETWEEN ? AND ?
      GROUP BY name,phase,outcome`,
      )
      .all(days[0], days.at(-1));
    const wanted = new Map();
    for (const fields of expected.values()) {
      const key = JSON.stringify(fields);
      wanted.set(key, (wanted.get(key) ?? 0) + 1);
    }
    assert.deepEqual(
      new Map(
        tally.map(({ name, phase, outcome, n }) => [
          JSON.stringify([name, phase, outcome]),
          n,
        ]),
      ),
      wanted,
    );
    rows = db.prepare(source).all();
    const observed = new Map(
      rows
        .filter((r) => r.name.startsWith("clip."))
        .map((r) => [r.event_id, [r.name, r.phase, r.outcome]]),
    );
    assert.deepEqual(observed, expected);
  } finally {
    db.close();
  }
  const landing = rows.find((r) => r.name === "clip.landing");
  const from = Math.floor((landing ?? rows[0]).occurred_at_ms / day) * day;
  const links = await associations(env.STATE, from, rows);
  assert.equal(
    links.length,
    new Set(rows.map((r) => r.session_id)).size,
    "Missing session association",
  );
  const clock = from + day + 7200000;
  await updateGrowthDay(
    env,
    new Date(from).toISOString().slice(0, 10),
    rows,
    links,
    clock,
  );
  await publishGrowth(env, clock);
  const result = await readGrowth(env);
  assert.equal(result.clips.unmapped, 0);
  assert.equal(result.clips.pending, 0);
  return result.clips;
}
