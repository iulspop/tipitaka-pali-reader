// Exercise the Flutter speech loop with a real cached group after a gap.
// Intercept every audio request and block all other writes.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const { webkit, devices, expect } = createRequire(
  new URL("../narration-admin/package.json", import.meta.url),
)("@playwright/test");
const plan = "9e5095421a81d4e945079967686c8cb7ab6c06c79b39b9ed6223a24c52ccef14";
const read = (key) => readFileSync("build/narration/release/" + key);
const { entries } = JSON.parse(
  read(JSON.parse(read("index.json")).documents[plan]),
);
const asset = entries[1][0].asset;
const browser = await webkit.launchPersistentContext("", {
  executablePath: process.env.WEBKIT_PATH,

  ...devices["iPhone 13"],
  viewport: { width: 369, height: 654 },
  deviceScaleFactor: 1,
  serviceWorkers: "block",
});
try {
  const page = await browser.newPage();
  const requests = [];
  const catalogGap = process.argv.includes("--catalog-gap");
  const restart = process.argv.includes("--restart") || catalogGap;
  const manifest = JSON.parse(read("index.json")).documents[plan];
  const partial = Buffer.from(
    JSON.stringify({
      ...JSON.parse(read(manifest)),
      entries: entries.map((row, i) => (i === 0 ? [] : row)),
    }),
  );
  const revision = createHash("sha256").update(partial).digest("hex");
  const borrowed = process.argv.includes("--borrowed");
  const outage = process.argv.includes("--outage");
  const holds = ["publishing", "uncertain"].filter((state) =>
    process.argv.includes("--" + state),
  );
  const [hold] = holds;
  const admissions = [];
  assert([outage, restart, borrowed, ...holds].filter(Boolean).length <= 1);
  let downloading = borrowed;
  let online = restart;
  page.on("pageerror", (error) => console.log(error.message));
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname === "tpr-audio.polyanova.workers.dev") {
      requests.push(request.method() + " " + url.pathname);
      if (catalogGap) {
        const headers = { "Access-Control-Allow-Origin": "*" };
        if (request.method() === "POST") {
          if (url.search !== "?check=1") admissions.push(url.pathname);
          return route.fulfill({
            headers,
            status: url.search === "?check=1" ? 204 : 503,
          });
        }
        if (url.pathname === "/v2/documents/" + plan)
          return route.fulfill({
            headers,
            json: { manifest: online ? manifest : revision },
          });
        const key = url.pathname.split("/").pop();
        if (key === revision) return route.fulfill({ headers, body: partial });
        if (key === manifest || entries.some((row) => row[0]?.asset === key))
          return route.fulfill({ headers, body: read(key) });
        return route.fulfill({ headers, status: 404 });
      }
      if (hold) {
        const headers = { "Access-Control-Allow-Origin": "*" };
        if (request.method() === "GET")
          return route.fulfill({ headers, status: 404 });
        if (url.search === "?check=1")
          return route.fulfill({ headers, status: 204 });
        const group = Number(url.pathname.split("/").pop());
        admissions.push(group);
        if (group === 0)
          return route.fulfill({ headers, status: 503, json: { state: hold } });
        if (group === 1) return route.fulfill({ headers, body: read(asset) });
        return route.fulfill({ headers, status: 503 });
      }
      if (downloading) {
        const headers = { "Access-Control-Allow-Origin": "*" };
        if (request.method() !== "GET") return route.abort();
        if (url.pathname === "/v2/documents/" + plan)
          return route.fulfill({ headers, status: 404 });
        if (url.pathname === "/v2/reuse/" + plan + "/0")
          return route.fulfill({
            headers,
            json: {
              edition: plan,
              start: 0,
              total: entries.length,
              assets: entries.map((r, i) =>
                i === 1 || i === 2 ? r[0].asset : null,
              ),
            },
          });
        if (url.pathname === "/v2/assets/" + asset)
          return route.fulfill({ headers, body: read(asset) });
        return route.abort("internetdisconnected");
      }
      if (outage) {
        const headers = { "Access-Control-Allow-Origin": "*" };
        if (request.method() === "GET")
          return route.fulfill({ headers, status: 404 });
        if (url.search !== "?check=1") requests.push("unexpected admission");
        return route.fulfill({ headers, status: 502 });
      }
      if (online) {
        const headers = { "Access-Control-Allow-Origin": "*" };
        if (url.pathname === "/v2/documents/" + plan)
          return route.fulfill({ headers, status: 404 });
        if (url.pathname === "/v1/" + plan + "/0")
          return route.fulfill({ headers, body: read(entries[0][0].asset) });
      }
      return route.abort("internetdisconnected");
    }
    if (request.method() !== "GET") return route.abort();
    if (process.argv.includes("--local") && url.pathname === "/main.dart.js")
      return route.fulfill({ path: "build/reader-site/main.dart.js" });
    return route.continue();
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "platform", { get: () => "iPhone" });
    window.playback = [];
    // Emulate device completion, independent of installed system voices.
    Object.defineProperty(
      Object.getPrototypeOf(window.speechSynthesis),
      "speak",
      {
        value(utterance) {
          window.playback.push("device");
          setTimeout(() => utterance.onend(new Event("end")), 50);
        },
      },
    );
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      this.disconnect();
      const silence = this.context.createGain();
      silence.gain.value = 0;
      this.connect(silence);
      silence.connect(this.context.destination);
      const result = start.apply(this, args);
      if (this.buffer.duration > 0.1) window.playback.push("recording");
      return result;
    };
  });
  const script = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/main.dart.js",
  );
  await page.goto(
    // This probe checks sample scheduling on the Web Audio engine.
    "https://tipitaka-pali-reader.polyanova.workers.dev/?read=sn22.59&audioEngine=web",
  );
  const build = createHash("sha256")
    .update(await (await script).body())
    .digest("hex");
  console.log({ build });
  if (process.env.EXPECT_READER_SHA256)
    assert.equal(build, process.env.EXPECT_READER_SHA256);
  if (restart) {
    await page.waitForTimeout(5000);
    await page.touchscreen.tap(280, 575);
    await page.waitForFunction(
      () => window.playback.includes("recording"),
      null,
      { timeout: 12000 },
    );
    const pointer = "/__reader_cache/audio-played-" + plan + "-0";
    const lookup = () =>
      page.evaluate(async (key) => (await caches.match(key))?.text(), pointer);
    await expect.poll(lookup).toBe(entries[0][0].asset);
    if (catalogGap) {
      assert(requests.includes("GET /v2/assets/" + entries[0][0].asset));
      assert(requests.every((request) => request.startsWith("GET ")));
    } else assert.ok(requests.includes("POST /v1/" + plan + "/0"));
    online = false;
    await page.reload();
    assert.equal(await lookup(), entries[0][0].asset);
    requests.length = 0;
  } else if (borrowed) {
    await page.waitForTimeout(5000);
    await page.touchscreen.tap(326, 619);
    await page.waitForTimeout(600);
    await page.touchscreen.tap(123, 392);
    await page.waitForTimeout(900);
    await page.touchscreen.tap(172, 430);
    await expect
      .poll(() => requests.includes("GET /v2/assets/" + entries[2][0].asset))
      .toBe(true);
    assert(requests.every((request) => request.startsWith("GET ")));
    const pointer = "/__reader_cache/audio-borrowed-" + plan + "-1";
    const lookup = () =>
      page.evaluate(async (key) => (await caches.match(key))?.text(), pointer);
    assert.equal(await lookup(), asset);
    console.log("Interrupted after first borrowed passage", requests);
    downloading = false;
    await page.reload();
    assert.equal(await lookup(), asset);
    requests.length = 0;
  } else if (!hold)
    await page.evaluate(
      async ({ plan, asset, bytes }) => {
        const cache = await caches.open("tpr-packs-v1");
        const prefix = "/__reader_cache/audio-";
        await cache.put(
          prefix + asset,
          new Response(Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))),
        );
        await cache.put(
          prefix + "download-" + plan,
          new Response(
            JSON.stringify({
              version: 2,
              edition: plan,
              entries: [[], [{ asset }]],
            }),
          ),
        );
      },
      { plan, asset, bytes: read(asset).toString("base64") },
    );
  await page.waitForTimeout(5000);
  await page.touchscreen.tap(280, 575);
  try {
    await page.waitForFunction(
      () => window.playback.includes("recording"),
      null,
      {
        timeout: 12000,
      },
    );
  } finally {
    console.log(
      requests,
      await page.evaluate(() => window.playback.slice(0, 20)),
    );
  }
  assert.equal(
    await page.evaluate(() => window.playback[0]),
    restart ? "recording" : "device",
  );
  if (hold) {
    assert.deepEqual(
      admissions.filter((g) => g <= 1),
      [0, 1],
    );
    assert.deepEqual(await page.evaluate(() => window.playback.slice(0, 4)), [
      "device",
      "device",
      "device",
      "recording",
    ]);
  } else if (catalogGap) {
    assert(requests.includes("GET /v2/assets/" + revision));
    assert(requests.includes("POST /v1/" + plan + "/0"));
    assert(!requests.includes("GET /v2/assets/" + entries[0][0].asset));
    assert.deepEqual(admissions, []);
  } else if (outage) {
    assert.deepEqual(requests.slice(0, 3), [
      "GET /v2/documents/" + plan,
      "POST /v1/" + plan + "/0",
      "POST /v1/" + plan + "/1",
    ]);
    assert(!requests.includes("unexpected admission"));
  } else assert.deepEqual(requests, ["GET /v2/documents/" + plan]);
} finally {
  await browser.close();
}
