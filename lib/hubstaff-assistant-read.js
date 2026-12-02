import "server-only";
import {readJsonRequest} from "./request-security.js";
import {readCommand,verifyHubstaffRead} from "./hubstaff-read-protocol.js";
import {readHubstaffProjectData} from "./hubstaff-project-read.js";
export async function handleHubstaffRead(request,{pool,read=readHubstaffProjectData,secret=process.env.CHATKIT_BACKEND_SECRET,now=Date.now()}={}) {
  const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
  const reply=(value,status=200)=>Response.json(value,{status,headers});
  try {
    if(Number(request.headers.get("content-length"))>16000||!request.body)return reply({available:false,code:"invalid_body"},413);
    const reader=request.body.getReader(),chunks=[];let length=0;
    try {
      while(true) {
        const part=await reader.read();if(part.done)break;
        length+=part.value.byteLength;
        if(length>16000){await reader.cancel();return reply({available:false,code:"request_too_large"},413);}
        chunks.push(Buffer.from(part.value));
      }
    } finally {reader.releaseLock();}
    const body=Buffer.concat(chunks);
    if(!verifyHubstaffRead(Buffer.from(body),request.headers,secret,now))return reply({available:false,code:"unauthorized"},401);
    // Reuse the bounded JSON validator after signature verification of the exact bytes.
    const input=await readJsonRequest(new Request(request.url,{method:"POST",headers:{"Content-Type":"application/json"},body}),16000);
    const command=readCommand(input);
    const {rows}=await pool.query(`SELECT c.hubstaff_project_url,c.hubstaff_tracking_project_id,c.hubstaff_monthly_hours_limit
      FROM portal_clients c JOIN portal_memberships m ON m.client_id=c.id
      WHERE c.id=$1 AND m.user_id=$2 AND c.portal_enabled=TRUE AND c.ai_enabled=TRUE
        AND m.is_active=TRUE AND m.role IN ('member','client_admin','aoc_admin')`,[command.clientId,command.userId]);
    const client=rows[0];
    if(!client||!client.hubstaff_project_url?.trim()||client.hubstaff_project_url.trim()!==command.projectUrl)
      return reply({available:false,code:"project_access_changed",message:"The assigned project or your access changed. Reload the portal."},403);
    return reply(await read(client,command,{signal:AbortSignal.any([request.signal,AbortSignal.timeout(35000)])}));
  } catch(error) {
    const status=error.status===400||error.status===413||error.status===415?error.status:503;
    return reply({available:false,code:status===400?"invalid_read":"project_read_unavailable",
      message:status===400?"Use a supported project read and a valid bounded date range.":"The requested project information could not be read. Try again or narrow the date range."},status);
  }
}
