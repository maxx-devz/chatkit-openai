// Shared display-only widget catalogue. No credentials or tenant IDs belong here.
export const ADMIN_WIDGETS = [
  {id:"line",label:"Line chart",detail:"Trends over time",icon:"line",aliases:["line graph","linechart"]},
  {id:"pie",label:"Pie chart",detail:"A share of the total",icon:"pie",aliases:["piechart","donut","doughnut"]},
  {id:"bar",label:"Bar chart",detail:"Compare categories",icon:"bar",aliases:["bar graph","barchart"]},
  {id:"dashboard",label:"Dashboard",detail:"Charts, totals and a summary",icon:"dashboard",aliases:["report","analytics"]},
  {id:"table",label:"Data table",detail:"Rows and columns",icon:"table",aliases:["table","spreadsheet"]},
  {id:"html",label:"Design preview",detail:"A static HTML and CSS draft",icon:"design",aliases:["html","design","preview"]},
];
export const ADMIN_FILE_ACCEPT = ".txt,.md,.csv,.tsv,.json,.pdf,.docx,.xlsx,.png,.jpg,.jpeg,.webp";
export const ADMIN_FILE_MAX = 2 * 1024 * 1024;
export const ADMIN_FILES_TOTAL = 3 * 1024 * 1024;
export function widgetById(id) { return ADMIN_WIDGETS.find(widget=>widget.id===id)||null; }
export function widgetMatches(query="") {
  const key=query.trim().toLowerCase().replace(/[ _-]/g,"");
  return ADMIN_WIDGETS.filter(w=>[w.label,...w.aliases].some(label=>label.toLowerCase().replace(/[ _-]/g,"").includes(key)));
}
const mentionPattern = new RegExp("@("+ADMIN_WIDGETS.map(w=>w.label).join("|")+")(?=$|[\\s.,!?;:)])","gi");
export function widgetMentions(text) {
  return [...String(text).matchAll(mentionPattern)].map(match=>({
    start:match.index,end:match.index+match[0].length,text:match[0],
    widget:ADMIN_WIDGETS.find(w=>w.label.toLowerCase()===match[1].toLowerCase()),
  })).filter(m=>m.start===0||/\s/.test(text[m.start-1]));
}
export function activeWidget(text) { return widgetMentions(text).at(-1)?.widget || null; }
export function mentionQuery(text,caret) {
  const before=text.slice(0,caret),match=/(?:^|\s)@([a-z _-]{0,30})$/i.exec(before);
  return match?{start:caret-match[1].length-1,end:caret,query:match[1]}:null;
}
