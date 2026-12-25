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
  const retry = process.env.TPR_SEARCH_RETRY === "1";
  const desktop = retry && width > 600;
  const resize = desktop && process.env.TPR_RESIZE_SEARCH === "1";
  const page = await browser.newPage({
    ...(desktop ? {} : devices["iPhone 13"]),
    viewport: { width: resize ? 375 : width, height: 812 },
    deviceScaleFactor: 1,
    colorScheme: width === 320 ? "light" : "dark",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.stack || e.message));
  page.on("console", (m) => {
    if (
      /Exception caught|TypeError|overflowed|Null check operator|Another exception was thrown/.test(
        m.text(),
      )
    )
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
    await wait(550);
  };
  const verify = async (tag, pattern) => {
    const body = page.locator("body");
    for (let i = 0; i < 65 && !pattern.test(await body.ariaSnapshot()); i++)
      await wait(150);
    const snapshot = await body.ariaSnapshot();
    await page.screenshot({
      path: "build/search-" + width + "-" + tag + ".png",
    });
    assert(
      pattern.test(snapshot),
      width + " " + tag + " " + snapshot.slice(0, 600),
    );
  };
  const finish = await journey.track(page, base, retry ? "retry" : "search");
  await page.goto(base + "/?read=sn1.1");
  await page.waitForSelector("flt-semantics-placeholder", {
    state: "attached",
  });
  await page.evaluate(() =>
    document.querySelector("flt-semantics-placeholder").click(),
  );
  await verify("reader", /Library/);
  if (retry) await wait(1500);

  if (desktop) {
    if (resize) await page.mouse.click(160, 735);
    else await page.mouse.click(width * 0.4, 78);
  } else await tap(page.viewportSize().width * 0.43, 735);
  await verify("home", /Advanced search/);
  if (retry) {
    const manifest = require("node:fs").readFileSync(
      journey.root + "/content/manifest.json",
    );
    const indexes = new Set(
      Object.values(JSON.parse(manifest).indexes).flatMap((list) =>
        list.map(([, ref]) => ref[0]),
      ),
    );
    let unavailable = true,
      blocked = 0;
    await page.route(base + "/content/**", (route) => {
      if (
        unavailable &&
        indexes.has(new URL(route.request().url()).pathname.split("/").pop())
      ) {
        blocked++;
        return route.abort("internetdisconnected");
      }
      return route.fallback();
    });
    if (desktop) {
      if (!resize) {
        const advanced = await page.getByRole("button", { name: "Advanced search" })
          .boundingBox({ timeout: 3000 });
        await page.mouse.click(advanced.x + advanced.width / 2, advanced.y + advanced.height / 2);
      } else await page.setViewportSize({ width, height: 812 });
      await verify("desktop", /Address or full text/);
      const textbox = page.getByRole("textbox", { name: /Address or full text/ });
      // Allow Flutter to finish replacing the mobile focus scope before
      // clicking the desktop editor. Wait for the real input to take focus.
      if (resize) await wait(550);
      const field = await textbox.boundingBox({ timeout: 3000 });
      await page.mouse.click(
        field.x + field.width / 2,
        field.y + field.height / 2,
      );
    } else await tap(100, 31);
    await wait(450);
    if (desktop) {
      await page.waitForFunction(() => {
        const node = document.activeElement;
        return node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement;
      }, null, { timeout: 3000 });
    }
    await page.keyboard.insertText("illuminating the entire");
    await wait(65);
    await page.keyboard.press("Enter");
    await verify("failed", /Search failed · Retry/);
    assert.ok(blocked);
    const button = page.getByRole("button", { name: "Search failed · Retry" });
    unavailable = false;
    const rect = await button.boundingBox();
    if (desktop) await page.mouse.click(rect.x + 12, rect.y + rect.height / 2);
    else await tap(rect.x + 12, rect.y + rect.height / 2);
    await verify(
      "recovered",
      width > 600 ? /illuminating the entire .{5}/i : /· +English/,
    );
    await button.waitFor({ state: "hidden", timeout: 5000 });
    await wait(700);
    await finish();
    assert.deepEqual(errors, []);
    await page.close();
    return;
  }
  await page.setViewportSize({ width, height: 365 });
  await tap(100, 31);
  await page.keyboard.type("flood");
  await verify("live", /· +English/);
  await page.setViewportSize({ width, height: 812 });
  await page.keyboard.press("Enter");
  await verify("results", /Whole library/);

  const press = async (name, role = "button") => {
    const el = page
      .getByRole(role, { name, exact: typeof name === "string" })
      .first();
    const b = await el.boundingBox({ timeout: 4500 }).catch(async (e) => {
      console.log((await page.locator("body").ariaSnapshot()).slice(0, 800));
      throw e;
    });
    await tap(b.x + b.width / 2, b.y + b.height / 2);
  };
  await press("Filters");
  await verify("advanced", /Advanced search/);
  await press("Passages");
  await press(/Language All/);
  await verify("language", /Pāḷi/);
  await press("Pāḷi");
  await press(/Collection Whole/);
  await verify("scope", /Discourses/);
  await press("Discourses");
  await press("Show results");
  await verify("empty", /Search in English/);
  await press("Search in English");
  await verify("english", /· +English/);
  await press(/· +English/);
  await verify("preview", /Open passage/);
  await press("Open passage");
  await verify("dock", /Next match/);
  await press("Next match");
  await verify("next", /Previous match/);
  await press("flood");
  await verify("restored", /· +English/);
  await press("Clear");
  await tap(95, 30);
  await page.keyboard.type("ogha");
  await verify("ogha", /All results/);
  await press("Filters");
  await press(/Language All/);
  await verify("studyLang", /button "Pāḷi"/);
  await press("Pāḷi");
  await verify("studyChosen", /Language Pāḷi/);
  await press(/Concordance/, "switch");
  await verify("sort", /Sort by/);
  await press("Show results");
  await verify("study", /· +Pāḷi/);
  await press("Passage view");
  await verify("passages", /Concordance/);
  await press("Clear");
  await tap(95, 30);
  await page.keyboard.type("SN 1.1");
  await verify("ref", /Exact match/);
  await page.keyboard.press("Enter");
  await verify("direct", /Library/);
  assert.deepEqual(errors, []);
  await finish();
  await page.close();
  console.log(width, "search OK");
}
async function run() {
  const host = serve(journey.root, {
    accurate: true,
    revalidate: true,
  });
  await new Promise((r) => host.server.listen(0, "127.0.0.1", r));
  try {
    const base = "http://127.0.0.1:" + host.server.address().port;
    const widths = process.env.WIDTH
      ? [Number(process.env.WIDTH)]
      : [320, 375, 430];
    await Promise.all(
      widths.map(async (width) => {
        const browser = await chromium.launch(
          process.env.SINGLE_PROCESS
            ? { args: ["--single-process", "--no-zygote"] }
            : {},
        );
        try {
          await check(browser, base, width);
        } finally {
          await browser.close();
        }
      }),
    );
  } finally {
    host.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
