import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const { chromium, webkit } = createRequire(
  new URL("../narration-admin/package.json", import.meta.url),
)("@playwright/test");
for (const [engine, opts] of [
  [chromium, { channel: "chrome" }],
  [webkit, { executablePath: process.env.WEBKIT_PATH }],
]) {
  const browser = await engine.launch(opts);
  try {
    const p = await browser.newPage({
      viewport: { width: 375, height: 812 },
      offline: true,
    });
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(
      pathToFileURL("build/narration/recode/review/listen.html").href,
    );
    p.setDefaultTimeout(6000);
    const count = await p.locator("#passage option").count();
    assert(count >= 3);
    for (let i = 0; i < 2 * count; i++) {
      await p.waitForFunction(
        () =>
          document.querySelectorAll("audio").length === 3 &&
          [...document.querySelectorAll("audio")].every(
            (a) => a.readyState >= 1 && a.duration > 0,
          ),
      );
      const durations = await p
        .locator("audio")
        .evaluateAll((a) => a.map((el) => el.duration));
      assert(durations[0] >= durations[1] && durations[0] >= durations[2]);
      if (i < 6) assert(durations.every((d) => d > 2.5));
      assert(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      if (i === 0) {
        await p
          .locator("main audio")
          .first()
          .evaluate(async (a) => {
            await a.play();
            a.pause();
          });
        await p.locator('[aria-label="A Good"]').click();
        await p.locator('[aria-label="B Bad"]').click();
        await p.locator("textarea").first().fill("Test ā");
        const order = await p.evaluate(() => session.items[0].order);
        await p.reload();
        assert.equal(await p.evaluate(() => session.items[0].order), order);
        assert.equal(
          await p.locator("textarea").first().inputValue(),
          "Test ā",
        );
        assert.equal(
          await p.locator('[aria-label="B Bad"]').getAttribute("aria-pressed"),
          "true",
        );
      }
      if (i + 1 < count * 2) await p.locator("#next").click();
    }
    const download = p.waitForEvent("download");
    await p.locator("#save").click();
    const saved = JSON.parse(readFileSync(await (await download).path()));
    assert.equal(saved.results.length, count * 2);
    assert.deepEqual(
      saved.results[0].ratings.map((r) => r.vote),
      ["Good", "Bad"],
    );
    assert.equal(saved.results[0].ratings[0].note, "Test ā");
    assert.equal(
      new Set(saved.results[0].ratings.map((r) => r.version)).size,
      2,
    );
    assert.deepEqual(errors, []);
    console.log(engine.name(), count, "passages passed");
  } finally {
    await browser.close();
  }
}
