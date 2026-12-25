import { preferred } from "../../audio/versions.mjs";
import { createHash } from "node:crypto";

type Labels = Record<string, string>;
type Row = { seconds: number; asset: string; timing: string };
const digest = /^[0-9a-f]{64}$/;
export function summarize(
  raw: string,
  edition: string,
  revision: string,
  labels: Labels,
) {
  if (createHash("sha256").update(raw).digest("hex") !== revision)
    throw Error("Invalid digest");
  const m = JSON.parse(raw) as {
    version: number;
    edition: string;
    document: string;
    entries: Row[][];
  };
  if (
    m.version !== 2 ||
    m.edition !== edition ||
    typeof m.document !== "string" ||
    !m.entries?.length
  )
    throw Error("Invalid manifest");
  let available = 0,
    seconds = 0,
    prefixSeconds = 0,
    firstGap: number | null = null;
  const runs: { first: number; last: number; seconds: number }[] = [];
  for (const [i, row] of m.entries.entries()) {
    if (!Array.isArray(row)) throw Error("Invalid group");
    if (!row.length) {
      firstGap ??= i + 1;
      continue;
    }
    const take = row[0];
    if (
      !Number.isFinite(take.seconds) ||
      take.seconds <= 0 ||
      !digest.test(take.asset) ||
      !digest.test(take.timing)
    )
      throw Error("Invalid take");
    let run = runs.at(-1);
    if (!run || run.last !== i) {
      run = { first: i + 1, last: i + 1, seconds: 0 };
      runs.push(run);
    }
    run.last = i + 1;
    run.seconds += take.seconds;
    available++;
    seconds += take.seconds;
    if (firstGap === null) prefixSeconds = seconds;
  }
  return {
    edition,
    revision,
    document: m.document,
    label: labels[m.document] ?? labels[m.document.split(":")[0]] ?? m.document,
    available,
    total: m.entries.length,
    runs,
    firstGap,
    prefixSeconds,
    seconds,
  };
}
type Summary = ReturnType<typeof summarize>;
export type Coverage = Summary & {
  work?: { first: number; remaining: number };
};

// Sum provider input lengths without batch separators. Use the same UTF-16
// units as the scheduler. Never send source text to the dashboard.
export function missingText(row: Summary, groups?: string[]) {
  if (!Array.isArray(groups) || groups.length !== row.total) return;
  let remaining = 0,
    first = 0,
    next = 0;
  for (const [i, group] of groups.entries()) {
    if (typeof group !== "string" || !group.length) return;
    if (row.runs[next]?.last === i) next++;
    if (row.runs[next]?.first <= i + 1) continue;
    remaining += group.length;
    if (next === (row.firstGap === 1 ? 0 : 1)) first += group.length;
  }
  return { first, remaining };
}

export async function coverage(
  bucket: R2Bucket,
  url: URL,
  labels: Labels,
  readGroups?: (id: string) => Promise<string[] | undefined>,
) {
  const after = url.searchParams.get("after") ?? "";
  if (after && !digest.test(after)) return new Response(null, { status: 400 });
  const requested = url.searchParams.get("ids")?.split(",");
  if (
    requested &&
    (after ||
      requested.length > 20 ||
      new Set(requested).size !== requested.length ||
      requested.some((id) => !digest.test(id)))
  )
    return new Response(null, { status: 400 });
  const current = await bucket.get("v2/current");
  if (!current) return new Response(null, { status: 503 });
  const documents: Record<string, string> = preferred(await current.json());
  // Only resolve selected public editions. Never accept a manifest key from the browser.
  if (requested?.some((id) => !Object.hasOwn(documents, id)))
    return new Response(null, { status: 409 });
  const ids =
    requested ??
    Object.keys(documents)
      .filter((id) => id > after)
      .sort();
  const rows: Coverage[] = [];
  // Limit concurrent manifest reads and never open PCM for a coverage check.
  const page = ids.slice(0, 20);
  for (let i = 0; i < page.length; i += 4) {
    rows.push(
      ...(await Promise.all(
        page.slice(i, i + 4).map(async (edition) => {
          const rev = documents[edition];
          if (!digest.test(edition) || !digest.test(rev))
            throw Error("Invalid pointer");
          const file = await bucket.get("v2/" + rev);
          if (!file) throw Error("Missing manifest");
          const row: Coverage = summarize(
            await file.text(),
            edition,
            rev,
            labels,
          );
          if (row.firstGap !== null && readGroups) {
            try {
              row.work = missingText(row, await readGroups(edition));
            } catch {
              // Keep verified manifest coverage usable during a catalog outage.
            }
          }
          return row;
        }),
      )),
    );
  }
  return Response.json({
    rows,
    next: ids.length > page.length ? page.at(-1) : null,
  });
}
