import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { geography } from "../queries/geography.mjs";
import { rules } from "../retention/policies.mjs";
import { week } from "./rotation.mjs";
import { day, interval, recordCountry } from "./country.mjs";
import { ingest, forward } from "./worker.mjs";

const edge = "X-TPR-Edge-Country";
const now = Math.floor(Date.now() / interval) * interval;
function setup() {
  const data = new Map(),
    sent = [];
  const env = {
    GEOGRAPHY: "1",
    COLLECT: "1",
    TABLE: week(Date.now()),
    STREAM: { send: async (rows) => sent.push(...rows) },
    STATE: {
      async get(key) {
        const v = data.get(key);
        if (v)
          return {
            etag: v,
            text: async () => v,
            json: async () => JSON.parse(v),
          };
      },
      async put(key, value, opt) {
        if (data.get(key) !== opt.onlyIf.etagMatches) return null;
        data.set(key, value);
        return { etag: value };
      },
    },
  };
  return { env, data, sent };
}

test("private binding reconstructs geography from edge, never from inbound headers", async () => {
  const { env, sent, data } = setup();
  const forwarded = [];
  const producer = {
    COLLECT: "1",
    GEOGRAPHY: "1",
    OBS_LIMIT: { limit: async () => ({ success: true }) },
    TELEMETRY: {
      fetch(url, init) {
        forwarded.push(init.headers);
        return ingest(new Request(url, { ...init, duplex: "half" }), env);
      },
    },
  };
  async function send(country, body, origin = "https://reader.invalid") {
    const req = new Request("https://reader.invalid/api/telemetry?country", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        [edge]: "FR",
        "CF-IPCountry": "US",
        "CF-Connecting-IP": "192.0.2.1",
        Cookie: "private=yes",
      },
      body,
    });
    req.cf = { country };
    return (await forward(req, producer)).status;
  }
  assert.equal(await send("XX"), 204);
  assert.equal(await send("NL", "sensitive"), 204);
  assert.equal(await send("NL", undefined, "https://other.invalid"), 403);
  producer.GEOGRAPHY = "0";
  assert.equal(await send("NL"), 204);
  assert.deepEqual(forwarded, []);
  producer.GEOGRAPHY = "1";
  env.GEOGRAPHY = "0";
  await send("NL");
  assert.equal(data.size, 0);
  env.GEOGRAPHY = "1";
  env.COLLECT = "0";
  await send("NL");
  assert.equal(data.size, 0);
  env.COLLECT = "1";
  delete env.STREAM;
  assert.equal(await send("NL"), 202);
  assert.equal(await send("NL"), 202);
  assert.deepEqual(forwarded.at(-1), { [edge]: "NL" });
  assert.equal(sent.length, 0);
  const counters = JSON.parse([...data.values()][0]);
  assert.equal(
    counters.reduce((n, r) => n + r[2], 0),
    2,
  );
  assert.ok(
    counters.every(
      (r) => r.length === 3 && r[0] === "NL" && Number.isInteger(r[1]),
    ),
  );
  assert.equal(
    rules("STATE").find((r) => r.conditions.prefix === "geography/")
      .deleteObjectsTransition.condition.maxAge,
    172800,
  );
});

test("rolling day suppresses rare countries and excludes later opens", async () => {
  const { env, data } = setup();
  const add = (code, at) =>
    recordCountry(
      new Request("https://ingest/country", {
        headers: { [edge]: code },
      }),
      env,
      at,
    );
  for (let i = 0; i < 4; i++) {
    await add("CA", now - day);
    await add("LK", now - interval);
  }
  await add("CA", now - interval);
  await add("LK", now);
  assert.deepEqual(await geography(env, now - day, now), {
    countries: [{ code: "CA", opens: 5 }],
    suppressed: 1,
  });
  assert.equal(await geography(env, now - interval, now), undefined);
  assert.equal(
    await geography({ ...env, GEOGRAPHY: "0" }, now - day, now),
    undefined,
  );
  assert.equal(
    await geography({ ...env, PROJECTED_CENTS: 400 }, now - day, now),
    undefined,
  );
  data.set([...data.keys()][0], "corrupted");
  assert.equal(await geography(env, now - day, now), undefined);
});

test("a country-enabled reader counts one successful open without diagnostic consent", async () => {
  const source = readFileSync(new URL("../reader.js", import.meta.url), "utf8");
  for (const [available, optOut, expected] of [
    [true, false, 1],
    [true, true, 0],
    [false, false, 0],
  ]) {
    const calls = [];
    const context = {
      window: {},
      document: { currentScript: { hasAttribute: () => available } },
      localStorage: {
        getItem: (k) =>
          k === "tpr.experience.country.v1" && optOut ? "off" : null,
      },
      addEventListener() {},
      setTimeout() {},
      clearTimeout() {},
      AbortController,
      fetch: async (url, init) => calls.push([url, init]),
    };
    vm.runInNewContext(source, context);
    const run = context.window.tprObserve;
    run("ready", "failure");
    assert.equal(calls.length, 0);
    run("ready", "success");
    run("ready", "success");
    assert.equal(calls.length, expected);
    if (expected) {
      assert.equal(calls[0][0], "/api/telemetry?country");
      assert.equal(calls[0][1].body, undefined);
      assert.equal(run("enabled", ""), "0");
    }
  }
});

test("daily write cap and cost gate apply even with a valid country", async () => {
  const { env, data } = setup();
  const key = "geography/v2/" + new Date(now).toISOString().slice(0, 10);
  const records = [["DE", 0, 1999]];
  data.set(key, JSON.stringify(records));
  const add = () =>
    recordCountry(
      new Request("https://ingest/country", {
        headers: { [edge]: "DE" },
      }),
      env,
      now,
    );
  env.PROJECTED_CENTS = 400;
  await add();
  assert.equal(data.get(key), JSON.stringify(records));
  env.PROJECTED_CENTS = 0;
  await Promise.all([add(), add()]);
  assert.equal(
    JSON.parse(data.get(key)).reduce((n, r) => n + r[2], 0),
    2000,
  );
});

test("active map deduplicates across days, moves travellers and ignores opens", async () => {
  const { recordActive } = await import("./country.mjs");
  const { activeGeography } = await import("../queries/geography.mjs");
  const {env} = setup();
  Object.assign(env,{GROWTH:"1", BROWSER_SECRET:"s".repeat(32)});
  const add = (i,code,at,name="reader.active") =>
    recordActive(new Request("https://ingest/reader",{headers:{[edge]:code,"X-TPR-Map":i.toString(16).padStart(32,"0")}}),
      env,at,[{name,visibility:"visible",active_ms:5000}]);
  for(let i=1;i<=5;i++) await add(i,"CA",now-interval);
  await add(1,"US",now-10*day);
  await add(6,"US",now-2*day);
  await add(7,"CA",now-interval,"reader.start");
  await add(8,"CA",now);
  await add(9,"CA",now-28*day-1);
  assert.deepEqual(await activeGeography(env,now-28*day,now),{active:6,countries:[{code:"CA",active:5},{code:"US",active:1}],suppressed:0});
  assert.equal((await activeGeography(env,now-day,now)).active,5);
});
