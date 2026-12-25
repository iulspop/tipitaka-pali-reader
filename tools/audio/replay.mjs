// Optional offline integration check against a saved George performance.
// Re-encode a captured MP3 to the PCM response format used by the Worker.
import { Miniflare } from "miniflare";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { keyFor } from "./worker.mjs";
import { storeTake } from "./provider.mjs";

const [file, base] = process.argv.slice(2);
const catalog = readFileSync(file, "utf8");
const id = createHash("sha256").update(catalog).digest("hex");
const groups = JSON.parse(catalog);
const text = groups.join("\n\n");
const { alignment } = JSON.parse(readFileSync(base + ".json"));
assert.ok(
  alignment.characters.join("") === text,
  "Recording must match catalog text exactly",
);
const pcm = execFileSync(
  "ffmpeg",
  [
    "-loglevel",
    "error",
    "-i",
    base + ".mp3",
    "-f",
    "s16le",
    "-ac",
    "1",
    "-ar",
    "24000",
    "-",
  ],
  { maxBuffer: 67108864 },
);
const mf = new Miniflare({
  host: "127.0.0.1",
  port: process.argv.includes("--serve") ? 8797 : 0,
  modules: true,
  modulesRoot: "..",
  scriptPath: "worker.mjs",
  r2Buckets: ["AUDIO"],
  compatibilityDate: "2026-07-30",
  outboundService: () => {
    throw Error("Unexpected outbound request");
  },
});
try {
  const bucket = await mf.getR2Bucket("AUDIO");
  await bucket.put("catalog/" + id, catalog);
  const body = new Blob([
    JSON.stringify({ audio_base64: pcm.toString("base64"), alignment }),
  ]).stream();
  Uint8Array.fromBase64 ??= (s) => Buffer.from(s, "base64");
  await storeTake(bucket, await keyFor(text), text, body);
  let offset = 0;
  for (const [i, group] of groups.entries()) {
    const res = await mf.dispatchFetch("http://localhost/v1/" + id + "/" + i, {
      method: "POST",
    });
    assert.equal(res.status, 200);
    const data = Buffer.from(await res.arrayBuffer());
    const at = data.readUInt32BE() + 4;
    assert.equal(JSON.parse(data.subarray(4, at)).length, group.length);
    assert.ok(
      data.subarray(at).equals(pcm.subarray(offset, offset + data.length - at)),
    );
    offset += data.length - at;
  }
  assert.equal(offset, pcm.length);
  console.log(
    groups.length + " groups, " + offset + " PCM bytes, exact reconstruction",
  );
  if (process.argv.includes("--publish")) {
    // Publish only after all segments verify. Write the index and catalog last.
    const key = await keyFor(text);
    const { objects } = await bucket.list({ prefix: key + "/" });
    async function upload(name) {
      const data = await (await bucket.get(name)).arrayBuffer();
      for (let attempt = 1; ; attempt++) {
        try {
          execFileSync(
            "wrangler",
            ["r2", "object", "put", "tpr-audio/" + name, "--pipe", "--remote"],
            {
              input: Buffer.from(data),
            },
          );
          break;
        } catch (error) {
          if (attempt >= 4) throw error;
          await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
        }
      }
      console.log("Uploaded", name);
    }
    for (const object of objects) await upload(object.key);
    await upload(key);
    await upload("catalog/" + id);
  }
  if (process.argv.includes("--serve")) {
    console.log("Local replay at " + (await mf.ready));
    await new Promise((resolve) => process.once("SIGINT", resolve));
  }
} finally {
  await mf.dispose();
}
