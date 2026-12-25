// A proof about TPR deliveries, never an estimate of provider queue depth.
// The caller has independently reconciled the closed producer journals with
// physical SQL rows, daily receipt groups, checksums and a pinned catalog.
import { isDeepStrictEqual } from "node:util";

export const committedMethod = "committed-receipts-v1";
import {observationIntervalMs} from "./timing-bounds.mjs";
const version = (value) =>
  typeof value === "string" && /^[a-f0-9]{32}$/.test(value);

function validateSample(sample, scope, fencedAt, now) {
  const { checked, deliveryMetrics, history, ...saved } = sample;
  if (
    !isDeepStrictEqual(saved, scope) ||
    !Number.isSafeInteger(checked) ||
    checked <= fencedAt ||
    checked > now ||
    !Number.isSafeInteger(history?.releases) ||
    history.releases < 1 ||
    !/^[a-f0-9]{64}$/.test(history.digest) ||
    !Number.isSafeInteger(deliveryMetrics?.until) ||
    deliveryMetrics.until <= fencedAt ||
    deliveryMetrics.until > checked ||
    ![deliveryMetrics.input, deliveryMetrics.output].every(
      (n) => n === scope.rows || (scope.rows === 0 && n === null),
    )
  )
    throw Error("Invalid committed receipt observation");
}

export async function committedEvidence({
  state,
  expected,
  journal,
  history,
  deliveryMetrics,
  checked,
  fencedAt,
  began,
  writerVersions,
  record,
}) {
  const acknowledged = [...journal.counts.values()].reduce((n, x) => n + x, 0);
  if (
    acknowledged !== expected.rows ||
    journal.versions.length !== 5 ||
    !journal.versions.every(version)
  )
    throw Error("Incomplete delivery acknowledgements");
  const key = "daily/v1/committed/" + expected.table;
  const scope = {
    ...expected,
    method: committedMethod,
    acknowledged,
    writerVersions,
  };
  let original = await state.get(key);
  if (record) {
    const current = { ...scope, checked, history, deliveryMetrics };
    validateSample(current, scope, fencedAt, checked);
    if (!original) {
      await state.put(key, JSON.stringify(current), {
        onlyIf: { etagDoesNotMatch: "*" },
      });
      original = await state.get(key);
    }
  }
  if (!version(original?.etag))
    throw Error("Missing committed receipt observation");
  const first = await original.json();
  validateSample(first, scope, fencedAt, checked);
  if (record && !isDeepStrictEqual(first.history, history))
    throw Error("Intake history changed between delivery observations");
  const earliest = first.checked + observationIntervalMs;
  if (
    record &&
    (began < earliest ||
      deliveryMetrics.until <
        first.deliveryMetrics.until + observationIntervalMs)
  )
    return { phase: "awaiting-confirmation", earliest, acknowledged };
  return {
    phase: "observed",
    earliest,
    history: first.history,
    proof: {
      method: committedMethod,
      observationVersion: original.etag,
      acknowledged,
    },
  };
}
