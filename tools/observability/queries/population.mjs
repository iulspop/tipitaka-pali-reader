import { enums, journeys } from "../contracts/events.mjs";

export const definitions = {
  "reader.start": "reader_start_v1",
  "document.open": "document_open_v1",
  "search.execute": "search_execute_v1",
  "narration.start": "voice_start_v1",
  "feedback.send": "feedback_send_v1",
};
export const categories = Object.keys(enums).filter((k) => k !== "phase");
export const sampleQuery = {
  version: 1,
  journey: "narration.start",
  window: "24h",
  measure: "attempt_counts",
  group_by: ["browser_family", "freshness"],
  filters: [{ field: "entry_point", op: "eq", value: "selection" }],
  definition: "voice_start_v1",
};
export function validPopulation(spec) {
  const group = spec.group_by === undefined ? [] : spec.group_by;
  const filters = spec.filters === undefined ? [] : spec.filters;
  const journey = spec.journey === undefined ? "narration.start" : spec.journey;
  return (
    typeof journey === "string" &&
    Object.hasOwn(journeys, journey) &&
    (spec.version === undefined || spec.version === 1) &&
    (spec.measure === undefined || spec.measure === "attempt_counts") &&
    (spec.definition === undefined ||
      spec.definition === definitions[journey]) &&
    Array.isArray(group) &&
    group.length <= 2 &&
    new Set(group).size === group.length &&
    group.every((k) => categories.includes(k)) &&
    Array.isArray(filters) &&
    filters.length <= 12 &&
    filters.every(
      (f) =>
        f &&
        typeof f === "object" &&
        Object.keys(f).length === 3 &&
        categories.includes(f.field) &&
        f.op === "eq" &&
        enums[f.field].includes(f.value),
    ) &&
    new Set(filters.map((f) => f.field)).size === filters.length
  );
}
export function cohort(rows, { group_by = [], filters = [] }) {
  const selected = rows.filter((r) =>
    filters.every((f) => r[f.field] === f.value),
  );
  const groups = new Map();
  for (const r of selected) {
    const values = Object.fromEntries(group_by.map((k) => [k, r[k] ?? null]));
    const key = JSON.stringify(values);
    const item = groups.get(key) || {
      values,
      good: 0,
      bad: 0,
      unknown: 0,
      excluded: 0,
      n: 0,
    };
    item[r.grade]++;
    if (r.grade !== "excluded") item.n++;
    groups.set(key, item);
  }
  return {
    selected,
    groups: [...groups.values()].sort((a, b) => b.n - a.n).slice(0, 200),
    suppressed: Math.max(0, groups.size - 200),
  };
}
