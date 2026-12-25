// Exercise the complete Worker, simulated admission and real cached playback.
// Only local release files are reachable. No external job, clipboard or share.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync as read } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { Miniflare } = require("../audio/node_modules/miniflare");
const { chromium } = require("../narration-admin/node_modules/playwright");
const root = "build/observability-release",
  host = "https://tipitakapalireader.org";
const audio = "build/narration/release/";
const plan = JSON.parse(read("build/narration/sn1_1.json")).id;
const manifest = JSON.parse(read(audio + "index.json")).documents[plan];
const selection = { work: "sn1.1", ids: ["p7-1"], languages: ["pi", "en"] };
test("private selection waits for one missing group, previews its committed master and publishes a playable story", async (t) => {
  let unavailable = false,
    available = false,
    started = 0,
    waited = 0,
    exposed = 0;
  const mf = new Miniflare({
    modules: true,
    scriptPath: "build/reader-routes.mjs",
    compatibilityDate: "2026-08-06",
    compatibilityFlags: ["nodejs_compat"],
    d1Databases: ["SHARES"],
    r2Buckets: ["SHARE_BUCKET"],
    bindings: { SHARE_WRITES: "on" },
    ratelimits: {
      SHARE_LIMIT: { namespace_id: "1", simple: { limit: 30, period: 60 } },
    },
    serviceBindings: {
      ASSETS: async (req) =>
        new Response(read(root + new URL(req.url).pathname)),
    },
    outboundService: async (req) => {
      assert.equal(req.method, "GET");
      const path = new URL(req.url).pathname;
      if (unavailable) return new Response(null, { status: 503 });
      if (path === "/v2/documents/" + plan)
        return available
          ? Response.json({ manifest })
          : new Response(null, { status: 404 });
      assert.match(path, /^\/v2\/assets\/[0-9a-f]{64}$/);
      return new Response(read(audio + path.split("/").at(-1)));
    },
  });
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("SHARES");
  await db.exec(
    read("tools/sharing/schema.sql", "utf8")
      .replace(/^--.*$/gm, "")
      .replace(/\s+/g, " ")
      .replaceAll(/; (?=CREATE)/g, ";\n")
      .trim(),
  );
  const browser = await chromium.launch({
    args: ["--autoplay-policy=user-gesture-required"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 390, height: 840 },
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.setDefaultTimeout(12000);
  await page.route("**/*", async (route) => {
    const req = route.request(),
      u = new URL(req.url()),
      path = u.pathname;
    if (u.protocol === "blob:") return route.continue();
    if (u.origin !== host) {
      if (path === "/v1/" + plan + "/0") {
        started++;
        return route.fulfill({
          status: 202,
          headers: { "access-control-allow-origin": "*" },
          json: { receipt: "receipt", state: "waiting" },
        });
      }
      if (path === "/v2/wait" && req.postData() === "receipt") {
        waited++;
        available = true;
        return route.fulfill({
          status: 204,
          headers: { "access-control-allow-origin": "*" },
        });
      }
      return route.abort();
    }
    if (path.startsWith("/v1/") || path === "/v2/wait") return route.abort();
    if (path === "/")
      return route.fulfill({
        contentType: "text/html",
        body: '<meta charset="utf-8"><link rel="stylesheet" href="/sharing.css"><script src="/sharing.js"></script>',
      });
    if (path === "/sharing.js" || path === "/sharing.css")
      return route.fulfill({
        path:
          "tools/sharing/" + (path.endsWith("js") ? "client.js" : "style.css"),
      });
    if (path === "/sharing-telemetry.js")
      return route.fulfill({ body: "", contentType: "application/javascript" });
    if (path.startsWith("/assets/"))
      return route.fulfill({ path: root + path });
    if (path === "/api/v1/shares") exposed++;
    const result = await mf.dispatchFetch(host + path, {
      method: req.method(),
      headers: { ...req.headers(), origin: host },
      body: req.postData() ?? undefined,
    });

    return route.fulfill({
      status: result.status,
      headers: Object.fromEntries(result.headers),
      body: Buffer.from(await result.arrayBuffer()),
    });
  });
  await page.goto(host);
  await page.evaluate(({ ids, languages }) => {
    Object.defineProperty(navigator, "share", {
      value: async ({ url }) => (window.shared = url),
    });
    void tprOpenClip(
      "https://palireader.org/read/sn1.1",
      "excerpt",
      "selection",
      "",
      { ids, languages },
    );
  }, selection);

  await page.getByText("Preparing narration…").waitFor();
  const make = page.getByText("Create public link");
  assert.ok(await make.isDisabled());
  await page.waitForFunction(
    () => document.querySelector("audio")?.duration > 0,
  );
  assert.deepEqual([started, waited, exposed], [1, 1, 0]);
  assert.equal(
    (await db.prepare("SELECT count(*) n FROM publications").first()).n,
    0,
  );
  await page.locator("input[type=checkbox]").check();
  await make.click();
  await page.getByText("Share clip").click();
  const url = await page.evaluate(() => window.shared);
  const path = new URL(url).pathname;
  const cover = await mf.dispatchFetch(host + path + "/cover.png");
  const bytes = Buffer.from(await cover.arrayBuffer());
  assert.equal(cover.headers.get("content-type"), "image/png");
  assert.deepEqual(
    [bytes.readUInt32BE(16), bytes.readUInt32BE(20)],
    [720, 1280],
  );
  await page.goto(host + path);
  assert.equal(
    await page.locator('meta[property="og:image"]').getAttribute("content"),
    host + path + "/cover.png",
  );
  await page.waitForFunction(
    () =>
      document.querySelector("main").classList.contains("tap-to-play") ||
      !document.querySelector("audio").paused,
  );
  if (await page.evaluate(() => document.querySelector("audio").paused))
    await page.keyboard.press("Space");
  await page.waitForFunction(
    () => document.querySelector("audio").currentTime > 0.2,
  );
  await page.keyboard.press("Space");
  await page.waitForFunction(() => document.querySelector("audio").paused);
  await page.keyboard.press("Space");
  await page.waitForFunction(() => !document.querySelector("audio").paused);
  await page.screenshot({ path: "build/story-immersive.png" });
  const overlay = page.locator("main>nav");
  await page.locator("article").click();
  assert.equal(
    await overlay.evaluate((el) => getComputedStyle(el).opacity),
    "1",
  );
  await page.screenshot({ path: "build/story-controls.png" });
  assert.equal(await overlay.locator("a,button").count(), 2);
  await page.locator("article").click();
  assert.equal(
    await overlay.evaluate((el) => getComputedStyle(el).opacity),
    "0",
  );
  assert.equal(await page.locator("audio").evaluate((a) => a.paused), false);
  // A missing recording service must never silently publish a text clip.
  unavailable = true;
  await page.goto(host);
  await page.evaluate(({ ids, languages }) => {
    void tprOpenClip(
      "https://palireader.org/read/sn1.1",
      "excerpt",
      "highlight",
      "",
      { ids, languages },
    );
  }, selection);
  await page.getByText("Retry audio").waitFor();
  await page.locator("input[type=checkbox]").check();
  assert.ok(await make.isDisabled());
  assert.ok(await page.getByText("Download video").isDisabled());
  await page.getByText("Use silent clip").click();
  await page.locator("input[type=checkbox]").check();
  assert.ok(await make.isEnabled());
  assert.deepEqual(errors, []);
  assert.equal(exposed, 1);
  await db
    .prepare("UPDATE publications SET state='withdrawn' WHERE kind='clip'")
    .run();
  assert.equal(
    (await mf.dispatchFetch(host + path + "/cover.png")).status,
    410,
  );
});
