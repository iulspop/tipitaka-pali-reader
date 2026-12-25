import { reader, enums } from "../observability/contracts/events.mjs";
import { forward } from "../observability/ingest/worker.mjs";
import { operation } from "../observability/ingest/manual.mjs";
// One private thread per browser secret. Only its digest is used in storage.
const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const threadId = /^[0-9a-f]{64}$/;
const reply = (status, body = {}) =>
  Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
const publicMessages = (messages) =>
  messages.map(({ activityRef, ...message }) => message);
const maxBody = 7 * 1024 * 1024 + 32768;
async function readBody(request) {
  const reader = request.body.getReader(),
    decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0,
    text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBody) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  return JSON.parse(text + decoder.decode());
}
async function digest(key) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(key),
  );
  return Array.from(new Uint8Array(bytes), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
}
const validText = (s, n) => typeof s === "string" && s.length <= n;
const types = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "audio/mp4",
  "audio/webm",
  "audio/ogg",
  "audio/wav",
  "audio/mpeg",
  "video/webm",
  "video/mp4",
]);
// Imported only by the owner-authorized inbox. Resolve membership against
// the current conversation before reading the private object.
export async function inboxMedia(bucket, thread, id) {
  if (typeof thread !== "string" || !threadId.test(thread) ||
      typeof id !== "string" || !uuid.test(id)) return reply(400);
  const messages = await (await bucket.get("threads/" + thread))?.json();
  const message = messages?.find(m => m.id === id && m.from === "reader");
  if (!types.has(message?.media)) return reply(404);
  const object = await bucket.get("media/" + thread + "/" + id);
  if (!object || object.size > 6990508) return reply(404);
  const bytes = Uint8Array.from(atob(await object.text()), c => c.charCodeAt(0));
  return new Response(bytes, {
    headers: {
      "Content-Type": message.media,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}

export async function chat(env, input, admin) {
  const bucket = env.REPORTS;
  if (admin && input.action === "list") {
    const page = await bucket.list({
      prefix: "threads/",
      limit: 100,
      cursor: input.cursor || undefined,
    });
    return reply(200, {
      threads: page.objects.map((o) => ({
        thread: o.key.slice(8),
        updated: o.uploaded,
      })),
      cursor: page.cursor,
    });
  }
  if (
    admin
      ? !validText(input.thread, 64) || !threadId.test(input.thread)
      : !validText(input.key, 36) || !uuid.test(input.key)
  )
    return reply(400);
  const thread = admin ? input.thread : await digest(input.key);
  const name = "threads/" + thread;
  const obj = await bucket.get(name);
  if (!obj && admin) return reply(404);
  const messages = obj ? await obj.json() : [];
  if (input.action === "read")
    return reply(200, { messages: publicMessages(messages) });
  const { id, text = "", passage = "", diagnostics = "", media } = input;
  if (!validText(id, 36) || !uuid.test(id)) return reply(400);
  const prior = messages.find((m) => m.id === id);
  if (input.action === "media") {
    if (!prior?.media) return reply(404);
    const file = await bucket.get("media/" + thread + "/" + id);
    return file ? reply(200, { data: await file.text() }) : reply(404);
  }
  if (
    input.action !== "send" ||
    !validText(text, 3000) ||
    !validText(passage, 1600) ||
    !validText(diagnostics, 800) ||
    (!text.trim() && !media && !passage.trim() && !diagnostics.trim())
  )
    return reply(400);
  if (prior) return reply(200, { messages: publicMessages(messages) });
  const message = {
    id,
    text: text.trim(),
    passage,
    diagnostics,
    from: admin ? "Iuliu" : "reader",
    at: new Date().toISOString(),
  };
  if (media) {
    if (
      !types.has(media.type) ||
      !validText(media.data, 6990508) ||
      !media.data.length ||
      /[^A-Za-z0-9+/=]/.test(media.data) ||
      media.data.length % 4
    )
      return reply(400);
    message.media = media.type;
  }
  let attachment;
  if (!admin && env.SUPPORT_LINKS === "1") {
    const traces =
      Array.isArray(input.activity) &&
      input.activity.length <= 6 &&
      input.activity.every(
        (v) => typeof v === "string" && /^[a-f0-9]{32}$/.test(v),
      )
        ? input.activity
        : [];
    const actions =
      Array.isArray(input.privateActivity) &&
      input.privateActivity.length <= 6 &&
      input.privateActivity.every((v) => {
        if (typeof v !== "string" || v.length > 64) return false;
        const [name, outcome, ...rest] = v.split(" · ");
        return (
          !rest.length &&
          reader.includes(name) &&
          (outcome === "recorded" || enums.outcome.includes(outcome))
        );
      })
        ? input.privateActivity
        : [];
    if (traces.length || actions.length) {
      message.activityRef = crypto.randomUUID().replaceAll("-", "");
      attachment = { thread, id, traces, actions, expires: Date.now() + 30 * 86400000 };
    }
  }
  messages.push(message);
  const body = JSON.stringify(messages);
  if (body.length > 2000000) return reply(413);
  // Create once. Retrying after an interrupted response never replaces a clip.
  if (media)
    await bucket.put("media/" + thread + "/" + id, media.data, {
      onlyIf: { etagDoesNotMatch: "*" },
    });
  const saved = await bucket.put(name, body, {
    onlyIf: obj ? { etagMatches: obj.etag } : { etagDoesNotMatch: "*" },
  });
  if (!saved) return reply(409);
  // Only the winning conditional write can grant access to activity. Failed
  // uploads and racing retries must not leave unreferenced diagnostic records.
  if (attachment) {
    try {
      await bucket.put("activity/" + message.activityRef, JSON.stringify(attachment), {
        onlyIf: { etagDoesNotMatch: "*" },
      });
    } catch {
      // Message delivery remains independent of optional support storage.
    }
  }
  return reply(201, { messages: publicMessages(messages) });
}
export default {
  async fetch(request, env, ctx) {
    if (new URL(request.url).pathname === "/api/telemetry")
      return forward(request, env);
    const url = new URL(request.url);
    if (url.pathname !== "/api/feedback") return reply(404);
    if (request.method !== "POST") return reply(405);
    const auth = request.headers.get("Authorization");
    const admin = !!(env.INBOX_SECRET && auth === "Bearer " + env.INBOX_SECRET);
    if (auth && !admin) return reply(403);
    if (!admin && request.headers.get("Origin") !== url.origin)
      return reply(403);
    if (
      request.headers.get("Content-Type")?.split(";")[0] !== "application/json"
    )
      return reply(415);
    if (Number(request.headers.get("Content-Length")) > maxBody)
      return reply(413);
    const ip = request.headers.get("CF-Connecting-IP") || "local";
    if (!admin && !(await env.LIMIT.limit({ key: "all:" + ip })).success)
      return reply(429);
    let input;
    try {
      input = await readBody(request);
    } catch {
      return reply(400);
    }
    if (input === null) return reply(413);
    if (!input || typeof input !== "object") return reply(400);
    if (
      !admin &&
      input.action === "send" &&
      !(await env.LIMIT.limit({ key: "send:" + ip })).success
    )
      return reply(429);
    const finish =
      !admin && input.action === "send"
        ? operation(
            env,
            ctx,
            "feedback",
            "feedback.delivery",
            input.traceParent,
          )
        : () => {};
    try {
      const response = await chat(env, input, admin);
      finish(response.ok ? "success" : "failure");
      return response;
    } catch {
      finish("failure");
      return reply(503);
    }
  },
};
