// Admin assistant only. This module never accepts credentials or performs arbitrary URL fetches.
// The caller must be the authenticated admin route. Client retrieval does not import it.
const id=/^[1-9]\d{0,14}$/;
export function parseAdminTaskLink(value){
  if(typeof value!=="string"||value.length>600)return null;
  try{
    const url=new URL(value);
    if(url.protocol!=="https:"||url.hostname!=="tasks.hubstaff.com"||url.username||url.password||url.port)return null;
    const match=url.pathname.match(/^\/app\/organizations\/([1-9]\d{0,14})\/projects\/([1-9]\d{0,14})\/tasks\/([1-9]\d{0,14})\/?$/);
    if(!match)return null;
    const [,organizationId,projectId,taskId]=match;
    const projectUrl="https://tasks.hubstaff.com/app/organizations/"+organizationId+"/projects/"+projectId;
    return {url:projectUrl+"/tasks/"+taskId,projectUrl,organizationId,projectId,taskId};
  }catch{return null;}
}
function links(text){
  const found=new Map();
  for(const match of String(text||"").matchAll(/https:\/\/[^\s<>"'`]+/gi)){
    const parsed=parseAdminTaskLink(match[0].replace(/[)\],.!;]+$/g,""));
    if(parsed)found.set(parsed.url,parsed);
    if(found.size>=5)break;
  }
  return [...found.values()];
}

function isTaskReportFollowUp(value) {
  const text = String(value || "").trim();

  // Do not inherit a task when the administrator
  // explicitly requests a different scope.
  if (
    /\ball\s+(?:our\s+|the\s+)?(?:clients|projects|tasks)\b/i.test(text) ||
    /\b(?:another|different|other|new)\s+(?:client|project|task)\b/i.test(text)
  ) {
    return false;
  }

  const reportRevision =
    /\b(?:revise|update|modify|change|adjust|recreate|regenerate|extend|include)\b.*\b(?:report|chart|dashboard|graph|dates?|data|period)\b/i.test(text);

  const existingReference =
    /\b(?:same|that|this|previous|above|linked)\s+(?:hubstaff\s+)?(?:task|report|chart|dashboard|graph|link)\b/i.test(text);

  const dateReference =
    /\b(?:january|february|march|april|may|june|july|august|september|october|november|december|today|yesterday|last month|this month|last week|this week)\b/i.test(text) ||
    /\b20\d{2}-\d{2}-\d{2}\b/.test(text);

  const reportingIntent =
    /\b(?:get|gather|retrieve|show|use|include|from|between|for|date range|hours|data|report)\b/i.test(text);

  const dateOnly =
    /^(?:last month|this month|last week|this week|today|yesterday)[.!?]?$/i.test(text);

  return (
    reportRevision ||
    existingReference ||
    dateOnly ||
    (dateReference && reportingIntent)
  );
}

export function adminTaskLinks(messages = []) {
  const latest = messages.at(-1);

  if (latest?.role !== "user") {
    return [];
  }

  const current = links(latest.content);

  // Explicit links always take priority.
  if (current.length) {
    return current;
  }

  if (!isTaskReportFollowUp(latest.content)) {
    return [];
  }

  const previousMessages = messages
    .slice(0, -1)
    .filter(message => message.role === "user")
    .slice(-3)
    .reverse();

  for (const message of previousMessages) {
    const previous = links(message.content);

    if (previous.length) {
      return previous;
    }

    // Stop when an unrelated conversation
    // interrupts the original report context.
    if (!isTaskReportFollowUp(message.content)) {
      break;
    }
  }

  return [];
}

export const isDirectTaskOperation=operation=>["task","daily_time","time_blocks"].includes(operation);
export function chooseAdminTaskLink(allowed,command){
  const requested=command.path?parseAdminTaskLink(command.path):null;
  if(command.path&&!requested)return null;
  if(command.taskId&&!id.test(command.taskId))return null;
  const matches=allowed.filter(link=>(!requested||link.url===requested.url)&&(!command.taskId||link.taskId===command.taskId));
  return matches.length===1?matches[0]:null;
}
const unavailable=(code,message,extra={})=>({available:false,code,message,...extra});
export function adminTaskReadFailure(error){
  const code=error?.publicDetails?.code||error?.code;
  const status=error?.publicDetails?.httpStatus;
  if(status===401||code==="hubstaff_not_configured"||code==="hubstaff_pat_failed")return unavailable("hubstaff_authentication_required","The configured Hubstaff credential is missing, expired or was rejected. Check the server-side PAT and its Hubstaff and Tasks read scopes.");
  if(code==="hubstaff_task_forbidden")return unavailable("hubstaff_task_project_mismatch","Hubstaff did not verify that this task belongs to the linked project. No other project was substituted.");
  if(["hubstaff_time_task_unavailable","hubstaff_tracking_project_not_found","hubstaff_project_ambiguous","hubstaff_project_link_ambiguous","hubstaff_project_link_not_found","hubstaff_project_links_unavailable","hubstaff_project_invalid"].includes(code))
    return unavailable("hubstaff_tracking_mapping_unavailable","The task's unique time-tracking project/task mapping could not be verified. Task details may still be readable; recorded hours are unavailable, not zero.");
  if(status===403||status===404)return unavailable("hubstaff_access_unavailable","The configured Hubstaff credential cannot read the requested record, or it no longer exists. Check membership and read scopes.");
  if(status===429)return unavailable("hubstaff_rate_limited","Hubstaff is rate limiting this read. Retry later or request a smaller date range.");
  if(code==="hubstaff_unreachable")return unavailable("hubstaff_connection_unavailable","Hubstaff could not be reached within the source deadline.");
  return unavailable("hubstaff_task_read_unavailable","The linked task source could not be read. No hours or identities were assumed.");
}
const addDays=(value,days)=>{const date=new Date(value+"T00:00:00Z");date.setUTCDate(date.getUTCDate()+days);return date.toISOString().slice(0,10);};
const validDate=value=>typeof value==="string"&&/^20\d{2}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value+"T00:00:00Z").toISOString().slice(0,10)===value;
const hours=seconds=>Math.round(seconds/36)/100;
const numericId=value=>id.test(String(value??""));
const dayCount=(start,stop)=>(Date.parse(stop)-Date.parse(start))/86400000+1;

// Fetch only the linked tracking task, in bounded pages. The underlying shared
// source verifies task ownership and remote-to-tracking mapping before reading.
export async function collectAdminTaskDaily(row,link,range,{sourceFactory,signal,now=new Date(),timeZone="UTC",today}={}){
  if(!validDate(range.start)||!validDate(range.stop)||range.start>range.stop||dayCount(range.start,range.stop)>366)
    return unavailable("invalid_hubstaff_date_range","Choose a valid inclusive date range of up to one year.");
  if(!validDate(today)||range.stop>today)return unavailable("invalid_hubstaff_date_range","Choose dates ending on or before the reporting date.");
  const earliest=new Date(today+"T00:00:00Z");earliest.setUTCFullYear(earliest.getUTCFullYear()-3);
  if(range.start<earliest.toISOString().slice(0,10))return unavailable("time_range_unavailable","Hubstaff daily activity is available for the latest three years.");
  signal?.throwIfAborted();
  const source=await sourceFactory(row.hubstaff_project_url,{
    trackingProjectId:row.hubstaff_tracking_project_id,includePeople:true,timeZone,signal,
  });
  const trackingTask=String(await source.trackingTask(link.taskId));
  if(!numericId(trackingTask))return unavailable("hubstaff_tracking_mapping_unavailable","No verified time-tracking task ID was returned.");
  signal?.throwIfAborted();
  const records=new Map(),names=new Map(),completedDays=new Set();
  let projectId=null,partial=false,failed=null,successfulPages=0;
  for(let start=range.start;start<=range.stop;start=addDays(start,31)){
    const stop=[addDays(start,30),range.stop].sort()[0];
    const seenCursors=new Set();
    let cursor="",complete=false,chunkInvalid=false;
    try{
      for(let page=0;page<3;page++){
        signal?.throwIfAborted();
        const result=await source.page("daily_activities",{start,stop},cursor,trackingTask);
        signal?.throwIfAborted();
        if(!numericId(result?.projectId)||!Array.isArray(result.items)||result.items.length>100)
          throw Error("Invalid provider page.");
        if(projectId!==null&&projectId!==String(result.projectId))
          return unavailable("hubstaff_tracking_mapping_unavailable","The tracking project changed during the read. No mixed project totals were returned.");
        projectId=String(result.projectId);successfulPages++;
        for(const [userId,name] of Object.entries(result.people||{})){
          if(numericId(userId)&&typeof name==="string"&&name.trim())names.set(userId,name.trim().slice(0,100));
        }
        for(const item of result.items){
          if(String(item?.project_id)!==projectId){chunkInvalid=true;continue;}
          if(!numericId(item?.task_id)){chunkInvalid=true;continue;}
          if(String(item.task_id)!==trackingTask)continue;
          const date=item.date,tracked=Number(item.tracked);
          if(!validDate(date)||date<start||date>stop||item.tracked==null||typeof item.tracked==="boolean"||String(item.tracked).trim()===""||!Number.isFinite(tracked)||tracked<0||tracked>86400){chunkInvalid=true;continue;}
          const userId=numericId(item.user_id)?String(item.user_id):"unknown";
          const key=item.id!=null?"id:"+String(item.id):[userId,trackingTask,date].join(":");
          const previous=records.get(key);
          if(previous){if(previous.date!==date||previous.userId!==userId||previous.tracked!==tracked)chunkInvalid=true;continue;}
          records.set(key,{date,userId,tracked});
        }
        const next=String(result.next||"");
        if(!next||next==="0"){complete=true;break;}
        if(!numericId(next)||seenCursors.has(next)){chunkInvalid=true;break;}
        seenCursors.add(next);cursor=next;
      }
    }catch(error){
      if(signal?.aborted)throw error;
      failed=adminTaskReadFailure(error);
    }
    if(complete&&!chunkInvalid)for(let date=start;date<=stop;date=addDays(date,1))completedDays.add(date);
    else partial=true;
    if(failed)break;
  }
  if(!successfulPages)return failed||unavailable("hubstaff_report_unavailable","No task activity pages could be read.");
  const totals=new Map(),days=new Map(),personDays=new Map();
  for(const {date,userId,tracked} of records.values()){
    days.set(date,(days.get(date)||0)+tracked);
    if(!tracked)continue;
    totals.set(userId,(totals.get(userId)||0)+tracked);
    const key=userId+":"+date;
    personDays.set(key,{userId,date,tracked:(personDays.get(key)?.tracked||0)+tracked});
  }
  const personIds=[...totals.keys()].sort((a,b)=>totals.get(b)-totals.get(a)||a.localeCompare(b));
  const counts=new Map();
  for(const userId of personIds){const name=names.get(userId);if(name)counts.set(name,(counts.get(name)||0)+1);}
  const people=new Map(personIds.map((userId,index)=>{
    const name=names.get(userId),ref="Contributor "+(index+1);
    return [userId,{person:name?name+(counts.get(name)>1?" ("+ref+")":""):userId==="unknown"?"Unknown tracker":"Unresolved member "+(index+1),personRef:ref,nameVerified:Boolean(name)}];
  }));
  const byPerson=personIds.map(userId=>({...people.get(userId),hours:hours(totals.get(userId)),trackedSeconds:totals.get(userId)}));
  const byPersonDaily=[...personDays.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.userId.localeCompare(b.userId))
    .map(item=>({...people.get(item.userId),date:item.date,hours:hours(item.tracked),trackedSeconds:item.tracked}));
  const daily=[];
  for(let date=range.start;date<=range.stop;date=addDays(date,1))daily.push({date,hours:days.has(date)?hours(days.get(date)):completedDays.has(date)?0:null});
  const seconds=[...days.values()].reduce((a,b)=>a+b,0);
  return {available:true,readOnly:true,partial,kind:"hubstaff_task_time",taskId:link.taskId,taskUrl:link.url,requestedRange:{start:range.start,stop:range.stop},
    totalHours:!partial||records.size?hours(seconds):null,totalTrackedSeconds:!partial||records.size?seconds:null,daily,byPerson,byPersonDaily,
    peopleStatus:partial||byPerson.some(person=>!person.nameVerified)?"partial":"complete",
    source:{fetchedAt:now.toISOString(),projectUrl:link.projectUrl,partial,completedDays:completedDays.size,requestedDays:dayCount(range.start,range.stop)},
    ...(failed?{sourceIssue:failed.message}:{}),
    notice:partial?"Known task-specific totals only. Null dates and absent contributors must not be treated as zero; coverage is incomplete.":"Task-specific recorded hours from Hubstaff organization calendar dates. People are actual time trackers, not necessarily assignees. Missing activity is zero only for fully read dates."};
}

export async function boundedAdminTaskRead(work,signal){
  signal?.throwIfAborted();
  if(!signal)return work();
  let listener;
  const stopped=new Promise((_,reject)=>{listener=()=>reject(signal.reason||new Error("Source deadline reached"));signal.addEventListener("abort",listener,{once:true});if(signal.aborted)listener();});
  try{return await Promise.race([Promise.resolve().then(()=>{signal.throwIfAborted();return work();}),stopped]);}
  finally{signal.removeEventListener("abort",listener);}
}

export function pageAdminTaskDaily(report,offset=0){
  if(!report.available)return report;
  const {byPerson,byPersonDaily,...rest}=report;
  const size=80;
  return {...rest,byPerson:byPerson.slice(0,50),peopleTruncated:byPerson.length>50,totalContributors:byPerson.length,
    byPersonDaily:byPersonDaily.slice(offset,offset+size),offset,totalPersonDateRows:byPersonDaily.length,
    hasMore:offset+size<byPersonDaily.length,nextOffset:offset+size<byPersonDaily.length?offset+size:null,
    paginationNotice:"Totals and daily series cover the entire requested period; do not add them again across pages. Person/date rows are paginated."};
}
