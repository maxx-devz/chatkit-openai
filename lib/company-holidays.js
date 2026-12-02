import "server-only";
import {createHash} from "node:crypto";
import {readHubstaffOrganizationHolidays} from "./hubstaff.js";
import {environmentSecrets} from "./sensitive-text.js";
import {holidayConfiguration,holidayWindow,holidayCalendarUrl,normalizeCompanyHolidays} from "./company-holidays-policy.js";
const snapshots=new Map(),TTL=5*60_000,FAILURE_TTL=60_000;
function sourceCode(error){
 const status=error?.publicDetails?.httpStatus;
 return status===401?"holiday_credentials_unavailable":status===403?"holiday_access_unavailable":status===429?"holiday_rate_limited":
 error?.message==="invalid_holiday_configuration"?"holiday_configuration_invalid":"holiday_source_unavailable";
}
export async function loadCompanyHolidays({now=new Date(),environment=process.env,read=readHubstaffOrganizationHolidays,cache=snapshots}={}){
 let config,range;
 try{config=holidayConfiguration(environment);range=holidayWindow(now,config.timeZone);}
 catch{return {available:false,code:"holiday_configuration_invalid",holidays:[],fetchedAt:null};}
 const binding=createHash("sha256").update([environment.HUBSTAFF_ACCESS_TOKEN,environment.HUBSTAFF_PAT_REFRESH_TOKEN,environment.HUBSTAFF_TOKEN_ENCRYPTION_KEY].join("\n")).digest("hex");
 const key=JSON.stringify([config.organizationId,config.timeZone,range.start,range.stop,binding]),cached=cache.get(key);
 if(cached&&cached.expires>Date.now())return cached.promise;
 const entry={expires:Date.now()+TTL,promise:null};
 const load=async()=>{
  try{
   const holidays=[],seen=new Set(),signal=AbortSignal.timeout(12000);
   let cursor="",partial=false;
   for(let page=0;page<5;page++){
    const result=await read(config.organizationId,{...range,pageStartId:cursor,signal});
    signal.throwIfAborted();
    if(!Array.isArray(result?.holidays)||result.holidays.length>100)throw Error("invalid_holiday_response");
    holidays.push(...result.holidays);
    const raw=result.pagination?.next_page_start_id;
    if(raw==null||raw===""||String(raw)==="0")break;
    const next=String(raw);
    if(!/^[1-9]\d*$/.test(next)||seen.has(next)||!result.holidays.length)throw Error("invalid_holiday_pagination");
    seen.add(next);cursor=next;if(page===4)partial=true;
   }
   return {available:true,timeZone:config.timeZone,range,holidays:normalizeCompanyHolidays(holidays,{organizationId:config.organizationId,range,secrets:environmentSecrets(environment)}),
    partial,fetchedAt:new Date().toISOString(),refreshAfterSeconds:300,scheduleUrl:holidayCalendarUrl(config.organizationId,range,config.timeZone)};
  }catch(error){
   entry.expires=Date.now()+FAILURE_TTL;
   return {available:false,code:sourceCode(error),timeZone:config.timeZone,range,holidays:[],partial:false,fetchedAt:null,refreshAfterSeconds:60,
    scheduleUrl:holidayCalendarUrl(config.organizationId,range,config.timeZone)};
  }
 };
 entry.promise=load();cache.set(key,entry);while(cache.size>8)cache.delete(cache.keys().next().value);
 return entry.promise;
}
export function companyHolidayResponse(snapshot,audience){
 const {scheduleUrl,code,...publicData}=snapshot;
 return {...publicData,...(!snapshot.available?{code,message:audience==="admin"?"The AOC holiday calendar could not be verified. Check Hubstaff API access and the configured organization.":"Holiday dates are temporarily unavailable. Please try again shortly."}:{}),
  ...(audience==="admin"&&scheduleUrl?{scheduleUrl}:{})};
}
