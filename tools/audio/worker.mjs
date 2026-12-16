import { previewType, previewEncoder } from "./opus-preview-wire.mjs";
import { longTrial, trialRoot, trialDemand } from "./trials.mjs";
import { remember, matches, groupKeys, lookupKeys } from "./reuse.mjs";
import { hash, catalog } from "./catalog.mjs";
import { candidateInput, stageCandidate } from "./candidate.mjs";
import {
  attachMatches,
  publishBatch,
  publishSplit,
  loadMap,
  read as readDigest,
} from "./publication.mjs";
import { pool, scheduler, streamEnabled, streamLimit } from "./pool.mjs";
export { CapacityPool } from "./pool.mjs";
import { publishOpus } from "./opus-publication.mjs";
import { batches, splitInput, missingRun } from "./batches.mjs";
import { deliver, publicAsset } from "./delivery.mjs";
import {
  earlyGroups,
  joinedSegment,
  generate,
  recipe,
  segment,
  NarrationError,
} from "./provider.mjs";

export const keyFor = async (text) =>
  "takes/" + (await hash(JSON.stringify([recipe, text])));
const read = async (env, key) => (await env.AUDIO.get(key))?.json();

function batchFor(doc, index, span) {
  if (span) {
    const [start, end] = span;
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      start > index ||
      end <= index ||
      end > doc.groups.length
    )
      throw Error("Bad range");
    const text = doc.groups.slice(start, end).join("\n\n");
    if (text.length > 4500) throw Error("Unbounded range");
    const offset = doc.groups
      .slice(start, index)
      .reduce((n, g) => n + g.length + 2, 0);
    return { text, start, end, offset };
  }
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

// A queued batch may have become partially playable through another
// publication. Never change text under the original job hash or receipt.
async function publishedWhileWaiting(
  env,
  id,
  doc,
  index,
  length,
  span,
  etag,
  passages,
) {
  const selected = await env.AUDIO.get(
    "v2/current",
    etag && !passages ? { onlyIf: { etagDoesNotMatch: etag } } : undefined,
  );
  if (!selected?.body) return false;
  const current = await selected.json();
  const { start, end } = length
    ? { start: index, end: index + 1 }
    : batchFor(doc, index, span);
  const revision = current.documents[id];
  if (revision) {
    const manifest = await readDigest(env.AUDIO, "v2/", revision);
    if (manifest.version !== 2 || manifest.edition !== id)
      throw Error("Incompatible edition");
    if (manifest.entries.slice(start, end).some((row) => row.length))
      return true;
  }
  // D1 can finish indexing after the selector changed. Use the existing
  // fingerprints even if the listener saw the new selector before indexing.
  if (passages) return (await lookupKeys(env, current, 0, passages)).size > 0;
  const release = await read(env, "private/timings/current");
  if (!release) return false;
  const map = await loadMap(env.AUDIO, release.id, id, start, end, {
    includeVariants: false,
  });
  return (await matches(env, current, doc.groups, start, map)).size > 0;
}

async function consume(env, ticket) {
  // Delivery-only messages must never reach the paid claim path.
  if (ticket?.kind === "compact") {
    if (env.OPUS_PUBLICATION === "1") await publishOpus(env, ticket);
    return;
  }
  // A replay only has permission to publish existing masters. Never pass
  // its token to the paid claim path, even if the recipe changes.
  if (ticket?.kind === "release") {
    const [index, , length, edit, span] = JSON.parse(ticket.idx);
    const release = await read(env, "private/timings/current");
    if (!release) throw Error("Publication paused");
    await consume(env, {
      kind: edit ? "stage" : length ? "assemble" : "publish",
      edit,
      span,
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
        (map, added) =>
          remember(env.DB, ticket.doc, doc.groups, ticket.index, map, added),
      );
    return;
  }
  if (ticket?.kind === "stage") {
    await stageCandidate(env, ticket);
    return;
  }
  if (ticket?.kind === "publish") {
    const doc = await catalog(env, ticket.doc);
    const batch = batchFor(doc, ticket.index, ticket.span);
    if ((await keyFor(batch.text)) !== ticket.job)
      throw Error("Catalog changed");
    await publishBatch(
      env.AUDIO,
      ticket.release,
      ticket.doc,
      doc.groups,
      batch,
      ticket.job,
      (map, added) =>
        remember(env.DB, ticket.doc, doc.groups, batch.start, map, added),
    );
    if (ticket.span) {
      const base = batchFor(doc, ticket.index);
      const selector = await env.AUDIO.get("v2/current");
      const current = await selector.json();
      const manifest = await readDigest(
        env.AUDIO,
        "v2/",
        current.documents[ticket.doc],
      );
      const map = await loadMap(
        env.AUDIO,
        ticket.release,
        ticket.doc,
        base.start,
        base.end,
      );
      const found = await matches(env, current, doc.groups, base.start, map);
      const missing = [...found]
        .filter(([i]) => !manifest.entries[i].length)
        .slice(0, 32);
      await attachMatches(
        env.AUDIO,
        ticket.doc,
        doc.groups,
        map,
        base.start,
        missing,
        selector.etag,
      );
    }
    if (env.OPUS_PUBLICATION === "1") {
      // Keep transcoding out of the scheduler lease and publication retry.
      // An unavailable queue leaves PCM live and can be backfilled later.
      try {
        await env.JOBS.send({
          kind: "compact",
          doc: ticket.doc,
          release: ticket.release,
          start: batch.start,
          end: batch.end,
        });
      } catch {
        console.warn({ event: "opus_enqueue_failed" });
      }
    }
    return;
  }
  // A retired V1 chain must never resume an entire book.
  if (!ticket?.token || !ticket.job) return;
  const call = pool(env);
  const claim = await call("claim", ticket);
  if (!claim) return;
  const report = { ...ticket };
  let attempt;
  let submitted = false;
  try {
    const doc = await catalog(env, claim.doc);
    const [index, start, length, edit, span, etag] = JSON.parse(claim.idx);
    const revision = edit
      ? await candidateInput(doc.groups[index], edit)
      : null;
    let text = revision
      ? revision.text
      : length
        ? doc.groups[index].slice(start, start + length)
        : batchFor(doc, index, span).text;
    const trial = ticket.job.startsWith(trialRoot);
    if (trial) {
      const expected = trialDemand(ticket.job.slice(trialRoot.length));
      if (expected?.digest) {
        const source = await env.AUDIO.get(
          "private/script-inputs/" + expected.digest,
        );
        if (!source || source.size > 4096) throw Error("Missing study input");
        const converted = await source.text();
        const lines = text.split("\n\n"),
          parts = converted.split("\n\n");
        if (
          (await hash(converted)) !== expected.digest ||
          parts.length !== lines.length ||
          lines.some((line, i) => i % 2 && parts[i] !== line)
        )
          throw Error("Invalid study input");
        text = converted;
      }
      if (
        !expected ||
        expected.doc !== claim.doc ||
        expected.idx !== claim.idx ||
        expected.chars !== text.length
      )
        throw Error("Invalid trial");
    } else if ((revision?.job ?? (await keyFor(text))) !== ticket.job)
      throw Error("Plan changed");
    if (await read(env, ticket.job)) {
      report.cached = true;
    } else if (
      !trial &&
      !revision &&
      etag !== undefined &&
      (await publishedWhileWaiting(
        env,
        claim.doc,
        doc,
        index,
        length,
        span,
        etag,
        claim.passages,
      ))
    ) {
      report.replan = true;
    } else {
      attempt = await env.DB.prepare(
        "INSERT INTO attempts(job, chars) VALUES (?,?) RETURNING id",
      )
        .bind(ticket.job, text.length)
        .first();
      if (
        trial &&
        !(await env.AUDIO.put(ticket.job + "/claimed", "1", {
          onlyIf: { etagDoesNotMatch: "*" },
        }))
      )
        throw Error("Already claimed");
      let preview, trace;
      if (ticket.job === trialRoot + longTrial) {
        const began = Date.now();
        trace = { frames: [], groups: [] };
        const groups = doc.groups.slice(...span);
        const emit = earlyGroups(groups, (part, body) => {
          trace.groups.push([Date.now() - began, part, body.byteLength]);
        });
        preview = async (frame) => {
          trace.frames.push([
            Date.now() - began,
            frame.offset,
            frame.pcm.length,
            frame.first,
            frame.starts.length,
          ]);
          await emit(frame);
        };
      }
      if (
        !trial &&
        !revision &&
        !length &&
        streamEnabled(env, claim.doc, text.length)
      ) {
        const batch = batchFor(doc, index, span);
        const groups = doc.groups.slice(batch.start, batch.end);
        if (groups.length > 1 && groups.join("\n\n") === text) {
          let compact =
            env.OPUS_PREVIEW === "1"
              ? await previewEncoder(env, claim.doc, batch, groups).catch(
                  () => null,
                )
              : null;
          const deliverPart = async (part, body, prefix = false) => {
            let packed;
            if (compact) {
              try {
                packed = await compact(part, body, prefix);
              } catch {
                compact = null;
              }
            }
            await scheduler(env).fetch(
              "https://internal/preview?part=" + part,
              {
                method: "POST",
                headers: {
                  "X-Attempt": ticket.token,
                  "X-Prefix": prefix ? "1" : "0",
                  ...(packed
                    ? { "X-PCM-Length": String(body.byteLength) }
                    : {}),
                },
                body: packed ?? body,
                signal: AbortSignal.timeout(1500),
              },
            );
          };
          const emit = earlyGroups(groups, deliverPart, (part, body) =>
            deliverPart(part, body, true),
          );
          // Never turn an optional delivery failure into another paid attempt.
          let failed = false;
          preview = async (frame) => {
            if (!failed) {
              try {
                await emit(frame);
              } catch {
                failed = true;
              }
            }
          };
        }
      }
      // Once inside generate, a transport failure can hide a real charge.
      submitted = true;
      const take = await generate(
        env,
        ticket.job,
        text,
        report,
        revision?.seed,
        ticket.job === trialRoot + "crossing-stream",
        preview,
      );
      report.duration = take.size / 48000;
      if (trace)
        await env.AUDIO.put(ticket.job + "/trace", JSON.stringify(trace)).catch(
          () => {},
        );
    }
  } catch (error) {
    if (!submitted) report.notSubmitted = true;
    report.failure =
      error instanceof NarrationError ? error.message : "transport_or_storage";
    if (
      report.failure.startsWith("provider_413_") &&
      !(report.actual > 0) &&
      !ticket.job.startsWith(trialRoot) &&
      attempt
    ) {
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

async function serve(request, env, ctx) {
  const { origin, pathname, searchParams } = new URL(request.url);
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
    const part = searchParams.get("part");
    const response = await scheduler(env).fetch("https://internal/poll", {
      method: "POST",
      body: JSON.stringify({
        receipt,
        priority,
        opus:
          env.OPUS_PREVIEW === "1" &&
          ["pi", "en", "both"].includes(searchParams.get("opus"))
            ? searchParams.get("opus")
            : undefined,
        cursor: /^\d{1,4}$/.test(searchParams.get("cursor"))
          ? Number(searchParams.get("cursor"))
          : 0,
        skip: /^\d{1,7}$/.test(searchParams.get("pcm"))
          ? Number(searchParams.get("pcm"))
          : 0,
        after: /^\d{1,7}$/.test(searchParams.get("after"))
          ? Number(searchParams.get("after"))
          : null,
        part:
          streamLimit(env) && /^\d{1,4}-\d{1,4}$/.test(part) ? part : undefined,
      }),
    });
    if (!response.ok) throw Error("Scheduler unavailable");
    const type = response.headers.get("Content-Type");
    if (
      type === "application/octet-stream" ||
      type === previewType ||
      type === "application/x-tpr-prefix-delta" ||
      type === "application/x-tpr-group-delta" ||
      type === "application/x-tpr-prefix"
    )
      return new Response(response.body, {
        headers: { "Content-Type": type },
      });
    const status = await response.json();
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
  // The edition pointer is authoritative even when an old chapter master
  // or split take is still present. A private draft never changes this path.
  const selection = await env.AUDIO.get("v2/current");
  const current = await selection?.json();
  const revision = current?.documents[id];
  const manifest = revision
    ? await readDigest(env.AUDIO, "v2/", revision)
    : null;
  if (manifest && (manifest.version !== 2 || manifest.edition !== id))
    throw Error("Incompatible edition");
  const entries = manifest?.entries ?? [];
  const preferred = entries[index]?.[0];
  async function playback(take) {
    const response = await publicAsset(origin, take.asset, env, ctx);
    if (!response) throw Error("Missing published audio");
    // V1 must remain private and mutable even when the GET is immutable.
    return new Response(response.body);
  }
  if (preferred) return playback(preferred);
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
  let batch = batchFor(doc, index);
  let job = await keyFor(batch.text);
  if (job !== key && job !== shortKey) {
    const ready = await read(env, job);
    if (ready) return segment(env.AUDIO, ready, batch.offset, group.length);
  }
  let chars = batch.text.length,
    locator = [index];
  // Reuse the assembled public group before looking for individual pieces.
  // Even an oversized group has exactly one language and timing fingerprint.
  if (manifest && manifest.performance !== (await hash(JSON.stringify(recipe))))
    throw Error("Incompatible edition");
  let sections = [],
    passages;
  const release = await read(env, "private/timings/current");
  if (release && current) {
    const map = await loadMap(
      env.AUDIO,
      release.id,
      id,
      batch.start,
      batch.end,
      { includeVariants: false },
    );
    sections = map.sections;
    passages = await groupKeys(doc.groups, batch.start, map);
    const found = await lookupKeys(env, current, batch.start, passages);
    for (const [i, take] of found) {
      if (!entries[i]?.length) entries[i] = [take];
    }
    if (found.has(index)) return playback(found.get(index));
  }
  return admit();
  async function admit(restrictedSpan) {
    if (!batch.oversize) {
      const shortWork =
        doc.chapters.length === 1 && doc.chapters[0].text.length <= 4500;
      const span =
        restrictedSpan ??
        missingRun(batch, index, entries, sections, shortWork);
      if (span[0] !== batch.start || span[1] !== batch.end) {
        passages = passages?.slice(
          span[0] - batch.start,
          span[1] - batch.start,
        );
        batch = batchFor(doc, index, span);
        job = await keyFor(batch.text);
        const ready = await read(env, job);
        if (ready) return segment(env.AUDIO, ready, batch.offset, group.length);
        chars = batch.text.length;
        locator = [index, 0, 0, null, span];
      }
    }
    if (batch.oversize || (await read(env, "splits/" + job))) {
      const { missing, recordings } = await resolvePieces(env, group);
      if (!missing) return joinedSegment(env.AUDIO, recordings, group.length);
      passages = passages?.slice(index - batch.start, index - batch.start + 1);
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
    // Keep the first five fields compatible with older publication workers.
    locator[5] = selection?.etag ?? null;
    const streaming = streamEnabled(env, id, chars) && !locator[2];
    // Local offsets can differ across editions even for an identical passage.
    // Only complete, unsplit batches may receive a cross-edition preview.
    let offset = 0;
    const parts = streaming
      ? passages?.map((_, n) => {
          const length = doc.groups[batch.start + n].length;
          const part = offset + "-" + length;
          offset += length + 2;
          return part;
        })
      : undefined;
    const status = await pool(env)("enter", {
      job,
      doc: id,
      idx: JSON.stringify(locator),
      passages,
      parts,
      chars,
      priority,
      owner,
    });
    if (status.blocked) {
      // The scheduler rejected this entire input before admission. Exclude
      // held neighbours once, then rerun the normal cache and split checks.
      // A held target must fall back without disclosing internal positions.
      if (
        restrictedSpan ||
        locator[2] ||
        status.blocked.includes(index - batch.start)
      )
        return Response.json({ state: status.state }, { status: 503 });
      // Resume the original cuts, even when this edition did not receive
      // the size rejection. Neighbours can still form an independent batch.
      const isolated = status.isolated ?? [];
      if (isolated.includes(index - batch.start))
        return admit([index, index + 1]);
      let { start, end } = batch;
      for (const n of [...status.blocked, ...isolated]) {
        const held = batch.start + n;
        if (held < index) start = Math.max(start, held + 1);
        else end = Math.min(end, held);
      }
      return admit([start, end]);
    }
    const pending = ["waiting", "running", "offered"].includes(status.state);
    if (
      pending &&
      streaming &&
      (index + 1 < batch.end || (parts && status.state === "waiting"))
    ) {
      status.part = batch.offset + "-" + group.length;
      // Only chain through groups that can stream in this batch. A waiting
      // final group can still match an earlier group in a different batch.
      if (index + 2 < batch.end) status.previewThrough = batch.end - 2;
    }
    return Response.json(status, { status: pending ? 202 : 503 });
  }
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
            : await serve(request, env, ctx);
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
