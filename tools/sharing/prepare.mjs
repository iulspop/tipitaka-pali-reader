// Operator-only offline compiler. Inputs are an approved export of the reader
// and its immutable narration cache. No provider API or admission credentials.
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { audioByteLimit, digest, hash, stable, importPack } from "./catalog.mjs";
import { sentenceCuts } from "../audio/sentence-cuts.mjs";
import { documents, compatible } from "../audio/versions.mjs";
const check = (ok) => {
  if (!ok) throw Error("Incomplete or inconsistent review export");
};
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
function decode(bytes, format) {
  return execFileSync(
    "ffmpeg",
    [
      "-loglevel",
      "error",
      "-nostdin",
      "-protocol_whitelist",
      "pipe",
      "-f",
      format,
      "-i",
      "pipe:0",
      "-ac",
      "1",
      "-ar",
      "24000",
      "-f",
      "f32le",
      "pipe:1",
    ],
    { input: bytes, maxBuffer: 24000 * 4 * 120 },
  );
}
// Mirror compact_audio.dart. FFmpeg applies Ogg granule trimming and Opus pre-skip.
export function packetPCM(packet, count, words, decoder = decode) {
  const at = 964 + 4 * words;
  check(
    Number.isSafeInteger(count) &&
      count >= 480 &&
      Number.isSafeInteger(words) &&
      words >= 0 &&
      packet.length >= at + 4 &&
      packet.readUInt32LE() === count &&
      packet.toString("ascii", at, at + 4) === "OggS",
  );
  const floats = decoder(packet.subarray(at), "ogg");
  check(floats.length === count * 4);
  const pcm = Buffer.alloc(count * 2);
  for (let i = 0; i < count; i++) {
    const edge = Math.min(i, count - 1 - i);
    let v = floats.readFloatLE(i * 4) * 32768;
    if (edge < 240) {
      const raw = packet.readInt16LE(4 + 2 * (i < 240 ? i : 479 - edge));
      const weight =
        edge < 120 ? 1 : (1 + Math.cos((Math.PI * (edge - 120)) / 119)) / 2;
      v += weight * (raw - v);
    }
    check(Number.isFinite(v));
    pcm.writeInt16LE(
      Math.max(-32768, Math.min(32767, Math.sign(v) * Math.round(Math.abs(v)))),
      2 * i,
    );
  }
  return pcm;
}
export function masterPCM(bytes, lines, index) {
  const at = 4 + bytes.readUInt32BE();
  check(at > 4 && at < bytes.length && !((bytes.length - at) & 1));
  const times = JSON.parse(bytes.subarray(4, at).toString());
  check(
    Array.isArray(times) &&
      times.every(
        (t, i) => Number.isFinite(t) && t >= 0 && (!i || t >= times[i - 1]),
      ),
  );
  const pcm = bytes.subarray(at),
    cuts = sentenceCuts(
      pcm,
      times,
      lines.map((l) => l[3]),
    );
  check(Number.isSafeInteger(index) && index >= 0 && index < lines.length);
  return {
    pcm: pcm.subarray(cuts[index] * 2, cuts[index + 1] * 2),
    cut: cuts[index],
    decoded: pcm.length / 2,
    times,
  };
}
// This preview returns only in-memory bytes. Publication separately verifies
// the reviewer inputs and exact encoded output against the receipt.
export async function previewRecording(root, review, rows) {
  const { plan, version, manifest, map: mapHash, units, book } = review;
  const load = async (id) => {
    check(digest(id));
    const bytes = readFileSync(join(root, id));
    check((await hash(bytes)) === id);
    return bytes;
  };
  const index = read(join(root, "current.json"));
  check(
    compatible(index, plan).includes(version) &&
      documents(index, version)[plan] === manifest,
  );
  const entry = JSON.parse(await load(manifest)),
    map = JSON.parse(await load(mapHash));
  check(entry.edition === plan && map.plan === plan && entry.version === 2);
  const texts = JSON.parse(await load(plan));
  check(Array.isArray(texts) && texts.length === entry.entries.length);
  let compact;
  if (review.variant) {
    const variants = read(join(root, "compact.json"));
    check(variants.alternate?.[manifest] === review.variant);
    compact = JSON.parse(await load(review.variant));
    check(compact.edition === plan && compact.version === entry.version);
  }
  const chunks = [],
    cues = [],
    track = [];
  let total = 0;
  for (const { row, asset, packet } of units) {
    const r = rows[row];
    check(r && ["pi", "en"].includes(r.lang));
    const location = book + ":" + r.id.slice(1).replace("-", ":");
    const found = map.lines.filter((l) => l[1] === location && l[2] === r.lang);
    check(found.length === 1);
    const line = found[0],
      group = line[0],
      lines = map.lines.filter((l) => l[0] === group),
      ordinal = lines.indexOf(line);
    // The plan omits printed verse numbers. Keep those in the visible text.
    const spoken = texts[group]
      .slice(line[3], lines[ordinal + 1]?.[3])
      .trim()
      .normalize();
    const printed = r.text.trim().normalize();
    check(spoken === printed || spoken === printed.replace(/^\d+\.\s+/u, ""));
    const take = entry.entries[group]?.find((t) => t.asset === asset);
    check(take && digest(asset));
    let source = asset,
      part;
    if (packet) {
      const compressed =
        compact?.entries[group]?.find((t) => t.asset === asset) ?? take;
      const [id, count] = compressed.opus[ordinal];
      check(packet === id);
      source = id;
      const bytes = await load(id);
      part = {
        pcm: packetPCM(bytes, count, line[4].length),
        offsets: line[4].map((_, i) => bytes.readInt32LE(964 + 4 * i)),
        cut: 0,
        decoded: count,
      };
    } else part = masterPCM(await load(asset), lines, ordinal);
    chunks.push(part.pcm);
    const start = total;
    total += part.pcm.length / 2;
    check(total * 2 + 44 <= audioByteLimit);
    // Source offsets are UTF-16. Only attach a word layer if every
    // boundary agrees with the printed text and decoded media clock.
    const breaks = new Set(
      Array.from(
        new Intl.Segmenter("und", { granularity: "grapheme" }).segment(r.text),
        (g) => g.index,
      ),
    );
    breaks.add(r.text.length);
    const words = line[4].map(([k, left, right], i) => {
      const offset =
        part.offsets?.[i] ??
        Math.round(part.times[line[3] + k] * 24000) - part.cut;
      return [start + Math.max(0, offset), left, right];
    });
    const valid = words.every(
      ([t, l, h], i) =>
        Number.isSafeInteger(t) &&
        t < total &&
        (!i || (t > words[i - 1][0] && l >= words[i - 1][2])) &&
        l < h &&
        breaks.has(l) &&
        breaks.has(h) &&
        r.text.slice(l, h).normalize() ===
          texts[group]
            .slice(line[3] + line[4][i][0], line[3] + line[4][i][0] + h - l)
            .normalize(),
    );
    track.push(valid ? words : []);
    cues.push({
      row,
      group,
      source,
      start,
      end: total,
      cut: part.cut,
      decoded: part.decoded,
    });
  }
  check(total > 0);
  const dir = mkdtempSync(join(tmpdir(), "tpr-approved-"));
  try {
    const out = join(dir, "clip.mp3");
    execFileSync(
      "ffmpeg",
      [
        "-nostdin",
        "-loglevel",
        "error",
        "-f",
        "s16le",
        "-ar",
        "24000",
        "-ac",
        "1",
        "-i",
        "pipe:0",
        "-map_metadata",
        "-1",
        "-codec:a",
        "libmp3lame",
        "-b:a",
        "64k",
        out,
      ],
      { input: Buffer.concat(chunks) },
    );
    const bytes = readFileSync(out);
    const decoded = execFileSync(
      "ffmpeg",
      [
        "-nostdin",
        "-loglevel",
        "error",
        "-i",
        out,
        "-ac",
        "1",
        "-ar",
        "24000",
        "-f",
        "s16le",
        "pipe:1",
      ],
      { maxBuffer: 4e6 },
    );
    check(decoded.length === total * 2);
    const sha = await hash(bytes);

    return {
      bytes,
      track,
      spec: {
        plan,
        version,
        manifest,
        map: mapHash,
        cues,
        rate: 24000,
        samples: total,
        size: bytes.length,
        sha,
      },
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
export async function prepare(root, out, { reviewOnly = false } = {}) {
  const {
    source,
    selection,
    receipt,
    pack,
    recording: approved,
  } = read(join(root, "review.json"));
  check(
    digest(source) &&
      (reviewOnly || (receipt.source === source && pack.rights.text === true)),
  );
  const raw = readFileSync(join(root, source));
  check((await hash(raw)) === source);
  const doc = JSON.parse(raw);
  check(
    (doc.key === pack.work && doc.book === approved?.book) ||
      (!approved && doc.key === pack.work),
  );
  const rows = selection.map(({ id, lang }) => {
    const i = doc.ids.indexOf(id);
    check(i >= 0 && doc.texts[lang]?.[i]);
    return {
      id,
      lang,
      text: doc.texts[lang][i],
      revision: doc.revisions[lang],
    };
  });
  const manifest = { ...pack, rows },
    assets = {};
  let track;
  if (approved) {
    check(
      reviewOnly ||
        (pack.rights.hosted === true &&
          receipt.recording === approved.approvedOutput),
    );
    const {
      spec,
      bytes,
      track: timing,
    } = await previewRecording(root, approved, rows);
    track = timing;
    check(reviewOnly || spec.sha === approved.approvedOutput);
    assets.audio = bytes;
    manifest.audio = { ...pack.audio, ...spec };
  } else check(!pack.audio);
  if (pack.poster) {
    check(
      digest(pack.poster.sha) &&
        (reviewOnly || receipt.poster === pack.poster.sha),
    );
    assets.poster = readFileSync(join(root, pack.poster.sha));
    check((await hash(assets.poster)) === pack.poster.sha);
    const dimensions = execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-f",
        "mjpeg",
        "-i",
        "pipe:0",
        "-show_entries",
        "stream=width,height",
        "-of",
        "csv=p=0",
      ],
      { input: assets.poster },
    )
      .toString()
      .trim();
    check(dimensions === "1200,630");
  }
  const definition = await hash(stable(manifest));
  if (reviewOnly) {
    // A draft contains hashes and private material only. Never turn a preview into an approval.
    mkdirSync(out, { mode: 0o700 });
    const save = (name, bytes) =>
      writeFileSync(join(out, name), bytes, { mode: 0o600, flag: "wx" });
    const context = rows.map((r) => {
      const i = doc.ids.indexOf(r.id),
        layer = doc.texts[r.lang];
      return {
        ...r,
        before: layer[i - 1] ?? null,
        after: layer[i + 1] ?? null,
      };
    });
    save(
      "candidate.json",
      JSON.stringify(
        {
          status: "unreviewed",
          source,
          definition,
          recording: manifest.audio?.sha,
          poster: manifest.poster?.sha,
          manifest,
          context,
          track,
        },
        null,
        2,
      ),
    );
    if (assets.audio) save("candidate.mp3", assets.audio);
    if (assets.poster) save("candidate.jpg", assets.poster);
    return definition;
  }
  check(definition === receipt.definition);
  mkdirSync(out, { mode: 0o700 });
  mkdirSync(join(out, "source"), { mode: 0o700 });
  const sql = (v) => "'" + v.replaceAll("'", "''") + "'";
  const template = await importPack(
    {
      prepare: (query) => ({
        bind: (...args) => ({
          run: () => {
            writeFileSync(
              join(out, "review.sql"),
              query.replace(/\?/g, () => sql(args.shift())) + ";\n",
              { mode: 0o600, flag: "wx" },
            );
          },
        }),
      }),
    },
    {
      put: (key, bytes) =>
        writeFileSync(join(out, key), bytes, { mode: 0o600 }),
    },
    manifest,
    receipt,
    assets,
  );
  if (track)
    writeFileSync(
      join(out, "word-track.sql"),
      `INSERT OR IGNORE INTO word_tracks(template,audio,words) VALUES(${sql(template)},${sql(manifest.audio.sha)},${sql(JSON.stringify(track))});\n`,
      { mode: 0o600, flag: "wx" },
    );
  return template;
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const args = process.argv.slice(2);
  const reviewOnly = args[0] === "--review";
  if (reviewOnly) args.shift();
  if (args.length !== 2)
    throw Error("Expected [--review] INPUT NEW_OUTPUT_DIRECTORY");
  console.log(
    reviewOnly ? "Private unreviewed draft" : "Private review package",
    await prepare(args[0], args[1], { reviewOnly }),
  );
}
