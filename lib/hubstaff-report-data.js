import {normalizeReportTimeZone} from "./hubstaff-data.js";
export function addReportDays(value,days) {
  const date=new Date(value+"T00:00:00Z");date.setUTCDate(date.getUTCDate()+days);return date.toISOString().slice(0,10);
}
export function reportDate(value,timeZone) {
  const parts=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:normalizeReportTimeZone(timeZone),year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date(value)).map(x=>[x.type,x.value]));
  return parts.year+"-"+parts.month+"-"+parts.day;
}
export function reportBoundary(value,timeZone) {
  const target=Date.parse(value+"T00:00:00Z");
  const formatter=new Intl.DateTimeFormat("en-CA",{timeZone:normalizeReportTimeZone(timeZone),hourCycle:"h23",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit"});
  let timestamp=target;
  for(let i=0;i<4;i++) {
    const p=Object.fromEntries(formatter.formatToParts(new Date(timestamp)).map(x=>[x.type,x.value]));
    const delta=Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second)-target;
    if(!delta)return new Date(timestamp).toISOString();timestamp-=delta;
  }
  throw new Error("Reporting timezone boundary could not be resolved.");
}
export function reportChunks(start,stop,days) {
  const chunks=[];for(let cursor=start;cursor<=stop;cursor=addReportDays(cursor,days))chunks.push({start:cursor,stop:[addReportDays(cursor,days-1),stop].sort()[0]});return chunks;
}
export function chronologicalHours(
  rows,
  {
    projectId,
    start,
    stop,
    partial = false,
    people = {},
    includePeople = false,
  }
) {
  const days = new Map();
  const seen = new Set();
  const personTotals = new Map();

  let seconds = 0;

  for (const row of rows) {
    const tracked = Number(row?.tracked);
    const date = row?.date;

    // Preserve project isolation and data validation.
    if (
      Number(row?.project_id) !== Number(projectId) ||
      typeof date !== "string" ||
      date < start ||
      date > stop ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      row.tracked == null ||
      !Number.isFinite(tracked) ||
      tracked < 0 ||
      tracked > 86400
    ) {
      continue;
    }

    // Prevent duplicate activity records.
    const key = String(
      row.id ||
      [row.user_id, row.task_id, date].join(":")
    );

    if (seen.has(key)) continue;

    seen.add(key);

    seconds += tracked;

    days.set(
      date,
      (days.get(date) || 0) + tracked
    );

    // Aggregate tracked hours by person.
    if (includePeople && tracked > 0) {
      const id = Number(row.user_id);

      const userId =
        Number.isSafeInteger(id) && id > 0
          ? String(id)
          : null;

      personTotals.set(
        userId,
        (personTotals.get(userId) || 0) + tracked
      );
    }
  }

  const daily = [];

  for (
    let date = start;
    date <= stop;
    date = addReportDays(date, 1)
  ) {
    daily.push({
      date,

      trackedSeconds: days.has(date)
        ? days.get(date)
        : partial
          ? null
          : 0,

      hours: days.has(date)
        ? Math.round(days.get(date) / 36) / 100
        : partial
          ? null
          : 0,
    });
  }

  const result = {
    totalTrackedSeconds: seconds,
    totalHours: Math.round(seconds / 36) / 100,
    daily,
  };

  if (includePeople) {
    result.byPerson = Array.from(
      personTotals,
      ([userId, trackedSeconds], index) => {
        const verifiedName =
          userId !== null &&
          Object.hasOwn(people, userId) &&
          typeof people[userId] === "string"
            ? people[userId].trim()
            : "";

        return {
          person:
            verifiedName ||
            (userId === null
              ? "Unknown tracker"
              : `Unresolved member ${index + 1}`),

          nameVerified: Boolean(verifiedName),

          trackedSeconds,

          hours:
            Math.round(trackedSeconds / 36) / 100,
        };
      }
    ).sort(
      (a, b) => b.trackedSeconds - a.trackedSeconds
    );

    result.peopleStatus =
      partial ||
      result.byPerson.some(person => !person.nameVerified)
        ? "partial"
        : "complete";
  }

  return result;
}
export function safeTimeBlocks(rows,{projectId,startAt,stopAt,start,stop,timeZone,people={}}) {
  const seen=new Set(),blocks=[];
  for(const row of rows) {
    const slot=Date.parse(row?.time_slot),first=Date.parse(row?.starts_at),tracked=Number(row?.tracked);
    if(Number(row?.project_id)!==Number(projectId)||!Number.isFinite(slot)||slot<Date.parse(startAt)||slot>=Date.parse(stopAt)
      ||row.tracked==null||!Number.isFinite(tracked)||tracked<=0||tracked>600)continue;
    const nativeDate=typeof row.date==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(row.date)?row.date:null;
    if(start&&stop&&(!nativeDate||nativeDate<start||nativeDate>stop))continue;
    const key=String(row.id||[row.user_id,row.task_id,row.time_slot].join(":"));if(seen.has(key))continue;seen.add(key);
    blocks.push({date:nativeDate||reportDate(slot,timeZone),displayDate:reportDate(slot,timeZone),windowStart:new Date(slot).toISOString(),windowEnd:new Date(slot+600000).toISOString(),
      firstTrackedAt:Number.isFinite(first)&&first>=slot&&first<slot+600000?new Date(first).toISOString():null,
      trackedSeconds:tracked,trackingTaskId:row.task_id?String(row.task_id):null,
      person:people[String(row.user_id)]||"Not reported",
      personRef:row.user_id?"Member "+String(row.user_id):"Not reported"});
  }
  return blocks.sort((a,b)=>a.windowStart.localeCompare(b.windowStart)||a.personRef.localeCompare(b.personRef));
}
export function budgetHistoryPeriods(rows,{projectId,start,stop}) {
  return rows.filter(row=>Number(row?.project_id)===Number(projectId)&&typeof row.start_date==="string"&&typeof row.stop_date==="string"
    &&row.start_date<=stop&&row.stop_date>=start).map(row=>{
      const type=String(row.budget?.type||"").toLowerCase(),limit=Number(type==="hours"?row.budget?.hours:row.budget?.cost),spent=Number(row.spent);
      const known=row.spent!=null&&Number.isFinite(spent)&&spent>=0;
      return {type,limit:Number.isFinite(limit)&&limit>0?limit:null,spent:known?spent:null,
        remaining:known&&Number.isFinite(limit)&&limit>0?Math.round(Math.max(0,limit-spent)*100)/100:null,
        recurrence:String(row.budget?.recurrence||""),periodStart:row.start_date,periodEnd:row.stop_date,
        entirePeriodIncluded:start<=row.start_date&&stop>=row.stop_date};
    }).sort((a,b)=>a.periodStart.localeCompare(b.periodStart));
}
