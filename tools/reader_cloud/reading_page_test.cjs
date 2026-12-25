const assert = require("node:assert/strict");
const parse = require("./reading_address.cjs");
const { recoverSelection } = require("./passage_selector.cjs");
const { renderPage } = require("./reading_page.cjs");
const documents = require("../../build/reader-layers.json");
const registry = require("../../build/reader-registry.json");
const route = (s) => parse(new URL(s, "https://example.org"), registry);
const original = documents.mn10;
const src = original.revisions.en;
const target = route("/read/mn10/en?from=p281-1&mark=0-18&src=" + src);
const shell = "<head data-preview><article></article>";
const html = renderPage(shell, original, target);
assert.match(html, /<mark>Thus have I heard\.<\/mark>/);
assert.match(html, /property="og:description" content="Thus have I heard\."/);
assert.match(
  html,
  /rel="canonical" href="https:\/\/tipitakapalireader.org\/read\/mn10\/en"/,
);
const archive = { [src]: original };
const next = structuredClone(original);
next.revisions.en = "new";
const i = next.ids.indexOf("p281-1");
next.texts.en[i] = "Preface. " + next.texts.en[i];
assert.equal(recoverSelection(next, target, archive).spans[0].left, 9);
next.texts.en[i] += " Thus have I heard.";
assert.equal(recoverSelection(next, target, archive).status, "unavailable");
next.alignment = { [src]: { "p281-1": ["p281-1", "p281-2"] } };
assert.equal(next.ids[i + 1], "p281-2");
next.texts.en[i] = "Preface.";
next.texts.en[i + 1] = "Thus have I heard.";
assert.equal(recoverSelection(next, target, archive).spans[0].id, "p281-2");
next.alignment[src]["p281-1"] = [];
assert.equal(recoverSelection(next, target, archive).status, "unavailable");
assert.equal(recoverSelection(next, target).status, "unavailable");
const unicode = {
  ids: ["p281-1"],
  texts: { en: ["e\u0301😀👨‍👩‍👦"] },
  revisions: { en: src },
};
function quote(mark) {
  return recoverSelection(unicode, { ...target, options: { src, mark } });
}
assert.equal(quote("0-2").spans[0].right, 4);
assert.equal(quote("0-3").status, "unavailable");
console.log(
  "Verified exact, updated, ambiguous, split, omitted, missing and Unicode selectors",
);
const selectionLink = require("./share_selection.cjs");
const bilingual = selectionLink(target.work, original, [
  { id: "p281-1", lang: "pi", text: original.texts.pi[i], start: 5, end: 9 },
  { id: "p281-1", lang: "en", text: original.texts.en[i], start: 0, end: 18 },
]);
assert.equal(new URL(bilingual).origin, "https://palireader.org");
const mixed = renderPage(shell, original, route(bilingual));
assert.match(mixed, /<mark>Evaṃ<\/mark>/);
assert.match(mixed, /<mark>Thus have I heard\.<\/mark>/);
assert.equal(
  selectionLink(target.work, original, [
    { id: "p281-1", lang: "en", text: "a\u0301", start: 0, end: 1 },
  ]),
  null,
);
console.log("Bilingual link preserves both ranges");

const fixture = structuredClone(original);
fixture.revisions.en = "r42";
assert.match(
  renderPage(
    shell,
    fixture,
    route("/read/mn10/en?from=p281-1&mark=0-18&src=r42#p281-1"),
  ),
  /<mark>Thus have I heard\.<\/mark>/,
);
const edition = structuredClone(original);
edition.texts.pi[i] = "Test alternate source";
edition.revisions.pi = "edition02";
assert.equal(
  renderPage(shell, original, route("/read/mn10/pi/alternate")),
  null,
);
const alternate = renderPage(
  shell,
  { ...original, editions: { alternate: edition } },
  route("/read/mn10/pi/alternate"),
);
assert.match(alternate, /Test alternate source/);
assert.match(
  alternate,
  /canonical" href="https:\/\/tipitakapalireader.org\/read\/mn10\/pi\/alternate"/,
);
const merged = structuredClone(original);
merged.revisions.en = "merged";
merged.texts.en[i] = original.texts.en[i] + " " + original.texts.en[i + 1];
merged.texts.en[i + 1] = "";
merged.alignment = { [src]: { "p281-2": ["p281-1"] } };
const mergedHit = recoverSelection(
  merged,
  route("/read/mn10/en?from=p281-2&mark=0-16&src=" + src),
  archive,
);
assert.equal(mergedHit.status, "recovered");
assert.equal(mergedHit.spans[0].id, "p281-1");
console.log("Checked r42, alternate source fixture and merged units");
