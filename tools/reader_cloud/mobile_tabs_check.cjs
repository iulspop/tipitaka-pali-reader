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
    for (let i = 0; i < 70 && !pattern.test(await body.ariaSnapshot()); i++)
      await wait(150);
    const snapshot = await body.ariaSnapshot();
    await page.screenshot({
      path: "build/tabs-" + width + "-" + tag + ".png",
    });
    assert(
      pattern.test(snapshot),
      width + " " + tag + " " + snapshot.slice(0, 600),
    );
  };
  await page.addInitScript(() => {
    const tabs = [6, 11, 17, 27].map((para, i) => ({
      index: 0,
      pinned: i === 1,
      group: i === 2 ? "Study" : "",
      trail: [
        {
          at: "S-i:" + para + ":1",
          title: "SN 1." + (i + 1) + " Title",
          query: "",
          searching: false,
          titlesOnly: false,
          aligned: false,
          exact: false,
          scope: "",
          match: "",
          layout: "interleaved",
          language: "",
          second: "en",
          related: "",
          fraction: 0.5,
        },
      ],
    }));
    localStorage.setItem(
      "flutter.reader.session.v1",
      JSON.stringify(
        JSON.stringify({
          tabs: [tabs[1], tabs[0], tabs[2], tabs[3]],
          selected: 1,
          closed: [],
          history: [],
          folded: [],
          speed: 1,
          variants: false,
          chant: false,
          hint: false,
        }),
      ),
    );
  });
  const finish = await journey.track(page, base, "tabs");
  await page.goto(base + "/");
  await page.waitForSelector("flt-semantics-placeholder", {
    state: "attached",
  });
  await page.evaluate(() =>
    document.querySelector("flt-semantics-placeholder").click(),
  );
  await verify("reader", /Library/);
  const tabs = () => tap(width * 0.58, 790);
  async function press(name, index = 0) {
    const el = page.getByRole("button", { name, exact: true }).nth(index);
    const b = await el.boundingBox({ timeout: 2000 });
    await tap(b.x + b.width / 2, b.y + b.height / 2);
  }
  await tabs();
  await verify("quick", /4 tabs/);

  await press("Close tab", 3);
  await verify("close", /Tab closed/);
  await press("Undo");
  await verify("undo", /4 tabs/);
  await press("Manage");
  await verify("manage", /Find tab/);
  await press("Find tab");
  await page.keyboard.type("sn1.3");
  await verify("find", /Swept Along/);
  await press("Back to tabs");
  await press("Tab options");
  await verify("options", /Duplicate tab/);
  await press("Close tab");
  await press("Recently closed");
  await verify("history", /Restore tab/);
  await press("Restore tab");
  await verify("restore", /Tab restored/);
  await press("Undo");
  await verify("restored-back", /Open 3/);
  await press("Tab options");
  await press("Move to group");
  await verify("group", /New group name|Create group/);
  await press("Study");
  await verify("grouped", /Study 2/);
  await press("Back to tabs");
  await press("New tab");
  await verify("home", /Choose for me/);
  if (process.env.TPR_WORKSPACE_CHECK) {
    for (const label of ["Choose for me", "Open text"]) {
      const el = page.getByText(label, {exact:true}).first();
      await el.scrollIntoViewIfNeeded({timeout:10000});
      const b = await el.boundingBox();
      await tap(b.x + b.width / 2, b.y + b.height / 2);
    }
    await verify("chosen", /Library/);
    await tabs();
    await press("Close tab");
    await press("New tab");
    await verify("second-home", /Choose for me/);
  }
  await tabs();
  await press("Close tab");
  await press("Recently closed");
  await verify("no-blank-history", /Restore tab/);
  assert.equal(
    await page.getByRole("button", { name: "Restore tab" }).count(),
    // The optional journey also closed a real document from Choose for me.
    process.env.TPR_WORKSPACE_CHECK ? 2 : 1,
  );
  await press("Back to tabs");
  for (let i = 0; i < 3; i++) await press("Close tab");
  await verify("last", /Tipiṭaka/);
  await press("Undo");
  await verify("last-undo", /Reading/);
  assert.equal(
    await page.getByRole("button", { name: "Close tab", exact: true }).count(),
    1,
  );
  await press("Close tabs");
  await verify("return", /Library/);
  assert.deepEqual(errors, []);
  await finish();
  await page.close();
  console.log(width, "mobile tabs OK");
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
