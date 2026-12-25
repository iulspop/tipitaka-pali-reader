// Same production artifact, alternating browser defaults and saved opt-outs.
// All traffic goes to the loopback fixture. No production telemetry or speech.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require("../../narration-admin/node_modules/playwright");
const { serve } = require("../../reader_cloud/first_load.cjs");
const root = process.env.TPR_JOURNEY_ROOT || "build/observability-release";
const build = fs
  .readFileSync(root + "/index.html", "utf8")
  .match(/const build = "([a-f0-9]{16})"/)?.[1];
const count = Number(process.env.RUNS || 20);
const profile = process.argv[2];
const touch = profile === "touch";
const experiment = process.argv.includes("--isolate-upload");
assert(
  ["desktop", "touch"].includes(profile) &&
    build &&
    Number.isInteger(count) &&
    count > 0,
);
const viewport = touch
  ? { width: 390, height: 844 }
  : { width: 1440, height: 900 };
async function visit(browser, run, enabled) {
  const host = serve(root, { accurate: true });
  let context;
  try {
    await new Promise((resolve) => host.server.listen(0, "127.0.0.1", resolve));
    const origin = "http://127.0.0.1:" + host.server.address().port;
    // Seed preferences once, outside navigation. A preload script writing
    // localStorage on every visit would warm storage only for opted-out users.
    context = await browser.newContext({
      storageState: {
        cookies: [],
        origins: [
          {
            origin,
            localStorage: enabled
              ? []
              : [
                  { name: "tpr.experience.v1", value: "no" },
                  { name: "tpr.experience.country.v1", value: "off" },
                ],
          },
        ],
      },
      viewport,
      hasTouch: touch,
      colorScheme: "light",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(
      ({ diagnostic, isolate }) => {
        if (isolate) {
          // Both arms run identical reader code with reporting enabled. Delay
          // only the first diagnostic POST, preserving its body and signal.
          const defer = sessionStorage.getItem("delayUpload") === "yes";
          const send = window.fetch.bind(window);
          let intercepted = false;
          window.fetch = (url, options) => {
            if (
              url === "/api/telemetry" &&
              options?.method === "POST" &&
              !intercepted &&
              !window.readerReady
            ) {
              intercepted = true;
              window.uploadAt = performance.now();
              if (defer)
                return new Promise((resolve) => {
                  window.sendStart = () => resolve(send(url, options));
                });
            }
            return send(url, options);
          };
        }
        if (diagnostic) window.tprProfile = { calls: 0, syncMs: 0 };
        let observe;
        Object.defineProperty(window, "tprObserve", {
          configurable: true,
          get: () => observe,
          set(fn) {
            if (diagnostic) {
              const bound = performance.now();
              window.tprProfile.boundMs = bound;
              queueMicrotask(() => {
                window.tprProfile.initMs = performance.now() - bound;
              });
            }
            observe = function (cmd, name, ...args) {
              const start = diagnostic ? performance.now() : 0;
              const result = fn.call(this, cmd, name, ...args);
              if (diagnostic && !window.readerReady) {
                window.tprProfile.calls++;
                window.tprProfile.syncMs += performance.now() - start;
              }
              if (cmd === "ready" && !window.readerReady)
                window.readerReady = { ms: performance.now(), outcome: name };
              if (cmd === "ready" && window.sendStart)
                setTimeout(window.sendStart, 0);
              return result;
            };
          },
        });
      },
      { diagnostic: process.env.PROFILE_STARTUP === "1", isolate: experiment },
    );
    const modes = run % 2 ? ["deferred", "normal"] : ["normal", "deferred"];
    for (const state of experiment ? ["prime", ...modes] : ["cold", "warm"]) {
      if (experiment && state !== "prime")
        await page.evaluate(
          (delay) => sessionStorage.setItem("delayUpload", delay),
          state === "deferred" ? "yes" : "no",
        );
      const opens = host.server.opens || 0;
      const priorBatches = host.server.batches || 0;
      const priorAssociations = host.server.associations || 0;
      const offset = host.requests.length;
      await page.goto(origin + "/", { waitUntil: "commit" });
      await page.waitForFunction(() => window.readerReady, null, {
        timeout: 45000,
      });
      const { ms, outcome } = await page.evaluate(() => window.readerReady);
      assert.equal(outcome, "success");
      await page.waitForTimeout(350);
      if (run === 0 && !experiment)
        await page.screenshot({
          path:
            "build/release-startup-" +
            profile +
            "-" +
            enabled +
            "-" +
            state +
            ".png",
        });
      const diagnostics =
        process.env.PROFILE_STARTUP === "1"
          ? await page.evaluate(() => ({
              ...window.tprProfile,
              resources: performance
                .getEntriesByType("resource")
                .filter(
                  (r) =>
                    r.startTime <= window.readerReady.ms &&
                    r.encodedBodySize >= 30000,
                )
                .map((r) => [
                  new URL(r.name).pathname.split("/").pop(),
                  Math.round(r.startTime),
                  Math.round(r.responseEnd),
                  r.encodedBodySize,
                ]),
              posts: performance
                .getEntriesByType("resource")
                .filter((r) => r.name.includes("/api/telemetry"))
                .map((r) => [
                  new URL(r.name).search,
                  Math.round(r.startTime),
                  Math.round(r.responseEnd),
                ]),
            }))
          : undefined;
      const countryOpens = (host.server.opens || 0) - opens;
      const batches = (host.server.batches || 0) - priorBatches;
      const associations = (host.server.associations || 0) - priorAssociations;
      assert.deepEqual(errors, []);
      assert.equal(countryOpens, Number(enabled));
      assert.equal(batches > 0, enabled);
      assert.equal(associations > 0, enabled);
      if (experiment) {
        if (state === "prime") continue;
        const timing = await page.evaluate(() => ({
          requested: window.uploadAt,
          sent: performance.getEntriesByName(
            location.origin + "/api/telemetry",
          )[0]?.startTime,
        }));
        assert.ok(timing.requested < ms && Number.isFinite(timing.sent));
        assert.equal(timing.sent >= ms, state === "deferred");
        console.log(
          JSON.stringify({
            experiment: "warm-upload",
            build,
            profile,
            run,
            mode: state,
            ms,
            ...timing,
          }),
        );
        continue;
      }
      const bytes = host.requests
        .slice(offset)
        .reduce((n, r) => n + r.bytes, 0);
      console.log(
        JSON.stringify({
          build,
          profile,
          viewport,
          browser: browser.version(),
          run,
          state,
          enabled,
          kbps: Number(process.env.KBPS || 1600),
          latency: Number(process.env.LATENCY || 80),
          ms,
          bytes,
          countryOpens,
          preferences: "context",
          diagnostics,
          batches,
          associations,
        }),
      );
    }
  } finally {
    try {
      await context?.close();
    } finally {
      host.close();
    }
  }
}
(async () => {
  const { verifyReader } = await import("./reader-release.mjs");
  assert.equal(await verifyReader(root, { production: true }), build);
  // Own the fixture process independently of the Playwright client transport.
  // Only this isolated headless instance can be stopped during teardown.
  const server = await chromium.launchServer({
    host: "127.0.0.1",
    headless: true,
    channel: "chrome",
    args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
  });
  try {
    const browser = await chromium.connect(server.wsEndpoint());
    for (let run = 0; run < count; run++)
      for (const on of experiment
        ? [true]
        : run % 2
          ? [true, false]
          : [false, true])
        await visit(browser, run, on);
  } finally {
    // The child exit is authoritative even if the client has stopped
    // replying. A forced shutdown still fails the run.
    const child = server.process();
    if (child.exitCode === null && child.signalCode === null) {
      let timeout;
      try {
        const exited = new Promise((resolve) => child.once("exit", resolve));
        await Promise.race([
          server.close().then(() => exited),
          exited,
          new Promise((_, reject) => {
            timeout = setTimeout(
              () => reject(Error("Chrome shutdown timed out")),
              10000,
            );
          }),
        ]);
      } catch (error) {
        if (child.exitCode === null && child.signalCode === null)
          await server.kill();
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    }
    assert.equal(child.exitCode, 0, "Unexpected Chrome exit");
  }
})()
  .then(() => {
    // Chrome may leave an idle transport open after all contexts are closed.
    // Flush the final JSON line before allowing the standalone CLI to exit.
    process.stdout.write("", () => {
      setTimeout(() => process.exit(process.exitCode ?? 0), 1000).unref();
    });
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
    setTimeout(() => process.exit(1), 1000).unref();
  });
