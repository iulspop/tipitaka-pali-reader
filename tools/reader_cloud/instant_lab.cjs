// Loopback-only experiment. Use the current release assets without modifying them.
// RUNS=3 node tools/reader_cloud/instant_lab.cjs chromium
// RUNS=3 node tools/reader_cloud/instant_lab.cjs webkit
// CANDIDATE=1 RUNS=20 node tools/reader_cloud/instant_lab.cjs chromium
const fs = require("node:fs");
const assert = require("node:assert/strict");
const { gzipSync } = require("node:zlib");
process.env.KBPS ||= "8000";
const { serve } = require("./first_load.cjs");
const { Miniflare } = require("../audio/node_modules/miniflare");
const pw = require("../narration-admin/node_modules/playwright");
const engine = process.argv[2] || "chromium";
const root = "build/observability-release";
const out = "build/load-lab/";
const route = "/read/mn10";
const runs = Number(process.env.RUNS || 1);
const candidate = process.env.CANDIDATE === "1";
const samples = [];
const { works } = JSON.parse(fs.readFileSync(root + "/routing/catalog.json"));
const titles = works.map(([id, , , , ref, title]) => [id, ref, title]);

// Only the local experiment navigates to the one instrumented document.
// The input searches real titles and references from the whole catalog.
function search() {
  const input = document.querySelector("input");
  const list = document.querySelector("nav");
  const normalize = (s) =>
    s
      .normalize("NFD")
      .toLowerCase()
      .replace(/[\u0300-\u036f\s]/g, "");
  const rows = JSON.parse(document.getElementById("titles").textContent);
  input.oninput = () => {
    list.replaceChildren();
    const q = normalize(input.value);
    if (!q) return;
    const best = [],
      prefix = [],
      other = [];
    for (const [id, ref, title] of rows) {
      const code = normalize(ref || id);
      if (code === q || id === q) best.push([id, ref, title]);
      else if (code.startsWith(q)) prefix.push([id, ref, title]);
      else if (other.length < 8 && normalize(title).includes(q))
        other.push([id, ref, title]);
    }
    for (const [id, ref, title] of best.concat(prefix, other).slice(0, 8)) {
      const a = document.createElement("a");
      a.href = "/read/" + id;
      const label = document.createElement("small");
      label.textContent = ref;
      a.append(label, title);
      list.append(a);
    }
  };
  input.onkeydown = (e) => {
    if (e.key === "Enter") list.querySelector("a")?.click();
  };
  performance.mark("search-available");
}
const home =
  gzipSync(`<!doctype html><meta charset=utf-8><meta name="viewport" content="width=device-width, initial-scale=1"><title>Tipiṭaka Pāḷi Reader</title>
<style>
body{margin:10vh auto;padding:0 20px;max-width:680px;color:#32241c;background:#fffdf6;font:21px Georgia,serif}
h1{font:italic 42px Georgia;color:#99420f;text-align:center}input{box-sizing:border-box;background:#f5efe5;border:1px solid #d5bca7;padding:14px;width:100%;font:17px system-ui;border-radius:12px}
a{display:flex;align-items:center;border-bottom:1px solid #eadbc6;padding:16px 4px;color:inherit;text-decoration:none;overflow-wrap:anywhere}a:hover{background:#f5efe5}small{color:#99420f;min-width:78px;font:14px system-ui}
</style>
<h1>Tipiṭaka</h1><input type="search" aria-label="Search by Pāḷi title or reference" placeholder="Find a text or reference">
<nav aria-label="Matches"></nav>
<script id="titles" type="application/json">${JSON.stringify(titles).replaceAll("<", "\\u003c")}</script>
<script>(${search})();</script>`);

async function documentHTML() {
  const mf = new Miniflare({
    modules: true,
    scriptPath: "build/reader-routes.mjs",
    compatibilityDate: "2026-08-06",
    compatibilityFlags: ["nodejs_compat"],
    outboundService: async () => new Response(null, { status: 503 }),
    serviceBindings: {
      ASSETS: async (req) => {
        const f = root + new URL(req.url).pathname;
        return fs.statSync(f, { throwIfNoEntry: false })?.isFile()
          ? new Response(fs.readFileSync(f))
          : new Response(null, { status: 404 });
      },
    },
  });
  try {
    const result = await mf.dispatchFetch(
      "https://tipitakapalireader.org" + route,
    );
    assert.equal(result.status, 200);
    const html = await result.text();
    assert.ok(html.includes("reader-target-visible"));
    return gzipSync(html);
  } finally {
    await mf.dispose();
  }
}
async function visit(browser, html, run, variant) {
  const phone = engine === "webkit";
  const host = serve(root, {
    route(url,req,res) {
      if (candidate && url.pathname === "/") res.setHeader("Server-Timing","home;desc=100");
    },
    accurate: true,
    revalidate: true,
    html: new Map([
      [route, html],
      ...(variant === "instant" && !candidate ? [["/", home]] : []),
    ]),
  });
  const page = await browser.newPage({
    viewport: phone
      ? { width: 390, height: 844 }
      : { width: 1440, height: 900 },
    hasTouch: phone,
    isMobile: phone,
  });
  page.on("pageerror", (e) => console.error(e.message.slice(0, 100)));
  await page.addInitScript(() => {
    localStorage.setItem("tpr.experience.v1", "no");
    localStorage.setItem("tpr.experience.country.v1", "off");
    window.results = {};
    let obs;
    Object.defineProperty(window, "tprObserve", {
      configurable: true,
      get() {
        return obs;
      },
      set(fn) {
        obs = (...args) => {
          if (args[0] === "ready") {
            results.ready = performance.now();
            results.status = args[1];
          }
          return fn(...args);
        };
      },
    });
    if (
      PerformanceObserver.supportedEntryTypes.includes(
        "largest-contentful-paint",
      )
    ) {
      new PerformanceObserver((l) => {
        results.lcp = l.getEntries().at(-1).startTime;
      }).observe({ type: "largest-contentful-paint", buffered: true });
    }
  });
  try {
    await new Promise((r) => host.server.listen(0, "127.0.0.1", r));
    await page.goto("http://127.0.0.1:" + host.server.address().port + "/", {
      waitUntil: "commit",
    });
    const mark = (name) =>
      page.evaluate((n) => performance.getEntriesByName(n)[0].startTime, name);
    const result = {
      engine,
      variant,
      run,
      kbps: Number(process.env.KBPS),
      latency: Number(process.env.LATENCY || 80),
    };
    if (variant === "instant") {
      const signal = candidate ? "home.search_ready" : "search-available";
      await page.waitForFunction(n => performance.getEntriesByName(n).length,signal,{timeout:5000});
      result.available = await mark(signal);
      const input = page.getByRole(candidate ? "combobox" : "searchbox");
      await input.fill("mn 10");
      const hit = page.locator(candidate ? "#home-matches a" : "nav a").first();
      assert.equal(await hit.getAttribute("href"), route);
      assert.ok((await hit.innerText()).includes("Mahāsatipaṭṭhānasuttaṃ"));
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );
      result.result = await page.evaluate(() => performance.now());
      result.resultBytes = host.requests.reduce((n, r) => n + r.bytes, 0);
      const start = await page.evaluate(() => performance.timeOrigin);
      await hit.click();
      await page.waitForURL("**" + route, { waitUntil: "commit" });
      await page.waitForFunction(
        () => performance.getEntriesByName("preview-painted").length,
      );
      const offset =
        (await page.evaluate(() => performance.timeOrigin)) - start;
      result.preview = offset + (await mark("preview-painted"));
      const line = page
        .locator('article [data-layer="pi"]')
        .filter({ hasText: "Evaṃ me sutaṃ" })
        .first();
      await line.waitFor({ state: "visible", timeout: 2000 });
      assert.ok(
        await line.evaluate(
          (el) => el.getBoundingClientRect().top < innerHeight,
        ),
      );
      result.previewBytes = host.requests.reduce((n, r) => n + r.bytes, 0);
      await page.waitForFunction(
        () => performance.getEntriesByName("reader-target-visible").length,
      );
      result.flutter = offset + (await mark("reader-target-visible"));
      await page.waitForSelector("#preview", { state: "detached" });
    } else {
      await page.waitForFunction(() => window.results?.ready);
      result.available = await page.evaluate(() => results.ready);
      result.readyBytes = host.requests.reduce((n, r) => n + r.bytes, 0);
      // Time the existing desktop shortcut through the actual MN 10 route.
      // This is an address commit, not a paint or a document-ready signal.
      if (!phone) {
        const modifier = await page.evaluate(() =>
          navigator.platform.includes("Mac") ? "Meta" : "Control",
        );
        await page.keyboard.press(modifier + "+l");
        await page.waitForFunction(
          () => ["INPUT", "TEXTAREA"].includes(document.activeElement.tagName),
          undefined,
          { timeout: 3000 },
        );
        await page.keyboard.insertText("mn 10");
        await page.keyboard.press("Enter");
        await page.waitForFunction(
          () => {
            const s = JSON.parse(sessionStorage.getItem("tpr.trail"));
            const tab = s?.tabs[s.selected];
            return tab?.trail[tab.index]?.at?.startsWith("M-i:280:");
          },
          undefined,
          { timeout: 5000 },
        );
        result.routeCommit = await page.evaluate(() => performance.now());
      }
    }
    const info = await page.evaluate(() => ({
      status: results.status,
      trail: sessionStorage.getItem("tpr.trail"),
    }));
    assert.equal(info.status, "success");
    if (variant === "instant") {
      const s = JSON.parse(info.trail),
        tab = s.tabs[s.selected];
      assert.ok(tab.trail[tab.index].at.startsWith("M-i:280:"));
    }
    if (candidate) {
      const indexPath = fs.readFileSync(root+"/index.html","utf8").match(/\/content\/[a-f0-9]{64}\.json/)[0];
      const index = () => host.requests.filter(r => r.url === indexPath);
      assert.equal(index().length,1);
      assert.ok(result.resultBytes <= 150000);
      assert.equal(await page.locator("flutter-view").count(),1);
      await page.goto("http://127.0.0.1:" + host.server.address().port + "/");
      await page.waitForFunction(() => window.results?.ready);
      assert.equal(await page.locator("#instant-home").count(),0);
      assert.equal(index().length,1);
      result.warm = await page.evaluate(() => results.ready);
      assert.equal(await page.evaluate(() => results.status),"success");
      assert.ok(!host.server.batches && !host.server.opens);
    }
    console.log(JSON.stringify(result));
    samples.push(result);
    fs.writeFileSync(
      out + (candidate ? "candidate-" : "instant-") + engine + "-" + result.kbps + ".json",
      JSON.stringify(samples, null, 2),
    );
  } finally {
    await page.close();
    host.close();
  }
}
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const html = await documentHTML();
  if (candidate) console.log(titles.length, "titles in the packaged reader");
  else console.log(titles.length, "titles", home.length, "bytes");
  const browser = await pw[engine].launch({
    proxy: { server: "http://127.0.0.1:9", bypass: "127.0.0.1" },
  });
  try {
    for (let i = 0; i < runs; i++)
      for (const v of candidate ? ["instant"] : i % 2 ? ["base", "instant"] : ["instant", "base"])
        await visit(browser, html, i, v);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
