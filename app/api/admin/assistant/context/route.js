import { withAdminAudit } from "@/lib/admin-audited-handler";
import { adminErrorResponse } from "@/lib/admin-data";
import { loadAdminAssistantBootstrap } from "@/lib/admin-operational-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function bootstrap(request) {
  try {
    return Response.json(await loadAdminAssistantBootstrap(request.headers),
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return adminErrorResponse(error); }
}

export const GET=withAdminAudit("admin.assistant_context", bootstrap);
