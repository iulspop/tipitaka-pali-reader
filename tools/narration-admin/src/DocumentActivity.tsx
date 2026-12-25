import { ActivityPlaceholder } from "./ActivityPlaceholder";
import { createMemo, createSignal, For, Show, onMount, onCleanup } from "solid-js";
import { packSiblings, packEnclose } from "d3-hierarchy";

export type Activity = {key:string; code:string; title:string; group:number; reading:number; listening:number};
import { collections } from "./collections";
const modes = ["Both","Reading","Listening"] as const;
type Mode = typeof modes[number];
const duration = (d:Activity, m:Mode) => m==="Both" ? d.reading+d.listening : m==="Reading" ? d.reading : d.listening;
function time(ms:number) {
  const min = Math.floor(ms/60000);
  if (!min) return ms && ms<1000 ? "<1 s" : Math.floor(ms/1000)+" s";
  return min<60 ? min+" min" : Math.floor(min/60)+" h"+(min%60 ? " "+min%60+" min" : "");
}

// Keep a common area scale. Pair the smaller collections in balanced columns.
export function arrange(items:Activity[], mode:Mode) {
  if (!items.length) return {groups:[], width:1,height:1};
  const max = duration(items[0],mode);
  const groups = collections.flatMap((label,g)=>{
    const entries = items.filter(d=>d.group===g);
    if (!entries.length) return [];
    const nodes = packSiblings(entries.map(d=>({d,r:5+88*Math.sqrt(duration(d,mode)/max)})));
    const circle = packEnclose(nodes);
    const r = Math.max(88,circle.r+30);
    return [{label,r,x:0,y:0,nodes:nodes.map(n=>({
      d:n.d, x:n.x-circle.x, y:n.y-circle.y+13, r:n.r-5,
    }))}];
  }).sort((a,b)=>b.r-a.r);
  const columns = groups.length <= 3 ? groups.map(g=>[g]) : [[groups[0]]];
  if (groups.length > 3) {
    for (let i=1, j=groups.length-1; i<=j; i++, j--) {
      columns.push(i===j ? [groups[i]] : [groups[i],groups[j]]);
    }
  }
  const height = Math.max(...columns.map(col=>col.reduce((sum,g)=>sum+2*g.r,0)+(col.length-1)*18));
  let width=0;
  for(const col of columns) {
    const radius = col[0].r;
    let y=(height-col.reduce((sum,g)=>sum+2*g.r,0)-(col.length-1)*18)/2;
    for(const g of col) {
      g.x=width+radius;
      g.y=y+g.r;
      y+=2*g.r+18;
    }
    width+=radius*2+26;
  }
  return {groups,width:width-26,height};
}

function DocumentPicker(props: {
  items: Activity[];
  selected: Activity;
  shown?: number;
  mode: Mode;
  choose: (key: string) => void;
}) {
  let dialog!: HTMLDialogElement;
  let results!: HTMLDivElement;
  const [query, search] = createSignal("");
  const [open, setOpen] = createSignal(false);
  const normalize = (text: string) => text.normalize("NFD").replace(/\p{M}|\s/gu, "").toLowerCase();
  const matches = createMemo(() => {
    const term = normalize(query());
    return props.items.filter(d => normalize(d.code + " " + d.title + " " + collections[d.group]).includes(term));
  });
  function choose(d?: Activity) {
    if (!d) return;
    props.choose(d.key);
    dialog.close();
  }
  return <>
    <button class="doc-trigger" aria-haspopup="dialog" aria-expanded={open()}
      onClick={() => {
        search("");
        setOpen(true);
        dialog.showModal();
        results.scrollTop = 0;
      }}>
      {props.shown ? props.shown + " of " : ""}{props.items.length} active document{props.items.length===1?"":"s"}
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="m3 6 5 5 5-5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
      </svg>
    </button>
    <dialog class="doc-picker" ref={dialog} aria-label="Select document"
      onClose={() => setOpen(false)}
      onClick={e => { if(e.target === dialog) dialog.close(); }}
      onKeyDown={e => {
        if (!["ArrowDown","ArrowUp"].includes(e.key)) return;
        e.preventDefault();
        const nodes = Array.from(results.querySelectorAll("button"));
        const index = nodes.indexOf(e.target as HTMLButtonElement);
        if (e.key === "ArrowDown") nodes[index+1]?.focus();
        else if (index > 0) nodes[index-1].focus();
        else dialog.querySelector("input")?.focus();
      }}>
      <div class="doc-search">
        <svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" fill="none" aria-hidden="true">
          <circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>
        </svg>
        <input autofocus aria-label="Find a document" placeholder="Search title or citation" value={query()}
          onInput={e => {search(e.currentTarget.value); results.scrollTop = 0;}}
          onKeyDown={e => {if(e.key==="Enter" && !e.isComposing) choose(matches()[0]);}}/>
        <button aria-label="Close document picker" onClick={() => dialog.close()}>×</button>
      </div>
      <div class="doc-results" ref={results}>
        <Show when={open()}>
          <For each={matches()} fallback={<p role="status">No matching documents</p>}>
            {d => <button aria-pressed={d.key === props.selected.key} onClick={() => choose(d)}>
              <b>{d.code}</b><span>{d.title}</span><small>{time(duration(d,props.mode))}</small>
            </button>}
          </For>
        </Show>
      </div>
    </dialog>
  </>;
}

export function DocumentActivity(props:{data?:{items:Activity[]; partial:boolean;unattributed?:number}|null}) {
  const [mode,setMode]=createSignal<Mode>("Both");
  const [key,setKey]=createSignal("");
  const items=createMemo(()=>(props.data?.items??[]).filter(d=>duration(d,mode())>0)
    .sort((a,b)=>duration(b,mode())-duration(a,mode())));
  const selected=createMemo(()=>items().find(d=>d.key===key())??items()[0]);
  // Keep the graph legible for a busy month. The picker includes every document.
  const visible=createMemo(()=>{
    const result=collections.flatMap((_,g)=>items().filter(d=>d.group===g).slice(0,12));
    if(items().some((d,i)=>i>=12 && d.key===key())&&!result.includes(selected())) result.push(selected());
    return result.sort((a,b)=>duration(b,mode())-duration(a,mode()));
  });
  const [narrow,setNarrow]=createSignal(false);
  let container!:HTMLElement;
  onMount(()=>{
    const observer=new ResizeObserver(([size])=>setNarrow(size.contentRect.width<520));
    observer.observe(container);
    onCleanup(()=>observer.disconnect());
  });
  const chart=createMemo(()=>arrange(narrow()
    ? visible().filter(d=>d.group===selected()?.group) : visible(),mode()));
  const share=(d:Activity)=>mode()==="Reading"?100:mode()==="Listening"?0:100*d.reading/(d.reading+d.listening);
  return <section ref={container} class="documents" aria-label="Document activity">
    <div class="doc-head">
      <div><h2>Where readers spend time</h2>
      <Show when={selected()}><p>Each bubble is a document. Larger bubbles mean more time spent.</p></Show></div>
      <div class="doc-modes" role="group" aria-label="Activity type">
        <For each={modes}>{m=><button type="button" aria-pressed={mode()===m} onClick={()=>setMode(m)}>{m}</button>}</For>
      </div>
    </div>
    <Show when={selected()} fallback={
      <ActivityPlaceholder
        title={!props.data ? "Activity unavailable" : mode()==="Both" ? "No document activity yet" : "No "+mode().toLowerCase()+" time recorded"}
        hint={!props.data ? "This report has no document breakdown." : props.data.unattributed && !props.data.items.length
          ? "Earlier activity has no titles. New reading and listening time will appear here by document."
          : "Try another period or activity type to see which texts readers explored."}/>
    }>
      <div class="doc-body">
        <div class="doc-plot">
          <Show when={narrow()}>
            <select aria-label="Choose collection" value={selected().group} onChange={e=>setKey(items().find(d=>d.group===Number(e.currentTarget.value))!.key)}>
              <For each={collections}>{(name,i)=><Show when={items().some(d=>d.group===i())}>
                <option value={i()} selected={selected().group===i()}>{name}</option>
              </Show>}</For>
            </select>
          </Show>
          <svg viewBox={'0 0 '+chart().width+' '+chart().height} role="group" aria-label="Time by collection">
            <For each={chart().groups}>{g=>
              <g transform={'translate('+g.x+' '+g.y+')'} text-anchor="middle">
                <circle r={g.r} fill="#2b241d" stroke="var(--edge)"/>
                <text y={-g.r+29} fill="var(--ink)" font-size={String(Math.min(22,g.r*.18, 1.8*Math.sqrt(58*g.r-841)/(g.label.length*.48)))} font-family="TPRSerif" font-style="italic">{g.label}</text>
                <For each={g.nodes}>{n=>{
                  const name=()=>n.d.code+" · "+n.d.title+" · "+time(duration(n.d,mode()));
                  const size=Math.min(15,n.r*1.55/(n.d.code.length*.61));
                  return <g class="doc-node" transform={'translate('+n.x+' '+n.y+')'}
                    role="button" aria-label={name()} aria-pressed={selected().key===n.d.key} tabindex="0"
                    onClick={()=>setKey(n.d.key)} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();setKey(n.d.key)}}}>
                    <title>{name()}</title>
                    <circle class="doc-ring" r={n.r+4} fill="transparent"/>
                    <circle r={n.r} fill={share(n.d)===100?"var(--gold)":"var(--listen)"}/>
                    <Show when={share(n.d)>0&&share(n.d)<100}>
                      <circle r={n.r/2} stroke-width={n.r} stroke="var(--gold)" fill="none"
                        pathLength="100" stroke-dasharray={share(n.d)+" 100"} transform="rotate(-90)"/>
                    </Show>
                    <Show when={size>=10&&n.r>=14}><text y={size*.34} font-size={String(size)} font-weight="600" fill="#211b15">{n.d.code}</text></Show>
                  </g>
                }}</For>
              </g>
            }</For>
          </svg>
        </div>
        <div class="doc-detail" aria-live="polite">
          <span>{collections[selected().group]}　/　{selected().code}</span>
          <h3>{selected().title}</h3>
          <strong>{time(duration(selected(),mode()))}</strong>
          <div class="doc-bar"><div style={{width:share(selected())+'%'}}/></div>
          <Show when={mode()!=="Listening"}><div class="reading-time">Reading <b>{time(selected().reading)}</b></div></Show>
          <Show when={mode()!=="Reading"}><div class="listening-time">Listening <b>{time(selected().listening)}</b></div></Show>
        </div>
      </div>
      <div class="doc-foot">
        <Show when={mode()!=="Listening"}><span class="reading-time">Reading</span></Show>
        <Show when={mode()!=="Reading"}><span class="listening-time">Listening</span></Show>
        <DocumentPicker items={items()} selected={selected()} mode={mode()} choose={setKey}
          shown={!narrow() && visible().length<items().length ? visible().length : undefined}/>
      </div>
    </Show>
    <Show when={props.data?.partial}><p>Some document activity is missing from this period.</p></Show>
  </section>
}
