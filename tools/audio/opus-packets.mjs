import { sentenceCuts } from "./sentence-cuts.mjs";

// Input is a verified PCM group or a growing snapshot of its first lines.
// A partial last line lacks a quiet cut. Never packetize it until the
// timestamp and entire quiet-point search window are available.
export function sentencePackets(
  encode,
  pcm,
  times,
  lines,
  { partial = false, from = 0, boundaries, shift = 0 } = {},
) {
  let count = lines.length;
  if (partial) {
    count = 0;
    while (count + 1 < lines.length) {
      const next = lines[count + 1][3];
      if (
        next >= times.length ||
        Math.round(times[next] * 24000) + 7440 >= pcm.length / 2
      )
        break;
      count++;
    }
  }
  if (!Number.isInteger(from) || from < 0 || from > count)
    throw Error("Invalid packet cursor");
  if (count === from) return [];
  if (
    boundaries &&
    (partial ||
      boundaries.length !== count + 1 ||
      boundaries[0] !== 0 ||
      boundaries.at(-1) * 2 !== pcm.length ||
      boundaries.some(
        (c, i) =>
          !Number.isSafeInteger(c) || (i && c - boundaries[i - 1] < 480),
      ))
  )
    throw Error("Invalid adjusted boundaries");
  const cuts =
    boundaries ??
    sentenceCuts(
      pcm,
      times,
      lines.slice(0, count + (partial ? 1 : 0)).map((l) => l[3]),
    );
  const result = [];
  for (let j = from; j < count; j++) {
    const [, , lang, base, words] = lines[j];
    const start = cuts[j],
      end = cuts[j + 1],
      piece = pcm.subarray(2 * start, 2 * end);
    const ogg = encode(piece);
    const at = 964 + 4 * words.length;
    const bytes = new Uint8Array(at + ogg.length),
      view = new DataView(bytes.buffer);
    view.setUint32(0, end - start, true);
    bytes.set(piece.subarray(0, 480), 4);
    bytes.set(piece.subarray(-480), 484);
    let previous = -Infinity;
    for (const [i, [k]] of words.entries()) {
      const sample = Math.round(times[base + k] * 24000) - start - shift;
      if (
        !Number.isSafeInteger(sample) ||
        sample < previous ||
        Math.abs(sample) > 2147483647
      )
        throw Error("Invalid word timing");
      view.setInt32(964 + i * 4, sample, true);
      previous = sample;
    }
    bytes.set(ogg, at);
    result.push({ lang, samples: end - start, bytes });
  }
  return result;
}
