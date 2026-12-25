// Exercise one physical browser without deploying a test build. Each arm gets
// a fresh origin, shared by its cold and warm visits only.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { isIPv4 } from "node:net";
import { gzipSync } from "node:zlib";
import { verifyReader } from "./reader-release.mjs";
import { compareRelease } from "./release-stats.mjs";

const [, , mode, profile] = process.argv;
const smoke = mode === "--smoke";
assert(
  smoke
    ? ["chrome", "webkit"].includes(profile)
    : mode === "--physical" &&
        ["ios-safari", "android-chrome"].includes(profile),
  "Specify --smoke chrome|webkit or --physical ios-safari|android-chrome",
);
const ip = smoke ? "127.0.0.1" : process.env.TPR_DEVICE_IP;
if (!smoke)
  assert(
    isIPv4(ip) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip),
    "Private IPv4 required",
  );
const tls =
  smoke && !process.env.TPR_DEVICE_CERT
    ? null
    : {
        cert: readFileSync(process.env.TPR_DEVICE_CERT),
        key: readFileSync(process.env.TPR_DEVICE_KEY),
      };
const root = process.env.TPR_JOURNEY_ROOT || "build/observability-release";
const verify = () =>
  verifyReader(root, { production: true, checkReportingControls: true });
const build = await verify();
const source = readFileSync(root + "/index.html", "utf8");
Object.assign(process.env, {
  KBPS: "30000",
  CONTENT_KBPS: "30000",
  LATENCY: "30",
});
const { serve } = await import("../../reader_cloud/first_load.cjs");

function seed(enabled) {
  if (
    !isSecureContext ||
    localStorage.length ||
    navigator.serviceWorker?.controller
  ) {
    document.body.textContent =
      "Use a trusted certificate and a fresh browser profile.";
    return;
  }
  if (!enabled) {
    localStorage.setItem("tpr.experience.v1", "no");
    localStorage.setItem("tpr.experience.country.v1", "off");
  }
  location.replace("/");
}
function measure(path) {
  let observe,
    sent = false,
    invalid = document.hidden;
  document.addEventListener("visibilitychange", () => {
    invalid ||= document.hidden;
  });
  window.addEventListener("error", () => {
    invalid = true;
  });
  Object.defineProperty(window, "tprObserve", {
    configurable: true,
    get: () => observe,
    set(fn) {
      observe = function (cmd, name, ...rest) {
        const value = fn.call(this, cmd, name, ...rest);
        if (cmd === "ready" && !sent) {
          sent = true;
          const ms = performance.now();
          setTimeout(async () => {
            const response = await fetch(path, {
              method: "POST",
              credentials: "omit",
              body: JSON.stringify({
                ms,
                success: name === "success" && !invalid,
                touch: navigator.maxTouchPoints > 0,
                width: screen.width,
                height: screen.height,
              }),
            });
            const next = await response.text();
            if (response.ok && next) location.replace(next);
            else
              document.body.innerText = response.ok
                ? "Visits finished. Check the terminal for results."
                : "Run stopped. Check the terminal.";
          }, 650);
        }
        return value;
      };
    },
  });
}

const rows = [],
  ports = new Set(),
  cleanup = new Set();
const done = Promise.withResolvers();
let peer, timer, browser;
function watchdog(ms) {
  clearTimeout(timer);
  timer = setTimeout(() => done.reject(Error("Device visit timed out")), ms);
}
async function arm(i) {
  const run = Math.floor(i / 2),
    enabled = (run % 2 === 0) === (i % 2 === 1);
  const secret = "/" + randomUUID();
  const marker = "<script data-country-counts>";
  const html = source.replace(
    marker,
    () => `<script>(${measure})(${JSON.stringify(secret)})</script>${marker}`,
  );
  const fixture = serve(root, {
    accurate: true,
    html: new Map([["/", gzipSync(html)]]),
  });
  let seeded = false,
    busy = false,
    visit = 0,
    offset = 0,
    prior = [0, 0, 0],
    origin;
  const server = tls ? https.createServer(tls) : http.createServer();
  function close() {
    if (!cleanup.delete(close)) return;
    server.close();
    server.closeAllConnections();
    fixture.close();
  }
  cleanup.add(close);
  server.on("request", async (req, res) => {
    try {
      const deny = () => res.writeHead(404).end();
      if (
        !origin ||
        req.headers.host !== origin.split("//")[1] ||
        (peer && peer !== req.socket.remoteAddress)
      )
        return deny();
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data:",
      );
      res.setHeader("Referrer-Policy", "no-referrer");
      if (req.url === secret && !seeded && req.method === "GET") {
        peer = req.socket.remoteAddress;
        seeded = true;
        watchdog(45000);
        return res
          .writeHead(200, {
            "Content-Type": "text/html",
            "Cache-Control": "no-store",
          })
          .end(`<!doctype html><body><script>(${seed})(${enabled})</script>`);
      }
      if (!seeded) return deny();
      if (req.url !== secret) {
        if (
          (req.method === "GET" && !req.url.startsWith("/api/")) ||
          (req.method === "POST" &&
            /^\/api\/telemetry(\?(association|country))?$/.test(req.url))
        ) {
          fixture.server.emit("request", req, res);
          return;
        }
        return deny();
      }
      if (
        req.method !== "POST" ||
        req.headers.origin !== origin ||
        busy ||
        visit >= 2
      )
        return deny();
      busy = true;
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        assert(body.length < 512);
      }
      const { ms, success, touch, width, height } = JSON.parse(body);
      assert(
        success === true && Number.isFinite(ms) && ms > 0,
        "Failed or backgrounded visit",
      );
      assert([width, height].every((n) => Number.isSafeInteger(n) && n > 0));
      if (!smoke) assert.equal(touch, true, "Touchscreen required");
      const ua = req.headers["user-agent"] || "";
      const version =
        profile === "ios-safari"
          ? /iPhone.*Version\/([\d.]+).*Mobile.*Safari\//.exec(ua)
          : /Android.*Chrome\/([\d.]+).*Mobile Safari\//.exec(ua);
      if (!smoke)
        assert(
          version && !/EdgA|SamsungBrowser|; wv\)|OPR\//.test(ua),
          "Unexpected device browser",
        );
      const counts = ["opens", "batches", "associations"].map(
        (k) => fixture.server[k] || 0,
      );
      const [countryOpens, batches, associations] = counts.map(
        (n, k) => n - prior[k],
      );
      prior = counts;
      assert.equal(countryOpens, +enabled);
      assert.equal(batches > 0, enabled);
      assert.equal(associations > 0, enabled);
      const requests = fixture.requests.slice(offset);
      offset = fixture.requests.length;
      const fetchedMain = requests.some(
        (r) => r.url === "/main.dart.js" && r.bytes > 0,
      );
      assert.equal(
        fetchedMain,
        visit === 0,
        "Unexpected main.dart.js cache state",
      );
      const bytes = requests.reduce((n, r) => n + r.bytes, 0);
      rows.push({
        build,
        profile: smoke ? "smoke-" + profile : profile,
        browser: smoke ? profile : profile + " " + version[1],
        viewport: { width, height },
        preferences: "context",
        kbps: 30000,
        latency: 30,
        run,
        enabled,
        state: visit++ ? "warm" : "cold",
        ms,
        bytes,
        fetchedMain,
        countryOpens,
        batches,
        associations,
      });
      watchdog(45000);
      const final = rows.length === (smoke ? 4 : 80);
      const next = visit === 1 ? "/" : final ? "" : await arm(i + 1);
      res.on("finish", () => {
        if (final) done.resolve();
        else if (visit === 2) setTimeout(close, 500).unref();
      });
      res.writeHead(200, { "Cache-Control": "no-store" }).end(next);
      busy = false;
    } catch (error) {
      res.writeHead(400).end();
      done.reject(error);
    }
  });
  await new Promise((resolve, reject) =>
    server.once("error", reject).listen(0, ip, resolve),
  );
  const port = server.address().port;
  if (ports.has(port)) {
    close();
    return arm(i);
  }
  ports.add(port);
  origin = (tls ? "https" : "http") + "://" + ip + ":" + port;
  return origin + secret;
}

try {
  const url = await arm(0);
  watchdog(120000);
  if (smoke) {
    const { chromium, webkit } =
      await import("../../narration-admin/node_modules/playwright/index.mjs");
    browser =
      profile === "chrome"
        ? await chromium.launch({ channel: "chrome" })
        : await webkit.launch({ executablePath: process.env.WEBKIT_PATH });
    const page = await browser.newPage({
      ignoreHTTPSErrors: Boolean(tls),
      hasTouch: true,
      viewport: { width: 390, height: 844 },
    });
    page.on("pageerror", (e) => console.error(e.message.slice(0, 150)));
    await page.goto(url, { waitUntil: "commit" });
  } else
    console.error(
      "Open once on the test phone and keep it in the foreground",
      url,
    );
  await done.promise;
  assert.equal(await verify(), build);
  if (!smoke) compareRelease(rows);
  for (const row of rows) console.log(JSON.stringify(row));
} finally {
  clearTimeout(timer);
  for (const close of cleanup) close();
  await browser?.close();
}
