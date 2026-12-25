// Exercise the packaged Worker with no JavaScript, including actual GET forms.
const { Miniflare } = require("../audio/node_modules/miniflare");
const {
  chromium,
  webkit,
} = require("../narration-admin/node_modules/playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const root = "build/observability-release";
async function main() {
  const mf = new Miniflare({
    modules: true,
    scriptPath: "build/reader-routes.mjs",
    compatibilityDate: "2026-08-06",
    compatibilityFlags: ["nodejs_compat"],
    bindings: { TPR_RESEARCH: "on", TPR_ALIASES: "on", TPR_ALTERNATES: "on" },
    serviceBindings: {
      ASSETS: async (req) => {
        const path = new URL(req.url).pathname;
        try {
          return new Response(await fs.readFile(root + path), {
            headers: {
              "content-type": path.endsWith(".ttf")
                ? "font/ttf"
                : "application/octet-stream",
            },
          });
        } catch {
          return new Response(null, { status: 404 });
        }
      },
    },
  });
  try {
    const base = (await mf.ready).origin;
    const out = "build/browse-check";
    await fs.mkdir(out, { recursive: true });
    const json = async (path) => (await fetch(base + path)).json();
    for (const [q, key] of [
      ["mn 1", "mn1"],
      ["MN1", "mn1"],
      ["sn 43:1", "sn43.1"],
      ["SN43.1", "sn43.1"],
      ["dhp 183", "dhp179-196"],
    ]) {
      const result = await json("/api/v1/search?" + new URLSearchParams({ q }));
      assert.equal(result.references[0].work, key);
    }
    assert.equal((await json("/search.json?q=sn43")).references.length, 15);
    assert(!(await json("/search.json?q=mn1&collection=dn")).references);
    for (const engine of [chromium, webkit]) {
      const browser = await engine.launch();
      try {
        for (const width of [1440, 390, 768]) {
          const p = await browser.newPage({
            javaScriptEnabled: false,
            viewport: { width, height: 900 },
            colorScheme: width === 768 ? "light" : "dark",
          });
          p.setDefaultTimeout(6000);
          async function shot(name) {
            await p.evaluate(() => document.fonts.ready);
            assert(
              await p.evaluate(
                () => document.documentElement.scrollWidth <= innerWidth,
              ),
              name + " " + width,
            );
            await p.screenshot({
              path:
                out + "/" + engine.name() + "-" + width + "-" + name + ".png",
              fullPage: name === "library",
            });
          }
          const goto = async (path) =>
            assert.equal((await p.goto(base + path)).status(), 200, path);
          await goto("/library");
          await shot("library");
          await p.locator('a[href="/library/mn"]').click();
          await shot("mn");
          assert.equal(await p.locator('a[href="/read/mn1"]').count(), 1);
          await goto("/search");
          await shot("search");
          await p.locator("[name=q]").fill("mn 1");
          await p.locator("[name=q]").press("Enter");
          await p.waitForURL(/q=mn\+1/);
          await shot("mn1");
          await p.locator('a[href="/read/mn1"]').click();
          await p.waitForURL(base + "/read/mn1");
          await goto("/search/advanced");
          await shot("advanced");
          await p.locator("[name=lang]").selectOption("en");
          await p.locator("[name=q]").fill("mindfulness");
          await p.locator(".actions button").click();
          await p.waitForURL(/q=mindfulness/);
          await p.locator(".hit mark").first().waitFor();
          await shot("hits");
          assert(
            !(await p.locator("details.filters").evaluate((el) => el.open)),
          );
          await goto("/search?q=Dhammapada");
          assert.equal(
            await p.locator("main .row").first().getAttribute("href"),
            "/library/dhp",
          );
          await goto("/search?q=SN+43%3A1");
          assert.equal(
            await p.locator("main .row").first().getAttribute("href"),
            "/read/sn43.1",
          );
          await goto("/search?q=dhp183");
          assert(
            (await p.locator(".entry a").first().getAttribute("href")).includes(
              "#p598-1",
            ),
          );
          await goto("/library/vol?layer=" + encodeURIComponent("Aṭṭhakathā"));
          assert((await p.locator("h1").innerText()) === "Commentaries");
          await p.locator('a[rel="next"]').first().click();
          await p.waitForURL(/page=2/);
          assert((await p.locator("h1").innerText()) === "Commentaries");
          await p.close();
          console.log(engine.name(), width, "passed");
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
