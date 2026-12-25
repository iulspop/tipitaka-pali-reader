// Paired local trials with the same Worker, browser and Flutter build.
const { server, tab, ready, args } = require("./webmcp_browser.cjs");
const { chromium } = require("../narration-admin/node_modules/playwright");
const fs = require("node:fs/promises");
const median = (xs) => {
  const s = xs.slice().sort((a, b) => a - b);
  return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2;
};
async function measure(b, base, path, enabled) {
  const p = await tab(b, base);
  try {
    await p.addInitScript(() => {
      window.wmShift = 0;
      new PerformanceObserver((l) =>
        l.getEntries().forEach((e) => {
          if (!e.hadRecentInput) window.wmShift += e.value;
        }),
      ).observe({ type: "layout-shift", buffered: true });
    });
    await p.goto(base + path, { waitUntil: "domcontentloaded" });
    await ready(p);
    return await p.evaluate(async (enabled) => {
      const count = (await document.modelContext.getTools()).length;
      if (count !== (enabled ? 4 : 0))
        throw Error("unexpected registration count " + count);
      const paint = performance.getEntriesByName("first-contentful-paint")[0]
        ?.startTime;
      const ready = performance.getEntriesByName("reader-target-visible")[0]
        ?.startTime;
      if (!paint || !ready) throw Error("missing measurement");
      return { paint, ready, shift: window.wmShift };
    }, enabled);
  } finally {
    await p.close();
  }
}
(async () => {
  const off = await server("off"),
    on = await server("all");
  const b = await chromium.launch({ channel: "chrome", args });
  try {
    for (const path of [
      "/read/mn1",
      "/read/vol/dhp-a-4468702d61~1?from=p3848-1#p3848-1",
    ]) {
      const pairs = [];
      for (let i = -1; i < 20; i++) {
        const pair = {};
        for (const enabled of i % 2 ? [true, false] : [false, true]) {
          pair[enabled ? "on" : "off"] = await measure(
            b,
            enabled ? on.base : off.base,
            path,
            enabled,
          );
        }
        if (i >= 0) pairs.push(pair);
      }
      const summaries = {};
      for (const k of ["paint", "ready", "shift"]) {
        const before = median(pairs.map((x) => x.off[k])),
          after = median(pairs.map((x) => x.on[k]));
        summaries[k] = { before, after };
      }
      console.log(path, JSON.stringify(summaries));
      await fs.writeFile(
        "build/wm-pairs-" + (path.includes("mn1") ? "mn1" : "dhpa") + ".json",
        JSON.stringify({ path, summaries, pairs }),
      );
    }
  } finally {
    await b.close();
    await off.mf.dispose();
    await on.mf.dispose();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
