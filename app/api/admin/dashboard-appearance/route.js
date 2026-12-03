import {withAdminAudit} from "@/lib/admin-audited-handler";
import {resolveAdminContext,adminErrorResponse} from "@/lib/admin-data";
import {databasePool} from "@/lib/database";
import {assertTrustedOrigin,readJsonRequest,requestSecurityErrorResponse} from "@/lib/request-security";
import {saveClientDashboardStyle} from "@/lib/client-dashboard-settings";
import {noteAdminAuditClient,noteAdminAuditSaved} from "@/lib/admin-audit-context";
export const runtime="nodejs";
export const dynamic="force-dynamic";
async function save(request){
  try{
    assertTrustedOrigin(request.headers);
    await resolveAdminContext(request.headers);
    const result=await saveClientDashboardStyle(databasePool,await readJsonRequest(request,2048));
    noteAdminAuditClient(result.clientId);
    if(!result.duplicate)noteAdminAuditSaved({dashboardStyle:result.dashboardStyle});
    return Response.json(result,{headers:{"Cache-Control":"private, no-store"}});
  }catch(error){
    const response=requestSecurityErrorResponse(error)||adminErrorResponse(error);
    response.headers.set("Cache-Control","private, no-store");
    return response;
  }
}
export const POST=withAdminAudit("admin.dashboard_appearance",save);
