// Real compiled reader, isolated Chrome contexts and loopback only.
// A short connection loss exercises the existing bounded, in-memory retry.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { verifyReader } from "./reader-release.mjs";
import { validate } from "../contracts/events.mjs";
const { chromium, devices } = createRequire(
  new URL("../../narration-admin/package.json", import.meta.url),
)("playwright");
process.env.KBPS = "80000";
process.env.LATENCY = "5";
const { serve } = await import("../../reader_cloud/first_load.cjs");
const root = process.env.TPR_JOURNEY_ROOT || "build/observability-release";
const lookup = process.argv.includes("--lookup");
const build = await verifyReader(root, { production: true });
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
});
async function check(input, enabled, cancelShare = false) {
  const touch = input === "touch";
  const ctx = await browser.newContext({
    ...(touch ? devices["iPhone 13"] : {}),
    hasTouch: touch,
    deviceScaleFactor: 1,
    viewport: { width: touch ? 390 : 1440, height: 844 },
    colorScheme: "light",
  });
  const host = serve(root, { accurate: true, revalidate: true });
  const page = await ctx.newPage();
  try {
    await new Promise((resolve) => host.server.listen(0, "127.0.0.1", resolve));
    const origin = "http://127.0.0.1:" + host.server.address().port;
    const errors = [],
      sent = [],
      failed = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const collect = (request, rows) => {
      if (
        request.url() === origin + "/api/telemetry" &&
        request.method() === "POST"
      )
        rows.push(...request.postDataJSON());
    };
    page.on("requestfailed", (r) => collect(r, failed));
    page.on("response", (res) => {
      if (res.ok()) collect(res.request(), sent);
    });
    await page.addInitScript((on) => {
      if (!on) {
        localStorage.setItem("tpr.experience.v1", "no");
        localStorage.setItem("tpr.experience.country.v1", "off");
      }
      window.copies = [];
      window.shareCancelled = 0;
      Object.defineProperty(navigator, "canShare", { value: () => true });
      Object.defineProperty(navigator, "share", {
        value: async ({ text }) => {
          if (
            !text.includes("Thus have I heard") ||
            !text.includes("via=share")
          )
            throw Error("Incomplete citation");
          window.shareCancelled++;
          throw new DOMException("Cancelled in test", "AbortError");
        },
      });
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: async (s) => window.copies.push(s) },
      });
      let observe;
      Object.defineProperty(window, "tprObserve", {
        configurable: true,
        get: () => observe,
        set(fn) {
          observe = function (...args) {
            if (args[0] === "ready") window.readyResult = args[1];
            return fn.apply(this, args);
          };
        },
      });
    }, enabled);
    let shardRequests = 0;
    if (lookup) {
      const { forms } = JSON.parse(
        readFileSync(root + "/content/manifest.json", "utf8"),
      );
      const [, [key]] = forms.findLast(([word]) => word <= "evaṃ");
      await page.route("**/content/" + key, (route) =>
        ++shardRequests === 1
          ? route.fulfill({ status: 503, body: "" })
          : route.continue(),
      );
    }
    await page.goto(origin + "/?read=sn1.1");
    await page.waitForFunction(() => window.readyResult === "success");
    await page.waitForTimeout(1000);
    if (lookup) {
      await page.touchscreen.tap(120, 22);
      await page.touchscreen.tap(70, 277);
      await page.waitForTimeout(500);
      await page.evaluate(() =>
        document.querySelector("flt-semantics-placeholder")?.click(),
      );
      const retry = page.getByRole("button", {
        name: /Dictionary unavailable/,
      });
      await retry.tap({ timeout: 3500 });
      await retry.waitFor({ state: "hidden", timeout: 3500 });
      await page.waitForTimeout(800);
      assert.equal(shardRequests, 2);
      await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
      await page.waitForTimeout(600);
      assert.deepEqual(errors, []);
      assert.deepEqual(failed, []);
      const outcomes = sent.filter((r) => r.name === "dictionary.lookup");
      if (enabled) {
        assert.deepEqual(
          outcomes.map((r) => r.outcome),
          ["failure", "success"],
        );
        for (const row of outcomes) {
          assert.equal(row.reader_build, build);
          assert.equal(row.local_readiness, "cold");
          assert.ok(validate(row, "reader"));
        }
        assert.equal(outcomes[0].result_bucket, undefined);
        assert.ok(["one", "few", "many"].includes(outcomes[1].result_bucket));
        assert.ok(["exact", "inflected"].includes(outcomes[1].lookup_strategy));
        assert.notEqual(outcomes[0].event_id, outcomes[1].event_id);
        assert.doesNotMatch(JSON.stringify(sent), /evaṃ|Thus have I heard/i);
      } else {
        assert.equal(sent.length, 0);
        assert.ok(
          !host.server.opens &&
            !host.server.associations &&
            !host.server.batches,
        );
      }
      console.log({
        build,
        enabled,
        shardRequests,
        delivered: outcomes.length,
      });
      return;
    }
    if (touch) {
      await page.touchscreen.tap(120, 22);
      const cdp = await ctx.newCDPSession(page);
      const dispatch = (type, x, y) =>
        cdp.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: x ? [{ x, y }] : [],
        });
      await dispatch("touchStart", 62, 278);
      await page.waitForTimeout(720);
      for (let i = 1; i <= 12; i++)
        await dispatch("touchMove", 62 + i * 10, 278 + i * 14);
      await dispatch("touchEnd");
      await page
        .getByRole("button", { name: "Copy", exact: true })
        .waitFor({ timeout: 5000 });
    } else {
      await page.mouse.move(520, 392);
      await page.mouse.down();
      await page.mouse.move(840, 610, { steps: 14 });
      await page.mouse.up();
      await page.waitForTimeout(300);
    }
    if (cancelShare) {
      const press = async (name) => {
        const button = page.getByRole("button", { name, exact: true }).last();
        await button.tap({ timeout: 3500 });
        await page.waitForTimeout(500);
      };
      await press("Save or share");
      await page.evaluate(() =>
        document.querySelector("flt-semantics-placeholder")?.click(),
      );
      await press("Share passage");
      await press("Share");
      assert.equal(await page.evaluate(() => window.shareCancelled), 1);
    } else {
      await ctx.setOffline(true);
      if (touch)
        await page
          .getByRole("button", { name: "Copy", exact: true })
          .tap({ timeout: 3000 });
      else
        await page.keyboard.press(
          process.platform === "darwin" ? "Meta+c" : "Control+c",
        );
      await page.waitForFunction(() => window.copies.length === 1, null, {
        timeout: 3000,
      });
      assert(
        await page.evaluate(() =>
          window.copies[0].includes("ārāme.\nThus have I heard"),
        ),
      );
    }
    const copies = (rows) =>
      rows.filter(
        (r) =>
          r.name === "selection.action" &&
          r.action === (cancelShare ? "share" : "copy"),
      );
    for (
      let i = 0;
      enabled && !cancelShare && i < 50 && !copies(failed).length;
      i++
    )
      await page.waitForTimeout(20);
    await ctx.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await page.waitForTimeout(2600);
    assert.deepEqual(errors, []);
    if (enabled) {
      const attempts = copies(failed);
      if (!cancelShare)
        assert.ok(attempts.length, "Expected a failed offline request");
      const result = copies(sent);
      assert.deepEqual(
        result.map((r) => r.phase),
        ["start", "finish"],
      );
      assert.equal(result[1].outcome, cancelShare ? "cancel" : "success");
      assert.equal(result[0].interaction_id, result[1].interaction_id);
      for (const r of result) {
        assert.equal(r.reader_build, build);
        assert.equal(r.input_kind, input);
        assert.equal(r.language_mode, "interleaved");
        assert.equal(r.selection_kind, "range");
        assert.ok(validate(r, "reader"));
      }
      for (const r of attempts)
        assert.ok(result.some((e) => e.event_id === r.event_id));
      assert.doesNotMatch(
        JSON.stringify(sent),
        /ārāme|Thus have I heard|Oghataraṇa/i,
      );
    } else {
      assert.equal(sent.length + failed.length, 0);
      assert.equal(
        (host.server.opens || 0) +
          (host.server.associations || 0) +
          (host.server.batches || 0),
        0,
      );
    }
    console.log(
      JSON.stringify({
        build,
        input,
        enabled,
        action: cancelShare ? "share" : "copy",
        retried: copies(failed).length,
        delivered: copies(sent).length,
      }),
    );
  } catch (e) {
    console.error((await page.locator("body").ariaSnapshot()).slice(-600));
    throw e;
  } finally {
    await ctx.close();
    host.close();
  }
}
try {
  if (lookup) {
    for (const enabled of [true, false]) await check("touch", enabled);
  } else {
    for (const enabled of [true, false]) await check("touch", enabled, true);
    for (const input of ["keyboard", "touch"])
      for (const enabled of [true, false]) await check(input, enabled);
  }
} finally {
  await browser.close();
}
