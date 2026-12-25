import { body } from "../ingest/worker.mjs";
import { validId } from "../contracts/events.mjs";

// Private message context. Only the enabled owner inbox receives attachment handles.
export async function support(request, env, role, now = Date.now()) {
  if (
    !env.REPORTS ||
    !["owner", "support"].includes(role) ||
    request.method !== "POST"
  )
    return new Response(null, { status: 403 });
  let input;
  try {
    input = await body(request, 4096);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (
    typeof input?.thread === "string" &&
    /^[a-f0-9]{64}$/.test(input.thread)
  ) {
    const object = await env.REPORTS.get("threads/" + input.thread);
    if (!object) return new Response(null, { status: 404 });
    const messages = await object.json();
    // Append-only threads keep older page offsets stable as messages arrive.
    const end = input.before ?? messages.length;
    if (!Number.isSafeInteger(end) || end < 0 || end > messages.length)
      return new Response(null, {status:400});
    const start = Math.max(0, end - 20);
    const rows = await Promise.all(
      messages.slice(start, end).map(async (m) => {
        let refs = [],
          actions = [];
        if (validId(m.activityRef) && now - Date.parse(m.at) < 30 * 86400000) {
          const obj = await env.REPORTS.get("activity/" + m.activityRef);
          const data = await obj?.json();
          if (
            data?.thread === input.thread &&
            data.id === m.id &&
            data.expires > now
          ) {
            refs = data.traces.filter((t) => validId(t));
            actions = data.actions || [];
          }
        }
        return {
          at: m.at,
          from: m.from,
          text: m.text,
          attachment: role === "owner" && env.MANAGE_FEEDBACK === "1" &&
            m.from === "reader" && m.media ? {id: m.id, type: m.media} : undefined,
          passage: m.passage,
          diagnostics: m.diagnostics,
          refs,
          actions,
          mapping: refs.length ? m.activityRef : undefined,
        };
      }),
    );
    return Response.json({
      rows,
      before: start || undefined,
      revision: role === "owner" ? object.etag : undefined,
      resolved: object.customMetadata?.resolved === "1",
    });
  }
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some(key => key !== "cursor") ||
      (input.cursor !== undefined && (typeof input.cursor !== "string" || !input.cursor.length)))
    return new Response(null, { status: 400 });
  const page = await env.REPORTS.list({
    prefix: "threads/",
    cursor: input.cursor,
    limit: 100,
    include: ["customMetadata"],
  });
  return Response.json({
    cursor: page.truncated ? page.cursor : undefined,
    threads: page.objects
      .map((o) => ({
        thread: o.key.slice(8),
        at: o.uploaded,
        resolved: o.customMetadata?.resolved === "1",
      }))
      .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()),
  });
}

// A trace reference is an identifier. The live report is the grant.
export async function sharedTraceTime(env, mapping, trace, now) {
  if (!env.REPORTS || !validId(mapping) || !validId(trace)) return false;
  const link = await (await env.REPORTS.get("activity/" + mapping))?.json();
  if (
    !link ||
    typeof link.thread !== "string" ||
    !/^[a-f0-9]{64}$/.test(link.thread) ||
    !Number.isFinite(link.expires) ||
    link.expires <= now ||
    !Array.isArray(link.traces) ||
    !link.traces.includes(trace)
  )
    return false;
  const messages = await (
    await env.REPORTS.get("threads/" + link.thread)
  )?.json();
  if (!Array.isArray(messages)) return false;
  const match = messages.find(
    (m) =>
      m.from === "reader" &&
      m.activityRef === mapping &&
      m.id === link.id &&
      Date.parse(m.at) <= now &&
      now - Date.parse(m.at) < 30 * 86400000,
  );
  return match ? Date.parse(match.at) : false;
}
