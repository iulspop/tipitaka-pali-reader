// The same schemas describe the browser tools and validate calls before fetch.
// The Worker remains authoritative for catalog, rights and revision checks.
import parse from "./reading_address.cjs";

const string = (maxLength, pattern) => ({
  type: "string",
  minLength: 1,
  maxLength,
  ...(pattern && { pattern }),
});
const choices = (...values) => ({ type: "string", enum: values });
const ref = string(128);
const target = { ref, url: string(4096) };
const lang = string(24, "^[a-z]{2,3}(-[a-z0-9]{2,8})*$");
const script = string(4, "^[a-z]{4}$");
const marks = choices("fold", "exact");
const revision = string(64, "^[a-f0-9]{64}$");
const paging = { cursor: string(256, "^[a-zA-Z0-9._-]+$"), revision };
const scope = string(128, "^[a-zA-Z0-9/._~-]+$");
const endpoints = {
  resolve: {
    description:
      "Resolve a public TPR reference such as MN 1, SN 43:1 or M-i 7:2. A group such as SN 43 returns choices.",
    properties: { ref },
    required: ["ref"],
  },
  evidence: {
    description:
      "Read a public TPR reference or reader link with exact citations. Use lang en for English alongside Pāḷi. Request reviewed gloss, story or repetition with include. Only selection.spans are selected text. A missing role means no reviewed link. Continue with original inputs, cursor and revision.",
    properties: {
      ...target,
      lang,
      script,
      ...paging,
      include: {
        type: "array",
        minItems: 1,
        maxItems: 3,
        uniqueItems: true,
        items: choices("gloss", "story", "repetition"),
      },
    },
    target: true,
  },
  search: {
    description:
      "Search TPR by reference, title or phrase. Optionally narrow by work or collection. Check references, hits, partial and cursor. Continue with identical inputs, cursor and revision.",
    properties: {
      q: string(200),
      lang,
      work: scope,
      collection: scope,
      match: choices("phrase", "all", "any", "prefix"),
      marks,
      ...paging,
    },
    required: ["q"],
  },
  verify: {
    description:
      "Check a public quotation against a TPR reference or reader link in lang. Only outcome exact is verbatim. Use the evidence revision when known.",
    properties: {
      ...target,
      quote: string(2000),
      lang,
      script,
      marks,
      revision,
    },
    required: ["quote", "lang"],
    target: true,
  },
};
export const specifications = Object.entries(endpoints).map(([op, d]) => ({
  name: "tpr_web_" + op,
  description: d.description,
  annotations: { readOnlyHint: true },
  inputSchema: {
    type: "object",
    properties: d.properties,
    additionalProperties: false,
    ...(d.required && { required: d.required }),
    ...(d.target && { oneOf: [{ required: ["ref"] }, { required: ["url"] }] }),
  },
}));
function valid(spec, x) {
  if (spec.type === "array")
    return (
      Array.isArray(x) &&
      x.length >= spec.minItems &&
      x.length <= spec.maxItems &&
      new Set(x).size === x.length &&
      x.every((v) => valid(spec.items, v))
    );
  return (
    typeof x === "string" &&
    x.trim().length > 0 &&
    (!spec.enum || spec.enum.includes(x)) &&
    (!spec.maxLength || x.length <= spec.maxLength) &&
    (!spec.pattern || new RegExp(spec.pattern).test(x))
  );
}
export function readerURL(raw) {
  if (!raw.startsWith("https://")) throw Error();
  const u = new URL(raw);
  if (
    !["https://tipitakapalireader.org", "https://palireader.org"].includes(
      u.origin,
    ) ||
    u.username ||
    u.password ||
    u.pathname.includes("%")
  )
    throw Error();
  const key = /^\/read\/((?:vol\/|chanting\/)?[a-z0-9._~-]+)(?:\/|$)/i.exec(
    u.pathname,
  )?.[1];
  // Parse the public address grammar without downloading a catalog.
  if (
    !key ||
    !parse(u, [{ key: key.toLowerCase(), aliases: [], start: 1, end: null }])
  )
    throw Error();
  const keys = new Set([
    "from",
    "to",
    "mark",
    "src",
    "sel",
    "primary",
    "secondary",
    "script",
    "layout",
    "theme",
    "listen",
    "widths",
    "via",
  ]);
  for (const k of u.searchParams.keys()) if (!keys.has(k)) throw Error();
  u.searchParams.delete("via");
  return u;
}
function request(op, a) {
  const d = endpoints[op];
  if (
    !Object.hasOwn(endpoints, op) ||
    !a ||
    Object.getPrototypeOf(a) !== Object.prototype ||
    Object.entries(a).some(
      ([k, v]) => !Object.hasOwn(d.properties, k) || !valid(d.properties[k], v),
    ) ||
    d.required?.some((k) => !Object.hasOwn(a, k)) ||
    (d.target && !!a.ref === !!a.url) ||
    (a.work && a.collection)
  )
    throw Error();
  const p = { ...a };
  if (p.url) p.url = readerURL(p.url).href;
  if (p.include) p.include = p.include.join(",");
  if (op === "search") p.limit = "10";
  const path = "/api/v1/" + (op === "evidence" ? "research" : op);
  if (op === "verify") {
    const body = JSON.stringify(p);
    if (new TextEncoder().encode(body).length > 8192) throw Error();
    return [
      path,
      { method: "POST", body, headers: { "Content-Type": "application/json" } },
    ];
  }
  const query = path + "?" + new URLSearchParams(p);
  if (
    query.length +
      (globalThis.location?.origin || "https://tipitakapalireader.org").length >
    4096
  )
    throw Error();
  return [query, {}];
}
export const failure = (code, status = 0) => ({
  toolVersion: 1,
  error: { code, status },
});
const statusCodes = {
  400: "invalid_input",
  404: "unresolved",
  409: "conflict",
  413: "narrow_range",
  429: "rate_limit",
  503: "unavailable",
};
const publicCodes = new Set([
  ...Object.values(statusCodes),
  "ambiguous",
  "choose_work",
  "cursor_changed",
  "disabled",
  "invalid_body",
  "invalid_url",
  "missing_units",
  "range_too_large",
  "release_changed",
  "response_too_large",
  "stale_selection",
  "too_large",
  "unknown_passage",
  "unreviewed",
  "unsupported_language",
]);
export function client(send = fetch) {
  let running = 0;
  return async function call(op, args, signal, selection = false) {
    if (signal?.aborted) return failure("cancelled");
    let path, init;
    try {
      [path, init] = request(op, args);
    } catch {
      return failure("invalid_input", 400);
    }
    if (running >= 2) return failure("busy", 429);
    running++;
    const timeout = AbortSignal.timeout(8000);
    try {
      const response = await send(path, {
        ...init,
        credentials: "omit",
        mode: "same-origin",
        cache: "no-store",
        redirect: "error",
        referrerPolicy: "no-referrer",
        headers: {
          ...init.headers,
          "X-TPR-WebMCP": selection ? "selection" : "1",
          Accept: "application/json",
        },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (!response.headers.get("content-type")?.includes("application/json"))
        return failure(
          statusCodes[response.status] || "unavailable",
          response.status,
        );
      const body = await response.text();
      if (signal?.aborted) return failure("cancelled");
      if (op === "evidence" && new TextEncoder().encode(body).length > 65536)
        return failure("response_too_large", 413);
      const data = JSON.parse(body);
      if (!data || typeof data !== "object" || Array.isArray(data))
        return failure("unavailable", response.status);
      if (!response.ok) {
        const code = publicCodes.has(data.code)
          ? data.code
          : statusCodes[response.status] || "unavailable";
        const result = failure(code, response.status);
        if (code === "choose_work") result.members = data.members;
        if (code === "ambiguous") result.choices = data.choices;
        return result;
      }
      return { ...data, toolVersion: 1 };
    } catch {
      return failure(
        signal?.aborted
          ? "cancelled"
          : timeout.aborted
            ? "timeout"
            : "unavailable",
      );
    } finally {
      running--;
    }
  };
}
