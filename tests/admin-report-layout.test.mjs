import test from "node:test";
import assert from "node:assert/strict";
import {validOutput,isolatedDocument} from "../lib/assistant-output-format.js";
import {adminReportSlots,adminLayoutBindings,renderAdminReportDocument} from "../lib/admin-report-layout.js";

const content=()=>({
  summary:"Three days of supplied fixture activity.",
  metrics:[{label:"Total logged",value:"13.19 h",detail:"Recorded fixture hours"}],
  charts:[{type:"bar",title:"Daily activity",labels:["December 1","December 2","December 3"],
    series:[{name:"Fixture contributor",values:[4.2,8.99,0],color:"#2463eb"},{name:"Unknown",values:[null,-1,0],color:""}],unit:"hours",source:"Fixture source",period:"Dec 1–3, 2026"}],
  sections:[{heading:"Coverage",body:"All available fixture days."}],
  table:{columns:["Date","Hours"],rows:[["December 1",4.2],["December 2",null],["December 3",0]]},
  notes:["Missing observations are not zero."],
});
const slot=id=>'<div id="'+id+'"></div>';
const template=(report,orientation="vertical",reverse=false)=>{
  const slots=adminReportSlots(report).map(s=>slot(orientation==="horizontal"&&s.alternate?s.alternate:s.id));
  if(reverse)slots.reverse();
  return '<!doctype html><html><head><title>Fixture</title><style>.custom-grid{display:grid;gap:24px}</style></head><body><main class="custom-grid">'+slots.join("")+'</main></body></html>';
};
test("authored layout can reorder all data blocks without changing the report",()=>{
  const report=content(),original=JSON.stringify(report);
  report.layoutHtml=template(report,"horizontal",true);
  const bindings=adminLayoutBindings(report.layoutHtml,report);
  assert.equal(bindings.length,6);
  const html=renderAdminReportDocument(report);
  assert.match(html,/class="custom-grid"/);
  assert.match(html,/class="aoc-horizontal"/);
  assert.match(html,/13\.19 h/);
  assert.match(html,/8\.99/);
  assert.match(html,/Not available/);
  assert.match(html,/Fixture source/);
  assert.ok(html.indexOf('id="aoc-notes"')<html.indexOf('id="aoc-summary"'));
  delete report.layoutHtml;
  assert.equal(JSON.stringify(report),original);
});
test("missing, duplicate, unexpected and incompatible slot variants fall back",()=>{
  const report=content(),html=template(report);
  assert.equal(adminLayoutBindings(html.replace(slot("aoc-notes"),""),report),null);
  assert.equal(adminLayoutBindings(html+slot("aoc-metric-0"),report),null);
  assert.equal(adminLayoutBindings(html+slot("aoc-chart-9"),report),null);
  assert.equal(adminLayoutBindings(html+slot("aoc-horizontal-chart-0"),report),null);
  assert.equal(adminLayoutBindings(html.replace(slot("aoc-summary"),'<div id="aoc-summary">Wrong</div>'),report),null);
  report.charts[0].type="line";
  assert.equal(adminLayoutBindings(html.replace("aoc-chart-0","aoc-horizontal-chart-0"),report),null);
  report.layoutHtml=html+" ".repeat(25000);
  assert.equal(renderAdminReportDocument(report),null);
});
test("binding code escapes report text and preserves null, zero and source coverage",()=>{
  const report=content();
  report.summary='<script>window.fixtureLeak=1</script>';
  report.charts[0].labels[0]='<img src=x onerror=alert(1)>';
  report.table.rows[0][0]="<iframe src='https://outside.invalid'>";
  report.layoutHtml=template(report);
  const html=renderAdminReportDocument(report);
  assert.doesNotMatch(html,/<script>|<img src=x|<iframe src=/);
  assert.match(html,/&lt;script&gt;/);
  assert.match(html,/&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html,/<svg /);
  assert.match(html,/Missing observations are excluded/);
  assert.match(html,/<td>0<\/td>/);
  assert.match(html,/<td>Not available<\/td>/);
  assert.match(isolatedDocument(html),/script-src 'none';.*connect-src 'none'/);
});
test("line and donut charts use trusted numeric geometry, not arbitrary markup",()=>{
  const report=content();
  report.charts[0].type="line";
  report.layoutHtml=template(report);
  const line=renderAdminReportDocument(report);
  assert.match(line,/<path d="M/);assert.match(line,/<circle /);
  report.charts[0].type="donut";
  report.charts[0].series=[{name:"Hours",values:[2,6,null],color:""}];
  report.layoutHtml=template(report);
  const ring=renderAdminReportDocument(report);
  assert.match(ring,/stroke-dasharray="25 75"/);
  assert.match(ring,/stroke-dasharray="75 25"/);
  assert.match(ring,/December 3: Not available/);
  assert.doesNotMatch(ring,/NaN|Infinity/);
  report.charts[0].series[0].values=[0,0,0];
  assert.match(renderAdminReportDocument(report),/No positive values to plot/);
});
test("existing outputs remain valid and no new fields are required",()=>{
  const report=content();
  const output={version:1,id:"12345678-1234-4123-8123-123456789abc",kind:"report",title:"Fixture",createdAt:"2026-12-03T00:00:00Z",content:report};
  assert.equal(validOutput(output),true);
  assert.equal(renderAdminReportDocument(report),null);
  report.layoutHtml=template(report);
  assert.equal(validOutput(output),true);
});
