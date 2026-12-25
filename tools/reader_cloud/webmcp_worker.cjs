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
  const { pathname } = new URL(request.url);
  if (!inScope(scope, pathname)) return response;
  const loader =
    '<script>(()=>{try{const c=document.modelContext,f=document.featurePolicy;if(typeof c?.registerTool!=="function"||f?.features?.().includes("tools")&&!f.allowsFeature("tools")||!isSecureContext||top!==window||window.__tprWebMCP)return;const p=window.__tprWebMCP=import("' +
    path +
    '").then(m=>m.start("' +
    scope +
    '",' +
    (env.TPR_WEBMCP_SELECTION === "on") +
    ")).catch(()=>{});c.waitForToolsUntil?.(p)}catch{}})()</script>";
  const html = new HTMLRewriter()
    .on("head", {
      element(el) {
        el.append(loader, { html: true });
      },
    })
    .transform(response);
  if (!/(?:^|,)\s*tools\s*=/.test(html.headers.get("Permissions-Policy") || ""))
    html.headers.append("Permissions-Policy", "tools=(self)");
  html.headers.delete("etag");
  html.headers.delete("last-modified");
  html.headers.set("Cache-Control", "no-store");
  return html;
}
module.exports = { intercept, inject };
