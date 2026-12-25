// Two real tabs in an isolated browser context. All requests are intercepted.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { chromium, webkit } = createRequire(
  new URL("../../narration-admin/package.json", import.meta.url),
)("playwright");
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch(
    engine === chromium
      ? { channel: "chrome" }
      : { executablePath: process.env.WEBKIT_PATH },
  );
  try {
    const context = await browser.newContext({
      viewport: { width: 375, height: 670 },
      serviceWorkers: "block",
    });
    context.setDefaultTimeout(5000);
    const opens = [],
      messages = [],
      events = [],
      errors = [];
    await context.route("**/*", async (route) => {
      const req = route.request();
      if (req.resourceType() === "document")
        return route.fulfill({
          contentType: "text/html",
          body: "<html><head data-preview></head><body></body></html>",
        });
      if (req.url().endsWith("/api/telemetry?country")) {
        opens.push(req);
        return route.fulfill({ status: 202, body: "" });
      }
      if (req.url().endsWith("/api/telemetry")) {
        events.push(...req.postDataJSON());
        return route.fulfill({ status: 202, body: "" });
      }
      if (req.method() === "POST") {
        const body = req.postDataJSON();
        if (body.action === "send") messages.push(body);
        return route.fulfill({
          json: {
            messages: messages.map((m) => ({
              id: m.id,
              text: m.text,
              from: "reader",
              at: new Date().toISOString(),
            })),
          },
        });
      }
      return route.abort();
    });
    const other = await context.newPage();
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    await other.goto("https://reader.invalid/");
    await page.goto("https://reader.invalid/");
    await page.evaluate(
      (source) => {
        const script = document.createElement("script");
        script.setAttribute("data-country-counts", "");
        script.textContent = source;
        document.head.appendChild(script);
        window.tprObserve("ready", "success");
        window.tprObserve("ready", "success");
      },
      readFileSync("tools/observability/reader.js", "utf8"),
    );
    await page.addScriptTag({ path: "web/conversation.js" });
    await page.evaluate(() => {
      window.tprMessages.open('{"theme":"paper"}');
    });
    const button = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    await button("Add context");
    const opt = page.getByLabel("Share reader diagnostics");
    const country = page.getByLabel("Count reader opens by country");
    assert.equal(await opt.count(), 0);
    assert.equal(await country.count(), 0);
    await page.evaluate(() => {
      window.tprObserve("setCountry", "0");
      window.tprObserve("consent", "1");
    });
    assert.equal(
      await page.evaluate(() => window.tprObserve("country", "")),
      "0",
    );
    await button("Close options");
    await page.evaluate(() => {
      window.tprObserve(
        "point",
        "library.navigate",
        '{"library_action":"expand"}',
      );
    });
    await button("Add context");
    const include = page.getByLabel("Include recent activity");
    assert.equal(await include.isChecked(), false);
    await include.check();
    await other.evaluate(() => localStorage.setItem("tpr.experience.v1", "no"));
    await include.waitFor({ state: "detached" });
    assert.equal(
      await page.evaluate(() => window.tprObserve("history", "")),
      "",
    );
    await button("Close options");
    await page.locator("dialog textarea").fill("Synthetic feedback");
    await button("Send message");
    await page.getByText("Synthetic feedback", { exact: true }).waitFor();
    assert.equal(messages.length, 1);
    for (const key of ["activity", "privateActivity", "traceParent"])
      assert.ok(!(key in messages[0]), key);
    assert.equal(events.length, 0);
    assert.equal(opens.length, 1);
    assert.equal(opens[0].postData(), null);
    assert.equal(opens[0].headers().referer, undefined);
    assert.equal((await opens[0].allHeaders()).cookie, undefined);
    assert.deepEqual(errors, []);
    console.log(
      engine.name(),
      "revoked reviewed attachment before send, one bodyless country count, no diagnostics",
    );
  } finally {
    await browser.close();
  }
}
