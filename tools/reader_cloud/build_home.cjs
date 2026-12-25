// Stage after the reading previews so article visits never inherit Home.
const fs = require("node:fs");
const { digest, catalog } = require("./route_store.cjs");
const { transformSync } = require("../narration-admin/node_modules/esbuild");
const root = process.argv[2];
const data = JSON.parse(fs.readFileSync("build/routing-data.json"));
const manifest = fs.readFileSync(root + "/content/manifest.json");
if (digest(manifest) !== data.revision)
  throw Error("Regenerate routing_data.py");
const seen = new Set();
const titles = catalog(data, JSON.parse(manifest)).records.map(
  ({ key, ref, label }) => {
    if (
      !/^[a-z0-9_.~-]+(?:\/[a-z0-9_.~-]+)?$/.test(key) ||
      key.split("/").some((s) => s === "." || s === "..") ||
      seen.has(key) ||
      !label
    )
      throw Error("Invalid title " + key);
    seen.add(key);
    return [key, ref, label];
  },
);
const bytes = Buffer.from(JSON.stringify([1, data.revision, titles]));
const hash = digest(bytes);
const settings = { hash, size: bytes.length, revision: data.revision };
if (process.env.TPR_BUILD_UNITS==="on")
  settings.dhp = JSON.parse(fs.readFileSync("lib/reader/dhp_anchors.g.dart","utf8").split("<int>")[1].split(";")[0]);
fs.writeFileSync(root + "/content/" + hash + ".json", bytes);
const read = (file) => fs.readFileSync(__dirname + "/" + file, "utf8");
function inline(file, loader) {
  const code = transformSync(read(file), {
    loader,
    minify: true,
    target: "es2020",
    charset: "utf8",
  }).code;
  if (/<\/script/i.test(code)) throw Error("Unsafe inline script");
  return code;
}
const index = root + "/index.html";
let shell = fs.readFileSync(index, "utf8");
const bootstrap = shell.match(
  /<script src="flutter_bootstrap.js\?v=[a-f0-9]+" async><\/script>/,
);
if (!bootstrap) throw Error("Review reader bootstrap");
const support = shell.match(
  /<link rel="stylesheet" href="(?:\/sharing|conversation)\.css[^"]*">|<script (?:defer )?src="(?:\/sharing|conversation|reading_clip)\.js[^"]*"><\/script>/g,
);
if (support?.length !== 5) throw Error("Review reader support scripts");
for (const tag of support) shell = shell.replace(tag, "");
shell = shell
  .replace(
    '<meta charset="UTF-8">',
    '$&<meta name="viewport" content="width=device-width, initial-scale=1"><script>' +
      inline("home_gate.js", "js").replace("__TITLE_HASH__", hash) +
      "</script>",
  )
  .replace(
    bootstrap[0],
    () =>
      '<template id="reader-loader">' +
      support.join("") +
      bootstrap[0] +
      "</template>" +
      '<template id="home-layout"><style>' +
      inline("home.css", "css") +
      "</style>" +
      read("home.html") +
      "</template>" +
      '<noscript><a href="/library">Library</a> · <a href="/search">Search</a></noscript>' +
      "<script>" +
      inline("home.js", "js").replace(
        "__TITLE_INDEX__",
        JSON.stringify(settings),
      ) +
      "</script>",
  );
fs.writeFileSync(index, shell);
console.log("Home", titles.length, "titles", hash);
