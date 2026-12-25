// Same Roman Pāḷi conventions as script_inputs.dart. Keep punctuation,
// whitespace and translation lines exactly as published.
const consonants = {
  k: "ಕ",
  kh: "ಖ",
  g: "ಗ",
  gh: "ಘ",
  ṅ: "ಙ",
  c: "ಚ",
  ch: "ಛ",
  j: "ಜ",
  jh: "ಝ",
  ñ: "ಞ",
  ṭ: "ಟ",
  ṭh: "ಠ",
  ḍ: "ಡ",
  ḍh: "ಢ",
  ṇ: "ಣ",
  t: "ತ",
  th: "ಥ",
  d: "ದ",
  dh: "ಧ",
  n: "ನ",
  p: "ಪ",
  ph: "ಫ",
  b: "ಬ",
  bh: "ಭ",
  m: "ಮ",
  y: "ಯ",
  r: "ರ",
  l: "ಲ",
  v: "ವ",
  s: "ಸ",
  h: "ಹ",
  ḷ: "ಳ",
};
const vowels = {
  a: "ಅ",
  ā: "ಆ",
  i: "ಇ",
  ī: "ಈ",
  u: "ಉ",
  ū: "ಊ",
  e: "ಏ",
  o: "ಓ",
};
const signs = { a: "", ā: "ಾ", i: "ಿ", ī: "ೀ", u: "ು", ū: "ೂ", e: "ೇ", o: "ೋ" };

export function kannadaInput(source, lines) {
  let text = "";
  const positions = [];
  function append(raw, spoken = raw) {
    for (let i = 0; i < raw.length; i++)
      positions.push(
        text.length + Math.floor((i * spoken.length) / raw.length),
      );
    text += spoken;
  }
  if (lines[0]?.start !== 0) throw Error("Missing initial language");
  for (const [i, row] of lines.entries()) {
    const { language, start } = row;
    const line = source.slice(start, lines[i + 1]?.start);
    if (language === "en") {
      append(line);
      continue;
    }
    if (language !== "pi") throw Error("Unknown narration language");
    let cursor = 0;
    for (const { 0: raw, index } of line.matchAll(/[\p{L}\p{M}]+/gu)) {
      append(line.slice(cursor, index));
      cursor = index + raw.length;
      const word = raw
        .normalize("NFC")
        .toLowerCase()
        .replaceAll("l\u0324", "ḷ");
      if (/[^aāiīuūeokgṅcjñṭḍṇtdnpbmyrlvshḷṃṁ]/u.test(word)) {
        append(raw);
        continue;
      }
      let spoken = "";
      for (let j = 0; j < word.length; j++) {
        const c = word[j];
        if (vowels[c]) spoken += vowels[c];
        else if (c === "ṃ" || c === "ṁ") spoken += "ಂ";
        else {
          const pair = word[j + 1] === "h" ? consonants[c + "h"] : undefined;
          if (pair) j++;
          spoken += pair ?? consonants[c];
          spoken += vowels[word[j + 1]] ? signs[word[++j]] : "್";
        }
      }
      append(raw, spoken);
    }
    append(line.slice(cursor));
  }
  if (positions.length !== source.length)
    throw Error("Invalid language offsets");
  return { text, positions };
}

// A preview may end inside a word. Release only source offsets whose
// corresponding Kannada timestamp has actually arrived.
export function mappedFrames(positions, send) {
  let cursor = 0;
  return async (frame) => {
    const first = cursor,
      starts = [];
    while (
      cursor < positions.length &&
      positions[cursor] < frame.first + frame.starts.length
    )
      starts.push(frame.starts[positions[cursor++] - frame.first]);
    await send({ ...frame, first, starts });
  };
}

// Keep the original release available for rollback. The first successful
// publication switches the selector atomically with the normal etag guard.
export function activeIndex(index) {
  if (!index || index.paliScript === "kannada") return index;
  if (index.paliScript || index.romanDocuments)
    throw Error("Unknown narration release");
  return {
    ...index,
    paliScript: "kannada",
    romanDocuments: index.documents,
    documents: {},
  };
}
