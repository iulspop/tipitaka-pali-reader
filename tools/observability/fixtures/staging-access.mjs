// Run a fresh compiled dashboard inside workerd. All external services are local fixtures.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { verifyReader } from "./reader-release.mjs";
import { clientRelease } from "../contracts/deployments.mjs";
import { stage } from "./staging.mjs";
import { loadWeeks } from "./weekly-sqlite.mjs";
import { fixtures } from "./synthetic.mjs";
import { week, weeklyBucket } from "../ingest/rotation.mjs";
import { rehearseRollback } from "./rollback.mjs";
import { researchHost } from "../contracts/research.mjs";
import { dailyResearch } from "../research.mjs";
import { finding } from "../queries/finding.mjs";

const { Miniflare, Response } = createRequire(
  new URL("../../audio/package.json", import.meta.url),
)("miniflare");
const root = await mkdtemp(join(tmpdir(), "tpr-staging-"));
const db = new DatabaseSync(":memory:");
let mf;
try {
  const build = await verifyReader("build/observability-pilot");
  const release = { build, at: Date.now() - 3600000, rollback: false };
  const { admin, reader, retention, intake } = await stage(root, [release]);
  assert.equal(clientRelease(intake.vars, build, Date.now()), build);
  assert.equal(clientRelease(intake.vars, build, release.at - 1), "unknown");
  const day = 86400000;
  const end = Math.floor((Date.now() - 3600000) / day) * day;
  const names = [...new Set([week(end - day - 3600000), week(end - day), week(end), week(Date.now())])];
  loadWeeks(db, names, [...fixtures(10, end)]);
  const origin = "https://" + researchHost("staging");
  const issuer = "https://fixture.cloudflareaccess.com";
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  function token(exp = 600, sub = "", audience = "fixture") {
    const payload =
      encode({ alg: "RS256", kid: "local" }) +
      "." +
      encode({
        type: "app",
        sub,
        ...(sub ? {} : { common_name: "daily.access" }),
        iss: issuer,
        aud: [audience].flat(),
        exp: Math.floor(Date.now() / 1000) + exp,
      });
    return (
      payload +
      "." +
      sign("RSA-SHA256", Buffer.from(payload), privateKey).toString("base64url")
    );
  }
  const account = "a".repeat(32), readId = "b".repeat(32), expiry = Date.now() + 3600000;
  let verifications = 0;
  let scans = 0,
    redirectKeys = true;
  const adminRoot = join(root, "admin");
  const settings = {
    name: admin.name,
    modulesRoot: adminRoot,
    modules: [
      admin.main,
      ...(await readdir(join(adminRoot, "assets")))
        .filter((f) => f.endsWith(".js"))
        .map((f) => "assets/" + f),
    ].map((path) => ({ type: "ESModule", path: join(adminRoot, path) })),
    compatibilityDate: "2026-07-30",
    compatibilityFlags: admin.compatibility_flags,
    bindings: {
      ...admin.vars,
      AGENTS: "1",
      MANAGE_FEEDBACK: "1",
      GEOGRAPHY: "1",
      QUERY: "1",
      PROJECTED_CENTS: "25",
      ADMIN_HOST: researchHost("staging"),
      ACCESS_ISSUER: issuer,
      ACCESS_AUD: "fixture",
      ACCESS_ROLES: JSON.stringify({
        "service:daily.access": "agent",
        "sub:desk": "support",
        "sub:owner": "owner",
        "sub:viewer": "analyst",
      }),
      ACCOUNT: account,
      SQL_TOKEN_ID: readId,
      SQL_TOKEN_EXPIRES: String(expiry),
      SQL_TOKEN: "fixture",
      TABLES: names.join(","),
      MAX_TABLE_BYTES: "10000000",
    },
    r2Buckets: Object.fromEntries(
      admin.r2_buckets.map((b) => [b.binding, b.bucket_name]),
    ),
    outboundService: async (req) => {
      if (req.url === issuer + "/cdn-cgi/access/certs" && redirectKeys)
        return Response.redirect("https://redirect.invalid/");
      if (req.url === issuer + "/cdn-cgi/access/certs")
        return Response.json({
          keys: [{ ...publicKey.export({ format: "jwk" }), kid: "local" }],
        });
      if (req.url === "https://api.cloudflare.com/client/v4/accounts/"+account+"/tokens/verify") {
        verifications++;
        assert.equal(req.headers.get("Authorization"),"Bearer fixture");
        return Response.json({success:true,result:{id:readId,status:"active",expires_on:new Date(expiry).toISOString()}});
      }
      const sql = (await req.json()).query;
      const table = sql.match(/^SELECT \* FROM tpr\.(events_\d{8}) /)?.[1];
      assert.ok(names.includes(table));
      assert.equal(
        req.url,
        "https://api.sql.cloudflarestorage.com/api/v1/accounts/"+account+"/basin-sql/query/" +
          weeklyBucket("staging", table),
      );
      scans++;
      return Response.json({
        success: true,
        result: { rows: db.prepare(sql).all() },
      });
    },
  };

  const companion = (config, dir, vars) => ({
    name: config.name,
    modules: true,
    modulesRoot: join(root, dir),
    scriptPath: join(root, dir, config.main),
    compatibilityDate: settings.compatibilityDate,
    r2Buckets: Object.fromEntries(
      config.r2_buckets.map((b) => [b.binding, b.bucket_name]),
    ),
    bindings: { ...config.vars, ...vars },
    outboundService: () => new Response(null, { status: 503 }),
  });
  const companions = [
    {
      ...companion(reader, "reader", {
        SUPPORT_LINKS: "1",
        COLLECT: "1",
        GEOGRAPHY: "1",
      }),
      serviceBindings: Object.fromEntries(
        reader.services.map((b) => [b.binding, b.service]),
      ),
      routes: ["reader.invalid/*"],
      ratelimits: Object.fromEntries(
        reader.ratelimits.map(({ name, ...limit }) => [name, limit]),
      ),
    },
    companion(retention, "retention", { CLEANUP: "1" }),
    companion(intake, "intake", {
      COLLECT: "1",
      GEOGRAPHY: "1",
      PROJECTED_CENTS: "25",
    }),
  ];
  mf = new Miniflare({ workers: [settings, ...companions] });
  const jwt = token();
  const query = (
    path = "analytics/query",
    credential = jwt,
    host = origin,
    input = { window: "24h" },
  ) =>
    mf.dispatchFetch(host + "/api/" + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Cf-Access-Jwt-Assertion": credential,
        Origin: host,
      },
      body: JSON.stringify(input),
    });
  for (const host of ["https://old.invalid", "https://direct.workers.dev"])
    assert.equal((await query("analytics/query", jwt, host)).status, 403);
  assert.equal((await query("analytics/query", token(-30))).status, 403);
  assert.equal((await query()).status, 403);
  redirectKeys = false;
  for (const path of [
    "analytics/trace",
    "analytics/support",
    "analytics/feedback",
    "books/retry",
    "review",
    "releases",
    "configure",
    "reconcile",
    "republish",
    "candidate",
  ])
    assert.equal((await query(path)).status, 403, path);
  assert.equal(scans, 0);
  const run = async () => {
    const result = await query();
    assert.equal(result.status, 200);
    return finding(await result.json(), {
      name: "narration.start",
      question: "Did George start within 15 seconds?",
      contraryEvidence: "Synthetic browser and cache attributes coincide.",
      followUp: "Compare warm and cold fixtures on each browser.",
    });
  };
  const first = await run();
  assert.equal(first.numerator, 400);
  assert.equal(first.denominator, 500);
  assert.deepEqual(await run(), first);
  let passes = scans;
  assert.ok(passes === 1 || passes === 2);
  assert.equal(
    (await (await mf.getR2Bucket("AUDIT", admin.name)).list()).objects.length,
    12,
  );

  // Exercise the actual edge → intake → shared R2 → dashboard path.
  // No Pipeline binding is provided to intake in this country-only test.
  const map = (credential) =>
    mf.dispatchFetch(origin + "/api/analytics/geography", {
      headers: { "Cf-Access-Jwt-Assertion": credential },
    });
  for (const credential of [jwt, token(600, "desk")])
    assert.equal((await map(credential)).status, 403);
  for (const country of ["CA", "IN", "CA", "CA", "CA", "CA"]) {
    const open = await mf.dispatchFetch(
      "https://reader.invalid/api/telemetry?country",
      {
        method: "POST",
        cf: { country },
        headers: {
          Origin: "https://reader.invalid",
          "Content-Type": "application/json",
        },
      },
    );
    assert.equal(open.status, 202);
  }
  const counters = await mf.getR2Bucket("STATE", admin.name);
  const pages = await counters.list({ prefix: "geography/v2/" });
  const totals = new Map();
  for (const { key } of pages.objects) {
    for (const [code, , opens] of await (await counters.get(key)).json())
      totals.set(code, (totals.get(code) || 0) + opens);
    await counters.delete(key);
  }
  assert.deepEqual(Object.fromEntries(totals), { CA: 5, IN: 1 });
  // Advance just the local counter fixture into a closed five-minute slot.
  const at = Date.now() - 600000;
  const slot = Math.floor((at % day) / 300000);
  await counters.put(
    "geography/v2/" + new Date(at).toISOString().slice(0, 10),
    JSON.stringify([...totals].map(([code, n]) => [code, slot, n])),
  );
  const view = await map(token(600, "viewer"));
  assert.equal(view.status, 200);
  assert.deepEqual(await view.json(), {
    countries: [{ code: "CA", opens: 5 }],
    suppressed: 1,
  });
  assert.equal(scans, passes);
  const trace = crypto.randomUUID().replaceAll("-", "");
  const dashboard = await query("analytics/query", token(600, "viewer"));
  assert.equal(dashboard.status, 200);
  assert.deepEqual((await dashboard.json()).deployments, [release]);
  passes = scans;
  const message = {
    action: "send",
    key: crypto.randomUUID(),
    id: crypto.randomUUID(),
    text: "synthetic feedback",
    media: {type: "audio/wav", data: "UklGRg=="},
    activity: [trace],
  };
  const sent = await mf.dispatchFetch("https://reader.invalid/api/feedback", {
    method: "POST",
    headers: {
      Origin: "https://reader.invalid",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(message),
  });
  assert.equal(sent.status, 201);
  assert.ok(!(await sent.text()).includes(trace));
  const desk = token(600, "desk");
  const support = async (input) => {
    const res = await query("analytics/support", desk, origin, input);
    assert.equal(res.status, 200);
    return res.json();
  };
  const { threads } = await support({});
  assert.equal(threads.length, 1);
  const thread = { thread: threads[0].thread };
  const [report] = (await support(thread)).rows;
  assert.deepEqual(report.refs, [trace]);
  assert.equal(report.attachment, undefined);
  const owner = token(600, "owner");
  // Re-open the same closed release and UTC interval as a distinct analyst.
  // The owner gets examples, while a viewer gets aggregate evidence only.
  const viewer = token(600, "viewer");
  for (const who of [viewer,jwt]) assert.equal((await query("analytics/read-identity",who,origin,{})).status,403);
  assert.equal(verifications,0);
  for (const who of [viewer,jwt]) assert.equal((await query("analytics/storage",who,origin,{})).status,403);
  assert.equal((await query("analytics/storage",owner,origin,{})).status,200);
  assert.equal((await query("analytics/storage",owner,origin,{bucket:"other"})).status,400);
  const checked = await query("analytics/read-identity",owner,origin,{});
  assert.equal(checked.status,200);
  const verification=await checked.json();
  assert.equal(verification.status,"matched");
  assert.deepEqual(Object.keys(verification).sort(),["checked","expiry","status"]);
  assert.equal(verifications,1);
  const saved = {window:"24h",until:end,release:"fixture-a",journey:"narration.start"};
  const reopen = async who => {
    const reply = await query("analytics/query",who,origin,saved);
    assert.equal(reply.status,200);
    const report = await reply.json();
    assert.equal(report.release,saved.release);
    assert.equal(report.from,end-day);
    assert.equal(report.to,end);
    assert.equal(report.eligible,500);
    return report;
  };
  const privateReport = await reopen(owner);
  const sharedReport = await reopen(viewer);
  assert.equal(privateReport.canInspect,true);
  assert.equal(sharedReport.canInspect,false);
  assert.deepEqual(sharedReport.indicators,privateReport.indicators);
  assert.ok(!sharedReport.examples?.length);
  assert.ok(!JSON.stringify(sharedReport).includes(message.text));
  passes = scans;
  for (const [path, data] of [
    ["analytics/support",thread],
    ["analytics/trace",{window:"24h",trace}],
    ["analytics/browser",{}],
    ["analytics/feedback",{...thread,action:"resolve"}],
    ["people/invite",{}],
    ["books/retry",{}],
  ]) assert.equal((await query(path,viewer,origin,data)).status,403,path);
  const accessLog = who => mf.dispatchFetch(origin+"/api/analytics/audit",{
    headers:{"Cf-Access-Jwt-Assertion":who}
  });
  assert.equal((await accessLog(viewer)).status,403);
  const log = await accessLog(owner);
  assert.equal(log.status,200);
  const entries = (await log.json()).rows;
  assert.ok(entries.some(e=>e.role==="analyst" && e.decision==="deny" && e.action==="/api/analytics/feedback"));
  assert.ok(entries.some(e=>e.role==="analyst" && e.decision==="admit" && e.action==="/api/analytics/query"));
  assert.ok(!JSON.stringify(entries).includes(trace));
  assert.equal(scans,passes);
  const inbox = async () => (await query("analytics/support", owner, origin, thread)).json();
  const change = (action, extra = {}, who = owner) =>
    query("analytics/feedback", who, origin, {...thread, action, ...extra});
  const media = {id: message.id};
  assert.deepEqual((await inbox()).rows[0].attachment, {...media, type:"audio/wav"});
  for (const who of [desk, jwt, token(600, "viewer")])
    assert.equal((await change("media", media, who)).status, 403);
  assert.equal((await change("media", {...media, thread: "b".repeat(64)})).status, 404);
  assert.equal((await change("media", {id: "../other"})).status, 400);
  const voice = await change("media", media);
  assert.equal(voice.status, 200);
  assert.equal(voice.headers.get("Content-Type"), "audio/wav");
  assert.match(voice.headers.get("Cache-Control"), /no-store/);
  assert.equal(await voice.text(), "RIFF");
  const oldRevision = (await inbox()).revision;
  assert.ok(oldRevision);
  const response = {id: crypto.randomUUID(), text: "local reply"};
  for (let i = 0; i < 2; i++)
    assert.equal((await change("reply", response)).status, 200);
  const received = await mf.dispatchFetch("https://reader.invalid/api/feedback", {
    method: "POST",
    headers: { Origin: "https://reader.invalid", "Content-Type": "application/json" },
    body: JSON.stringify({action:"read", key:message.key}),
  });
  assert.deepEqual((await received.json()).messages.map(m => m.text), [message.text, response.text]);
  assert.equal((await change("resolve", {revision: oldRevision})).status, 409);
  for (const action of ["resolve", "reopen"]) {
    assert.equal((await change(action, {revision: (await inbox()).revision})).status, 200);
    assert.equal((await inbox()).resolved, action === "resolve");
  }
  const storage = await mf.getR2Bucket("REPORTS", admin.name);
  const key = "activity/" + report.mapping;
  const grant = await (await storage.get(key)).json();
  const cleaner = await mf.getWorker(retention.name);
  await cleaner.scheduled();
  assert.ok(await storage.head(key));
  const sharedTrace = () => query("analytics/trace", desk, origin, {
    window: "24h", trace, mapping: report.mapping,
  });
  assert.equal((await sharedTrace()).status, 200);
  assert.ok(scans > passes);
  passes = scans;
  await storage.put(key, JSON.stringify({ ...grant, expires: Date.now() - 1 }));
  assert.equal((await sharedTrace()).status, 403);
  assert.deepEqual((await support(thread)).rows[0].refs, []);
  await cleaner.scheduled();
  assert.equal(await storage.head(key), null);
  assert.equal((await sharedTrace()).status, 403);
  assert.equal((await support(thread)).rows[0].text, message.text);
  await mf.setOptions({
    workers: [
      { ...settings, bindings: { ...settings.bindings, ACCESS_ROLES: "{}" } },
      ...companions,
    ],
  });
  assert.equal((await query()).status, 403);
  assert.equal(scans, passes);
  // Rehearse the deployed passkey mode with a separate service audience.
  const service = token(600, "", "research");
  const privateAdmin = {
    ...settings,
    bindings: { ...settings.bindings, PASSKEYS: "1", AGENT_AUD: "research",
      AGENT_CLIENT_ID: "daily.access", AGENT_EXPIRES: String(Date.now()+600000) },
  };
  await mf.setOptions({workers: [privateAdmin, ...companions]});
  for (const denied of [jwt, token(600, "", ["fixture","research"]), token(-1, "", "research"), token(600, "desk", "research")])
    assert.equal((await query("research/query", denied)).status, 403);
  for (const path of ["research/browser", "research/trace", "research/feedback",
    "research/query?synthetic=1", "analytics/query"])
    assert.equal((await query(path, service)).status, 403);
  assert.equal((await query("research/query", service, origin,
    {window: "24h", release: "private"})).status, 403);
  const auditEvents = async () => {
    const bucket = await mf.getR2Bucket("AUDIT", admin.name);
    const page = await bucket.list({prefix:"audit/recent/",include:["customMetadata"]});
    assert.equal(page.truncated, false);
    return page.objects.map(o=>o.customMetadata).filter(m=>m.role==="agent");
  };
  const denials = async () => (await auditEvents()).filter(m=>m.decision==="deny");
  const beforeDenied = (await denials()).length;
  assert.equal((await query("research/private-fixture-path", service)).status, 403);
  assert.equal((await query("research/query", service, origin,
    {window:"24h",release:"private-fixture-release"})).status,403);
  assert.equal((await query("research/query", service, origin,
    {window:"24h", sql:"SELECT private_fixture_column"})).status,400);
  for (const path of ["research/feedback/reply", "research/people/invite", "research/audio/configure"]) {
    assert.equal((await query(path, service, origin, {value:"private-fixture"})).status,403);
  }
  const rejected = await denials();
  assert.equal(rejected.length,beforeDenied+6);
  assert(!JSON.stringify(rejected).includes("private_fixture_column"));
  assert(!JSON.stringify(rejected).includes("private-fixture"));
  assert.equal(scans,passes);
  const daily = await query("research/query", service);
  assert.equal(daily.status, 200);
  const publicReport = await daily.json();
  assert.equal(publicReport.indicators.find(i => i.name === "narration.start").n, 500);
  assert(!/session_id|trace_id|job_ref|browser_id|alias|feedback.send/.test(JSON.stringify(publicReport)));
  // Local Access stand-in. Never send the service credential to a network.
  const oneShot = () => dailyResearch(
    { clientId: "daily.access", secret: "fixture" },
    (url, init) => {
      assert.equal(url, "https://admin-staging.tipitakapalireader.org/api/research/query");
      assert.equal(init.headers["CF-Access-Client-Id"], "daily.access");
      assert.equal(init.headers["CF-Access-Client-Secret"], "fixture");
      return mf.dispatchFetch(url, {
        method: init.method,
        body: init.body,
        headers: {
          "Content-Type": init.headers["Content-Type"],
          "Cf-Access-Jwt-Assertion": service,
        },
      });
    },
    Date.now(),
    "staging",
  );
  const runScans = scans;
  for (const expiry of [String(Date.now()-1),"malformed"]) {
    await mf.setOptions({workers:[
      {...privateAdmin,bindings:{...privateAdmin.bindings,AGENT_EXPIRES:expiry}}, ...companions,
    ]});
    await assert.rejects(oneShot(), /403/);
    assert.equal(scans,runScans);
  }
  // Rotate the service allowlist with the switch still enabled and unused
  // quota. The prior identity must lose access even to the warmed snapshot.
  await mf.setOptions({workers: [
    {...privateAdmin, bindings: {...privateAdmin.bindings, AGENT_CLIENT_ID: "replacement.access"}}, ...companions,
  ]});
  await assert.rejects(oneShot(), /403/);
  assert.equal(scans, runScans);
  await mf.setOptions({workers: [privateAdmin, ...companions]});
  const snapshot = await oneShot();
  const playback = snapshot.findings.find(row => row.name === "narration.start");
  assert.equal(playback.numerator, 400);
  assert.equal(playback.denominator, 500);
  assert.equal(snapshot.queryId, publicReport.queryId);
  await assert.rejects(oneShot(), /429/);
  assert.equal((await denials()).length, rejected.length+1);
  assert.equal(scans, runScans);
  await mf.setOptions({workers: [
    {...privateAdmin, bindings: {...privateAdmin.bindings, AGENTS: "0"}}, ...companions,
  ]});
  assert.equal((await query("research/query", service)).status, 403);
  await assert.rejects(oneShot(), /403/);
  assert.equal(scans, runScans);
  const rollback = process.env.TPR_ROLLBACK_ARCHIVE
    ? await rehearseRollback({
        mf, settings, companions, archive: process.env.TPR_ROLLBACK_ARCHIVE,
        token, message, grant, origin, scans: () => scans,
      })
    : undefined;
  console.log({
    rollback,
    numerator: first.numerator,
    denominator: first.denominator,
    scans,
    revoked: true,
    viewerReproduction: sharedReport.eligible,
    auditedDenials: true,
    ownerOnlyReadVerification: true,
    replacedIdentityDeniedBeforeCache: true,
    expiredServiceDeniedBeforeCache: true,
    expiredSupportRemoved: true,
    readerRelease: build,
    countryOpens: 6,
  });
} finally {
  await mf?.dispose();
  db.close();
  await rm(root, { recursive: true, force: true });
}
