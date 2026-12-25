// Include the HTML from the independently verified pilot export.
// Static pages share the same markup for readers and crawlers.
const fs = require("node:fs");
const { gzipSync } = require("node:zlib");

function pages(mode, root, data = "build") {
  if (!["flutter", "request", "paint", "auto"].includes(mode))
    throw Error("Unknown preview mode");

  // Local preview tests can regenerate articles from a finished release.
  // Recover the same dependencies used before build_home stages its loader.
  let index = fs.readFileSync(root + "/index.html", "utf8");
  const loader = index.match(/<template id="reader-loader">(.*?)<\/template>/s);
  if (loader && mode !== "flutter") {
    const split = loader[1].indexOf('<link rel="stylesheet" href="conversation.');
    if (split < 0) throw Error("Review packaged Home dependencies");
    index = index.slice(0,index.indexOf("<body>"))
      .replace(/<meta name="viewport"[^>]+><script>.*?<\/script>/s, "")
      .replace("</head>", loader[1].slice(0,split) + "</head>") +
      "<body>" + loader[1].slice(split);
  }
  const bootstrap = fs.readFileSync(root + "/flutter_bootstrap.js", "utf8");
  const entry = bootstrap.lastIndexOf("_flutter.loader.load({");
  if (entry < 0) throw Error("Review Flutter loader");
  const inputs = JSON.parse(
    fs.readFileSync(data + "/crawler-pilot-inputs.json", "utf8"),
  );
  for (const [path, expected] of Object.entries(inputs)) {
    const actual = require("node:crypto")
      .createHash("sha256")
      .update(fs.readFileSync(root + "/" + path))
      .digest("hex");
    if (expected !== actual)
      throw Error("Rebuild preview and export together: " + path);
  }
  const documents = JSON.parse(
    fs.readFileSync(data + "/crawler-pilot.json", "utf8"),
  );
  const registry = JSON.parse(
    fs.readFileSync(data + "/reader-registry.json", "utf8"),
  );
  const html = new Map();
  for (const [url, source] of Object.entries(documents)) {
    if (mode === "flutter") {
      html.set(url, index);
      continue;
    }
    const record = registry.find(
      (w) => w.published && "/read/" + w.key === url,
    );
    if (!record) throw Error("Unregistered path " + url);
    const credit =
      record.source === "tpr-chanting"
        ? "Daily Chanting · TPR chanting collection"
        : "Pāḷi and English · ePitaka edition in TPR";
    const article = source.match(/<article>.*?<\/article>/s)[0];
    const navigation = source.match(/<nav>.*?<\/nav>/s)[0];
    const title = source.match(/<title>.*?<\/title>/s)[0];
    let styles = fs.readFileSync(__dirname + "/reading_preview.css", "utf8");
    const faces = [];
    if (mode === "auto") {
      styles = styles.replace(/@font-face\s*\{[^}]+\}/g, css => {
        const url = css.match(/url\("([^"]+\.ttf)"\)/)?.[1];
        if (!url || !/\/(GentiumPlus|TPRSerif|Inter)/.test(url)) return css;
        faces.push({css, url, family: css.match(/font-family: ([^;]+)/)[1],
          style: css.match(/font-style: ([^;]+)/)?.[1] || "normal",
          weight: css.match(/font-weight: ([^;]+)/)?.[1] || "normal"});
        return "";
      });
      if (faces.length !== 5) throw Error("Review preview font declarations");
    }
    const controller = fs.readFileSync(
      __dirname + "/reading_preview.js",
      "utf8",
    );
    const loader =
      bootstrap.slice(0, entry) +
      bootstrap
        .slice(entry)
        .replace(
          "_flutter.loader.load({",
          "return _flutter.loader.load({onEntrypointLoaded: startReader,",
        );
    const head = index
      .slice(0, index.indexOf("</head>"))
      .replace("<head>", "<head data-preview>")
      .replace(/<title>.*?<\/title>/, title);
    const support = index.slice(
      index.indexOf("<body>") + 6,
      index.indexOf('<script src="flutter_bootstrap.js'),
    );
    if (!support.includes("conversation.js"))
      throw Error("Build the current indexing pilot first");
    const auto = mode === "auto";
    const name = article.match(/<h1>(.*?)<\/h1>/s)[1];
    const chrome = auto
      ? `<div class="strip"><span>${name}</span></div>
<div class="tools"><button hidden data-tool="library" aria-label="Library"><svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="2" y="4" width="18" height="14" rx="2"/><path d="M9 4v14"/></svg></button><a href="/search" aria-label="Search the library"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 7 7"/></svg><span>${name}</span></a><button hidden data-tool="appearance" aria-label="Appearance">Aa</button></div>`
      : "<span>Tipiṭaka Pāḷi Reader</span>";
    html.set(
      url,
      `${head}
<meta name="reader-manifest" content="${inputs["content/manifest.json"]}">
<meta name="robots" content="noindex,nofollow">
<meta name="viewport" content="width=device-width,initial-scale=1">
${auto ? `<noscript><style>${faces.map(f => f.css).join("\n")}</style></noscript>
<script>(${require("./preview_fonts.js").toString()})(${JSON.stringify(faces)})</script>` : ""}
<style>${styles}</style>
</head><body>
<main id="preview"${auto ? ' class="automatic"' : ""}><header>${chrome}<button hidden id="open" type="button">Open reader here</button></header>
${auto ? '<aside class="shelf"><a href="/library">Library</a>' + navigation + "</aside>" : ""}
${article}<footer>${credit}${auto ? "" : navigation}</footer></main>
<template id="support">${support.replaceAll(" src=", " data-src=").replaceAll(" href=", " data-href=")}</template>
<script>
const mode = ${JSON.stringify(mode)};
${require("./reading_address.cjs").toString()}
${require("./share_selection.cjs").toString()}
${require("./original_app.cjs").toString()}
const previewRecord = ${JSON.stringify(record)};
${controller}
function loadFlutter() {
${loader}
}
</script></body></html>`,
    );
  }
  for (const work of registry.filter((w) => w.published)) {
    const page = html.get("/read/" + work.key);
    if (!page) throw Error("Missing work " + work.key);
    for (const alias of work.aliases) html.set("/read/" + alias, page);
  }
  return html;
}
function preview(mode = "auto", options = {}) {
  const root =
    options.root ||
    process.env.PREVIEW_ROOT ||
    (mode === "auto" ? "build/reader-preview" : "build/reader-pilot");
  const shells = pages(mode, root, options.data);
  const html = new Map([...shells].map(([url, body]) => [url, gzipSync(body)]));
  const route =
    mode === "flutter"
      ? undefined
      : require("./reader_publisher.cjs").publisher(shells, {
          ...options,
          root,
        });
  return require("./first_load.cjs").serve(root, {
    route,
    accurate: true,
    revalidate: true,
    html,
  });
}
module.exports = { preview };
if (require.main === module) {
  if (process.argv[2] === "--stage") {
    const root = process.argv[3];
    const html = pages("auto", root);
    const layers = JSON.parse(
      fs.readFileSync("build/reader-layers.json", "utf8"),
    );
    const records = JSON.parse(
      fs.readFileSync("build/reader-registry.json", "utf8"),
    );
    for (const [path, body] of html) {
      if (
        !/^\/read\/[a-z0-9][a-z0-9._~-]*(\/[a-z0-9][a-z0-9._~-]*)*$/.test(path)
      )
        throw Error("Invalid preview route");
      fs.mkdirSync(require("node:path").dirname(root + path), {
        recursive: true,
      });
      const record = records.find(
        (w) => w.key === path.slice(6) || w.aliases.includes(path.slice(6)),
      );
      const doc = layers[record.key];
      if (doc.fixture) throw Error("Cannot publish a translation fixture");
      const translations = Object.fromEntries(
        Object.entries(doc.texts).filter(
          ([lang]) => !["pi", "en"].includes(lang),
        ),
      );
      fs.mkdirSync(root + "/layers", { recursive: true });
      for (const [lang, lines] of Object.entries(translations)) {
        const payload = JSON.stringify(lines);
        const hash = require("node:crypto").createHash("sha256").update(payload).digest("hex");
        translations[lang] = "/layers/" + hash + ".json";
        fs.writeFileSync(root + translations[lang], payload);
      }
      const data = JSON.stringify({
        translations,
        ids: doc.ids,
        revisions: doc.revisions,
      }).replaceAll("<", "\\u003c");
      fs.writeFileSync(
        root + path + ".html",
        body.replace(
          "<script>\nconst mode =",
          () =>
            '<script type="application/json" id="translation-data">' +
            data +
            "</script>\n<script>\nconst mode =",
        ),
      );
    }
  } else
    preview(process.argv[2]).server.listen(
      Number(process.env.PORT || 8769),
      "127.0.0.1",
    );
}
