import { createHash } from "node:crypto";
type Take = { asset: string; timing: string; seconds: number };
type Index = { documents: Record<string, string> };
type Manifest = { edition: string; document: string; entries: Take[][] };
const hash = (bytes: string | Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const digest = /^[a-f0-9]{64}$/;
const conflict = () =>
  Response.json(
    { error: "Library changed. Reload before reviewing." },
    { status: 409 },
  );
export async function review(req: Request, bucket: R2Bucket) {
  const { edition, revision, group, asset, action, seconds, note } =
    await req.json<Record<string, any>>();
  if (!digest.test(edition) || !digest.test(revision)) return conflict();
  const current = await bucket.get("v2/current");
  if (!current) return conflict();
  const pointer = await current.json<Index>();
  if (pointer.documents[edition] !== revision) return conflict();
  const raw = await (await bucket.get("v2/" + revision))?.text();
  if (!raw || hash(raw) !== revision) return conflict();
  const manifest = JSON.parse(raw) as Manifest;
  if (manifest.edition !== edition) return conflict();
  if (action === "open") return Response.json(manifest);
  const takes = Number.isSafeInteger(group) && manifest.entries[group];
  const take = takes && takes.find((t: Take) => t.asset === asset);
  if (!take || !digest.test(asset) || !digest.test(take.timing))
    return conflict();
  const prefix = "private/review/" + edition + "/" + group + "/";
  if (action === "listen") {
    const audio = await bucket.get("v2/" + asset);
    if (!audio) return conflict();
    return new Response(audio.body, {
      headers: { "content-type": "application/octet-stream" },
    });
  }
  if (action === "notes") {
    const list = await bucket.list({ prefix, limit: 20 });
    return Response.json(
      await Promise.all(
        list.objects.map(async (o) => (await bucket.get(o.key))?.json()),
      ),
    );
  }
  if (action === "report") {
    if (
      !Number.isFinite(seconds) ||
      seconds < 0 ||
      seconds > take.seconds + 0.1 ||
      typeof note !== "string" ||
      !note.trim() ||
      note.length > 500
    )
      return new Response(null, { status: 400 });
    const at = Date.now();
    await bucket.put(
      prefix + (9999999999999 - at) + "-" + crypto.randomUUID(),
      JSON.stringify({ revision, asset, seconds, note: note.trim(), at }),
    );
    return Response.json({ ok: true });
  }
  if (action !== "prefer" || take === takes[0]) return conflict();
  // Promotion only reorders prevalidated alternatives. Preserve the previous
  // preferred rendition in second place for a reversible group-level change.
  for (const key of [asset, take.timing]) {
    const obj = await bucket.get("v2/" + key);
    if (!obj || hash(new Uint8Array(await obj.arrayBuffer())) !== key)
      return conflict();
  }
  manifest.entries[group] = [take, ...takes.filter((t: Take) => t !== take)];
  const data = JSON.stringify(manifest),
    next = hash(data);
  await bucket.put("v2/" + next, data);
  pointer.documents[edition] = next;
  const ok = await bucket.put("v2/current", JSON.stringify(pointer), {
    onlyIf: { etagMatches: current.etag },
  });
  return ok ? Response.json({ revision: next }) : conflict();
}
