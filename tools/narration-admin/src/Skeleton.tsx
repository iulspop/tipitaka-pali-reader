import { Show } from "solid-js";

export function Skeleton(props: { label: string; hero?: boolean }) {
  return <div class="skeleton" role="status" aria-label={props.label} aria-busy="true">
    <Show when={props.hero}>
      <div class="skeleton-hero" aria-hidden="true">
        <i /><div><i /><i /><i /><i /><i /></div>
      </div>
    </Show>
    <div class="skeleton-lines" aria-hidden="true"><i /><i /><i /></div>
  </div>;
}
