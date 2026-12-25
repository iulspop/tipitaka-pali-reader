import { createSignal, For, Show, onCleanup, createEffect } from "solid-js";


const paths = {
  agents: "M9 7 4 12l5 5m6-10 5 5-5 5M13 4l-2 16",
  overview: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  reading: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
  audio: "M3 10v4m4-8v12m5-16v20m5-16v12m4-8v4",
  feedback: "M3 4h18v13H9l-6 4zM7 9h10m-10 4h6",
  admin:
    "M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  list: "M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11",
  exit: "M10 4H4v16h6M9 12h12m-5-5 5 5-5 5",
  chevron: "m6 9 6 6 6-6",
};

export function Icon(props: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.65"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d={paths[props.name]} />
    </svg>
  );
}

// Build the menu only from sections already rendered for this role and dataset.
// Preserve the URL hash, which identifies a saved investigation.
function Sections() {
  const [items, setItems] = createSignal<HTMLElement[]>([]);
  const [open, setOpen] = createSignal(false);
  let root!: HTMLDivElement;
  let trigger!: HTMLButtonElement;
  const buttons = () => Array.from(root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
  function show(last = false) {
    setItems(Array.from(document.querySelectorAll<HTMLElement>(
      "main .ranking h3, main h2, main.studio h1, .growth > details > summary"
    )).filter(el => el.getClientRects().length && el.textContent?.trim()));
    setOpen(true);
    queueMicrotask(() => buttons().at(last ? -1 : 0)?.focus({preventScroll:true}));
  }
  createEffect(() => {
    if (!open()) return;
    const close = (e: Event) => { if (!root.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", close, true);
    document.addEventListener("focusin", close);
    onCleanup(() => {
      document.removeEventListener("pointerdown", close, true);
      document.removeEventListener("focusin", close);
    });
  });
  return (
    <div class="section-picker" ref={root} onKeyDown={e => {
      if (e.key === "Escape" && open()) {
        e.preventDefault();
        setOpen(false);
        trigger.focus();
      } else if (["ArrowDown","ArrowUp","Home","End"].includes(e.key)) {
        e.preventDefault();
        if (!open()) return show(e.key === "ArrowUp" || e.key === "End");
        const list = buttons();
        const i = list.indexOf(document.activeElement as HTMLButtonElement);
        const next = e.key === "Home" ? 0 : e.key === "End" ? -1 : i + (e.key === "ArrowDown" ? 1 : -1);
        list.at(next % list.length)?.focus();
      }
    }}>
      <button ref={trigger} type="button" class="section-trigger" aria-label="Sections"
        aria-haspopup="menu" aria-expanded={open()} onClick={() => open() ? setOpen(false) : show()}>
        <Icon name="list" />Sections<Icon name="chevron" />
      </button>
      <Show when={open()}>
        <div role="menu" aria-label="Sections" class="section-menu">
          <For each={items()} fallback={<p>No sections available yet</p>}>
            {(el) => <button type="button" role="menuitem" tabindex="-1" onClick={() => {
              setOpen(false);
              if (!el.isConnected) return;
              el.tabIndex = -1;
              el.focus({preventScroll:true});
              el.scrollIntoView({block:"start"});
            }}>{el.textContent}</button>}
          </For>
        </div>
      </Show>
    </div>
  );
}

export function PageHeading(props: {
  title: string;
  sample: boolean;
  showSections: boolean;
}) {
  return (
    <header class="page-heading">
      <div>
        <h1>{props.title}</h1>
        <Show when={props.sample}>
          <span class="sample-note">
            {props.title==="Agents experience"?"Synthetic data · sample requests and research checks":"Synthetic data · 500 simulated narration starts"}
          </span>
        </Show>
      </div>
      <Show when={props.showSections}>
        <Sections />
      </Show>
    </header>
  );
}

export function Reservation(props: {
  title: string;
  bytes?: number;
  limit: number;
}) {
  const amount = () =>
    Number.isFinite(props.bytes) ? props.bytes! / 1e9 : undefined;
  return (
    <article>
      <h3>{props.title}</h3>
      <Show
        when={amount() !== undefined}
        fallback={
          <>
            <strong>—</strong>
            <p>Reservations unavailable.</p>
          </>
        }
      >
        <strong>{amount()!.toFixed(2)} GB</strong>
        <p>Reserved this month · {props.limit} GB allowance</p>
        <progress
          max={props.limit}
          value={amount()}
          aria-label={props.title + " reservations"}
        />
      </Show>
    </article>
  );
}
