import { databasePool } from "@/lib/database";
import { handlePortalSourceRead } from "@/lib/portal-source-read";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request) {
  return handlePortalSourceRead(request, { pool: databasePool });
}
