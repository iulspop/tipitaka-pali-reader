const { catalog, requestStore, digest } = require("./route_store.cjs");
const { discovery } = require("./discovery.cjs");
const { research, aliases } = require("./research.cjs");
const { renderPage, escape } = require("./reading_page.cjs");
const parse = require("./reading_address.cjs");
const { legacy } = require("./legacy_links.cjs");
const { origin, check } = require("./public_search.cjs");
const { searchPage, options, scripts } = require("./route_search.cjs");
const prefix =
  /^\/(?:web\/read|read|text|open|library|search|resolve|api\/v1|robots\.txt|sitemap(?:-\d+)?\.xml|llms\.txt|openapi\.json|\.well-known\/(?:api-catalog|apple-app-site-association|assetlinks\.json))(?:[./]|$)/;
function missing(request) {
  return response(request.method === "HEAD" ? null : require("./missing.cjs"), "text/html", 404);
}
// Unknown page URLs fall through to static assets. Cloudflare can return an
// empty 404 there, which Chrome replaces with its own network error screen.
async function staticResponse(request, assets) {
  const asset = await assets.fetch(request);
  if (asset.status !== 404 || !["GET", "HEAD"].includes(request.method))
    return asset;
  const { pathname } = new URL(request.url);
  const accept = request.headers.get("Accept") || "*/*";
  const dest = request.headers.get("Sec-Fetch-Dest");
  if (
    /^\/(?:api|assets|content|routing|layers|canvaskit|icons|share-media|\.well-known)(?:\/|$)/i.test(pathname) ||
    (/\.[^/]+$/.test(pathname) && !/\.html?$/i.test(pathname)) ||
    (dest && !["document", "iframe", "frame"].includes(dest)) ||
    !(accept === "*/*" || accept.includes("text/html"))
  ) return asset;
  await asset.body?.cancel();
  return missing(request);
}
function response(body, type = "text/html", status = 200, index = false) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": type + "; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": index ? "public, max-age=300" : "no-store",
      "X-Robots-Tag": index ? "index, follow" : "noindex, follow",
    },
  });
}
function sitemap(c, path, choices) {
  const n = Number(path.match(/-(\d+)/)?.[1] || 0);
  const count = Math.ceil(c.records.length / 1600);
  check(path === "/sitemap.xml" || (n >= 1 && n <= count), 404);
  const urls = n
    ? [
        ...(n === 1
          ? ["/library", ...choices.collection.map((id) => "/library/" + id)]
          : []),
        ...c.records
          .slice((n - 1) * 1600, n * 1600)
          .flatMap((r) =>
            ["", ...r.languages.map((l) => "/" + l)].map(
              (s) => "/read/" + r.key + s,
            ),
          ),
      ]
    : Array.from({ length: count }, (_, i) => "/sitemap-" + (i + 1) + ".xml");
  const root = n ? "urlset" : "sitemapindex",
    tag = n ? "url" : "sitemap";
  return response(
    "<" +
      root +
      ' xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      urls
        .map((u) => "<" + tag + "><loc>" + origin + u + "</loc></" + tag + ">")
        .join("") +
      "</" +
      root +
      ">",
    "application/xml",
    200,
    true,
  );
}
async function load(read) {
  const [data, manifest, shell] = await Promise.all(
    [
      "/routing/catalog.json",
      "/content/manifest.json",
      "/routing/shell.txt",
    ].map(read),
  );
  const index = JSON.parse(data);
  check(index.revision === digest(manifest), 503);
  const c = catalog(index, JSON.parse(manifest));
  c.unitsHash = index.unitsHash;
  return { c, choices: options(c), shell: shell.toString() };
}
function resolveRoute(url, c) {
  const parts = url.pathname.toLowerCase().split("/");
  const w = c.keys.get(parts[2]) || c.keys.get(parts.slice(2, 4).join("/"));
  check(w, 404);
  const route = parse(url, [w]);
  check(route, 404);
  return route;
}
// Use the same title packs as the Flutter library, retaining only resolved
// data across requests. A missing optional pack must not block reading.
const shelfTitles = new Map();
async function libraryTitles(c, store, lang) {
  let titles = shelfTitles.get(lang);
  if (!titles && c.manifest.titles[lang]) {
    try {
      titles = await store.unpack(c.manifest.titles[lang]);
      if (shelfTitles.size >= 2)
        shelfTitles.delete(shelfTitles.keys().next().value);
      shelfTitles.set(lang, titles);
    } catch {
      titles = {};
    }
  }
  return titles;
}
async function libraryPane(c, store, w, route) {
  const lang = route.options.primary || route.lang || "en";
  const titles = await libraryTitles(c, store, lang);
  const group =
    w.collection === "vol"
      ? c.byBook.get(w.book)
      : c.library.filter((r) => r.collection === w.collection);
  const current = group.indexOf(w);
  // Flutter's libraryStart can reveal up to eight preceding rows.
  const start = Math.max(0, current - 8);
  const rows = group.slice(start, current + 19).map((r) => {
    const selected = r === w;
    const title = titles?.[r.book + ":" + r.start + ":1"] || r.label || r.title;
    const name = title.replace(/^\s*\d+\.\s+/u, "") || title;
    const url = new URL("/read/" + r.key, origin);
    if (route.lang && r.languages.includes(route.lang))
      url.pathname += "/" + route.lang;
    for (const key of [
      "primary",
      "secondary",
      "script",
      "layout",
      "widths",
      "theme",
    ]) {
      const value = route.options[key];
      if (!value) continue;
      if (key === "primary" && !r.languages.includes(value)) continue;
      if (
        key === "secondary" &&
        (!url.searchParams.has("primary") || !r.languages.includes(value))
      )
        continue;
      if (
        key === "widths" &&
        route.options.secondary &&
        !url.searchParams.has("secondary")
      )
        continue;
      url.searchParams.set(key, value);
    }
    return (
      '<a class="work-row" href="' +
      escape(url.pathname + url.search) +
      '"' +
      (selected ? ' aria-current="page"' : "") +
      (r === group[current - 1] && r.ref && w.ref
        ? ' data-previous="' + escape(r.title) + '"' : "") +
      ' title="' +
      escape(title) +
      '">' +
      (r.ref ? "<small>" + escape(r.ref) + "</small>" : "") +
      "<span>" +
      escape(name) +
      "</span></a>"
    );
  });
  const shelf = c.shelf[w.book];
  const path = w.collection === "chanting" ? ["Chanting"] : shelf?.path || [];
  const companions = w.ref ? (shelf?.companions || []).map(
    id => c.byBook.get(id)[0].category,
  ) : [];
  const search =
    '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/></svg>';
  return (
    '<aside class="shelf reader-library" aria-label="Library"><div class="library-head"><a href="/library">Library</a><a href="/search" aria-label="Search library">' +
    search +
    '</a></div><nav aria-label="Nearby texts" data-path="' +
    escape(JSON.stringify(path)) + '" data-companions="' +
    escape(JSON.stringify(companions)) + '">' +
    rows.join("") +
    '</nav><a class="browse-group" href="/library/' +
    w.collection +
    '">Browse collection →</a></aside>'
  );
}
function pageShell(shell, w, pane) {
  const { key, aliases, source, book, start, end } = w;
  const record = JSON.stringify({
    key,
    title: w.title,
    aliases,
    source,
    book,
    start,
    end,
    published: true,
  });
  return shell
    .replaceAll("__WORK_TITLE__", () => escape(w.title))
    .replace("__WORK_RECORD__", () => record.replaceAll("<", "\\u003c"))
    .replace(
      "__WORK_CREDIT__",
      source === "tpr-chanting" ? "TPR chanting collection" : "ePitaka via TPR",
    )
    .replace(/<aside class="shelf">.*?<\/aside>/s, () => pane);
}
let ready;
async function serve(request, assets, shares, windowMode = "pilot", env = {}) {
  const url = new URL(request.url);
  if (
    !prefix.test(url.pathname) &&
    !(env.TPR_ALIASES==="on" && aliases.test(url.pathname)) &&
    !(
      url.pathname === "/" &&
      ["sutta", "book_id", "read"].some((k) => url.searchParams.has(k))
    )
  )
    return null;
  if (!["GET", "HEAD"].includes(request.method) && !(env.TPR_RESEARCH==="on" && url.pathname==="/api/v1/verify" && request.method==="POST"))
    return response("Method not allowed", "text/plain", 405);
  async function read(path) {
    const r = await assets.fetch(new Request(new URL(path, url.origin)));
    if (!r.ok) throw Error("Missing reader asset " + path);
    return Buffer.from(await r.arrayBuffer());
  }
  try {
    check(url.href.length <= 4096);
    const path = url.pathname;
    if (
      path === "/.well-known/apple-app-site-association" ||
      path === "/.well-known/assetlinks.json"
    ) {
      const config = JSON.parse(await read("/routing/apps.json"));
      const value = path.endsWith("json") ? config.assets : config.apple;
      check(value, 404);
      return response(JSON.stringify(value), "application/json");
    }
    if (!ready) ready = await load(read);
    const { c, shell, choices } = await ready;
    const store = requestStore(c, read);
    const service = { choices, revision: c.revision, research:env.TPR_RESEARCH==="on" };
    const operation=await research(request,url,{c,store,read,shares,env,response});
    if(operation)return operation;
    if (path === "/" || path === "/open" || path === "/open/") {
      const q = url.searchParams;
      let registry, pages;
      const legacyDocs = Object.create(null);
      if (q.has("book_id")) {
        pages = await store.unpack(c.manifest.pages);
        const i = pages.findIndex(
          (r) =>
            r[0] === q.get("book_id") &&
            r[1] === Number(q.get("page_number") || 1),
        );
        check(i >= 0, 404);
        const page = pages[i],
          next = pages[i + 1];
        registry = c.byBook.get(page[2]);
        check(registry, 404);
        const until =
          next?.[0] === page[0] && next[2] === page[2] ? next : null;
        // Original pagination can span multiple modern works. Read only
        // intersecting blocks and resolve the destination after disambiguation.
        const ids = [],
          lines = [];
        const indices = new Set(registry.flatMap((w) => w.indices));
        for (const index of indices) {
          const here = c.blocks[index].block,
            following = c.blocks[index + 1];
          if (following?.book === page[2] && following.block[0] < page[3])
            continue;
          if (until && here[0] > until[3]) break;
          for (const { p, l, values } of await store.chunk(index, ["pi"])) {
            if (p < page[3] || (p === page[3] && l < page[4])) continue;
            if (until && (p > until[3] || (p === until[3] && l >= until[4])))
              break;
            ids.push("p" + p + "-" + l);
            lines.push(values[0]);
          }
        }
        const startWork = registry.find(
          (w) => w.start <= page[3] && (!w.end || w.end > page[3]),
        );
        check(startWork, 404);
        legacyDocs[startWork.key] = { ids, texts: { pi: lines } };
      } else {
        const record = c.keys.get(
          (q.get("read") || q.get("sutta") || "")
            .toLowerCase()
            .replace(/\s+/g, ""),
        );
        check(record, 404);
        registry = [record];
        if (q.has("from") || q.has("to"))
          legacyDocs[record.key] = await store.document(record, ["pi"]);
      }
      url.pathname = "/open";
      const target = legacy(registry, legacyDocs, null, pages)(url);
      check(target, 404);
      return new Response(null, {
        status: 302,
        headers: {
          Location: target,
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
        },
      });
    }
    if (path.startsWith("/sitemap")) return sitemap(c, path, choices);
    const docs = Object.create(null);
    let registry = c.records;
    const text = path.startsWith("/text/");
    const bounded=env.TPR_ALTERNATES==="on";
    const exact=text && bounded && (url.searchParams.has("sel")||url.searchParams.has("mark"));
    if (text || path.startsWith("/read/") || path.startsWith("/web/read/")) {
      const u = new URL(url);
      if (text) {
        u.pathname = path
          .replace(/^\/text\//, "/read/")
          .replace(/\.(md|json)$/, "");
        check(/\.(md|json)$/.test(path),404);
        const allowed=exact?["from","to","sel","mark","src","primary","secondary","script"]:["from","to","script","revision","before","after"];
        check([...url.searchParams].every(([k,v])=>allowed.includes(k)&&v&&url.searchParams.getAll(k).length===1));
        if (!exact) for(const k of ["revision","before","after"])u.searchParams.delete(k);
      } else u.pathname = path.replace(/^\/web\//, "/");
      let route;
      try {route=resolveRoute(u,c)} catch(error) {
        if(text && u.search) resolveRoute(new URL(u.pathname,u.origin),c) && check(false,400);
        throw error;
      }
      const { work: w, lang, options: q } = route;
      route.bounded=bounded;
      const script =
        (text ? url.searchParams.get("script") : q.script)?.toLowerCase() ||
        "latn";
      check(scripts.includes(script), 404);
      const requested = lang
        ? [lang]
        : q.primary
          ? ["pi", q.primary, q.secondary].filter(Boolean)
          : ["pi", "en"].filter((l) => w.languages.includes(l));
      check(
        requested.every((l) => w.languages.includes(l)),
        404,
      );
      if (exact && q.sel) check(q.sel.split(",").every(item=>requested.includes(item.split(":")[1])));
      const excerpt = !text && await require("./volume_windows.cjs").readWindow(c, store, route, windowMode);
      const doc = excerpt || await store.document(w, requested, script);
      const packReads = store.packReads;
      if(exact){
        const archive=await require("./share_archive.cjs").publishedArchive(shares,doc,route);
        const data=require("./alternates.cjs").selected(doc,route,archive,c.revision);
        return path.endsWith(".json")?response(JSON.stringify(data),"application/json"):
          response(["# "+doc.title,"Release "+c.revision,"Selection · "+data.status,
            ...data.spans.map(s=>s.id+" · "+s.lang+" · "+s.start+"–"+s.end+" · "+s.revision+"\n\n"+s.text),
            "[Read in context]("+data.reader+")"].join("\n\n"),"text/markdown");
      }
      if (!text) {
        if (w.languages.length === 1 && !lang && !q.primary)
          route.options.layout = "single";
        const pages = JSON.parse(
          await read(
            "/routing/pages-" + Buffer.from(w.book).toString("hex") + ".json",
          ),
        );
        const first = Math.max(
          0,
          pages.findLastIndex(
            ([p, l]) => p < w.start || (p === w.start && l === 1),
          ),
        );
        doc.originalPages = pages
          .slice(first)
          .filter(([p]) => !w.end || p < w.end);
        const pane = await libraryPane(c, store, w, route);
        const archive = await require("./share_archive.cjs").publishedArchive(shares,doc,route);
        const page = renderPage(pageShell(shell, w, pane), doc, route, archive);
        check(page, 404);
        const index =
          path === "/read/" + w.key + (lang ? "/" + lang : "") && !url.search;
        const result = response(page, "text/html", 200, index);
        if(bounded){
          const langs=q.layout==="single"?requested.slice(0,1):requested;
          result.headers.set("Link",require("./alternates.cjs").alternates(route,langs)
            .map(a=>'<'+a.href+'>; rel="'+a.rel+'"; type="'+a.type+'"').join(", "));
        }
        if (route.from && w.indices.length > 6)
          result.headers.set("Server-Timing", `packs;desc="${excerpt ? "window" : "full"}", packcount;desc="${packReads}"`);
        return result;
      }
      registry = [w];
      docs[w.key] = doc;
    }
    if (path === "/search/advanced") {
      url.pathname = "/search";
      url.searchParams.set("advanced", "1");
    }
    const browse = require("./browse.cjs");
    if (/^\/library(?:\/\w+)?$/.test(path)) {
      const group = path.slice(9);
      const params = Object.fromEntries(url.searchParams);
      check(Object.keys(params).length === url.searchParams.size);
      const body = group
        ? browse.collection(group, c.library.filter(w => w.collection === group), params, await libraryTitles(c, store, "en"))
        : browse.library(choices.collection);
      return response(url.search ? body : body.replace('<meta name="robots" content="noindex">','<link rel="canonical" href="'+origin+path+'">'), "text/html", 200, !url.search);
    }
    if(url.pathname==="/search"){
      let result, issue, status=200;
      try {
        browse.normalizeForm(url);
        if(url.searchParams.get("q")){
          result = await searchPage(c, store, url, choices, read);
          if(result.cursor){
            const next = new URL("/search",origin);
            next.search = url.search;
            next.searchParams.set("cursor",result.cursor);
            result.next=next.href;
          }
        }
      } catch(err){
        if(![400,409].includes(err.status))throw err;
        status=err.status;
        const p=url.searchParams;
        issue=status===409?"These results have changed. Search again to start from the beginning.":
          ["work","volume","category","collection"].filter(k=>p.get(k)).length>1?"Choose a collection or a single text, then search again.":
          p.get("match")==="prefix"?"Use a single word for a prefix search.":
          p.get("work")&&!c.keys.has(p.get("work"))?"Check the text reference or clear the Single text field.":
          "Check your filters and enter up to twelve words.";
      }
      const titles = result ? await libraryTitles(c,store,"en") : {};
      return response(browse.searchView(Object.fromEntries(url.searchParams),choices,c,titles,result,issue),"text/html",status);
    }
    if (
      ["/search", "/search.json", "/search.md", "/api/v1/search"].includes(
        url.pathname,
      ) &&
      (url.searchParams.get("q") || url.pathname !== "/search")
    ) {
      const result = await searchPage(c, store, url, choices, read);
      service.search = () => result;
    }
    if (
      !text &&
      !path.startsWith("/library/") &&
      ![
        "/library.json",
        "/api/v1/catalog",
        "/resolve",
        "/api/v1/resolve",
      ].includes(path)
    )
      registry = [];
    if (path.startsWith("/library/"))
      registry = c.library.filter(
        (r) => r.collection === path.slice(9).replace(/\.json$/, ""),
      );
    const result = discovery(registry, docs, service)(url);
    check(result, 404);
    if (result.status === 404 && path.startsWith("/library/") && !path.endsWith(".json")) return missing(request);
    const index =
      result.status === 200 &&
      path.startsWith("/library") &&
      !path.endsWith(".json") &&
      !url.search;
    const body = index
      ? result.body.replace(
          '<meta name="robots" content="noindex">',
          '<link rel="canonical" href="' + origin + path + '">',
        )
      : result.body;
    return response(body, result.type, result.status, index);
  } catch (error) {
    const status = error.status || 503;
    if (status === 404 && /^\/(?:web\/read|read|library(?!.*\.json$)|open|dhp\d+)(?:\/|$)/i.test(url.pathname)
        && !request.headers.get("Accept")?.includes("application/json")) return missing(request);
    if (status === 503) console.error("Reader publication error", error.name);
    return response(
      JSON.stringify({
        status,
        code:error.code,
        error:
          {
            400: "Invalid parameters",
            404: "Text or route unavailable",
            409: "Stale cursor or revision",
            413: "Narrow the range or request fewer layers. Use the text alternate for an oversized row.",
            429: "Request limit reached",
          }[status] || "Release unavailable",
      }),
      "application/json",
      status,
    );
  }
}
module.exports = { serve, staticResponse };
