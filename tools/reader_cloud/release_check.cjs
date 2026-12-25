// Run with KBPS=80000. One loopback origin, real service worker and CacheStorage.
const { serve } = require("./first_load.cjs");
const { match } = require("./reader_ready.cjs");
const pw = require("../narration-admin/node_modules/playwright");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");
const engine = process.env.ENGINE || "chromium";
const candidate = "phase2-guides-literata";
async function test(build, upgrade) {
  const dir = fs.mkdtempSync("build/release-check-");
  const link = dir + "/current";
  const swap = (b) => {
    fs.symlinkSync("../" + b, dir + "/next");
    fs.renameSync(dir + "/next", link);
  };
  swap(build);
  const host = serve(link, { accurate: true, revalidate: true });
  const browser = await pw[engine].launch({
    executablePath: process.env.EXECUTABLE,
  });
  try {
    await new Promise((resolve) => host.server.listen(0, "127.0.0.1", resolve));
    const base = "http://127.0.0.1:" + host.server.address().port + "/";
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      colorScheme: "light",
    });
    const errors = [];
    ctx.on("weberror", (e) => errors.push(e.error().message));
    await ctx.addInitScript(() =>
      window.addEventListener("flutter-first-frame", () =>
        performance.mark("firstFrame"),
      ),
    );
    const page = await ctx.newPage();
    async function load(page, tag, path = "", check = false) {
      const start = host.requests.length;
      await page.goto(base + path, { waitUntil: "commit" });
      await page.waitForFunction(
        () => performance.getEntriesByName("firstFrame").length > 0,
        null,
        { timeout: 30000 },
      );
      const name = engine + "-" + build + "-" + tag;
      if (check) await match(page, "sn1", name, 12000);
      await wait(check ? 1300 : 2800);
      await page.screenshot({ path: "build/reader-ready/" + name + ".png" });
      const record = await page.evaluate(() => {
        const raw = JSON.parse(
          localStorage.getItem("flutter.reader.session.v1"),
        );
        const s = typeof raw === "string" ? JSON.parse(raw) : raw;
        const t = s.tabs[s.selected];
        return {
          at: t.trail[t.index].at,
          frame: Math.round(
            performance.getEntriesByName("firstFrame")[0].startTime,
          ),
          main: performance
            .getEntriesByType("resource")
            .find((r) => r.name.includes("main.dart.js"))
            ?.name.split("?")
            .pop(),
        };
      });
      const log = host.requests.slice(start);
      const assets = log
        .filter((r) => /Literata|Sinhala|daily|chanting/.test(r.url))
        .map((r) => r.url);
      const bytes = log.reduce((n, r) => n + r.bytes, 0);
      console.log(JSON.stringify({ name, ...record, assets, bytes, errors }));
      assert(!log.some((r) => r.index));
      assert.equal(errors.length, 0);
      if (tag.includes("offline")) assert.equal(bytes, 0);
      return { ...record, assets };
    }
    const first = await load(
      page,
      "start",
      "?read=sn1.1",
      engine === "chromium",
    );
    assert.equal(first.at, "S-i:6:1");
    if (upgrade) {
      swap(candidate);
      const tab = await ctx.newPage();
      const next = await load(tab, "upgrade", "?read=sn1.1", true);
      assert(next.main && first.main !== next.main);
      await match(page, "sn1", "old-tab", 3000);
      host.server.offline = true;
      await ctx.setOffline(true);
      await load(tab, "offline", "", true);
      return;
    }
    for (const doc of ["mn10", "sn22.59"]) {
      const r = await load(page, doc, "?read=" + doc);
      assert.equal(r.at, doc === "mn10" ? "M-i:280:1" : "S-iii:322:1");
    }
    await page.addInitScript(() => {
      if (sessionStorage.daily) return;
      sessionStorage.daily = "true";
      const key = "flutter.reader.session.v1";
      const s = JSON.parse(JSON.parse(localStorage.getItem(key)));
      const t = s.tabs[s.selected];
      t.trail[t.index].at = "annya_chant_daily:1:1";
      localStorage.setItem(key, JSON.stringify(JSON.stringify(s)));
    });
    const daily = await load(page, "daily");
    assert.equal(daily.at, "annya_chant_daily:1:1");
    if (build === candidate)
      assert(daily.assets.includes("/assets/annya_chant_daily.json.gz"));
    host.server.offline = true;
    await ctx.setOffline(true);
    assert.equal((await load(page, "offline-daily")).at, daily.at);
    host.server.offline = false;
    await ctx.setOffline(false);
    await page.evaluate(() =>
      localStorage.setItem("flutter.romanFontName", '"Literata"'),
    );
    const roman = await load(page, "literata", "?read=sn1.1");
    if (build === candidate)
      assert(roman.assets.some((a) => a.includes("Literata")));
    await page.evaluate(() =>
      localStorage.setItem("flutter.currentScriptLocaleCode", '"si"'),
    );
    const si = await load(page, "sinhala", "?read=sn1.1");
    assert(si.assets.some((a) => a.includes("Sinhala")));
  } finally {
    await browser.close();
    host.close();
    fs.rmSync(dir, { recursive: true });
  }
}
test(process.env.BUILD || candidate, process.env.UPGRADE).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
