// Inlined unmodified in the preview. Keep in sync with reading_address.dart
// through route_cases.json. Parse the URL once, including its query pairs.
function parseReadingAddress(url, registry) {
  if (url.href.length > 4096) return null;
  let parts;
  try {
    parts = url.pathname
      .replace(/\/$/, "")
      .split("/")
      .slice(1)
      .map(decodeURIComponent);
  } catch {
    return null;
  }
  if (parts.shift() !== "read" || parts.some((s) => !s || /[%/]/.test(s)))
    return null;
  const path = parts.join("/").toLowerCase();
  let work, matched;
  for (const record of registry) {
    for (const id of [record.key, ...record.aliases]) {
      if (path === id || path.startsWith(id + "/")) {
        if (work) return null;
        work = record;
        matched = id;
      }
    }
  }
  if (!work) return null;
  const [lang, edition, extra] = path.slice(matched.length + 1).split("/");
  const language = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/;
  const key = /^[a-zA-Z0-9._-]{1,64}$/;
  if (
    extra ||
    (lang && !language.test(lang)) ||
    (edition && (lang !== "pi" || !key.test(edition)))
  )
    return null;
  const options = Object.create(null);
  const choices = {
    layout: ["single", "interleaved", "split", "columns"],
    theme: ["light", "dark", "auto"],
    listen: ["pi", "en", "pi,en", "en,pi"],
  };
  const allowed = new Set([
    "from",
    "to",
    "mark",
    "src",
    "sel",
    "primary",
    "secondary",
    "script",
    "widths",
    ...Object.keys(choices),
  ]);
  for (const [k, v] of url.searchParams) {
    if (!allowed.has(k)) continue;
    if (!v || k in options || (choices[k] && !choices[k].includes(v)))
      return null;
    options[k] = v;
  }
  const { primary, secondary, script, widths, src, mark, to } = options;
  for (const value of [primary, secondary]) {
    if (value && (value === "pi" || !language.test(value))) return null;
  }
  if (secondary && (!primary || primary === secondary)) return null;
  if (script && !/^[a-z]{4}$/i.test(script)) return null;
  if (widths) {
    const values = widths.split(",");
    if (
      values.length < 2 ||
      values.length > 3 ||
      values.some((v) => !/^\d+$/.test(v) || Number(v) <= 0) ||
      values.reduce((n, v) => n + Number(v), 0) !== 100
    )
      return null;
  }
  const hash = url.hash.slice(1);
  const from = options.from || hash;
  function position(id) {
    const match = /^p([1-9]\d{0,7})-([1-9]\d{0,5})$/.exec(id);
    if (
      !match ||
      Number(match[1]) < work.start ||
      (work.end !== null && Number(match[1]) >= work.end)
    )
      return null;
    return Number(match[1]) * 1000000 + Number(match[2]);
  }
  if (
    (hash && hash !== from) ||
    (from && !position(from)) ||
    (to && (!from || !position(to) || position(to) < position(from)))
  )
    return null;
  if (options.sel) {
    const pieces = options.sel.split(",");
    if (!from || mark || src || to || lang || pieces.length > 32) return null;
    let previous = position(from);
    for (const [i, item] of pieces.entries()) {
      const fields = item.split(":");
      const [id, l, offsets, revision] = fields;
      const range = /^(\d{1,8})-(\d{1,8})$/.exec(offsets);
      if (
        fields.length !== 4 ||
        !position(id) ||
        position(id) < previous ||
        (i === 0 && id !== from) ||
        !language.test(l) ||
        !key.test(revision) ||
        !range ||
        +range[1] >= +range[2]
      )
        return null;
      previous = position(id);
    }
  }
  if (src && !key.test(src)) return null;
  if (mark) {
    const match = /^(\d{1,8})-(\d{1,8})$/.exec(mark);
    if (
      !match ||
      !from ||
      !lang ||
      !src ||
      ((!to || to === from) && Number(match[1]) >= Number(match[2]))
    )
      return null;
  }
  return { work, lang, edition, options, from, to };
}
module.exports = parseReadingAddress;
