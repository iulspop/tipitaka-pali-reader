import { Buffer } from "node:buffer";
import { projected } from "../../observability/contracts/budget.mjs";
import { body } from "../../observability/ingest/worker.mjs";
import type { Report } from "./Experience";
import {agentReport} from "../../observability/queries/agent-reports.mjs";

// Keep this report separate from reader snapshots. No browser or isolate cache.
export async function agentSnapshot(env:Env & {AGENT_DASHBOARD?:string;AGENT_RELEASE?:string; AGENT_DB?:D1Database}, role:string, period:string, search="?window="+period) {
  if (!["owner","analyst"].includes(role)||env.QUERY!=="1"||env.AGENT_DASHBOARD!=="on"||
      !["1h","24h","7d","28d"].includes(period)||search!=="?window="+period) return;
  return agentReport(env,period);
}

type Env = {
  STATE?: R2Bucket;
  QUERY?: string;
  GEOGRAPHY?: string;
  GROWTH?: string;
  READER_DEPLOYMENTS?: string;
  PROJECTED_CENTS?: string;
  PROBES?: string;
  STAGE?: string;
  COLLECT_FROM?: string;
  GROWTH_START?: string;
  BASIN_FROM?: string;
};
type RecordReport = { at: number; report: Report };
const slot = 300_000;
const maxAge = 30 * 60_000;
const windows = ["1h", "24h", "7d", "28d"];
const journeys = [
  "reader.start",
  "document.open",
  "search.execute",
  "narration.start",
  "feedback.send",
];

// Only standard dashboard populations. Filtered investigations, traces,
// support grants, samples and agent queries stay on their normal paths.
async function location(
  env: Env,
  role: string,
  period: string,
  journey: string,
) {
  if (
    !env.STATE ||
    env.QUERY !== "1" ||
    !["owner", "analyst"].includes(role) ||
    !windows.includes(period) ||
    !journeys.includes(journey) ||
    (projected(env) ?? 0) >= 350
  )
    return;
  const signature = JSON.stringify([
    env.STAGE,
    env.GEOGRAPHY,
    env.GROWTH,
    env.PROBES,
    env.READER_DEPLOYMENTS,
    env.COLLECT_FROM,
    env.GROWTH_START,
    env.BASIN_FROM,
    env.PROJECTED_CENTS,
  ]);
  const stamp = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(signature),
  );
  return (
    "cache/summary/dashboard-v3/" +
    Buffer.from(stamp).toString("hex") +
    "/" +
    role +
    "/" +
    period +
    "/" +
    journey
  );
}

async function read(
  bucket: R2Bucket,
  key: string,
  now: number,
  revision?: { etag?: string },
) {
  const file = await bucket.get(key);
  if (file && revision) revision.etag = file.etag;
  if (!file || file.size > 512_000) return;
  const saved = await file.json<RecordReport>();
  const r = saved.report;
  if (
    !Number.isSafeInteger(saved.at) ||
    saved.at > now ||
    now - saved.at > maxAge ||
    r?.version !== 1 ||
    !Array.isArray(r.indicators) ||
    !Number.isSafeInteger(r.to) ||
    r.to > now ||
    now - r.to > maxAge ||
    r.canInspect ||
    r.examples?.length ||
    !key.endsWith("/" + r.window + "/" + r.journey)
  )
    return;
  const current =
    r.to === Math.floor(now / slot) * slot &&
    now <
      Math.min(
        r.fresh || r.monitoringOnly ? r.visible + 1200000 : Infinity,
        r.collectUntil ?? Infinity,
        r.streamUntil ?? Infinity,
        r.sinkExpires ?? Infinity,
      );
  if (!current) {
    r.fresh = false;
    delete r.monitoringOnly;
    for (const i of r.indicators) {
      i.notice = false;
      i.reviews = [];
    }
  }
  return { saved, current };
}

export async function initialOverview(env: Env, role: string, period: string, journey = "narration.start") {
  try {
    const key = await location(env, role, period, journey);
    if (!key) return;
    const found = await read(env.STATE!, key, Date.now());
    if (found && JSON.stringify(found.saved).length <= 100_000)
      return found.saved;
  } catch {
    /* Render the normal shell when R2 is unavailable. */
  }
}

export async function dashboardQuery(
  request: Request,
  env: Env,
  role: string,
  live: (req: Request) => Promise<Response>,
  ctx?: Pick<ExecutionContext, "waitUntil">,
) {
  const page = request.headers.get("X-TPR-Dashboard");
  if (
    !page ||
    !["overview", "reading", "audio"].includes(page) ||
    !["owner", "analyst"].includes(role) ||
    !env.STATE
  )
    return live(request);
  let spec;
  try {
    spec = await body(request, 4096);
  } catch {
    return new Response(null, { status: 400 });
  }
  const req = new Request(request.url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(spec),
  });
  if (
    spec?.version !== 1 ||
    spec.measure !== "attempt_counts" ||
    !Array.isArray(spec.filters) ||
    spec.filters.length ||
    !Array.isArray(spec.group_by) ||
    spec.group_by.length ||
    Object.keys(spec).sort().join() !==
      "filters,group_by,journey,measure,version,window"
  )
    return live(req);
  const bucket = env.STATE;
  const key = await location(env, role, spec.window, spec.journey);
  if (!key) return live(req);
  const now = Date.now();
  const revision: { etag?: string } = {};
  const found = await read(bucket, key, now, revision).catch(() => undefined);
  // Detailed owner panels still need live, permission-checked trace examples.
  if (found?.current && (page === "overview" || role === "analyst"))
    return Response.json(found.saved.report, {
      headers: { "X-TPR-Cache": "hit" },
    });

  const refresh = async () => {
    const response = await live(req);
    if (!response.ok) return response;
    const result = await response.json<Report>();
    if (
      result.version === 1 &&
      result.window === spec.window &&
      result.journey === spec.journey &&
      Array.isArray(result.indicators) &&
      Number.isSafeInteger(result.to)
    ) {
      const report = { ...result, examples: [], canInspect: false };
      const value = JSON.stringify({ at: now, report });
      if (value.length <= 512_000) {
        const write = bucket
          .put(key, value, {
            onlyIf: revision.etag
              ? { etagMatches: revision.etag }
              : { etagDoesNotMatch: "*" },
          })
          .catch(() => null);
        if (ctx) ctx.waitUntil(write);
        else await write;
      }
    }
    return Response.json(result);
  };
  if (!found) return refresh();
  // The first line paints immediately. The second replaces it without polling.
  const task = refresh()
    .then(async (response) =>
      response.ok
        ? { report: await response.json() }
        : { error: response.status },
    )
    .catch(() => ({ error: 503 }));
  ctx?.waitUntil(task);
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(JSON.stringify(found.saved) + "\n"));
      void task.then((value) => {
        if (controller.desiredSize === null) return;
        controller.enqueue(encoder.encode(JSON.stringify(value) + "\n"));
        controller.close();
      });
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson" },
  });
}
