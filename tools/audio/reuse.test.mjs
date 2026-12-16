import { test } from "node:test";
import assert from "node:assert/strict";
import { hash } from "./catalog.mjs";
import { recipe } from "./provider.mjs";
import { fingerprint, matches } from "./reuse.mjs";

test("identity ignores coordinates but respects language, boundary and translation", async () => {
  const fp = (lang = "pi", offset = 4, place = "original", text = "Hi  Hi") =>
    fingerprint(text, [
      [0, place, lang, 0],
      [0, place, "en", offset],
    ]);
  assert.equal(await fp(), await fp("pi", 4, "relocated"));
  assert.notEqual(await fp(), await fp("en"));
  assert.notEqual(await fp(), await fp("pi", 3));
  assert.notEqual(await fp(), await fp("pi", 4, "original", "Hi  Ho"));
});

test("withdrawn, superseded or incompatible audio cannot be reused", async () => {
  const lines = [[0, "other", "pi", 0]],
    text = "Hi";
  const row = {
    fingerprint: await fingerprint(text, lines),
    edition: "origin",
    position: 0,
    asset: "base",
  };
  const db = {
    prepare: () => ({
      bind: () => ({ all: async () => ({ results: [row] }) }),
    }),
  };
  const performance = await hash(JSON.stringify(recipe));
  async function lookup(asset, profile = performance, withdrawn = false) {
    const data = JSON.stringify({
      edition: "origin",
      performance: profile,
      entries: [[{ asset }]],
    });
    const current = {
      documents: withdrawn ? {} : { origin: await hash(data) },
    };
    return matches(
      { DB: db, AUDIO: { get: () => new Response(data) } },
      current,
      [text],
      0,
      { rows: [lines] },
    );
  }
  assert.equal((await lookup("base")).get(0).asset, "base");
  assert.equal((await lookup("other")).size, 0);
  assert.equal((await lookup("base", "old")).size, 0);
  assert.equal((await lookup("base", performance, true)).size, 0);
});

test("a second public source survives withdrawal, preference changes and replay", async (t) => {
  const { Miniflare } = await import("miniflare");
  const { readFileSync } = await import("node:fs");
  const { remember } = await import("./reuse.mjs");
  const mf = new Miniflare({
    modules: true,
    script: "export default {}",
    d1Databases: ["DB"],
    r2Buckets: ["AUDIO"],
  });
  t.after(() => mf.dispose());
  const DB = await mf.getD1Database("DB"),
    AUDIO = await mf.getR2Bucket("AUDIO");
  await DB.prepare(readFileSync("migrations/0004_reusable.sql", "utf8")).run();
  const groups = ["Same"],
    map = { rows: [[[0, "here", "en", 0]]] };
  const performance = await hash(JSON.stringify(recipe));
  const documents = {};
  async function publish(edition, asset) {
    const data = JSON.stringify({
      edition,
      performance,
      entries: [[{ asset }]],
    });
    documents[edition] = await hash(data);
    await AUDIO.put("v2/" + documents[edition], data);
  }
  for (const edition of ["first", "first", "second", "second"]) {
    await publish(edition, edition);
    await remember(DB, edition, groups, 0, map, [[0, { asset: edition }]]);
  }
  const lookup = async () =>
    (await matches({ DB, AUDIO }, { documents }, groups, 0, map)).get(0)?.asset;
  assert.equal(await lookup(), "first");
  delete documents.first;
  assert.equal(await lookup(), "second");
  await publish("first", "pronunciation");
  assert.equal(await lookup(), "second");
  await publish("second", "retake");
  assert.equal(await lookup(), undefined);
  await publish("first", "first");
  assert.equal(await lookup(), "first");
});
