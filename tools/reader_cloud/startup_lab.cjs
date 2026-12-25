// From repo root, after building the release and reader-routes.mjs
// Release checks use the default 8 Mbps link unless otherwise specified.
// CHECK=1 REPEAT=1 node tools/reader_cloud/startup_lab.cjs webkit short base phone check-webkit
// CHECK=1 node tools/reader_cloud/startup_lab.cjs chromium short tap phone check-tap
// CHECK=1 node tools/reader_cloud/startup_lab.cjs chromium passage base desktop check-passage
// CHECK=1 node tools/reader_cloud/startup_lab.cjs chromium long base desktop check-fragment
// CHECK=1 METAL=1 LATENCY=30 KBPS=60000 node tools/reader_cloud/startup_lab.cjs chromium long actions desktop check-search
// RUNS=3 REPEAT=1 node tools/reader_cloud/startup_lab.cjs chromium short base,data phone cached
// RUNS=3 node tools/reader_cloud/startup_lab.cjs webkit short base,once phone fonts-once
// RUNS=3 node tools/reader_cloud/startup_lab.cjs chromium long base,window,near,window+near desktop volume
// LATENCY=30 KBPS=60000 METAL=1 node tools/reader_cloud/startup_lab.cjs chromium long actions desktop metal-long
// Optional 'fonts' trials require running startup_fonts.py with fonttools installed.
// METAL=1 is only for Chromium on macOS. All mutations stay in loopback responses.
const fs = require("node:fs");
const zlib = require("node:zlib");
const assert = require("node:assert/strict");
const {
  chromium,
  webkit,
} = require("../narration-admin/node_modules/playwright");
process.env.KBPS ||= "8000";
const { serve } = require("./first_load.cjs");
const root = "build/observability-release";
const out = "build/load-lab/";
const manifest = JSON.parse(fs.readFileSync(root + "/content/manifest.json"));
const [
  engine = "chromium",
  route = "short",
  variants = "base",
  mode = "phone",
  tag = "test",
] = process.argv.slice(2);
const target = {
  short: "/read/sn1.1",
  home: "/",
  long: "/read/vol/dhp-a-4468702d61~1#p3848-1",
  passage: "/read/vol/dhp-a-4468702d61~1?from=p3848-1#p3848-1",
}[route];
const phone = mode === "phone";
assert(target && ["phone", "desktop"].includes(mode) && /^[\w-]+$/.test(tag));
for (const name of variants.split(","))
  for (const flag of name.split("+"))
    assert(
      "base data fonts slim once near window nosw early main wasm cpu tap actions"
        .split(" ")
        .includes(flag),
      flag,
    );
const read = (name) => fs.readFileSync(name, "utf8");
const pack = (bytes) => zlib.gzipSync(bytes);
const fonts = "/assets/assets/fonts/reader/";
const timings = [];
async function prepare() {
  fs.mkdirSync(out, { recursive: true });
  if (route === "home") return read(root + "/index.html");
  const { Miniflare } = require("../audio/node_modules/miniflare");
  const mf = new Miniflare({
    modules: true,
    scriptPath: "build/reader-routes.mjs",
    compatibilityDate: "2026-08-06",
    compatibilityFlags: ["nodejs_compat"],
    outboundService: async () => new Response(null, { status: 503 }),
    serviceBindings: {
      ASSETS: async (req) => {
        const file = root + new URL(req.url).pathname;
        if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile())
          return new Response(null, { status: 404 });
        return new Response(fs.readFileSync(file));
      },
    },
  });
  try {
    const res = await mf.dispatchFetch(
      "https://tipitakapalireader.org" + target.split("#")[0],
    );
    assert.equal(res.status, 200);
    const page = await res.text();
    assert(page.includes("reader-target-visible"));
    return page;
  } finally {
    await mf.dispose();
  }
}
let shell;
async function visit(browser, variant, run) {
  const flags = new Set(variant.split("+"));
  let html = shell;
  const assets = new Map();
  const bootstrap = read(root + "/flutter_bootstrap.js");
  const main = bootstrap.match(/"mainJsPath":"([^"]+)"/)[1];
  const hints = [];
  if (flags.has("once")) {
    // Lab-only deduplication experiment. Keep the original font files.
    // The real implementation would need CSP, font fallback and lifetime tests.
    const faces = [];
    html = html
      .replace(/<link rel="preload" as="font"[^>]+>/g, "")
      .replace(/@font-face\s*\{[^}]+\}/g, (css) => {
        const url = css.match(/url\("([^"]+\.ttf)"\)/)?.[1];
        if (
          !url?.startsWith(fonts) ||
          !/\/(GentiumPlus|TPRSerif|Inter)/.test(url)
        )
          return css;
        faces.push({ css, url });
        return "";
      });
    assert.equal(faces.length, 5);
    function shared(faces) {
      const fetchOriginal = window.fetch.bind(window);
      const map = new Map();
      for (const { url, css } of faces) {
        const p = fetchOriginal(url).then((res) => {
          if (!res.ok) throw Error("No font");
          return res.blob();
        });
        map.set(new URL(url, location.href).href, p);
        p.then((blob) => {
          const style = document.createElement("style");
          style.textContent = css.replace(url, URL.createObjectURL(blob));
          document.head.append(style);
        });
      }
      window.fetch = (input, ...rest) => {
        const p = map.get(new URL(input.url || input, document.baseURI).href);
        return p
          ? p.then((blob) => new Response(blob))
          : fetchOriginal(input, ...rest);
      };
    }
    html = html.replace(
      /<head[^>]*>/,
      (s) =>
        s + "<script>(" + shared + ")(" + JSON.stringify(faces) + ")</script>",
    );
  }
  if (flags.has("window")) {
    assert.equal(route, "long");
    const rows = html.split("\n");
    const start = rows.findIndex((l) => l.startsWith("<article "));
    const end = rows.findIndex((l) => l.startsWith("</article>"));
    const pos = rows.findIndex((l) => l.includes('id="p3848-1"'));
    assert(pos > start + 120 && end > pos + 120);
    html = [
      ...rows.slice(0, start + 1),
      ...rows
        .slice(pos - 120, pos + 121)
        .filter((l) => /^<(p|h\d) id=/.test(l)),
      ...rows.slice(end),
    ].join("\n");
  }
  // Diagnostic lower bound only. This deliberately incomplete manifest cannot
  // support navigation, search, or other languages. Never write it to the build.
  if (flags.has("slim") || flags.has("near")) {
    assert.notEqual(route, "home");
    const m = structuredClone(manifest);
    if (flags.has("slim")) {
      for (const [book, v] of Object.entries(m.volumes))
        if (!["Dhp-a", "S-i"].includes(book)) v[1] = [];
      m.translationGroups = {};
      m.indexes = {};
      m.entries = m.families = m.forms = [];
    }
    if (flags.has("near")) {
      assert.equal(route, "long");
      const vol = m.volumes["Dhp-a"];
      const current = vol[1].findLastIndex(([p]) => p <= 3848);
      assert(current > 0);
      vol[1] = vol[1].slice(current - 1, current + 2);
    }
    const json = JSON.stringify(m);
    const sha = require("node:crypto")
      .createHash("sha256")
      .update(json)
      .digest("hex");
    html = html.replace(
      /(<meta name="reader-manifest" content=")[a-f0-9]+/,
      "$1" + sha,
    );
    assets.set("/content/manifest.json", pack(json));
  }
  if (flags.has("wasm"))
    hints.push(
      '<link as="fetch" rel="preload" crossorigin href="/canvaskit/chromium/canvaskit.wasm">',
    );
  if (flags.has("data"))
    for (const path of ["manifest.json", manifest.catalog[0]])
      hints.push(
        '<link as="fetch" rel="preload" crossorigin href="/content/' +
          path +
          '">',
      );
  if (flags.has("early"))
    for (const path of [
      "manifest.json",
      manifest.catalog[0],
      manifest.titles.en[0],
    ])
      hints.push(
        '<link as="fetch" rel="preload" crossorigin href="/content/' +
          path +
          '">',
      );
  if (flags.has("main"))
    hints.push('<link as="script" rel="preload" href="/' + main + '">');
  if (flags.has("fonts"))
    for (const file of fs
      .readdirSync(out + "fonts")
      .filter((x) => x.endsWith(".ttf")))
      assets.set(fonts + file, pack(fs.readFileSync(out + "fonts/" + file)));
  function patch(s) {
    if (flags.has("nosw"))
      s = s.replace(
        /serviceWorkerSettings:\s*\{\s*serviceWorkerVersion:\s*"[^"]+"\s*\}/g,
        "",
      );
    if (flags.has("cpu"))
      s = s.replace(
        /initializer\.initializeEngine\(\)/g,
        "initializer.initializeEngine({canvasKitForceCpuOnly:true})",
      );
    return s;
  }
  html = patch(html).replace("</head>", hints.join("") + "</head>");
  if (route === "home")
    assets.set("/flutter_bootstrap.js", pack(patch(bootstrap)));
  const host = serve(root, {
    accurate: true,
    revalidate: true,
    assets,
    html: new Map([[target.split(/[?#]/)[0], pack(html)]]),
  });
  const context = await browser.newContext({
    viewport: phone
      ? { width: 390, height: 844 }
      : { width: 1440, height: 900 },
    isMobile: phone,
    hasTouch: phone,
    colorScheme: "light",
  });
  try {
    await new Promise((r) => host.server.listen(0, "127.0.0.1", r));
    const page = await context.newPage();
    page.on("pageerror", (e) => console.error(e.message.slice(0, 180)));
    await page.addInitScript(() => {
      if (location.protocol !== "http:") return;
      window.metrics = { tasks: [] };
      if (PerformanceObserver.supportedEntryTypes.includes("layout-shift"))
        new PerformanceObserver((l) => {
          for (const e of l.getEntries())
            if (!e.hadRecentInput)
              metrics.maxShift = Math.max(metrics.maxShift || 0, e.value);
        }).observe({ type: "layout-shift" });
      if (PerformanceObserver.supportedEntryTypes.includes("longtask"))
        new PerformanceObserver((l) =>
          metrics.tasks.push(
            ...l.getEntries().map((e) => [e.startTime, e.duration]),
          ),
        ).observe({ type: "longtask" });
      addEventListener(
        "flutter-first-frame",
        () => (metrics.frame = performance.now()),
      );
      let obs;
      Object.defineProperty(window, "tprObserve", {
        configurable: true,
        get() {
          return obs;
        },
        set(f) {
          obs = (...args) => {
            if (args[0] === "ready") {
              metrics.ready = performance.now();
              metrics.status = args[1];
            }
            return f(...args);
          };
        },
      });
      localStorage.setItem("tpr.experience.v1", "no");
      localStorage.setItem("tpr.experience.country.v1", "off");
    });
    for (const warm of process.env.REPEAT === "1" ? [false, true] : [false]) {
      // A second goto with a fragment can be a same-document navigation.
      if (warm) await page.goto("about:blank");
      const index = host.requests.length;
      const origin = "http://127.0.0.1:" + host.server.address().port;
      await page.goto(origin + target, { waitUntil: "commit" });
      if (flags.has("tap")) {
        await page.waitForFunction(
          () => performance.getEntriesByName("preview-painted").length,
        );
        await page.waitForTimeout(650);
        const b = page.locator('#preview [data-tool="more"]:visible');
        await page.evaluate(() => (metrics.tap = performance.now()));
        await b.tap({ timeout: 2000 });
        if (process.env.CHECK === "1") {
          const cancel = page.locator("#preview .pending-tool button");
          await cancel.tap({ timeout: 1500 });
          assert.equal(await page.locator("#preview").getAttribute("data-intent"), null);
          assert.ok(await cancel.isHidden());
          await b.tap({ timeout: 1500 });
        }
        await page.evaluate(
          () =>
            (metrics.intent =
              document.querySelector("#preview")?.dataset.intent),
        );
      }
      try {
        await page.waitForFunction(
          (home) =>
            home
              ? window.metrics.ready
              : performance.getEntriesByName("reader-target-visible").length,
          route === "home",
          { timeout: 60000 },
        );
      } catch (e) {
        console.log(
          await page.evaluate(() => [
            metrics,
            document.body.innerText.slice(0, 100),
          ]),
        );
        throw e;
      }
      const data = await page.evaluate(() => {
        const mark = (n) => performance.getEntriesByName(n)[0]?.startTime;
        return {
          ...metrics,
          preview: mark("preview-painted"),
          handoff: mark("reader-target-visible"),
          fcp: mark("first-contentful-paint"),
          sw: !!navigator.serviceWorker?.controller,
        };
      });
      // In-flight title downloads may continue during the screenshot delay.
      const requests = structuredClone(host.requests.slice(index));
      const bytes = requests.reduce((n, r) => n + r.bytes, 0);
      const result = {
        engine,
        mode,
        route,
        variant,
        run,
        warm,
        metal: process.env.METAL === "1",
        kbps: +process.env.KBPS,
        latency: +(process.env.LATENCY || 80),
        ...data,
        bytes,
        requests,
      };
      if (flags.has("actions")) {
        assert(!phone);
        await page.waitForTimeout(1100);
        result.actions = [];
        const act = async (name, fn) => {
          const start = await page.evaluate(() => performance.now());
          const before = host.requests.length;
          await fn();
          await page.waitForTimeout(1200);
          const log = await page.evaluate(
            (s) => ({
              tasks: metrics.tasks.filter((x) => x[0] >= s).map((x) => x[1]),
              field: document.activeElement.tagName,
            }),
            start,
          );
          result.actions.push({
            name,
            ...log,
            requests: structuredClone(host.requests.slice(before)),
          });
          if (run === 0)
            await page.screenshot({
              path: out + tag + "-" + variant + "-" + name + ".png",
            });
        };
        await act("library", () => page.keyboard.press("Control+b"));
        await act("scroll", async () => {
          await page.mouse.move(850, 410);
          await page.mouse.wheel(0, 650);
        });
        await act("find", () => page.keyboard.press("Control+f"));
        await act("query", () => page.keyboard.insertText("dhamma"));
        await page.keyboard.press("Escape");
        await page.waitForTimeout(600);
        await act("search", () => page.keyboard.press("Meta+l"));
        await act("reference", () => page.keyboard.insertText("mn 10"));
      }
      timings.push(result);
      fs.writeFileSync(out + tag + ".json", JSON.stringify(timings, null, 2));
      console.log(
        variant,
        run,
        warm ? "warm" : "cold",
        ...[
          data.preview,
          data.frame,
          data.ready,
          data.handoff,
          bytes / 1000,
          Math.max(0, ...data.tasks.map((x) => x[1])),
        ].map((x) => (x == null ? "-" : Math.round(x))),
        data.status,
        data.sw,
      );
      assert.equal(data.status, "success");
      if (process.env.CHECK === "1") {
        if (!warm) {
          const fonts = requests.filter(r => r.url.endsWith(".ttf")).map(r => r.url);
          assert.equal(new Set(fonts).size, fonts.length, "duplicate font downloads");
          const packs = requests.filter(r => r.url.startsWith("/content/"));
          assert.equal(new Set(packs.map(r => r.url)).size, packs.length, "duplicate data");
          if (route === "passage" || route === "long")
            assert.ok(packs.length <= 12, "distant blocks delayed handoff");
        }
        if (flags.has("tap")) {
          assert.equal(data.intent, "more");
          for (const outcome of ["cancel", "open"])
            assert.ok(await page.evaluate(name => performance.getEntriesByName(name).length,
              "tpr.toolbar." + outcome));
        }
        if (flags.has("actions"))
          assert.ok(!result.actions.find(a => a.name === "reference").requests
            .some(r => r.url.includes("annya")));
      }
      if (run === 0 || warm) {
        await page.waitForTimeout(450);
        if (run === 0)
          await page.screenshot({
            path: out + tag + "-" + variant + (warm ? "-warm" : "") + ".png",
          });
      }
    }
  } finally {
    await context.close();
    host.close();
  }
}
(async () => {
  shell = await prepare();
  const browser = await { chromium, webkit }[engine].launch({
    args:
      process.env.METAL === "1" ? ["--use-angle=metal", "--enable-gpu"] : [],
    proxy: { server: "http://127.0.0.1:9", bypass: "127.0.0.1" },
  });
  try {
    const cases = variants.split(",");
    for (let n = 0; n < +(process.env.RUNS || 1); n++) {
      for (const name of cases) await visit(browser, name, n);
      cases.push(cases.shift());
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
