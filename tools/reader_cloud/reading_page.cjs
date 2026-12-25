const { recoverSelection } = require("./passage_selector.cjs");
function escape(s) {
  return String(s).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );
}
function renderPage(shell, doc, route, archive = {}) {
  const { work, lang, edition, from, to, options: q } = route;
  // An edition supplies its own units and revisions, independently of script.
  if (edition && doc.editions && Object.hasOwn(doc.editions, edition)) {
    return renderPage(
      shell,
      doc.editions[edition],
      { ...route, edition: undefined, editionPath: edition },
      archive,
    );
  }
  const script = (q.script || "latn").toLowerCase();
  const languages = q.primary
    ? ["pi", q.primary, ...(q.secondary ? [q.secondary] : [])]
    : lang
      ? [lang]
      : ["pi", "en"].filter((l) => Object.hasOwn(doc.texts, l));
  if (
    (edition && (edition !== "vri" || work.source !== "epitaka-vri")) ||
    (script !== "latn" && !Object.hasOwn(doc.scripts, script)) ||
    languages.some((l) => !Object.hasOwn(doc.texts, l))
  )
    return null;
  const layout =
    q.layout || (languages.length === 1 ? "single" : "interleaved");
  if (layout === "single" && languages.length > 1) languages.splice(1);
  if (lang && !languages.includes(lang)) return null;
  if (q.listen?.includes("en") && !languages.includes("en")) return null;
  const widths = q.widths?.split(",").map(Number) ?? languages.map(() => 1);
  if (widths.length !== languages.length) return null;
  const resolved = recoverSelection(doc, route, archive);
  if (
    resolved.spans.some(
      (s) =>
        !languages.includes(s.lang) || (script !== "latn" && s.lang === "pi"),
    )
  ) {
    resolved.status = "unavailable";
    resolved.spans = [];
  }
  if (resolved.status !== "unavailable" && (
    (from && !doc.ids.includes(from) && !resolved.spans.length) ||
    (to && !doc.ids.includes(to) && !resolved.spans.length)
  ))
    return null;
  const headings = new Set(doc.headings);
  // Only bound noncanonical passage responses. Resolve quotes against the
  // complete edition first, retaining all selected lines and their offsets.
  // Fragment-only requests and all plain document URLs keep the full HTML.
  let start = 0, stop = doc.ids.length;
  const total = doc.total ?? doc.ids.length;
  if (from && total > 1200) {
    const targets = [from, to, ...resolved.spans.map(s => s.id)]
      .filter(Boolean).map(id => doc.ids.indexOf(id)).filter(i => i >= 0);
    if (targets.length) {
      start = Math.max(0, Math.min(...targets) - 120);
      stop = Math.min(stop, Math.max(...targets) + 121);
    }
  }
  const columns = layout === "columns" || layout === "split";
  const view = {
    languages,
    widths,
    layout,
    script,
    status: resolved.status,
    spans: resolved.spans,
    revisions: doc.revisions,
    fixture: doc.fixture || false,
  };
  if (languages.length === 3) {
    view.extra = Object.fromEntries(
      doc.ids
        .map((id, i) => [id, doc.texts[languages[2]][i]])
        .filter(([, value]) => value),
    );
  }
  const notices = [];
  if (doc.fixture) notices.push("Test translation · partial coverage");
  if (resolved.status === "unavailable")
    notices.push(
      "The original wording could not be verified. Showing the passage without a highlight.",
    );
  const tag = "pi-" + script[0].toUpperCase() + script.slice(1);
  // Keep the source heading as a passage so its ID and quote offsets survive.
  const [ref, label] = doc.title.split(/ {2,}/);
  const bareTitle = (s) => s?.replace(/^\s*\d+\.\s+/u, "").trim();
  const promoted = !doc.offset && !start && headings.has(doc.ids[0]) && (languages.includes("pi")
    ? bareTitle(doc.texts.pi?.[0]) === bareTitle(label || doc.title)
    : Boolean(label && doc.texts[lang]?.[0]));
  const rubrics = new Set(doc.rubrics);
  const article = [
    '<article data-view="' +
      escape(JSON.stringify(view)) +
      '" class="' +
      (columns ? "parallel" : "stacked") + (promoted ? " titled" : "") +
      '" style="--columns:' +
      widths.map((w) => w + "fr").join(" ") +
      '"><h1>' +
      (promoted && label
        ? escape(ref) + '<span hidden>  ' + escape(label) + '</span>'
        : escape(doc.title)) +
      "</h1>",
  ];
  for (const note of notices)
    article.push("<aside>" + escape(note) + "</aside>");
  // Keep headings as direct siblings for titles. Provide ordinary links at
  // both edges so the excerpt stays navigable with scripts disabled.
  function continuation(index, label) {
    const params = new URLSearchParams(q);
    for (const key of ["mark", "src", "sel", "to"]) params.delete(key);
    params.set("from", doc.ids[index]);
    article.push('<a class="preview-more" href="?' + escape(params.toString()) +
      '#' + doc.ids[index] + '">' + label + '</a>');
  }
  if (start) continuation(start - 1, "Earlier passages");
  let group = 0;
  for (let i = start; i < stop; i++) {
    const id = doc.ids[i];
    const heading = headings.has(id) ? "h2" : "p";
    if (group && (heading === "h2" || group === 32)) {
      article.push("</div>");
      group = 0;
    }
    if (total > 500 && heading === "p") {
      if (!group) article.push('<div class="passage-group">');
      group++;
    }
    const spans = languages.map((l) => {
      const text =
        l === "pi" && script !== "latn"
          ? doc.scripts[script][i]
          : doc.texts[l][i];
      let body = "",
        last = 0;
      for (const mark of resolved.spans.filter(
        (s) => s.id === id && s.lang === l,
      )) {
        body +=
          escape(text.slice(last, mark.left)) +
          "<mark>" +
          escape(text.slice(mark.left, mark.right)) +
          "</mark>";
        last = mark.right;
      }
      body += escape(text.slice(last));
      if (!text && !columns) return "";
      return (
        '<span data-layer="' +
        l +
        '" lang="' +
        (l === "pi" && script !== "latn" ? tag : l) +
        '">' +
        body +
        "</span>"
      );
    });
    // Preserve anchors even where there is no translation.
    article.push(
      "<" +
        heading +
        ' id="' +
        id +
        '"' +
        (rubrics.has(id) && heading === "p" ? ' class="rubric"' : "") +
        ">" +
        (spans.join("").trim() || "<em>Translation unavailable</em>") +
        "</" +
        heading +
        ">",
    );
  }
  if (group) article.push("</div>");
  if (stop < doc.ids.length) continuation(stop, "Later passages");
  article.push("</article>");
  const canonical =
    "https://tipitakapalireader.org/read/" +
    work.key +
    (lang ? "/" + lang : "") +
    (edition || route.editionPath ? "/" + (edition || route.editionPath) : "");
  const shared = new URL(canonical);
  if (from && doc.ids.includes(from)) {
    shared.searchParams.set("from", from);
    if (to && doc.ids.includes(to)) shared.searchParams.set("to", to);
    if (resolved.spans.length)
      for (const k of q.sel ? ["sel"] : ["mark", "src"])
        shared.searchParams.set(k, q[k]);
  }
  const description =
    [...resolved.spans.map((s) => s.text.slice(s.left, s.right)).join(" ")]
      .slice(0, 240)
      .join("") || "Read " + doc.title + " in Tipiṭaka Pāḷi Reader.";
  const base = "https://tipitakapalireader.org/read/" + work.key;
  const metadata = [
    ...(work.languages || Object.keys(doc.texts)).map(
      (l) =>
        '<link rel="alternate" hreflang="' +
        l +
        '" href="' +
        base +
        "/" +
        l +
        '">',
    ),
    '<link rel="alternate" hreflang="x-default" href="' + base + '">',
    ...(route.bounded ? require("./alternates.cjs").alternates(route,languages).map(
      ({href,type,rel}) => '<link rel="'+rel+'" type="'+type+'" href="'+escape(href)+'">',
    ) : [
      ["md", "text/markdown"],
      ["json", "application/json"],
    ].map(
      ([ext, type]) =>
        '<link rel="alternate" type="' +
        type +
        '" href="' +
        canonical.replace("/read/", "/text/") +
        "." +
        ext +
        '">',
    )),
    '<script type="application/ld+json">' +
      JSON.stringify({
        "@context": "https://schema.org",
        "@type": "CreativeWork",
        name: doc.title,
        url: canonical,
        inLanguage: languages,
      }).replaceAll("<", "\\u003c") +
      "</script>",
    '<link rel="canonical" href="' + canonical + '">',
    ...Object.entries({
      title: doc.title,
      description,
      url: shared.href,
      type: "article",
      site_name: "Tipiṭaka Pāḷi Reader",
      image: "https://tipitakapalireader.org/icons/Icon-512.png",
      "image:alt": "Tipiṭaka Pāḷi Reader",
    }).map(
      ([k, v]) => '<meta property="og:' + k + '" content="' + escape(v) + '">',
    ),
  ];
  const appUrl = new URL(canonical);
  for (const [name, value] of Object.entries(q))
    appUrl.searchParams.set(name, value);
  const pages = doc.originalPages || [];
  const anchor = resolved.spans[0]?.id || from;
  const appLink = require("./original_app.cjs")(
    work,
    pages,
    appUrl.href,
    anchor,
    doc.texts.pi?.[doc.ids.indexOf(anchor)],
  );
  return shell
    .replace(
      "<footer>",
      () =>
        '<footer><p><a id="open-app" data-pages="' +
        escape(JSON.stringify(pages)) +
        '" href="' +
        escape(appLink) +
        '">Open in app</a> · <a href="/library">Library</a></p>',
    )
    .replace(/<article>.*?<\/article>/s, () => article.join("\n"))
    .replace(
      "<head data-preview>",
      () => "<head data-preview>" + metadata.join("\n"),
    )
    .replace(
      "<html>",
      '<html lang="' + (languages[0] === "pi" ? tag : languages[0]) + '">',
    );
}
module.exports = { renderPage, escape };
