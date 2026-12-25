// One isolated mobile search, bookmark or playback run. Network, identity and storage stay local.
// Use the real reader route, ingestion Worker, compiled admin and SQL adapter.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { generateKeyPairSync, sign } from "node:crypto";
import reader from "../../feedback/worker.mjs";
import intake from "../ingest/worker.mjs";
import { week, weeklyBucket, tableRange } from "../ingest/rotation.mjs";
import { reviewDay } from "../rollout/day-review.mjs";
import { loadWeeks } from "./weekly-sqlite.mjs";
import admin from "../../narration-admin/dist/server/index.js";

export function connect(
  build,
  enabled,
  countryCounts,
  playback = false,
  journey = "search",
) {
  const retry = journey === "retry";
  const bookmark = journey === "bookmark";
  const visits = bookmark ? 2 : 1;
  const expectCountry = enabled && countryCounts;
  assert(playback || process.env.WIDTH, "Run one viewport per process");
  const events = [],
    state = new Map(),
    audit = [];
  const now = Date.now();
  const midnight = Math.floor(now / 86400000) * 86400000;
  const date = new Date(midnight).toISOString().slice(0, 10);
  const tomorrow = midnight + 86400000;
  const browserIds = new Set();
  const deployments = [{ build, at: now - 3600000 }];
  // Keep the older shell open after a newer release is registered.
  const latest = process.env.TPR_NEWER_BUILD;
  if (latest) {
    assert.match(latest, /^[a-f0-9]{16}$/);
    assert.notEqual(build, latest);
    deployments.push({ build: latest, at: now - 600000 });
  }
  const env = {
    COLLECT: "1",
    GROWTH: "1",
    GROWTH_START: String(midnight),
    RECEIPTS: "1",
    GEOGRAPHY: "1",
    BROWSER_SECRET: crypto.randomUUID(),
    QUERY: "1",
    STAGE: "staging",
    PROJECTED_CENTS: "0",
    ACCOUNT: "fixture",
    SQL_TOKEN: "offline",
    CATALOG_LAYOUT: "weekly",
    MAX_TABLE_BYTES: 10000000,
    TABLE: week(now),
    NEXT_TABLE: week(now + 604800000),
    STREAM: {
      async send(batch) {
        events.push(...batch);
      },
    },
    OBS_LIMIT: {
      async limit() {
        return { success: true };
      },
    },
    TELEMETRY: {
      fetch: (url, init) =>
        intake.fetch(new Request(url, { ...init, duplex: "half" }), env),
    },
    STATE: {
      async list({ prefix }) {
        const objects = [...state.keys()]
          .filter((k) => k.startsWith(prefix))
          .map((key) => ({ key }));
        return { objects, truncated: false };
      },
      async delete(keys) {
        for (const k of keys) state.delete(k);
      },
      async get(k) {
        return state.has(k) ? new Response(state.get(k)) : null;
      },
      async put(k, v) {
        state.set(k, v);
        return { etag: "local" };
      },
    },
    READER_DEPLOYMENTS: JSON.stringify(deployments),
    ADMIN_HOST: "dashboard.invalid",
    ACCESS_ISSUER: "https://offline.cloudflareaccess.com",
    ACCESS_AUD: "fixture",
    ACCESS_ROLES: JSON.stringify({
      "sub:investigator": playback ? "owner" : "analyst",
    }),
    AUDIT: {
      async put(k, v) {
        audit.push(JSON.parse(v));
      },
    },
  };
  env.NEXT_STREAM = env.STREAM;
  const errors = [];
  return {
    telemetry: env.TELEMETRY,
    async submit(req) {
      const url = new URL(req.url());
      const headers = new Headers(await req.allHeaders());
      assert.equal(url.hostname, "127.0.0.1");
      assert.equal(headers.get("origin"), url.origin);
      if (url.search === "?association")
        browserIds.add(req.postDataJSON().browser);
      // In-process only. The association route requires the first-party origin.
      const site = "https://tipitakapalireader.org";
      headers.set("origin", site);
      const request = new Request(site + url.pathname + url.search, {
        method: req.method(),
        headers,
        body: req.postDataBuffer(),
      });
      request.cf = { country: "CA" };
      const res = await reader.fetch(request, env);
      if (res.status !== 202) errors.push(res.status);
      return res.status;
    },
    async check(browser, count, attempt, replayed = 0) {
      assert.deepEqual(errors, []);
      const readerEvents = events.filter((r) => r.producer === "reader");
      assert.equal(readerEvents.length, count + replayed);
      assert.equal(new Set(readerEvents.map(r => r.event_id)).size, count);
      assert.equal(events.length > 0, enabled);
      assert(readerEvents.every((e) => e.release === build));
      assert(!JSON.stringify(events).includes("flood"));
      const db = new DatabaseSync(":memory:");
      const clock = Date.now,
        originalFetch = globalThis.fetch;
      // Advance only the isolated report clock past the attribution and delivery windows.
      const reportAt = clock() + 25 * 60000;
      const names = [
        ...new Set([
          week(reportAt - 25 * 3600000),
          week(reportAt),
          week(midnight),
          week(tomorrow),
        ]),
      ];
      loadWeeks(db, names, events);
      env.TABLES = names.join(",");
      const { privateKey, publicKey } = generateKeyPairSync("rsa", {
        modulusLength: 2048,
      });
      const encode = (obj) =>
        Buffer.from(JSON.stringify(obj)).toString("base64url");
      const payload =
        encode({ alg: "RS256", kid: "local" }) +
        "." +
        encode({
          type: "app",
          sub: "investigator",
          iss: env.ACCESS_ISSUER,
          aud: [env.ACCESS_AUD],
          exp: Math.floor(reportAt / 1000) + 600,
        });
      const jwt =
        payload +
        "." +
        sign("RSA-SHA256", Buffer.from(payload), privateKey).toString(
          "base64url",
        );
      const page = await browser.newPage({ serviceWorkers: "block" });
      let report, trace;
      const origin = "https://" + env.ADMIN_HOST;
      try {
        Date.now = () => reportAt;
        globalThis.fetch = async (url, options) => {
          if (url === env.ACCESS_ISSUER + "/cdn-cgi/access/certs")
            return Response.json({
              keys: [{ ...publicKey.export({ format: "jwk" }), kid: "local" }],
            });
          const sql = JSON.parse(options.body).query;
          const table = sql.match(/^SELECT \* FROM tpr\.(events_\d{8}) /)?.[1];
          assert(names.includes(table));
          assert.equal(
            url,
            "https://api.sql.cloudflarestorage.com/api/v1/accounts/fixture/basin-sql/query/" +
              weeklyBucket("staging", table),
          );
          return Response.json({
            success: true,
            result: { rows: db.prepare(sql).all() },
          });
        };
        page.on("pageerror", (e) => errors.push(e.message));
        await page.route("**/*", async (route) => {
          const req = route.request(),
            url = new URL(req.url());
          if (url.origin !== origin) return route.abort();
          if (/^\/assets\/[\w.-]+$/.test(url.pathname)) {
            return route.fulfill({
              path: "tools/narration-admin/dist/client" + url.pathname,
            });
          }
          // The operational narration console has no D1 binding here.
          if (
            playback &&
            url.pathname.startsWith("/api/") &&
            !url.pathname.startsWith("/api/analytics/")
          )
            return route.fulfill({ status: 503, body: "" });
          const headers = await req.allHeaders();
          headers["Cf-Access-Jwt-Assertion"] = jwt;
          const res = await admin.fetch(
            new Request(url, {
              method: req.method(),
              headers,
              body: req.postDataBuffer(),
            }),
            env,
          );
          if (!res.ok) errors.push([url.pathname, res.status]);
          if (url.pathname === "/api/analytics/trace" && res.ok)
            trace = await res.clone().json();
          if (url.pathname === "/api/analytics/query" && res.ok)
            report = await res.clone().json();
          return route.fulfill({
            status: res.status,
            headers: Object.fromEntries(res.headers),
            body: Buffer.from(await res.arrayBuffer()),
          });
        });
        await page.goto(origin);
        if (playback) {
          await page.getByRole("button", { name: /Audio experience/i }).click();
          await page
            .getByText("Investigate narration.start")
            .waitFor({ timeout: 8000 });
          assert.equal(report.examples.length, 1);
          assert.equal(report.examples[0].trace_id, attempt.trace_id);
          await page
            .locator("button.attempt")
            .filter({ hasText: " · " + report.examples[0].grade + " · " })
            .click();
          const timeline = page.getByRole("table", { name: "Trace timeline" });
          await timeline.waitFor({ timeout: 8000 });
          assert.equal(trace.readerSession, "single");
          const rows = trace.rows;
          const result = rows.find(
            (r) => r.name === "narration.start" && r.phase === "finish",
          );
          assert.equal(result.outcome, attempt.outcome);
          assert.equal(result.release, build);
          // A manifest fetched before Play belongs to the background load.
          // Only service calls carrying this attempt's context belong here.
          const audio = events.filter((r) => r.producer === "audio");
          assert.ok(
            audio.some(
              (r) => r.name === "audio.resolve" && r.outcome === "success",
            ),
            "Missing manifest resolution",
          );
          const linked = audio.filter(
            (r) =>
              r.linked_trace_id === attempt.trace_id &&
              r.linked_span_id === attempt.span_id,
          );
          assert.ok(
            linked.some((r) => r.name === "audio.deliver"),
            "Missing linked delivery",
          );
          assert.ok(linked.every((r) => r.outcome === "success"));
          assert.deepEqual(
            rows
              .filter((r) => r.producer === "audio")
              .map((r) => r.event_id)
              .sort(),
            linked.map((r) => r.event_id).sort(),
          );
          const text = await timeline.innerText();
          assert.match(text, /Linked to narration.start/);
          assert.match(text, /audio\.deliver/);
          if (attempt.error_code) assert.ok(text.includes(attempt.error_code));
          assert.doesNotMatch(text, /Parent missing|private detail/);
          assert.ok(rows.every((r) => !r.session_id && !r.job_ref));
          assert.ok(
            audit.some(
              (e) =>
                e.role === "owner" &&
                e.action === "/api/analytics/trace" &&
                e.decision === "admit",
            ),
          );
          assert.deepEqual(errors, []);
          console.log("PLAYBACK_ADMIN", {
            build,
            entry: attempt.entry_point,
            outcome: result.outcome,
            services: rows
              .filter((r) => r.producer === "audio")
              .map((r) => r.name),
          });
          return;
        }
        await page.getByRole("button", { name: /Reading experience/i }).click();
        await page
          .getByText("Investigate search.execute")
          .waitFor({ timeout: 8000 });
        assert.equal(report.environment, "staging");
        assert(
          audit.some(
            (e) =>
              e.role === "analyst" &&
              e.action === "/api/analytics/query" &&
              e.decision === "admit",
          ),
        );
        const submitted = report.searches.groups.reduce(
          (n, g) => n + g.submitted,
          0,
        );
        const opened = report.searches.groups.reduce((n, g) => n + g.opened, 0);
        assert.equal(submitted, enabled && !bookmark ? (retry ? 2 : 5) : 0);
        assert.equal(opened, enabled && !bookmark && !retry ? 2 : 0);
        if (enabled && retry) {
          const indicator = report.indicators.find(
            (r) => r.name === "search.execute",
          );
          assert.equal(indicator.n, 2);
          assert.equal(indicator.unknown, 0);
          assert.ok(indicator.bad >= 1);
          const [group] = report.searches.groups;
          assert.equal(group.resubmitted, 1);
          assert.equal(group.known, 1);
          assert.equal(group.empty, 0);
        }
        if (enabled && !bookmark)
          await page
            .getByRole("table", { name: "Search outcomes" })
            .getByText(retry ? "simple" : "advanced")
            .waitFor();
        else
          await page.getByText("No settled searches in this window.").waitFor();
        assert.equal(browserIds.size, Number(enabled));
        const countries = JSON.parse(state.get("geography/v2/" + date) ?? "[]");
        assert.deepEqual(
          countries.map(([country, , opens]) => [country, opens]),
          expectCountry ? [["CA", visits]] : [],
        );
        const geo = await admin.fetch(
          new Request(origin + "/api/analytics/geography", {
            headers: { "Cf-Access-Jwt-Assertion": jwt },
          }),
          env,
        );
        assert.equal(geo.status, 200);
        assert.deepEqual(await geo.json(), {
          countries: [],
          active: 0,
          suppressed: 0,
        });
        // Run the compiled timers against the same isolated state and SQLite
        // rows as the browser. No calls to cf or a real storage account.
        const dailyEnv = {
          ...env,
          DAILY: "1",
          COLLECT_FROM: String(midnight),
          COLLECT_UNTIL: String(tomorrow),
          STREAM_UNTIL: String(tableRange(week(midnight)).end),
        };
        const read = (key) => JSON.parse(state.get(key) ?? "null");
        const list = (prefix) =>
          [...state.keys()]
            .filter((key) => key.startsWith(prefix))
            .map((key) => ({ key, etag: "fixture" }));
        for (const offset of [0, 86400000]) {
          const run = tomorrow + offset + 5400000;
          Date.now = () => run;
          const tasks = [];
          await admin.scheduled({ cron: "30 1 * * *" }, dailyEnv, {
            waitUntil(task) {
              tasks.push(task);
            },
          });
          await Promise.all(tasks);
          const summary = reviewDay(date, read, run, list);
          assert.equal(
            summary.correction,
            offset ? "corrected" : "provisional",
          );
          assert.equal(summary.activeBrowsers, Number(enabled));
          assert.equal(summary.totals.reader.unique, count);
        }
        Date.now = () => reportAt;
        const daily = JSON.parse(state.get("daily/v1/" + date));
        const receipts = daily.receipts.find((r) => r.producer === "reader");
        assert.equal(receipts.status, enabled ? "matched" : "quiet");
        assert.equal(receipts.unique, count);
        assert.equal(receipts.visible, count + replayed);
        if (replayed) assert.equal(receipts.accepted, receipts.visible);
        const association = daily.delivery.association;
        const n = Number(enabled);
        assert.deepEqual(association, {
          sessions: n * visits,
          associated: n * visits,
          browsers: n,
          active: n,
          complete: true,
        });
        const response = await admin.fetch(
          new Request(origin + "/api/analytics/growth", {
            headers: { "Cf-Access-Jwt-Assertion": jwt },
          }),
          env,
        );
        assert.equal(response.status, 200);
        const growth = await response.json();
        assert.equal(growth.through, date);
        assert.equal(growth.dau, n);
        if (bookmark) assert.equal(growth.engagement.save, n);
        assert.equal(growth.activation.activated, n);
        assert.equal(growth.retention.d30.status, "pending");
        await page.goto(origin);
        const cards = page.locator(".growth-cards > div");
        const active = cards
          .filter({ hasText: "Active · 1 day" })
          .locator("strong");
        await active.waitFor({ timeout: 8000 });
        assert.equal(await active.innerText(), String(n));
        const cohorts = page.getByRole("table", { name: "Browser retention" });
        assert.equal(
          await cohorts.getByText("Pending", { exact: true }).count(),
          6,
        );
        for (const value of browserIds)
          assert.ok(
            !JSON.stringify([events, [...state], report, growth]).includes(
              value,
            ),
          );
        assert.deepEqual(errors, []);
        console.log(
          "READER_ADMIN",
          JSON.stringify({
            enabled,
            build,
            latest,
            received: events.length,
            replayed,
            active: growth.dau,
            activated: growth.activation.activated,
            receipts: receipts.status,
            countryOpens: countries.reduce(
              (sum, [, , opens]) => sum + opens,
              0,
            ),
            sessions: association.sessions,
            saves: growth.engagement.save,
            submitted,
            opened,
          }),
        );
      } finally {
        Date.now = clock;
        globalThis.fetch = originalFetch;
        db.close();
        await page.close();
      }
    },
  };
}
