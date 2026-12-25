import test from "node:test";
import assert from "node:assert/strict";
import { activeIndex, kannadaInput, mappedFrames } from "./kannada.mjs";

const pi = { language: "pi", start: 0 };
test("George gets the reviewed Kannada pronunciation and unchanged English", () => {
  const pali =
    "“Cetopadosahetu pana, bhikkhave, evamidhekacce sattā kāyassa bhedā paraṃ maraṇā apāyaṃ duggatiṃ vinipātaṃ nirayaṃ upapajjantī”ti.";
  const expected =
    "“ಚೇತೋಪದೋಸಹೇತು ಪನ, ಭಿಕ್ಖವೇ, ಏವಮಿಧೇಕಚ್ಚೇ ಸತ್ತಾ ಕಾಯಸ್ಸ ಭೇದಾ ಪರಂ ಮರಣಾ ಅಪಾಯಂ ದುಗ್ಗತಿಂ ವಿನಿಪಾತಂ ನಿರಯಂ ಉಪಪಜ್ಜನ್ತೀ”ತಿ.";
  const english = "Cetopadosahetu and Pāḷi in translation.";
  const source = pali + "\n\n" + english;
  const { text, positions } = kannadaInput(source, [
    pi,
    { language: "en", start: pali.length + 2 },
  ]);
  assert.equal(text, expected + "\n\n" + english);
  assert.equal(positions.length, source.length);
  assert.equal(positions[source.indexOf("bhikkhave")], text.indexOf("ಭಿಕ್ಖವೇ"));
  assert.equal(positions[pali.length], expected.length);
  assert.equal(positions[pali.length + 2], expected.length + 2);
  assert.equal(kannadaInput("Pāl\u0324i ḷa", [pi]).text, "ಪಾಳಿ ಳ");
  assert.throws(() => kannadaInput(source, []));
});
test("partial alignments preserve original offsets across repeated Pāḷi lines", async () => {
  const { text, positions } = kannadaInput("Cittaṃ\n\nCittaṃ", [
    pi,
    { language: "pi", start: 8 },
  ]);
  assert.equal(text, "ಚಿತ್ತಂ\n\nಚಿತ್ತಂ");
  const out = [];
  const emit = mappedFrames(positions, ({ first, starts }) => {
    assert.equal(first, out.length);
    out.push(...starts);
  });
  for (let i = 0; i < text.length; i++) await emit({ first: i, starts: [i] });
  assert.deepEqual(out, positions);
});
test("Roman releases remain recoverable without filling Kannada cache hits", () => {
  const original = { version: 2, documents: { a: "roman" } };
  const current = activeIndex(original);
  assert.deepEqual(current.documents, {});
  assert.deepEqual(current.romanDocuments, { a: "roman" });
  current.documents.a = "kannada";
  assert.equal(activeIndex(current).documents.a, "kannada");
  assert.equal(original.documents.a, "roman");
});
