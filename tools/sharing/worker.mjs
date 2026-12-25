import {
  verify,
  playbackCues,
  definition,
  hash,
  stable,
  validWork,
  digest,
} from "./catalog.mjs";
import { readingChoice, readingSource } from "./reading.mjs";
import { narration } from "./narration.mjs";
import { storyImage } from "./story.mjs";
import { page } from "./page.mjs";
import { clipFormat, clipHeaders, transcript } from "./transcript.mjs";
const HOST = "https://tipitakapalireader.org";
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex",
  "Cross-Origin-Resource-Policy": "same-origin",
};
const id = () =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .slice(0, 22);
function reply(status, body = {}, extra = {}) {
  return Response.json(body, {
    status,
    headers: {
      ...headers,
      ...([429, 503].includes(status) ? { "Retry-After": "15" } : {}),
      ...extra,
    },
  });
}
const keyPattern = /^[A-Za-z0-9_-]{22,64}$/;
const sql = (db, statement, ...args) => db.prepare(statement).bind(...args);
async function lookup(db, ref) {
  return sql(
    db,
    "SELECT p.*,t.manifest,t.enabled,w.words,w.audio AS timedAudio,j.finished,q.state AS parentState FROM publications p JOIN templates t ON t.digest=p.template LEFT JOIN word_tracks w ON w.template=t.digest LEFT JOIN jobs j ON j.id=p.id LEFT JOIN publications q ON p.parent=q.id WHERE p.id=?",
    ref,
  ).first();
}
function blocked(p) {
  if (!p) return 404;
  if (!p.enabled || p.state === "withdrawn" || p.parentState === "withdrawn")
    return 410;
  if (p.state === "failed") return 503;
  if (p.state !== "ready" || (p.parent && p.parentState !== "ready"))
    return 404;
}
async function checked(bucket, key, spec) {
  const o = await bucket.get(key);
  if (!o || o.size !== spec.size) throw Error("Missing asset");
  const bytes = await o.arrayBuffer();
  if ((await hash(bytes)) !== spec.sha) throw Error("Invalid asset");
  return bytes;
}
export async function drain(env) {
  const db = env.SHARES,
    now = Date.now();
  const due = await sql(
    db,
    "SELECT id FROM jobs WHERE finished=0 AND lease<=? ORDER BY lease,rowid LIMIT 4",
    now,
  ).all();
  for (const job of due.results) {
    const lease = Date.now() + 60000;
    const claim = await sql(
      db,
      "UPDATE jobs SET lease=?,attempts=attempts+1 WHERE id=? AND finished=0 AND attempts<3 AND lease<=? RETURNING attempts",
      lease,
      job.id,
      now,
    ).first();
    if (!claim) {
      // A worker may have stopped during the final attempt without recording its failure.
      await db.batch([
        sql(
          db,
          "UPDATE publications SET state='failed' WHERE id=? AND state='pending' AND EXISTS (SELECT 1 FROM jobs WHERE id=? AND finished=0 AND attempts>=3 AND lease<=?)",
          job.id,
          job.id,
          now,
        ),
        sql(
          db,
          "UPDATE jobs SET finished=1,error='lease_expired' WHERE id=? AND finished=0 AND attempts>=3 AND lease<=?",
          job.id,
          now,
        ),
      ]);
      continue;
    }
    const p = await lookup(db, job.id);
    let error = null;
    try {
      if (!p?.enabled || p.state !== "pending" || p.parentState === "withdrawn")
        throw Error("Blocked");
      const data = JSON.parse(p.manifest);
      verify(data);
      if ((await hash(p.manifest)) !== p.template)
        throw Error("Missing revision");
      for (const spec of [data.poster, p.kind === "clip" && data.audio].filter(
        Boolean,
      )) {
        const bytes = await checked(
          env.SHARE_BUCKET,
          "source/" + spec.sha,
          spec,
        );
        await env.SHARE_BUCKET.put("ready/" + spec.sha, bytes);
      }
      if (p.parentState === "failed") throw Error("Quote unavailable");
      if (p.parent && (await lookup(db, p.parent))?.state !== "ready") {
        // A concurrent worker may still hold the parent lease. Dependency waits do not consume a retry.
        await sql(
          db,
          "UPDATE jobs SET attempts=attempts-1,lease=0 WHERE id=? AND lease=?",
          p.id,
          lease,
        ).run();
        continue;
      }
    } catch {
      error = "unavailable";
    }
    const done = !error || claim.attempts >= 3;
    await db.batch([
      sql(
        db,
        "UPDATE publications SET state=? WHERE id=? AND state='pending' AND EXISTS (SELECT 1 FROM jobs WHERE id=? AND lease=? AND finished=0)",
        error ? (done ? "failed" : "pending") : "ready",
        job.id,
        job.id,
        lease,
      ),
      sql(
        db,
        "UPDATE jobs SET finished=?,error=?,lease=? WHERE id=? AND lease=?",
        +done,
        error,
        Date.now() + 5000,
        job.id,
        lease,
      ),
    ]);
  }
}
async function status(db, handle, cap, created = false) {
  const found = await sql(
    db,
    "SELECT publication FROM requests WHERE capability=? AND publication=?",
    cap,
    handle,
  ).first();
  if (!found) return reply(404);
  const p = await lookup(db, handle);
  if (p?.state === "pending")
    return reply(202, { handle }, { "Retry-After": "2" });
  const problem = blocked(p);
  if (problem) return reply(problem);
  return reply(created ? 201 : 200, {
    url:
      "https://palireader.org/" + (p.kind === "quote" ? "q" : "c") + "/" + p.id,
    quote: p.parent || p.id,
  });
}
async function readBody(request) {
  if (
    request.headers.get("content-type")?.split(";")[0] !== "application/json" ||
    !request.body
  )
    throw 400;
  if (Number(request.headers.get("content-length")) > 8192) throw 413;
  const reader = request.body.getReader(),
    bytes = new Uint8Array(8192);
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value.length + n > bytes.length) {
      reader.cancel();
      throw 413;
    }
    bytes.set(value, n);
    n += value.length;
  }
  try {
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, n)),
    );
  } catch {
    throw 400;
  }
}
// A withdrawn text cannot be republished by changing the language mix
// or adding a neighbouring line. Retiring audio alone leaves text available.
async function retired(db, pack, audio = false) {
  const ids = JSON.stringify([...new Set(pack.rows.map((r) => r.id))]);
  return sql(
    db,
    `SELECT 1 FROM templates t WHERE t.work=? AND
    (t.enabled=0 OR EXISTS (SELECT 1 FROM publications p WHERE p.template=t.digest AND p.state='withdrawn' AND (p.kind='quote' OR ? OR (json_extract(t.manifest,'$.reading') IS NOT NULL AND json_extract(t.manifest,'$.audio') IS NULL))))
    AND EXISTS (SELECT 1 FROM json_each(t.manifest,'$.rows') r WHERE json_extract(r.value,'$.id') IN (SELECT value FROM json_each(?))) LIMIT 1`,
    pack.work,
    audio ? 1 : 0,
    ids,
  ).first();
}
async function write(req, env, ctx, preview) {
  if (env.SHARE_WRITES !== "on" || req.headers.get("Origin") !== HOST)
    return reply(403);
  if (!env.SHARE_LIMIT) return reply(503);
  if (
    !(
      await env.SHARE_LIMIT.limit({
        key: req.headers.get("cf-connecting-ip") || "local",
      })
    ).success
  )
    return reply(429);
  const db = env.SHARES,
    body = await readBody(req);
  if (!validWork(body?.work)) return reply(422);
  if (preview) {
    if (digest(body.listen) && Object.keys(body).length === 2) {
      const row = await sql(
        db,
        "SELECT manifest FROM templates t WHERE digest=? AND work=? AND enabled=1 AND NOT EXISTS (SELECT 1 FROM publications WHERE template=t.digest AND state='withdrawn')",
        body.listen,
        body.work,
      ).first();
      if (!row || (await hash(row.manifest)) !== body.listen) return reply(404);
      const pack = JSON.parse(row.manifest);
      verify(pack);
      if (!pack.audio) return reply(404);
      return new Response(
        await checked(env.SHARE_BUCKET, "source/" + pack.audio.sha, pack.audio),
        {
          headers: {
            ...headers,
            "content-type":
              pack.audio.format === "wav" ? "audio/wav" : "audio/mpeg",
          },
        },
      );
    }
    if (
      !Array.isArray(body.ids) ||
      !body.ids.length ||
      body.ids.length > 32 ||
      !body.ids.every((x) => typeof x === "string" && /^p\d+-\d+$/.test(x)) ||
      Object.keys(body).some((k) => !["ids", "work", "languages"].includes(k))
    )
      return reply(422);
    const packs = await sql(
      db,
      "SELECT digest,manifest,w.words,w.audio AS timedAudio,EXISTS (SELECT 1 FROM publications WHERE template=t.digest AND kind='clip' AND state='withdrawn') AS retiredAudio FROM templates t LEFT JOIN word_tracks w ON w.template=t.digest WHERE enabled=1 AND work=? AND json_extract(t.manifest,'$.reading') IS NULL AND NOT EXISTS (SELECT 1 FROM publications WHERE template=t.digest AND kind='quote' AND state='withdrawn') ORDER BY t.rowid DESC LIMIT 64",
      body.work,
    ).all();
    const choices = [];
    for (const {
      digest: revision,
      manifest,
      retiredAudio,
      words,
      timedAudio,
    } of packs.results) {
      if ((await hash(manifest)) !== revision) continue;
      const p = JSON.parse(manifest);

      try {
        verify(p);
      } catch {
        continue;
      }
      const { title, credit, disclosure, rows } = p;
      const base = { revision, title, credit, disclosure, rows };
      if (p.audio && !retiredAudio)
        choices.push({
          ...base,
          request: definition(p, "clip"),
          seconds: p.audio.samples / p.audio.rate,
          cues: playbackCues(
            p.audio,
            timedAudio === p.audio.sha ? JSON.parse(words) : null,
          ),
          spokenLabel: definition(p, "clip")
            .spoken.map((l) => (l === "pi" ? "Pāḷi" : "English"))
            .join(" + "),
        });
      choices.push({ ...base, request: definition(p, "quote") });
    }
    if (env.ASSETS && body.languages) {
      try {
        const source = await readingSource(
          env.ASSETS,
          body.work,
          body.ids,
          body.languages,
        );
        if (source && !(await retired(db, source.pack))) {
          const silent = await readingChoice(source);
          if (
            !choices.some(
              (c) =>
                c.request.spoken.length &&
                stable(c.rows.map((r) => r.text)) ===
                  stable(source.pack.rows.map((r) => r.text)),
            ) &&
            !(await retired(db, source.pack, true))
          ) {
            try {
              const take = await narration(
                env.ASSETS,
                source,
                env.NARRATION_FETCH,
              );
              if (take?.choice)
                choices.push({
                  ...take.choice,
                  wav: take.bytes.toString("base64"),
                });
              else if (take?.pending) silent.pending = take.pending;
              else if (take?.tooLong) silent.tooLong = true;
              else if (take?.noSpeech) silent.noSpeech = true;
              else if (!take) silent.mismatch = true;
            } catch {
              silent.audioUnavailable = true;
            }
          }
          choices.push(silent);
        }
      } catch (e) {
        if (!choices.length) throw e;
      }
    }
    // Include reviewed subsets of matching passages, so adding the next
    // line and then removing the first still works from a one-line anchor.
    const allowed = new Set(body.ids);
    for (const c of choices)
      if (c.rows.some((r) => body.ids.includes(r.id)))
        for (const r of c.rows) allowed.add(r.id);
    return reply(200, {
      choices: choices.filter((c) => c.rows.every((r) => allowed.has(r.id))),
    });
  }
  const raw = req.headers.get("idempotency-key");
  if (!raw || !keyPattern.test(raw) || !digest(body.template))
    return reply(422);
  const cap = await hash(raw),
    fingerprint = await hash(stable(body));
  const old = () =>
    sql(db, "SELECT * FROM requests WHERE capability=?", cap).first();
  const existing = await old();
  if (existing)
    return existing.fingerprint === fingerprint
      ? status(db, existing.publication, cap)
      : reply(409);
  let generated, take;
  if (body.reading) {
    if (
      body.kind !== "clip" ||
      !Array.isArray(body.ranges) ||
      !body.ranges.length ||
      body.ranges.length > 32 ||
      !body.ranges.every(
        (r) =>
          typeof r?.id === "string" &&
          /^p[1-9]\d{0,7}-[1-9]\d{0,5}$/.test(r.id),
      )
    )
      return reply(422);
    const ids = [...new Set(body.ranges.map((r) => r.id))];
    const source = await readingSource(
      env.ASSETS,
      body.work,
      ids,
      body.reading,
    );
    if (!source) return reply(409);
    if (await retired(db, source.pack, !!body.spoken?.length))
      return reply(410);
    if (body.spoken?.length) {
      if ((await hash(stable(source.pack))) === body.template)
        return reply(422);
      take = await narration(env.ASSETS, source, env.NARRATION_FETCH);
      if (!take?.pack) return reply(409);
      source.pack = take.pack;
    }
    if ((await hash(stable(source.pack))) !== body.template) return reply(409);
    generated = {
      manifest: stable(source.pack),
      digest: body.template,
      enabled: true,
    };
  }
  const row =
    (await sql(
      db,
      "SELECT * FROM templates WHERE digest=? AND work=?",
      body.template,
      body.work,
    ).first()) ?? generated;
  if (!row) return reply(409);
  if (!row.enabled || (await hash(row.manifest)) !== body.template)
    return reply(403);
  const p = JSON.parse(row.manifest);
  try {
    verify(p);
  } catch {
    return reply(403);
  }
  if (
    !["quote", "clip"].includes(body.kind) ||
    (body.kind === "clip" && !p.audio && !generated)
  )
    return reply(422);
  if (
    stable(body) !==
    stable({ ...definition(p, body.kind), template: row.digest })
  )
    return reply(422);
  if (take) await env.SHARE_BUCKET.put("source/" + p.audio.sha, take.bytes);
  const quote = await hash(stable({ ...p, audio: null })),
    clip = body.kind === "clip";
  const def = clip ? fingerprint : quote;
  for (let i = 0; i < 3; i++) {
    const qid = id(),
      cid = id();
    const batch = [
      sql(
        db,
        "INSERT INTO publications VALUES(?,?,?,'quote',NULL,'pending',?) ON CONFLICT(definition) DO NOTHING",
        qid,
        quote,
        row.digest,
        Date.now(),
      ),
      sql(
        db,
        "INSERT OR IGNORE INTO jobs(id) SELECT id FROM publications WHERE definition=?",
        quote,
      ),
    ];
    if (generated)
      batch.unshift(
        sql(
          db,
          "INSERT OR IGNORE INTO templates(digest,work,manifest,receipt) VALUES(?,?,?,?)",
          row.digest,
          p.work,
          row.manifest,
          stable({ source: p.pack, policy: p.review }),
        ),
      );
    if (take)
      batch.splice(
        1,
        0,
        sql(
          db,
          "INSERT OR IGNORE INTO word_tracks(template,audio,words) VALUES(?,?,?)",
          row.digest,
          p.audio.sha,
          stable(take.track),
        ),
      );
    if (clip)
      batch.push(
        sql(
          db,
          "INSERT INTO publications SELECT ?,?,?,'clip',id,'pending',? FROM publications WHERE definition=? AND state!='withdrawn' ON CONFLICT(definition) DO NOTHING",
          cid,
          def,
          row.digest,
          Date.now(),
          quote,
        ),
        sql(
          db,
          "INSERT OR IGNORE INTO jobs(id) SELECT id FROM publications WHERE definition=?",
          def,
        ),
      );
    batch.push(
      sql(
        db,
        "INSERT INTO requests VALUES(?,?,(SELECT id FROM publications WHERE definition=?))",
        cap,
        fingerprint,
        def,
      ),
    );
    try {
      await db.batch(batch);
    } catch (e) {
      const joined = await old();
      if (joined)
        return joined.fingerprint === fingerprint
          ? status(db, joined.publication, cap)
          : reply(409);
      if (String(e).includes("publications.id")) continue;
      if (
        (
          await sql(
            db,
            "SELECT state FROM publications WHERE definition=?",
            quote,
          ).first()
        )?.state === "withdrawn"
      )
        return reply(410);
      throw e;
    }
    const issued = await old();
    ctx.waitUntil(drain(env).catch(() => {}));
    return status(
      db,
      issued.publication,
      cap,
      [qid, cid].includes(issued.publication),
    );
  }
  return reply(503);
}
async function media(req, bucket, spec, kind) {
  const size = spec.size,
    tag = '"' + spec.sha + '"';
  const h = {
    ...headers,
    "Accept-Ranges": "bytes",
    ETag: tag,
    "Content-Type":
      kind === "audio"
        ? spec.format === "wav"
          ? "audio/wav"
          : "audio/mpeg"
        : "image/jpeg",
  };
  const range = req.headers.get("Range"),
    part = range?.match(/^bytes=(\d*)-(\d*)$/);
  let start = 0,
    end = size - 1;
  if (range) {
    if (!part || (!part[1] && !part[2]))
      return reply(416, {}, { "Content-Range": "bytes */" + size });
    if (!part[1]) start = Math.max(0, size - Number(part[2]));
    else {
      start = Number(part[1]);
      if (part[2]) end = Math.min(end, Number(part[2]));
    }
    if (start > end || start >= size)
      return reply(416, {}, { "Content-Range": "bytes */" + size });
    h["Content-Range"] = "bytes " + start + "-" + end + "/" + size;
  }
  if (req.headers.get("If-None-Match") === tag)
    return new Response(null, { status: 304, headers: h });
  h["Content-Length"] = String(end - start + 1);
  const obj = await bucket.get("ready/" + spec.sha, {
    range: { offset: start, length: end - start + 1 },
  });
  if (!obj || obj.size !== size) return reply(503);
  return new Response(req.method === "HEAD" ? null : obj.body, {
    headers: h,
    status: range ? 206 : 200,
  });
}
export async function serve(req, env, ctx) {
  const u = new URL(req.url),
    path = u.pathname;
  if (
    !/^\/(q\/|c\/|share-media\/|api\/v1\/(shares$|share-preview$|share-jobs\/))/.test(
      path,
    )
  )
    return null;
  try {
    if (!env.SHARES || !env.SHARE_BUCKET) return reply(503);
    if (req.method === "POST" && u.origin !== HOST) return reply(403);
    if (path === "/api/v1/shares" || path === "/api/v1/share-preview")
      return req.method === "POST"
        ? await write(req, env, ctx, path.endsWith("preview"))
        : reply(405);
    if (!["GET", "HEAD"].includes(req.method)) return reply(405);
    const poll = path.match(/^\/api\/v1\/share-jobs\/([\w-]{22})$/);
    if (poll) {
      const token = req.headers
        .get("authorization")
        ?.match(/^Bearer ([\w-]{22,64})$/);
      if (!token) return reply(404);
      const result = await status(env.SHARES, poll[1], await hash(token[1]));
      if (result.status === 202) ctx.waitUntil(drain(env).catch(() => {}));
      return result;
    }
    const match =
      path.match(/^\/(q)\/([\w-]{22})$/) ||
      path.match(/^\/(c)\/([\w-]{22})(?:\.(?<format>md|json))?$/) ||
      path.match(/^\/(c)\/([\w-]{22})\/cover\.png$/) ||
      path.match(
        /^\/(share-media)\/([\w-]{22})\/([a-f0-9]{64})\/(audio|poster)$/,
      );
    if (!match) return reply(404);
    const [, route, ref, revision, kind] = match,
      p = await lookup(env.SHARES, ref);
    const problem = blocked(p);
    if (problem) return reply(problem);
    if ((await hash(p.manifest)) !== p.template) return reply(503);
    const pack = JSON.parse(p.manifest);
    if (kind) {
      if (
        !pack[kind] ||
        pack[kind].sha !== revision ||
        (kind === "audio" && p.kind !== "clip")
      )
        return reply(404);
      return await media(req, env.SHARE_BUCKET, pack[kind], kind);
    }
    if (route !== (p.kind === "clip" ? "c" : "q")) return reply(404);
    if (path.endsWith("/cover.png"))
      return new Response(
        req.method === "HEAD" ? null : await storyImage(env.ASSETS, pack),
        {
          headers: {
            ...headers,
            "Content-Type": "image/png",
            "Cross-Origin-Resource-Policy": "cross-origin",
          },
        },
      );
    const clip = route === "c";
    const format = clip ? match.groups?.format ?? clipFormat(req.headers.get("accept")) : "html";
    if (!format) return reply(406, {}, { Vary: "Accept" });
    const url = HOST + "/c/" + ref;
    const body = req.method === "HEAD" ? null
      : format === "html" ? page(pack, p, HOST) : transcript(pack, url, format);
    return new Response(body, {
      headers: {
        ...headers,
        ...(clip ? clipHeaders(url, format) : { "Content-Type": "text/html; charset=utf-8" }),
        "Content-Security-Policy":
          "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'none'",
      },
    });
  } catch (e) {
    return reply([400, 413].includes(e) ? e : 503);
  }
}
