import {resolvePortalContext,portalErrorResponse} from "@/lib/portal-data";
import {loadCompanyHolidays,companyHolidayResponse} from "@/lib/company-holidays";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=30;
export async function GET(request){
 try{
  await resolvePortalContext(request.headers);
  const snapshot=await loadCompanyHolidays();
  return Response.json(companyHolidayResponse(snapshot,"client"),{status:snapshot.available?200:503,headers:{"Cache-Control":"private, no-store","Vary":"Cookie","X-Content-Type-Options":"nosniff"}});
 }catch(error){return portalErrorResponse(error);}
}
