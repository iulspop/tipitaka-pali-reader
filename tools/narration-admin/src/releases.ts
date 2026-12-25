import {
  change,
  documents,
  policy,
  versions,
  processing,
  delivery,
  target,
} from "../../audio/versions.mjs";
import { createHash } from "node:crypto";

type Root = Parameters<typeof policy>[0];
const digest = /^[0-9a-f]{64}$/;
const invalid = () =>
  Response.json(
    { error: "Release changed or invalid request" },
    { status: 409 },
  );
export async function releases(
  req: Request,
  bucket: R2Bucket,
  valid: (id: string) => Promise<boolean>,
) {
  const current = await bucket.get("v2/current");
  if (!current) return invalid();
  const root = await current.json<Root>();
  const config = policy(root);
  if (req.method === "GET") {
    return Response.json({
      config,
      processing,
      delivery,
      versions: Object.entries(versions).map(([id, v]) => ({
        id,
        model: v.model_id,
        script: "paliScript" in v ? v.paliScript : "roman",
        documents: Object.keys(documents(root, id)).length,
      })),
    });
  }
  const { epoch, action, version, editions } = await req.json<{
    epoch: number;
    action: string;
    version: string;
    editions: string[];
  }>();
  if (epoch !== config.epoch) return invalid();
  let next;
  try {
    next = change(root, action, version, editions);
  } catch {
    return invalid();
  }
  if (
    (action === "pilot" || (action === "completion" && version === "pilot")) &&
    !(await Promise.all(editions.map(valid))).every(Boolean)
  )
    return invalid();
  const result = await bucket.put("v2/current", JSON.stringify(next), {
    onlyIf: { etagMatches: current.etag },
  });
  if (!result) return invalid();
  console.info({
    event: "narration.release",
    action,
    epoch: epoch + 1,
    version: next.rollout.active,
  });
  return Response.json({ ok: true });
}

// Bounded, read-only report. A manifest is eligible for further review only
// when every recording has a replacement, with no alternatives or shared refs.
type Take = {
  asset: string;
  timing: string;
  input: string;
  seconds: number;
  inputs?: string[];
};
export async function inventory(url: URL, bucket: R2Bucket) {
  const current = await bucket.get("v2/current");
  if (!current) return invalid();
  const root = await current.json<Root>();
  const p = policy(root);
  if (
    url.searchParams.has("etag") &&
    url.searchParams.get("etag") !== current.etag
  )
    return invalid();
  const after = url.searchParams.get("after") ?? "";
  const all = Object.keys(versions);
  const ids = [...new Set(all.flatMap((v) => Object.keys(documents(root, v))))]
    .sort()
    .filter((id) => id > after);
  const page = ids.slice(0, 12);
  const rows = [];
  for (const id of page) {
    const chosen = target(root, id);
    const records = [];
    for (const v of all) {
      const key = documents(root, v)[id];
      if (!key) continue;
      const obj = await bucket.get("v2/" + key);
      const raw = await obj?.text();
      if (!raw || createHash("sha256").update(raw).digest("hex") !== key)
        return invalid();
      const m = JSON.parse(raw) as { edition: string; entries: Take[][] };
      if (m.edition !== id || !digest.test(id)) return invalid();
      records.push({ version: v, entries: m.entries });
    }
    const active = records.find((r) => r.version === chosen);
    for (const { version, entries } of records) {
      const preferred = entries.filter((r) => r.length);
      const protectedTake = entries.some(
        (r, i) => r.length > 1 || (r.length && !active?.entries[i]?.length),
      );
      const refs = entries
        .flatMap((row) =>
          row.flatMap((t) => [t.asset, t.timing, t.input, ...(t.inputs ?? [])]),
        )
        .filter(Boolean);
      rows.push({
        id,
        version,
        active: chosen === version,
        groups: preferred.length,
        total: entries.length,
        seconds: preferred.reduce((s, r) => s + r[0].seconds, 0),
        refs,
        review:
          !protectedTake &&
          p.retired.includes(version) &&
          version !== chosen &&
          version !== p.previous &&
          Date.now() - p.changed >= 90 * 86400000,
      });
    }
  }
  return Response.json({
    etag: current.etag,
    rows,
    after: ids.length > page.length ? page.at(-1) : null,
  });
}

// R2 LIST reports actual stored bytes, including unreferenced and shared
// objects. No private object names leave the server.
export async function storage(url: URL, bucket: R2Bucket) {
  const cursor = url.searchParams.get("cursor") ?? undefined;
  const page = await bucket.list({ cursor, limit: 1000 });
  const bytes: Record<string, number> = {};
  for (const { key, size } of page.objects) {
    const type = key.startsWith("takes/")
      ? "Original takes"
      : key.startsWith("v2/")
        ? "Published library"
        : key.startsWith("plans/") ||
            key.startsWith("catalog/") ||
            key.startsWith("private/timings/")
          ? "Source and timing maps"
          : "Other objects";
    bytes[type] = (bytes[type] ?? 0) + size;
  }
  return Response.json({ bytes, cursor: page.truncated ? page.cursor : null });
}
