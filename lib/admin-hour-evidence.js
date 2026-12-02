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
export function getAdminHourIntent(query = "") {
  const requested = {
    tracked: /\b(?:total|used|worked|works?|tracked|spent|consumed|consume)\b/i.test(query),

    remaining: /\b(?:remaining|left|budget|available|have)\b/i.test(query),

    people: /\b(?:who|whose|whos|person|people|members?|contributors?|employees?|staff|assign(?:ed|ee|ees)?)\b/i.test(query),

    assignments: /\b(?:assign(?:ed|ee|ees|ment|ments)?)\b/i.test(query),
  };

  if (requested.people) {
    requested.tracked = true;
  }

  if (!requested.tracked && !requested.remaining) {
    requested.tracked = true;
  }

  return requested;
}
export function hasSuppliedHourData(query = "") {
  const explicitSample =
    /\b(?:sample data|fixture data|dummy data|mock data|synthetic data|fictional data)\b/i.test(query);

  const explicitValues =
    /[:=]\s*-?\d/.test(query);

  const weekdayValues =
    /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\s+\d+(?:\.\d+)?\s*(?:hours?|hrs?)\b/i.test(query);

  return (
    explicitSample ||
    explicitValues ||
    weekdayValues
  );
}

export async function loadAdminHourEvidence(db,{query,clientSlug="",hasAttachments=false,signal,now=new Date(),read=readHubstaffProjectData,maximumMs=12000}={}) {
  if (
  !hourQuery.test(query || "") ||
  hasAttachments ||
  hasSuppliedHourData(query)
) {
  return null;
}
  if(/\b(?:ai|api|tokens?|credits?|openai|openrouter)\b/i.test(query)&&!/\bhubstaff\b/i.test(query))return null;
  const range=adminHourRange(query,now,normalizeReportTimeZone(process.env.HUBSTAFF_REPORT_TIME_ZONE||"UTC"));
  if(range.unavailable)return {kind:"hubstaff_hours",range,rows:[],complete:false,message:range.unavailable};
  const result=await db.query(
    "SELECT id,slug,display_name,hubstaff_project_url,hubstaff_tracking_project_id,hubstaff_monthly_hours_limit FROM portal_clients WHERE ($1='' OR slug=$1) ORDER BY display_name,id LIMIT 51",
    [clientSlug]);
  const clients=result.rows.slice(0,MAX_CLIENTS),deadline=AbortSignal.timeout(maximumMs),readSignal=signal?AbortSignal.any([signal,deadline]):deadline;
  const rows=Array(clients.length);let cursor=0,readCount=0;
  // const wantsBudget=range.currentMonth&&/\b(?:remaining|left|budget|available|have)\b/i.test(query);
  const requested = getAdminHourIntent(query);
  const wantsBudget = requested.remaining;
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
      row.budgetStatus = requested.remaining
        ? "unavailable"
        : "not_requested";

      row.budgetPeriod = null;
      row.budgetLimit = null;
      row.budgetSpent = null;

      row.byPerson = [];

      row.peopleStatus = requested.people
        ? "unavailable"
        : "not_requested";
      rows[index]=row;
      if(!client.hubstaff_project_url){row.status="not_connected";continue;}
      if(++readCount>MAX_READS||readSignal.aborted){row.status="deferred";continue;}
      try {
        const report = await boundedRead(client, {
  operation: "daily_time",
  start: range.start,
  stop: range.stop,
  offset: 0,
  includePeople: requested.people,
});
        if(report.available&&known(report.totalHours)){
          if (
  requested.people &&
  Array.isArray(report.byPerson)
) {
  row.byPerson = report.byPerson;

  row.peopleStatus =
    report.partial ||
    report.peopleStatus !== "complete"
      ? "partial"
      : "complete";
}
          row.knownHours=report.totalHours;row.partial=report.partial===true;row.status=row.partial?"partial":"complete";
          row.trackedHours=row.partial?null:report.totalHours;row.daily=Array.isArray(report.daily)?report.daily:[];
          let offset=report.nextOffset;
          while(report.hasMore&&offset!=null&&row.daily.length<366) {
            const page = await boundedRead(client, {
  operation: "daily_time",
  start: range.start,
  stop: range.stop,
  offset,
  includePeople: requested.people,
});
            if(!page.available||!Array.isArray(page.daily)||!page.daily.length||page.nextOffset===offset){row.partial=true;break;}
            row.daily.push(...page.daily);if(!page.hasMore)break;offset=page.nextOffset;
          }
          if(row.daily.length<range.days){row.partial=true;row.trackedHours=null;row.status="partial";}
        }
        if (wantsBudget && !readSignal.aborted) {
        try {
          if (range.currentMonth) {
            // Retrieve the current budget balance.
            const overview = await boundedRead(client, {
              operation: "overview",
            });

            if (known(overview.hours?.remaining)) {
              row.remainingHours = overview.hours.remaining;
              row.budgetStatus = "complete";

              row.budgetPeriod = {
                start: overview.hours.budgetPeriodStart,
                stop: overview.hours.budgetPeriodEnd,
              };
            } else if (
              known(overview.costBudget?.remainingHours)
            ) {
              row.estimatedRemainingHours =
                overview.costBudget.remainingHours;

              row.budgetStatus = "estimated";
            }
          } else {
            // Retrieve historical budget records.
            const periods = [];
            let offset = 0;
            let completeHistory = false;

            for (let page = 0; page < 9; page++) {
              const history = await boundedRead(client, {
                operation: "budget_history",
                start: range.start,
                stop: range.stop,
                offset,
              });

              if (
                !history.available ||
                history.partial ||
                !Array.isArray(history.periods)
              ) {
                break;
              }

              periods.push(...history.periods);

              if (!history.hasMore) {
                completeHistory = true;
                break;
              }

              if (
                !Number.isInteger(history.nextOffset) ||
                history.nextOffset <= offset
              ) {
                break;
              }

              offset = history.nextOffset;
            }

            // Only accept an unambiguous hour-budget
            // record that matches the requested period.
            const matches = periods.filter(
              period =>
                period.type === "hours" &&
                period.periodStart === range.start &&
                period.periodEnd === range.stop &&
                known(period.limit) &&
                known(period.spent) &&
                known(period.remaining)
            );

            if (
              completeHistory &&
              matches.length === 1
            ) {
              const budget = matches[0];

              row.remainingHours = budget.remaining;
              row.budgetLimit = budget.limit;
              row.budgetSpent = budget.spent;
              row.budgetStatus = "complete";

              row.budgetPeriod = {
                start: budget.periodStart,
                stop: budget.periodEnd,
              };
            }
          }
        } catch {
          // Missing budget information must never
          // be treated as zero remaining hours.
          row.budgetStatus = "unavailable";
        }
      }
      } catch {row.status=readSignal.aborted?"timed_out":"unavailable";}
    }
  }
  await Promise.all([worker(),worker(),worker()]);
  return {kind:"hubstaff_hours",range,rows,requestedMetrics:requested,complete:result.rows.length<=MAX_CLIENTS&&rows.every(row=>row.status==="complete"),
    totalClients:result.rows.length>MAX_CLIENTS?null:clients.length,moreClients:result.rows.length>MAX_CLIENTS,
    fetchedAt:now.toISOString(),scope:clientSlug||"all_clients",
    metric:/\b(?:remaining|left|available|have)\b/i.test(query)&&!/\b(?:used|tracked|spent)\b/i.test(query)?"remaining":"tracked",
    message:!rows.length?"No clients are connected to this admin workspace.":""};
}
