import {bucket, periods, ready} from "../queries/agent-delivery.mjs";
import {snapshot} from "../queries/agent-reports.mjs";
const origin = "https://tipitakapalireader.org";
const ok = result => result ? "pass" : "fail";

// No operator, reader state or user input can enter these requests. Exercise
// production routes, including missing relationships, without serving fixtures.
export async function probeAgents(send = fetch, now = Date.now()) {
  async function get(path, status=200) {
    const r = await send(origin+path, {headers:{"X-TPR-Probe":"1"}, redirect:"manual",signal:AbortSignal.timeout(8000)});
    if (r.status !== status) {await r.body?.cancel();throw Error("probe status");}
    return r;
  }
  const checks=[],readiness=[];
  const check=(id,result,evidence="other")=>checks.push({id,result:ok(result),evidence});
  const run=async(id,test)=>{try{check(id,await test());}catch{check(id,false,"missing");}};
  const research=async ref=>(await get("/api/v1/research?include=story,repetition,gloss&ref="+encodeURIComponent(ref))).json();
  const line=async ref=>{
    const row=(await research(ref)).evidence[0].rows[0];
    return row.anchor===ref ? row.text.pi : "";
  };
  const verse=await research("Dhp 183").catch(()=>null);
  const match=role=>verse?.evidence?.find(e=>e.role===role);
  const root=verse?.evidence?.[0];
  check("root-183",root?.rows?.map(r=>r.id).join(",")==="p598-1,p599-1" &&
     root.reader?.split("#")[0]===origin+"/read/dhp179-196?from=p598-1&to=p599-1");
  for(const [id,role,expected] of [
    ["gloss-183","gloss",rows=>rows.map(r=>r.anchor).join("|")===[1,2,3,4].map(n=>"Dhp-a 2916:"+n).join("|")],
    ["gloss-boundary","gloss",rows=>rows.length>0 && rows.every(r=>r.anchor.startsWith("Dhp-a 2916:"))],
    ["story-183","story",rows=>rows[0]?.anchor==="Dhp-a 2901:1"],
    ["repeat-2905","repetition",rows=>rows.some(r=>r.anchor==="Dhp-a 2905:1")],
    ["repeat-2906","repetition",rows=>rows.some(r=>r.anchor==="Dhp-a 2906:1")],
  ]) {
    const rows=match(role)?.rows;
    const pending=!rows && verse?.missing?.includes(role);
    checks.push({id,result:pending?"pending":ok(Array.isArray(rows)&&expected(rows)),evidence:!rows?"missing":role==="story"?"other":role});
  }
  await run("third-gloss",async()=>await line("Dhp-a 2916:3")==="Sacittapariyodapananti pañcahi nīvaraṇehi attano cittassa vodāpanaṃ.");
  await run("unmarked-142",async()=>/^142\.\s*Alaṅkato/.test(await line("Dhp-a 2324:1")));
  await run("multiple-416",async()=> (await line("Dhp-a 5130:1")).startsWith("416.") && (await line("Dhp-a 5141:1")).startsWith("416."));
  for(const [id,ref] of [["sn-colon","SN 43:1"],["sn-dot","SN43.1"]])
    await run(id,async()=>(await (await get("/api/v1/resolve?ref="+encodeURIComponent(ref))).json()).work.key==="sn43.1");
  await run("invalid-ref",async()=>(await (await get("/api/v1/resolve?ref=Dhp%2099999",404)).json()).code==="unresolved");

  // These are server readiness checks only. A real browser separately
  // exercises modelContext, the Flutter handoff and one-time consent.
  const pages=await Promise.all(["/read/mn10","/library","/search"].map(async path=>{
    try{
      const r=await get(path);
      const html=await r.text();
      const module=html.match(/\/api\/v1\/webmcp-[a-f0-9]{16}\.mjs/)?.[0];
      const token=r.headers.get("origin-trial");
      let enrolled=false;
      if(token) {
        const payload=JSON.parse(atob(token).slice(69));
        enrolled=payload.feature==="WebMCP" && payload.origin===origin+":443" && payload.expiry*1000>now;
      }
      return {module,enrolled,valid:html.includes("__tprWebMCP")&&html.includes('m.start("all"')&&r.headers.get("permissions-policy")?.includes("tools=(self)")};
    }catch{return null;}
  }));
  readiness.push({id:"origin",result:ok(pages.every(p=>p?.enrolled))});
  const path=pages[0]?.module;
  readiness.push({id:"pages",result:ok(path&&pages.every(p=>p?.valid&&p.module===path))});
  const module=path ? await get(path).then(r=>r.text()).catch(()=>""):"";
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(module));
  const prefix = Array.from(new Uint8Array(hash,0,8), b=>b.toString(16).padStart(2,"0")).join("");
  readiness.push({id:"module",result:ok(path==="/api/v1/webmcp-"+prefix+".mjs" && module.includes("registerTool") && module.includes("tpr_web_"))});
  const error=await get("/read/x",404).catch(()=>null);
  readiness.push({id:"exclusion",result:ok(error&&!error.headers.has("origin-trial")&&!(await error.text()).includes("__tprWebMCP"))});
  return {checks,readiness};
}

export async function scheduledAgents(env, now, send = fetch) {
  if (!ready(env) || env.PROBES!=="1" || env.COLLECT!=="1") return;
  const results=await probeAgents(send, now);
  for(const [source,rows] of Object.entries(results))
    for(const period of Object.keys(periods))
      await snapshot(env.AGENT_DB,source,env.AGENT_RELEASE,period,bucket(now),rows);
}
