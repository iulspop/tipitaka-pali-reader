// Throttle only audio responses. Run from repository root, with migration
// fixtures present. Intercept every audio request and block all writes.
import { SlowLink } from "./slow-link.mjs";
import { probe } from "./playback-probe.mjs";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
const { webkit, devices } = createRequire(
  new URL("../narration-admin/package.json", import.meta.url),
)("@playwright/test");
const root = "build/narration/";
const lock = process.argv.includes("--lock");
const skip = process.argv.includes("--skip");
const outageAt = Number(process.env.OUTAGE_AT ?? 3000);
const live = process.argv.includes("--live");
const repeat = process.argv.includes("--repeat");
const compact = process.argv.includes("--compact");
if (skip) assert(compact && !live && !repeat && process.env.PAIR);
if (live) assert(compact && !process.argv.includes("--outage"));
const revised = process.env.CUT_RATE;
if (revised) assert(!live && compact && process.argv.includes("--local"));
const candidate = revised
  ? JSON.parse(readFileSync(root + "splits/candidates.json"))[
      process.env.CITATION
    ]
  : null;
if (revised) assert(candidate?.rates[revised]);
const study =
  compact && !revised
    ? JSON.parse(readFileSync(root + "compact/index.json"))
    : null;
const documents = JSON.parse(
  readFileSync(root + "release/index.json"),
).documents;
function read(hash) {
  const bytes = readFileSync(
    root +
      (revised ? "splits/" : study?.objects[hash] ? "compact/" : "release/") +
      hash,
  );
  assert.equal(createHash("sha256").update(bytes).digest("hex"), hash);
  return bytes;
}
const browser = await webkit.launch({
  executablePath: process.env.WEBKIT_PATH,
});
async function check(name, routeId, kbps, languages) {
  const id =
    candidate?.id ??
    process.env.LIVE_PLAN ??
    JSON.parse(readFileSync(root + name + ".json")).id;
  assert.match(id, /^[a-f0-9]{64}$/);
  const base = "https://tpr-audio.polyanova.workers.dev/v2/";
  const manifest = live
    ? (await (await fetch(base + "documents/" + id + "?audio=opus")).json())
        .manifest
    : (candidate?.rates[revised] ??
      study?.alternate[documents[id]] ??
      documents[id]);
  assert.match(manifest, /^[a-f0-9]{64}$/);
  const snapshot = live
    ? Buffer.from(
        await (await fetch(base + "assets/" + manifest)).arrayBuffer(),
      )
    : read(manifest);
  assert.equal(createHash("sha256").update(snapshot).digest("hex"), manifest);
  const entries = JSON.parse(snapshot).entries;
  const lines = JSON.parse(
    readFileSync(root + "catalog-maps/" + id + ".json"),
  ).lines;
  const ordinals = new Map();
  const wanted = [];
  if (compact)
    for (const [i, row] of entries.entries()) {
      if (!row.length) break;
      const group = lines.filter((l) => l[0] === i);
      for (const [j, [digest, samples]] of row[0].opus.entries()) {
        const lang = group[j][2] === "pi" ? "pali" : "en";
        ordinals.set(digest, { i, lang });
        if (languages.includes(lang))
          wanted.push({ digest, samples, row: group[j][1] });
      }
    }
  const options = {
    ...devices["iPhone 13"],
    viewport: { width: 369, height: 654 },
    deviceScaleFactor: 1,
    serviceWorkers: "block",
  };
  // Ephemeral WebKit can discard CacheStorage on navigation.
  const persistent = repeat
    ? await webkit.launchPersistentContext("", {
        ...options,
        executablePath: process.env.WEBKIT_PATH,
      })
    : null;
  const page = persistent
    ? persistent.pages()[0]
    : await browser.newPage(options);
  if (process.env.DEBUG_LINK) {
    page.on("pageerror", (e) => console.warn(e.message));
    page.on("console", (m) => console.warn(m.text().slice(0, 160)));
  }
  const link = new SlowLink(kbps, {
    outage: process.argv.includes("--outage")
      ? [outageAt, outageAt + 5000]
      : [],
  });
  let start,
    closed = false;
  const bodies = [],
    blocked = [];
  const advance = () => link.advance(performance.now() - start);
  let skipping, skipped;
  if (skip) {
    await page.exposeFunction("cancelAudio", (url) => {
      if (!skipping || !url.endsWith(skipping.digest)) return;
      advance();
      const { job, size, time, left } = skipping;
      link.pending.delete(job);
      skipped = {
        abortMs: Math.round(link.time - time),
        discardedBytes: Math.round(size - job.left),
        afterSkipBytes: Math.round(left - job.left),
        savedBytes: Math.round(job.left),
      };
    });
    await page.addInitScript(() => {
      const fetch = window.fetch;
      window.fetch = function (input, init) {
        const signal = init?.signal ?? input.signal;
        const url = String(input.url ?? input);
        signal?.addEventListener("abort", () => window.cancelAudio(url), {
          once: true,
        });
        return fetch.call(this, input, init);
      };
    });
  }
  try {
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.hostname !== "tpr-audio.polyanova.workers.dev") {
        if (req.method() !== "GET") return route.abort();
        if (
          process.argv.includes("--local") &&
          url.hostname === "tipitaka-pali-reader.polyanova.workers.dev"
        ) {
          const file =
            url.pathname === "/"
              ? "/index.html"
              : decodeURIComponent(url.pathname);
          if (file.includes("..")) return route.abort();
          return route.fulfill({ path: (process.env.LOCAL_READER || "build/reader-site") + file });
        }
        if (process.argv.includes("--local")) return route.abort();
        return route.continue();
      }
      const key = url.pathname.split("/").at(-1);
      const index =
        ordinals.get(key)?.i ??
        entries.findIndex((row) => row[0]?.asset === key);
      if (
        !start ||
        req.method() !== "GET" ||
        (index < 0 &&
          key !== manifest &&
          url.pathname !== "/v2/documents/" + id)
      ) {
        blocked.push(req.method() + " " + url.pathname);
        return route.abort();
      }
      if (url.pathname === "/v2/documents/" + id) {
        assert.equal(url.searchParams.get("audio"), compact ? "opus" : null);
      }
      if (live) {
        if (index >= 0 && !ordinals.has(key)) blocked.push("master");
        if (ordinals.has(key) && !languages.includes(ordinals.get(key).lang))
          blocked.push("muted");
        const response = await route.fetch();
        assert.equal(response.status(), 200);
        const data = await response.body();
        if (key !== id)
          assert.equal(createHash("sha256").update(data).digest("hex"), key);
        bodies.push({
          kind: key === id ? "selector" : key === manifest ? "manifest" : index,
          bytes: data.length,
          digest: key,
        });
        return route.fulfill({ response, body: data });
      }
      const body =
        key === id ? Buffer.from(JSON.stringify({ manifest })) : read(key);
      if (ordinals.has(key) && !languages.includes(ordinals.get(key).lang))
        blocked.push("muted");
      if (compact && index >= 0 && !ordinals.has(key)) blocked.push("master");
      advance();
      if (process.env.DEBUG_LINK)
        console.warn(Math.round(link.time), key.slice(0, 7), body.length);

      bodies.push({
        kind: key === id ? "selector" : key === manifest ? "manifest" : index,
        bytes: body.length,
        digest: key,
      });

      const job = link.add(body.length);
      while (!closed && job.left > 0 && link.pending.has(job)) {
        if (
          skip &&
          !skipping &&
          key === wanted[0].digest &&
          body.length - job.left >= 4000
        ) {
          skipping = {
            digest: key,
            job,
            time: link.time,
            left: job.left,
            size: body.length,
          };
          await page.keyboard.press("ArrowRight");
        }
        await sleep(20);
        advance();
      }
      if (!closed && job.left > 0) return route.abort();
      if (!closed)
        await route.fulfill({
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "no-store",
          },
          body,
        });
    });
    await probe(page, languages);
    if (lock)
      await page.addInitScript(() => {
        window.actions = {};
        const session = navigator.mediaSession;
        if (!session)
          Object.defineProperty(navigator, "mediaSession", { value: {} });
        const handler = session?.setActionHandler?.bind(session);
        Object.defineProperty(navigator.mediaSession, "setActionHandler", {
          value: (key, fn) => {
            handler?.(key, fn);
            window.actions[key] = fn;
          },
        });
        window.elements = new Set();
        document.addEventListener(
          "visibilitychange",
          () => (window.hiddenTest = true),
        );
      });
    await page.addInitScript(() => {
      window.deviceCalls = [];
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function (...args) {
        if (this.src.startsWith("data:audio/wav;base64,")) {
          const d = (atob(this.src.split(",")[1]).length - 44) / 48000;
          if (d > 0.05) {
            window.elements?.add(this);
            this.volume = 0;
            this.addEventListener(
              "playing",
              () =>
                window.starts.push({
                  media: true,
                  scheduledAt: performance.now(),
                  d,
                }),
              { once: true },
            );
          }
        }
        return play.apply(this, args);
      };
      const speak = speechSynthesis.speak.bind(speechSynthesis);
      speechSynthesis.speak = (u) => {
        window.deviceCalls.push(performance.now());
        u.volume = 0;
        return speak(u);
      };
    });
    // Chanting has no sc_id, so open its first row via a saved session.
    if (name === "daily")
      await page.addInitScript(() => {
        const location = {
          at: "annya_chant_daily:1:1",
          title: "Daily Chanting",
          query: "",
          searching: false,
          titlesOnly: false,
          aligned: false,
          exact: false,
          scope: "",
          match: "",
          layout: "interleaved",
          language: "",
          second: "en",
          related: "",
          fraction: 0.5,
        };
        const session = {
          tabs: [{ trail: [location], index: 0 }],
          selected: 0,
          closed: [],
          history: [],
          speed: 1,
          variants: false,
          hint: true,
          chant: false,
          folded: [],
        };
        localStorage.setItem(
          "flutter.reader.session.v1",
          JSON.stringify(JSON.stringify(session)),
        );
      });
    await page.goto(
      "https://tipitaka-pali-reader.polyanova.workers.dev/?read=" +
        routeId +
        (compact ? "" : "&audio=pcm") +
        (lock ? "" : "&audioEngine=web"),
    );
    await sleep(5000);
    const before = await page.evaluate(() => performance.now());
    start = performance.now();
    await page.touchscreen.tap(280, 575);
    await page
      .waitForFunction(
        () => window.starts.length || window.deviceCalls.length,
        null,
        { timeout: 22000 },
      )
      .catch((e) => {
        if (e.name !== "TimeoutError") throw e;
      });
    advance();
    const startupBytes = Math.round(link.bytes);
    if (lock) {
      await page.evaluate(() => {
        Object.defineProperty(document, "hidden", { get: () => true });
        Object.defineProperty(document, "visibilityState", {
          get: () => "hidden",
        });
        document.dispatchEvent(new Event("visibilitychange"));
      });
    }
    const target = Number(process.env.SENTENCES || 1);
    if ((compact || lock) && target > 1) {
      const deadline =
        performance.now() +
        30000 +
        wanted.slice(0, target).reduce((n, w) => n + w.samples / 24, 0);
      while (
        performance.now() < deadline &&
        !(await page.evaluate(
          (n) => window.starts.length >= n || window.deviceCalls.length,
          target,
        ))
      )
        await sleep(100);
    }
    const { starts, deviceCalls } = await page.evaluate(() => ({
      starts: window.starts,
      deviceCalls: window.deviceCalls,
    }));
    const gaps = starts
      .slice(1)
      .map(({ t }, i) =>
        t == null || starts[i].media
          ? null
          : Math.round(1000 * (t - starts[i].t - starts[i].d)),
      );
    console.log(
      JSON.stringify({
        name,
        kbps: live ? null : kbps,
        languages,
        bodies,
        startupBytes: live ? null : startupBytes,
        media: starts.filter((s) => s.media).map((s) => s.d),
        scheduled: starts.length,
        gaps,
        skipped,
        stalls: gaps.filter((g) => g > 20).length,
        stalledMs: gaps.reduce((n, g) => (g > 20 ? n + g : n), 0),
        blocked,
        bytes: live ? null : Math.round(link.bytes),
        firstScheduledMs: starts.length
          ? Math.round(starts[0].scheduledAt - before)
          : null,
        deviceMs: deviceCalls.length
          ? Math.round(deviceCalls[0] - before)
          : null,
      }),
    );
    assert(
      bodies.some((b) => b.kind === 0),
      "Opening audio was not requested",
    );
    if (lock) {
      assert(starts.length >= target && starts.every((s) => s.media));
      const info = await page.evaluate(() => {
        const { metadata, playbackState } = navigator.mediaSession;
        return {
          title: metadata?.title,
          artist: metadata?.artist,
          state: playbackState,
          actions: Object.keys(window.actions),
          players: window.elements.size,
        };
      });
      console.log(info);
      assert.equal(info.players, 1);
      assert(info.title && info.artist && info.state === "playing");
      assert.deepEqual(info.actions.sort(), [
        "nexttrack",
        "pause",
        "play",
        "previoustrack",
      ]);
      await page.evaluate(() => window.actions.pause());
      assert.equal(
        await page.evaluate(() => navigator.mediaSession.playbackState),
        "paused",
      );
      await page.evaluate(() => window.actions.play());
      await page.waitForFunction(
        (n) => window.starts.length > n,
        starts.length,
        { polling: 100, timeout: 6000 },
      );
    }
    if (repeat) {
      assert(compact);
      for (const offline of [false, true]) {
        await page.reload();
        await sleep(4000);
        if (offline) await page.context().setOffline(true);
        const saved = await page.evaluate(async () =>
          (await (await caches.open("tpr-packs-v1")).keys()).map((r) =>
            r.url.split("audio-").at(-1),
          ),
        );
        assert(
          saved.includes(wanted[0].digest),
          JSON.stringify(
            saved.filter((key) => !key.includes("/")).slice(0, 10),
          ),
        );
        bodies.length = 0;
        const tap = await page.evaluate(() => performance.now());
        await page.touchscreen.tap(280, 575);
        await page.waitForFunction(() => window.starts.length > 0, null, {
          timeout: 6000,
        });
        const resumed = await page.evaluate(() => window.starts[0]);
        assert(
          bodies.every(
            (b) =>
              !offline &&
              (b.kind === "selector" ||
                (!saved.includes(b.digest) && ordinals.has(b.digest))),
          ),
          "Refetched cached recording or attempted offline request " +
            JSON.stringify(bodies),
        );
        console.log(
          JSON.stringify({
            name,
            languages,
            offline,
            requests: bodies.length,
            newlyRequested: bodies.map((b) => b.kind),
            firstScheduledMs: Math.round(resumed.scheduledAt - tap),
          }),
        );
      }
    }
    assert.deepEqual(blocked, []);
    if (compact) {
      if (skip) {
        assert(skipped?.savedBytes > 0, "Expected an aborted packet");
        // Next moves by passage, including both sides of the skipped pair.
        const first = wanted[0].row;
        while (wanted[0]?.row === first) wanted.shift();
      }
      assert(starts.length >= target, "George failed to start");
      assert.deepEqual(
        starts.map((a) => Math.round(a.d * 24000)),
        wanted.slice(0, starts.length).map((w) => w.samples),
      );
      assert.equal(deviceCalls.length, 0);
    }
  } finally {
    closed = true;
    if (live) await page.unrouteAll({ behavior: "wait" });
    if (persistent) await persistent.close();
    else await page.close();
  }
}
try {
  if (revised) {
    const modes = process.argv.includes("--all-modes")
      ? [["pali"], ["en"], ["pali", "en"]]
      : [["en"]];
    await Promise.all(
      modes.map((languages) =>
        check(process.env.CITATION, process.env.CITATION, 128, languages),
      ),
    );
  } else if (process.env.LIVE_PLAN) {
    assert(live && /^sn[0-9]+\.[0-9]+$/.test(process.env.CITATION));
    await check(process.env.CITATION, process.env.CITATION, 128, ["en"]);
  } else
    for (const [name, id] of [
      ["sn22_59", "sn22.59"],
      ["sn1_1", "sn1.1"],
      ["daily", ""],
    ]) {
      if (process.env.FIXTURE && process.env.FIXTURE !== name) continue;
      if (process.env.PAIR) {
        await check(name, id, 128, ["pali", "en"]);
        continue;
      }
      await Promise.all(
        (live ? [128] : [128, 256]).flatMap((rate) =>
          [["pali"], ["en"], ["pali", "en"]].map((langs) =>
            check(name, id, rate, langs),
          ),
        ),
      );
    }
} finally {
  await browser.close();
}
