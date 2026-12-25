import { operation } from '../observability/ingest/manual.mjs';
import {
  layers,
  mode,
  playbackLayers,
  documents,
  select,
  versionEnv,
  policy,
  target,
  compatible,
} from "./versions.mjs";
import {
  bookAllowed,
  bookRequest,
  bookRoute,
  windowRoute,
  runBook,
  authorized,
} from "./completion.mjs";
import { kannadaInput, mappedFrames } from "./kannada.mjs";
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
import { publishOpus, enqueueOpus } from "./opus-publication.mjs";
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

export const keyFor = async (text, generation = recipe) =>
  "takes/" + (await hash(JSON.stringify([generation, text])));
const read = async (env, key) => (await env.AUDIO.get(key))?.json();

// Adaptive playback requests one group. Its internal line boundaries can still
// yield playable audio before the whole take has finished.
function singleGroupPreview(env, batch) {
  return (
    env.ADAPTIVE === "1" &&
    batch.end === batch.start + 1 &&
    batch.text.includes("\n\n")
  );
}

export function batchFor(doc, index, span) {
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
    const job = await keyFor(piece.text, env.recipe);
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
  const current = select(await selected.json(), env.version);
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

async function consumeMeasured(env, ticket, ctx) {
  if (!["compact", "assemble", "publish"].includes(ticket?.kind))
    return consume(env, ticket, ctx);
  const codec = ticket.kind === "compact" ? "opus" : "pcm";
  const finish = operation(env, ctx, "audio", codec === "opus" ? "audio.encode" : "audio.publish", null, ticket.job);
  try {
    const result = await consume(env, ticket, ctx);
    finish(result ? "success" : "cancel", {
      codec, artifact_state: result ? "published" : "skipped",
    });
    return result;
  } catch (error) {
    finish("failure", {codec, artifact_state:"failed"});
    throw error;
  }
}

async function consume(env, ticket, ctx) {
  if (ticket?.kind === "book") return runBook(env, ticket, serve);
  if (ticket?.kind === "upgradePlan") return planUpgrade(env, ticket);
  if (ticket?.kind)
    env = versionEnv(
      env,
      ticket.version ?? (ticket.idx && JSON.parse(ticket.idx)[6]) ?? "v2",
    );
  // Delivery-only messages must never reach the paid claim path.
  if (ticket?.kind === "compact") {
    if (env.OPUS_PUBLICATION === "1") return publishOpus(env, ticket);
    return;
  }
  // A replay only has permission to publish existing masters. Never pass
  // its token to the paid claim path, even if the recipe changes.
  if (ticket?.kind === "release") {
    const [index, , length, edit, span] = JSON.parse(ticket.idx);
    const release = await read(env, "private/timings/current");
    if (!release) throw Error("Publication paused");
    await consumeMeasured(env, {
      version: env.version,
      kind: edit ? "stage" : length ? "assemble" : "publish",
      edit,
      span,
      index,
      release: release.id,
      doc: ticket.doc,
      job: ticket.job,
    }, ctx);
    await pool(env)("published", { token: ticket.token });
    return;
  }
  if (ticket?.kind === "assemble") {
    const doc = await catalog(env, ticket.doc);
    const { recordings } = await resolvePieces(env, doc.groups[ticket.index]);
    if (recordings)
      return publishSplit(
        env.AUDIO,
        ticket.release,
        ticket.doc,
        doc.groups,
        ticket.index,
        recordings,
        (map, added) =>
          remember(
            env.DB,
            ticket.doc,
            doc.groups,
            ticket.index,
            map,
            added,
            env.recipe,
          ),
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
    if ((await keyFor(batch.text, env.recipe)) !== ticket.job)
      throw Error("Catalog changed");
    const published = await publishBatch(
      env.AUDIO,
      ticket.release,
      ticket.doc,
      doc.groups,
      batch,
      ticket.job,
      (map, added) =>
        remember(
          env.DB,
          ticket.doc,
          doc.groups,
          batch.start,
          map,
          added,
          env.recipe,
        ),
    );
    if (ticket.span) {
      const base = batchFor(doc, ticket.index);
      const selector = await env.AUDIO.get("v2/current");
      const current = select(await selector.json(), env.version);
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
      await enqueueOpus(env, ctx, {
        version: env.version,
        kind: "compact",
        job: ticket.job,
        doc: ticket.doc,
        release: ticket.release,
        start: batch.start,
        end: batch.end,
      });
    }
    return published;
  }
  // A retired V1 chain must never resume an entire book.
  if (!ticket?.token || !ticket.job) return;
  const call = pool(env);
  const claim = await call("claim", ticket);
  if (!claim) return;
  let reportProvider;
  const report = { ...ticket };
  let attempt;
  let submitted = false;
  try {
    const doc = await catalog(env, claim.doc);
    const [index, start, length, edit, span, etag] = JSON.parse(claim.idx);
    const [, , , , , , version = "v2", background = false] = JSON.parse(
      claim.idx,
    );
    env = versionEnv(env, version);
    if (!edit && !ticket.job.startsWith(trialRoot)) {
      const live = await read(env, "v2/current");
      const purpose = JSON.parse(claim.idx)[8];
      const outdated =
        purpose &&
        (!bookAllowed(live, claim.doc, purpose === "upgrade") ||
          !(await authorized(
            env,
            claim.doc,
            (await read(env, "private/timings/current"))?.id,
          )));
      if (
        outdated ||
        target(live, claim.doc) !== version ||
        (background &&
          purpose !== "completion" &&
          (policy(live).paused ||
            (!purpose && mode(live, claim.doc) !== "legacy")))
      ) {
        await call("finish", { ...ticket, replan: true });
        return;
      }
    }
    const revision = edit
      ? await candidateInput(doc.groups[index], edit, env.recipe)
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
    } else if (
      (revision?.job ?? (await keyFor(text, env.recipe))) !== ticket.job
    )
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
      let input;
      if (!trial && env.recipe.paliScript === "kannada") {
        const release = await read(env, "private/timings/current");
        if (!release) throw Error("Missing narration language map");
        const range =
          length || revision
            ? { start: index, end: index + 1 }
            : batchFor(doc, index, span);
        const map = await loadMap(
          env.AUDIO,
          release.id,
          claim.doc,
          range.start,
          range.end,
          { includeVariants: false },
        );
        let base = 0;
        const lines = [];
        for (const [n, rows] of map.rows.entries()) {
          for (const [, , lang, offset] of rows) {
            const at = revision
              ? revision.positions[offset]
              : base + offset - (start || 0);
            if (at <= 0) lines.length = 0;
            if (at < text.length)
              lines.push({ language: lang, start: Math.max(0, at) });
          }
          base += doc.groups[range.start + n].length + 2;
        }
        input = kannadaInput(text, lines);
      }
      attempt = await env.DB.prepare(
        "INSERT INTO attempts(job, chars) VALUES (?,?) RETURNING id",
      )
        .bind(ticket.job, input?.text.length ?? text.length)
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
        !background &&
        !revision &&
        !length &&
        streamEnabled(env, claim.doc, text.length)
      ) {
        const batch = batchFor(doc, index, span);
        const groups = doc.groups.slice(batch.start, batch.end);
        if (
          (groups.length > 1 || singleGroupPreview(env, batch)) &&
          groups.join("\n\n") === text
        ) {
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
      reportProvider = operation(env,ctx,"audio","generation.attempt",null,ticket.job);
      const take = await generate(
        env,
        ticket.job,
        input?.text ?? text,
        report,
        revision?.seed,
        ticket.job === trialRoot + "crossing-stream",
        input && preview ? mappedFrames(input.positions, preview) : preview,
        input?.positions,
        env.recipe,
      );
      reportProvider("success",{script:env.recipe.paliScript==="kannada"?"kannada":"roman"});
      report.duration = take.size / 48000;
      if (trace)
        await env.AUDIO.put(ticket.job + "/trace", JSON.stringify(trace)).catch(
          () => {},
        );
    }
  } catch (error) {
    reportProvider?.("failure",{error_code:"provider"});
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

async function signal(env, doc, position, version, root) {
  if (!env.POOL) return;
  if (mode(root, doc) !== "legacy") return;
  if (policy(root).paused) return;
  await pool(env)("demand", { doc, position, version });
}

// Only a reader playing a legacy group may request a refresh. GETs, cache
// checks, downloads and speculative prefetch do not create upgrade demand.
async function listened(env, doc, position, req) {
  const root = await read(env, "v2/current");
  const order = layers(root, doc);
  if (!root || policy(root).paused) return;
  for (const version of order) {
    const key = documents(root, version)[doc];
    if (!key) continue;
    const manifest = await readDigest(env.AUDIO, "v2/", key);
    if (manifest.edition !== doc || manifest.version !== 2) return;
    if (manifest.entries[position]?.length) {
      if (mode(root, doc) !== "legacy")
        return bookRequest(env, root, doc, position, req);
      if (version !== order[0])
        await signal(env, doc, position, order[0], root);
      return;
    }
  }
}

// Small works retain the original one-shot performance. Large chapters
// progress in bounded windows following actual playback, never a book sweep.
export function upgradeRange(doc, position, sections) {
  if (doc.chapters.length === 1 && doc.chapters[0].text.length <= 4500)
    return [0, doc.groups.length];
  const end = sections.find((n) => n > position) ?? doc.groups.length;
  return [position, Math.min(position + 12, end)];
}
async function planUpgrade(env, task) {
  const { doc: id, position, version } = task;
  const finish = (done, failed = false) => {
    console.info({
      event: "narration.upgrade",
      version,
      outcome: done ? "complete" : failed ? "backoff" : "pending",
    });
    return pool(env)("planned", {
      id: task.id,
      token: task.token,
      done,
      failed,
    });
  };
  const root = await read(env, "v2/current");
  if (!root || target(root, id) !== version) return finish(true);
  if (mode(root, id) !== "legacy") {
    if (mode(root, id) !== "live" || policy(root).paused) return finish(false);
    await bookRequest(env, root, id, position);
    return finish(true);
  }
  if (policy(root).paused) return finish(false);
  const doc = await catalog(env, id);
  if (!doc?.groups[position]) return finish(true);
  const release = await read(env, "private/timings/current");
  const { sections } = await loadMap(
    env.AUDIO,
    release.id,
    id,
    position,
    position + 1,
    { includeVariants: false },
  );
  const [start, end] = upgradeRange(doc, position, sections);
  const current = documents(root, version)[id];
  const entries = current
    ? (await readDigest(env.AUDIO, "v2/", current)).entries
    : [];
  const order = layers(root, id).slice(1);
  const recorded = new Set();
  for (const old of order) {
    const prior = await readDigest(env.AUDIO, "v2/", documents(root, old)[id]);
    if (prior.edition !== id || prior.version !== 2) continue;
    for (let i = start; i < end; i++)
      if (prior.entries[i]?.length) recorded.add(i);
  }
  if (!recorded.has(position)) return finish(true);
  for (let i = start; i < end; i++) {
    if (entries[i]?.length) continue;
    const result = await serve(
      new Request("https://internal/v1/" + id + "/" + i, { method: "POST" }),
      env,
      {},
      { version, start, end },
    );
    if (result.status === 202) return finish(false);
    if (result.status !== 200) return finish(false, true);
    await result.body?.cancel();
  }
  return finish(true);
}

async function serve(request, env, ctx, upgrade) {
  const windowPath = /^\/v2\/window\/([a-f0-9]{64})$/.exec(new URL(request.url).pathname);
  if (windowPath && request.method === "POST") return windowRoute(request,env,windowPath[1]);
  const book = /^\/v2\/completion\/([a-f0-9]{64})(?:\/(0|[1-9]\d{0,5}))?$/.exec(
    new URL(request.url).pathname,
  );
  if (book && request.method === (book[2] === undefined ? "GET" : "POST"))
    return bookRoute(request, env, book[1], book[2]);
  const heard = /^\/v2\/listened\/([a-f0-9]{64})\/(0|[1-9]\d{0,5})$/.exec(
    new URL(request.url).pathname,
  );
  if (heard && request.method === "POST") {
    if (env.ADAPTIVE === "1") return new Response(null,{status:204});
    ctx.waitUntil(
      listened(env, heard[1], Number(heard[2]), request).catch(() =>
        console.warn({ event: "upgrade_signal_failed" }),
      ),
    );
    return new Response(null, { status: 204 });
  }
  const { origin, pathname, searchParams } = new URL(request.url);
  const intent = searchParams.get("intent");
  const priority = upgrade
    ? 3
    : intent === "stall"
      ? 0
      : intent === "prefetch"
        ? 2
        : 1;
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
  const indexRoot = await selection?.json();
  const version = target(indexRoot, id);
  if (
    !upgrade && env.ADAPTIVE !== "1" &&
    env.POOL &&
    mode(indexRoot, id) !== "legacy" &&
    !searchParams.has("check") &&
    priority < 2
  )
    ctx.waitUntil(
      bookRequest(env, indexRoot, id, index, request).catch(() =>
        console.warn({ event: "book_request_failed" }),
      ),
    );
  if (
    upgrade &&
    (upgrade.version !== version ||
      (upgrade.purpose
        ? !bookAllowed(indexRoot, id, upgrade.purpose === "upgrade")
        : policy(indexRoot).paused))
  )
    return new Response(null, { status: 409 });
  env = versionEnv(env, version);
  const current = select(indexRoot, version);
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
  if (!upgrade && env.ADAPTIVE !== "1" && mode(indexRoot, id) !== "legacy") {
    const [first] = await playbackLayers(env.AUDIO, indexRoot, id, readDigest);
    if (first !== version) {
      const prior = await readDigest(
        env.AUDIO,
        "v2/",
        documents(indexRoot, first)[id],
      );
      if (prior.entries[index]?.length)
        return playback(prior.entries[index][0]);
    }
  }
  if (preferred)
    return upgrade ? new Response(null, { status: 200 }) : playback(preferred);
  if (!upgrade) {
    for (const v of layers(indexRoot, id).slice(1)) {
      const old = await readDigest(
        env.AUDIO,
        "v2/",
        documents(indexRoot, v)[id],
      );
      if (old.edition !== id || old.version !== 2) continue;
      const take = old.entries[index]?.[0];
      if (take) {
        if (!searchParams.has("check") && priority < 2)
          ctx.waitUntil(
            signal(env, id, index, version, indexRoot).catch(() => {}),
          );
        return playback(take);
      }
    }
  }
  const doc = await catalog(env, id);
  if (!doc?.groups[index]) return new Response(null, { status: 404 });
  const group = doc.groups[index];
  const chapter = doc.chapters.find((c) => c.offsets.has(index));
  const key = await keyFor(chapter.text, env.recipe);
  const master = await read(env, key);
  async function recover(job, span, kind = "publish") {
    await consume(env, {
      kind,
      version,
      doc: id,
      index,
      job,
      span,
      release: upgrade.release,
    });
    return new Response(null, { status: 200 });
  }
  if (master && upgrade?.purpose && chapter.text.length <= 4500) {
    const first = chapter.offsets.keys().next().value;
    return recover(key, [first, first + chapter.offsets.size]);
  }
  if (master && !upgrade?.purpose)
    return segment(env.AUDIO, master, chapter.offsets.get(index), group.length);
  const shortKey = await keyFor(group, env.recipe);
  const cached = shortKey === key ? null : await read(env, shortKey);
  if (cached && upgrade?.purpose) return recover(shortKey, [index, index + 1]);
  if (cached) return segment(env.AUDIO, cached, 0, group.length);
  let batch = batchFor(doc, index);
  let job = await keyFor(batch.text, env.recipe);
  if (job !== key && job !== shortKey) {
    const ready = await read(env, job);
    if (ready && upgrade?.purpose) return recover(job);
    if (ready) return segment(env.AUDIO, ready, batch.offset, group.length);
  }
  let chars = batch.text.length,
    locator = [index];
  // Reuse the assembled public group before looking for individual pieces.
  // Even an oversized group has exactly one language and timing fingerprint.
  if (
    manifest &&
    manifest.performance !== (await hash(JSON.stringify(env.recipe)))
  )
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
    passages = await groupKeys(doc.groups, batch.start, map, env.recipe);
    const found = await lookupKeys(env, current, batch.start, passages);
    for (const [i, take] of found) {
      if (!entries[i]?.length) entries[i] = [take];
    }
    if (found.has(index)) {
      if (upgrade) {
        const aligned = await loadMap(
          env.AUDIO,
          release.id,
          id,
          batch.start,
          batch.end,
        );
        await attachMatches(
          env.AUDIO,
          id,
          doc.groups,
          aligned,
          batch.start,
          [[index, found.get(index)]],
          selection.etag,
        );
        return new Response(null, { status: 200 });
      }
      return playback(found.get(index));
    }
    if (!upgrade) {
      for (const legacy of compatible(indexRoot, id).slice(1)) {
        if (!Object.keys(documents(indexRoot, legacy)).length) continue;
        const reused = await matches(
          versionEnv(env, legacy),
          select(indexRoot, legacy),
          doc.groups,
          batch.start,
          map,
        );
        if (reused.has(index)) {
          const take = reused.get(index);
          if (!searchParams.has("check") && priority < 2) {
            ctx.waitUntil(
              (async () => {
                const aligned = await loadMap(
                  env.AUDIO,
                  release.id,
                  id,
                  batch.start,
                  batch.end,
                );
                await attachMatches(
                  versionEnv(env, legacy).AUDIO,
                  id,
                  doc.groups,
                  aligned,
                  batch.start,
                  [[index, take]],
                  selection.etag,
                );
                await signal(env, id, index, version, indexRoot);
              })().catch(() => {}),
            );
          }
          return playback(take);
        }
      }
    }
  }
  if (env.ADAPTIVE === "1" && !batch.oversize && (!upgrade || upgrade.rolling)) {
    // Direct requests cannot silently sweep a chapter. A predictive job
    // may combine adjacent missing groups inside its leased window only.
    const [,right] = missingRun(batch,index,entries,sections,false);
    return admit([index,Math.min(right,upgrade?.end ?? index+1)]);
  }
  if (upgrade && !upgrade.purpose && !batch.oversize) {
    const [left, right] = missingRun(
      batch,
      index,
      entries,
      sections,
      doc.chapters.length === 1 && doc.chapters[0].text.length <= 4500,
    );
    return admit([Math.max(left, upgrade.start), Math.min(right, upgrade.end)]);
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
        job = await keyFor(batch.text, env.recipe);
        const ready = await read(env, job);
        if (ready && upgrade?.purpose) return recover(job, span);
        if (ready) return segment(env.AUDIO, ready, batch.offset, group.length);
        chars = batch.text.length;
        locator = [index, 0, 0, null, span];
      }
    }
    if (batch.oversize || (await read(env, "splits/" + job))) {
      const { missing, recordings } = await resolvePieces(env, group);
      if (!missing && upgrade?.purpose) return recover(job, null, "assemble");
      if (!missing) return joinedSegment(env.AUDIO, recordings, group.length);
      passages = passages?.slice(index - batch.start, index - batch.start + 1);
      job = missing.job;
      chars = missing.piece.text.length;
      locator = [index, missing.piece.start, chars];
    }
    if (searchParams.get("check") === "1")
      return new Response(null, { status: 204 });
    if (!release || !env.ELEVENLABS_API_KEY || !env.POOL)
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
    locator[6] = version;
    locator[7] = Boolean(upgrade);
    if (upgrade?.purpose) locator[8] = upgrade.purpose;
    if (upgrade?.rolling) locator[9] = [batch.start,batch.end];
    const streaming = !upgrade && streamEnabled(env, id, chars) && !locator[2];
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
    const admission=operation(env,ctx,"audio","audio.admit",request.headers.get("traceparent"),job);
    const status = await pool(env)("enter", {
      job,
      doc: id,
      idx: JSON.stringify(locator),
      passages,
      parts,
      chars,
      priority,
      owner: upgrade ? "upgrade:" + id : owner,
    });
    admission(status.blocked?"failure":"success",{state:status.blocked?"blocked":["waiting","running","offered"].includes(status.state)?"queued":"pending"});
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
      (index + 1 < batch.end ||
        singleGroupPreview(env, batch) ||
        (parts && status.state === "waiting"))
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
    const path = new URL(request.url).pathname;
    const measureRequest = request.method === "OPTIONS" || path === "/v2/metrics" || path.startsWith("/v2/completion/") || path.startsWith("/v2/window/")
      ? () => {}
      : operation(env,ctx,"audio",request.method === "GET" && !path.startsWith("/v2/documents/") ? "audio.deliver" : "audio.resolve",request.headers.get("traceparent"));
    try {
      if (
        request.method === "GET" &&
        new URL(request.url).pathname.startsWith("/v2/") &&
        !new URL(request.url).pathname.startsWith("/v2/completion/")
      )
      {
        // Keep the trace and cache result off the shared immutable response.
        const evidence = {};
        response = await deliver(request, env, ctx, evidence);
        measureRequest(response.ok ? "success" : "failure", {
          ...evidence,
          status_class: Math.floor(response.status / 100) + "xx",
        });
        return response;
      }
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
    measureRequest(response.ok?"success":"failure",{status_class:Math.floor(response.status/100)+"xx"});
    response.headers.set("Access-Control-Allow-Origin", "*");
    response.headers.set("Access-Control-Allow-Headers", "Content-Type, traceparent");
    response.headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  },
  async queue(batch, env, ctx) {
    for (const message of batch.messages) {
      await consumeMeasured(env, message.body, ctx);
    }
  },
};
