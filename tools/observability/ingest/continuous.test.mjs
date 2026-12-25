import {test} from "node:test";
import assert from "node:assert/strict";
import {collectionOpen} from "./collection.mjs";
import {destination} from "./rotation.mjs";
import {query, collectionEnd} from "../queries/basin.mjs";

const at = Date.UTC(2026,11,28);
const env = {
  BASIN_FROM: String(at), STAGE:"production", TABLE:"events_20261221",
  STREAM:{}, CONTINUOUS_STREAM:{}, CATALOG_LAYOUT:"weekly",
  TABLES:"events_20261221", QUERY:"1", PROJECTED_CENTS:"150",
  MAX_TABLE_BYTES:"10000000", SQL_TOKEN:"launch", CONTINUOUS_SQL_TOKEN:"ongoing",
  STATE:{async get(){return null},async put(){return {etag:"ok"}}},
};
test("rollover uses server time and still honors a stop",()=>{
  assert.equal(destination(env,at-1),env.STREAM);
  assert.equal(destination(env,at),env.CONTINUOUS_STREAM);
  const later = Date.UTC(2028,1,1);
  assert.equal(destination(env,later),env.CONTINUOUS_STREAM);
  assert.equal(collectionOpen(env,later),true);
  assert.equal(collectionEnd(env),Infinity);
  assert.equal(collectionOpen({...env,COLLECT_UNTIL:String(at)},later),false);
  assert.equal(collectionOpen({...env,CONTINUOUS_STREAM:undefined},later),false);
  assert.throws(()=>destination({...env,BASIN_FROM:String(at+1)},at));
});
test("mixed range uses separate read credentials and contiguous predicates",async t=>{
  const calls=[];
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    calls.push([url.split("/").pop(),options.headers.Authorization,JSON.parse(options.body).query]);
    return Response.json({success:true,result:{rows:[],metrics:{bytes_scanned:1}}});
  });
  await query(env,at-100,at+100);
  assert.equal(calls.length,2);
  assert.deepEqual(calls[0].slice(0,2),["tpr-telemetry-production-20261221","Bearer launch"]);
  assert.deepEqual(calls[1].slice(0,2),["tpr-telemetry-production-continuous","Bearer ongoing"]);
  assert.ok(calls[0][2].includes("received_at_ms < "+at));
  assert.ok(calls[1][2].includes("tpr.events_continuous WHERE received_at_ms >= "+at));
  const feb=Date.UTC(2027,1,4);
  await query({...env,SQL_TOKEN:undefined},feb,feb+10);
  assert.equal(calls[2][1],"Bearer ongoing");
});
