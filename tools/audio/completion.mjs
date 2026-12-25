import { validWindow, nextSpan } from "./adaptive.mjs";
import { catalog, hash } from "./catalog.mjs";
import { pool } from "./pool.mjs";
import { loadMap, planMetadata, read } from "./publication.mjs";
import {
  target,
  documents,
  mode,
  policy,
  layers,
  completed,
  delivery,
  processing,
  opusKey,
  versionEnv,
  versions,
} from "./versions.mjs";
import { publishOpus } from "./opus-publication.mjs";

const get = async (env, key) => (await env.AUDIO.get(key))?.json();
export async function authorized(env, doc, release) {
  if (!release) throw Error("Missing release");
  const shards = await read(env.AUDIO, "private/timings/", release);
  if (!shards[doc.slice(0, 2)]) return null;
  return (await planMetadata(env.AUDIO, release, doc)).plan;
}
export function bookAllowed(root, doc, legacy) {
  return mode(root, doc) === "live" && !(legacy && policy(root).paused);
}
export async function windowRoute(req, env, id) {
  if (env.ADAPTIVE !== "1") return new Response(null, { status: 404 });
  if (Number(req.headers.get("content-length")) > 4096)
    return new Response(null, { status: 413 });
  const text = await req.text();
  let b;
  try {
    if (text.length <= 4096) b = JSON.parse(text);
  } catch {}
  if (!validWindow(b)) return new Response(null, { status: 400 });
  const root = await get(env, "v2/current");
  const key = target(root, id) + "/" + id;
  const network = await hash(
    (env.ELEVENLABS_API_KEY ?? "") +
      ":" +
      Math.floor(Date.now() / 86400000) +
      ":" +
      (req.headers.get("CF-Connecting-IP") ?? "local"),
  );
  if (!b.stop && !completed(root, id)) {
    const result = await bookRequest(
      env,
      root,
      id,
      b.groups.at(-1)[0],
      req,
      true,
    );
    if (["invalid", "limited", "disabled"].includes(result.state))
      return Response.json(result, {
        status: result.state === "limited" ? 429 : 400,
      });
  }
  await pool(env)("window", {
    id: key,
    network,
    session: b.session,
    seq: b.seq,
    stop: b.stop === true,
    elapsed: b.elapsed,
    groups: b.groups,
    script: b.script,
  });
  return new Response(null, { status: 204 });
}

export async function bookRequest(
  env,
  root,
  id,
  position,
  req,
  rolling = false,
) {
  if (env.ADAPTIVE === "1" && !rolling) return { state: "adaptive" };
  const version = target(root, id),
    phase = mode(root, id);
  if (phase === "legacy") return { state: "disabled" };
  const done = completed(root, id);
  if (done)
    return position < done.total
      ? { state: "ready", ...done }
      : { state: "invalid" };
  const call = pool(env);
  const key = version + "/" + id;
  const old = await call("bookStatus", { id: key });
  if (old && position >= old.total) return { state: "invalid" };
  if (old && !["ready", "superseded", "observed"].includes(old.state))
    return status(old, root);
  const doc = await catalog(env, id);
  if (!doc?.groups[position]) return { state: "invalid" };
  const release = await get(env, "private/timings/current");
  const plan = await authorized(env, id, release?.id);
  if (!plan) return { state: "invalid" };
  const revision = documents(root, version)[id];
  const manifest = revision ? await read(env.AUDIO, "v2/", revision) : null;
  const network = req
    ? await hash(
        (env.ELEVENLABS_API_KEY ?? "") +
          ":" +
          Math.floor(Date.now() / 60000) +
          ":" +
          (req.headers.get("CF-Connecting-IP") ?? "local"),
      )
    : null;
  const row = await call("bookRequest", {
    doc: id,
    version,
    position,
    total: doc.groups.length,
    address: plan.address ?? plan.document,
    chars: doc.groups.join("\n\n").length,
    remaining: remaining(doc, manifest?.entries ?? []),
    legacy: layers(root, id).length > 1,
    observe: phase === "observe",
    network,
  });
  return status(row, root);
}
function remaining(doc, entries) {
  return doc.groups.reduce(
    (n, g, i) => n + (entries[i]?.length ? 0 : g.length),
    0,
  );
}
function status(row, root) {
  if (!row || row.state === "ready" || row.state === "superseded")
    return { state: "unknown" };
  const { state, total, published, verified, legacy } = row;
  if (["observed", "limited"].includes(state)) return { state };
  return {
    state: row.unavailable
      ? "waiting"
      : bookAllowed(root, row.doc, legacy)
        ? state
        : "paused",
    total,
    published,
    verified,
    upgrade: !!legacy,
  };
}
export async function bookRoute(req, env, id, position) {
  const root = await get(env, "v2/current");
  if (!root) return Response.json({ state: "unavailable" }, { status: 503 });
  const ready = completed(root, id);
  const result =
    ready && position === undefined
      ? { state: "ready", ...ready }
      : position === undefined
        ? status(
            await pool(env)("bookStatus", { id: target(root, id) + "/" + id }),
            root,
          )
        : await bookRequest(env, root, id, Number(position), req);
  return Response.json(result, {
    status:
      result.state === "invalid" ? 404 : result.state === "limited" ? 429 : 200,
  });
}
async function checkFile(bucket, id) {
  if (!/^[0-9a-f]{64}$/.test(id)) throw Error("invalid digest");
  const file = await bucket.get("v2/" + id);
  if (!file?.size) throw Error("missing asset");
  const digest = new crypto.DigestStream("SHA-256");
  await file.body.pipeTo(digest);
  const value = Array.from(new Uint8Array(await digest.digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  if (value !== id) throw Error("corrupt asset");
  return file.size;
}
// Only advance a cursor over verified groups belonging to the same immutable snapshot.
export async function verifyGroup(bucket, source, item, rows) {
  if (
    !source ||
    item?.asset !== source.asset ||
    item.timing !== source.timing ||
    !rows.length ||
    item.opus?.length !== rows.length
  )
    throw Error("incomplete delivery");
  const timing = await read(bucket, "v2/", item.timing);
  if (
    timing.version !== 2 ||
    !(timing.seconds > 0) ||
    timing.passages.length !== rows.length
  )
    throw Error("timing mismatch");
  await checkFile(bucket, item.asset);
  let bytes = 0;
  for (const [j, [packet, samples]] of item.opus.entries()) {
    const part = timing.passages[j];
    if (
      !Number.isSafeInteger(samples) ||
      samples <= 0 ||
      !part.words?.length ||
      part.lang !== rows[j][2] ||
      part.place !== rows[j][1] ||
      !(part.start >= 0 && part.end >= part.start && part.end <= timing.seconds)
    )
      throw Error("invalid passage");
    bytes += await checkFile(bucket, packet);
  }
  return bytes + (await checkFile(bucket, item.timing));
}
// Reconstruct the cursor from published coverage so a seek, a concurrent
// reusable take or a crashed queue consumer cannot skip earlier gaps.
export function nextMissing(entries, total, start) {
  for (let n = 0; n < total; n++) {
    const i = (start + n) % total;
    if (!entries[i]?.length) return i;
  }
  return -1;
}
export async function runBook(env, ticket, serve) {
  const call = pool(env);
  const task = await call("bookStatus", { id: ticket.id });
  if (!task || ticket.token !== task.token || task.due <= Date.now()) return;
  const { doc: id, version, legacy, total } = task;
  const progress = { id: ticket.id, token: ticket.token };
  const finish = (state, extra = {}) =>
    call("bookFinish", { ...progress, state, ...extra });
  try {
    const root = await get(env, "v2/current");
    if (!root || target(root, id) !== version) return finish("superseded");
    if (completed(root, id))
      return finish("ready", {
        published: total,
        verified: total,
        remaining: 0,
      });
    if (!bookAllowed(root, id, legacy))
      return finish("paused", { delay: 60000 });
    const release = (await get(env, "private/timings/current"))?.id;
    const metadata = await authorized(env, id, release);
    if (!metadata) return finish("superseded");
    const doc = await catalog(env, id);
    if (!doc || doc.groups.length !== total) return finish("superseded");
    const master = documents(root, version)[id];
    const manifest = master ? await read(env.AUDIO, "v2/", master) : null;
    if (
      manifest &&
      (manifest.edition !== id ||
        manifest.entries.length !== total ||
        manifest.performance !==
          (await hash(JSON.stringify(versions[version]))))
    )
      throw Error("invalid edition");
    const entries = manifest?.entries ?? [];
    progress.published = entries.filter((r) => r.length).length;
    progress.remaining = remaining(doc, entries);
    if (progress.published < total) {
      const rolling = Array.isArray(task.window);
      const span = rolling ? nextSpan(task.window, entries) : null;
      if (rolling && !span) return finish("idle");
      const i = span?.start ?? nextMissing(entries, total, task.position);
      const res = await serve(
        new Request("https://internal/v1/" + id + "/" + i, { method: "POST" }),
        env,
        {},
        {
          version,
          start: span?.start ?? 0,
          end: span?.end ?? total,
          rolling,
          purpose: legacy ? "upgrade" : "completion",
          release,
        },
      );
      await res.body?.cancel();
      if (res.status === 200 || res.status === 202)
        return finish("recording", { delay: res.status === 200 ? 1500 : 5000 });
      return finish("waiting", {
        failed: true,
        reason: "Admission or publication held",
      });
    }
    const key = opusKey(version, id);
    const ptr = await get(env, key);
    const variant =
      ptr?.master === master
        ? ptr.variant
        : (await get(env, "v2/opus-current"))?.[master];
    const opus = variant ? await read(env.AUDIO, "v2/", variant) : null;
    if (opus && (opus.edition !== id || opus.entries.length !== total))
      throw Error("invalid variant");
    const missing = entries.findIndex(([a], i) => {
      const b = opus?.entries[i]?.[0];
      return !b?.opus?.length || a.asset !== b.asset || a.timing !== b.timing;
    });
    if (missing >= 0) {
      await publishOpus(versionEnv(env, version), {
        doc: id,
        release,
        start: missing,
        end: missing + 1,
      });
      if ((await get(env, key))?.variant === ptr?.variant)
        throw Error("encoding stalled");
      return finish("encoding");
    }
    progress.revision = [release, master, variant].join("/");
    const resume = task.revision === progress.revision;
    progress.verified = resume ? task.verified : 0;
    progress.bytes = resume ? task.bytes : 0;
    const stop = Math.min(total, progress.verified + 8);
    const map = await loadMap(env.AUDIO, release, id, progress.verified, stop, {
      includeVariants: false,
    });
    for (let i = progress.verified, j = 0; i < stop; i++, j++) {
      progress.bytes += await verifyGroup(
        env.AUDIO,
        entries[i][0],
        opus.entries[i][0],
        map.rows[j],
      );
      progress.verified++;
    }
    if (progress.verified < total) return finish("verifying");
    // Unrelated document publications also change the directory ETag.
    // Rebase the marker without repeating the long verification scan.
    for (let attempt = 0; attempt < 5; attempt++) {
      const current = await env.AUDIO.get("v2/current");
      const index = await current.json();
      if (target(index, id) !== version) return finish("superseded");
      if (
        !bookAllowed(index, id, legacy) ||
        documents(index, version)[id] !== master ||
        (await get(env, "private/timings/current"))?.id !== release
      )
        return finish("verifying", { verified: 0, bytes: 0 });
      const latest = await call("bookStatus", { id: ticket.id });
      if (latest?.token !== ticket.token) return;
      const markers = (index.completed ??= {});
      (markers[version] ??= {})[id] = {
        master,
        variant,
        delivery,
        processing,
        total,
        bytes: progress.bytes,
        release,
      };
      if (
        !(await env.AUDIO.put("v2/current", JSON.stringify(index), {
          onlyIf: { etagMatches: current.etag },
        }))
      )
        continue;
      return finish("ready");
    }
    return finish("verifying", {
      verified: task.verified,
      bytes: task.bytes,
      revision: task.revision,
    });
  } catch (error) {
    console.warn({ event: "completion_failed", id, reason: error.message });
    return finish("waiting", {
      failed: true,
      reason: "Catalog, publication or verification failed",
      verified: 0,
      bytes: 0,
    });
  }
}
