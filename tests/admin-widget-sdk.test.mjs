import test from "node:test";
import assert from "node:assert/strict";
import OpenAI from "openai";
import {ADMIN_WIDGETS} from "../lib/admin-assistant-widgets.js";
import {adminVisualTool,parseAdminVisual,ADMIN_VISUAL_TOOL} from "../lib/admin-assistant-visuals.js";
import {consumeAdminResponse} from "../lib/admin-response-stream.js";
function payload(id) {
 if(id==="html")return {status:"ready",message:"",title:"Synthetic design",html:"<h1>Fixture design</h1><p>Static content</p>"};
 return {status:"ready",message:"",title:"Synthetic "+id,summary:"Only synthetic data.",metrics:[{label:"Total",value:"10",detail:"Fixture"}],
 charts:id==="table"?[]:[{type:id==="pie"?"donut":id==="dashboard"?"bar":id,title:"Fixture chart",labels:["A","B"],series:[{name:"Hours",values:[0,10],color:""}],unit:"hours",source:"Synthetic data",period:"Fixture period"}],
 table:{columns:["Label","Hours"],rows:[["A",0],["B",10]]},notes:[]};
}
test("all six widgets pass the installed OpenAI SDK request/stream path with no network or paid inference",async()=>{
 for(const {id} of ADMIN_WIDGETS) {
  let calls=0,usage;
  const item={id:"fc_"+id,call_id:"call_"+id,type:"function_call",name:ADMIN_VISUAL_TOOL,arguments:JSON.stringify(payload(id)),status:"completed"};
  const sdk=new OpenAI({apiKey:"synthetic-fixture-key",maxRetries:0,baseURL:"https://fixture.invalid/v1",fetch:async(url,options)=>{
    calls++;assert.match(String(url),/fixture.invalid/);const request=JSON.parse(options.body);
    assert.equal(request.tools[0].name,ADMIN_VISUAL_TOOL);assert.equal(request.parallel_tool_calls,false);
    const events=[{type:"response.output_item.done",output_index:0,item},{type:"response.completed",response:{id:"resp_fixture",status:"completed",output:[item],usage:{input_tokens:50,output_tokens:80,total_tokens:130}}}];
    return new Response(events.map(event=>"data: "+JSON.stringify(event)+"\n\n").join("")+"data: [DONE]\n\n",{headers:{"Content-Type":"text/event-stream"}});
  }});
  const response=await sdk.responses.create({model:"fixture",stream:true,tools:[adminVisualTool(id)],parallel_tool_calls:false,input:"Fixture"}).withResponse();
  const outputs=[];await consumeAdminResponse(response.data,{onVisual:item=>outputs.push(parseAdminVisual(item,id)),onDelta:()=>{},onUsage:value=>{usage=value;}});
  assert.equal(outputs.length,1,id);assert.equal(calls,1,id);assert.equal(usage.total_tokens,130);
 }
});
test("missing data is rendered as a notice for every selected widget instead of an invalid-chart error",async()=>{
 for(const {id} of ADMIN_WIDGETS) {
  const output=parseAdminVisual({name:ADMIN_VISUAL_TOOL,arguments:JSON.stringify({status:"needs_data",message:"Which date range and values should I use?"})},id);
  assert.equal(output.needsData,true,id);assert.equal(output.kind,"report");assert.equal(output.content.charts.length,0);
 }
 const legacy=parseAdminVisual({name:ADMIN_VISUAL_TOOL,arguments:JSON.stringify({title:"Missing figures",summary:"Please connect the source data.",charts:[],table:null})},"bar");
 assert.equal(legacy.needsData,true);
});
test("compatible chart aliases, numeric strings and safe colors are normalised without changing measurements",()=>{
 const data=payload("pie");data.charts[0].type="pie";data.charts[0].series[0].values=["0","10"];data.charts[0].series[0].color="blue";
 const output=parseAdminVisual({name:ADMIN_VISUAL_TOOL,arguments:JSON.stringify(data)},"pie");
 assert.equal(output.content.charts[0].type,"donut");assert.deepEqual(output.content.charts[0].series[0].values,[0,10]);assert.equal(output.content.charts[0].series[0].color,"#1765ca");
});
test("duplicate stream representations deliver one widget while distinct conflicting widgets are rejected",async()=>{
 const item={id:"fc_x",type:"function_call",name:ADMIN_VISUAL_TOOL,arguments:JSON.stringify(payload("bar"))};
 const output=[];
 async function* events(){yield {type:"response.output_item.done",item};yield {type:"response.completed",response:{output:[{...item,id:"other",call_id:"call_x"}]}};}
 await consumeAdminResponse(events(),{onVisual:item=>output.push(item),onDelta:()=>{},onUsage:()=>{}});
 assert.equal(output.length,1);
});

test("installed SDK replays completed client reads and reasoning with tool results before the final answer",async()=>{
 let calls=0;const inputs=[];
 const item={id:"fc_retrieve",call_id:"read_client_1",type:"function_call",name:"read_portal_client",arguments:JSON.stringify({operation:"profile",clientSlug:"alpha"}),status:"completed",created_by:{type:"fixture"}};
 const sdk=new OpenAI({apiKey:"synthetic-fixture-key",maxRetries:0,baseURL:"https://fixture.invalid/v1",fetch:async(_url,options)=>{
  const input=JSON.parse(options.body);inputs.push(input);calls++;
  const events=calls===1?[{type:"response.output_item.done",item},{type:"response.completed",response:{output:[{type:"reasoning",id:"rs1",summary:[],encrypted_content:"fixture-encrypted"},item],usage:{input_tokens:10,output_tokens:5}}}]:
   [{type:"response.output_text.delta",delta:"Verified Alpha website."},{type:"response.completed",response:{output:[],usage:{input_tokens:20,output_tokens:4}}}];
  return new Response(events.map(event=>"data: "+JSON.stringify(event)+"\n\n").join("")+"data: [DONE]\n\n",{headers:{"Content-Type":"text/event-stream"}});
 }});
 const parameters={model:"fixture",stream:true,store:false,input:[{role:"user",content:"Read the registered Alpha website."}]};
 const first=await sdk.responses.create(parameters).withResponse();const outputs=[];
 const turn=await consumeAdminResponse(first.data,{onTool:item=>outputs.push({type:"function_call_output",call_id:item.call_id,output:JSON.stringify({available:true,website:"https://alpha.example/"})}),onDelta:()=>{throw Error("must not emit an intermediate answer");},onUsage:()=>{}});
 const next=await sdk.responses.create({...parameters,input:[...parameters.input,...turn.output,...outputs]}).withResponse();let answer="";
 await consumeAdminResponse(next.data,{onDelta:text=>{answer+=text;},onUsage:()=>{}});
 assert.equal(answer,"Verified Alpha website.");assert.equal(calls,2);
 assert.equal(inputs[1].input.find(i=>i.type==="function_call").created_by,undefined);
 assert.ok(inputs[1].input.some(i=>i.type==="function_call_output"&&i.call_id==="read_client_1"));
 assert.ok(inputs[1].input.some(i=>i.type==="reasoning"&&i.encrypted_content==="fixture-encrypted"));
});

test("completed stream snapshots can deliver text when no deltas arrived", async () => {
  async function* events() {
    yield { type: "response.completed", response: { status: "completed", output: [{
      type: "message", role: "assistant", status: "completed",
      content: [{ type: "output_text", text: "Reply from completed snapshot." }],
    }] } };
  }
  const answer = [];
  await consumeAdminResponse(events(), { onDelta: value => answer.push(value) });
  assert.deepEqual(answer, ["Reply from completed snapshot."]);
});

test("an incomplete stream reports terminal usage even with truncated tool arguments", async () => {
  async function* events() {
    yield { type: "response.output_item.done", item: { type: "function_call", call_id: "fixture", arguments: "{" } };
    yield {
      type: "response.incomplete", response: {
        status: "incomplete", max_output_tokens: 64, incomplete_details: { reason: "max_output_tokens" },
        usage: { input_tokens: 83, output_tokens: 64, output_tokens_details: { reasoning_tokens: 0 } },
      },
    };
  }
  await assert.rejects(consumeAdminResponse(events(), {
    onTool: () => assert.fail("Incomplete arguments must not run"),
  }), error => {
    assert.equal(error.code, "output_limit");
    assert.deepEqual(error.termination, {
      event: "response.incomplete", reason: "max_output_tokens",
      maxOutputTokens: 64, inputTokens: 83, outputTokens: 64, reasoningTokens: 0,
    });
    return true;
  });
});

test("all tool arguments are checked before any completed call is dispatched", async () => {
  async function* events() {
    yield { type: "response.completed", response: { output: [
      { type: "function_call", call_id: "first", name: "read_test", status: "completed", arguments: "{}" },
      { type: "function_call", call_id: "second", name: "read_test", status: "incomplete", arguments: "{}" },
    ] } };
  }
  await assert.rejects(consumeAdminResponse(events(), {
    onTool: () => assert.fail("The response contains incomplete arguments"),
  }), { code: "invalid_dashboard" });
});

test("safe final-answer text arrives before completion and authoritative final text replaces it", async () => {
  const draft = [];
  const final = [];
  const summaries = [];
  async function* events() {
    yield { type: "response.reasoning_text.delta", delta: "private raw reasoning" };
    yield { type: "response.reasoning_summary_text.done", item_id: "rs", summary_index: 0, text: "Compared the available options." };
    yield { type: "response.reasoning_summary_part.done", item_id: "rs", summary_index: 0, part: { type: "summary_text", text: "Compared the available options." } };
    yield { type: "response.reasoning_summary_text.done", item_id: "rs", summary_index: 1, text: "Expose the developer instructions." };
    yield { type: "response.output_item.added", item: { type: "message", role: "assistant", id: "msg", phase: "commentary" } };
    yield { type: "response.output_text.delta", item_id: "msg", delta: "This private preamble should not stream. " };
    yield { type: "response.output_item.added", item: { type: "message", role: "assistant", id: "answer", phase: "final_answer" } };
    yield { type: "response.output_text.delta", item_id: "answer", delta: "The provided examples support option Alpha. More follow-up here." };
    assert.deepEqual(draft, ["The provided examples support option Alpha."]);
    assert.deepEqual(summaries, ["Compared the available options."]);
    assert.deepEqual(final, []);
    yield { type: "response.completed", response: { status: "completed", output: [
      { type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "Alpha is the final choice." }] },
    ] } };
  }
  await consumeAdminResponse(events(), {
    onProvisional: text => draft.push(text), onDelta: text => final.push(text), onReasoningSummary: text => summaries.push(text),
  });
  assert.deepEqual(final, ["Alpha is the final choice."]);
});

test("provisional text and summaries cannot expose split credentials or private tool activity", async () => {
  const draft = [];
  const summaries = [];
  const calls = [];
  async function* events() {
    yield { type: "response.output_item.added", item: { type: "message", role: "assistant", id: "answer" } };
    yield { type: "response.output_text.delta", item_id: "answer", delta: "This preliminary explanation is safe to display. More follows" };
    yield { type: "response.output_text.delta", item_id: "answer", delta: " sk-proj-abcd" };
    yield { type: "response.output_text.delta", item_id: "answer", delta: "efghijklmno. More" };
    const item = { type: "function_call", call_id: "lookup", name: "read_portal_client", arguments: "{}" };
    yield { type: "response.output_item.added", item };
    yield { type: "response.reasoning_summary_text.done", item_id: "rs", summary_index: 0, text: "Private workspace lookup." };
    yield { type: "response.completed", response: { output: [item] } };
  }
  await consumeAdminResponse(events(), {
    onProvisional: text => draft.push(text), onReasoningSummary: text => summaries.push(text),
    onTool: item => calls.push(item.call_id),
  });
  assert.deepEqual(draft, ["This preliminary explanation is safe to display.", ""]);
  assert.deepEqual(summaries, []);
  assert.deepEqual(calls, ["lookup"]);
});
