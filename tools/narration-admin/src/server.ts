import { recordingPage } from "./recordingApi";
import { preferredPeriod, prefersSynthetic } from "./period";
import { dashboardQuery, initialOverview, agentSnapshot } from "./reportCache";
import { researchUnexpired } from "../../observability/contracts/research.mjs";
import { projected } from "../../observability/contracts/budget.mjs";
import {manageFeedback,recentAccess} from "./operations";
import { sampleDashboard } from "../../observability/fixtures/dashboard.mjs";
import { expireGrowth } from "../../observability/queries/growth.mjs";
import { scheduledDaily } from "../../observability/queries/daily.mjs";
import { support } from "../../observability/queries/support.mjs";
import { analytics, checkHealth, query } from "../../observability/queries/basin.mjs";
import { identity } from "../../observability/queries/access.mjs";
import { preferred } from "../../audio/versions.mjs";
import { releases, inventory, storage } from "./releases";
import { catalog } from "../../audio/catalog.mjs";
import { coverage } from "./coverage";
declare const __TPR_LABELS__: Record<string, string>;
import { review } from "./review";
import start from "@tanstack/solid-start/server-entry";
import { guard } from "./auth";
import {authenticate, digest, readCookie} from "./passkeys";
import { member, people, type PeopleBindings } from "./people";
interface Bindings extends PeopleBindings {
  AGENT_DASHBOARD?: string;
  AGENT_RELEASE?: string;
  AGENT_DB?: D1Database;
  ASSETS?: Fetcher;
  ADMIN_PASSWORD?: string;
  MANAGE_FEEDBACK?:string;
  GEOGRAPHY?:string;
  GROWTH_START?:string;
  ACCESS_ISSUER?: string;
  ACCESS_AUD?: string;
  ADMIN_HOST?: string;
  ACCESS_ROLES?: string;
  AGENTS?: string;
  AGENT_AUD?: string;
  AGENT_CLIENT_ID?: string;
  AGENT_EXPIRES?: string;
  QUERY?: string;
  PROBES?: string;
  DAILY?: string;
  GROWTH?: string;
  PROJECTED_CENTS?: string;
  BILLING_REVIEW?: string;
  READER_DEPLOYMENTS?: string;
  STATE?: R2Bucket;
  AUDIT?: R2Bucket;
  REPORTS?: R2Bucket;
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
  if (path === "/api/narration-access" && request.method === "GET")
    return Response.json({
      narration: true, explore: false, support: false, passkeys: env.PASSKEYS === "1",
    });
  if (path === "/api/releases")
    return releases(
      request,
      env.AUDIO,
      async (id) =>
        !!(await env.DB.prepare("SELECT 1 FROM catalog WHERE id=?")
          .bind(id)
          .first()),
    );
  if (path === "/api/storage" && request.method === "GET")
    return storage(new URL(request.url), env.AUDIO);
  if (path === "/api/inventory" && request.method === "GET")
    return inventory(new URL(request.url), env.AUDIO);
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
  if (path === "/api/recordings/live") {
    const url = new URL(request.url);
    if (request.method !== "GET" || url.search ||
        request.headers.get("origin") !== url.origin ||
        request.headers.get("upgrade")?.toLowerCase() !== "websocket")
      return new Response(null, {status: 403});
    return stub.fetch("https://internal/recordingStream", {
      headers: { Upgrade: "websocket" },
    });
  }
  if (path === "/api/recordings" && request.method === "GET")
    return recordingPage(env.AUDIO, new URL(request.url), async () => {
      const [activity, report] = await Promise.all([
        pool("recordingActivity"), pool("bookReport").catch(() => null),
      ]);
      return { ...activity, books: report?.rows ?? null };
    });
  if (path === "/api/books" && request.method === "GET")
    return Response.json(await pool("bookReport"));
  if (path === "/api/books/retry" && request.method === "POST") {
    const { id } = await request.json<{ id: string }>();
    if (!/^v[0-9]+\/[a-f0-9]{64}$/.test(id))
      return new Response(null, { status: 400 });
    return Response.json(await pool("bookRetry", { id }));
  }
  if (path === "/api/upgrades" && request.method === "GET")
    return Response.json(await pool("upgrades"));
  if (path === "/api/playback-summary" && request.method === "GET") {
    const { playback } = await pool("status");
    if (!playback || typeof playback !== "object") return new Response(null, { status: 503 });
    const fields = ["played", "reused", "starts", "latency", "stalls", "fallback"];
    return Response.json(Object.fromEntries(fields.map(key => {
      const value = (playback as Record<string, unknown>)[key];
      return [key, typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null];
    })));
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
    const documents = current ? preferred(await current.json()) : {};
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
// An unregistered route must not inherit an existing role or persist a caller's
// arbitrary path in the access audit.
const operators = ["owner", "operator"];
const routes: Record<string, string[]> = {
  "GET /api/people": ["owner"],
  "POST /api/people/invite": ["owner"],
  "POST /api/people/remove": ["owner"],
  "POST /api/people/role": ["owner"],
  "POST /api/people/accept": ["pending"],
  "POST /api/analytics/storage": ["owner"],
  "POST /api/analytics/read-identity": ["owner"],
  "GET /api/analytics/audit":["owner"],
  "POST /api/analytics/feedback":["owner"],
  "GET /api/analytics/schema": ["owner", "analyst", "support", "agent"],
  "GET /api/analytics/agents": ["owner","analyst"],
  "POST /api/analytics/support": ["owner", "support"],
  "POST /api/analytics/trace": ["owner", "support"],
  "POST /api/analytics/query": ["owner", "analyst", "agent"],
  "POST /api/analytics/compare": ["owner", "analyst"],
  "GET /api/analytics/daily": ["owner", "analyst"],
  "GET /api/analytics/growth": ["owner", "analyst"],
  "POST /api/analytics/browser": ["owner"],
  "GET /api/analytics/geography": ["owner", "analyst"],
  "GET /api/analytics/health": ["owner", "analyst"],
  "GET /api/playback-summary": ["owner", "analyst"],
  "GET /api/narration-access": operators,
  "GET /api/status": operators,
  "GET /api/recordings": operators,
  "GET /api/recordings/live": operators,
  "GET /api/books": operators,
  "GET /api/upgrades": operators,
  "GET /api/releases": operators,
  "GET /api/storage": operators,
  "GET /api/inventory": operators,
  "GET /api/coverage": operators,
  "POST /api/books/retry": operators,
  "POST /api/review": operators,
  "POST /api/releases": operators,
  "POST /api/configure": operators,
  "POST /api/reconcile": operators,
  "POST /api/republish": operators,
  "POST /api/candidate": operators,
};
export default {
  async scheduled(
    event: ScheduledController,
    env: Bindings,
    ctx: ExecutionContext,
  ) {
    if (env.GROWTH === "1" && event.cron === "30 1 * * *")
      ctx.waitUntil(expireGrowth(env));
    if (env.DAILY === "1" &&
        (event.cron === "30 1 * * *" || event.cron === "15 2 * * *"))
      ctx.waitUntil(scheduledDaily(env));
    if ((projected(env) ?? 0) < 450 && env.PROBES === "1" && env.QUERY === "1" && event.cron === "*/10 * * * *")
      ctx.waitUntil(checkHealth(env));
  },
  async fetch(request: Request, env: Bindings, ctx?: ExecutionContext) {
    const url = new URL(request.url);
    if (url.pathname === "/favicon.png" && env.ASSETS &&
        (request.method === "GET" || request.method === "HEAD")) {
      return env.ASSETS.fetch(request);
    }
    // Access protects this dedicated path with a service-only audience.
    // Never accept a dashboard cookie here or a service JWT as a passkey.
    const research = url.pathname.startsWith("/api/research/");
    const registeredResearch = !url.search &&
      ["GET /api/research/schema", "POST /api/research/query"].includes(
        request.method + " " + url.pathname,
      );
    if (research) {
      if (
        env.AGENTS !== "1" || !env.AGENT_AUD || env.AGENT_AUD === env.ACCESS_AUD ||
        !env.AGENT_CLIENT_ID || !researchUnexpired(env)
      ) return new Response(null, {status: 403, headers: safeHeaders});
      url.pathname = url.pathname.replace("/api/research/", "/api/analytics/");
      request = new Request(url, request);
    }
    const path = url.pathname;
    const investigation = path.startsWith("/api/analytics/");
    const sample = url.search === "?synthetic=1" &&
      request.method === "POST" &&
      ["/api/analytics/query", "/api/analytics/trace"].includes(path);
    let role = "";
    let dashboardRole = "";
    const started = Date.now();
    let assertionExpires = 0;
    const expiredService = () => role === "agent" && (
      !(Date.now() < assertionExpires) || (research && !researchUnexpired(env))
    );
    let markDenied: (() => Promise<void>) | undefined;
    if (
      [
        "PASSKEYS",
        "PEOPLE",
        "ACCESS_ISSUER",
        "ACCESS_AUD",
        "ADMIN_HOST",
        "ACCESS_ROLES",
        "AUDIT",
      ].some((key) => Object.hasOwn(env, key)) ||
      env.QUERY === "1" ||
      env.AGENTS === "1"
    ) {
      const who = research ? await identity(request, {
        ADMIN_HOST: env.ADMIN_HOST,
        ACCESS_ISSUER: env.ACCESS_ISSUER,
        ACCESS_AUD: env.AGENT_AUD,
        ACCESS_ROLES: JSON.stringify({["service:" + env.AGENT_CLIENT_ID]: "agent"}),
      }) : env.PASSKEYS !== undefined ? await authenticate(request,env).catch(()=>new Response(null,{status:403,headers:safeHeaders})) : await identity(request, env, env.PEOPLE
        ? (subject: string, email: string) => member(env.PEOPLE!, subject, email)
        : undefined);
      if(who instanceof Response)return who;
      if (!who || !env.AUDIT || (research && who.role !== "agent"))
        return new Response(null, { status: 403, headers: safeHeaders });
      const combined = who.role === "readerSupport";
      // Invited support readers use the same live message grant as standalone
      // support. All other analytics requests retain analyst permissions.
      const supportRoute = path === "/api/analytics/support" ||
        path === "/api/analytics/trace";
      role = combined ? (supportRoute ? "support" : "analyst") : who.role;
      if (role === "agent") assertionExpires = Math.min(
        who.assertionExpires,
        research ? Number(env.AGENT_EXPIRES) : Infinity,
      );
      const apiRequest = path.startsWith("/api/");
      const permitted = routes[request.method + " " + path];
      const allowed =
        (!research || (registeredResearch && researchUnexpired(env))) &&
        (role !== "agent" || research || !env.AGENT_CLIENT_ID) &&
        (role !== "pending" || path === "/join" || path === "/api/people/accept") &&
        (role !== "agent" || (investigation && env.AGENTS === "1")) &&
        (!apiRequest || permitted?.includes(role) === true) &&
        (request.method === "GET" ||
          (request.method === "POST" &&
            apiRequest &&
            (role === "agent" ||
              request.headers.get("origin") === url.origin) &&
            request.headers.get("content-type") === "application/json"));
      if (apiRequest || !allowed || path === "/") {
        const event = {
          actor: who.subject,
          role: who.role,
          action: permitted || path === "/" ? path : "unknown",
          method:
            request.method === "GET"
              ? "GET"
              : request.method === "POST"
                ? "POST"
                : "other",
          decision: allowed ? "admit" : "deny",
          time: Date.now(),
        };
        const audit = env.AUDIT;
        const key = "audit/recent/" + String(9999999999999-event.time).padStart(13,"0") + "-" + crypto.randomUUID();
        const record = async (decision: string) => {
          await audit.put(key, JSON.stringify({...event, decision}), {
            customMetadata: {role, action:event.action, method:event.method, decision, time:String(event.time)},
          });
        };
        try {
          await record(event.decision);
          // Route admission precedes template validation and quota checks.
          // Replace the same record on denial without retaining request data.
          if (allowed && investigation) markDenied = () => record("deny");
        } catch {
          return new Response(null, { status: 503, headers: safeHeaders });
        }
      }
      if (!allowed)
        return new Response(null, { status: 403, headers: safeHeaders });
      if (path === "/" && env.PASSKEYS === "1" &&
          routes["GET /api/analytics/schema"].includes(role) && role !== "agent")
        dashboardRole = who.role;
      if (path === "/join" || path === "/api/people" || path.startsWith("/api/people/")) {
        try {
          const result = await people(request, env, who);
          for (const [k,v] of Object.entries(safeHeaders)) result.headers.set(k,v);
          return result;
        } catch { return new Response(null,{status:503,headers:safeHeaders}); }
      }
      if (env.PEOPLE && env.ASSETS && path.startsWith("/assets/"))
        return env.ASSETS.fetch(request);
      if (combined && path === "/api/analytics/schema") role = "readerSupport";
    } else {
      if (path.startsWith("/api/people") || path === "/join")
        return new Response(null, {status:404,headers:safeHeaders});
      const denied = guard(request, env.ADMIN_PASSWORD);
      if (denied) return denied;
      if (investigation && !sample) return new Response(null, { status: 404 });
    }
    try {
      // The audit write and the report read can both outlast an Access
      // assertion, even while the configured service token is still active.
      if (expiredService()) {
        await markDenied?.();
        return new Response(null, { status: 403, headers: safeHeaders });
      }
      // Embed only display capabilities after the same authentication and audit
      // as the page. Every API request still checks current permissions.
      const session = dashboardRole && readCookie(request);
      let dashboard: string | undefined;
      if (session) {
        const schema = await analytics(new Request(url.origin + "/api/analytics/schema"), env, dashboardRole);
        if (schema.ok) {
          const fields = await schema.json() as Record<string,unknown>;
          const config = Object.fromEntries(["explore","narration","support","people","passkeys",
            "manageFeedback","audit","summaryOnly","growth","browser","targets","defaultWindow","agents"]
            .map(k=>[k,fields[k]]));
          const scope = await digest(JSON.stringify(["dashboard-v3", session, dashboardRole, config,
            env.GEOGRAPHY, env.QUERY, env.GROWTH_START]));
          config.defaultWindow = preferredPeriod(request.headers.get("cookie") ?? "", config.defaultWindow);
          const tab = url.searchParams.get("page");
          const page = tab && ["reading","audio","feedback","admin",...(config.agents?["agents"]:[])].includes(tab) ? tab : "overview";
          const synthetic = !!(config.explore || config.narration) &&
            prefersSynthetic(request.headers.get("cookie") ?? "");
          const overview = !synthetic && config.explore && !config.summaryOnly && ["overview","reading","audio"].includes(page)
            ? await initialOverview(env, dashboardRole === "readerSupport" ? "analyst" : dashboardRole,
                String(config.defaultWindow), page === "reading" ? "search.execute" : "narration.start") : undefined;
          const agents=page==="agents"&&!synthetic&&config.agents ? await agentSnapshot(env,dashboardRole==="readerSupport"?"analyst":dashboardRole,String(config.defaultWindow)):undefined;
          dashboard = JSON.stringify({config,scope,overview,page,synthetic,agents});
        }
      }
      const renderContext: {dashboard?:string; nonce?:string} = {dashboard};
      const res = sample && (!role || role === "owner" || (role === "analyst" && path.endsWith("/query")))
        ? await sampleDashboard(request, Date.now(), role === "analyst" ? "analyst" : "owner")
        : sample ? new Response(null, { status: 403 })
        : path === "/api/analytics/query" && request.method === "POST" && !url.search &&
            role !== "agent" && request.headers.has("X-TPR-Dashboard")
          ? await dashboardQuery(request, env, role, req => analytics(req,env,role),ctx)
        : path === "/api/analytics/agents"
          ? await agentSnapshot(env,role,url.search.slice(8),url.search).then(r=>r?Response.json(r):new Response(null,{status:403}))
        : path === "/api/analytics/audit"
          ? await recentAccess(env.AUDIT!,role)
        : path === "/api/analytics/feedback"
          ? await manageFeedback(request,env,role)
        : path === "/api/analytics/support"
          ? await support(request, env, role)
          : investigation
            ? await analytics(request, env, role, Date.now(), role === "agent"
              ? (bindings, from, to, mode) => query(bindings, from, to, mode, "", [],
                  Math.min(assertionExpires, started + 30000))
              : query)
            : path.startsWith("/api/")
              ? await api(request, env, path)
              : await start.fetch(request, {context:renderContext});
      if (expiredService()) {
        await markDenied?.();
        return new Response(null, { status: 403, headers: safeHeaders });
      }
      if (markDenied && res.status >= 400 && res.status < 500) await markDenied();
      if (path === "/api/recordings/live" && res.status === 101 && res.webSocket) return res;
      const response = new Response(res.body, res);
      for (const [k, v] of Object.entries(safeHeaders))
        response.headers.set(k, v);
      return response;
    } catch {
      if (expiredService()) {
        try {
          await markDenied?.();
          return new Response(null, {status: 403, headers: safeHeaders});
        } catch { /* Fail closed if the audit store is unavailable. */ }
      }
      return new Response("Service unavailable", {
        status: 503,
        headers: safeHeaders,
      });
    }
  },
};
