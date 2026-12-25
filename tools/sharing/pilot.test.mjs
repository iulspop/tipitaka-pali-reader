import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { hash, importPack, definition, verify } from "./catalog.mjs";
import { serve, drain } from "./worker.mjs";
const require = createRequire(import.meta.url);
const { Miniflare } = require("../audio/node_modules/miniflare");
const { chromium } = require("../narration-admin/node_modules/playwright");
const file = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const host = "https://tipitakapalireader.org",
  key = "a".repeat(32);
async function fixture(t) {
  const mf = new Miniflare({
    modules: true,
    script: "export default {fetch(){return new Response('offline')}}",
    d1Databases: ["SHARES"],
    r2Buckets: ["SHARE_BUCKET"],
  });
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("SHARES"),
    bucket = await mf.getR2Bucket("SHARE_BUCKET");
  const schema = file("schema.sql")
    .replace(/^--.*$/gm, "")
    .replace(/\s+/g, " ")
    .replaceAll(/; (?=CREATE)/g, ";\n")
    .trim();
  await db.exec(schema);
  const env = {
    SHARES: db,
    SHARE_BUCKET: bucket,
    SHARE_LIMIT: { limit: async () => ({ success: true }) },
    SHARE_WRITES: "on",
  };
  const jobs = [];
  const get = (path, options) =>
    serve(new Request(new URL(path, host), options), env, {
      waitUntil: (p) => jobs.push(p),
    });
  const flush = async () => {
    await Promise.all(jobs);
    await drain(env);
  };
  const bytes = new TextEncoder().encode("inert bytes for transport only");
  const assets = { poster: bytes, audio: bytes };
  const sha = await hash(bytes);
  const p = {
    title: "Test · Chapter one",
    disclosure: "Test only",
    work: "mn10",
    edition: "vri",
    script: "Latn",
    credit: "Example <credit>",
    review: "1",
    pack: "test-1",
    rows: [
      { id: "p281-1", lang: "pi", text: "Paṭhama", revision: "a".repeat(40) },
      {
        id: "p281-1",
        lang: "en",
        text: "First line",
        revision: "b".repeat(40),
      },
    ],
    rights: {
      text: true,
      hosted: true,
      unbrandedHosting: true,
      card: true,
      art: true,
      font: true,
    },
    poster: {
      sha,
      size: bytes.length,
      width: 1200,
      height: 630,
      renderer: "test",
      font: "test",
      alt: "Fixture",
    },
    audio: {
      sha,
      size: bytes.length,
      plan: "test",
      voice: "test",
      model: "test",
      recorded: "fixture",
      providerPlan: "test",
      credit: "PRIVATE-PROVIDER",
      rate: 48000,
      samples: 480000,
      cues: [
        {
          row: 1,
          group: 4,
          source: sha,
          start: 0,
          end: 480000,
          cut: 0,
          decoded: 480000,
        },
      ],
    },
  };
  const receipt = {
    reviewer: "test",
    date: "test",
    evidence: "PRIVATE-NOTE",
    contributors: "test",
    context: "test",
    pronunciation: "test",
  };
  const pack = async (p) => ({
    ...definition(p, "clip"),
    template: await importPack(db, bucket, p, receipt, assets),
  });
  const body = await pack(p);
  const post = (data = body, token = key, origin = host) =>
    get("/api/v1/shares", {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        "idempotency-key": token,
      },
      body: JSON.stringify(data),
    });
  return { get, post, flush, db, env, p, pack, body, bucket, sha };
}
test("concurrent claim, capability, range, replay, correction and withdrawal", async (t) => {
  const { get, post, flush, db, env, p, body, pack, sha } = await fixture(t);
  assert.equal(await get("/read/mn10"), null);
  assert.equal((await post(body, key, "https://other.example")).status, 403);
  assert.equal((await post({ ...body, note: "PRIVATE-NOTE" })).status, 422);
  assert.equal((await post({ ...body, text: "x".repeat(9000) })).status, 413);
  assert.throws(() => verify({ ...p, rights: { text: true } }));
  assert.throws(() => verify({ ...p, audio: { ...p.audio, samples: 481000 } }));
  const [a, b] = await Promise.all([post(), post(body, "b".repeat(32))]);
  for (const r of [a, b])
    assert.ok([200, 201, 202].includes(r.status), "response " + r.status);
  await flush();
  const issued = await (await post()).json();
  assert.match(issued.url, /^https:\/\/palireader.org\/c\/[\w-]{22}$/);
  const path = new URL(issued.url).pathname,
    ref = path.slice(3);
  const poll = "/api/v1/share-jobs/" + ref;
  assert.equal((await get(poll)).status, 404);
  assert.equal(
    (await get(poll, { headers: { authorization: "Bearer " + key } })).status,
    200,
  );
  assert.equal(
    (await db.prepare("SELECT COUNT(*) AS n FROM publications").first()).n,
    2,
  );
  assert.equal((await post({ ...body, kind: "quote" })).status, 409);
  const player = await get(path);
  assert.equal(player.headers.get("vary"), "Accept");
  const html = await player.text();
  for (const [suffix, type] of [[".md", "text/markdown"], [".json", "application/json"]]) {
    const url = host + path + suffix;
    assert.ok(html.includes(`rel="alternate" type="${type}" href="${url}"`));
    assert.ok(player.headers.get("link").includes(`<${url}>; rel="alternate"; type="${type}"`));
    const direct = await get(path + suffix, { headers: { accept: "text/html" } });
    const negotiated = await get(path, { headers: { accept: type + ", */*" } });
    const head = await get(path + suffix, { method: "HEAD" });
    for (const res of [direct, negotiated, head]) {
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("content-type"), type + "; charset=utf-8");
      assert.equal(res.headers.get("x-robots-tag"), "noindex");
      assert.match(res.headers.get("cache-control"), /no-store/);
    }
    assert.equal(head.body, null);
    const text = await direct.text();
    assert.equal(await negotiated.text(), text);
    assert.doesNotMatch(text, /PRIVATE|share-media|providerPlan|rights|review|<script/);
    if (suffix === ".json") {
      const data = JSON.parse(text);
      assert.equal(data.url, host + path);
      assert.equal(data.work, "mn10");
      assert.equal(new URL(data.context).hash, "#p281-1");
      assert.deepEqual(data.rows, p.rows);
    } else {
      assert.match(text, /^# Test · Chapter one/);
      assert.match(text, /## p281-1\n\n\*\*pi\*\* Paṭhama\n\n\*\*en\*\* First line/);
      assert.match(text, /\[Read in context\]\(https:\/\/tipitakapalireader.org\/read\/mn10/);
    }
  }
  for (const [accept, expected] of [
    ["*/*", "text/html"],
    ["text/html,application/xhtml+xml,image/avif,*/*;q=0.8", "text/html"],
    ["application/json;q=0.3, text/markdown;q=0.5, text/html", "text/html"],
    ["text/markdown;q=0, */*", "text/html"],
    ["TEXT/MARKDOWN; charset=utf-8, text/html;q=0.5", "text/markdown"],
    ["application/json, text/markdown;q=0.9", "application/json"],
  ]) {
    const res = await get(path, { method: "HEAD", headers: { accept } });
    assert.equal(res.headers.get("content-type"), expected + "; charset=utf-8");
    assert.equal(res.body, null);
  }
  assert.equal((await get(path, { headers: { accept: "*/*;q=0" } })).status, 406);
  assert.equal((await get("/c/" + issued.quote + ".md")).status, 404);
  assert.equal((await get(path + ".xml")).status, 404);
  assert.match(html, /First line/);
  assert.match(html, /&lt;credit&gt;/);
  for (const document of [
    html,
    await (await get("/q/" + issued.quote)).text(),
  ]) {
    assert.match(document, /<meta name="author"/);
    assert.doesNotMatch(
      document,
      /<footer|About this passage|Help improve TPR/,
    );
  }
  assert.doesNotMatch(html, /PRIVATE-NOTE|PRIVATE-PROVIDER|flutter_bootstrap/);
  assert.match(html, /via=clip/);
  assert.match(html, /og:image:alt/);
  assert.doesNotMatch(await (await get("/q/" + issued.quote)).text(), /<audio/);
  const media = "/share-media/" + ref + "/" + sha + "/";
  assert.equal((await get(media + "audio", { method: "HEAD" })).status, 200);
  const range = await get(media + "audio", { headers: { range: "bytes=1-3" } });
  assert.equal(range.status, 206);
  assert.equal(await range.text(), "ner");
  assert.equal(
    (await get(media + "audio", { headers: { range: "bytes=99-" } })).status,
    416,
  );
  const patched = structuredClone(p);
  patched.rows[1].text = "Changed";
  patched.rows[1].revision = "c".repeat(40);
  const next = await pack(patched);
  await post(next, "c".repeat(32));
  await flush();
  assert.notEqual(
    (await (await post(next, "c".repeat(32))).json()).url,
    issued.url,
  );
  assert.match(await (await get(path)).text(), /First line/);
  assert.match(await (await get(path + ".md")).text(), /First line/);
  await db
    .prepare("INSERT INTO decisions VALUES(?,?,?,?,?,?)")
    .bind(issued.quote, "test", "private", "retire", null, Date.now())
    .run();
  for (const url of [
    path,
    path + ".md",
    path + ".json",
    "/q/" + issued.quote,
    media + "poster",
    media + "audio",
  ]) {
    for (const opts of [
      {},
      { method: "HEAD" },
      { headers: { range: "bytes=0-3" } },
      { headers: { "if-none-match": '"' + sha + '"' } },
    ])
      assert.equal((await get(url, opts)).status, 410);
  }
  env.SHARE_WRITES = "off";
  assert.equal((await post()).status, 403);
});
test("withdrawn clip loses private preview too while text remains available", async (t) => {
  const { db, post, flush, get, body } = await fixture(t);
  const preview = (data) =>
    get("/api/v1/share-preview", {
      method: "POST",
      headers: { origin: host, "content-type": "application/json" },
      body: JSON.stringify({ work: body.work, ...data }),
    });
  const listen = () => preview({ listen: body.template });
  assert.equal((await listen()).status, 200);
  await post();
  await flush();
  const { url, quote } = await (await post()).json();
  await db
    .prepare("INSERT INTO decisions VALUES(?,?,?,?,?,?)")
    .bind(
      new URL(url).pathname.slice(3),
      "test",
      "private",
      "retire",
      null,
      Date.now(),
    )
    .run();
  assert.equal((await listen()).status, 404);
  for (const ext of [".md", ".json"])
    assert.equal((await get(new URL(url).pathname + ext)).status, 410);
  assert.equal((await get("/q/" + quote)).status, 200);
  assert.equal((await post()).status, 410);
  const options = await (await preview({ ids: ["p281-1"] })).json();
  assert.deepEqual(
    options.choices.map((c) => c.request.kind),
    ["quote"],
  );
  await db
    .prepare("INSERT INTO decisions VALUES(?,?,?,?,?,?)")
    .bind(quote, "test", "private", "retire", null, Date.now())
    .run();
  assert.deepEqual(
    (await (await preview({ ids: ["p281-1"] })).json()).choices,
    [],
  );
});
test("expired final lease cannot start a fourth attempt", async (t) => {
  const { db, post, flush, env } = await fixture(t);
  const real = env.SHARE_BUCKET;
  env.SHARE_BUCKET = { get: async () => null };
  await post();
  await flush();
  await db.prepare("UPDATE jobs SET attempts=3,lease=0 WHERE finished=0").run();
  env.SHARE_BUCKET = real;
  await flush();
  assert.equal((await post()).status, 503);
  assert.equal(
    (
      await db
        .prepare(
          "SELECT count(*) AS n FROM jobs WHERE attempts=3 AND finished=1 AND error='lease_expired'",
        )
        .first()
    ).n,
    2,
  );
});
test("interrupted write can recover without making a partial clip public", async (t) => {
  const { post, db, get, bucket, env, flush } = await fixture(t);
  let once = true;
  env.SHARE_BUCKET = {
    get: (k) => bucket.get(k),
    async put(...args) {
      await bucket.put(...args);
      if (once) {
        once = false;
        throw Error("crash");
      }
    },
  };
  await post();
  await flush();
  const { id } = await db
    .prepare("SELECT id FROM publications WHERE kind='clip'")
    .first();
  assert.equal((await get("/c/" + id)).status, 404);
  await db.prepare("UPDATE jobs SET lease=0 WHERE finished=0").run();
  await flush();
  assert.equal((await get("/c/" + id)).status, 200);
});
test("private mobile editor, explicit creation, cancellation, visible playback and focus", async (t) => {
  const { get, db, flush, p, pack } = await fixture(t);
  const second = structuredClone(p);
  second.rows.forEach((r) => (r.id = "p281-2"));
  await pack(second);
  const both = structuredClone(p);
  both.rows.push(...second.rows);
  both.audio.cues[0].end = 240000;
  both.audio.cues.push({
    ...p.audio.cues[0],
    start: 240000,
    cut: 240000,
    row: 3,
  });
  await pack(both);
  const previews = await (
    await get("/api/v1/share-preview", {
      method: "POST",
      headers: { origin: host, "content-type": "application/json" },
      body: JSON.stringify({ work: "mn10", ids: ["p281-1"] }),
    })
  ).text();
  assert.doesNotMatch(previews, /PRIVATE-PROVIDER|PRIVATE-NOTE|providerPlan/);
  assert.match(previews, /English/);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 320, height: 690 },
    reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    // This fixture deliberately uses inert bytes. Drive readiness separately
    // from the real codec checks in cache-review.test.mjs.
    Object.defineProperty(HTMLMediaElement.prototype, "src", {
      set() {
        window.preview = this;
      },
    });
    window.calls = [];
    window.tprObserve = (...args) => {
      calls.push(args);
      return "1";
    };
    navigator.share = async (payload) => {
      window.shared = payload;
      throw new DOMException("dismissed", "AbortError");
    };
  });
  await page.route("**/*", async (route) => {
    const r = route.request(),
      p = new URL(r.url()).pathname;
    if (p === "/")
      return route.fulfill({
        contentType: "text/html",
        body: '<link rel="stylesheet" href="/sharing.css"><button id="open">Clip</button><script src="/sharing.js"></script>',
      });
    if (
      p === "/sharing.js" ||
      p === "/sharing.css" ||
      p === "/sharing-telemetry.js"
    )
      return route.fulfill({
        contentType: p.endsWith("css") ? "text/css" : "application/javascript",
        body: p.endsWith("css")
          ? file("style.css")
          : p === "/sharing.js"
            ? file("client.js")
            : "",
      });
    const res = await get(p, {
      method: r.method(),
      headers: r.headers(),
      body: r.postData(),
    });
    if (!res) return route.abort();
    await flush();
    return route.fulfill({
      status: res.status,
      headers: Object.fromEntries(res.headers),
      body: Buffer.from(await res.arrayBuffer()),
    });
  });
  await page.goto(host);
  const open = async () =>
    page.evaluate(() => {
      document.querySelector("#open").focus();
      void tprOpenClip(
        "https://palireader.org/read/mn10?from=p281-1#p281-1",
        "First",
        "selection",
        "First\n\nMN 10 · Chapter one",
      );
    });
  await open();
  const create = page.getByText("Create public link");
  await create.waitFor({ timeout: 5000 });
  await page.getByRole("checkbox", {name:"Include the extra text in this clip"}).waitFor({timeout:3000});
  const compare=page.getByText("Compare with my selection");
  await compare.click();
  assert.deepEqual(await page.locator(".clip-compare p").allTextContents(),["First","Paṭhama\nFirst line"]);
  await compare.click();
  await page.getByText("Share exact quote").click();
  assert.equal(
    await page.evaluate(() => window.shared.text),
    "First\n\nMN 10 · Chapter one",
  );
  for (const [label, first] of [
    ["Add next line", 1],
    ["Remove first line", 2],
    ["Add previous line", 1],
    ["Remove last line", 1],
  ]) {
    await page.getByRole("button", { name: label }).click({ timeout: 3500 });
    assert.equal(
      await page.locator("article p").first().getAttribute("data-passage"),
      "p281-" + first,
    );
    assert.equal(await page.locator("article p:visible").count(), 2);
    if(first===2) assert.equal(await page.getByRole("checkbox",{name:"Use the passage shown in the preview"}).count(),1);
  }
  assert.ok(await create.isDisabled());
  await page.keyboard.press("Escape");
  await page.locator(".tpr-composer").waitFor({ state: "detached" });
  await page.waitForFunction(() => document.activeElement?.id === "open");
  assert.equal(
    (await db.prepare("SELECT count(*) AS n FROM publications").first()).n,
    0,
  );
  await page.evaluate((rows)=>{
    void tprOpenClip("https://palireader.org/read/mn10",rows.map(r=>r.text).join("\n"),"library","",{ids:["p281-1","p281-2"],languages:["pi","en"]});
  },both.rows);
  await page.getByRole("button",{name:"Remove last line"}).click({timeout:4000});
  await page.getByText("This clip includes 1 of your 2 selected lines.").waitFor({timeout:3000});
  assert.equal(await page.getByRole("checkbox",{name:"Use only the part shown in this clip"}).count(),1);
  await page.keyboard.press("Escape");
  await page.locator(".tpr-composer").waitFor({state:"detached"});
  await open();
  await page.locator("input[type=checkbox]").check();
  await page.waitForFunction(() => window.preview?.isConnected);
  assert.ok(await create.isDisabled());
  await page.evaluate(() => window.preview.onerror());
  assert.ok(await create.isDisabled());
  assert.ok(await page.getByText(/Preview unavailable/).isVisible());
  await page.evaluate(() => {
    Object.defineProperty(window.preview, "duration", { value: 10 });
    window.preview.onloadedmetadata();
  });
  await create.click();
  await page.getByText("Share clip").click({ timeout: 8000 });
  assert.ok(await page.getByText("Copy link").isVisible());
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (t) => (window.copied = t) },
    }),
  );
  const copy = page.locator(".copy-control");
  await copy.click();
  await page.getByText("Copied", { exact: true }).waitFor();
  const original = await copy.boundingBox();
  assert.ok(await page.evaluate(() => window.copied === window.shared.url));
  await copy.click();
  await page
    .getByRole("button", { name: "Copy link", exact: true })
    .waitFor({ timeout: 3500 });
  assert.deepEqual(await copy.boundingBox(), original);
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => {
      throw Error("denied");
    };
  });
  await copy.click();
  await page.getByText(/Copy this link manually/).waitFor();
  const { id } = await db
    .prepare("SELECT id FROM publications WHERE kind='clip'")
    .first();
  await page.goto(host + "/c/" + id);
  await page.evaluate(() => {
    const a = document.querySelector("audio");
    let now = 0,
      t = 0;
    Object.defineProperties(a, {
      currentTime: { get: () => t },
      duration: { value: 10 },
    });
    performance.now = () => now;
    const event = (name) => a.dispatchEvent(new Event(name));
    const advance = (n) => {
      t = n;
      now += 2000;
      event("timeupdate");
    };
    event("play");
    event("playing");
    advance(2);
    t = 8;
    event("seeking");
    event("seeked");
    advance(10);
    t = 0;
    event("seeking");
    event("seeked");
    advance(2);
    if (calls.some((c) => c[1] === "clip.engaged")) throw Error("seek counted");
    advance(4);
    advance(6);
    advance(8);
  });
  const calls = await page.evaluate(() => calls);
  assert.equal(calls.filter((c) => c[1] === "clip.play").length, 0);
  assert.equal(JSON.parse(calls.find((c) => c[1] === "clip.started")[2]).entry_point, "direct");
  assert.equal(calls.filter((c) => c[1] === "clip.complete").length, 1);
  assert.doesNotMatch(
    JSON.stringify(calls),
    new RegExp("PRIVATE-NOTE|First line|" + id),
  );
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  assert.deepEqual(errors, []);
});

test("frozen excerpts survive a translation release and ambiguity declines the highlight", async (t) => {
  const { post, flush, db, p } = await fixture(t);
  await post();
  await flush();
  const { publishedArchive } = require("../reader_cloud/share_archive.cjs");
  const { recoverSelection } = require("../reader_cloud/passage_selector.cjs");
  const rev = p.rows[1].revision;
  const doc = {
    ids: ["p281-1"],
    texts: { en: ["Updated. First line"] },
    revisions: { en: "current" },
  };
  const route = {
    work: { key: p.work },
    from: "p281-1",
    lang: "en",
    options: { src: rev, mark: "0-10" },
  };
  const archive = await publishedArchive(db, doc, route);
  assert.equal(recoverSelection(doc, route, archive).spans[0].left, 9);
  doc.texts.en[0] = "First line. First line.";
  assert.equal(recoverSelection(doc, route, archive).status, "unavailable");
});
test("isolated registry restore preserves approved objects and tombstones", async (t) => {
  const { backup, restore } = await import("./recovery.mjs");
  const one = await fixture(t),
    two = await fixture(t);
  await one.post();
  await one.flush();
  const { url, quote } = await (await one.post()).json(),
    path = new URL(url).pathname;
  await one.db
    .prepare("INSERT INTO decisions VALUES(?,?,?,?,?,?)")
    .bind(path.slice(3), "test", "test", "retired", null, 123)
    .run();
  const map = new Map();
  const vault = {
    put: (key, value) => map.set(key, value),
    get: (key) => new Response(map.get(key)),
  };
  const pin = await backup(one.db, one.bucket, vault);
  await two.db.prepare("DELETE FROM templates").run();
  await restore(two.db, two.bucket, vault, pin);
  assert.equal((await two.get(path)).status, 410);
  assert.equal((await two.get("/q/" + quote)).status, 200);
  assert.equal(
    (await two.get("/share-media/" + quote + "/" + one.sha + "/poster")).status,
    200,
  );
  await assert.rejects(restore(two.db, two.bucket, vault, pin));
});
test("blocked permissions, changed digests, non-English speech and exhausted admission fail closed", async (t) => {
  const { env, post, p, pack, db } = await fixture(t);
  await assert.rejects(
    pack({ ...p, rights: { ...p.rights, unbrandedHosting: false } }),
  );
  const bad = structuredClone(p);
  bad.rows[1].lang = "zh";
  await assert.rejects(pack(bad));
  await assert.rejects(
    pack({ ...p, audio: { ...p.audio, sha: "0".repeat(64) } }),
  );
  await db.prepare("UPDATE templates SET enabled=0").run();
  assert.equal((await post()).status, 403);
  env.SHARE_LIMIT.limit = async () => ({ success: false });
  const limited = await post();
  assert.equal(limited.status, 429);
  assert.ok(limited.headers.has("retry-after"));
  assert.equal(
    (await db.prepare("SELECT COUNT(*) AS n FROM publications").first()).n,
    0,
  );
});
test("reject invalid cached PCM and packet boundaries before invoking any decoder", async () => {
  const { masterPCM, packetPCM } = await import("./prepare.mjs");
  assert.throws(() => masterPCM(Buffer.alloc(12), [], 0));
  assert.throws(() => packetPCM(Buffer.alloc(10), 200, 1));
  const header = Buffer.alloc(968);
  header.writeUInt32LE(500);
  header.write("OggS", 964);
  assert.throws(() => packetPCM(header, 500, 0, () => Buffer.alloc(499 * 4)));
});

// Run locally against ephemeral D1/R2. Inert payloads model transfer size only.
// The emitter has no external service bindings or synthesis credentials.
test("bursts join one job per definition and never publish on media reads", async (t) => {
  const { p, post, flush, get, env, db, bucket } = await fixture(t);
  const n = 24;
  const receipt = {
    reviewer: "fixture",
    date: "fixture",
    evidence: "fixture",
    contributors: "fixture",
    context: "fixture",
    pronunciation: "fixture",
  };
  const definitions = [];
  for (let i = 0; i <= n; i++) {
    const data = structuredClone(p);
    const bytes = Buffer.alloc(250000, i);
    data.audio.sha = await hash(bytes);
    data.audio.size = bytes.length;
    data.audio.cues[0].source = data.audio.sha;
    data.rows[0].id = data.rows[1].id = "p281-" + (i + 2);
    delete data.poster;
    definitions.push({
      ...definition(data, "clip"),
      template: await importPack(db, bucket, data, receipt, { audio: bytes }),
      sha: data.audio.sha,
    });
  }
  let reads = 0,
    writes = 0;
  env.SHARE_BUCKET = {
    get(...args) {
      reads++;
      return bucket.get(...args);
    },
    put(...args) {
      writes++;
      return bucket.put(...args);
    },
  };
  const run = async (items, scenario) => {
    const before = performance.now(),
      puts = writes;
    const results = await Promise.all(
      items.map(async ({ sha, ...body }) => {
        const key = crypto.randomUUID();
        const r = await post(body, key);
        assert.ok([200, 201, 202].includes(r.status));
        return { key, body, sha };
      }),
    );
    await flush();
    for (
      let j = 0;
      j < n &&
      (
        await db
          .prepare("SELECT count(*) AS n FROM jobs WHERE finished=0")
          .first()
      ).n;
      j++
    )
      await drain(env);
    const created = await Promise.all(
      results.map(async ({ key, body, sha }) => {
        const res = await post(body, key);
        assert.equal(res.status, 200);
        const id = new URL((await res.json()).url).pathname.slice(3);
        return { id, sha };
      }),
    );
    assert.equal(
      new Set(created.map((x) => x.id)).size,
      scenario === "hot" ? 1 : n,
    );
    assert.equal(writes - puts, scenario === "hot" ? 1 : n);
    const jobs = await db
      .prepare(
        "SELECT count(*) AS pending FROM jobs WHERE finished=0 OR attempts>1 OR error IS NOT NULL",
      )
      .first();
    assert.equal(jobs.pending, 0);
    const publishMs = performance.now() - before;
    const start = performance.now(),
      cpu = process.cpuUsage(),
      prior = reads;
    const timings = await Promise.all(
      created.map(async ({ id, sha }) => {
        const a = performance.now();
        const route = "/share-media/" + id + "/" + sha + "/audio";
        const page = await get("/c/" + id);
        assert.equal(page.status, 200);
        const range = await get(route, {
          headers: { Range: "bytes=123-3000" },
        });
        assert.equal(range.status, 206);
        assert.equal((await range.arrayBuffer()).byteLength, 2878);
        const full = await get(route);
        assert.equal(await hash(await full.arrayBuffer()), sha);
        return performance.now() - a;
      }),
    );
    const used = process.cpuUsage(cpu);
    const elapsed = performance.now() - start;
    assert.equal(reads - prior, 2 * n);
    assert.equal(writes - puts, scenario === "hot" ? 1 : n);
    timings.sort((a, b) => a - b);
    console.log(scenario, {
      visits: n,
      readyWrites: writes - puts,
      bucketReads: reads - prior,
      publicationBatchMs: Math.round(publishMs),
      readBatchMs: Math.round(elapsed),
      p95VisitMs: Math.round(timings[Math.ceil(0.95 * n) - 1]),
      localNodeCpuMs: Math.round((used.system + used.user) / 1000),
    });
  };
  await run(Array(n).fill(definitions[0]), "hot");
  await run(definitions.slice(1), "cold");
});

test("reading clips resolve published text, support mobile playback and respect withdrawal", async (t) => {
  const { get, post, flush, db, env } = await fixture(t);
  const root = process.env.PREVIEW_ROOT || "build/observability-release";
  env.ASSETS = {
    fetch(req) {
      const path = new URL(req.url).pathname;
      assert.match(path, /^\/(routing|content)\/[\w.-]+$/);
      return new Response(readFileSync(root + path));
    },
  };
  const preview = async (work, ids, languages) => {
    const r = await get("/api/v1/share-preview", {
      method: "POST",
      headers: { origin: host, "content-type": "application/json" },
      body: JSON.stringify({ work, ids, languages }),
    });
    assert.equal(r.status, 200);
    return (await r.json()).choices.find((c) => c.request.reading);
  };
  const langs = ["pi", "en", "zh"];
  const v = await preview("vol/d-i-442d69~1", ["p1-1"], langs);
  assert.deepEqual(
    v.rows.map((r) => r.lang),
    langs,
  );
  assert.equal(v.next, "p2-1");
  assert.equal(
    (await preview("chanting/daily", ["p1-1"], ["pi", "en"])).next,
    "p2-1",
  );
  assert.equal(await preview("mn10", ["p1-1"], langs), undefined);
  const x = await preview("mn10", ["p281-1", "p281-2"], langs);
  assert.ok(x.seconds > 0);
  assert.deepEqual(x.request.spoken, []);
  assert.equal(x.previous, "p280-1");
  const body = { ...x.request, template: x.revision };
  assert.equal((await post({ ...body, note: "secret" })).status, 422);
  assert.equal((await post({ ...body, template: "b".repeat(64) })).status, 409);
  assert.equal((await post({ ...body, spoken: ["pi"] })).status, 422);
  assert.equal(
    (await db.prepare("SELECT COUNT(*) AS n FROM templates").first()).n,
    1,
  );
  assert.ok([201, 202].includes((await post(body)).status));
  await flush();
  const { url, quote } = await (await post(body)).json();
  const path = new URL(url).pathname;
  assert.match(path, /^\/c\//);
  const html = await (await get(path)).text();
  assert.doesNotMatch(html, /<audio|secret/);
  assert.match(html, /Reading clip · No audio/);
  const context = new URL(
    html.match(/id="context" href="([^"]+)/)[1].replaceAll("&amp;", "&"),
  );
  assert.equal(context.searchParams.get("secondary"), "zh");
  assert.match(context.searchParams.get("sel"), /line-[a-f0-9]{40}/);
  const { publishedArchive }=require("../reader_cloud/share_archive.cjs");
  const { recoverSelection }=require("../reader_cloud/passage_selector.cjs");
  const route={work:{key:"mn10"},options:{sel:context.searchParams.get("sel")}};
  const doc={ids:["p281-1","p281-2"],texts:Object.fromEntries(langs.map(l=>[l,x.rows.filter(r=>r.lang===l).map(r=>r.text)])),revisions:{}};
  assert.deepEqual(await publishedArchive({prepare(){assert.fail("current selection should not query D1")}},doc,route),{});
  assert.equal(recoverSelection(doc,route).status,"exact");
  const original=doc.texts.en[0];
  doc.texts.en[0]="Added. "+original;
  const archived=await publishedArchive(db,doc,route);
  const match=recoverSelection(doc,route,archived);
  assert.equal(match.status,"recovered");
  assert.equal(match.spans.length,x.rows.length);
  assert.equal(match.spans.find(s=>s.lang==="en").left,7);
  doc.texts.en[0]=original+" "+original;
  assert.deepEqual(recoverSelection(doc,route,archived),{status:"unavailable",spans:[]});
  doc.texts.en[0]="Added. "+original;
  const pw = require("../narration-admin/node_modules/playwright");
  for (const engine of ["chromium", "webkit"]) {
    const browser = await pw[engine].launch();
    try {
      const page = await browser.newPage({
        viewport: { width: 375, height: 812 },
      });
      page.setDefaultTimeout(10000);
      await page.route("**/*", (r) => r.abort());
      await page.setContent(
        html.replace(
          /<script[^>]+><\/script>|<link rel="stylesheet"[^>]*>/g,
          "",
        ),
      );
      await page.addStyleTag({ content: file("style.css") });
      await page.evaluate(() =>
        Object.defineProperty(navigator, "clipboard", {
          value: { writeText: async (url) => (window.copied = url) },
        }),
      );
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.addScriptTag({ content: file("client.js") });
      assert.equal(
        await page.getByText("Copy link", { exact: true }).count(),
        0,
      );
      const canvas = page.locator("article");
      const overlay = page.locator("main>nav");
      const opacity = () =>
        overlay.evaluate((n) => getComputedStyle(n).opacity);
      await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
      assert.equal(await opacity(), "0");
      await canvas.click();
      assert.equal(await opacity(), "1");
      assert.deepEqual(await overlay.locator("a,button").allTextContents(), [
        "Read in context",
        "Share clip",
      ]);
      await canvas.click();
      assert.equal(await opacity(), "0");
      await canvas.click();
      await page.getByRole("button", { name: "Share clip" }).click();
      await page.getByText("Copied", { exact: true }).waitFor();
      await page.locator(".spoken").first().waitFor();
      await page.getByRole("button", { name: "Pause", exact: true }).click();
      await page.getByRole("button", { name: "Show line 2" }).click();
      assert.equal(
        await page
          .locator("article p:visible")
          .first()
          .getAttribute("data-passage"),
        "p281-2",
      );
      assert.equal(
        await page.evaluate(() => document.body.scrollWidth <= innerWidth),
        true,
      );
    } finally {
      await browser.close();
    }
  }
  await db
    .prepare("INSERT INTO decisions VALUES(?,?,?,?,?,?)")
    .bind(quote, "review", "ref", "withdraw", null, Date.now())
    .run();
  assert.equal((await get(path)).status, 410);
  assert.equal(await preview("mn10", ["p281-1"], ["pi"]), undefined);
  assert.equal(recoverSelection(doc,route,await publishedArchive(db,doc,route)).status,"unavailable");
  assert.equal((await post(body, "z".repeat(32))).status, 410);
});
