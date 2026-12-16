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

// Split only on a known size rejection or before submission. Keep separator
// characters in the original UTF-16 coordinate system used by the player.
export function splitInput(text, limit = 4500) {
  const parts = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(text.length, start + limit);
    if (end < text.length) {
      const slice = text.slice(start, end);
      const lower = Math.floor(limit * 0.55);
      for (const pattern of [/\n\n/g, /[.!?。]\s+/gu, /\s+/gu]) {
        const match = [...slice.matchAll(pattern)].at(-1);
        if (match && match.index >= lower) {
          end = start + match.index + match[0].length;
          break;
        }
      }
      if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    }
    const raw = text.slice(start, end);
    const clean = raw.trim();
    if (clean) parts.push({ start: start + raw.indexOf(clean), text: clean });
    start = end;
  }
  return parts;
}

// Reuse the original progressive window, then restrict a new paid request to
// the missing run around the listener. A completed neighboring group or a
// natural section start is a hard boundary. Preserve whole short performances.
export function missingRun(batch, index, entries, sections, shortWork) {
  const boundaries = new Set(shortWork ? [] : sections);
  let start = index,
    end = index + 1;
  while (
    start > batch.start &&
    !boundaries.has(start) &&
    !entries[start - 1]?.length
  )
    start--;
  while (end < batch.end && !boundaries.has(end) && !entries[end]?.length)
    end++;
  return [start, end];
}
