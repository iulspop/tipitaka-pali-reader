const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require("../narration-admin/node_modules/playwright");
process.env.KBPS ||= "120000";
process.env.LATENCY ||= "10";
const { preview } = require("./reading_preview.cjs");
const dir = "build/reader-ready/automatic";
fs.mkdirSync(dir, { recursive: true });
async function run() {
  const host = preview();
  await new Promise((r) => host.server.listen(0, "127.0.0.1", r));
  const origin = "http://127.0.0.1:" + host.server.address().port;
  const browser = await chromium.launch({
    args: [
      "--proxy-server=http://127.0.0.1:9",
      "--proxy-bypass-list=127.0.0.1",
    ],
  });
  try {
    for (const [name, link, width, colorScheme] of [
      ["phone", "mn10#p313-1", 390, "dark"],
      ["wide", "sn56.11#p2475-1", 1280, "light"],
      ["selected", "sn1.1#p7-1", 1280, "dark"],
      ["rotate", "chanting/daily#p5-1", 390, "light"],
      ["defer", "mn10#p313-1", 390, "light"],
      ["failure", "sn1.1#p7-1", 390, "dark"],
      ["mismatch", "sn1.1#p7-1", 390, "dark"],
      ["plain", "sn56.11#p2475-1", 390, "light"],
      ["hidden", "mn10#p313-1", 1280, "dark"],
    ]) {
      if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name))
        continue;
      console.log("checking", name);
      const p = await browser.newPage({
        viewport: { width, height: width < 600 ? 844 : 800 },
        colorScheme,
        javaScriptEnabled: name !== "plain",
        serviceWorkers: "block",
      });
      p.setDefaultTimeout(process.env.ONLY ? 45000 : 10000);
      const errors = [];
      p.on("pageerror", (e) => {
        console.error(e);
        errors.push(e.message);
      });
      p.on("request", (r) => {
        const u = new URL(r.url());
        if (
          u.protocol.startsWith("http") &&
          (u.origin !== origin ||
            /narrat|speech|generate|audio/i.test(u.pathname))
        )
          errors.push(u.pathname);
      });
      // The release-pinned startup manifest is tried before manifest.json.
      if (name === "mismatch")
        await p.route("**/content/*.json*", (r) =>
          r.fulfill({ json: {} }),
        );
      if (name === "failure")
        await p.route("**/conversation.js*", (r) => r.abort());
      await p.addInitScript((n) => {
        if (n === "defer")
          Object.defineProperty(navigator, "connection", {
            value: { saveData: true },
          });
        if (n === "hidden")
          Object.defineProperty(document, "hidden", {
            value: true,
            configurable: true,
          });
        document.addEventListener(
          "tpr-visible",
          ({ target }) => {
            window.snapshot = {
              ...target.dataset,
              y: document
                .getElementById(target.dataset.cursor)
                ?.getBoundingClientRect().top,
            };
          },
          true,
        );
      }, name);
      const url = origin + "/read/" + link;
      await p.goto(url, { waitUntil: "domcontentloaded" });
      const shot = (s) =>
        p.screenshot({ path: dir + "/" + name + "-" + s + ".png" });
      if (name === "plain" || name === "hidden" || name === "defer") {
        await p.waitForTimeout(700);
        assert.equal(
          await p.evaluate(() =>
            performance
              .getEntriesByType("resource")
              .some((e) => e.name.includes("main.dart.js")),
          ),
          false,
        );
        if (name === "plain") {
          assert(await p.locator("#" + link.split("#")[1]).isVisible());
          await p.close();
          continue;
        }
        if (name === "hidden")
          await p.evaluate(() => {
            delete document.hidden;
            document.dispatchEvent(new Event("visibilitychange"));
          });
        else await p.locator("[data-tool=appearance]").click();
      }
      if (name === "failure" || name === "mismatch") {
        await p.getByText("Reload reader").waitFor();
        assert(await p.locator("article").isVisible());
        await p.close();
        continue;
      }
      if (name === "selected")
        await p.evaluate(() =>
          getSelection().selectAllChildren(
            document.querySelector(".destination"),
          ),
        );
      await p.evaluate(() => document.fonts.ready);
      if (name === "phone") {
        const style = await p
          .locator(".destination [lang=en]")
          .evaluate((el) => getComputedStyle(el).fontFamily);
        assert.match(style, /Translation/);
      }
      await shot("html");
      if (name === "rotate") {
        await p.locator("#p600-1").evaluate((el) => el.scrollIntoView());
        await p.waitForTimeout(100);
        await p.setViewportSize({ width: 844, height: 390 });
      }
      if (name === "selected") {
        await p.waitForSelector("flutter-view");
        await p.waitForTimeout(1200);
        assert(await p.locator("#preview").isVisible());
        await p.evaluate(() => getSelection().removeAllRanges());
      }
      async function result(label) {
        await p.waitForFunction(
          () =>
            !document.querySelector("#preview") ||
            document.querySelector("#open").textContent === "Reload reader",
        );
        const data = await p.evaluate(() => ({
          snapshot: window.snapshot,
          times: performance
            .getEntriesByType("mark")
            .filter((e) =>
              [
                "preview-painted",
                "reader-target-visible",
                "tpr.reader.position",
              ].includes(e.name),
            )
            .map((e) => [e.name, Math.round(e.startTime), e.detail]),
        }));
        console.log(label, JSON.stringify(data));
        assert.deepEqual(errors, []);
        if (name === "defer") assert.equal(data.snapshot.intent, "appearance");
        // Phone controls float at the bottom. Larger panes begin below
        // tabs (46), the address bar (62) and the default bookmarks row (48).
        const top = p.viewportSize().width < 600 ? 0 : 46 + 62 + 48;
        assert(Math.abs(data.snapshot.y - top) < 2, "HTML anchor alignment");
        if (name !== "rotate")
          assert(
            data.times.some(
              ([key, , edge]) =>
                key === "tpr.reader.position" && Math.abs(edge) < 0.02,
            ),
          );
        assert.equal(
          data.snapshot?.cursor,
          name === "rotate" ? "p600-1" : link.split("#")[1],
        );
        assert.equal(
          data.times.filter((e) => e[0] === "reader-target-visible").length,
          1,
        );
        assert.equal(
          p.url(),
          name === "rotate" ? url.replace("p5-1", "p600-1") : url,
        );
      }
      await result(name);
      await p.waitForTimeout(340);
      await shot("flutter");
      if (name === "phone") {
        await p.reload();
        await result("warm");
      }
      await p.close();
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
