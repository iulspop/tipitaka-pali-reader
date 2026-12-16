import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const { chromium, webkit, devices } = createRequire(
  new URL("../narration-admin/package.json", import.meta.url),
)("@playwright/test");
const file = resolve("build/narration/pronunciation/listen.html");
const raw = readFileSync(file, "utf8");
assert(
  !/kannada|devanagari|sinhala|roman|private\/trials|answer-key/i.test(
    raw.replaceAll(/base64,[A-Za-z0-9+/=]+/g, ""),
  ),
);
for (const [engine, options] of [
  [chromium, { channel: "chrome" }],
  [webkit, { executablePath: process.env.WEBKIT_PATH }],
]) {
  const browser = await engine.launch(options);
  try {
    const page = await browser.newPage({
      ...devices["iPhone 13"],
      offline: true,
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(pathToFileURL(file).href);
    assert.equal(await page.locator("audio").count(), 8);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    for (const item of await page.locator("article").all()) {
      const audio = item.locator("audio");
      await audio.evaluate((a) => {
        a.muted = true;
        a.load();
      });
      await item.getByText("Replay focus line").click();
      await audio.evaluate(async (a) => {
        for (let n = 0; n < 75; n++) {
          if (
            !a.paused &&
            a.currentTime > 2 &&
            a.duration > a.currentTime &&
            a.readyState >= 2
          ) {
            a.pause();
            return;
          }
          await new Promise((r) => setTimeout(r, 40));
        }
        throw Error("Audio playback failed: " + a.error?.message);
      });
    }
    await page.locator("select").first().selectOption("4");
    await page.locator("textarea").first().fill("Check onset");
    const pending = page.waitForEvent("download", { timeout: 6000 });
    await page.getByText("Save scores").click();
    const report = readFileSync(await (await pending).path(), "utf8");
    assert(report.includes("Initial ch 4") && report.includes("Check onset"));
    assert.equal(report.match(/Version [ABCD]/g).length, 8);
    assert.deepEqual(errors, []);
    console.log(
      engine.name(),
      "8 clips, focus replay, scoring and export verified offline",
    );
  } finally {
    await browser.close();
  }
}
