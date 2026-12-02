import {load} from "cheerio";
import {OUTPUT_POLICY} from "./assistant-output-format.js";
const tags = new Set("div section article main header footer nav aside h1 h2 h3 h4 h5 h6 p span strong em b i u s small blockquote pre code ul ol li dl dt dd table thead tbody tfoot tr th td caption colgroup col br hr a img figure figcaption style button input label select option textarea details summary".split(" "));
const attrs = new Set(["class","id","title","aria-label","role","colspan","rowspan","width","height"]);
function css(value) { return /url\s*\(|@import|expression\s*\(|behavior\s*:|-moz-binding|\\/i.test(value) ? "" : value.replaceAll("<",""); }
export function sanitizeOutputHtml(html, title) {
  const $ = load(html);
  $("script,iframe,object,embed,svg,math,template,noscript,meta,base,link,title").remove();
  $("*").each((_index, node) => {
    const tag = node.tagName;
    if (["html","head","body"].includes(tag)) return;
    if (!tags.has(tag)) { $(node).replaceWith($(node).contents()); return; }
    for (const [key,value] of Object.entries(node.attribs || {})) {
      const allowed = attrs.has(key)
        || (key === "style")
        || (tag === "a" && key === "href" && /^#[a-z0-9_-]*$/i.test(value))
        || (tag === "img" && key === "alt")
        || (tag === "img" && key === "src" && value.length <= 40000 && /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\s]+$/.test(value))
        || (["input","textarea"].includes(tag) && key === "placeholder")
        || (tag === "input" && key === "type" && ["text","email","password","number","checkbox","radio","date"].includes(value));
      if (!allowed) $(node).removeAttr(key);
      else if (key === "style") $(node).attr(key,css(value));
    }
    if (tag === "style") $(node).text(css($(node).text()));
    if (["input","button","select","textarea"].includes(tag)) $(node).attr("disabled","");
    if (tag === "button") $(node).attr("type","button");
  });
  const styles = $("head style").toArray().map(n => $.html(n)).join("");
  const heading = $("<title>").text(title).prop("outerHTML");
  return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="'
    + OUTPUT_POLICY.replaceAll('"',"&quot;") + '">' + heading
    + '<style>body{margin:0;padding:24px;font-family:system-ui,sans-serif;overflow-wrap:anywhere}*{box-sizing:border-box}img{max-width:100%;height:auto}</style>'
    + styles + "</head><body>" + ($("body").html() || "") + "</body></html>";
}
