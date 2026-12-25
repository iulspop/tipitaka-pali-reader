import { normalize } from "../contracts/events.mjs";
import { summarize } from "../queries/analysis.mjs";
import { pathToFileURL } from "node:url";

export const fixtureClock = Date.UTC(2026, 11, 22, 12);
function identifier(n, size = 32) {
  return n.toString(16).padStart(size, "0");
}
export function* fixtures(readers = 10, now = fixtureClock) {
  for (let i = 0; i < readers * 50; i++) {
    const slow = i % 5 === 0,
      start = now - 7200000 + i;
    const base = {
      schema_version: 1,
      trace_id: identifier(i + 1),
      span_id: identifier(i + 1, 16),
      interaction_id: identifier(i + 1),
      name: "narration.start",
      requested_voice: "george",
      browser_family: slow ? "safari" : "chrome",
      entry_point: "selection",
    };
    const env = { STAGE: "test", RELEASE: "fixture-a" };
    yield normalize(
      {
        ...base,
        phase: "start",
        occurred_at_ms: start,
        event_id: identifier(i * 2 + 1),
      },
      "reader",
      env,
      start,
    );
    const ms = slow ? 18000 : 1600;
    yield normalize(
      {
        ...base,
        phase: "finish",
        occurred_at_ms: start + ms,
        event_id: identifier(i * 2 + 2),
        duration_ms: ms,
        delivered_voice: "george",
        outcome: "success",
        cache_layer: slow ? "miss" : "hit",
      },
      "reader",
      env,
      start + ms,
    );
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  for (const dau of [10, 100, 1000]) {
    const rows = [...fixtures(dau)];
    const bytes = Buffer.byteLength(JSON.stringify(rows));
    const before = performance.now();
    const report = summarize(
      rows,
      fixtureClock,
      fixtureClock - 86400000,
      fixtureClock,
    );
    console.log(
      JSON.stringify({
        dau,
        events: rows.length,
        bytes,
        local_ms: Math.round(performance.now() - before),
        narration: report.indicators[3],
      }),
    );
  }
}
