// Fold with the same Unicode rules as the query engine. Each posting points
// to a release block or a chanting key, never a copy of a passage.
const { gzipSync } = require("node:zlib");
const { requestStore, digest } = require("./route_store.cjs");
const { tokens } = require("./public_search.cjs");
const fs = require("node:fs");
async function searchBlocks(c, root) {
  const read = (path) => fs.promises.readFile(root + path);
  const layers = ["pi", "en"];
  const postings = layers.map(() => new Map());
  function add(index, text, block) {
    for (const { key } of tokens(text.normalize("NFC"), "fold")) {
      let list = postings[index].get(key);
      if (!list) postings[index].set(key, (list = []));
      if (list.at(-1) !== block) list.push(block);
    }
  }
  for (let i = 0; i < c.blocks.length; i++) {
    const rows = await requestStore(c, read).chunk(i, layers);
    for (const row of rows) row.values.forEach((text, j) => add(j, text, i));
  }
  for (const r of c.records.filter((r) => r.source === "tpr-chanting")) {
    const doc = await requestStore(c, read).document(r, layers);
    layers.forEach((lang, i) =>
      doc.texts[lang].forEach((text) => add(i, text, r.key)),
    );
  }
  return Object.fromEntries(
    layers.map((lang, i) => {
      const map = postings[i],
        keys = [...map.keys()].sort(),
        shards = [];
      for (let j = 0; j < keys.length; j += 5000) {
        const entries = Object.fromEntries(
          keys.slice(j, j + 5000).map((k) => [k, map.get(k)]),
        );
        const bytes = gzipSync(JSON.stringify(entries)),
          hash = digest(bytes);
        fs.writeFileSync(root + "/routing/" + hash, bytes);
        shards.push([keys[j], [hash, bytes.length]]);
      }
      return [lang, shards];
    }),
  );
}
module.exports = { searchBlocks };
