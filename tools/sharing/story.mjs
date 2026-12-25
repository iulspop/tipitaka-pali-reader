import { Buffer } from "node:buffer";
import { deflateSync } from "node:zlib";

// Palette PNG with a small, trusted glyph atlas. No user HTML, foreign URLs,
// audio fetch or mutable storage on unfurl. Keep the play mark in the safe crop.
function chunk(tag, data) {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length);
  out.write(tag, 4);
  data.copy(out, 8);
  let crc = 0xffffffff;
  for (const byte of out.subarray(4, -4)) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, out.length - 4);
  return out;
}
export async function storyImage(assets, pack) {
  const res = await assets.fetch(
    new Request("https://tipitakapalireader.org/routing/story-font.json"),
  );
  if (!res.ok) throw Error("No story font");
  const font = await res.json();
  const w = 720,
    h = 1280,
    stride = w + 1,
    pixels = Buffer.alloc(stride * h);
  const row = (y) => y * stride + 1;
  const palette = Buffer.alloc(768);
  function ramp(k, a, b) {
    for (let i = 0; i < 64; i++)
      a.forEach(
        (v, j) =>
          (palette[3 * (k + i) + j] = Math.round(v + ((b[j] - v) * i) / 63)),
      );
  }
  ramp(0, [21, 17, 15], [65, 40, 23]);
  ramp(64, [36, 26, 20], [255, 203, 129]);
  ramp(128, [36, 26, 20], [255, 242, 220]);
  ramp(192, [36, 26, 20], [226, 194, 162]);
  for (let y = 0; y < h; y++) {
    const d = (y - 515) / 770;
    pixels.fill(Math.round(46 * Math.max(0, 1 - d * d)), row(y), row(y) + w);
  }
  function rule(y, l, r, tone = 80) {
    pixels.fill(tone, row(y) + l, row(y) + r);
  }
  for (let y = 28; y < h - 28; y++) {
    rule(y, 28, 30);
    rule(y, 690, 692);
  }
  for (const y of [28, 29, h - 30, h - 29]) rule(y, 28, 692);
  const clean = (s, f) =>
    [...s.normalize().trim().replace(/\s+/gu, " ")].every((ch) => f[ch])
      ? s.normalize().trim().replace(/\s+/gu, " ")
      : "";
  function draw(s, f, y, base, gap = 0) {
    const letters = [...s];
    let x = Math.round(
      (w - letters.reduce((sum, ch) => sum + f[ch][0] + gap, 0) + gap) / 2,
    );
    for (const ch of letters) {
      const [advance, left, top, width, data] = f[ch],
        mask = Buffer.from(data, "base64");
      for (const [i, a] of mask.entries())
        if (a > 12) {
          pixels[
            row(y + top + Math.floor(i / width)) + x + left + (i % width)
          ] = base + (a >> 2);
        }
      x += advance + gap;
    }
  }
  function text(s, f, y, base, limit, height) {
    const lines = [];
    const width = (l) => [...l].reduce((sum, ch) => sum + f[ch][0], 0);
    let line = "";
    for (const token of s.split(" ")) {
      const next = [line, token].filter(Boolean).join(" ");
      if (width(next) <= 586) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      line = token;
      if (width(line) > 586 || lines.length >= limit) break;
    }
    if (line) lines.push(line);
    if (lines.length > limit || width(lines.at(-1)) > 586) {
      lines.length = Math.min(lines.length, limit);
      let last = lines.at(-1);
      while (width(last + "…") > 586) last = last.slice(0, -1);
      lines[lines.length - 1] = last + "…";
    }
    lines.forEach((l, i) =>
      draw(
        l.trim(),
        f,
        Math.round(y + (i - (lines.length - 1) / 2) * height),
        base,
      ),
    );
  }
  const parts = pack.title.trim().split(/ {2,}/);
  const code =
    parts.length > 1 ? clean(parts.shift().toUpperCase(), font.meta) : "";
  draw(code && code.length < 22 ? code : "TIPIṬAKA", font.meta, 159, 64, 4);
  text(
    clean(parts.join(" "), font.title) || "Pāḷi Reader",
    font.title,
    292,
    64,
    3,
    59,
  );
  rule(413, 120, 600);
  const first = pack.rows.find((r) => r.lang === "pi") || pack.rows[0];
  const quote =
    first.lang === "pi" ? clean(first.text, font.text) : "Pāḷi Reader";
  if (quote) text(quote, font.text, 502, 128, 2, 50);
  for (let y = -84; y <= 84; y++) {
    const radius = Math.round(Math.sqrt(84 * 84 - y * y));
    rule(640 + y, 360 - radius, 360 + radius, 126);
    if (Math.abs(y) < 39)
      rule(640 + y, 339, 404 - Math.floor(Math.abs(y) * 1.66), 0);
  }
  const english = clean(
    pack.rows.find((r) => r.lang === "en")?.text || "",
    font.translation,
  );
  if (english) text(english, font.translation, 861, 192, 4, 48);
  else
    text(
      pack.audio ? "Listen in Pāḷi" : "Read this passage",
      font.translation,
      861,
      192,
      4,
      48,
    );
  rule(1031, 100, 620);
  draw("Tipiṭaka Pāḷi Reader", font.translation, 1127, 64);
  draw("palireader.org", font.meta, 1182, 192, 2);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w);
  header.writeUInt32BE(h, 4);
  header[8] = 8;
  header[9] = 3;
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("PLTE", palette),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
