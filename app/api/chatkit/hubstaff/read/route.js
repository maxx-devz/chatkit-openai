import {databasePool} from "@/lib/database";
import {handleHubstaffRead} from "@/lib/hubstaff-assistant-read";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=60;
export async function POST(request) {return handleHubstaffRead(request,{pool:databasePool});}
