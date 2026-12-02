import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {calendarDate,holidayWindow,holidayWhen,holidayCalendarUrl,normalizeCompanyHolidays} from "../lib/company-holidays-policy.js";
import {loadCompanyHolidays,companyHolidayResponse} from "../lib/company-holidays.js";
const now=new Date("2026-12-02T04:00:00Z"),environment={HUBSTAFF_ACCESS_TOKEN:"synthetic-service-token"},org="117500";
const holiday=(id,date,name="Fixture holiday")=>({id,organization_id:Number(org),date,name,paid:true,amount_used:28800,user_id:123});
test("rolling window includes today and day 30 and uses Shanghai calendar dates across midnight/year boundaries",()=>{
 assert.deepEqual(holidayWindow(now),{start:"2026-12-02",stop:"2027-01-01"});
 assert.equal(calendarDate(new Date("2026-12-02T15:59:59Z")),"2026-12-02");
 assert.equal(calendarDate(new Date("2026-12-02T16:00:00Z")),"2026-12-03");
 assert.deepEqual(holidayWindow(new Date("2026-12-31T16:00:00Z")),{start:"2027-01-01",stop:"2027-01-31"});
 assert.equal(holidayWhen("2026-12-03","2026-12-02"),"Tomorrow");
 assert.equal(holidayWhen("2026-12-02","2026-12-02"),"Today");
});
test("only verified organization holiday names/dates are shared; private fields and out-of-window events are removed",()=>{
 const range=holidayWindow(now),rows=[holiday(2,"2027-01-01"),holiday(1,"2026-12-02"),holiday(1,"2026-12-02"),holiday(3,"2027-01-02"),holiday(4,"2026-12-01")];
 const result=normalizeCompanyHolidays(rows,{organizationId:org,range});
 assert.deepEqual(result.map(item=>item.date),["2026-12-02","2027-01-01"]);assert.deepEqual(Object.keys(result[0]),["id","name","date"]);
 assert.throws(()=>normalizeCompanyHolidays([{...rows[0],organization_id:999}],{organizationId:org,range}));
 assert.throws(()=>normalizeCompanyHolidays([holiday(5,"2026-02-30")],{organizationId:org,range}));
});
test("source follows pages, deduplicates concurrent reads, caches results and refreshes the rolling date at midnight",async()=>{
 const cache=new Map(),calls=[];
 const read=async(organization,options)=>{calls.push({organization,options});return options.pageStartId?{holidays:[holiday(2,"2026-12-04")]}:{holidays:[holiday(1,"2026-12-03")],pagination:{next_page_start_id:10}};};
 const args={now,environment,read,cache};
 const [a,b]=await Promise.all([loadCompanyHolidays(args),loadCompanyHolidays(args)]);
 assert.equal(a.available,true);assert.equal(b.holidays.length,2);assert.equal(calls.length,2);
 assert.equal(calls[0].organization,org);assert.equal(calls[0].options.stop,"2027-01-01");assert.equal(calls[1].options.pageStartId,"10");
 await loadCompanyHolidays(args);assert.equal(calls.length,2);
 const tomorrow=await loadCompanyHolidays({...args,now:new Date("2026-12-03T04:00:00Z")});assert.equal(tomorrow.range.start,"2026-12-03");assert.equal(calls.length,4);
 const url=new URL(a.scheduleUrl);assert.equal(url.searchParams.get("events_filter[]"),"holidays");assert.equal(url.searchParams.get("stop_date"),"2027-01-01");
});
test("API errors and bad pagination stay unavailable, while an actual empty calendar stays available",async()=>{
 const error=Object.assign(Error("forbidden"),{publicDetails:{httpStatus:403}});
 const failed=await loadCompanyHolidays({now,environment,read:async()=>{throw error;},cache:new Map()});
 assert.equal(failed.available,false);assert.equal(failed.code,"holiday_access_unavailable");
 const empty=await loadCompanyHolidays({now,environment,read:async()=>({holidays:[]}),cache:new Map()});
 assert.equal(empty.available,true);assert.deepEqual(empty.holidays,[]);
 let count=0;const invalid=await loadCompanyHolidays({now,environment,read:async()=>({holidays:[holiday(++count,"2026-12-04")],pagination:{next_page_start_id:1}}),cache:new Map()});
 assert.equal(invalid.available,false);assert.ok(count<=2);
 const partial=await loadCompanyHolidays({now,environment,read:async()=>({holidays:[holiday(++count,"2026-12-04")],pagination:{next_page_start_id:count}}),cache:new Map()});
 assert.equal(partial.available,true);assert.equal(partial.partial,true);
 const invalidConfig=await loadCompanyHolidays({now,environment:{HUBSTAFF_HOLIDAYS_TIME_ZONE:"invalid-zone"},read:async()=>{throw Error("must not read");},cache:new Map()});
 assert.equal(invalidConfig.available,false);
});
test("calendar link dates are dynamic and the client response excludes the private Hubstaff calendar link",()=>{
 const scheduleUrl=holidayCalendarUrl(org,holidayWindow(now)),value={available:true,holidays:[{id:"1",date:"2026-12-03",name:"Fixture"}],scheduleUrl};
 assert.equal(companyHolidayResponse(value,"admin").scheduleUrl,scheduleUrl);
 assert.equal(companyHolidayResponse(value,"client").scheduleUrl,undefined);
});
let serial=0;
async function routeFixture(audience,denied=false){
 const calls=[],id="holiday-route-"+(++serial);
 const value={available:true,timeZone:"Asia/Shanghai",range:holidayWindow(now),holidays:[],scheduleUrl:holidayCalendarUrl(org,holidayWindow(now))};
 const auth=async()=>{calls.push("auth");if(denied)throw Error("denied");return {client:{id:"1"},admin:{id:"2"}};};
 const f={withAdminAudit:(_name,handler)=>handler,resolveAdminContext:auth,resolvePortalContext:auth,adminErrorResponse:()=>Response.json({error:"denied"},{status:403}),portalErrorResponse:()=>Response.json({error:"denied"},{status:403}),loadCompanyHolidays:async()=>{calls.push("source");return value;},companyHolidayResponse};
 globalThis[Symbol.for(id)]=f;
 const stub="const f=globalThis[Symbol.for("+JSON.stringify(id)+")];"+Object.keys(f).map(name=>"export const "+name+"=f."+name+";").join("");
 const url="data:text/javascript;base64,"+Buffer.from(stub).toString("base64");
 let source=await readFile(new URL("../app/api/"+audience+"/company-holidays/route.js",import.meta.url),"utf8");
 source=source.replace(/from ["']@\/[^"']+["']/g,"from "+JSON.stringify(url));
 const route=await import("data:text/javascript;base64,"+Buffer.from(source).toString("base64")+"#"+id);
 return {route,calls,cleanup:()=>delete globalThis[Symbol.for(id)]};
}
test("both routes verify active access before source reads, and clients cannot choose the organization or receive schedule links",async()=>{
 for(const audience of ["admin","client"]){
  for(const denied of [true,false]){
   const fixture=await routeFixture(audience,denied);
   try{const response=await fixture.route.GET(new Request("https://portal.example/api/"+audience+"/company-holidays?organization_id=999&start=2000-01-01"));
    assert.equal(response.status,denied?403:200);
    assert.deepEqual(fixture.calls,denied?["auth"]:["auth","source"]);
    if(!denied){const data=await response.json();assert.equal(data.range.start,"2026-12-02");assert.equal(Boolean(data.scheduleUrl),audience==="admin");assert.match(response.headers.get("Cache-Control"),/private/);}
   }finally{fixture.cleanup();}
  }
 }
});
test("actual Hubstaff transport uses only the holiday GET endpoint and inclusive date filters",async()=>{
 const imported=await import("../lib/hubstaff.js");
 const originalFetch=globalThis.fetch,oldToken=process.env.HUBSTAFF_ACCESS_TOKEN;
 process.env.HUBSTAFF_ACCESS_TOKEN="hsoat_fixture_holiday_read";
 let calls=0;
 globalThis.fetch=async(url,options)=>{
  calls++;const value=new URL(url);assert.equal(value.origin,"https://api.hubstaff.com");assert.equal(value.pathname,"/v2/organizations/117500/holidays");
  assert.equal(value.searchParams.get("date[start]"),"2026-12-02");assert.equal(value.searchParams.get("date[stop]"),"2027-01-01");
  assert.equal(options.method,"GET");assert.equal(options.redirect,"error");
  return Response.json({holidays:[holiday(1,"2026-12-03")]});
 };
 try{const result=await imported.readHubstaffOrganizationHolidays(org,{...holidayWindow(now)});assert.equal(result.holidays.length,1);assert.equal(calls,1);}
 finally{globalThis.fetch=originalFetch;if(oldToken===undefined)delete process.env.HUBSTAFF_ACCESS_TOKEN;else process.env.HUBSTAFF_ACCESS_TOKEN=oldToken;}
});
