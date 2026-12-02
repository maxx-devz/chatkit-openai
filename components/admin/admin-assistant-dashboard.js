"use client";
import {forwardRef,useEffect,useImperativeHandle,useMemo,useRef,useState} from "react";
import {Report} from "@/components/ai-assistant/assistant-output-panel";
import {validOutput,isolatedDocument} from "@/lib/assistant-output-format";
import {adminDashboardAction,adminDashboardLayout} from "@/lib/admin-dashboard-view";
import {WidgetIcon} from "./admin-assistant-composer";
import styles from "./admin-assistant-dashboard.module.css";

function Block({output,minimized,closed,expanded,onMinimize,onMaximize,onRestore,onClose,onReopen}){
  const dialog=useRef(null),article=useRef(null);
  useEffect(()=>{
    if(!expanded)return;
    const element=dialog.current,previous=document.activeElement,inline=article.current,overflow=document.body.style.overflow,scrollX=window.scrollX,scrollY=window.scrollY;
    element.showModal();document.body.style.overflow="hidden";
    return()=>{
      if(element.open)element.close();document.body.style.overflow=overflow;
      requestAnimationFrame(()=>{if(previous?.isConnected)previous.focus({preventScroll:true});else if(inline?.isConnected)document.getElementById("admin-maximize-"+output.id)?.focus({preventScroll:true});if(inline?.isConnected)window.scrollTo({left:scrollX,top:scrollY,behavior:"instant"});});
    };
  },[expanded,output.id]);
  const header=full=><header>
    <div className={styles.identity}><WidgetIcon/><h4>{output.title}</h4>{output.needsData&&<span className={styles.dataNotice}>Data needed</span>}</div>
    <div className={styles.controls} aria-label={output.title+" controls"}>
      <button type="button" aria-label={(full?"Minimize ":closed?"Reopen ":minimized?"Expand ":"Minimize ")+output.title}
        onClick={full?()=>{onRestore();if(closed||!minimized)onMinimize();}:closed?onReopen:onMinimize}
        title={full?"Minimize":closed?"Reopen preview":minimized?"Expand":"Minimize"}>{!full&&(closed||minimized)?"+":"−"}</button>
      <button type="button" id={!full?"admin-maximize-"+output.id:undefined} aria-label={(full?"Restore ":"Maximize ")+output.title} onClick={full?onRestore:onMaximize} title={full?"Restore original size":"Maximize"}>{full?"↙":"↗"}</button>
      <button type="button" aria-label={"Close "+output.title} onClick={full?onRestore:onClose} title={full?"Close fullscreen and restore preview":"Close preview"}><WidgetIcon name="close"/></button>
    </div>
  </header>;
  const body=full=><div className={styles.body}>
    {output.kind==="report"?<Report content={output.content} outputId={"admin-"+output.id+(full?"-expanded":"")}/>:<>
      <p className={styles.hint}>Static design preview · Form fields and buttons are for display.</p>
      <iframe sandbox="" referrerPolicy="no-referrer" title={output.title+(full?" maximized preview":" preview")} srcDoc={isolatedDocument(output.content.html)}/>
    </>}
  </div>;
  return <article ref={article} id={"admin-widget-"+output.id} tabIndex={-1} className={styles.block} aria-label={output.title}>
    {header(false)}
    {/* Retain the inline DOM so details, scroll positions and the iframe survive fullscreen. */}
    <div hidden={minimized||closed}>{body(false)}</div>
    {closed&&<div className={styles.closedPreview}><span>Preview closed · Your saved output is kept.</span><button type="button" onClick={onReopen}>Reopen preview</button></div>}
    {expanded&&<dialog ref={dialog} className={styles.dialog} aria-label={output.title+" expanded dashboard"}
      onCancel={event=>{event.preventDefault();onRestore();}} onClick={event=>{if(event.target===event.currentTarget)onRestore();}}>
      {header(true)}{body(true)}
    </dialog>}
  </article>;
}
const AdminAssistantDashboard=forwardRef(function AdminAssistantDashboard({messages,view,onViewChange},ref){
  const outputs=useMemo(()=>messages.filter(message=>message.role==="assistant"&&!message.errorMessage&&!message.paused&&!message.pending&&validOutput(message.dashboard)).map(message=>message.dashboard).slice(-20),[messages]);
  const [expanded,setExpanded]=useState("");
  const layout=adminDashboardLayout(view,outputs),visible=layout.open.map(id=>outputs.find(output=>output.id===id)).filter(Boolean);
  function update(action,id){onViewChange?.(adminDashboardAction(view,outputs,action,id));}
  function reopen(id){
    if(!outputs.some(output=>output.id===id))return;
    update("open",id);
    requestAnimationFrame(()=>{const element=document.getElementById("admin-widget-"+id);element?.scrollIntoView({behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth",block:"start"});element?.focus({preventScroll:true});});
  }
  useImperativeHandle(ref,()=>({open:reopen}));
  if(!outputs.length)return null;
  return <section className={styles.workspace} aria-label="Generated admin dashboard">
    <div className={styles.heading}><div><span>PRIVATE ADMIN WORKSPACE</span><h3>Generated dashboard</h3></div>
      <select aria-label="Open saved admin widget" value="" onChange={event=>reopen(event.target.value)}>
        <option value="">Open saved widget…</option>{outputs.map(output=><option key={output.id} value={output.id}>{output.title}</option>)}
      </select>
    </div>
    <div className={styles.grid}>{visible.map(output=><Block key={output.id} output={output} minimized={layout.minimized.includes(output.id)} closed={layout.closed.includes(output.id)} expanded={expanded===output.id}
      onMinimize={()=>update("minimize",output.id)} onMaximize={()=>setExpanded(output.id)} onRestore={()=>setExpanded("")}
      onClose={()=>update("close",output.id)} onReopen={()=>reopen(output.id)}/>)}</div>
  </section>;
});
export default AdminAssistantDashboard;
