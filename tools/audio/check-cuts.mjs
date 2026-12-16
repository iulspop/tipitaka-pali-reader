import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
const { chromium, webkit } = createRequire(
  new URL("../narration-admin/package.json", import.meta.url),
)("@playwright/test");
for (const [engine, options] of [
  [chromium, { channel: "chrome" }],
  [webkit, { executablePath: process.env.WEBKIT_PATH }],
]) {
  const browser = await engine.launch(options);
  try {
    const page = await browser.newPage({
      viewport: { width: 375, height: 735 },
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(pathToFileURL("build/narration/splits/listen.html").href);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    async function play(btn) {
      await btn.click();
      await page.waitForFunction(
        () =>
          document.querySelector("[aria-pressed=true]") ||
          document.querySelector("#status").textContent.includes("failed"),
        null,
        { timeout: 4000 },
      );
      assert.equal(await btn.getAttribute("aria-pressed"), "true");
      await page.locator("#stop").click();
    }
    for (let i = 0; i < 3; i++) {
      await page.locator("#book").selectOption({ index: i });
      for (const v of ["1", "2"]) {
        await page.locator("#join").selectOption(v);
        const buttons = page.locator("#pairs button");
        assert.equal(await buttons.count(), 4);
        for (const b of await buttons.all()) await play(b);
      }
    }
    for (const b of await page.locator("#rates button").all()) await play(b);
    await page.locator("#reveal").click();
    assert.deepEqual(
      (await page.locator("#rates button").allTextContents()).sort(),
      [24, 32, 40, 48, 64].map((x) => x + " kbps"),
    );
    assert.deepEqual(errors, []);
    console.log(engine.name(), "24 excerpts and five rates passed");
  } finally {
    await browser.close();
  }
}
