import test from "node:test";
import assert from "node:assert/strict";
import {createHubstaffProjectReadSource} from "../../lib/hubstaff.js";
test("real provider adapter verifies task ownership before comments/files and fixes tracking-project paths",async t=>{
 const old={fetch:globalThis.fetch,pat:process.env.HUBSTAFF_PAT_REFRESH_TOKEN,token:process.env.HUBSTAFF_ACCESS_TOKEN};
 process.env.HUBSTAFF_PAT_REFRESH_TOKEN="";process.env.HUBSTAFF_ACCESS_TOKEN="synthetic-fixture";
 const calls=[];globalThis.fetch=async(value,options)=>{
  const url=new URL(value);calls.push(url.pathname);
  assert.equal(options.method,"GET");assert.equal(options.headers.Authorization,"Bearer synthetic-fixture");
  const payload=url.pathname==="/api/v1/tasks/5"?{task:{id:5,list_id:8,subject:"Private outside task"}}
   :url.pathname==="/api/v1/lists/8"?{list:{id:8,project_id:99,name:"Doing"}}
   :url.pathname==="/v2/projects/77"?{project:{id:77,name:"Tracking fixture"}}
   :url.pathname==="/v2/projects/77/activities/daily"?{daily_activities:[{id:1,project_id:77,date:"2026-11-02",tracked:3600}]}:null;
  assert.ok(payload,"Unexpected request "+url.pathname);return Response.json(payload);
 };
 t.after(()=>{globalThis.fetch=old.fetch;for(const [key,value] of [["HUBSTAFF_PAT_REFRESH_TOKEN",old.pat],["HUBSTAFF_ACCESS_TOKEN",old.token]])if(value===undefined)delete process.env[key];else process.env[key]=value;});
 const source=await createHubstaffProjectReadSource("https://tasks.hubstaff.com/app/organizations/1/projects/7",{trackingProjectId:77});
 await assert.rejects(()=>source.task("5"),error=>error.publicDetails?.status===403);
 assert.deepEqual(calls,["/api/v1/tasks/5","/api/v1/lists/8"]);
 const page=await source.page("daily_activities",{start:"2026-11-01",stop:"2026-11-30"});
 assert.equal(page.projectId,77);assert.equal(page.items[0].tracked,3600);
 assert.ok(!calls.some(path=>/organizations|members|comments|attachments/.test(path)));
});
