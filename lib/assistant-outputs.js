import "server-only";
import {OUTPUT_ID, OUTPUT_PATH, validOutput} from "./assistant-output-format.js";
import {sanitizeOutputHtml} from "./assistant-output-html.js";
function issue(message,status=400) { return Object.assign(new Error(message),{publicDetails:{message,status,code:"assistant_output_error"}}); }
export async function readAssistantOutputs(db,context,{threadId,mode="work",id=""}) {
  if (!context.aiEnabled) throw issue("Assistant access is paused.",403);
  if (!/^thr_[a-f0-9]{32}$/i.test(threadId || "") || !["work","general"].includes(mode) || (id && !OUTPUT_ID.test(id))) {
    throw issue("Invalid conversation or output.");
  }
  // Scope is always resolved by application auth, never client-controlled IDs.
  const result = await db.query(
    "SELECT " + (id ? "i.data #> $4::text[] AS output" :
      "(i.data #> $4::text[]) - 'content' AS output") +
    " FROM portal_chatkit_items i JOIN portal_chatkit_threads t ON t.client_id=i.client_id AND t.user_id=i.user_id AND t.id=i.thread_id" +
    " WHERE i.client_id=$1 AND i.user_id=$2 AND i.thread_id=$3 AND t.chat_mode=$5" +
    " AND i.data->>'type'='widget' AND i.data #>> '{widget,children,2,onClickAction,type}'='show_visual_output'" +
    " AND ($6='' OR i.data #>> '{widget,children,2,onClickAction,payload,output,id}'=$6)" +
    " ORDER BY i.sequence DESC LIMIT " + (id ? "1" : "13"),
    [context.clientId,context.userId,threadId,OUTPUT_PATH,mode,id]);
  if (id) {
    let output = result.rows[0]?.output;
    if (typeof output?.content === "string") {
      try { output = {...output,content:output.content.length<=180000 ? JSON.parse(output.content) : null}; }
      catch { throw issue("Output not found or no longer available.",404); }
    }
    if (!validOutput(output)) throw issue("Output not found or no longer available.",404);
    if (output.kind === "html") output.content = {html:sanitizeOutputHtml(output.content.html,output.title)};
    return {output};
  }
  const items = result.rows.slice(0,12).map(row => row.output).filter(output =>
    output?.version === 1 && OUTPUT_ID.test(output.id) && typeof output.title === "string" && output.title.length <= 200
    && ["report","html"].includes(output.kind) && Number.isFinite(Date.parse(output.createdAt)))
    .map(({id,title,kind,createdAt,replacesId})=>({id,title,kind,createdAt,...(OUTPUT_ID.test(replacesId||"")?{replacesId}:{})}));
  return {items,hasMore:result.rows.length > 12};
}
