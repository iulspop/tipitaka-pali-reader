// Keep the source sample count and two 10 ms
// PCM edges alongside each independently encoded 24 kHz mono Ogg file.
import { execFileSync } from "node:child_process";
import { DEFAULT_OPUS_BITRATE } from "./opus-encoder.mjs";
export function encodePreview(pcm) {
  const edge = 240 * 2;
  if (pcm.length % 2 || pcm.length < edge * 2)
    throw Error("Invalid PCM length");
  const opus = execFileSync(
    "ffmpeg",
    [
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
      "-c:a",
      "libopus",
      "-fflags",
      "+bitexact",
      "-flags:a",
      "+bitexact",
      "-b:a",
      String(DEFAULT_OPUS_BITRATE),
      "-f",
      "opus",
      "pipe:1",
    ],
    { input: pcm, maxBuffer: pcm.length + 65536 },
  );
  const sidecar = Buffer.alloc(4 + edge * 2);
  sidecar.writeUInt32LE(pcm.length / 2);
  pcm.copy(sidecar, 4, 0, edge);
  pcm.copy(sidecar, 4 + edge, pcm.length - edge);
  return { ogg: opus.toString("base64"), edges: sidecar.toString("base64") };
}
