// Controlled local only. The bundle and generated probe results stay in build/.
const { Miniflare } = require("../audio/node_modules/miniflare");
const {
  chromium,
  webkit,
} = require("../narration-admin/node_modules/playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { gzipSync } = require("node:zlib");
const root = process.env.PREVIEW_ROOT || "build/observability-release";
const args = ["--enable-blink-features=WebMCP,WebMCPTesting"];
const mn = "/read/mn1?from=p7-2#p7-2";
const dhp = "/read/dhp179-196?from=p598-1#p598-1";
const shared =
  "https://palireader.org/read/dhp179-196?from=p598-1&sel=" +
  encodeURIComponent(
    "p598-1:pi:0-50:line-e5f222178a4d47d848ad44dfaf4707df1e87fdc6,p598-1:en:0-36:line-807b244678c9b99e2e74ccde480723464d7d4121",
  ) +
  "&primary=en&via=share#p598-1";
const probe = [
  "support",
  "registration",
  "execution",
  "citation",
  "selection",
  "fallback",
  "assistant",
].map((name) => ({ id: "wm-" + name, result: "pending" }));
async function check(name, run) {
  const row = probe.find((r) => r.id === "wm-" + name);
  row.result = "fail";
  await run();
  row.result = "pass";
  console.log(name, "passed");
}
async function server(mode = "pilot", sharing = true, trial = "") {
  const scriptPath = "build/wm-reader.mjs";
  require("./build_routes.cjs").bundle(scriptPath);
  const mf = new Miniflare({
    modules: true,
    scriptPath,
    compatibilityDate: "2026-08-06",
    compatibilityFlags: ["nodejs_compat"],
    bindings: {
      TPR_ALTERNATES: "on",
      TPR_VOLUME_WINDOW: "pilot",
      TPR_RESEARCH: "on",
      TPR_ALIASES: "on",
      TPR_RELATIONS: "on",
      TPR_WEBMCP: mode,
      TPR_WEBMCP_SELECTION: sharing ? "on" : "off",
      TPR_WEBMCP_ORIGIN_TRIAL: trial,
    },
    serviceBindings: {
      ASSETS: async (r) => {
        let path = new URL(r.url).pathname;
        if (path === "/") path = "/index.html";
        if (path.includes("..")) return new Response(null, { status: 400 });
        const type = {
          html: "text/html",
          js: "text/javascript",
          wasm: "application/wasm",
          json: "application/json",
          css: "text/css",
          ttf: "font/ttf",
        }[path.split(".").at(-1)];
        try {
          const file =
            (path === "/main.dart.js" && process.env.WEBMCP_MAIN) ||
            root + path;
          return new Response(await fs.readFile(file), {
            headers: { "Content-Type": type || "application/octet-stream" },
          });
        } catch {
          return new Response(null, { status: 404 });
        }
      },
    },
  });
  return { mf, base: (await mf.ready).origin };
}
async function tab(browser, base, width = 1200) {
  const p = await browser.newPage({
    serviceWorkers: "block",
    viewport: { width, height: 840 },
  });
  p.setDefaultTimeout(12000);
  p.on("pageerror", (err) =>
    console.log("browser error", err.message.slice(0, 160)),
  );
  await p.route("**/*", (route) =>
    route
      .request()
      .url()
      .startsWith(base + "/") && !/\/api\/(?!v1\/)/.test(route.request().url())
      ? route.continue()
      : route.abort(),
  );
  return p;
}
async function count(p, n) {
  // Poll the resolved tool list. A pending getTools promise is itself truthy.
  const deadline = Date.now() + 12000;
  let names;
  do {
    names = await p.evaluate(async () =>
      (await document.modelContext.getTools()).map((t) => t.name),
    );
    if (names.length === n) return;
    await p.waitForTimeout(50);
  } while (Date.now() < deadline);
  assert.fail(`Expected ${n} tools, saw ${names.join(", ")}`);
}
async function invoke(page, name, input) {
  return page.evaluate(
    async ({ name, input }) => {
      const context = document.modelContext;
      const tool = (await context.getTools()).find(
        (t) => t.name === "tpr_web_" + name,
      );
      if (!tool) throw Error("missing " + name);
      const output = await context.executeTool(tool, input);
      return typeof output === "string" ? JSON.parse(output) : output;
    },
    { name, input },
  );
}
async function ready(page) {
  await page.waitForFunction(
    () => performance.getEntriesByName("reader-target-visible").length > 0,
  );
  await page.waitForSelector("#preview", { state: "detached" });
}
async function enabled(base) {
  const browser = await chromium.launch({ channel: "chrome", args });
  try {
    const p = await tab(browser, base);
    let release;
    const gate = new Promise((r) => (release = r));
    await p.route("**/main.dart.js*", async (route) => {
      await gate;
      await route.continue();
    });
    const response = await p.goto(base + mn, { waitUntil: "domcontentloaded" });
    const html = await response.text();
    assert.equal(response.headers()["origin-trial"], undefined);
    assert.equal(response.status(), 200);
    const tag = html.match(/<script>[^<]*__tprWebMCP[^<]*<\/script>/)?.[0];
    assert(tag);
    assert(gzipSync(tag).length < 1024);
    await check("support", async () => {
      console.log(
        "Chrome",
        browser.version(),
        "loader",
        gzipSync(tag).length,
        "gzip bytes",
      );
      assert(await p.evaluate(() => !!document.modelContext?.registerTool));
    });
    await check("registration", async () => {
      await count(p, 4);
      assert(await p.locator("#preview").count());
      const x = await invoke(p, "resolve", { ref: "SN 43:1" });
      assert.equal(x.work.key, "sn43.1", JSON.stringify(x).slice(0, 130));
      release();
      await ready(p);
      await count(p, 4);
      console.log("After Flutter", p.url());
    });
    await check("execution", async () => {
      for (const ref of ["sn43", "SN 43"]) {
        const group = await invoke(p, "resolve", { ref });
        assert(group.members.includes("sn43.1"));
      }
      const group = await invoke(p, "evidence", { ref: "sn43" });
      assert.equal(group.error.code, "choose_work");
      const results = await invoke(p, "search", { q: "mn 1" });
      assert.equal(results.references[0].work, "mn1");
      const hits = await invoke(p, "search", {
        q: "earth",
        lang: "en",
        work: "mn1",
      });
      assert(hits.hits.length);
      for (const [tool, path, body] of [
        ["resolve", "resolve", { ref: "SN 43:1" }],
        ["evidence", "research", { ref: "M-i 7:2", lang: "en" }],
        ["search", "search", { q: "mn 1" }],
        [
          "verify",
          "verify",
          { ref: "dhp183", lang: "pi", quote: "Sabbapāpassa akaraṇaṃ" },
        ],
      ]) {
        const url = base + "/api/v1/" + path;
        const response =
          tool === "verify"
            ? await fetch(url, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
              })
            : await fetch(
                url +
                  "?" +
                  new URLSearchParams(body) +
                  (tool === "search" ? "&limit=10" : ""),
              );
        assert(response.ok);
        assert.deepEqual(await invoke(p, tool, body), {
          ...(await response.json()),
          toolVersion: 1,
        });
      }
      const folded = await invoke(p, "verify", {
        ref: "dhp183",
        lang: "pi",
        quote: "sabbapapassa akaranam",
        marks: "fold",
      });
      assert.equal(folded.outcome, "normalized_only");
      const repeated = await invoke(p, "verify", {
        ref: "dhp179-196",
        lang: "pi",
        quote: "etaṃ buddhāna sāsanaṃ",
      });
      assert.equal(repeated.outcome, "multiple");
      const input = { ref: "M-i 7:2", lang: "en" };
      const evidence = await invoke(p, "evidence", input);
      const quote = "he conceives [himself as] earth";
      for (const [text, outcome] of [
        [quote, "exact"],
        ["this is missing", "unverified"],
      ]) {
        const result = await invoke(p, "verify", {
          ...input,
          quote: text,
          revision: evidence.revision,
        });
        assert.equal(
          result.outcome,
          outcome,
          JSON.stringify(result).slice(0, 150),
        );
      }
      const stale = await invoke(p, "evidence", {
        ...input,
        revision: "0".repeat(64),
      });
      assert.equal(stale.error.status, 409);
      const vol = { ref: "vol/dhp-a-4468702d61~1" };
      const first = await invoke(p, "evidence", vol);
      const { cursor, rows } = first.evidence[0];
      assert(cursor && rows.length <= 32);
      const next = await invoke(p, "evidence", {
        ...vol,
        cursor,
        revision: first.revision,
      });
      assert(
        !next.evidence[0].rows.some((row) => rows.some((r) => r.id === row.id)),
      );
    });
    await check("citation", async () => {
      const result = await invoke(p, "evidence", {
        ref: "M-i 7:2",
        lang: "en",
      });
      const piece = result.evidence[0];
      assert.equal(piece.reader, "https://tipitakapalireader.org" + mn);
      assert.match(
        piece.rows[0].text.en,
        /\[himself as\].*\[himself\].*\[himself apart\]/,
      );
      const verse = await invoke(p, "evidence", {
        ref: "dhp183",
        lang: "en",
        include: ["gloss", "story", "repetition"],
      });
      assert.deepEqual(
        verse.evidence[0].rows.map((r) => r.id),
        ["p598-1", "p599-1"],
      );
      for (const role of ["gloss", "story", "repetition"])
        assert.notEqual(
          verse.missing.includes(role),
          verse.evidence.some((e) => e.role === role),
        );
      console.log("Dhp 183 roles without review", verse.missing);
      const x = await invoke(p, "evidence", { url: shared });
      assert.deepEqual(
        x.selection.spans.map((r) => r.lang),
        ["pi", "en"],
      );
      const stale = await invoke(p, "evidence", {
        url: shared.replace("e5f222", "eeeeee"),
      });
      assert.equal(stale.error.code, "stale_selection");
      await p.goto(base + dhp, { waitUntil: "domcontentloaded" });
      await ready(p);
      await count(p, 4);
    });
    await check("selection", async () => {
      const offer = async () => {
        await p.evaluate((link) => window.tprAssistantSelection(link), shared);
        await count(p, 4);
        await p.getByRole("button", { name: "Share once" }).click();
        await count(p, 5);
      };
      await offer();
      const result = await invoke(p, "selection", {});
      assert.deepEqual(Object.keys(result).sort(), [
        "selection",
        "toolVersion",
      ]);
      assert.equal(result.selection.spans.length, 2);
      await count(p, 4);
      await offer();
      await p.getByRole("button", { name: "Stop sharing" }).click();
      await count(p, 4);
      await offer();
      await p.evaluate(() => window.tprAssistantSelection(null));
      await count(p, 4);
      await p.evaluate((link) => window.tprAssistantSelection(link), shared);
      await p
        .getByRole("button", { name: "Share once" })
        .evaluate((b) => b.click());
      await count(p, 4);
      await p.getByRole("button", { name: "Cancel" }).click();
      await offer();
      await p.evaluate(() => {
        Object.defineProperty(document, "hidden", {
          value: true,
          configurable: true,
        });
        document.dispatchEvent(new Event("visibilitychange"));
        delete document.hidden;
      });
      await count(p, 4);
      await offer();
      await p.evaluate(() => {
        const now = Date.now;
        Date.now = () => now() + 61000;
        window.resetClock = () => {
          Date.now = now;
        };
      });
      assert.equal(
        (await invoke(p, "selection", {})).error.code,
        "unavailable",
      );
      await p.evaluate(() => {
        window.resetClock();
        window.tprAssistantSelection(null);
      });
      await count(p, 4);
      await offer();
      await p.evaluate(() => history.pushState(null, "", "/read/mn10"));
      await count(p, 0);
      await p.evaluate(() => history.replaceState(null, "", "/read/mn1"));
      await count(p, 4);
      await p.evaluate(() =>
        window.dispatchEvent(new PageTransitionEvent("pagehide")),
      );
      await count(p, 0);
      await p.evaluate(() =>
        window.dispatchEvent(new PageTransitionEvent("pageshow")),
      );
      await count(p, 4);
    });
    await p.close();
  } finally {
    await browser.close();
  }
}
async function fallback(base) {
  const testBrowser = await chromium.launch({ channel: "chrome", args });
  try {
    for (const scenario of ["blocked", "partial", "module"]) {
      const p = await tab(testBrowser, base);
      const errors = [];
      const diagnostics = [];
      p.on("console", (message) => {
        if (message.text().startsWith("[TPR WebMCP]"))
          diagnostics.push(message.text());
      });
      p.on("pageerror", (e) => errors.push(e.message));
      if (scenario === "blocked") {
        await p.route("**/read/mn1*", async (route) => {
          const response = await route.fetch();
          await route.fulfill({
            response,
            headers: {
              ...response.headers(),
              "permissions-policy": "tools=()",
            },
          });
        });
      } else if (scenario === "module") {
        await p.route("**/api/v1/webmcp-*.mjs", (route) => route.abort());
      } else {
        await p.addInitScript(() => {
          const api = document.modelContext;
          const register = api.registerTool.bind(api);
          window.rejected = 0;
          api.registerTool = (spec, options) => {
            if (spec.name === "tpr_web_evidence") {
              window.rejected++;
              throw Error("simulated registration rejection");
            }
            return register(spec, options);
          };
        });
      }
      await p.goto(base + mn, { waitUntil: "domcontentloaded" });
      await ready(p);
      if (scenario === "blocked") {
        assert(await p.evaluate(() => !window.__tprWebMCP));
        assert(
          diagnostics.includes("[TPR WebMCP] Permissions Policy blocks tools"),
        );
      } else if (scenario === "module") {
        assert(
          diagnostics.includes("[TPR WebMCP] Module failed to load or start"),
        );
        await count(p, 0);
      } else {
        assert(await p.evaluate(() => window.rejected > 0));
        assert(
          diagnostics.includes(
            "[TPR WebMCP] Registration failed tpr_web_evidence",
          ),
        );
        assert(
          !diagnostics.join(" ").includes("simulated registration rejection"),
        );
        await count(p, 0);
      }
      assert(await p.evaluate(() => !window.tprAssistantSelection));
      assert.deepEqual(errors, []);
      await p.close();
    }
  } finally {
    await testBrowser.close();
  }
  for (const engine of [chromium, webkit]) {
    const b = await engine.launch();
    try {
      for (const width of [390, 768, 1440]) {
        const p = await tab(b, base, width);
        let modules = 0;
        p.on("request", (r) => {
          if (r.url().includes("/api/v1/webmcp-")) modules++;
        });
        await p.goto(base + mn, { waitUntil: "domcontentloaded" });
        await ready(p);
        assert.equal(modules, 0);
        await p.close();
      }
    } finally {
      await b.close();
    }
  }
}
async function gates() {
  const trial = "A".repeat(100) + "==";
  for (const mode of ["off", "pilot", "all"]) {
    const { mf, base } = await server(mode, false, trial);
    try {
      for (const path of [
        mn,
        "/read/mn1/en",
        dhp,
        "/read/mn10",
        "/read/x",
        "/api/v1/resolve?ref=mn1",
      ]) {
        const res = await mf.dispatchFetch(
          "https://tipitakapalireader.org" + path,
        );
        const enrolled = [mn, "/read/mn1/en", dhp].includes(path)
          ? mode !== "off"
          : mode === "all" && path === "/read/mn10";
        assert.equal(
          res.headers.get("origin-trial"),
          enrolled ? trial : null,
          mode + path,
        );
        await res.body?.cancel();
      }
      for (const page of [
        "/",
        "/library",
        "/search",
        "/read/mn10",
        "/read/x",
      ]) {
        const response = await fetch(base + page);
        assert.equal(response.headers.has("origin-trial"), false);
        assert.equal(
          (await response.text()).includes("__tprWebMCP"),
          mode === "all" && page !== "/read/x",
          page,
        );
      }
      for (const marker of [null, "1", "selection"]) {
        const result = await fetch(base + "/api/v1/resolve?ref=mn1", {
          headers: marker ? { "X-TPR-WebMCP": marker } : {},
        });
        assert.equal(
          result.status,
          !marker || (marker === "1" && mode !== "off") ? 200 : 503,
        );
      }
    } finally {
      await mf.dispose();
    }
  }
}
async function flutterSelection() {
  const { mf, base } = await server("all");
  const browser = await chromium.launch({ channel: "chrome", args });
  try {
    const p = await tab(browser, base, 1512);
    await p.setViewportSize({ width: 1512, height: 900 });
    await p.goto(base + "/read/mn10", { waitUntil: "domcontentloaded" });
    await ready(p);
    await p.waitForTimeout(800);
    await p.mouse.move(600, 460);
    await p.mouse.down();
    await p.mouse.move(830, 460, { steps: 20 });
    await p.mouse.up();
    await p.locator('button[aria-label="More"]').click();
    await p.locator('button[aria-label="Share with assistant"]').click();
    await p.getByRole("button", { name: "Share once" }).waitFor();
    const approved = await p.locator("dialog blockquote").textContent();
    assert(approved.length > 0);
    await count(p, 4);
    await p.getByRole("button", { name: "Share once" }).click();
    await count(p, 5);
    const result = await invoke(p, "selection", {});
    assert.equal(
      result.selection.spans.map((s) => s.text).join("\n"),
      approved,
    );
    await count(p, 4);
    console.log("Flutter drag and approval passed");
  } finally {
    await browser.close();
    await mf.dispose();
  }
}
async function main() {
  await fs.mkdir("build/agent-lab", { recursive: true });
  const { mf, base } = await server();
  try {
    await gates();
    for (const path of ["/read/mn10", "/read/x", "/library", "/search", "/"]) {
      assert(
        !(await (await fetch(base + path)).text()).includes("__tprWebMCP"),
      );
    }
    await enabled(base);
    if (process.env.WEBMCP_MAIN) {
      probe.find((r) => r.id === "wm-selection").result = "fail";
      await flutterSelection();
      probe.find((r) => r.id === "wm-selection").result = "pass";
    } else probe.find((r) => r.id === "wm-selection").result = "pending";
    await check("fallback", () => fallback(base));
  } finally {
    await mf.dispose();
    await fs.writeFile(
      "build/agent-lab/webmcp-checks.json",
      JSON.stringify(probe, null, 2) + "\n",
    );
  }
}
module.exports = { server, tab, invoke, ready, args };
if (require.main === module)
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
