import { trials } from "./trials.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  generate,
  storeTake,
  segment,
  earlyGroups,
  storeStream,
} from "./provider.mjs";

test("silent PCM cannot become a reusable master", async () => {
  // Node 24 lacks the Workers base64 decoder. This test runs in isolation.
  Uint8Array.fromBase64 ??= (data) => Buffer.from(data, "base64");
  const keys = [];
  const body = Response.json({
    audio_base64: Buffer.alloc(48000).toString("base64"),
    alignment: { characters: ["a"], character_start_times_seconds: [0] },
  }).body;
  await assert.rejects(
    storeTake({ put: (key) => keys.push(key) }, "takes/test", "a", body),
    /incomplete_alignment/,
  );
  assert.ok(!keys.includes("takes/test"));
});

test("provider access errors preserve HTTP retry dates without logging sensitive details", async (t) => {
  const report = {};
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(
      { detail: { status: "quota_exceeded", message: "private account data" } },
      {
        status: 401,
        headers: { "retry-after": new Date(Date.now() + 600000).toUTCString() },
      },
    ),
  );
  await assert.rejects(
    generate({ ELEVENLABS_API_KEY: "mock" }, "unused", "test", report),
    { message: "provider_401_quota_exceeded" },
  );
  assert(report.retryAfter >= 599 && report.retryAfter <= 600);
  assert(!JSON.stringify(report).includes("private"));
});

Uint8Array.fromBase64 ??= (data) => Buffer.from(data, "base64");

import { existsSync, readFileSync } from "node:fs";

function record(char, seconds, bytes = 4800) {
  return JSON.stringify({
    audio_base64: Buffer.alloc(bytes, 1).toString("base64"),
    alignment: { characters: [char], character_start_times_seconds: [seconds] },
  });
}

test("first PCM precedes the next record and final publication", async () => {
  const writes = new Map();
  const frames = [];
  async function* network() {
    const bytes = Buffer.from(record("ā", 0) + "\n\n");
    const split = bytes.indexOf("ā") + 1;
    yield bytes.subarray(0, split);
    yield bytes.subarray(split);
    assert.equal(frames.length, 1);
    assert.equal(writes.size, 0);
    yield Buffer.from(record("😀", 0.21) + "\n" + record("x", 0.25, 1572864));
  }
  const take = await storeStream(
    { put: (k, v) => writes.set(k, v) },
    "key",
    "ā😀x",
    network(),
    (f) => frames.push(f),
  );
  assert.deepEqual(
    frames.map((f) => f.starts),
    [[0], [], [0.21, 0.21, 0.25]],
  );
  assert.deepEqual(
    frames.map((f) => f.offset),
    [0, 4800, 9600],
  );
  assert.equal(writes.get(take.prefix + "/0").length, 1572864);
  assert.equal(writes.get(take.prefix + "/1").length, 9600);
  assert.deepEqual(JSON.parse(writes.get("key")), take);
});

test("truncated, corrupt or misaligned streams never publish", async () => {
  for (const end of [
    "",
    "{",
    record("b", 0.1, 3),
    record("c", 0.1),
    record("b", -1),
    record("b", 3),
    '{"error":"failed"}',
  ]) {
    const writes = new Map();
    await assert.rejects(
      storeStream({ put: (k, v) => writes.set(k, v) }, "key", "ab", [
        Buffer.from(record("a", 0) + "\n" + end),
      ]),
    );
    assert(!writes.has("key"));
  }
});

const capture = new URL("../../build/narration/quality/", import.meta.url);
test(
  "private replay matches original George master and timing",
  {
    skip: !existsSync(new URL("frames.json", capture)),
  },
  async () => {
    const read = (name) => readFileSync(new URL(name, capture));
    const { data, arrivals } = JSON.parse(read("frames.json"));
    const text = data
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line).alignment?.characters.join("") ?? "")
      .join("");
    let at = 0,
      first;
    function* replay() {
      let start = 0;
      for (const [ms, end] of arrivals) {
        at = ms;
        yield Buffer.from(data.slice(start, end));
        start = end;
      }
    }
    const writes = new Map(),
      frames = [];
    const take = await storeStream(
      { put: (k, v) => writes.set(k, v) },
      "key",
      text,
      replay(),
      (f) => {
        first ??= at;
        frames.push(f.pcm);
      },
    );
    assert(first < at);
    assert.deepEqual(
      take.starts,
      JSON.parse(read("crossing-stream.take")).starts,
    );
    assert.deepEqual(Buffer.concat(frames), read("crossing-stream.pcm0"));
    assert.deepEqual(
      Buffer.from(writes.get(take.prefix + "/0")),
      Buffer.concat(frames),
    );
  },
);

test("early groups match final cuts across frame boundaries and two cuts in one frame", async () => {
  const groups = ["ab", "ā", "c", "de"];
  const starts = Array.from(groups.join("\n\n"), (_, i) => i * 0.01);
  const pcm = Uint8Array.from(
    { length: starts.length * 480 },
    (_, i) => i % 251,
  );
  const early = new Map();
  const feed = earlyGroups(groups, (part, data) => early.set(part, data));
  let offset = 0,
    first = 0;
  for (const end of [2, 6, 12]) {
    await feed({
      offset,
      pcm: pcm.slice(offset, end * 480),
      starts: starts.slice(first, end),
    });
    offset = end * 480;
    first = end;
  }
  assert.equal(early.size, 3);
  for (const [part, data] of early) {
    const [start, length] = part.split("-").map(Number);
    const final = await segment(
      {
        get: (_, { range }) =>
          new Response(pcm.slice(range.offset, range.offset + range.length)),
      },
      { size: pcm.length, starts },
      start,
      length,
    );
    assert.deepEqual(data, new Uint8Array(await final.arrayBuffer()));
  }
});

const [edition, from, to] = trials["discourse-stable"];
const source = new URL("catalog/" + edition, import.meta.url);
test(
  "five-minute bilingual take preserves all 13 early passage cuts",
  {
    skip:
      !existsSync(new URL("discourse-stable.take", capture)) ||
      !existsSync(source),
  },
  async () => {
    const read = (name) =>
      readFileSync(new URL("discourse-stable." + name, capture));
    const take = JSON.parse(read("take"));
    const groups = JSON.parse(readFileSync(source)).slice(from, to);
    assert.equal(groups.join("\n\n").length, take.starts.length);
    const blocks = Array.from(
      { length: Math.ceil(take.size / 1572864) },
      (_, i) => read("pcm" + i),
    );
    const bucket = {
      get(key, { range }) {
        const block = blocks[Number(key.split("/").at(-1))];
        return new Response(
          block.subarray(range.offset, range.offset + range.length),
        );
      },
    };
    let count = 0;
    const feed = earlyGroups(groups, async (part, data) => {
      const [start, length] = part.split("-").map(Number);
      assert.equal(length, groups[count++].length);
      const expected = await segment(bucket, take, start, length);
      assert.deepEqual(data, new Uint8Array(await expected.arrayBuffer()));
    });
    const pcm = Buffer.concat(blocks);
    let cursor = 0;
    // Simulate non-aligned frame boundaries over real, non-streamed PCM.
    for (let offset = 0; offset < pcm.length;) {
      const end = Math.min(pcm.length, offset + 109322);
      const first = cursor;
      while (cursor < take.starts.length && take.starts[cursor] * 48000 < end)
        cursor++;
      await feed({
        offset,
        pcm: pcm.subarray(offset, end),
        starts: take.starts.slice(first, cursor),
      });
      offset = end;
    }
    assert.equal(count, 13);
  },
);

test("maximum bilingual stream preserves previews and every cut across storage blocks", async () => {
  Uint8Array.fromBase64 ??= (data) => Buffer.from(data, "base64");
  const groups = Array.from(
    { length: 15 },
    (_, i) =>
      "Nibbānaṃ ".repeat(9) +
      "\n\n" +
      "English ".repeat(26) +
      "refuge" +
      " ".repeat(i === 14 ? 3 : 1),
  );
  const text = groups.join("\n\n");
  assert.equal(text.length, 4500);
  const blocks = new Map();
  const bucket = {
    put: (key, data) => blocks.set(key, data),
    get: (key, { range }) =>
      new Response(
        blocks.get(key).slice(range.offset, range.offset + range.length),
      ),
  };
  async function* records() {
    for (let start = 0; start < text.length; start += 47) {
      const characters = [...text.slice(start, start + 47)];
      const frame = {
        audio_base64: Buffer.alloc(
          characters.length * 3840,
          1 + (start % 250),
        ).toString("base64"),
        alignment: {
          characters,
          character_start_times_seconds: characters.map(
            (_, i) => (start + i) * 0.08,
          ),
        },
      };
      yield Buffer.from(JSON.stringify(frame) + "\n");
    }
  }
  const previews = [],
    early = new Map();
  const feed = earlyGroups(
    groups,
    (part, data) => early.set(part, data),
    (_, data) => previews.push(Buffer.from(data)),
  );
  const take = await storeStream(bucket, "master", text, records(), feed);
  assert.equal(take.size, 4500 * 3840);
  assert.equal(early.size, groups.length - 1);
  assert(previews.length > 0);
  let offset = 0;
  for (const [index, g] of groups.entries()) {
    const final = Buffer.from(
      await (await segment(bucket, take, offset, g.length)).arrayBuffer(),
    );
    if (index < groups.length - 1)
      assert(final.equals(early.get(offset + "-" + g.length)));
    if (index === 0)
      for (const preview of previews) {
        const p = 4 + preview.readUInt32BE(),
          f = 4 + final.readUInt32BE();
        assert(
          preview.subarray(p).equals(final.subarray(f, f + preview.length - p)),
        );
        const starts = JSON.parse(preview.subarray(4, p));
        assert.deepEqual(starts, take.starts.slice(0, starts.length));
      }
    offset += g.length + 2;
  }
});
