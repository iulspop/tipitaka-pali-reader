// Exercise the packaged preview and real Flutter initialization on loopback.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { createRequire } from "node:module";
import { verifyReader } from "./reader-release.mjs";
const { chromium } = createRequire(
  new URL("../../narration-admin/package.json", import.meta.url),
)("playwright");
process.env.KBPS = "80000";
const { serve } = await import("../../reader_cloud/first_load.cjs");
const root = process.argv[2] || "build/observability-release";
const build = await verifyReader(root, { production: true });
const path = "/read/sn1.1";
const host = serve(root, {
  html: new Map([[path, gzipSync(readFileSync(root + path + ".html"))]]),
});
const browser = await chromium.launch({ channel: "chrome" });
await new Promise((resolve) => host.server.listen(0, "127.0.0.1", resolve));
const origin = "http://127.0.0.1:" + host.server.address().port;

async function visit(enabled, failure) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    serviceWorkers: "block",
  });
  const rows = [],
    posts = [];
  const gate = Promise.withResolvers();
  try {
    if (!enabled)
      await page.addInitScript(() => {
        localStorage.setItem("tpr.experience.v1", "no");
        localStorage.setItem("tpr.experience.country.v1", "off");
      });
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (req.method() === "POST") {
        posts.push(url.pathname);
        if (url.pathname === "/api/telemetry" && !url.search)
          rows.push(...req.postDataJSON());
        return route.fulfill({ status: 202 });
      }
      if (url.pathname === "/main.dart.js") await gate.promise;
      if (failure && url.pathname === "/conversation.js") return route.abort();
      return route.continue();
    });
    await page.goto(origin + path);
    await page.waitForFunction(
      () => performance.getEntriesByName("preview-painted").length,
    );
    await page.evaluate(() => {
      const observe = window.tprObserve;
      window.tprObserve = (command, ...args) => {
        if (command === "ready") window.handoffResult = args[0];
        return observe(command, ...args);
      };
    });
    const open = page.locator("#open");
    await open.tap();
    await page.waitForFunction(() =>
      document.querySelector("#open").textContent.includes("Loading"),
    );
    if (!failure) {
      await page.locator("#preview").evaluate((panel) => {
        panel.scrollTop = 300;
      });
    }
    gate.resolve();
    if (failure) {
      await page.getByText("Reload reader", { exact: true }).waitFor();
    } else {
      await page.getByText("Open reader here", { exact: true }).waitFor();
      await open.press("Enter");
      await page.waitForSelector("#preview", { state: "detached" });
    }
    await page.waitForFunction(() => window.handoffResult);
    assert.equal(
      await page.evaluate(() => window.handoffResult),
      failure ? "failure" : "success",
    );
    const expected = failure ? ["failure"] : ["cancel", "success"];
    const starts = () => rows.filter((r) => r.name === "reader.start");
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    for (let i = 0; i < 100; i++) {
      await page.waitForTimeout(100);
      if (!enabled || starts().length >= expected.length * 2) break;
    }
    if (enabled) {
      assert.equal(rows.filter((r) => r.name === "preview.paint").length, 1);
      assert.equal(starts().length, expected.length * 2);
      const attempts = starts().filter((r) => r.phase === "start");
      assert.equal(
        new Set(attempts.map((r) => r.interaction_id)).size,
        expected.length,
      );
      assert.deepEqual(
        attempts.map(
          (a) =>
            starts().find(
              (r) =>
                r.interaction_id === a.interaction_id && r.phase === "finish",
            )?.outcome,
        ),
        expected,
      );
      assert(rows.every((r) => r.reader_build === build));
    } else assert.deepEqual(posts, []);
    console.log({ build, enabled, expected, events: rows.length });
  } finally {
    gate.resolve();
    await page.close();
  }
}
try {
  for (const enabled of [true, false]) {
    await visit(enabled, true);
    await visit(enabled, false);
  }
} finally {
  await browser.close();
  host.close();
}
