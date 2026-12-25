import { operation } from "./manual.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import worker, { forward } from "./worker.mjs";
import { production } from "../rollout/production.mjs";
import { week, weeklyBucket } from "./rotation.mjs";
import { countryHeaders } from "./country.mjs";

const cutoff = Date.parse("2027-02-01T00:00:00Z");
const start = cutoff - 6 * 604800000;
const rollout = {
  start,
  now: cutoff - 1000,
  through: new Date(cutoff).toISOString(),
  projectedCents: 150,
  expiresOn: "2027-02-02T00:00:00Z",
  history: [{ build: "abcdef1234567890", at: cutoff - 2000 }],
  tables: [
    {
      table: week(cutoff - 1),
      bucket: weeklyBucket("production", week(cutoff - 1)),
      stream: "s",
      pipeline: "p",
      catalog: "c",
      sink: "k",
    },
  ],
};

test("the last authorized millisecond admits intake, then even a spare stream cannot extend collection", async (t) => {
  const { intake, reader } = production(rollout);
  assert.equal(+intake.COLLECT_UNTIL, cutoff);
  assert.equal(+reader.COLLECT_UNTIL, cutoff);
  const early = production({
    ...rollout,
    expiresOn: new Date(cutoff - 500).toISOString(),
  });
  assert.equal(+early.intake.COLLECT_UNTIL, cutoff - 500);
  const rows = [],
    writes = [],
    pending = [];
  const ctx = { waitUntil: (p) => pending.push(p) };
  const stream = { send: async (batch) => rows.push(...batch) };
  const state = new Map();
  const env = {
    ...intake,
    STREAM: stream,
    NEXT_STREAM: stream,
    NEXT_TABLE: week(cutoff),
    STATE: {
      async get(k) {
        return state.get(k);
      },
      async put(k, v) {
        state.set(k, { etag: "test", json: async () => JSON.parse(v) });
        writes.push(k);
        return { etag: "test" };
      },
    },
  };
  t.mock.timers.enable({ apis: ["Date"], now: cutoff - 1 });
  const country = () =>
    new Request("https://ingest/country", {
      method: "POST",
      headers: countryHeaders({ cf: { country: "CA" } }, env),
    });
  assert.equal((await worker.fetch(country(), env, ctx)).status, 202);
  worker.scheduled({}, env, ctx);
  await Promise.all(pending);
  assert.ok(writes.some((k) => k.startsWith("geography/")));
  assert.deepEqual(rows.map((r) => r.name).sort(), [
    "release.published",
    "telemetry.probe",
  ]);
  rows.length = writes.length = pending.length = 0;
  t.mock.timers.tick(1);
  for (const path of [
    "country",
    "reader",
    "audio",
    "feedback",
    "association",
  ]) {
    const req =
      path === "country"
        ? country()
        : new Request("https://ingest/" + path, { method: "POST", body: "[]" });
    assert.equal((await worker.fetch(req, env, ctx)).status, 410);
  }
  for (const suffix of ["", "?association", "?country"]) {
    assert.equal(
      (
        await forward(
          new Request("https://reader.invalid/api/telemetry" + suffix),
          reader,
        )
      ).status,
      410,
    );
  }
  worker.scheduled({}, env, ctx);
  await Promise.all(pending);
  assert.deepEqual(rows, []);
  assert.deepEqual(writes, []);
  for (const invalid of [
    undefined,
    "",
    "Infinity",
    "2027-02-02",
    cutoff + 1000,
  ]) {
    assert.equal(
      (await worker.fetch(country(), { ...env, COLLECT_UNTIL: invalid }, ctx))
        .status,
      410,
    );
  }
});

test("manual spans respect stops at start, completion and after signing", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: cutoff - 3 });
  let sent = 0;
  const pending = [];
  const env = {
    ...production(rollout).reader,
    OBS_JOB_KEY: "local fixture",
    TELEMETRY: {
      async fetch() {
        sent++;
        return new Response(null);
      },
    },
  };
  const startSpan = () =>
    operation(
      env,
      { waitUntil: (p) => pending.push(p) },
      "audio",
      "delivery",
      null,
      "job",
    );
  startSpan()("ok");
  await Promise.all(pending);
  assert.equal(sent, 1);
  const late = startSpan();
  env.PROJECTED_CENTS = "450";
  startSpan()("ok");
  env.PROJECTED_CENTS = "150";
  startSpan()("ok");
  t.mock.timers.tick(3);
  late("ok");
  startSpan()("ok");
  await Promise.all(pending);
  assert.equal(pending.length, 2);
  assert.equal(sent, 1);
});
