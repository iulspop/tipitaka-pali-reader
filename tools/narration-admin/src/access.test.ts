import { afterEach, expect, test, vi } from "vitest";
import server from "./server";
vi.mock("@tanstack/solid-start/server-entry", () => ({
  default: { fetch: () => new Response("app") },
}));
const origin = "https://studio.test";
const issuer = "https://fixture.cloudflareaccess.com";
const pool = vi.fn(async () => Response.json({}));
const audit = vi.fn(async () => ({}));
const secret = "a".repeat(40);
const roles = ["owner", "operator", "support", "analyst", "agent"];
const bindings = {
  ADMIN_PASSWORD: secret,
  ADMIN_HOST: "studio.test",
  ACCESS_ISSUER: issuer,
  ACCESS_AUD: "test",
  ACCESS_ROLES: JSON.stringify(
    Object.fromEntries(roles.map((role) => ["sub:" + role, role])),
  ),
  QUERY: "1",
  STATE: {},
  AUDIT: { put: audit },
  POOL: { idFromName: () => 1, get: () => ({ fetch: pool }) },
};
type Env = Parameters<typeof server.fetch>[1];
async function credentials() {
  const keys = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
  vi.stubGlobal("fetch", async (url: string) => {
    expect(url).toBe(issuer + "/cdn-cgi/access/certs");
    return Response.json({ keys: [{ ...jwk, kid: "k" }] });
  });
  const enc = (o: unknown) =>
    Buffer.from(JSON.stringify(o)).toString("base64url");
  return async (
    sub: string,
    exp = Date.now() / 1000 + 600,
    extra: Record<string, unknown> = {},
  ) => {
    const text =
      enc({ alg: "RS256", kid: "k" }) +
      "." +
      enc({ iss: issuer, type: "app", sub, aud: ["test"], exp, ...extra });
    return (
      text +
      "." +
      Buffer.from(
        await crypto.subtle.sign(
          keys.privateKey.algorithm.name,
          keys.privateKey,
          new TextEncoder().encode(text),
        ),
      ).toString("base64url")
    );
  };
}
const send = (
  path: string,
  jwt: string,
  host = origin,
  source = origin,
  method = "POST",
  env: unknown = bindings,
) =>
  server.fetch(
    new Request(host + path, {
      method,
      headers: {
        origin: source,
        "Content-Type": "application/json",
        "Cf-Access-Jwt-Assertion": jwt,
        Authorization: "Basic " + btoa("admin:" + secret),
      },
      body: method === "POST" ? "{}" : undefined,
    }),
    env as Env,
  );
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const writes = [
  "configure",
  "reconcile",
  "republish",
  "candidate",
  "books/retry",
  "review",
  "releases",
].map((path) => "/api/" + path);
test("all narration writes enforce roles, host, credential expiry and origin before touching state", async () => {
  const sign = await credentials();
  const owner = await sign("owner");
  const denied = await Promise.all([
    sign("support"),
    sign("analyst"),
    sign("agent"),
    sign("unknown"),
    sign("owner", 1),
  ]);
  for (const path of writes) {
    for (const token of ["", ...denied])
      expect((await send(path, token)).status).toBe(403);
    for (const host of [
      "http://studio.test",
      "https://old.test",
      "https://direct.workers.dev",
    ])
      expect((await send(path, owner, host, host)).status).toBe(403);
    expect((await send(path, owner, origin, "https://other.test")).status).toBe(
      403,
    );
  }
  expect(pool).not.toHaveBeenCalled();
  expect(JSON.stringify(audit.mock.calls)).toContain("deny");
  expect(JSON.stringify(audit.mock.calls)).not.toContain(owner);
  expect((await send("/api/configure", await sign("operator"))).status).toBe(
    200,
  );
  expect(pool).toHaveBeenCalledTimes(1);
});
test("partial Access configuration cannot silently restore basic auth, and analyst access stays distinct", async () => {
  const sign = await credentials();
  for (const role of roles) {
    const token = await sign(role);
    const res = await send(
      "/api/analytics/schema",
      token,
      origin,
      origin,
      "GET",
    );
    expect(res.status).toBe(["operator", "agent"].includes(role) ? 403 : 200);
    expect(res.headers.get("cache-control")).toContain("no-store");
  }
  expect(
    (
      await send("/api/configure", "", origin, origin, "POST", {
        ADMIN_PASSWORD: secret,
        ADMIN_HOST: "studio.test",
      })
    ).status,
  ).toBe(403);
  audit.mockRejectedValueOnce(Error("unavailable"));
  expect((await send("/api/configure", await sign("owner"))).status).toBe(503);
  expect(pool).not.toHaveBeenCalled();
});

test("service identity can read only the daily snapshot and revocation precedes cached reads", async () => {
  const sign = await credentials();
  const jwt = await sign("", undefined, { common_name: "fixture.access" });
  const rolesFor = (role: string) =>
    JSON.stringify({ "service:fixture.access": role, "sub:agent": "agent" });
  const records = new Map<string, string>();
  const get = vi.fn(async (key: string) => {
    if (key.startsWith("agents/daily/v1/aggregate-test/")) {
      const to = Number(key.split("/").pop());
      return Response.json({
        version: 1,
        environment: "test",
        from: to - 86400000,
        to,
        queryId: crypto.randomUUID(),
        indicators: [],
        suppressed: 6,
        fresh: true,
        pending: 0,
      });
    }
    return records.has(key)
      ? { etag: "v1", text: async () => records.get(key) }
      : null;
  });
  const env = {
    ...bindings,
    STAGE: "test",
    AGENTS: "1",
    ACCESS_ROLES: rolesFor("agent"),
    STATE: {
      get,
      put: async (k: string, v: string) => {
        records.set(k, v);
        return { etag: "v1" };
      },
    },
  };
  const schema = "/api/analytics/schema";
  const read = (token: string, config = env, host = origin) =>
    send(schema, token, host, origin, "GET", config);
  expect((await read(jwt)).status).toBe(200);
  for (const host of ["https://old.test", "https://direct.workers.dev"])
    expect((await read(jwt, env, host)).status).toBe(403);
  expect((await read(await sign("agent"))).status).toBe(403);
  expect(
    (await read(jwt, { ...env, ACCESS_ROLES: rolesFor("owner") })).status,
  ).toBe(403);
  expect(
    (await read(await sign("", 1, { common_name: "fixture.access" }))).status,
  ).toBe(403);
  for (const route of [
    ...writes,
    "/api/analytics/support",
    "/api/analytics/trace",
    "/api/analytics/compare",
  ])
    expect((await send(route, jwt, origin, origin, "POST", env)).status).toBe(
      403,
    );
  for (const route of [
    "/",
    "/api/status",
    "/api/analytics/health",
    "/api/analytics/geography",
    "/api/analytics/daily",
  ])
    expect((await send(route, jwt, origin, origin, "GET", env)).status).toBe(
      403,
    );
  expect(get).not.toHaveBeenCalled();
  const query = (config = env) =>
    server.fetch(
      new Request(origin + "/api/analytics/query", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Cf-Access-Jwt-Assertion": jwt,
        },
        body: JSON.stringify({ window: "24h" }),
      }),
      config as unknown as Env,
    );
  expect((await query()).status).toBe(200);
  get.mockClear();
  for (const config of [
    { ...env, AGENTS: "0" },
    { ...env, ACCESS_ROLES: "{}" },
  ])
    expect((await query(config)).status).toBe(403);
  expect(get).not.toHaveBeenCalled();
  expect(pool).not.toHaveBeenCalled();
  expect(JSON.stringify(audit.mock.calls)).not.toContain(jwt);
});

test("support cannot run general analytics and analysts cannot read report mappings", async () => {
  const sign = await credentials();
  const reports = vi.fn();
  const env = { ...bindings, REPORTS: { get: reports } };
  for (const [role, paths] of Object.entries({
    support: ["query", "compare", "daily", "health"],
    analyst: ["support", "trace"],
  })) {
    const jwt = await sign(role);
    for (const path of paths)
      expect(
        (
          await send(
            "/api/analytics/" + path,
            jwt,
            origin,
            origin,
            ["daily", "health"].includes(path) ? "GET" : "POST",
            env,
          )
        ).status,
      ).toBe(403);
  }
  expect(reports).not.toHaveBeenCalled();
});

test("an incomplete cutover and unregistered endpoints fail closed without persisting arbitrary paths", async () => {
  const sign = await credentials();
  const owner = await sign("owner");
  for (const partial of [
    { ADMIN_HOST: "" },
    { ACCESS_ROLES: "" },
    { AGENTS: "1" },
    { AUDIT: { put: audit } },
  ])
    expect(
      (
        await send("/api/configure", "", origin, origin, "POST", {
          ADMIN_PASSWORD: secret,
          ...partial,
        })
      ).status,
    ).toBe(403);
  for (const [path, method] of [
    ["/api/privateword", "GET"],
    ["/api/configure", "GET"],
    ["/api/status", "POST"],
  ])
    expect((await send(path, owner, origin, origin, method)).status).toBe(403);
  expect(pool).not.toHaveBeenCalled();
  expect(JSON.stringify(audit.mock.calls)).not.toContain("privateword");
});

test("a replacement operator regains narration controls without restoring the previous principal or Basic access", async () => {
  const sign = await credentials();
  const original = await sign("operator");
  const backup = await sign("backup");
  const disabled = { ...bindings, ACCESS_ROLES: "{}", QUERY: "0" };
  const recovered = {
    ...disabled,
    ACCESS_ROLES: JSON.stringify({ "sub:backup": "operator" }),
  };
  const configure = (jwt: string, env: unknown) =>
    send("/api/configure", jwt, origin, origin, "POST", env);
  for (const token of ["", original, backup])
    expect((await configure(token, disabled)).status).toBe(403);
  for (const token of ["", original])
    expect((await configure(token, recovered)).status).toBe(403);
  expect((await configure(backup, recovered)).status).toBe(200);
  expect(pool).toHaveBeenCalledTimes(1);
  expect(
    (
      await send(
        "/api/analytics/support",
        backup,
        origin,
        origin,
        "POST",
        recovered,
      )
    ).status,
  ).toBe(403);
  expect(JSON.stringify(audit.mock.calls)).toContain("sub:backup");
});

test("audit and inbox mutations are owner-only and feedback writes require explicit activation", async () => {
  const sign = await credentials();
  const owner = await sign("owner");
  const log = {
    put: audit,
    list: async () => ({
      objects: [
        {
          customMetadata: {
            time: "12",
            role: "agent",
            action: "/api/analytics/query",
            decision: "deny",
            method: "POST",
            actor: "private",
          },
        },
      ],
    }),
  };
  const config = { ...bindings, AUDIT: log, REPORTS: {} };
  for (const role of ["analyst", "support", "operator", "agent"]) {
    const token = await sign(role);
    expect(
      (await send("/api/analytics/audit", token, origin, origin, "GET", config))
        .status,
    ).toBe(403);
    expect(
      (
        await send("/api/analytics/feedback", token, origin, origin, "POST", {
          ...config,
          MANAGE_FEEDBACK: "1",
        })
      ).status,
    ).toBe(403);
  }
  expect(
    (
      await send(
        "/api/analytics/feedback",
        owner,
        origin,
        origin,
        "POST",
        config,
      )
    ).status,
  ).toBe(403);
  const result = await send(
    "/api/analytics/audit",
    owner,
    origin,
    origin,
    "GET",
    config,
  );
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({
    rows: [
      {
        time: 12,
        role: "agent",
        action: "/api/analytics/query",
        decision: "deny",
        method: "POST",
      },
    ],
  });
});

test("an enabled owner can retry a reply, resolve and reopen without replacing a concurrent update", async () => {
  const owner = await (await credentials())("owner");
  const thread = "a".repeat(64);
  const id = crypto.randomUUID();
  let messages = JSON.stringify([
    {
      from: "reader",
      text: "fixture",
      at: new Date().toISOString(),
      id: crypto.randomUUID(),
    },
  ]);
  let metadata: Record<string, string> = {},
    revision = 1,
    conflict = false;
  const store = {
    async get(k: string) {
      expect(k).toBe("threads/" + thread);
      return {
        etag: String(revision),
        body: messages,
        customMetadata: metadata,
        json: async () => JSON.parse(messages),
      };
    },
    async put(
      k: string,
      v: string,
      opts: {
        onlyIf: { etagMatches: string };
        customMetadata?: Record<string, string>;
      },
    ) {
      expect(k).toBe("threads/" + thread);
      if (conflict || opts.onlyIf.etagMatches !== String(revision)) return null;
      metadata = opts.customMetadata ?? {};
      messages = v;
      return { etag: String(++revision) };
    },
  };
  const change = async (action: string, text = "") =>
    server.fetch(
      new Request(origin + "/api/analytics/feedback", {
        method: "POST",
        headers: {
          origin,
          "Content-Type": "application/json",
          "Cf-Access-Jwt-Assertion": owner,
        },
        body: JSON.stringify({ thread, action, text, id }),
      }),
      { ...bindings, REPORTS: store, MANAGE_FEEDBACK: "1" } as unknown as Env,
    );
  expect((await change("reply", "test only")).status).toBe(200);
  expect((await change("reply", "test only")).status).toBe(200);
  expect(JSON.parse(messages)).toHaveLength(2);
  expect((await change("resolve")).status).toBe(200);
  expect(metadata.resolved).toBe("1");
  conflict = true;
  expect((await change("reopen")).status).toBe(409);
  expect(metadata.resolved).toBe("1");
  conflict = false;
  expect((await change("reopen")).status).toBe(200);
  expect(metadata.resolved).toBe("0");
  expect(JSON.stringify(audit.mock.calls)).not.toContain("test only");
});

import {
  fixtures,
  fixtureClock,
} from "../../observability/fixtures/synthetic.mjs";
import { finding } from "../../observability/queries/finding.mjs";

test("fresh service identity reproduces the synthetic daily finding, then loses access", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(fixtureClock + 86400000);
  try {
    const sign = await credentials();
    const jwt = await sign("", undefined, { common_name: "daily.access" });
    const keys = globalThis.fetch;
    const rows = [...fixtures(10)];
    const sql = vi.fn(async () =>
      Response.json({ success: true, result: { rows } }),
    );
    vi.stubGlobal("fetch", (url: string) =>
      url ===
      "https://api.sql.cloudflarestorage.com/api/v1/accounts/fixture/basin-sql/query/test"
        ? sql()
        : keys(url),
    );
    const store = new Map<string, string>();
    const state = {
      get: vi.fn(async (key: string) =>
        store.has(key)
          ? Object.assign(new Response(store.get(key)), { etag: "v1" })
          : null,
      ),
      async put(key: string, value: string) {
        store.set(key, value);
        return { etag: "v1" };
      },
    };
    const env = {
      ...bindings,
      STAGE: "test",
      AGENTS: "1",
      TABLES: "events_20261221",
      SQL_TOKEN: "offline",
      MAX_TABLE_BYTES: 1e6,
      BUCKET: "test",
      ACCOUNT: "fixture",
      ACCESS_ROLES: JSON.stringify({ "service:daily.access": "agent" }),
      STATE: state,
    };
    const run = () =>
      server.fetch(
        new Request(origin + "/api/analytics/query", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Cf-Access-Jwt-Assertion": jwt,
          },
          body: JSON.stringify({ window: "24h" }),
        }),
        env as unknown as Env,
      );
    const notes = {
      name: "narration.start",
      question: "Did George start within 15 seconds?",
      contraryEvidence: "Cache misses and browser family coincide.",
      followUp: "Compare warm and cold playback on each browser.",
    };
    const snapshot = await (await run()).json();
    const first = finding(snapshot, notes);
    expect(first).toMatchObject({
      numerator: 400,
      denominator: 500,
      coverage: 1,
      unknown: 0,
    });
    expect(() =>
      finding(snapshot, { ...notes, contraryEvidence: " " }),
    ).toThrow();
    expect(() =>
      finding(snapshot, { ...notes, name: "feedback.send" }),
    ).toThrow();
    expect(finding(await (await run()).json(), notes)).toEqual(first);
    expect(sql).toHaveBeenCalledTimes(1);
    expect(store.get("agent/2026-12-23")).toBe("2");
    state.get.mockClear();
    env.ACCESS_ROLES = "{}";
    expect((await run()).status).toBe(403);
    expect(state.get).not.toHaveBeenCalled();
    expect(pool).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledTimes(2);
  } finally {
    clock.mockRestore();
  }
});

import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

test("invites require the verified address, expire, bind once and revoke immediately", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("people/schema.sql", "utf8"));
  const email = vi.fn().mockResolvedValue({ messageId: "local" });
  const env = {
    ...bindings,
    OWNER_EMAIL: "owner@example.org",
    INVITES: { send: email },
    REPORTS: {},
    PEOPLE: {
      prepare(sql: string) {
        const stmt = db.prepare(sql);
        return {
          bind(...args: any[]) {
            return {
              first: () => stmt.get(...args),
              run: () => ({ meta: stmt.run(...args) }),
            };
          },
          all: () => ({ results: stmt.all() }),
        };
      },
      batch(items: any[]) {
        return items.map((i) => i.run());
      },
    },
  } as unknown as Env;
  const sign = await credentials(),
    owner = await sign("owner"),
    guest = await sign("guest", undefined, { email: "guest@example.org" }),
    stranger = await sign("another", undefined, {
      email: "another@example.org",
    });
  const post = async (token: string, action: string, input: object) =>
    server.fetch(
      new Request(origin + "/api/people/" + action, {
        method: "POST",
        headers: {
          origin,
          "Content-Type": "application/json",
          "Cf-Access-Jwt-Assertion": token,
        },
        body: JSON.stringify(input),
      }),
      env,
    );
  const get = (token: string, path: string) =>
    send(path, token, origin, origin, "GET", env);
  const invite = { email: "Guest@EXAMPLE.org", role: "viewer" };
  expect(
    (await post(owner, "invite", { ...invite, role: "owner" })).status,
  ).toBe(400);
  expect((await post(owner, "invite", invite)).status).toBe(200);
  expect(email).toHaveBeenCalledWith(
    expect.objectContaining({
      to: "guest@example.org",
      text: expect.stringContaining(origin + "/join"),
    }),
  );
  expect((await post(owner, "invite", invite)).status).toBe(409);
  const row = () =>
    db.prepare("SELECT id FROM members").get() as { id: string };
  const id = row().id;
  expect((await get(guest, "/")).status).toBe(403);
  expect((await get(guest, "/join")).status).toBe(200);
  expect((await post(stranger, "accept", { id })).status).toBe(403);
  db.exec("UPDATE members SET sent=0");
  expect((await post(guest, "accept", { id })).status).toBe(403);
  expect((await post(owner, "invite", invite)).status).toBe(200);
  expect((await post(guest, "accept", { id })).status).toBe(403);
  const active = row();
  expect((await post(guest, "accept", active)).status).toBe(200);
  expect((await post(guest, "accept", active)).status).toBe(403);
  expect((await get(guest, "/")).status).toBe(200);
  expect(
    (await get(await sign("changed", undefined, { email: invite.email }), "/"))
      .status,
  ).toBe(403);
  expect((await get(guest, "/api/people")).status).toBe(403);
  expect((await post(guest, "invite", invite)).status).toBe(403);
  expect(
    await (await get(guest, "/api/analytics/schema")).json(),
  ).toMatchObject({
    support: false,
    explore: true,
    people: false,
    narration: false,
  });
  expect(
    (await post(owner, "role", { ...active, role: "support" })).status,
  ).toBe(200);
  expect(
    await (await get(guest, "/api/analytics/schema")).json(),
  ).toMatchObject({ support: true, explore: true, narration: false });
  expect((await post(owner, "remove", active)).status).toBe(200);
  expect((await get(guest, "/")).status).toBe(403);
  email.mockRejectedValueOnce(Error("delivery failed"));
  expect((await post(owner, "invite", invite)).status).toBe(502);
  expect(row()).toBeUndefined();
  db.close();
});

test("passkey setup needs the Access owner and invitation secrets never enter the member list", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("people/schema.sql", "utf8"));
  const deliveries: string[] = [];
  const env = {
    ...bindings,
    PASSKEYS: "1",
    OWNER_EMAIL: "owner@example.org",
    AUTH_LIMIT: { limit: () => ({ success: true }) },
    INVITES: {
      send: async (mail: { text: string }) => deliveries.push(mail.text),
    },
    PEOPLE: {
      prepare(sql: string) {
        const s = db.prepare(sql);
        return {
          bind(...args: any[]) {
            return {
              first: () => s.get(...args),
              run: () => ({ meta: s.run(...args) }),
            };
          },
          all: () => ({ results: s.all() }),
        };
      },
      batch(stmts: any[]) {
        return stmts.map((s) => s.run());
      },
    },
  } as unknown as Env;
  const sign = await credentials();
  expect(
    (await send("/setup", await sign("analyst"), origin, origin, "POST", env))
      .status,
  ).toBe(403);
  const bootstrap = await send(
    "/setup",
    await sign("owner"),
    origin,
    origin,
    "POST",
    env,
  );
  expect(await bootstrap.json()).toMatchObject({
    register: true,
    options: { rp: { id: "studio.test" } },
  });
  const { people } = await import("./people");
  const who = { subject: "key:owner:studio.test", role: "owner" };
  const result = await people(
    new Request(origin + "/api/people/invite", {
      method: "POST",
      body: JSON.stringify({ role: "viewer", email: "reader@example.org" }),
    }),
    env,
    who,
  );
  expect(result.status).toBe(200);
  const invite = deliveries[0].split("/join#")[1].slice(0, 43);
  expect(
    await (await people(new Request(origin + "/api/people"), env, who)).text(),
  ).not.toContain(invite);
  const start = (token: string) =>
    server.fetch(
      new Request(origin + "/auth/start", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({ invite: token }),
      }),
      env,
    );
  expect((await start("x".repeat(43))).status).toBe(403);
  expect(await (await start(invite)).json()).toMatchObject({
    register: true,
    options: { user: { name: "reader@example.org" } },
  });
  db.exec("DELETE FROM members");
  expect((await start(invite)).status).toBe(403);
  db.close();
});

test("passkey viewer session is read-only and stops working on expiry or removal", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { readFileSync } = await import("node:fs");
  const { digest } = await import("./passkeys");
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(readFileSync("people/schema.sql", "utf8"));
    const id = crypto.randomUUID();
    const token = "v".repeat(43);
    const now = Date.now();
    db.prepare("INSERT INTO members VALUES(?,?,?,?,?,?)").run(
      "viewer@example.invalid",
      id,
      "viewer",
      "key:" + id,
      now,
      now,
    );
    db.prepare("INSERT INTO keys VALUES(?,?,?,?,?)").run(
      id,
      bindings.ADMIN_HOST,
      "test",
      "fixture",
      0,
    );
    db.prepare("INSERT INTO sessions VALUES(?,?,?,?)").run(
      await digest(token),
      bindings.ADMIN_HOST,
      id,
      now + 60000,
    );
    const env = {
      ...bindings,
      PASSKEYS: "1",
      MANAGE_FEEDBACK: "1",
      GROWTH: "1",
      REPORTS: {},
      PEOPLE: {
        prepare: (sql: string) => ({
          bind: (...args: (string | number)[]) => ({
            first: () => db.prepare(sql).get(...args),
          }),
        }),
      },
    } as unknown as Env;
    const visit = (path: string, method = "GET") =>
      server.fetch(
        new Request(origin + path, {
          method,
          headers: {
            origin,
            cookie: "__Host-tpr-admin=" + token,
            "Content-Type": "application/json",
          },
          body: method === "POST" ? "{}" : undefined,
        }),
        env,
      );
    const schema = "/api/analytics/schema";
    const response = await visit(schema);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      explore: true,
      growth: true,
      support: false,
      narration: false,
      audit: false,
      people: false,
      browser: false,
      manageFeedback: false,
    });
    for (const path of ["/api/people", "/api/analytics/audit", "/api/status"])
      expect((await visit(path)).status).toBe(403);
    for (const path of [
      ...writes,
      "/api/people/invite",
      "/api/people/remove",
      "/api/people/role",
      "/api/analytics/browser",
      "/api/analytics/trace",
      "/api/analytics/feedback",
      "/api/analytics/support",
    ])
      expect((await visit(path, "POST")).status).toBe(403);
    expect(pool).not.toHaveBeenCalled();
    db.exec("UPDATE sessions SET expires=0");
    expect((await visit(schema)).status).toBe(403);
    db.prepare("UPDATE sessions SET expires=?").run(now + 60000);
    expect((await visit(schema)).status).toBe(200);
    db.exec("DELETE FROM members");
    expect((await visit(schema)).status).toBe(403);
  } finally {
    db.close();
  }
});

test("narration fallback requires operator access and never requests provider state", async () => {
  const sign = await credentials();
  for (const role of roles) {
    const result = await send("/api/narration-access", await sign(role), origin, origin, "GET");
    if (role === "owner" || role === "operator") {
      expect(result.status).toBe(200);
      expect(await result.json()).toEqual({
        narration: true, explore: false, support: false, passkeys: false,
      });
    } else expect(result.status).toBe(403);
  }
  expect(pool).not.toHaveBeenCalled();
});

test("rejected analyst filters leave a denial in the audit without retaining the filter", async () => {
  const sign = await credentials();
  const result = await server.fetch(new Request(origin + "/api/analytics/query", {
    method: "POST",
    headers: { origin, "Content-Type": "application/json", "Cf-Access-Jwt-Assertion": await sign("analyst") },
    body: JSON.stringify({ window: "invalid-private-window" }),
  }), bindings as unknown as Env);
  expect(result.status).toBe(400);
  const calls = audit.mock.calls as unknown as [string, string][];
  expect(calls.at(-1)?.[0]).toBe(calls[0][0]);
  expect(JSON.parse(calls.at(-1)![1])).toMatchObject({ role: "analyst", decision: "deny" });
  expect(JSON.stringify(calls)).not.toContain("invalid-private-window");
});

test("an invited support session can only inspect a trace still shared in the inbox", async () => {
  const { week } = await import("../../observability/ingest/rotation.mjs");
  const now = Date.now();
  const trace = "1".repeat(32);
  const mapping = "2".repeat(32);
  const thread = "3".repeat(64);
  const other = "4".repeat(32);
  const message = {
    id: "m",
    from: "reader",
    activityRef: mapping,
    at: new Date(now).toISOString(),
  };
  const link = {
    thread,
    id: message.id,
    traces: [trace],
    expires: now + 60000,
  };
  const reports = new Map<string, unknown>([
    ["threads/" + thread, [message]],
    ["activity/" + mapping, link],
  ]);
  let role = "support";
  const decisions = new Map<
    string,
    { role: string; action: string; decision: string }
  >();
  const env = {
    ...bindings,
    PASSKEYS: "1",
    AUDIT: {
      put: async (key: string, data: string) =>
        decisions.set(key, JSON.parse(data)),
    },
    PEOPLE: {
      prepare: () => ({
        bind: () => ({ first: () => ({ account: "guest", role }) }),
      }),
    },
    REPORTS: {
      get: async (key: string) =>
        reports.has(key) ? Response.json(reports.get(key)) : null,
    },
    STATE: { get: async () => null, put: async () => ({ etag: "test" }) },
    STAGE: "test",
    TABLES: [week(now - 86400000), week(now)].join(","),
    MAX_TABLE_BYTES: 1000000,
    SQL_TOKEN: "offline",
  } as unknown as Env;
  const sql = vi.fn(async () =>
    Response.json({
      success: true,
      result: {
        rows: [trace, other].map((trace_id) => ({
          trace_id,
          session_id: "private",
          producer: "reader",
          origin: "reader",
          name: "reader.start",
          phase: "start",
          event_id: trace_id,
          occurred_at_ms: now,
        })),
      },
    }),
  );
  vi.stubGlobal("fetch", sql);
  const post = (path: string, body: object) =>
    server.fetch(
      new Request(origin + "/api/analytics/" + path, {
        method: "POST",
        headers: {
          origin,
          cookie: "__Host-tpr-admin=" + "t".repeat(43),
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      }),
      env,
    );
  const grant = { window: "24h", trace, mapping };
  const inbox = await post("support", { thread });
  expect(await inbox.json()).toMatchObject({
    rows: [{ refs: [trace], mapping }],
  });
  const response = await post("trace", grant);
  expect(response.status).toBe(200);
  const report = (await response.json()) as { rows: unknown[] };
  expect(report.rows).toHaveLength(1);
  expect(report.rows[0]).toMatchObject({ trace_id: trace });
  expect(JSON.stringify(report)).not.toContain("private");
  expect(report).not.toHaveProperty("relatedQuery");
  expect(sql).toHaveBeenCalledTimes(1);
  expect((await post("trace", { window: "24h", trace })).status).toBe(403);
  expect((await post("trace", { ...grant, trace: other })).status).toBe(403);
  expect((await post("feedback", { thread, action: "resolve" })).status).toBe(
    403,
  );
  expect((await post("browser", {})).status).toBe(403);
  link.expires = now - 1;
  expect((await post("trace", grant)).status).toBe(403);
  link.expires = now + 60000;
  reports.set("threads/" + thread, []);
  expect((await post("trace", grant)).status).toBe(403);
  reports.set("threads/" + thread, [message]);
  const traces = () =>
    [...decisions.values()].filter((e) => e.action === "/api/analytics/trace");
  expect(traces().map((e) => e.decision)).toEqual([
    "admit",
    "deny",
    "deny",
    "deny",
    "deny",
  ]);
  expect(traces().every((e) => e.role === "readerSupport")).toBe(true);
  role = "viewer";
  expect((await post("trace", grant)).status).toBe(403);
  expect(sql).toHaveBeenCalledTimes(1);
  expect(traces().at(-1)).toMatchObject({ role: "analyst", decision: "deny" });
  for (const value of [trace, mapping, thread, other])
    expect(JSON.stringify([...decisions.values()])).not.toContain(value);
});

test("a signed research assertion expiring during audit or cached read cannot return data", async () => {
  const start = Date.UTC(2026,11,23,12);
  const clock = vi.spyOn(Date, "now").mockReturnValue(start);
  try {
    const sign = await credentials();
    const jwt = await sign("", start / 1000 + 5, {
      common_name: "daily.access", aud: ["research"]
    });
    for (const delay of ["none","audit","snapshot"]) {
      clock.mockReturnValue(start);
      const expire = () => clock.mockReturnValue(start + 5000);
      const log: string[] = [];
      const get = vi.fn(async (key: string) => {
        if (!key.startsWith("agents/daily/v1/aggregate-test/")) return null;
        if (delay === "snapshot") expire();
        const to = Number(key.split("/").pop());
        return Response.json({
          version: 1, environment: "test", from: to - 86400000, to,
          queryId: crypto.randomUUID(), indicators: [], suppressed: 6,
          fresh: true, pending: 0
        });
      });
      const env = {
        ...bindings, AGENTS:"1", STAGE:"test", PASSKEYS:"1",
        AGENT_AUD:"research", AGENT_CLIENT_ID:"daily.access",
        AGENT_EXPIRES:String(start+3600000),
        AUDIT: {put: async (_key:string, value:string) => {
          log.push(JSON.parse(value).decision);
          if (delay === "audit") expire();
        }},
        STATE: {get, put:async () => ({etag:"v1"})}
      };
      const response = await server.fetch(new Request(origin + "/api/research/query", {
        method: "POST",
        headers: {"Content-Type":"application/json","Cf-Access-Jwt-Assertion":jwt},
        body:JSON.stringify({window:"24h"})
      }),env as unknown as Env);
      expect(response.status).toBe(delay === "none" ? 200 : 403);
      expect(log.at(-1)).toBe(delay === "none" ? "admit" : "deny");
      if (delay === "audit") expect(get).not.toHaveBeenCalled();
      if (delay !== "none") expect(await response.text()).toBe("");
    }
  } finally {
    clock.mockRestore();
  }
});
