const { Miniflare } = require("../audio/node_modules/miniflare");
const {
  chromium,
  webkit,
} = require("../narration-admin/node_modules/playwright");
const {
  cases,
} = require("../../docs/agent-infrastructure/research/cases.json");
const fs = require("node:fs/promises");
const assert = require("node:assert/strict");
async function main() {
  const root = "build/observability-release";
  const mf = new Miniflare({
    modules: true,
    scriptPath: "build/reader-routes.mjs",
    compatibilityDate: "2026-08-06",
    compatibilityFlags: ["nodejs_compat"],
    bindings: {
      TPR_ALTERNATES: "on",
      TPR_VOLUME_WINDOW: "pilot",
      TPR_RESEARCH: "on",
      TPR_ALIASES: "on",
    },
    serviceBindings: {
      ASSETS: async (request) => {
        const path = new URL(request.url).pathname;
        const type = {
          js: "text/javascript",
          wasm: "application/wasm",
          json: "application/json",
          css: "text/css",
          ttf: "font/ttf",
        }[path.split(".").at(-1)];
        try {
          return new Response(await fs.readFile(root + path), {
            headers: { "content-type": type || "application/octet-stream" },
          });
        } catch {
          return new Response(null, { status: 404 });
        }
      },
    },
  });
  try {
    const base = (await mf.ready).origin;
    for (const path of ["/awffsd", "/missing/deep/page", "/lost.html", "/read/x"]) {
      const r = await fetch(base + path + "?q=private-example");
      assert.equal(r.status, 404);
      const html = await r.text();
      assert.match(html, /Browse the Library/);
      assert(!html.includes("private-example"));
      const head = await fetch(base + path, { method: "HEAD" });
      assert.equal(head.status, 404);
      assert.equal(head.headers.get("content-type"), r.headers.get("content-type"));
      assert.equal(head.body, null);
    }
    for (const path of ["/missing.js", "/content/unavailable", "/api/unknown", "/assets/font.ttf"]) {
      const r = await fetch(base + path);
      assert.equal(r.status, 404);
      assert(!r.headers.get("content-type")?.includes("text/html"));
    }
    const machine = await fetch(base+"/awffsd", {headers:{Accept:"application/json"}});
    assert.equal(machine.status,404);
    assert(!machine.headers.get("content-type")?.includes("text/html"));
    const shared =
      "/read/dhp179-196?from=p598-1&sel=" +
      encodeURIComponent(
        [
          "p598-1:pi:0-50:line-e5f222178a4d47d848ad44dfaf4707df1e87fdc6",
          "p598-1:en:0-36:line-807b244678c9b99e2e74ccde480723464d7d4121",
          "p599-1:pi:0-45:line-f2e145372156a766b1ad937688f31004fab46a5a",
          "p599-1:en:0-58:line-bc8702d21e422eae5bae0eff090413ddf6010ab9",
        ].join(","),
      ) +
      "&primary=en&via=share#p598-1";
    const sharedPage = await fetch(base + shared);
    const alternate = new URL(
      sharedPage.headers.get("link").match(/<([^>]+\.json\?[^>]+)>/)[1],
    );
    const selected = await (
      await fetch(base + alternate.pathname + alternate.search)
    ).json();
    assert.deepEqual(
      selected.spans.map((s) => [s.id, s.lang]),
      [
        ["p598-1", "pi"],
        ["p598-1", "en"],
        ["p599-1", "pi"],
        ["p599-1", "en"],
      ],
    );
    assert(!selected.reader.includes("via="));
    for (const path of [
      "/read/mn10?script=sinh&primary=en&secondary=zh",
      "/read/mn10/pi/vri?from=p281-1",
      "/read/chanting/daily?from=p5-1",
    ]) {
      const page = await fetch(base + path);
      assert.equal(page.status, 200);
      for (const [, href] of page.headers
        .get("link")
        .matchAll(/<([^>]+)>; rel="alternate"/g)) {
        const u = new URL(href);
        assert.equal(
          (await fetch(base + u.pathname + u.search)).status,
          200,
          href,
        );
      }
    }
    await fs.mkdir("build/agent-lab", { recursive: true });
    for (const engine of [chromium, webkit]) {
      const browser = await engine.launch();
      try {
        for (const width of [390, 768, 1440]) {
          for (const colorScheme of ["light", "dark"]) {
            const page = await browser.newPage({
              viewport: { width, height: 844 },
              javaScriptEnabled: false,
              colorScheme,
            });
          const r = await page.goto(base + (width === 768 ? "/read/x" : "/awffsd"));
            assert.equal(r.status(), 404);
            assert.match(r.headers()["x-robots-tag"], /noindex/);
            await page.evaluate(() => document.fonts.ready);
            assert(
              await page.evaluate(
                () => document.documentElement.scrollWidth <= innerWidth,
              ),
            );
            await page.screenshot({
              path:
                "build/agent-lab/not-found-" +
                engine.name() +
                "-" +
                width +
                "-" +
                colorScheme +
                ".png",
            });
            await page.fill("input", "sati");
            await Promise.all([
              page.waitForURL(/search\?q=sati/),
              page.click("button"),
            ]);
            await page.close();
          }
        }
        for (const t of cases.filter((c) => c.lane === "live")) {
          const page = await browser.newPage({
            viewport: { width: 390, height: 844 },
            serviceWorkers: "block",
            extraHTTPHeaders: { "X-TPR-Probe": "fixture" },
          });
          await page.route("**/*", (route) =>
            route
              .request()
              .url()
              .startsWith(base + "/") &&
            !route.request().url().includes("/api/")
              ? route.continue()
              : route.abort(),
          );
          page.setDefaultTimeout(10000);
          const start = performance.now();
          const r = await page.goto(base + t.input.path, {
            waitUntil: "domcontentloaded",
          });
          assert.equal(r.status(), t.expect.httpStatus);
          const html = await r.text();
          const ids = t.expect.selected.map(
            (s) => "p" + s.split(" ")[1].replace(":", "-"),
          );
          for (const id of ids) assert(html.includes('id="' + id + '"'));
          const link = r.headers().link.match(/<([^>]+\.json\?[^>]+)>/)[1],
            u = new URL(link);
          const rows = (
            await (await fetch(base + u.pathname + u.search)).json()
          ).passages;
          assert.deepEqual(
            rows.map((r) => r.id),
            ids,
          );
          await page.waitForFunction(
            () =>
              performance.getEntriesByName("reader-target-visible").length > 0,
          );
          await page.waitForSelector("#preview", { state: "detached" });
          await page.waitForFunction(
            (at) => {
              const s = JSON.parse(sessionStorage.getItem("tpr.trail"));
              const tab = s?.tabs[s.selected];
              return tab?.trail[tab.index]?.at === at;
            },
            t.expect.selected[0].replace(" ", ":"),
          );
          const ms = Math.round(performance.now() - start);
          console.log(t.id, engine.name(), browser.version(), ms, "ms");
          assert(ms <= 10000);
          await page.close();
        }
      } finally {
        await browser.close();
      }
    }
  } finally {
    await mf.dispose();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
