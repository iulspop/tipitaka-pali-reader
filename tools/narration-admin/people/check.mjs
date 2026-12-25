// Local-only browser rehearsal with an in-memory database and virtual authenticator.
import { buildSync } from "esbuild";
import { chromium } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { createRequire } from "node:module";
const js = buildSync({
  entryPoints: ["people/signin.ts"],
  bundle: true,
  minify: true,
  write: false,
}).outputFiles[0].text;
const bundle = buildSync({
  entryPoints: ["src/passkeys.ts"],
  platform: "node",
  format: "cjs",
  bundle: true,
  write: false,
  loader: { ".html": "text" },
  define: { __TPR_SIGNIN__: JSON.stringify(js) },
}).outputFiles[0].text;
const mod = { exports: {} };
new Function("module", "require", bundle)(mod, createRequire(import.meta.url));
const { authenticate, digest } = mod.exports;
const db = new DatabaseSync(":memory:");
db.exec(readFileSync("people/schema.sql", "utf8"));
let beforeSession;
const env = {
  ADMIN_HOST: "admin.test",
  PASSKEYS: "1",
  AUTH_LIMIT: { limit: async () => ({ success: true }) },
  PEOPLE: {
    prepare(sql) {
      const stmt = db.prepare(sql);
      return {
        bind(...args) {
          return {
            first: () => stmt.get(...args),
            run: () => {
              if (sql.startsWith("INSERT INTO sessions")) beforeSession?.();
              return { meta: stmt.run(...args) };
            },
          };
        },
      };
    },
    batch(rows) {
      return rows.map((s) => s.run());
    },
  },
};
const token = "a".repeat(43),
  account = crypto.randomUUID();
db.prepare("INSERT INTO members(email,id,role,sent) VALUES(?,?,?,?)").run(
  "guest@example.org",
  account,
  "viewer",
  Date.now(),
);
db.prepare("INSERT INTO enrollment VALUES(?,?,?,?)").run(
  account,
  await digest(token),
  env.ADMIN_HOST,
  Date.now() + 60000,
);
const originalFetch = globalThis.fetch;
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send(
    "WebAuthn.addVirtualAuthenticator",
    {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    },
  );
  const origin = "https://admin.test";
  let cookie, finish, assertion;
  await page.route("**/*", async (route) => {
    const r = route.request();
    if (!r.url().startsWith(origin + "/")) return route.abort();
    const headers = await r.allHeaders();
    if (cookie) headers.cookie = cookie;
    if (assertion && r.url() === origin + "/setup")
      headers["cf-access-jwt-assertion"] = assertion;
    const req = new Request(r.url(), {
      headers,
      method: r.method(),
      body: r.postData(),
    });
    if (r.url().endsWith("/finish")) finish = req.clone();
    try {
      const res = await authenticate(req, env);
      if (!(res instanceof Response)) return route.fulfill({ body: res.role });
      if (res.headers.get("set-cookie"))
        cookie = res.headers.get("set-cookie").split(";")[0];
      await route.fulfill({
        status: res.status,
        headers: Object.fromEntries(res.headers),
        body: await res.text(),
      });
    } catch (e) {
      console.log(e.message);
      await route.abort();
    }
  });
  await page.goto(origin + "/join#" + token);
  await page.getByRole("button").click();
  await page.getByText("analyst", { exact: true }).waitFor();
  assert.equal((await authenticate(finish, env)).status, 403);
  const creds = (await cdp.send("WebAuthn.getCredentials", { authenticatorId }))
    .credentials;
  assert.equal(creds[0].rpId, env.ADMIN_HOST);
  assert.equal(
    (
      await authenticate(
        new Request("https://other.test/", { headers: { cookie } }),
        env,
      )
    ).status,
    403,
  );
  await page.evaluate(() =>
    fetch("/auth/logout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }),
  );
  const saved =
    origin +
    "/#experience?journey=search.execute&window=24h&filter.browser_family=safari";
  await page.goto(saved);
  await page.reload();
  await page.getByRole("button").click();
  await page.getByText("analyst", { exact: true }).waitFor();
  assert.equal(page.url(), saved);
  assert.equal(
    (await authenticate(new Request(origin, { headers: { cookie } }), env))
      .role,
    "analyst",
  );
  db.exec("DELETE FROM members");
  assert.equal(
    (
      await authenticate(
        new Request(origin + "/api/people", { headers: { cookie } }),
        env,
      )
    ).status,
    403,
  );
  // Use a local Access issuer for owner bootstrap and recovery only.
  env.OWNER_EMAIL = "owner@example.org";
  env.ACCESS_ISSUER = "https://local.cloudflareaccess.com";
  env.ACCESS_AUD = "fixture";
  env.ACCESS_ROLES = JSON.stringify({ "sub:owner": "owner" });
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  globalThis.fetch = async (url) => {
    assert.equal(url, env.ACCESS_ISSUER + "/cdn-cgi/access/certs");
    return Response.json({
      keys: [{ ...publicKey.export({ format: "jwk" }), kid: "local" }],
    });
  };
  const encode = (data) =>
    Buffer.from(JSON.stringify(data)).toString("base64url");
  const claims =
    encode({ alg: "RS256", kid: "local" }) +
    "." +
    encode({
      type: "app",
      sub: "owner",
      iss: env.ACCESS_ISSUER,
      aud: [env.ACCESS_AUD],
      exp: Math.floor(Date.now() / 1000) + 120,
    });
  assertion =
    claims +
    "." +
    sign("RSA-SHA256", Buffer.from(claims), privateKey).toString("base64url");
  const setup = async () => {
    await page.goto(origin + "/setup");
    await page.getByRole("button", { name: "Create a passkey" }).click();
    await page.getByText("owner", { exact: true }).waitFor();
  };
  await cdp.send("WebAuthn.clearCredentials", { authenticatorId });
  await setup();
  const previous = cookie;
  const owner = "owner:" + env.ADMIN_HOST;
  const credential = () =>
    db.prepare("SELECT credential FROM keys WHERE account=?").get(owner)
      ?.credential;
  const lost = credential();
  assert.ok(lost);
  const retire = db.prepare(readFileSync("people/retire-owner.sql", "utf8"));
  const reset = (host, id) => retire.run({ "?1": host, "?2": id }).changes;
  assert.equal(reset("other.test", lost), 0);
  assert.equal(reset(env.ADMIN_HOST, "stale"), 0);
  db.prepare("INSERT INTO challenges VALUES(?,?,?,?,?)").run(
    "pending",
    env.ADMIN_HOST,
    owner,
    "pending",
    Date.now() + 60000,
  );
  assert.equal(reset(env.ADMIN_HOST, lost), 0);
  db.exec("UPDATE challenges SET expires=0");
  assert.equal(reset(env.ADMIN_HOST, lost), 1);
  const checkSession = (cookie) =>
    authenticate(
      new Request(origin + "/api/people", { headers: { cookie } }),
      env,
    );
  assert.equal((await checkSession(previous)).status, 403);
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM sessions WHERE account=?").get(owner)
      .n,
    0,
  );
  await cdp.send("WebAuthn.clearCredentials", { authenticatorId });
  await setup();
  assertion = undefined;
  assert.notEqual(credential(), lost);
  assert.equal(reset(env.ADMIN_HOST, lost), 0);
  assert.equal((await checkSession(previous)).status, 403);
  assert.equal((await checkSession(cookie)).role, "owner");
  db.exec("UPDATE sessions SET expires=0");
  assert.equal((await checkSession(cookie)).status, 403);
  await page.goto(saved);
  await page.reload();
  await page.getByRole("button").click();
  await page.getByText("owner", { exact: true }).waitFor();
  assert.equal(page.url(), saved);
  assert.equal((await checkSession(cookie)).role, "owner");
  // Interleave a key rotation between verification and the final session write.
  db.exec("UPDATE sessions SET expires=0");
  const current = credential();
  beforeSession = () => {
    beforeSession = undefined;
    assert.equal(reset(env.ADMIN_HOST, current), 1);
    db.prepare("INSERT INTO keys VALUES(?,?,?,?,?)").run(
      owner,
      env.ADMIN_HOST,
      "replacement",
      "fixture",
      0,
    );
  };
  await page.reload();
  const reply = page.waitForResponse(origin + "/auth/finish");
  await page.getByRole("button").click();
  assert.equal((await reply).status(), 403);
  assert.equal(credential(), "replacement");
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM sessions WHERE account=?").get(owner)
      .n,
    0,
  );
  console.log(
    "PASS viewer enrollment, RP isolation, replay, logout, revocation, owner recovery, session expiry, saved link and in-flight rotation",
  );
} finally {
  globalThis.fetch = originalFetch;
  await browser.close();
  db.close();
}
