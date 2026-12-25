// Local browser test for text, selection and explicit handoff.
const pw = require("../narration-admin/node_modules/playwright");
const { preview } = require("./reading_preview.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { setTimeout: delay } = require("node:timers/promises");
const out = "build/reader-ready";
fs.mkdirSync(out, { recursive: true });
const kbps = Number(process.env.KBPS || 1600);
const engine = process.env.ENGINE || "chromium";
const examples = {
  "sn1.1": ["p7-1", "Evaṃ me sutaṃ", "Thus have I heard"],
  "sn56.11": ["p2475-1", "Ekaṃ samayaṃ", "On one occasion"],
  mn10: ["p281-1", "Evaṃ me sutaṃ", "Thus have I heard"],
  "annya_chant_daily~1": ["p5-1", "Namo tassa", "Reverence"],
};
async function visit(browser, doc, mode, run) {
  const host = preview(mode);
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    colorScheme: "light",
  });
  try {
    await new Promise((resolve) => host.server.listen(0, "127.0.0.1", resolve));
    const url =
      "http://127.0.0.1:" + host.server.address().port + "/read/" + doc;
    const p = await ctx.newPage();
    const errors = [];
    p.on("pageerror", (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    const bytes = () => host.requests.reduce((a, r) => a + r.bytes, 0);
    const tag = [engine, kbps, mode, doc, run].join("-");
    const [row, pali, en] = examples[doc];
    if (process.env.SAVED)
      await p.addInitScript(() =>
        localStorage.setItem("flutter.currentScriptLocaleCode", '"si"'),
      );
    for (const state of process.env.OPEN ? ["cold"] : ["cold", "warm"]) {
      const start = performance.now(),
        initial = bytes();
      const sample = {
        engine,
        version: browser.version(),
        mode,
        kbps,
        doc,
        run,
        state,
      };
      try {
        await p.goto(url, { waitUntil: "commit" });
        if (!process.env.SAVED && mode !== "flutter") {
          const line = p.locator("#" + row);
          await line.waitFor({ state: "visible", timeout: 15000 });
          assert(
            await line.evaluate(
              (el) => el.getBoundingClientRect().top < innerHeight,
            ),
            "Opening outside viewport",
          );
          assert((await line.locator("[lang=pi]").innerText()).includes(pali));
          if (en)
            assert((await line.locator("[lang=en]").innerText()).includes(en));
          await p.waitForFunction(
            () => performance.getEntriesByName("preview-painted").length > 0,
          );
          sample.text = Math.round(performance.now() - start);
          sample.bytes = bytes() - initial;
          if (run === 0)
            await p.screenshot({
              path: out + "/" + tag + "-" + state + ".png",
            });
          if (process.env.SCROLL)
            await p
              .locator("article p")
              .nth(Number(process.env.ROW || 6))
              .evaluate((e) => e.scrollIntoView());
          const selection = await p.evaluate(() => {
            const panel = document.querySelector("#preview");
            const header = panel
              .querySelector("header")
              .getBoundingClientRect();
            const el = [...panel.querySelectorAll("article [id]")].find(
              (e) => e.getBoundingClientRect().bottom > header.bottom,
            );
            getSelection().selectAllChildren(el);
            return {
              text: getSelection().toString(),
              row: el.id,
              scroll: panel.scrollTop,
            };
          });
          assert(selection.text.length > 0);
          await delay(Number(process.env.HOLD || 150));
          assert(
            await p.evaluate(
              (s) =>
                getSelection().toString() === s.text &&
                document.querySelector("#preview").scrollTop === s.scroll,
              selection,
            ),
          );
          sample.afterHold = bytes() - initial;
          if (mode === "request")
            assert(
              !host.requests.some((r) => r.url.endsWith(".js") || r.index),
              JSON.stringify(host.requests.map((r) => r.url)),
            );
          if (!process.env.OPEN) continue;
          await p.evaluate(() => getSelection().removeAllRanges());
          sample.open = Math.round(performance.now() - start);
          const box = await p.locator("#open").boundingBox();
          await p.touchscreen.tap(box.x + 20, box.y + 15);
          await p.waitForSelector("#preview", {
            state: "detached",
            timeout: 15000 + 100000000 / kbps,
          });
          sample.location = p.url();
          sample.anchor = selection;
        }
        if (process.env.OPEN) {
          await p.waitForSelector("flutter-view", {
            state: "attached",
            timeout: 20000 + 110000000 / kbps,
          });
          if (
            doc === "sn1.1" &&
            !process.env.SAVED &&
            !process.env.SCROLL &&
            engine === "chromium"
          ) {
            const { match } = require("./reader_ready.cjs");
            await match(p, "sn1", tag, 15000 + 110000000 / kbps);
            sample.fullText = Math.round(performance.now() - start);
            await p.touchscreen.tap(70, 277);
            await match(p, "evam", tag, 10000 + 10000000 / kbps);
            sample.lookup = Math.round(performance.now() - start);
            sample.fullBytes = bytes() - initial;
            assert(!host.requests.some((r) => r.index));
          } else await delay(Number(process.env.WAIT || 2700));
          await p.screenshot({ path: out + "/" + tag + "-reader.png" });
          sample.at = await p.evaluate(() => {
            const raw = JSON.parse(
              sessionStorage.getItem("tpr.trail"),
            );
            if (!raw) return null;
            const session = typeof raw === "string" ? JSON.parse(raw) : raw;
            const tab = session.tabs[session.selected];
            return tab.trail[tab.index].at;
          });
          if (process.env.SAVED) {
            assert((await p.locator("#preview").count()) === 0);
            assert(host.requests.some((r) => r.url.includes("Sinhala")));
          }
          if (sample.anchor)
            assert(
              sample.at?.endsWith(
                ":" + sample.anchor.row.slice(1).replace("-", ":"),
              ),
              "Reader position mismatch",
            );
        }
      } finally {
        console.log(JSON.stringify({ ...sample, errors }));
      }
      assert.equal(errors.length, 0);
    }
    assert.equal(errors.length, 0);
  } finally {
    await ctx.close();
    host.close();
  }
}
(async () => {
  const browser = await pw[engine].launch({
    executablePath: process.env.EXECUTABLE,
  });
  try {
    const modes = (process.env.MODES || "request,paint").split(",");
    for (let run = 0; run < Number(process.env.RUNS || 1); run++)
      for (const doc of (process.env.DOCS || "sn1.1").split(","))
        for (const mode of run % 2 ? [...modes].reverse() : modes)
          await visit(browser, doc, mode, run);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
