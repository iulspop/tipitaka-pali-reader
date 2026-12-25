// Offline release check, intentionally separate from fixture-only tests.
// Exercises the checked-out TPR recording library. Browser requests are all
// intercepted and the local preview has no publication or upload path.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
  writeFileSync,
  existsSync,
  mkdtempSync,
  copyFileSync,
  rmSync,
  readFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { hash } from "./catalog.mjs";
import { prepare, previewRecording, packetPCM, masterPCM } from "./prepare.mjs";
import { page as render } from "./page.mjs";
import { validate } from "../observability/contracts/events.mjs";
import { clipDay } from "../observability/queries/clips.mjs";
const require = createRequire(import.meta.url);
const pw = require("../narration-admin/node_modules/playwright");
const load = (path) => readFileSync(path),
  json = (path) => JSON.parse(load(path)),
  root = "build/narration/";
const layers = json("build/reader-layers.json");
const library = [
  ["sn1_1", "sn1.1", "S-i", "p7-1"],
  ["daily", "chanting/daily", "annya_chant_daily", "p6-1"],
];
async function review(t, [file, work, book, anchor]) {
  const folder = mkdtempSync(join(tmpdir(), "tpr-existing-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  function copy(path, id) {
    copyFileSync(path, join(folder, id));
    return id;
  }
  const layer = layers[work],
    at = layer.ids.indexOf(anchor);
  const rows = ["pi", "en"].map((lang) => ({
    id: anchor,
    lang,
    text: layer.texts[lang][at],
    revision: layer.revisions[lang],
  }));
  const { id: plan } = json(root + file + ".json");
  const mapFile = root + "catalog-maps/" + plan + ".json";
  const map = copy(mapFile, await hash(load(mapFile)));
  copy("tools/audio/catalog/" + plan, plan);
  copy(root + "release/index.json", "current.json");
  copy(root + "compact/index.json", "compact.json");
  const manifest = json(root + "release/index.json").documents[plan];
  const variant = json(root + "compact/index.json").alternate[manifest];
  copy(root + "release/" + manifest, manifest);
  copy(root + "compact/" + variant, variant);
  const master = json(root + "release/" + manifest).entries[0][0];
  const compressed = json(root + "compact/" + variant).entries[0][0];
  const asset = copy(root + "release/" + master.asset, master.asset);
  const lines = json(mapFile).lines.filter((l) => l[0] === 0);
  for (const [i, [packet, count]] of compressed.opus.entries()) {
    copy(root + "compact/" + packet, packet);
    const bytes = load(join(folder, packet));
    assert.equal(await hash(bytes), packet);
    const actual = packetPCM(bytes, count, lines[i][4].length);
    const { pcm } = masterPCM(load(join(folder, asset)), lines, i);
    assert.equal(actual.length, pcm.length);
    assert.ok(actual.subarray(0, 240).equals(pcm.subarray(0, 240)));
    assert.ok(actual.subarray(-240).equals(pcm.subarray(-240)));
  }
  const units = rows.map((r, row) => ({
    row,
    asset,
    packet: compressed.opus[2 + row][0],
  }));
  const choice = { book, plan, manifest, map, version: "v1", units, variant };
  await assert.rejects(
    previewRecording(folder, choice, [
      { ...rows[0], text: "Wrong passage" },
      rows[1],
    ]),
  );
  const packet = await previewRecording(folder, choice, rows);
  const pcm = await previewRecording(
    folder,
    {
      ...choice,
      variant: null,
      units: units.map(({ row, asset }) => ({ row, asset })),
    },
    rows,
  );
  assert.deepEqual(
    pcm.spec.cues.map((c) => c.end),
    packet.spec.cues.map((c) => c.end),
  );
  assert.equal(pcm.spec.samples, compressed.opus[2][1] + compressed.opus[3][1]);
  assert.equal(pcm.spec.cues[0].start, 0);
  const sourceBytes = JSON.stringify({ ...layer, key: work, book });
  const source = await hash(sourceBytes);
  writeFileSync(join(folder, source), sourceBytes);
  const input = {
    source,
    selection: rows.map(({ id, lang }) => ({ id, lang })),
    recording: choice,
    pack: { work, title: layer.title, rights: { text: false, hosted: false } },
  };
  writeFileSync(join(folder, "review.json"), JSON.stringify(input));
  const draft = join(folder, "review-only");
  const definition = await prepare(folder, draft, { reviewOnly: true });
  assert.equal(json(join(draft, "candidate.json")).definition, definition);
  assert.equal(await hash(load(join(draft, "candidate.mp3"))), packet.spec.sha);
  assert.equal(existsSync(join(draft, "review.sql")), false);
  await assert.rejects(prepare(folder, join(folder, "blocked")));
  return {
    track: pcm.track,
    bytes: pcm.bytes,
    pack: {
      title: layer.title,
      work,
      rows,
      pack: "Private review",
      credit: "TPR",
      disclosure: "AI-assisted translation and narration",
      audio: pcm.spec,
    },
  };
}
test("Daily Chanting · existing compact and master cuts agree", async (t) => {
  await review(t, library[1]);
});
test("SN 1.1 · private browser playback, cue timing, opt-in telemetry and visible duration", async (t) => {
  const { bytes, pack, track } = await review(t, library[0]);
  const host = "https://local.invalid",
    ref = "internal-clip";
  const body = render(
    pack,
    {
      kind: "clip",
      id: ref,
      parent: "internal-quote",
      words: JSON.stringify(track),
      timedAudio: pack.audio.sha,
    },
    host,
  );
  const duration = pack.audio.samples / pack.audio.rate;
  for (const engine of ["chromium", "webkit"]) {
    const browser = await pw[engine].launch();
    try {
      const page = await browser.newPage({
        viewport: { width: 320, height: 700 },
        serviceWorkers: "block",
        reducedMotion: "reduce",
      });
      const network = [],
        events = [],
        errors = [];
      page.on("pageerror", (err) => errors.push(err.message));
      await page.route("**/*", async (route) => {
        const r = route.request(),
          url = new URL(r.url()),
          p = url.pathname;
        if (url.protocol === "blob:" && url.origin === host)
          return route.continue();
        if (url.origin !== host) {
          network.push(url.origin);
          return route.abort();
        }
        if (p === "/c/" + ref)
          return route.fulfill({ contentType: "text/html", body });
        if (p === "/sharing.js" || p === "/sharing.css")
          return route.fulfill({
            body: load(
              "tools/sharing/" +
                (p.endsWith("css") ? "style.css" : "client.js"),
            ),
            contentType: p.endsWith("css")
              ? "text/css"
              : "application/javascript",
          });
        if (
          /^\/assets\/assets\/fonts\/reader\/(GentiumPlus-(Regular|Italic)|TPRSerif-Italic)\.ttf$/.test(
            p,
          )
        )
          return route.fulfill({
            contentType: "font/ttf",
            body: load("build/observability-release" + p),
          });
        if (p === "/sharing-telemetry.js")
          return route.fulfill({
            body: load("build/observability-release/sharing-telemetry.js"),
            contentType: "application/javascript",
          });
        if (p === "/api/telemetry") {
          if (!url.search) events.push(...r.postDataJSON());
          return route.fulfill({ status: 202, body: "" });
        }
        if (p.startsWith("/share-media/")) {
          const range = r.headers().range?.match(/^bytes=(\d+)-(\d*)$/);
          const start = range ? Number(range[1]) : 0,
            end = Math.min(
              Number(range?.[2] || bytes.length - 1),
              bytes.length - 1,
            );
          return route.fulfill({
            status: range ? 206 : 200,
            body: bytes.subarray(start, end + 1),
            contentType: "audio/mpeg",
            headers: {
              "Accept-Ranges": "bytes",
              ...(range
                ? {
                    "Content-Range":
                      "bytes " + start + "-" + end + "/" + bytes.length,
                  }
                : {}),
            },
          });
        }
        network.push(p);
        return route.abort();
      });
      await page.addInitScript(() =>
        Object.defineProperty(navigator, "clipboard", {
          value: { writeText: async () => {} },
        }),
      );
      await page.goto(host + "/c/" + ref);
      assert.equal(
        await page.locator("footer, summary, input[type=checkbox]").count(),
        0,
      );
      const a = page.locator("audio");
      await page.waitForFunction(
        () =>
          document.querySelector("main").classList.contains("tap-to-play") ||
          !document.querySelector("audio").paused,
      );
      await page.evaluate(
        () => (document.documentElement.style.fontSize = "200%"),
      );
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
      );
      await a.evaluate((a) => (a.muted = true));
      const tapped = await a.evaluate((a) => a.paused);
      if (tapped)
        await page.getByRole("button", { name: "Play", exact: true }).click();
      await a.evaluate((a) => (a.playbackRate = 3));
      await page.waitForSelector('[lang="pi"] .spoken', { timeout: 8000 });
      await page.waitForSelector('[lang="pi"].current', { timeout: 7000 });
      assert.ok(
        Math.abs((await a.evaluate((a) => a.duration)) - duration) < 0.25,
      );
      await page.waitForSelector('[lang="en"].current', { timeout: 30000 });
      await page.waitForSelector('[lang="en"] .spoken', { timeout: 8000 });
      await page.waitForFunction(
        () => document.querySelector("audio").ended,
        null,
        { timeout: 30000 },
      );
      await page.getByText("Share clip", { exact: true }).click();
      await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
      await page.waitForTimeout(700);
      assert.deepEqual(errors, []);
      assert.deepEqual(network, []);
      assert.doesNotMatch(JSON.stringify(events), /internal-clip|Evaṃ|sn1\.1/);
      for (const e of events) assert.ok(validate(e, "reader"), e.name);
      assert.deepEqual(
        events.filter((e) => e.name === "clip.play").map((e) => e.entry_point),
        tapped ? ["play"] : [],
      );
      assert.deepEqual(
        events.filter((e) => e.name === "clip.started").map((e) => e.entry_point),
        [tapped ? "play" : "direct"],
      );
      const landing = events.find((e) => e.name === "clip.landing");
      const pair = events.filter((e) => e.name === "clip.share");
      assert.deepEqual(
        pair.map((e) => e.phase),
        ["start", "finish"],
      );
      assert.ok(
        pair.every(
          (e) =>
            e.trace_id === landing.trace_id &&
            e.parent_span_id === landing.span_id,
        ),
      );
      const rows = events.map((e) => ({
        ...e,
        origin: "reader",
        producer: "reader",
        environment: "staging",
        received_at_ms: e.occurred_at_ms,
      }));
      const counts = clipDay(
        rows,
        new Map(rows.map((r) => [r.session_id, true])),
        "staging",
        0,
        Date.now(),
        Date.now() + 1800000,
      );
      assert.deepEqual(
        [
          counts.taps,
          counts.tapStarts,
          counts.automatic,
          counts.visits,
          counts.eligible,
          counts.started,
          counts.engaged,
          counts.complete,
        ],
        [+tapped, +tapped, +!tapped, 1, 1, 1, 1, 1],
        engine + " " + events.map((e) => e.name),
      );
      // Seek in both directions after completion, without autoplay.
      const seek = async (fromStart) =>
        a.evaluate(
          (a, fromStart) =>
            new Promise((resolve) => {
              a.addEventListener("seeked", () => resolve(), { once: true });
              a.currentTime = fromStart ? 1 : a.duration - 1;
            }),
          fromStart,
        );
      await seek(true);
      await page.waitForSelector('[lang="pi"].current', { timeout: 3000 });
      const [, start, end] = track[0].findLast(([s]) => s <= pack.audio.rate);
      assert.equal(
        await page.locator(".spoken").textContent({ timeout: 3000 }),
        pack.rows[0].text.slice(start, end),
      );
      await seek(false);
      await page.waitForSelector('[lang="en"].current', { timeout: 3000 });
      assert.equal(await a.evaluate((a) => a.paused), true);
      const recipient = await browser.newPage({
        javaScriptEnabled: false,
        serviceWorkers: "block",
      });
      await recipient.route("**/*", (route) =>
        route.request().url() === host + "/c/" + ref
          ? route.fulfill({ contentType: "text/html", body })
          : route.abort(),
      );
      await recipient.goto(host + "/c/" + ref);
      assert.equal(await recipient.locator("article p").count(), 2);
      assert.ok(await recipient.locator("audio[controls]").isVisible());
      assert.match(
        await recipient.locator("#context").getAttribute("href"),
        /read\/sn1\.1\?from=p7-1/,
      );
      await recipient.close();
      console.log(engine, "played private cached speech", duration, "seconds");
    } finally {
      await browser.close();
    }
  }
});
