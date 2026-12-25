// Run from repo root with the Playwright installation used by narration-admin.
// One shared bandwidth budget per visit, including service worker requests.


const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const zlib = require("node:zlib");
const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");
const kbps = Number(process.env.KBPS || 1600);
const latency = Number(process.env.LATENCY || 80);
const contentKbps = Number(process.env.CONTENT_KBPS || kbps);
const settle = Number(process.env.SETTLE || 1000);
const runs = Number(process.env.RUNS || 1);
const variants = process.env.VARIANTS || "ABCD";
assert(/^[ABCDRXYZ]+$/.test(variants) && kbps > 0 && contentKbps > 0);
const profile = contentKbps === kbps ? kbps : kbps + "-content" + contentKbps;
const read = process.env.READ || "";
const script = process.env.SCRIPT || "ro";
const output = "build/first-load-results";
fs.mkdirSync(output, { recursive: true });
const types = {
  ".wasm": "application/wasm",
  ".js": "text/javascript",
  ".html": "text/html",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
};
const cache = new Map();
const { createHash } = require("node:crypto");
function serve(
  root,
  { revalidate = false, accurate = false, html = new Map(), route, assets } = {},
) {
  let tick = performance.now();
  const etags = new Map();
  const indexes = new Set(
    Object.values(
      JSON.parse(fs.readFileSync(root + "/content/manifest.json")).indexes,
    ).flatMap((list) => list.map((row) => row[1][0])),
  );
  const requests = [];
  const queue = new Set();
  const timer = setInterval(() => {
    const now = performance.now();
    const interval = accurate ? Math.min(now - tick, 50) : 10;
    tick = now;
    const clients = queue.size;
    for (const item of queue) {
      const { res, body, entry } = item;
      const rate = entry.url.startsWith("/content/") ? contentKbps : kbps;
      const share = Math.max(1, Math.floor((rate * interval) / 8 / clients));
      const chunk = body.subarray(entry.bytes, entry.bytes + share);
      if (accurate && !entry.bytes) entry.first = performance.now();
      res.write(chunk);
      entry.bytes += chunk.length;
      if (entry.bytes === body.length) {
        if (accurate) entry.end = performance.now();
        res.end();
        queue.delete(item);
      }
    }
  }, 10);
  const server = http.createServer((req, res) => {
    if (server.offline) return req.socket.destroy();
    let request, url;
    try {
      request = new URL(req.url, "http://localhost");
      url = decodeURIComponent(request.pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    const dynamic = route?.(request,req,res);
    if (res.writableEnded) return;
    if (url === "/api/telemetry" && req.method === "POST") {
      req.resume();
      if (req.url === "/api/telemetry?association") {
        server.associations = (server.associations || 0) + 1;
        assert.equal(req.headers.cookie, undefined);
        assert.equal(req.headers.referer, undefined);
      } else if (req.url === "/api/telemetry?country") {
        server.opens = (server.opens || 0) + 1;
        assert.equal(Number(req.headers["content-length"] || 0), 0);
        assert.equal(req.headers.cookie, undefined);
        assert.equal(req.headers.referer, undefined);
        // Simulate an outage without delaying any reader assets.
        if (process.env.HOLD_COUNTRY === "1") return;
      } else {
        server.batches = (server.batches || 0) + 1;
      }
      res.writeHead(202);
      return res.end();
    }
    const preview = dynamic ?? html.get(url);
    const release = fs.realpathSync(root);
    const file = path.resolve(
      release,
      "." + (url === "/" || preview ? "/index.html" : url),
    );
    if (
      !file.startsWith(release + "/") ||
      !fs.statSync(file, { throwIfNoEntry: false })?.isFile()
    ) {
      res.writeHead(404).end();
      return;
    }
    const ext = path.extname(file);
    const compressed = !!types[ext];
    if (!cache.has(file)) {
      const raw = fs.readFileSync(file);
      cache.set(file, compressed ? zlib.gzipSync(raw) : raw);
    }
    const body = preview || assets?.get(url) || cache.get(file);
    const entry = { url, bytes: 0, index: indexes.has(path.basename(file)) };
    if (accurate) entry.start = performance.now();
    requests.push(entry);
    if (revalidate && url === "/content/manifest.json") {
      if (!etags.has(file))
        etags.set(
          file,
          '"' + createHash("sha256").update(body).digest("hex") + '"',
        );
      res.setHeader("ETag", etags.get(file));
      if (req.headers["if-none-match"] === etags.get(file)) {
        entry.status = 304;
        setTimeout(
          () => res.writeHead(304, { "Cache-Control": "no-cache" }).end(),
          latency,
        );
        return;
      }
    }
    const item = { body, res, entry };
    res.on("close", () => queue.delete(item));
    setTimeout(() => {
      if (res.destroyed) return;
      res.writeHead(200, {
        "Content-Type": types[ext] || "application/octet-stream",
        "Content-Length": body.length,
        ...(compressed ? { "Content-Encoding": "gzip" } : {}),
        "Cache-Control": /\.html$|manifest\.json$|service_worker\.js$/.test(
          file,
        )
          ? "no-cache"
          : "max-age=3600",
      });
      queue.add(item);
    }, latency);
  });
  return {
    server,
    requests,
    close() {
      clearInterval(timer);
      server.close();
      server.closeAllConnections();
    },
  };
}

// Count ink in two areas away from both the loading spinner and bottom bar.
function ink(image, from, to) {
  let count = 0;
  for (let y = from; y < to; y++)
    for (let x = 10; x < 380; x++) {
      if (image.data[(390 * y + x) * 4 + 1] < 145) count++;
    }
  return count;
}
async function visit(browser, variant, run) {
  const { PNG } = require("../narration-admin/node_modules/playwright-core/lib/utilsBundle.js");
  const host = serve(
    "XYZ".includes(variant) ? "build/observability-pilot" :
    variant === "R" ? "build/reader-site" : "build/first-load-" + variant,
  );
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    colorScheme: "light",
  });
  try {
    await new Promise((resolve) => host.server.listen(0, "127.0.0.1", resolve));
    const origin = "http://127.0.0.1:" + host.server.address().port;
    const pilot = "XYZ".includes(variant);
    const shell = pilot ? fs.readFileSync("build/observability-pilot/index.html", "utf8") : "";
    const build = shell.match(/const build = "([a-f0-9]{16})"/)?.[1];
    if (pilot) assert(build, "Missing pilot build ID");
    const hasCounter = shell.includes("<script data-country-counts>");
    if (variant === "Z") assert(hasCounter, "Rebuild with --country-counts");
    if (pilot) {
      await context.addInitScript(mode => {
        if (mode === "X") {
          localStorage.setItem("tpr.experience.v1", "no");
          localStorage.setItem("tpr.experience.country.v1", "off");
        } else if (mode === "Y") {
          localStorage.setItem("tpr.experience.v1", "yes");
        }
        // Z uses untouched browser defaults.
      }, variant);
    }
    const page = await context.newPage();
    const errors = [];
    page.on("requestfailed", (req) => {
      if (!req.url().startsWith(origin))
        console.error("Failed external asset", new URL(req.url()).hostname);
    });
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript((code) => {
      if (code !== "ro")
        localStorage.setItem(
          "flutter.currentScriptLocaleCode",
          JSON.stringify(code),
        );
    }, script);
    for (const state of [
      "cold",
      ...(process.env.COLD_ONLY ? [] : ["warm"]),
      ...(process.env.OFFLINE ? ["offline"] : []),
    ]) {
      if (state === "offline") await context.setOffline(true);
      const tag = [profile, read || "home", script, variant, run, state].join(
        "-",
      );
      const start = performance.now();
      const requests = host.requests;
      const bytes = () => requests.reduce((sum, r) => sum + r.bytes, 0);
      const before = bytes();
      const previousOpens = host.server.opens || 0;
      const offset = requests.length;
      await page.goto(
        origin + "/" + (read ? "?read=" + encodeURIComponent(read) : ""),
        { waitUntil: "commit" },
      );
      let shot;
      for (;;) {
        await delay(120);
        shot = await page.screenshot();
        const img = PNG.sync.read(shot);
        if (ink(img, 25, 240) > 700 && ink(img, 270, 660) > 850) break;
        if (
          performance.now() - start >
          25000 + 160000000 / kbps + 16000000 / contentKbps
        ) {
          fs.writeFileSync(output + "/" + tag + "-timeout.png", shot);
          throw Error("Missing text " + tag + JSON.stringify(errors));
        }
      }
      const ms = Math.round(performance.now() - start);
      const readyBytes = bytes() - before;
      fs.writeFileSync(output + "/" + tag + ".png", shot);
      if (process.env.FONT_CHECK) {
        await delay(3000);
        await page.screenshot({ path: output + "/" + tag + "-settled.png" });
      }
      await page.touchscreen.tap(345, 820);
      await delay(500);
      const menu = await page.screenshot();
      fs.writeFileSync(output + "/" + tag + "-menu.png", menu);
      const changes = PNG.sync.read(menu).data;
      const initial = PNG.sync.read(shot).data;
      let changed = 0;
      for (let i = 0; i < changes.length; i += 4)
        if (Math.abs(changes[i] - initial[i]) > 15) changed++;
      if (state === "cold") await delay(settle);
      const log = requests.slice(offset);
      const countryOpens = (host.server.opens || 0) - previousOpens;
      if (pilot) {
        const expected = hasCounter && state !== "offline" && variant !== "X";
        assert.equal(countryOpens, Number(expected), "Country requests for " + tag);
        if (variant !== "Y") assert(!host.server.batches, "Unexpected diagnostic upload");
      }
      if (variant === "Y" && state === "cold") assert(host.server.batches, "Missing opt-in batch");
      const shards = log.filter((r) => r.index).length;
      console.log(
        JSON.stringify({
          variant,
          run,
          state,
          read,
          script,
          kbps,
          contentKbps,
          latency,
          ms,
          readyBytes,
          telemetryBatches: host.server.batches || 0,
          build,
          countryOpens,
          countryEnabled: hasCounter,
          countryHeld: process.env.HOLD_COUNTRY === "1",
          observedMs: Math.round(performance.now() - start),
          totalBytes: bytes() - before,
          fonts: log.filter((r) => /\.[ot]tf$/.test(r.url)).length,
          shards,
          changed,
          errors,
        }),
      );
      fs.writeFileSync(
        output + "/" + tag + ".json",
        JSON.stringify(log, null, 2),
      );
      assert(changed > 100000, "More did not open " + tag);
      assert.equal(errors.length, 0);
      if ("BDR".includes(variant)) assert.equal(shards, 0);
      if (state === "cold" && script === "ro" && "CDR".includes(variant)) {
        assert(
          !log.some((r) => /^\/assets\/assets\/fonts\/[^/]+\.ttf$/.test(r.url)),
          "Unexpected script font",
        );
      }
      if (state === "offline") assert.equal(bytes(), before);
    }
  } finally {
    await context.close();
    host.close();
  }
}
module.exports = { serve };
if (require.main === module)
  (async () => {
    const { chromium } = require("../narration-admin/node_modules/playwright");
    const browser = await chromium.launch();
    try {
      for (let i = 0; i < runs; i++)
        for (const v of i % 2 ? [...variants].reverse() : variants)
          await visit(browser, v, i);
    } finally {
      await browser.close();
    }
  })().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
