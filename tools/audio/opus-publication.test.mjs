import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { publishOpus } from "./opus-publication.mjs";
import { deliver } from "./delivery.mjs";
import { put, read } from "./publication.mjs";

const wasm = new WebAssembly.Module(
  readFileSync(new URL(import.meta.resolve("@evan/opus/wasm/opus.wasm"))),
);
const doc = "f".repeat(64);
const pointer = "private/opus/" + doc;
const hash = (data) => createHash("sha256").update(data).digest("hex");
async function fixture({ overlap = false } = {}) {
  // Hold the first conditional write until both publishers read the same pointer.
  const barrier = Promise.withResolvers();
  let arrived = 0;
  const objects = new Map();
  let collisions = 0;
  const bucket = {
    async get(key, { range } = {}) {
      const raw = objects.get(key);
      if (!raw) return null;
      const bytes = range
        ? raw.slice(range.offset, range.offset + range.length)
        : raw;
      const res = new Response(bytes);
      return Object.assign(res, { size: bytes.length, etag: hash(bytes) });
    },
    async put(key, data, opts) {
      if (key === pointer) {
        if (overlap && ++arrived <= 2) {
          if (arrived === 2) barrier.resolve();
          await barrier.promise;
        }
        const prior = objects.get(key);
        if (
          prior
            ? hash(prior) !== opts.onlyIf.etagMatches
            : opts.onlyIf.etagDoesNotMatch !== "*"
        ) {
          collisions++;
          return null;
        }
      }
      objects.set(key, Buffer.from(data));
      return {};
    },
  };
  const env = { OPUS_MODULE: wasm, AUDIO: bucket, OPUS_PUBLICATION: "1" };
  const save = async (data) => {
    const bytes = Buffer.isBuffer(data)
      ? data
      : Buffer.from(JSON.stringify(data));
    const key = hash(bytes);
    await bucket.put("private/timings/" + key, bytes);
    return key;
  };
  const block = gzipSync(
    JSON.stringify([0, 1].map((i) => [[i, "SN:" + i, "pi", 0, [[0, 0, 1]]]])),
  );
  const archive = await save(block);
  const shard = await save({
    archive,
    plans: { [doc]: { blocks: [[0, block.length, archive]] } },
  });
  const release = await save({ ff: shard });
  const entries = [];
  for (let i = 0; i < 2; i++) {
    const wire = Buffer.alloc(48007, i + 2);
    wire.writeUInt32BE(3);
    wire.write("[0]", 4);
    const asset = await put(bucket, wire);
    entries.push([{ asset, timing: hash("timing" + i) }]);
  }
  async function select() {
    const master = await put(bucket, { edition: doc, version: 2, entries });
    await bucket.put(
      "v2/current",
      JSON.stringify({ paliScript: "kannada", documents: { [doc]: master } }),
    );
    return master;
  }
  const initial = await select();
  async function lookup(query = "?audio=opus") {
    return (
      await (
        await deliver(
          new Request("https://test/v2/documents/" + doc + query),
          env,
          {},
        )
      ).json()
    ).manifest;
  }
  return {
    env,
    entries,
    select,
    initial,
    lookup,
    objects,
    collisions: () => collisions,
    run: (i) => publishOpus(env, { doc, release, start: i, end: i + 1 }),
  };
}
test("concurrent Opus additions rebase, preserve PCM, and respect edition rollback", async () => {
  const f = await fixture({ overlap: true });
  await Promise.all([f.run(0), f.run(1)]);
  assert(f.collisions() > 0);
  const variant = await f.lookup();
  assert.notEqual(variant, f.initial);
  const compressed = await read(f.env.AUDIO, "v2/", variant);
  for (const row of compressed.entries) assert.equal(row[0].opus[0][1], 24000);
  assert.equal(await f.lookup(""), f.initial);
  f.env.OPUS_PUBLICATION = "0";
  assert.equal(await f.lookup(), f.initial);
  f.env.OPUS_PUBLICATION = "1";
  f.entries[0][0].timing = hash("replacement");
  const replacement = await f.select();
  assert.equal(await f.lookup(), replacement);
  await f.run(1);
  const current = await read(f.env.AUDIO, "v2/", await f.lookup());
  assert(!current.entries[0][0].opus);
  assert(current.entries[1][0].opus);
  assert.equal(await f.lookup(""), replacement);
});
test("damaged source or failed packet upload leaves the selector and existing audio untouched", async () => {
  const f = await fixture();
  await f.run(0);
  const selected = await f.lookup();
  const key = "v2/" + f.entries[1][0].asset;
  const wire = f.objects.get(key);
  f.objects.set(key, Buffer.from("damaged"));
  await assert.rejects(f.run(1), /Corrupt/);
  assert.equal(await f.lookup(), selected);
  f.objects.set(key, wire);
  const save = f.env.AUDIO.put;
  f.env.AUDIO.put = async () => {
    throw Error("Full");
  };
  await assert.rejects(f.run(1), /Full/);
  assert.equal(await f.lookup(), selected);
  f.env.AUDIO.put = save;
  await f.run(1);
  assert.notEqual(await f.lookup(), selected);
});
test("a replacement arriving while encoding cannot inherit stale audio", async () => {
  const f = await fixture();
  const save = f.env.AUDIO.put;
  let changed = false;
  f.env.AUDIO.put = async (key, data, opts) => {
    if (!changed && key.startsWith("v2/")) {
      changed = true;
      f.entries[0][0].asset = f.entries[1][0].asset;
      await f.select();
    }
    return save(key, data, opts);
  };
  await f.run(0);
  assert(changed);
  assert.equal(await f.lookup(), await f.lookup(""));
  assert(!f.objects.has(pointer));
});
