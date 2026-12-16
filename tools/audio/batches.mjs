// Keep the existing reader group atomic. Choose a low content hash as a
// boundary so overlapping documents can converge after an insertion.
function mark(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++)
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}
export function batches(groups, policy = "stable", sections = new Set()) {
  const result = [];
  for (let start = 0; start < groups.length;) {
    const limit =
      policy === "progressive"
        ? ([350, 800, 2000][result.length] ?? 4500)
        : 4500;
    let end = start,
      n = -2,
      best = Infinity,
      cut;
    while (end < groups.length) {
      const group = groups[end];
      if (
        end > start &&
        (sections.has(end) ||
          n + 2 + group.length > limit ||
          policy === "paragraph")
      )
        break;
      n += 2 + group.length;
      end++;
      if (n >= limit * 0.55 && mark(group) < best) {
        best = mark(group);
        cut = end;
      }
    }
    if (end < groups.length && !sections.has(end) && cut) end = cut;
    const text = groups.slice(start, end).join("\n\n");
    result.push({ start, end, text, oversize: text.length > 4500 });
    start = end;
  }
  return result;
}
