// Restores a real private snapshot exclusively into ephemeral local bindings.
// The simulated decisions are never sent to Cloudflare or written to the vault.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { hash, verify, digest } from "./catalog.mjs";
import { restore } from "./recovery.mjs";
import { localVault } from "./snapshot.mjs";
import { serve } from "./worker.mjs";
import { publishedArchive } from "../reader_cloud/share_archive.cjs";
import { recoverSelection } from "../reader_cloud/passage_selector.cjs";
import assert from "node:assert/strict";
const { Miniflare } = createRequire(import.meta.url)(
  "../audio/node_modules/miniflare",
);
const [dir, pin] = process.argv.slice(2);
if (!dir || !digest(pin))
  throw Error("Supply vault directory and trusted registry pin");
const mf = new Miniflare({
  modules: true,
  script: "export default {fetch(){return new Response(null,{status:404})}}",
  d1Databases: ["TEST"],
  r2Buckets: ["TEST_MEDIA"],
  d1Persist: false,
  r2Persist: false,
});
try {
  const db = await mf.getD1Database("TEST"),
    bucket = await mf.getR2Bucket("TEST_MEDIA");
  await db.exec(
    readFileSync(new URL("schema.sql", import.meta.url), "utf8")
      .replace(/^--.*$/gm, "")
      .replace(/\s+/g, " ")
      .replaceAll(/; (?=CREATE)/g, ";\n")
      .trim(),
  );
  await restore(db, bucket, localVault(dir), pin);
  const atlas = readFileSync(
    (process.env.PREVIEW_ROOT || "build/observability-release") +
      "/routing/story-font.json",
  );
  const env = {
    SHARES: db,
    SHARE_BUCKET: bucket,
    SHARE_WRITES: "off",
    ASSETS: {
      fetch(req) {
        assert.equal(new URL(req.url).pathname, "/routing/story-font.json");
        return new Response(atlas);
      },
    },
  };
  const call = (path, options) =>
    serve(
      new Request("https://tipitakapalireader.org" + path, options),
      env,
      {},
    );
  const stats = {
    covers: 0,
    updated: 0,
    reads: 0,
    ranges: 0,
    templates: 0,
    ready: 0,
    retired: 0,
    simulated: 0,
  };
  const templates = (await db.prepare("SELECT * FROM templates").all()).results;
  for (const t of templates) {
    assert.equal((await hash(t.manifest)) === t.digest, true);
    if (t.enabled) verify(JSON.parse(t.manifest));
    stats.templates++;
  }
  const rows = (
    await db
      .prepare(
        "SELECT p.*,t.manifest FROM publications p JOIN templates t ON p.template=t.digest",
      )
      .all()
  ).results;
  const path = (p) => (p.kind === "clip" ? "/c/" : "/q/") + p.id;
  const media = (p) => {
    const manifest = JSON.parse(p.manifest);
    return ["poster", "audio"]
      .filter((k) => manifest[k] && (k !== "audio" || p.kind === "clip"))
      .map((k) => ({
        url: "/share-media/" + p.id + "/" + manifest[k].sha + "/" + k,
        spec: manifest[k],
      }));
  };
  async function retired(p) {
    for (const url of [
      path(p),
      ...(p.kind === "clip" ? [path(p) + "/cover.png"] : []),
      ...media(p).map((a) => a.url),
    ]) {
      for (const init of [
        {},
        { method: "HEAD" },
        { headers: { Range: "bytes=0-15" } },
        { headers: { "If-None-Match": '"' + url.split("/")[3] + '"' } },
      ])
        assert.equal((await call(url, init)).status, 410);
    }
  }
  for (const p of rows) {
    if (p.state === "withdrawn") {
      await retired(p);
      stats.retired++;
      continue;
    }
    if (p.state !== "ready") {
      assert.notEqual((await call(path(p))).status, 200);
      continue;
    }
    const r = await call(path(p));
    assert.equal(r.status, 200);
    const html = await r.text();
    assert.equal(html.includes('id="context"'), true);
    assert.equal(
      html.includes("<audio"),
      p.kind === "clip" && !!JSON.parse(p.manifest).audio,
    );
    assert.equal(html.includes("<footer"), false);
    const pack = JSON.parse(p.manifest);
    if (pack.reading) {
      // Use only the restored excerpt and its public context URL. Pretend
      // the next release prepends wording to one of its source lines.
      const link = new URL(
        html.match(/id="context" href="([^"]+)"/)[1].replaceAll("&amp;", "&"),
      );
      const route = {
        work: { key: pack.work },
        options: { sel: link.searchParams.get("sel") },
      };
      const doc = {
        ids: [...new Set(pack.rows.map((r) => r.id))],
        revisions: {},
        texts: {},
      };
      for (const { id, lang, text } of pack.rows)
        (doc.texts[lang] ??= [])[doc.ids.indexOf(id)] = text;
      assert.equal(recoverSelection(doc, route).status, "exact");
      const { id, lang, text } =
        pack.rows.find((r) => r.lang === "en") ?? pack.rows[0];
      const at = doc.ids.indexOf(id);
      doc.texts[lang][at] = "Added. " + text;
      const archive = await publishedArchive(db, doc, route);
      const resolved = recoverSelection(doc, route, archive);
      assert.equal(resolved.status, "recovered");
      assert.equal(resolved.spans.length, pack.rows.length);
      assert.equal(
        resolved.spans.find((s) => s.lang === lang && s.id === id).left,
        7,
      );
      doc.texts[lang][at] = text + " " + text;
      assert.equal(recoverSelection(doc, route, archive).status, "unavailable");
      stats.updated++;
    }
    if (p.kind === "clip") {
      const cover = path(p) + "/cover.png";
      assert.ok(
        html.includes(
          'property="og:image" content="https://tipitakapalireader.org' +
            cover +
            '"',
        ),
      );
      const head = await call(cover, { method: "HEAD" });
      assert.equal(head.status, 200);
      assert.equal(head.headers.get("content-type"), "image/png");
      assert.equal(head.body, null);
      const image = await call(cover);
      assert.equal(image.status, 200);
      const png = Buffer.from(await image.arrayBuffer());
      assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
      assert.deepEqual(
        [png.readUInt32BE(16), png.readUInt32BE(20)],
        [720, 1280],
      );
      stats.covers++;
    }
    for (const { url, spec } of media(p)) {
      const res = await call(url);
      assert.equal(res.status, 200);
      const bytes = new Uint8Array(await res.arrayBuffer());
      assert.equal((await hash(bytes)) === spec.sha, true);
      stats.reads++;
      const start = Math.max(0, bytes.length - 128);
      const part = await call(url, {
        headers: { Range: "bytes=" + start + "-" },
      });
      assert.equal(part.status, 206);
      assert.equal(
        Buffer.from(await part.arrayBuffer()).equals(bytes.subarray(start)),
        true,
      );
      stats.ranges++;
    }
    stats.ready++;
  }
  assert.equal((await call("/api/v1/shares", { method: "POST" })).status, 403);
  const withdraw = async (p) =>
    db
      .prepare("INSERT INTO decisions VALUES(?,?,?, ?,NULL,?)")
      .bind(p.id, "isolated QA", "local", "withdrawal rehearsal", Date.now())
      .run();
  const first = rows.find((p) => p.kind === "clip" && p.state === "ready");
  if (first) {
    await withdraw(first);
    await retired(first);
    stats.simulated++;
    assert.equal((await call("/q/" + first.parent)).status, 200);
  }
  for (const quote of rows.filter(
    (p) => p.kind === "quote" && p.state === "ready",
  )) {
    await withdraw(quote);
    for (const p of rows.filter(
      (p) => p.id === quote.id || p.parent === quote.id,
    )) {
      await retired(p);
      if (p !== first) stats.simulated++;
    }
  }
  console.log("Local recovery and withdrawal passed", stats);
} finally {
  await mf.dispose();
}
