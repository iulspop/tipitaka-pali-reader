// Browser integration only. Intercept every request before the first page.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const { chromium, webkit } = createRequire(
  new URL("../../narration-admin/package.json", import.meta.url),
)("playwright");
import { verifyReader } from "./reader-release.mjs";
const release = process.argv.includes("--release");
const root = "build/observability-release";
const build = release
  ? await verifyReader(root, { production: true })
  : "a".repeat(16);
const source = release
  ? readFileSync(root + "/index.html", "utf8")
      .split("<script data-country-counts>")[1]
      ?.split("</script>")[0]
  : readFileSync(new URL("../reader.js", import.meta.url), "utf8")
      .replace("__TPR_READER_BUILD__", build)
      .replace("__TPR_DIAGNOSTICS_DEFAULT__", "on")
      .replace("__TPR_ROLLOUT_PERCENT__", "100");
assert(source?.includes(build));
const origin = "https://reader.invalid";
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch(
    engine === chromium
      ? { channel: "chrome" }
      : { executablePath: process.env.WEBKIT_PATH },
  );
  try {
    async function profile() {
      const context = await browser.newContext({ serviceWorkers: "block" });
      context.setDefaultTimeout(5000);
      const associations = [],
        events = [],
        countries = [],
        unexpected = [];
      await context.route("**/*", async (route) => {
        const req = route.request();
        const path = req.url().slice(origin.length);
        if (req.url() === origin + "/")
          return route.fulfill({
            contentType: "text/html",
            body:
              "<!doctype html><head><script data-country-counts>" +
              source +
              "</script></head><body></body>",
          });
        if (
          req.method() !== "POST" ||
          !req.url().startsWith(origin + "/api/telemetry") ||
          req.headers()["cookie"] ||
          req.headers()["referer"]
        )
          unexpected.push("request");
        if (path === "/api/telemetry?association")
          associations.push(req.postDataJSON());
        else if (path === "/api/telemetry?country")
          countries.push(req.postData());
        else if (path === "/api/telemetry") events.push(...req.postDataJSON());
        else unexpected.push("endpoint");
        await route.fulfill({ status: 202 });
      });
      async function visit(ready = true) {
        const page = await context.newPage();
        await page.goto(origin);
        if (ready)
          await page.evaluate(() => window.tprObserve("ready", "success"));
        return page;
      }
      return { visit, associations, events, countries, unexpected };
    }
    const first = await profile(),
      other = await profile();
    const [left, right, isolated] = await Promise.all([
      first.visit(),
      first.visit(),
      other.visit(),
    ]);
    const flush = (page) =>
      page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await Promise.all([left, right, isolated].map(flush));
    const until = async (predicate) => {
      for (let n = 0; n < 100; n++) {
        if (predicate()) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      const counts = [first, other, stalled, revoked].map((profile) => ({
        associations: profile.associations.length,
        countries: profile.countries.length,
        events: profile.events.length,
        unexpected: profile.unexpected.length,
      }));
      throw Error(`${engine.name()} missing browser evidence ${JSON.stringify(counts)}`);
    };
    // A start must reach intake even when Flutter never emits ready.
    // A revocation while waiting must cancel identity creation.
    const stalled = await profile(),
      revoked = await profile();
    const [slow, cancelled] = await Promise.all([
      stalled.visit(false),
      revoked.visit(false),
    ]);
    await until(() => stalled.events.length > 0 && revoked.events.length > 0);
    assert.equal(stalled.events[0].name, "reader.start");
    assert.equal(stalled.events[0].phase, "start");
    assert.equal(stalled.associations.length + revoked.associations.length, 0);
    await cancelled.evaluate(() => window.tprObserve("consent", "0"));
    await until(() => stalled.associations.length === 1);
    await Promise.all(
      [slow, cancelled].map((p) =>
        p.evaluate(() => window.tprObserve("ready", "success")),
      ),
    );
    await flush(slow);
    await flush(cancelled);
    await until(
      () => stalled.countries.length === 1 && revoked.countries.length === 1,
    );
    assert.equal(stalled.associations.length, 1);
    assert.equal(revoked.associations.length, 0);
    assert.deepEqual([...stalled.unexpected, ...revoked.unexpected], []);
    await until(
      () =>
        first.associations.length === 2 &&
        other.associations.length === 1 &&
        first.countries.length === 2 &&
        first.events.length >= 4,
    );
    const [one, two] = first.associations;
    assert.match(one.browser, /^[a-f0-9]{32}$/);
    assert.equal(one.browser, two.browser);
    assert.notEqual(one.session, two.session);
    assert.notEqual(other.associations[0].browser, one.browser);
    assert.deepEqual(
      new Set(first.events.map((r) => r.session_id)),
      new Set([one.session, two.session]),
    );
    assert.ok(!JSON.stringify(first.events).includes(one.browser));
    const setting = (cmd) =>
      right.evaluate((c) => window.tprObserve(c, ""), cmd);
    const epoch = await setting("playbackEpoch");
    assert.equal(await setting("playbackPreference"), "default");
    assert.equal(
      await left.evaluate(() =>
        window.tprObserve("setPlaybackPreference", "0"),
      ),
      "saved",
    );
    await right.waitForFunction(
      (old) => window.tprObserve("playbackEpoch", "") !== old,
      epoch,
    );
    assert.equal(await setting("playbackPreference"), "0");
    assert.equal(await setting("enabled"), "1");
    assert.equal(await setting("country"), "1");
    assert.equal(
      await left.evaluate(() =>
        window.tprObserve("setPlaybackPreference", "1"),
      ),
      "saved",
    );
    assert.equal(await setting("playbackPreference"), "1");
    assert.notEqual(await setting("playbackEpoch"), epoch);
    await right.evaluate(() =>
      window.tprObserve(
        "point",
        "library.navigate",
        '{"library_action":"enter"}',
      ),
    );
    assert.equal(
      await left.evaluate(() => window.tprObserve("consent", "0")),
      "saved",
    );
    await right.waitForFunction(() => window.tprObserve("enabled", "") === "0");
    await flush(right);
    assert.equal(await setting("playbackPreference"), "1");
    assert.equal(
      await right.evaluate(() => localStorage.getItem("tpr.browser.v1")),
      null,
    );
    assert.deepEqual(
      await right.evaluate(() => {
        const write = Storage.prototype.setItem;
        try {
          Storage.prototype.setItem = () => {
            throw Error("quota");
          };
          return [
            window.tprObserve("setCountry", "0"),
            window.tprObserve("country", ""),
            window.tprObserve("setCountry", "1"),
            window.tprObserve("country", ""),
          ];
        } finally {
          Storage.prototype.setItem = write;
        }
      }),
      ["failed", "0", "failed", "0"],
    );
    const off = await first.visit();
    await flush(off);
    await until(() => first.countries.length === 3);
    assert.equal(first.events.length, 4);
    assert.equal(first.associations.length, 2);
    assert.ok(first.countries.every((v) => v === null));
    await off.evaluate(() => {
      window.tprObserve("setCountry", "0");
      window.tprObserve("consent", "1");
    });
    const reset = await first.visit();
    await flush(reset);
    await until(
      () => first.associations.length === 3 && first.events.length >= 6,
    );
    assert.notEqual(first.associations[2].browser, one.browser);
    assert.equal(first.countries.length, 3);
    assert.ok(!first.events.some((e) => e.name === "library.navigate"));
    assert.deepEqual([...first.unexpected, ...other.unexpected], []);
    for (const profile of [first, other, stalled, revoked]) {
      assert(profile.events.every((r) => r.reader_build === build));
    }
    if (process.argv.includes("--fresh-tabs")) {
      // Separate renderers may see the first localStorage write at different
      // times. A single warm profile won't exercise that path.
      for (let n = 0; n < 12; n++) {
        const pair = await profile();
        const tabs = await Promise.all([pair.visit(), pair.visit()]);
        await Promise.all(tabs.map(flush));
        await until(() => pair.associations.length === 2);
        const [a,b] = pair.associations;
        assert.equal(a.browser === b.browser, true, "First tabs split one browser");
        assert.notEqual(a.session, b.session);
        await until(() => pair.events.length >= 4);
        for (const link of pair.associations)
          assert.deepEqual(
            pair.events.filter(row => row.session_id === link.session && row.name === "reader.start")
              .map(row => row.phase).sort(), ["finish", "start"],
          );
        assert.deepEqual(pair.unexpected, []);
        await tabs[0].context().close();
      }
      console.log(build, engine.name(), "12 fresh tab pairs linked");
    }
    console.log(
      build,
      engine.name(),
      "independent profiles, linked tabs, revocation, country isolation and reset passed",
    );
  } finally {
    await browser.close();
  }
}
