// Read-only release check. Intercept all analytics locally and block all writes.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { validate } from "../observability/contracts/events.mjs";
import { stagedClips } from "../observability/fixtures/clip-transport.mjs";

const pw = createRequire(import.meta.url)(
  "../narration-admin/node_modules/playwright",
);
const [id, build] = process.argv.slice(2);
assert.match(
  id ?? "",
  /^[a-zA-Z0-9_-]{22}$/,
  "Supply an approved public narrated clip ID",
);
assert.match(build ?? "", /^[a-f0-9]{16}$/, "Supply the reader build");
const host = "https://tipitakapalireader.org",
  short = "https://palireader.org";
const path = "/c/" + id;
const crawler = {
  headers: { "user-agent": "WhatsApp/2.24.1 i" },
  redirect: "manual",
};
const redirect = await fetch(short + path, crawler);
assert.equal(redirect.status, 301);
assert.equal(redirect.headers.get("location"), host + path);
const response = await fetch(host + path, crawler);
assert.equal(response.status, 200);
const html = await response.text();
assert.ok(html.includes('rel="canonical" href="' + host + path + '"'));
assert.ok(
  html.includes('property="og:image" content="' + host + path + '/cover.png"'),
);
assert.ok(html.includes('name="robots" content="noindex"'));
const cover = await fetch(host + path + "/cover.png", crawler);
assert.equal(cover.status, 200);
assert.equal(cover.headers.get("content-type"), "image/png");
const png = Buffer.from(await cover.arrayBuffer());
assert.equal(png.readUInt32BE(16), 720);
assert.equal(png.readUInt32BE(20), 1280);
console.log("Single redirect and full portrait cover verified");

for (const [engine, automatic, report] of [
  ["chromium", false, true],
  ["webkit", false, true],
  ["chromium", true, true],
  ["chromium", true, false],
]) {
  const browser = await pw[engine].launch(
    automatic ? { args: ["--autoplay-policy=no-user-gesture-required"] } : {},
  );
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    page.setDefaultTimeout(12000);
    const requests = [],
      events = [],
      unexpected = [],
      errors = [];
    page.on("pageerror", (err) => errors.push(err.name));
    await page.addInitScript(
      (enabled) =>
        localStorage.setItem("tpr.experience.v1", enabled ? "yes" : "no"),
      report,
    );
    await page.route("**/*", (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin === host && url.pathname === "/api/telemetry") {
        requests.push(req);
        if (!url.search && req.method() === "POST")
          events.push(...req.postDataJSON());
        return route.fulfill({ status: 202, body: "" });
      }
      if (
        ["HEAD", "GET"].includes(req.method()) &&
        (url.href === short + path ||
          (url.origin === host &&
            (url.pathname === path ||
              url.pathname.startsWith("/share-media/" + id + "/") ||
              url.pathname.startsWith("/assets/") ||
              [
                "/sharing-telemetry.js",
                "/sharing.css",
                "/sharing.js",
                "/favicon.png",
              ].includes(url.pathname))))
      )
        return route.continue();
      if (
        !["HEAD", "GET"].includes(req.method()) ||
        url.pathname.startsWith("/api/")
      )
        unexpected.push(req.method());
      return route.abort();
    });
    await page.goto(short + path, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(
      () =>
        !document.querySelector("audio").paused ||
        document.querySelector(".tap-to-play"),
    );
    const manual = await page.locator("audio").evaluate((a) => {
      a.muted = true;
      return a.paused;
    });
    if (automatic) assert.equal(manual, false);
    if (manual)
      await page.getByRole("button", { name: "Play", exact: true }).tap();
    await page.waitForFunction(
      () => document.querySelector("audio").currentTime > 0.6,
    );
    const nav = page.locator("main>nav");
    assert.deepEqual(await nav.locator("a,button").allTextContents(), [
      "Read in context",
      "Share clip",
    ]);
    const shown = async (expected) =>
      page.waitForFunction(
        (value) =>
          getComputedStyle(document.querySelector("main>nav")).opacity ===
          value,
        expected,
      );
    await shown("0");
    await page.locator("article").tap();
    await shown("1");
    await page.locator("article").tap();
    await shown("0");
    assert.equal(await page.locator("audio").evaluate((a) => a.paused), false);
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await page.waitForTimeout(700);
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpected, []);
    if (!report) assert.equal(requests.length, 0);
    else {
      assert(!JSON.stringify(events).includes(id));
      for (const event of events) {
        assert.ok(validate(event, "reader"), event.name);
        assert.equal(event.reader_build, build);
      }
      const counts = await stagedClips(build, requests);
      assert.deepEqual(
        [
          counts.visits,
          counts.eligible,
          counts.taps,
          counts.tapStarts,
          counts.automatic,
          counts.started,
        ],
        [1, 1, +manual, +manual, +!manual, 1],
      );
    }
    console.log(
      engine,
      manual ? "manual" : "automatic",
      report
        ? "intake, association, SQL and growth verified"
        : "opt-out verified",
    );
  } finally {
    await browser.close();
  }
}
