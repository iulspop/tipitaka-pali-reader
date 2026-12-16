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
      offline: !process.env.STUDY_URL,
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(process.env.STUDY_URL || pathToFileURL(file).href);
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
    assert.equal(await page.locator("select").count(), 0);
    await page
      .locator("main")
      .getByText("Bad", { exact: true })
      .first()
      .click();
    await page
      .locator("main")
      .getByText("Good", { exact: true })
      .nth(1)
      .click();
    await page.locator("textarea").first().fill("Check onset");
    await page.reload();
    assert.equal(await page.locator("#count").innerText(), "2 of 8 rated");
    await page.evaluate(() =>
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text) => {
            window.copied = text;
          },
        },
      }),
    );
    await page.getByText("Copy results").click();
    const pending = page.waitForEvent("download", { timeout: 6000 });
    await page.getByText("Save as text").click();
    const report = readFileSync(await (await pending).path(), "utf8");
    assert(
      report.includes("Version A — Bad · Check onset") &&
        report.includes("Version B — Good"),
    );
    assert.equal(report, await page.evaluate(() => window.copied));
    assert.equal(report.match(/Version [ABCD]/g).length, 8);
    assert.deepEqual(errors, []);
    console.log(
      engine.name(),
      "8 clips, focus replay, scoring and export verified",
    );
  } finally {
    await browser.close();
  }
}
