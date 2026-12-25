const { chromium } = require("../narration-admin/node_modules/playwright");
const assert = require("node:assert/strict");
process.env.KBPS ||= "120000";
process.env.LATENCY ||= "10";
process.env.PREVIEW_ROOT ||= "build/reader-preview";
const { preview } = require("./reading_preview.cjs");
const current = require("../../build/reader-layers.json");
const old = structuredClone(current.mn10);
const i = old.ids.indexOf("p281-1");
old.texts.en[i] = "Earlier edition. " + old.texts.en[i];
old.revisions.en = "previous";
const documents = { ...current, mn10: old };
async function run() {
  const host = preview("request", {
    documents,
    archive: { mn10: { previous: old } },
  });
  await new Promise((r) => host.server.listen(0, "127.0.0.1", r));
  const origin = "http://127.0.0.1:" + host.server.address().port;
  const browser = await chromium.launch();
  try {
    const p = await browser.newPage({ serviceWorkers: "block" });
    await p.route("**/*", (r) =>
      r
        .request()
        .url()
        .startsWith(origin + "/")
        ? r.continue()
        : r.abort(),
    );
    await p.addInitScript(() =>
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: async (text) => (window.copied = text) },
      }),
    );
    await p.goto(origin + "/read/mn10/en#p281-1");
    const selectQuote = () => p.locator('#p281-1 [lang="en"]').evaluate((span) => {
      const range = new Range();
      range.setStart(span.firstChild, 17);
      range.setEnd(span.firstChild, 35);
      getSelection().addRange(range);
      span.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: 300,
          clientY: 200,
        }),
      );
    });
    await selectQuote();
    await p.getByRole("button", { name: "Copy quote with link" }).click({ timeout: 4000 });
    const quote = await p.evaluate(() => window.copied);
    await selectQuote();
    await p
      .getByRole("button", { name: "Copy highlight link" })
      .click({ timeout: 4000 });
    const shared = new URL(await p.evaluate(() => window.copied));
    assert.equal(shared.origin, "https://palireader.org");
    assert.equal(quote, "Thus have I heard.\n\nMN 10 · Mahāsatipaṭṭhānasuttaṃ\n" + shared.href);
    assert.equal(shared.searchParams.get("mark"), "17-35");
    assert.equal(shared.searchParams.get("src"), "previous");
    documents.mn10 = current.mn10;
    await p.goto(origin + "/read/mn10");
    const blocks = await p.evaluate(() => {
      const rows = ["p281-1", "p281-2", "p281-3"].map(id => document.getElementById(id));
      const range = new Range();
      range.setStartBefore(rows[0]);
      range.setEndAfter(rows.at(-1));
      getSelection().addRange(range);
      rows[0].dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, cancelable: true}));
      return rows.map(row => [...row.querySelectorAll("[data-layer]")].map(s => s.textContent).join("\n"));
    });
    await p.getByRole("button", { name: "Copy quote with link" }).click({ timeout: 4000 });
    const grouped = await p.evaluate(() => window.copied);
    assert(grouped.startsWith(blocks.join("\n\n") + "\n\nMN 10 · "), grouped);
    const local = origin + shared.pathname + shared.search + shared.hash;
    await p.goto(local);
    assert.equal(
      await p.locator("article mark").innerText(),
      "Thus have I heard.",
    );
    assert.equal(
      await p
        .locator('meta[property="og:description"]')
        .getAttribute("content"),
      "Thus have I heard.",
    );
    assert.equal(
      await p
        .locator("article")
        .evaluate((el) => JSON.parse(el.dataset.view).status),
      "recovered",
    );
    await p.locator("#open").click();
    await p.waitForFunction(
      () => performance.getEntriesByName("reader-target-visible").length > 0,
    );
    const clean = new URL(local);
    assert.equal(clean.searchParams.get("via"), "share");
    clean.searchParams.delete("via");
    assert.equal(p.url(), clean.href);
    await p.screenshot({ path: "build/reader-ready/study-replacement.png" });
    console.log(
      "Selected in earlier translation, copied, reopened on current release and handed off",
    );
    const ambiguous = structuredClone(current.mn10);
    ambiguous.texts.en[i] += " Thus have I heard.";
    documents.mn10 = ambiguous;
    await p.reload();
    assert.equal(await p.locator("article mark").count(), 0);
    assert.match(
      await p.locator("article aside").innerText(),
      /without a highlight/,
    );
    console.log("Ambiguous replacement has no highlight");
  } finally {
    await browser.close();
    host.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
