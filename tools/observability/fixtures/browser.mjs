// Run from the repository root with the isolated pilot and local SN 22.59 fixture.
// All non-loopback requests are intercepted, including provider writes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";
import { probe } from "../../audio/playback-probe.mjs";
import { summarize } from "../queries/analysis.mjs";
import { normalize, validate } from "../contracts/events.mjs";
const { chromium, webkit } = createRequire(
  new URL("../../narration-admin/package.json", import.meta.url),
)("playwright");
process.env.KBPS = "100000";
process.env.LATENCY = "1";
const { serve } = await import("../../reader_cloud/first_load.cjs");
const outage = process.argv.includes("--collector-outage");
const deliveries = new Map();
const release = process.argv.includes("--release");
const defaults = process.argv.includes("--defaults");
const revoke = process.argv.includes("--revoke-playback");
const reconcile = revoke || process.argv.includes("--reconcile");
const root = release
  ? process.env.TPR_JOURNEY_ROOT || "build/observability-release"
  : "build/observability-pilot";
const audioOrigin = release
  ? "https://tpr-audio.polyanova.workers.dev"
  : "https://audio-fixture.invalid";
const read = (key) => readFileSync("build/narration/release/" + key);
const doc = "9e5095421a81d4e945079967686c8cb7ab6c06c79b39b9ed6223a24c52ccef14";
const manifest = JSON.parse(read("index.json")).documents[doc];
const denied = process.argv.includes("--denied");
const fallback = process.argv.includes("--fallback");
const cancel = process.argv.includes("--cancel");
const background = process.argv.includes("--background");
const transport = background || process.argv.includes("--transport");
const selection = process.argv.includes("--selection");
const mode = process.argv.includes("--english")
  ? "english"
  : process.argv.includes("--pali")
    ? "pali"
    : "interleaved";
const miss = fallback || cancel || process.argv.includes("--miss");
const entries = JSON.parse(read(manifest)).entries;
const assets = new Set(
  JSON.parse(read(manifest))
    .entries.flat()
    .map((e) => e?.asset)
    .filter(Boolean),
);
const inspect = process.argv.includes("--dashboard");
let dashboard;
if (inspect) {
  assert(
    release && !miss && !outage && !transport && !revoke,
    "Only cached release playback",
  );
  const index = read("index.json");
  const html = readFileSync(root + "/index.html", "utf8");
  dashboard = (await import("./reader-admin.mjs")).connect(
    html.match(/const build = "([a-f0-9]{16})"/)[1],
    true,
    true,
    true,
  );
  // Give the delivery Worker only a local, read-only R2 fixture. No provider,
  // scheduler, generation route or external storage is available.
  const { default: worker } = await import("../../audio/worker.mjs");
  const env = {
    TELEMETRY: dashboard.telemetry,
    COLLECT: "1",
    STAGE: "staging",
    PROJECTED_CENTS: "0",
    AUDIO: {
      async get(key) {
        if (key === "v2/current") return new Response(index);
        const id = key.slice(3);
        if (key.startsWith("v2/") && (id === manifest || assets.has(id)))
          return new Response(read(id));
        return null;
      },
    },
  };
  globalThis.caches = {
    default: {
      async match() {},
      async put(key, value) {
        await value.arrayBuffer();
      },
    },
  };
  dashboard.deliver = async (req) => {
    const pending = [];
    const response = await worker.fetch(
      new Request(req.url(), { headers: await req.allHeaders() }),
      env,
      {
        waitUntil(task) {
          pending.push(task);
        },
      },
    );
    const body = Buffer.from(await response.arrayBuffer());
    await Promise.all(pending);
    return {
      body,
      status: response.status,
      headers: Object.fromEntries(response.headers),
    };
  };
}
const host = serve(root);
try {
  await new Promise((resolve) => host.server.listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + host.server.address().port;
  const engine = process.argv.includes("--webkit") ? webkit : chromium;
  const browser = await engine.launch({
    executablePath: engine === webkit ? process.env.WEBKIT_PATH : undefined,
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 369, height: 654 },
      hasTouch: true,
      serviceWorkers: "block",
    });
    const events = [],
      reports = [],
      requests = [],
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin === origin) {
        if (dashboard && url.pathname === "/api/telemetry") {
          const status = await dashboard.submit(req);
          if (!url.search) events.push(...req.postDataJSON());
          return route.fulfill({ status });
        }
        if (req.url() === origin + "/api/telemetry?association") {
          if (
            req.method() !== "POST" ||
            !/^[a-f0-9]{32}$/.test(req.postDataJSON().browser)
          )
            throw Error("Unexpected association payload");
          return route.fulfill({ status: outage ? 503 : 202 });
        }
        if (req.url() === origin + "/api/telemetry?country") {
          if (req.method() !== "POST" || req.postData() !== null)
            throw Error("Unexpected country payload");
          return route.fulfill({ status: 204 });
        }
        if (url.pathname === "/api/telemetry" && req.method() === "POST") {
          if (outage) {
            for (const row of req.postDataJSON()) {
              const previous = deliveries.get(row.event_id);
              if (previous) {
                assert.deepEqual(row, previous.row);
                previous.count++;
              } else {
                deliveries.set(row.event_id, { row, count: 1 });
                events.push(row);
              }
            }
            return route.fulfill({ status: 503 });
          }
          events.push(...req.postDataJSON());
          return route.fulfill({ status: 202 });
        }
        if (req.method() === "GET") return route.continue();
      }
      if (url.origin !== audioOrigin) return route.abort();
      requests.push([
        req.method(),
        url.pathname,
        req.headers()["traceparent"] || null,
      ]);
      const headers = {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Headers": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      };
      if (req.method() === "OPTIONS")
        return route.fulfill({ status: 204, headers });
      if (url.pathname === "/v2/metrics" && req.method() === "POST") {
        reports.push(JSON.parse(req.postData()));
        return route.fulfill({ status: 204, headers });
      }
      if (
        miss &&
        req.method() === "POST" &&
        url.pathname.startsWith("/v1/" + doc + "/")
      ) {
        if (url.search === "?check=1")
          return route.fulfill({ headers, status: 204 });
        if (fallback)
          return route.fulfill({
            headers,
            status: 503,
            json: { state: "uncertain" },
          });
        if (cancel)
          return route.fulfill({
            headers,
            status: 202,
            json: { state: "waiting", seconds: 10 },
          });
        const item = entries[Number(url.pathname.split("/").at(-1))]?.[0];
        if (item) return route.fulfill({ headers, body: read(item.asset) });
      }
      if (req.method() !== "GET") return route.abort();
      if (dashboard) return route.fulfill(await dashboard.deliver(req));
      if (miss) return route.fulfill({ headers, status: 404 });
      if (url.pathname === "/v2/documents/" + doc)
        return route.fulfill({ headers, json: { manifest } });
      const key = url.pathname.split("/").at(-1);
      if (key === manifest || assets.has(key))
        return route.fulfill({ headers, body: read(key) });
      return route.abort();
    });
    await probe(
      page,
      defaults
        ? null
        : mode === "english"
          ? ["en"]
          : mode === "pali"
            ? ["pali"]
            : ["pali", "en"],
      reconcile && !release,
    );
    if (!release)
      await page.addInitScript(() =>
        localStorage.setItem("tpr.experience.v1", "yes"),
      );
    if (denied)
      await page.addInitScript(() => {
        Object.defineProperty(window, "AudioContext", { value: undefined });
        HTMLMediaElement.prototype.play = () =>
          Promise.reject(new DOMException("private detail", "NotAllowedError"));
      });
    if (fallback)
      await page.addInitScript(() => {
        if (window.speechSynthesis) window.speechSynthesis.speak = () => {};
      });
    await page.goto(origin + "/?read=sn22.59&audioEngine=web");
    // Startup finishes may be batched for 15 seconds. Wait for the actual
    // passage before testing interaction rather than tapping the spinner.
    for (
      let i = 0;
      i < 400 &&
      !events.some(
        (e) => e.name === "document.open" && e.outcome === "success",
      );
      i++
    )
      await sleep(100);
    assert(
      events.some((e) => e.name === "document.open" && e.outcome === "success"),
    );
    await sleep(350);
    if (transport) {
      // Wait for real progression before touching controls. Audio output is muted.
      await page.evaluate(() => {
        const observe = window.tprObserve;
        window.advanced = new Set();
        window.tprObserve = (cmd, token, data) => {
          const value = observe(cmd, token, data);
          if (cmd === "end" && JSON.parse(data).delivered_voice === "george")
            window.advanced.add(token);
          return value;
        };
      });
    }
    if (selection) {
      const cdp = await page.context().newCDPSession(page);

      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: 80, y: mode === "english" ? 427 : 320 }],
      });
      await sleep(710);
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await page
        .locator('button[aria-label="Read from here"]')
        .tap({ timeout: 3000 });
    } else await page.touchscreen.tap(291, 583);
    if (transport) {
      const advanced = async (count) => {
        await page.waitForFunction((n) => window.advanced.size === n, count, {
          timeout: 12000,
        });
        await sleep(800);
      };
      await advanced(1);
      if (background) {
        // Exercise real audio ticks during simulated tab visibility changes.
        // Browser automation cannot establish behavior under device lock.
        await page.evaluate(async () => {
          Object.defineProperty(document, "hidden", { configurable: true, value: true });
          document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
          await new Promise(resolve => setTimeout(resolve, 900));
          delete document.hidden;
          document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
        });
        await sleep(850);
      }
      await page.touchscreen.tap(102, 528); // pause
      await sleep(600);
      await page.touchscreen.tap(102, 528); // explicit play
      await advanced(2);
      await page.touchscreen.tap(158, 528); // next sentence, automatic restart
      await advanced(3);
      await page.touchscreen.tap(325, 528);
      await sleep(400);
      await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
      for (
        let i = 0;
        i < 50 && !events.some((r) => r.window_end === "stop");
        i++
      )
        await sleep(100);
      const attempts = events.filter((r) => r.name === "narration.start");
      const windows = events.filter((r) => r.name === "narration.window");
      const starts = attempts.filter((r) => r.phase === "start");
      assert.deepEqual(
        starts.map((r) => r.entry_point),
        [selection ? "selection" : "play", "play", "resume"],
      );
      assert.equal(starts[1].state, "paused");
      assert.deepEqual(
        windows.map((r) => r.window_end),
        [...(background ? ["hidden"] : []), "pause", "seek", "stop"],
      );
      assert.equal(attempts.length, 6);
      assert.equal(new Set(starts.map((r) => r.trace_id)).size, 3);
      for (const [i, start] of starts.entries()) {
        const end = attempts.find(
          (r) => r.phase === "finish" && r.trace_id === start.trace_id,
        );
        assert.equal(end?.outcome, "success");
        const linked = windows.filter(w => w.trace_id === start.trace_id);
        assert.equal(linked.length, background && i === 0 ? 2 : 1);
        for (const w of linked) {
          assert.equal(w.parent_span_id, start.span_id);
          assert(w.advanced_ms > 0);
          assert(w.advanced_ms + w.stalled_ms <= w.intended_ms);
        }
      }
      const now = Date.now();
      const env = {
        READER_DEPLOYMENTS: [
          { build: starts[0].reader_build, at: now - 3600000 },
        ],
      };
      const rows = events.map((row) => normalize(row, "reader", env, now));
      const { indicators, listening, continuity } = summarize(rows, now + 1, 0, now + 1);
      if (background) {
        const hidden = events.filter(r => r.name === "narration.hidden");
        assert.equal(hidden.length, 1);
        assert.equal(hidden[0].trace_id, starts[0].trace_id);
        assert.equal(hidden[0].parent_span_id, starts[0].span_id);
        assert(hidden[0].duration_ms >= 850);
        assert.equal(listening.hidden, hidden[0].duration_ms);
        assert.equal(listening.intended, windows.reduce((n,w)=>n+w.intended_ms,0));
        assert.equal(continuity, 1 - listening.stalled / listening.intended);
        console.log("Simulated visibility change", listening);
      }
      const metric = indicators.find((r) => r.name === "narration.start");
      assert.equal(metric.excluded, 1);
      assert.equal(metric.good + metric.bad, 2);
      assert.deepEqual(errors, []);
      console.log(
        engine.name(),
        starts[0].reader_build,
        starts[0].entry_point,
        "pause, explicit play, seek and stop passed. Two requests and one automatic resume.",
      );
    } else {
      if (cancel) {
        await sleep(1200);
        await page.touchscreen.tap(325, 528);
      }
      const starts = () => events.filter((e) => e.name === "narration.start");
      for (
        let i = 0;
        i < 100 && !starts().some((e) => e.phase === "finish");
        i++
      )
        await sleep(250);
      console.log(
        engine.name(),
        events.map((e) =>
          [e.name, e.phase, e.outcome].filter(Boolean).join("/"),
        ),
        requests,
        errors,
      );
      assert.deepEqual(errors, []);
      assert.deepEqual(
        starts().map((e) => e.phase),
        ["start", "finish"],
      );
      assert.equal(starts()[0].entry_point, selection ? "selection" : "play");
      assert.equal(starts()[0].language_mode, mode);
      if (selection) {
        const actions = events.filter(
          (r) => r.name === "selection.action" && r.action === "play",
        );
        assert.equal(actions.length, 1);
        assert.equal(actions[0].trace_id, starts()[0].trace_id);
        assert.equal(actions[0].parent_span_id, starts()[0].span_id);
      }
      const result = starts()[1];
      assert.equal(
        result.outcome,
        denied
          ? "failure"
          : fallback
            ? "fallback"
            : cancel
              ? "cancel"
              : "success",
      );
      if (denied) {
        assert.equal(result.error_code, "denied");
        assert.equal(result.cache_layer, "hit");
      }
      if (revoke) {
        assert.equal(result.outcome, "success");
        assert.equal(reports.length, 0);
        // A second browsing context changes only the playback switch. Re-enable
        // before stopping so a stale batch would leak if we only checked a bool.
        const epoch = await page.evaluate(() => {
          const before = window.tprObserve("playbackEpoch", "");
          const peer = document.createElement("iframe");
          peer.hidden = true;
          peer.id = "preference-peer";
          document.body.appendChild(peer);
          peer.contentWindow.localStorage.setItem(
            "flutter.reader.playbackStats",
            "false",
          );
          return before;
        });
        assert.ok(epoch);
        await page.waitForFunction(
          (previous) => window.tprObserve("playbackEpoch", "") !== previous,
          epoch,
          { timeout: 3000 },
        );
        await page.evaluate(() => {
          const peer = document.getElementById("preference-peer");
          peer.contentWindow.localStorage.setItem(
            "flutter.reader.playbackStats",
            "true",
          );
          peer.remove();
        });
      }
      if (fallback) assert.equal(result.error_code, "unavailable");
      if (cancel) assert.ok(result.queue_ms > 0);
      assert.equal(starts()[0].trace_id, starts()[1].trace_id);
      if (miss)
        assert.ok(
          requests.some(
            ([method, , trace]) =>
              method === "POST" && trace?.includes(starts()[0].trace_id),
          ),
        );
      else
        assert.ok(
          requests.some(
            ([method, path]) =>
              method === "GET" && path.startsWith("/v2/assets/"),
          ),
        );
      if (defaults)
        assert.equal(
          await page.evaluate(() =>
            localStorage.getItem("flutter.ttsLanguages"),
          ),
          null,
        );
      if (
        process.argv.includes("--continuity") ||
        (reconcile && result.outcome === "success")
      ) {
        assert.equal(result.outcome, "success");
        // Cross a real sentence boundary, then stop with the reader control.
        await page.waitForFunction(
          () => {
            const next = window.starts[1];
            return (
              next &&
              performance.now() >= next.scheduledAt + (next.t - next.now) * 1000
            );
          },
          null,
          { timeout: 30000 },
        );
        await sleep(1200);
        await page.touchscreen.tap(325, 528);
        const windows = () =>
          events.filter((e) => e.name === "narration.window");
        for (let i = 0; i < 80 && !windows().length; i++) await sleep(250);
        assert.equal(windows().length, 1);
        const [summary] = windows();
        assert.equal(summary.trace_id, result.trace_id);
        assert.equal(summary.parent_span_id, result.span_id);
        assert.equal(summary.window_end, "stop");
        assert.ok(summary.advanced_ms > 500);
        assert.ok(
          summary.stalled_ms + summary.advanced_ms <= summary.intended_ms,
        );
        console.log(
          "Foreground ms",
          summary.intended_ms,
          "stalled",
          summary.stalled_ms,
        );
      }
      if (revoke) {
        await sleep(500);
        assert.deepEqual(reports, []);
        assert.equal(
          await page.evaluate(() =>
            window.tprObserve("playbackPreference", ""),
          ),
          "1",
        );
        console.log(
          "Pending playback totals discarded. Diagnostics remained available.",
        );
      } else if (reconcile) {
        for (let i = 0; i < 40 && !reports.length; i++) await sleep(100);
        for (const r of reports) {
          assert.equal(r.length, 8);
          assert(r.every((v) => Number.isSafeInteger(v) && v >= 0));
        }
        const total = (i) => reports.reduce((n, r) => n + r[i], 0);
        // Compare the same invocation. Legacy "starts" count ready bytes,
        // even when the browser subsequently denies the play gesture.
        const ready = total(2),
          fallbacks = total(7);
        console.log("Legacy compared with trace", {
          ready,
          fallbacks,
          played: total(0),
          reused: total(1),
          outcome: result.outcome,
          mode: result.language_mode,
        });
        assert.equal(ready, Number(denied || result.outcome === "success"));
        assert.equal(fallbacks, Number(result.outcome === "fallback"));
        assert.ok(total(1) <= total(0));
        if (result.outcome === "success" && !miss) {
          assert(total(0) > 0);
          assert.equal(total(0), total(1));
        }
      }
      if (outage) {
        const attempts = [...deliveries.values()].map((d) => d.count);
        assert.equal(Math.max(...attempts), 3);
        assert.equal(result.outcome, "success");
        console.log(
          "Reader and cached playback advanced during collector outage. Retries preserved IDs.",
        );
      }
      if (dashboard)
        await dashboard.check(browser, events.length, {
          ...result,
          entry_point: starts()[0].entry_point,
        });
      assert.ok(events.every((e) => validate(e, "reader")));
      assert.match(starts()[0].reader_build, /^[a-f0-9]{16}$/);
      assert.ok(
        events.every((e) => e.reader_build === starts()[0].reader_build),
      );
    }
  } finally {
    await browser.close();
  }
} finally {
  host.close();
}
