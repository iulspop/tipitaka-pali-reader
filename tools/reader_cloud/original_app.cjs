// Shared by server rendering and the fragment-aware HTML preview.
function originalAppHref(work, pages, path, anchor, pali) {
  const [para, line] = anchor
    ? anchor.slice(1).split("-").map(Number)
    : [work.start, 1];
  const page =
    pages.findLast(([p, l]) => p < para || (p === para && l <= line)) ||
    pages[0];
  const fields = new URLSearchParams();
  if (page) {
    fields.set("book_id", page[2]);
    fields.set("name", [...(work.title || work.key)].slice(0, 100).join(""));
    fields.set("page_number", page[3]);
    if (anchor && pali?.trim()) {
      const bytes = new TextEncoder().encode(
        [...pali.trim()].slice(0, 120).join(""),
      );
      fields.set("selected_text", btoa(String.fromCharCode(...bytes)));
    }
  } else fields.set("sutta", work.key);
  const route = new URL(path, "https://tipitakapalireader.org");
  if (anchor) {
    route.searchParams.set("from", anchor);
    route.hash = anchor;
  }
  fields.set("tpr_path", route.pathname + route.search + route.hash);
  const base = "tpr.pali.tools://open?";
  if ((base + fields).length > 4096) fields.delete("tpr_path");
  return base + fields;
}
module.exports = originalAppHref;
