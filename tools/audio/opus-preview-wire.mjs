// Preview packets are provisional. They live only in the existing bounded
// scheduler window. Never use the receipt or attempt token in an asset URL.
import { loadMap } from "./publication.mjs";
import { sentencePackets } from "./opus-packets.mjs";
import { encoderFor } from "./opus-publication.mjs";

export const previewType = "application/x-tpr-opus";
const encode = (value) => new TextEncoder().encode(JSON.stringify(value));
const u32 = (n) => {
  const data = new Uint8Array(4);
  new DataView(data.buffer).setUint32(0, n);
  return data;
};
const digest = async (bytes) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");

export async function previewEncoder(env, id, batch, groups) {
  const release = await (
    await env.AUDIO.get("private/timings/current")
  )?.json();
  if (!release) return null;
  const map = await loadMap(env.AUDIO, release.id, id, batch.start, batch.end, {
    includeVariants: false,
  });
  const parts = new Map();
  let at = 0;
  for (const [i, g] of groups.entries()) {
    parts.set(at + "-" + g.length, map.rows[i]);
    at += g.length + 2;
  }
  const encodeOpus = encoderFor(env);
  // earlyGroups appends PCM and timestamps. Only reuse completed cuts
  // within this attempt and group, never across different performances.
  let priorPart,
    prior = [];
  return async (part, body, partial) => {
    const end = 4 + new DataView(body.buffer, body.byteOffset).getUint32(0);
    const times = JSON.parse(new TextDecoder().decode(body.subarray(4, end)));
    if (part !== priorPart) prior = [];
    const added = sentencePackets(
      encodeOpus,
      body.subarray(end),
      times,
      parts.get(part),
      { partial, from: prior.length },
    );
    const packets = prior.concat(added);
    priorPart = part;
    prior = partial ? packets : [];
    if (!packets.length) return null;
    const index = [];
    for (const p of packets)
      index.push([p.lang, p.bytes.length, (p.hash ??= await digest(p.bytes))]);
    const header = encode(index);
    return new Blob([
      body,
      u32(header.length),
      header,
      ...packets.map((p) => p.bytes),
    ]);
  };
}

export function splitPreview(buffer, raw) {
  if (!raw) return { bytes: buffer };
  const size = Number(raw);
  if (!Number.isSafeInteger(size) || size < 4 || size + 4 >= buffer.byteLength)
    throw Error("Invalid packet header");
  const end = size + 4 + new DataView(buffer).getUint32(size);
  const index = JSON.parse(
    new TextDecoder().decode(new Uint8Array(buffer, size + 4, end - size - 4)),
  );
  let at = end;
  const packets = index.map(([lang, n, hash]) => {
    if (
      !["pi", "en"].includes(lang) ||
      !Number.isSafeInteger(n) ||
      n <= 964 ||
      !/^[a-f0-9]{64}$/.test(hash)
    )
      throw Error("Invalid packet");
    const bytes = buffer.slice(at, at + n);
    at += n;
    return { lang, bytes, hash };
  });
  if (at !== buffer.byteLength) throw Error("Incomplete preview");
  return { bytes: buffer.slice(0, size), packets };
}

export function opusResponse(entry, mode, cursor) {
  if (!entry.packets || !["pi", "en", "both"].includes(mode)) return null;
  const audio = entry.packets.filter((p) => mode === "both" || p.lang === mode);
  if (!audio.length) return null;
  if (
    !Number.isSafeInteger(cursor) ||
    cursor < 0 ||
    cursor > audio.length ||
    (cursor === audio.length && entry.prefix)
  )
    return null;
  const next = audio.slice(cursor, cursor + 2);
  const last = cursor + next.length === audio.length;
  const header = encode({
    // The client verifies the entire shared prefix before appending a delta.
    previous: audio.slice(0, cursor).map((p) => p.hash),
    packets: next.map((p) => [p.hash, p.bytes.byteLength]),
    after: last ? entry.bytes.byteLength : 0,
    done: last && !entry.prefix,
  });
  return new Response(
    new Blob([u32(header.length), header, ...next.map((p) => p.bytes)]),
    { headers: { "Content-Type": previewType } },
  );
}
