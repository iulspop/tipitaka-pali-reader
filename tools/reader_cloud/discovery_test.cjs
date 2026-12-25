const assert = require("node:assert/strict");
const { chromium } = require("../narration-admin/node_modules/playwright");
process.env.PREVIEW_ROOT ??= "build/reader-preview";
process.env.KBPS = "120000";
process.env.LATENCY = "10";
const { preview } = require("./reading_preview.cjs");
const { discovery } = require("./discovery.cjs");
const records = require("../../build/reader-registry.json").filter(
  (r) => r.published,
);
const docs = require("../../build/reader-layers.json");
async function run() {
  const host = preview("request");
  await new Promise((resolve) => host.server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    const base = "http://127.0.0.1:" + host.server.address().port;
    async function get(path, status = 200) {
      const r = await fetch(base + path);
      assert.equal(r.status, status, path);
      assert.equal(r.headers.get("x-robots-tag"), "noindex");
      return r.headers.get("content-type").includes("json")
        ? r.json()
        : r.text();
    }
    const catalog = await get("/api/v1/catalog");
    assert.equal(catalog.works.length, 4);
    const sitemap = await get("/sitemap.xml");
    for (const w of catalog.works) {
      assert.ok(sitemap.includes(w.url));
      for (const lang of w.languages) {
        const doc = await get("/text/" + w.key + "/" + lang + ".json");
        assert.deepEqual(
          doc.passages.map((p) => p.text[lang]),
          docs[w.key].texts[lang].map((s) => s.normalize("NFC")),
        );
      }
    }
    assert.equal((await get("/api/v1/resolve?ref=MN%2010")).work.key, "mn10");
    for (const path of [
      "/openapi.json",
      "/.well-known/api-catalog",
      "/llms.txt",
      "/robots.txt",
    ])
      await get(path);
    for (const path of [
      "/read/mn100",
      "/text/mn100.json",
      "/library/fake",
      "/text/mn10/zz.json",
    ])
      await get(path, 404);
    for (const path of [
      "?q=a&limit=51",
      "?q=a&q=b",
      "?q=a&lang=en&script=sinh",
      "?q=.*",
      "?q=a&collection=mn&work=mn10",
    ])
      await get("/search.json" + path, 400);
    const q = "?q=nature+of+feelings&lang=en&work=mn10&view=concordance";
    const hits = await get("/api/v1/search" + q);
    const h = hits.hits.find((h) => h.id === "p313-1");
    assert.equal(
      [...h.text].slice(h.start, h.end).join(""),
      "nature of feelings",
    );
    assert.ok((await get("/search.md" + q)).includes(h.url));
    const window = "/text/mn10/en.json?from=p313-1&before=1&after=1";
    const ctx = await get(window);
    assert.equal(ctx.passages.length, 3);
    assert.equal(ctx.passages[1].url, h.url);
    assert.equal(ctx.passages[1].text.en, h.text);
    assert.ok((await get(window.replace(".json", ".md"))).includes(h.text));
    const first = await get("/search.json?q=feelings&limit=1");
    const next = new URL(first.next);
    assert.ok((await get(next.pathname + next.search)).hits.length);
    await get(next.pathname + next.search.replace("feelings", "mind"), 409);
    const updated = structuredClone(docs);
    updated.mn10.revisions.en = "corrected";
    assert.equal(discovery(records, updated)(next).status, 409);
    assert.equal(
      discovery(records, {})(new URL(base + "/text/mn10.json")).status,
      503,
    );
    const folded = await get("/search.json?q=bhikkhu&lang=pi");
    assert.ok(folded.total);
    const plain = await get("/search.json?q=evam&lang=pi");
    const exact = await get("/search.json?q=evam&lang=pi&marks=exact");
    assert.ok(plain.total > exact.total);
    const sinh = docs.mn10.scripts.sinh
      .find(Boolean)
      .match(/[\p{L}\p{M}]+/u)[0];
    const result = await get(
      "/search.json?lang=pi&script=sinh&work=mn10&q=" +
        encodeURIComponent(sinh),
    );
    assert.ok(result.hits[0].url.includes("?script=sinh#"));
    browser = await chromium.launch();
    const p = await browser.newPage({ javaScriptEnabled: false });
    await p.goto(base + "/library");
    await p.click('a[href="/library/mn"]');
    assert.equal(await p.locator('a[href="/read/mn10/en"]').count(), 1);
    await p.goto(base + "/search" + q);
    await p.click('a[href="/read/mn10/en#p313-1"]');
    assert.equal(await p.locator("#p313-1 [lang=en]").textContent(), h.text);
    assert.equal(await p.locator('link[hreflang="pi"]').count(), 1);
    console.log(
      "Verified catalog, four works, revisions, context, no-JS navigation and citation",
      h.url,
    );
  } finally {
    await browser?.close();
    host.close();
  }
}
run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
