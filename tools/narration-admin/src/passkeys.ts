import {
  generateRegistrationOptions,
  generateAuthenticationOptions,
  verifyRegistrationResponse,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import { Buffer } from "node:buffer";
import { body } from "../../observability/ingest/worker.mjs";
import { identity } from "../../observability/queries/access.mjs";
import type { PeopleBindings } from "./people";
import login from "./signin.html?raw";
declare const __TPR_SIGNIN__: string;

const nonce = () =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
export async function digest(value: string) {
  return Buffer.from(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
  ).toString("hex");
}
const cookie = "__Host-tpr-admin";
const headers = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
};
const deny = (status = 403) => new Response(null, { status, headers });
const json = (data: object) => Response.json(data, { headers });
export const readCookie = (req: Request) =>
  req.headers
    .get("cookie")
    ?.match(/(?:^|;\s*)__Host-tpr-admin=([\w-]{43})(?:;|$)/)?.[1];
type Env = PeopleBindings & { PASSKEYS?: string; AUTH_LIMIT?: RateLimit };
type Who = { role: string; subject: string };

export async function authenticate(
  req: Request,
  env: Env,
): Promise<Response | Who> {
  const db = env.PEOPLE,
    host = env.ADMIN_HOST,
    url = new URL(req.url),
    path = url.pathname;
  if (!db || !host || env.PASSKEYS !== "1" || url.origin !== "https://" + host)
    return deny();
  const now = Date.now(),
    owner = "owner:" + host;
  const stmt = (sql: string, ...args: unknown[]) =>
    db.prepare(sql).bind(...args);
  if (
    path.startsWith("/auth/") ||
    (path === "/setup" && req.method === "POST")
  ) {
    if (
      req.method !== "POST" ||
      req.headers.get("origin") !== url.origin ||
      req.headers.get("content-type") !== "application/json"
    )
      return deny();
    if (
      !env.AUTH_LIMIT ||
      !(
        await env.AUTH_LIMIT.limit({
          key: req.headers.get("CF-Connecting-IP") ?? "local",
        })
      ).success
    )
      return deny(429);
    const data = await body(req, 16384);
    if (path === "/auth/logout") {
      const session = readCookie(req);
      if (session)
        await stmt(
          "DELETE FROM sessions WHERE digest=?",
          await digest(session),
        ).run();
      return new Response(null, {
        status: 204,
        headers: {
          ...headers,
          "set-cookie":
            cookie + "=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0",
        },
      });
    }
    if (path === "/auth/start" || path === "/setup") {
      let account: string | null = null,
        email = "";
      if (path === "/setup") {
        const auth = await identity(req, env, undefined);
        if (
          auth?.role !== "owner" ||
          !env.OWNER_EMAIL ||
          (await stmt("SELECT 1 FROM keys WHERE account=?", owner).first())
        )
          return deny();
        account = owner;
        email = env.OWNER_EMAIL;
      } else if (data?.invite) {
        if (typeof data.invite !== "string" || data.invite.length !== 43)
          return deny();
        const row = await stmt(
          "SELECT m.id,m.email FROM members m JOIN enrollment e ON m.id=e.account WHERE e.digest=? AND e.host=? AND e.expires>? AND m.subject IS NULL",
          await digest(data.invite),
          host,
          now,
        ).first<{ id: string; email: string }>();
        if (!row) return deny();
        account = row.id;
        email = row.email;
      }
      const options = account
        ? await generateRegistrationOptions({
            rpID: host,
            rpName: "TPR Admin",
            userName: email,
            userID: new TextEncoder().encode(account),
            authenticatorSelection: {
              residentKey: "required",
              userVerification: "required",
            },
          })
        : await generateAuthenticationOptions({
            rpID: host,
            userVerification: "required",
          });
      const id = nonce();
      await db.batch([
        stmt("DELETE FROM challenges WHERE expires<=?", now),
        stmt("DELETE FROM sessions WHERE expires<=?", now),
        stmt(
          "INSERT INTO challenges VALUES(?,?,?,?,?)",
          id,
          host,
          account,
          options.challenge,
          now + 180000,
        ),
      ]);
      return json({ options, id, register: !!account });
    }
    if (
      path !== "/auth/finish" ||
      typeof data?.id !== "string" ||
      typeof data.response?.id !== "string"
    )
      return deny();
    const c = await stmt(
      "DELETE FROM challenges WHERE nonce=? AND host=? AND expires>? RETURNING account,challenge",
      data.id,
      host,
      now,
    ).first<{ account: string | null; challenge: string }>();
    if (!c) return deny();
    const expected = {
      expectedChallenge: c.challenge,
      expectedOrigin: url.origin,
      expectedRPID: host,
      requireUserVerification: true,
      response: data.response,
    };
    let account = c.account;
    if (account) {
      const result = await verifyRegistrationResponse(expected);
      if (!result.verified || !result.registrationInfo) return deny();
      const cred = result.registrationInfo.credential;
      const r = await stmt(
        "INSERT OR IGNORE INTO keys SELECT ?,?,?,?,? WHERE ?=? OR EXISTS (SELECT 1 FROM enrollment e JOIN members m ON e.account=m.id WHERE m.subject IS NULL AND e.account=? AND e.expires>? AND e.host=?)",
        account,
        host,
        cred.id,
        Buffer.from(cred.publicKey).toString("base64url"),
        cred.counter,
        account,
        owner,
        account,
        now,
        host,
      ).run();
      if (!r.meta.changes) return deny();
      if (account !== owner)
        await db.batch([
          stmt(
            "UPDATE members SET subject=?,accepted=? WHERE id=? AND subject IS NULL",
            "key:" + account,
            now,
            account,
          ),
          stmt("DELETE FROM enrollment WHERE account=?", account),
        ]);
    } else {
      const k = await stmt(
        "SELECT account,public_key,counter FROM keys WHERE credential=? AND host=?",
        data.response.id,
        host,
      ).first<{ account: string; public_key: string; counter: number }>();
      if (!k) return deny();
      const result = await verifyAuthenticationResponse({
        ...expected,
        credential: {
          id: data.response.id,
          publicKey: new Uint8Array(Buffer.from(k.public_key, "base64url")),
          counter: k.counter,
        },
      });
      if (!result.verified) return deny();
      account = k.account;
      if (
        !(
          await stmt(
            "UPDATE keys SET counter=? WHERE account=? AND counter=? AND host=? AND credential=?",
            result.authenticationInfo.newCounter,
            account,
            k.counter,
            host,
            data.response.id,
          ).run()
        ).meta.changes
      )
        return deny();
    }
    const session = nonce();
    // Recovery can replace the key while a sign-in is being verified.
    // Issue the session only for the exact credential that just verified.
    const issued = await stmt(
      "INSERT INTO sessions SELECT ?,host,account,? FROM keys WHERE account=? AND host=? AND credential=?",
      await digest(session),
      now + 28800000,
      account,
      host,
      data.response.id,
    ).run();
    if (!issued.meta.changes) return deny();
    return Response.json(
      { ok: true },
      {
        headers: {
          ...headers,
          "set-cookie":
            cookie +
            "=" +
            session +
            "; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800",
        },
      },
    );
  }
  const session = readCookie(req);
  if (session) {
    const row = await stmt(
      "SELECT s.account,m.role FROM sessions s JOIN keys k ON s.account=k.account AND s.host=k.host LEFT JOIN members m ON s.account=m.id AND m.subject='key:'||m.id WHERE s.digest=? AND s.host=? AND s.expires>?",
      await digest(session),
      host,
      now,
    ).first<{ account: string; role: string | null }>();
    if (
      row?.account === owner ||
      row?.role === "viewer" ||
      row?.role === "support"
    )
      return {
        subject: "key:" + row.account,
        role:
          row.account === owner
            ? "owner"
            : row.role === "support"
              ? "readerSupport"
              : "analyst",
      };
  }
  if (req.method !== "GET" || !["/", "/join", "/setup"].includes(path))
    return deny();
  const id = nonce();
  return new Response(
    login
      .replace("SCRIPT_NONCE", id)
      .replace("SIGNIN_JS", () => __TPR_SIGNIN__),
    {
      headers: {
        ...headers,
        "content-type": "text/html; charset=utf-8",
        "content-security-policy":
          "default-src 'none'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; style-src 'unsafe-inline'; script-src 'nonce-" +
          id +
          "'; base-uri 'none'",
      },
    },
  );
}
