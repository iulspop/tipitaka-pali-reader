import { Buffer } from "node:buffer";
import { digest } from "./passkeys";
import { body } from "../../observability/ingest/worker.mjs";

export interface PeopleBindings {
  PASSKEYS?: string;
  AUTH_LIMIT?: RateLimit;
  PEOPLE?: D1Database;
  INVITES?: SendEmail;
  ADMIN_HOST?: string;
  OWNER_EMAIL?: string;
  REPORTS?: R2Bucket;
}
const week = 7 * 86400000;
const reject = (status: number, error: string) =>
  Response.json({ error }, { status });
function address(value: unknown) {
  if (typeof value !== "string") return "";
  const email = value.trim().toLowerCase();
  return email.length <= 254 &&
    !email.includes("..") &&
    /^[a-z0-9_+-][a-z0-9._+-]{0,63}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email)
    ? email
    : "";
}

// Only called after Access signature, issuer, audience and lifetime checks.
export async function member(db: D1Database, subject: string, claim: unknown) {
  const email = address(claim);
  if (!email) return null;
  const row = await db
    .prepare("SELECT id, role, subject, sent FROM members WHERE email=?")
    .bind(email)
    .first<{
      id: string;
      role: string;
      subject: string | null;
      sent: number;
    }>();
  if (!row || !["viewer", "support"].includes(row.role)) return null;
  if (row.subject === subject)
    return {
      subject,
      role: row.role === "support" ? "readerSupport" : "analyst",
    };
  if (row.subject !== null || row.sent <= Date.now() - week) return null;
  return { subject, role: "pending", invitation: row.id };
}

export function join(id: string) {
  if (!/^[a-f0-9-]{36}$/.test(id)) return reject(403, "Invalid invitation");
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" type="image/png" sizes="32x32" href="/favicon.png?v=tpr-1" /><title>Join TPR Admin</title>
  <style>body{margin:14vh auto;padding:24px;max-width:28rem;background:#171512;color:#f6eddd;font:17px/1.55 system-ui}h1{font:italic 2.4rem Georgia;color:#f2c586}button{background:#f2c586;color:#241f19;border:0;border-radius:24px;padding:12px 20px;font:inherit}</style>
  <h1>Tipiṭaka Pāḷi Reader</h1><p>You've been invited to the TPR dashboard.</p><button>Accept invitation</button><p role="alert"></p>
  <script>const b=document.querySelector("button"); b.onclick=async()=>{ b.disabled=true;try{const r=await fetch("/api/people/accept",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:"${id}"})});if(r.ok && (await r.json()).ok){location.replace("/");return}}catch{}document.querySelector("[role=alert]").textContent="Couldn’t accept this invitation. Reload to check your access.";b.disabled=false}</script></html>`,
    { headers: { "content-type": "text/html; charset=utf-8" } },
  );
}

export async function people(
  request: Request,
  env: PeopleBindings,
  who: { role: string; subject: string; invitation?: string },
) {
  const db = env.PEOPLE,
    now = Date.now();
  if (!db) return reject(404, "People disabled");
  const path = new URL(request.url).pathname;
  if (request.method === "GET" && path === "/join")
    return who.role === "pending"
      ? join(who.invitation ?? "")
      : new Response(null, { status: 303, headers: { location: "/" } });
  if (who.role === "owner" && request.method === "GET") {
    const { results } = await db
      .prepare("SELECT email,id,role,sent,accepted FROM members ORDER BY email")
      .all();
    return Response.json({
      owner: env.OWNER_EMAIL,
      members: results,
      support: !!env.REPORTS,
      sending: !!env.INVITES,
      expiresBefore: now - week,
    });
  }
  let input;
  try {
    input = await body(request, 1024);
  } catch {
    return reject(400, "Invalid request");
  }
  if (
    path === "/api/people/accept" &&
    who.role === "pending" &&
    who.invitation &&
    input?.id === who.invitation
  ) {
    const result = await db
      .prepare(
        "UPDATE members SET subject=?,accepted=? WHERE id=? AND subject IS NULL AND sent>?",
      )
      .bind(who.subject, now, who.invitation, now - week)
      .run();
    return result.meta.changes === 1
      ? Response.json({ ok: true })
      : reject(409, "Invitation no longer available");
  }
  if (who.role !== "owner") return reject(403, "Owner only");
  const { id, role } = input ?? {};
  const validId = typeof id === "string" && /^[a-f0-9-]{36}$/.test(id);
  if (path === "/api/people/remove" && validId) {
    await db.prepare("DELETE FROM members WHERE id=?").bind(id).run();
    return Response.json({ ok: true });
  }
  if (role !== "viewer" && !(role === "support" && env.REPORTS))
    return reject(400, "Choose an available role");
  if (path === "/api/people/role" && validId) {
    const r = await db
      .prepare("UPDATE members SET role=? WHERE id=? AND subject IS NOT NULL")
      .bind(role, id)
      .run();
    return r.meta.changes
      ? Response.json({ ok: true })
      : reject(409, "Refresh the list and try again");
  }
  if (path !== "/api/people/invite") return reject(400, "Invalid request");
  const email = address(input.email);
  if (!email || !env.OWNER_EMAIL || email === address(env.OWNER_EMAIL))
    return reject(400, "Enter a different email address");
  if (!env.INVITES || !env.ADMIN_HOST)
    return reject(503, "Invitation email is unavailable");
  const key = crypto.randomUUID();
  const [, quota] = await db.batch([
    db.prepare("DELETE FROM deliveries WHERE at<=?").bind(now - 86400000),
    db
      .prepare(
        "INSERT INTO deliveries SELECT ?,? WHERE (SELECT count(*) FROM deliveries)<25",
      )
      .bind(key, now),
  ]);
  if (!quota.meta.changes) return reject(429, "Daily invitation limit reached");
  const r = await db
    .prepare(
      "INSERT INTO members(email,id,role,sent) VALUES(?,?,?,?) ON CONFLICT(email) DO UPDATE SET id=excluded.id,role=excluded.role,sent=excluded.sent WHERE members.subject IS NULL AND members.sent <= ?",
    )
    .bind(email, key, role, now, now - week)
    .run();
  if (!r.meta.changes)
    return reject(
      409,
      "This person already has access or a pending invitation",
    );
  let link = "https://" + env.ADMIN_HOST + "/join";
  if (env.PASSKEYS === "1") {
    const token = Buffer.from(
      crypto.getRandomValues(new Uint8Array(32)),
    ).toString("base64url");
    await db
      .prepare("INSERT INTO enrollment VALUES(?,?,?,?)")
      .bind(key, await digest(token), env.ADMIN_HOST, now + week)
      .run();
    link += "#" + token;
  }
  const description =
    role === "viewer"
      ? "view reading and audio analytics"
      : "view analytics and read private reader feedback";
  try {
    await env.INVITES.send({
      from: "admin@notify.tipitakapalireader.org",
      to: email,
      subject: "Invitation to Tipiṭaka Pāḷi Reader",
      text: `You've been invited to ${description} in the Tipiṭaka Pāḷi Reader dashboard.\n\nAccept within seven days using this email address.\n${link}\n\nIf you weren't expecting this invitation, you can ignore it.`,
    });
  } catch {
    await db
      .prepare("DELETE FROM members WHERE id=? AND subject IS NULL")
      .bind(key)
      .run();
    return reject(502, "Couldn’t send the invitation. Try again later.");
  }
  return Response.json({ ok: true });
}
