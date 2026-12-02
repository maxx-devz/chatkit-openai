import test from "node:test";
import assert from "node:assert/strict";
import {loadAdminHourEvidence,adminHourRange} from "../lib/admin-hour-evidence.js";
import {buildAdminHourWidget} from "../lib/admin-hour-widget.js";
import {validOutput} from "../lib/assistant-output-format.js";
import {ADMIN_WIDGETS} from "../lib/admin-assistant-widgets.js";
const now=new Date("2026-12-02T04:00:00Z");
export function hourEvidence(){return {kind:"hubstaff_hours",range:{start:"2026-12-01",stop:"2026-12-02",days:2,currentMonth:true},
 complete:true,fetchedAt:now.toISOString(),rows:[
 {client:"Alpha",slug:"alpha",trackedHours:3,knownHours:3,remainingHours:7,estimatedRemainingHours:null,status:"complete",daily:[{date:"2026-12-01",hours:1},{date:"2026-12-02",hours:2}]},
 {client:"Beta",slug:"beta",trackedHours:0,knownHours:0,remainingHours:null,estimatedRemainingHours:4,status:"complete",daily:[{date:"2026-12-01",hours:0},{date:"2026-12-02",hours:0}]}
 ]};}
const clients=[{id:1,slug:"alpha",display_name:"Alpha",hubstaff_project_url:"https://tasks.hubstaff.com/app/organizations/1/projects/7",hubstaff_tracking_project_id:77},
 {id:2,slug:"beta",display_name:"Beta",hubstaff_project_url:"https://tasks.hubstaff.com/app/organizations/1/projects/8",hubstaff_tracking_project_id:88}];
test("all six built-in widgets produce validated outputs from verified hours, retaining zero and separate remaining time",()=>{
 for(const {id} of ADMIN_WIDGETS){const output=buildAdminHourWidget(hourEvidence(),id);assert.equal(validOutput(output),true,id);assert.equal(output.needsData,false,id);
   if(id==="html"){assert.match(output.content.html,/Alpha/);assert.match(output.content.html,/Estimated remaining hours/);}
   else{assert.equal(output.content.metrics[0].value,"3");assert.equal(output.content.table.rows[1][1],0);
    if(id==="line")assert.deepEqual(output.content.charts[0].series[0].values,[1,2]);
    if(id==="pie")assert.equal(output.content.charts[0].type,"donut");
    if(id==="bar")assert.deepEqual(output.content.charts[0].series[0].values,[3,0]);
    if(id==="table")assert.equal(output.content.charts.length,0);
   }
 }
});
test("all widget types handle absent evidence and incomplete totals without inventing zero hours",()=>{
 const input=hourEvidence();input.complete=false;input.rows[1]={...input.rows[1],knownHours:null,trackedHours:null,status:"unavailable",daily:[]};
 for(const {id} of ADMIN_WIDGETS){const output=buildAdminHourWidget(input,id);assert.ok(validOutput(output));
  if(id!=="html"){assert.equal(output.content.table.rows[1][1],null);assert.match(output.content.notes.join(" "),/never assumed to be zero/);}}
 input.rows=[];input.message="Choose a date range.";
 for(const {id} of ADMIN_WIDGETS){const output=buildAdminHourWidget(input,id);assert.ok(validOutput(output),id);assert.equal(output.needsData,true,id);}
});
test("the adapter queries only server project bindings and honours selected versus all-client scope",async()=>{
 const calls=[];const db={query:async(sql,values)=>{assert.match(sql,/WHERE \(\$1='' OR slug=\$1\)/);calls.push(values);return {rows:values[0]?[clients[0]]:clients};}};
 const read=async(client,command)=>{assert.ok(clients.includes(client));assert.equal(command.operation,"daily_time");return {available:true,partial:false,totalHours:client.id===1?3:0,daily:[{date:"2026-12-01",hours:client.id===1?1:0},{date:"2026-12-02",hours:client.id===1?2:0}],hasMore:false};};
 const all=await loadAdminHourEvidence(db,{query:"@Bar chart Show tracked hours across all clients",now,read});
 assert.equal(all.complete,true);assert.deepEqual(all.rows.map(row=>row.trackedHours),[3,0]);
 const selected=await loadAdminHourEvidence(db,{query:"@Line chart Show project hours",clientSlug:"alpha",now,read});
 assert.equal(selected.rows.length,1);assert.deepEqual(calls,[[""],["alpha"]]);
});
test("missing project access and a failed read remain unavailable rather than zero",async()=>{
 const db={query:async()=>({rows:[clients[0],{...clients[1],hubstaff_project_url:""}]})};
 const result=await loadAdminHourEvidence(db,{query:"@Bar chart tracked hours",now,read:async()=>{throw Error("private provider details");}});
 assert.equal(result.complete,false);assert.deepEqual(result.rows.map(row=>row.trackedHours),[null,null]);
 assert.equal(result.rows[1].status,"not_connected");assert.ok(!JSON.stringify(result).includes("private provider details"));
});
test("source timeouts are bounded even if an adapter ignores cancellation",async()=>{
 const db={query:async()=>({rows:[clients[0]]})},started=Date.now();
 const result=await loadAdminHourEvidence(db,{query:"@Bar chart project hours",now,maximumMs:20,read:()=>new Promise(resolve=>setTimeout(()=>resolve({available:false}),90))});
 assert.ok(Date.now()-started<2000);assert.equal(result.rows[0].status,"timed_out");
});
test("uploaded or explicitly supplied numbers and AI-credit budgets do not trigger Hubstaff reads",async()=>{
 const db={query:async()=>{throw Error("Must not read Hubstaff");}};
 for(const options of [{query:"@Pie chart A=1 hours B=2 hours"},{query:"@Dashboard AI credits budget"},{query:"@Bar chart monthly hours",hasAttachments:true},{query:"@Design preview Build a store hero"}]){
   assert.equal(await loadAdminHourEvidence(db,{...options,now}),null);
 }
});
test("date windows label current month, allow historical months and reject unbounded history or future periods",()=>{
 assert.equal(adminHourRange("hours last month",now).start,"2026-11-01");
 assert.equal(adminHourRange("hours this month",now).stop,"2026-12-02");
 assert.equal(adminHourRange("hours 2026-11-02 to 2026-11-04",now).days,3);
 assert.ok(adminHourRange("hours for entire history",now).unavailable);
 assert.ok(adminHourRange("hours March 2027",now).unavailable);
});
test("daily pagination is completed from cached pages before monthly trend aggregation",async()=>{
 const db={query:async()=>({rows:[clients[0]]})};
 const read=async(_client,cmd)=>({available:true,partial:false,totalHours:3,
   daily:cmd.offset?[{date:"2026-12-02",hours:2}]:[{date:"2026-12-01",hours:1}],hasMore:!cmd.offset,nextOffset:cmd.offset?null:1});
 const result=await loadAdminHourEvidence(db,{query:"@Line chart tracked hours",now,read});
 assert.equal(result.complete,true);assert.equal(result.rows[0].daily.length,2);
});

test("remaining-time questions use verified hour balances and clearly separate rate-based estimates",async()=>{
 const db={query:async()=>({rows:[clients[0]]})};
 const read=async(_client,cmd)=>cmd.operation==="overview"?{hours:{remaining:null},costBudget:{remainingHours:4.25}}:
 {available:true,partial:false,totalHours:3,daily:[{date:"2026-12-01",hours:1},{date:"2026-12-02",hours:2}],hasMore:false};
 const evidence=await loadAdminHourEvidence(db,{query:"@Bar chart how many hours do I have on all clients",now,read});
 assert.equal(evidence.metric,"remaining");assert.equal(evidence.rows[0].estimatedRemainingHours,4.25);
 const output=buildAdminHourWidget(evidence,"bar");
 assert.deepEqual(output.content.charts[0].series[0].values,[4.25]);assert.match(output.content.charts[0].title,/Estimated remaining/);
 assert.equal(output.content.table.rows[0][1],3);
});


test("historical remaining hours use budget history", async () => {
  const calls = [];

  const db = {
    query: async () => ({
      rows: [clients[0]],
    }),
  };

  const read = async (_client, command) => {
    calls.push(command.operation);

    if (command.operation === "budget_history") {
      return {
        available: true,
        partial: false,
        hasMore: false,
        periods: [
          {
            type: "hours",
            limit: 20,
            spent: 16.67,
            remaining: 3.33,
            recurrence: "monthly",
            periodStart: "2026-11-01",
            periodEnd: "2026-11-30",
          },
        ],
      };
    }

    if (command.operation === "daily_time") {
      return {
        available: true,
        partial: false,
        totalHours: 16.67,
        hasMore: false,
        daily: Array.from(
          { length: 30 },
          (_, i) => ({
            date: `2026-11-${String(i + 1).padStart(2, "0")}`,
            hours: i === 0 ? 16.67 : 0,
          })
        ),
      };
    }

    throw new Error("Unexpected operation");
  };

  const evidence = await loadAdminHourEvidence(db, {
    query: "Show tracked and remaining hours last month",
    now: new Date("2026-12-02T04:00:00Z"),
    read,
  });

  assert.equal(evidence.range.currentMonth, false);
  assert.equal(evidence.rows[0].trackedHours, 16.67);
  assert.equal(evidence.rows[0].remainingHours, 3.33);
  assert.equal(evidence.rows[0].budgetStatus, "complete");

  assert.ok(calls.includes("budget_history"));
  assert.ok(!calls.includes("overview"));
});

test("admin hour evidence includes requested contributors", async () => {
  const db = {
    query: async () => ({
      rows: [clients[0]],
    }),
  };

  const read = async (_client, command) => {
    assert.equal(command.operation, "daily_time");
    assert.equal(command.includePeople, true);

    return {
      available: true,
      partial: false,
      totalHours: 3,
      hasMore: false,

      daily: [
        { date: "2026-12-01", hours: 1 },
        { date: "2026-12-02", hours: 2 },
      ],

      peopleStatus: "complete",

      byPerson: [
        {
          person: "Test Member",
          nameVerified: true,
          trackedSeconds: 10800,
          hours: 3,
        },
      ],
    };
  };

  const evidence = await loadAdminHourEvidence(db, {
    query: "Show who consumed the project hours",
    now: new Date("2026-12-02T04:00:00Z"),
    read,
  });

  assert.equal(evidence.rows[0].byPerson.length, 1);
  assert.equal(evidence.rows[0].byPerson[0].hours, 3);
  assert.equal(evidence.rows[0].peopleStatus, "complete");
});


test(
  "weekday sample data does not trigger Hubstaff reads",
  async () => {
    const db = {
      query: async () => {
        throw new Error(
          "Sample data must not access Hubstaff"
        );
      },
    };

    const result = await loadAdminHourEvidence(
      db,
      {
        query:
          "@Line chart Create a weekly chart " +
          "using the following sample data: " +
          "Monday 8 hours, Tuesday 6 hours, " +
          "Wednesday 7 hours, Thursday 5 hours, " +
          "Friday 8 hours.",
        now,
      }
    );

    assert.equal(result, null);
  }
);


test(
  "person-level hours are displayed without inventing assignments",
  () => {
    const evidence = hourEvidence();

    evidence.requestedMetrics = {
      tracked: true,
      remaining: false,
      people: true,
      assignments: true,
    };

    evidence.rows[0].byPerson = [
      {
        person: "Fixture Member",
        nameVerified: true,
        trackedSeconds: 10800,
        hours: 3,
      },
    ];

    evidence.rows[0].peopleStatus = "complete";

    evidence.rows[1].byPerson = [];
    evidence.rows[1].peopleStatus = "complete";

    const output = buildAdminHourWidget(
      evidence,
      "line"
    );

    assert.equal(validOutput(output), true);
    assert.equal(output.needsData, false);
    assert.equal(output.reportStatus, "partial");

    assert.ok(
      output.content.sections.some(
        section =>
          section.body.includes("Fixture Member")
      )
    );

    assert.ok(
      output.content.charts.some(
        chart => chart.type === "line"
      )
    );
  }
);