// Run against the packaged release. No external connections or real reporting.
const assert = require("node:assert/strict");
const pw = require("../narration-admin/node_modules/playwright");
process.env.KBPS ||= "60000";
process.env.LATENCY ||= "25";
const { serve } = require("./first_load.cjs");
const root = "build/observability-release";
const indexPath = require("node:fs")
  .readFileSync(root + "/index.html", "utf8")
  .match(/\/content\/[a-f0-9]{64}\.json/)[0];
const engine = process.argv[2] || "chromium";
const phone = engine === "webkit";
async function test(browser, mode) {
  let titles = 0,
    boot = 0;
  const host = serve(root, {
    accurate: true,
    route(url, req, res) {
      if (url.pathname === "/") res.setHeader("Server-Timing", "home;desc=5");
      if (url.pathname.includes("flutter_bootstrap.js")) {
        boot++;
        if (mode === "failure") return res.writeHead(503).end();
      }
      if (url.pathname === indexPath) {
        titles++;
        if (mode === "corrupt") return res.writeHead(200).end("[]");
      }
    },
  });
  const page = await browser.newPage({
    viewport: phone
      ? { width: 390, height: 844 }
      : { width: 1440, height: 900 },
    isMobile: phone,
    hasTouch: phone,
    colorScheme: phone ? "dark" : "light",
    javaScriptEnabled: mode !== "nojs",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(12000);
  await page.addInitScript((mode) => {
    localStorage.setItem("tpr.experience.v1", "no");
    localStorage.setItem("tpr.experience.country.v1", "off");
    sessionStorage.setItem("tpr.home.bucket", mode === "control" ? "5" : "0");
    if (mode === "existing")
      localStorage.setItem("flutter.reader.session.v1", "null");
    if (mode === "blocked")
      Object.defineProperty(window, "sessionStorage", {
        get() {
          throw Error("disabled");
        },
      });
    if (mode === "reduced")
      Object.defineProperty(navigator, "connection", {
        value: { saveData: true },
      });
    window.submissions = 0;
    window.framesSeen = 0;
    addEventListener("flutter-first-frame", () => framesSeen++);
    document.addEventListener("tpr-home-submit", () => submissions++, true);
  }, mode);
  try {
    await new Promise((resolve) => host.server.listen(0, "127.0.0.1", resolve));
    const origin = "http://127.0.0.1:" + host.server.address().port;
    await page.goto(origin + (mode === "link" ? "/?page=feedback" : "/"));
    const home = page.locator("#instant-home");
    const input = home.locator("input");
    if (mode === "nojs") {
      await page.locator("noscript a[href='/library']").waitFor();
      assert.equal(boot + titles, 0);
    } else if (
      ["existing", "blocked", "reduced", "link", "control"].includes(mode)
    ) {
      assert.equal(await home.count(), 0);
      assert.equal(titles, 0);
      assert.equal(
        await page.locator('script[src*="flutter_bootstrap.js"]').count(),
        1,
      );
      return;
    } else if (mode === "idle") {
      await home.waitFor();
      await home.waitFor({ state: "detached" });
      assert.equal(await page.locator("flutter-view:not([inert])").count(), 1);
      assert.equal(
        await page.locator('script[src*="flutter_bootstrap.js"]').count(),
        1,
      );
      assert.equal(await page.evaluate(() => framesSeen),1);
      await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
      host.server.offline = true;
      await page.reload({waitUntil:"commit"});
      await page.waitForFunction(() => window.framesSeen > 0);
      assert.equal(await home.count(),0);
      assert.equal(titles,1);
    } else {
      await input.fill("mn 10");
      const action = home.locator("button[type=submit]");
      if (mode === "corrupt") {
        await home.getByText("Use full search", { exact: false }).waitFor();
        assert.equal(await home.locator("[role=option]").count(), 0);
      } else {
        const first = home.locator("[role=option]").first();
        await first.waitFor();
        for (const [query, key] of [
          ["DHP 179–196", "dhp179-196"],
          ["dhp179-196", "dhp179-196"],
          ...(process.env.TPR_BUILD_UNITS==="on"?[["Dhp 183","dhp179-196?from=p598-1#p598-1"]]:[]),
          ["Daily Chanting", "chanting/daily"],
          ["sn 43", "sn43.1"],
          ["sn 43:1", "sn43.1"],
          ["SN43.2", "sn43.2"],
          ["mn10", "mn10"],
          ["MN 10", "mn10"],
        ]) {
          await input.fill(query);
          assert.equal(await first.getAttribute("href"), "/read/" + key);
        }
        await input.fill("mahasatipatthana");
        assert.match(await first.textContent(), /Mahāsatipaṭṭhāna/i);
        await input.press("ArrowDown");
        assert.equal(await first.getAttribute("aria-selected"), "true");
        await input.press("Escape");
        assert.equal(await input.inputValue(), "");
        await page.screenshot({
          path: "build/load-lab/home-" + engine + ".png",
        });
      }
      await input.fill("mindfulness");
      await input.evaluate((el) => el.setSelectionRange(2, 6));
      await action.click();
      if (mode === "failure") {
        await home.locator(".notice").waitFor();
        assert.equal(await input.inputValue(), "mindfulness");
        return;
      }
      await action.click();
      await input.dispatchEvent("compositionstart");
      await page.waitForFunction(() => document.querySelector("flutter-view"));
      await page.waitForTimeout(700);
      assert.equal(await input.inputValue(), "mindfulness");
      assert.equal(await page.evaluate(() => submissions), 0);
      await input.dispatchEvent("compositionend");
      await action.click();
      await home.waitFor({ state: "detached" });
      await page.waitForURL(/\/search\?.*mindfulness/);
      assert.equal(await page.evaluate(() => submissions), 1);
      assert.equal(
        await page.locator('script[src*="flutter_bootstrap.js"]').count(),
        1,
      );
      assert.equal(titles, 1);
      await page.waitForTimeout(300);
      await page.screenshot({
        path: "build/load-lab/search-" + engine + ".png",
      });
    }
    assert.deepEqual(errors, []);
    assert.ok(!host.server.batches && !host.server.opens);
  } catch (error) {
    console.error(mode, { titles, boot, errors }, page.url());
    await page.screenshot({ path: "build/load-lab/failed-" + engine + ".png" });
    throw error;
  } finally {
    console.log(mode, titles, boot);
    await page.close();
    host.close();
  }
}
(async () => {
  const browser = await pw[engine].launch({
    proxy: { server: "http://127.0.0.1:9", bypass: "127.0.0.1" },
  });
  try {
    for (const mode of [
      "search",
      "corrupt",
      "idle",
      "failure",
      "nojs",
      "existing",
      "blocked",
      "reduced",
      "link",
      "control",
    ])
      await test(browser, mode);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
