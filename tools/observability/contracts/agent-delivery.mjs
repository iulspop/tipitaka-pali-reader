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
  operator: ["none", "OpenAI", "Google", "Anthropic", "Other"],
  purpose: ["Indexing", "Retrieval", "Training", "Other"],
  trust: ["verified", "claimed", "referral", "none"],
  status: ["2xx", "3xx", "403", "Other 4xx", "5xx"],
};
// Only fixed labels leave the edge. User agents alone never prove identity.
const bots = [
  [/\bChatGPT-User\b/i, "OpenAI", "Retrieval"],
  [/\bOAI-SearchBot\b/i, "OpenAI", "Indexing"],
  [/\bGPTBot\b/i, "OpenAI", "Training"],
  [/\bClaude-User\b/i, "Anthropic", "Retrieval"],
  [/\bClaude-SearchBot\b/i, "Anthropic", "Indexing"],
  [/\bClaudeBot\b/i, "Anthropic", "Training"],
  [/\bGooglebot\b/i, "Google", "Indexing"],
  [/\bGoogle-CloudVertexBot\b/i, "Google", "Retrieval"],
  [/\b(?:PerplexityBot|bingbot|Applebot|DuckDuckBot|Bravebot)\b/i, "Other", "Indexing"],
  [/\bPerplexity-User\b/i, "Other", "Retrieval"],
];
const referrals = new Map([
  ["chatgpt.com", "OpenAI"], ["chat.openai.com", "OpenAI"],
  ["gemini.google.com", "Google"], ["claude.ai", "Anthropic"],
  ["copilot.microsoft.com", "Other"], ["perplexity.ai", "Other"],
  ["www.perplexity.ai", "Other"], ["grok.com", "Other"],
]);
function signal(request, operation, status) {
  const ua = (request.headers.get("user-agent") || "").slice(0, 512);
  const bot = bots.find(([pattern]) => pattern.test(ua));
  const verified = request.cf?.botManagement?.verifiedBot === true ||
    !!request.cf?.verifiedBotCategory;
  if (bot || verified) return {
    operator: bot?.[1] || "Other", purpose: bot?.[2] || "Other",
    trust: verified ? "verified" : "claimed",
  };
  if (operation === "reader" && request.method === "GET" && status === 200 &&
      request.headers.has("referer") && !request.headers.has("purpose") &&
      !request.headers.has("sec-purpose")) {
    try {
      const ref = new URL(request.headers.get("referer"));
      const operator = ref.protocol === "https:" && referrals.get(ref.hostname);
      if (operator) return {operator, purpose:"Other", trust:"referral"};
    } catch { /* Ignore malformed headers. */ }
  }
  return {operator:"none", purpose:"Other", trust:"none"};
}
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
  const operation = /^\/(?:web\/)?read\//.test(path) || path === "/" || /^\/library(?:\/|$)/.test(path)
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
    request.headers.has("X-TPR-WebMCP") ||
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
    ...signal(request, operation, status),
    status: status >= 500 ? "5xx" : status === 403 ? "403" : status >= 400
      ? "Other 4xx" : status >= 300 ? "3xx" : "2xx",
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
        if (!event || new URL(request.url).hostname !== "tipitakapalireader.org") return;
        // Uniform choice from the random receipt id. Keep referral and
        // interactive retrieval separate from bulk crawling. No extrapolation.
        if (["verified","claimed"].includes(event.trust) &&
            event.purpose !== "Retrieval" && parseInt(event.id.slice(0,4),16) >= 32)
          return;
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
