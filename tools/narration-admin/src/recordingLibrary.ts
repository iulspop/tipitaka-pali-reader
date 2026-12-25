import catalog from "../../observability/contracts/documents.generated.mjs";
import type { Snapshot, Take } from "./recordingApi";

export type Entry = { id: string; code: string; title: string; group: number };
export type Cell = Entry & { state: number; take?: Take };
const all = Object.entries(catalog);
const split = new Set(
  all.filter(([key]) => !key.endsWith(":0")).map(([key]) => key.split(":")[0]),
);
export const library: Entry[] = all.flatMap(([id, [basket, n, t]]) => {
  const [book, p] = id.split(":");
  if (p === "0" && split.has(book)) return [];
  const code = String(n);
  const group =
    basket === 0
      ? ["DN", "MN", "SN", "AN", ""].indexOf(code.split(" ")[0])
      : Number(basket) + 4;
  return [{ id, code, title: String(t), group: group < 0 ? 4 : group }];
});
const ids = new Map(library.map((d) => [d.id, d]));
const byBook = new Map<string, Entry[]>();
for (const d of library) {
  const b = d.id.split(":")[0];
  if (!byBook.has(b)) byBook.set(b, []);
  byBook.get(b)!.push(d);
}
export function resolve(address: string) {
  const [b, p = "0"] = address.split(":");
  return (
    ids.get(b + ":" + p) ??
    byBook
      .get(b)
      ?.slice()
      .reverse()
      .find((d) => Number(d.id.split(":")[1]) <= Number(p))
  );
}
export function project(data: Snapshot, version: string) {
  const found = new Map<string, Cell>();
  const recent = new Map<string, Cell>();
  let missing = 0;
  for (const take of data.rows) {
    if (version && version !== take.version) continue;
    const doc = resolve(take.address);
    if (!doc) {
      missing++;
      continue;
    }
    const running =
      take.spans.some(([, end]) => end === null) ||
      ["recording", "encoding", "verifying"].includes(take.phase ?? "");
    const state = running
      ? 3
      : !take.available
        ? 0
        : take.available === take.total
          ? 1
          : 2;
    const cell = { ...doc, state, take };
    const prev = found.get(doc.id);
    // Count a document once. A complete version outranks a partial copy.
    if (!prev || [0, 2, 1, 3][state] > [0, 2, 1, 3][prev.state])
      found.set(doc.id, cell);
    if (take.phase || take.spans.length || take.updated > data.now - 3600000) {
      const key = doc.id + take.version;
      if (!recent.has(key) || running || take.spans.length)
        recent.set(key, cell);
    }
  }
  const time = (c: Cell) =>
    Math.max(c.take!.updated, ...c.take!.spans.map(([, e]) => e ?? Infinity));
  const activity = [...recent.values()].sort(
    (a, b) =>
      Number(b.state === 3) - Number(a.state === 3) || time(b) - time(a),
  );
  const cells: Cell[] = library.map(
    (d) => found.get(d.id) ?? { ...d, state: 0 },
  );
  return { cells, activity, missing };
}
export function sampleRecordings(): Snapshot {
  const now = Date.now(),
    rows: Take[] = [];
  const ready = [8, 28, 41, 23, 20, 18, 7, 18, 10, 5, 2],
    v2 = [6, 20, 28, 16, 14, 12, 5, 13, 7, 3, 2],
    v1 = [4, 12, 18, 12, 10, 8, 3, 8, 4, 3, 0];
  const partial = [1, 1, 2, 1, 1, 2, 1, 1, 1, 0, 0],
    legacy = [0, 1, 1, 1, 1, 1, 0, 0, 0, 1, 0];
  const active = new Map([
    ["MN 10", 78],
    ["Chants", 46],
    ["DN 22", 21],
  ]);
  const latest = [
    "SN 1.1",
    "DHP 1-20",
    "MN 118",
    library.find((d) => d.group === 5)!.code,
    "AN 3.65",
    "DHP 21-32",
    "SN 56.11",
  ];
  const add = (
    d: Entry,
    version: string,
    available: number,
    end?: number,
    duration = 0,
  ) => {
    const when = end === undefined ? 0 : now - end * 60000;
    rows.push({
      address: d.id,
      version,
      total: 100,
      available,
      updated: when,
      spans: when ? [[when - duration * 60000, end === 0 ? null : when]] : [],
    });
  };
  const used = new Set<string>();
  const reserved = new Set<string>();
  for (let g = 0; g < ready.length; g++) {
    const pool = library.filter((d) => d.group === g);
    let seed = 73 + g;
    for (let i = pool.length - 1; i > 0; i--) {
      seed = (seed * 16807) % 2147483647;
      const j = seed % (i + 1);
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    let i = 0;
    for (const d of pool) {
      const progress = active.get(d.code),
        index = latest.indexOf(d.code);
      if (!used.has(d.code) && (progress || index >= 0)) {
        used.add(d.code);
        reserved.add(d.id);
        if (progress)
          add(
            d,
            "v2",
            progress,
            0,
            progress === 78 ? 40 : progress === 46 ? 28 : 9,
          );
        else {
          const modern = [0, 1, 3].includes(index);
          add(
            d,
            modern ? "v2" : "v1",
            100,
            [4, 11, 23, 34, 39, 47, 52][index],
            [7, 14, 18, 10, 6, 9, 5][index],
          );
          ready[g]--;
          (modern ? v2 : v1)[g]--;
        }
      }
    }
    for (const d of pool.filter((d) => !reserved.has(d.id))) {
      if (i < v2[g]) add(d, "v2", 100);
      if (i >= ready[g] - v1[g] && i < ready[g]) add(d, "v1", 100);
      if (i >= ready[g] && i < ready[g] + partial[g] + legacy[g])
        add(d, i < ready[g] + partial[g] ? "v2" : "v1", 42);
      i++;
    }
  }
  const windows = rows
    .filter((r) => r.spans.some((s) => s[1] === null))
    .map((r, i) => ({
      address: r.address,
      version: r.version,
      listeners: i === 0 ? 2 : 1,
      position: r.available - 1,
      seconds: [300, 180, 60][i] ?? 60,
    }));
  const adaptive = {
    windows,
    capacity: 5,
    active: 3,
    background: 1,
    generated: 438,
    heard: 359,
    unheardCredits: 14320,
    unreported: 2,
    pending: [
      { priority: 2, n: 2 },
      { priority: 3, n: 1 },
    ],
  };
  return { now, rows, adaptive, offline: false, incomplete: false, next: "" };
}
