import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import path from "node:path";
import {ADMIN_VISUAL_TOOL} from "../lib/admin-assistant-visuals.js";
const origin="https://portal.example";
process.env.BETTER_AUTH_URL=origin;
let serial=0;
const value={title:"Fixture distribution",summary:"Fixture only",metrics:[],charts:[{type:"donut",title:"Fixture",labels:["A","B"],series:[{name:"Hours",values:[0,10],color:""}],unit:"hours",source:"Administrator fixture",period:"Fixture period"}],table:null,notes:[]};
async function fixture({denied=false,events,providerId="openai",evidence=null,retrieval=null,turns=null}={}){
  const state={calls:[],usage:[],order:[]},key="aoc-admin-composer-route-fixture-"+(++serial);
  const provider={id:providerId,apiKey:"fixture-key-never-echo",model:"configured-fixture-model",supportsOpenAiHostedTools:providerId==="openai"};
  const output={id:"call_fixture",type:"function_call",name:ADMIN_VISUAL_TOOL,arguments:JSON.stringify(value)};
  const eventList=events||[{type:"response.output_item.done",item:output},{type:"response.completed",response:{output:[output],usage:{input_tokens:25,output_tokens:80,total_tokens:105}}}];
  const f={
    withAdminAudit:(_name,handler)=>handler,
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
    loadAdminAssistantClient:async slug=>slug?{id:slug==="alpha"?"1":"2",name:slug,slug,memberCount:1,conversationCount:0}:null,
    getFallbackModelCatalog:async()=>({models:[]}),getModelCatalog:async()=>({models:[]}),
  };
  f.OpenAI=class {constructor(){this.responses={create:input=>{const index=state.calls.length;state.calls.push(structuredClone(input));return {withResponse:async()=>({request_id:"fixture-provider-request",data:(async function*(){yield*(turns?.[index]||eventList);})()})};}};}};
  globalThis[Symbol.for(key)]=f;
  const stub="const f=globalThis[Symbol.for("+JSON.stringify(key)+")];export default f.OpenAI;"+Object.keys(f).filter(n=>n!=="OpenAI").map(n=>"export const "+n+"=f."+n+";").join("");
  const stubUrl="data:text/javascript;base64,"+Buffer.from(stub).toString("base64");
  const real=new Set(["@/lib/request-security","@/lib/admin-response-stream","@/lib/sensitive-text","@/lib/admin-assistant-files","@/lib/admin-assistant-visuals","@/lib/admin-assistant-widgets","@/lib/admin-hour-widget","@/lib/admin-website-evidence"]);
  let code=await readFile(new URL("../app/api/admin/assistant/route.js",import.meta.url),"utf8");
  code=code.replace(/from (["'])([^"']+)\1/g,(match,_quote,spec)=>{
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
test("normal text chat keeps the original request size and no widget tool while completed replies still work",async()=>{
 const f=await fixture({events:[{type:"response.output_text.delta",delta:"Fixture reply"},{type:"response.completed",response:{usage:{input_tokens:3,output_tokens:2}}}]});
 try{const response=await f.route.POST(request({messages:[{role:"user",content:"Hello"}]}));const text=await response.text();
 assert.match(text,/Fixture reply/);assert.equal(f.state.calls[0].max_output_tokens,900);assert.ok(!f.state.calls[0].tools);}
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

test("the screenshot's all-client hours request renders locally without a paid provider call or API cost entry",async()=>{
 const evidence={kind:"hubstaff_hours",range:{start:"2026-12-01",stop:"2026-12-02",days:2},complete:true,fetchedAt:"2026-12-02T00:00:00Z",
 rows:[{client:"Alpha",trackedHours:3,knownHours:3,remainingHours:7,estimatedRemainingHours:null,status:"complete",daily:[{date:"2026-12-01",hours:1},{date:"2026-12-02",hours:2}]}]};
 const f=await fixture({evidence});try{
 const response=await f.route.POST(request({messages:[{role:"user",content:"@Bar chart how many hours do i have on our all clients"}],widgetType:"bar"}));
 const events=(await response.text()).trim().split("\n").map(JSON.parse);
 assert.equal(events[0].type,"dashboard");assert.deepEqual(events[0].output.content.charts[0].series[0].values,[3]);
 assert.equal(events.at(-1).generatedLocally,true);assert.equal(f.state.calls.length,0);assert.equal(f.state.usage.length,0);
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
test("unreadable website produces an honest data-needed notice without paid inference",async()=>{
 const f=await fixture({retrieval:{enabled:true,target:"alpha",website:{available:false,message:"Website is unavailable"},context:{}}});
 try{
 const response=await f.route.POST(request({messages:[{role:"user",content:"Redesign Alpha website header"}],widgetType:"html"}));
 const events=(await response.text()).trim().split("\n").map(JSON.parse);
 assert.equal(events[0].output.needsData,true);assert.equal(f.state.calls.length,0);assert.equal(f.state.usage.length,0);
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
test(
  "final model round retains visualization but disables further source reads",
  async () => {
    const reads = [];

    const makeRead = (id, operation) => ({
      id,
      call_id: id,
      type: "function_call",
      name: "read_portal_client",
      arguments: JSON.stringify({
        operation,
        clientSlug: "alpha",
        offset: 0,
      }),
    });

    const firstRead = makeRead(
      "fixture-read-1",
      "profile"
    );

    const secondRead = makeRead(
      "fixture-read-2",
      "tasks"
    );

    const finalVisual = {
      id: "fixture-final-chart",
      call_id: "fixture-final-chart",
      type: "function_call",
      name: ADMIN_VISUAL_TOOL,
      arguments: JSON.stringify(value),
    };

    const makeTurn = item => [
      {
        type: "response.completed",
        response: {
          output: [item],
          usage: {
            input_tokens: 20,
            output_tokens: 10,
          },
        },
      },
    ];

    const f = await fixture({
      retrieval: {
        enabled: true,
        target: "alpha",
        website: null,
        context: null,

        read: async command => {
          reads.push(command);

          return {
            available: true,
            clientSlug: "alpha",
          };
        },
      },

      turns: [
        makeTurn(firstRead),
        makeTurn(secondRead),
        makeTurn(finalVisual),
      ],
    });

    try {
      const response = await f.route.POST(
        request({
          messages: [
            {
              role: "user",
              content:
                "@Pie chart Show verified project information",
            },
          ],
          clientSlug: "alpha",
          widgetType: "pie",
        })
      );

      const events = (
        await response.text()
      )
        .trim()
        .split("\n")
        .map(JSON.parse);

      assert.equal(f.state.calls.length, 3);
      assert.equal(reads.length, 2);

      const finalTools =
        f.state.calls[2].tools || [];

      assert.ok(
        !finalTools.some(
          tool => tool.name === "read_portal_client"
        )
      );

      assert.ok(
        finalTools.some(
          tool => tool.name === ADMIN_VISUAL_TOOL
        )
      );

      assert.ok(
        events.some(
          event => event.type === "dashboard"
        )
      );

      assert.equal(events.at(-1).type, "done");

    } finally {
      f.cleanup();
    }
  }
);


test(
  "sample report follow-ups do not invent real contributors",
  async () => {
    const f = await fixture();

    try {
      const response = await f.route.POST(
        request({
          messages: [
            {
              role: "user",
              content:
                "@Line chart Use sample data: Monday 8 hours.",
            },
            {
              role: "assistant",
              content:
                "Your report is ready to view.\n" +
                "Saved widget in this conversation: " +
                '{"title":"Weekly sample chart"}',
            },
            {
              role: "user",
              content:
                "Include who used those hours in the report",
            },
          ],
        })
      );

      const text = await response.text();

      assert.match(text, /sample data/i);

      assert.equal(
        f.state.calls.length,
        0
      );

    } finally {
      f.cleanup();
    }
  }
);