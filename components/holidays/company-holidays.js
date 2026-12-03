"use client";
import {useEffect,useId,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {calendarDate,holidayWhen,holidayDistance,formatHolidayDate,HOLIDAY_TIME_ZONE,validCalendarDate} from "@/lib/company-holidays-policy";
import styles from "./company-holidays.module.css";

function CalendarIcon(){return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 2v4m8-4v4M4 10h16M5 4h14a1 1 0 0 1 1 1v15H4V5a1 1 0 0 1 1-1Z"/><path d="m9 15 2 2 4-4"/></svg>;}
function BellIcon(){return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9a6 6 0 0 1 12 0c0 6 3 7 3 7H3s3-1 3-7m7 12h-2"/></svg>;}
const keyFor=item=>[item.id,item.date,item.name].join(":");
function validData(data){
 try{return data?.available===true&&typeof data.timeZone==="string"&&Boolean(calendarDate(new Date(),data.timeZone))&&validCalendarDate(data.range?.start)&&validCalendarDate(data.range?.stop)&&Array.isArray(data.holidays)&&data.holidays.every(item=>typeof item.id==="string"&&typeof item.name==="string"&&validCalendarDate(item.date))&&(!data.fetchedAt||Number.isFinite(Date.parse(data.fetchedAt)));}catch{return false;}
}
export default function CompanyHolidays({audience="client",notifications=false,scopeKey=""}){
 const [snapshot,setSnapshot]=useState(null),[error,setError]=useState(""),[clock,setClock]=useState(null);
 const [panel,setPanel]=useState(""),[position,setPosition]=useState({top:80,right:12}),[seen,setSeen]=useState([]);
 const root=useRef(null),popover=useRef(null),calendarButton=useRef(null),bellButton=useRef(null),refreshRef=useRef(null);
 const id=useId(),storageKey="aoc-company-holidays-seen-v1:"+scopeKey;
 const endpoint=audience==="admin"?"/api/admin/company-holidays":"/api/client/company-holidays";
 useEffect(()=>{
  let mounted=true,inFlight=false,controller;
  async function refresh(){
   if(inFlight||document.visibilityState==="hidden")return;
   inFlight=true;controller=new AbortController();
   try{
    const response=await fetch(endpoint,{cache:"no-store",credentials:"same-origin",signal:AbortSignal.any([controller.signal,AbortSignal.timeout(25000)])});
    const data=await response.json();
    if(!response.ok||!validData(data))throw Error(data.message||"Holiday dates could not be loaded. Please try again.");
    if(mounted){setSnapshot(data);setError("");setClock(Date.now());}
   }catch(failure){
    if(mounted&&!controller.signal.aborted){setError(failure.message||"Holiday dates could not be loaded.");setSnapshot(null);setClock(Date.now());}
   }finally{inFlight=false;}
  }
  refreshRef.current=refresh;refresh();
  const timer=setInterval(refresh,60000);
  const visible=()=>{if(document.visibilityState==="visible")refresh();};
  document.addEventListener("visibilitychange",visible);window.addEventListener("focus",visible);
  return()=>{mounted=false;controller?.abort();clearInterval(timer);document.removeEventListener("visibilitychange",visible);window.removeEventListener("focus",visible);refreshRef.current=null;};
 },[endpoint]);
 useEffect(()=>{
  let saved=[];try{saved=JSON.parse(localStorage.getItem(storageKey)||"[]");}catch{/* Browser-local read markers are optional. */}
  queueMicrotask(()=>setSeen(Array.isArray(saved)?saved.filter(value=>typeof value==="string").slice(-200):[]));
 },[storageKey]);
 useEffect(()=>{
  if(!panel)return;
  const trigger=panel==="notifications"?bellButton.current:calendarButton.current;
  const update=()=>{const bounds=trigger?.getBoundingClientRect();if(bounds)setPosition({top:Math.max(12,Math.min(bounds.bottom+9,window.innerHeight-160)),right:Math.max(12,Math.min(window.innerWidth-bounds.right,window.innerWidth-Math.min(390,window.innerWidth-24)-12))});};
  update();popover.current?.focus({preventScroll:true});
  const outside=event=>{if(!root.current?.contains(event.target)&&!popover.current?.contains(event.target))setPanel("");};
  const escape=event=>{if(event.key==="Escape"){event.preventDefault();setPanel("");trigger?.focus({preventScroll:true});}};
  document.addEventListener("pointerdown",outside);document.addEventListener("focusin",outside);document.addEventListener("keydown",escape);
  window.addEventListener("resize",update);window.addEventListener("scroll",update,true);
  return()=>{document.removeEventListener("pointerdown",outside);document.removeEventListener("focusin",outside);document.removeEventListener("keydown",escape);window.removeEventListener("resize",update);window.removeEventListener("scroll",update,true);};
 },[panel]);

 useEffect(()=>{
  if(panel!=="notifications"||!snapshot)return;
  const ids=snapshot.holidays.map(keyFor);
  queueMicrotask(()=>setSeen(previous=>{const updated=[...new Set([...previous,...ids])].slice(-200);if(updated.length===previous.length&&updated.every((value,index)=>value===previous[index]))return previous;try{localStorage.setItem(storageKey,JSON.stringify(updated));}catch{/* Read state is optional. */}return updated;}));
 },[snapshot,panel,storageKey]);

 const timeZone=snapshot?.timeZone||HOLIDAY_TIME_ZONE,today=clock!==null?calendarDate(new Date(clock),timeZone):"";
 const items=(snapshot?.holidays||[]).filter(item=>holidayDistance(item.date,today)>=0&&holidayDistance(item.date,today)<=30);
 const unread=items.filter(item=>!seen.includes(keyFor(item))).length;
 const urgent=items.some(item=>holidayDistance(item.date,today)<=1);
 const next=items[0],when=next?holidayWhen(next.date,today):"";
 const label=when==="Today"?"Holiday today":when==="Tomorrow"?"Holiday tomorrow":"AOC holidays";
 function open(which){
  setPanel(current=>current===which?"":which);
  if(which==="notifications"){
   const updated=[...new Set([...seen,...items.map(keyFor)])].slice(-200);setSeen(updated);
   try{localStorage.setItem(storageKey,JSON.stringify(updated));}catch{/* Calendar works without persistent read markers. */}
  }
 }
 const loading=!snapshot&&!error;
 return <div ref={root} className={styles.headerTools}>
  <button ref={calendarButton} type="button" className={styles.calendar} data-urgent={urgent||undefined} title={error?"AOC holiday calendar unavailable":label}
   aria-label={label+(snapshot?", "+items.length+" upcoming":"")} aria-expanded={panel==="calendar"} aria-controls={panel==="calendar"?id:undefined} aria-haspopup="dialog" onClick={()=>open("calendar")}>
   <CalendarIcon/><span>{label}</span>{snapshot&&<b>{items.length}</b>}
   <svg className={styles.calendarChevron} viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
  </button>
  {notifications&&<button ref={bellButton} type="button" className={styles.bell} aria-label={"Holiday notifications"+(unread?", "+unread+" unread":"")} aria-expanded={panel==="notifications"} aria-controls={panel==="notifications"?id:undefined} aria-haspopup="dialog" onClick={()=>open("notifications")}>
   <BellIcon/>{unread>0&&<b>{unread>9?"9+":unread}</b>}
  </button>}
  {panel&&createPortal(<section ref={popover} id={id} role="dialog" aria-label={panel==="notifications"?"Holiday notifications":"Upcoming AOC holidays"} tabIndex={-1} className={styles.panel}
   style={{top:position.top,right:position.right,maxHeight:"calc(100dvh - "+(position.top+12)+"px)"}}>
   <header className={styles.panelHeading}><span className={styles.panelIcon}>{panel==="notifications"?<BellIcon/>:<CalendarIcon/>}</span><div><h2>{panel==="notifications"?"Holiday notifications":"Upcoming AOC holidays"}</h2><p>Today through 30 days ahead</p></div>
    <button type="button" className={styles.close} aria-label="Close holiday panel" onClick={()=>{setPanel("");(panel==="notifications"?bellButton:calendarButton).current?.focus();}}>&times;</button></header>
   <div className={styles.content}>
    {loading?<p role="status" className={styles.empty}>Loading AOC holidays...</p>:error?<div role="status" className={styles.failure}><strong>Calendar temporarily unavailable</strong><p>{error}</p><button type="button" onClick={()=>refreshRef.current?.()}>Try again</button></div>:<>
     <p className={styles.range}>{formatHolidayDate(snapshot.range.start)} &ndash; {formatHolidayDate(snapshot.range.stop)}<span>Asia/Manila &middot; All-day dates</span></p>
     {snapshot.partial&&<p className={styles.notice}>Some holiday records could not be included. This list is incomplete.</p>}
     {items.length?<ul className={styles.list}>{items.map(item=><li key={keyFor(item)}>
      <span className={styles.dateTile}><b>{new Intl.DateTimeFormat("en-US",{month:"short",timeZone:"UTC"}).format(new Date(item.date+"T12:00:00Z"))}</b><strong>{Number(item.date.slice(-2))}</strong></span>
      <div><strong>{item.name}</strong><time dateTime={item.date}>{formatHolidayDate(item.date)}</time></div>
      <span className={styles.when} data-urgent={holidayDistance(item.date,today)<=1||undefined}>{holidayWhen(item.date,today)}</span>
     </li>)}</ul>:<p className={styles.empty}>{snapshot.partial?"No holidays have been confirmed in the available records.":"No AOC holidays are listed in the next 30 days."}</p>}
     <p className={styles.footnote}>Keep these dates in mind when planning project work.</p>
    </>}
   </div>
   <footer className={styles.panelFooter}>{snapshot?.fetchedAt&&<span>Checked {new Intl.DateTimeFormat("en-US",{hour:"numeric",minute:"2-digit",timeZone:"Asia/Manila"}).format(new Date(snapshot.fetchedAt))} &middot; Asia/Manila</span>}
    {audience==="admin"&&snapshot?.scheduleUrl&&<a href={snapshot.scheduleUrl} target="_blank" rel="noreferrer">Open Hubstaff calendar &nearr;</a>}
    {snapshot&&<button type="button" onClick={()=>refreshRef.current?.()}>Refresh</button>}
   </footer>
  </section>,document.body)}
 </div>;
}
