import {withAdminAudit} from "@/lib/admin-audited-handler";
import {resolveAdminContext,adminErrorResponse} from "@/lib/admin-data";
import {loadCompanyHolidays,companyHolidayResponse} from "@/lib/company-holidays";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=30;
async function handleGET(request){
 try{
  await resolveAdminContext(request.headers);
  const snapshot=await loadCompanyHolidays();
  return Response.json(companyHolidayResponse(snapshot,"admin"),{status:snapshot.available?200:503,headers:{"Cache-Control":"private, no-store","Vary":"Cookie","X-Content-Type-Options":"nosniff"}});
 }catch(error){return adminErrorResponse(error);}
}
export const GET=withAdminAudit("admin.company-holidays",handleGET);
