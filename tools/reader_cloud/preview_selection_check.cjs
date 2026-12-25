const journey = require("../observability/fixtures/journey.cjs");
process.env.KBPS = "80000";
process.env.PREVIEW_ROOT ||= journey.root;
const pw = require("../narration-admin/node_modules/playwright");
const assert = require("node:assert/strict");
const { preview } = require("./reading_preview.cjs");
const engine = process.env.ENGINE || "webkit";
async function run() {
  const host = process.env.TPR_JOURNEY
    ? require("./first_load.cjs").serve(journey.root, {
        html: new Map([
          [
            "/read/sn1.1",
            require("node:zlib").gzipSync(
              require("node:fs").readFileSync(
                journey.root + "/read/sn1.1.html",
              ),
            ),
          ],
        ]),
      })
    : preview(process.env.AUTO_HANDOFF ? "auto" : "request");
  await new Promise((r) => host.server.listen(0, "127.0.0.1", r));
  const browser = await pw[engine]
    .launch({
      executablePath: process.env.EXECUTABLE,
    })
    .catch((error) => {
      host.close();
      throw error;
    });
  try {
    const p = await browser.newPage({
      ...pw.devices["iPhone 13"],
      deviceScaleFactor: 1,
    });
    await p.addInitScript(() => {
      Object.defineProperty(navigator, "share", {
        value: async (payload) => {
          window.shared = payload;
        },
      });
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: async (text) => (window.copied = text) },
      });
    });
    const finish = await journey.track(
      p,
      "http://127.0.0.1:" + host.server.address().port,
      "preview",
    );
    await p.goto(
      "http://127.0.0.1:" + host.server.address().port + "/read/sn1.1",
    );
    const state = await p.evaluate(async () => {
      const paragraph = document.querySelector("#p7-1");
      const pi = paragraph.querySelector("[lang=pi]"),
        en = paragraph.querySelector("[lang=en]");
      const fire = (type, el, index, target = pi) => {
        const range = document.createRange();
        range.setStart(el.firstChild, index);
        range.setEnd(el.firstChild, index + 1);
        const rect = range.getBoundingClientRect();
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, "touches", {
          value:
            type === "touchend"
              ? []
              : [
                  {
                    clientX: rect.x + 1,
                    clientY: rect.y + 5 + (target === pi ? 0 : 16),
                  },
                ],
        });
        target.dispatchEvent(event);
      };
      fire("touchstart", pi, 4);
      await new Promise((resolve) => setTimeout(resolve, 550));
      fire("touchmove", en, 12);
      fire("touchend", en, 12);
      const end = document.querySelectorAll(".range-handle")[1];
      fire("touchstart", en, 12, end);
      fire("touchmove", en, 32, end);
      fire("touchend", en, 32, end);
      return [
        getComputedStyle(pi).webkitUserSelect,
        getSelection().toString(),
        document.querySelectorAll(".range-mark").length,
        navigator.maxTouchPoints,
        typeof document.caretRangeFromPoint,
        typeof document.caretPositionFromPoint,
      ];
    });
    console.log(engine, state);
    assert.equal(state[0], "none");
    assert.equal(state[1], "");
    assert(state[2] > 1);
    if (process.env.CHECK_SHARE) {
      await p
        .getByRole("button", { name: "Share quote" })
        .tap({ timeout: 2500 });
      const { text, url } = await p.evaluate(() => window.shared);
      assert(text.includes("SN 1.1 · Oghataraṇasuttaṃ"));
      const link = new URL(url);
      assert.equal(link.origin, "https://palireader.org");
      assert.equal(link.hash, "#p7-1");
      assert.equal(link.searchParams.get("via"), "share");
      assert.equal(link.searchParams.get("sel").split(",").length, 2);
      await p.goto(
        "http://127.0.0.1:" +
          host.server.address().port +
          link.pathname +
          link.search +
          link.hash,
      );
      assert.equal(await p.locator("#p7-1 mark").count(), 2);
      assert.equal(new URL(p.url()).searchParams.has("via"), false);
      await finish();
      return;
    }
    await p
      .getByRole("button", { name: "Copy quote with link" })
      .tap({ timeout: 2000 });
    const text = await p.evaluate(() => window.copied);
    console.log(text);
    assert(text.includes("ārāme.\nThus have I heard. On one occasion"));
    await finish();
  } finally {
    await browser.close();
    host.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
