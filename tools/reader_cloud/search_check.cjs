const { chromium } = require("../narration-admin/node_modules/playwright");
const { serve } = require("./first_load.cjs");
const { match } = require("./reader_ready.cjs");
const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");
async function visit(browser, build) {
  const host = serve("build/" + build, { accurate: true, revalidate: true });
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    colorScheme: "light",
  });
  try {
    await new Promise((resolve) => host.server.listen(0, "127.0.0.1", resolve));
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("http://127.0.0.1:" + host.server.address().port + "/");
    await match(page, "home", build, 50000);
    await delay(1000);
    assert(!host.requests.some((r) => r.index));
    await page.touchscreen.tap(75, 775);
    await delay(500);
    await page.keyboard.type("oghatara");
    const start = performance.now();
    await page.keyboard.press("Enter");
    await match(page, "sn1", build + "-via-search", 12000);
    console.log(
      JSON.stringify({
        build,
        ms: performance.now() - start,
        shards: host.requests.filter((r) => r.index).length,
        errors,
      }),
    );
    assert.equal(errors.length, 0);
  } finally {
    await ctx.close();
    host.close();
  }
}
(async () => {
  const browser = await chromium.launch();
  try {
    for (const build of ["phase2-control", "phase2-guides-literata"])
      await visit(browser, build);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
