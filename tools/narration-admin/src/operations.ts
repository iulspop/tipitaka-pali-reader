import { chat, inboxMedia } from "../../feedback/worker.mjs";
import { body } from "../../observability/ingest/worker.mjs";
const reject = (status: number) => new Response(null, { status });
export async function manageFeedback(
  request: Request,
  env: { MANAGE_FEEDBACK?: string; REPORTS?: R2Bucket },
  role: string,
) {
  if (role !== "owner" || env.MANAGE_FEEDBACK !== "1" || !env.REPORTS)
    return reject(403);
  let input;
  try {
    input = await body(request, 20000);
  } catch {
    return reject(400);
  }
  if (typeof input?.thread !== "string" || !/^[a-f0-9]{64}$/.test(input.thread))
    return reject(400);
  const { thread, action, text, id } = input;
  if (action === "media") return inboxMedia(env.REPORTS, thread, id);
  if (action === "reply") {
    if (typeof text !== "string" || !text.trim() || typeof id !== "string")
      return reject(400);
    const res = await chat(env, { action: "send", thread, id, text }, true);
    return res.ok ? Response.json({ ok: true }) : reject(res.status);
  }
  if (action !== "resolve" && action !== "reopen") return reject(400);
  const key = "threads/" + thread,
    obj = await env.REPORTS.get(key);
  if (!obj) return reject(404);
  if (input.revision !== undefined && input.revision !== obj.etag)
    return reject(409);
  const saved = await env.REPORTS.put(key, obj.body, {
    onlyIf: { etagMatches: obj.etag },
    customMetadata: {
      ...obj.customMetadata,
      resolved: action === "resolve" ? "1" : "0",
    },
  });
  return saved ? Response.json({ ok: true }) : reject(409);
}

export async function recentAccess(bucket: R2Bucket, role: string) {
  if (role !== "owner") return reject(403);
  const page = await bucket.list({
    prefix: "audit/recent/",
    limit: 25,
    include: ["customMetadata"],
  });
  const rows = page.objects.flatMap((o) => {
    const m = o.customMetadata;
    if (!m) return [];
    return [
      {
        role: m.role,
        method: m.method,
        action: m.action,
        decision: m.decision,
        time: Number(m.time),
      },
    ];
  });
  return Response.json({ rows });
}
