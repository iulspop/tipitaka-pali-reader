const { recoverSelection } = require("./passage_selector.cjs");
const origin = "https://tipitakapalireader.org";
function readerURL(route) {
  const { work, lang, edition, editionPath, options: q, from } = route;
  const u = new URL(
    "/read/" +
      work.key +
      (lang ? "/" + lang : "") +
      (edition || editionPath ? "/" + (edition || editionPath) : ""),
    origin,
  );
  if (from) u.searchParams.set("from", from);
  for (const key of [
    "to",
    "sel",
    "mark",
    "src",
    "primary",
    "secondary",
    "script",
  ])
    if (q[key] && (key !== "src" || q.mark)) u.searchParams.set(key, q[key]);
  if (from) u.hash = from;
  return u;
}
function alternates(route, languages) {
  const q = route.options,
    data = [];
  for (const [ext, type] of [
    ["md", "text/markdown"],
    ["json", "application/json"],
  ]) {
    const exact = q.sel || q.mark;
    for (const lang of exact || route.lang ? [route.lang] : languages) {
      const u = readerURL({ ...route, lang });
      u.hash = "";
      u.pathname = u.pathname.replace("/read/", "/text/") + "." + ext;
      if (!exact) {
        u.searchParams.delete("primary");
        u.searchParams.delete("secondary");
        if (lang !== "pi") u.searchParams.delete("script");
      }
      data.push({ href: u.href, type, rel: "alternate" });
    }
  }
  data.push({
    href: origin + "/llms.txt",
    type: "text/plain",
    rel: "describedby",
  });
  return data;
}
function selected(doc, route, archive, revision) {
  const { status, spans } = recoverSelection(doc, route, archive);
  if (
    !spans.length ||
    spans.some(
      (s) =>
        s.lang === "pi" &&
        (route.options.script || "latn").toLowerCase() !== "latn",
    )
  )
    throw Object.assign(Error(), { status: 409, code: "stale_selection" });
  return {
    schema: 1,
    kind: "selection",
    status,
    work: route.work.key,
    revision,
    source: doc.source,
    reader: readerURL(route).href,
    from: spans[0].id,
    to: spans.at(-1).id,
    offsets: "Unicode code points, original line, end exclusive",
    spans: spans.map(({ id, lang, text, left, right }) => ({
      id,
      lang,
      start: [...text.slice(0, left)].length,
      end: [...text.slice(0, right)].length,
      revision: doc.revisions[lang],
      text: text.slice(left, right),
    })),
  };
}
module.exports = { readerURL, alternates, selected };
