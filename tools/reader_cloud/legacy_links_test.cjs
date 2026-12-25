const assert = require("node:assert/strict");
const records = require("../../build/reader-registry.json");
const { declarations } = require("./associations.cjs");
const files = declarations(records, Array(32).fill("AA").join(":"));
assert.equal(
  files.assets[0].target.package_name,
  "com.paauk.tipitakapalireader",
);
assert.equal(declarations(records).assets, null);
assert.ok(
  files.apple.applinks.details[0].components.every((c) =>
    c["/"].startsWith("/read/"),
  ),
);
assert.ok(!files.android.includes("mn100"));
process.env.PREVIEW_ROOT ??= "build/reader-preview";
process.env.KBPS = "120000";
process.env.LATENCY = "10";
const { preview } = require("./reading_preview.cjs");
async function run() {
  const host = preview("request");
  await new Promise((resolve) => host.server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + host.server.address().port;
  try {
    const raw = "Evaṃ me sutaṃ";
    const book =
      "/open?book_id=mula_ma_01&page_number=70&note=private&selected_text=";
    for (const [path, destination] of [
      ["/open/?sutta=sn1.1", "/read/sn1.1"],
      ["/?read=sn56.11&via=share", "/read/sn56.11?via=share"],
      ["/?read=sn56.11&via=other", "/read/sn56.11"],
      ["/?read=sn56.11&via=clip&via=share", null],
      ["/open?sutta=mn10&from=p313-1&via=clip", "/read/mn10?from=p313-1&via=clip#p313-1"],
      ["/open?sutta=MN10&from=p313-1", "/read/mn10?from=p313-1#p313-1"],
      [book + encodeURIComponent(raw), "/read/mn10#p281-1"],
      [
        book + encodeURIComponent(Buffer.from(raw).toString("base64")),
        "/read/mn10#p281-1",
      ],
      [book + "unmatched", null],
      ["/open?sutta=mn100", null],
      ["/open?sutta=mn10&sutta=mn9", null],
    ]) {
      const r = await fetch(base + path, { redirect: "manual" });
      assert.equal(r.status, destination ? 302 : 404, path);
      assert.equal(r.headers.get("location"), destination);
      assert.equal(r.headers.get("referrer-policy"), "no-referrer");
      assert.ok(!(await r.text()).includes("private"));
    }
    const r = await fetch(base + "/web/read/mn10/en");
    assert.match(await r.text(), /id="p313-1"/);
    console.log(
      "Legacy redirects, browser escape and platform declarations verified locally",
    );
  } finally {
    host.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
