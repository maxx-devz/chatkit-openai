import {toResponseInputItems} from "openai/lib/responses/ResponseInputItems";
import {redactSensitiveText} from "./sensitive-text.js";
function responseError(code){return Object.assign(new Error("AI response failed"),{code});}
export async function consumeAdminResponse(events,{onDelta,onUsage,onVisual,onTool,knownSecrets=[]}){
 let completed=false,hasText=false,candidate="",output=[];
 const calls=new Map();
 for await(const event of events){
  if(event.response?.usage)onUsage(event.response.usage);
  if(event.type==="error")throw responseError(event.code||event.error?.code);
  if(event.type==="response.failed")throw responseError(event.response?.error?.code);
  if(event.type==="response.incomplete")throw responseError(event.response?.incomplete_details?.reason==="max_output_tokens"?"output_limit":"response_incomplete");
  if(event.type==="response.output_text.delta"&&typeof event.delta==="string"){hasText ||= Boolean(event.delta.trim());candidate+=event.delta;if(candidate.length>100000)throw responseError("output_limit");}
  const collect=item=>{if(item?.type!=="function_call")return;if(typeof item.arguments!=="string"||item.arguments.length>60000)throw responseError("invalid_dashboard");calls.set(JSON.stringify([item.name,item.arguments]),item);};
  if((onVisual||onTool)&&event.type==="response.output_item.done")collect(event.item);
  if(event.type==="response.completed"){completed=true;output=event.response?.output||[];if(onVisual||onTool)output.forEach(collect);}
 }
 if(!completed||(!hasText&&!calls.size))throw responseError("response_incomplete");
 const visual=[...calls.values()].filter(item=>item.name==="render_admin_dashboard"),reads=[...calls.values()].filter(item=>item.name!=="render_admin_dashboard");
 if(visual.length>1||(!onTool&&reads.length)||(!onVisual&&visual.length)||reads.length>3)throw responseError("invalid_dashboard");
 if(reads.length){if(visual.length)throw responseError("invalid_dashboard");for(const item of reads)await onTool(item);}
 else{for(const item of visual)onVisual(item);if(hasText)onDelta(redactSensitiveText(candidate,knownSecrets));}
 return {output:toResponseInputItems(output.length?output:[...calls.values()]),hasReads:reads.length>0};
}
