"use client";
import {dashboardAmount,dashboardNumber,dashboardStyle} from "@/lib/client-dashboard-appearance";
import styles from "./dashboard-summary.module.css";

const titles={
  classic:["Monthly overview","Your account at a glance"],
  donut:["Monthly overview","Your account at a glance"],
  bento:["Your monthly snapshot","Budget, time and project activity"],
  compact:["Monthly summary","Account activity for the current billing period"],
  dark:["Account overview","Budget and monthly activity"],
  action:["Your workspace","Manage your budget and pending reviews"],
};
function Icon({name}){
  const paths={
    wallet:"M4 6h15a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h12M21 10h-6a2 2 0 0 0 0 4h6M16 12h.01",
    time:"M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 4v5l3 2",
    review:"M8 5H5v16h14V5h-3M9 3h6v4H9zM9 12h6M9 16h4",
    calendar:"M3 6h18v15H3zM7 3v6M17 3v6M3 11h18",
    arrow:"M4 12h15m-6-6 6 6-6 6",
  };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>;
}
function Header({label,icon,tone="blue"}){
  return <div className={styles.cardHeading}><span>{label}</span><span className={styles.icon} data-tone={tone}><Icon name={icon}/></span></div>;
}
function MetricValue({value,unit}){
  return <strong className={styles.value}>{value}{unit&&value!=="—"&&<small>{unit}</small>}</strong>;
}
const pct=(value,digits=2)=>value===null?"Not available":new Intl.NumberFormat("en-US",{maximumFractionDigits:digits}).format(value)+"%";
function Meter({budget,segmented=false,ring=false}){
  const value=budget.visualPercent;
  const label=budget.percent===null?"Budget utilization unavailable":pct(budget.percent)+" of budget used";
  if(ring)return <div className={styles.ring} role="img" aria-label={label}>
    <svg viewBox="0 0 120 120" aria-hidden="true">
      <circle cx="60" cy="60" r="50" className={styles.ringTrack}/>
      {value!==null&&value>0&&<circle cx="60" cy="60" r="50" pathLength="100" strokeDasharray={value+" "+(100-value)} transform="rotate(-90 60 60)" className={styles.ringFill}/>}
    </svg>
    <span className={styles.ringLabel}><strong>{budget.percent===null?"—":pct(budget.percent,1)}</strong><small>{budget.percent===null?"Unavailable":"Budget used"}</small></span>
  </div>;
  return <div className={styles.meter} data-segmented={segmented?"true":"false"} role="img" aria-label={label}>
    {segmented?Array.from({length:20},(_,i)=><span key={i} className={styles.segment}><i style={{width:(value===null?0:Math.max(0,Math.min(100,value*20-i*100)))+"%"}}/></span>)
      :<span className={styles.track}><i style={{width:(value??0)+"%"}}/></span>}
  </div>;
}
function BudgetDetails({budget,showPercent=true}){
  return <div className={styles.budgetDetails}>
    <span>{dashboardAmount(budget.spent,budget)} <small>used</small></span>
    {showPercent&&<span>{budget.percent===null?"Utilization unavailable":pct(budget.percent)+" used"}</span>}
  </div>;
}
function TimeDetail({time}){
  return <div className={styles.timeDetail}><span>{time.label} <small>{time.detail}</small></span><strong>{dashboardNumber(time.value)}{time.value!==null?" "+time.unit:""}</strong></div>;
}
function BudgetCard({model,layout}){
  const {budget,time}=model;
  const allocationLabel=["monthly","weekly"].includes(budget.recurrence)?budget.recurrence+" allocation":"budget allocation";
  const label=budget.kind==="money"?"Budget remaining":"Hours remaining";
  const nonRecurring=["never","none"].includes(budget.recurrence);
  return <article className={styles.budget} aria-label={label}>
    <Header label={layout==="action"?(budget.recurrence==="monthly"?"Monthly budget balance":"Budget balance"):layout==="donut"?"Budget overview":layout==="dark"?(budget.kind==="money"?"Available balance":label):label} icon="wallet" tone="blue"/>
    <div className={styles.budgetMain}>
      {(layout==="donut"||layout==="dark")&&<Meter budget={budget} ring/>}
      <div className={styles.budgetCopy}>
        {layout==="donut"&&<p className={styles.muted}>{label}</p>}
        <MetricValue value={dashboardAmount(budget.remaining,budget)}/>
        <p className={styles.muted}>{budget.limit===null?"Allocation unavailable":"of "+dashboardAmount(budget.limit,budget)+" "+allocationLabel}</p>
        {layout==="bento"&&<p className={styles.balanceHint}>{budget.availablePercent===null?"Balance percentage unavailable":pct(budget.availablePercent)+" of allocation available"}</p>}
        {(layout==="bento"||layout==="action")&&<Meter budget={budget} segmented={layout==="bento"}/>}
        {layout!=="action"&&layout!=="compact"&&layout!=="classic"&&<BudgetDetails budget={budget} showPercent={layout==="bento"}/>}
      </div>
    </div>
    {layout==="action"&&<dl className={styles.ledger}>
      <div><dt>Budget used</dt><dd>{dashboardAmount(budget.spent,budget)}</dd></div>
      <div><dt>Utilization</dt><dd>{budget.percent===null?"Unavailable":pct(budget.percent)+" used"}</dd></div>
      <div><dt>Next budget reset</dt><dd>{nonRecurring?"Non-recurring":budget.reset||"Not confirmed"}</dd></div>
    </dl>}
    {(layout==="donut"||layout==="dark")&&budget.kind==="money"&&<TimeDetail time={time}/>}
  </article>;
}
function ReviewCard({review,preview=false,layout}){
  const value=review.count===null?"—":(layout==="bento"&&review.count<10?"0":"")+review.count+(review.partial?"+":"");
  const detail=review.count===null?(review.partial?"Review count incomplete":review.status==="loading"||review.status==="waiting"?"Loading workflow…":"Review count unavailable")
    :review.partial?"Known tasks · partial workflow":review.count===0?"No tasks waiting for review":"Tasks waiting for your review";
  const target=review.hasStage?"#client-review":"#project-status";
  const text=review.hasStage?"View review tasks":"View project progress";
  function openReview(){
    const button=document.getElementById("client-review");
    if(review.hasStage&&button?.getAttribute("aria-expanded")==="false")button.click();
  }
  return <article className={styles.review} aria-label="Awaiting client review">
    <Header label={layout==="action"?"Your action center":"Awaiting client review"} icon="review" tone="green"/>
    <MetricValue value={value}/>
    <p className={styles.muted}>{detail}</p>
    {preview?<span className={styles.reviewLink}>{text}<Icon name="arrow"/></span>
      :<a className={styles.reviewLink} href={target} onClick={openReview}>{text}<Icon name="arrow"/></a>}
  </article>;
}
function HoursCard({hoursUsed}){
  return <article className={styles.hours} aria-label="Hours used this month">
    <Header label="Hours used" icon="time"/>
    <MetricValue value={dashboardNumber(hoursUsed)} unit="hrs"/>
    <p className={styles.muted}>This month to date</p>
  </article>;
}
function EstimateCard({time}){
  return <article className={styles.estimate} aria-label={time.label}>
    <Header label={time.label} icon="time" tone="amber"/>
    <MetricValue value={dashboardNumber(time.value)} unit={time.unit}/>
    <p className={styles.muted}>{time.detail}</p>
  </article>;
}
export default function DashboardSummary({layout:requested,model,preview=false}){
  const layout=dashboardStyle(requested),[title,description]=titles[layout],{budget}=model;
  return <div className={styles.host} data-dashboard-style={layout}>
    <div className={styles.summary} data-layout={layout}>
      <header className={styles.header}>
        <div><h2>{title}</h2><p>{description}</p></div>
        <span className={styles.period}><Icon name="calendar"/>{budget.range}</span>
      </header>
      {model.notice&&<p className={styles.notice} role="status">{model.notice}</p>}
      <div className={styles.layout} data-money={budget.kind==="money"?"true":"false"}>
        {layout==="compact"||layout==="classic"?<>
          <HoursCard hoursUsed={model.hoursUsed}/><BudgetCard model={model} layout={layout}/><ReviewCard review={model.review} preview={preview} layout={layout}/>
        </>:layout==="bento"||layout==="action"?<>
          <BudgetCard model={model} layout={layout}/><ReviewCard review={model.review} preview={preview} layout={layout}/><HoursCard hoursUsed={model.hoursUsed}/>
        </>:<>
          <BudgetCard model={model} layout={layout}/><HoursCard hoursUsed={model.hoursUsed}/><ReviewCard review={model.review} preview={preview} layout={layout}/>
        </>}
        {(layout==="bento"||layout==="action")&&budget.kind==="money"&&<EstimateCard time={model.time}/>}
        {layout==="compact"&&<div className={styles.utilization}>
          <div className={styles.budgetDetails}><span>Budget utilization</span><strong>{budget.percent===null?"Unavailable":pct(budget.percent)+" used"}</strong></div>
          <Meter budget={budget}/><div className={styles.budgetDetails}><span>{dashboardAmount(budget.spent,budget)} spent</span></div>
          {budget.kind==="money"&&<TimeDetail time={model.time}/>}
        </div>}
      </div>
      <footer className={styles.footer}><span>{model.trackedLabel}</span>
        {layout!=="action"&&<span>{["never","none"].includes(budget.recurrence)?"Non-recurring budget":budget.reset?"Next reset: "+budget.reset:"Next reset not confirmed"}</span>}
      </footer>
    </div>
  </div>;
}
