import test from "node:test";
import assert from "node:assert/strict";
import {signHubstaffRead,verifyHubstaffRead,readCommand} from "../lib/hubstaff-read-protocol.js";
import {chronologicalHours,safeTimeBlocks,reportBoundary,budgetHistoryPeriods} from "../lib/hubstaff-report-data.js";
import {handleHubstaffRead} from "../lib/hubstaff-assistant-read.js";
import {readHubstaffProjectData} from "../lib/hubstaff-project-read.js";
const secret="synthetic-test-secret-".repeat(3),url="https://tasks.hubstaff.com/app/organizations/1/projects/7";
const base={clientId:"1",userId:"2",projectUrl:url,operation:"daily_time",start:"2026-11-01",stop:"2026-11-30"};
const now=Date.parse("2026-12-01T03:00:00Z");
function request(body=JSON.stringify(base),headers={}) {return new Request("https://portal.example/api/chatkit/hubstaff/read",{method:"POST",headers:{"Content-Type":"application/json",...signHubstaffRead(body,secret,now/1000),...headers},body});}
test("tool signatures bind exact bytes, timestamp and a separate protocol purpose",()=>{
 const body=JSON.stringify(base),headers=new Headers(signHubstaffRead(body,secret,now/1000));
 assert.ok(verifyHubstaffRead(body,headers,secret,now));assert.ok(!verifyHubstaffRead(body+" ",headers,secret,now));
 assert.ok(!verifyHubstaffRead(body,headers,secret,now+61000));
 headers.set("x-aoc-tool-signature","f".repeat(64));assert.ok(!verifyHubstaffRead(body,headers,secret,now));
});
test("read commands reject arbitrary API paths, invalid dates, huge ranges and foreign identifiers",()=>{
 assert.equal(readCommand(base).operation,"daily_time");
 for(const change of [{operation:"DELETE"},{path:"/v2/organizations"},{projectId:"8"},{clientId:"1 OR 1=1"},
  {start:"2026-02-30"},{stop:"2025-11-01"},{start:"2020-01-01"},{operation:"time_blocks",start:"2026-10-01"},
  {offset:-1},{taskId:"https://outside.invalid"}])assert.throws(()=>readCommand({...base,...change}));
});
test("each signed tool call rechecks current client membership and project mapping",async()=>{
 let reads=0,authorized=false;
 const pool={query:async(sql,values)=>{assert.deepEqual(values,["1","2"]);assert.match(sql,/m.is_active=TRUE/);assert.match(sql,/c.ai_enabled=TRUE/);return {rows:authorized?[{hubstaff_project_url:url}]:[]};}};
 const read=async()=>{reads++;return {available:true,daily:[]};};
 assert.equal((await handleHubstaffRead(request(),{pool,read,secret,now})).status,403);assert.equal(reads,0);
 authorized=true;assert.equal((await handleHubstaffRead(request(),{pool,read,secret,now})).status,200);assert.equal(reads,1);
 const changed=request(JSON.stringify({...base,projectUrl:url+"9"}));
 assert.equal((await handleHubstaffRead(changed,{pool,read,secret,now})).status,403);assert.equal(reads,1);
 assert.equal((await handleHubstaffRead(request(undefined,{"x-aoc-tool-signature":"0".repeat(64)}),{pool,read,secret,now})).status,401);
});
test("unsigned and oversized requests never query the database",async()=>{
 const pool={query:async()=>{throw Error("Must not query");}};
 assert.equal((await handleHubstaffRead(new Request("https://portal.example/api",{method:"POST",body:"{}"}),{pool,secret,now})).status,401);
 assert.equal((await handleHubstaffRead(request("x".repeat(16001)),{pool,secret,now})).status,413);
});
test("daily reports use requested dates, exclude other projects and distinguish missing coverage from zero",()=>{
 const rows=[{project_id:8,date:"2026-11-02",tracked:30000},{project_id:7,date:"2026-11-02",tracked:3600},
  {project_id:7,date:"2026-11-03",tracked:7200}];
 const summary=chronologicalHours(rows,{projectId:7,start:"2026-11-01",stop:"2026-11-03"});
 assert.equal(summary.totalHours,3);assert.deepEqual(summary.daily.map(x=>x.hours),[0,1,2]);
 const partial=chronologicalHours(rows,{projectId:7,start:"2026-11-01",stop:"2026-11-03",partial:true});
 assert.equal(partial.daily[0].hours,null);
});
test("activity windows do not invent an exact stop from tracked seconds or turn gaps into shifts",()=>{
 const rows=[{id:1,project_id:7,user_id:1,task_id:4,time_slot:"2026-11-02T00:00:00Z",starts_at:"2026-11-02T00:02:00Z",tracked:300},
 {id:2,project_id:7,user_id:1,task_id:4,time_slot:"2026-11-02T01:00:00Z",starts_at:"2026-11-02T01:00:00Z",tracked:600}];
 const blocks=safeTimeBlocks([...rows,rows[0],{...rows[0],id:99,project_id:8}],{projectId:7,startAt:"2026-11-02T00:00:00Z",stopAt:"2026-11-03T00:00:00Z",timeZone:"Asia/Manila"});
 assert.equal(blocks.length,2);assert.equal(blocks[0].windowEnd,"2026-11-02T00:10:00.000Z");
 assert.equal(blocks[0].firstTrackedAt,"2026-11-02T00:02:00.000Z");
 assert.equal(blocks[0].trackedSeconds,300);assert.ok(!("stoppedAt" in blocks[0]));
 assert.equal(reportBoundary("2026-11-02","Asia/Manila"),"2026-11-01T16:00:00.000Z");
 assert.equal(reportBoundary("2026-11-02","America/New_York"),"2026-11-02T05:00:00.000Z");
});
test("budget history remains full-period cost rather than invented daily spending",()=>{
 const periods=budgetHistoryPeriods([{project_id:7,start_date:"2026-11-01",stop_date:"2026-11-30",spent:"750",budget:{type:"cost",cost:750,recurrence:"monthly"}},
 {project_id:8,start_date:"2026-11-01",stop_date:"2026-11-30",spent:999,budget:{type:"cost",cost:999}}],{projectId:7,start:"2026-11-02",stop:"2026-11-03"});
 assert.equal(periods.length,1);assert.equal(periods[0].spent,750);assert.equal(periods[0].remaining,0);assert.equal(periods[0].entirePeriodIncluded,false);
});
test("on-demand reports are bounded, cached and do not read the task catalog for project daily totals",async()=>{
 let pages=0;
 const sourceFactory=async()=>({project:{url},page:async(kind,range)=>{
  pages++;assert.equal(kind,"daily_activities");assert.equal(range.start,"2026-11-01");assert.equal(range.stop,"2026-11-30");
  return {projectId:7,next:"",items:[{project_id:7,date:"2026-11-02",tracked:3600}]};
 }});
 const client={hubstaff_project_url:url,hubstaff_tracking_project_id:7},options={sourceFactory,now:new Date(now),cache:new Map()};
 const first=await readHubstaffProjectData(client,readCommand(base),options);
 assert.equal(first.daily.length,30);assert.equal(first.totalHours,1);assert.equal(first.hasMore,false);
 await readHubstaffProjectData(client,readCommand(base),options);assert.equal(pages,1);
 const old=await readHubstaffProjectData(client,readCommand({...base,operation:"time_blocks",start:"2026-01-01",stop:"2026-01-02"}),options);
 assert.equal(old.available,false);assert.equal(old.code,"time_range_unavailable");assert.equal(pages,1);
});
test("failed report pages yield partial data and null days, not a fabricated zero report",async()=>{
 let count=0;
 const sourceFactory=async()=>({project:{url},page:async()=>{if(count++)throw Error("Provider timeout");
 return {projectId:7,next:"",items:[{project_id:7,date:"2026-10-01",tracked:3600}]};}});
 const result=await readHubstaffProjectData({hubstaff_project_url:url},readCommand({...base,start:"2026-10-01"}),{sourceFactory,now:new Date(now),cache:new Map()});
 assert.equal(result.partial,true);assert.equal(result.daily[0].hours,1);assert.equal(result.daily.at(-1).hours,null);
});

test("native organization dates are preserved when the portal clock falls on the next day",()=>{
 const blocks=safeTimeBlocks([{id:1,project_id:7,date:"2026-11-02",time_slot:"2026-11-03T08:10:00+08:00",starts_at:"2026-11-03T08:15:06+08:00",tracked:59}],
 {projectId:7,start:"2026-11-02",stop:"2026-11-02",startAt:"2026-11-01T00:00:00Z",stopAt:"2026-11-04T00:00:00Z",timeZone:"Asia/Manila"});
 assert.equal(blocks.length,1);assert.equal(blocks[0].date,"2026-11-02");assert.equal(blocks[0].displayDate,"2026-11-03");
});


test("daily hours aggregate by verified project member", () => {
  const rows = [
    {
      id: 1,
      project_id: 7,
      user_id: 10,
      date: "2026-11-01",
      tracked: 3600,
    },
    {
      id: 2,
      project_id: 7,
      user_id: 20,
      date: "2026-11-02",
      tracked: 7200,
    },
    {
      id: 3,
      project_id: 7,
      user_id: 10,
      date: "2026-11-03",
      tracked: 3600,
    },
    {
      id: 4,
      project_id: 999,
      user_id: 30,
      date: "2026-11-03",
      tracked: 18000,
    },
  ];

  const result = chronologicalHours(
    [...rows, rows[0]],
    {
      projectId: 7,
      start: "2026-11-01",
      stop: "2026-11-30",
      includePeople: true,

      people: {
        "10": "Test Member A",
        "20": "Test Member B",
        "30": "Foreign Member",
      },
    }
  );

  assert.equal(result.totalHours, 4);
  assert.equal(result.byPerson.length, 2);

  assert.equal(
    result.byPerson.reduce(
      (sum, person) => sum + person.trackedSeconds,
      0
    ),
    result.totalTrackedSeconds
  );

  assert.equal(result.peopleStatus, "complete");

  assert.ok(
    !result.byPerson.some(
      person => person.person === "Foreign Member"
    )
  );
});

test("person reports use a separate cache entry", async () => {
  let reads = 0;

  const sourceFactory = async (_url, options) => ({
    project: { url },

    page: async () => {
      reads++;

      return {
        projectId: 7,
        next: "",

        people: options.includePeople
          ? { "10": "Test Member" }
          : {},

        items: [
          {
            id: 1,
            project_id: 7,
            user_id: 10,
            date: "2026-11-02",
            tracked: 3600,
          },
        ],
      };
    },
  });

  const client = {
    hubstaff_project_url: url,
    hubstaff_tracking_project_id: 7,
  };

  const options = {
    sourceFactory,
    now: new Date(now),
    cache: new Map(),
  };

  const command = readCommand(base);

  const normal = await readHubstaffProjectData(
    client,
    command,
    options
  );

  assert.equal(normal.byPerson, undefined);

  const detailed = await readHubstaffProjectData(
    client,
    {
      ...command,
      includePeople: true,
    },
    options
  );

  assert.equal(detailed.byPerson[0].person, "Test Member");
  assert.equal(detailed.byPerson[0].hours, 1);
  assert.equal(reads, 2);
});