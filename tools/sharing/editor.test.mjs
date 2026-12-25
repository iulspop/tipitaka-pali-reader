import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { readFileSync } from "node:fs";
import { stagedClips } from "../observability/fixtures/clip-transport.mjs";

const { chromium } = createRequire(import.meta.url)(
  "../narration-admin/node_modules/playwright",
);
const href = "https://palireader.org/read/mn10?from=p281-1#p281-1";
const rows = [
  { id: "p281-1", lang: "pi", text: "290. ‘‘ Mattāsukhaṃ ’’ ti." },
  { id: "p281-1", lang: "en", text: "“A small happiness”" },
  { id: "p281-2", lang: "pi", text: "‘ Evam ’ iti." },
  { id: "p281-2", lang: "en", text: "Thus." },
];
const selection =
  "290. “Mattāsukhaṃ” ti.\n“A small happiness”\n\n‘Evam’iti.\nThus.";

test("private clip comparison and publication failures stay local", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    serviceWorkers: "block",
    viewport: { width: 390, height: 844 },
  });
  page.setDefaultTimeout(5000);
  const build = "1234567812345678";
  const telemetry = readFileSync(
    new URL("../observability/reader.js", import.meta.url),
    "utf8",
  )
    .replace("__TPR_READER_BUILD__", build)
    .replace("__TPR_DIAGNOSTICS_DEFAULT__", "on")
    .replace("__TPR_ROLLOUT_PERCENT__", "100");
  const batches = [];
  const requests = [],
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let status;
  await page.route("**/*", async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    if (path === "/")
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: '<link rel="stylesheet" href="/sharing.css"><script src="/telemetry.js"></script><script defer src="/sharing.js"></script>',
      });
    if (path === "/sharing.js" || path === "/sharing.css")
      return route.fulfill({
        path:
          "tools/sharing/" + (path.endsWith(".js") ? "client.js" : "style.css"),
      });
    if (path === "/telemetry.js")
      return route.fulfill({
        contentType: "text/javascript; charset=utf-8",
        body: telemetry,
      });
    if (path === "/api/telemetry") {
      batches.push(req);
      return route.fulfill({ status: 202 });
    }
    if (path === "/api/v1/share-preview")
      return route.fulfill({
        json: {
          choices: [
            {
              rows,
              title: "Test",
              revision: "fixture",
              request:
                status === 201
                  ? { kind: "clip", reading: ["pi", "en"], spoken: [] }
                  : { kind: "quote", spoken: [] },
              seconds: 8,
              cues: rows.map((_, i) => [i, 2 * i, 2 * i + 2, []]),
            },
          ],
        },
      });
    if (path === "/api/v1/shares") {
      requests.push(req.headers()["idempotency-key"]);
      return route.fulfill({
        status,
        headers: status === 429 ? { "Retry-After": "1" } : {},
        json:
          status === 201
            ? {
                url: "https://palireader.org/c/" + "A".repeat(22),
                quote: "B".repeat(22),
              }
            : { detail: "PRIVATE-ERROR" },
      });
    }
    return route.abort();
  });
  await page.goto("https://tipitakapalireader.org/");
  await page.evaluate(() => {
    window.tprObserve("ready", "success");
    const observe = window.tprObserve;
    window.ends = [];
    navigator.share = async () => {
      throw new DOMException("dismissed", "AbortError");
    };
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text) => (window.copied = text) },
    });
    window.tprObserve = (cmd, name, attrs) => {
      if (cmd === "end") ends.push(JSON.parse(attrs));
      return observe(cmd, name, attrs);
    };
  });
  const create = page.getByText("Create public link", { exact: true });
  const open = async (text) => {
    await page.evaluate(
      ([url, text]) => {
        void window.tprOpenClip(url, text, "selection", text, {
          ids: ["p281-1", "p281-2"],
          languages: ["pi", "en"],
        });
      },
      [href, text],
    );
    await create.waitFor();
  };
  const close = async () => {
    await page.keyboard.press("Escape");
    await page.locator("dialog").waitFor({ state: "detached" });
  };
  for (const text of [selection, rows.map((r) => r.text).join("\n")]) {
    await open(text);
    assert.ok(await create.isEnabled());
    assert.equal(await page.locator(".clip-compare").count(), 0);
    assert.deepEqual(
      await page.locator("article p").allTextContents(),
      rows.map((r) => r.text),
    );
    await close();
  }
  for (const text of [
    selection.slice(5),
    selection.replace("Thus.", "Thus"),
    selection.replace("“A small happiness”", "‘‘ A small happiness ’’"),
  ]) {
    await open(text);
    assert.ok(await create.isDisabled());
    assert.equal(await page.locator(".clip-compare").count(), 1);
    await close();
  }
  assert.equal(requests.length, 0);
  const submit = async (response, message, code) => {
    status = response;
    await create.click();
    await page.getByText(message).waitFor();
    assert.deepEqual(await page.evaluate(() => ends.at(-1)), {
      outcome: "failure",
      error_code: code,
    });
    assert.equal(await page.getByText("PRIVATE-ERROR").count(), 0);
  };
  await open(selection);
  await submit(429, /Too many requests/, "capacity");
  assert.ok(await create.isDisabled());
  await page.getByText("You can retry now.").waitFor();
  await submit(503, /temporarily unavailable/, "unavailable");
  assert.ok(await create.isEnabled());
  await submit(409, /out of date/, "invalid");
  assert.ok(await create.isDisabled());
  assert.ok(requests[0]);
  assert.equal(new Set(requests).size, 1);
  await close();
  for (const code of [403, 410]) {
    await open(selection);
    await submit(code, /unavailable for publication/, "denied");
    assert.ok(await create.isDisabled());
    await close();
  }
  status = 201;
  await open(selection);
  await page.getByText("Use silent clip").click();
  await create.click();
  await page.getByText("Share clip").click();
  assert.equal(await page.evaluate(() => window.copied), undefined);
  await page.getByText("Copy link", { exact: true }).click();
  await page.waitForFunction(() => window.copied);
  // Intercept the real client batches, including its separate association.
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await page.waitForTimeout(600);
  const payload = batches.map((req) => req.postData()).join("");
  assert.doesNotMatch(
    payload,
    /PRIVATE-ERROR|A{22}|B{22}|Mattāsukhaṃ|mn10|p281-1/,
  );
  const counts = await stagedClips(build, batches);
  assert.equal(counts.editors, 9);
  assert.equal(counts.publishAttempts, 6);
  assert.equal(counts.published, 1);
  assert.equal(counts.intents, 2);
  assert.equal(counts.cancelled, 1);
  assert.equal(counts.copied, 1);
  assert.equal(counts.visits, 0);
  assert.deepEqual(errors, []);
});
