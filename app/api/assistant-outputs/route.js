import {databasePool} from "@/lib/database";
import {getPortalAiContext, portalErrorResponse} from "@/lib/portal-data";
import {readAssistantOutputs} from "@/lib/assistant-outputs";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = {"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
export async function GET(request) {
  try {
    const context = await getPortalAiContext(request.headers);
    const query = new URL(request.url).searchParams;
    const result = await readAssistantOutputs(databasePool,context,{
      threadId:query.get("threadId"),mode:query.get("mode") || "work",id:query.get("id") || "",
    });
    if (query.get("download") === "1" && result.output) {
      const {output} = result;
      const html = output.kind === "html";
      const filename = (output.title.replace(/[^a-z0-9 _-]/gi,"").slice(0,70) || "generated-output") + (html ? ".html" : ".json");
      return new Response(html ? output.content.html : JSON.stringify(output,null,2),{headers:{
        ...headers,"Content-Type":html ? "text/html; charset=utf-8" : "application/json; charset=utf-8",
        "Content-Disposition":'attachment; filename="' + filename + '"',
        "Content-Security-Policy":"default-src 'none'; sandbox",
      }});
    }
    return Response.json(result,{headers});
  } catch (error) {
    const response = portalErrorResponse(error);
    Object.entries(headers).forEach(([key,value])=>response.headers.set(key,value));
    return response;
  }
}
