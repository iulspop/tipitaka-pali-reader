export const hash = async (value) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        typeof value === "string" ? new TextEncoder().encode(value) : value,
      ),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
export const stable = (x) =>
  Array.isArray(x)
    ? "[" + x.map(stable).join(",") + "]"
    : x && typeof x === "object"
      ? "{" +
        Object.keys(x)
          .sort()
          .map((k) => JSON.stringify(k) + ":" + stable(x[k]))
          .join(",") +
        "}"
      : JSON.stringify(x);
export const validWork = (s) =>
  typeof s === "string" &&
  /^(?:(?:chanting|vol)\/)?[a-z0-9][a-z0-9_.~-]{0,169}$/.test(s);
export const digest = (s) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const positive = (n) => Number.isSafeInteger(n) && n > 0;
function check(ok) {
  if (!ok) throw new Error("Unverified publication manifest");
}
function strings(obj, keys) {
  check(
    keys.every(
      (k) =>
        typeof obj[k] === "string" && obj[k].trim() && obj[k].length <= 1000,
    ),
  );
}
// The Worker holds the source, cropped PCM, WAV and JSON/base64 preview
// concurrently. Bound resident media, independently of the speaking speed.
export const audioByteLimit = 10 * 1024 * 1024;
export function verify(p) {
  strings(p, [
    "title",
    "credit",
    "edition",
    "script",
    "disclosure",
    "pack",
    "review",
    "work",
  ]);
  check(
    validWork(p.work) &&
      p.edition === (p.work.startsWith("chanting/") ? "tpr-chanting" : "vri") &&
      p.script === "Latn" &&
      p.rights.text === true,
  );
  check(stable(p).length <= 60000);
  if (p.audio) check(p.rights.unbrandedHosting === true);
  check(p.rows.length > 0 && p.rows.length <= 32);
  const ids = new Set();
  let last = -1;
  for (const r of p.rows) {
    strings(r, ["id", "lang", "revision"]);
    check(
      typeof r.text === "string" &&
        r.text.trim() &&
        r.text.length <= (p.reading ? 12000 : 1000),
    );
    check(
      /^p[1-9]\d{0,7}-[1-9]\d{0,5}$/.test(r.id) &&
        /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/.test(r.lang) &&
        /^(?:(?:line-)?[a-f0-9]{40}|[a-f0-9]{64})$/.test(r.revision),
    );
    const [para, line] = r.id.slice(1).split("-").map(Number),
      pos = para * 1000000 + line;
    check(Number.isSafeInteger(pos) && line < 1000000 && pos >= last);
    last = pos;
    check(!ids.has(r.id + ":" + r.lang));
    ids.add(r.id + ":" + r.lang);
  }
  check(new Set(p.rows.map((r) => r.lang).filter((l) => l !== "pi")).size <= 2);
  check(contextURL(p).searchParams.has("sel"));
  if (p.poster) {
    check(
      p.rights.card === true &&
        p.rights.art === true &&
        p.rights.font === true &&
        digest(p.poster.sha) &&
        positive(p.poster.size) &&
        p.poster.size <= 300000 &&
        p.poster.width === 1200 &&
        p.poster.height === 630,
    );
    strings(p.poster, ["renderer", "font", "alt"]);
  }
  if (!p.audio) return;
  const a = p.audio;
  strings(a, ["plan", "voice", "model", "recorded", "providerPlan"]);
  check(
    p.rights.hosted === true &&
      digest(a.sha) &&
      positive(a.size) &&
      a.size <= audioByteLimit &&
      [24000, 48000].includes(a.rate) &&
      positive(a.samples) &&
      (a.format !== "wav" || a.samples * 2 + 44 === a.size) &&
      a.cues.length > 0 &&
      a.cues.length <= p.rows.length,
  );
  let end = 0,
    row = -1;
  for (const c of a.cues) {
    check(
      Number.isInteger(c.row) &&
        c.row > row &&
        ["pi", "en"].includes(p.rows[c.row]?.lang) &&
        Number.isInteger(c.group) &&
        c.group >= 0 &&
        digest(c.source) &&
        (c.plan === undefined || digest(c.plan)) &&
        Number.isInteger(c.start) &&
        c.start >= end &&
        positive(c.end) &&
        c.end > c.start &&
        c.end <= a.samples &&
        Number.isInteger(c.cut) &&
        c.cut >= 0 &&
        c.cut + c.end - c.start <= c.decoded,
    );
    row = c.row;
    end = c.end;
  }
  check(end === a.samples);
}
// Send only playback times and character bounds to the page. Never include
// the voice, provider, private recording IDs or editorial receipt.
export function playbackCues(a, track) {
  return a.cues.map(({ row, start, end }, i) => [
    row,
    start / a.rate,
    end / a.rate,
    (track?.[i] ?? []).map(([time, lo, hi]) => [time / a.rate, lo, hi]),
  ]);
}
export function ranges(p) {
  return p.rows.map(({ id, lang, text, revision }) => ({
    id,
    lang,
    revision,
    start: 0,
    end: [...(revision.startsWith("line-") ? text : text.normalize("NFC"))]
      .length,
  }));
}
export function definition(p, kind) {
  return {
    work: p.work,
    edition: p.edition,
    ranges: ranges(p),
    script: p.script,
    theme: "midnight-v1",
    kind,
    ...(p.reading ? { reading: p.reading } : {}),
    spoken:
      kind === "clip" && p.audio
        ? [...new Set(p.audio.cues.map((c) => p.rows[c.row].lang))]
        : [],
  };
}
export function contextURL(p) {
  const u = new URL("/read/" + p.work, "https://tipitakapalireader.org");
  u.hash = p.rows[0].id;
  u.searchParams.set("from", u.hash.slice(1));
  const langs = [
    ...new Set(p.rows.map((r) => r.lang).filter((l) => l !== "pi")),
  ];
  langs.forEach((l, i) => u.searchParams.set(i ? "secondary" : "primary", l));
  u.searchParams.set(
    "sel",
    ranges(p)
      .map((r) => [r.id, r.lang, "0-" + r.end, r.revision].join(":"))
      .join(","),
  );
  u.searchParams.set("via", "clip");
  if (u.href.length > 4096) u.searchParams.delete("sel");
  return u;
}
export async function importPack(db, bucket, manifest, receipt, assets) {
  verify(manifest);
  strings(receipt, [
    "reviewer",
    "date",
    "evidence",
    "contributors",
    "context",
    "pronunciation",
  ]);
  for (const name of ["poster", "audio"]) {
    const spec = manifest[name];
    if (!spec) continue;
    const bytes = assets[name];
    check(bytes?.byteLength === spec.size && (await hash(bytes)) === spec.sha);
    await bucket.put("source/" + spec.sha, bytes);
  }
  const body = stable(manifest),
    id = await hash(body);
  await db
    .prepare(
      "INSERT OR IGNORE INTO templates(digest,work,manifest,receipt) VALUES(?,?,?,?)",
    )
    .bind(id, manifest.work, body, stable(receipt))
    .run();
  return id;
}
