// Compiled Flutter mobile layout. Run with TPR_JOURNEY=on or off.
const assert = require("node:assert/strict");
const journey = require("./journey.cjs");
const {
  chromium,
  devices,
} = require("../../narration-admin/node_modules/playwright");
process.env.KBPS = "80000";
const { serve } = require("../../reader_cloud/first_load.cjs");

async function run() {
  assert(["on", "off"].includes(process.env.TPR_JOURNEY));
  const host = serve(journey.root, { accurate: true, revalidate: true });
  await new Promise((r) => host.server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + host.server.address().port;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      ...devices["iPhone 13"],
      viewport: { width: 375, height: 812 },
      deviceScaleFactor: 1,
    });
    const finish = await journey.track(page, base, "bookmark");
    page.setDefaultTimeout(10000);
    const press = async (name) => {
      const button = page.getByRole("button", { name, exact: true }).last();
      const box = await button.boundingBox();
      assert(box, name);
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForTimeout(500);
    };
    const open = async () => {
      await page.goto(base + "/?read=sn22.59");
      await page.waitForSelector("flt-semantics-placeholder", {
        state: "attached",
        timeout: 30000,
      });
      await page.evaluate(() =>
        document.querySelector("flt-semantics-placeholder").click(),
      );
      await page
        .getByRole("button", { name: /SN 22.59/ })
        .first()
        .waitFor();
      await page.waitForTimeout(1400);
      await page.mouse.move(175, 420);
      await page.mouse.wheel(0, 550);
      await page.waitForTimeout(950);
      await press("More");
      await press("Bookmarks");
    };
    try {
      await open();
      await press("Add bookmark");
      await press("Save");
      await page.waitForFunction(() =>
        localStorage.getItem("flutter.reader.saved.v1")?.includes("Bookmark"),
      );
      await open();
      const entry = /SN 22\.59 .* Bookmark/;
      const mark = page.getByRole("button", { name: entry }).last();
      if (process.env.TPR_LONG_PRESS === "1") {
        const box = await mark.boundingBox();
        assert.ok(box);
        await page.mouse.move(box.x + 28, box.y + box.height / 2);
        await page.mouse.down();
        await page.getByRole("button", { name: "Undo", exact: true }).waitFor();
        await page.mouse.up();
      } else {
        await press("Remove bookmark");
      }
      await mark.waitFor({ state: "hidden" });
      await page.waitForFunction(() =>
        JSON.parse(localStorage.getItem("flutter.reader.saved.v1")) === "[]",
      );
      await press("Undo");
      await page.waitForFunction(() =>
        localStorage.getItem("flutter.reader.saved.v1")?.includes("Bookmark"),
      );
      await press(entry);
      await page.getByRole("button", { name: "More", exact: true }).waitFor();
      await page.waitForTimeout(1300);
      await finish();
    } catch (error) {
      console.error((await page.locator("body").ariaSnapshot()).slice(-950));
      throw error;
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
