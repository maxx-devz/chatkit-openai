// Admin-only report presentation. Model-authored HTML/CSS is sanitized on the
// server. All data slots below are rendered from the validated report object.
// The caller renders the document ONLY in a sandboxed, no-script iframe.
import {validReport} from "./assistant-output-format.js";

export const MAX_ADMIN_LAYOUT_LENGTH=24000;
const escape=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const number=value=>value===null?"Not available":new Intl.NumberFormat("en-US",{maximumFractionDigits:2}).format(value);
const palette=["#2563eb","#059669","#d97706","#7c3aed","#dc2626","#0891b2"];
const color=(series,index)=>/^#[0-9a-f]{6}$/i.test(series?.color||"")?series.color:palette[index%palette.length];
const marker=id=>'<div id="'+id+'"></div>';
export function adminReportSlots(content){
  const slots=[];
  if(content.summary)slots.push({id:"aoc-summary",type:"summary"});
  content.metrics.forEach((_,index)=>slots.push({id:"aoc-metric-"+index,type:"metric",index}));
  content.charts.forEach((chart,index)=>slots.push({id:"aoc-chart-"+index,type:"chart",index,...(chart.type==="bar"?{alternate:"aoc-horizontal-chart-"+index}:{})}));
  content.sections.forEach((_,index)=>slots.push({id:"aoc-section-"+index,type:"section",index}));
  if(content.table)slots.push({id:"aoc-table",type:"table"});
  if(content.notes.length)slots.push({id:"aoc-notes",type:"notes"});
  return slots;
}
// Validate the exact canonical placeholders emitted by the HTML sanitizer.
// A custom layout must show every nonempty data block exactly once.
export function adminLayoutBindings(html,content){
  if(typeof html!=="string"||!html||html.length>MAX_ADMIN_LAYOUT_LENGTH||!validReport(content))return null;
  const slots=adminReportSlots(content);
  if(!slots.length)return null;
  const bound=[];
  for(const slot of slots){
    const variants=[slot.id,...(slot.alternate?[slot.alternate]:[])];
    const matches=variants.flatMap(id=>Array.from({length:html.split(marker(id)).length-1},()=>id));
    if(matches.length!==1)return null;
    bound.push({...slot,markerId:matches[0]});
  }
  const actual=[...html.matchAll(/\bid="(aoc-(?:summary|metric-\d+|chart-\d+|horizontal-chart-\d+|section-\d+|table|notes))"/g)].map(match=>match[1]);
  if(actual.length!==bound.length||actual.some(id=>!bound.some(slot=>slot.markerId===id)))return null;
  return bound;
}
function tableMarkup(table,caption){
  return '<div class="aoc-table-scroll" tabindex="0" role="region" aria-label="'+escape(caption)+'"><table class="aoc-table"><caption>'+escape(caption)+'</caption><thead><tr>'
    +table.columns.map(c=>'<th scope="col">'+escape(c)+'</th>').join("")+'</tr></thead><tbody>'
    +table.rows.map(row=>'<tr>'+row.map(value=>'<td>'+escape(typeof value==="number"?number(value):value??"Not available")+'</td>').join("")+'</tr>').join("")
    +'</tbody></table></div>';
}
function legend(items){
  return '<ul class="aoc-legend">'+items.map(item=>'<li><span class="aoc-swatch" style="background:'+item.color+'"></span>'+escape(item.label)+'</li>').join("")+'</ul>';
}
function barHorizontal(chart,min,max){
  const span=max-min||1;
  const zero=-min/span*100;
  const rows=chart.labels.map((label,i)=>'<div class="aoc-horizontal-row"><strong>'+escape(label)+'</strong><div>'
    +chart.series.map((series,j)=>{
      const v=series.values[i];
      if(v===null)return '<div class="aoc-horizontal-series"><span>'+escape(series.name)+'</span><span>Not available</span></div>';
      const end=(v-min)/span*100;
      return '<div class="aoc-horizontal-series"><span>'+escape(series.name)+'</span><div class="aoc-horizontal-track"><i style="left:'+Math.min(zero,end)+'%;width:'+Math.abs(end-zero)+'%;background:'+color(series,j)+'"></i></div><b>'+escape(number(v))+'</b></div>';
    }).join("")+'</div></div>').join("");
  return '<div class="aoc-horizontal" role="img" aria-label="'+escape(chart.title+"; horizontal bars. Exact data follows.")+'">'+rows+'</div>';
}
function cartesian(chart,min,max){
  const width=Math.max(520,chart.labels.length*100+88),left=65,right=23,plot=width-left-right;
  const span=max-min||1;
  const x=i=>left+(i+.5)*plot/chart.labels.length;
  const y=value=>242-(value-min)/span*202;
  const ticks=Array.from({length:5},(_,i)=>min+(max-min||1)*i/4).map(v=>
    '<line x1="'+left+'" x2="'+(width-right)+'" y1="'+y(v)+'" y2="'+y(v)+'" stroke="currentColor" opacity=".12"/><text x="'+(left-9)+'" y="'+(y(v)+4)+'" text-anchor="end" fill="currentColor">'+escape(number(v))+'</text>').join("");
  const series=chart.series.map((s,j)=>{
    const paint=color(s,j);
    if(chart.type==="bar"){
      const w=plot/chart.labels.length*.76/chart.series.length;
      return s.values.map((v,i)=>v===null?"":'<rect x="'+(x(i)-w*chart.series.length/2+j*w)+'" y="'+Math.min(y(0),y(v))+'" width="'+Math.max(.2,w-2)+'" height="'+Math.abs(y(0)-y(v))+'" rx="2" fill="'+paint+'"><title>'+escape(chart.labels[i]+" · "+s.name+": "+number(v))+'</title></rect>').join("");
    }
    let connected=false;
    const d=s.values.map((v,i)=>{if(v===null){connected=false;return "";}const p=(connected?"L":"M")+x(i)+","+y(v);connected=true;return p;}).join(" ");
    return '<path d="'+d+'" fill="none" stroke="'+paint+'" stroke-width="3" stroke-linejoin="round"/>'
      +s.values.map((v,i)=>v===null?"":'<circle cx="'+x(i)+'" cy="'+y(v)+'" r="3.5" fill="'+paint+'"><title>'+escape(chart.labels[i]+" · "+s.name+": "+number(v))+'</title></circle>').join("");
  }).join("");
  return '<div class="aoc-plot-scroll" tabindex="0" role="region" aria-label="'+escape(chart.title+" plot")+'"><div class="aoc-plot" style="min-width:'+width+'px">'
    +'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+width+' 260" role="img" aria-label="'+escape(chart.title+"; "+chart.unit+". Exact data follows.")+'">'
    +ticks+'<line x1="'+left+'" x2="'+(width-right)+'" y1="'+y(0)+'" y2="'+y(0)+'" stroke="currentColor" opacity=".45"/>'+series+'</svg>'
    +'<div class="aoc-axis" style="margin-left:'+(left/width*100)+'%;margin-right:'+(right/width*100)+'%;grid-template-columns:repeat('+chart.labels.length+',minmax(0,1fr))">'
    +chart.labels.map(l=>'<span>'+escape(l)+'</span>').join("")+'</div></div></div>';
}
function donut(chart){
  const values=chart.series[0].values,total=values.reduce((sum,v)=>sum+(v??0),0);
  if(total<=0)return '<p>No positive values to plot. See exact data below.</p>';
  let offset=0;
  const segments=values.map((v,i)=>{
    if(v===null||v===0)return "";
    const length=v/total*100;
    const result='<circle cx="100" cy="100" r="76" pathLength="100" fill="none" stroke="'+palette[i%palette.length]+'" stroke-width="27" stroke-dasharray="'+length+' '+(100-length)+'" stroke-dashoffset="'+(-offset)+'" transform="rotate(-90 100 100)"><title>'+escape(chart.labels[i]+": "+number(v))+'</title></circle>';
    offset+=length;return result;
  }).join("");
  return '<div class="aoc-donut"><div class="aoc-ring"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" role="img" aria-label="'+escape(chart.title+" distribution; exact data follows.")+'"><circle cx="100" cy="100" r="76" fill="none" stroke="currentColor" opacity=".1" stroke-width="27"/>'+segments+'</svg><span><strong>'+escape(number(total))+'</strong><small>'+escape(chart.unit||"Total")+'</small></span></div>'
    +legend(chart.labels.map((label,i)=>({label:label+": "+number(values[i]),color:palette[i%palette.length]})))+'</div>';
}
function chartMarkup(chart,horizontal){
  const all=chart.series.flatMap(s=>s.values).filter(v=>v!==null);
  const min=Math.min(0,...all),max=Math.max(0,...all);
  const table={columns:["Label",...chart.series.map(s=>s.name+(chart.unit?" ("+chart.unit+")":""))],rows:chart.labels.map((label,i)=>[label,...chart.series.map(s=>s.values[i])])};
  const plot=!all.length?'<p>No measured values are available.</p>':chart.type==="donut"?donut(chart)
    :horizontal?barHorizontal(chart,min,max):cartesian(chart,min,max);
  return '<figure class="aoc-chart"><figcaption class="aoc-chart-title">'+escape(chart.title)+'</figcaption>'+plot
    +(chart.type!=="donut"?legend(chart.series.map((s,i)=>({label:s.name+(chart.unit?" · "+chart.unit:""),color:color(s,i)}))):"")
    +'<p class="aoc-provenance">'+escape(chart.period+" · Source: "+chart.source)+'</p>'
    +(chart.series.some(s=>s.values.includes(null))?'<p class="aoc-muted">Missing observations are excluded, not treated as zero.</p>':"")
    +'<details class="aoc-chart-data"><summary>View chart data</summary>'+tableMarkup(table,chart.title+" — exact data")+'</details></figure>';
}
function slotMarkup(slot,content){
  if(slot.type==="summary")return '<p class="aoc-summary">'+escape(content.summary)+'</p>';
  if(slot.type==="metric"){const m=content.metrics[slot.index];return '<div class="aoc-metric"><span class="aoc-metric-label">'+escape(m.label)+'</span><strong class="aoc-metric-value">'+escape(m.value)+'</strong>'+(m.detail?'<p class="aoc-muted">'+escape(m.detail)+'</p>':"")+'</div>';}
  if(slot.type==="chart")return chartMarkup(content.charts[slot.index],slot.markerId===slot.alternate);
  if(slot.type==="section"){const s=content.sections[slot.index];return '<section class="aoc-section"><h3>'+escape(s.heading)+'</h3><p>'+escape(s.body)+'</p></section>';}
  if(slot.type==="table")return tableMarkup(content.table,"Report data");
  return '<aside class="aoc-notes" aria-label="Notes and coverage"><strong>Notes &amp; coverage</strong><ul>'+content.notes.map(n=>'<li>'+escape(n)+'</li>').join("")+'</ul></aside>';
}
// Baseline styles for trusted slots. Custom styles can override these within
// the sandbox; exact data and download controls remain available outside it.
const css='<style data-aoc-bindings>body{font:15px/1.55 system-ui,sans-serif} .aoc-summary,.aoc-section p{white-space:pre-wrap;overflow-wrap:anywhere;margin:0} .aoc-metric{display:grid;gap:5px;min-width:0}.aoc-metric-label,.aoc-muted,.aoc-provenance{font-size:13px;opacity:.82;overflow-wrap:anywhere}.aoc-metric-value{font-size:clamp(25px,3vw,42px);line-height:1.15;letter-spacing:-.035em;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.aoc-muted,.aoc-provenance{margin:6px 0}.aoc-chart{margin:0;min-width:0;color:inherit}.aoc-chart-title,.aoc-section h3{font-size:16px;font-weight:700;margin:0 0 12px}.aoc-plot-scroll,.aoc-table-scroll{overflow:auto;max-width:100%;min-width:0}.aoc-plot svg{width:100%;display:block;font-size:12px}.aoc-axis{display:grid;font-size:12px;text-align:center;line-height:1.35}.aoc-axis span{padding:2px 4px;min-width:0;overflow-wrap:anywhere}.aoc-legend{display:flex;flex-wrap:wrap;gap:8px 18px;padding:0;list-style:none;margin:12px 0;font-size:13px}.aoc-legend li{display:flex;align-items:center;gap:7px;overflow-wrap:anywhere;min-width:0}.aoc-swatch{display:inline-block;flex:0 0 10px;height:10px;border-radius:3px}.aoc-donut{display:flex;align-items:center;gap:22px;flex-wrap:wrap}.aoc-donut .aoc-legend{flex:1 1 180px;display:grid}.aoc-ring{position:relative;width:min(100%,230px);aspect-ratio:1}.aoc-ring svg{width:100%;display:block}.aoc-ring>span{position:absolute;inset:24%;display:grid;align-content:center;text-align:center;overflow-wrap:anywhere}.aoc-ring strong{font-size:clamp(20px,2.6vw,28px);line-height:1.2}.aoc-ring small{font-size:12px}.aoc-horizontal{display:grid;gap:14px}.aoc-horizontal-row{display:grid;gap:6px;grid-template-columns:minmax(90px,1fr) minmax(0,3fr)}.aoc-horizontal-row>strong{font-size:13px;overflow-wrap:anywhere}.aoc-horizontal-series{display:flex;align-items:center;gap:8px;font-size:12px}.aoc-horizontal-series>span:first-child{flex:0 1 100px;overflow-wrap:anywhere}.aoc-horizontal-track{flex:1;position:relative;min-width:0;height:12px;border-radius:4px;background:#94a3b833}.aoc-horizontal-track i{position:absolute;height:100%;border-radius:4px}.aoc-horizontal-series b{min-width:38px;text-align:right;font-variant-numeric:tabular-nums}.aoc-table{border-collapse:collapse;width:100%;font-size:13px;text-align:left}.aoc-table caption{text-align:left;font-weight:700;margin-bottom:8px}.aoc-table td,.aoc-table th{padding:9px;border-bottom:1px solid #94a3b84d;overflow-wrap:anywhere;min-width:80px}.aoc-notes{font-size:13px;overflow-wrap:anywhere}.aoc-notes ul{padding-left:20px}.aoc-chart-data summary{cursor:pointer;font-size:13px;font-weight:650;margin:10px 0}.aoc-section{min-width:0} @media(max-width:480px){.aoc-horizontal-row{grid-template-columns:1fr}.aoc-metric-value{font-size:27px}} @media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}</style>';
export function renderAdminReportDocument(content){
  const html=content?.layoutHtml,bindings=adminLayoutBindings(html,content);
  if(!bindings)return null;
  // Insert trusted chart SVG only AFTER the server has removed arbitrary SVG
  // and active content from the authored template. Text is always escaped.
  const rendered=html.replace(/<div id="(aoc-[a-z0-9-]+)"><\/div>/g,(match,id)=>{
    const slot=bindings.find(s=>s.markerId===id);
    return slot?'<div id="'+id+'">'+slotMarkup(slot,content)+'</div>':match;
  });
  return rendered.replace("</title>","</title>"+css);
}
