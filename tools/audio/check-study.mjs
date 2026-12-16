import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
const { chromium, webkit, devices } = createRequire(
  new URL("../narration-admin/package.json", import.meta.url),
)("@playwright/test");
const url = pathToFileURL(resolve("build/narration/quality/codecs.html")).href;
for (const [engine, profile, options] of [
  [chromium, "Pixel 5", { channel: "chrome" }],
  [webkit, "iPhone 13", { executablePath: process.env.WEBKIT_PATH }],
]) {
  const browser = await engine.launch(options);
  try {
    const page = await browser.newPage(devices[profile]);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (route) =>
      route.request().url() === url ? route.continue() : route.abort(),
    );
    await page.addInitScript(() => {
      const connect = AudioBufferSourceNode.prototype.connect;
      AudioBufferSourceNode.prototype.connect = function (dest) {
        const silent = this.context.createGain();
        silent.gain.value = 0;
        silent.connect(dest);
        return connect.call(this, silent);
      };
    });
    await page.goto(url);
    for (let work = 0; work < 3; work++)
      for (const ext of ["opus", "mp3", "m4a", "separate"]) {
        const result = await page.evaluate(
          ([index, format]) => {
            document.querySelector("#work").selectedIndex = index;
            document.querySelector("#codec").value = format;
            return window.load();
          },
          [work, ext],
        );
        console.log(profile, work, ext, JSON.stringify(result));
        assert(!result.error);
        assert(result.correlation > 0.98);
        assert(result.ratio > 0 && result.ratio < 0.25);
        if (ext === "separate") {
          assert.equal(result.durationDeltaMs, 0);
          assert.deepEqual(result.parts, [
            [0, 0, 0],
            [0, 0, 0],
          ]);
          assert(Number.isFinite(result.join.decoded));
        }
        if (ext === "opus") assert.deepEqual(result.anchors, [0, 0, 0]);
      }
    // Check both signs of a known delay independently of browser codecs.
    const delays = await page.evaluate(() => {
      const a = new Float32Array(48000);
      let seed = 42;
      for (let i = 0; i < a.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        a[i] = seed / 2 ** 32 - 0.5;
      }
      const b = new Float32Array(a.length + 317);
      b.set(
        a.map((v) => v * 0.5),
        317,
      );
      return [compare(a, b).anchors, compare(b, a).anchors, compare(a, b).gain];
    });
    assert.deepEqual(delays, [[317, 317, 317], [-317, -317, -317], 2]);
    await page.screenshot({
      path: "build/narration/quality/" + engine.name() + ".png",
    });
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    for (let i = 0; i < 8; i++) {
      for (const label of ["A", "B", "X"])
        await page.getByRole("button", { name: label, exact: true }).tap();
      await page.waitForFunction(
        () => source?.context.state === "running",
        null,
        { timeout: 3000 },
      );
      const answer = await page.evaluate(() => target);
      await page
        .locator("#answer button")
        .nth(i === 3 ? 1 - answer : answer)
        .tap();
    }
    assert.match(await page.locator("#result").innerText(), /7 of 8/);
    await page.locator("#reset").tap();
    assert(await page.locator("#answer button").first().isDisabled());
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
