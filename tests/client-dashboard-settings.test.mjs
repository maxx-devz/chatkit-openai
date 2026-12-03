import test from "node:test";
import assert from "node:assert/strict";
import {readClientDashboardStyle,listClientDashboardStyles,saveClientDashboardStyle} from "../lib/client-dashboard-settings-repository.js";
import {safeChangeValues,responseSavedValues} from "../lib/admin-change-policy.js";

function mockPool({missing=false}={}){
  const styles=new Map([["1","donut"],["2","dark"]]),calls=[];
  let released=0;
  const query=async(sql,values=[])=>{
    calls.push({sql,values});
    if(missing&&sql.includes("portal_client_dashboard_appearance"))throw Object.assign(Error("missing table"),{code:"42P01"});
    if(sql.startsWith("SELECT id FROM public.portal_clients"))return {rows:styles.has(values[0])?[{id:values[0]}]:[]};
    if(sql.startsWith("SELECT style FROM"))return {rows:styles.has(values[0])?[{style:styles.get(values[0])}]:[]};
    if(sql.startsWith("INSERT INTO")){styles.set(values[0],values[1]);return {rows:[]};}
    if(sql.includes("LEFT JOIN"))return {rows:[...styles].map(([id,style])=>({id,name:"Client "+id,style}))};
    if(sql.startsWith("SELECT id::text"))return {rows:[...styles].map(([id])=>({id,name:"Client "+id}))};
    return {rows:[]};
  };
  return {styles,calls,query,get released(){return released;},connect:async()=>({query,release:()=>released++})};
}
test("save writes only one client, uses parameters and rejects stale edits",async()=>{
  const db=mockPool();
  const result=await saveClientDashboardStyle(db,{clientId:"1",dashboardStyle:"bento",expectedStyle:"donut"});
  assert.deepEqual(result,{clientId:"1",dashboardStyle:"bento"});
  assert.equal(await readClientDashboardStyle(db,"1"),"bento");
  assert.equal(await readClientDashboardStyle(db,"2"),"dark");
  assert.equal(db.calls.find(c=>c.sql.startsWith("INSERT INTO")).values.join(","),"1,bento");
  await assert.rejects(saveClientDashboardStyle(db,{clientId:"1",dashboardStyle:"compact",expectedStyle:"donut"}),e=>e.publicDetails.status===409);
  assert.equal(db.styles.get("1"),"bento");assert.equal(db.released,2);
  assert.equal((await saveClientDashboardStyle(db,{clientId:"1",dashboardStyle:"bento",expectedStyle:"donut"})).duplicate,true);
});
test("invalid styles and IDs do not access the database; absent clients cannot be written",async()=>{
  const db=mockPool();
  for(const input of [
    {clientId:"1",dashboardStyle:"<script>",expectedStyle:"donut"},
    {clientId:"1 OR 1=1",dashboardStyle:"dark",expectedStyle:"donut"},
    {clientId:"1",dashboardStyle:"dark",expectedStyle:"donut",extra:"private"}
  ])await assert.rejects(saveClientDashboardStyle(db,input),e=>e.publicDetails.status===400);
  assert.equal(db.calls.length,0);
  await assert.rejects(saveClientDashboardStyle(db,{clientId:"9",dashboardStyle:"dark",expectedStyle:"classic"}),e=>e.publicDetails.status===404);
  assert.equal(db.styles.size,2);
});
test("before the additive migration, clients remain on Classic and admin saves are blocked",async()=>{
  const db=mockPool({missing:true});
  assert.equal(await readClientDashboardStyle(db,"1"),"classic");
  assert.deepEqual((await listClientDashboardStyles(db)).clients.map(c=>c.style),["classic","classic"]);
  assert.equal((await listClientDashboardStyles(db)).ready,false);
  await assert.rejects(saveClientDashboardStyle(db,{clientId:"1",dashboardStyle:"dark",expectedStyle:"classic"}),e=>e.publicDetails.status===503);
});
test("audit permits only known dashboard style values",()=>{
  assert.deepEqual(safeChangeValues({dashboardStyle:"dark",password:"private"}),{dashboardStyle:"dark"});
  assert.deepEqual(safeChangeValues({dashboardStyle:"not a style"}),{});
  assert.deepEqual(responseSavedValues("/api/admin/dashboard-appearance",{dashboardStyle:"bento"}),{dashboardStyle:"bento"});
});
