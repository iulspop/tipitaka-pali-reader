import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../reader.js", import.meta.url), "utf8")
  .replace("__TPR_READER_BUILD__", "0123456789abcdef")
  .replace("__TPR_DIAGNOSTICS_DEFAULT__", "on");
const day = 86400000,
  pref = "tpr.experience.v1",
  record = "tpr.browser.v1";

function profile() {
  const storage = new Map();
  let time = Date.UTC(2026, 11, 22),
    tasks = Promise.resolve();
  return {
    storage,
    advance(ms) {
      time += ms;
    },
    tab({ country = false, lock = true, quota = false, href = "https://example.org/" } = {}) {
      let next = 1,
        url = href;
      const listeners = {},
        calls = [],
        timers = new Map();
      const document = {
        currentScript: { hasAttribute: () => country },
        hidden: false,
        hasFocus: () => true,
        head: { hasAttribute: () => true },
      };
      const env = {
        window: { history: { replaceState: (_, __, s) => (url = s) } },
        location: { href },
        URL,
        crypto,
        TextEncoder,
        AbortController,
        document,
        navigator: {
          userAgent: "Safari",
          locks: lock
            ? {
                request(_, options, resolve) {
                  const task = tasks.then(() => {
                    options.signal.throwIfAborted();
                    return resolve();
                  });
                  tasks = task.catch(() => {});
                  return task;
                },
              }
            : undefined,
        },
        localStorage: {
          getItem: (k) => storage.get(k) ?? null,
          setItem: (k, v) => {
            if (quota) throw Error("full");
            storage.set(k, v);
          },
          removeItem: (k) => storage.delete(k),
        },
        addEventListener: (k, cb) => (listeners[k] = cb),
        Date: { now: () => time },
        performance: { now: () => time },
        setTimeout: (f, ms) => {
          timers.set(++next, { f, at: time + ms });
          return next;
        },
        clearTimeout: (k) => timers.delete(k),
        fetch: async (path, init) => {
          calls.push({ path, ...init, body: JSON.parse(init.body) });
          return { status: 202 };
        },
      };
      vm.runInNewContext(source, env);
      const run = env.window.tprObserve;
      return {
        run,
        listeners,
        calls,
        document,
        url,
        interact: () => run("passage", "interact"),
        event: () => run("point", "library.navigate"),
        events: () =>
          calls
            .filter((c) => c.path === "/api/telemetry")
            .flatMap((c) => c.body),
        associations: () =>
          calls.filter((c) => c.path === "/api/telemetry?association"),
        async tick() {
          for (const [key, { f, at }] of timers) {
            if (at > time) continue;
            timers.delete(key);
            f();
          }
          await new Promise((resolve) => setImmediate(resolve));
        },
      };
    },
  };
}

test("simultaneous first tabs have distinct sessions, one browser, one association per session", async () => {
  const p = profile(),
    tabs = [p.tab(), p.tab()];
  for (const t of tabs) {
    t.event();
    t.event();
    t.listeners.pagehide();
  }
  assert.equal(p.storage.has(record), false);
  await Promise.all(tabs.map((t) => t.tick()));
  const [a, b] = tabs.map((t) => {
    const calls = t.associations();
    assert.equal(calls.length, 1);
    const { body, credentials, redirect, referrerPolicy } = calls[0];
    assert.deepEqual(Object.keys(body).sort(), [
      "browser",
      "build",
      "firstDay",
      "session",
    ]);
    assert.equal(credentials, "omit");
    assert.equal(redirect, "error");
    assert.equal(referrerPolicy, "no-referrer");
    assert.match(body.browser, /^[0-9a-f]{32}$/);
    assert.match(body.session, /^[0-9a-f]{32}$/);
    assert.equal(body.build, "0123456789abcdef");
    assert.ok(t.events().every((r) => r.session_id === body.session));
    assert.ok(!JSON.stringify(t.events()).includes(body.browser));
    assert.ok(!t.run("history", "").includes(body.browser));
    return body;
  });
  assert.equal(a.browser, b.browser);
  assert.notEqual(a.session, b.session);
  const other = profile().tab();
  other.run("ready", "success");
  other.event();
  await other.tick();
  assert.notEqual(other.associations()[0].body.browser, a.browser);
  tabs[0].run("ready", "success");
  p.advance(1800000);
  tabs[0].event();
  await tabs[0].tick();
  assert.equal(tabs[0].associations().length, 2);
  assert.equal(tabs[0].associations()[1].body.browser, a.browser);
  assert.notEqual(tabs[0].associations()[1].body.session, a.session);
});

test("idle expiry rolls from latest active UTC day, preserving original first day", async () => {
  const p = profile();
  const visit = async () => {
    const t = p.tab();
    t.run("ready", "success");
    t.event();
    await t.tick();
    return t.associations()[0].body;
  };
  const a = await visit();
  p.advance(89 * day);
  const b = await visit();
  p.advance(2 * day);
  const c = await visit();
  assert.equal(a.browser, b.browser);
  assert.equal(a.browser, c.browser);
  assert.equal(a.firstDay, c.firstDay);
  p.advance(90 * day);
  const d = await visit();
  assert.notEqual(a.browser, d.browser);
  assert.equal(d.firstDay, a.firstDay + 181);
});

test("opt-out aborts queued identity work, forgets old browser and blocks stale restored tabs", async () => {
  const p = profile(),
    a = p.tab(),
    b = p.tab();
  a.run("ready", "success");
  a.event();
  await a.tick();
  b.event();
  b.run("consent", "0");
  await b.tick();
  assert.equal(b.calls.length, 0);
  assert.equal(p.storage.has(record), false);
  const c = p.tab();
  c.event();
  await c.tick();
  assert.equal(c.calls.length, 0);
  assert.equal(b.run("consent", "1"), "saved");
  b.event();
  b.run("ready", "success");
  await b.tick();
  assert.notEqual(
    a.associations()[0].body.browser,
    b.associations()[0].body.browser,
  );
  a.listeners.pageshow();
  assert.equal(a.run("enabled", ""), "0");
  assert.equal(a.run("history", ""), "");
  p.storage.set(pref, "no");
  b.listeners.storage({ key: pref, newValue: "no" });
  assert.equal(b.run("enabled", ""), "0");
});

test("identity unavailable never drops reader events", async () => {
  for (const opts of [{ lock: false }, { quota: true }]) {
    const p = profile(),
      t = p.tab(opts);
    t.event();
    t.listeners.pagehide();
    await t.tick();
    assert.equal(t.events().length, 1);
    assert.equal(t.associations().length, 0);
    assert.equal(p.storage.has(record), false);
  }
});

test("clean marker even if disabled, and count only bounded passage gestures", async () => {
  const p = profile(),
    href = "https://example.org/?page=sn&via=share#verse";
  const t = p.tab({ href });
  assert.equal(t.url, "https://example.org/?page=sn#verse");
  t.run("landing","visible");
  t.run("landing","visible");
  t.interact();
  p.advance(50000);
  t.interact();
  p.advance(10000);
  await t.tick();
  p.advance(50000);
  await t.tick();
  p.advance(80000);
  await t.tick();
  t.interact();
  p.advance(2500);
  t.document.hidden = true;
  t.listeners.visibilitychange();
  t.interact();
  p.advance(40000);
  await t.tick();
  t.document.hidden = false;
  t.listeners.visibilitychange();
  t.interact();
  p.advance(1500);
  t.run("passage", "leave");
  t.listeners.pagehide();
  assert.deepEqual(
    t
      .events()
      .filter((r) => r.name === "reader.active")
      .map((r) => r.active_ms),
    [60000, 50000, 2500, 1500],
  );
  assert.ok(
    t
      .events()
      .filter((r) => r.name === "reader.active")
      .every((r) => r.visibility === "visible"),
  );
  assert.equal(t.events().filter((r) => r.name === "share.landing").length, 1);
  assert.ok(!JSON.stringify(t.events()).includes("verse"));
  p.storage.set(pref, "no");
  const disabled = p.tab({ href });
  assert.equal(disabled.url, t.url);
  disabled.interact();
  p.advance(60000);
  await disabled.tick();
  assert.equal(disabled.calls.length, 0);
});

test("association defers to readiness or a single 2500 ms fallback", async () => {
  const p = profile(),
    t = p.tab();
  t.event();
  p.advance(2499);
  await t.tick();
  assert.equal(t.associations().length, 0);
  assert.equal(p.storage.has(record), false);
  p.advance(1);
  await t.tick();
  assert.equal(t.associations().length, 1);
  t.run("ready", "success");
  await t.tick();
  assert.equal(t.associations().length, 1);
});

test("active map uses a separate stable token and respects the country switch", async () => {
  const p = profile();
  async function visit() {
    const t = p.tab({country:true});
    t.event();
    p.advance(2600);
    await t.tick();
    const browser = t.associations()[0].body.browser;
    const hash = await crypto.subtle.digest("SHA-256",new TextEncoder().encode("tpr/map/v1/"+browser));
    await t.tick();
    t.event();
    t.listeners.pagehide();
    await t.tick();
    const batch = t.calls.filter(c=>c.path==="/api/telemetry").at(-1);
    assert.ok(!JSON.stringify(batch).includes(browser));
    return {token:batch.headers["X-TPR-Map"],expected:Buffer.from(hash).toString("hex").slice(0,32)};
  }
  const first = await visit();
  assert.equal(first.token,first.expected);
  assert.equal((await visit()).token,first.token);
  p.storage.set("tpr.experience.country.v1","off");
  assert.equal((await visit()).token,undefined);
});

test("document boundaries split active reading, George progress and device time", () => {
  const p=profile(), tab=p.tab(), run=tab.run;
  const first=JSON.stringify({document:"M-i:280", other:false});
  const second=JSON.stringify({document:"Dhp:4", other:false});
  const trace=run("begin","document.open");
  run("end",trace,JSON.stringify({outcome:"success", document:"M-i:280"}));
  run("passage","interact",first);
  p.advance(1500);
  run("passage","move",second);
  p.advance(2500);
  run("passage","leave");
  const voice=run("begin","narration.start",first);
  for(const work of ["M-i:280","Dhp:4"]){
    for(const position of [0,1000]){
      p.advance(position);
      run("progress",voice,JSON.stringify({document:work,clip:1,rate:1,position}));
    }
  }
  run("stop",voice);
  run("device","start",second);
  p.advance(800);
  run("device","end");
  tab.listeners.pagehide();
  const rows=tab.events(), active=rows.filter(r=>r.name==="reader.active");
  assert.equal(active[0].trace_id,trace);
  assert.notEqual(active[1].trace_id,trace);
  assert.deepEqual(active.map(r=>[r.document,r.active_ms]),[["M-i:280",1500],["Dhp:4",2500]]);
  assert.deepEqual(rows.filter(r=>r.name==="narration.window").map(r=>[r.document,r.advanced_ms]),
    [["M-i:280",1000],["Dhp:4",1000],["Dhp:4",800]]);
});

test("clip page records a single visible visit and no identifier or boot",async()=>{
 const p=profile(), t=p.tab({href:"https://example.org/c/PRIVATE-ID?via=share#PRIVATE-NOTE"});
 t.document.hidden=true;
 t.run("clip","clip.landing");
 t.document.hidden=false;
 t.run("ready","publication");
 for(const name of ["landing","landing","play","started","started","engaged"]) t.run("clip","clip."+name);
 p.advance(16000);await t.tick();
 const rows=t.events();
 assert.deepEqual(rows.map(r=>r.name),["clip.landing","clip.eligible","clip.play","clip.started","clip.engaged"]);
 assert.equal(new Set(rows.map(r=>r.trace_id)).size,1);
 assert.ok(rows.slice(1).every(r=>r.parent_span_id===rows[0].span_id));
 assert.doesNotMatch(JSON.stringify(t.calls),/PRIVATE/);
});
test("playback withdrawal drops unsent progress without backfilling and diagnostics opt-out drops everything",async()=>{
 const p=profile(),t=p.tab();
 t.run("clip","clip.landing");t.run("clip","clip.play");
 t.run("setPlaybackPreference","0");
 t.run("setPlaybackPreference","1");t.run("clip","clip.started");
 p.advance(16000);await t.tick();
 assert.deepEqual(t.events().map(r=>r.name),["clip.landing"]);
 t.run("clip","clip.continue");t.run("consent","0");
 p.advance(16000);await t.tick();
 assert.equal(t.events().length,1);
});

test("context navigation flushes one clip visit before pagehide", async () => {
  const p = profile(), t = p.tab();
  t.run("ready", "publication");
  for (const name of ["landing","continue","continue"]) t.run("clip","clip."+name);
  // No timer, pagehide or awaited network call on the navigation path.
  await Promise.resolve();
  assert.deepEqual(t.events().map(r=>r.name), ["clip.landing","clip.eligible","clip.continue"]);
  assert.ok(t.calls.find(c=>c.path==="/api/telemetry").keepalive);
  t.listeners.pagehide();
  p.advance(16000);
  await t.tick();
  assert.equal(t.events().length,3);
});

test("fresh tab sees a delayed storage update under the lock and rechecks withdrawal", async () => {
  for (const withdraw of [false, true]) {
    const p = profile(), t = p.tab();
    t.document.visibilityState = "visible";
    t.run("ready", "success");
    t.event();
    await t.tick();
    assert.equal(t.associations().length, 0);
    assert.equal(p.storage.has(record), false);
    const saved = { browser: "a".repeat(32), firstDay: 20700, lastDay: 20808 };
    // A different renderer's write arrives after this tab acquired the lock.
    p.storage.set(record, JSON.stringify(saved));
    if (withdraw) t.run("consent", "0");
    p.advance(50);
    await t.tick();
    if (withdraw) {
      assert.equal(t.associations().length, 0);
      assert.equal(p.storage.has(record), false);
    } else {
      assert.equal(t.associations()[0].body.browser, saved.browser);
      assert.equal(t.associations()[0].body.firstDay, saved.firstDay);
    }
  }
});
