const { check, origin, tokens } = require("./public_search.cjs");
const { digest } = require("./route_store.cjs");
const { readerURL, selected } = require("./alternates.cjs");
const { publishedArchive } = require("./share_archive.cjs");
const { scripts } = require("./route_search.cjs");
const parse = require("./reading_address.cjs");
const aliases = /^\/(dhp[1-9]\d{0,4})(?:\/(commentary|story))?\/?$/i;
const pathRE = /^\/api\/v1\/(research(?:\.md)?|verify|resolve|locate)$/;
function fail(code, status = 400) {
  throw Object.assign(Error(), { code, status });
}
function allowed(params, keys) {
  check(
    Object.keys(params).every(
      (k) =>
        keys.includes(k) && typeof params[k] === "string" && params[k].trim(),
    ),
  );
}
async function graph(c, read) {
  if (!c.unitsHash) fail("missing_units", 503);
  if (!c.units) {
    const bytes = await read("/routing/units-" + c.unitsHash + ".json");
    check(digest(bytes) === c.unitsHash, 503);
    const data = JSON.parse(bytes);
    check(data.revision === c.revision && data.schema === 1, 503);
    c.units = data.units;
    c.formsHash = data.forms;
  }
  return c.units;
}
function link(work, start, end, lang, script = "latn") {
  const u = new URL("/read/" + work + (lang ? "/" + lang : ""), origin);
  if (start) u.searchParams.set("from", start);
  if (end && end !== start) u.searchParams.set("to", end);
  if (script !== "latn") u.searchParams.set("script", script);
  if (start) u.hash = start;
  return u.href;
}
function links(work, start, end) {
  const u = new URL(link(work, start, end, "pi"));
  u.hash = "";
  return {
    reader: link(work, start, end),
    markdown:
      origin + u.pathname.replace("/read/", "/text/") + ".md" + u.search,
    json: origin + u.pathname.replace("/read/", "/text/") + ".json" + u.search,
  };
}
async function resolve(c, read, ref) {
  check(ref.length <= 128);
  const id = ref
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/^(sn|an)(\d+):(\d+)$/, "$1$2.$3");
  const w = c.keys.get(id);
  if (w) return { kind: "work", id: w.key, work: w.key };
  if (/^dhp[1-9]\d*$/.test(id)) {
    const unit = (await graph(c, read))[id];
    if (unit) return { kind: "verse", id, ...unit };
  }
  const position = /^([^\s:]+?)(?:\s+|:)([1-9]\d{0,7}):([1-9]\d{0,5})$/.exec(
    ref,
  );
  if (position) {
    const [, book, p, l] = position;
    const work = c.byBook
      .get(book)
      ?.find((w) => w.start <= +p && (!w.end || w.end > +p));
    if (work)
      return {
        kind: "passage",
        id: book + ":" + p + ":" + l,
        work: work.key,
        start: "p" + p + "-" + l,
        end: "p" + p + "-" + l,
      };
  }
  const single = /^((?:sn|an)\d+\.)(\d+)$/.exec(id);
  if (single) {
    const member = c.records.find((w) => {
      if (!w.key.startsWith(single[1])) return false;
      const [lo, hi] = w.key.slice(single[1].length).split("-").map(Number);
      return lo <= +single[2] && +single[2] <= hi;
    });
    if (member) return { kind: "work", id: member.key, work: member.key };
  }
  if (/^(sn|an)[1-9]\d*$/.test(id)) {
    const members = c.records
      .filter((w) => w.key.startsWith(id + "."))
      .map((w) => w.key);
    if (members.length) return { id, kind: "group", members };
  }
  fail("unresolved", 404);
}
function subset(c, w, first, last) {
  if (!first) return w.indices.slice(0, 2);
  const a = +first.slice(1).split("-")[0],
    b = +(last || first).slice(1).split("-")[0];
  const ids = w.indices.filter(
    (i, j, list) =>
      c.blocks[i].block[0] <= b &&
      (j === list.length - 1 || c.blocks[list[j + 1]].block[0] >= a),
  );
  check(ids.length <= 6, 400);
  check(ids.length || w.source === "tpr-chanting", 404);
  return ids;
}
function token(c, record, langs, script, id) {
  return (
    id +
    "." +
    digest(JSON.stringify([c.revision, record.work, langs, script, id])).slice(
      0,
      24,
    )
  );
}
async function evidence(
  c,
  store,
  record,
  langs,
  script,
  role = "root",
  cursor,
  limit = 32,
) {
  const { start, end, work } = record;
  const w = c.keys.get(work);
  check(w, 503);
  const requested = langs.filter((l) => w.languages.includes(l));
  const at = cursor?.split(".")[0];
  if (
    cursor &&
    (start ||
      !/^p[1-9]\d*-[1-9]\d*$/.test(at) ||
      cursor !== token(c, record, langs, script, at))
  )
    fail("cursor_changed", 409);
  let indices = subset(c, w, at || start, end);
  if (at && indices.length) {
    const first = w.indices.indexOf(indices[0]);
    indices = w.indices.slice(first, first + indices.length + 1);
  }
  const doc = await store.document(w, requested, script, indices);
  const i = at || start ? doc.ids.indexOf(at || start) : 0;
  const j = end
    ? doc.ids.indexOf(end)
    : start
      ? i
      : Math.min(i + limit - 1, doc.ids.length - 1);
  if (i < 0 || j < i) fail("unknown_passage", 404);
  if (j - i >= limit) fail("range_too_large", 413);
  const rows = doc.ids.slice(i, j + 1).map((id, k) => ({
    id,
    anchor: w.book + " " + id.slice(1).replace("-", ":"),
    text: Object.fromEntries(
      langs.map((l) => [
        l,
        (l === "pi" && script !== "latn"
          ? doc.scripts[script]
          : doc.texts[l])?.[i + k] || null,
      ]),
    ),
  }));
  const following = w.indices[w.indices.indexOf(indices.at(-1)) + 1];
  for (const row of rows) {
    row.digests = Object.fromEntries(
      Object.entries(row.text).map(([lang, text]) => [
        lang,
        text ? digest(text) : null,
      ]),
    );
  }
  const next =
    !start &&
    (doc.ids[j + 1] ||
      (following != null &&
        "p" + c.blocks[following].block.slice(0, 2).join("-")));
  return {
    role,
    work,
    source: w.source,
    script,
    rows,
    reader: link(work, rows[0].id, rows.at(-1).id, undefined, script),
    ...(next
      ? {
          truncated: true,
          continueAt: link(work, next, undefined, undefined, script),
          cursor: token(c, record, langs, script, next),
        }
      : {}),
    revisions: Object.fromEntries(
      langs.map((l) => [
        l,
        requested.includes(l)
          ? digest(JSON.stringify(rows.map((r) => [r.id, r.text[l]])))
          : null,
      ]),
    ),
    ...(record.state
      ? {
          review: record.state,
          edge: record.id,
          version: record.version,
          sourceHash: record.sourceHash,
          targetHash: record.targetHash,
        }
      : {}),
  };
}
function compare(lines, quote, fold = false) {
  const norm = (s) =>
    tokens(s.normalize("NFC"), fold ? "fold" : "exact")
      .map((w) => w.key)
      .join(" ");
  const phrase = norm(quote);
  check(phrase);
  const found = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]) continue;
    let body = "";
    for (let j = i; j < lines.length && lines[j]; j++) {
      body += (body ? " " : "") + lines[j];
      const target = " " + norm(body) + " ",
        needle = " " + phrase + " ";
      if (target.includes(needle)) {
        if (
          j === i ||
          !(" " + norm(lines.slice(i + 1, j + 1).join(" ")) + " ").includes(
            needle,
          )
        )
          found.push({
            first: i,
            last: j,
            exact: body.includes(quote),
            multiple: target.indexOf(needle) !== target.lastIndexOf(needle),
          });
        break;
      }
      if (norm(body).length > phrase.length + norm(lines[i]).length) break;
    }
  }
  const outcome =
    found.length > 1 || found[0]?.multiple
      ? "multiple"
      : found.length
        ? found[0].exact
          ? "exact"
          : "normalized_only"
        : lines.some((x) => !x)
          ? "unavailable"
          : "unverified";
  return { outcome, found };
}
async function verificationBody(request) {
  check(
    request.headers.get("content-type")?.split(";")[0] === "application/json" &&
      request.body,
  );
  const reader = request.body.getReader(),
    decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "",
    remaining = 8192;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      remaining -= value.length;
      if (remaining < 0) {
        await reader.cancel();
        fail("too_large");
      }
      text += decoder.decode(value, { stream: true });
    }
    const obj = JSON.parse(text + decoder.decode());
    check(obj && typeof obj === "object" && !Array.isArray(obj));
    return obj;
  } catch {
    fail("invalid_body");
  }
}
async function research(
  request,
  url,
  { c, store, read, shares, env, response },
) {
  const alias = env.TPR_ALIASES === "on" && aliases.exec(url.pathname);
  const op = pathRE.exec(url.pathname)?.[1];
  if (!alias && (!op || env.TPR_RESEARCH !== "on")) return;
  const verify = op === "verify";
  if (verify !== (request.method === "POST")) fail("method", 405);
  check(!verify || !url.search);
  const p = verify
    ? await verificationBody(request)
    : Object.fromEntries(url.searchParams);
  if (!verify) check(Object.keys(p).length === url.searchParams.size);
  const bounded = (body, ...args) => {
    if (
      op?.startsWith("research") &&
      new TextEncoder().encode(body).length > 65536
    )
      fail("response_too_large", 413);
    return response(body, ...args);
  };
  const json = (data, status = 200) =>
    bounded(
      JSON.stringify({ schema: 1, revision: c.revision, ...data }),
      "application/json",
      status,
    );
  if (op === "locate") {
    if (
      env.AGENT_LIMIT &&
      !(await env.AGENT_LIMIT.limit({ key: "research" })).success
    )
      fail("rate_limit", 429);
    return json(
      await require("./locate.cjs")(p, c, store, read, await graph(c, read)),
    );
  }
  allowed(
    p,
    alias
      ? []
      : op === "resolve"
        ? ["ref"]
        : [
            "ref",
            "url",
            "lang",
            "script",
            "include",
            "revision",
            ...(verify ? ["quote", "marks"] : ["cursor"]),
          ],
  );
  if (p.revision && p.revision !== c.revision) fail("release_changed", 409);
  check(alias || !!p.ref !== !!p.url);
  if (
    env.AGENT_LIMIT &&
    !(await env.AGENT_LIMIT.limit({ key: "research" })).success
  )
    fail("rate_limit", 429);
  let unit, route, selection;
  if (p.url) {
    let u;
    try {
      u = new URL(p.url);
    } catch {
      fail("invalid_url");
    }
    check(
      [origin, "https://palireader.org"].includes(u.origin) &&
        !u.username &&
        !u.password &&
        u.pathname.startsWith("/read/"),
    );
    route = parse(u, c.records);
    check(route);
    check(
      !route.edition ||
        (route.edition === "vri" && route.work.source === "epitaka-vri"),
    );
    const { work, from, to, options: q } = route;
    const last = q.sel?.split(",").at(-1).split(":")[0] || to || from;
    unit = {
      kind: "passage",
      id: work.key,
      work: work.key,
      start: from,
      end: last,
    };
    if (from && work.book === "Dhp") {
      const matches = Object.entries(await graph(c, read)).filter(
        ([, r]) => r.work === work.key && r.start === from && r.end === last,
      );
      if (matches.length === 1)
        unit = { kind: "verse", id: matches[0][0], ...matches[0][1] };
    }
  } else unit = await resolve(c, read, alias ? alias[1] : p.ref);
  if (unit.kind === "group")
    return json(
      op === "resolve" ? unit : { code: "choose_work", ...unit },
      op === "resolve" ? 200 : 409,
    );
  const { relations = [], ...identity } = unit;
  // Narrow alias and editorial rollouts without hiding existing reader URLs.
  const pilot = env.TPR_PILOT?.split(",").map((k) => k.trim());
  const eligible =
    !pilot || pilot.includes(unit.id) || pilot.includes(unit.work);
  if (alias && !eligible) fail("unresolved", 404);
  const edges = eligible && env.TPR_RELATIONS === "on" ? relations : [];
  if (alias) {
    const role = alias[2]?.toLowerCase();
    const options = role
      ? edges.filter(
          (e) => e.role === (role === "commentary" ? "gloss" : "story"),
        )
      : [unit];
    if (!options.length) fail("unreviewed", 404);
    if (options.length > 1)
      return json(
        {
          code: "ambiguous",
          choices: options.map((r) => link(r.work, r.start, r.end)),
        },
        409,
      );
    const r = options[0];
    return new Response(null, {
      status: 302,
      headers: {
        Location: link(r.work, r.start, r.end),
        "Cache-Control": "no-store",
      },
    });
  }
  if (op === "resolve") {
    if (unit.kind === "work") {
      // Existing callers require the original work object.
      url.searchParams.set("ref", unit.work);
      return;
    }
    if (unit.kind === "passage") await evidence(c, store, unit, ["pi"], "latn");
    return json({ ...identity, ...links(unit.work, unit.start, unit.end) });
  }
  const include = p.include?.split(",") || [];
  check(
    include.length <= 3 &&
      new Set(include).size === include.length &&
      include.every((x) => ["gloss", "story", "repetition"].includes(x)),
  );
  const lang = p.lang || route?.lang || route?.options.primary || "pi";
  const langs = [
    ...new Set(
      ["pi", lang, route?.options.primary, route?.options.secondary].filter(
        Boolean,
      ),
    ),
  ];
  const script = (p.script || route?.options.script || "latn").toLowerCase();
  check(
    scripts.includes(script) &&
      langs.length <= 3 &&
      langs.every((l) => l === "pi" || c.manifest.languages.includes(l)),
  );
  const w = c.keys.get(unit.work);
  if (route && langs.some((l) => !w.languages.includes(l)))
    fail("unsupported_language", 404);
  if (route && (route.options.sel || route.options.mark)) {
    check(langs.every((l) => w.languages.includes(l)));
    const local = route.options.sel
      ? route.options.sel
          .split(",")
          .every((part) => part.split(":")[3]?.startsWith("line-"))
      : route.options.src?.startsWith("line-");
    const indices = local ? subset(c, w, unit.start, unit.end) : w.indices;
    if (indices.length > 6) fail("range_too_large", 413);
    const doc = await store.document(w, langs, "latn", indices);
    selection = selected(
      doc,
      route,
      await publishedArchive(shares, doc, route),
      c.revision,
    );
  }
  const root = await evidence(
    c,
    store,
    unit,
    langs,
    script,
    w.book === "Dhp-a"
      ? "commentary"
      : w.source === "tpr-chanting"
        ? "chanting"
        : w.collection === "vol"
          ? "source"
          : "root",
    p.cursor,
    verify ? 100 : 32,
  );
  if (root.cursor && !verify) {
    const next = new URL(url.pathname + url.search, origin);
    next.searchParams.set("cursor", root.cursor);
    next.searchParams.set("revision", c.revision);
    root.next = next.href;
  }
  if (verify) {
    check(
      p.quote &&
        p.quote.length <= 2000 &&
        (!p.marks || ["fold", "exact"].includes(p.marks)) &&
        !p.include,
    );
    const lines = selection
      ? selection.spans.filter((s) => s.lang === lang)
      : root.rows;
    if (!lines.length) return json({ outcome: "unavailable" });
    const result = compare(
      lines.map((s) => (selection ? s.text : s.text[lang])),
      p.quote,
      p.marks === "fold",
    );
    return json({
      outcome: result.outcome,
      scope: selection?.reader || root.reader,
      matches: result.found.map((r) => [lines[r.first].id, lines[r.last].id]),
    });
  }
  const evidenceRows = [root],
    missing = [];
  let remaining = 32 - root.rows.length;
  for (const role of include) {
    const matches = edges.filter((e) => e.role === role);
    if (!matches.length) missing.push(role);
    if (matches.length > 8) fail("ambiguous", 409);
    for (const e of matches) {
      if (!remaining) fail("range_too_large", 413);
      const layer = await evidence(
        c,
        store,
        e,
        langs,
        script,
        role,
        undefined,
        remaining,
      );
      remaining -= layer.rows.length;
      evidenceRows.push(layer);
    }
  }
  const disclosure =
    "TPR published text. Translations may be AI-assisted. Cite the linked edition and revision. Redistribution rights are not inferred.";
  if (op.endsWith(".md"))
    return bounded(
      [
        "# " + unit.id,
        ...(root.next ? ["[Next page](" + root.next + ")"] : []),
        "Release " + c.revision,
        disclosure,
        ...(selection
          ? [
              "[Selection](" + selection.reader + ")",
              ...selection.spans.map((s) => s.lang + " · " + s.text),
            ]
          : []),
        ...evidenceRows.flatMap((e) => [
          "## [" + e.role + "](" + e.reader + ")",
          ...e.rows.map(
            (r) =>
              r.anchor +
              "\n\n" +
              Object.entries(r.text)
                .map(([l, t]) => l + " · " + (t || "[unavailable]"))
                .join("\n\n"),
          ),
        ]),
        ...missing.map((r) => "No reviewed " + r + " available."),
      ].join("\n\n"),
      "text/markdown",
    );
  return json({
    unit: identity,
    disclosure,
    selection,
    evidence: evidenceRows,
    missing,
  });
}
module.exports = { research, aliases, compare, resolve };
