import { readingCues } from "./reading.mjs";
import { contextURL, playbackCues } from "./catalog.mjs";
import { clipAlternates } from "./transcript.mjs";
const escape = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
export function page(pack, p, host) {
  const clip = p.kind === "clip",
    url = host + "/" + (clip ? "c" : "q") + "/" + p.id;
  const media = (kind) =>
    host + "/share-media/" + p.id + "/" + pack[kind].sha + "/" + kind;
  const a = pack.audio,
    poster = clip
      ? {
          width: 720,
          height: 1280,
          alt: "Play " + pack.title + " · Tipiṭaka Pāḷi Reader",
        }
      : pack.poster;
  const image = clip
    ? url + "/cover.png"
    : poster
      ? media("poster")
      : host + "/icons/Icon-512.png";
  const cues = clip
    ? !a
      ? readingCues(pack.rows)
      : playbackCues(
          a,
          p.timedAudio === a.sha && p.words ? JSON.parse(p.words) : null,
        )
    : [];
  const context = contextURL(pack);
  if (!clip) context.searchParams.set("via", "share");
  const title = escape(pack.title),
    description = escape(
      pack.rows
        .map((r) => r.text)
        .join(" ")
        .slice(0, 200),
    );
  return `<!doctype html><html lang="en"><head data-publication>
 <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
 <title>${title} · Tipiṭaka Pāḷi Reader</title>
 <link rel="canonical" href="${url}"><meta name="robots" content="noindex">
 <meta name="author" content="${escape(pack.credit)}">
 <meta name="description" content="${escape(pack.disclosure)} · ${escape(pack.pack)}">
 ${clip ? `<link rel="alternate" type="text/html" title="Text version" href="/q/${p.parent}">` : ""}
 ${clip ? clipAlternates(url).map(({ type, href }) =>
    `<link rel="alternate" type="${type}" href="${href}">`).join("\n ") : ""}
 <meta property="og:type" content="article"><meta property="og:title" content="${title}">
 <meta property="og:description" content="${description}"><meta property="og:url" content="${url}">
 <meta property="og:image" content="${image}">
 <meta property="og:image:type" content="${poster && !clip ? "image/jpeg" : "image/png"}">
 <meta property="og:image:width" content="${poster?.width || 512}"><meta property="og:image:height" content="${poster?.height || 512}">
 <meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${image}">
 <meta property="og:image:alt" content="${escape(poster?.alt || "Tipiṭaka Pāḷi Reader")}">
 <link rel="stylesheet" href="/sharing.css"><script defer src="/sharing-telemetry.js"></script><script defer src="/sharing.js"></script>
 </head><body class="tpr-publication${clip ? " story" : ""}"><main data-kind="${p.kind}">
 <section class="folio"><h1>${title}</h1>
 
 <article>${pack.rows.map((r, i) => `<p dir="auto" class="${r.id === pack.rows[i - 1]?.id ? "paired" : ""}" lang="${r.lang}" data-passage="${r.id}" data-row="${i}">${escape(r.text)}</p>`).join("")}</article>
 <div class="signature">Tipiṭaka Pāḷi Reader</div>
 ${clip ? (!a ? `<small class="reading-mode" data-cues="${escape(JSON.stringify(cues))}">Reading clip · No audio</small>` : `<audio controls preload="none" aria-label="Listen to passage" data-cues="${escape(JSON.stringify(cues))}" src="${media("audio")}"></audio>`) : ""}
 </section>
 <nav><a id="context" href="${escape(context.href)}">Read in context</a></nav>
 <p role="status"></p>
 </main></body></html>`;
}
