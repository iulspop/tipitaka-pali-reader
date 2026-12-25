// Mirror GeorgeBatch in lib/reader/george.dart. Keep the display offsets for
// word cues even though print marks are absent from the recording.
export function spokenLine(source, chanting = false) {
  if (chanting)
    source = source.replace(
      /\([23]×\)|\(Women:[^)]*\)|\||\{\d+\}|\[\d+\]/gu,
      (m) => " ".repeat(m.length),
    );
  const omit =
    /^\s*\d+\.\s*|\s+(?=\.(?!\.))|\s*\[[^\]]*\]|… pe …|\.\.\.|‘‘ | ’’’| ’’|‘ | ’/gu;
  const changes = new Map([
    ["… pe …", "…"],
    ["...", "…"],
    ["‘‘ ", "“"],
    [" ’’", "”"],
    [" ’’’", "”’"],
    ["‘ ", "‘"],
    [" ’", "’"],
  ]);
  const words = [];
  let text = "",
    cursor = 0;
  function append(end) {
    const span = source.slice(cursor, end);
    for (const { index, 0: word } of span.matchAll(/[\p{L}\p{M}\p{N}]+/gu))
      words.push([
        text.length + index,
        cursor + index,
        cursor + index + word.length,
      ]);
    text += span;
  }
  for (const m of source.matchAll(omit)) {
    append(m.index);
    text += changes.get(m[0]) ?? "";
    cursor = m.index + m[0].length;
    if (m[0].endsWith("’") && source.startsWith(" ti", cursor)) cursor++;
  }
  append(source.length);
  return { text, words };
}
