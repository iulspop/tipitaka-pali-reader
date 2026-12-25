import { spokenLine } from "./spoken.mjs";
import { gunzipSync } from "node:zlib";
import { Buffer } from "node:buffer";
import { sentenceCuts } from "../audio/sentence-cuts.mjs";
import {
  audioByteLimit,
  digest,
  hash,
  verify,
  definition,
  stable,
  playbackCues,
} from "./catalog.mjs";

const rate = 24000;
function wav(chunks, samples) {
  const h = Buffer.alloc(44);
  h.write("RIFF");
  h.writeUInt32LE(36 + samples * 2, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(samples * 2, 40);
  return Buffer.concat([h, ...chunks]);
}
// Only read publicly committed masters. A missing group can be requested by
// the editor through the normal reader queue. No share endpoint admits jobs.
export async function narration(assets, source, get = fetch) {
  const { pack } = source;
  const key = (await hash(pack.work)).slice(0, 2);
  const shard = await assets.fetch(
    new Request(
      "https://tipitakapalireader.org/routing/narration/" + key + ".bin",
    ),
  );
  if (!shard.ok) return null;
  const data = JSON.parse(gunzipSync(Buffer.from(await shard.arrayBuffer())));
  const record = data[pack.work];
  if (!Array.isArray(record)) return null;
  const plans = typeof record[0] === "string" ? [record] : record;
  const units = [];
  const wanted = new Map();
  for (const [row, r] of pack.rows.entries()) {
    if (!["pi", "en"].includes(r.lang) || source.rubrics?.includes(r.id))
      continue;
    const { text, words } = spokenLine(r.text, pack.edition === "tpr-chanting");
    if (!words.length) continue;
    const fingerprint = (await hash(text.trim().normalize())).slice(0, 32);
    let found = false;
    for (const [plan, groups] of plans) {
      if (!digest(plan)) throw Error("Invalid plan");
      const matches = ([id, lang, , marker]) =>
        id === r.id && lang === r.lang && marker === fingerprint;
      const g = groups.findIndex((lines) => lines.some(matches));
      if (g < 0) continue;
      const i = groups[g].findIndex(matches);
      const at = groups[g][i][2];
      units.push({ row, plan, groups, g, i, at, words });
      if (!wanted.has(plan))
        wanted.set(plan, {
          length: groups.length,
          ids: new Set(),
          takes: new Map(),
        });
      wanted.get(plan).ids.add(g);
      found = true;
      break;
    }
    if (!found) return null;
  }
  if (!units.length) return { noSpeech: true };
  const plan = units[0].plan;
  const read = (url) =>
    get("https://tpr-audio.polyanova.workers.dev/v2/" + url, {
      signal: AbortSignal.timeout(8000),
      redirect: "manual",
    });
  async function asset(id) {
    if (!digest(id)) throw Error("Unknown recording");
    const res = await read("assets/" + id);
    if (!res.ok || Number(res.headers.get("content-length")) > 10000000)
      throw Error("Missing recording");
    const bytes = Buffer.from(await res.arrayBuffer());
    if ((await hash(bytes)) !== id) throw Error("Wrong recording");
    return bytes;
  }
  const jobs = [];
  for (const [plan, { length, ids, takes }] of wanted) {
    const sel = await read("documents/" + plan + "?layers=1");
    if (!sel.ok && sel.status !== 404) throw Error("Narration unavailable");

    if (sel.ok) {
      const { manifest, fallbacks = [] } = await sel.json();
      for (const revision of [manifest, ...fallbacks]) {
        const doc = JSON.parse(await asset(revision));
        if (
          doc.version !== 2 ||
          doc.edition !== plan ||
          doc.entries.length !== length
        )
          throw Error("Invalid edition");
        for (const g of ids) {
          const take = doc.entries[g]?.[0];
          if (!takes.has(g) && take) takes.set(g, take.asset);
        }
        if (takes.size === ids.size) break;
      }
    }
    const missing = [...ids].filter((g) => !takes.has(g));
    if (missing.length) jobs.push({ plan, groups: missing });
  }
  if (jobs.length) return { pending: jobs.length === 1 ? jobs[0] : { jobs } };
  const chunks = [],
    cues = [],
    track = [];
  let samples = 0,
    current;
  for (const {
    row,
    plan: sourcePlan,
    groups,
    g,
    i,
    at,
    words: bounds,
  } of units) {
    const id = wanted.get(sourcePlan).takes.get(g);
    if (current?.g !== g || current.plan !== sourcePlan) {
      const master = await asset(id),
        offset = 4 + master.readUInt32BE();
      if (offset <= 4 || offset >= master.length) throw Error("Invalid timing");
      const times = JSON.parse(master.subarray(4, offset)),
        pcm = master.subarray(offset);
      if (
        !Array.isArray(times) ||
        !times.every(
          (t, j) => Number.isFinite(t) && t >= 0 && (!j || t >= times[j - 1]),
        )
      )
        throw Error("Invalid clock");
      current = {
        plan: sourcePlan,
        g,
        pcm,
        times,
        cuts: sentenceCuts(
          pcm,
          times,
          groups[g].map((l) => l[2]),
        ),
      };
    }
    const { pcm, times, cuts } = current,
      cut = cuts[i],
      start = samples;
    samples += cuts[i + 1] - cut;
    if (44 + samples * 2 > audioByteLimit) return { tooLong: true };
    chunks.push(Buffer.from(pcm.subarray(cut * 2, cuts[i + 1] * 2)));
    cues.push({
      row,
      group: g,
      ...(sourcePlan === plan ? {} : { plan: sourcePlan }),
      source: id,
      start,
      end: samples,
      cut,
      decoded: pcm.length / 2,
    });
    const words = [];
    for (const [offset, lo, hi] of bounds) {
      const t =
        start + Math.max(0, Math.round(times[at + offset] * rate) - cut);
      if (t < samples && t > (words.at(-1)?.[0] ?? -1)) words.push([t, lo, hi]);
    }
    track.push(words);
  }
  const bytes = wav(chunks, samples);
  const audio = {
    format: "wav",
    sha: await hash(bytes),
    size: bytes.length,
    plan,
    rate,
    samples,
    cues,
    voice: "George",
    model: "reader-v2",
    recorded: "master-" + cues[0].source,
    providerPlan: "paid",
  };
  const recorded = {
    ...pack,
    audio,
    review: "public-george-excerpt-v1",
    rights: {
      text: true,
      hosted: true,
      unbrandedHosting: true,
      download: true,
      redistribution: true,
    },
  };
  verify(recorded);
  const request = definition(recorded, "clip");
  const choice = {
    title: pack.title,
    credit: pack.credit,
    disclosure: pack.disclosure,
    rows: pack.rows,
    previous: source.previous,
    next: source.next,
    revision: await hash(stable(recorded)),
    request,
    seconds: samples / rate,
    cues: playbackCues(audio, track),
    spokenLabel: request.spoken
      .map((l) => (l === "pi" ? "Pāḷi" : "English"))
      .join(" + "),
  };
  return { pack: recorded, choice, bytes, track };
}
