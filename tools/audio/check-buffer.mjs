// Mobile WebKit, real recording bytes, simulated slow GETs. Block all writes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";

const { webkit, devices } = createRequire(
  new URL("../narration-admin/package.json", import.meta.url),
)("@playwright/test");
const id = "9e5095421a81d4e945079967686c8cb7ab6c06c79b39b9ed6223a24c52ccef14";
const read = (key) => readFileSync("build/narration/release/" + key);
const manifest = JSON.parse(read("index.json")).documents[id];
const { entries } = JSON.parse(read(manifest));
const browser = await webkit.launch({
  executablePath: process.env.WEBKIT_PATH,
});
async function check(languages) {
  const page = await browser.newPage({
    ...devices["iPhone 13"],
    viewport: { width: 369, height: 654 },
    deviceScaleFactor: 1,
    serviceWorkers: "block",
  });
  const writes = [],
    groups = [];
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-store",
  };
  await page.route("**/*", async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (req.method() !== "GET") {
      if (url.hostname === "tpr-audio.polyanova.workers.dev")
        writes.push(url.pathname);
      return route.abort();
    }
    if (process.argv.includes("--local") && url.pathname === "/main.dart.js")
      return route.fulfill({ path: "build/reader-site/main.dart.js" });
    if (url.hostname !== "tpr-audio.polyanova.workers.dev")
      return route.continue();
    if (url.pathname === "/v2/documents/" + id)
      return route.fulfill({ headers, body: JSON.stringify({ manifest }) });
    const key = url.pathname.split("/").at(-1);
    const group = entries.findIndex((row) => row[0]?.asset === key);
    if (key !== manifest && group < 0) return route.abort();
    if (group >= 0) groups.push(group);
    if (group === 1) await sleep(3200);
    return route.fulfill({ headers, body: read(key) });
  });
  await page.addInitScript((languages) => {
    localStorage.setItem("flutter.ttsLanguages", JSON.stringify(languages));
    localStorage.setItem(
      "flutter.reader.layout.v1",
      JSON.stringify(
        JSON.stringify({
          mode: "interleaved",
          language: "",
          second: "en",
          category: "",
          fraction: 0.5,
        }),
      ),
    );
    window.starts = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (t, ...args) {
      this.disconnect();
      const gain = this.context.createGain();
      gain.gain.value = 0;
      this.connect(gain);
      gain.connect(this.context.destination);
      window.starts.push({
        t,
        d: this.buffer.duration,
        now: this.context.currentTime,
      });
      return start.call(this, t, ...args);
    };
  }, languages);
  await page.goto(
    "https://tipitaka-pali-reader.polyanova.workers.dev/?read=sn22.59",
  );
  await page.waitForTimeout(5000);
  await page.touchscreen.tap(280, 575);
  const count = 3 * languages.length;
  try {
    await page.waitForFunction((n) => window.starts.length > n, count, {
      timeout: 40000,
    });
    const starts = await page.evaluate(() => window.starts);
    const gaps = starts
      .slice(1)
      .map(({ t }, i) => Math.round((t - starts[i].t - starts[i].d) * 1000));
    console.log({
      languages,
      groups,
      writes,
      gaps,
      seconds: starts.slice(0, count).map((s) => s.d),
    });
    assert.deepEqual(writes, []);
    assert.equal(groups.filter((i) => i === 1).length, 1);
    assert(gaps.every((g) => Math.abs(g) <= 1));
    assert(starts.slice(1).every(({ t, now }) => t > now));
    return starts.slice(0, count).map((s) => s.d);
  } finally {
    await page.close();
  }
}
try {
  const [pi, en, both] = await Promise.all(
    [["pali"], ["en"], ["pali", "en"]].map(check),
  );
  assert.deepEqual(
    both,
    pi.flatMap((d, i) => [d, en[i]]),
  );
  assert(
    Math.abs(both.reduce((a, b) => a + b, 0) - entries[0][0].seconds) < 0.001,
  );
} finally {
  await browser.close();
}
