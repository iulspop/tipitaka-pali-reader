// Mobile browser smoke test. Load the deployed UI, intercept every audio
// request and reject all network writes. Playback uses the migration snapshot.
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
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-store",
  };
  let polls = 0;
  await page.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.hostname !== "tpr-audio.polyanova.workers.dev")
      return req.method() === "GET" ? route.continue() : route.abort();
    const answer = (status, body = "") =>
      route.fulfill({ status, headers, body });
    if (url.pathname === "/v2/documents/" + plan) return answer(404);
    if (url.pathname === "/v2/wait" && req.postData() === receipt) {
      events.push("poll");
      polls++;
      return polls === 1
        ? answer(202, JSON.stringify({ state: "running", receipt }))
        : answer(204);
    }
    if (url.pathname.startsWith("/v1/" + plan + "/")) {
      const i = Number(url.pathname.split("/").at(-1));
      if (i === 0 && polls < 2) {
        if (url.searchParams.has("check")) {
          events.push("probe");
          return answer(204);
        }
        events.push("enter");
        return answer(
          202,
          JSON.stringify({ state: "waiting", seconds: 4, receipt }),
        );
      }
      if (entries[i]?.length) {
        events.push("audio" + i);
        return answer(200, read(entries[i][0].asset));
      }
    }
    return route.abort();
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "platform", { get: () => "iPhone" });
    window.started = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      const result = start.apply(this, args);
      window.started.push(this.buffer.duration);
      return result;
    };
  });
  await page.goto(
    "https://tipitaka-pali-reader.polyanova.workers.dev/?read=sn22.59",
  );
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
    "audio0",
  ]);
} finally {
  await browser.close();
}
