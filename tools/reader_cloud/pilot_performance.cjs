const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require("../narration-admin/node_modules/playwright");
process.env.KBPS = "4000";
process.env.LATENCY = "80";
process.env.PREVIEW_ROOT = "build/reader-preview";
const { preview } = require("./reading_preview.cjs");
const size = { width: 390, height: 844 };
async function run() {
  // Block outbound connections without disabling the browser HTTP cache.
  const browser = await chromium.launch({
    args: [
      "--proxy-server=http://127.0.0.1:9",
      "--proxy-bypass-list=127.0.0.1",
    ],
  });
  const results = [],
    blocked = [];
  try {
    for (const mode of ["request", "flutter"]) {
      const host = preview(mode);
      await new Promise((r) => host.server.listen(0, "127.0.0.1", r));
      const origin = "http://127.0.0.1:" + host.server.address().port;
      const context = await browser.newContext({
        viewport: size,
        serviceWorkers: "block",
      });
      context.on("request", (r) => {
        const u = new URL(r.url());
        if (
          /^https?:/.test(u.protocol) &&
          (u.origin !== origin ||
            /audio|speech|narrat|generat/i.test(u.pathname))
        )
          blocked.push(u.hostname);
      });
      const p = await context.newPage();
      p.setDefaultTimeout(60000);
      p.on("pageerror", (e) => console.error(e.message));
      try {
        for (const cache of ["cold", "warm"]) {
          const start = host.requests.length;
          if (cache === "warm") await p.reload();
          else
            assert.equal(
              (await p.goto(origin + "/read/mn10#p313-1")).status(),
              200,
            );
          if (mode === "request") {
            await p.waitForFunction(
              () => performance.getEntriesByName("preview-painted").length,
            );
            await p.locator("#open").click();
            await p.waitForSelector("#preview", { state: "detached" });
          }
          await p.waitForFunction(
            () => performance.getEntriesByName("tpr.reader.position").length,
          );
          const marks = await p.evaluate(() =>
            Object.fromEntries(
              performance
                .getEntriesByType("mark")
                .filter((m) => m.name.startsWith("tpr.reader."))
                .map((m) => [
                  m.name.slice(11),
                  [Math.round(m.startTime), m.detail],
                ]),
            ),
          );
          if (mode === "request") {
            for (const k of ["resolve", "visible", "handoff"])
              assert.equal(marks[k][1].outcome, "success");
            assert.equal(marks.highlight[1].outcome, "none");
          }
          const sample = {
            mode,
            cache,
            visibleMs: (marks.visible || marks.position)[0],
            positionMs: marks.position[0],
            leadingFraction: marks.position[1],
            handoffMs: marks.handoff?.[0],
            bytes: host.requests.slice(start).reduce((a, r) => a + r.bytes, 0),
          };
          console.log(sample);
          assert.ok(Math.abs(sample.leadingFraction) < 1);
          results.push(sample);
        }
      } finally {
        await context.close();
        host.close();
      }
    }
    assert.deepEqual(blocked, []);
    fs.writeFileSync(
      "build/reader-ready/routing-timings.json",
      JSON.stringify({ results, blocked }, null, 2),
    );
  } finally {
    await browser.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
