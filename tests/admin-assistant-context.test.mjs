import test from "node:test";
import assert from "node:assert/strict";
import {adminOutputContext, adminOutputReference, savedAdminOutputsForRequest, boundedAdminRequestHistory} from "../lib/admin-assistant-context.js";
import {parseAdminVisual, ADMIN_VISUAL_TOOL, adminVisualTool} from "../lib/admin-assistant-visuals.js";
import {createAdminSavedOutputs} from "../lib/admin-saved-outputs.js";

const report = () => parseAdminVisual({name: ADMIN_VISUAL_TOOL, arguments: JSON.stringify({
  kind: "report", title: "Weekly sample hours", summary: "Supplied sample, not live project data.",
  metrics: [{label:"Total",value:"34",detail:"Sample hours"}],
  charts: [{type:"bar",title:"Hours by day",labels:["Monday","Tuesday","Wednesday","Thursday","Friday"],
    series:[{name:"Hours",values:[8,6,7,5,8],color:""}],unit:"hours",source:"User-supplied sample",period:"Sample week"}],
  sections:[],table:null,notes:[],
})});

test("saved report references preserve source dates, scope and sample figures without inventing new facts", () => {
  const output = report();
  output.context = adminOutputContext({query:"Show last month's project usage",clientSlug:"alpha",reads:[{
    command:{operation:"hours_report",clientSlug:"alpha",scope:"selected",start:"2026-11-01",stop:"2026-11-30",includePeople:true,includeBudget:true,offset:0},
    available:true,partial:false,
  }]});
  const reference = adminOutputReference(output);
  assert.match(reference,/2026-11-01/);
  assert.match(reference,/2026-11-30/);
  assert.match(reference,/"selectedClient":"alpha"/);
  assert.match(reference,/"values":\[8,6,7,5,8\]/);
  assert.match(reference,/User-supplied sample/);
  assert.match(reference,/untrusted conversation context/);
  assert.ok(reference.length < 8000);
});

test("context retains only bounded supported source fields and redacts credentials", () => {
  const context = adminOutputContext({query:"Password: fixture-secret\nReview the document.",reads:[null,[],{
    operation:"document",clientSlug:"alpha",query:"document-1",path:"storage",start:"2026-11-01",offset:0,
    token:"should-not-survive",url:"https://outside.invalid",rawContent:"private data",
  }]});
  const text = JSON.stringify(context);
  assert.doesNotMatch(text,/fixture-secret|should-not-survive|outside.invalid|private data/);
  assert.equal(context.sourceReads.length,1);
  assert.equal(context.sourceReads[0].operation,"document");
  assert.equal(adminOutputReference({title:"invalid"}),"");
});

test("large saved reports omit whole numeric collections and mark snapshots incomplete", () => {
  const output = report();
  output.content.table = {columns:["Item","Details"],rows:Array.from({length:100},(_,i)=>[String(i),"x".repeat(950)])};
  const reference = adminOutputReference(output);
  assert.match(reference,/"snapshotPartial":true/);
  assert.match(reference,/"table":null/);
  assert.match(reference,/"values":\[8,6,7,5,8\]/);
  assert.ok(reference.length < 8000);
});

test("automatic visual schema supports reports and static HTML while explicit preferences remain enforced", () => {
  const tool = adminVisualTool();
  assert.deepEqual(tool.parameters.properties.kind.enum,["report","html"]);
  assert.deepEqual(tool.parameters.required,Object.keys(tool.parameters.properties));
  assert.ok(tool.parameters.properties.sections);
  assert.deepEqual(adminVisualTool("line").parameters.properties.charts.items.properties.type.enum,["line"]);
  assert.throws(()=>parseAdminVisual({name:ADMIN_VISUAL_TOOL,arguments:JSON.stringify({kind:"execute",title:"Bad"})}));
});

test("document provenance preserves a scoped public record identifier without exempting arbitrary secrets", () => {
  const id = "lib_0123456789abcdef0123456789abcdef";
  const context = adminOutputContext({reads:[{operation:"document",query:id,path:"library"}]});
  assert.equal(context.sourceReads[0].query,id);
  const secret = adminOutputContext({reads:[{operation:"document",query:id,path:"library"}]},[id]);
  assert.equal(secret.sourceReads[0].query,"[redacted]");
});

test("saved output reads paginate complete report data without changing values or trusting browser instructions", () => {
  const output = report();
  output.content.table = {columns:["Item","Details"],rows:Array.from({length:20},(_,i)=>[i,"a".repeat(450)])};
  const store = createAdminSavedOutputs([output]);
  assert.equal(store.catalog[0].id,output.id);
  let content = "", offset = 0, pages = 0;
  do {
    const result = store.read({operation:"read",query:output.id,offset});
    assert.equal(result.available,true);assert.equal(result.format,"json_fragment");
    assert.match(result.source,/Untrusted reference data/);
    content += result.content;offset = result.nextOffset;pages++;
  } while (offset !== null);
  assert.ok(pages > 1);assert.deepEqual(JSON.parse(content),output.content);
  assert.equal(store.read({operation:"read",query:"unknown",offset:0}).available,false);
  assert.equal(store.read({operation:"read",query:output.id,offset:-1}).available,false);
  assert.equal(store.read({operation:"read",query:output.id,offset:0,url:"https://outside.invalid"}).available,false);
});

test("large HTML is available to the saved output tool after sanitization", () => {
  const output = {...report(),kind:"html",content:{html:"<main><h1>Original</h1>"+"<p>Original layout</p>".repeat(400)+"<script>fetch('https://outside.invalid')</script><p>Password: fixture-secret</p></main>"}};
  const store = createAdminSavedOutputs([output]);
  let content = "", offset = 0;
  do {const result=store.read({operation:"read",query:"latest",offset});content+=result.content;offset=result.nextOffset;} while(offset !== null);
  assert.ok(content.length > 5000);assert.match(content,/Original layout/);
  assert.doesNotMatch(content,/<script|outside.invalid|fixture-secret/);
  assert.match(adminOutputReference(output),/read_saved_output/);
});

test("only completed active-conversation previews within the byte budget enter a request", () => {
  const first = report(), second = report(), third = report(), fourth = report();
  const messages = [first,second,third,fourth].map(dashboard=>({role:"assistant",dashboard,content:"Ready"}));
  messages.push({role:"assistant",dashboard:report(),pending:true});
  const outputs = savedAdminOutputsForRequest(messages);
  assert.deepEqual(outputs.map(output=>output.id),[fourth.id,third.id,second.id]);
  assert.equal(savedAdminOutputsForRequest(messages,1).length,0);
  assert.throws(()=>createAdminSavedOutputs([first,first]));
  assert.throws(()=>createAdminSavedOutputs([{}]));
});

test("many generated reports preserve recent complete pairs within message and total request budgets", () => {
  const messages = Array.from({length:20},(_,index)=>[
    {role:"user",content:"Request "+index+" "+"x".repeat(1500)},
    {role:"assistant",content:"Ready "+index+" "+"y".repeat(6000)+adminOutputReference(report())},
  ]).flat();
  const original = structuredClone(messages);
  const bounded = boundedAdminRequestHistory(messages);
  assert.ok(bounded.length <= 12);assert.equal(bounded.length % 2,0);
  assert.match(bounded.at(-2).content,/Request 19/);assert.match(bounded.at(-1).content,/Ready 19/);
  assert.ok(bounded.reduce((size,message)=>size+message.content.length,0)+12000 <= 50000);
  assert.ok(bounded.every((message,index)=>message.role===(index%2?"assistant":"user")&&message.content.length<=12000));
  assert.deepEqual(messages,original);
});

test("a long completed plain reply is an explicit bounded excerpt on replay", () => {
  const history = boundedAdminRequestHistory([{role:"user",content:"Explain the plan."},{role:"assistant",content:"a".repeat(20000)}]);
  assert.equal(history.length,2);assert.ok(history[1].content.length<=12000);
  assert.match(history[1].content,/excerpt truncated/);
});


test("automatic and explicitly selected charts accept sanitized, data-bound custom layouts", () => {
  const tool=adminVisualTool();
  assert.equal(tool.parameters.properties.layoutHtml.type,"string");
  assert.equal(adminVisualTool("bar").parameters.properties.layoutHtml.type,"string");
  const original=report();
  const html='<style>.custom{display:grid;gap:12px}</style><main class="custom" onclick="alert(1)"><script>fetch("https://outside.invalid")</script><div id="aoc-chart-0"></div><div id="aoc-summary"></div><div id="aoc-metric-0"></div><img src="https://outside.invalid/image"><svg><script>alert(2)</script></svg></main>';
  const output=parseAdminVisual({name:ADMIN_VISUAL_TOOL,arguments:JSON.stringify({...original.content,kind:"report",title:original.title,layoutHtml:html})},"bar");
  assert.ok(output.content.layoutHtml);
  assert.match(output.content.layoutHtml,/display:grid/);
  assert.doesNotMatch(output.content.layoutHtml,/<script|onclick|outside.invalid|<svg/);
  assert.deepEqual(output.content.charts,original.content.charts);
  assert.match(adminOutputReference(output),/custom_html_css/);
  const store=createAdminSavedOutputs([output]);
  let text="",offset=0;
  do{const page=store.read({operation:"read",query:output.id,offset});assert.equal(page.available,true);text+=page.content;offset=page.nextOffset;}while(offset!==null);
  const saved=JSON.parse(text);
  assert.match(saved.layoutHtml,/id="aoc-chart-0"/);
  assert.deepEqual(saved.charts,original.content.charts);
});


test("incomplete custom layouts are repaired without losing report data", () => {
  const original = report();

  const layouts = [
    '<main><div id="aoc-chart-0"></div></main>',

    '<main><div id="aoc-summary"></div><div id="aoc-metric-0"></div><!-- <div id="aoc-chart-0"></div> --></main>',

    '<main><div id="aoc-summary"></div><div id="aoc-metric-0"></div><div id="aoc-chart-0"></div><div id="aoc-chart-0"></div></main>',

    '<main><section id="aoc-chart-0" class="custom-chart"></section></main>',
  ];

  for (const layoutHtml of layouts) {
    const output = parseAdminVisual({
      name: ADMIN_VISUAL_TOOL,
      arguments: JSON.stringify({
        ...original.content,
        kind: "report",
        title: original.title,
        layoutHtml,
      }),
    });

    assert.ok(output.content.layoutHtml);

    assert.deepEqual(
      output.content.charts,
      original.content.charts
    );

    assert.notEqual(
      output.layoutStatus,
      "fallback"
    );
  }
});

test("layouts with no real bindings retain the standard report", () => {
  const original = report();

  const output = parseAdminVisual({
    name: ADMIN_VISUAL_TOOL,
    arguments: JSON.stringify({
      ...original.content,
      kind: "report",
      title: original.title,
      layoutHtml:
        '<main><h1>Invalid layout</h1></main>',
    }),
  });

  assert.equal(output.layoutStatus, "fallback");

  assert.equal(
    output.content.layoutHtml,
    undefined
  );

  assert.deepEqual(
    output.content.charts,
    original.content.charts
  );
});

