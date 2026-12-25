// Accessible HTML for reader navigation. Public catalog keys stay stable.
const { escape: e } = require("./reading_page.cjs");
const { number, check, origin } = require("./public_search.cjs");
const style = require("./browse_style.cjs");
const names = {
  pj: "Defeats",
  ss: "Suspension",
  ay: "Undetermined cases",
  np: "Forfeiture and confession",
  pc: "Confession",
  pd: "Acknowledgement",
  sk: "Training rules",
  as: "Settling disputes",
  kd: "Divisions",
  pvr: "The Appendix",
  bupm: "Monks’ Pātimokkha",
  bipm: "Nuns’ Pātimokkha",
  dn: "Long Discourses",
  mn: "Middle-Length Discourses",
  sn: "Connected Discourses",
  an: "Numbered Discourses",
  kp: "Short Passages",
  dhp: "Dhammapada",
  ud: "Inspired Utterances",
  iti: "Thus It Was Said",
  snp: "Sutta Nipāta",
  vv: "Stories of Heavenly Mansions",
  pv: "Stories of Departed Spirits",
  thag: "Verses of the Elder Monks",
  thig: "Verses of the Elder Nuns",
  tha: "Lives of the Elder Monks",
  thi: "Lives of the Elder Nuns",
  bv: "Chronicle of the Buddhas",
  cp: "Basket of Conduct",
  ja: "Birth Stories",
  mnd: "Greater Exposition",
  cnd: "Lesser Exposition",
  ps: "Path of Discrimination",
  mil: "Questions of King Milinda",
  ne: "The Guide",
  pe: "Disclosure of the Piṭaka",
  ds: "Enumeration of Phenomena",
  vb: "The Book of Analysis",
  dt: "Elements",
  pp: "Descriptions of Persons",
  kv: "Points of Controversy",
  ya: "Pairs",
  patth: "Conditional Relations",
  chanting: "Chanting",
  vol: "Volumes",
};
const layers = {
  Mūla: "Root volumes",
  Aṭṭhakathā: "Commentaries",
  Ṭīkā: "Subcommentaries",
  Añña: "Other works",
  Supplement: "Supplement",
  Chanting: "Chanting",
};
const language = {
  all: "All languages",
  pi: "Pāḷi",
  en: "English",
  my: "Burmese",
  si: "Sinhala",
  th: "Thai",
  vi: "Vietnamese",
  zh: "Chinese",
  km: "Khmer",
  lo: "Lao",
  hi: "Hindi",
  ru: "Russian",
  pt: "Portuguese",
  de: "German",
  ja: "Japanese",
  ta: "Tamil",
  es: "Spanish",
  fr: "French",
  cs: "Czech",
  id: "Indonesian",
  ko: "Korean",
  bn: "Bengali",
  mr: "Marathi",
  ne: "Nepali",
};
const script = {
  latn: "Roman",
  sinh: "Sinhala",
  deva: "Devanagari",
  thai: "Thai",
  laoo: "Lao",
  mymr: "Burmese",
  khmr: "Khmer",
  beng: "Bengali",
  guru: "Gurmukhi",
  lana: "Tai Tham",
  gujr: "Gujarati",
  telu: "Telugu",
  knda: "Kannada",
  mlym: "Malayalam",
  brah: "Brahmi",
  tibt: "Tibetan",
  cyrl: "Cyrillic",
};
const label = (k) =>
  /^(bu|bi)(pj|ss|ay|np|pc|pd|sk|as)$/.test(k)
    ? (k.startsWith("bu") ? "Monks · " : "Nuns · ") + names[k.slice(2)]
    : names[k] || k.toUpperCase();
const svg = (path) =>
  '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
  path +
  "</svg>";
const more = svg('<path d="m9 5 7 7-7 7"/>');
const glass = svg('<circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>');
const rule =
  '<div class="line" aria-hidden="true"><svg width="20" height="23" viewBox="0 0 26 30" fill="currentColor"><path d="M13 5C7-4-5 5 4 15Q12 22 13 30Q14 22 22 15C31 5 19-4 13 5Z"/></svg></div>';
function layout(title, body, search = false, narrow = true) {
  const tab = (name, active) =>
    '<a href="/' +
    name.toLowerCase() +
    '"' +
    (active ? ' aria-current="page"' : "") +
    ">" +
    name +
    "</a>";
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="/favicon.png"><title>' +
    e(title) +
    " · Tipiṭaka Pāḷi Reader</title><style>" +
    style +
    '</style></head><body><header><nav aria-label="Main"><a class="brand" href="/" aria-label="Open Tipiṭaka Pāḷi Reader"><img alt="" src="/favicon.png"><span>Tipiṭaka Pāḷi Reader</span></a>' +
    tab("Library", !search) +
    tab("Search", search) +
    "</nav></header><main" +
    (narrow ? ' class="narrow"' : "") +
    ">" +
    body +
    "</main></body></html>"
  );
}
function field(q = "") {
  return (
    '<div class="field">' +
    glass +
    '<input type="search" name="q" aria-label="Search" placeholder="Title, reference or text" maxlength="200" autocapitalize="off" required value="' +
    e(q) +
    '"><button>Search</button></div>'
  );
}
function row(href, name, sub = "", ref = "") {
  return (
    '<a class="row" href="' +
    e(href) +
    '">' +
    (ref ? '<small class="ref">' + e(ref) + "</small>" : "") +
    "<span>" +
    e(name) +
    (sub ? "<small>" + e(sub) + "</small>" : "") +
    "</span>" +
    more +
    "</a>"
  );
}
const branch = (title, items) =>
  items
    ? "<details><summary>" +
      e(title) +
      more +
      '</summary><div class="branch">' +
      items +
      "</div></details>"
    : "";
function library(groups) {
  const present = new Set(groups);
  const links = (ids, short = false) =>
    ids
      .filter((k) => present.delete(k))
      .map((k) => row("/library/" + k, short ? names[k.slice(2)] : label(k)))
      .join("");
  const rules = (prefix) =>
    links(
      groups.filter(
        (k) => k.startsWith(prefix) && k.length === 4 && !k.endsWith("pm"),
      ),
      true,
    );
  const section = (title, sub, items) =>
    items
      ? '<section><h2 lang="pi">' +
        title +
        "</h2><h3>" +
        sub +
        "</h3>" +
        items +
        "</section>"
      : "";
  const vinaya = section(
    "Vinaya Piṭaka",
    "Monastic Discipline",
    branch("Monks’ rules", rules("bu")) +
      branch("Nuns’ rules", rules("bi")) +
      links(["kd", "pvr", "bupm", "bipm"]),
  );
  const sutta = section(
    "Sutta Piṭaka",
    "Discourses",
    links(["dn", "mn", "sn", "an"]) +
      branch(
        "Minor Collection",
        links([
          "kp",
          "dhp",
          "ud",
          "iti",
          "snp",
          "vv",
          "pv",
          "thag",
          "thig",
          "tha",
          "thi",
          "bv",
          "cp",
          "ja",
          "mnd",
          "cnd",
          "ps",
          "mil",
          "ne",
          "pe",
        ]),
      ),
  );
  const abhi = section(
    "Abhidhamma Piṭaka",
    "Higher Teachings",
    links(["ds", "vb", "dt", "pp", "kv", "ya", "patth"]),
  );
  const extra = present.delete("vol")
    ? ["Aṭṭhakathā", "Ṭīkā", "Añña"]
        .map((k) =>
          row("/library/vol?layer=" + encodeURIComponent(k), layers[k]),
        )
        .join("")
    : "";
  return layout(
    "Library",
    '<div class="heading"><h1>Library</h1><form action="/search" role="search">' +
      field() +
      "</form></div>" +
      rule +
      '<div class="baskets">' +
      vinaya +
      sutta +
      abhi +
      '</div><div class="extra">' +
      extra +
      links([...present]) +
      "</div>" +
      (extra
        ? '<p class="notice"><a href="/library/vol">Browse all volumes →</a></p>'
        : ""),
    false,
    false,
  );
}
function title(w, titles) {
  const translated = titles?.[w.book + ":" + w.start + ":1"]?.replace(
    /^\s*\d+\.\s+/u,
    "",
  );
  return translated || w.label || w.title;
}
function entry(w, titles, langs = false) {
  const name = title(w, titles);
  return (
    '<div class="entry">' +
    row("/read/" + w.key, name, name !== w.label ? w.label : "", w.ref) +
    (langs && w.languages.length > 1
      ? '<details class="languages"><summary>' +
        more +
        'Languages</summary><div class="langlinks">' +
        w.languages
          .map(
            (l) =>
              '<a href="/read/' +
              e(w.key) +
              "/" +
              e(l) +
              '">' +
              e(language[l] || l) +
              "</a>",
          )
          .join("") +
        "</div></details>"
      : "") +
    "</div>"
  );
}
function collection(group, works, params, titles) {
  const layer = params.layer;
  if (layer) {
    check(group === "vol" && Object.hasOwn(layers, layer));
    works = works.filter(
      (w) =>
        w.category === layer ||
        (layer === "Añña" && w.category === "Supplement"),
    );
  }
  check(works.length, 404);
  const name = layer ? layers[layer] : label(group);
  const pages = Math.ceil(works.length / 100),
    n = number(params.page || "1", 1, pages);
  const href = (page) =>
    "?" + new URLSearchParams({ ...(layer ? { layer } : {}), page });
  const pager =
    pages > 1
      ? '<div class="pager">' +
        (n > 1
          ? '<a rel="prev" href="' + e(href(n - 1)) + '">← Previous</a>'
          : "<span></span>") +
        "<span>Page " +
        n +
        " of " +
        pages +
        "</span>" +
        (n < pages
          ? '<a rel="next" href="' + e(href(n + 1)) + '">Next →</a>'
          : "<span></span>") +
        "</div>"
      : "";
  const slice = works.slice((n - 1) * 100, n * 100);
  return layout(
    name,
    '<a class="overline" href="/library">← Library</a><h1>' +
      e(name) +
      "</h1>" +
      pager +
      '<div class="list">' +
      slice.map((w) => entry(w, titles, true)).join("") +
      "</div>" +
      pager,
  );
}
function filters(p, choices, c) {
  const option = (v, text, selected) =>
    '<option value="' +
    e(v) +
    '"' +
    (selected ? " selected" : "") +
    ">" +
    e(text) +
    "</option>";
  const control = (key, title, labels, values = choices[key]) =>
    "<label>" +
    title +
    '<select name="' +
    key +
    '">' +
    values.map((v) => option(v, labels[v] || v, p[key] === v)).join("") +
    "</select></label>";
  const groups = [
    ["collection", "Collections", label],
    ["category", "Text types", (v) => layers[v] || v],
    ["volume", "Volumes", (v) => c.byBook.get(v)?.[0]?.label || v],
  ];
  const scope =
    '<label>Within<select name="scope"><option value="">Whole library</option>' +
    groups
      .map(
        ([k, name, fn]) =>
          '<optgroup label="' +
          name +
          '">' +
          choices[k]
            .map((v) => option(k + ":" + v, fn(v), p[k] === v))
            .join("") +
          "</optgroup>",
      )
      .join("") +
    "</select></label>";
  const active =
    p.work ||
    p.category ||
    p.volume ||
    p.collection ||
    p.edition ||
    ["lang", "in", "match", "marks", "sort", "view", "script"].some(
      (k) => p[k] && p[k] !== choices[k][0],
    );
  return (
    '<details class="filters"' +
    (p.advanced ? " open" : "") +
    "><summary>" +
    svg(
      '<path d="M3 7h5m4 0h9M3 17h10m4 0h4"/><circle cx="10" cy="7" r="2"/><circle cx="15" cy="17" r="2"/>',
    ) +
    "Advanced search" +
    (active ? " · Filters on" : "") +
    more +
    '</summary><div class="controls">' +
    control("lang", "Language", language) +
    scope +
    control("in", "Search in", {
      all: "All text",
      titles: "Titles",
      passages: "Passages",
    }) +
    control("match", "Match", {
      phrase: "Exact phrase",
      all: "All words",
      any: "Any word",
      prefix: "Word begins with",
    }) +
    control("marks", "Diacritics", {
      fold: "Ignore marks",
      exact: "Match marks",
    }) +
    control("script", "Pāḷi script", script) +
    control("sort", "Sort by", {
      text: "Text order",
      following: "Following word",
    }) +
    control("view", "Occurrences", {
      list: "One per line",
      concordance: "Every match",
    }) +
    control("edition", "Edition", { "": "All editions", vri: "VRI · Pāḷi" }, [
      "",
      ...choices.edition,
    ]) +
    '<label>Single text<input type="text" name="work" placeholder="e.g. MN 1" maxlength="128" value="' +
    e(p.work || "") +
    '"></label></div><div class="actions"><button>Search</button><a href="/search">Reset filters</a></div></details>'
  );
}
function normalizeForm(url) {
  const p = url.searchParams;
  if (!p.has("scope")) return;
  const scope = p.get("scope");
  p.delete("scope");
  if (scope) {
    const i = scope.indexOf(":"),
      k = scope.slice(0, i);
    check(i > 0 && ["collection", "category", "volume"].includes(k));
    p.set(k, scope.slice(i + 1));
  }
  if (p.get("work"))
    p.set(
      "work",
      p.get("work").toLowerCase().replace(/\s/g, "").replace(":", "."),
    );
  if (p.get("edition") || (p.get("script") && p.get("script") !== "latn"))
    p.set("lang", "pi");
}
function searchView(p, choices, c, titles, result, issue) {
  const q = p.q || "";
  const heading =
    '<h1>Search</h1><form action="/search" role="search">' +
    field(q) +
    filters(issue ? { ...p, advanced: "1" } : p, choices, c) +
    "</form>";
  const show = (body) => layout("Search", heading + body, true);
  if (issue) return show('<p class="notice" role="alert">' + e(issue) + "</p>");
  if (!q)
    return show(
      rule +
        '<section class="example"><h3>Try a search</h3>' +
        row("/search?q=MN+1", "MN 1", "Reference") +
        row("/search?q=Dhammapada", "Dhammapada", "Title") +
        row(
          "/search?q=eva%E1%B9%83+me+suta%E1%B9%83&lang=pi",
          "Evaṃ me sutaṃ",
          "Pāḷi phrase",
        ) +
        row("/search?q=mindfulness&lang=en", "Mindfulness", "English word") +
        "</section>",
    );
  let content = "";
  if (
    !p.cursor &&
    !p.collection &&
    !p.work &&
    !p.category &&
    !p.volume &&
    !p.edition &&
    p.in !== "passages"
  ) {
    const query = q.trim().toLowerCase();
    const group = choices.collection.find(
      (k) => label(k).toLowerCase() === query || k === query,
    );
    if (group)
      content =
        '<h3>Collection</h3><div class="list">' +
        row("/library/" + group, label(group)) +
        "</div>";
  }
  if (result.references?.length) {
    content =
      '<h3>References</h3><div class="list">' +
      result.references
        .map((r) => {
          const w = c.keys.get(r.work);
          return (
            '<div class="entry">' +
            row(
              r.url.slice(origin.length),
              title(w, titles),
              title(w, titles) === w.label ? "" : w.label,
              r.ref,
            ) +
            "</div>"
          );
        })
        .join("") +
      "</div>";
  }
  if (result.hits.length) {
    content +=
      '<section class="example"><h3>Passages and titles</h3><div class="list">' +
      result.hits
        .map((h) => {
          const w = c.keys.get(h.work),
            a = [...h.text],
            left = Math.max(h.start - 95, 0),
            right = Math.min(h.end + 165, a.length);
          const snippet =
            (left ? "…" : "") +
            e(a.slice(left, h.start).join("")) +
            "<mark>" +
            e(a.slice(h.start, h.end).join("")) +
            "</mark>" +
            e(a.slice(h.end, right).join("")) +
            (right < a.length ? "…" : "");
          return (
            '<div class="entry"><a class="hit" href="' +
            e(h.url.slice(origin.length)) +
            '"><div class="byline"><b>' +
            e(w.ref || w.label) +
            "</b> · " +
            (w.ref ? e(title(w, titles)) + " · " : "") +
            e(language[h.lang] || h.lang) +
            '</div><p dir="auto" lang="' +
            e(h.lang) +
            '">' +
            snippet +
            "</p></a></div>"
          );
        })
        .join("") +
      "</div></section>";
  }
  if (!content)
    content =
      '<p class="notice">' +
      (result.next
        ? "No matches in this part of the Library."
        : "No matches here. Try fewer words or change the filters.") +
      "</p>";
  if (result.next && !result.references?.length)
    content +=
      '<div class="pager"><a rel="next" href="' +
      e(result.next.slice(origin.length)) +
      '">' +
      (result.hits.length ? "More results" : "Continue searching") +
      " →</a></div>";
  return show(content);
}
module.exports = { library, collection, normalizeForm, searchView };
