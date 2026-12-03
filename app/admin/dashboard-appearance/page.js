import Link from "next/link";
import {headers} from "next/headers";
import {redirect} from "next/navigation";
import {resolveAdminContext} from "@/lib/admin-data";
import {databasePool} from "@/lib/database";
import {listClientDashboardStyles} from "@/lib/client-dashboard-settings";
import AdminShell from "@/components/admin/admin-shell";
import DashboardAppearance from "@/components/admin/dashboard-appearance";
export const dynamic="force-dynamic";
export const metadata={title:"Dashboard appearance | AOC Admin",robots:{index:false,follow:false}};
export default async function DashboardAppearancePage({searchParams}){
  let context;
  try{context=await resolveAdminContext(await headers());}
  catch(error){
    if(error?.publicDetails?.status===401)redirect("/login");
    return <main style={{padding:"3rem"}}><h1>AOC administrator access required</h1><Link href="/admin">Return to AOC Admin</Link></main>;
  }
  let result;
  try{result=await listClientDashboardStyles(databasePool);}
  catch{result={ready:false,clients:[],error:"Dashboard appearance could not be loaded. Reload to try again."};}
  const params=await searchParams;
  return <AdminShell admin={context.admin} active="dashboard-appearance" title="Dashboard Appearance" description="Choose the monthly overview layout for each client.">
    <DashboardAppearance initialData={result} initialClientId={typeof params?.clientId==="string"?params.clientId:""}/>
  </AdminShell>;
}
