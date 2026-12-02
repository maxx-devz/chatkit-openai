import { adminErrorResponse, resolveAdminContext } from "@/lib/admin-data";
import { databasePool } from "@/lib/database";
import { readRecentAiRequests } from "@/lib/usage-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store", "Vary": "Cookie" };

export async function GET(request) {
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
