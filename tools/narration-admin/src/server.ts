import { catalog } from "../../audio/catalog.mjs";
import { coverage } from "./coverage";
declare const __TPR_LABELS__: Record<string, string>;
import { review } from "./review";
import start from "@tanstack/solid-start/server-entry";
import { guard } from "./auth";
interface Bindings {
  ADMIN_PASSWORD?: string;
  POOL: DurableObjectNamespace;
  DB: D1Database;
  AUDIO: R2Bucket;
}
const safeHeaders = {
  "cache-control": "private, no-store",
  "x-robots-tag": "noindex",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};
async function api(request: Request, env: Bindings, path: string) {
  if (path === "/api/coverage" && request.method === "GET")
    return coverage(
      env.AUDIO,
      new URL(request.url),
      __TPR_LABELS__,
      async (id) => (await catalog(env, id))?.groups,
    );
  if (path === "/api/review" && request.method === "POST")
    return review(request, env.AUDIO);
  const stub = env.POOL.get(env.POOL.idFromName("elevenlabs:primary"));
  async function pool(op: string, payload: unknown = {}) {
    const r = await stub.fetch("https://internal/" + op, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    if (!r.ok) throw Error("Pool unavailable");
    return r.json<Record<string, unknown>>();
  }
  if (path === "/api/trial" && request.method === "POST") {
    const input = await request.json<{ name: string; confirm: string }>();
    if (
      typeof input.name !== "string" ||
      !/^(ceto-(roman|kannada|sinhala|devanagari)|flood-(kannada|sinhala|devanagari))$/.test(
        input.name,
      ) ||
      input.confirm !== "private/trials/george-1/" + input.name
    )
      return new Response(null, { status: 400 });
    return Response.json(
      await pool("trial", { name: input.name, confirm: input.confirm }),
    );
  }
  if (path === "/api/status" && request.method === "GET") {
    const [status, current, legacy, plans] = await Promise.all([
      pool("status"),
      env.AUDIO.get("v2/current"),
      env.DB.prepare(
        "SELECT failure,count(*) n,sum(chars) chars FROM attempts GROUP BY failure",
      ).all(),
      env.DB.prepare("SELECT count(*) n FROM catalog").first<number>("n"),
    ]);
    const documents = current
      ? (await current.json<{ documents: Record<string, string> }>()).documents
      : {};
    return Response.json({
      ...status,
      documents,
      legacy: legacy.results,
      plans,
    });
  }
  if (
    request.method === "POST" &&
    [
      "/api/configure",
      "/api/reconcile",
      "/api/republish",
      "/api/candidate",
    ].includes(path)
  ) {
    const result = await pool(path.slice(5), await request.json());
    return Response.json(result, { status: result.error ? 400 : 200 });
  }
  return new Response(null, { status: 404 });
}
export default {
  async fetch(request: Request, env: Bindings) {
    const denied = guard(request, env.ADMIN_PASSWORD);
    if (denied) return denied;
    const path = new URL(request.url).pathname;
    try {
      const res = path.startsWith("/api/")
        ? await api(request, env, path)
        : await start.fetch(request);
      const response = new Response(res.body, res);
      for (const [k, v] of Object.entries(safeHeaders))
        response.headers.set(k, v);
      return response;
    } catch {
      return new Response("Service unavailable", {
        status: 503,
        headers: safeHeaders,
      });
    }
  },
};
