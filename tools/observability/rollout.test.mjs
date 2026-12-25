import test from "node:test";
import { clientRelease, deployments } from "./contracts/deployments.mjs";
import assert from "node:assert/strict";
import { production } from "./rollout/production.mjs";
import { week, weeklyBucket } from "./ingest/rotation.mjs";

const start = Date.parse("2026-12-23T00:57:00Z");
const now = Date.parse("2026-12-28T00:00:00Z");
const tables = [now, now + 604800000].map((at) => ({
  table: week(at),
  bucket: weeklyBucket("production", week(at)),
  stream: week(at),
  pipeline: "pipeline",
  sink: "sink",
  catalog: "catalog",
}));
const options = {
  start,
  now,
  tables,
  projectedCents: 150,
  history: [{ build: "1234567890abcdef", at: start }],
};

test("weekly rotation preserves growth start and read-only history", () => {
  const { admin, intake, pipelines } = production({
    ...options,
    retained: [week(start)],
  });
  assert.equal(admin.TABLES, "events_20261221,events_20261228,events_20270104");
  assert.equal(+admin.COLLECT_FROM,start);
  assert.equal(+admin.GROWTH_START, Date.parse("2026-12-24T00:00:00Z"));
  assert.equal(intake.TABLE, week(now));
  assert.deepEqual(
    pipelines.map((p) => p.stream),
    tables.map((t) => t.stream),
  );
  assert.equal(admin.AGENTS, "0");
});

test("rejects stale, duplicate, active and invalid historical destinations", () => {
  for (const retained of [
    ["events_20261005"],
    [week(start), week(start)],
    [week(now)],
    ["other"],
  ])
    assert.throws(() => production({ ...options, retained }), /retained weeks/);
  assert.throws(() => production({ ...options, tables: tables.slice(1) }));
  assert.throws(() => production({ ...options, projectedCents: 350 }));
});

test("production advertises UTC handoff and credential expiry independently", () => {
  const expiresOn = "2027-01-06T00:54:44Z";
  const { admin } = production({ ...options, expiresOn });
  assert.equal(+admin.STREAM_UNTIL, Date.parse("2027-01-11T00:00:00Z"));
  assert.equal(+admin.SINK_EXPIRES, Date.parse(expiresOn));
  assert.throws(() => production({ ...options, expiresOn: "invalid" }));
});

test("a verified upcoming reader can associate before publication history catches up", () => {
  const build = "f1234567890abcde";
  const { intake } = production(options);
  const env = {
    ...intake,
    READER_CANDIDATE: build,
    READER_CANDIDATE_UNTIL: String(now + 900000),
  };
  assert.equal(clientRelease(env, build, now), build);
  assert.equal(clientRelease(env, "aaaaaaaaaaaaaaaa", now), "unknown");
  assert.equal(clientRelease(env, build, now - 1), "unknown");
  assert.equal(clientRelease(env, build, now + 900000), "unknown");
  assert.equal(clientRelease({ ...env, STAGE: "test" }, build, now), "unknown");
  assert.equal(clientRelease(env, intake.RELEASE, now), intake.RELEASE);
  assert.deepEqual(deployments(env), deployments(intake));
});

import { handoff, inspectWeek, readCloudflare } from "./rollout/inventory.mjs";
import { writerState } from "./retention/catalog.mjs";
import { assemble, configs } from "./rollout/assemble.mjs";


import { definition, provisionPlan } from "./rollout/provision.mjs";
function rehearsal(extra = []) {
  const resources = {
    account: "a".repeat(32),
    buckets: [],
    catalogs: [],
    streams: [],
    sinks: [],
    pipelines: [],
  };
  for (const table of [...[start, now, now + 604800000].map(week), ...extra]) {
    const spec = definition(table);
    resources.buckets.push(spec.bucket);
    resources.catalogs.push({ id: table, ...spec.catalog, status: "active" });
    resources.streams.push({ id: table, ...spec.stream });
    resources.sinks.push({ id: table, ...spec.sink });
    resources.pipelines.push({ id: table, ...spec.pipeline, status: "running" });
  }
  return resources;
}
test("rotation rejects partial, public, duplicate or mismatched production inventory", () => {
  for (const corrupt of [
    (r) => r.streams.pop(),
    (r) => (r.streams.at(-1).http.enabled = true),
    (r) => r.streams.at(-1).schema.fields.pop(),
    (r) => (r.catalogs.at(-1).status = "disabled"),
    (r) => (r.pipelines.at(-1).status = "paused"),
    (r) => (r.pipelines.at(-1).sql = r.pipelines[0].sql),
    (r) => (r.sinks.at(-1).config.namespace = "other"),
    (r) => r.sinks.push(structuredClone(r.sinks.at(-1))),
    (r) => r.buckets.shift(),
  ]) {
    const resources = rehearsal();
    corrupt(resources);
    assert.throws(() => handoff(resources, start, now));
  }
  const empty = rehearsal();
  for (const rows of Object.values(empty)) if (Array.isArray(rows)) rows.pop();
  const gap = handoff(empty, start, now);
  assert.deepEqual(gap.missing, ["events_20270104"]);
  assert.equal(gap.streamUntil, "2027-01-04T00:00:00.000Z");
});
test("private assembly preserves permissions, storage and early closure protections", async () => {
  const resources = rehearsal();
  resources.catalogs.push({ bucket: "tpr-telemetry-production-20251103" });
  assert.ok(handoff(resources, start, now).retirement.some((t) => t.overdue));
  const input = {
    ...options,
    account: resources.account,
    audience: "a".repeat(64),
    owner: crypto.randomUUID(),
    ownerEmail: "owner@example.invalid",
    issuer: "https://example.cloudflareaccess.com",
    audioDB: crypto.randomUUID(),
    peopleDB: crypto.randomUUID(),
    expiresOn: "2027-01-12T00:00:00Z",
  };
  for (const candidate of [false, true]) {
    await assert.rejects(
      assemble(input, resources, undefined, undefined, now, candidate),
      /Missing cleanup bounds for events_20261228/,
    );
    const active = {
      ...input,
      stopCollectionAt: "2026-12-29T00:00:00Z",
      retentionBounds: {
        events_20261228: {
          maxObjects: 1,
          timings: { drainMs: 1, detachMs: 1, sweepMs: 1, retryMs: 1, verifyMs: 1 },
        },
      },
    };
    await assert.rejects(
      assemble(active, resources, undefined, undefined, now, candidate),
      /Missing journalForecast/,
    );
  }
  const { admin, reader, intake } = await configs(input, resources, now);
  const withReview={...input,retirementReview:true};
  await assert.rejects(configs(withReview,resources,now),/retirement ledger/);
  const attached=await configs(withReview,{...resources,buckets:[...resources.buckets,{name:"tpr-retirement-state-production"}]},now);
  assert.match(attached.admin,/RETIREMENT_REVIEW: bindings.worker/);
  assert.doesNotMatch(attached.admin,/tpr-retirement-state-production/);
  assert.doesNotMatch(admin,/RETIREMENT_REVIEW/);
  const pinned = { ...input, through: "2027-01-11T00:00:00Z" };
  assert.deepEqual(await configs(pinned, resources, now), {
    admin,
    reader,
    intake,
  });
  const last = await configs(pinned, resources, Date.parse(pinned.through) - 1);
  assert.equal(last.intake.pipelines.length, 1);
  assert.equal(last.intake.vars.TABLE, "events_20270104");
  assert.ok(!("NEXT_TABLE" in last.intake.vars));
  assert.ok(
    last.admin.includes("events_20261221,events_20261228,events_20270104"),
  );
  await assert.rejects(
    configs(pinned, resources, Date.parse(pinned.through)),
    /week count/,
  );
  await assert.rejects(
    configs({ ...pinned, weeks: 2 }, resources, now),
    /Conflicting/,
  );
  await assert.rejects(
    configs({ ...pinned, through: "2027-01-10T12:00:00Z" }, resources, now),
    /cutoff/,
  );
  assert.match(admin, /PASSKEYS: bindings.text\("1"\)/);
  assert.match(admin, /AGENTS: bindings.text\("0"\)/);
  const research = {
    audience: "b".repeat(64),
    clientId: "daily.access",
    enabled: false,
  };
  const staged = await configs({ ...input, research }, resources, now);
  assert.match(staged.admin, /AGENTS: bindings.text\("0"\)/);
  assert.ok(staged.admin.includes(research.audience));
  assert.ok(staged.admin.includes(research.clientId));
  const requested = { ...input, research: { ...research, enabled: true } };
  await assert.rejects(configs(requested,resources,now),/Access resource/);
  const applicationId=crypto.randomUUID(), serviceTokenId=crypto.randomUUID();
  const expires=now+3600000;
  const active = await configs(
    {...requested,applicationId,serviceTokenId},resources,now,
    (...cmd)=>{
      if(cmd[0]==="auth") return {authenticated:true,accounts:[{id:input.account}]};
      if(cmd[2]==="applications") return {
        id:applicationId,type:"self_hosted",domain:"admin.tipitakapalireader.org/api/research/*",aud:research.audience,
        policies:[{decision:"non_identity",include:[{service_token:{token_id:serviceTokenId}}]}]
      };
      return {id:serviceTokenId,client_id:research.clientId,enabled:true,expires_at:new Date(expires).toISOString()};
    }
  );
  assert.match(active.admin, /AGENTS: bindings.text\("1"\)/);
  assert.ok(active.admin.includes('AGENT_EXPIRES: bindings.text("'+expires+'")'));
  assert.ok(!active.admin.includes(serviceTokenId));
  assert.deepEqual(active.reader, reader);
  assert.deepEqual(active.intake, intake);
  for (const invalid of [
    { audience: input.audience },
    { clientId: "daily" },
    { enabled: "0" },
    { secret: "forbidden" },
  ]) {
    await assert.rejects(
      configs(
        { ...input, research: { ...research, ...invalid } },
        resources,
        now,
      ),
      /research service/,
    );
  }
  assert.ok(admin.includes(input.audioDB) && admin.includes(input.peopleDB));
  assert.equal(intake.workers_dev, false);
  assert.equal(intake.preview_urls, false);
  assert.equal(intake.pipelines[0].stream, week(now));
  assert.equal(reader.services[0].service, intake.name);
  assert.equal(reader.r2_buckets[0].bucket_name, "tpr-private-feedback");
  assert.ok(!JSON.stringify(reader).includes(input.ownerEmail));
  await assert.rejects(
    configs({ ...input, account: "b".repeat(32) }, resources, now),
    /account/,
  );
  await assert.rejects(
    configs({ ...input, expiresOn: "2027-01-06" }, resources, now),
    /Renew/,
  );
});

import { destination } from "./ingest/rotation.mjs";
test("six private streams switch exactly on receipt Mondays and stop at the approved boundary", () => {
  const monday = Date.parse("2026-12-21T00:00:00Z");
  const period = 7 * 86400000;
  const six = Array.from({ length: 6 }, (_, i) => {
    const table = week(monday + i * period);
    return {
      ...tables[0],
      table,
      bucket: weeklyBucket("production", table),
      stream: "private" + i,
    };
  });
  const config = production({
    ...options,
    history: [{ build: options.history[0].build, at: start }],
    now: start,
    tables: six,
  });
  const env = {
    ...config.intake,
    ...Object.fromEntries(config.pipelines.map((p) => [p.binding, p.stream])),
  };
  for (let i = 0; i < 6; i++) {
    const boundary = monday + i * period;
    assert.equal(destination(env, boundary), "private" + i);
    assert.equal(destination(env, boundary + period - 1), "private" + i);
  }
  assert.equal(destination(env, monday - 1), undefined);
  const end = Date.parse("2027-02-01T00:00:00Z");
  assert.equal(+config.admin.STREAM_UNTIL, end);
  assert.equal(destination(env, end), undefined);
  delete env.STREAM_20270111;
  assert.equal(destination(env, Date.parse("2027-01-12T01:00Z")), undefined);
  assert.throws(() =>
    production({ ...options, tables: [...tables, tables[0]] }),
  );
});

test("probe checks precede the ten-minute deadline even across an hour boundary", () => {
  const { intakeSchedules, adminSchedules } = production(options);
  assert.deepEqual(intakeSchedules, ["1,11,21,31,41,51 * * * *"]);
  assert.equal(adminSchedules[0], "*/10 * * * *");
  const sends = intakeSchedules[0].split(" ")[0].split(",").map(Number);
  for (const [i, minute] of sends.entries()) {
    const poll = (i + 1) * 10 * 60000 + 35629;
    const sent = minute * 60000 + 30989;
    assert.equal(poll - sent, 544640);
  }
});

test("detachment cannot hide residual files or orphaned writers", () => {
  const resources = rehearsal();
  const bucket = "tpr-telemetry-production-20251103";
  const entry = () =>
    handoff(resources, start, now).retirement.find(
      (r) => r.name === "events_20251103",
    );
  resources.buckets.push({ name: bucket });
  resources.catalogs.push({ bucket });
  resources.sinks.push({ config: { bucket } });
  assert.equal(entry().action, "seal");
  resources.catalogs.pop();
  assert.equal(entry().action, "investigate");
  resources.sinks.pop();
  assert.equal(entry().action, "verify-cleanup");
  assert.equal(entry().overdue, true);
  resources.buckets.pop();
  assert.equal(entry(), undefined);
});

import { boundary } from "./rollout/boundary.mjs";
test("successive handoffs distinguish inventory, probes, provisional and corrected receipts", () => {
  const day = 86400000,
    tick = 600000;
  for (const at of [now, now + 7 * day]) {
    const resources = rehearsal();
    const input = {
      start,
      account: resources.account,
      through: "2027-01-11",
      expiresOn: "2027-01-12",
    };
    const attempts = [at - tick + 60000, at + 60000].map((at, i) => ({
      id: "private-id-" + i,
      at,
    }));
    const health = {
      checked: at + 2 * tick,
      samples: attempts.map((a) => ({ ...a, table: week(a.at), delay: 540000 })),
    };
    const ledger = { "probe-attempts": attempts, health };
    const check = (time, patch = {}) =>
      boundary(
        { ...input, ...patch },
        resources,
        at,
        (key) => ledger[key],
        time,
      );
    assert.equal(check(start).status, "scheduled");
    assert.throws(
      () => check(start, { through: new Date(at).toISOString() }),
      /approved/,
    );
    assert.throws(
      () => check(start, { sinkExpires: { [week(at)]: "2026-12-29" } }),
      /lifetime/,
    );
    const probes = check(health.checked);
    assert.equal(probes.status, "awaiting-reports");
    assert.deepEqual(
      probes.probes.map((p) => p.table),
      [week(at - 1), week(at)],
    );
    assert.ok(!JSON.stringify(probes).includes("private-id"));
    delete health.samples[0].table;
    assert.throws(() => check(health.checked), /probe catalog/);
    health.samples[0].table = week(at);
    assert.throws(() => check(health.checked), /probe catalog/);
    health.samples[0].table = week(at - 1);
    attempts.push(attempts[0]);
    assert.throws(() => check(health.checked), /ambiguous/);
    attempts.pop();
    health.samples[1].delay = tick + 1;
    assert.throws(() => check(health.checked), /late/);
    health.samples[1].delay = 540000;
    assert.throws(() => check(at + day), /Stale/);
    const reports = [at - day, at].map((ms) => {
      const date = new Date(ms).toISOString().slice(0, 10);
      const report = {
        date,
        version: 1,
        intakeLoss: false,
        corrected: false,
        updated: ms + day + 90 * 60000,
        receipts: ["reader", "audio", "feedback"].map((producer) => ({
          producer,
          submitted: null,
          sent: null,
          accepted: null,
          visible: 0,
          unique: 0,
          status: "quiet",
        })),
        delivery: { version: 1, releases: [] },
      };
      ledger["daily/v1/" + date] = report;
      return report;
    });
    health.checked = at + day + 2 * 3600000;
    assert.equal(check(health.checked).status, "awaiting-corrections");
    health.checked += day;
    assert.throws(() => check(health.checked), /Overdue/);
    for (const report of reports) {
      report.corrected = true;
      report.updated += day;
    }
    const first = reports[0];
    Object.assign(first.receipts[0], {
      submitted: 3,
      sent: 3,
      accepted: 3,
      visible: 3,
      unique: 2,
      status: "matched",
    });
    first.delivery.releases.push({
      producer: "reader",
      visible: 3,
      duplicates: 0,
    });
    assert.throws(() => check(health.checked), /Unreconciled/);
    first.delivery.releases[0].duplicates = 1;
    assert.equal(check(health.checked).status, "reconciled");
    resources.sinks = resources.sinks.filter((s) => s.id !== week(at - 1));
    assert.equal(check(health.checked).oldSinkPresent, false);
    resources.sinks = resources.sinks.filter((s) => s.id !== week(at));
    assert.throws(() => check(health.checked), /misconfigured/);
  }
});

test("closed day review independently checks growth, intake and build counts without returning identities", async () => {
  const { reviewDay } = await import("./rollout/day-review.mjs");
  const date = "2026-12-24",
    at = Date.parse(date),
    day = 86400000;
  const updated = at + 2 * day + 5400000;
  const release = "a".repeat(16),
    counts = { submitted: 2, sent: 2, accepted: 2 };
  const builds = { [release]: { ...counts } };
  const growth = { version: 1, updated, through: date, dau: 1 };
  const report = {
    date,
    updated,
    corrected: true,
    version: 1,
    intakeLoss: false,
    receipts: [
      {
        producer: "reader",
        status: "matched",
        ...counts,
        visible: 2,
        unique: 1,
      },
      ...["audio", "feedback"].map((producer) => ({
        producer,
        status: "quiet",
        submitted: null,
        sent: null,
        accepted: null,
        visible: 0,
        unique: 0,
      })),
    ],
    delivery: {
      version: 1,
      requests: { partial: 0, invalid: 1, throttled: 0, unavailable: 0 },
      releases: [
        { producer: "reader", release, ...counts, visible: 2, duplicates: 1 },
      ],
      association: {
        sessions: 2,
        associated: 1,
        browsers: 1,
        active: 1,
        complete: true,
      },
    },
  };
  const keys = {
    ["daily/v1/" + date]: report,
    ["refused/" + date + "/400"]: 1,
    "ingest/rollup/2026-12-26": {complete:true, [date]:true},
    ["daily/v1/growth/" + date]: growth,
    ["ingest/receipts/" + date + "/reader"]: { ...counts, batches: 1, builds },
  };
  const list = prefix => Object.keys(keys).filter(k=>k.startsWith(prefix)).map(key=>({key,etag:"v1"}));
  const run = (now = updated, inspect = list) => reviewDay(date, (k) => keys[k], now, inspect);
  assert.throws(() => run(at + day), /closed/);
  assert.throws(() => run(at + 7 * day), /closed/);
  assert.equal(run().correction, "corrected");
  assert.equal(run().unlinked, 1);
  assert.equal(run().scanBytes, null);
  report.scanBytes = 0;
  assert.equal(run().scanBytes, 0);
  report.scanBytes = 427;
  assert.equal(run().scanBytes, 427);
  report.scanBytes = -1;
  assert.equal(run().scanBytes, null);
  delete report.scanBytes;
  assert.deepEqual(run().unverified, ["audio", "feedback"]);
  assert.ok(!JSON.stringify(run()).includes(release));
  assert.equal(run(updated+1234).snapshotAgeMs,1234);
  assert.equal(run().refusals.invalid,1);
  keys["ingest/receipts/" + date + "/feedback"] = {...counts};
  assert.throws(()=>run(),/inventory mismatch/);
  delete keys["ingest/receipts/" + date + "/feedback"];
  keys["refused/" + date + "/429"] = 1;
  assert.throws(()=>run(),/request mismatch/);
  delete keys["refused/" + date + "/429"];
  const checkpoint = keys["ingest/rollup/2026-12-26"];
  checkpoint.complete = false;
  assert.throws(()=>run(),/rollup/);
  checkpoint.complete = true;
  assert.throws(()=>run(updated,()=>null),/inventory/);
  let calls = 0;
  assert.throws(()=>run(updated,prefix=>list(prefix).map(row=>({...row,etag:String(++calls)}))),/Intake changed/);
  growth.dau = 2;
  assert.throws(() => run(), /growth/);
  growth.dau = 1;
  builds[release].accepted = 1;
  assert.throws(() => run(), /build/);
  report.delivery.releases[0].sent = 1;
  assert.throws(() => run(), /Unreconciled/);
});

import { calendar } from "./rollout/calendar.mjs";
test("calendar keeps six approved weeks visible after cutoff and flags vanished or stranded resources", () => {
  const end = Date.parse("2027-02-01T00:00:00Z");
  const resources = rehearsal();
  const review = (at) => calendar(resources, start, end, at).weeks;
  const first = review(start);
  assert.equal(first.length, 6);
  assert.equal(first[0].action, "configured");
  assert.equal(first[1].action, "scheduled");
  assert.equal(first[0].deadline, "2027-12-21T00:00:00.000Z");
  assert.equal(first[5].deadline, "2028-01-25T00:00:00.000Z");
  assert.equal(first[5].action, "investigate");
  assert.equal(review(end)[0].deadlineReached, false);
  assert.equal(review(end)[0].action, "seal");
  resources.sinks.shift();
  resources.catalogs.shift();
  assert.equal(review(end)[0].action, "investigate");
  resources.streams.shift();
  resources.pipelines.shift();
  assert.equal(review(end)[0].action, "verify-cleanup");
  resources.buckets.shift();
  const late = review(end + 365 * 86400000);
  assert.equal(late.length, 6);
  assert.ok(late.every((w) => w.deadlineReached));
  assert.equal(late[0].action, "investigate");
  assert.throws(() => calendar(resources, start, end + 1));
  assert.throws(() => calendar(resources, start, end + 604800000));
});

test("retention hold stops every producer and health checks together without losing read bindings", () => {
  const stop = "2027-01-03T23:00:00Z";
  const opts = { ...options, stopCollectionAt: stop };
  const { intake, reader, admin } = production(opts);
  assert.equal(intake.COLLECT_UNTIL, String(Date.parse(stop)));
  assert.equal(reader.COLLECT_UNTIL, intake.COLLECT_UNTIL);
  assert.equal(admin.COLLECT_UNTIL, intake.COLLECT_UNTIL);
  assert.ok(+admin.STREAM_UNTIL > +admin.COLLECT_UNTIL);
  assert.equal(admin.TABLES, production(options).admin.TABLES);
  for (const bad of ["2027-01-03T23:00:00", "2027-01-11T00:00:01Z", "", null])
    assert.throws(
      () => production({ ...opts, stopCollectionAt: bad }),
      /collection stop/,
    );
});

import { checkHealth, query } from "./queries/basin.mjs";
import { probe } from "./ingest/worker.mjs";
import { DatabaseSync } from "node:sqlite";
import { retirementWindow } from "./retention/window.mjs";
import { validateProof, retirementTarget } from "./retention/retired.mjs";
const dayMs = 86400000;
const sundayFrom = "2026-12-27";
const splits = [
  "events_20261227_sun",
  "events_20270103_sun",
  "events_20270110_sun",
];

test("Sunday release validates private destinations, retained reads and both handoffs", async () => {
  const resources = rehearsal(splits);
  const input = {
    ...options,
    account: resources.account,
    audience: "a".repeat(64),
    owner: crypto.randomUUID(),
    ownerEmail: "owner@example.invalid",
    issuer: "https://example.cloudflareaccess.com",
    audioDB: crypto.randomUUID(),
    peopleDB: crypto.randomUUID(),
    sundayFrom,
    through: "2027-01-11",
    expiresOn: "2027-01-12",
  };
  const { intake, admin } = await configs(input, resources, start);
  assert.equal(intake.vars.SUNDAY_FROM, sundayFrom);
  assert.match(admin, /SUNDAY_FROM: bindings.text\("2026-12-27"\)/);
  assert.equal(intake.pipelines.length, 6);
  const next = await configs(input, resources, now);
  assert.equal(next.intake.pipelines.length, 4);
  assert.ok(next.admin.includes(splits[0]));
  await assert.rejects(configs(input, rehearsal(), start), /Missing private/);
  await assert.rejects(
    configs({ ...input, sundayFrom: "2026-12-28" }, resources, start),
    /Sunday/,
  );
  await assert.rejects(
    configs(
      { ...input, sinkExpires: { [splits[0]]: "2026-12-27" } },
      resources,
      start,
    ),
    /lifetime/,
  );
  const plan = calendar(
    resources,
    start,
    Date.parse(input.through),
    start,
    sundayFrom,
  );
  assert.equal(plan.weeks.length, 6);
  assert.equal(plan.weeks[0].close, "2026-12-27T00:00:00.000Z");
  assert.equal(plan.weeks[0].deadline, "2027-12-21T00:00:00.000Z");
  assert.equal(plan.weeks[1].deadline, "2027-12-27T00:00:00.000Z");
  assert.ok(plan.weeks.every((w) => w.timingRisk.lastMillisecondSlackMs > 0));
  for (const [at, previous, next] of [
    [now - dayMs, week(start), splits[0]],
    [now, splits[0], week(now)],
  ]) {
    const attempts = [at - 540000, at + 60000].map((at, i) => ({
      at,
      id: String(i),
    }));
    const health = {
      checked: at + 1200000,
      samples: attempts.map((a, i) => ({ ...a, table: i ? next : previous, delay: 1000 })),
    };
    const result = boundary(
      input,
      resources,
      at,
      (k) => (k === "health" ? health : attempts),
      health.checked,
    );
    assert.deepEqual(
      result.probes.map((p) => p.table),
      [previous, next],
    );
    assert.equal(
      result.deadline,
      plan.weeks.find((w) => w.table === previous).deadline.slice(0, 10),
    );
  }
});

test("Sunday probe routing and SQLite reads preserve each millisecond across both boundaries", async (t) => {
  const resources = rehearsal(splits);
  const inventory = handoff(resources, start, start, 3, sundayFrom);
  const { intake, admin, pipelines } = production({
    ...options,
    now: start,
    ...inventory,
    sundayFrom,
  });
  const state = new Map();
  const STATE = {
    get: async (k) => (state.has(k) ? Object.assign(new Response(state.get(k)),{etag:"fixture"}) : null),
    put: async (k, v) => {
      state.set(k, v);
      return { etag: "fixture" };
    },
  };
  const env = { ...intake, STATE };
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("ATTACH ':memory:' AS tpr");
  for (const { binding, stream } of pipelines) {
    db.exec(
      "CREATE TABLE tpr." +
        stream +
        "(event_id TEXT, received_at_ms INTEGER, origin TEXT, name TEXT)",
    );
    env[binding] = {
      send: async (rows) => {
        for (const r of rows)
          db.prepare("INSERT INTO tpr." + stream + " VALUES (?,?,?,?)").run(
            r.event_id,
            r.received_at_ms,
            r.origin,
            r.name,
          );
      },
    };
  }
  const sunday = now - dayMs;
  const times = [sunday - 1, sunday, now - 1, now];
  for (const at of times) await probe(env, at, true);
  delete env.STREAM_20261227_sun;
  assert.equal(destination(env, sunday), undefined);
  assert.equal(destination(env, now), env.NEXT_STREAM);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    const sql = JSON.parse(opts.body).query;
    const table = sql.match(/FROM tpr\.(\w+) /)[1];
    assert.ok(url.endsWith("/" + weeklyBucket("production", table)));
    calls.push(table);
    return Response.json({
      success: true,
      result: { rows: db.prepare(sql).all(), metrics: { bytes_scanned: 123 } },
    });
  });
  const reads = { ...admin, STATE, SQL_TOKEN: "fixture" };
  await assert.rejects(
    query(
      { ...reads, TABLES: reads.TABLES.replace(splits[0], "") },
      sunday - 1,
      now + 1,
      "health",
    ),
    /incomplete weekly/,
  );
  assert.equal(calls.length, 0);
  const result = await query(reads, sunday - 1, now + 1, "health");
  assert.deepEqual(calls, [week(start), splits[0], week(now)]);
  assert.deepEqual(
    result.rows.map((r) => r.received_at_ms),
    times,
  );
  assert.equal(result.bytes, 369);
  const input = { start, account:resources.account, sundayFrom,
    through:"2027-01-11", expiresOn:"2027-01-12" };
  const read = key => JSON.parse(state.get(key));
  for (const [at, expected] of [
    [sunday, [week(start), splits[0]]],
    [now, [splits[0], week(now)]],
  ]) {
    const before = calls.length;
    await checkHealth(reads, at + 540000);
    assert.deepEqual(calls.slice(before), expected);
    const report = boundary(input, resources, at, read, at + 1200000);
    assert.deepEqual(report.probes.map(p => p.table), expected);
    assert.deepEqual(report.probes.map(p => p.delayMs), [540001, 540000]);
    assert.equal(calls.length, before + 2);
  }
  // A later read must not confer catalog evidence on a legacy observation.
  const health = read("health");
  delete health.samples.at(-1).table;
  state.set("health", JSON.stringify(health));
  await checkHealth(reads, now + 1140000);
  assert.throws(() => boundary(input, resources, now, read, now + 1200000), /probe catalog/);

  // Preserve the last verified snapshot if a receipt disagrees with intake.
  const snapshot = state.get("health");
  db.exec("UPDATE tpr." + week(now) + " SET received_at_ms=received_at_ms+1");
  await assert.rejects(checkHealth(reads, now + 1200000), /scheduled receipt/);
  assert.equal(state.get("health"), snapshot);
});

test("Sunday proof excludes Monday receipts and cannot detach a millisecond early", () => {
  const table = splits[0],
    newest = now - 1;
  const eligible = newest + 356 * dayMs;
  const input = {
    table,
    rows: 1,
    objects: 5,
    newest,
    revision: "r",
    confirmedRevision: "r",
    sealed: true,
    drained: true,
    writers: 0,
    completeListing: true,
    allOrigins: true,
    timings: {
      drainMs: 145958,
      detachMs: 12507,
      sweepMs: 4680,
      retryMs: 3000,
      verifyMs: 44289,
    },
  };
  assert.equal(retirementWindow(input, eligible - 1).status, "waiting");
  assert.equal(retirementWindow(input, eligible).availableMs, 8 * dayMs + 1);
  assert.equal(retirementWindow(input, eligible).status, "eligible");
  const env = {
    TABLE: table,
    STAGE: "staging",
    BUCKET: weeklyBucket("staging", table),
    CATALOG_ID: crypto.randomUUID(),
    NAMESPACE_ID: crypto.randomUUID(),
    TABLE_ID: crypto.randomUUID(),
    REVISION: "r",
    ACCOUNT: "a".repeat(32),
  };
  const { bucket, prefix } = retirementTarget(env, eligible);
  const proof = {
    account: env.ACCOUNT,
    catalog: env.CATALOG_ID,
    bucket,
    prefix,
    revision: "r",
    writers: 0,
    drained: true,
    removed: 0,
    detached: eligible,
    newest,
  };
  validateProof(env, proof, eligible);
  assert.throws(() =>
    validateProof(env, { ...proof, detached: eligible - 1 }, eligible),
  );
  for (const at of [now - dayMs - 1, now]) {
    assert.throws(() => retirementWindow({ ...input, newest: at }, eligible));
    assert.throws(() =>
      validateProof(
        env,
        { ...proof, newest: at, detached: eligible + dayMs },
        eligible + dayMs,
      ),
    );
  }
});

import { preflight, readReleases } from "./rollout/preflight.mjs";
test("release preflight protects historical routing, rollout identities and query credentials", async () => {
  const resources = rehearsal(splits);
  const input = {
    ...options,
    account: resources.account,
    audience: "a".repeat(64),
    owner: crypto.randomUUID(),
    ownerEmail: "owner@example.invalid",
    issuer: "https://example.cloudflareaccess.com",
    audioDB: crypto.randomUUID(),
    peopleDB: crypto.randomUUID(),
    sundayFrom,
    through: "2027-01-11",
    expiresOn: "2027-01-12",
  };
  const inventory = handoff(resources, start, start, 3, sundayFrom);
  const manifest = [...inventory.tables, ...inventory.sundays];
  const lastMonday = now + 7 * dayMs;
  const { intake } = await configs(input, resources, lastMonday);
  const env = {
    ...intake.vars,
    ...Object.fromEntries(intake.pipelines.map((p) => [p.binding, p.stream])),
  };
  assert.equal(destination(env, lastMonday + 7 * dayMs - 1), splits[2]);
  assert.equal(destination(env, lastMonday + 7 * dayMs), undefined);
  const text = (name, text) => ({ name, type: "plain_text", text });
  const state = {
    type: "r2_bucket",
    name: "STATE",
    bucket_name: "tpr-telemetry-state-production",
  };
  const reports = {
    type: "r2_bucket",
    name: "REPORTS",
    bucket_name: "tpr-private-feedback",
  };
  const route = text("SUNDAY_FROM", sundayFrom);
  const versions = [
    {
      id: crypto.randomUUID(),
      bindings: [
        state,
        route,
        ...Object.entries(intake.vars)
          .filter(([name]) => name !== "SUNDAY_FROM")
          .map(([name, value]) => text(name, value)),
        ...intake.pipelines.map((p) => ({
          type: "pipelines",
          name: p.binding,
          pipeline: p.stream,
        })),
      ],
    },
    {
      id: crypto.randomUUID(),
      bindings: [
        state,
        route,
        reports,
        {
          type: "r2_bucket",
          name: "AUDIT",
          bucket_name: "tpr-admin-audit-production",
        },
        text("TABLES", manifest.map((t) => t.table).join(",")),
        { name: "SQL_TOKEN", type: "secret_text" },
      ],
    },
    {
      id: crypto.randomUUID(),
      bindings: [
        reports,
        {
          name: "TELEMETRY",
          type: "service",
          service: "tpr-telemetry-production",
        },
      ],
    },
  ];
  const checked = [];
  const privacy = (...args) => {
    checked.push(args.at(-1));
    return args.includes("managed") ? {enabled:false} : {domains:[]};
  };
  const run = () => preflight(input, resources, versions, manifest, lastMonday, privacy);
  const result = await run();
  assert.equal(result.targets, 2);
  assert.equal(result.retention.status,"blocked");
  assert.equal(result.retention.destinations.length,2);
  assert.equal(checked.length, 12);
  await assert.rejects(preflight(input,resources,versions,[],lastMonday,privacy),/provisioning/);
  for (const {bucket} of [manifest[0], manifest.at(-1)]) {
    await assert.rejects(preflight(input,resources,versions,manifest,lastMonday,
      (...args)=>args.at(-1)===bucket ? {enabled:true} : privacy(...args)), /Public/);
  }
  assert.equal(result.retained.length,4);
  assert.ok(result.retained.every(r=>r.readable&&!r.stillBound));
  const originalCatalog=manifest[0].catalog;
  manifest[0].catalog="replacement";
  await assert.rejects(run(),/Retained catalog identity/);
  manifest[0].catalog=originalCatalog;
  versions[0].bindings.push({name:"STALE",type:"pipelines",pipeline:manifest[0].stream});
  assert.equal((await run()).retained[0].stillBound,true);
  versions[0].bindings.pop();
  assert.deepEqual(result.changes, []);
  assert.equal(Object.keys(result.rollback).length, 3);
  assert.ok(!JSON.stringify(result).includes(input.ownerEmail));
  route.text = "2027-01-10";
  await assert.rejects(run(), /rewrite/);
  route.text = sundayFrom;
  manifest.at(-1).catalog = "other";
  await assert.rejects(run(), /identity/);
  manifest.at(-1).catalog = splits[2];
  versions[1].bindings.pop();
  await assert.rejects(run(), /SQL_TOKEN/);
  assert.throws(
    () =>
      readReleases((...args) =>
        args[1] === "deployments"
          ? [
              {
                versions: [
                  { percentage: 100, version_id: crypto.randomUUID() },
                ],
              },
            ]
          : { id: args[3], bindings: [] },
      ),
    /Concurrent/,
  );
});

test("Sunday writer stays live when the main destination seals", () => {
  const sunday="events_20261227_sun";
  const resources=rehearsal([sunday]);
  const scope=table=>({...inspectWeek(resources,table),stage:"production",account:resources.account});
  const main=scope(week(start)), spare=scope(sunday);
  assert.equal(writerState(resources,main),"writing");
  for(const kind of ["sinks","streams","pipelines"])
    resources[kind]=resources[kind].filter(row=>row.id!==main.table);
  assert.equal(writerState(resources,main),"sealed");
  assert.equal(writerState(resources,spare),"writing");
  resources.catalogs=resources.catalogs.filter(c=>c.bucket!==main.bucket);
  assert.equal(writerState(resources,main),"detached");
  assert.equal(writerState(resources,spare),"writing");
});

test("pagination metadata cannot turn partial replies into a missing catalog",()=>{
  for(const extra of [{cursor:"more"},{truncated:true},{result_info:{total_count:3}},{next_page_token:"next"}])
    assert.throws(()=>readCloudflare(cmd=>cmd==="auth"?{authenticated:true,accounts:[{id:"a".repeat(32)}]}:
      cmd==="r2"?{buckets:[]}:{warehouses:[],...extra}),/Partial inventory/);
});

import { journalCost } from "./rollout/journal-cost.mjs";
test("journal budget rounds at account boundaries, propagates to all releases and preserves emergency stops",()=>{
  const plan={
    dailyBatches:{reader:100,audio:80,feedback:20},
    monthlyRetries:100,
    classAHeadroom:1000000,
    classBHeadroom:10000000
  };
  const run=(patch={},extra={})=>journalCost({...options,journalForecast:{...plan,...patch},...extra});
  const {forecast,allAttempts}=run();
  assert.equal(forecast.writes,2*31*(200+288)+30+48+100);
  assert.equal(forecast.reads,forecast.writes+30*33+6*151+31*16);
  assert.equal(forecast.extraCents,0);
  assert.ok(allAttempts.reads>forecast.reads);
  const edge={classAHeadroom:forecast.writes,classBHeadroom:forecast.reads};
  assert.equal(run(edge).forecast.extraCents,0);
  assert.equal(run({...edge,monthlyRetries:101}).forecast.extraCents,486);
  assert.equal(run(edge,{sundayFrom:"2027-01-03"}).forecast.action,"paused");
  const excess={...options,journalForecast:{...plan,classAHeadroom:forecast.writes-1}};
  assert.throws(()=>production(excess),/budget/);
  const stop=production({...excess,projectedCents:500,stopCollectionAt:new Date(now).toISOString()});
  assert.equal(stop.intake.COLLECT_UNTIL,String(now));
  assert.equal(stop.admin.PROJECTED_CENTS,"500");
  const release=production({...options,projectedCents:220,journalForecast:{...plan,classBHeadroom:0}});
  for(const env of [release.admin,release.reader,release.intake]){
    assert.equal(env.PROJECTED_CENTS,"256");
    assert.ok(!JSON.stringify(env).includes("Headroom"));
  }
  for(const patch of [{classAHeadroom:-1},{classBHeadroom:Infinity},{monthlyRetries:0.5},{dailyBatches:{reader:0}}])
    assert.throws(()=>run(patch),/forecast/);
});

test("Sunday reassembly removes the sealed main writer while preserving both reads and the next Monday", async () => {
  const resources=rehearsal(splits);
  const at=now-dayMs;
  const main=week(at);
  const sunday=splits[0];
  const open=handoff(resources,start,at-1,3,sundayFrom);
  assert.equal(open.tables[0].table,main);
  assert.equal(open.sundays[0].table,sunday);
  for(const kind of ["streams","sinks","pipelines"])
    resources[kind]=resources[kind].filter(r=>r.id!==main);
  for(const weeks of [1,2,3]){
    const plan=handoff(resources,start,at,weeks,sundayFrom);
    assert.deepEqual(plan.missing,[]);
    assert.equal(plan.tables[0].table,sunday);
    assert.deepEqual(plan.retained,[main]);
    assert.equal(plan.retirement[0].action,"verify-drain-and-age");
    const {admin,intake,pipelines}=production({...options,...plan,now:at,sundayFrom,through:plan.streamUntil});
    const env={...intake,...Object.fromEntries(pipelines.map(p=>[p.binding,p.stream]))};
    assert.equal(destination(env,at-1),undefined);
    assert.equal(destination(env,at),sunday);
    assert.equal(destination(env,now-1),sunday);
    assert.equal(destination(env,now),weeks===1?undefined:week(now));
    assert.ok(admin.TABLES.split(",").includes(main));
    assert.ok(admin.TABLES.split(",").includes(sunday));
    assert.equal(pipelines.length,2*weeks-1);
    assert.equal(new Set(pipelines.map(p=>p.binding)).size,pipelines.length);
  }
  for(const kind of ["streams","sinks","pipelines"])
    resources[kind]=resources[kind].filter(r=>r.id!==sunday);
  const monday=handoff(resources,start,now,2,sundayFrom);
  assert.deepEqual(monday.retained,[main,sunday]);
  assert.equal(monday.tables[0].table,week(now));
  resources.catalogs=resources.catalogs.filter(c=>c.id!==main);
  assert.throws(()=>handoff(resources,start,now,2,sundayFrom),/Missing retained/);
});

test("Sunday plan preserves private resources, proposes only absent future slices and rejects partial inventory",()=>{
  const initial=rehearsal();
  const input={account:initial.account,start,through:"2027-01-11",expiresOn:"2027-01-12",sundayFrom};
  const read=(...cmd)=>cmd[3]==="managed"?{enabled:false}:{domains:[]};
  const plan=provisionPlan(input,initial,read,start);
  assert.equal(plan.additionalBuckets,3);
  const added=plan.destinations.filter(d=>d.action==="propose");
  assert.deepEqual(added.map(d=>d.table),splits);
  assert.ok(added.every(d=>d.close-d.from===dayMs && d.deadline-d.from===365*dayMs));
  assert.equal(plan.destinations[0].close,added[0].from);
  assert.equal(JSON.stringify(plan).includes(initial.account),false);
  assert.equal(JSON.stringify(plan).includes('"token":'),false);
  for(const {definition:d,table} of added){
    initial.buckets.push(d.bucket);
    assert.throws(()=>provisionPlan(input,initial,read,start),/Incomplete/);
    initial.streams.push({...d.stream,id:table});
    initial.sinks.push({...d.sink,id:table});
    initial.pipelines.push({...d.pipeline,id:table,status:"running"});
    initial.catalogs.push({...d.catalog,id:table,status:"active"});
  }
  assert.equal(provisionPlan(input,initial,read,start).additionalBuckets,0);
  assert.equal(handoff(initial,start,start,3,sundayFrom).missing.length,0);
  assert.throws(()=>provisionPlan(input,initial,()=>({enabled:true}),start),/Public/);
  assert.throws(()=>provisionPlan(input,rehearsal(),read,now-dayMs),/Missing active/);
  for(const patch of [{account:"f".repeat(32)},{through:"2027-01-10"},{expiresOn:"2027-01-01"},{sinkExpires:{[splits[0]]:"2026-12-27"}}])
    assert.throws(()=>provisionPlan({...input,...patch},initial,read,start));
});

test("only the admin receives the verified read identity and an emergency stop needs no policy lookup", async()=>{
  const resources=rehearsal();
  const account=resources.account;
  const tokenId="c".repeat(32);
  const expiresOn="2027-01-12T00:00:00Z";
  const input={...options, account, expiresOn, through:"2027-01-11T00:00:00Z",
    owner:crypto.randomUUID(),ownerEmail:"owner@example.invalid",
    audioDB:crypto.randomUUID(),peopleDB:crypto.randomUUID(),
    audience:"a".repeat(64),issuer:"https://example.cloudflareaccess.com",
    readScope:{id:tokenId,expires:expiresOn}};
  const readPolicy={id:tokenId,status:"active",expires_on:expiresOn,policies:[
    {effect:"allow", permission_groups:[{id:"6a018a9f2fc74eb6b293b0c548f38b39"}],
      resources:Object.fromEntries(resources.buckets.map(({name})=>["com.cloudflare.edge.r2.bucket."+account+"_default_"+name,"*"]))},
    {effect:"allow",permission_groups:[{id:"45db74139a62490b9b60eb7c4f34994b"},{id:"f45430d92e2b4a6cb9f94f2594c141b8"}],
      resources:{["com.cloudflare.api.account."+account]:"*"}}
  ]};
  const read=(cmd)=>cmd==="auth"?{authenticated:true,accounts:[{id:account}]}:readPolicy;
  const files=await configs(input,resources,now,read);
  assert.ok(files.admin.includes('SQL_TOKEN_ID: bindings.text("'+tokenId+'")'));
  assert.ok(files.admin.includes('SQL_TOKEN_EXPIRES: bindings.text("'+Date.parse(expiresOn)+'")'));
  assert.ok(!JSON.stringify([files.reader,files.intake]).includes(tokenId));
  readPolicy.policies[0].resources["*"]="*";
  await assert.rejects(configs(input,resources,now,read),/read policy/);
  await configs({...input,stopCollectionAt:new Date(now).toISOString()},resources,now,()=>{throw Error("unexpected lookup")});
});

test("only reviewed totals reach admin and a low estimate cannot hide current costs", async () => {
  const { meters } = await import("./rollout/cost-review.mjs");
  const billingReview = {
    from: Date.UTC(2026,11,1), through: now, to: Date.UTC(2027,0,1),
    finalized: false, forecastMicros: 1500000,
    lines: meters.map(meter => ({meter, billed: 300000, baseline: 100000,
      maintenanceMicros: 1000, agentMicros: 200, evidence: "private receipt"})),
  };
  const run = patch => production({...options, billingReview, ...patch});
  const config = run({});
  assert.equal(JSON.parse(config.admin.BILLING_REVIEW).actualMicros, 1400000);
  assert.doesNotMatch(JSON.stringify(config), /private receipt|baseline|billed/);
  assert(!config.intake.BILLING_REVIEW && !config.reader.BILLING_REVIEW);
  assert.throws(()=>run({projectedCents:149}), /below reviewed/);
  billingReview.lines[0].billed += 100001;
  assert.throws(()=>run({}), /below reviewed/);
  assert.doesNotThrow(()=>run({stopCollectionAt:new Date(now).toISOString()}));
  billingReview.lines[0].billed += 3000000;
  const stopped = run({stopCollectionAt:new Date(now).toISOString()});
  assert.equal(stopped.admin.PROJECTED_CENTS, "451");
  assert.equal(stopped.intake.PROJECTED_CENTS, "451");
  const previous = { ...billingReview, from: now - 30*86400000, to:now, finalized:true };
  assert.equal(run({billingReview:previous}).admin.PROJECTED_CENTS, "150");
  billingReview.lines.pop();
  assert.throws(()=>run({}), /billing meter/);
  assert.doesNotThrow(()=>run({stopCollectionAt:new Date(now).toISOString()}));
});

test("launch receipts keep unknown producers and refusal counts separate from proof of delivery", async () => {
  const {reviewPartialDay} = await import("./rollout/day-review.mjs");
  const day=86400000, at=Date.UTC(2026,11,23), end=at+day;
  const reader="ingest/receipts/2026-12-23/reader";
  const values={
    [reader]:{submitted:13,sent:12,accepted:11,batches:3,last:end-60000,builds:{private:1}},
    "refused/2026-12-23/400":2
  };
  const list=prefix=>Object.keys(values).filter(key=>key.startsWith(prefix)).map(key=>({key,etag:"one"}));
  const run=(time=end,inventory=list)=>reviewPartialDay(start,end,k=>values[k],time,inventory);
  const report=run();
  assert.equal(report.reconciled,false);
  assert.equal(report.preliminary,true);
  assert.equal(run(end+day).preliminary,false);
  assert.equal(report.producers.feedback,null);
  assert.equal(report.producers.reader.accepted,11);
  assert.equal(report.producers.reader.notForwarded,1);
  assert.equal(report.producers.reader.unconfirmed,1);
  assert.equal(report.refusals.invalid,2);
  assert.deepEqual(report.gaps,["reader","invalid"]);
  assert.doesNotMatch(JSON.stringify(report),/private/);
  assert.throws(()=>run(end-1));
  assert.throws(()=>run(at+7*day));
  assert.throws(()=>reviewPartialDay(at,end,k=>values[k],end,list));
  let calls=0;
  assert.throws(()=>run(end,p=>++calls>2?[]:list(p)),/changed/);
  values[reader].last=end;
  assert.throws(()=>run(),/Invalid partial/);
});
