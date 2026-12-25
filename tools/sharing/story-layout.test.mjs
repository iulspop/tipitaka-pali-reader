import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { page as publication } from "./page.mjs";
const browsers = createRequire(import.meta.url)(
  "../narration-admin/node_modules/playwright",
);
const file = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const host = "https://tipitakapalireader.org";
const rows = [
  ["pi", "Evaṃ me sutaṃ."],
  ["en", "Thus have I heard."],
  ["pi", "Mattāsukhapariccāgā, passe ce vipulaṃ sukhaṃ. ".repeat(6)],
  [
    "en",
    "If, by renouncing a small happiness, one could see a great happiness. ".repeat(
      5,
    ),
  ],
  ["pi", "Evaṃ me sutaṃ."],
  ["zh", "如是我聞。"],
  ["si", "එවං මෙ සුතං"],
  ["my", "ဧဝံ မေ သုတံ"],
  ["th", "เอวํ เม สุตํ"],
  ["pi", "Evam\u0323 me sutam\u0323."],
].map(([lang, text], i) => ({
  lang,
  text,
  id: "p" + (1 + Math.floor(i / 2)) + "-1",
  revision: "line-test",
}));
const id = "A".repeat(22);
const html = publication(
  {
    rows,
    title: "DHP 290  Pakiṇṇakavaggo",
    work: "test",
    credit: "TPR",
    disclosure: "test",
    pack: "test",
  },
  { kind: "clip", id, parent: "B".repeat(22) },
  host,
);
for (const engine of ["chromium", "webkit"]) {
  test(
    engine +
      " keeps controls reachable on short and long lines at 320px and large text",
    async (t) => {
      const browser = await browsers[engine].launch();
      t.after(() => browser.close());
      const p = await browser.newPage({
        viewport: { width: 320, height: 568 },
        reducedMotion: "reduce",
      });
      p.setDefaultTimeout(5000);
      await p.route("**/*", (route) => route.abort());
      await p.setContent(
        html.replace(
          /<script[^>]+><\/script>|<link rel="stylesheet"[^>]*>/g,
          "",
        ),
      );
      await p.addStyleTag({ content: file("style.css") });
      await p.addScriptTag({ content: file("client.js") });
      await p.getByRole("button", { name: "Pause", exact: true }).waitFor();
      const toggle = p.locator(".play-toggle");
      await p.keyboard.down("Space");
      await p.keyboard.down("Space");
      await p.keyboard.up("Space");
      assert.equal(await toggle.getAttribute("aria-label"), "Play");
      await p.keyboard.press("Shift+Space");
      assert.equal(await toggle.getAttribute("aria-label"), "Play");
      await p.locator(".story-text").press("Space");
      assert.equal(await toggle.getAttribute("aria-label"), "Pause");
      await toggle.press("Space");
      assert.equal(await toggle.getAttribute("aria-label"), "Play");
      await p.locator('input[type="range"]').press("Space");
      assert.equal(await toggle.getAttribute("aria-label"), "Pause");
      await p.keyboard.press("Tab");
      await p
        .getByRole("button", { name: "Pause", exact: true })
        .press("Enter");
      await p.getByRole("button", { name: "Play", exact: true }).waitFor();
      for (const scale of [1, 2]) {
        await p.evaluate(
          (scale) =>
            (document.documentElement.style.fontSize = 16 * scale + "px"),
          scale,
        );
        for (const line of [1, 2, 3, 4, 5]) {
          const dot = p.getByRole("button", {
            name: "Show line " + line,
            exact: true,
          });
          await dot.press("Enter");
          assert.equal(await dot.getAttribute("aria-pressed"), "true");
          assert.equal(
            await p
              .locator("article p:visible")
              .first()
              .getAttribute("data-passage"),
            "p" + line + "-1",
          );
          const viewport = p.getByRole("region", { name: "Passage" });
          if (line === 2) {
            await p.locator(".playbar input").evaluate((input) => {
              const cues = JSON.parse(
                document.querySelector(".reading-mode").dataset.cues,
              );
              input.value = cues[3][2] - 0.2;
              input.dispatchEvent(new Event("input"));
            });
            assert.ok(
              await viewport.evaluate((v) => {
                const active = v
                  .querySelector(".spoken")
                  .getBoundingClientRect();
                const bounds = v.getBoundingClientRect();
                return (
                  v.scrollTop > 0 &&
                  active.top >= bounds.top &&
                  active.bottom <= bounds.bottom
                );
              }),
              "Seek reveals a word at the end of a long translation",
            );
          } else {
            // Large text may scroll past the title to show the first word.
            assert.ok(
              await viewport.evaluate((v) => {
                const first = v.querySelector(
                  "article > div:not([inert]) span",
                );
                const top = first.getBoundingClientRect().top;
                const bounds = v.getBoundingClientRect();
                return top >= bounds.top && top < bounds.bottom;
              }),
              "New passage opens on its first word at scale " +
                scale +
                " on line " +
                line,
            );
          }
          const { w, h, top, bottom } = await p.evaluate(() => {
            const root = document.documentElement;
            return {
              w: root.scrollWidth,
              h: root.scrollHeight,
              top: document.querySelector(".playbar").getBoundingClientRect()
                .top,
              bottom: document.querySelector("nav").getBoundingClientRect()
                .bottom,
            };
          });
          assert.ok(
            w <= 320 && h <= 569 && top > 0 && bottom <= 569,
            JSON.stringify({ scale, line, w, h, top, bottom }),
          );
        }
      }
    },
  );
}
