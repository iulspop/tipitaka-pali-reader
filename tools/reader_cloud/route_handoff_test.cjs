const { chromium } = require("../narration-admin/node_modules/playwright");
const assert = require("node:assert/strict");
process.env.KBPS ||= "120000";
process.env.LATENCY ||= "10";
process.env.PREVIEW_ROOT ||= "build/reader-preview";
const { preview } = require("./reading_preview.cjs");

async function run() {
  const host = preview("request");
  await new Promise((r) => host.server.listen(0, "127.0.0.1", r));
  const origin = "http://127.0.0.1:" + host.server.address().port;
  const browser = await chromium.launch();
  try {
    for (const [path, id, move] of [
      ["/read/mn10?from=p313-1#p313-1", "p313-1"],
      ["/read/sn1.1#p7-1", "p7-1"],
      ["/read/sn56.11#p2475-1", "p2475-1"],
      ["/read/chanting/daily#p5-1", "p5-1", "p600-1"],
      ["/read/annya_chant_daily~1#p5-1", "p5-1"],
      ["/read/annya_chant_daily~1#p600-1", "p600-1"],
    ]) {
      if (process.env.ONLY && !path.includes(process.env.ONLY)) continue;
      const plain = await browser.newPage({
        javaScriptEnabled: false,
        viewport: { width: 390, height: 844 },
        serviceWorkers: "block",
      });
      await plain.goto(origin + path);
      const box = await plain.locator("#" + id).boundingBox();
      assert(
        box && box.y >= 50 && box.y < 844,
        "Unreachable HTML target " + path,
      );
      assert.equal(await plain.locator("#open").isVisible(), false);
      assert.equal(await plain.locator("nav a").count(), 4);
      await plain.close();
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        serviceWorkers: "block",
      });
      const errors = [];
      await context.route("**/*", (r) => {
        if (
          r
            .request()
            .url()
            .startsWith(origin + "/")
        )
          return r.continue();
        errors.push(new URL(r.request().url()).hostname);
        return r.abort();
      });
      const p = await context.newPage();
      p.on("pageerror", (e) => errors.push(e.message));
      await p.goto(origin + path);
      assert(
        await p
          .locator("#" + id)
          .evaluate(
            (el) =>
              el.getBoundingClientRect().top >= 55 &&
              el.getBoundingClientRect().top < innerHeight,
          ),
      );
      await p.evaluate(() => {
        document
          .querySelector("#preview")
          .addEventListener(
            "tpr-visible",
            (e) =>
              (window.lastSnapshot = [
                e.target.dataset.cursor,
                e.target.scrollTop,
                e.target.querySelector(".destination")?.getBoundingClientRect()
                  .top,
                e.target.querySelector("header").getBoundingClientRect().bottom,
              ]),
            { capture: true },
          );
      });
      await p.locator("#open").click();
      if (move) {
        await p.locator("#" + move).evaluate((el) => el.scrollIntoView());
        await p.waitForFunction(
          (id) => document.querySelector("#preview")?.dataset.cursor === id,
          move,
        );
        await p.setViewportSize({ width: 844, height: 390 });
        await p.waitForFunction((id) => {
          const row = document.getElementById(id);
          return (
            row &&
            row.getBoundingClientRect().top < innerHeight &&
            row.getBoundingClientRect().bottom > 60
          );
        }, move);
      }
      await p.waitForFunction(
        () =>
          !document.querySelector("#preview") ||
          document.querySelector("#open")?.textContent === "Reload reader",
      );
      assert.deepEqual(errors, []);
      const result = await p.evaluate(() => ({
        snapshot: window.lastSnapshot,
        visible: performance.getEntriesByName("reader-target-visible").length,
        url: location.pathname + location.search + location.hash,
        status: document.querySelector("#open")?.textContent,
      }));
      console.log(path, result);
      assert.equal(result.visible, 1);
      assert.equal(
        result.url,
        move
          ? path.split("#")[0] + "#" + move
          : path.replace("annya_chant_daily~1", "chanting/daily"),
      );
      await p.waitForFunction(
        (suffix) => {
          const raw = JSON.parse(sessionStorage.getItem("tpr.trail"));
          if (!raw) return false;
          const s = typeof raw === "string" ? JSON.parse(raw) : raw;
          const tab = s.tabs[s.selected];
          return tab.trail[tab.index].at.endsWith(suffix);
        },
        ":" + (move || id).slice(1).replace("-", ":"),
        { timeout: 5000 },
      );
      await context.close();
    }
  } finally {
    await browser.close();
    host.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
