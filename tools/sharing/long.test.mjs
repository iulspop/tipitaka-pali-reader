import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { hash, verify, audioByteLimit } from "./catalog.mjs";
import { narration } from "./narration.mjs";
import { readingCues } from "./reading.mjs";

test("complete excerpts can cross both a plan boundary and the one-minute mark", async () => {
  const work = "sn1.1";
  const rows = ["pi", "en"].map((lang, i) => ({
    id: "p7-1",
    lang,
    text: i ? "Thus" : "Evaṃ",
    revision: "a".repeat(64),
  }));
  const pack = {
    work,
    title: "SN 1.1",
    edition: "vri",
    script: "Latn",
    credit: "TPR",
    disclosure: "Translation",
    pack: "test",
    review: "test",
    rights: { text: true },
    reading: ["pi", "en"],
    rows,
  };
  const cache = new Map();
  const record = [];
  for (const [i, row] of rows.entries()) {
    const plan = await hash(row.lang);
    record.push([
      plan,
      [[[row.id, row.lang, 0, (await hash(row.text)).slice(0, 32)]]],
    ]);
    const clock = Buffer.from("[0,0.1,0.2,0.3]");
    const master = Buffer.alloc(4 + clock.length + (34 + i) * 24000 * 2);
    master.writeUInt32BE(clock.length);
    clock.copy(master, 4);
    const asset = await hash(master);
    const doc = Buffer.from(
      JSON.stringify({ version: 2, edition: plan, entries: [[{ asset }]] }),
    );
    const manifest = await hash(doc);
    cache.set("/v2/assets/" + asset, master);
    cache.set("/v2/assets/" + manifest, doc);
    cache.set("/v2/documents/" + plan, JSON.stringify({ manifest }));
  }
  const assets = {
    fetch: async () =>
      new Response(gzipSync(JSON.stringify({ [work]: record }))),
  };
  const pending = await narration(
    assets,
    { pack },
    async () => new Response(null, { status: 404 }),
  );
  assert.deepEqual(
    pending.pending.jobs,
    record.map(([plan]) => ({ plan, groups: [0] })),
  );
  const n = await narration(
    assets,
    { pack },
    async (url) => new Response(cache.get(new URL(url).pathname)),
  );
  assert.equal(n.choice.seconds, 69);
  assert.equal(n.bytes.length, 44 + 69 * 48000);
  assert.equal(n.pack.audio.cues[1].plan, record[1][0]);
  assert.deepEqual(n.choice.request.spoken, ["pi", "en"]);
  verify(n.pack);
  assert.throws(() =>
    verify({ ...n.pack, audio: { ...n.pack.audio, size: audioByteLimit + 2 } }),
  );
  assert.ok(
    readingCues([{ lang: "en", text: "Thus ".repeat(200) }])[0][2] > 60,
  );
});
