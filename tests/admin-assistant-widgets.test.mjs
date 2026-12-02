import test from "node:test";
import assert from "node:assert/strict";
import {ADMIN_WIDGETS,widgetMatches,widgetMentions,activeWidget,mentionQuery} from "../lib/admin-assistant-widgets.js";
import {adminVisualTool,parseAdminVisual,ADMIN_VISUAL_TOOL} from "../lib/admin-assistant-visuals.js";
import {consumeAdminResponse} from "../lib/admin-response-stream.js";
import {readAdminAssistantRequest,adminFileInput} from "../lib/admin-assistant-files.js";
function data(type="donut"){return {title:"Synthetic totals",summary:"Synthetic test data",metrics:[{label:"Total",value:10,detail:"Fixture"}],
  charts:[{type,title:"Fixture chart",labels:["A","B","Missing"],series:[{name:"Hours",values:[0,10,null],color:""}],unit:"hours",source:"Synthetic administrator data",period:"Test period"}],table:null,notes:[]};}
const call=value=>({id:"fixture-call",type:"function_call",name:ADMIN_VISUAL_TOOL,arguments:JSON.stringify(value)});
async function* events(items){yield*items;}
test("mentions filter aliases, preserve surrounding text and select only recognised widget tokens",()=>{
  assert.equal(widgetMatches("piechart")[0].id,"pie");assert.equal(widgetMatches("line graph")[0].id,"line");
  assert.equal(widgetMatches("unknown").length,0);
  const text="Generate @Pie chart for this data";
  assert.deepEqual(widgetMentions(text).map(m=>[m.text,m.widget.id]),[["@Pie chart","pie"]]);
  assert.equal(activeWidget("Make @Line chart then @Bar chart").id,"bar");
  assert.equal(activeWidget("user@Pie chart"),null);
  assert.equal(activeWidget("@Pie chartmalicious"),null);
  assert.equal(mentionQuery("Please @pi",10).query,"pi");
  assert.equal(mentionQuery("a@example",9),null);
});
test("every widget publishes a strict bounded-purpose schema without credentials or arbitrary endpoint parameters",()=>{
  for(const widget of ADMIN_WIDGETS){const tool=adminVisualTool(widget.id);assert.equal(tool.strict,true);assert.equal(tool.name,ADMIN_VISUAL_TOOL);
    assert.equal(tool.parameters.additionalProperties,false);assert.deepEqual(tool.parameters.required,Object.keys(tool.parameters.properties));
    assert.ok(!JSON.stringify(tool).includes("clientId"));
  }
  assert.equal(adminVisualTool("arbitrary_endpoint"),null);
});
test("reports preserve missing and zero values, normalise numeric KPIs and reject malformed or mismatched widgets",()=>{
  const output=parseAdminVisual(call(data()),"pie");
  assert.equal(output.content.metrics[0].value,"10");assert.deepEqual(output.content.charts[0].series[0].values,[0,10,null]);
  assert.throws(()=>parseAdminVisual(call(data()),"line"));
  const bad=data();bad.charts[0].series[0].values=[1];assert.throws(()=>parseAdminVisual(call(bad),"pie"));
  assert.throws(()=>parseAdminVisual({name:"run_shell",arguments:"{}"},"dashboard"));
});
test("credentials are redacted in reports and design previews remain static and isolated",()=>{
  const value=data();value.summary="password: fixture-secret";const output=parseAdminVisual(call(value),"pie");
  assert.ok(!output.content.summary.includes("fixture-secret"));
  const html=parseAdminVisual(call({title:"Design",html:'<h1>Static design</h1><script>alert(1)</script><img src="https://outside.invalid/track"><button onclick="alert(2)">Go</button>'}),"html");
  assert.match(html.content.html,/Static design/);assert.ok(!html.content.html.includes("<script"));assert.ok(!html.content.html.includes("outside.invalid"));
  assert.ok(!html.content.html.includes("onclick"));assert.match(html.content.html,/disabled/);
});
test("native completed tool output is emitted once without another provider call, retaining reported usage",async()=>{
  const item=call(data()),outputs=[],deltas=[];let usage;
  await consumeAdminResponse(events([{type:"response.output_item.done",item},{type:"response.completed",response:{output:[item],usage:{input_tokens:12,output_tokens:20}}}]),
    {onVisual:item=>outputs.push(parseAdminVisual(item,"pie")),onDelta:v=>deltas.push(v),onUsage:v=>{usage=v;}});
  assert.equal(outputs.length,1);assert.deepEqual(deltas,[]);assert.equal(usage.output_tokens,20);
});
test("truncated, failed and multiple widget responses never deliver an unconfirmed block",async()=>{
  for(const sequence of [
    [{type:"response.output_item.done",item:call(data())}],
    [{type:"response.output_item.done",item:call(data())},{type:"response.failed",response:{error:{code:"fixture_failure"}}}],
    [{type:"response.completed",response:{output:[call(data()),{...call({...data(),title:"Different widget"}),id:"other"}]}}],
  ]){const seen=[];await assert.rejects(consumeAdminResponse(events(sequence),{onVisual:v=>seen.push(v),onDelta:()=>{},onUsage:()=>{}}));assert.equal(seen.length,0);}
});
function upload(files,payload={messages:[{role:"user",content:"Use this data"}],widgetType:"pie"}){
  const body=new FormData();body.append("payload",JSON.stringify(payload));for(const file of files)body.append("files",file);
  return new Request("https://portal.example/api/admin/assistant",{method:"POST",body});
}
test("multipart preserves file bytes, ignores MIME claims and sends only bounded current-message content",async()=>{
  const parsed=await readAdminAssistantRequest(upload([new File(["Category,Hours\nA,0\nB,10"],"hours.csv",{type:"application/octet-stream"})]));
  assert.equal(parsed.body.widgetType,"pie");assert.equal(parsed.files[0].filename,"hours.csv");
  assert.equal(adminFileInput(parsed.files,{id:"openrouter"})[0].type,"input_text");
  assert.match(adminFileInput(parsed.files,{id:"openai"})[0].text,/A,0/);
  const pdf=await readAdminAssistantRequest(upload([new File(["%PDF-1.7\nfixture"],"brief.pdf")]));
  assert.equal(adminFileInput(pdf.files,{id:"openai"})[0].type,"input_file");
  assert.throws(()=>adminFileInput(pdf.files,{id:"openrouter"}),/export|Export/);
});
test("unsupported, empty, spoofed, too many and oversized attachments are rejected before provider input",async()=>{
  for(const files of [
    [new File(["MZ executable"],"program.csv")],[new File(["bad"],"note.exe")],[new File([],"empty.txt")],
    Array.from({length:4},()=>new File(["x"],"note.txt")),
    [new File(["x".repeat(2*1024*1024+1)],"large.txt")],
  ])await assert.rejects(readAdminAssistantRequest(upload(files)));
  const long=await readAdminAssistantRequest(upload([new File(["a".repeat(24001)],"long.txt")]));
  assert.throws(()=>adminFileInput(long.files,{id:"openai"}),/24,000/);
});
