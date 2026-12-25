import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const key = "tpr.experience.v1";
function client() {
  const listeners = {},
    uploads = [],
    preferences = new Map(),
    timers = new Map();
  let now = Date.UTC(2026, 11, 22),
    resets = 0,
    next = 0;
  const context = {
    window: {
      dispatchEvent: (e) => {
        if (e.type === "tpr-activity-reset") resets++;
      },
    },
    document: {
      currentScript: { hasAttribute: () => true },
      hidden: false,
      head: { hasAttribute: () => true },
    },
    navigator: { userAgent: "Safari" },
    crypto,
    AbortController,
    Event,
    Date: { now: () => now },
    performance: { now: () => now },
    setTimeout: (f, ms) => {
      timers.set(++next, { f, ms });
      return next;
    },
    clearTimeout: (i) => timers.delete(i),
    localStorage: {
      getItem: (k) => preferences.get(k),
      removeItem: (k) => preferences.delete(k),
      setItem: (k, v) => preferences.set(k, v),
    },
    addEventListener: (name, f) => (listeners[name] = f),
    fetch: async (_, init) => {
      uploads.push(init);
      return new Promise((_, reject) =>
        init.signal.addEventListener("abort", () => reject(Error("cancelled"))),
      );
    },
  };
  vm.runInNewContext(
    readFileSync(new URL("../reader.js", import.meta.url), "utf8"),
    context,
  );
  return {
    run: context.window.tprObserve,
    preferences,
    listeners,
    uploads,
    timers,
    advance: (ms) => (now += ms),
    resets: () => resets,
  };
}
test("restoring a suspended tab honors revocation without a storage event", async () => {
  const { run, preferences, listeners, uploads, resets, timers } = client();
  run("consent", "1");
  run("setCountry", "1");
  const trace = run("begin", "narration.start");
  listeners.pagehide();
  assert.equal(uploads.length, 1);
  run("point", "library.navigate");
  assert.ok(run("history", ""));
  preferences.set(key, "no");
  listeners.pageshow({ persisted: true });
  assert.equal(run("enabled", ""), "0");
  assert.equal(run("history", ""), "");
  assert.equal(run("header", trace), "");
  assert.ok(uploads[0].signal.aborted);
  assert.equal(resets(), 2);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(timers.size, 0);
  listeners.pagehide();
  assert.equal(uploads.length, 1);
  preferences.set(key, "yes");
  listeners.pageshow({ persisted: true });
  assert.equal(run("enabled", ""), "0");
});
test("suspended timers cannot extend capture or bridge the idle and absolute session limits", () => {
  const { run, advance, listeners, uploads } = client();
  run("capture", "1");
  run("point", "library.navigate");
  advance(300000);
  assert.equal(run("capturing", ""), "0");
  assert.equal(run("history", ""), "");
  run("consent", "1");
  const idle = run("begin", "narration.start");
  advance(1800000);
  assert.equal(run("header", idle), "");
  for (let i = 0; i < 16; i++) {
    run("point", "library.navigate");
    advance(900000);
  }
  listeners.pageshow({ persisted: true });
  const next = run("begin", "document.open");
  listeners.pagehide();
  assert.equal(uploads.length, 1);
  assert.deepEqual(
    JSON.parse(uploads[0].body).map((r) => r.trace_id),
    [next],
  );
  run("consent", "0");
});

test("country settings never enable detailed reports and preserve opt-outs", () => {
  const { run, preferences, listeners, uploads } = client();
  assert.equal(run("country", ""), "1");
  assert.equal(run("enabled", ""), "0");
  run("setCountry", "0");
  run("consent", "1");
  assert.equal(run("country", ""), "0");
  run("consent", "0");
  assert.equal(run("country", ""), "0");
  run("ready", "success");
  assert.equal(uploads.length, 0);
  run("setCountry", "1");
  assert.equal(preferences.get(key), "no");
  run("ready", "success");
  run("ready", "success");
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].body, undefined);
  assert.equal(uploads[0].credentials, "omit");
  assert.equal(uploads[0].referrerPolicy, "no-referrer");
  listeners.storage({ key: "tpr.experience.country.v1", newValue: "off" });
  assert.ok(uploads[0].signal.aborted);
});
test("failed storage writes cannot retain diagnostics or override a local country opt-out", () => {
  const { run, preferences, uploads } = client();
  run("consent", "1");
  preferences.set = () => {
    throw Error("quota");
  };
  run("consent", "0");
  assert.equal(run("enabled", ""), "0");
  assert.equal(preferences.size, 0);
  run("setCountry", "0");
  run("ready", "success");
  assert.equal(uploads.length, 0);
});

test("playback opt-out invalidates pending totals even on a failed preference write", () => {
  const { run, preferences } = client();
  assert.equal(run("setPlaybackPreference", "1"), "saved");
  const initial = run("playbackEpoch", "");
  preferences.set = () => {
    throw Error("quota");
  };
  assert.equal(run("setPlaybackPreference", "0"), "failed");
  assert.equal(run("playbackPreference", ""), "0");
  assert.notEqual(run("playbackEpoch", ""), initial);
  assert.equal(run("country", ""), "1");
});
