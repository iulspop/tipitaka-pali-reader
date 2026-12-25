import test from "node:test";
import assert from "node:assert/strict";
import { dailyResearch } from "./research.mjs";

const creds = { clientId: "daily.access", secret: "fixture-only" };
const to = Date.UTC(2026, 11, 23);
const now = to + 3 * 3600000;
const indicator = {
  name: "reader.start",
  release: "mixed",
  n: 10,
  good: 7,
  bad: 2,
  unknown: 1,
};
const snapshot = {
  environment: "production",
  version: 1,
  queryId: crypto.randomUUID(),
  from: to - 86400000,
  to,
  indicators: [indicator],
  fresh: false,
  suppressed: 5,
  pending: null,
};
test("one fixed Access request emits only the approved daily counts and caveats", async () => {
  let calls = 0;
  const report = await dailyResearch(
    creds,
    async (url, init) => {
      calls++;
      assert.equal(
        url,
        "https://admin.tipitakapalireader.org/api/research/query",
      );
      assert.equal(init.redirect, "error");
      assert.equal(init.credentials, "omit");
      assert.equal(init.method, "POST");
      assert.equal(init.headers["CF-Access-Client-Id"], creds.clientId);
      assert.equal(init.headers["CF-Access-Client-Secret"], creds.secret);
      assert.deepEqual(JSON.parse(init.body), { window: "24h" });
      return Response.json({
        ...snapshot,
        trace_id: "private",
        indicators: [{ ...indicator, alias: "private" }],
      });
    },
    now,
  );
  assert.equal(calls, 1);
  assert.doesNotMatch(JSON.stringify(report), /private|fixture-only/);
  const [row] = report.findings;
  assert.equal(row.numerator, 7);
  assert.equal(row.denominator, 10);
  assert.equal(row.coverage, 0.9);
  assert.equal(row.freshAtCapture, false);
  assert.match(row.followUp, /Reconcile/);
});
test("service client rejects other windows, forbidden metrics and invalid counts", async () => {
  for (const change of [
    { environment: "staging" },
    { to: to - 1 },
    { pending: 2 },
    { indicators: [indicator, indicator] },
    ...[
      { name: "feedback.send" },
      { release: "private" },
      { n: 4, good: 1 },
      { n: 11 },
    ].map((x) => ({ indicators: [{ ...indicator, ...x }] })),
  ])
    await assert.rejects(
      dailyResearch(
        creds,
        async () => Response.json({ ...snapshot, ...change }),
        now,
      ),
    );
  const quiet = await dailyResearch(
    creds,
    async () => Response.json({ ...snapshot, indicators: [] }),
    now,
  );
  assert.deepEqual(quiet.findings, []);
});
test("no automatic retries on denial, quota or outage", async () => {
  for (const status of [302, 403, 429, 503]) {
    let calls = 0;
    await assert.rejects(
      dailyResearch(
        creds,
        async () => {
          calls++;
          return new Response("private", { status });
        },
        now,
      ),
      new RegExp(String(status)),
    );
    assert.equal(calls, 1);
  }
});

import { researchInvocation } from "./research.mjs";
test("staging uses its own origin and never falls back to production credentials", async () => {
  const env = {
    TPR_RESEARCH_CLIENT_ID: creds.clientId,
    TPR_RESEARCH_CLIENT_SECRET: creds.secret,
  };
  const calls = [];
  const send = async (url, init) => {
    calls.push(url);
    assert.equal(init.headers["CF-Access-Client-Id"], "isolated.access");
    assert.equal(init.headers["CF-Access-Client-Secret"], "isolated");
    return Response.json({ ...snapshot, environment: "staging" });
  };
  const run = async (vars) => {
    const { credentials, stage } = researchInvocation(["--staging"], vars);
    return dailyResearch(credentials, send, now, stage);
  };
  await assert.rejects(run(env), /Missing/);
  await assert.rejects(
    dailyResearch(creds, send, now, "unknown"),
    /environment/,
  );
  assert.throws(() => researchInvocation(["--stage"], env));
  assert.throws(() => researchInvocation(["--staging", "--staging"], env));
  assert.equal(calls.length, 0);
  assert.deepEqual(researchInvocation([], env).credentials, creds);
  await run({
    ...env,
    TPR_STAGING_RESEARCH_CLIENT_ID: "isolated.access",
    TPR_STAGING_RESEARCH_CLIENT_SECRET: "isolated",
  });
  assert.deepEqual(calls, [
    "https://admin-staging.tipitakapalireader.org/api/research/query",
  ]);
});
