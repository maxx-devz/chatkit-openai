// Presentation-only contract shared by the live dashboard and admin preview.
// Values come from existing, authenticated Hubstaff responses; no new source calls.
export const DASHBOARD_STYLES = Object.freeze([
  {id:"classic",name:"Classic",description:"Existing three-card overview."},
  {id:"donut",name:"Donut",description:"Balanced budget ring and supporting cards."},
  {id:"bento",name:"Bento",description:"Modular cards and a segmented budget meter."},
  {id:"compact",name:"Compact",description:"One space-efficient metrics strip."},
  {id:"dark",name:"Dark",description:"Executive financial overview with a navy surface."},
  {id:"action",name:"Action center",description:"Budget statement alongside pending reviews."},
].map(Object.freeze));
export const DEFAULT_DASHBOARD_STYLE = "classic";
export const isDashboardStyle = value => typeof value==="string" && DASHBOARD_STYLES.some(item=>item.id===value);
export const dashboardStyle = value => isDashboardStyle(value)?value:DEFAULT_DASHBOARD_STYLE;
const known = value => (typeof value==="number" || typeof value==="string" && value.trim()!=="")
  && Number.isFinite(Number(value)) && Number(value)>=0 ? Number(value) : null;
const date = value => {
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const result=new Date(value+"T00:00:00Z");
  return Number.isFinite(result.valueOf())&&result.toISOString().slice(0,10)===value?result:null;
};
const dayFormat=new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"});
const shortDay=new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",timeZone:"UTC"});
const monthFormat=new Intl.DateTimeFormat("en-US",{month:"short",timeZone:"UTC"});
function period(startValue,endValue,recurrence,confirmed){
  const start=date(startValue),end=date(endValue);
  if(!start||!end||start>end)return {label:"Period unavailable",reset:null};
  const sameMonth=start.getUTCFullYear()===end.getUTCFullYear()&&start.getUTCMonth()===end.getUTCMonth();
  const label=sameMonth?monthFormat.format(start)+" "+start.getUTCDate()+" – "+end.getUTCDate()+", "+end.getUTCFullYear()
    :dayFormat.format(start)+" – "+dayFormat.format(end);
  const next=new Date(end);next.setUTCDate(next.getUTCDate()+1);
  return {label,reset:confirmed&&["monthly","weekly"].includes(recurrence)?dayFormat.format(next):null};
}
export function dashboardNumber(value){
  return value===null?"—":new Intl.NumberFormat("en-US",{maximumFractionDigits:2}).format(value);
}
export function dashboardAmount(value,budget){
  if(value===null)return "—";
  if(budget.kind==="hours")return dashboardNumber(value)+" hrs";
  if(/^[A-Z]{3}$/.test(budget.currency||"")){
    try{return new Intl.NumberFormat("en-US",{style:"currency",currency:budget.currency}).format(value);}
    catch{/* Unknown currency: don't assign a symbol. */}
  }
  return dashboardNumber(value)+(budget.currency?" "+budget.currency:" (currency unknown)");
}
export function buildDashboardOverview({data=null,status="unconfigured",projectConfigured=false,workflow=null,workflowStatus="unconfigured"}={}){
  const h=data?.hours||{},c=data?.costBudget||null;
  const hoursUsed=known(h.used),hourLimit=known(h.limit),hourRemaining=known(h.remaining);
  // Money and time allowances are separate. Prefer an available cost balance;
  // if it is unknown, a verified time allowance can still be useful.
  const money=Boolean(c&&(known(c.remaining)!==null||hourRemaining===null));
  const kind=money?"money":"hours";
  const limit=money?known(c.limit):hourLimit;
  const spent=money?known(c.spent):known(h.budgetSpent)??(h.limitSource!=="hubstaff_budget_history"&&hourLimit!==null?hoursUsed:null);
  const remaining=money?known(c.remaining):hourRemaining;
  const recurrence=String(money?c.recurrence||"":h.budgetRecurrence||"").toLowerCase();
  const confirmed=money||h.limitSource==="hubstaff_budget_history";
  const range=period(money?c.periodStart:h.budgetPeriodStart,money?c.periodEnd:h.budgetPeriodEnd,recurrence,confirmed);
  const trackedStart=date(data?.source?.monthStart),trackedEnd=date(data?.source?.monthEnd);
  const trackedLabel=trackedStart&&trackedEnd&&trackedStart<=trackedEnd
    ?"Hours tracked "+shortDay.format(trackedStart)+" – "+dayFormat.format(trackedEnd):"Month-to-date tracked hours";
  const percent=limit!==null&&limit>0&&spent!==null&&Number.isFinite(spent/limit*100)?spent/limit*100:null;
  const availablePercent=limit!==null&&limit>0&&remaining!==null&&Number.isFinite(remaining/limit*100)?remaining/limit*100:null;
  const rateEstimate=money?known(c.remainingHours):null;
  const estimateMinutes=money?known(c.remainingMinutes):null;
  const time=money&&hourRemaining!==null?{value:hourRemaining,unit:"hrs",label:"Hours remaining",detail:"Separate time allowance"}
    :rateEstimate!==null?{value:estimateMinutes!==null&&estimateMinutes<60?estimateMinutes:rateEstimate,
      unit:estimateMinutes!==null&&estimateMinutes<60?"min":"hrs",label:"Estimated time",detail:"At current rates"}
    :{value:null,unit:"hrs",label:money?"Estimated time":"Remaining time",detail:money?"Rate estimate unavailable":"See the time allowance above"};
  const ready=Boolean(workflow?.configured&&Array.isArray(workflow.columns)&&["ready","refreshing"].includes(workflowStatus));
  const reviews=ready?workflow.columns.filter(col=>col?.stage==="review"):[];
  const validCounts=reviews.every(col=>known(col.taskCount)!==null&&Number.isSafeInteger(known(col.taskCount)));
  const sum=reviews.reduce((total,col)=>{const n=known(col.taskCount);return total+(Number.isSafeInteger(n)?n:0);},0);
  const partial=ready&&(!validCounts||!Number.isSafeInteger(sum)||Boolean(workflow?.source?.partial||workflow?.source?.truncated));
  const count=ready&&Number.isSafeInteger(sum)&&(!partial||sum>0)?sum:null;
  const notice=!projectConfigured||status==="unconfigured"?"No Hubstaff project connected."
    :status==="loading"?"Connecting to Hubstaff…":status==="error"?(data?"Showing the last retrieved figures; live refresh failed.":"Hubstaff is temporarily unavailable.")
      :data?.source?.warning?"Some Hubstaff information may be incomplete.":"";
  return {hoursUsed,budget:{kind,currency:money&&typeof c.currency==="string"?c.currency.toUpperCase():"",limit,spent,remaining,percent,
    visualPercent:percent===null?null:Math.max(0,Math.min(100,percent)),availablePercent,recurrence,range:range.label,reset:range.reset},
    time,review:{count,partial,hasStage:reviews.length>0,status:workflowStatus},trackedLabel,notice};
}
// Sample only. This never enters the client data path.
export const DASHBOARD_PREVIEW=Object.freeze(buildDashboardOverview({
  projectConfigured:true,status:"ready",workflowStatus:"ready",
  data:{hours:{used:4.69,remaining:null,limit:null},costBudget:{limit:750,spent:211.15,remaining:538.85,currency:"USD",
    recurrence:"monthly",periodStart:"2026-12-01",periodEnd:"2026-12-31",remainingHours:11.97,remainingMinutes:718},
    source:{monthStart:"2026-12-01",monthEnd:"2026-12-03"}},
  workflow:{configured:true,columns:[{stage:"review",taskCount:6}]},
}));
