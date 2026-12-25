import test from "node:test";
import assert from "node:assert/strict";
import { associate, associations } from "./association.mjs";
import { analytics } from "../queries/basin.mjs";
import { production } from "../rollout/production.mjs";
import { week, weeklyBucket } from "./rotation.mjs";
import { forward } from "./worker.mjs";
const now = Date.UTC(2026,11,23);
const build="1234567890abcdef", session="a".repeat(32);
const input={browser:"b".repeat(32),build,session,firstDay:now/86400000};
const history=[{build,at:now-1}];
const env=()=>{
  const items=new Map();
  const STATE={
    async get(key){return items.has(key)?new Response(items.get(key)):null},
    async put(key,v){items.set(key,v);return true}
  };
  return {items,STATE,QUERY:"1",GROWTH:"1",BROWSER_SECRET:"test-only".repeat(5),READER_DEPLOYMENTS:history};
};
test("browser associations are separate, idempotent, and span midnight",async()=>{
 const e=env();
 for(let i=0;i<2;i++)assert.equal(await associate(e,input,now),202);
 assert.equal(await associate(e,{...input,browser:"c".repeat(32)},now),409);
 for(const bad of [{extra:"a"},{firstDay:1},{browser:session},{build:"a".repeat(16)}])
   assert.equal(await associate(e,{...input,...bad},now),400);
 assert.equal(e.items.size,1);
 assert(!JSON.stringify([...e.items]).includes(input.browser));
 const list=await associations(e.STATE,now+86400000,[{origin:"reader",session_id:session}]);
 assert.equal(list.length,1);
 assert.match(list[0].alias,/^[a-f0-9]{32}$/);
 assert.equal(list[0].session,session);
});
test("no identity from alternate origins or disabled reports, no reader headers forwarded",async()=>{
 const e=env();let calls=0;
 Object.assign(e,{COLLECT:"1",OBS_LIMIT:{limit:async()=>({success:true})},TELEMETRY:{
  async fetch(path,init){calls++;assert.equal(path,"https://ingest/association");assert.deepEqual(init.headers,{});return new Response(null,{status:202})}
 }});
 const run=origin=>forward(new Request(origin+"/api/telemetry?association",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json",Cookie:"test"},body:JSON.stringify(input)}),e);
 const site="https://tipitakapalireader.org";
 assert.equal((await run("https://example.org")).status,404);
 assert.equal((await run(site)).status,202);
 e.COLLECT="0";
 assert.equal((await run(site)).status,404);
 assert.equal(calls,1);
});
test("only owner can request a timeline and alias stays out of URLs",async()=>{
 const e=env();
 const timeline=(role,search="",alias="")=>analytics(new Request("https://example.org/api/analytics/browser"+search,{method:"POST",body:JSON.stringify({alias})}),e,role,now);
 for(const role of ["analyst","support","agent"])assert.equal((await timeline(role)).status,403);
 assert.equal((await timeline("owner","?alias=abc")).status,400);
 assert.equal((await timeline("owner","",input.browser)).status,400);
 assert.equal((await timeline("owner")).status,200);
});
test("production configuration fails closed on missing weekly resources or excessive spend",()=>{
 const tables=[now,now+7*86400000].map(t=>({table:week(t),bucket:weeklyBucket("production",week(t)),stream:"test-"+week(t),pipeline:"test",catalog:"test",sink:"test"}));
 const config={now,tables,start:now,history,projectedCents:150};
 assert.equal(production(config).admin.AGENTS,"0");
 assert.throws(()=>production({...config,tables:tables.map(t=>({...t,stream:"duplicate"}))}));
 assert.throws(()=>production({...config,projectedCents:400}));
 assert.throws(()=>production({...config,tables:tables.slice(1)}));
});
