// A plain HTML recovery page. Never echo the failed URL, query or selector.
module.exports = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,follow"><link rel="icon" href="/favicon.png">
<title>Page not found · Tipiṭaka Pāḷi Reader</title>
<style>
@font-face{font-family:Gentium;src:url(/assets/assets/fonts/reader/GentiumPlus-Italic.ttf);font-style:italic;font-display:swap}
@font-face{font-family:Inter;src:url(/assets/assets/fonts/reader/Inter.ttf);font-display:swap}
:root{color-scheme:light;--page:#fffdf6;--ink:#352a20;--action:#8a4319;--muted:#745945;--rule:#ded2bd;--field:#f7f0e4}
@media(prefers-color-scheme:dark){:root{color-scheme:dark;--page:#171512;--ink:#fbf0db;--action:#ffcc87;--muted:#d2bda5;--rule:#5e503f;--field:#231e19}}
*{box-sizing:border-box}
body{margin:0;background:var(--page);color:var(--ink);font:16px/1.55 Inter,system-ui,sans-serif;min-height:100svh;display:grid;grid-template-rows:auto 1fr}
header{padding:18px 5vw;border-bottom:1px solid var(--rule)}
a{color:var(--action);text-underline-offset:.32em}
header a{display:inline-flex;align-items:center;gap:12px;font:italic 24px Gentium,Georgia,serif;color:inherit;text-decoration:none}
main{width:min(90%,31rem);text-align:center;margin:auto;padding:50px 0 14vh}
small{letter-spacing:.21em;color:var(--muted);font-size:.78rem}
h1{font:italic clamp(2.65rem,8vw,4rem)/1.1 Gentium,Georgia,serif;margin:.22em 0;color:var(--action)}
p{color:var(--muted);max-width:34ch;margin:1em auto 1.8em;text-wrap:balance}
.ornament{display:flex;align-items:center;gap:16px;color:var(--action);margin:22px auto;width:78%}
.ornament:before,.ornament:after{content:"";flex:1;border-top:1px solid var(--rule)}
form{padding:5px;display:flex;gap:6px;background:var(--field);border-radius:16px;border:1px solid var(--rule);margin-bottom:24px}
input,button{font:inherit;color:inherit;border:0;padding:12px;background:transparent}
input{min-width:0;flex:1}input::placeholder{color:var(--muted)}
button{background:var(--action);color:var(--page);font-weight:600;border-radius:11px;cursor:pointer;padding-inline:1.2em}
:focus-visible{outline:2px solid var(--action);outline-offset:2px}
button:hover{filter:brightness(1.1)}
</style></head><body>
<header><a href="/"><img src="/favicon.png" alt="" width="32" height="32">Tipiṭaka Pāḷi Reader</a></header>
<main><small>ERROR 404</small><h1>Page not found</h1>
<div class="ornament" aria-hidden="true"><svg width="26" height="30" viewBox="0 0 26 30" fill="currentColor"><path d="M13 5C7-4-5 5 4 15Q12 22 13 30Q14 22 22 15C31 5 19-4 13 5"/></svg></div>
<p>We couldn’t find that page. Try searching for a title or a few words from the passage.</p>
<form role="search" action="/search"><input type="search" name="q" aria-label="Search the Library" placeholder="Title or passage" required maxlength="200"><button>Search</button></form>
<a href="/library">Browse the Library</a></main></body></html>`;
