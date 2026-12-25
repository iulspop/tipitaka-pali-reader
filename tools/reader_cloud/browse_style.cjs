module.exports = `
@font-face{font-family:Gentium;src:url(/assets/assets/fonts/reader/GentiumPlus-Regular.ttf);font-display:swap}
@font-face{font-family:Gentium;src:url(/assets/assets/fonts/reader/GentiumPlus-Italic.ttf);font-style:italic;font-display:swap}
@font-face{font-family:Inter;src:url(/assets/assets/fonts/reader/Inter.ttf);font-display:swap}
:root{color-scheme:light;--paper:#fffdf6;--ink:#33271e;--soft:#725c48;--gold:#8c421b;--rule:#dfd3c2;--panel:#f7f1e7;--tint:#f4e4cc;--on:#fffaf0;--serif:Gentium,Georgia,serif}
@media(prefers-color-scheme:dark){:root{color-scheme:dark;--paper:#171512;--ink:#fbf0db;--soft:#cfbda6;--gold:#ffca82;--rule:#493e31;--panel:#231f1a;--tint:#453320;--on:#301b0b}}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.55 Inter,system-ui,sans-serif}
header{border-bottom:1px solid var(--rule)}
nav,.row,.brand,form .field,summary,.pager,.heading,.extra,.line{display:flex;align-items:center;gap:14px}
nav{max-width:1260px;margin:auto;padding:0 4%;gap:32px;height:72px}
a{color:inherit;text-decoration:none}
.brand{margin-right:auto;gap:10px;font:italic 24px var(--serif);white-space:nowrap}
.brand img{width:33px;height:33px}
nav>a:not(.brand){color:var(--soft);height:100%;display:grid;align-items:center;border-bottom:2px solid transparent;padding-top:2px}
nav>a[aria-current],nav>a:not(.brand):hover{color:var(--gold);border-color:var(--gold)}
main{width:min(92%,1100px);margin:44px auto 64px}
main.narrow{max-width:760px;margin-top:36px}
h1,h2,h3,p{margin:0}
h1,h2{color:var(--gold);font:italic 38px/1.16 var(--serif)}
h1{font-size:clamp(39px,5vw,53px)}
h2{font-size:31px}
h3,.overline{font:500 14px/1.4 Inter,system-ui;color:var(--soft)}
.overline{display:inline-block;color:var(--gold);margin-bottom:12px}
.heading{justify-content:space-between}
.heading form{width:min(62%,540px)}
form .field{gap:10px;padding:4px 4px 4px 16px;border:1px solid var(--rule);background:var(--panel);border-radius:14px;color:var(--gold)}
input,button,select{font:inherit;color:var(--ink);background:var(--panel);border:1px solid var(--rule);padding:8px 11px;border-radius:9px;min-width:0;max-width:100%}
.field input{flex:1;font:20px/1.4 var(--serif);padding:6px 0;border:none;outline:none;background:none}
.field:focus-within{border-color:var(--gold);box-shadow:0 0 0 1px var(--gold)}
input::placeholder{color:var(--soft);opacity:1}
button,summary,select{cursor:pointer}
button{background:var(--gold);color:var(--on);padding:10px 20px;border:0;font-weight:600}
button:hover{filter:brightness(1.08)}
a:focus-visible,summary:focus-visible,button:focus-visible,select:focus-visible{outline:2px solid var(--gold);outline-offset:3px}
svg{flex:none}
.line{margin:22px 0 26px;color:var(--gold);gap:20px}
.line:after,.line:before{content:"";height:1px;background:var(--rule);flex:1}
.baskets{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:clamp(24px,4vw,56px)}
.baskets h3{margin:5px 0 16px}
.row,summary{gap:10px;justify-content:space-between;padding:10px 0;min-height:44px;list-style:none}
summary::-webkit-details-marker{display:none}
.row,.baskets summary{font:21px/1.25 var(--serif)}
.row>span,summary>span{flex:1;min-width:0;overflow-wrap:anywhere}
.row svg,summary svg,.extra svg{color:var(--soft);width:16px}
.row:hover,summary:hover,.pager a:hover,.extra a:hover,.overline:hover{color:var(--gold)}
.row:hover svg,summary:hover svg{color:var(--gold)}
details[open]>summary>svg:last-child{transform:rotate(90deg)}
details[open]>summary{color:var(--gold)}
.branch{border-left:1px solid var(--rule);padding-left:16px;margin:0 0 8px 5px}
.branch .row{font-size:19px}
.extra{margin-top:30px;border-top:1px solid var(--rule);padding-top:25px;display:grid;grid-template-columns:repeat(4,1fr);gap:24px}
.extra a{display:flex;align-items:center;gap:8px;font:italic 25px var(--serif);justify-content:space-between}
.extra svg{color:var(--gold)}
.list{border-top:1px solid var(--rule);margin-top:24px}
.entry{border-bottom:1px solid var(--rule);padding:6px 0}
.entry .row{font-size:23px}
small,.byline,.langlinks,.pager,.filters,details.languages summary{font:14px/1.5 Inter,system-ui,sans-serif;color:var(--soft)}
small{display:block;margin-top:4px}
.ref{color:var(--gold);min-width:115px;align-self:flex-start;padding-top:4px}
.languages summary{min-height:32px;justify-content:flex-start;padding:0}
.langlinks{display:flex;flex-wrap:wrap;gap:6px 20px;padding:10px 0;color:var(--gold)}
.langlinks a{padding:5px 0}
.langlinks a:hover{text-decoration:underline}
.pager{justify-content:space-between;margin:20px 0}
.pager a,.filters a,.notice a{color:var(--gold);padding:8px 0}
.narrow h1{margin-bottom:18px}
.filters{margin:7px 0 22px}
.filters summary{justify-content:flex-start;width:fit-content;gap:7px}
.filters summary svg{color:var(--gold)}
.controls{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:15px;padding:10px 0 20px}
label{display:grid;gap:6px;min-width:0}
label select,label input{font-size:16px;width:100%;height:44px}
.actions{display:flex;align-items:center;gap:25px;margin:0 0 24px}
.entry p{font:21px/1.45 var(--serif);overflow-wrap:anywhere}
.entry .hit{display:block;padding:12px 0}
.hit .byline{margin-bottom:6px;color:var(--soft)}
.hit:hover .byline,.hit b{font-weight:500;color:var(--gold)}
mark{color:inherit;background:var(--tint);border-bottom:1px solid var(--gold)}
.notice{color:var(--soft);margin:20px 0}
.example{margin-top:30px}
.example .row{border-bottom:1px solid var(--rule);padding:16px 0}
.example h3{padding:0 0 9px}
@media(max-width:940px){.extra{grid-template-columns:repeat(2,1fr)}.baskets h2{font-size:27px}.row,.baskets summary{font-size:19px}}
@media(max-width:740px){
nav{height:62px;gap:20px;font-size:14px}.brand{font-size:20px;gap:6px}.brand img{width:27px;height:27px}
main,main.narrow{width:90%;margin:24px auto 40px}
.heading{align-items:stretch;flex-direction:column}.heading form{width:100%}
.line{margin:16px 0}
.baskets,.extra{grid-template-columns:1fr;gap:0}
.baskets section+section,.extra{margin-top:18px;border-top:1px solid var(--rule);padding-top:18px}
.baskets h3{margin-bottom:7px}
.extra a{font-size:23px;min-height:49px}
.row,.baskets summary{font-size:20px}
.field input{font-size:18px}
button{padding:10px 14px;font-size:14px}
form .field{padding-left:10px;gap:7px}
.controls{grid-template-columns:repeat(2,minmax(0,1fr));gap:13px 10px}
.entry .row{font-size:21px;display:grid;grid-template-columns:1fr auto;gap:4px}
.entry .row svg{grid-column:2;grid-row:1/-1}
.entry .row span{grid-column:1}
.entry .row .ref{grid-row:1}
.entry .row .ref+span{grid-row:2}
.ref{margin:0}
}
@media(max-width:380px){.brand span{display:none}.controls{grid-template-columns:1fr}.field>svg{display:none}.field input{font-size:16px}}
`;
