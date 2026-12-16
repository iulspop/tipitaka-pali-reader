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
  if (!match || request.method !== "GET") return missing();
  const [, kind, id] = match;
  if (kind === "documents") {
    const current = await env.AUDIO.get("v2/current");
    const manifest = current && (await current.json()).documents[id];
    return manifest ? Response.json({ manifest }, { headers }) : missing();
  }
  const cache = caches.default;
  const key = new Request(url.origin + url.pathname);
  const hit = await cache.match(key);
  if (hit) return hit;
  const object = await env.AUDIO.get("v2/" + id);
  if (!object) return missing();
  const result = new Response(object.body, {
    headers: {
      ...headers,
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
