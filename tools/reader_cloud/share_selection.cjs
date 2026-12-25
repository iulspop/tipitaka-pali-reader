// Used by the selection menu in both the static preview and Flutter.
// Only allow source ranges on the current published work. Never serialize
// user notes, raw content, workspace state or a private hostname.
function selectionLink(work, view, ranges) {
  if (!view || !ranges.length || ranges.length > 32) return null;
  const codes = [];
  for (const { id, lang, text, start, end } of ranges) {
    const src = view.revisions[lang];
    if (
      !src ||
      !text ||
      start < 0 ||
      start >= end ||
      end > text.length ||
      !/^p\d+-\d+$/.test(id) ||
      !/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/.test(lang) ||
      !Object.hasOwn(view.revisions, lang)
    )
      return null;
    const segmenter = new Intl.Segmenter("und", {
      granularity: "grapheme",
    }).segment(text);
    if (
      segmenter.containing(start)?.index !== start ||
      (end !== text.length && segmenter.containing(end)?.index !== end)
    )
      return null;
    const index = (at) => [...text.slice(0, at).normalize("NFC")].length;
    codes.push([id, lang, index(start) + "-" + index(end), src]);
  }
  const [from, lang, mark, src] = codes[0];
  const url = new URL("/read/" + work.key, "https://palireader.org");
  url.searchParams.set("from", from);
  if (codes.length === 1) {
    url.pathname += "/" + lang;
    url.searchParams.set("mark", mark);
    url.searchParams.set("src", src);
  } else {
    const translations = [
      ...new Set(codes.map((c) => c[1]).filter((l) => l !== "pi")),
    ];
    if (translations.length > 2) return null;
    if (translations.some((l) => l !== "en")) {
      url.searchParams.set("primary", translations[0]);
      if (translations[1]) url.searchParams.set("secondary", translations[1]);
    }
    url.searchParams.set("sel", codes.map((c) => c.join(":")).join(","));
  }
  url.hash = from;
  // The redirect expands the host. Drop attribution before losing a range.
  const fits = () => url.href.replace("://palireader.org/", "://tipitakapalireader.org/").length <= 4096;
  if (!fits()) return null;
  const plain = url.href;
  url.searchParams.set("via", "share");
  return fits() ? url.href : plain;
}
module.exports = selectionLink;
