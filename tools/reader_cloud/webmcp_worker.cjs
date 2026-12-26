const inScope = require("./webmcp_scope.cjs");
// Filled by build_routes. The document loads the module only in eligible clients.
const source = __WEBMCP_SOURCE__;
const path = __WEBMCP_PATH__;
function mode(env) {
  if (env.TPR_RESEARCH !== "on") return null;
  return ["pilot", "all"].includes(env.TPR_WEBMCP) ? env.TPR_WEBMCP : null;
}
function intercept(request, env) {
  const marked = request.headers.has("X-TPR-WebMCP");
  if (!marked && (!mode(env) || !request.url.includes(path))) return;
  const url = new URL(request.url);
  if (url.pathname === path && request.method === "GET" && mode(env)) {
    return new Response(source, {
      headers: {
        "Content-Type": "text/javascript; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public,max-age=3600",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  }
  if (
    marked &&
    (!mode(env) ||
      !/^\/api\/v1\/(resolve|research|search|verify)$/.test(url.pathname) ||
      (request.headers.get("X-TPR-WebMCP") === "selection" &&
        env.TPR_WEBMCP_SELECTION !== "on"))
  ) {
    return Response.json(
      { code: "disabled" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
function inject(request, response, env) {
  const scope = mode(env);
  if (
    !scope ||
    request.method !== "GET" ||
    response.status !== 200 ||
    !response.headers.get("content-type")?.startsWith("text/html")
  )
    return response;
  const { pathname, origin } = new URL(request.url);
  if (!inScope(scope, pathname)) return response;
  const loader =
    '<script>(()=>{const tag="[TPR WebMCP]";try{if(!isSecureContext||top!==window||window.__tprWebMCP)return;const f=document.featurePolicy;if(f?.features?.().includes("tools")&&!f.allowsFeature("tools"))return console.debug(tag,"Permissions Policy blocks tools");const c=document.modelContext;if(typeof c?.registerTool!=="function")return console.debug(tag,"API unavailable. Check browser support and origin trial status.");const p=window.__tprWebMCP=import("' +
    path +
    '").then(m=>m.start("' +
    scope +
    '",' +
    (env.TPR_WEBMCP_SELECTION === "on") +
    ')).catch(()=>console.warn(tag,"Module failed to load or start"));c.waitForToolsUntil?.(p)}catch{console.warn(tag,"Bootstrap failed")}})()</script>';
  const html = new HTMLRewriter()
    .on("head", {
      element(el) {
        el.append(loader, { html: true });
      },
    })
    .transform(response);
  // Chrome validates the signed token against the document origin. Never
  // emit it on preview hosts or on responses outside the enabled scope.
  const trial = env.TPR_WEBMCP_ORIGIN_TRIAL?.trim();
  if (
    origin === "https://tipitakapalireader.org" &&
    trial &&
    /^[A-Za-z0-9+/]{32,4096}={0,2}$/.test(trial)
  ) {
    html.headers.append("Origin-Trial", trial);
  }
  if (!/(?:^|,)\s*tools\s*=/.test(html.headers.get("Permissions-Policy") || ""))
    html.headers.append("Permissions-Policy", "tools=(self)");
  html.headers.delete("etag");
  html.headers.delete("last-modified");
  html.headers.set("Cache-Control", "no-store");
  return html;
}
module.exports = { intercept, inject };
