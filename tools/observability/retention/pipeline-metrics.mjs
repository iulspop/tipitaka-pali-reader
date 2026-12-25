// Read-only, local maintenance only. Adaptive metrics can veto a handoff.
// They cannot certify an empty queue, even when all counts agree.
import { tableRange } from "../ingest/rotation.mjs";

export function metricsQuery(
  { account, pipeline, stream, sink, table },
  until,
) {
  const { start } = tableRange(table);
  if (
    ![account, pipeline, stream, sink].every(
      (id) => typeof id === "string" && /^[a-zA-Z0-9_-]{32}$/.test(id),
    ) ||
    !Number.isSafeInteger(until) ||
    until <= start ||
    until % 1000
  )
    throw Error("Invalid delivery metrics scope");
  const iso = (ms) => new Date(ms).toISOString().replace(".000Z", "Z");
  const window = `pipelineId:"${pipeline}",datetime_geq:"${iso(start)}",datetime_lt:"${iso(until)}"`;
  return `query { viewer { accounts(filter:{accountTag:"${account}"}) {
    op:pipelinesOperatorAdaptiveGroups(limit:2,filter:{${window},streamId:"${stream}"}) {
      dimensions{pipelineId streamId} sum{recordsIn decodeErrors}
    }
    sink:pipelinesSinkAdaptiveGroups(limit:2,filter:{${window},sinkId:"${sink}"}) {
      dimensions{pipelineId sinkId} sum{recordsWritten}
    }
    dropped:pipelinesUserErrorsAdaptiveGroups(limit:1,filter:{${window}}){count}
  } } }`;
}

export async function checkPipelineMetrics(
  target,
  rows,
  fencedAt,
  now,
  token,
  request = fetch,
) {
  const until = Math.floor(now / 1000) * 1000;
  if (
    !Number.isSafeInteger(fencedAt) ||
    until <= fencedAt ||
    !Number.isSafeInteger(rows) ||
    rows < 0 ||
    typeof token !== "string" ||
    !token.trim()
  )
    throw Error("Missing post-fence delivery metrics scope");
  const query = metricsQuery(target, until);
  let reply;
  try {
    const response = await request(
      "https://api.cloudflare.com/client/v4/graphql",
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
        },
        body: JSON.stringify({ query }),
      },
    );
    if (!response.ok) throw Error();
    reply = await response.json();
  } catch {
    throw Error("Delivery metrics unavailable");
  }
  const accounts = reply?.data?.viewer?.accounts;
  if (
    (reply?.errors != null &&
      (!Array.isArray(reply.errors) || reply.errors.length)) ||
    !Array.isArray(accounts) ||
    accounts.length !== 1
  )
    throw Error("Incomplete delivery metrics");
  const { op, sink, dropped } = accounts[0] ?? {};
  if (
    ![op, sink, dropped].every(Array.isArray) ||
    dropped.length ||
    op.length > 1 ||
    sink.length > 1 ||
    (rows && (!op.length || !sink.length)) ||
    (op.length &&
      (op[0]?.dimensions?.pipelineId !== target.pipeline ||
        op[0].dimensions.streamId !== target.stream ||
        op[0].sum?.recordsIn !== rows ||
        op[0].sum.decodeErrors !== 0)) ||
    (sink.length &&
      (sink[0]?.dimensions?.pipelineId !== target.pipeline ||
        sink[0].dimensions.sinkId !== target.sink ||
        sink[0].sum?.recordsWritten !== rows))
  )
    throw Error("Delivery metrics disagree with storage");
  // No series for an empty week is absence of observations, never a zero reading.
  return {
    until,
    input: op[0]?.sum.recordsIn ?? null,
    output: sink[0]?.sum.recordsWritten ?? null,
  };
}
