import { withAdminAudit } from "@/lib/admin-audited-handler";
import { adminErrorResponse, loadAdminDashboard } from "@/lib/admin-data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function bootstrap(request) {
  try {
    const dashboard = await loadAdminDashboard(request.headers);
    return Response.json({ admin: { id: dashboard.admin.id, name: dashboard.admin.name },
      clients: dashboard.clients.map(({ id, slug, name }) => ({ id, slug, name })) },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return adminErrorResponse(error); }
}

export const GET = withAdminAudit("admin.assistant_context", bootstrap);
