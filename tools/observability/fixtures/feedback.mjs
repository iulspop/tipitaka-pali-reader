// Exercise the real conversation and Worker against disposable local storage.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import worker from "../../feedback/worker.mjs";
const { chromium, webkit } = createRequire(
  new URL("../../narration-admin/package.json", import.meta.url),
)("playwright");
const { Miniflare } = createRequire(
  new URL("../../audio/package.json", import.meta.url),
)("miniflare");
const source = readFileSync(new URL("../reader.js", import.meta.url), "utf8")
  .replace("__TPR_READER_BUILD__", "a".repeat(16))
  .replace("__TPR_DIAGNOSTICS_DEFAULT__", "on")
  .replace("__TPR_ROLLOUT_PERCENT__", "100");
const origin = "https://reader.invalid";
const mf = new Miniflare({
  modules: true,
  script: "export default {fetch(){return new Response()}}",
  r2Buckets: ["REPORTS"],
  compatibilityDate: "2026-07-30",
});
try {
  const REPORTS = await mf.getR2Bucket("REPORTS");
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch(
      engine === chromium
        ? { channel: "chrome" }
        : { executablePath: process.env.WEBKIT_PATH },
    );
    try {
      for (const mode of [
        "retry",
        "edit",
        "revoke",
        "broken",
        "partial",
        "offline",
      ]) {
        const page = await browser.newPage({ serviceWorkers: "block" });
        page.setDefaultTimeout(5000);
        const events = [],
          service = [],
          sends = [],
          errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        await page.route("**/*", async (route) => {
          const req = route.request();
          if (req.url() === origin + "/")
            return route.fulfill({
              contentType: "text/html",
              body:
                "<!doctype html><head data-preview><script>" +
                source +
                "</script></head><body></body>",
            });
          if (req.url().startsWith(origin + "/api/telemetry")) {
            if (req.url() === origin + "/api/telemetry")
              events.push(...req.postDataJSON());
            return route.fulfill({ status: mode === "offline" ? 503 : 202 });
          }
          if (req.url() !== origin + "/api/feedback") {
            if (req.resourceType() === "font") return route.abort();
            if (req.url().startsWith("blob:" + origin + "/"))
              return route.continue();
            errors.push(req.url().slice(0, 80));
            return route.abort();
          }
          const input = req.postDataJSON(),
            pending = [];
          const response = await worker.fetch(
            new Request(req.url(), {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Origin: req.headers().origin,
              },
              body: req.postData(),
            }),
            {
              REPORTS,
              LIMIT: { limit: async () => ({ success: true }) },
              COLLECT: "1",
              TELEMETRY: {
                async fetch(url, init) {
                  if (mode === "offline") throw Error("offline");
                  service.push(...JSON.parse(init.body));
                  return new Response(null, { status: 202 });
                },
              },
            },
            { waitUntil: (p) => pending.push(p) },
          );
          await Promise.all(pending);
          const data = await response.json();
          if (!response.ok) errors.push(response.status);
          if (input.action === "send") {
            sends.push({ input, data });
            if (
              sends.length === 1 &&
              ["retry", "edit", "revoke"].includes(mode)
            )
              return route.fulfill({ status: 503 });
          }
          return route.fulfill({ status: response.status, json: data });
        });
        await page.goto(origin);
        await page.addStyleTag({ path: "web/conversation.css" });
        await page.addScriptTag({ path: "web/conversation.js" });
        await page.evaluate((mode) => {
          if (mode === "broken")
            window.tprObserve = () => {
              throw Error("broken bridge");
            };
          if (mode === "partial") {
            const original = window.tprObserve;
            window.tprObserve = (command, ...args) => {
              if (["header", "end"].includes(command))
                throw Error("bridge unavailable");
              return original(command, ...args);
            };
          }
          window.tprMessages.open(
            JSON.stringify({
              theme: "night",
              title: "MN 10",
              passage: "private passage",
              details: "private details",
            }),
          );
        }, mode);
        const click = (name) =>
          page.getByRole("button", { name }).first().click();
        const field = page.locator("dialog textarea");
        if (mode === "retry") {
          await click("Add context");
          const picker = page.waitForEvent("filechooser");
          await click("Choose an image");
          await (
            await picker
          ).setFiles({
            name: "test.png",
            mimeType: "image/png",
            buffer: await page.screenshot(),
          });
          await page.locator("dialog img").first().waitFor();
        }
        await field.fill("private message");
        await click("Send message");
        if (["retry", "edit", "revoke"].includes(mode)) {
          await page.getByRole("button", { name: "Retry" }).waitFor();
          if (mode === "edit") {
            await click("Edit");
            await field.fill("private revision");
            await click("Send message");
          } else {
            if (mode === "revoke")
              await page.evaluate(() => window.tprObserve("consent", "0"));
            await click("Retry");
          }
        }
        await page.waitForFunction(
          () => document.querySelector("dialog textarea").value === "",
        );
        await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
        if (["retry", "edit"].includes(mode)) {
          for (
            let n = 0;
            n < 100 &&
            events.filter(
              (e) => e.name === "feedback.send" && e.phase === "finish",
            ).length < (mode === "edit" ? 2 : 1);
            n++
          )
            await page.waitForTimeout(30);
          const rows = events.filter((e) => e.name === "feedback.send");
          const starts = rows.filter((e) => e.phase === "start");
          const ends = rows.filter((e) => e.phase === "finish");
          assert.equal(starts.length, mode === "retry" ? 1 : 2);
          assert.deepEqual(
            ends.map((e) => [e.outcome, e.retry_count]),
            mode === "retry"
              ? [["success", 1]]
              : [
                  ["unknown", 0],
                  ["success", 0],
                ],
          );
          assert.equal(service.length, 2);
          for (const [i, row] of service.entries()) {
            const start = starts[mode === "retry" ? 0 : i];
            assert.equal(row.name, "feedback.delivery");
            assert.equal(row.outcome, "success");
            assert.equal(row.linked_trace_id, start.trace_id);
            assert.equal(row.linked_span_id, start.span_id);
            assert.equal(
              ends.filter((e) => e.trace_id === start.trace_id).length,
              1,
            );
          }
          if (mode === "retry") {
            const { key, id, media } = sends[0].input;
            const read = await page.evaluate(
              async ({ key, id }) =>
                (
                  await fetch("/api/feedback", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ action: "media", key, id }),
                  })
                ).json(),
              { key, id },
            );
            assert.ok(read.data === media.data);
            assert.equal(starts[0].media_kind, "image");
            assert.equal(sends[1].data.messages[0].media, "image/png");
            assert.equal(sends[0].input.id, sends[1].input.id);
          }
        }
        if (mode === "revoke") {
          assert.ok(sends[0].input.traceParent);
          assert.equal(sends[1].input.traceParent, undefined);
          assert.equal(service[1].linked_trace_id, undefined);
        }
        if (mode === "broken" || mode === "partial")
          assert.equal(sends[0].input.traceParent, undefined);
        assert.equal(
          sends.at(-1).data.messages.length,
          mode === "edit" ? 2 : 1,
        );
        const metrics = JSON.stringify([events, service]);
        for (const value of [
          "private ",
          sends[0].input.key,
          sends[0].input.id,
          "iVBORw0KGgo",
        ])
          assert.ok(!metrics.includes(value));
        assert.deepEqual(errors, []);
        await page.close();
        console.log(engine.name(), mode, "passed");
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await mf.dispose();
}
