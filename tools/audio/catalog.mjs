export async function hash(value) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export async function catalog(env, id) {
  // Keep individual pilot uploads readable alongside the packed corpus.
  const entry =
    env.DB &&
    (await env.DB.prepare("SELECT archive,offset,size FROM catalog WHERE id=?")
      .bind(id)
      .first());
  let raw;
  if (entry) {
    const source = await env.AUDIO.get("plans/" + entry.archive, {
      range: { offset: entry.offset, length: entry.size },
    });
    if (!source) throw Error("Missing archive");
    raw = await new Response(
      source.body.pipeThrough(new DecompressionStream("gzip")),
    ).text();
  } else {
    const source = await env.AUDIO.get("catalog/" + id);
    if (!source) return null;
    raw = await source.text();
  }
  if ((await hash(raw)) !== id) throw Error("Catalog integrity");
  const groups = JSON.parse(raw);
  const chapters = [];
  for (const [i, group] of groups.entries()) {
    if (!group.length || group.length > 10000) throw Error("Invalid catalog");
    let chapter = chapters.at(-1);
    if (!chapter || chapter.text.length + 2 + group.length > 9500) {
      chapter = { text: "", offsets: new Map() };
      chapters.push(chapter);
    }
    if (chapter.text) chapter.text += "\n\n";
    chapter.offsets.set(i, chapter.text.length);
    chapter.text += group;
  }
  return { groups, chapters };
}
