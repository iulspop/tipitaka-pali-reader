const assert = require("node:assert/strict");
const { chromium } = require("../narration-admin/node_modules/playwright");
process.env.PREVIEW_ROOT = "build/reader-preview";
process.env.KBPS = "120000";
process.env.LATENCY = "10";
const { preview } = require("./reading_preview.cjs");
async function run() {
  const host = preview("request");
  await new Promise((resolve) => host.server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + host.server.address().port;
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ serviceWorkers: "block" });
    const denied = [];
    await ctx.route("**/*", (r) => {
      const u = new URL(r.request().url());
      if (u.origin === base && !/narrat|speech|generate/.test(u.pathname))
        return r.continue();
      denied.push(u.hostname);
      return r.abort();
    });
    const p = await ctx.newPage();
    p.setDefaultTimeout(14000);
    p.on("pageerror", (e) => console.log(e.message));
    const state = (page) =>
      page.evaluate(() => {
        const s = JSON.parse(sessionStorage.getItem("tpr.trail"));
        return [
          location.pathname + location.search + location.hash,
          s.tabs.length,
          s.selected,
          history.state?.tpr,
        ];
      });
    async function enter(page, path) {
      if (path) await page.goto(base + path);
      else await page.reload();
      await page.locator("#open").click();
      await page.waitForSelector("#preview", { state: "detached" });
      await page.waitForTimeout(450);
      console.log(await state(page));
    }
    await enter(p, "/read/sn1.1#p7-1");
    const first = await state(p);
    assert.ok(first[3]);
    await p.keyboard.press(
      ((await p.evaluate(() => navigator.platform.includes("Mac")))
        ? "Meta"
        : "Control") + "+t",
    );
    await p.waitForFunction(() => location.pathname === "/");
    const second = await state(p);
    assert.equal(second[1], first[1] + 1);
    await p.goBack();
    await p.waitForFunction(
      () => JSON.parse(sessionStorage.getItem("tpr.trail")).selected === 0,
    );
    assert.equal((await state(p))[3], first[3]);
    await p.goForward();
    await p.waitForFunction(
      () => JSON.parse(sessionStorage.getItem("tpr.trail")).selected === 1,
    );
    await p.goBack();
    await p.waitForTimeout(450);
    await enter(p);
    assert.equal((await state(p))[1], second[1]);
    const other = await ctx.newPage();
    await enter(other, "/read/mn10/en#p313-1");
    assert.equal((await state(other))[1], 1);
    assert.equal((await state(p))[1], second[1]);
    await enter(p, "/read/sn56.11#p2475-1");
    await p.goBack();
    await p.waitForURL(base + first[0]);
    await p.waitForLoadState("domcontentloaded");
    if (await p.locator("#preview").count()) {
      await p.locator("#open").click();
      await p.waitForSelector("#preview", { state: "detached" });
    }
    await p.waitForFunction(
      () => JSON.parse(sessionStorage.getItem("tpr.trail")).selected === 0,
    );
    assert.equal((await state(p))[0], first[0]);
    assert.equal((await state(p))[2], first[2]);
    assert.equal((await state(p))[1], second[1] + 1);
    await enter(other, "/web/read/sn56.11/en#p2475-1");
    assert.equal((await state(other))[0], "/web/read/sn56.11/en#p2475-1");
    assert.deepEqual(denied, []);
  } finally {
    await browser.close();
    host.close();
  }
}
run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
