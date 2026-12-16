// Mobile browser smoke test. Load the deployed UI, intercept every audio
// request and reject all network writes. Playback uses the migration snapshot.
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const { webkit, devices } = createRequire(
  new URL("../narration-admin/package.json", import.meta.url),
)("@playwright/test");
const plan = "9e5095421a81d4e945079967686c8cb7ab6c06c79b39b9ed6223a24c52ccef14";
const read = (key) => readFileSync("build/narration/release/" + key);
const { entries } = JSON.parse(
  read(JSON.parse(read("index.json")).documents[plan]),
);
const longWait = process.argv.includes("--long");
const published = process.argv.includes("--published");
import { previewResponse } from "./pool.mjs";
const lostPoll = process.argv.includes("--lost-poll");
const adjacent = lostPoll || process.argv.includes("--adjacent");
const delta = adjacent || process.argv.includes("--delta");
const prefix = delta || process.argv.includes("--prefix");
const early = prefix || process.argv.includes("--early");
assert(!(early && published));
const edition = Buffer.from(
  JSON.stringify({
    version: 2,
    edition: plan,
    entries: entries.map((row, i) => (i === 0 ? row : [])),
  }),
);
const digest = createHash("sha256").update(edition).digest("hex");
const receipt = crypto.randomUUID();
const browser = await webkit.launch({
  executablePath: process.env.WEBKIT_PATH,
});
try {
  const page = await browser.newPage({
    ...devices["iPhone 13"],
    viewport: { width: 369, height: 654 },
    deviceScaleFactor: 1,
    serviceWorkers: "block",
  });
  const events = [];
  const script = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/main.dart.js",
  );
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-store",
  };
  let lostQuery;
  let polls = 0,
    sent = 0;
  const nextReceipt = crypto.randomUUID();
  let promoted = false;
  let scheduledBeforeNext;
  let lastWait = 0;
  let promotionDelay;
  function backgroundWait(answer) {
    lastWait = performance.now();
    return answer(
      202,
      JSON.stringify({ state: "waiting", seconds: 40, receipt: nextReceipt }),
    );
  }
  await page.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (
      process.argv.includes("--local") &&
      url.pathname === "/main.dart.js" &&
      req.method() === "GET"
    )
      return route.fulfill({ path: "build/reader-site/main.dart.js" });
    if (url.hostname !== "tpr-audio.polyanova.workers.dev")
      return req.method() === "GET" ? route.continue() : route.abort();
    const answer = (status, body = "") =>
      route.fulfill({ status, headers, body });
    if (published && polls >= 2 && req.method() === "GET") {
      if (url.pathname === "/v2/documents/" + plan)
        return answer(200, JSON.stringify({ manifest: digest }));
      if (url.pathname === "/v2/assets/" + digest) return answer(200, edition);
      if (url.pathname === "/v2/assets/" + entries[0][0].asset) {
        events.push("published0");
        return answer(200, read(entries[0][0].asset));
      }
    }
    if (url.pathname === "/v2/documents/" + plan) return answer(404);
    if (url.pathname === "/v2/wait" && req.postData() === receipt) {
      if (lostPoll && polls === 2) {
        // Fail the first request for the remainder of a playing preview.
        // The retry can change intent while the first lines play.
        const state = ["part", "after", "pcm"].map((k) =>
          url.searchParams.get(k),
        );
        if (!lostQuery) {
          await page.waitForFunction(() => window.started.length >= 2, null, {
            timeout: 5000,
          });
          lostQuery = state;
          events.push("disconnect");
          return route.abort("connectionreset");
        }
        assert.deepEqual(state, lostQuery);
        events.push("recovered");
      }
      if (adjacent && polls === 3) {
        const audio = read(entries[1][0].asset);
        const length = JSON.parse(
          audio.subarray(4, 4 + audio.readUInt32BE()),
        ).length;
        assert.equal(url.searchParams.get("part"), "345-" + length);
        assert.equal(url.searchParams.has("pcm"), false);
        events.push("shared");
        await page.waitForFunction(() => window.started.length >= 3, null, {
          timeout: 12000,
        });
        scheduledBeforeNext = await page.evaluate(() => window.started.length);
        events.push("audio1");
        return answer(200, audio);
      }
      events.push("poll");
      polls++;
      if (prefix && polls === 2) {
        assert.equal(url.searchParams.get("after"), "0");
        const full = read(entries[0][0].asset);
        const start = 4 + full.readUInt32BE();
        const times = JSON.parse(full.subarray(4, start)).filter(
          (t) => t < 13.5,
        );
        const header = Buffer.from(JSON.stringify(times));
        const count = Buffer.alloc(4);
        count.writeUInt32BE(header.length);
        const body = Buffer.concat([
          count,
          header,
          full.subarray(start, start + 13.5 * 48000),
        ]);
        sent = body.length;
        events.push("prefix");
        return route.fulfill({
          status: 200,
          headers: { ...headers, "Content-Type": "application/x-tpr-prefix" },
          body,
        });
      }
      if (prefix && polls === 3) {
        assert.equal(url.searchParams.get("after"), String(sent));
        // The complete group is unavailable until the partial recording plays.
        await page.waitForFunction(() => window.started.length >= 2, null, {
          timeout: 5000,
        });
        events.push("full");
        if (delta) {
          const skip = Number(url.searchParams.get("pcm"));
          assert.equal(skip, 13.5 * 48000);
          const bytes = Uint8Array.from(read(entries[0][0].asset)).buffer;
          const res = await previewResponse({ bytes, prefix: false }, skip);
          const type = res.headers.get("Content-Type");
          assert.equal(type, "application/x-tpr-group-delta");
          return route.fulfill({
            status: 200,
            headers: { ...headers, "Content-Type": type },
            body: Buffer.from(await res.arrayBuffer()),
          });
        }
        return answer(200, read(entries[0][0].asset));
      }
      if (early && polls === 2 && url.searchParams.get("part") === "0-343") {
        events.push("early0");
        return answer(200, read(entries[0][0].asset));
      }
      return polls === 1
        ? answer(202, JSON.stringify({ state: "running", receipt }))
        : answer(204);
    }
    if (url.pathname === "/v2/wait" && req.postData() === nextReceipt) {
      const intent = url.searchParams.get("intent");
      events.push(intent);
      if (intent === "prefetch") return backgroundWait(answer);
      if (intent !== "stall") return route.abort();
      promotionDelay = performance.now() - lastWait;
      promoted = true;
      return answer(204);
    }
    if (url.pathname.startsWith("/v1/" + plan + "/")) {
      const i = Number(url.pathname.split("/").at(-1));
      if (i === 0 && polls < 2) {
        if (url.searchParams.has("check")) {
          events.push("probe");
          return answer(204);
        }
        events.push("enter");
        // Advance the Dart web stopwatch after admission. Real browser
        // timeouts and Web Audio scheduling still run at normal speed.
        if (longWait)
          await page.evaluate(() => {
            const now = performance.now.bind(performance);
            Object.defineProperty(performance, "now", {
              value: () => now() + 601000,
            });
          });
        return answer(
          202,
          JSON.stringify({
            state: "waiting",
            seconds: 4,
            receipt,
            previewThrough: adjacent ? 1 : undefined,
            part: early ? "0-343" : undefined,
          }),
        );
      }
      if (i === 1 && adjacent) events.push("unexpected-reprobe");
      if (i === 1 && !promoted) {
        if (url.searchParams.has("check")) return answer(204);
        if (url.searchParams.get("intent") !== "prefetch") return route.abort();
        events.push("enqueue-next");
        return backgroundWait(answer);
      }
      if (entries[i]?.length) {
        if (i === 0 && longWait && url.searchParams.get("check") !== "1")
          events.push("unexpected-readmission");
        if (i === 1)
          scheduledBeforeNext = await page.evaluate(
            () => window.started.length,
          );
        events.push("audio" + i);
        return answer(200, read(entries[i][0].asset));
      }
    }
    return route.abort();
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "platform", { get: () => "iPhone" });
    window.started = [];
    window.schedule = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      this.disconnect();
      const mute = this.context.createGain();
      mute.gain.value = 0;
      this.connect(mute);
      mute.connect(this.context.destination);
      const result = start.apply(this, args);
      window.started.push(this.buffer.duration);
      window.schedule.push({ at: args[0], seconds: this.buffer.duration });
      return result;
    };
  });
  await page.goto(
    "https://tipitaka-pali-reader.polyanova.workers.dev/?read=sn22.59",
  );
  const response = await script;
  const build = createHash("sha256")
    .update(await response.body())
    .digest("hex");
  console.log({ build });
  if (process.env.EXPECT_READER_SHA256)
    assert.equal(build, process.env.EXPECT_READER_SHA256);
  await page.waitForTimeout(5000);
  await page.touchscreen.tap(280, 575);
  try {
    await page.waitForFunction(() => window.started.some((s) => s > 1), null, {
      timeout: 15000,
    });
  } finally {
    console.log(events, await page.evaluate(() => window.started));
  }
  assert.deepEqual(events.slice(0, 5), [
    "probe",
    "enter",
    "poll",
    "poll",
    prefix ? "prefix" : early ? "early0" : published ? "published0" : "audio0",
  ]);
  // Normal background polls are eight seconds apart.
  const until = performance.now() + 40000;
  while (!events.includes("audio1") && performance.now() < until) {
    await page.waitForTimeout(100);
  }
  console.log(events, { promotionDelay });
  if (lostPoll) {
    for (const name of ["disconnect", "recovered", "enter", "probe"])
      assert.equal(events.filter((e) => e === name).length, 1);
  }
  if (adjacent) {
    assert(events.includes("shared"));
    assert(!events.includes("unexpected-reprobe"));
  }
  assert.equal(
    events.filter((e) => e === "enqueue-next").length,
    adjacent ? 0 : 1,
  );
  assert.equal(events.filter((e) => e === "stall").length, adjacent ? 0 : 1);
  assert.ok(events.includes("audio1"));
  if (early) {
    if (prefix) assert.ok(events.includes("full"));
    const durations = await page.evaluate(() => window.started);
    // The clean mobile profile defaults to Pali only. Compare each
    // scheduled line with the same fixture played as a complete group.
    assert.deepEqual(
      durations.slice(0, scheduledBeforeNext),
      [1.8, 6.04, 4.84],
    );
  }
  // Confirm the second group reaches Web Audio, including the handover
  // from queued background work back to foreground playback.
  await page.waitForFunction(
    (count) => window.started.length > count,
    scheduledBeforeNext,
    { timeout: adjacent ? 10000 : 5000 },
  );
  if (lostPoll) {
    const lines = await page.evaluate(() => window.schedule.slice(0, 4));
    assert.equal(lines.length, 4);
    for (let i = 1; i < lines.length; i++)
      assert(
        Math.abs(lines[i].at - lines[i - 1].at - lines[i - 1].seconds) < 0.001,
        "gap after lost poll",
      );
  }
  assert.ok(
    adjacent || promotionDelay < 7000,
    "stall should interrupt the eight-second sleep",
  );
} finally {
  await browser.close();
}
