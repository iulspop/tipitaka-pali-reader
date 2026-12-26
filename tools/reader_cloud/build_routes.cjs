// Package only derived public metadata. The text stays in Flutter's immutable packs.
const rootDir = require("node:path").resolve(__dirname, "../..");
const fs = require("node:fs");
const { gunzipSync } = require("node:zlib");
const { execFileSync } = require("node:child_process");
const { declarations } = require("./associations.cjs");
const { digest, catalog } = require("./route_store.cjs");
const esbuild = require("../narration-admin/node_modules/esbuild");
async function stage(root) {
  const read = (file) => fs.readFileSync(root + "/" + file, "utf8");
  const data = JSON.parse(fs.readFileSync("build/routing-data.json"));
  const manifest = read("content/manifest.json");
  if (digest(manifest) !== data.revision)
    throw Error("Regenerate routing_data.py");
  const c = catalog(data, JSON.parse(manifest));
  const target = root + "/routing/";
  fs.mkdirSync(target, { recursive: true });
  const write = (name, obj) =>
    fs.writeFileSync(
      target + name,
      typeof obj === "string" ? obj : JSON.stringify(obj),
    );

  const apps = declarations(
    c.records,
    process.env.ANDROID_RELEASE_SHA256,
    true,
  );
  write("apps.json", { apple: apps.apple, assets: apps.assets });
  const guides = JSON.parse(
    gunzipSync(fs.readFileSync("assets/chanting.json.gz")),
  );
  const original = new Map();
  const [hash] = c.manifest.pages;
  const pagePack = fs.readFileSync(root + "/content/" + hash);
  if (digest(pagePack) !== hash) throw Error("Wrong original page map");
  let previous;
  for (const [book, page, id, p, l] of JSON.parse(gunzipSync(pagePack))) {
    if (!original.has(id)) {
      // The previous printed page may include the first rows of this volume.
      const overlap = previous?.book === book && previous.page === page - 1;
      original.set(id, [[0, 1, book, overlap ? page - 1 : page]]);
    }
    previous = { book, page };
    original.get(id).push([p, l, book, page]);
  }
  for (const [id, [pages, lines]] of Object.entries(guides)) {
    write(id + ".json", lines);
    original.set(
      id,
      pages.map((p, i) => [p, 1, id, i + 1]),
    );
  }
  for (const id of c.byBook.keys()) {
    const rows = original.get(id);
    if (!rows?.length) throw Error("Missing original page map for " + id);
    rows.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    write("pages-" + Buffer.from(id).toString("hex") + ".json", rows);
  }
  data.searchBlocks = await require("./search_blocks.cjs").searchBlocks(
    c,
    root,
  );
  // Reuse the reader's book hierarchy and companion references at first paint.
  // Keep this small so opening a link needs no extra catalog fetch.
  const [books] = JSON.parse(gunzipSync(fs.readFileSync(
    root + "/content/" + c.manifest.catalog[0],
  )));
  data.shelf = Object.fromEntries(books.map((book) => [
    book.book_id,
    {
      path: [book.nikaya, book.sub_nikaya].filter(Boolean),
      companions: [book.attha_ref, book.tika_ref].filter(id => c.byBook.has(id)),
    },
  ]));
  data.windows = await require("./volume_windows.cjs").buildWindows(
    c, async path => fs.readFileSync(root + path), process.env.TPR_VOLUME_WINDOW || "pilot");
  if (process.env.TPR_BUILD_UNITS === "on") {
    data.unitsHash = execFileSync("python3", ["-B","tools/reader_cloud/agent_corpus.py",root],{encoding:"utf8"}).trim();
  }
  write("catalog.json", data);
  const base = read("read/sn1.1.html");
  const name = base.match(/<article><h1>(.*?)<\/h1>/s)[1];
  const shell = base
    .replace(/<article>.*?<\/article>/s, "<article></article>")
    .replace(
      /<script type="application\/json" id="translation-data">.*?<\/script>/s,
      "",
    )
    .replace(/<nav>.*?<\/nav>/s, "<nav>__WORK_NAV__</nav>")
    .replace(/<footer>.*?<\/footer>/s, "<footer>__WORK_CREDIT__</footer>")
    .replace(
      /const previewRecord = .*?;\n/,
      "const previewRecord = __WORK_RECORD__;\n",
    )
    .replace('<meta name="robots" content="noindex,nofollow">', "")
    .replaceAll(name, "__WORK_TITLE__");
  for (const marker of [
    "__WORK_RECORD__",
    "__WORK_TITLE__",
    "__WORK_NAV__",
    "__WORK_CREDIT__",
    "<article></article>",
  ])
    if (!shell.includes(marker)) throw Error("Incomplete shell " + marker);
  write("shell.txt", shell);
  execFileSync("dart", [
    "compile",
    "js",
    "-O2",
    "--no-source-maps",
    "tools/reader_cloud/script_bridge.dart",
    "-o",
    "build/route-script.js",
  ]);
  console.log("Staged", c.records.length, "routes");
}
const routingConfig = {
  compatibility_flags: ["nodejs_compat"],
  assets: {
    binding: "ASSETS",
    run_worker_first: [
      "/",
      "/api/feedback",
      "/api/telemetry",
      "/q/*", "/c/*", "/share-media/*",
      "/read/*",
      "/dhp*",
      "/web/read/*",
      "/open", "/open/",
      "/text/*",
      "/library*",
      "/resolve",
      "/search*",
      "/sitemap*",
      "/robots.txt",
      "/llms.txt",
      "/api/v1/*",
      "/openapi.json",
      "/.well-known/*",
    ],
  },
};
function bundle(outfile) {
  const browser = esbuild.buildSync({
    entryPoints: [rootDir + "/tools/reader_cloud/webmcp_page.mjs"],
    bundle: true, minify: true, write: false, format: "esm", platform: "browser",
  }).outputFiles[0].text;
  esbuild.buildSync({
    define: {
      __WEBMCP_SOURCE__: JSON.stringify(browser),
      __WEBMCP_PATH__: JSON.stringify("/api/v1/webmcp-" + digest(browser).slice(0,16) + ".mjs"),
    },
    stdin: {
      contents: `
    import {serve as share,drain} from "./tools/sharing/worker.mjs";
    import feedback from "./tools/feedback/worker.mjs";
    import routes from "./tools/reader_cloud/routes.cjs";
    import webmcp from "./tools/reader_cloud/webmcp_worker.cjs";
    import {observe} from "./tools/observability/contracts/agent-delivery.mjs";
    export default {async scheduled(event,env){if(env.SHARES && env.SHARE_WRITES==="on")await drain(env)},async fetch(request,env,ctx){
      const start=Date.now();
      const tools=webmcp.intercept(request,env);
      if(tools)return tools;
      const publication=await share(request,env,ctx);
      if(publication)observe(request,publication,start,env,ctx);
      if(publication)return request.method==="HEAD"?new Response(null,publication):publication;
      const result=await routes.serve(request,env.ASSETS,env.SHARES,env.TPR_VOLUME_WINDOW,env);
      if(result && !request.headers.has("X-TPR-WebMCP"))observe(request,result,start,env,ctx);
      if(result)return request.method==="HEAD"?new Response(null,result):webmcp.inject(request,result,env);
      const path=new URL(request.url).pathname;
      if(path==="/api/telemetry"||path==="/api/feedback")return feedback.fetch(request,env,ctx);
      if(path==="/" && env.TPR_EARLY_HOME_PERCENT != null){
        const asset=await env.ASSETS.fetch(request);
        const response=new Response(asset.body,asset);
        const percent=Number(env.TPR_EARLY_HOME_PERCENT);
        response.headers.append("Server-Timing","home;desc="+(Number.isInteger(percent)&&percent>=0&&percent<=100?percent:0));
        observe(request,response,start,env,ctx);
        return webmcp.inject(request,response,env);
      }
      return webmcp.inject(request,await routes.staticResponse(request,env.ASSETS),env);
    }};
  `,
      resolveDir: rootDir,
    },
    bundle: true,
    format: "esm",
    platform: "neutral",
    mainFields: ["module", "main"],
    external: ["node:*"],
    banner: {
      js:
        `import {createRequire} from "node:module";const require=createRequire("/worker.mjs");` +
        fs.readFileSync(rootDir + "/build/route-script.js", "utf8") +
        ";",
    },
    outfile,
  });
}
module.exports = { stage, bundle, routingConfig };
if (require.main === module) {
  stage(process.argv[2] || "build/observability-release").then(() =>
    bundle("build/reader-routes.mjs"),
  );
}
