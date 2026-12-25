const assert = require("node:assert/strict");
const { chromium } = require("../narration-admin/node_modules/playwright");
const fs = require("node:fs");
process.env.KBPS = "120000";
process.env.LATENCY = "10";
async function run() {
  fs.mkdirSync("build/translation-source", { recursive: true });
  const root = "build/observability-release";
  const host = require("./first_load.cjs").serve(root, {
    html: new Map(
      ["sn56.11", "mn10", "sn1.1"].map((k) => [
        "/read/" + k,
        require("node:zlib").gzipSync(
          fs.readFileSync(root + "/read/" + k + ".html"),
        ),
      ]),
    ),
  });
  await new Promise((r) => host.server.listen(0, "127.0.0.1", r));
  const origin = process.env.PUBLIC_TEST
    ? "https://tipitakapalireader.org"
    : "http://127.0.0.1:" + host.server.address().port;
  const browser = await chromium.launch();
  try {
    const doc = JSON.parse(fs.readFileSync("build/reader-layers.json"))[
      "sn56.11"
    ];
    const codes = Object.keys(doc.texts).filter((lang) => lang !== "pi");
    assert.equal(codes.length, 22);
    const preview = await browser.newPage({ serviceWorkers: "block" });
    const layers = [];
    await preview.route("**/*", (r) => {
      const u = new URL(r.request().url());
      if (u.origin !== origin) return r.abort();
      if (u.pathname.startsWith("/layers/")) layers.push(u.pathname);
      else if (r.request().resourceType() !== "document") return r.abort();
      return r.continue();
    });
    for (let i = 0; i < codes.length; i += 2) {
      const [a, b] = codes.slice(i, i + 2);
      layers.length = 0;
      await preview.goto(
        origin + "/read/sn56.11?primary=" + a + "&secondary=" + b + "#p2475-1",
        { waitUntil: "domcontentloaded" },
      );
      await preview
        .locator("#p2475-1 [lang=" + b + "]")
        .waitFor({ state: "attached", timeout: 10000 });
      for (const lang of [a, b]) {
        const actual = await preview
          .locator("article [id] [lang=" + lang + "]")
          .allTextContents();
        assert.deepEqual(actual, doc.texts[lang]);
      }
      assert.equal(layers.length, a === "en" ? 1 : 2);
      console.log("46 aligned preview rows", a, b);
    }
    await preview.close();
    for (const [work, id, query, languages, width] of [
      ["sn56.11", "p2475-1", "primary=en&secondary=zh", "pi,en,zh", 390],
      ["mn10", "p281-1", "primary=zh&secondary=en", "pi,zh,en", 1280],
      ["mn10", "p281-1", "primary=zh&secondary=en", "pi,zh,en", 390],
      ["sn1.1", "p7-1", "primary=zh", "pi,zh", 390],
      ["sn56.11", "p2475-1", "primary=de&secondary=ja", "pi,de,ja", 390],
      ["sn56.11", "p2475-1", "primary=ko&secondary=bn", "pi,ko,bn", 1280],
      ["sn56.11", "p2475-1", "", "pi,en,zh", 1280],
    ]) {
      const p = await browser.newPage({
        viewport: { width, height: 844 },
        serviceWorkers: "block",
        colorScheme: "dark",
      });
      p.setDefaultTimeout(16000);
      const errors = [];
      p.on("pageerror", (e) => {
        console.log(e.message);
        errors.push(e.message);
      });
      await p.route("**/*", (r) => {
        const u = new URL(r.request().url());
        if (u.origin !== origin || u.pathname.startsWith("/api/"))
          return r.abort();
        return r.continue();
      });
      if (!process.env.PUBLIC_TEST)
        await p.addInitScript(() => {
          localStorage.setItem("flutter.reader.george", "false");
          window.requests = [];
          speechSynthesis.speak = (u) => {
            window.requests.push([u.lang, u.text]);
            if (window.requests.length < 3)
              setTimeout(() => u.onend(new Event("end")), 40);
          };
        });
      if (!query)
        await p.addInitScript(() => {
          localStorage.setItem(
            "flutter.reader.layout.v1",
            JSON.stringify(
              JSON.stringify({
                mode: "interleaved",
                language: "",
                second: "en",
                category: "",
                fraction: 0.5,
              }),
            ),
          );
          localStorage.setItem(
            "flutter.reader.secondaryTranslation",
            JSON.stringify("zh"),
          );
        });
      const url =
        origin + "/read/" + work + (query ? "?" + query : "") + "#" + id;
      await p.goto(url, { waitUntil: "domcontentloaded" });
      const row = p.locator("#" + id);
      await row
        .locator(
          "[lang=" +
            languages.split(",").find((l) => l !== "pi" && l !== "en") +
            "]",
        )
        .waitFor({ state: "attached" });
      assert.equal(
        await row
          .locator("span")
          .evaluateAll((xs) => xs.map((x) => x.lang).join(",")),
        languages,
      );
      if (languages.includes("zh"))
        assert.match(await row.locator("[lang=zh]").innerText(), /如是我闻/);
      await p.waitForFunction(
        () => performance.getEntriesByName("reader-target-visible").length,
      );
      await p.waitForTimeout(600);
      assert.deepEqual(errors, []);
      if (query) assert.equal(p.url(), url);
      await p.screenshot({
        path: "build/translation-source/" + work + "-" + width + ".png",
      });
      if (!process.env.PUBLIC_TEST && width === 390) {
        await p.mouse.click(294, 773);
        await p.waitForFunction(() => window.requests.length >= 2);
        const requests = await p.evaluate(() => window.requests);
        assert(
          !requests.some(
            ([lang, text]) =>
              !["kn-IN", "en-US"].includes(lang) ||
              /\p{Script=Han}/u.test(text),
          ),
        );
        assert.equal(
          requests.some(([lang]) => lang.startsWith("en")),
          languages.includes("en"),
        );
        console.log(
          "Mock voice locales",
          requests.map(([locale]) => locale),
        );
      }
      console.log("OK", url);
      await p.close();
    }
  } finally {
    await browser.close();
    host.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
