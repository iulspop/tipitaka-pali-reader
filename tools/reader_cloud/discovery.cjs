const { escape: e } = require("./reading_page.cjs");
const parse = require("./reading_address.cjs");
const { origin, check, number, searchEngine } = require("./public_search.cjs");
const rights =
  "Local evaluation only. Redistribution rights and translator credits pending review.";
function response(body, type = "text/html", status = 200) {
  return { body, type, status };
}
const json = (value) => response(JSON.stringify(value), "application/json");
const md = (value) => response(value, "text/markdown");
function page(title, content) {
  return response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)} · Tipiṭaka Pāḷi Reader</title><style>body{color-scheme:light dark;background:Canvas;color:CanvasText;max-width:52rem;margin:auto;padding:2rem;font:1.15rem/1.6 Georgia,serif}a{color:#9b481c}form{display:flex;flex-wrap:wrap;gap:.65rem}details{width:100%}summary,button{cursor:pointer}details div{display:grid;grid-template-columns:repeat(auto-fit,minmax(13rem,1fr));gap:.8rem;margin:1rem 0}label{display:grid;font:1rem system-ui;text-transform:capitalize;gap:.35rem}input,select,button{min-width:0;color:inherit;background:transparent;border:1px solid #987d60;border-radius:.6rem;font:inherit;padding:.55rem .8rem}form>input{flex:1}button{background:#ffca85;color:#301d0e} @media(prefers-color-scheme:dark){body{background:#181512;color:#fff3df}a{color:#ffca85}}</style></head><body><nav><a href="/library">Library</a> · <a href="/search">Search</a></nav><main><h1>${e(title)}</h1>${content}</main></body></html>`,
  );
}
function discovery(registry, docs, service) {
  const attribution = service
    ? "ePitaka via TPR or the TPR chanting collection. Translation coverage and accuracy vary."
    : rights;
  const records = registry.map((r) => ({
    ...r,
    collection: r.key.match(/^[a-z]+/)[0],
  }));
  const { search, revision, choices } = service || searchEngine(records, docs);
  const catalog = records.map((r) => ({
    key: r.key,
    collection: r.collection,
    title: r.title || docs[r.key]?.title,
    url: origin + "/read/" + r.key,
    languages: r.languages || Object.keys(docs[r.key]?.texts || {}),
    source: r.source,
    credit:
      r.source === "tpr-chanting"
        ? "TPR chanting collection"
        : "ePitaka via TPR",
    rights: attribution,
  }));
  const paths = {
    "/api/v1/search": [
      "q",
      ...Object.keys(choices),
      "limit",
      "revision",
      "cursor",
    ],
    "/api/v1/resolve": ["ref"],
    "/api/v1/catalog": [],
  };
  function serve(url) {
    const path = url.pathname;
    if (
      !/^\/(?:library|search|resolve|text|api\/v1|robots\.txt|sitemap\.xml|llms\.txt|openapi\.json|\.well-known\/api-catalog)(?:[./]|$)/.test(
        path,
      )
    )
      return;
    check(url.href.length <= 4096);
    const params = Object.fromEntries(url.searchParams);
    check(Object.keys(params).length === url.searchParams.size);
    if (path === "/robots.txt")
      return response(
        "User-agent: *\nAllow: /\nSitemap: " + origin + "/sitemap.xml\n",
        "text/plain",
      );
    if (path === "/sitemap.xml") {
      const urls = [
        "/library",
        ...choices.collection.map((c) => "/library/" + c),
        ...catalog.flatMap((w) =>
          ["", ...w.languages.map((l) => "/" + l)].map(
            (l) => "/read/" + w.key + l,
          ),
        ),
      ];
      return response(
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
          urls.map((u) => "<url><loc>" + origin + u + "</loc></url>").join("") +
          "</urlset>",
        "application/xml",
      );
    }
    if (path === "/llms.txt")
      return response(
        `# Tipiṭaka Pāḷi Reader
${service ? "Public catalog." : "Private four-work pilot."} ${attribution}
- [Catalog](${origin}/api/v1/catalog)
- [API](${origin}/openapi.json)
- [Search](${origin}/search.json?q=feelings&lang=en&work=mn10)
- [Context](${origin}/text/mn10/en.json?from=p313-1&before=1&after=1)
- [Dhp 183, both rows](${origin}/text/dhp179-196/pi.md?from=p598-1&to=p599-1)
${service?.research ? `- [Resolve](${origin}/api/v1/resolve?ref=dhp183)
- [Evidence](${origin}/api/v1/research?ref=dhp183&include=gloss,story,repetition&lang=en)
- [Search across Dhammapada verse lines](${origin}/api/v1/locate?lang=en&q=undertaking%20the%20good%20purifying)
- [Find an inflected form](${origin}/api/v1/locate?lemma=b%C4%81la%201)

Use research.md for Markdown. Pass either ref or a URL-encoded TPR reader link as url. Cite the explanation (gloss), distinguish it from the story and repeated verse. Missing means no reviewed relationship is available. POST JSON with ref, quote, lang and revision to /api/v1/verify. Only exact matches are verbatim. HTTP 400 means invalid input, 404 unresolved, 409 conflict, 429 limited, 503 unavailable.` : ""}

For a shared clip /c/{id}, append .md for the transcript or .json for the source, passage IDs, languages, text and revisions. The original link also accepts text/markdown or application/json. No playback or JavaScript is required.

Use /text/{key}/{language}.md or .json. Cite the passage URL and revision. Search start and end are zero-based NFC Unicode code points, end exclusive. Follow next until null. Restart on HTTP 409.\n`,
        "text/plain",
      );
    if (path === "/.well-known/api-catalog")
      return response(
        JSON.stringify({
          linkset: [
            {
              anchor: origin + "/api/v1/",
              "service-desc": [
                { href: origin + "/openapi.json", type: "application/json" },
              ],
              "service-doc": [
                { href: origin + "/llms.txt", type: "text/plain" },
              ],
            },
          ],
        }),
        "application/linkset+json",
      );
    if (path === "/openapi.json")
      return json({
        openapi: "3.1.0",
        info: { title: "Tipiṭaka Pāḷi Reader", version: "1.0.0" },
        servers: [{ url: origin }],
        paths: {...Object.fromEntries(
          Object.entries(paths).map(([path, keys]) => [
            path,
            {
              get: {
                operationId: path.split("/").pop(),
                parameters: keys.map((name) => ({
                  name,
                  in: "query",
                  required: ["q", "ref"].includes(name),
                  schema: { type: "string", enum: choices[name] },
                })),
                responses: {
                  200: { description: "Matching reader data" },
                  400: { description: "Invalid parameters" },
                  404: { description: "Unknown work" },
                  409: { description: "Ambiguous reference or expired cursor" },
                },
              },
            },
          ]),
        ), ...require("./research_spec.cjs")(service)},
      });
    if (
      path === "/api/v1/catalog" ||
      /^\/library(?:\/\w+)?(?:\.json)?$/.test(path)
    ) {
      const group = path.startsWith("/library/")
        ? path.slice(9).replace(/\.json$/, "")
        : "";
      if (service && path === "/library")
        return page(
          "Library",
          choices.collection
            .map((c) => `<p><a href="/library/${c}">${c.toUpperCase()}</a></p>`)
            .join(""),
        );
      const works = catalog.filter((w) => !group || w.collection === group);
      check(works.length, 404);
      check(
        works.every((w) => w.title),
        503,
      );
      if (path.startsWith("/api") || path.endsWith(".json"))
        return json({ revision, works });
      const current = number(
        params.page || "1",
        1,
        Math.ceil(works.length / 100),
      );
      const previous =
        current > 1
          ? `<a rel="prev" href="?page=${current - 1}">Previous</a> · `
          : "";
      const next =
        current * 100 < works.length
          ? `<a rel="next" href="?page=${current + 1}">Next</a>`
          : "";
      return page(
        group.toUpperCase() || "Library",
        choices.collection
          .map((c) => `<a href="/library/${c}">${c.toUpperCase()}</a>`)
          .join(" · ") +
          works
            .slice((current - 1) * 100, current * 100)
            .map(
              (w) =>
                `<p><a href="/read/${w.key}">${e(w.title)}</a> · ${w.languages.map((l) => `<a href="/read/${w.key}/${l}">${l}</a>`).join(" · ")}</p>`,
            )
            .join("") +
          previous +
          next,
      );
    }
    if (["/resolve", "/api/v1/resolve"].includes(path)) {
      check(params.ref && Object.keys(params).length === 1);
      const key = params.ref.toLowerCase().replace(/\s+/g, "");
      const found = records.filter((r) => [r.key, ...r.aliases].includes(key));
      check(found.length, 404);
      check(found.length === 1, 409);
      return json({ revision, work: catalog[records.indexOf(found[0])] });
    }
    if (path.startsWith("/text/")) {
      check(/\.(md|json)$/.test(path), 404);
      const route = parse(
        new URL(
          origin +
            path.replace(/^\/text\//, "/read/").replace(/\.(md|json)$/, ""),
        ),
        records,
      );
      check(route, 404);
      const { work, lang, edition } = route,
        doc = docs[work.key];
      check(doc, 503);
      check(
        (!edition || (edition === "vri" && work.source === "epitaka-vri")) &&
          (!lang || Object.hasOwn(doc.texts, lang)),
        404,
      );
      check(
        Object.keys(params).every((k) =>
          ["from", "to", "before", "after", "revision", "script"].includes(k),
        ),
      );
      const script = params.script || "latn";
      check(
        script === "latn" ||
          (lang === "pi" && Object.hasOwn(doc.scripts, script)),
      );
      check(!params.revision || params.revision === revision, 409);
      const langs = lang ? [lang] : Object.keys(doc.texts);
      const info = catalog.find((w) => w.key === work.key);
      const base =
        info.url +
        (lang ? "/" + lang : "") +
        (edition ? "/" + edition : "") +
        (script === "latn" ? "" : "?script=" + script);
      const start = params.from ? doc.ids.indexOf(params.from) : 0;
      const end = params.to
        ? doc.ids.indexOf(params.to)
        : params.from
          ? start
          : doc.ids.length - 1;
      check(
        start >= 0 &&
          end >= start &&
          (!params.to || params.from) &&
          (!(params.before || params.after) || params.from),
      );
      const left = Math.max(0, start - number(params.before ?? "0", 0, 20)),
        right = end + number(params.after ?? "0", 0, 20);
      const passages = doc.ids.slice(left, right + 1).map((id, i) => ({
        id,
        url: base + "#" + id,
        text: Object.fromEntries(
          langs.map((l) => [
            l,
            (script === "latn" ? doc.texts[l] : doc.scripts[script])[
              left + i
            ].normalize("NFC"),
          ]),
        ),
      }));
      const revisions = Object.fromEntries(
        langs.map((l) => [l, doc.revisions[l]]),
      );
      const reader = new URL(base);
      if (params.from) {
        reader.searchParams.set("from",params.from);
        if (params.to) reader.searchParams.set("to",params.to);
        reader.hash=params.from;
      }
      const missing = passages.flatMap(p => langs.filter(l=>!p.text[l]).map(lang=>({id:p.id,lang})));
      if (path.endsWith(".json"))
        return json({
          ...info,
          reader: reader.href,
          missing,
          url: base,
          languages: langs,
          script,
          revision,
          revisions,
          passages,
        });
      return md(
        [
          "# " + info.title,
          "[Read in context](" + reader.href + ")",
          info.credit,
          attribution,
          "Release " + revision,
          ...langs.map((l) => l + " " + revisions[l]),
          ...passages.map(
            (p) =>
              "[" +
              p.id +
              "](" +
              p.url +
              ")\n\n" +
              Object.entries(p.text)
                .map(([l, t]) => l + " · " + (t || "[Translation unavailable]"))
                .join("\n\n"),
          ),
        ].join("\n\n"),
      );
    }
    if (
      ["/search", "/search.md", "/search.json", "/api/v1/search"].includes(path)
    ) {
      const form = () =>
        `<form action="/search"><input aria-label="Search" required maxlength="200" name="q" value="${e(params.q || "")}"><button>Search</button><details${params.advanced ? " open" : ""}><summary>Advanced search</summary><div>${Object.entries(
          choices,
        )
          .filter(([k]) => k !== "advanced" && (!service || k !== "work"))
          .map(
            ([k, values]) =>
              `<label>${k} <select name="${k}">${(["work", "volume", "category", "collection", "edition"].includes(k) ? ["", ...values] : values).map((v) => `<option value="${v}"${params[k] === v ? " selected" : ""}>${v || "All works"}</option>`).join("")}</select></label>`,
          )
          .join(
            "",
          )}${service ? `<label>Work <input name="work" placeholder="mn10" value="${e(params.work || "")}"></label>` : ""}</div></details></form>`;
      if (path === "/search" && !params.q) return page("Search", form());
      for (const key of ["work", "volume", "category", "collection", "edition"])
        if (params[key] === "") delete params[key];
      const result = search(params);
      const next = new URL(path, origin);
      next.search = new URLSearchParams({ ...params, cursor: result.cursor });
      result.next = result.cursor ? next.href : null;
      if (path.endsWith("json") || path.startsWith("/api")) return json(result);
      const summary =
        result.total +
        (result.partial ? " matches in this batch" : " matches") +
        (result.truncated ? " (truncated)" : "");
      if (path.endsWith(".md"))
        return md(
          [
            summary,
            ...(result.references || []).map(r => "["+r.ref+" · "+r.title+"]("+r.url+")"),
            ...result.hits.map(
              (h) => `[${h.work} ${h.id}](${h.url}) ${h.text}`,
            ),
            result.next ? "[Next](" + result.next + ")" : "",
          ].join("\n\n"),
        );
      return page(
        "Search",
        form() +
          "<p>" +
          summary +
          "</p>" +
          result.hits
            .map((h) => {
              const a = [...h.text];
              return `<p><a href="${e(h.url.slice(origin.length))}">${h.work} ${h.id}</a> ${e(a.slice(0, h.start).join(""))}<mark>${e(a.slice(h.start, h.end).join(""))}</mark>${e(a.slice(h.end).join(""))}</p>`;
            })
            .join("") +
          (result.next
            ? `<a rel="next" href="${e(result.next.slice(origin.length))}">Next</a>`
            : ""),
      );
    }
    check(false, 404);
  }
  return (url) => {
    try {
      return serve(url);
    } catch (err) {
      if (!err.status) throw err;
      return response(
        JSON.stringify({
          status: err.status,
          title: {
            400: "Invalid parameters",
            404: "Unknown resource",
            409: "Ambiguous reference or stale query",
            503: "Release unavailable",
          }[err.status],
        }),
        "application/problem+json",
        err.status,
      );
    }
  };
}
module.exports = { discovery };
