import { catalog } from "./catalog.mjs";
import { loadMap } from "./publication.mjs";
import { matches } from "./reuse.mjs";

// Public immutable assets are separated from raw plans and provider metadata.
// A single R2 pointer selects all manifests. Never cache a miss.
export async function deliver(request, env, ctx) {
  const url = new URL(request.url);
  const match = /^\/v2\/(documents|assets)\/([0-9a-f]{64})$/.exec(url.pathname);
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-store",
  };
  const missing = () => new Response(null, { status: 404, headers });
  // Explicit downloads can fill gaps even when this edition has never
  // requested synthesis. Return public asset IDs only, one timing block
  // per request. This path has no scheduler or publication side effects.
  const page = /^\/v2\/reuse\/([0-9a-f]{64})\/(0|[1-9]\d{0,4})$/.exec(
    url.pathname,
  );
  if (page && request.method === "GET") {
    const [, edition, block] = page;
    const start = Number(block) * 64;
    if (
      !(await env.DB.prepare("SELECT 1 FROM catalog WHERE id=?")
        .bind(edition)
        .first())
    )
      return missing();
    const doc = await catalog(env, edition);
    if (!doc || start >= doc.groups.length) return missing();
    const end = Math.min(start + 64, doc.groups.length);
    const [release, current] = await Promise.all(
      ["private/timings/current", "v2/current"].map(async (key) =>
        (await env.AUDIO.get(key))?.json(),
      ),
    );
    if (!release || !current) return missing();
    const map = await loadMap(env.AUDIO, release.id, edition, start, end, {
      includeVariants: false,
    });
    const found = await matches(env, current, doc.groups, start, map);
    return Response.json(
      {
        edition,
        start,
        total: doc.groups.length,
        assets: Array.from(
          { length: end - start },
          (_, i) => found.get(i + start)?.asset ?? null,
        ),
      },
      { headers },
    );
  }
  if (!match || request.method !== "GET") return missing();
  const [, kind, id] = match;
  if (kind === "documents") {
    const current = await env.AUDIO.get("v2/current");
    let manifest = current && (await current.json()).documents[id];
    // Pin each optional delivery variant to the exact master manifest.
    // Publication or rollback changes that key, invalidating stale variants.
    if (manifest && url.searchParams.get("audio") === "opus") {
      try {
        if (env.OPUS_PUBLICATION === "1") {
          const obj = await env.AUDIO.get("private/opus/" + id);
          const selected = obj && (await obj.json());
          if (
            selected?.master === manifest &&
            /^[0-9a-f]{64}$/.test(selected.variant)
          )
            return Response.json({ manifest: selected.variant }, { headers });
        }
        const variants = await env.AUDIO.get("v2/opus-current");
        const selected = variants && (await variants.json())[manifest];
        if (typeof selected === "string" && /^[0-9a-f]{64}$/.test(selected))
          manifest = selected;
      } catch {
        console.warn({ event: "opus_selector_unavailable" });
      }
    }
    return manifest ? Response.json({ manifest }, { headers }) : missing();
  }
  return (await publicAsset(url.origin, id, env, ctx)) ?? missing();
}

// Resolve mutable edition preferences before calling this. Both protocols
// use the same public GET key. Neither caches a POST or a missing asset.
export async function publicAsset(origin, id, env, ctx) {
  if (!/^[0-9a-f]{64}$/.test(id)) throw Error("Invalid asset");
  const cache = caches.default;
  const key = new Request(origin + "/v2/assets/" + id);
  try {
    const hit = await cache.match(key);
    if (hit) return hit;
  } catch {
    console.warn({ event: "cache_read_failed" });
  }
  const object = await env.AUDIO.get("v2/" + id);
  if (!object) return null;
  const result = new Response(object.body, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Content-Type": "application/octet-stream",
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      ETag: '"' + id + '"',
    },
  });
  ctx.waitUntil(
    cache
      .put(key, result.clone())
      .catch(() => console.warn({ event: "cache_put_failed" })),
  );
  return result;
}
