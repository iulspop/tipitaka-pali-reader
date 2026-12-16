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
