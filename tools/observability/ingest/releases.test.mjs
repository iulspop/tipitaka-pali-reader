import test from "node:test";
import assert from "node:assert/strict";
import { recordRelease } from "../contracts/record-release.mjs";
import { uniqueEvents } from "../queries/analysis.mjs";
import { week } from "./rotation.mjs";
import { publishReleases, ingest } from "./worker.mjs";

function fixture() {
  const now = Date.now(),
    a = "a".repeat(16),
    b = "b".repeat(16);
  const releases = [
    { build: a, at: now - 1800000 },
    { build: b, at: now - 1200000 },
    { build: a, at: now - 600000, rollback: true },
  ];
  const rows = [],
    memory = new Map();
  const env = {
    STAGE: "staging",
    PROJECTED_CENTS: "0",
    COLLECT: "1",
    RELEASE_EVENTS: "1",
    TABLE: week(now),
    READER_DEPLOYMENTS: JSON.stringify(releases),
    STREAM: { send: async (batch) => rows.push(...batch) },
    STATE: {
      get: async (k) => (memory.has(k) ? new Response(memory.get(k)) : null),
      put: async (k, v) => {
        memory.set(k, v);
        return { etag: "test" };
      },
    },
  };
  return { now, env, rows, releases };
}

test("publish and rollback use only trusted metadata, never the public or service input", async () => {
  const { env, now, rows, releases } = fixture();
  const [a, b] = releases;
  let history = [];
  for (const d of releases) {
    const html = 'const build = "' + d.build + '"';
    const stamp = new Date(d.at).toISOString();
    const action = d.rollback ? "rollback" : "publish";
    history = recordRelease(history, html, stamp, action);
    assert.deepEqual(recordRelease(history, html, stamp, action), history);
  }
  assert.throws(
    () =>
      recordRelease(
        [],
        'const build = "' + b.build + '"',
        new Date(now).toISOString(),
        "rollback",
      ),
    /Unknown/,
  );
  assert.equal(await publishReleases(env, now), 3);
  assert.equal(await publishReleases(env, now), 0);
  assert.deepEqual(
    rows.map((r) => [r.release, r.release_action]),
    [
      [a.build, "publish"],
      [b.build, "publish"],
      [a.build, "rollback"],
    ],
  );
  for (const row of rows) {
    assert.equal(row.name, "release.published");
    assert.equal(row.producer, "deployment");
    assert.equal(row.received_at_ms, now);
    assert.equal(row.environment, "staging");
  }
  const {
    schema_version,
    name,
    phase,
    trace_id,
    event_id,
    interaction_id,
    span_id,
    release_action,
  } = rows[0];
  const forged = {
    schema_version,
    name,
    phase,
    trace_id,
    event_id,
    interaction_id,
    span_id,
    release_action,
    occurred_at_ms: now,
  };
  for (const source of ["reader", "audio", "feedback", "deployment"]) {
    const req = new Request("https://ingest/" + source, {
      method: "POST",
      body: JSON.stringify([forged]),
    });
    assert.equal(
      (await ingest(req, env)).status,
      source === "deployment" ? 404 : 400,
    );
  }
  assert.equal(rows.length, 3);
});

test("release retries preserve IDs, respect budget, and exclude future or expired builds", async () => {
  const { env, now, rows, releases } = fixture();
  for (const patch of [
    { RELEASE_EVENTS: "0" },
    { COLLECT: "0" },
    { PROJECTED_CENTS: 400 },
  ])
    assert.equal(await publishReleases({ ...env, ...patch }, now), 0);
  env.READER_DEPLOYMENTS = [
    { ...releases[0], at: now - 8 * 86400000 },
    ...releases,
    { ...releases[1], at: now + 1 },
  ];
  const send = env.STREAM.send;
  env.STREAM.send = async (batch) => {
    await send(batch);
    throw Error("lost response");
  };
  await assert.rejects(publishReleases(env, now), /lost response/);
  env.STREAM.send = send;
  assert.equal(await publishReleases(env, now), 3);
  assert.equal(rows.length, 6);
  assert.equal(uniqueEvents(rows).length, 3);
  assert.equal(await publishReleases(env, now + 1), 1);
});

test("staging binds a confirmed rollback to both Workers and rejects mismatched releases", async () => {
  const { bindHistory } = await import("../fixtures/reader-release.mjs");
  const { releases, now } = fixture();
  const worker = (name) => ({
    name: name + "-staging",
    vars: { STAGE: "staging" },
  });
  const workers = { admin: worker("admin"), intake: worker("intake") };
  const build = releases.at(-1).build;
  assert.throws(
    () => bindHistory(workers, build, releases.slice(0, 2), now),
    /confirmed/,
  );
  assert.throws(
    () => bindHistory(workers, build, releases, releases.at(-1).at - 1),
    /confirmed/,
  );
  bindHistory(workers, build, releases, now);
  const history = workers.admin.vars.READER_DEPLOYMENTS;
  assert.equal(history, workers.intake.vars.READER_DEPLOYMENTS);
  assert.deepEqual(JSON.parse(history).at(-1), releases.at(-1));
  workers.admin.vars.STAGE = "production";
  assert.throws(() => bindHistory(workers, build, releases, now), /Staging/);
});
