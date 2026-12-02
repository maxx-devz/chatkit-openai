import {redactSensitiveText} from "./sensitive-text.js";
export const HOLIDAY_TIME_ZONE="Asia/Shanghai";
export function calendarDate(now=new Date(),timeZone=HOLIDAY_TIME_ZONE){
 const parts=new Intl.DateTimeFormat("en-CA",{timeZone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now);
 const value=type=>parts.find(part=>part.type===type).value;
 return value("year")+"-"+value("month")+"-"+value("day");
}
export function validCalendarDate(value){
 if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
 const date=new Date(value+"T00:00:00Z");return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
}
export function addCalendarDays(value,days){
 const date=new Date(value+"T00:00:00Z");date.setUTCDate(date.getUTCDate()+days);return date.toISOString().slice(0,10);
}
export function holidayWindow(now=new Date(),timeZone=HOLIDAY_TIME_ZONE){
 const start=calendarDate(now,timeZone);return {start,stop:addCalendarDays(start,30)};
}
export function holidayDistance(date,today){return Math.round((Date.parse(date+"T00:00:00Z")-Date.parse(today+"T00:00:00Z"))/86400000);}
export function holidayWhen(date,today){
 const days=holidayDistance(date,today);return days===0?"Today":days===1?"Tomorrow":days<0?"Past":"In "+days+" days";
}
export function formatHolidayDate(date){
 return new Intl.DateTimeFormat("en-US",{timeZone:"UTC",weekday:"short",month:"short",day:"numeric",year:"numeric"}).format(new Date(date+"T12:00:00Z"));
}
export function holidayConfiguration(environment={}){
 const organizationId=String(environment.HUBSTAFF_HOLIDAYS_ORGANIZATION_ID||"117500").trim();
 const timeZone=String(environment.HUBSTAFF_HOLIDAYS_TIME_ZONE||HOLIDAY_TIME_ZONE).trim();
 if(!/^[1-9]\d{0,14}$/.test(organizationId)||!Number.isSafeInteger(Number(organizationId)))throw Error("invalid_holiday_configuration");
 calendarDate(new Date(),timeZone);
 return {organizationId,timeZone};
}
export function holidayCalendarUrl(organizationId,range,timeZone=HOLIDAY_TIME_ZONE){
 const url=new URL("https://app.hubstaff.com/organizations/"+organizationId+"/schedules");
 for(const [key,value] of Object.entries({start_date:range.start,stop_date:range.stop,"events_filter[]":"holidays",time_zone:timeZone,active_view:"month"}))url.searchParams.set(key,value);
 return url.href;
}
export function normalizeCompanyHolidays(items,{organizationId,range,secrets=[]}){
 const seen=new Set(),result=[];
 for(const item of items){
  if(!item||String(item.organization_id)!==String(organizationId)||!validCalendarDate(item.date)||typeof item.name!=="string"||!item.name.trim()
   ||!/^[1-9]\d*$/.test(String(item.id)))throw Error("invalid_holiday_response");
  if(item.date<range.start||item.date>range.stop)continue;
  const id=String(item.id),key=id+":"+item.date;if(seen.has(key))continue;seen.add(key);
  const name=redactSensitiveText(item.name.replace(/<[^>]*>/g," ").replace(/[\u0000-\u001f\u007f]/g," ").replace(/\s+/g," ").trim().slice(0,180),secrets);
  if(!name)throw Error("invalid_holiday_response");
  result.push({id,name,date:item.date});
 }
 return result.sort((a,b)=>a.date.localeCompare(b.date)||a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
}
