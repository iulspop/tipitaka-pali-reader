// Test build only. Exercise both real storage paths with synthetic PCM.
import { storeStream, storeTake } from "../../audio/provider.mjs";
export * from "../../audio/provider.mjs";

export async function generate(
  env,
  key,
  text,
  report,
  seed,
  streamTrial,
  onFrame,
  positions,
) {
  if (
    env.ELEVENLABS_API_KEY !== "synthetic-only" ||
    !text ||
    text.length > 10000
  )
    throw Error("isolated fixture required");
  const characters = [...text];
  const body = Response.json({
    audio_base64: "AQEB".repeat(32000),
    alignment: {
      characters,
      character_start_times_seconds: characters.map(
        (_, i) => i / characters.length,
      ),
    },
  }).body;
  report.actual = characters.length;
  return streamTrial || onFrame
    ? storeStream(env.AUDIO, key, text, body, onFrame, positions)
    : storeTake(env.AUDIO, key, text, body, positions);
}
