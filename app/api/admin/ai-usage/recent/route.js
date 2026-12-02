import { withAdminAudit } from "@/lib/admin-audited-handler";
import { adminErrorResponse, resolveAdminContext } from "@/lib/admin-data";
import { databasePool } from "@/lib/database";
import { readRecentAiRequests } from "@/lib/usage-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store", "Vary": "Cookie" };

async function readRecent(request) {
  try {
    await resolveAdminContext(request.headers);
    return Response.json({ rows: await readRecentAiRequests(databasePool) }, { headers });
  } catch (error) {
    if (error?.publicDetails) {
      const response = adminErrorResponse(error);
      for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
      return response;
    }
    return Response.json({ error: "Recent request activity could not be loaded." }, { status: 503, headers });
  }
}

export const GET=withAdminAudit("admin.ai_usage.recent", readRecent);
