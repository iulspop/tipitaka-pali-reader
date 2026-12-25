const journey = require("../observability/fixtures/journey.cjs");
// Run from the repo root after building the optimized web reader.
process.env.KBPS = "80000";
const {
  chromium,
  devices,
} = require("../narration-admin/node_modules/playwright");
const { serve } = require("./first_load.cjs");
const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");

async function check(browser, base, width) {
  const page = await browser.newPage({
    ...devices["iPhone 13"],
    viewport: { width, height: 812 },
    deviceScaleFactor: 1,
    colorScheme: width === 320 ? "light" : "dark",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (/Exception caught|TypeError|overflowed/.test(m.text()))
      errors.push(m.text().slice(0, 300));
  });
  await page.route("**/*", (r) =>
    r
      .request()
      .url()
      .startsWith(base + "/") && ["GET", "HEAD"].includes(r.request().method())
      ? r.continue()
      : r.abort(),
  );
  const tap = async (x, y) => {
    await page.touchscreen.tap(x, y);
    await wait(500);
  };
  const verify = async (tag, pattern) => {
    const body = page.locator("body");
    for (let i = 0; i < 20 && !pattern.test(await body.ariaSnapshot()); i++)
      await wait(150);
    const snapshot = await body.ariaSnapshot();
    await page.screenshot({
      path: "build/library-" + width + "-" + tag + ".png",
    });
    assert(
      pattern.test(snapshot),
      width + " " + tag + " " + snapshot.slice(0, 600),
    );
  };
  const finish = await journey.track(page, base, "library");
  await page.goto(base + "/?read=sn1.1");
  await page.waitForSelector("flt-semantics-placeholder", {
    state: "attached",
  });
  await page.evaluate(() =>
    document.querySelector("flt-semantics-placeholder").click(),
  );
  await verify("reader", /Library/);
  const library = () => tap(width * 0.405, 790);
  await library();
  await verify("list", /SN 1.3 The Discourse on Being Swept Along/);
  await tap(40, 28);
  await verify("collections", /Middle-Length Discourses/);
  await tap(40, 28);
  await verify("home", /Continue reading/);
  const baskets = await Promise.all(
    ["Monastic Discipline", "Discourses", "Higher Teachings"].map((name) =>
      page.getByRole("button", { name, exact: true }).boundingBox({ timeout: 4500 }),
    ),
  );
  assert(baskets[0].y < baskets[1].y && baskets[1].y < baskets[2].y);
  const sutta = baskets[1];
  await tap(sutta.x + sutta.width / 2, sutta.y + sutta.height / 2);
  await verify("back", /Middle-Length Discourses/);
  await tap(100, 290);
  await verify(
    "connected",
    /SN 1\.1 – SN 1\.10\s+The Chapter on Reeds\s+Chapters/,
  );
  await tap(96, 125);
  await verify("picker", /The Nandana Vagga/);
  await tap(86, 425);
  await verify("jump", /SN 1\.11 The Nandana Sutta/);
  await tap(96, 125);
  await verify("reopen-picker", /SN 1\.11 – SN 1\.20/);
  await tap(85, 90);
  await tap(width - 116, 28);
  await page.keyboard.type("SN 1.1");
  await verify("search", /Exact match/);
  await tap(78, 156);
  await verify("returned", /Library/);
  await library();
  await verify("reopened", /SN 1.1 The Sutta on Crossing the Flood/);
  await tap(width - 32, 196);
  await verify("related", /Subcommentary/);
  await tap(84, 693);
  await verify(
    "commentary",
    /Metiādīni|Me and the following are nominal words|me iti/,
  );
  await finish();
  if (width === 375) {
    // Mobile web used to remount the reader when the jump added a history entry.
    await page.addInitScript(() => {
      // Start the restored session without the preceding SN browser trail.
      sessionStorage.removeItem("tpr.trail");
      const entry = {
        at: "annya_chant_daily:1:1",
        title: "Daily Chanting",
        layout: "interleaved",
        language: "",
        second: "en",
        related: "",
        fraction: 0.5,
      };
      const session = {
        tabs: [{ index: 0, trail: [entry] }],
        selected: 0,
        closed: [],
        history: [],
        folded: [],
        speed: 1,
        variants: false,
        chant: false,
        hint: false,
      };
      localStorage.setItem(
        "flutter.reader.session.v1",
        JSON.stringify(JSON.stringify(session)),
      );
    });
    await page.goto(base + "/");
    await page.waitForSelector("flt-semantics-placeholder", {
      state: "attached",
    });
    await page.evaluate(() =>
      document.querySelector("flt-semantics-placeholder").click(),
    );
    await verify("chant-opening", /Worship/);
    assert.equal(await page.title(), "Tipiṭaka Pāḷi Reader");
    const opening = await page.locator("body").ariaSnapshot();
    assert.doesNotMatch(opening, /annya_chant_daily/);
    assert.match(opening, /Sections for Daily Chanting/);
    await tap(42, 740);
    await verify("chant-outline", /Expand Tuesday/);
    await tap(145, 483);
    await verify("chant-tuesday", /Protective Meditations/);
    await tap(32, 790);
    await verify("chant-back", /Worship/);
  }
  assert.deepEqual(errors, []);
  await page.close();
  console.log(width, "mobile library OK");
}
async function run() {
  const host = serve(journey.root, {
    accurate: true,
    revalidate: true,
  });
  await new Promise((r) => host.server.listen(0, "127.0.0.1", r));
  const browser = await chromium.launch();
  try {
    const base = "http://127.0.0.1:" + host.server.address().port;
    await Promise.all(
      [320, 375, 430].map((width) => check(browser, base, width)),
    );
  } finally {
    await browser.close();
    host.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
