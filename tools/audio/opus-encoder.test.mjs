import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Miniflare } from "miniflare";
import { createEncoder } from "./opus-encoder.mjs";

const wasm = readFileSync(
  new URL(import.meta.resolve("@evan/opus/wasm/opus.wasm")),
);
const encode = createEncoder(new WebAssembly.Module(wasm));
function tone(n, freq) {
  const pcm = Buffer.alloc(2 * n);
  for (let i = 0; i < n; i++)
    pcm.writeInt16LE(
      Math.round(14000 * Math.sin((2 * Math.PI * i * freq) / 24000)),
      2 * i,
    );
  return pcm;
}

test("default narration matches explicit 32 kbps Opus", () => {
  const pcm = tone(24000, 440);
  const module = new WebAssembly.Module(wasm);
  assert.deepEqual(encode(pcm), createEncoder(module, 32000)(pcm));
  assert.notDeepEqual(encode(pcm), createEncoder(module, 64000)(pcm));
});

test("independent Opus streams preserve exact sample count including near page boundaries", () => {
  for (const n of [480, 805, 19043, 19044, 19045, 48001]) {
    const pcm = tone(n, 440);
    const ogg = Buffer.from(encode(pcm));
    encode(tone(n, 660));
    assert.deepEqual(Buffer.from(encode(pcm)), ogg);
    let offset = 0,
      seq = 0;
    while (offset < ogg.length) {
      assert.equal(ogg.toString("ascii", offset, offset + 4), "OggS");
      assert.equal(ogg.readUInt32LE(offset + 18), seq++);
      const header = offset + 27;
      const sizes = ogg.subarray(header, header + ogg[offset + 26]);
      const end = header + sizes.length + sizes.reduce((a, b) => a + b, 0);
      if (end === ogg.length) {
        assert.equal(ogg[offset + 5], 4);
        assert.equal(ogg.readBigUInt64LE(offset + 6), BigInt(n * 2 + 312));
      }
      offset = end;
    }
    assert.equal(offset, ogg.length);
  }
  for (const n of [0, 959, 961, 24000 * 120 * 2 + 2])
    assert.throws(() => encode(new Uint8Array(n)), RangeError);
});

test("workerd encodes the same stream as the offline build without dynamic compilation", async (t) => {
  const mf = new Miniflare({
    compatibilityDate: "2026-07-30",
    modules: [
      {
        type: "ESModule",
        path: "entry.mjs",
        contents: `import mod from "./opus.wasm";
    import {createEncoder} from "./opus-encoder.mjs";
    const encode=createEncoder(mod);
    export default {async fetch(req){return new Response(encode(new Uint8Array(await req.arrayBuffer())));}}`,
      },
      {
        type: "ESModule",
        path: "opus-encoder.mjs",
        contents: readFileSync(
          new URL("./opus-encoder.mjs", import.meta.url),
          "utf8",
        ),
      },
      { type: "CompiledWasm", path: "opus.wasm", contents: wasm },
    ],
  });
  t.after(() => mf.dispose());
  const pcm = tone(48001, 440);
  const response = await mf.dispatchFetch("http://localhost/", {
    method: "POST",
    body: pcm,
  });
  assert.equal(response.status, 200);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), encode(pcm));
});
