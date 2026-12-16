import { sentenceCuts } from "./sentence-cuts.mjs";

// Redistribute samples between adjacent lines from a single performance.
// Keep both the onset and a margin of room tone with the following line.
// A deep null in a consonant is not a sustained pause.
function quietGap(samples, anchor, left, right, recovery = false) {
  const frame = 120; // 5 ms at 24 kHz
  // A timestamp can fall well inside the next word. Only search farther
  // back if the normal search failed and the splice is in audible speech.
  const from = Math.max(left, anchor - (recovery ? 14400 : 7200));
  const until = Math.min(right, anchor + 7200);
  let winner = anchor,
    score = Infinity,
    run = 0;
  for (let k = from; k + frame <= until; k += frame) {
    let energy = 0,
      peak = 0;
    for (let i = k; i < k + frame; i++) {
      const x = samples.getInt16(2 * i, true);
      energy += x * x;
      peak = Math.max(peak, Math.abs(x));
    }
    if (energy <= frame * 40 * 40 && peak <= 180) run++;
    else run = 0;
    // Keep existing room tone when the original join already has at
    // least 40 ms of uninterrupted quiet on each side.
    if (
      !recovery &&
      k + frame - run * frame <= anchor - 960 &&
      k + frame >= anchor + 960
    )
      return anchor;
    if (run < (recovery ? 24 : 8)) continue;
    // Up to 80 ms of clean audio per side. Once there is enough
    // clearance, prefer the closest valid position to preserve cadence.
    const margin = Math.min(16, run / 2) * frame;
    const p = Math.max(
      k + frame - run * frame + margin,
      Math.min(k + frame - margin, anchor),
    );
    const cost = Math.abs(p - anchor) - 4 * margin;
    if (cost < score) {
      winner = p;
      score = cost;
    }
  }
  if (winner === anchor) {
    if (
      !recovery &&
      score === Infinity &&
      anchor >= 240 &&
      anchor + 240 <= samples.byteLength / 2
    ) {
      // A 20 ms window above roughly -45 dBFS warrants a second pass.
      let energy = 0;
      for (let i = anchor - 240; i < anchor + 240; i++)
        energy += samples.getInt16(i * 2, true) ** 2;
      if (energy > 480 * 184 ** 2)
        return quietGap(samples, anchor, left, right, true);
    }
    return winner;
  }
  // Prefer a near-zero splice to avoid a click when a language is muted.
  let best = Infinity,
    cut = winner;
  for (let k = winner - 24; k <= winner + 24; k++) {
    const value =
      Math.abs(samples.getInt16(2 * k, true)) +
      Math.abs(samples.getInt16(2 * k - 2, true));
    if (value < best) {
      best = value;
      cut = k;
    }
  }
  return cut;
}

// Input groups must be contiguous, ordered and hash-verified. Process one
// performance at a time. Never borrow samples from an edit or unrelated take.
export function performanceCuts(groups) {
  const size = groups.reduce((n, g) => n + g.pcm.length, 0);
  const pcm = new Uint8Array(size),
    spans = [];
  let at = 0;
  for (const [i, g] of groups.entries()) {
    if (
      i &&
      (g.index !== groups[i - 1].index + 1 ||
        !g.audio ||
        !g.input ||
        g.audio !== groups[0].audio ||
        g.input !== groups[0].input)
    )
      throw Error("Unrelated performance");
    const old = sentenceCuts(
      g.pcm,
      g.times,
      g.lines.map((l) => l[3]),
    );
    pcm.set(g.pcm, at * 2);
    for (const [j, line] of g.lines.entries()) {
      const [, , lang, base, words] = line;
      const last = words.at(-1);
      const lastWord = at + Math.round(g.times[base + last[0]] * 24000);
      // The stored map contains character starts only. Use the final
      // character as a conservative lower bound, never as a proven end.
      const finalIndex = base + last[0] + last[2] - last[1] - 1;
      const finalChar = at + Math.round(g.times[finalIndex] * 24000);
      if (!Number.isSafeInteger(finalChar) || finalChar < lastWord)
        throw Error("Missing final character");
      const firstWord = at + Math.round(g.times[base + words[0][0]] * 24000);
      if (!Number.isSafeInteger(lastWord) || !Number.isSafeInteger(firstWord))
        throw Error("Missing word");
      spans.push({
        group: i,
        line: j,
        lang,
        origin: at,
        start: at + old[j],
        end: at + old[j + 1],
        firstWord,
        lastWord,
        finalChar,
      });
    }
    at += g.pcm.length / 2;
  }
  const samples = new DataView(pcm.buffer);
  const cuts = [0];
  for (let i = 1; i < spans.length; i++) {
    const a = spans[i - 1],
      b = spans[i];
    const left = Math.max(cuts.at(-1) + 480, a.finalChar + 240);
    const right = Math.min(b.end - 480, b.firstWord);
    const cut =
      a.lang === b.lang ? b.start : quietGap(samples, b.start, left, right);
    cuts.push(cut);
  }
  cuts.push(size / 2);
  // Store relative offsets against the original group timeline. The encoder
  // subtracts the adjusted start from every word, preserving exact positions.
  let ordinal = 0;
  const adjusted = groups.map((g, i) => {
    const origin = spans[ordinal].origin;
    const start = cuts[ordinal];
    const local = cuts
      .slice(ordinal, ordinal + g.lines.length + 1)
      .map((n) => n - start);
    ordinal += g.lines.length;
    return {
      ...g,
      pcm: pcm.subarray(2 * start, 2 * cuts[ordinal]),
      cuts: local,
      shift: start - origin,
    };
  });
  return { pcm, spans, cuts, adjusted };
}
