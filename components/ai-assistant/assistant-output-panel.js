"use client";
import {useEffect,useRef,useState} from "react";
import {isolatedDocument,outputCsv,validOutput,OUTPUT_ID} from "@/lib/assistant-output-format";
import {validInteractiveReport} from "@/lib/interactive-report";
import InteractiveReportFrame from "./interactive-report-frame";
import styles from "./assistant-output-panel.module.css";
const colors = ["#1765ca","#7c3aed","#059669","#d97706","#dc2626","#0891b2"];
const valueText = n => n === null ? "Not available" : new Intl.NumberFormat(undefined,{maximumFractionDigits:2}).format(n);
function Table({columns,rows,label}) {
  return <div className={styles.tableWrap}><table><caption>{label}</caption><thead><tr>{columns.map((c,i)=><th key={i} scope="col">{c}</th>)}</tr></thead>
    <tbody>{rows.map((row,i)=><tr key={i}>{row.map((c,j)=><td key={j}>{typeof c === "number" ? valueText(c) : c ?? "Not available"}</td>)}</tr>)}</tbody></table></div>;
}
function downloadCsv(table,title) {
  const url=URL.createObjectURL(new Blob(["\ufeff"+outputCsv(table)],{type:"text/csv;charset=utf-8"}));
  const link=document.createElement("a");link.href=url;link.download=(title.replace(/[^a-z0-9 _-]/gi,"").slice(0,70)||"chart")+".csv";link.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function Chart({chart,index,outputId}) {
  const chartRef=useRef(null),[availableWidth,setAvailableWidth]=useState(760);
  useEffect(()=>{
    const observer=new ResizeObserver(entries=>setAvailableWidth(Math.max(1,Math.floor(entries[0].contentRect.width))));
    if(chartRef.current)observer.observe(chartRef.current);
    return()=>observer.disconnect();
  },[]);
  const left=64,right=24,categoryWidth=132;
  const width=Math.max(availableWidth,left+right+chart.labels.length*categoryWidth);
  const plotWidth=width-left-right;
  const all=chart.series.flatMap(s=>s.values).filter(v=>v!==null);
  const min=Math.min(0,...all),max=Math.max(0,...all),span=max-min||1;
  const x=i=>left+(i+.5)*plotWidth/chart.labels.length;
  const y=v=>240-(v-min)/span*208;
  const table={columns:["Label",...chart.series.map(s=>s.name+(chart.unit?" ("+chart.unit+")":""))],rows:chart.labels.map((label,i)=>[label,...chart.series.map(s=>s.values[i])])};
  const total=chart.type==="donut"?chart.series[0].values.reduce((sum,v)=>sum+(v??0),0):0;
  const offsets=chart.type==="donut"?chart.series[0].values.map((_,i)=>chart.series[0].values.slice(0,i).reduce((sum,v)=>sum+(v??0),0)/total*565.487):[];
  return <section ref={chartRef} className={styles.chart} aria-labelledby={"output-"+outputId+"-chart-"+index}>
    <h5 id={"output-"+outputId+"-chart-"+index}>{chart.title}</h5>
    {!all.length ? <p>No measured values are available.</p> : chart.type==="donut" ?
      total<=0?<p>No positive values to plot. The recorded values are shown in the data table.</p>:
      <div className={styles.donutRow}><svg viewBox="0 0 240 240" role="img" aria-label={chart.title+". Data table follows."}>
        {chart.series[0].values.map((v,i)=>{
          const length=(v??0)/total*565.487;return <circle key={i} cx="120" cy="120" r="90" fill="none" stroke={colors[i%colors.length]} strokeWidth="35"
            strokeDasharray={length+" "+(565.487-length)} strokeDashoffset={-offsets[i]} transform="rotate(-90 120 120)"><title>{chart.labels[i]+": "+valueText(v)}</title></circle>;
        })}
        <text x="120" y="116" textAnchor="middle" className={styles.donutTotal}>{valueText(total)}</text><text x="120" y="140" textAnchor="middle">{chart.unit||"Total"}</text>
      </svg><ul className={styles.legend}>{chart.labels.map((l,i)=><li key={i}><i style={{background:colors[i%colors.length]}}/>{l}: {valueText(chart.series[0].values[i])}</li>)}</ul></div>
      : <><div className={styles.chartScroll} role="region" aria-label={chart.title+" plot; scroll horizontally for more labels"} tabIndex={0}><div className={styles.chartPlot} style={{width}}><svg viewBox={"0 0 "+width+" 260"} role="img" aria-label={chart.title+". "+chart.unit+". Data table follows."}>
        {Array.from({length:5},(_,i)=>min+span*i/4).map((v,i)=><g key={i}><line x1={left} x2={width-24} y1={y(v)} y2={y(v)} stroke="#dbe5f0"/><text x={left-9} y={y(v)+4} textAnchor="end">{new Intl.NumberFormat(undefined,{notation:"compact",maximumFractionDigits:1}).format(v)}</text></g>)}
        <line x1={left} x2={width-24} y1={y(0)} y2={y(0)} stroke="#8294a8"/>
        {chart.series.map((series,s)=>{
          const color=series.color||colors[s%colors.length];
          if(chart.type==="bar")return <g key={s}>{series.values.map((v,i)=>{
            if(v===null)return null;
            const width=plotWidth/chart.labels.length*.72/chart.series.length;
            return <rect key={i} x={x(i)-width*chart.series.length/2+s*width} y={Math.min(y(0),y(v))} width={Math.max(.2,width-1)} height={Math.abs(y(0)-y(v))} fill={color}><title>{chart.labels[i]+" · "+series.name+": "+valueText(v)}</title></rect>;
          })}</g>;
          let connected=false;
          const path=series.values.map((v,i)=>{if(v===null){connected=false;return "";}const p=(connected?"L":"M")+x(i)+","+y(v);connected=true;return p;}).join(" ");
          return <g key={s}><path d={path} fill="none" stroke={color} strokeWidth="3"/>{series.values.map((v,i)=>v===null?null:<circle key={i} cx={x(i)} cy={y(v)} r="3" fill={color}><title>{chart.labels[i]+" · "+series.name+": "+valueText(v)}</title></circle>)}</g>;
        })}
      </svg><div className={styles.axisLabels} style={{marginLeft:left,marginRight:right,gridTemplateColumns:`repeat(${chart.labels.length},minmax(0,1fr))`}}>{chart.labels.map((label,i)=><span key={i}>{label}</span>)}</div></div></div><ul className={styles.legend}>{chart.series.map((s,i)=><li key={i}><i style={{background:s.color||colors[i%colors.length]}}/>{s.name}{chart.unit?" · "+chart.unit:""}</li>)}</ul></>}
    <p className={styles.provenance}>{chart.period} · Source: {chart.source}</p>
    {chart.series.some(s=>s.values.includes(null))&&<p className={styles.hint}>Available values only. Missing observations are excluded from the chart.</p>}
    <details><summary>View chart data</summary><Table {...table} label={chart.title+" — chart data"}/><button type="button" onClick={()=>downloadCsv(table,chart.title)}>Download CSV</button></details>
  </section>;
}
export function Report({content,outputId}) {
  return <>
    {content.summary&&<p className={styles.summary}>{content.summary}</p>}
    {content.metrics.length>0&&<dl className={styles.metrics}>{content.metrics.map((m,i)=><div key={i}><dt>{m.label}</dt><dd>{m.value}</dd>{m.detail&&<p>{m.detail}</p>}</div>)}</dl>}
    <div className={styles.chartGrid}>{content.charts.map((chart,i)=><Chart key={i} chart={chart} index={i} outputId={outputId}/>)}</div>
    {content.sections.map((section,i)=><section className={styles.section} key={i}><h5>{section.heading}</h5><p>{section.body}</p></section>)}
    {content.table&&<section className={styles.section}><Table {...content.table} label="Report data"/><button type="button" onClick={()=>downloadCsv(content.table,"report-data")}>Download table CSV</button></section>}
    {content.notes.length>0&&<aside className={styles.notes} aria-label="Report notes and coverage"><strong>Notes & coverage</strong><ul>{content.notes.map((note,i)=><li key={i}>{note}</li>)}</ul></aside>}
  </>;
}
function ActionIcon({name}) {
  const paths={minimize:"M4 12h16",maximize:"M8 3H3v5M16 3h5v5M21 16v5h-5M8 21H3v-5",
    restore:"M8 3v5H3M16 3v5h5M21 16h-5v5M3 16h5v5",close:"m6 6 12 12M18 6 6 18",chart:"M4 20V10m8 10V4m8 16v-7"};
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>;
}
const MAX_OPEN=4;
function storedLayout(key) {
  try {
    const value=JSON.parse(sessionStorage.getItem(key)||"null");
    if(!value||!Array.isArray(value.open)||!Array.isArray(value.minimized))return null;
    const open=[...new Set(value.open.filter(id=>typeof id==="string"&&OUTPUT_ID.test(id)))].slice(0,MAX_OPEN);
    return {open,minimized:value.minimized.filter(id=>open.includes(id)),collapsed:value.collapsed===true,closed:value.closed===true};
  } catch {return null;}
}
function addBlock(layout,id,replacesId="") {
  const open=layout.open.filter(item=>item!==id&&item!==replacesId);
  return {...layout,open:[id,...open].slice(0,MAX_OPEN),
    minimized:layout.minimized.filter(item=>item!==id&&item!==replacesId),collapsed:false,closed:false};
}
function OutputSkeleton({design}) {
  return <div role="status" className={styles.outputSkeleton} data-output-loading>
    <p>Preparing your saved block...</p>
    <div className={styles.skeletonLayout} aria-hidden="true">
      <span className={styles.skeletonShape+" "+styles.skeletonHeading}/>
      <span className={styles.skeletonShape+" "+styles.skeletonLine}/>
      {!design&&<div className={styles.skeletonMetrics}>{[0,1,2].map(i=><span key={i} className={styles.skeletonShape}/>)}</div>}
      <span className={styles.skeletonShape+" "+(design?styles.skeletonDesign:styles.skeletonChart)}/>
    </div>
  </div>;
}
function DashboardBlock({base,id,metadata,minimized,expanded,focusToken,onMinimize,onMaximize,onRestore,onClose}) {
  const [output,setOutput]=useState(null),[error,setError]=useState(""),[retry,setRetry]=useState(0);
  const [showData,setShowData]=useState(false);
  const card=useRef(null),dialog=useRef(null);
  useEffect(()=>{
    if(minimized||output?.id===id)return;
    const controller=new AbortController();
    fetch(base+"&id="+encodeURIComponent(id),{cache:"no-store",signal:controller.signal}).then(async response=>{
      const data=await response.json();
      if(!response.ok||!validOutput(data.output))throw Error("Output unavailable");
      if(controller.signal.aborted)return;
      setOutput(data.output);setError("");
    }).catch(e=>{if(e.name!=="AbortError")setError("This block could not be loaded. Retry or open another saved block.");});
    return()=>controller.abort();
  },[base,id,minimized,retry,output?.id]);
  useEffect(()=>{
    if(!expanded)return;
    const element=dialog.current,previousOverflow=document.body.style.overflow;
    element.showModal();document.body.style.overflow="hidden";
    return()=>{if(element.open)element.close();document.body.style.overflow=previousOverflow;};
  },[expanded]);
  useEffect(()=>{
    if(!focusToken||!output||minimized||expanded)return;
    card.current?.scrollIntoView({behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth",block:"start"});
    card.current?.focus({preventScroll:true});
  },[focusToken,output,minimized,expanded]);
  const title=output?.title||metadata?.title||"Saved dashboard block";
  const design=(output?.kind||metadata?.kind)==="html";
  const interactive=output?.kind==="report"&&validInteractiveReport(output.content);
  const heading="dashboard-block-"+id;
  const header=full=><header className={styles.blockHeader}>
    <div className={styles.blockIdentity}><span className={styles.blockIcon}><ActionIcon name="chart"/></span>
      <div><span className={styles.blockType}>{design?"Design preview":interactive?"Interactive report":"Report & analytics"}</span><h4 id={heading+(full?"-expanded":"")}>{title}</h4></div></div>
    <div className={styles.controls} role="group" aria-label={title+" controls"}>
      <button type="button" aria-label={(minimized?"Expand ":"Minimize ")+title} title={minimized?"Expand block":"Minimize block"} onClick={onMinimize}><ActionIcon name={minimized?"maximize":"minimize"}/></button>
      <button type="button" aria-label={(full?"Restore ":"Maximize ")+title} title={full?"Restore size":"Maximize block"} onClick={full?onRestore:onMaximize}><ActionIcon name={full?"restore":"maximize"}/></button>
      <button type="button" aria-label={"Close "+title} title="Close block" onClick={onClose}><ActionIcon name="close"/></button>
    </div>
  </header>;
  const body=<div className={styles.blockBody}>
    {error?<div role="alert" className={styles.error}>{error} <button type="button" onClick={()=>{setError("");setRetry(v=>v+1);}}>Retry block</button></div>
      :!output?<OutputSkeleton design={design}/>
      :<>
        {output.kind==="report"?<>
          {interactive&&<div className={styles.reportView} role="group" aria-label="Report view">
            <button type="button" aria-pressed={!showData} onClick={()=>setShowData(false)}>Interactive view</button>
            <button type="button" aria-pressed={showData} onClick={()=>setShowData(true)}>Data &amp; charts</button>
          </div>}
          {interactive&&!showData
            ? <InteractiveReportFrame title={title} content={output.content} className={styles.interactiveFrame} />
            : <Report content={output.content} outputId={id}/>}
        </>:<>
          <p className={styles.hint}>Static design preview. Buttons and form fields are for display.</p>
          <iframe title={title+" \u2014 design preview"} className={styles.preview} sandbox="" referrerPolicy="no-referrer" srcDoc={isolatedDocument(output.content.html)}/>
          <details className={styles.source}><summary>View HTML</summary><pre><code>{output.content.html}</code></pre></details>
        </>}
        <footer className={styles.blockFooter}><span>Saved {new Date(output.createdAt).toLocaleString()}</span>
          <a href={base+"&id="+id+"&download=1"} download>Download {output.kind==="html"?"HTML":"JSON"}</a></footer>
      </>}
  </div>;
  return <>
    <article ref={card} tabIndex={-1} aria-labelledby={heading} data-output-id={id}
      className={styles.block+((design||interactive||output?.content?.charts?.length>1)? " "+styles.wide:"")}>
      {header(false)}
      {!minimized&&(expanded?<p className={styles.hint+" "+styles.expandedNote}>This block is open in the expanded view.</p>:body)}
      {minimized&&<p className={styles.minimizedNote}>Minimized <button type="button" onClick={onMinimize}>Expand block</button></p>}
    </article>
    <dialog ref={dialog} aria-label={title+" \u2014 expanded block"} className={styles.dialog}
      onCancel={event=>{event.preventDefault();onRestore();}} onClose={()=>{if(expanded)onRestore();}}
      onClick={event=>{if(event.target===event.currentTarget)onRestore();}}>
      {expanded&&<div className={styles.dialogContent}>{header(true)}{body}</div>}
    </dialog>
  </>;
}
function Outputs({clientId,threadId,mode,revision,focusRequest}) {
  const [items,setItems]=useState([]),[layout,setLayout]=useState(null),[listError,setListError]=useState("");
  const [hasMore,setHasMore]=useState(false),[expanded,setExpanded]=useState(""),[focus,setFocus]=useState(null),[attempt,setAttempt]=useState(0);
  const seen=useRef(null),consumedFocus=useRef(null),focusSequence=useRef(0);
  const base="/api/assistant-outputs?threadId="+encodeURIComponent(threadId)+"&mode="+mode;
  const storageKey="aoc-dashboard:v1:"+clientId+":"+mode+":"+threadId;
  useEffect(()=>{
    const controller=new AbortController();
    fetch(base,{cache:"no-store",signal:controller.signal}).then(async response=>{
      if(!response.ok)throw Error("Saved blocks unavailable");
      const data=await response.json();if(controller.signal.aborted)return;
      const next=(Array.isArray(data.items)?data.items:[]).filter(item=>OUTPUT_ID.test(item?.id||""));
      const first=seen.current===null,fresh=first?[]:next.filter(item=>!seen.current.has(item.id));
      seen.current=new Set([...(seen.current||[]),...next.map(item=>item.id)]);
      setItems(next);setHasMore(Boolean(data.hasMore));setListError("");
      const wanted=focusRequest&&focusRequest.at!==consumedFocus.current;
      if(wanted)consumedFocus.current=focusRequest.at;
      const initial=first?(storedLayout(storageKey)||{open:next[0]?[next[0].id]:[],minimized:[],collapsed:false,closed:false}):null;
      setLayout(current=>{
        let value=current||initial||{open:[],minimized:[],collapsed:false,closed:false};
        for(const item of [...fresh].reverse())value=addBlock(value,item.id,item.replacesId);
        return wanted?addBlock(value,focusRequest.id):value;
      });
      const target=wanted?focusRequest.id:fresh[0]?.id;
      if(target){setExpanded("");setFocus({id:target,at:++focusSequence.current});}
    }).catch(e=>{if(e.name!=="AbortError")setListError("Saved dashboard blocks could not be loaded.");});
    return()=>controller.abort();
  },[base,revision,focusRequest,storageKey,attempt]);
  useEffect(()=>{
    if(!layout)return;
    try{sessionStorage.setItem(storageKey,JSON.stringify(layout));}catch{/* View state is optional when browser storage is disabled. */}
  },[layout,storageKey]);
  function openBlock(id) {
    if(!OUTPUT_ID.test(id))return;
    setLayout(current=>addBlock(current||{open:[],minimized:[],collapsed:false,closed:false},id));
    setExpanded("");setFocus({id,at:++focusSequence.current});
  }
  function minimize(id) {
    setExpanded("");
    setLayout(current=>({...current,minimized:current.minimized.includes(id)?current.minimized.filter(value=>value!==id):[...current.minimized,id]}));
  }
  function closeBlock(id) {
    setExpanded(value=>value===id?"":value);
    setLayout(current=>({...current,open:current.open.filter(value=>value!==id),minimized:current.minimized.filter(value=>value!==id)}));
  }
  if(!items.length&&!layout?.open.length&&!listError)return null;
  if(layout?.closed)return <div className={styles.launcher}><button type="button" onClick={()=>setLayout(value=>({...value,closed:false}))}><ActionIcon name="chart"/>Open generated dashboard <span>{items.length} saved</span></button></div>;
  return <section className={styles.panel} aria-label="Generated dashboard">
    <header className={styles.header}>
      <div className={styles.identity}><span className={styles.dashboardIcon}><ActionIcon name="chart"/></span><div>
        <span className={styles.eyebrow}>Your AI workspace</span><h3>Generated dashboard <span className={styles.count}>{layout?.open.length||0} open</span></h3>
        <p>Ask in chat to create or update a block.</p></div></div>
      <div className={styles.workspaceControls}>
        <label className={styles.savedLabel}>Open saved block<select aria-label="Open saved block" value="" onChange={event=>openBlock(event.target.value)}>
          <option value="">Choose a saved block</option>{items.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}
        </select></label>
        {layout&&<div className={styles.controls}>
          <button type="button" aria-label={layout.collapsed?"Expand dashboard":"Minimize dashboard"} title={layout.collapsed?"Expand dashboard":"Minimize dashboard"}
            aria-expanded={!layout.collapsed} onClick={()=>{setExpanded("");setLayout(value=>({...value,collapsed:!value.collapsed}));}}><ActionIcon name={layout.collapsed?"maximize":"minimize"}/></button>
          <button type="button" aria-label="Close dashboard" title="Close dashboard" onClick={()=>{setExpanded("");setLayout(value=>({...value,closed:true}));}}><ActionIcon name="close"/></button>
        </div>}
      </div>
    </header>
    {listError&&<p role="alert" className={styles.error}>{listError} <button type="button" onClick={()=>setAttempt(value=>value+1)}>Retry saved blocks</button></p>}
    <div hidden={layout?.collapsed} className={styles.workspaceBody}>
      {layout?.open.length?<div className={styles.grid}>{layout.open.map(id=><DashboardBlock key={id} id={id} base={base}
        metadata={items.find(item=>item.id===id)} minimized={layout.minimized.includes(id)} expanded={expanded===id}
        focusToken={focus?.id===id?focus.at:null} onMinimize={()=>minimize(id)}
        onMaximize={()=>{setLayout(value=>({...value,minimized:value.minimized.filter(item=>item!==id)}));setExpanded(id);}}
        onRestore={()=>setExpanded("")} onClose={()=>closeBlock(id)}/>)}</div>
        :<p className={styles.empty}>No blocks open. Choose a saved block above, or ask the assistant to create one.</p>}
      <p className={styles.workspaceHint}>{hasMore?"The 12 most recent saved blocks are listed. Older blocks can be reopened from their green chat links. ":""}Closing a block keeps its saved content. Up to four blocks can be open together.</p>
    </div>
  </section>;
}
export default function AssistantOutputPanel(props) {
  if(!props.threadId)return null;
  return <Outputs key={String(props.clientId)+":"+props.mode+":"+props.threadId} {...props}/>;
}
