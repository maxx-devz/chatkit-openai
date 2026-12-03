import {load} from "cheerio";
import {sanitizeOutputHtml} from "./assistant-output-html.js";
import {adminLayoutBindings,MAX_ADMIN_LAYOUT_LENGTH} from "./admin-report-layout.js";

// Reuse the existing restrictive HTML sanitizer. Model HTML cannot introduce
// SVG, scripts, external requests, active forms or privileged client access.
export function sanitizeAdminReportLayout(raw,content,title){
  if(typeof raw!=="string"||!raw.trim()||raw.length>MAX_ADMIN_LAYOUT_LENGTH)return "";
  const sanitized=sanitizeOutputHtml(raw,title);
  if(sanitized.length>MAX_ADMIN_LAYOUT_LENGTH)return "";
  const bindings=adminLayoutBindings(sanitized,content);
  if(!bindings)return "";
  // Check that each placeholder is a real, empty div in the document body,
  // not just a matching string in a style, comment, or escaped text.
  const $=load(sanitized);
  for(const slot of bindings){
    const nodes=$("body div[id='"+slot.markerId+"']");
    if(nodes.length!==1||nodes[0].children.length||Object.keys(nodes[0].attribs).length!==1)return "";
  }
  return sanitized;
}
