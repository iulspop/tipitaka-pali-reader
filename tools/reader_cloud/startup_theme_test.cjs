// Run after build_web.py --reading-preview with KBPS=80000.
const assert = require("node:assert/strict");
const { chromium } = require("../narration-admin/node_modules/playwright");
const { serve } = require("./first_load.cjs");

(async () => {
  const { server, close } = serve("build/observability-release", { accurate: true });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  const browser = await chromium.launch();
  try {
    for (const [colorScheme, mode, expected] of [
      ["dark", null, "#171512"],
      ["light", null, "#fffdf6"],
      ["dark", "paper", "#fffdf6"],
      ["light", "night", "#171512"],
      ["dark", "parchment", "#f5ebd6"],
      ["dark", "highContrast", "#ffffff"],
    ]) {
      const page = await browser.newPage({
        colorScheme,
        viewport: { width: 480, height: 360 },
      });
      await page.addInitScript((mode) => {
        if (mode)
          localStorage.setItem(
            "flutter.reader.session.v1",
            JSON.stringify(JSON.stringify({ mode })),
          );
      }, mode);
      // Hold the catalog so we can inspect Flutter before the workspace opens.
      await page.route("**/*", (route) => {
        const url = route.request().url();
        if (!url.startsWith(base + "/")) return route.abort();
        if (url.startsWith(base + "/content/")) return;
        return route.continue();
      });
      const rgb =
        "rgb(" +
        expected
          .slice(1)
          .match(/../g)
          .map((hex) => parseInt(hex, 16))
          .join(", ") +
        ")";
      for (const path of ["/read/mn10.html", "/"]) {
        await page.goto(base + path, { waitUntil: "domcontentloaded" });
        const colors = await page.evaluate(() => [
          document.querySelector('meta[name="theme-color"]').content,
          ...Array.from(
            document.querySelectorAll("html, body, #preview"),
            (el) => getComputedStyle(el).backgroundColor,
          ),
        ]);
        assert.deepEqual(colors, [
          expected,
          rgb,
          rgb,
          ...(path === "/" ? [] : [rgb]),
        ]);
      }
      await page.waitForSelector("flt-semantics-placeholder", {
        state: "attached",
      });
      await page.waitForTimeout(400);
      const png = await page.screenshot({
        clip: { x: 5, y: 5, width: 1, height: 1 },
      });
      const pixel = await page.evaluate(async (bytes) => {
        const image = await createImageBitmap(
          new Blob([bytes], { type: "image/png" }),
        );
        const ctx = new OffscreenCanvas(1, 1).getContext("2d");
        ctx.drawImage(image, 0, 0);
        return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3);
      }, new Uint8Array(png));
      assert.equal("rgb(" + pixel.join(", ") + ")", rgb);
      console.log(colorScheme, mode || "automatic", expected);
      await page.close();
    }
  } finally {
    await browser.close();
    close();
  }
})();
