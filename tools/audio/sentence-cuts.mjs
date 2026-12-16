// Keep delivery boundaries sample-identical to GeorgeRecording._ in
// lib/reader/george.dart. Inputs are UTF-16 positions in the exact take.
export function sentenceCuts(pcm, times, offsets) {
  const length = pcm.byteLength / 2;
  const samples = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  if (!Number.isInteger(length) || !length || offsets[0] !== 0)
    throw Error("Invalid speech group");
  const sample = (i) => Math.round(times[i] * 24000);
  const cuts = [0];
  for (let i = 0; i < offsets.length; i++) {
    const at = offsets[i + 1];
    let right = length;
    if (at !== undefined) {
      if (!Number.isInteger(at) || at <= offsets[i] + 2 || at >= times.length)
        throw Error("Invalid passage offset");
      const mid = Math.floor((sample(at - 2) + sample(at)) / 2);
      if (!Number.isSafeInteger(mid) || mid < 0 || mid >= length)
        throw Error("Invalid passage timing");
      let best = Infinity;
      for (let k = mid - 7200; k <= mid + 7200; k += 120) {
        if (k <= cuts[i] + 240 || k >= length - 240) continue;
        let energy = 0;
        for (let j = k - 240; j < k + 240; j += 4)
          energy += Math.abs(samples.getInt16(2 * j, true));
        const score = energy + Math.abs(mid - k) * 0.15;
        if (score < best) {
          best = score;
          right = k;
        }
      }
    }
    if (!(
      right > cuts[i] &&
      sample(offsets[i]) >= 0 &&
      sample(offsets[i]) < right
    ))
      throw Error("Invalid passage range");
    cuts.push(right);
  }
  return cuts;
}
