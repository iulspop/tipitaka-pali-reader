// Run from the repository root against a TPR_BUILD_UNITS=on package.
// These three edges exist only in process memory, never in the published asset.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { digest } = require("./route_store.cjs");
const suite = require("../../docs/agent-infrastructure/research/cases.json");
const root = process.env.PREVIEW_ROOT || "build/observability-release";
const read = (file) => fs.readFileSync(root + file);
const origin = "https://tipitakapalireader.org";
const { serve } = require("./routes.cjs");
const settings = {
  TPR_ALIASES: "on",
  TPR_RESEARCH: "on",
  TPR_ALTERNATES: "on",
  TPR_RELATIONS: "on",
};
const catalog = JSON.parse(read("/routing/catalog.json"));
const graph = JSON.parse(read("/routing/units-" + catalog.unitsHash + ".json"));
assert.equal(digest(read("/content/manifest.json")), suite.sourceManifest);
assert.equal(graph.revision, suite.sourceManifest);
const work = "vol/dhp-a-4468702d61~1";
graph.units.dhp183.relations = [
  ["gloss", "p2916-1", "p2916-4"],
  ["story", "p2901-1", "p2903-10"],
  ["repetition", "p2905-1", "p2906-1"],
].map(([role, start, end]) => ({
  work,
  role,
  start,
  end,
  id: "fixture-" + role,
  version: 1,
  state: "fixture",
}));
const fixture = Buffer.from(JSON.stringify(graph));
catalog.unitsHash = digest(fixture);
const assets = {
  fetch: async (req) => {
    const file = new URL(req.url).pathname;
    return new Response(
      file === "/routing/catalog.json"
        ? JSON.stringify(catalog)
        : file === "/routing/units-" + catalog.unitsHash + ".json"
          ? fixture
          : read(file),
    );
  },
};
async function call(path, status = 200, opts = {}, env = settings) {
  const r = await serve(
    new Request(new URL(path, origin), opts),
    assets,
    null,
    "pilot",
    env,
  );
  assert.equal(r?.status, status, path + " returned " + r?.status);
  return r;
}
const json = async (path, ...args) => (await call(path, ...args)).json();
const verify = (input, status) =>
  json("/api/v1/verify", status, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
async function main() {
  const review = JSON.parse(fs.readFileSync("build/agent-review.json"));
  assert.equal(review.release, suite.sourceManifest);
  assert.equal(Object.keys(graph.units).length, 423);
  const summary = [];
  for (const task of suite.cases.filter((t) => t.lane === "deterministic")) {
    const { id, input, expect } = task,
      start = performance.now();
    if (task.operation === "occurrences") {
      const rows = review.candidates[input.ref.replace("Dhp ", "dhp")].quotes;
      const anchors = rows.map((q) => "Dhp-a " + q.start.join(":"));
      if (expect.starts) {
        assert.deepEqual(anchors, expect.starts);
        assert.equal(rows.length, expect.distinctQuoteCount);
      } else {
        assert.equal(anchors[0], expect.anchor);
        assert.equal(rows[0].marked, false);
        const data = await json(
          "/api/v1/research?ref=" + encodeURIComponent(expect.anchor),
        );
        assert.ok(
          data.evidence[0].rows[0].text.pi.startsWith(
            expect.printedVerseNumber + ".",
          ),
        );
      }
    } else if (id === "invalid-ref") {
      assert.equal(
        (await json("/api/v1/resolve?ref=Dhp%2099999", 404)).code,
        "unresolved",
      );
    } else if (expect.canonicalId) {
      const data = await json(
        "/api/v1/resolve?ref=" + encodeURIComponent(input.ref),
      );
      assert.equal(data.work.key, expect.canonicalId);
    } else {
      const data = await json(
        "/api/v1/research?include=story,repetition,gloss&ref=" +
          encodeURIComponent(input.ref || input.anchor),
      );
      assert.equal(data.revision, suite.sourceManifest);
      const result = input.relation
        ? data.evidence.find((e) => e.role === input.relation)
        : data.evidence[0];
      if (task.operation === "read") assert.equal(result.role, "commentary");
      if (expect.path) {
        assert.equal(result.reader.split("#")[0], origin + expect.path);
        assert.deepEqual(
          result.rows.map((r) => r.anchor),
          expect.anchors,
        );
      }
      if (expect.text) assert.equal(result.rows[0].text.pi, expect.text);
      if (expect.role)
        assert.equal(
          data.evidence.find((e) =>
            e.rows.some((r) => r.anchor.startsWith(input.paragraph + ":")),
          )?.role,
          expect.role,
        );
      if ("included" in expect)
        assert.equal(
          result.rows.some((r) => r.anchor === input.anchor),
          expect.included,
        );
    }
    summary.push({
      id,
      ms: Math.round(performance.now() - start),
      result: "pass",
    });
  }
  assert.equal(summary.length, 12);
  const group = await json("/api/v1/resolve?ref=sn43");
  await call("/dhp183", 404, {}, { ...settings, TPR_PILOT: "dhp182" });
  await call("/dhp183", 302, {}, { ...settings, TPR_PILOT: "dhp179-196" });
  const held = await json(
    "/api/v1/research?include=gloss&ref=dhp183",
    200,
    {},
    { ...settings, TPR_PILOT: "dhp182" },
  );
  assert.deepEqual(held.missing, ["gloss"]);
  const locate = async (p) => json("/api/v1/locate?" + new URLSearchParams(p));
  assert.deepEqual(
    (
      await locate({ lang: "en", q: "undertaking the good purifying" })
    ).hits.map((h) => [h.first, h.last]),
    [["p598-1", "p599-1"]],
  );
  assert.deepEqual(
    (await locate({ q: "etaṃ buddhāna sāsanaṃ" })).hits.map((h) => h.id),
    ["dhp183", "dhp185"],
  );
  assert.equal((await locate({ q: "sabbapapassa akaranam" })).total, 0);
  assert.equal(
    (await locate({ q: "sabbapapassa akaranam", marks: "fold" })).hits[0].id,
    "dhp183",
  );
  const forms = await locate({ lemma: "bāla 1" });
  assert(forms.hits.some((h) => h.form === "bālo"));
  assert.equal(
    (await json("/api/v1/resolve?ref=SN43:21")).work.key,
    "sn43.14-43",
  );
  for (const key of [
    "mn10",
    "sn43.1",
    "vol/vin-i-56696e2d69~4",
    "chanting/daily",
  ]) {
    const output = await json("/api/v1/research?ref=" + key + "&lang=en");
    assert.equal(output.evidence[0].work, key);
    assert(output.evidence[0].rows.length > 0);
    await call(output.evidence[0].reader);
  }
  assert.equal(group.members.length, 15);
  assert(
    (await json("/api/v1/resolve?ref=sn4")).members.every((x) =>
      x.startsWith("sn4."),
    ),
  );
  assert.equal(
    (await call("/dhp183/commentary", 302)).headers.get("location"),
    origin + suite.cases[1].expect.path + "#p2916-1",
  );
  await call(
    "/dhp183/commentary",
    404,
    {},
    { ...settings, TPR_RELATIONS: "off" },
  );
  const base = "/read/dhp179-196",
    path = base + "?from=p598-1&to=p599-1";
  const page = await call(path + "&primary=en&secondary=zh&personal=private");
  const header = page.headers.get("link"),
    html = await page.text();
  assert.match(header, /describedby/);
  assert(!header.includes("private"));
  const urls = [...header.matchAll(/<([^>]+)>; rel="alternate"/g)].map(
    (m) => m[1],
  );
  assert.equal(urls.length, 6);
  for (const url of urls) assert(html.includes(url.replaceAll("&", "&amp;")));
  const text = await json(urls[3]),
    md = await (await call(urls[0])).text();
  assert.deepEqual(
    text.passages.map((p) => p.id),
    ["p598-1", "p599-1"],
  );
  assert(text.passages.every((p) => md.includes(p.text.pi)));
  assert(md.includes(text.reader));
  assert(!(await call(base)).headers.get("link").includes("from"));
  const parts = text.passages.map((p, i) =>
    [
      p.id,
      "pi",
      i ? "0-4" : "5-12",
      "line-" + digest(p.text.pi).slice(0, 40),
    ].join(":"),
  );
  const share =
    base + "?from=p598-1&sel=" + encodeURIComponent(parts.join(","));
  const alternate = (await call(share)).headers
    .get("link")
    .match(/<([^>]+\.json\?[^>]+)>/)[1];
  const selection = await json(alternate);
  assert.equal(selection.to, "p599-1");
  assert.equal(selection.spans[1].text, "Saci");
  assert.equal(
    (
      await json(
        alternate.replace(/line-\w{40}/, "line-" + "0".repeat(40)),
        409,
      )
    ).code,
    "stale_selection",
  );
  const research = await json(
    "/api/v1/research?url=" +
      encodeURIComponent("https://palireader.org" + share),
  );
  assert.deepEqual(research.selection, selection);
  await call("/api/v1/research?url=https://example.net/read/mn10", 400);
  await call("/api/v1/research?ref=mn10&revision=bad", 409);
  const first = (await json("/api/v1/research?ref=mn10")).evidence[0];
  assert.equal(first.rows.length, 32);
  const second = (await json(first.next)).evidence[0];
  assert.equal(second.rows[0].id, first.continueAt.split("#")[1]);
  assert(!first.rows.some((row) => row.id === second.rows[0].id));
  await call(first.next + "&lang=en", 409);
  await call(
    "/api/v1/research?url=" +
      encodeURIComponent(origin + "/read/mn10?from=p280-1&to=p414-1"),
    413,
  );
  await call("/text/dhp179-196/pi.md?from=p599-1&to=p598-1", 400);
  assert.equal(
    (await verify({ ref: "dhp183", quote: "Sabbapāpassa akaraṇaṃ" })).outcome,
    "exact",
  );
  assert.equal(
    (
      await verify({
        ref: "dhp183",
        quote: "sabbapapassa akaranam",
        marks: "fold",
      })
    ).outcome,
    "normalized_only",
  );
  assert.equal(
    (await verify({ ref: "dhp179-196", quote: "etaṃ buddhāna sāsanaṃ" }))
      .outcome,
    "multiple",
  );
  assert.equal(
    (
      await verify({
        ref: "dhp183",
        lang: "en",
        quote: "undertaking the good purifying",
      })
    ).outcome,
    "normalized_only",
  );
  for (const id of Object.keys(graph.units)) {
    const unit = await json("/api/v1/resolve?ref=" + id);
    const machine = await json(unit.json);
    assert.equal(machine.passages[0].id, unit.start);
    assert.equal(machine.passages.at(-1).id, unit.end);
    assert.equal(machine.revision, suite.sourceManifest);
    assert.equal(
      (await call("/" + id, 302)).headers.get("location"),
      unit.reader,
    );
  }
  const missing = await call("/read/x?q=personal", 404);
  assert.match(missing.headers.get("content-type"), /text\/html/);
  assert.match(missing.headers.get("x-robots-tag"), /noindex/);
  assert(!(await missing.text()).includes("personal"));
  assert.equal((await call("/read/x", 404, { method: "HEAD" })).body, null);
  assert.equal((await json("/text/x.json", 404)).status, 404);
  assert.match(
    await (await call("/library/x", 404)).text(),
    /Browse the Library/,
  );
  assert.equal(
    (await json("/read/x", 404, { headers: { Accept: "application/json" } }))
      .status,
    404,
  );
  assert((await json("/openapi.json")).paths["/api/v1/verify"].post);
  fs.writeFileSync(
    "build/agent-results.json",
    JSON.stringify(
      {
        suite: suite.version,
        revision: graph.revision,
        fixture: true,
        summary,
      },
      null,
      2,
    ),
  );
  console.log(
    "Passed",
    summary.length,
    "deterministic cases, 423 verse round trips and discovery controls",
  );
}
main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
