// Local release check. Run from the repository root. See web-first-load-phase-two.md.
const { chromium } = require("../narration-admin/node_modules/playwright");
const {
  PNG,
} = require("../narration-admin/node_modules/playwright-core/lib/utilsBundle.js");
const { serve } = require("./first_load.cjs");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");

// Approved 390 x 844 Chromium crops. Review the saved PNGs before changing them.
// Exclude the animated progress indicator, system notices and matching icons.
const regions = {
  home: [
    30,
    570,
    "89ea767604fa04947e4d285f3891388e893050d623a2aa50bc3b11d2493d173e",
  ],
  more: [
    450,
    550,
    "bb8d33c95e5f6a94cb130f774091d5ebfab792058cfbca7e766ee270b8b980fb",
  ],
  // Citation, Pāḷi title and opening, and English title and translation.
  sn1: [
    80,
    492,
    "758c73e8083c40af5fcc3f51c2cef8f81f8f7aa361afd6a56bc3104860d21c61",
    // Read-only paragraphs fit one more word without the editor caret margin.
    "8271897e904c9005dbf98aa533fac1b9489df32bbbbd2e7cc19595bd7113f454",
  ],
  // Evaṃ and its multi-line definition.
  evam: [
    675,
    740,
    "5641f33f32a70cca379585563ef8ef80d870b48190dc25ed6aa619837883391d",
  ],
};
function digest(data) {
  return createHash("sha256").update(data).digest("hex");
}
const out = "build/reader-ready";
fs.mkdirSync(out, { recursive: true });
const kbps = Number(process.env.KBPS || 1600);
const runs = Number(process.env.RUNS || 1);
const variants = (process.env.BUILDS || "phase2-control").split(",");
const screens = (process.env.SCREENS || "home,sn1").split(",");
const revalidate = process.env.NO_ETAG !== "1";
async function match(page, name, tag, timeout) {
  const [top, bottom, ...hashes] = regions[name];
  // The offline journey fixture serves the SDK's Noto emoji checkmark.
  if (process.env.TPR_JOURNEY && name === "evam")
    hashes.push("4f3aba8d50730de6e095577f22650d0ea2e3dfd39cce211c00ceaa8dcd073bbc");
  const start = performance.now();
  for (;;) {
    const shot = await page.screenshot();
    const data = PNG.sync
      .read(shot)
      .data.subarray(390 * 4 * top, 390 * 4 * bottom);
    const ok = hashes.includes(digest(data));
    if (ok || performance.now() - start > timeout) {
      fs.writeFileSync(out + "/" + tag + "-" + name + ".png", shot);
      assert(ok, "Unexpected " + name + " frame " + digest(data));
      return;
    }
    await delay(100);
  }
}
async function pair(browser, build, screen, run) {
  const root = "build/" + build;
  const host = serve(root, { accurate: true, revalidate });
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    colorScheme: "light",
  });
  const errors = [];
  try {
    await new Promise((resolve) => host.server.listen(0, "127.0.0.1", resolve));
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    const url =
      "http://127.0.0.1:" +
      host.server.address().port +
      "/" +
      (screen === "home" ? "" : "?read=sn1.1");
    for (const state of [
      "cold",
      "warm",
      ...(process.env.OFFLINE ? ["offline"] : []),
    ]) {
      if (state === "offline") await ctx.setOffline(true);
      const tag = [
        kbps,
        build,
        screen,
        revalidate ? "etag" : "full",
        run,
        state,
      ].join("-");
      const offset = host.requests.length;
      const bytes = () =>
        host.requests.slice(offset).reduce((n, r) => n + r.bytes, 0);
      const start = performance.now();
      const elapsed = () => Math.round(performance.now() - start);
      const result = {
        build,
        screen,
        state,
        run,
        kbps,
        revalidate,
        version: browser.version(),
        errors,
      };
      try {
        await page.goto(url, { waitUntil: "commit" });
        await delay(150);
        await match(page, screen, tag, 15000 + 110000000 / kbps);
        result.text = elapsed();
        result.beforeText = bytes();
        if (screen === "home") await page.touchscreen.tap(345, 820);
        else await page.touchscreen.tap(70, 277);
        await match(
          page,
          screen === "home" ? "more" : "evam",
          tag,
          10000 + 10000000 / kbps,
        );
        result.interactive = elapsed();
        result.beforeInteraction = bytes();
        if (process.env.OBSERVE && state === "cold") {
          await delay(Math.max(0, result.text + 30000 - elapsed()));
          result.after30s = bytes();
        }
        const records = host.requests.slice(offset);
        result.shards = records.filter((r) => r.index).length;
        result.manifest =
          records.find((r) => r.url === "/content/manifest.json")?.status ??
          (records.some((r) => r.url === "/content/manifest.json")
            ? 200
            : null);
        assert.equal(result.shards, 0);
        assert.equal(errors.length, 0);
        if (state === "offline") assert.equal(bytes(), 0);
      } catch (e) {
        result.failure = e.message;
        throw e;
      } finally {
        fs.writeFileSync(
          out + "/" + tag + ".json",
          JSON.stringify(
            { result, requests: host.requests.slice(offset) },
            null,
            2,
          ),
        );
        console.log(JSON.stringify(result));
      }
    }
  } finally {
    await ctx.close();
    host.close();
  }
}
module.exports = { match };
if (require.main === module)
  (async () => {
    const browser = await chromium.launch();
    try {
      for (let run = Number(process.env.START || 0); run < runs; run++)
        for (const screen of screens) {
          for (const name of run % 2 ? [...variants].reverse() : variants)
            await pair(browser, name, screen, run);
        }
    } finally {
      await browser.close();
    }
  })().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
