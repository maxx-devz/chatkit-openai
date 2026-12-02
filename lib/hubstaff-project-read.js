import "server-only";
import {createHash} from "node:crypto";
import {createHubstaffProjectReadSource} from "./hubstaff.js";
import {normalizeReportTimeZone} from "./hubstaff-data.js";
import {addReportDays,reportDate,reportChunks,chronologicalHours,safeTimeBlocks,budgetHistoryPeriods} from "./hubstaff-report-data.js";
const reports=new Map();
const TTL=60000,MAX_CACHE=20;
export async function readHubstaffProjectData(client,command,{signal,now=new Date(),sourceFactory=createHubstaffProjectReadSource,cache=reports}={}) {
  const timeZone=normalizeReportTimeZone(process.env.HUBSTAFF_REPORT_TIME_ZONE||"UTC");
  if(command.operation==="overview") {
    const source=await sourceFactory(client.hubstaff_project_url,{trackingProjectId:client.hubstaff_tracking_project_id,
      monthlyHoursLimit:client.hubstaff_monthly_hours_limit,signal,timeZone});
    const result=await source.overview();
    return {available:true,readOnly:true,project:result.project,hours:result.hours,costBudget:result.costBudget,source:result.source};
  }
  const includePeople =
  command.operation === "daily_time" &&
  command.includePeople === true;
  const credentialBinding=createHash("sha256").update([process.env.HUBSTAFF_PAT_REFRESH_TOKEN,process.env.HUBSTAFF_ACCESS_TOKEN,process.env.HUBSTAFF_TOKEN_ENCRYPTION_KEY].join("\n")).digest("hex");
  const key = JSON.stringify([
  client.hubstaff_project_url,
  client.hubstaff_tracking_project_id,
  command.operation,
  command.start,
  command.stop,
  command.taskId,
  timeZone,
  credentialBinding,
  includePeople,
]);
  const cached=cache.get(key);
    const load=async()=>{
    const source = await sourceFactory(
      client.hubstaff_project_url,
      {
        trackingProjectId:
          client.hubstaff_tracking_project_id,

        signal,
        timeZone,
        includePeople,
      }
    );
    if(command.operation==="task")return {available:true,readOnly:true,task:await source.task(command.taskId),source:{fetchedAt:now.toISOString()}};
    const today=reportDate(now,timeZone);
    const earliest=new Date(today+"T00:00:00Z");
    if(command.operation==="time_blocks")earliest.setUTCMonth(earliest.getUTCMonth()-6);
    else earliest.setUTCFullYear(earliest.getUTCFullYear()-3);
    const earliestDate=earliest.toISOString().slice(0,10);
    if(command.operation!=="budget_history"&&(command.start<earliestDate||command.stop>today))return {
      available:false,code:"time_range_unavailable",requestedRange:{start:command.start,stop:command.stop},
      availableRange:{start:earliestDate,stop:today},message:command.operation==="time_blocks"
        ?"Hubstaff exposes time blocks for the latest six months. Use daily_time for older totals within three years."
        :"Hubstaff exposes daily activity for the latest three years; future days are not recorded."};
    const rows=[],people={};let projectId=null,partial=false;
    const trackingTask=command.taskId?await source.trackingTask(command.taskId):"";
    const chunks=command.operation==="budget_history"?[{start:command.start,stop:command.stop}]
      :reportChunks(command.start,command.stop,command.operation==="time_blocks"?3:31);
    const kind={daily_time:"daily_activities",time_blocks:"activities",budget_history:"budget_histories"}[command.operation];
    // Sequential bounded pages prevent a single prompt from flooding Hubstaff.
    for(const chunk of chunks) {
      const range=command.operation==="time_blocks"?{startAt:addReportDays(chunk.start,-1)+"T00:00:00Z",stopAt:addReportDays(chunk.stop,2)+"T00:00:00Z"}:chunk;
      let cursor="";
      try {
        for(let page=0;page<(command.operation==="budget_history"?5:3);page++) {
          signal?.throwIfAborted();
          const result=await source.page(kind,range,cursor,trackingTask);
          if(projectId!=null&&projectId!==result.projectId)throw Error("Project mapping changed");
          projectId=result.projectId;Object.assign(people,result.people||{});
          rows.push(...result.items.filter(row=>!trackingTask||String(row.task_id)===trackingTask));
          cursor=result.next||"";if(!cursor)break;
        }
        if(cursor)partial=true;
      } catch {partial=true;}
    }
    if(projectId===null)return {available:false,code:"hubstaff_report_unavailable",message:"The assigned project's requested report could not be read. No zero total was assumed."};
    const base={available:true,readOnly:true,requestedRange:{start:command.start,stop:command.stop},timeZone:command.operation==="time_blocks"?timeZone:null,displayTimeZone:timeZone,partial,
      dateBasis:"Hubstaff organization calendar dates",calendarTimeZone:null,
      source:{fetchedAt:now.toISOString(),partial,projectUrl:source.project.url}};
    if(command.operation==="daily_time")return {...base,...chronologicalHours(rows, {
  projectId,
  start: command.start,
  stop: command.stop,
  partial,
  people,
  includePeople,
}),
      notice:partial?"Partial tracked-time totals. Null days mean not confirmed; do not describe this as a complete report."
        :"Daily dates are Hubstaff organization calendar dates; the API does not return that calendar timezone here. They are not regrouped into the portal display timezone. Recorded tracked time is not elapsed task duration. Empty dates are zero only because the report completed. No daily dollar cost is supplied."};
    if(command.operation==="budget_history")return {...base,periods:budgetHistoryPeriods(rows,{projectId,start:command.start,stop:command.stop}),
      dailyCostAvailable:false,notice:"Amounts cover each complete budget period, including when the requested range covers only part of it. Cost amounts are in the project's currency; this endpoint does not identify the currency or daily dollar spend. Do not allocate monthly spending across days or infer historical rates."};
    return {...base,blocks:safeTimeBlocks(rows,{projectId,startAt:addReportDays(command.start,-1)+"T00:00:00Z",
      stopAt:addReportDays(command.stop,2)+"T00:00:00Z",start:command.start,stop:command.stop,timeZone,people}),
      exactSessionEndAvailable:false,notice:"Calendar dates follow each Hubstaff record. displayDate and clock timestamps use the configured portal timezone and can fall on a different calendar day. These are recorded ten-minute activity windows, not continuous shifts. firstTrackedAt is a recorded start within a window; windowEnd is the window boundary, not a verified stop. trackedSeconds is actual recorded work inside it. Gaps, multiple people and idle periods must not be turned into uninterrupted work. Exact session stop times are not supplied."};
  };
  let result;
  if(command.operation!=="task"&&cached&&cached.expires>Date.now())result=await cached.promise;
  else {
    const promise=load();
    if(command.operation!=="task") {
      cache.set(key,{promise,expires:Date.now()+TTL});while(cache.size>MAX_CACHE)cache.delete(cache.keys().next().value);
    }
    try{result=await promise;}catch(error){cache.delete(key);throw error;}
    if(!result.available)cache.delete(key);
  }
  // Long ranges remain pageable; never truncate silently or send the whole project.
  const field=command.operation==="daily_time"?"daily":command.operation==="time_blocks"?"blocks":command.operation==="budget_history"?"periods":null;
  if(!field||!result.available)return result;
  const maximum=command.operation==="time_blocks"?120:62,items=result[field]||[],offset=command.offset||0;
  return {...result,[field]:items.slice(offset,offset+maximum),offset,returned:Math.min(maximum,Math.max(0,items.length-offset)),
    totalRecords:items.length,hasMore:offset+maximum<items.length,nextOffset:offset+maximum<items.length?offset+maximum:null};
}
