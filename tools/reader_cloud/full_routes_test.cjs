const { Miniflare } = require("../audio/node_modules/miniflare");
const { chromium } = require("../narration-admin/node_modules/playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { catalog, requestStore, digest } = require("./route_store.cjs");
const root = "build/observability-release";
const types = {
  js: "text/javascript",
  wasm: "application/wasm",
  json: "application/json",
  css: "text/css",
  html: "text/html",
};
async function asset(req) {
  const path = new URL(req.url).pathname;
  try {
    const bytes = await fs.readFile(
      root + (path === "/" ? "/index.html" : path),
    );
    return new Response(bytes, {
      headers: {
        "Content-Type":
          types[path.split(".").at(-1)] || "application/octet-stream",
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}
// Compare rendered positions across the DOM/Flutter boundary. The divider
// spans most of the screen in both renderers, even when fonts rasterize
// differently. Ignore the outer edges and bottom toolbar.
async function openingPosition(page) {
  const png = await page.screenshot();
  return page.evaluate(async (data) => {
    const img = new Image();
    img.src = "data:image/png;base64," + data;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const { data: pixels } = ctx.getImageData(0, 0, img.width, img.height);
    const left = img.width >= 1100 ? 404 : 20;
    // Exclude the tab strip, address field and library. A bookmarks rule or
    // title above the leaf divider must never count as the opening text.
    let divider;
    for (let y = img.width >= 600 ? 160 : 0; y < img.height - 100; y++) {
      let ink = 0, rule = 0;
      for (let x = left; x < img.width - 20; x++) {
        const red = pixels[(y * img.width + x) * 4];
        if (red > 140) ink++;
        else if (red > 40) rule++;
      }
      if (rule > (img.width - left) * 0.54) divider = y;
      else if (divider && y > divider + 15 && ink > 10) {
        // A font mismatch may change wrapping without moving the first baseline.
        let right = left;
        for (let j = y; j < y + 24; j++) {
          for (let x = img.width - 20; x > right; x--) {
            if (pixels[(j * img.width + x) * 4] > 140) {
              right = x;
              break;
            }
          }
        }
        return { y, right };
      }
    }
    throw Error("Missing opening divider or paragraph");
  }, png.toString("base64"));
}

async function checkOpening(browser, base, width, distance = 0, path = "/read/mn10") {
  const page = await browser.newPage({
    viewport: { width, height: 812 },
    isMobile: width < 1000,
    hasTouch: width < 1000,
    colorScheme: "dark",
    reducedMotion: distance ? "reduce" : "no-preference",
    serviceWorkers: "block",
  });
  let resume;
  const paused = new Promise((resolve) => { resume = resolve; });
  try {
    await page.route("**/*", async (route) => {
      const req = route.request();
      if (!req.url().startsWith(base + "/") || req.method() !== "GET")
        return route.abort();
      if (req.url().includes("main.dart.js")) await paused;
      return route.continue();
    });
    await page.goto(base + path, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    assert.equal(await page.locator(".phone-nav").isVisible(), width < 600);
    if (width < 600) {
      const count = page.locator('.phone-nav [data-tool="tabs"] span');
      assert.equal(await count.innerText(), "1");
      assert.equal((await count.boundingBox()).height, 26);
    }
    assert.equal(await page.locator(".strip").isVisible(), width >= 600);
    assert.equal(await page.locator(".tools .crumbs").isVisible(), width >= 740);
    assert.equal(await page.locator('.tools [data-tool="bookmark"]').isVisible(), width >= 1100);
    assert.equal(await page.locator(".tools").evaluate(el => el.scrollWidth <= el.clientWidth), true);
    if (width >= 1100) {
      const active = await page.locator(".work-row[aria-current]").boundingBox();
      assert.equal(active.y, 156 + 63 + 13 + Math.floor((812 - 200) / 130) * 43);
      assert.deepEqual(await page.locator(".companions button").allTextContents(),
        ["Commentary", "Subcommentary"]);
    }
    assert(await page.locator(".previous").isVisible());
    assert.match(await page.locator(".titled h2").first().textContent(), /^10\./);
    if (distance) {
      await page.mouse.move(150, 300);
      await page.mouse.wheel(0, distance);
      await page.waitForFunction((dy) => document.querySelector("#preview").scrollTop === dy, distance);
    }
    const before = await openingPosition(page);
    resume();
    await page.waitForFunction(() => performance.getEntriesByName("reader-target-visible").length);
    await page.waitForSelector("#preview", {state: "detached"});
    const after = await openingPosition(page);
    console.log("Reader opening", { path, width, distance, before, after });
    assert(Math.abs(before.y - after.y) < 5, `First paragraph moved at ${width}px on ${path}`);
    assert(Math.abs(before.right - after.right) < 8, `First line rewrapped at ${width}px on ${path}`);
  } finally {
    resume();
    await page.close();
  }
}

// Exercise a whole commentary in a fresh profile. Assert work performed
// rather than machine-dependent wall times, and log timings for comparison.
async function checkLongVolume(browser, base, work, registry) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
  });
  const glosses = new Set(work.indices.map(i => registry.blocks[i].block[3][0]));
  const fetched = new Set();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== base || url.pathname.startsWith("/api/")) return route.abort();
    if (url.pathname.startsWith("/content/")) fetched.add(url.pathname.split("/").at(-1));
    return route.continue();
  });
  try {
    await page.goto(base + "/read/" + work.key + "#p3848-1", { waitUntil: "domcontentloaded" });
    assert.ok(await page.locator("article [id]").count() > 10000);
    assert.ok(await page.locator(".passage-group").count() > 1);
    await page.waitForSelector("#preview", { state: "detached" });
    await page.waitForFunction(() => {
      const s = JSON.parse(sessionStorage.getItem("tpr.trail"));
      const tab = s?.tabs[s.selected];
      return tab?.trail[tab.index].at === "Dhp-a:3848:1";
    });
    assert.ok([...fetched].filter(id => glosses.has(id)).length <= 2);
    const start = await page.evaluate(() => performance.now());
    await page.keyboard.press("Control+b");
    await page.evaluate(() => new Promise(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    console.log("Long volume", work.key, "packs", fetched.size,
      await page.evaluate(start => ({
        previewMs: Math.round(performance.getEntriesByName("preview-painted")[0].startTime),
        readyMs: Math.round(performance.getEntriesByName("reader-target-visible")[0].startTime),
        minimapMs: Math.round(performance.now() - start),
      }), start));
    const deep = base + "/read/" + work.key + "?from=p3848-1#p3848-1";
    const preview = await page.request.get(deep);
    assert.equal(preview.status(), 200);
    const excerpt = await preview.text();
    assert.ok(excerpt.includes('id="p3848-1"'));
    assert.equal((excerpt.match(/\bid="p\d+-\d+"/g) || []).length, 241);
    await page.goto(deep, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => performance.getEntriesByName("reader-target-visible").length);
    await page.waitForTimeout(2500);
    assert.equal(await page.evaluate(() => {
      const s = JSON.parse(sessionStorage.getItem("tpr.trail"));
      const tab = s.tabs[s.selected];
      return tab.trail[tab.index].at;
    }), "Dhp-a:3848:1");
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function test() {
  const mf = new Miniflare({
    modules: true,
    scriptPath: "build/reader-routes.mjs",
    compatibilityDate: "2026-08-06",
    compatibilityFlags: ["nodejs_compat"],
    bindings: { TPR_EARLY_HOME_PERCENT: "5", TPR_VOLUME_WINDOW: "pilot" },
    serviceBindings: { ASSETS: asset },
  });
  let browser;
  try {
    const base = (await mf.ready).origin;
    async function get(path, code = 200) {
      const r = await fetch(base + path, { redirect: "manual" });
      assert.equal(r.status, code, path);
      return r;
    }
    const json = async (path) => (await get(path)).json();
    const html = async (path) => (await get(path)).text();
    const index = await html("/sitemap.xml");
    const urls = new Set();
    for (const [, path] of index.matchAll(/(\/sitemap-\d+.xml)/g)) {
      const xml = await html(path);
      const links = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)];
      assert(links.length < 50000);
      for (const [, url] of links) urls.add(url);
    }
    const data = JSON.parse(await fs.readFile(root + "/routing/catalog.json"));
    const registry = catalog(
      data,
      JSON.parse(await fs.readFile(root + "/content/manifest.json")),
    );
    const home = await get("/");
    assert.equal(home.headers.get("server-timing"), "home;desc=5");
    const markup = await home.text();
    const [, indexPath, hash] = markup.match(/(\/content\/([a-f0-9]{64})\.json)/);
    const bytes = Buffer.from(await (await get(indexPath)).arrayBuffer());
    assert.equal(digest(bytes), hash);
    const [schema, revision, titles] = JSON.parse(bytes);
    assert.equal(schema, 1);
    assert.equal(revision, data.revision);
    assert.equal(titles.length, registry.records.length);
    for (const [key, ref, title] of titles) {
      const work = registry.keys.get(key);
      assert.equal(work.key, key);
      assert.equal(work.ref, ref);
      assert.equal(work.label, title);
      const url = new URL("/read/" + key, base);
      assert.equal(require("./reading_address.cjs")(url,[work])?.work,work);
    }
    for (const [, path] of markup.matchAll(/href="(\/library\/\w+)"/g)) {
      const response = await get(path);
      await response.body.cancel();
    }
    assert.ok(!(await html("/read/mn10")).includes(indexPath));
    // Every work, including uncoded ranges, must be usable by a pre-routing app.
    const originalAppHref = require("./original_app.cjs");
    for (const [book, works] of registry.byBook) {
      const rows = JSON.parse(
        await fs.readFile(
          root +
            "/routing/pages-" +
            Buffer.from(book).toString("hex") +
            ".json",
        ),
      );
      for (const work of works) {
        const url = new URL(originalAppHref(work, rows, "/read/" + work.key));
        assert(url.searchParams.get("book_id"), work.key);
        assert(Number(url.searchParams.get("page_number")) > 0, work.key);
      }
    }
    const overlap = await html("/read/vol/mp-iv-4d702d6976~323");
    assert.match(
      overlap,
      /tpr\.pali\.tools:\/\/open\?book_id=attha_an_02&amp;name=[^"]+&amp;page_number=249&amp;/,
    );
    const library = (
      await html("/read/mn10?primary=en&secondary=zh#p313-1")
    ).match(/<aside class="shelf reader-library".*?<\/aside>/s)?.[0];
    assert(library);
    assert.equal((library.match(/aria-current="page"/g) || []).length, 1);
    assert.match(
      library,
      /href="\/read\/mn10\?primary=en&amp;secondary=zh" aria-current="page"/,
    );
    assert(
      library.includes(
        "The Great Discourse on the Establishing of Mindfulness",
      ),
    );
    assert(library.includes("/read/mn9?primary=en&amp;secondary=zh"));
    assert(library.includes("/read/mn11?primary=en&amp;secondary=zh"));
    assert(!library.includes("p313-1"));
    const samples = JSON.parse(await fs.readFile("build/reader-layers.json"));
    for (const [key, expected] of Object.entries(samples)) {
      const w = registry.keys.get(key);
      const actual = await requestStore(registry, (path) =>
        fs.readFile(root + path),
      ).document(w, w.languages);
      assert.deepEqual(actual.ids, expected.ids, key);
      for (const [lang, lines] of Object.entries(expected.texts))
        assert.deepEqual(actual.texts[lang], lines, key + "/" + lang);
    }
    for (const [key, , , , , , langs] of data.works)
      for (const lang of ["", ...langs]) {
        assert(
          urls.has(
            "https://tipitakapalireader.org/read/" +
              key +
              (lang ? "/" + lang : ""),
          ),
          key,
        );
      }
    console.log(data.works.length, "works", urls.size, "sitemap URLs");
    await get("/read/mn999999", 404);
    await get("/read/mn101?from=p55-1", 404);
    await get("/read/mn101?primary=zh&secondary=zh", 404);
    assert.equal(
      (await get("/open?sutta=mn101", 302)).headers.get("location"),
      "/read/mn101",
    );
    assert.equal(
      (
        await get(
          "/open?book_id=mula_ma_01&page_number=70&selected_text=" +
            encodeURIComponent("Evaṃ me sutaṃ"),
          302,
        )
      ).headers.get("location"),
      "/read/mn10#p281-1",
    );
    assert.match(await html("/text/chanting/safeguards.md"), /p1-1/);
    assert.match(
      await html("/read/dn1?script=sinh&primary=en&secondary=ja"),
      /pi-Sinh/,
    );
    assert.match(await html("/web/read/mn101"), /link rel="canonical"/);
    const doc = await json("/text/mn101/en.json");
    const hit = doc.passages[Math.floor(doc.passages.length / 2)];
    const target =
      "/read/mn101/en?from=" +
      hit.id +
      "&mark=0-4&src=" +
      doc.revisions.en +
      "#" +
      hit.id;
    assert((await html(target)).includes("<mark>"));
    assert(
      !(await html(target.replace(doc.revisions.en, "stale"))).includes(
        "<mark>",
      ),
    );
    assert(
      (
        await html(
          "/read/mn101?from=" +
            hit.id +
            "&primary=en&sel=" +
            hit.id +
            ":en:0-4:line-" +
            digest(hit.text.en).slice(0, 40),
        )
      ).includes("<mark>"),
    );
    const collections = await html("/library");
    const order = ["/library/bupj", "/library/dn", "/library/mn", "/library/dhp"]
      .map((link) => collections.indexOf(link + '"'));
    assert(order.every((at, i) => at >= 0 && (!i || at > order[i - 1])));
    assert.equal(registry.library.length, registry.records.length);
    assert.equal(registry.library[0].book, "Vin-i");
    assert.match(await html("/library/vol"), /rel="next"/);
    assert.match(await html("/library/vol?page=2"), /rel="prev"/);
    const all = await json(
      "/search.json?q=dhamma&category=&work=&volume=&edition=&collection=",
    );
    assert(all.partial && all.next && all.hits.length);
    const english = await json("/search.json?q=feelings");
    assert(english.hits.some((h) => h.lang === "en"));
    await get("/search.json?q=!!!", 400);
    const continuation = new URL(all.next);
    await get(continuation.pathname + continuation.search);
    const oldPage = "/open?book_id=annya_vi_01&page_number=1&selected_text=";
    assert.equal(
      (
        await get(oldPage + encodeURIComponent("Sammajjanī padīpo"), 302)
      ).headers.get("location"),
      "/read/bupm#p5-1",
    );
    await get(oldPage + "Uposathassa", 404);
    const search = await json(
      "/search.json?lang=en&work=mn10&q=feelings&limit=1",
    );
    assert(search.hits.length === 1 && search.next);
    const more = new URL(search.next);
    const second = await json(more.pathname + more.search);
    assert.notEqual(search.hits[0].id, second.hits[0].id);
    await get((more.pathname + more.search).replace("feelings", "form"), 409);
    await get("/search/advanced?q=truth&collection=sn&lang=en&in=passages");
    for (const path of [
      "/llms.txt",
      "/robots.txt",
      "/.well-known/api-catalog",
      "/openapi.json",
      "/.well-known/apple-app-site-association",
      "/library",
      "/library/mn",
      "/search.md?q=metta",
      "/api/v1/resolve?ref=MN%20101",
    ])
      await get(path);
    console.log("Verified search, legacy, selection and discovery");
    browser = await chromium.launch();
    const preview = await browser.newPage({ serviceWorkers: "block" });
    await preview.route("**/*", (r) =>
      r.request().url().startsWith(base + "/") && r.request().resourceType() !== "script"
        ? r.continue() : r.abort(),
    );
    await preview.goto(base + "/read/mn10");
    for (const width of [632, 1512]) {
      await preview.setViewportSize({ width, height: 757 });
      const gap = await preview.evaluate(() => {
        const bottom = (selector) => document.querySelector(selector).getBoundingClientRect().bottom;
        return bottom("#preview header") - bottom("#preview .tools");
      });
      assert.equal(gap, 0);
      assert.equal(await preview.locator(".titled h1").innerText(), "MN 10");
      assert.equal(await preview.locator(".reader-library").isVisible(), width === 1512);
    }
    await preview.setViewportSize({ width: 390, height: 844 });
    await preview.evaluate(() => {
      const tab = { trail: [{ at: "M-i:280:1", searching: false }], index: 0 };
      sessionStorage.setItem("tpr.trail", JSON.stringify({ tabs: Array(12).fill(tab), selected: 0 }));
    });
    await preview.reload();
    const tabs = preview.locator('.phone-nav [data-tool="tabs"]');
    assert.equal(await tabs.innerText(), "12");
    const badge = await tabs.locator("span").boundingBox();
    assert.equal(badge.height, 26);
    assert.ok(badge.width > 26);
    await tabs.click();
    assert.equal(await preview.locator("#preview").getAttribute("data-intent"), "tabs");
    await preview.goto(base + "/read/mn10?from=p313-1");
    assert.equal(await tabs.innerText(), "13");
    await preview.close();
    for (const width of [320, 390, 632, 820, 1100, 1440])
      await checkOpening(browser, base, width);
    await checkOpening(browser, base, 390, 95);
    await checkOpening(browser, base, 390, 0, "/read/mn10?primary=en&secondary=zh");
    await checkOpening(browser, base, 1200, 0, "/read/mn10?primary=en&secondary=zh&layout=columns");
    await checkOpening(browser, base, 390, 0, "/read/mn10/en");
    await checkOpening(browser, base, 1440, 0, "/read/mn10/en");
    await checkLongVolume(browser, base, registry.byBook.get("Dhp-a")[0], registry);
    for (const path of [
      target,
      "/read/mn101?primary=en&secondary=zh#" + hit.id,
      "/read/chanting/safeguards#p55-1",
      "/read/dn1?primary=de&secondary=ja#p101-1",
    ]) {
      const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
        serviceWorkers: "block",
      });
      // Capture the outbound URI without launching an installed application.
      await page.addInitScript(() => {
        window.open = (value) => {
          window.tprOutbound = value;
          return null;
        };
      });
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.route("**/*", (r) =>
        r
          .request()
          .url()
          .startsWith(base + "/") && !r.request().url().includes("/api/")
          ? r.continue()
          : r.abort(),
      );
      await page.goto(base + path, { waitUntil: "domcontentloaded" });
      const id = path.split("#")[1];
      assert.equal(await page.locator(".destination").getAttribute("id"), id);
      const appUrl = new URL(
        await page.locator("#open-app").getAttribute("href"),
      );
      assert.equal(appUrl.protocol, "tpr.pali.tools:");
      assert.equal(appUrl.host, "open");
      assert.equal(
        new URL(appUrl.searchParams.get("tpr_path"), base).hash,
        "#" + id,
      );
      assert(Number(appUrl.searchParams.get("page_number")) > 0);
      if (path.startsWith("/read/mn101")) {
        assert.equal(appUrl.searchParams.get("book_id"), "mula_ma_03");
        assert.equal(appUrl.searchParams.get("page_number"), "9");
      }
      if (path.startsWith("/read/chanting/")) {
        assert.equal(
          appUrl.searchParams.get("book_id"),
          "annya_chant_safeguards",
        );
        assert(
          Buffer.from(appUrl.searchParams.get("selected_text"), "base64")
            .toString()
            .trim().length > 0,
        );
      }
      if (path === target)
        assert.equal(await page.locator("article mark").count(), 1);
      await page.waitForFunction(
        () => performance.getEntriesByName("reader-target-visible").length,
      );
      await page.waitForTimeout(500);
      assert.equal(new URL(page.url()).hash, "#" + id);
      const at = await page.evaluate(() => {
        const s = JSON.parse(sessionStorage.getItem("tpr.trail"));
        const tab = s.tabs[s.selected];
        return tab.trail[tab.index].at;
      });
      assert(at.endsWith(":" + id.slice(1).replace("-", ":")), at);
      if (path.startsWith("/read/mn101?primary=en")) {
        // Locate the app action by its label so menu changes cannot retarget it.
        await page.evaluate(() => document.querySelector("flt-semantics-placeholder")?.click());
        await page.mouse.click(353, 819);
        const openApp = page.getByRole("button", { name: /Open in app/ });
        await openApp.waitFor();
        assert.equal(await page.getByRole("button", { name: /Create clip/ }).count(), 0);
        const box = await openApp.boundingBox();
        const bookmarks = await page.getByRole("button", {
          name: "Bookmarks", exact: true,
        }).boundingBox();
        assert.ok(box.y < bookmarks.y, "Open in app precedes Bookmarks");
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await page.waitForFunction(() => window.tprOutbound, null, {
          timeout: 5000,
        });
        const opened = new URL(await page.evaluate(() => window.tprOutbound));
        assert.equal(opened.protocol, "tpr.pali.tools:");
        assert.equal(opened.host, "open");
        for (const field of ["book_id", "page_number", "selected_text"]) {
          assert.equal(
            opened.searchParams.get(field),
            appUrl.searchParams.get(field),
          );
        }
        const precise = new URL(opened.searchParams.get("tpr_path"), base);
        assert.equal(precise.hash, "#" + id);
        assert.equal(precise.searchParams.get("secondary"), "zh");
      }
      assert.deepEqual(errors, []);
      console.log("Flutter", path, at);
      await page.close();
    }
  } finally {
    await browser?.close();
    await mf.dispose();
  }
}
test().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
