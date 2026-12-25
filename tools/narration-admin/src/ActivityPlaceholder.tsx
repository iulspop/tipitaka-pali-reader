export function ActivityPlaceholder(props: {
  growth?: boolean;
  title: string;
  hint: string;
}) {
  return (
    <div class="activity-placeholder" role="status">
      <svg viewBox="0 0 88 64" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
        {props.growth ? (
          <g stroke-linecap="round" stroke-linejoin="round">
            <ellipse cx="44" cy="55" rx="28" ry="4" opacity=".28" />
            <path d="M44 55Q43 29 62 18M44 47Q40 34 25 28" />
            <path d="M48 33Q44 12 74 9Q71 34 48 33Z" fill="currentColor" fill-opacity=".16" />
            <path d="M41 40Q40 21 14 21Q20 43 41 40Z" fill="#77c8b9" fill-opacity=".18" stroke="#77c8b9" />
            <path d="M34 6v8m-4-4h8" />
          </g>
        ) : (
          <g>
            <circle cx="42" cy="32" r="30" opacity=".22" />
            <circle cx="34" cy="29" r="16" fill="currentColor" fill-opacity=".14" />
            <path d="M34 13v16l-12 11" opacity=".65" />
            <circle cx="56" cy="43" r="10" stroke="#77c8b9" fill="#77c8b9" fill-opacity=".16" />
            <circle cx="59" cy="22" r="5" />
            <circle cx="35" cy="53" r="3" stroke="#77c8b9" />
          </g>
        )}
      </svg>
      <div><strong>{props.title}</strong><p>{props.hint}</p></div>
    </div>
  );
}
