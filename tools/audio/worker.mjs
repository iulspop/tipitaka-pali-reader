import { publishBatch } from "./publication.mjs";
import { pool } from "./pool.mjs";
export { CapacityPool } from "./pool.mjs";
import { batches, splitInput } from "./batches.mjs";
import { deliver } from "./delivery.mjs";
import {
  joinedSegment,
  generate,
  recipe,
  segment,
  NarrationError,
} from "./provider.mjs";

async function hash(value) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

async function catalog(env, id) {
  // Keep individual pilot uploads readable alongside the packed corpus.
  const entry =
    env.DB &&
    (await env.DB.prepare("SELECT archive,offset,size FROM catalog WHERE id=?")
      .bind(id)
      .first());
  let raw;
  if (entry) {
    const source = await env.AUDIO.get("plans/" + entry.archive, {
      range: { offset: entry.offset, length: entry.size },
    });
    if (!source) throw Error("Missing archive");
    raw = await new Response(
      source.body.pipeThrough(new DecompressionStream("gzip")),
    ).text();
  } else {
    const source = await env.AUDIO.get("catalog/" + id);
    if (!source) return null;
    raw = await source.text();
  }
  if ((await hash(raw)) !== id) throw Error("Catalog integrity");
  const groups = JSON.parse(raw);
  const chapters = [];
  for (const [i, group] of groups.entries()) {
    if (!group.length || group.length > 10000) throw Error("Invalid catalog");
    let chapter = chapters.at(-1);
    if (!chapter || chapter.text.length + 2 + group.length > 9500) {
      chapter = { text: "", offsets: new Map() };
      chapters.push(chapter);
    }
    if (chapter.text) chapter.text += "\n\n";
    chapter.offsets.set(i, chapter.text.length);
    chapter.text += group;
  }
  return { groups, chapters };
}

export const keyFor = async (text) =>
  "takes/" + (await hash(JSON.stringify([recipe, text])));
const read = async (env, key) => (await env.AUDIO.get(key))?.json();

function batchFor(doc, index) {
  if (doc.chapters.length === 1 && doc.chapters[0].text.length <= 4500)
    return {
      text: doc.chapters[0].text,
      start: 0,
      end: doc.groups.length,
      offset: doc.chapters[0].offsets.get(index),
    };
  const batch = batches(doc.groups, "progressive").find(
    (b) => b.start <= index && index < b.end,
  );
  let offset = 0;
  for (let i = batch.start; i < index; i++) offset += doc.groups[i].length + 2;
  return { ...batch, offset };
}

async function consume(env, ticket) {
  if (ticket?.kind === "publish") {
    const doc = await catalog(env, ticket.doc);
    const batch = batchFor(doc, ticket.index);
    if ((await keyFor(batch.text)) !== ticket.job)
      throw Error("Catalog changed");
    await publishBatch(
      env.AUDIO,
      ticket.release,
      ticket.doc,
      doc.groups,
      batch,
      ticket.job,
    );
    return;
  }
  // A retired V1 chain must never resume an entire book.
  if (!ticket?.token || !ticket.job) return;
  const call = pool(env);
  const claim = await call("claim", ticket);
  if (!claim) return;
  const report = { ...ticket };
  let attempt;
  try {
    const doc = await catalog(env, claim.doc);
    const [index, start, length] = JSON.parse(claim.idx);
    const text = length
      ? doc.groups[index].slice(start, start + length)
      : batchFor(doc, index).text;
    if ((await keyFor(text)) !== ticket.job) throw Error("Plan changed");
    if (await read(env, ticket.job)) {
      report.cached = true;
    } else {
      attempt = await env.DB.prepare(
        "INSERT INTO attempts(job, chars) VALUES (?,?) RETURNING id",
      )
        .bind(ticket.job, text.length)
        .first();
      const take = await generate(env, ticket.job, text, report);
      report.duration = take.size / 48000;
    }
  } catch (error) {
    report.failure =
      error instanceof NarrationError ? error.message : "transport_or_storage";
    if (report.failure.startsWith("provider_413_") && attempt) {
      await env.AUDIO.put("splits/" + ticket.job, "true");
    }
    if (attempt)
      await env.DB.prepare("UPDATE attempts SET failure=? WHERE id=?")
        .bind(report.failure, attempt.id)
        .run()
        .catch(() => {});
  }
  await call("finish", report);
  // Publication can be retried independently, without a paid claim.
  if (!report.failure) {
    const [index, , length] = JSON.parse(claim.idx);
    if (!length) {
      const release = await read(env, "private/timings/current");
      if (release)
        await env.JOBS.send({
          kind: "publish",
          release: release.id,
          doc: claim.doc,
          index,
          job: ticket.job,
        });
    }
  }
}

async function serve(request, env) {
  const { pathname, searchParams } = new URL(request.url);
  const match = /^\/v1\/([a-f0-9]{64})\/(0|[1-9]\d{0,5})$/.exec(pathname);
  if (!match || request.method !== "POST")
    return new Response(null, { status: 404 });
  const id = match[1],
    index = Number(match[2]);
  const doc = await catalog(env, id);
  if (!doc?.groups[index]) return new Response(null, { status: 404 });
  const group = doc.groups[index];
  const chapter = doc.chapters.find((c) => c.offsets.has(index));
  const key = await keyFor(chapter.text);
  const master = await read(env, key);
  if (master)
    return segment(env.AUDIO, master, chapter.offsets.get(index), group.length);
  const shortKey = await keyFor(group);
  const cached = shortKey === key ? null : await read(env, shortKey);
  if (cached) return segment(env.AUDIO, cached, 0, group.length);
  const batch = batchFor(doc, index);
  let job = await keyFor(batch.text);
  if (job !== key && job !== shortKey) {
    const ready = await read(env, job);
    if (ready) return segment(env.AUDIO, ready, batch.offset, group.length);
  }
  let chars = batch.text.length,
    locator = [index];
  if (batch.oversize || (await read(env, "splits/" + job))) {
    const pieces = splitInput(group);
    const recordings = [];
    while (pieces.length) {
      const piece = pieces.shift();
      job = await keyFor(piece.text);
      const take = await read(env, job);
      if (take) {
        recordings.push({ start: piece.start, take });
        continue;
      }
      if (piece.text.length > 512 && (await read(env, "splits/" + job))) {
        const smaller = splitInput(
          piece.text,
          Math.ceil(piece.text.length / 2),
        );
        pieces.unshift(
          ...smaller.map((p) => ({ ...p, start: piece.start + p.start })),
        );
        continue;
      }
      chars = piece.text.length;
      locator = [index, piece.start, chars];
      break;
    }
    if (locator.length === 1)
      return joinedSegment(env.AUDIO, recordings, group.length);
  }
  if (searchParams.get("check") === "1")
    return new Response(null, { status: 204 });
  if (!env.ELEVENLABS_API_KEY || !env.POOL)
    return new Response(null, { status: 503 });
  const owner = await hash(
    env.ELEVENLABS_API_KEY +
      ":" +
      Math.floor(Date.now() / 86400000) +
      ":" +
      (request.headers.get("CF-Connecting-IP") ?? "local"),
  );
  const intent = searchParams.get("intent");
  const priority = intent === "stall" ? 0 : intent === "prefetch" ? 2 : 1;
  const status = await pool(env)("enter", {
    job,
    doc: id,
    idx: JSON.stringify(locator),
    chars,
    priority,
    owner,
  });
  const pending = ["waiting", "running", "offered"].includes(status.state);
  return Response.json(status, { status: pending ? 202 : 503 });
}

async function measure(request, env) {
  const length = Number(request.headers.get("content-length"));
  if (!request.body || length > 128 || !env.POOL)
    return new Response(null, { status: 400 });
  let values;
  try {
    let n = 0;
    const bytes = new Uint8Array(128);
    for await (const chunk of request.body) {
      bytes.set(chunk, n);
      n += chunk.length;
    }
    values = JSON.parse(new TextDecoder().decode(bytes.subarray(0, n)));
    if (
      !Array.isArray(values) ||
      values.length !== 8 ||
      !values.every(Number.isSafeInteger)
    )
      throw Error("Invalid counters");
  } catch {
    return new Response(null, { status: 400 });
  }
  const network = await hash(
    (env.ELEVENLABS_API_KEY ?? "") +
      ":" +
      Math.floor(Date.now() / 60000) +
      ":" +
      (request.headers.get("CF-Connecting-IP") ?? "local"),
  );
  const { accepted } = await pool(env)("measure", { network, values });
  return new Response(null, { status: accepted ? 204 : 400 });
}
export default {
  async fetch(request, env, ctx) {
    let response;
    try {
      if (
        request.method === "GET" &&
        new URL(request.url).pathname.startsWith("/v2/")
      )
        return await deliver(request, env, ctx);
      response =
        request.method === "OPTIONS"
          ? new Response(null, { status: 204 })
          : request.method === "POST" &&
              new URL(request.url).pathname === "/v2/metrics"
            ? await measure(request, env)
            : await serve(request, env);
    } catch (error) {
      console.error({ event: "audio_request_failed" });
      const code =
        error instanceof NarrationError ? error.message : "unavailable";
      response = Response.json({ code }, { status: 502 });
    }
    response.headers.set("Access-Control-Allow-Origin", "*");
    response.headers.set("Access-Control-Allow-Headers", "Content-Type");
    response.headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  },
  async queue(batch, env) {
    for (const message of batch.messages) await consume(env, message.body);
  },
};
