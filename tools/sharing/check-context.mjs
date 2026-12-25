// Read-only check for an existing clip whose source edition is still current.
import assert from "node:assert/strict";
import { stagedClips } from "../observability/fixtures/clip-transport.mjs";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(
  "../narration-admin/node_modules/playwright",
);
const id = process.argv[2];
assert.match(id ?? "", /^[a-zA-Z0-9_-]{22}$/, "Supply a published clip ID");
const origin = "https://tipitakapalireader.org";
const short = "https://palireader.org";
const browser = await chromium.launch({
  args: ["--autoplay-policy=user-gesture-required"],
});
try {
  for (const mobile of [false, true]) {
    const page = await browser.newPage({
      viewport: mobile
        ? { width: 390, height: 844 }
        : { width: 1512, height: 900 },
      hasTouch: mobile,
      isMobile: mobile,
      serviceWorkers: "block",
    });
    const batches = [];
    await page.addInitScript(() => {
      localStorage.setItem("tpr.experience.v1", "yes");
      localStorage.setItem("tpr.experience.country.v1", "off");
    });
    await page.route("**/*", (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin === origin && url.pathname === "/api/telemetry") {
        batches.push(req);
        return route.fulfill({ status: 202, body: "" });
      }
      return ["GET", "HEAD"].includes(req.method()) &&
        [origin, short].includes(url.origin) &&
        !url.pathname.startsWith("/api/")
        ? route.continue()
        : route.abort();
    });
    const clip = await page.goto(short + "/c/" + id);
    assert.equal(clip.status(), 200);
    const rows = await page
      .locator("article p[data-passage]")
      .evaluateAll((ps) =>
        ps.map((p) => [p.dataset.passage, p.lang, p.textContent]),
      );
    assert.ok(rows.length);
    const link = page.locator("#context");
    const target = new URL(await link.getAttribute("href"));
    assert.equal(target.origin, origin);
    assert.equal(target.hash, "#" + rows[0][0]);
    const selection = target.searchParams.get("sel");
    assert.deepEqual(
      selection.split(",").map((s) => s.split(":").slice(0, 2)),
      rows.map(([id, lang]) => [id, lang]),
    );
    const response = page.waitForResponse(
      (r) =>
        r.request().isNavigationRequest() &&
        new URL(r.url()).pathname === target.pathname,
    );
    await link.focus();
    if (mobile) await link.tap();
    else await page.keyboard.press("Enter");
    const reader = await response;
    assert.equal(reader.status(), 200);
    const html = await reader.text();
    await page.waitForFunction(
      () => performance.getEntriesByName("reader-target-visible").length,
      null,
      { timeout: 85000 },
    );
    const result = await page.evaluate((source) => {
      const doc = new DOMParser().parseFromString(source, "text/html");
      const state = JSON.parse(sessionStorage.getItem("tpr.trail"));
      const tab = state.tabs[state.selected];
      return {
        at: tab.trail[tab.index].at,
        status: JSON.parse(doc.querySelector("article[data-view]").dataset.view)
          .status,
        marked: [...doc.querySelectorAll("article mark")].map(
          (m) => m.textContent,
        ),
      };
    }, html);
    assert.equal(result.status, "exact");
    assert.deepEqual(
      result.marked,
      rows.map((r) => r[2]),
    );
    const opened = new URL(page.url());
    assert.equal(opened.hash, target.hash);
    assert.equal(opened.searchParams.get("sel"), selection);
    assert.ok(!opened.searchParams.has("via"));
    assert.ok(result.at.endsWith(":" + rows[0][0].slice(1).replace("-", ":")));
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await page.waitForTimeout(700);
    const events = batches
      .filter((r) => !new URL(r.url()).search)
      .flatMap((r) => r.postDataJSON());
    for (const name of ["clip.landing", "clip.continue", "clip.context"]) {
      assert.equal(events.filter((e) => e.name === name).length, 1, name);
    }
    assert.ok(!events.some((e) => e.name === "share.landing"));
    const build = events.find((e) => e.name === "clip.context").reader_build;
    const counts = await stagedClips(build, batches);
    assert.deepEqual(
      [counts.visits, counts.continued, counts.context],
      [1, 1, 1],
    );
    console.log(
      mobile ? "Mobile" : "Desktop",
      rows.length,
      "matching highlights, Flutter position and one context arrival",
    );
    await page.close();
  }
} finally {
  await browser.close();
}
