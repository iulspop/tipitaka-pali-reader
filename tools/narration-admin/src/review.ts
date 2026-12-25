import { documents, layers } from "../../audio/versions.mjs";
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
  const version = layers(pointer, edition).find(
    (v) => documents(pointer, v)[edition] === revision,
  );
  if (!version) return conflict();
  const selected = documents(pointer, version);
  const raw = await (await bucket.get("v2/" + revision))?.text();
  if (!raw || hash(raw) !== revision) return conflict();
  const manifest = JSON.parse(raw) as Manifest;
  if (manifest.edition !== edition) return conflict();
  if (action === "open") return Response.json(manifest);
  if (!Number.isSafeInteger(group)) return conflict();
  const takes = manifest.entries[group];
  if (!takes?.length) return conflict();
  const proposals = "private/proposals/" + edition + "/" + group + "/";
  type Proposal = {
    version?: string;
    entry: Take;
    edit: { edition: string; group: number; from?: string; to?: string };
  };
  if (action === "proposals") {
    const list = await bucket.list({ prefix: proposals, limit: 50 });
    const drafts = await Promise.all(
      list.objects.map(async (o) =>
        (await bucket.get(o.key))?.json<Proposal>(),
      ),
    );
    return Response.json(
      drafts.filter(
        (d) =>
          d &&
          (d.version ?? "v1") === version &&
          !takes.some((t: Take) => t.asset === d.entry.asset),
      ),
    );
  }
  if (!digest.test(asset)) return conflict();
  const existing = takes.find((t: Take) => t.asset === asset);
  const draft = existing
    ? null
    : await (await bucket.get(proposals + asset))?.json<Proposal>();
  if (
    draft &&
    ((draft.version ?? "v1") !== version ||
      draft.entry.asset !== asset ||
      draft.edit.edition !== edition ||
      draft.edit.group !== group)
  )
    return conflict();
  const take = existing ?? draft?.entry;
  const root = existing ? "v2/" : "private/candidates/";
  if (!take || !digest.test(asset) || !digest.test(take.timing))
    return conflict();
  const prefix = "private/review/" + edition + "/" + group + "/";
  if (action === "listen") {
    const audio = await bucket.get(root + asset);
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
  // Check both artifacts before promoting a private take. Keep the previous
  // preferred rendition in second place for a reversible group-level change.
  for (const key of [asset, take.timing]) {
    const obj = await bucket.get(root + key);
    if (!obj) return conflict();
    const data = new Uint8Array(await obj.arrayBuffer());
    if (hash(data) !== key) return conflict();
    if (draft && key === asset) {
      const times = await bucket.get(root + take.timing);
      if (
        !times ||
        hash(new Uint8Array(await times.arrayBuffer())) !== take.timing
      )
        return conflict();
    }
    if (draft) await bucket.put("v2/" + key, data);
  }
  manifest.entries[group] = [take, ...takes.filter((t: Take) => t !== take)];
  const data = JSON.stringify(manifest),
    next = hash(data);
  await bucket.put("v2/" + next, data);
  selected[edition] = next;
  const ok = await bucket.put("v2/current", JSON.stringify(pointer), {
    onlyIf: { etagMatches: current.etag },
  });
  return ok ? Response.json({ revision: next }) : conflict();
}
