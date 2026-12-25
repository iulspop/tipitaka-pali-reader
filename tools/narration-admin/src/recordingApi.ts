import { documents } from "../../audio/versions.mjs";
import { planMetadata } from "../../audio/publication.mjs";
import { summarize } from "./coverage";

type Progress = {
  address: string;
  available: number;
  total: number;
  updated: number;
};
type Book = {
  id: string;
  address: string;
  total: number;
  published: number;
  state:
    | "queued"
    | "recording"
    | "waiting"
    | "paused"
    | "blocked"
    | "encoding"
    | "verifying"
    | "observed";
};
export type Take = Progress & {
  phase?: Book["state"];
  version: string;
  spans: [number, number | null][];
};
export type Adaptive = {
  windows: {
    address: string;
    version: string;
    listeners: number;
    seconds: number;
    position: number;
  }[];
  generated: number;
  heard: number;
  unheardCredits: number;
  unreported: number;
  active: number;
  background: number;
  capacity: number;
  pending: { priority: number; n: number }[];
};
export type Snapshot = {
  adaptive?: Adaptive;
  revision?: string;
  rows: Take[];
  now: number;
  incomplete: boolean;
  offline: boolean;
  next: string;
};
type Event = {
  doc: string;
  version: string;
  started: number;
  ended: number | null;
};
// Only immutable, digest-checked manifest summaries survive between requests.
const cache = new Map<string, Progress>();

export async function recordingPage(
  bucket: R2Bucket,
  url: URL,
  activity: () => Promise<Record<string, unknown>>,
) {
  const after = url.searchParams.get("after") || "";
  const root = await bucket.get("v2/current");
  if (!root) throw Error("Missing audio index");
  const index = await root.json();
  const keys = new Map<string, string>();
  for (const v of ["v2", "v1"])
    for (const [id, rev] of Object.entries(documents(index, v)))
      keys.set(v + "/" + id, String(rev));
  const books = new Map<string, Book>();
  const events = new Map<string, Take["spans"]>();
  let adaptive: Adaptive | undefined;
  let offline = false,
    incomplete = false,
    now = Date.now();
  if (!after) {
    try {
      const result = await activity();
      now = Number(result.now);
      adaptive = result.adaptive as Adaptive | undefined;
      if (result.books === null) offline = true;
      for (const job of (result.books ?? []) as Book[]) {
        if (job.state !== "observed") books.set(job.id, job);
      }
      for (const e of result.rows as Event[]) {
        const key = e.version + "/" + e.doc;
        const spans = events.get(key) ?? [];
        spans.push([e.started, e.ended]);
        events.set(key, spans);
      }
    } catch {
      offline = true;
      now = Date.now();
    }
  }
  if (
    !after &&
    root.etag &&
    url.searchParams.get("known") === root.etag &&
    !offline &&
    !adaptive &&
    !books.size &&
    !events.size
  )
    return new Response(null, { status: 204 });
  const ids = [...keys.keys()].filter((k) => k > after).sort();
  // Include active editions even before their first group has been published.
  const page = new Set(ids.slice(0, 32));
  // Attach queue state on the first page even if this edition sorts later.
  // Later pages may repeat its manifest without the transient activity data.
  for (const key of books.keys()) page.add(key);
  const unpublished = [...events.keys()].filter(
    (k) => !keys.has(k) && !books.has(k),
  );
  if (unpublished.length > 12) incomplete = true;
  for (const key of unpublished.slice(0, 12)) page.add(key);
  for (const key of [...events.keys()].filter((k) => keys.has(k)).slice(0, 6))
    page.add(key);
  const queue = [...page],
    rows: Take[] = [];
  let release: Promise<{ id: string } | undefined> | undefined;
  async function read() {
    while (queue.length) {
      const key = queue.shift()!;
      const [version, id] = key.split("/");
      const rev = keys.get(key);
      const book = books.get(key);
      try {
        let row: Progress;
        if (rev) {
          const cached = cache.get(key + rev);
          if (cached) row = cached;
          else {
            const file = await bucket.get("v2/" + rev);
            if (!file) throw Error("Manifest missing");
            const m = summarize(await file.text(), id, rev, {});
            row = {
              address: m.document,
              total: m.total,
              available: m.available,
              updated: file.uploaded.getTime(),
            };
            if (cache.size >= 24000) cache.delete(cache.keys().next().value!);
            cache.set(key + rev, row);
          }
        } else if (book) {
          row = {
            address: book.address,
            available: book.published,
            total: book.total,
            updated: 0,
          };
        } else {
          release ??= bucket
            .get("private/timings/current")
            .then((r) => r?.json<{ id: string }>());
          const { plan } = await planMetadata(bucket, (await release)!.id, id);
          row = {
            address: plan.address ?? plan.document,
            available: 0,
            total: 0,
            updated: 0,
          };
        }
        rows.push({
          ...row,
          version,
          phase: book?.state,
          spans: events.get(key) ?? [],
        });
      } catch {
        incomplete = true;
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, read));
  return Response.json({
    rows,
    revision: root.etag,
    adaptive,
    incomplete,
    offline,
    now,
    next: ids.length > 32 ? ids[31] : "",
  } satisfies Snapshot);
}
