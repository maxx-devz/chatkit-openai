import {randomUUID} from "node:crypto";
import {validOutput} from "./assistant-output-format.js";
import {sanitizeOutputHtml} from "./assistant-output-html.js";
import {redactSensitiveText} from "./sensitive-text.js";
const finite=value=>typeof value==="number"&&Number.isFinite(value)&&value>=0;
const escape=value=>String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
export function buildAdminHourWidget(evidence,type,secrets=[]) {
  if(!evidence||evidence.kind!=="hubstaff_hours")return null;
  const period=evidence.range.start?evidence.range.start+" to "+evidence.range.stop:"Requested period";
  const rows=evidence.rows||[],complete=rows.filter(row=>row.status==="complete"),known=rows.filter(row=>finite(row.knownHours));
  const total=known.reduce((sum,row)=>sum+row.knownHours,0),allKnown=evidence.complete===true,any=known.length>0;
  const remaining=evidence.metric==="remaining",estimated=remaining&&rows.some(row=>!finite(row.remainingHours)&&finite(row.estimatedRemainingHours));
  const points=rows.map(row=>remaining?(finite(row.remainingHours)?row.remainingHours:row.estimatedRemainingHours):row.trackedHours);
  const measured=points.some(finite),allPointsKnown=points.length>0&&points.every(finite)&&!evidence.moreClients;
  const metricName=remaining?(estimated?"Estimated remaining hours":"Remaining hours"):"Tracked hours";
  const notes=["Dates follow Hubstaff organization calendar records. Tracked hours measure recorded work, not elapsed shifts."];
  if(!allKnown)notes.push("Coverage is incomplete. Missing or partial client totals are unavailable, never assumed to be zero. The known-hours metric is a subtotal.");
  if(rows.some(row=>finite(row.estimatedRemainingHours)))notes.push("Estimated remaining time is converted from the monetary budget using the available rate; it is not a separate hour allowance.");
  if(evidence.moreClients)notes.push("Only the first 50 clients are listed. Choose a client to inspect the remaining records.");
  if(remaining&&!allPointsKnown)notes.push("Some remaining-hour balances are unavailable. Historical tracked time does not establish a historical remaining budget.");
  const summary=evidence.message||(remaining&&!measured?"Remaining hours could not be verified for this period. Current budget balances can be shown for the current month; historical tracked hours are listed separately.":!any?"The project-hour data could not be verified. Check the Hubstaff connection or choose another date range.":
    (allKnown?"Verified tracked time":"Known tracked-time subtotal")+" for "+period+". Remaining time is shown separately when its budget can be verified.");
  const table={columns:["Client","Tracked hours","Remaining hours","Estimated remaining hours","Coverage"],
    rows:rows.map(row=>[row.client,row.trackedHours,row.remainingHours,row.estimatedRemainingHours,row.status])};
  let charts=[];
  const byClient={title:metricName+" by client",labels:rows.map(row=>row.client),series:[{name:metricName,values:points.map(value=>finite(value)?value:null),color:"#1765ca"}],unit:"hours",source:remaining?"Hubstaff current budget snapshot; rate-based estimates are identified in the table":"Verified Hubstaff project daily activity",period};
  const lineSeries=new Map();
  for(const row of rows)for(const day of row.daily||[]){
    const key=evidence.range.days>50?day.date.slice(0,7):day.date,previous=lineSeries.get(key)||{sum:0,known:0};
    if(finite(day.hours)){previous.sum+=day.hours;previous.known++;}lineSeries.set(key,previous);
  }
  const labels=[...lineSeries.keys()].sort().slice(0,50);
  const trend={type:"line",title:evidence.range.days>50?"Monthly tracked-hour trend":"Daily tracked-hour trend",labels,
    series:[{name:allKnown?"Tracked hours":"Known tracked hours (subtotal)",values:labels.map(label=>lineSeries.get(label).known?Math.round(lineSeries.get(label).sum*100)/100:null),color:"#1765ca"}],
    unit:"hours",source:allKnown?"Verified Hubstaff project daily activity":"Partial Hubstaff daily activity; known values only",period};
  if(rows.length&&type!=="table"&&type!=="html"){
    if(type==="line")charts=[!remaining&&labels.length?trend:{...byClient,type:"line",title:remaining?metricName+" by client (current snapshot)":"Tracked hours by client (no daily trend available)"}];
    else if(type==="pie")charts=[{...byClient,type:"donut",title:metricName+" distribution"}];
    else if(type==="bar")charts=[{...byClient,type:"bar"}];
    else charts=[{...byClient,type:"bar"},...(labels.length?[trend]:[])];
  }
  let output={version:1,id:randomUUID(),title:"Project hours · "+period,kind:"report",createdAt:evidence.fetchedAt||new Date().toISOString(),
    needsData:!measured,content:{summary,metrics:[...(remaining?[{label:allPointsKnown?metricName:metricName+" ? known subtotal",value:measured?String(Math.round(points.filter(finite).reduce((sum,value)=>sum+value,0)*100)/100):"Unavailable",detail:estimated?"Converted from the monetary budget using available rates":period}]:[]),{label:allKnown?"Total tracked hours":"Known tracked hours · subtotal",value:any?String(Math.round(total*100)/100):"Unavailable",detail:period},
      {label:"Clients with complete data",value:String(complete.length)+" / "+String(rows.length),detail:allKnown?"Complete report":"Partial coverage"}],
      charts,sections:[],table:rows.length?table:null,notes}};
  if(type==="html"){
    const headings=table.columns.map(c=>"<th>"+escape(c)+"</th>").join("");
    const body=table.rows.map(row=>"<tr>"+row.map(cell=>"<td>"+escape(cell??"Unavailable")+"</td>").join("")+"</tr>").join("");
    const html="<style>body{font-family:system-ui;color:#183b60;background:#f4f8ff}main{max-width:1100px;margin:auto;padding:28px;border:1px solid #d5e6f5;border-radius:20px;background:white}table{border-collapse:collapse;width:100%;min-width:640px}td,th{text-align:left;white-space:nowrap;padding:12px;border-bottom:1px solid #e4edf7}th{color:#1765ca}h1{font-size:28px}.scroll{overflow-x:auto}@media(max-width:520px){body{padding:12px}main{padding:18px}h1{font-size:24px}}</style><main><p>PROJECT INSIGHTS</p><h1>Project hours</h1><p>"+escape(summary)+"</p><div class='scroll'><table><thead><tr>"+headings+"</tr></thead><tbody>"+body+"</tbody></table></div><p>"+escape(notes.join(" "))+"</p></main>";
    output={...output,kind:"html",content:{html:sanitizeOutputHtml(html,output.title)}};
  }
  // Reuse deterministic redaction before the result reaches the browser.
  const clean=value=>typeof value==="string"?redactSensitiveText(value,secrets):Array.isArray(value)?value.map(clean):value&&typeof value==="object"?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,clean(v)])):value;
  output={...output,title:clean(output.title),content:clean(output.content)};
  if(!validOutput(output))throw Object.assign(new Error("The verified hours widget could not be prepared."),{code:"invalid_hours_widget"});
  return output;
}
