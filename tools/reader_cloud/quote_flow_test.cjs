// Exercise sharing in an isolated browser. Block writes to APIs, clipboard and OS share targets.
const { Miniflare } = require("../audio/node_modules/miniflare");
const fs = require("fs");
const assert = require("node:assert/strict");
const mf =
  process.env.TPR_QUOTE_LIVE === "1"
    ? null
    : new Miniflare({
        modules: true,
        scriptPath: "build/reader-routes.mjs",
        compatibilityDate: "2026-08-06",
        compatibilityFlags: ["nodejs_compat"],
        d1Databases: ["SHARES"],
        r2Buckets: ["SHARE_BUCKET"],
        bindings: { SHARE_WRITES: "on" },
        outboundService: async()=>new Response(null,{status:503}),
        ratelimits: {
          SHARE_LIMIT: { namespace_id: "1", simple: { limit: 30, period: 60 } },
        },
        serviceBindings: {
          ASSETS: async (req) => {
            let path = new URL(req.url).pathname;
            const file =
              "build/observability-release" +
              (path === "/" ? "/index.html" : path);
            if (!fs.existsSync(file))
              return new Response("invalid", { status: 404 });
            return new Response(fs.readFileSync(file), {
              headers: {
                "content-type": path.endsWith(".js")
                  ? "text/javascript"
                  : path.endsWith(".wasm")
                    ? "application/wasm"
                    : path.endsWith(".html")
                      ? "text/html"
                      : path.endsWith(".css")
                        ? "text/css"
                        : "application/octet-stream",
              },
            });
          },
        },
      });
const { chromium } = require("../narration-admin/node_modules/playwright");
(async () => {
  const b = await chromium.launch();
  try {
    const p = await b.newPage({
      viewport: { width: 1512, height: 900 },
      colorScheme: "dark",
      serviceWorkers: "block",
    });
    const base = mf
      ? (await mf.ready).origin
      : "https://tipitakapalireader.org";
    const origins = new Set([base]);
    if (!mf) origins.add("https://palireader.org");
    if (mf) {
      const db = await mf.getD1Database("SHARES");
      const schema = fs
        .readFileSync("tools/sharing/schema.sql", "utf8")
        .replace(/^--.*$/gm, "")
        .replace(/\s+/g, " ")
        .replaceAll(/; (?=CREATE)/g, ";\n")
        .trim();
      await db.exec(schema);
    }
    await p.route("**/*", async (r) => {
      const url = new URL(r.request().url());
      if (
        mf &&
        url.origin === base &&
        url.pathname === "/api/v1/share-preview"
      ) {
        const origin = "https://tipitakapalireader.org";
        const result = await mf.dispatchFetch(origin + url.pathname, {
          method: "POST",
          headers: { origin, "content-type": "application/json" },
          body: r.request().postData(),
        });
        return r.fulfill({
          status: result.status,
          contentType: "application/json",
          body: await result.text(),
        });
      }
      return ["GET", "HEAD"].includes(r.request().method()) &&
        origins.has(url.origin) && !url.pathname.includes("/api/")
        ? r.continue()
        : r.abort();
    });
    await p.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: async (text) => (window.copied = text) },
      });
      Object.defineProperty(navigator, "canShare", { value: () => true });
      Object.defineProperty(navigator, "share", {
        value: async (data) => (window.shareText = data.text),
      });
    });
    p.on("pageerror", (e) => console.log("page error", e.message));
    p.on("console", (m) => {
      if (m.text().includes("Exception caught"))
        console.log(m.text().slice(0, 200));
    });
    const wait = (ms) => p.waitForTimeout(ms);
    const go = async (path, timeout = 16000) => {
      const response = await p.goto(new URL(path, base).href, {
        waitUntil: "domcontentloaded",
      });
      assert.equal(response.status(), 200);
      await p.waitForFunction(
        () => performance.getEntriesByName("reader-target-visible").length,
        null,
        { timeout },
      );
      await wait(800);
      return response;
    };
    const shot = async (name) => {
      await p.screenshot({ path: "build/flow-" + name + ".png" });
      console.log(
        name,
        await p
          .locator("button[aria-label]")
          .evaluateAll((els) => els.map((e) => e.ariaLabel)),
      );
    };
    const click = async (name) => {
      await p
        .locator('button[aria-label="' + name + '"]')
        .click({ timeout: 2000 });
      await wait(450);
    };
    const select = async () => {
      await p.mouse.move(600, 460);
      await p.mouse.down();
      await p.mouse.move(830, 460, { steps: 20 });
      await p.mouse.up();
      await wait(450);
    };
    await go("/read/mn10");
    await select();
    await shot("auto");
    assert.deepEqual(
      await p
        .locator("button[aria-label]")
        .evaluateAll((els) => els.map((e) => e.ariaLabel)),
      [
        "Share",
        ...((await p.evaluate(() => window.tprOpenClip != null))
          ? ["Clip"]
          : []),
        "Copy quote",
        "Copy link",
        "Highlight",
        "More",
      ],
    );
    if (mf && (await p.evaluate(() => !!window.tprOpenClip))) {
      await click("Clip");
      const dlg = p.getByRole("dialog", { name: "Create a clip" });
      // The local narration endpoint is offline. A silent clip must be deliberate.
      await dlg.getByText("Use silent clip").waitFor({ timeout: 10000 });
      assert.ok(await dlg.getByText("Create public link").isDisabled());
      await dlg.getByText("Compare with my selection").click();
      const comparison = await dlg.locator(".clip-compare p").allTextContents();
      assert.ok(comparison[0].length && comparison[1].includes(comparison[0]));
      await dlg.getByText("Use silent clip").click();
      await dlg.getByText(/Reading clip · No audio/).waitFor({ timeout: 10000 });
      await dlg.getByRole("button", { name: "Play", exact: true }).click();
      await dlg.locator(".spoken").first().waitFor({ timeout: 4000 });
      await dlg.getByRole("button", { name: "Pause", exact: true }).click();
      await dlg.getByRole("button",{name:"Add next line"}).click();
      await dlg.getByRole("button",{name:"Remove last line"}).waitFor();
      await dlg.getByRole("button",{name:"Remove last line"}).click();
      await dlg.getByText("Create public link").waitFor();
      await dlg.getByText("Share exact quote").click();
      const exact = await p.evaluate(() => window.shareText);
      assert.match(exact, /\n\nMN 10 · /);
      assert.doesNotMatch(exact, /https?:\/\//);
      await p.keyboard.press("Escape");
      await dlg.waitFor({ state: "detached", timeout: 2500 });
      await select();
    }
    await p.mouse.click(715, 460, { button: "right" });
    await wait(450);
    await shot("right");
    await click("Copy quote");
    const copied = await p.evaluate(() => window.copied);
    const url = new URL(copied.split("\n").at(-1));
    assert.equal(url.origin, "https://palireader.org");
    assert(copied.includes("MN 10 ·"));
    await select();
    await click("Share");
    assert.equal(await p.evaluate(() => window.shareText), copied);
    const target = url.pathname + url.search + url.hash;
    await go(mf ? target : url.href);
    assert.equal(url.searchParams.get("via"), "share");
    url.searchParams.delete("via");
    assert.equal(p.url(), base + url.pathname + url.search + url.hash);
    await shot("open");
    async function previewHighlight(x, y) {
      const request = p.waitForRequest(r => r.url().endsWith("/api/v1/share-preview"), {timeout:5000});
      await p.mouse.click(x,y);
      const payload=(await request).postDataJSON();
      assert.deepEqual(payload,{work:"mn10",ids:["p281-1"],languages:["pi"]});
      const dlg=p.getByRole("dialog",{name:"Create a clip"});
      await dlg.locator(".play-toggle").waitFor({timeout:10000});
      assert.doesNotMatch(await dlg.innerText(),/A private thought/);
      assert.equal(await dlg.getByText("Create public link").isDisabled(),true);
      await p.keyboard.press("Escape");
      await dlg.waitFor({state:"detached"});
      await wait(450);
    }
    if (mf && await p.evaluate(()=>!!window.tprOpenClip)) {
      await previewHighlight(745,254);
    }
    assert.equal(
      await p.evaluate(
        () =>
          (localStorage.getItem("flutter.reader.saved.v1") &&
            JSON.parse(
              JSON.parse(localStorage.getItem("flutter.reader.saved.v1")),
            ).length) ||
          0,
      ),
      0,
    );

    const getMark = () =>
      p.evaluate(
        () =>
          JSON.parse(
            JSON.parse(localStorage.getItem("flutter.reader.saved.v1")),
          )[0],
      );
    await p.mouse.click(610, 253);
    await p.mouse.move(200, 195);
    await wait(600);
    await shot("keep");
    const mark = await getMark();
    assert.equal(mark.kind, "Highlight");
    assert.equal(mark.excerpt, copied.split("\n")[0]);
    await p.mouse.click(880, 788);
    await wait(500);
    await shot("note");

    await p.keyboard.type("A private thought");
    await p.mouse.click(940, 517);
    await wait(650);
    await shot("noted");
    const note = await getMark();
    assert.equal(note.note, "A private thought");
    assert.deepEqual(mark.spans, note.spans);
    await go("/read/mn10");
    await p.mouse.move(691, 456);
    await wait(820);
    await shot("hover");
    await p.mouse.click(691, 456);
    await wait(500);
    await shot("tap");
    if (mf && await p.evaluate(()=>!!window.tprOpenClip)) {
      await previewHighlight(817,489);
      await p.mouse.click(691,456);
      await wait(500);
    }
    await p.evaluate(() => (window.shareText = undefined));
    await p.mouse.click(925, 489);
    await wait(550);
    assert.equal(
      await p.evaluate(() =>
        window.shareText.split("\n").slice(0, -1).join("\n"),
      ),
      copied.split("\n").slice(0, -1).join("\n"),
    );
    console.log("Private note excluded");
    if (mf && await p.evaluate(() => !!window.tprOpenClip)) {
      // Clip selection uses passage IDs independently of the outgoing URL.
      await go("/read/vol/dhp-a-4468702d61~1?from=p40-1#p40-1", 85000);
      await wait(900);
      await p.mouse.move(583, 294);
      await p.mouse.down();
      await p.mouse.move(673, 839, { steps: 20 });
      await p.mouse.up();
      await wait(700);
      const pending = p.waitForRequest(
        r => r.url().endsWith("/api/v1/share-preview"), { timeout: 8000 });
      await click("Clip");
      const ids = ["p40-1","p41-1","p42-1","p42-2","p43-1","p43-2","p43-3"];
      assert.deepEqual((await pending).postDataJSON(), {
        work: "vol/dhp-a-4468702d61~1", ids, languages: ["pi","en"]
      });
      const rows = p.locator("dialog.tpr-composer article p");
      await rows.last().waitFor({state:"attached"});
      assert.deepEqual(
        await rows.evaluateAll(ps=>ps.map(p=>p.dataset.passage)),
        ids.flatMap(id=>[id,id]),
      );
      console.log("Seven commentary lines preserved through drag and Clip");
    }
    {
      // The spaced source quotes contract on screen at both ends of verse 290.
      await p.setViewportSize({ width: 1512, height: 1950 });
      await go("/read/vol/dhp-a-4468702d61~1?via=share#p3848-1", 85000);
      await wait(900);
      await p.mouse.move(534, 294);
      await p.mouse.down();
      await p.mouse.move(1231, 1125, { steps: 20 });
      await p.mouse.up();
      await wait(700);
      await click("Copy link");
      const link = new URL(await p.evaluate(() => window.copied));
      const expected = ["p3848-1", "p3849-1", "p3850-1", "p3850-2",
        "p3850-3", "p3850-4", "p3851-1"].flatMap(id => [id + ":pi", id + ":en"]);
      const spans = link.searchParams.get("sel").split(",");
      assert.deepEqual(spans.map(s => s.split(":").slice(0, 2).join(":")), expected);
      const destination = mf ? link.pathname + link.search + link.hash : link.href;
      const html = await (await go(destination, 85000)).text();
      const marked = await p.evaluate(source => {
        const doc = new DOMParser().parseFromString(source, "text/html");
        return [...doc.querySelectorAll("article mark")].map(m => m.textContent);
      }, html);
      assert.equal(marked.length, 14);
      assert.match(marked[0], /Mattāsukhapariccāgā/);
      assert.equal(new URL(p.url()).searchParams.get("sel"), spans.join(","));
      console.log("Seven commentary pairs preserved through Copy link and reopen");
    }
  } finally {
    await b.close();
    if (mf) await mf.dispose();
  }
})();
