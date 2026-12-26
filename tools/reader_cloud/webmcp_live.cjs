// Production browser smoke test. Results are local until explicitly imported.
// Marked synthetic traffic must never be counted as audience activity.
const {
  chromium,
  webkit,
} = require("../narration-admin/node_modules/playwright");
const { tab, invoke, ready } = require("./webmcp_browser.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const origin = "https://tipitakapalireader.org";
const mn = "/read/mn1?from=p7-2#p7-2";
const names = [
  "support",
  "registration",
  "execution",
  "citation",
  "selection",
  "fallback",
  "assistant",
];
async function run() {
  const rows = names.map((name) => ({ id: "wm-" + name, result: "pending" }));
  let release;
  const test = async (name, f) => {
    const row = rows.find((r) => r.id === "wm-" + name);
    row.result = "fail";
    await f();
    row.result = "pass";
    console.log(name, "passed");
  };
  async function count(page, n) {
    await page.waitForFunction(
      async (expected) =>
        (await document.modelContext.getTools()).length === expected,
      n,
    );
  }
  async function open(browser) {
    const p = await tab(browser, origin);
    await p.setExtraHTTPHeaders({ "X-TPR-Probe": "1" });
    p.setDefaultTimeout(30000);
    return p;
  }
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const p = await open(browser);
    let resume;
    const gate = new Promise((r) => (resume = r));
    await p.route("**/main.dart.js*", async (r) => {
      await gate;
      await r.continue();
    });
    await test("support", async () => {
      const resp = await p.goto(origin + mn, { waitUntil: "domcontentloaded" });
      release = (await resp.text()).match(
        /const build = "([a-f0-9]{16})"/,
      )?.[1];
      assert(release);
      assert(await p.evaluate(() => !!document.modelContext?.registerTool));
    });
    await test("registration", async () => {
      await count(p, 4);
      assert(await p.locator("#preview").count());
      resume();
      await ready(p);
      await count(p, 4);
    });
    await test("execution", async () => {
      assert.equal(
        (await invoke(p, "resolve", { ref: "SN 43:1" })).work.key,
        "sn43.1",
      );
      assert.equal(
        (await invoke(p, "search", { q: "mn 1" })).references[0].work,
        "mn1",
      );
      const evidence = await invoke(p, "evidence", {
        ref: "M-i 7:2",
        lang: "en",
      });
      assert.equal(evidence.evidence[0].reader, origin + mn);
      assert.equal(
        (
          await invoke(p, "verify", {
            ref: "M-i 7:2",
            quote: "he conceives [himself as] earth",
            lang: "en",
            revision: evidence.revision,
          })
        ).outcome,
        "exact",
      );
    });
    await test("citation", async () => {
      await p.goto(origin + "/read/dhp179-196?from=p598-1#p598-1", {
        waitUntil: "domcontentloaded",
      });
      await ready(p);
      await count(p, 4);
      const verse = await invoke(p, "evidence", { ref: "dhp183", lang: "en" });
      assert.deepEqual(
        verse.evidence[0].rows.map((r) => r.id),
        ["p598-1", "p599-1"],
      );
    });
    await test("selection", async () => {
      const link =
        "https://palireader.org/read/dhp179-196?from=p598-1&sel=" +
        encodeURIComponent(
          "p598-1:pi:0-50:line-e5f222178a4d47d848ad44dfaf4707df1e87fdc6,p598-1:en:0-36:line-807b244678c9b99e2e74ccde480723464d7d4121",
        ) +
        "&primary=en&via=share#p598-1";
      await p.evaluate((link) => window.tprAssistantSelection(link), link);
      await count(p, 4);
      await p.getByRole("button", { name: "Share once" }).click();
      await count(p, 5);
      assert.equal(
        (await invoke(p, "selection", {})).selection.spans.length,
        2,
      );
      await count(p, 4);
    });
    await test("fallback", async () => {
      const fallback = await webkit.launch();
      try {
        const page = await open(fallback);
        let loaded = false;
        page.on("request", (r) => {
          if (r.url().includes("/api/v1/webmcp-")) loaded = true;
        });
        await page.goto(origin + mn, { waitUntil: "domcontentloaded" });
        await ready(page);
        assert.equal(loaded, false);
      } finally {
        await fallback.close();
      }
    });
  } finally {
    await browser.close();
    fs.mkdirSync("build/agent-lab", { recursive: true });
    fs.writeFileSync(
      "build/agent-lab/live-browser.json",
      JSON.stringify({ release, at: Date.now(), rows }),
    );
  }
}
run().catch((e) => {
  console.error(e.message.slice(0, 150));
  process.exitCode = 1;
});
