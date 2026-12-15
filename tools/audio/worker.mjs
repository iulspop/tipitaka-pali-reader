import { generate, recipe, segment, NarrationError } from "./provider.mjs";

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

async function acquire(env, key, text) {
  const limit = Number(env.DAILY_CHARS);
  if (!env.ELEVENLABS_API_KEY || !Number.isSafeInteger(limit) || limit <= 0)
    return 503;
  // One atomic statement prevents duplicate deliveries and simultaneous
  // readers from both reserving a take or overspending the UTC day.
  const result = await env.DB.prepare(
    `
    INSERT INTO attempts(job, chars)
    SELECT ?1, ?2 WHERE NOT EXISTS
      (SELECT 1 FROM attempts WHERE job=?1 AND failure IS NULL AND started > unixepoch()-900)
    AND (SELECT coalesce(sum(chars),0) FROM attempts
         WHERE started >= unixepoch('now','start of day')) + ?2 <= ?3
    RETURNING id`,
  )
    .bind(key, text.length, limit)
    .first();
  if (!result) {
    if (
      await env.DB.prepare(
        "SELECT 1 FROM attempts WHERE job=? AND failure IS NULL AND started > unixepoch()-900",
      )
        .bind(key)
        .first()
    )
      return 202;
    return 429;
  }
  // Close the race with a completion between the initial read and reservation.
  try {
    return (await read(env, key)) ?? (await generate(env, key, text));
  } catch (error) {
    const failure =
      error instanceof NarrationError
        ? error.message
        : error instanceof SyntaxError
          ? "decode"
          : error instanceof TypeError
            ? "transport"
            : "generation";
    await env.DB.prepare("UPDATE attempts SET failure=? WHERE id=?")
      .bind(failure, result.id)
      .run();
    console.error({ event: "generation_failed", failure });
    throw new NarrationError(failure);
  }
}

async function serve(request, env) {
  const { pathname } = new URL(request.url);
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
  const cached = await read(env, shortKey);
  // The foreground gets first claim on the budget. Enqueue the full document
  // only after a successful start, including when starting in the middle.
  const take = cached ?? (await acquire(env, shortKey, group));
  if (typeof take === "number") return new Response(null, { status: take });
  if (
    env.ELEVENLABS_API_KEY &&
    (group !== chapter.text || doc.chapters.length > 1)
  ) {
    // One chain per document, even if many listeners seek around at once.
    const chain = await hash(JSON.stringify([recipe, id]));
    const slot = await env.DB.prepare(
      `
      INSERT INTO chains(id,started) VALUES (?,unixepoch())
      ON CONFLICT(id) DO UPDATE SET started=excluded.started
      WHERE started < unixepoch()-900 RETURNING started
    `,
    )
      .bind(chain)
      .first();
    if (slot) {
      try {
        await env.JOBS.send({
          id,
          chain,
          first: doc.chapters.indexOf(chapter),
          step: 0,
        });
      } catch {
        await env.DB.prepare("DELETE FROM chains WHERE id=?").bind(chain).run();
        console.error({ event: "queue_unavailable" });
      }
    }
  }
  return segment(env.AUDIO, take, 0, group.length);
}

export default {
  async fetch(request, env) {
    let response;
    try {
      response =
        request.method === "OPTIONS"
          ? new Response(null, { status: 204 })
          : await serve(request, env);
    } catch (error) {
      console.error({ event: "audio_request_failed" });
      const code =
        error instanceof NarrationError ? error.message : "unavailable";
      response = Response.json({ code }, { status: 502 });
    }
    response.headers.set("Access-Control-Allow-Origin", "*");
    response.headers.set("Access-Control-Allow-Headers", "Content-Type");
    response.headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  },
  async queue(batch, env) {
    for (const message of batch.messages) {
      const { id, chain, first, step } = message.body;
      const doc = await catalog(env, id);
      if (!doc) continue;
      const n = doc.chapters.length;
      const { text } = doc.chapters[(first + step) % n];
      const key = await keyFor(text);
      const take = (await read(env, key)) ?? (await acquire(env, key, text));
      if (typeof take === "number") {
        if (take === 202) message.retry({ delaySeconds: 900 });
        else console.warn({ event: "audio_paused", status: take });
        continue;
      }
      if (step + 1 < n) {
        await env.DB.prepare("UPDATE chains SET started=unixepoch() WHERE id=?")
          .bind(chain)
          .run();
        await env.JOBS.send({ id, chain, first, step: step + 1 });
      }
    }
  },
};
