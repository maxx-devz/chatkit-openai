// Only TEMP fixtures in a rolled-back transaction. No real client rows are changed.
import nextEnv from "@next/env";
import pg from "pg";
import assert from "node:assert/strict";
import {readAssistantOutputs} from "../lib/assistant-outputs.js";
nextEnv.loadEnvConfig(process.cwd(),true);
const db=new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:8000,query_timeout:10000});
const threadId="thr_"+"a".repeat(32);
const ids=["40cc95ac-79a3-4f62-bac7-c28de16e2e0a","4ae2fd04-7031-44f4-abaa-45ab58d1bc34","d433c9d8-ef16-4e3e-a913-6c7104565ba4"];
function envelope(id) {return {version:1,id,title:"Synthetic report",kind:"report",createdAt:"2026-12-01T00:00:00Z",
  content:JSON.stringify({summary:"Fixture only",metrics:[],sections:[],notes:[],table:null,charts:[{type:"line",title:"Recorded values",labels:["A","B"],series:[{name:"Hours",values:[null,0],color:""}],source:"Fixture dataset",period:"Fixture period",unit:"hours"}]})};}
function widget(output) {return {type:"widget",widget:{type:"Card",children:[{type:"Text",value:output.title},{type:"Text",value:"Preview"},{type:"Button",label:"View below chat",onClickAction:{type:"show_visual_output",handler:"client",payload:{output}}}]}};}
let connected=false;
try {
  await db.connect();connected=true;await db.query("BEGIN");
  await db.query("SET LOCAL search_path=pg_temp,public");
  await db.query("CREATE TEMP TABLE portal_chatkit_threads(client_id BIGINT,user_id BIGINT,id TEXT,chat_mode TEXT,PRIMARY KEY(client_id,user_id,id)) ON COMMIT DROP");
  await db.query("CREATE TEMP TABLE portal_chatkit_items(client_id BIGINT,user_id BIGINT,thread_id TEXT,sequence BIGSERIAL,data JSONB,FOREIGN KEY(client_id,user_id,thread_id) REFERENCES portal_chatkit_threads(client_id,user_id,id) ON DELETE CASCADE) ON COMMIT DROP");
  for(const [i,[client,user]] of [[1,2],[2,2],[1,3]].entries()){
    await db.query("INSERT INTO portal_chatkit_threads VALUES($1,$2,$3,'work')",[client,user,threadId]);
    await db.query("INSERT INTO portal_chatkit_items(client_id,user_id,thread_id,data) VALUES($1,$2,$3,$4::jsonb)",[client,user,threadId,JSON.stringify(widget(envelope(ids[i])))]);
  }
  const context={clientId:"1",userId:"2",aiEnabled:true};
  let list=await readAssistantOutputs(db,context,{threadId});
  assert.equal(list.items.length,1);assert.equal(list.items[0].id,ids[0]);assert.equal(list.items[0].content,undefined);
  const detail=await readAssistantOutputs(db,context,{threadId,id:ids[0]});
  assert.deepEqual(detail.output.content.charts[0].series[0].values,[null,0]);
  for(const id of ids.slice(1))await assert.rejects(readAssistantOutputs(db,context,{threadId,id}),e=>e.publicDetails.status===404);
  assert.equal((await readAssistantOutputs(db,context,{threadId,mode:"general"})).items.length,0);
  await db.query("DELETE FROM portal_chatkit_threads WHERE client_id=1 AND user_id=2 AND id=$1",[threadId]);
  list=await readAssistantOutputs(db,context,{threadId});assert.equal(list.items.length,0);
  assert.equal((await db.query("SELECT COUNT(*)::int AS n FROM portal_chatkit_items")).rows[0].n,2);
  console.log("PASS real PostgreSQL widget payload retrieval, null/zero preservation, client/user/mode isolation and conversation deletion cascade.");
} catch(error) {console.error("Output database fixture failed:",error.code||error.name);process.exitCode=1;}
finally {if(connected)await db.query("ROLLBACK").catch(()=>{});await db.end().catch(()=>{});}
