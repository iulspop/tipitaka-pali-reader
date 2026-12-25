// Internal service contract only. No reader or trace fields.
export const vocab = {
  operation: [
    "resolve",
    "research",
    "text",
    "search",
    "guide",
    "reader",
    "clip",
  ],
  method: ["GET", "HEAD"],
  format: ["html", "json", "md", "other"],
  outcome: [
    "body",
    "empty",
    "head",
    "unchanged",
    "redirect",
    "denied",
    "limited",
    "invalid",
    "failed",
  ],
  elapsed: ["lt100", "lt500", "lt2000", "slow"],
  bytes: ["unknown", "small", "medium", "large"],
};
export function valid(event, release) {
  return (
    !!event &&
    typeof event === "object" &&
    Object.keys(event).length === Object.keys(vocab).length + 2 &&
    typeof event.id === "string" &&
    /^[a-f0-9]{32}$/.test(event.id) &&
    typeof release === "string" &&
    /^[a-f0-9]{16}$/.test(release) &&
    release === event.release &&
    Object.entries(vocab).every(([k, options]) => options.includes(event[k]))
  );
}
export function classify(request, response, start, release) {
  const { method } = request;
  const path = new URL(request.url).pathname;
  const operation = /^\/read\//.test(path)
    ? "reader"
    : /^\/text\//.test(path)
      ? "text"
      : /^\/c\//.test(path)
        ? "clip"
        : /^\/api\/v1\/(research(?:\.md)?|locate)$/.test(path)
          ? "research"
          : /^\/(?:api\/v1\/)?resolve$/.test(path)
            ? "resolve"
            : /^\/(?:api\/v1\/)?search(?:\.md|\.json)?$/.test(path)
              ? "search"
              : /^\/(?:llms\.txt|openapi\.json)$/.test(path)
                ? "guide"
                : null;
  if (
    !operation ||
    !vocab.method.includes(method) ||
    request.headers.has("X-TPR-Probe") ||
    request.headers.get("Sec-GPC") === "1" ||
    request.headers.get("DNT") === "1"
  )
    return;
  const status = response.status,
    t = response.headers.get("Content-Type") || "";
  const size = response.headers.get("Content-Length"),
    ms = Date.now() - start;
  return {
    id: crypto.randomUUID().replaceAll("-", ""),
    release,
    method,
    operation,
    format: t.includes("json")
      ? "json"
      : t.includes("markdown")
        ? "md"
        : t.includes("html")
          ? "html"
          : "other",
    outcome:
      status === 304
        ? "unchanged"
        : status >= 500
          ? "failed"
          : status === 429
            ? "limited"
            : [401, 403].includes(status)
              ? "denied"
              : status >= 400
                ? "invalid"
                : status >= 300
                  ? "redirect"
                  : method === "HEAD"
                    ? "head"
                    : status === 204 || !response.body
                      ? "empty"
                      : "body",
    elapsed:
      ms < 100 ? "lt100" : ms < 500 ? "lt500" : ms < 2000 ? "lt2000" : "slow",
    bytes:
      size === null
        ? "unknown"
        : +size < 4096
          ? "small"
          : +size < 65536
            ? "medium"
            : "large",
  };
}
export function observe(request, response, start, env, ctx) {
  if (
    env.AGENT_TELEMETRY !== "on" ||
    !env.AGENT_INGEST ||
    !env.AGENT_SECRET ||
    !ctx?.waitUntil
  )
    return;
  ctx.waitUntil(
    Promise.resolve()
      .then(async () => {
        const event = classify(request, response, start, env.AGENT_RELEASE);
        if (valid(event, env.AGENT_RELEASE))
          await env.AGENT_INGEST.fetch("https://private/agent-delivery", {
            method: "POST",
            headers: { Authorization: "Bearer " + env.AGENT_SECRET },
            body: JSON.stringify(event),
          });
      })
      .catch(() => {}),
  );
}
