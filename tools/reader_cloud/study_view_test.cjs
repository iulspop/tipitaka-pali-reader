const { chromium } = require("../narration-admin/node_modules/playwright");
const assert = require("node:assert/strict");
process.env.KBPS ||= "120000";
process.env.LATENCY ||= "10";
process.env.PREVIEW_ROOT ||= "build/reader-preview";
const { preview } = require("./reading_preview.cjs");
const documents = structuredClone(require("../../build/reader-layers.json"));
const examples = [
  ["mn10", "p313-1", "Wie betrachtet ein Mönch die Gefühle?"],
  [
    "sn56.11",
    "p2475-1",
    "Zu einer Zeit weilte der Erhabene bei Benares im Wildpark Isipatana.",
  ],
];
for (const [key, id, text] of examples) {
  const doc = documents[key];
  doc.fixture = true;
  doc.texts.de = doc.ids.map((anchor) => (anchor === id ? text : ""));
  doc.revisions.de = "fixture";
}
async function run() {
  const host = preview("auto", { documents });
  await new Promise((r) => host.server.listen(0, "127.0.0.1", r));
  const origin = "http://127.0.0.1:" + host.server.address().port;
  const browser = await chromium.launch();
  try {
    const rev = documents.mn10.revisions.en;
    for (const [key, id, de] of [...examples, ["mn10", "p281-1", null]]) {
      const path = de
        ? "/read/" +
          key +
          "?script=sinh&primary=en&secondary=de&layout=columns&widths=40,30,30#" +
          id
        : "/read/mn10/en?from=" + id + "&mark=0-18&src=" + rev + "#" + id;
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        serviceWorkers: "block",
      });
      const p = await context.newPage();
      const errors = [];
      p.on("pageerror", (e) => errors.push(e.message));
      await p.route("**/*", (r) =>
        r
          .request()
          .url()
          .startsWith(origin + "/")
          ? r.continue()
          : r.abort(),
      );
      const response = await p.goto(origin + path);
      assert.equal(response.status(), 200);
      const row = p.locator("#" + id);
      if (de) {
        assert.equal(await row.locator("[lang=de]").textContent(), de);
        assert.match(
          await row.locator("[lang=pi-Sinh]").textContent(),
          /[\u0d80-\u0dff]/,
        );
        assert.equal(
          await row.evaluate((el) => getComputedStyle(el).display),
          "grid",
        );
        await p.setViewportSize({ width: 390, height: 844 });
        assert.equal(
          await row.evaluate((el) => getComputedStyle(el).display),
          "block",
        );
        const stack = await row
          .locator("span[data-layer]")
          .evaluateAll((els) =>
            els.map((el) => [el.dataset.layer, el.getBoundingClientRect().y]),
          );
        assert.deepEqual(
          stack.map((x) => x[0]),
          ["pi", "en", "de"],
        );
        assert(stack[0][1] < stack[1][1] && stack[1][1] < stack[2][1]);
        if (key === "sn56.11")
          await p.setViewportSize({ width: 1440, height: 900 });
      } else {
        assert.equal(
          await row.locator("mark").innerText(),
          "Thus have I heard.",
        );
        const generated = await p.evaluate(() =>
          window.tprSelectionLink(
            JSON.stringify([
              {
                id: "p281-1",
                lang: "en",
                start: 0,
                end: 18,
                text: document.querySelector("#p281-1 span").textContent,
              },
            ]),
          ),
        );
        const marked = new URL(generated);
        assert.equal(marked.searchParams.get("via"), "share");
        marked.searchParams.delete("via");
        assert.equal(marked.href, "https://palireader.org" + path);
      }
      await row.evaluate((el) => el.scrollIntoView());
      assert.equal(await p.locator("#open").isVisible(), false);
      await p.waitForFunction(
        () =>
          !document.querySelector("#preview") ||
          document.querySelector("#open")?.textContent === "Reload reader",
      );
      assert.deepEqual(errors, []);
      assert.equal(await p.locator("#preview").count(), 0);
      await p.waitForTimeout(500);
      await p.screenshot({ path: "build/reader-ready/study-" + id + ".png" });
      assert.equal(p.url(), origin + path);
      const state = await p.evaluate(() => [
        localStorage.getItem("flutter.currentScriptLocaleCode"),
        localStorage.getItem("flutter.reader.layout.v1"),
      ]);
      assert.deepEqual(state, [null, null]);
      console.log(key, id, "handoff complete, preferences untouched");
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
