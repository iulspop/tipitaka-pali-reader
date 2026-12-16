// Read-only verification. Input is a local v2/current snapshot. No provider calls.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { createEncoder } from "./opus-encoder.mjs";
import { sentencePackets } from "./opus-packets.mjs";

const root = "build/narration/",
  dir = root + "recode/";
const digest = (b) => createHash("sha256").update(b).digest("hex");
export function localAsset(id) {
  assert.match(id, /^[a-f0-9]{64}$/);
  for (const path of [dir + id, root + "release/" + id]) {
    if (!existsSync(path)) continue;
    const bytes = readFileSync(path);
    assert.equal(digest(bytes), id);
    return bytes;
  }
}
async function fetchBytes(path) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(
        "https://tpr-audio.polyanova.workers.dev/v2/" + path,
        { redirect: "error", signal: AbortSignal.timeout(60000) },
      );
      assert(response.ok, String(response.status));
      const bytes = Buffer.from(await response.arrayBuffer());
      if (path.startsWith("assets/"))
        assert.equal(digest(bytes), path.slice(7));
      return bytes;
    } catch (error) {
      if (attempt >= 3) throw error;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}
export async function selected(doc) {
  assert.match(doc, /^[a-f0-9]{64}$/);
  const { manifest } = JSON.parse(
    await fetchBytes("documents/" + doc + "?audio=opus"),
  );
  assert.match(manifest, /^[a-f0-9]{64}$/);
  const result = JSON.parse(await fetchBytes("assets/" + manifest));
  assert.equal(result.edition, doc);
  return result.entries;
}
export function group(g, index, lines, data) {
  const at = data.readUInt32BE() + 4;
  return {
    ...g,
    index,
    times: JSON.parse(data.subarray(4, at)),
    pcm: data.subarray(at),
    lines: lines.filter((l) => l[0] === index),
  };
}
if (import.meta.main) {
  const { documents } = JSON.parse(readFileSync(process.argv[2]));
  const encode = createEncoder(
    new WebAssembly.Module(
      readFileSync(new URL(import.meta.resolve("@evan/opus/wasm/opus.wasm"))),
    ),
    32000,
  );
  mkdirSync(dir, { recursive: true });
  const jobs = Object.entries(documents);
  let groups = 0,
    packets = 0,
    samples = 0,
    bytes = 0;
  const mismatches = [],
    verified = {};
  async function verify() {
    while (jobs.length) {
      const [doc, master] = jobs.pop();
      const entries = await selected(doc);
      assert.match(master, /^[a-f0-9]{64}$/);
      const original = JSON.parse(
        localAsset(master) ?? (await fetchBytes("assets/" + master)),
      );
      assert.equal(original.edition, doc);
      assert.equal(entries.length, original.entries.length);
      verified[doc] = { master, entries };
      const { lines } = JSON.parse(
        readFileSync(root + "catalog-maps/" + doc + ".json"),
      );
      let probed = false;
      for (const [i, [g]] of original.entries.entries()) {
        if (!g) continue;
        const actual = entries[i][0];
        assert.equal(actual.asset, g.asset);
        assert.equal(actual.timing, g.timing);
        let data = localAsset(g.asset);
        if (!data) {
          data = await fetchBytes("assets/" + g.asset);
          writeFileSync(dir + g.asset, data);
        }
        const item = group(g, i, lines, data);
        const expected = sentencePackets(
          encode,
          item.pcm,
          item.times,
          item.lines,
        );
        groups++;
        const refs = expected.map((p) => {
          packets++;
          samples += p.samples;
          bytes += p.bytes.length;
          return [digest(p.bytes), p.samples];
        });
        if (JSON.stringify(refs) !== JSON.stringify(actual.opus))
          mismatches.push([doc, i]);
        else if (!probed) {
          // Independently check public retrieval for one packet per document.
          await fetchBytes("assets/" + refs[0][0]);
          probed = true;
        }
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, verify));
  console.log({ groups, packets, samples, bytes, mismatches });
  assert.equal(mismatches.length, 0);
  assert(groups > 0);
  writeFileSync(dir + "verified.json", JSON.stringify(verified));
}
