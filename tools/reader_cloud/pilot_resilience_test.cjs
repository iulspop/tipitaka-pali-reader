const assert = require("node:assert/strict");
const { chromium } = require("../narration-admin/node_modules/playwright");
process.env.KBPS = "120000";
process.env.LATENCY = "10";
process.env.PREVIEW_ROOT = "build/reader-preview";
const { preview } = require("./reading_preview.cjs");
const docs = require("../../build/reader-layers.json");
async function run() {
  const browser = await chromium.launch();
  const host = preview("request");
  await new Promise((resolve) => host.server.listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + host.server.address().port;
  const denied = [];
  try {
    for (const scenario of ["failed", "held", "dismissed", "listen"]) {
      const p = await browser.newPage({
        serviceWorkers: "block",
        viewport: { width: 390, height: 844 },
      });
      p.setDefaultTimeout(12000);
      await p.route("**/*", (r) => {
        const u = new URL(r.request().url());
        if (scenario === "failed" && u.pathname === "/conversation.js")
          return r.abort();
        if (
          u.origin === origin &&
          !/audio|speech|narrat|generat/i.test(u.pathname)
        )
          return r.continue();
        denied.push(u.hostname);
        return r.fulfill({ status: 503 });
      });
      const src = docs.mn10.revisions.en;
      const path =
        scenario === "listen"
          ? "/read/mn10?listen=pi,en&from=p281-1&to=p281-2#p281-1"
          : "/read/mn10/en?from=p281-1&mark=0-18&src=" + src + "#p281-1";
      await p.goto(origin + path);
      if (scenario === "dismissed") {
        await p.getByText("Clear highlight").click();
        assert.equal(await p.locator("mark").count(), 0);
      }
      await p.locator("#open").click();
      if (scenario === "held") {
        await p
          .locator("mark")
          .evaluate((m) => getSelection().selectAllChildren(m));
        await p.waitForFunction(
          () => performance.getEntriesByName("tpr.reader.position").length,
        );
        await p.waitForTimeout(400);
        assert.equal(
          await p.evaluate(() => getSelection().toString()),
          "Thus have I heard.",
        );
        await p.evaluate(() => getSelection().removeAllRanges());
      }
      if (scenario === "failed") {
        await p.getByText("Reload reader").waitFor();
        assert.equal(await p.locator("mark").innerText(), "Thus have I heard.");
        assert.ok(await p.locator("#p281-1").isVisible());
      } else await p.waitForSelector("#preview", { state: "detached" });
      const marks = await p.evaluate(() =>
        performance
          .getEntriesByType("mark")
          .filter(
            (m) =>
              m.name.startsWith("tpr.reader.") &&
              m.name !== "tpr.reader.position",
          )
          .map((m) => [m.name, m.detail]),
      );
      assert.equal(marks.length, 4);
      assert.equal(
        marks.at(-1)[1].outcome,
        scenario === "failed" ? "failure" : "success",
      );
      for (const [, detail] of marks)
        assert.deepEqual(Object.keys(detail), ["outcome"]);
      console.log(
        scenario,
        marks.map((m) => m[1].outcome),
      );
      await p.close();
    }
    assert.deepEqual(denied, []);
  } finally {
    host.close();
    await browser.close();
  }
}
run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
