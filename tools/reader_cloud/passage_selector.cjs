// URLs count NFC code points. Text renderers use UTF-16 offsets.
const segmenter = new Intl.Segmenter("und", { granularity: "grapheme" });
function boundaries(value, raw = false) {
  const map = new Map([[0, 0]]);
  let points = 0;
  for (const { index, segment } of segmenter.segment(value)) {
    points += [...(raw ? segment : segment.normalize("NFC"))].length;
    map.set(points, index + segment.length);
  }
  return map;
}
function matchesLine(text, revision) {
  if (!text) return false;
  const digest = require("node:crypto")
    .createHash("sha256")
    .update(text)
    .digest("hex");
  return "line-" + digest.slice(0, 40) === revision;
}
function recoverSelection(doc, route, archive = {}) {
  const {
    from,
    to,
    lang,
    options: { mark, src },
  } = route;
  if (route.options.sel) {
    const spans = [];
    let status = "exact";
    for (const part of route.options.sel.split(",")) {
      const [id, language, offset, revision] = part.split(":");
      const result = recoverSelection(
        doc,
        { from: id, lang: language, options: { mark: offset, src: revision } },
        archive,
      );
      const hit = result.spans[0];
      if (
        !hit ||
        spans.some(
          (s) => s.id === hit.id && s.lang === hit.lang && s.right > hit.left,
        )
      )
        return { status: "unavailable", spans: [] };
      spans.push(hit);
      if (result.status !== "exact") status = result.status;
    }
    return { status, spans };
  }
  if (!mark) return { status: "none", spans: [] };
  const lost = { status: "unavailable", spans: [] };
  const local = /^line-[a-f0-9]{40}$/.test(src);
  if (local && to && from !== to) return lost;
  const same = local
    ? matchesLine(doc.texts[lang]?.[doc.ids.indexOf(from)], src)
    : doc.revisions[lang] === src;
  const old = same ? doc : archive[src];
  if (!old || (!same && old.revisions?.[lang] !== src) || !doc.texts[lang])
    return lost;
  const start = old.ids.indexOf(from),
    end = old.ids.indexOf(to || from);
  if (start < 0 || end < start || end - start >= 100) return lost;
  const [a, b] = mark.split("-").map(Number);
  const spans = [];
  for (let i = start; i <= end; i++) {
    const text = old.texts[lang][i];
    // A line- selector uses raw code points, including combining marks.
    // Verify the frozen source before mapping those offsets into today's text.
    if (!text || (local && !same && !matchesLine(text, src))) return lost;
    const bounds = boundaries(text, local);
    const left = i === start ? bounds.get(a) : 0,
      right = i === end ? bounds.get(b) : text.length;
    if (left == null || right == null || left >= right) return lost;
    const id = old.ids[i];
    if (same) {
      spans.push({ id, lang, left, right, text });
      continue;
    }
    // Only search the aligned group. Explicit [] records an omission.
    const group = doc.alignment?.[src]?.[id] ?? [id];
    const needle = text.slice(left, right).normalize("NFC");
    const candidates = [];
    for (const key of group) {
      const pos = doc.ids.indexOf(key);
      const value = doc.texts[lang][pos];
      if (!value) continue;
      const body = value.normalize("NFC");
      const map = boundaries(value);
      for (
        let at = body.indexOf(needle);
        at >= 0;
        at = body.indexOf(needle, at + 1)
      ) {
        const l = map.get([...body.slice(0, at)].length);
        const r = map.get([...body.slice(0, at + needle.length)].length);
        if (l != null && r != null)
          candidates.push({ id: key, lang, left: l, right: r, text: value });
        if (candidates.length > 1) return lost;
      }
    }
    if (candidates.length !== 1) return lost;
    const prev = spans.at(-1),
      hit = candidates[0];
    if (
      prev &&
      (doc.ids.indexOf(prev.id) > doc.ids.indexOf(hit.id) ||
        (prev.id === hit.id && prev.right > hit.left))
    )
      return lost;
    spans.push(hit);
  }
  return { status: same ? "exact" : "recovered", spans };
}
module.exports = { recoverSelection, boundaries, matchesLine };
