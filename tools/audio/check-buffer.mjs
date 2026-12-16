// Mobile WebKit, real recording bytes, simulated slow GETs or production GETs with --live. Block all writes.
import { createHash } from "node:crypto";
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
const metrics = process.argv.includes("--metrics");
const live = process.argv.includes("--live");
if (live)
  assert(
    !metrics && !process.argv.includes("--local"),
    "Live playback cannot use intercepted fixtures",
  );
const partial = Buffer.from(
  JSON.stringify({
    ...JSON.parse(read(manifest)),
    entries: entries.map((row, i) => (i === 1 ? [] : row)),
  }),
);
const partialHash = createHash("sha256").update(partial).digest("hex");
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
  const measure = metrics && languages.length === 2;
  const reports = [];
  const writes = [],
    groups = [];
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-store",
  };
  const received = [];
  if (live)
    page.on("response", (response) => {
      const url = new URL(response.url());
      if (
        url.hostname === "tpr-audio.polyanova.workers.dev" &&
        response.status() === 200
      )
        received.push(url.pathname);
    });
  await page.route("**/*", async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (
      measure &&
      url.hostname === "tpr-audio.polyanova.workers.dev" &&
      req.method() === "POST"
    ) {
      if (url.pathname === "/v2/metrics") {
        reports.push(JSON.parse(req.postData()));
        return route.fulfill({ headers, status: 204 });
      }
      if (url.pathname === "/v1/" + id + "/1") {
        if (url.search === "?check=1")
          return route.fulfill({ headers, status: 204 });
        if (url.search === "?intent=prefetch") {
          groups.push(1);
          await sleep(3200);
          return route.fulfill({ headers, body: read(entries[1][0].asset) });
        }
      }
    }
    if (req.method() !== "GET") {
      if (url.hostname === "tpr-audio.polyanova.workers.dev")
        writes.push(url.pathname);
      return route.abort();
    }
    if (process.argv.includes("--local") && url.pathname === "/main.dart.js")
      return route.fulfill({ path: "build/reader-site/main.dart.js" });
    if (url.hostname !== "tpr-audio.polyanova.workers.dev")
      return route.continue();
    if (live) return route.continue();
    if (url.pathname === "/v2/documents/" + id)
      return route.fulfill({
        headers,
        body: JSON.stringify({ manifest: measure ? partialHash : manifest }),
      });
    const key = url.pathname.split("/").at(-1);
    if (measure && key === partialHash)
      return route.fulfill({ headers, body: partial });
    const group = entries.findIndex((row) => row[0]?.asset === key);
    if (key !== manifest && group < 0) return route.abort();
    if (group >= 0) groups.push(group);
    if (group === 1) await sleep(3200);
    return route.fulfill({ headers, body: read(key) });
  });
  await page.addInitScript(
    ({ languages, measure }) => {
      if (measure) localStorage.setItem("flutter.reader.playbackStats", "true");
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
          scheduledAt: performance.now(),
          d: this.buffer.duration,
          now: this.context.currentTime,
        });
        return start.call(this, t, ...args);
      };
    },
    { languages, measure },
  );
  await page.goto(
    "https://tipitaka-pali-reader.polyanova.workers.dev/?read=sn22.59",
  );
  await page.waitForTimeout(5000);
  const beforeTap = await page.evaluate(() => performance.now());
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
    if (live) {
      assert(received.includes("/v2/documents/" + id));
      assert(
        received.includes("/v2/assets/" + manifest),
        "SN 22.59 selection changed, review the baseline",
      );
      for (const path of received) {
        const group = entries.findIndex(
          (row) => path === "/v2/assets/" + row[0]?.asset,
        );
        if (group >= 0) groups.push(group);
      }
      assert(groups.includes(0));
    }
    console.log({
      live,
      firstScheduledMs: Math.round(starts[0].scheduledAt - beforeTap),
      languages,
      groups,
      writes,
      gaps,
      seconds: starts.slice(0, count).map((s) => s.d),
    });
    if (measure) {
      const deadline = performance.now() + 65000;
      while (!reports.length && performance.now() < deadline) await sleep(200);
      const [played, reused, starts, , changes, stalls, , fallbacks] =
        reports[0] ?? [];
      console.log({ played, reused, starts, changes, stalls, fallbacks });
      assert.equal(reports[0]?.length, 8);
      assert.equal(starts, 1);
      assert.equal(fallbacks, 0);
      assert.equal(stalls, 0);
      assert(played >= 60000 && changes >= 2);
      assert(Math.abs(played - reused - entries[1][0].seconds * 1000) < 10);
    }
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
