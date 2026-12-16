// Exercise the Flutter speech loop with a real cached group after a gap.
// Intercept every audio request and block all other writes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const { webkit, devices } = createRequire(
  new URL("../narration-admin/package.json", import.meta.url),
)("@playwright/test");
const plan = "9e5095421a81d4e945079967686c8cb7ab6c06c79b39b9ed6223a24c52ccef14";
const read = (key) => readFileSync("build/narration/release/" + key);
const { entries } = JSON.parse(
  read(JSON.parse(read("index.json")).documents[plan]),
);
const asset = entries[1][0].asset;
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
  const requests = [];
  page.on("pageerror", (error) => console.log(error.message));
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname === "tpr-audio.polyanova.workers.dev") {
      requests.push(request.method() + " " + url.pathname);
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
  await page.goto(
    "https://tipitaka-pali-reader.polyanova.workers.dev/?read=sn22.59",
  );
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
  assert.equal(await page.evaluate(() => window.playback[0]), "device");
  assert.deepEqual(requests, ["GET /v2/documents/" + plan]);
} finally {
  await browser.close();
}
