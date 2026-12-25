import { contextURL } from "./catalog.mjs";

const types = {
  html: "text/html",
  md: "text/markdown",
  json: "application/json",
};

// Preserve the player for browsers and unfurlers that send */*. A more
// specific range overrides a wildcard, including an explicit q=0.
export function clipFormat(accept) {
  if (!accept) return "html";
  const ranges = accept
    .toLowerCase()
    .split(",")
    .map((part) => {
      const [type, ...params] = part.split(";").map((s) => s.trim());
      const q = params.find((s) => /^q\s*=/.test(s));
      const weight = q ? Number(q.split("=")[1]) : 1;
      return { type, weight: weight >= 0 && weight <= 1 ? weight : 0 };
    });
  let best = null,
    quality = 0,
    specificity = -1;
  for (const [format, type] of Object.entries(types)) {
    const patterns = ["*/*", type.split("/")[0] + "/*", type];
    for (let i = 2; i >= 0; i--) {
      const range = ranges.find((r) => r.type === patterns[i]);
      if (!range) continue;
      if (
        range.weight > quality ||
        (range.weight === quality && quality > 0 && i > specificity)
      ) {
        best = format;
        quality = range.weight;
        specificity = i;
      }
      break;
    }
  }
  return best;
}

export function clipAlternates(url) {
  return ["md", "json"].map((ext) => ({
    href: url + "." + ext,
    type: types[ext],
  }));
}

// Only project public text fields from the immutable publication. Never
// serialize the underlying manifest, provider data or playback assets.
export function transcript(pack, url, format) {
  const { title, work, edition, script, credit, disclosure } = pack;
  const context = contextURL(pack).href;
  const rows = pack.rows.map(({ id, lang, text, revision }) => ({
    id,
    lang,
    text,
    revision,
  }));
  if (format === "json")
    return JSON.stringify({
      url,
      title,
      work,
      edition,
      script,
      credit,
      disclosure,
      context,
      rows,
    });
  const clean = (s) => s.replace(/([\\`*_\[\]<>])/g, "\\$1");
  const lines = [
    "# " + clean(title),
    "",
    clean(credit) + " · " + clean(disclosure),
    "",
  ];
  let last;
  for (const { id, lang, text } of rows) {
    if (id !== last) lines.push("## " + id, "");
    lines.push("**" + lang + "** " + clean(text), "");
    last = id;
  }
  lines.push(
    "[Read in context](" + context + ")",
    "",
    "[Open clip](" + url + ")",
    "",
  );
  return lines.join("\n");
}

export function clipHeaders(url, format) {
  const links = clipAlternates(url).map(
    ({ href, type }) => `<${href}>; rel="alternate"; type="${type}"`,
  );
  return {
    "Content-Type": types[format] + "; charset=utf-8",
    Link: [`<${url}>; rel="canonical"`, ...links, '<https://tipitakapalireader.org/llms.txt>; rel="describedby"; type="text/plain"'].join(", "),
    Vary: "Accept",
  };
}
