import "server-only";
import {hubstaffTaskDateRange} from "./chatkit-hubstaff.js";
import {monthDateRange,normalizeReportTimeZone} from "./hubstaff-data.js";
import {readHubstaffProjectData} from "./hubstaff-project-read.js";
const MAX_CLIENTS=50,MAX_READS=20;
const hourQuery=/\b(?:hours?|hrs?|tracked|tracking|time|budget|remaining)\b/i;
const known=value=>typeof value==="number"&&Number.isFinite(value)&&value>=0;
export function adminHourRange(query,now=new Date(),timeZone="UTC") {
  const current=monthDateRange(now,timeZone);
  const range=hubstaffTaskDateRange(query,now,timeZone)||{...current,label:"Current month to date",kind:"month"};
  const dates=[...query.matchAll(/\b(20\d{2}-\d{2}-\d{2})\b/g)].map(m=>m[1]);
  if(dates.length===2){range.start=dates[0];range.stop=dates[1];range.label=dates.join(" to ");range.kind="range";}
  if(range.allHistory||!range.start||!range.stop)return {unavailable:"Choose a date range of up to one year. Hubstaff daily reports cover the latest three years."};
  for(const value of [range.start,range.stop]){const parsed=new Date(value+"T00:00:00Z");if(!Number.isFinite(parsed.valueOf())||parsed.toISOString().slice(0,10)!==value)return {unavailable:"Choose valid calendar dates."};}
  if(range.start>current.stop)return {unavailable:"This period is in the future; tracked hours are not available yet."};
  range.stop=[range.stop,current.stop].sort()[0];
  const days=(Date.parse(range.stop)-Date.parse(range.start))/86400000+1;
  if(days<1||days>366)return {unavailable:"Choose a date range of up to one year."};
  return {start:range.start,stop:range.stop,label:range.label,days,currentMonth:range.start===current.start&&range.stop===current.stop};
}
// The caller must resolve current AOC admin authorization before calling this helper.
// All project bindings come from PostgreSQL, never the browser or model.
export async function loadAdminHourEvidence(db,{query,clientSlug="",hasAttachments=false,signal,now=new Date(),read=readHubstaffProjectData,maximumMs=12000}={}) {
  if(!hourQuery.test(query||"")||hasAttachments||/[:=]\s*-?\d/.test(query||""))return null;
  if(/\b(?:ai|api|tokens?|credits?|openai|openrouter)\b/i.test(query)&&!/\bhubstaff\b/i.test(query))return null;
  const range=adminHourRange(query,now,normalizeReportTimeZone(process.env.HUBSTAFF_REPORT_TIME_ZONE||"UTC"));
  if(range.unavailable)return {kind:"hubstaff_hours",range,rows:[],complete:false,message:range.unavailable};
  const result=await db.query(
    "SELECT id,slug,display_name,hubstaff_project_url,hubstaff_tracking_project_id,hubstaff_monthly_hours_limit FROM portal_clients WHERE ($1='' OR slug=$1) ORDER BY display_name,id LIMIT 51",
    [clientSlug]);
  const clients=result.rows.slice(0,MAX_CLIENTS),deadline=AbortSignal.timeout(maximumMs),readSignal=signal?AbortSignal.any([signal,deadline]):deadline;
  const rows=Array(clients.length);let cursor=0,readCount=0;
  const wantsBudget=range.currentMonth&&/\b(?:remaining|left|budget|available|have)\b/i.test(query);
  async function boundedRead(client,command) {
    readSignal.throwIfAborted();
    let aborted;
    const stop=new Promise((_,reject)=>{aborted=()=>reject(new Error("Report deadline"));readSignal.addEventListener("abort",aborted,{once:true});if(readSignal.aborted)aborted();});
    try{return await Promise.race([read(client,command,{signal:readSignal,now}),stop]);}
    finally{readSignal.removeEventListener("abort",aborted);}
  }
  async function worker() {
    while(cursor<clients.length) {
      const index=cursor++,client=clients[index],row={client:client.display_name,slug:client.slug,trackedHours:null,knownHours:null,remainingHours:null,estimatedRemainingHours:null,daily:[],partial:true,status:"unavailable"};
      rows[index]=row;
      if(!client.hubstaff_project_url){row.status="not_connected";continue;}
      if(++readCount>MAX_READS||readSignal.aborted){row.status="deferred";continue;}
      try {
        const report=await boundedRead(client,{operation:"daily_time",start:range.start,stop:range.stop,offset:0});
        if(report.available&&known(report.totalHours)){
          row.knownHours=report.totalHours;row.partial=report.partial===true;row.status=row.partial?"partial":"complete";
          row.trackedHours=row.partial?null:report.totalHours;row.daily=Array.isArray(report.daily)?report.daily:[];
          let offset=report.nextOffset;
          while(report.hasMore&&offset!=null&&row.daily.length<366) {
            const page=await boundedRead(client,{operation:"daily_time",start:range.start,stop:range.stop,offset});
            if(!page.available||!Array.isArray(page.daily)||!page.daily.length||page.nextOffset===offset){row.partial=true;break;}
            row.daily.push(...page.daily);if(!page.hasMore)break;offset=page.nextOffset;
          }
          if(row.daily.length<range.days){row.partial=true;row.trackedHours=null;row.status="partial";}
        }
        if(wantsBudget&&!readSignal.aborted){
          try{const overview=await boundedRead(client,{operation:"overview"});
            if(known(overview.hours?.remaining))row.remainingHours=overview.hours.remaining;
            else if(known(overview.costBudget?.remainingHours))row.estimatedRemainingHours=overview.costBudget.remainingHours;
          }catch{/* Missing budget data is unknown, never zero. */}
        }
      } catch {row.status=readSignal.aborted?"timed_out":"unavailable";}
    }
  }
  await Promise.all([worker(),worker(),worker()]);
  return {kind:"hubstaff_hours",range,rows,complete:result.rows.length<=MAX_CLIENTS&&rows.every(row=>row.status==="complete"),
    totalClients:result.rows.length>MAX_CLIENTS?null:clients.length,moreClients:result.rows.length>MAX_CLIENTS,
    fetchedAt:now.toISOString(),scope:clientSlug||"all_clients",
    metric:/\b(?:remaining|left|available|have)\b/i.test(query)&&!/\b(?:used|tracked|spent)\b/i.test(query)?"remaining":"tracked",
    message:!rows.length?"No clients are connected to this admin workspace.":""};
}
