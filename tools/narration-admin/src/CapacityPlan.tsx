import { createMemo, createSignal, For, Show } from "solid-js";
import { recordingWork, scenarios } from "./capacity";
const fmt = (value: number) => value.toLocaleString("en");

export function CapacityPlan(props: {
  attempts: Parameters<typeof recordingWork>[0];
  slots: number;
  ceiling: number;
  budget: number | null;
  paused: boolean;
}) {
  const work = createMemo(() => recordingWork(props.attempts));
  const [batches, setBatches] = createSignal(1);
  return (
    <details class="capacity-plan">
      <summary>Estimate daily listening capacity</summary>
      <Show
        when={work()}
        fallback={
          <p>
            Estimates need three completed recordings in the recent attempts
            list.
          </p>
        }
      >
        {(sample) => {
          const rows = createMemo(() =>
            scenarios(
              sample(),
              batches(),
              props.slots,
              props.ceiling,
              props.budget,
            ),
          );
          return (
            <>
              <p>
                Based on {sample().count} completed recordings in recent
                attempts, averaging {(sample().ms / 1000).toFixed(1)} seconds
                and {fmt(Math.round(sample().chars))} characters. Retakes count
                toward the average. Benchmark trials, failures and cache hits
                are excluded.
              </p>
              <Show when={props.paused}>
                <p>
                  Generation is paused. These estimates assume service resumes.
                </p>
              </Show>
              <label>
                New batches per uncached listener
                <input
                  type="number"
                  min="1"
                  max="100"
                  value={Number.isNaN(batches()) ? "" : batches()}
                  onInput={(e) => setBatches(e.currentTarget.valueAsNumber)}
                />
              </label>
              <Show
                when={rows().length}
                fallback={<p>Enter a whole number from 1 to 100.</p>}
              >
                <div class="scroll">
                  <table aria-label="Daily listening estimates">
                    <thead>
                      <tr>
                        <th>Listeners</th>
                        <th>Fully cached</th>
                        <th>Calls</th>
                        <th>Avg. slots</th>
                        <th>Characters</th>
                        <th>Credits</th>
                        <th>Capacity</th>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={rows()}>
                        {(r) => (
                          <tr>
                            <td>{fmt(r.listeners)}</td>
                            <td>{r.warm}%</td>
                            <td>{fmt(r.calls)}</td>
                            <td>{r.required.toFixed(2)}</td>
                            <td>{fmt(r.chars)}</td>
                            <td>
                              {r.credits == null ? "Unknown" : fmt(r.credits)}
                            </td>
                            <td>
                              {r.limits.join(" · ") || "Within daily limits"}
                            </td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </div>
              </Show>
              <p>
                Assumes evenly spaced arrivals over 24 hours and distinct
                requests. Shared work can reduce demand. Bursts and retries need
                extra capacity. Credits are unknown if any sampled job lacks a
                reported cost. Changing this estimate has no effect on
                generation.
              </p>
            </>
          );
        }}
      </Show>
    </details>
  );
}
