"use client";
import {useEffect,useId,useRef,useState} from "react";
import {ADMIN_WIDGETS,ADMIN_FILE_ACCEPT,ADMIN_FILE_MAX,ADMIN_FILES_TOTAL,activeWidget,mentionQuery,widgetMatches,widgetMentions} from "@/lib/admin-assistant-widgets";
import styles from "./admin-assistant-composer.module.css";

export function WidgetIcon({name="dashboard"}) {
  const paths={plus:"M12 5v14M5 12h14",upload:"M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5",
    line:"M3 20h18M5 15l5-6 4 3 6-8",bar:"M3 20h18M6 16v-5m6 5V4m6 12V8",
    pie:"M11 3a9 9 0 1 0 10 10H11V3zm3 0v7h7a8 8 0 0 0-7-7Z",
    dashboard:"M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z",
    table:"M3 4h18v16H3zM3 9h18M9 4v16M15 4v16",design:"m8 6-6 6 6 6m8-12 6 6-6 6m-3-15-2 18",
    send:"M12 19V5m-6 6 6-6 6 6",chevron:"m9 5 7 7-7 7",back:"m15 5-7 7 7 7",close:"m6 6 12 12M18 6 6 18"};
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]||paths.dashboard}/></svg>;
}
export function WidgetText({text}) {
  const mentions=widgetMentions(text),parts=[];let offset=0;
  for(const mention of mentions){parts.push(text.slice(offset,mention.start));parts.push(<mark className={styles.mention} key={mention.start}>{mention.text}</mark>);offset=mention.end;}
  parts.push(text.slice(offset));return parts;
}
export default function AdminAssistantComposer({value,onChange,onSend,onStop,busy,disabled=false,provider}) {
  const [menu,setMenu]=useState(""),[query,setQuery]=useState(null),[active,setActive]=useState(0);
  const [files,setFiles]=useState([]),[error,setError]=useState("");
  const root=useRef(null),textarea=useRef(null),mirror=useRef(null),plus=useRef(null),fileInput=useRef(null),popup=useRef(null);
  const popupId=useId(),hintId=useId();
  const matches=widgetMatches(query?.query||""),selected=activeWidget(value);
  const accept=provider==="openrouter"?ADMIN_FILE_ACCEPT.split(",").filter(ext=>![".pdf",".docx",".xlsx"].includes(ext)).join(","):ADMIN_FILE_ACCEPT;
  useEffect(()=>{
    const close=event=>{if(!root.current?.contains(event.target))setMenu("");};
    document.addEventListener("pointerdown",close);return()=>document.removeEventListener("pointerdown",close);
  },[]);
  useEffect(()=>{
    if(menu&&menu!=="mentions")popup.current?.querySelector('[role="menuitem"]')?.focus();
  },[menu]);
  function updateMention(text,caret) {
    const next=mentionQuery(text,caret);
    if(next&&!ADMIN_WIDGETS.some(w=>w.label.toLowerCase()===next.query.trim().toLowerCase())){
      setQuery(next);setActive(0);setMenu("mentions");
    } else if(menu==="mentions"){setMenu("");setQuery(null);}
  }
  function choose(widget) {
    const start=menu==="mentions"&&query?query.start:textarea.current.selectionStart;
    const end=menu==="mentions"&&query?query.end:textarea.current.selectionEnd;
    const before=value.slice(0,start),suffix=value.slice(end),token=(before&&!/\s$/.test(before)?" ":"")+"@"+widget.label+" ";
    const next=before+token+suffix;
    if(next.length>12000){setError("The message is too long to add another widget.");return;}
    onChange(next);setMenu("");setQuery(null);setError("");
    requestAnimationFrame(()=>{textarea.current?.focus();textarea.current?.setSelectionRange(start+token.length,start+token.length);});
  }
  function keyDown(event) {
    if(menu==="mentions"){
      if(event.key==="ArrowDown"||event.key==="ArrowUp"){event.preventDefault();setActive(i=>matches.length?(i+(event.key==="ArrowDown"?1:-1)+matches.length)%matches.length:0);return;}
      if((event.key==="Enter"||event.key==="Tab")&&matches.length){event.preventDefault();choose(matches[active]||matches[0]);return;}
    }
    if(event.key==="Escape"&&menu){event.preventDefault();event.stopPropagation();const mentions=menu==="mentions";setMenu("");(mentions?textarea:plus).current?.focus();return;}
    if(event.target===textarea.current&&event.key==="Enter"&&!event.shiftKey&&!event.nativeEvent.isComposing){
      event.preventDefault();root.current?.requestSubmit();
    }
  }
  function menuKey(event){
    const buttons=[...popup.current.querySelectorAll('[role="menuitem"]')],index=buttons.indexOf(document.activeElement);
    if(["ArrowDown","ArrowUp","Home","End"].includes(event.key)){
      event.preventDefault();const next=event.key==="Home"?0:event.key==="End"?buttons.length-1:(index+(event.key==="ArrowDown"?1:-1)+buttons.length)%buttons.length;buttons[next]?.focus();
    }
    if(event.key==="ArrowRight"&&menu==="root"&&document.activeElement?.dataset.widgets){event.preventDefault();setMenu("widgets");}
    if(event.key==="ArrowLeft"&&menu==="widgets"){event.preventDefault();setMenu("root");}
  }
  function addFiles(event) {
    const incoming=[...event.target.files];event.target.value="";
    const next=[...files,...incoming];
    if(next.length>3){setError("Attach up to three files.");return;}
    if(next.some(f=>!f.size||f.size>ADMIN_FILE_MAX)||next.reduce((n,f)=>n+f.size,0)>ADMIN_FILES_TOTAL){setError("Each file must be 2 MB or smaller; 3 MB total.");return;}
    if(incoming.some(f=>!accept.split(",").includes("."+f.name.split(".").pop().toLowerCase()))){setError("Choose a supported file type shown in the upload menu.");return;}
    setFiles(next);setError("");
  }
  function submit(event) {
    event.preventDefault();if(busy||disabled||!value.trim())return;
    if(onSend(value,{attachments:files,widgetType:selected?.id||""})!==false){setFiles([]);setMenu("");setError("");}
  }
  return <form data-admin-assistant-composer className={styles.composer} onSubmit={submit} onKeyDown={keyDown} ref={root} onBlur={event=>{
    if(!event.currentTarget.contains(event.relatedTarget))setMenu("");
  }}>
    <div className={styles.inputShell}>
      {files.length>0&&<ul className={styles.files} aria-label="Attached files">{files.map((file,index)=><li key={index}>
        <WidgetIcon name="upload"/><span title={file.name}>{file.name}</span><small>{Math.ceil(file.size/1024)} KB</small>
        <button type="button" disabled={busy||disabled} onClick={()=>setFiles(current=>current.filter((_,i)=>i!==index))} aria-label={"Remove "+file.name}><WidgetIcon name="close"/></button>
      </li>)}</ul>}
      <div className={styles.editor}>
          <div className={styles.mirror} ref={mirror} aria-hidden="true"><WidgetText text={value}/>{"\n"}</div>
          <textarea ref={textarea} value={value} maxLength={12000} rows={2} disabled={busy||disabled}
            aria-label="Message AOC Admin Assistant" role="combobox" aria-autocomplete="list" aria-expanded={menu==="mentions"}
            aria-controls={popupId} aria-activedescendant={menu==="mentions"&&matches.length?popupId+"-"+active:undefined} aria-describedby={hintId}
            placeholder="Ask anything, or create something with @..." spellCheck={false}
            onChange={event=>{onChange(event.target.value);updateMention(event.target.value,event.target.selectionStart);}}
            onSelect={event=>updateMention(event.currentTarget.value,event.currentTarget.selectionStart)}
            onScroll={event=>{mirror.current.scrollTop=event.currentTarget.scrollTop;mirror.current.scrollLeft=event.currentTarget.scrollLeft;}}/>
        </div>
      <div className={styles.toolbar}>
        <div className={styles.tools}>
          <button className={styles.plus} type="button" aria-label="Add files or widgets" title="Add files or widgets" aria-haspopup="menu" aria-expanded={menu==="root"} aria-controls={popupId} ref={plus} disabled={busy||disabled}
            onClick={()=>setMenu(menu==="root"?"":"root")}><WidgetIcon name="plus"/></button>
          <button className={styles.widgetTrigger+" "+(selected?styles.selectedTool:"")} type="button" aria-label="Choose a dashboard widget" aria-haspopup="menu" aria-expanded={menu==="widgets"} aria-controls={popupId} disabled={busy||disabled}
            onClick={()=>setMenu(menu==="widgets"?"":"widgets")}>{selected?<WidgetIcon name={selected.icon}/>:<span className={styles.widgetAt} aria-hidden="true">@</span>}<span>{selected?selected.label:"Widgets"}</span></button>
        </div>
        <div className={styles.sendTools}><span className={styles.keyboardHint} aria-hidden="true"><kbd>Enter ↵</kbd></span>
          {busy ? (
            <button className={styles.send} type="button" onClick={() => { onStop(); requestAnimationFrame(() => textarea.current?.focus()); }} aria-label="Stop response" title="Stop response">
              <span className={styles.stopIcon} aria-hidden="true" />
            </button>
          ) : (
            <button className={styles.send} type="submit" disabled={disabled || !value.trim()} aria-label="Ask assistant" title="Send message">
              <WidgetIcon name="send" />
            </button>
          )}
        </div>
      </div>
      <p className={styles.srOnly} id={hintId}>Use the plus button for attachments, or type @ to choose a widget. Enter sends your message. Shift+Enter starts a new line.</p>
      {menu&&<div data-admin-assistant-menu className={styles.popup} ref={popup} id={popupId} role={menu==="mentions"?"listbox":"menu"} aria-label={menu==="root"?"Add to your message":"Dashboard widgets"} onKeyDown={menuKey}>
        {menu==="root"?<>
          <p className={styles.menuTitle}>Add to your message</p>
          <button type="button" role="menuitem" onClick={()=>{setMenu("");fileInput.current.click();}}><span className={styles.menuIcon}><WidgetIcon name="upload"/></span><span><strong>Upload files</strong><small>Documents, data and images</small></span></button>
          <button type="button" role="menuitem" data-widgets="true" aria-haspopup="menu" onClick={()=>setMenu("widgets")}><span className={styles.menuIcon}><WidgetIcon/></span><span><strong>Dashboard widgets</strong><small>Charts, tables and design previews</small></span><WidgetIcon name="chevron"/></button>
          <p className={styles.menuHint}>{provider==="openrouter"?"TXT, MD, CSV, TSV, JSON and images":"TXT, MD, CSV, TSV, JSON, PDF, DOCX, XLSX and images"} · Up to 3 files, 2 MB each. Images and documents need a compatible model. Files are sent with your message.</p>
        </>:<>
          {menu==="widgets"?<button className={styles.back} type="button" role="menuitem" onClick={()=>setMenu("root")}><WidgetIcon name="back"/>Back · Dashboard widgets</button>:<p className={styles.menuTitle}>Choose a widget</p>}
          {(menu==="mentions"?matches:ADMIN_WIDGETS).map((widget,index)=><button key={widget.id} type="button" role={menu==="mentions"?"option":"menuitem"} id={popupId+"-"+index}
            aria-selected={menu==="mentions"?active===index:undefined} className={menu==="mentions"&&active===index?styles.active:""}
            onMouseDown={event=>{if(menu==="mentions")event.preventDefault();}} onClick={()=>choose(widget)}>
            <span className={styles.menuIcon}><WidgetIcon name={widget.icon}/></span><span><strong>{widget.label}</strong><small>{widget.detail}</small></span>
          </button>)}
          {menu==="mentions"&&!matches.length&&<p className={styles.menuHint}>No matching widget. Try line, pie, bar, table or design.</p>}
        </>}
      </div>}
    </div>
    <input className={styles.fileInput} tabIndex={-1} aria-hidden="true" type="file" disabled={busy||disabled} multiple accept={accept} ref={fileInput} onChange={addFiles}/>
    {error&&<p className={styles.error} role="alert">{error}</p>}
  </form>;
}
