import "server-only";
import {dashboardStyle,isDashboardStyle} from "./client-dashboard-appearance.js";

const validId=id=>typeof id==="string"&&/^[1-9][0-9]{0,18}$/.test(id)&&BigInt(id)<=9223372036854775807n;
const failure=(code,message,status)=>Object.assign(new Error(message),{publicDetails:{code,message,status}});

// Only call with the client ID from the authenticated portal context.
// There is no public preference endpoint and no browser-supplied tenant override.
export async function readClientDashboardStyle(db,clientId){
  if(!validId(String(clientId)))return "classic";
  try{
    const result=await db.query("SELECT style FROM public.portal_client_dashboard_appearance WHERE client_id=$1",[String(clientId)]);
    return dashboardStyle(result.rows[0]?.style);
  }catch(error){
    if(error?.code!=="42P01")console.warn("Client dashboard appearance unavailable; using classic",{code:String(error?.code||"query_error").slice(0,20)});
    return "classic";
  }
}
export async function listClientDashboardStyles(db){
  try{
    const result=await db.query(`SELECT c.id::text AS id,c.display_name AS name,COALESCE(a.style,'classic') AS style
      FROM public.portal_clients c LEFT JOIN public.portal_client_dashboard_appearance a ON a.client_id=c.id
      ORDER BY c.display_name,c.id`);
    return {ready:true,clients:result.rows.map(row=>({id:row.id,name:row.name,style:dashboardStyle(row.style)}))};
  }catch(error){
    if(error?.code!=="42P01")throw error;
    const result=await db.query("SELECT id::text AS id,display_name AS name FROM public.portal_clients ORDER BY display_name,id");
    return {ready:false,clients:result.rows.map(row=>({id:row.id,name:row.name,style:"classic"}))};
  }
}
export async function saveClientDashboardStyle(pool,input){
  if(!input||typeof input!=="object"||Array.isArray(input)
    ||Object.keys(input).some(key=>!["clientId","dashboardStyle","expectedStyle"].includes(key))
    ||!validId(input.clientId)||!isDashboardStyle(input.dashboardStyle)||!isDashboardStyle(input.expectedStyle)){
    throw failure("invalid_admin_setting","Choose a valid client and dashboard style.",400);
  }
  const {clientId,dashboardStyle:next,expectedStyle}=input;
  const db=await pool.connect();
  try{
    await db.query("BEGIN");
    // Serialize writes for the same client, including the first preference row.
    if(!(await db.query("SELECT id FROM public.portal_clients WHERE id=$1 FOR UPDATE",[clientId])).rows.length)
      throw failure("client_not_found","The selected client no longer exists.",404);
    const current=dashboardStyle((await db.query("SELECT style FROM public.portal_client_dashboard_appearance WHERE client_id=$1",[clientId])).rows[0]?.style);
    if(current===next){
      await db.query("COMMIT");
      return {clientId,dashboardStyle:current,duplicate:true};
    }
    if(current!==expectedStyle)throw failure("source_revision_changed","Another administrator changed this layout. Reload the settings before saving.",409);
    await db.query(`INSERT INTO public.portal_client_dashboard_appearance(client_id,style)
      VALUES($1,$2) ON CONFLICT(client_id) DO UPDATE SET style=EXCLUDED.style,updated_at=NOW()`,[clientId,next]);
    await db.query("COMMIT");
    return {clientId,dashboardStyle:next};
  }catch(error){
    await db.query("ROLLBACK").catch(()=>{});
    if(error?.code==="42P01")throw failure("setup_required","Dashboard appearance setup is incomplete. Run the approved dashboard appearance migration.",503);
    throw error;
  }finally{db.release();}
}
