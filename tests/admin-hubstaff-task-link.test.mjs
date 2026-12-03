import test from "node:test";
import assert from "node:assert/strict";
import {parseAdminTaskLink,adminTaskLinks,chooseAdminTaskLink,collectAdminTaskDaily,pageAdminTaskDaily,adminTaskReadFailure} from "../lib/admin-hubstaff-task-link.js";

const url="https://tasks.hubstaff.com/app/organizations/14952/projects/1252489/tasks/19231643";
const other="https://tasks.hubstaff.com/app/organizations/14952/projects/999/tasks/999";
const link=parseAdminTaskLink(url);
const range={start:"2026-12-01",stop:"2026-12-03"};
const row={hubstaff_project_url:link.projectUrl,hubstaff_tracking_project_id:null};
const user=content=>({role:"user",content});
const activity=(values={})=>({id:1,project_id:7,task_id:88,user_id:10,date:"2026-12-01",tracked:3600,...values});
function fixture(pages){
  const calls=[];
  return {calls,sourceFactory:async(project,options)=>{
    calls.push({project,options});
    return {trackingTask:async taskId=>{calls.push({taskId});return "88";},page:async(kind,period,cursor,taskId)=>{
      calls.push({kind,period,cursor,taskId});
      const next=pages.shift();
      if(next instanceof Error)throw next;
      return next;
    }};
  }};
}
const read=(f,r=range)=>collectAdminTaskDaily(row,link,r,{sourceFactory:f.sourceFactory,today:"2026-12-03",now:new Date("2026-12-03T05:24:00Z"),timeZone:"Asia/Manila"});
const page=(items,next="",people={"10":"Fixture Person","11":"Another Person"})=>({projectId:7,items,next,people});

test("canonical task links accept only the expected HTTPS host and numeric route",()=>{
  assert.equal(link.taskId,"19231643");
  assert.equal(parseAdminTaskLink(url+"/?view=task#comments").url,url);
  for(const invalid of [url.replace("https:","http:"),url.replace("tasks.hubstaff.com","tasks.hubstaff.com.evil.test"),
    url.replace("tasks.hubstaff.com","attacker@tasks.hubstaff.com"),url.replace("tasks.hubstaff.com","tasks.hubstaff.com:8080"),
    url+"/attachments",url.replace("19231643","0"),url.replace("19231643","999999999999999999999999")]){
    assert.equal(parseAdminTaskLink(invalid),null);
  }
});
test("only user-supplied links are available; unrelated prompts do not inherit task scope",()=>{
  const history=[user("Show "+url),{role:"assistant",content:"Use "+other}];
  assert.equal(adminTaskLinks([...history,user("Show that task for last month")])[0].url,url);
  assert.equal(adminTaskLinks([...history,user("Change the date range to 2026-12-01")])[0].url,url);
  assert.equal(adminTaskLinks([...history,user("Show all clients this month")]).length,0);
  assert.equal(adminTaskLinks([user("Hello"),{role:"assistant",content:other},user("Show that task")]).length,0);
  assert.deepEqual(adminTaskLinks([user("Compare ("+url+") and "+other)]).map(x=>x.url),[url,other]);
  assert.equal(chooseAdminTaskLink([link],{path:other}),null);
  assert.equal(chooseAdminTaskLink([link],{taskId:"999"}),null);
  assert.equal(chooseAdminTaskLink([link,parseAdminTaskLink(other)],{}),null);
});
test("unregistered task uses only verified tracking task and returns actual contributor/day totals",async()=>{
  const f=fixture([page([activity(),activity({id:2,user_id:11,tracked:1800}),activity({id:3,date:"2026-12-02",tracked:7200}),
    activity({id:4,task_id:999,tracked:36000})],"100"),page([activity()])]);
  const report=await read(f);
  assert.equal(report.available,true);assert.equal(report.totalHours,3.5);assert.equal(report.partial,false);
  assert.deepEqual(report.daily.map(day=>day.hours),[1.5,2,0]);
  assert.deepEqual(report.byPerson.map(p=>[p.person,p.hours]),[["Fixture Person",3],["Another Person",.5]]);
  assert.deepEqual(report.byPersonDaily.map(p=>[p.date,p.person,p.hours]),[["2026-12-01","Fixture Person",1],["2026-12-01","Another Person",.5],["2026-12-02","Fixture Person",2]]);
  assert.equal(f.calls[0].options.includePeople,true);
  assert.equal(f.calls[1].taskId,link.taskId);
  assert.ok(f.calls.slice(2).every(call=>call.taskId==="88"&&call.kind==="daily_activities"));
  assert.equal(pageAdminTaskDaily(report).hasMore,false);
});
test("incomplete, invalid, zero and denied activity are distinguished",async()=>{
  const partial=await read(fixture([page([activity()],"100"),new Error("synthetic failure")]));
  assert.equal(partial.partial,true);assert.equal(partial.totalHours,1);assert.deepEqual(partial.daily.map(d=>d.hours),[1,null,null]);
  const invalid=await read(fixture([page([activity({project_id:99}),activity({id:2,task_id:null})])]));
  assert.equal(invalid.partial,true);assert.equal(invalid.totalHours,null);
  assert.equal((await read(fixture([page([])]))).totalHours,0);
  assert.equal((await read(fixture([Object.assign(Error("private provider message"),{publicDetails:{httpStatus:403}})]))).code,"hubstaff_access_unavailable");
  const mapping=adminTaskReadFailure({publicDetails:{code:"hubstaff_time_task_unavailable",httpStatus:404,message:"private token"}});
  assert.equal(mapping.code,"hubstaff_tracking_mapping_unavailable");assert.ok(!JSON.stringify(mapping).includes("private token"));
  const denied=await read(fixture([page([])]),{start:"2026-12-01",stop:"2026-12-04"});assert.equal(denied.available,false);
});
test("unverified names and pagination do not turn incomplete evidence into zero",async()=>{
  const report=await read(fixture([page([activity({user_id:99})],"",{})]));
  assert.equal(report.byPerson[0].nameVerified,false);assert.equal(report.peopleStatus,"partial");
  const many={...report,byPersonDaily:Array.from({length:81},(_,i)=>({...report.byPersonDaily[0],index:i}))};
  const first=pageAdminTaskDaily(many,0),second=pageAdminTaskDaily(many,first.nextOffset);
  assert.equal(first.totalHours,second.totalHours);assert.equal(first.byPersonDaily.length,80);assert.equal(second.byPersonDaily.length,1);
  assert.equal(second.hasMore,false);
});
