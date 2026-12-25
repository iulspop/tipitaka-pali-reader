// Private, local releases. Only site/ is served. Archive data never lives under it.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { gzipSync, gunzipSync } = require("node:zlib");
const assert = require("node:assert/strict");
const directory = path.resolve(process.env.READER_RELEASES || "build/reader-releases");
const digest = (b) => createHash("sha256").update(b).digest("hex");
const load = (p) => JSON.parse(fs.readFileSync(p));
const write = (p, obj) => fs.writeFileSync(p, JSON.stringify(obj));
const runtime = [
  "reading_preview.cjs",
  "reading_preview.css",
  "reading_preview.js",
  "reading_page.cjs",
  "reading_address.cjs",
  "original_app.cjs",
  "passage_selector.cjs",
  "share_archive.cjs",
  "share_selection.cjs",
  "reader_publisher.cjs",
  "first_load.cjs",
  "legacy_links.cjs",
  "public_search.cjs",
  "discovery.cjs",
];
function inventory(root) {
  const files = {};
  for (const name of fs.readdirSync(root, { recursive: true }).sort()) {
    const file = root + "/" + name;
    if (name === "checksums.json" || fs.lstatSync(file).isDirectory()) continue;
    assert(fs.lstatSync(file).isFile(), name);
    const bytes = fs.readFileSync(file);
    files[name] = [digest(bytes), bytes.length];
  }
  return files;
}
function validate(root) {
  const data = root + "/data/",
    site = root + "/site/",
    content = site + "content/";
  const manifest = load(content + "manifest.json"),
    docs = load(data + "reader-layers.json");
  for (const [file, checksum] of Object.entries(
    load(data + "crawler-pilot-inputs.json"),
  ))
    assert.equal(digest(fs.readFileSync(site + file)), checksum, file);
  const registry = load(data + "reader-registry.json").filter(
    (w) => w.published,
  );
  assert.deepEqual(Object.keys(docs).sort(), registry.map((w) => w.key).sort());
  for (const id of new Set(JSON.stringify(manifest).match(/[a-f0-9]{64}/g)))
    assert.equal(digest(fs.readFileSync(content + id)), id);
  for (const w of registry) {
    const doc = docs[w.key];
    assert.equal(doc.ids.length, new Set(doc.ids).size);
    for (const [lang, lines] of Object.entries(doc.texts)) {
      assert.equal(lines.length, doc.ids.length);
      assert.equal(
        digest(JSON.stringify([...doc.ids, ...lines])),
        doc.revisions[lang],
        w.key + " " + lang,
      );
    }
  }
}
function build(corrected = false) {
  fs.mkdirSync(directory, { recursive: true });
  const temp = fs.mkdtempSync(directory + "/stage-");
  try {
    const site = temp + "/site/",
      data = temp + "/data/",
      content = site + "content/";
    fs.mkdirSync(data);
    fs.mkdirSync(temp + "/server");
    for (const file of runtime)
      fs.copyFileSync(__dirname + "/" + file, temp + "/server/" + file);
    for (const file of [
      "crawler-pilot",
      "reader-layers",
      "reader-registry",
      "crawler-pilot-inputs",
    ])
      fs.copyFileSync("build/" + file + ".json", data + file + ".json");
    fs.cpSync(process.env.PREVIEW_ROOT || "build/reader-preview", site, {
      recursive: true,
      mode: fs.constants.COPYFILE_FICLONE,
    });
    // Avoid serving a second, static copy from an older translation.
    fs.rmSync(site + "read", { recursive: true, force: true });
    const archive = {};
    validate(temp);
    if (corrected) {
      const docs = load(data + "reader-layers.json"),
        doc = docs.mn10;
      archive.mn10 = { [doc.revisions.en]: structuredClone(doc) };
      const manifest = load(content + "manifest.json");
      const block = manifest.volumes["M-i"][1].findLast(
        ([para, line]) => para < 281 || (para === 281 && line === 1),
      );
      const unpack = ([key]) =>
        JSON.parse(gunzipSync(fs.readFileSync(content + key)));
      const rows = unpack(block[2]),
        en = unpack(block[4].en);
      const index = rows.findIndex(
        ([para, line]) => para === 281 && line === 1,
      );
      const i = doc.ids.indexOf("p281-1");
      assert.equal(en[index], doc.texts.en[i]);
      const updated = "Test revision. " + en[index];
      doc.texts.en[i] = en[index] = updated;
      doc.revisions.en = digest(JSON.stringify([...doc.ids, ...doc.texts.en]));
      const packed = gzipSync(JSON.stringify(en));
      block[4].en = [digest(packed), packed.length];
      fs.writeFileSync(content + digest(packed), packed);
      write(content + "manifest.json", manifest);
      write(data + "reader-layers.json", docs);
      const inputs = load(data + "crawler-pilot-inputs.json");
      inputs["content/manifest.json"] = digest(
        fs.readFileSync(content + "manifest.json"),
      );
      write(data + "crawler-pilot-inputs.json", inputs);
      validate(temp);
    }
    write(data + "archive.json", archive);
    const files = inventory(temp),
      id = digest(JSON.stringify(files));
    write(temp + "/checksums.json", files);
    if (!fs.existsSync(directory + "/" + id))
      fs.renameSync(temp, directory + "/" + id);
    return id;
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
function verify(id) {
  assert.match(id, /^[a-f0-9]{64}$/);
  const root = directory + "/" + id;
  const expected = load(root + "/checksums.json");
  assert.equal(digest(JSON.stringify(expected)), id);
  assert.deepEqual(inventory(root), expected);
  validate(root);
  return root;
}
function switchTo(id) {
  verify(id);
  const tmp = directory + "/active-" + process.pid;
  fs.writeFileSync(tmp, id);
  fs.renameSync(tmp, directory + "/active");
}
function active() {
  const id = fs.readFileSync(directory + "/active", "utf8");
  const root = verify(id);
  const data = root + "/data";
  return require(root + "/server/reading_preview.cjs").preview("auto", {
    data,
    root: root + "/site",
    archive: load(data + "/archive.json"),
  });
}
module.exports = { build, verify, switchTo, active, directory };
if (require.main === module) {
  const [, , cmd, id] = process.argv;
  if (cmd === "build") console.log(build());
  else if (cmd === "switch") switchTo(id);
  else if (cmd === "serve") active().server.listen(Number(process.env.PORT || 8769), "127.0.0.1");
  else throw Error("Use build, switch <id> or serve");
}
