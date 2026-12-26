import { recordDocuments } from "./document-time.mjs";
import { admit, maintain } from "../queries/agent-delivery.mjs";
import { scheduledAgents } from "./agent-probes.mjs";
import { collectionOpen } from "./collection.mjs";
import { deliver } from "./delivery.mjs";
import { afterConflict, writeAttempts } from "./contention.mjs";
import { associate } from "./association.mjs";
import { receipt } from "./receipts.mjs";
import { projected } from "../contracts/budget.mjs";
import { countryHeaders, recordActive, recordCountry } from "./country.mjs";
import { destination } from "./rotation.mjs";
import { id, normalize, columns } from "../contracts/events.mjs";
import { deployments } from "../contracts/deployments.mjs";
const disabled = () => new Response(null, { status: 503 });
export async function reserve(bucket, key, amount, limit) {
  if (!bucket || !Number.isSafeInteger(amount) || amount <= 0 || !(limit > 0))
    return false;
  for (let i = 0; i < writeAttempts; i++) {
    if (i) await afterConflict(i - 1);
    const old = await bucket.get(key);
    const used = old ? Number(await old.text()) : 0;
    if (!Number.isSafeInteger(used) || used + amount > limit) return false;
    if (
      await bucket.put(key, String(used + amount), {
        onlyIf: old ? { etagMatches: old.etag } : { etagDoesNotMatch: "*" },
      })
    )
      return true;
  }
  return false;
}
export async function body(request, limit) {
  if (!request.body || Number(request.headers.get("content-length")) > limit)
    throw Error("body");
  const reader = request.body.getReader(),
    decoder = new TextDecoder("utf-8", { fatal: true });
  let data = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    limit -= value.length;
    if (limit < 0) {
      await reader.cancel();
      throw Error("size");
    }
    data += decoder.decode(value, { stream: true });
  }
  return JSON.parse(data + decoder.decode());
}
const credits = new WeakMap();
async function grant(env, source, now, size, terminal = false) {
  const day = new Date(now).toISOString().slice(0, 10);
  const key = "ingest/" + day + "/" + source;
  const cap = {
    reader: 60000000,
    audio: 35000000,
    feedback: 4000000,
    probe: 750000,
    deployment: 250000,
    "agent-delivery": 1000000,
  }[source];
  // Keep separate leases per producer and reserve the last fifth of
  // each data producer's daily budget for terminal events only.
  const leases = credits.get(env.STATE) ?? new Map();
  credits.set(env.STATE, leases);
  const slot = source + (terminal ? "/finish" : "");
  const saved = leases.get(slot);
  if (saved?.key === key && saved.available >= size) {
    saved.available -= size;
    return true;
  }
  const amount = ["agent-delivery", "probe", "deployment"].includes(source)
    ? size
    : Math.max(size, 65536);
  const limit =
    terminal || ["probe", "deployment"].includes(source) ? cap : cap * 0.8;
  if (!(await reserve(env.STATE, key, amount, limit))) {
    // Another request in this isolate may have acquired credit while
    // this one was waiting on a conditional write.
    const available = leases.get(slot);
    if (available?.key !== key || available.available < size) return false;
    available.available -= size;
    return true;
  }
  leases.set(slot, { key, available: amount - size });
  return true;
}
// workerd may expose an empty stream for a zero-length POST.
async function emptyRequest(request) {
  if (!request.body) return true;
  if (Number(request.headers.get("content-length")) > 0) return false;
  const reader = request.body.getReader();
  try {
    return (await reader.read()).done;
  } finally {
    await reader.cancel();
  }
}
export async function ingest(request, env, ctx) {
  const now = Date.now();
  if (!collectionOpen(env, now)) return new Response(null, { status: 410 });
  if (projected(env) >= 450 || env.COLLECT !== "1" || !env.STATE)
    return disabled();
  const source = new URL(request.url).pathname.slice(1);
  if (source === "agent-delivery") return admit(request,env,now,body,grant);
  if (source === "association") {
    if (request.method !== "POST" || env.GROWTH !== "1" || projected(env) >= 400 ||
        !destination(env,now) || env.DISABLED?.split(",").includes("reader") ||
        !env.BROWSER_SECRET || env.BROWSER_SECRET.length < 32) return disabled();
    let input;
    try { input = await body(request, 512); }
    catch { return new Response(null, {status:400}); }
    if (!(await grant(env,"reader",now,4096))) return new Response(null,{status:429});
    return new Response(null,{status:await associate(env,input,now)});
  }
  if (source === "country") {
    if (
      request.method !== "POST" ||
      !(await emptyRequest(request)) ||
      env.GEOGRAPHY !== "1" ||
      env.DISABLED?.split(",").includes("reader")
    )
      return disabled();
    await recordCountry(request, env, now);
    return new Response(null, { status: 202 });
  }
  const sink = destination(env, now);
  if (!sink) return disabled();
  if (
    !["reader", "audio", "feedback"].includes(source) ||
    request.method !== "POST"
  )
    return new Response(null, { status: 404 });
  if (env.DISABLED?.split(",").includes(source)) return disabled();
  let rows;
  const documents = new Map();
  try {
    const batch = await body(request, 24576);
    if (!Array.isArray(batch) || !batch.length || batch.length > 20)
      throw Error("batch");
    rows = batch.map(r => {
      if (source === "reader" && ["reader.active","document.open","narration.window","narration.start"].includes(r.name)) {
        const {document, ...event} = r;
        if (document) documents.set(event.event_id, document);
        return normalize(event, source, env, now);
      }
      return normalize(r, source, env, now);
    });
  } catch {
    return new Response(null, { status: 400 });
  }
  const size = (batch) =>
    new TextEncoder().encode(JSON.stringify(batch)).length;
  const submitted = rows.length;
  const original = rows;
  const record = async (sent, accepted) => {
    if (env.RECEIPTS !== "1") return;
    await receipt(
      env.STATE,
      source,
      now,
      submitted,
      sent,
      accepted,
      { original, forwarded: sent ? rows : [] },
    ).catch(() => {});
  };
  const limited = projected(env) >= 400;
  if (limited || !(await grant(env, source, now, size(rows)))) {
    rows = rows.filter((r) => r.phase === "finish");
    if (!rows.length || !(await grant(env, source, now, size(rows), true))) {
      const refused = record(0, 0);
      if (ctx?.waitUntil) ctx.waitUntil(refused);
      else await refused;
      return limited ? disabled() : new Response(null, { status: 429 });
    }
  }
  // The caller can disconnect between journal reservation and acknowledgement.
  // Extend the lifetime of this one admitted send through its receipt. Never
  // replay a batch on a missing acknowledgement or delay a response on receipts.
  const delivery = deliver(env, sink, source, now, rows);
  const checkpoint = delivery.then(
    () => record(rows.length, rows.length),
    () => record(rows.length, 0),
  );
  if (ctx?.waitUntil) ctx.waitUntil(checkpoint);
  else await checkpoint;
  await delivery;
  if (documents.size) {
    const task = recordDocuments(env.STATE, now, rows, documents).catch(() => {
      console.warn("Document time update failed");
    });
    if (ctx?.waitUntil) ctx.waitUntil(task);
    else await task;
  }
  if (source === "reader" && request.headers.has("X-TPR-Map")) {
    const task = recordActive(request, env, now, rows).catch(()=>{});
    if (ctx?.waitUntil) ctx.waitUntil(task);
    else await task;
  }
  return new Response(null, {
    status: 202,
    headers: rows.length === submitted ? {} : { "X-TPR-Partial": "1" },
  });
}
export async function forward(request, env) {
  if (!collectionOpen(env, Date.now())) return new Response(null, { status: 410 });
  const countryOnly = env.GEOGRAPHY === "1" && new URL(request.url).search === "?country";
  if (!env.TELEMETRY || (!countryOnly && env.COLLECT !== "1") || !env.OBS_LIMIT)
    return new Response(null, { status: 404 });
  if (
    request.method !== "POST" ||
    request.headers.get("Origin") !== new URL(request.url).origin ||
    request.headers.get("Content-Type")?.split(";")[0] !== "application/json"
  )
    return new Response(null, { status: 403 });
  try {
    if (
      !(
        await env.OBS_LIMIT.limit({
          key: request.headers.get("CF-Connecting-IP") || "local",
        })
      ).success
    )
      return new Response(null, { status: 429 });
    if (new URL(request.url).search === "?country") {
      const headers = countryHeaders(request, env);
      if (!headers || !(await emptyRequest(request)))
        return new Response(null, { status: 204 });
      return await env.TELEMETRY.fetch("https://ingest/country", {
        method: "POST",
        headers,
        signal: AbortSignal.timeout(3000),
      });
    }
    const url = new URL(request.url);
    const association = url.search === "?association";
    if (url.search && (!association || env.GROWTH !== "1" ||
        url.origin !== "https://tipitakapalireader.org")) return new Response(null,{status:404});
    return await env.TELEMETRY.fetch(association ? "https://ingest/association" : "https://ingest/reader", {
      method: "POST",
      headers: !association && /^[a-f0-9]{32}$/.test(request.headers.get("X-TPR-Map"))
        ? {...countryHeaders(request, env), "X-TPR-Map":request.headers.get("X-TPR-Map")} : {},
      body: request.body,
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    return disabled();
  }
}
// Record attempts independently of the pipeline so a failed send remains visible.
// Only scheduled probes participate. Ad hoc benchmarks have their own ID series.
async function rememberProbe(bucket, row, now) {
  for (let i = 0; i < 4; i++) {
    const previous = await bucket.get("probe-attempts");
    const attempts = (previous ? await previous.json() : []).filter(
      (a) => now - a.at <= 7 * 86400000,
    );
    attempts.push({ id: row.event_id, at: now });
    if (
      await bucket.put("probe-attempts", JSON.stringify(attempts), {
        onlyIf: previous
          ? { etagMatches: previous.etag }
          : { etagDoesNotMatch: "*" },
      })
    )
      return;
  }
  throw Error("probe ledger unavailable");
}
export async function probe(env, now = Date.now(), scheduled = false) {
  if (!collectionOpen(env, now) || projected(env) >= 450 || env.PROBES !== "1" || env.COLLECT !== "1")
    return;
  const row = normalize(
    {
      schema_version: 1,
      name: "telemetry.probe",
      phase: "point",
      trace_id: id(),
      span_id: id(16),
      event_id: id(),
      interaction_id: id(),
      occurred_at_ms: now,
    },
    "probe",
    env,
    now,
  );
  if (scheduled) await rememberProbe(env.STATE, row, now);
  if (await grant(env, "probe", now, 1024))
    await deliver(env, destination(env, now), "probe", now, [row]);
}

// Read only the trusted build manifest. There is deliberately no HTTP route
// for deployments, even on the private service binding.
export async function publishReleases(env, now = Date.now()) {
  if (
    env.COLLECT !== "1" ||
    !collectionOpen(env, now) ||
    env.RELEASE_EVENTS !== "1" ||
    projected(env) >= 400 ||
    !env.STATE ||
    !env.READER_DEPLOYMENTS ||
    !env.STAGE
  )
    return 0;
  const recent = deployments(env).filter(
    (d) => d.at <= now && now - d.at < 7 * 86400000,
  );
  if (!recent.length) return 0;
  const sink = destination(env, now);
  if (!sink) throw Error("missing release stream");
  // Checkpoint only after successful delivery. Stable IDs allow safe retries
  // after a lost send response or competing scheduled invocations.
  const key = "ingest/releases-v1";
  const prior = await env.STATE.get(key);
  const sent = new Set(prior ? await prior.json() : []);
  const retained = [];
  const rows = [];
  for (const d of recent) {
    const identity = JSON.stringify([
      env.STAGE,
      "reader",
      d.at,
      d.build,
      d.rollback,
    ]);
    if (sent.has(identity)) {
      retained.push(identity);
      continue;
    }
    if (rows.length === 20) continue;
    const bytes = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(identity),
    );
    const digest = Array.from(new Uint8Array(bytes), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    rows.push(
      normalize(
        {
          schema_version: 1,
          name: "release.published",
          phase: "point",
          occurred_at_ms: d.at,
          release_action: d.rollback ? "rollback" : "publish",
          trace_id: digest.slice(32),
          interaction_id: digest.slice(32),
          event_id: digest.slice(0, 32),
          span_id: digest.slice(0, 16),
        },
        "deployment",
        { STAGE: env.STAGE, RELEASE: d.build },
        now,
      ),
    );
    retained.push(identity);
  }
  if (!rows.length) return 0;
  const size = new TextEncoder().encode(JSON.stringify(rows)).length;
  if (!(await grant(env, "deployment", now, size))) return 0;
  await deliver(env, sink, "deployment", now, rows);
  const saved = await env.STATE.put(key, JSON.stringify(retained), {
    onlyIf: prior ? { etagMatches: prior.etag } : { etagDoesNotMatch: "*" },
  });
  if (!saved) throw Error("release checkpoint changed");
  return rows.length;
}
export const schema = Object.entries(columns).map(([name, type]) => ({
  name,
  type,
  required: false,
}));
export default {
  async fetch(req, env, ctx) {
    let result;
    try {
      result = await ingest(req, env, ctx);
    } catch {
      result = disabled();
    }
    // Failure accounting must never delay or change the intake response.
    // Bound writes even when a bad client repeatedly submits invalid data.
    if (
      ctx?.waitUntil &&
      collectionOpen(env, Date.now()) &&
      env.STATE &&
      env.COLLECT === "1" &&
      !(projected(env) >= 450) &&
      ([400, 429, 503].includes(result.status) ||
        result.headers.has("X-TPR-Partial"))
    ) {
      const key =
        "refused/" +
        new Date().toISOString().slice(0, 10) +
        "/" +
        result.status;
      ctx.waitUntil(reserve(env.STATE, key, 1, 1000).catch(() => false));
    }
    return result;
  },
  scheduled(controller, env, ctx) {
    const now = Date.now();
    const minute = new Date(controller?.scheduledTime ?? now).getUTCMinutes();
    if(env.AGENT_DB) {
      const collecting = collectionOpen(env,now) && env.COLLECT==="1";
      ctx.waitUntil(maintain(env,now,collecting));
      if(collecting && minute % 30 === 1) ctx.waitUntil(scheduledAgents(env,now));
    }
    // The additional heartbeat must not double the existing probe schedule.
    if(controller?.cron === "6,16,26,36,46,56 * * * *") return;
    ctx.waitUntil(probe(env, Date.now(), true));
    ctx.waitUntil(publishReleases(env));
  },
};
