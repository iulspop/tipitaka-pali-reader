import {
  compatible,
  playbackLayers,
  layers,
  target,
  completed,
  documents,
  select,
  versionEnv,
  versions,
  opusKey,
} from "./versions.mjs";
import { catalog } from "./catalog.mjs";
import { loadMap, read } from "./publication.mjs";
import { matches } from "./reuse.mjs";

// Public immutable assets are separated from raw plans and provider metadata.
// A single R2 pointer selects all manifests. Never cache a miss.
export async function deliver(request, env, ctx, evidence = {}) {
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
    const found = new Map();
    for (const version of compatible(current, edition)) {
      for (const [i, take] of await matches(
        versionEnv(env, version),
        select(current, version),
        doc.groups,
        start,
        map,
      ))
        if (!found.has(i)) found.set(i, take);
    }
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
    if (!current) return missing();
    const index = await current.json();
    const order = env.ADAPTIVE === "1" ? layers(index,id) : await playbackLayers(env.AUDIO, index, id, read);
    async function resolve(version) {
      let manifest = documents(index, version)[id];
      // Pin each optional delivery variant to the exact master manifest.
      // Publication or rollback changes that key, invalidating stale variants.
      if (manifest && url.searchParams.get("audio") === "opus") {
        const ready = completed(index, id, version);
        if (ready) return ready.variant;
        try {
          if (env.OPUS_PUBLICATION === "1") {
            const obj =
              (await env.AUDIO.get(opusKey(version, id))) ??
              (version === "v1" && (await env.AUDIO.get("private/opus/" + id)));
            const selected = obj && (await obj.json());
            if (
              selected?.master === manifest &&
              /^[0-9a-f]{64}$/.test(selected.variant)
            )
              return selected.variant;
          }
          const variants = await env.AUDIO.get("v2/opus-current");
          const selected = variants && (await variants.json())[manifest];
          if (typeof selected === "string" && /^[0-9a-f]{64}$/.test(selected))
            manifest = selected;
        } catch {
          console.warn({ event: "opus_selector_unavailable" });
        }
      }
      return manifest;
    }
    const resolved = await Promise.all(order.map(resolve));
    const [manifest, ...fallbacks] = resolved.filter(Boolean);
    if (!manifest) return missing();
    // Describe only the primary manifest offered. A partially populated
    // manifest can still require an older group on the client.
    const offered = order[resolved.findIndex(Boolean)];
    evidence.freshness = offered === target(index, id) ? "current" : "legacy";
    evidence.script = versions[offered].paliScript === "kannada" ? "kannada" : "roman";
    return Response.json(
      {
        manifest,
        // Keep the script list aligned with the returned manifest IDs,
        // including when the active recipe has no published manifest.
        ...(url.searchParams.get("layers") === "1" ? {
          scripts: order.filter((_, i) => resolved[i]).map(version =>
            versions[version].paliScript === "kannada" ? "kannada" : "roman"),
        } : {}),
        ...(fallbacks.length ? { fallbacks } : {}),
        ...(evidence.freshness === "legacy" ? { legacy: true } : {}),
      },
      { headers },
    );
  }
  return (await publicAsset(url.origin, id, env, ctx, evidence)) ?? missing();
}

// Resolve mutable edition preferences before calling this. Both protocols
// use the same public GET key. Neither caches a POST or a missing asset.
export async function publicAsset(origin, id, env, ctx, evidence = {}) {
  if (!/^[0-9a-f]{64}$/.test(id)) throw Error("Invalid asset");
  const cache = caches.default;
  const key = new Request(origin + "/v2/assets/" + id);
  try {
    const hit = await cache.match(key);
    if (hit) {
      evidence.cache_layer = "hit";
      return hit;
    }
  } catch {
    console.warn({ event: "cache_read_failed" });
  }
  const object = await env.AUDIO.get("v2/" + id);
  evidence.cache_layer = object ? "r2" : "miss";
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
