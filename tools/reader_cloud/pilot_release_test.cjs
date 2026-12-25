const fs = require("node:fs");
const assert = require("node:assert/strict");
const { chromium } = require("../narration-admin/node_modules/playwright");
const { build, active, directory, switchTo } = require("./pilot_release.cjs");
process.env.KBPS = "120000";
process.env.LATENCY = "10";
async function run() {
  const original = build(),
    corrected = build(true);
  assert.notEqual(original, corrected);
  const rev = require("../../build/reader-layers.json").mn10.revisions.en;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ serviceWorkers: "block" });
  const denied = [];
  let port = 0,
    base,
    host;
  const p = await ctx.newPage();
  await ctx.route("**/*", (r) => {
    const u = new URL(r.request().url());
    if (u.origin === base && !/narrat|speech|generate|audio/i.test(u.pathname))
      return r.continue();
    denied.push(u.hostname);
    return r.abort();
  });
  const steps = [];
  try {
    for (const id of [original, corrected, original]) {
      switchTo(id);
      host = active();
      await new Promise((r) => host.server.listen(port, "127.0.0.1", r));
      port = host.server.address().port;
      base = "http://127.0.0.1:" + port;
      const modified = id === corrected;
      const link =
        base + "/read/mn10/en?from=p281-1&mark=0-18&src=" + rev + "#p281-1";
      if (steps.length) await p.reload();
      else await p.goto(link);
      const result = await p
        .locator("article")
        .evaluate((el) => JSON.parse(el.dataset.view));
      assert.equal(result.status, modified ? "recovered" : "exact");
      assert.equal(await p.locator("mark").innerText(), "Thus have I heard.");
      assert.equal(
        await p
          .locator('meta[property="og:description"]')
          .getAttribute("content"),
        "Thus have I heard.",
      );
      assert.equal(
        await p.locator('meta[name="robots"]').getAttribute("content"),
        "noindex,nofollow",
      );
      const text = (
        await (await fetch(base + "/text/mn10/en.json?from=p281-1")).json()
      ).passages[0].text.en;
      assert.equal(text.startsWith("Test revision."), modified);
      assert.equal(await p.locator("#p281-1 span").innerText(), text);
      const hits = await (
        await fetch(base + "/search.json?work=mn10&lang=en&q=test+revision")
      ).json();
      assert.equal(hits.total, modified ? 1 : 0);
      const root = directory + "/" + id;
      const manifest = JSON.parse(
        fs.readFileSync(root + "/site/content/manifest.json"),
      );
      const pack = manifest.volumes["M-i"][1].findLast(
        ([para, line]) => para < 281 || (para === 281 && line === 1),
      )[4].en[0];
      assert.equal(await p.locator("#open").isVisible(), false);
      await p.waitForSelector("#preview", {
        state: "detached",
        timeout: 18000,
      });
      if (steps.length < 2)
        assert.ok(
          host.requests.some((r) => r.url === "/content/" + pack),
          "Expected Flutter translation pack",
        );
      assert.equal(p.url(), link);
      await p.screenshot({
        path: "build/reader-ready/revision-" + steps.length + ".png",
      });
      steps.push({
        id,
        status: result.status,
        revision: result.revisions.en,
        pack,
      });
      console.log(id.slice(0, 10), result.status);
      host.close();
      host = null;
    }
    assert.deepEqual(denied, []);
    assert.equal(steps[0].revision, steps[2].revision);
    assert.notEqual(steps[0].revision, steps[1].revision);
    assert.throws(() => switchTo("0".repeat(64)));
    assert.equal(fs.readFileSync(directory + "/active", "utf8"), original);
    fs.writeFileSync(
      "build/reader-ready/pilot-rollback.json",
      JSON.stringify({ steps, denied }, null, 2),
    );
  } finally {
    host?.close();
    await browser.close();
    if (fs.readFileSync(directory + "/active", "utf8") !== original)
      switchTo(original);
  }
}
run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
