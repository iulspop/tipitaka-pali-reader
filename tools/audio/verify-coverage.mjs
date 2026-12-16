// GET only. Never send admin credentials to the public delivery service.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { homedir } from "node:os";

const admin = "https://tpr-narration-admin.polyanova.workers.dev";
const audio = "https://tpr-audio.polyanova.workers.dev";
const options = () => ({
  redirect: "error",
  signal: AbortSignal.timeout(20000),
});
for (const path of ["/", "/api/status", "/api/coverage"]) {
  const r = await fetch(admin + path, options());
  assert.equal(r.status, 401, path);
  assert.match(r.headers.get("cache-control") ?? "", /no-store/);
}
const password = fs
  .readFileSync(homedir() + "/.config/tpr/admin-password", "utf8")
  .trim();
assert(password);
async function query(path) {
  const r = await fetch(admin + path, {
    ...options(),
    headers: {
      authorization:
        "Basic " + Buffer.from("admin:" + password).toString("base64"),
    },
  });
  assert.equal(r.status, 200, path);
  assert.match(r.headers.get("cache-control") ?? "", /no-store/);
  return r.json();
}
async function publicGet(path) {
  const r = await fetch(audio + "/v2/" + path, options());
  assert.equal(r.status, 200, path);
  return r;
}
const { documents } = await query("/api/status");
const ids = Object.keys(documents).sort();
assert(ids.length);
let complete = 0,
  groups = 0,
  total = 0,
  seconds = 0,
  runs = 0;
for (let i = 0; i < ids.length; i += 20) {
  const page = ids.slice(i, i + 20);
  for (const id of page) assert.match(id, /^[0-9a-f]{64}$/);
  const { rows } = await query("/api/coverage?ids=" + page.join(","));
  assert.deepEqual(
    rows.map((r) => r.edition),
    page,
  );
  for (const row of rows) {
    const { edition, revision } = row;
    assert.equal(revision, documents[edition]);
    assert.match(revision, /^[0-9a-f]{64}$/);
    assert.equal(
      (await (await publicGet("documents/" + edition)).json()).manifest,
      revision,
    );
    const raw = Buffer.from(
      await (await publicGet("assets/" + revision)).arrayBuffer(),
    );
    assert.equal(createHash("sha256").update(raw).digest("hex"), revision);
    const manifest = JSON.parse(raw);
    assert.equal(manifest.edition, edition);
    const durations = manifest.entries.map((takes) => takes[0]?.seconds ?? 0);
    const gap = durations.indexOf(0);
    const sum = (values) => values.reduce((a, b) => a + b, 0);
    assert.equal(row.total, durations.length);
    assert.equal(row.available, durations.filter(Boolean).length);
    assert.equal(row.firstGap, gap < 0 ? null : gap + 1);
    assert.equal(row.seconds, sum(durations));
    assert.equal(
      row.prefixSeconds,
      sum(gap < 0 ? durations : durations.slice(0, gap)),
    );
    // Reconstruct the availability bitmap independently of the dashboard.
    const mask = durations.map(() => false);
    let previous = -1;
    for (const { first, last, seconds } of row.runs) {
      assert(
        Number.isInteger(first) &&
          Number.isInteger(last) &&
          first >= 1 &&
          first > previous + 1 &&
          last >= first &&
          last <= mask.length,
      );
      mask.fill(true, first - 1, last);
      assert.equal(seconds, sum(durations.slice(first - 1, last)));
      previous = last;
      runs++;
    }
    assert.deepEqual(mask, durations.map(Boolean), edition);
    if (gap < 0) {
      complete++;
      assert.equal(row.work, undefined);
    } else if (
      process.argv.includes("--gaps") ||
      process.argv.includes("--reuse")
    ) {
      const path = Array.from(
        { length: 8 },
        (_, i) => "build/audio-catalog/" + i + "/" + edition,
      ).find((p) => fs.existsSync(p));
      assert(path, "Missing local catalog shard for " + edition);
      const raw = fs.readFileSync(path);
      assert.equal(createHash("sha256").update(raw).digest("hex"), edition);
      const texts = JSON.parse(raw);
      assert.equal(texts.length, mask.length);
      const next = mask.indexOf(true, gap);
      const end = next === -1 ? mask.length : next;
      const first = sum(texts.slice(gap, end).map((t) => t.length));
      const remaining = sum(texts.map((t, i) => (mask[i] ? 0 : t.length)));
      assert.deepEqual(row.work, { first, remaining }, edition);
      // Only query pages containing a gap. Reusable audio can be delivered
      // on demand before the edition has a publication of its own.
      const reuse = [];
      if (process.argv.includes("--reuse")) {
        for (let start = 0; start < mask.length; start += 64) {
          const page = mask.slice(start, start + 64);
          if (page.every(Boolean)) continue;
          const result = await (
            await publicGet("reuse/" + edition + "/" + start / 64)
          ).json();
          assert.equal(result.edition, edition);
          assert.equal(result.start, start);
          assert.equal(result.total, mask.length);
          assert.equal(result.assets.length, page.length);
          for (const [offset, asset] of result.assets.entries()) {
            if (page[offset] || asset === null) continue;
            assert.match(asset, /^[0-9a-f]{64}$/);
            const bytes = await (
              await publicGet("assets/" + asset)
            ).arrayBuffer();
            assert.equal(
              createHash("sha256").update(new Uint8Array(bytes)).digest("hex"),
              asset,
            );
            reuse.push(start + offset);
          }
        }
      }
      console.log({
        title: row.label,
        missing: [gap + 1, end],
        first,
        remaining,
        ...(process.argv.includes("--reuse")
          ? {
              reusable: reuse.length,
              firstAfterReuse:
                first -
                sum(reuse.filter((i) => i < end).map((i) => texts[i].length)),
              remainingAfterReuse:
                remaining - sum(reuse.map((i) => texts[i].length)),
            }
          : {}),
        connectedSeconds:
          row.runs.find((run) => run.first === end + 1)?.seconds ?? 0,
      });
    }
    groups += row.available;
    total += row.total;
    seconds += row.seconds;
  }
}
assert.deepEqual(
  (await query("/api/status")).documents,
  documents,
  "Publication changed during verification",
);
console.log({ editions: ids.length, complete, groups, total, seconds, runs });
if (process.argv.includes("--snapshot")) {
  fs.mkdirSync("build/narration", { recursive: true });
  const path = "build/narration/audit-" + Date.now() + ".json";
  fs.writeFileSync(path, JSON.stringify({ documents }), { flag: "wx" });
  console.log(path);
}
