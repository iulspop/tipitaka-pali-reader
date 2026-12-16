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
const documents = JSON.parse(
  readFileSync(root + "release/index.json"),
).documents;
function read(hash) {
  const bytes = readFileSync(root + "release/" + hash);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), hash);
  return bytes;
}
const browser = await webkit.launch({
  executablePath: process.env.WEBKIT_PATH,
});
async function check(name, routeId, kbps, languages) {
  const { id } = JSON.parse(readFileSync(root + name + ".json"));
  const manifest = documents[id],
    entries = JSON.parse(read(manifest)).entries;
  const page = await browser.newPage({
    ...devices["iPhone 13"],
    viewport: { width: 369, height: 654 },
    deviceScaleFactor: 1,
    serviceWorkers: "block",
  });
  const link = new SlowLink(kbps, {
    outage: process.argv.includes("--outage") ? [3000, 8000] : [],
  });
  let start,
    closed = false;
  const bodies = [],
    blocked = [];
  const advance = () => link.advance(performance.now() - start);
  try {
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.hostname !== "tpr-audio.polyanova.workers.dev") {
        if (req.method() !== "GET") return route.abort();
        if (
          process.argv.includes("--local") &&
          url.pathname === "/main.dart.js"
        )
          return route.fulfill({ path: "build/reader-site/main.dart.js" });
        return route.continue();
      }
      const key = url.pathname.split("/").at(-1);
      const index = entries.findIndex((row) => row[0]?.asset === key);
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
      const body =
        key === id ? Buffer.from(JSON.stringify({ manifest })) : read(key);
      advance();
      const job = link.add(body.length);
      bodies.push({
        kind: key === id ? "selector" : key === manifest ? "manifest" : index,
        bytes: body.length,
      });
      while (!closed && job.left > 0) {
        await sleep(20);
        advance();
      }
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
    await page.addInitScript(() => {
      window.deviceCalls = [];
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
      "https://tipitaka-pali-reader.polyanova.workers.dev/?read=" + routeId,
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
    const { starts, deviceCalls } = await page.evaluate(() => ({
      starts: window.starts,
      deviceCalls: window.deviceCalls,
    }));
    console.log(
      JSON.stringify({
        name,
        kbps,
        languages,
        bodies,
        blocked,
        bytes: Math.round(link.bytes),
        firstScheduledMs: starts.length
          ? Math.round(starts[0].scheduledAt - before)
          : null,
        deviceMs: deviceCalls.length
          ? Math.round(deviceCalls[0] - before)
          : null,
      }),
    );
    assert.deepEqual(blocked, []);
    assert(
      bodies.some((b) => b.kind === 0),
      "Opening audio was not requested",
    );
  } finally {
    closed = true;
    await page.close();
  }
}
try {
  for (const [name, id] of [
    ["sn22_59", "sn22.59"],
    ["sn1_1", "sn1.1"],
    ["daily", ""],
  ]) {
    if (process.env.FIXTURE && process.env.FIXTURE !== name) continue;
    await Promise.all(
      [128, 256].flatMap((rate) =>
        [["pali"], ["en"], ["pali", "en"]].map((langs) =>
          check(name, id, rate, langs),
        ),
      ),
    );
  }
} finally {
  await browser.close();
}
