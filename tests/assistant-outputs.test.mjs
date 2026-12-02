import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import {validOutput,outputCsv,isolatedDocument} from "../lib/assistant-output-format.js";
import {sanitizeOutputHtml} from "../lib/assistant-output-html.js";
const id="f320210e-5a47-4d3a-894f-4a7820363c43",threadId="thr_"+"a".repeat(32);
function output(){return {version:1,id,title:"Fixture report",kind:"report",createdAt:"2026-12-01T01:00:00Z",content:{summary:"Fixture data",metrics:[],sections:[],notes:[],table:null,charts:[{type:"bar",title:"Hours",unit:"hours",period:"November",source:"User-provided data",labels:["SEO","Development"],series:[{name:"Hours",values:[0,null],color:""}]}]}};}
async function repository(){
  let source=await readFile(new URL("../lib/assistant-outputs.js",import.meta.url),"utf8");
  source=source.replace('import "server-only";',"")
    .replace('"./assistant-output-format.js"',JSON.stringify(new URL("../lib/assistant-output-format.js",import.meta.url).href))
    .replace('"./assistant-output-html.js"',JSON.stringify(new URL("../lib/assistant-output-html.js",import.meta.url).href));
  return import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"));
}
test("report schema accepts zero and missing values but rejects malformed, infinite and misaligned numbers",()=>{
  assert.ok(validOutput(output()));
  let v=output();v.content.charts[0].series[0].values=[NaN,0];assert.ok(!validOutput(v));
  v=output();v.content.charts[0].series[0].values=[1];assert.ok(!validOutput(v));
  v=output();v.content.charts[0].type="donut";v.content.charts[0].series[0].values=[-1,2];assert.ok(!validOutput(v));
  v=output();v.content.charts[0].series[0].color="red;url(https://outside.invalid)";assert.ok(!validOutput(v));
  v=output();v.id="../../admin";assert.ok(!validOutput(v));
});
test("HTML sanitization retains static styling and rejects scripts, frames, refreshes, forms and remote assets",()=>{
  const html=sanitizeOutputHtml('<meta http-equiv="refresh" content="0;url=https://outside.invalid"><script>alert(1)</script><style>div{color:red}@import "https://outside.invalid";</style><form action="/danger"><input value="secret"><button onclick="alert(1)">Send</button></form><svg onload="alert(1)"></svg><iframe src="/admin"></iframe><img src="https://outside.invalid/x"><div style="color:blue" onmouseover="alert(1)">Store design</div>',"Design <safe>");
  assert.match(html,/Store design/);assert.match(html,/color:blue/);assert.match(html,/disabled/);
  for(const bad of ["<script","<iframe","<svg","<form","outside.invalid","onclick","onmouseover",'value="secret"'])assert.ok(!html.includes(bad),bad);
  assert.match(html,/script-src 'none'/);assert.match(isolatedDocument(html),/connect-src 'none'/);
});
test("CSV downloads quote cells and neutralize spreadsheet formulas",()=>{
  const csv=outputCsv({columns:["Label","Value"],rows:[['=IMPORTXML("url")',0],["normal",null],[" @SUM(A1)",-3]]});
  assert.match(csv,/"'=IMPORTXML/);assert.match(csv,/"' @SUM/);assert.match(csv,/,"0"\r\n/);
  assert.ok(!csv.includes("undefined"));
});
test("saved output reads enforce client, user, thread and mode and return only metadata for lists",async()=>{
  const {readAssistantOutputs}=await repository(),calls=[];
  const db={query:async(sql,params)=>{calls.push({sql,params});return {rows:[{output:output()}]};}};
  const context={clientId:"11",userId:"22",aiEnabled:true};
  const result=await readAssistantOutputs(db,context,{threadId,mode:"work"});
  assert.equal(result.items[0].id,id);assert.equal(result.items[0].content,undefined);
  assert.deepEqual(calls[0].params,["11","22",threadId,"{widget,children,2,onClickAction,payload,output}","work",""]);
  assert.match(calls[0].sql,/i.client_id=\$1 AND i.user_id=\$2 AND i.thread_id=\$3 AND t.chat_mode=\$5/);
  assert.match(calls[0].sql,/- 'content'/);
  for(const options of [{threadId:"invalid"},{threadId,mode:"other"},{threadId,id:"bad"}])await assert.rejects(readAssistantOutputs(db,context,options));
  assert.equal(calls.length,1);
  await assert.rejects(readAssistantOutputs(db,{...context,aiEnabled:false},{threadId}),e=>e.publicDetails.status===403);
});
test("a missing output or invalid stored payload is unavailable without exposing arbitrary stored content",async()=>{
  const {readAssistantOutputs}=await repository(),context={clientId:"1",userId:"2",aiEnabled:true};
  for(const rows of [[],[{output:{...output(),content:{summary:"broken"}}}]])await assert.rejects(readAssistantOutputs({query:async()=>({rows})},context,{threadId,id}),e=>e.publicDetails.status===404);
});
async function routeFixture(authorized){
  const key=randomUUID(),calls=[];
  globalThis[key]={databasePool:{},getPortalAiContext:async()=>{if(!authorized)throw {publicDetails:{message:"Sign in required",status:401}};return {clientId:"1",userId:"2",aiEnabled:true};},
    portalErrorResponse:e=>Response.json({error:e.publicDetails?.message||"Unavailable"},{status:e.publicDetails?.status||500}),
    readAssistantOutputs:async(_db,context,options)=>{calls.push({context,options});return options.id?{output:output()}:{items:[]};}};
  const source=(await readFile(new URL("../app/api/assistant-outputs/route.js",import.meta.url),"utf8")).replace(/^import .*;\r?\n/gm,"");
  try{return {calls,module:await import("data:text/javascript;base64,"+Buffer.from("const {databasePool,getPortalAiContext,portalErrorResponse,readAssistantOutputs}=globalThis["+JSON.stringify(key)+"];\n"+source).toString("base64"))};}finally{delete globalThis[key];}
}
test("anonymous requests cannot read outputs; downloads retain private cache headers and safe content disposition",async()=>{
  let fixture=await routeFixture(false);
  let response=await fixture.module.GET(new Request("http://portal.test/api/assistant-outputs?threadId="+threadId));
  assert.equal(response.status,401);assert.equal(fixture.calls.length,0);assert.equal(response.headers.get("cache-control"),"private, no-store");
  fixture=await routeFixture(true);
  response=await fixture.module.GET(new Request("http://portal.test/api/assistant-outputs?threadId="+threadId+"&id="+id+"&download=1"));
  assert.equal(response.status,200);assert.match(response.headers.get("content-disposition"),/attachment; filename="/);
  assert.equal(response.headers.get("x-content-type-options"),"nosniff");assert.match(response.headers.get("content-security-policy"),/sandbox/);
  assert.equal((await response.json()).id,id);assert.equal(fixture.module.POST,undefined);
});

test("dashboard revision metadata is retained without bodies and invalid replacement IDs are rejected",async()=>{
  const prior="4ae2fd04-7031-44f4-abaa-45ab58d1bc34",next={...output(),replacesId:prior};
  assert.ok(validOutput(next));assert.equal(validOutput({...next,replacesId:"../another-client"}),false);
  const {readAssistantOutputs}=await repository();
  const result=await readAssistantOutputs({query:async()=>({rows:[{output:next}]})},{clientId:"1",userId:"2",aiEnabled:true},{threadId});
  assert.equal(result.items[0].replacesId,prior);assert.equal(result.items[0].content,undefined);
});
