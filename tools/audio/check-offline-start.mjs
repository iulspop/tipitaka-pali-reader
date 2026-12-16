// Start a second browser process against the same profile with the server gone.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
const { chromium, devices, expect } = createRequire(
  new URL("../narration-admin/package.json", import.meta.url),
)("@playwright/test");
const profile = mkdtempSync(join(tmpdir(), "reader-start-"));
const live = process.argv.includes("--live");
const server = live
  ? null
  : spawn(
      "python3",
      [
        "-u",
        "-m",
        "http.server",
        "0",
        "--bind",
        "127.0.0.1",
        "--directory",
        "build/reader-site",
      ],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
let context;
try {
  const port = live
    ? null
    : String((await once(server.stdout, "data"))[0]).match(/port (\d+)/)[1];
  const origin = live
    ? "https://tipitaka-pali-reader.polyanova.workers.dev"
    : "http://127.0.0.1:" + port;
  const url = origin + "/?read=sn22.59";
  for (const offline of [false, true]) {
    context = await chromium.launchPersistentContext(profile, {
      ...devices["Pixel 5"],
      viewport: { width: 369, height: 654 },
      deviceScaleFactor: 1,
      offline,
      args: [
        "--disable-background-networking",
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE tipitaka-pali-reader.polyanova.workers.dev",
      ],
    });
    const page = context.pages()[0];
    page.on("pageerror", (e) => console.log(e.message.slice(0, 140)));
    page.on("requestfailed", (r) =>
      console.log("failed", new URL(r.url()).pathname.slice(0, 50)),
    );
    await page.addInitScript(() => {
      window.played = [];
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        this.disconnect();
        if (this.buffer.duration > 0.1)
          window.played.push(this.buffer.duration);
        return start.apply(this, args);
      };
    });
    if (!offline)
      await context.route(
        "https://tpr-audio.polyanova.workers.dev/**",
        (route) => {
          const path = new URL(route.request().url()).pathname;
          const read = (name) =>
            readFileSync("build/narration/release/" + name);
          const headers = { "Access-Control-Allow-Origin": "*" };
          if (route.request().method() !== "GET") return route.abort();
          const key = path.split("/").pop();
          if (path.startsWith("/v2/documents/"))
            return route.fulfill({
              headers,
              json: { manifest: JSON.parse(read("index.json")).documents[key] },
            });
          if (path.startsWith("/v2/assets/") && /^[a-f0-9]{64}$/.test(key))
            return route.fulfill({ headers, body: read(key) });
          return route.abort();
        },
      );
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const response = await page.goto(offline ? url + "&start=1" : url, {
      timeout: 12000,
    });
    console.log(response.url(), response.fromServiceWorker());
    if (offline) assert(response.fromServiceWorker());
    await page.waitForFunction(
      () => navigator.serviceWorker.controller != null,
      null,
      { timeout: 10000 },
    );
    await page.waitForTimeout(5000);
    if (offline)
      assert.equal(await page.evaluate(() => navigator.onLine), false);

    console.log({
      offline,
      cache: await page.evaluate(async () => await caches.keys()),
    });
    if (!offline) {
      await page.touchscreen.tap(326, 619);
      await page.waitForTimeout(600);
      await page.touchscreen.tap(123, 392);
      await page.waitForTimeout(900);
      await page.touchscreen.tap(172, 430);
      await expect
        .poll(
          () =>
            page.evaluate(async () =>
              (await (await caches.open("tpr-packs-v1")).keys()).some((r) =>
                r.url.includes("audio-download-9e5095421a81"),
              ),
            ),
          { timeout: 45000 },
        )
        .toBe(true);
    } else {
      await page.touchscreen.tap(280, 575);
      await page.waitForFunction(() => window.played.length >= 2, null, {
        timeout: 12000,
      });
      console.log(await page.evaluate(() => window.played));
      await page.waitForTimeout(1000);
      assert.deepEqual(errors, []);
    }
    await context.close();
    context = null;
    if (server && !offline) {
      server.kill();
      await once(server, "exit");
    }
  }
} catch (e) {
  if (context)
    await context
      .pages()[0]
      .screenshot({ path: "/tmp/tpr-offline-fail.png" })
      .catch(() => {});
  throw e;
} finally {
  if (context) await context.close();
  server?.kill();
  rmSync(profile, { recursive: true, force: true });
}
