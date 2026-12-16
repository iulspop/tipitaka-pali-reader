import { timingSafeEqual } from "node:crypto";
export function guard(request: Request, password?: string) {
  const headers = { "cache-control": "no-store", "X-Robots-Tag": "noindex" };
  if (!password || password.length < 32)
    return new Response(null, { status: 503, headers });
  const actual = new TextEncoder().encode(
    request.headers.get("Authorization") ?? "",
  );
  const expected = new TextEncoder().encode(
    "Basic " + btoa("admin:" + password),
  );
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
    return new Response("Authentication required", {
      status: 401,
      headers: {
        ...headers,
        "WWW-Authenticate": 'Basic realm="TPR Narration"',
      },
    });
  if (
    request.method !== "GET" &&
    (request.method !== "POST" ||
      request.headers.get("origin") !== new URL(request.url).origin ||
      request.headers.get("content-type") !== "application/json")
  )
    return new Response(null, { status: 403, headers });
}
