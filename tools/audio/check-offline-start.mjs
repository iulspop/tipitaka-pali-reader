// Start a second browser process against the same profile with the server gone.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
const { chromium, webkit, devices, expect } = createRequire(
  new URL("../narration-admin/package.json", import.meta.url),
)("@playwright/test");
const profile = mkdtempSync(join(tmpdir(), "reader-start-"));
const safari = process.argv.includes("--webkit");
const slow = process.argv.includes("--slow");
const miss = process.argv.includes("--miss");
assert(!(miss && slow));
const slowProbe = process.argv.includes("--slow-probe");
const replay = process.argv.includes("--replay");
assert(!(slowProbe && (slow || miss)));
const intercept = slow || miss || slowProbe;
const live = process.argv.includes("--live");
const compact=process.argv.includes("--compact");
if(compact)assert(live && replay && !intercept);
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
  const url = origin + "/?read=sn22.59"+(compact?"&audio=opus":"");
  for (const restart of [false, true]) {
    const offline = restart && !intercept;
    let pending = false;
    const probes = [],
      admissions = [];
    context = await (safari ? webkit : chromium).launchPersistentContext(
      profile,
      {
        ...devices[safari ? "iPhone 13" : "Pixel 5"],
        executablePath: safari ? process.env.WEBKIT_PATH : undefined,
        viewport: { width: 369, height: 654 },
        deviceScaleFactor: 1,
        offline,
        serviceWorkers: intercept ? "block" : "allow",
        args: safari
          ? []
          : [
              "--disable-background-networking",
              "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE tipitaka-pali-reader.polyanova.workers.dev",
            ],
      },
    );
    const page = context.pages()[0];
    const offlineReads = [];
    const externalFonts = [];
    page.on("request", (r) => {
      const target = new URL(r.url());
      if (target.hostname === "fonts.gstatic.com")
        externalFonts.push(target.pathname);
      if (
        offline &&
        (target.hostname === "tpr-audio.polyanova.workers.dev" ||
          target.pathname.startsWith("/content/"))
      ) {
        offlineReads.push(target.pathname);
      }
    });
    page.on("pageerror", (e) => console.log(e.message.slice(0, 140)));
    page.on("requestfailed", (r) =>
      console.log("failed", new URL(r.url()).pathname.slice(0, 50)),
    );
    await page.addInitScript(() => {
      window.played = [];
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function (...args) {
        if (this.src.startsWith("data:audio/wav;base64,")) {
          const duration = (atob(this.src.split(",")[1]).length - 44) / 48000;
          this.volume = 0;
          if (duration > 0.1)
            this.addEventListener("playing", () => window.played.push(duration), { once: true });
        }
        return play.apply(this, args);
      };
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        this.disconnect();
        if (this.buffer.duration > 0.1)
          window.played.push(this.buffer.duration);
        return start.apply(this, args);
      };
    });
    await context.route(
      "https://tpr-audio.polyanova.workers.dev/**",
      (route) => {
        if (restart) {
          if (miss || slowProbe) {
            const req = route.request();
            const target = new URL(req.url());
            const headers = { "Access-Control-Allow-Origin": "*" };
            if (req.method() === "GET")
              return route.fulfill({ headers, status: 404 });
            if (target.search === "?check=1") {
              probes.push(target.pathname);
              if (slowProbe) {
                pending = true;
                return;
              }
              return route.fulfill({ headers, status: 204 });
            }
            admissions.push(target.pathname);
            return route.abort();
          }
          if (slow && route.request().url().includes("/v2/documents/")) {
            pending = true;
            // Leave the catalog request unanswered until the context closes.
            return;
          }
          return route.abort();
        }
        const path = new URL(route.request().url()).pathname;
        const read = (name) => readFileSync("build/narration/release/" + name);
        const headers = { "Access-Control-Allow-Origin": "*" };
        if (route.request().method() !== "GET") return route.abort();
        if(compact)return route.continue();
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
    if (!intercept)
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
    if (!restart && replay) {
      // Warm the ordinary playback cache without using Download.
      await page.touchscreen.tap(280, 575);
      await page.waitForFunction(() => window.played.length >= 2, null, {
        timeout: 12000,
      });
      const keys = await page.evaluate(async () =>
        (await (await caches.open("tpr-packs-v1")).keys()).map(r => r.url));
      assert(keys.some(k => k.includes("audio-plan-9e5095421a81")));
      assert(!keys.some(k => k.includes("audio-download-")));
      if(compact){
        const root="build/narration/compact/";
        const index=JSON.parse(readFileSync(root+"index.json"));
        const variant=index.alternate["3cf5ee3f03174c33d4b410df366d504f19719fcd9da5936500acf451d2565199"];
        const first=JSON.parse(readFileSync(root+variant)).entries[0][0];
        for(const ordinal of [0,2])assert(keys.some(k=>k.endsWith("audio-"+first.opus[ordinal][0])));
        assert(!keys.some(k=>k.endsWith("audio-"+first.asset)));
      }
    } else if (!restart) {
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
      const start = Date.now();
      await page.touchscreen.tap(280, 575);
      await page.waitForFunction(() => window.played.length >= 2, null, {
        timeout: 12000,
      });
      const elapsed = Date.now() - start;
      const played = await page.evaluate(() => window.played);
      console.log({ elapsed, played, pending });
      assert.deepEqual(
        played.slice(0, 2).map((n) => n.toFixed(2)),
        ["1.80", "6.04"],
      );
      if (slow || slowProbe) {
        assert(pending);
        assert(elapsed < 2000);
      }
      await page.waitForTimeout(1000);
      if (miss || slowProbe) {
        console.log({ probes, admissions });
        assert(probes.some((p) => p.endsWith("/0")));
        assert.deepEqual(admissions, []);
      }
      if (offline) {
        console.log({ offlineReads });
        assert.deepEqual(offlineReads, []);
      }
      assert.deepEqual(errors, []);
    }
    assert.deepEqual(externalFonts, []);
    await context.close();
    context = null;
    if (server && !restart && !intercept) {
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
  if (server && server.exitCode === null && !server.killed) server.kill();
  rmSync(profile, { recursive: true, force: true });
}
