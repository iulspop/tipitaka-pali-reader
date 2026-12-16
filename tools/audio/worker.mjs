import { hash, catalog } from "./catalog.mjs";
import { candidateInput, stageCandidate } from "./candidate.mjs";
import { publishBatch, publishSplit } from "./publication.mjs";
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

// Both the player and the publication queue must resolve identical cuts.
// A missing piece is actionable only for a live playback request.
async function resolvePieces(env, group) {
  const pieces = splitInput(group);
  const recordings = [];
  while (pieces.length) {
    const piece = pieces.shift();
    const job = await keyFor(piece.text);
    const take = await read(env, job);
    if (take) {
      if (
        take.starts.length !== piece.text.length ||
        !take.prefix.startsWith(job + "/") ||
        take.size <= 0 ||
        take.size % 2
      )
        throw Error("Invalid split master");
      recordings.push({ start: piece.start, take, job });
      continue;
    }
    if (piece.text.length > 512 && (await read(env, "splits/" + job))) {
      const smaller = splitInput(piece.text, Math.ceil(piece.text.length / 2));
      pieces.unshift(
        ...smaller.map((p) => ({ ...p, start: piece.start + p.start })),
      );
      continue;
    }
    return { missing: { piece, job } };
  }
  if (!recordings.length) throw Error("Empty split group");
  return { recordings };
}

async function consume(env, ticket) {
  // A replay only has permission to publish existing masters. Never pass
  // its token to the paid claim path, even if the recipe changes.
  if (ticket?.kind === "release") {
    const [index, , length, edit] = JSON.parse(ticket.idx);
    const release = await read(env, "private/timings/current");
    if (!release) throw Error("Publication paused");
    await consume(env, {
      kind: edit ? "stage" : length ? "assemble" : "publish",
      edit,
      index,
      release: release.id,
      doc: ticket.doc,
      job: ticket.job,
    });
    await pool(env)("published", { token: ticket.token });
    return;
  }
  if (ticket?.kind === "assemble") {
    const doc = await catalog(env, ticket.doc);
    const { recordings } = await resolvePieces(env, doc.groups[ticket.index]);
    if (recordings)
      await publishSplit(
        env.AUDIO,
        ticket.release,
        ticket.doc,
        doc.groups,
        ticket.index,
        recordings,
      );
    return;
  }
  if (ticket?.kind === "stage") {
    await stageCandidate(env, ticket);
    return;
  }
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
    const [index, start, length, edit] = JSON.parse(claim.idx);
    const revision = edit
      ? await candidateInput(doc.groups[index], edit)
      : null;
    const text = revision
      ? revision.text
      : length
        ? doc.groups[index].slice(start, start + length)
        : batchFor(doc, index).text;
    if ((revision?.job ?? (await keyFor(text))) !== ticket.job)
      throw Error("Plan changed");
    if (await read(env, ticket.job)) {
      report.cached = true;
    } else {
      attempt = await env.DB.prepare(
        "INSERT INTO attempts(job, chars) VALUES (?,?) RETURNING id",
      )
        .bind(ticket.job, text.length)
        .first();
      const take = await generate(
        env,
        ticket.job,
        text,
        report,
        revision?.seed,
      );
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
}

async function serve(request, env) {
  const { pathname, searchParams } = new URL(request.url);
  const intent = searchParams.get("intent");
  const priority = intent === "stall" ? 0 : intent === "prefetch" ? 2 : 1;
  if (pathname === "/v2/wait" && request.method === "POST") {
    // Plain text avoids a browser preflight and keeps handles out of URLs.
    if (!request.body || Number(request.headers.get("content-length")) > 36)
      return new Response(null, { status: 400 });
    let receipt = "";
    for await (const chunk of request.body) {
      if (receipt.length + chunk.byteLength > 36)
        return new Response(null, { status: 400 });
      receipt += new TextDecoder("ascii").decode(chunk);
    }
    if (
      !env.POOL ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(receipt)
    )
      return new Response(null, { status: 400 });
    const status = await pool(env)("poll", { receipt, priority });
    if (status.state === "refresh") return new Response(null, { status: 204 });
    return Response.json(status, {
      status: status.state === "paused" ? 503 : 202,
    });
  }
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
    const { missing, recordings } = await resolvePieces(env, group);
    if (!missing) return joinedSegment(env.AUDIO, recordings, group.length);
    job = missing.job;
    chars = missing.piece.text.length;
    locator = [index, missing.piece.start, chars];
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
