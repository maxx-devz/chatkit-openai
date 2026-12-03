import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import globalSettings from "../chatkit_backend/global-settings.json" with { type: "json" };
import {pathToFileURL} from "node:url";
import path from "node:path";
import {adminResponseBudget} from "../lib/admin-response-budget.js";
import {ADMIN_RECORD_TOOL} from "../lib/admin-assistant-records.js";
import {ADMIN_VISUAL_TOOL,parseAdminVisual} from "../lib/admin-assistant-visuals.js";
const origin="https://portal.example";
process.env.BETTER_AUTH_URL=origin;
let serial=0;
const value={kind:"report",title:"Fixture distribution",summary:"Fixture only",metrics:[],charts:[{type:"donut",title:"Fixture",labels:["A","B"],series:[{name:"Hours",values:[0,10],color:""}],unit:"hours",source:"Administrator fixture",period:"Fixture period"}],table:null,notes:[]};
async function fixture({denied=false,events,providerId="openai",evidence=null,retrieval=null,turns=null}={}){
  const state={calls:[],usage:[],order:[]},key="aoc-admin-composer-route-fixture-"+(++serial);
  const provider={id:providerId,apiKey:"fixture-key-never-echo",model:"configured-fixture-model",supportsOpenAiHostedTools:providerId==="openai"};
  const output={id:"call_fixture",type:"function_call",name:ADMIN_VISUAL_TOOL,arguments:JSON.stringify(value)};
  const eventList=events||[{type:"response.output_item.done",item:output},{type:"response.completed",response:{output:[output],usage:{input_tokens:25,output_tokens:80,total_tokens:105}}}];
  const f={
    withAdminAudit:(_name,handler)=>handler, ADMIN_RECORD_TOOL,
    readAuthorizedAdminRecords:async()=>({records:[]}),
    resolveAdminContext:async()=>{state.order.push("auth");if(denied)throw Object.assign(new Error("Forbidden"),{publicDetails:{status:403,message:"Forbidden"}});return {admin:{id:"fixture-admin"}};},
    loadAdminHourEvidence:async()=>evidence,
    createAdminClientRetrieval:async()=>retrieval||({enabled:false,target:"",website:null,context:null,read:async()=>({available:false})}),
    adminClientReadTool:()=>({type:"function",name:"read_portal_client",parameters:{type:"object",properties:{}}}),ADMIN_CLIENT_READ:"read_portal_client",ADMIN_RETRIEVAL_INSTRUCTIONS:"Verified sources only.",
    getRuntimeProvider:async()=>provider,resolveAiProvider:()=>provider,runtimeGenerationOptions:()=>({}),
    recordAdminUsage:async(...args)=>state.usage.push(args),databasePool:{query:async()=>({rows:[]})},
    startIntegrationRun:async()=>{state.order.push("run");return "fixture-run";},finishIntegrationRun:async()=>{},
    openaiIssue:e=>({code:e?.code||"fixture_error",message:"Fixture provider error",httpStatus:502}),
    getSiteAiModel:async()=>({model:provider.model}),saveSiteAiModel:async()=>({}),validateSiteModel:x=>x,
    loadPreparedSourceContext:async()=>({references:[],instructions:""}),appendPreparedInstructions:base=>base,PREPARED_REFERENCE_NOTICE:"Reference data: ",
    DriveSourceError:class DriveSourceError extends Error{},ADMIN_ASSISTANT_INSTRUCTIONS:"Fixture admin instructions",
    adminErrorResponse:e=>Response.json({error:e.publicDetails?.message||"Unavailable"},{status:e.publicDetails?.status||503}),
    loadAdminAssistantClient:async slug=>slug?{id:slug==="alpha"?"1":"2",name:slug,slug,memberCount:1,conversationCount:0,vectorStoreId:"vs_"+slug,instructions:"Approved behavior for "+slug}:null,
    getFallbackModelCatalog:async()=>({models:[]}),getModelCatalog:async()=>({models:[]}),
  };
  f.OpenAI=class {constructor(){this.responses={create:input=>{const index=state.calls.length;state.calls.push(structuredClone(input));return {withResponse:async()=>({request_id:"fixture-provider-request",data:(async function*(){yield*(turns?.[index]||eventList);})()})};}};}};
  globalThis[Symbol.for(key)]=f;
  const stub="const f=globalThis[Symbol.for("+JSON.stringify(key)+")];export default f.OpenAI;"+Object.keys(f).filter(n=>n!=="OpenAI").map(n=>"export const "+n+"=f."+n+";").join("");
  const stubUrl="data:text/javascript;base64,"+Buffer.from(stub).toString("base64");
  const real=new Set(["@/lib/request-security","@/lib/admin-response-stream","@/lib/admin-response-budget","@/lib/admin-report-datasets","@/lib/sensitive-text","@/lib/admin-assistant-files","@/lib/admin-assistant-visuals","@/lib/admin-assistant-widgets","@/lib/admin-hour-widget","@/lib/admin-website-evidence","@/lib/admin-assistant-context","@/lib/admin-saved-outputs"]);
  let code=await readFile(new URL("../app/api/admin/assistant/route.js",import.meta.url),"utf8");
  code=code.replace(/from (["'])([^"']+)\1/g,(match,_quote,spec)=>{
    if(spec==="@/chatkit_backend/global-settings.json")return "from "+JSON.stringify(new URL("../chatkit_backend/global-settings.json",import.meta.url).href);
    if(real.has(spec))return "from "+JSON.stringify(pathToFileURL(path.resolve("lib",spec.slice("@/lib/".length)+".js")).href);
    if(spec==="openai"||spec.startsWith("@/"))return "from "+JSON.stringify(stubUrl);
    return match;
  });
  const route=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64")+"#"+serial);
  return {state,route,cleanup:()=>delete globalThis[Symbol.for(key)]};
}
function request(body){return new Request(origin+"/api/admin/assistant",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(body)});}
test("actual admin route denies unauthorised multipart before reading file bytes or calling a provider",async()=>{
 const f=await fixture({denied:true});let read=false;
 try{const req={headers:new Headers({Origin:origin,"Content-Type":"multipart/form-data; boundary=fixture"}),get body(){read=true;throw Error("Body must not be read");}};
 const response=await f.route.POST(req);assert.equal(response.status,403);assert.equal(read,false);assert.equal(f.state.calls.length,0);}finally{f.cleanup();}
});
test("actual admin route validates and emits the selected widget, using the site model and real usage numbers",async()=>{
 const f=await fixture();try{
 const response=await f.route.POST(request({messages:[{role:"user",content:"@Pie chart A=0 B=10 fixture data"}],clientSlug:"alpha",widgetType:"pie",model:"browser-override"}));
 assert.equal(response.status,200);const output=(await response.text()).trim().split("\n").map(JSON.parse);
 assert.equal(output.find(e=>e.type==="dashboard").output.content.charts[0].type,"donut");
 assert.equal(output.at(-1).type,"done");assert.equal(f.state.calls.length,1);assert.equal(f.state.calls[0].model,"configured-fixture-model");
 assert.ok(f.state.calls[0].tools.some(tool=>tool.name===ADMIN_VISUAL_TOOL));
 assert.equal(f.state.usage[0][1].input_tokens,25);assert.equal(f.state.usage[0][2].actorUserId,"fixture-admin");
 assert.equal(f.state.usage[0][2].clientId,"1");
 }finally{f.cleanup();}
});
test("normal chat exposes source and automatic output tools but still permits a plain reply",async()=>{
 const f=await fixture({events:[{type:"response.output_text.delta",delta:"Fixture reply"},{type:"response.completed",response:{usage:{input_tokens:3,output_tokens:2}}}]});
 try{const response=await f.route.POST(request({messages:[{role:"user",content:"Hello"}]}));const text=await response.text();
 assert.match(text,/Fixture reply/);assert.equal(f.state.calls[0].max_output_tokens,adminResponseBudget({prompt:"Hello",provider:{id:"openai",model:"configured-fixture-model"},ceiling:globalSettings.assistantSettingsAi.maxOutputTokens}).tokens);assert.ok(f.state.calls[0].tools.some(tool=>tool.name===ADMIN_VISUAL_TOOL));assert.ok(f.state.calls[0].tools.some(tool=>tool.name==="read_portal_client"));assert.doesNotMatch(text,/"type":"dashboard"/);}
 finally{f.cleanup();}
});
test("multipart attachment is included only in this authorised request; model output and usage remain scoped",async()=>{
 const f=await fixture();try{
 const body=new FormData();body.append("payload",JSON.stringify({messages:[{role:"user",content:"@Pie chart Show these fixture hours"}],widgetType:"pie",clientSlug:"beta"}));
 body.append("files",new File(["Category,Hours\nA,0\nB,10"],"fixture.csv",{type:"text/csv"}));
 const response=await f.route.POST(new Request(origin+"/api/admin/assistant",{method:"POST",headers:{Origin:origin},body}));await response.text();
 assert.equal(f.state.calls.length,1);assert.equal(f.state.calls[0].input.at(-1).content[1].type,"input_text");
 assert.match(f.state.calls[0].input.at(-1).content[1].text,/B,10/);assert.equal(f.state.usage[0][2].clientId,"2");
 }finally{f.cleanup();}
});
test("invalid widget or unsupported provider file input fails before paid inference",async()=>{
 for(const pdf of [false,true]){
 const f=await fixture({providerId:"openrouter"});try{
 let req=request({messages:[{role:"user",content:"Hello"}],widgetType:"run_shell"});
 if(pdf){const body=new FormData();body.append("payload",JSON.stringify({messages:[{role:"user",content:"Read this"}]}));body.append("files",new File(["%PDF-1.7\nfixture"],"fixture.pdf"));req=new Request(origin+"/api/admin/assistant",{method:"POST",headers:{Origin:origin},body});}
 const response=await f.route.POST(req);assert.ok([400,415].includes(response.status));assert.equal(f.state.calls.length,0);
 }finally{f.cleanup();}
 }
});

test("ordinary chart requests in the floating assistant render without a dropdown or keyword bypass",async()=>{
 const f=await fixture();try{
 const response=await f.route.POST(request({operationalContext:true,messages:[{role:"user",content:"Show the distribution of these figures: A=0 B=10."}]}));
 const events=(await response.text()).trim().split("\n").map(JSON.parse);
 const output=events.find(event=>event.type==="dashboard").output;
 assert.equal(output.kind,"report");assert.deepEqual(output.content.charts[0].series[0].values,[0,10]);
 assert.equal(output.context.query,"Show the distribution of these figures: A=0 B=10.");
 assert.equal(f.state.calls[0].tool_choice,"auto");
 assert.equal(events.at(-1).type,"done");assert.equal(f.state.calls.length,1);assert.equal(f.state.usage.length,1);
 }finally{f.cleanup();}
});

test("registered website facts reach the first request and unverified menus are replaced by a notice",async()=>{
 const website={available:true,url:"https://alpha.example/",navigation:[{label:"Chairs"},{label:"Parks & Organizations"}],primaryNavigation:[{label:"Chairs"},{label:"Parks & Organizations"}]};
 const item={id:"html_call",call_id:"html1",type:"function_call",name:ADMIN_VISUAL_TOOL,arguments:JSON.stringify({status:"ready",title:"Header concept",html:"<header><nav>Home About Programs Contact</nav></header>"})};
 const f=await fixture({retrieval:{enabled:true,target:"alpha",website,context:{evidence:[website]}},events:[{type:"response.completed",response:{output:[item],usage:{input_tokens:30,output_tokens:50}}}]});
 try{
 const response=await f.route.POST(request({messages:[{role:"user",content:"Redesign Alpha header from its website"}],widgetType:"html"}));
 const events=(await response.text()).trim().split("\n").map(JSON.parse),dashboard=events.find(e=>e.type==="dashboard").output;
 assert.equal(dashboard.needsData,true);assert.match(dashboard.content.summary,/Chairs/);
 assert.ok(JSON.stringify(f.state.calls[0].input).includes("Parks & Organizations"));
 assert.equal(f.state.usage.length,1);
 }finally{f.cleanup();}
});
test("unreadable website remains visible to the planner and cannot produce an invented website preview",async()=>{
 const f=await fixture({retrieval:{enabled:true,target:"alpha",website:{available:false,message:"Website is unavailable"},context:{}}});
 try{
 const response=await f.route.POST(request({messages:[{role:"user",content:"Redesign Alpha website header"}],widgetType:"html"}));
 const events=(await response.text()).trim().split("\n").map(JSON.parse);
 assert.equal(events.find(event=>event.type==="dashboard").output.needsData,true);assert.equal(f.state.calls.length,1);assert.equal(f.state.usage.length,1);
 }finally{f.cleanup();}
});
test("read-tool continuation uses returned facts, withholds speculation and records each model call once",async()=>{
 const read={id:"read1",call_id:"call_read1",type:"function_call",name:"read_portal_client",arguments:JSON.stringify({operation:"tasks",clientSlug:"alpha",query:"approval",offset:0})};
 const reads=[];
 const retrieval={enabled:true,target:"alpha",website:null,context:{registeredClients:[{slug:"alpha"}]},read:async command=>{reads.push(command);return {available:true,clientSlug:"alpha",items:[{title:"Verified approval task"}]};}};
 const f=await fixture({retrieval,turns:[
 [{type:"response.output_text.delta",delta:"Unsupported intermediate claim"},{type:"response.completed",response:{output:[read],usage:{input_tokens:11,output_tokens:7}}}],
 [{type:"response.output_text.delta",delta:"Verified approval task needs review."},{type:"response.completed",response:{output:[],usage:{input_tokens:25,output_tokens:8}}}]
 ]});
 try{
 const response=await f.route.POST(request({messages:[{role:"user",content:"What Alpha tasks need approval?"}]}));
 const text=await response.text();
 assert.ok(!text.includes("Unsupported intermediate claim"));assert.match(text,/Verified approval task/);
 assert.equal(reads.length,1);assert.equal(reads[0].clientSlug,"alpha");
 assert.equal(f.state.calls.length,2);assert.ok(f.state.calls[1].input.some(item=>item.type==="function_call_output"&&item.call_id==="call_read1"&&item.output.includes("Verified approval task")));
 assert.equal(f.state.usage.length,2);assert.equal(f.state.usage[0][1].input_tokens,11);assert.equal(f.state.usage[1][1].input_tokens,25);
 assert.notEqual(f.state.usage[0][2].requestId,f.state.usage[1][2].requestId);
 }finally{f.cleanup();}
});
const makeTurn = (...items) => [{type:"response.completed",response:{output:items,usage:{input_tokens:20,output_tokens:10}}}];
const makeRead = (id, operation="profile", offset=0) => ({id,call_id:id,type:"function_call",name:"read_portal_client",arguments:JSON.stringify({operation,clientSlug:"alpha",offset})});
const makeVisual = (id="visual",payload=value) => ({id,call_id:id,type:"function_call",name:ADMIN_VISUAL_TOOL,arguments:JSON.stringify(payload)});

test("source orchestration allows several distinct reads and reserves a final visualization round",async()=>{
 const reads=[];
 const turns=Array.from({length:5},(_,i)=>makeTurn(makeRead("read-"+i,"tasks",i*8)));
 turns.push(makeTurn(makeVisual()));
 const f=await fixture({retrieval:{enabled:true,read:async command=>{reads.push(command);return {available:true,items:[],hasMore:true,nextOffset:command.offset+8};}},turns});
 try{
 const response=await f.route.POST(request({operationalContext:true,messages:[{role:"user",content:"Review Alpha's recent work and make a report."}]}));
 const events=(await response.text()).trim().split("\n").map(JSON.parse);
 assert.equal(f.state.calls.length,6);assert.equal(reads.length,5);assert.equal(f.state.usage.length,6);
 assert.ok(!f.state.calls[5].tools.some(tool=>tool.name==="read_portal_client"));
 assert.ok(f.state.calls[5].tools.some(tool=>tool.name===ADMIN_VISUAL_TOOL));
 const generated=events.find(event=>event.type==="dashboard").output;
 assert.equal(generated.context.sourceReads.length,5);assert.equal(generated.context.sourceReads[4].offset,32);
 assert.equal(events.at(-1).type,"done");
 }finally{f.cleanup();}
});

test("duplicate source commands under distinct call IDs receive all results and finalize without rereading",async()=>{
 const reads=[];
 const f=await fixture({retrieval:{enabled:true,read:async command=>{reads.push(command);return {available:true,name:"Alpha"};}},turns:[
  makeTurn(makeRead("first"),makeRead("second")),makeTurn(makeRead("third")),makeTurn(makeVisual()),
 ]});
 try{
 const response=await f.route.POST(request({messages:[{role:"user",content:"Summarize Alpha."}]}));
 const events=(await response.text()).trim().split("\n").map(JSON.parse);
 assert.equal(reads.length,1);assert.equal(f.state.calls.length,3);
 const returned=f.state.calls[1].input.filter(item=>item.type==="function_call_output").map(item=>item.call_id);
 assert.deepEqual(returned,["first","second"]);
 assert.ok(f.state.calls[2].input.some(item=>item.type==="function_call_output"&&item.call_id==="third"));
 assert.ok(!f.state.calls[2].tools.some(tool=>tool.name==="read_portal_client"));assert.equal(events.at(-1).type,"done");
 }finally{f.cleanup();}
});

test("a simultaneous source read and preview defers publication until evidence is returned",async()=>{
 const f=await fixture({retrieval:{enabled:true,read:async()=>({available:true,name:"Verified Alpha"})},turns:[
  makeTurn(makeRead("read"),makeVisual("premature")),makeTurn(makeVisual("verified")),
 ]});
 try{
 const response=await f.route.POST(request({messages:[{role:"user",content:"Make an Alpha report."}]}));
 const events=(await response.text()).trim().split("\n").map(JSON.parse);
 assert.equal(events.filter(event=>event.type==="dashboard").length,1);
 assert.deepEqual(f.state.calls[1].input.filter(item=>item.type==="function_call_output").map(item=>item.call_id),["read","premature"]);
 assert.equal(events.at(-1).type,"done");
 }finally{f.cleanup();}
});

test("sample follow-ups reach the planner with prior context and no forced live source read",async()=>{
 const events=[{type:"response.output_text.delta",delta:"The supplied sample has no names. I can add them if you supply that mapping."},{type:"response.completed",response:{usage:{input_tokens:25,output_tokens:15}}}];
 const f=await fixture({events});
 try{
 const messages=[{role:"user",content:"Draw my Monday 8 hour sample."},{role:"assistant",content:'Saved widget in this conversation: {"title":"Weekly sample chart","context":{"query":"Monday 8 hour sample"}}'},{role:"user",content:"Include who used those hours in the report"}];
 const response=await f.route.POST(request({messages}));const text=await response.text();
 assert.match(text,/supplied sample has no names/);assert.equal(f.state.calls.length,1);
 assert.ok(f.state.calls[0].input.some(item=>item.role==="user"&&item.content===messages.at(-1).content));
 assert.match(f.state.calls[0].instructions,/never infer real employees from them/);
 assert.doesNotMatch(text,/specify Hubstaff|provide the reporting date range/);
 }finally{f.cleanup();}
});

test("automatic HTML requests can render without an explicit widget",async()=>{
 const html={kind:"html",status:"ready",title:"Sample layout",html:"<main><h1>Sample layout</h1></main>"};
 const f=await fixture({turns:[makeTurn(makeVisual("automatic-html",html))]});
 try{
 const response=await f.route.POST(request({messages:[{role:"user",content:"Create a simple layout for my fictional shop."}]}));
 const events=(await response.text()).trim().split("\n").map(JSON.parse);
 assert.equal(events.find(event=>event.type==="dashboard").output.kind,"html");assert.equal(events.at(-1).type,"done");
 }finally{f.cleanup();}
});

test("saved output revisions read the supplied original without a client source call",async()=>{
 const saved=parseAdminVisual(makeVisual());
 const read={id:"saved-read",call_id:"saved-read",type:"function_call",name:"read_saved_output",arguments:JSON.stringify({operation:"read",query:saved.id,offset:0})};
 let portalReads=0;
 const f=await fixture({retrieval:{enabled:true,read:async()=>{portalReads++;return {available:false};}},turns:[makeTurn(read),makeTurn(makeVisual())]});
 try{
 const response=await f.route.POST(request({messages:[{role:"user",content:"Use a different color for that saved chart."}],savedOutputs:[saved]}));
 const events=(await response.text()).trim().split("\n").map(JSON.parse);
 assert.equal(events.at(-1).type,"done");assert.equal(portalReads,0);
 const result=f.state.calls[1].input.find(item=>item.type==="function_call_output"&&item.call_id==="saved-read");
 assert.equal(JSON.parse(result.output).id,saved.id);
 assert.match(JSON.parse(result.output).content,/Fixture distribution|Fixture only/);
 assert.deepEqual(events.find(event=>event.type==="dashboard").output.context.sourceReads,[]);
 }finally{f.cleanup();}
});

test("invalid saved output input is rejected before a paid request",async()=>{
 const f=await fixture();
 try{const response=await f.route.POST(request({messages:[{role:"user",content:"Revise this."}],savedOutputs:[{}]}));
 assert.equal(response.status,400);assert.equal(f.state.calls.length,0);
 }finally{f.cleanup();}
});

test("the read deadline stops later calls in a batch and preserves a synthesis turn",async t=>{
 t.mock.timers.enable({apis:["Date"],now:new Date("2026-12-02T00:00:00Z")});
 let reads=0;
 const f=await fixture({retrieval:{enabled:true,read:async()=>{reads++;t.mock.timers.tick(61000);return {available:true,name:"Alpha"};}},turns:[
  makeTurn(makeRead("read-before-deadline"),makeRead("read-after-deadline","tasks")),makeTurn(makeVisual()),
 ]});
 try{
 const response=await f.route.POST(request({messages:[{role:"user",content:"Review Alpha's work."}]}));
 const events=(await response.text()).trim().split("\n").map(JSON.parse);
 assert.equal(reads,1);assert.equal(f.state.calls.length,2);
 const result=f.state.calls[1].input.find(item=>item.type==="function_call_output"&&item.call_id==="read-after-deadline");
 assert.equal(JSON.parse(result.output).available,false);
 assert.ok(!f.state.calls[1].tools.some(tool=>tool.name==="read_portal_client"));assert.equal(events.at(-1).type,"done");
 }finally{f.cleanup();t.mock.timers.reset();}
});

test("a current named client overrides the UI default before exposing instructions and hosted file search",async()=>{
 const f=await fixture({retrieval:{enabled:true,target:"beta",context:{mentionedClients:["beta"]},read:async()=>({available:true})}});
 try{
 const response=await f.route.POST(request({messages:[{role:"user",content:"Review Beta's connected files."}],clientSlug:"alpha"}));
 await response.text();
 assert.deepEqual(f.state.calls[0].tools.find(tool=>tool.type==="file_search").vector_store_ids,["vs_beta"]);
 assert.match(f.state.calls[0].instructions,/Approved behavior for beta/);
 assert.doesNotMatch(f.state.calls[0].instructions,/Approved behavior for alpha/);
 assert.equal(f.state.usage[0][2].clientId,"2");
 }finally{f.cleanup();}
});

test("intentional client comparisons do not expose one client's implicit vector store or instructions",async()=>{
 const f=await fixture({retrieval:{enabled:true,target:"",context:{ambiguous:true,mentionedClients:["alpha","beta"]},read:async()=>({available:true})}});
 try{
 const response=await f.route.POST(request({messages:[{role:"user",content:"Compare Alpha and Beta."}],clientSlug:"alpha"}));
 await response.text();
 assert.ok(!f.state.calls[0].tools.some(tool=>tool.type==="file_search"));
 assert.doesNotMatch(f.state.calls[0].instructions,/Approved behavior for alpha/);
 assert.match(f.state.calls[0].instructions,/intentional comparison/);
 assert.equal(f.state.usage[0][2].clientId,null);
 }finally{f.cleanup();}
});
