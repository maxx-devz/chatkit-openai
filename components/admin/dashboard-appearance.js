"use client";
import {useState} from "react";
import {DASHBOARD_STYLES,DASHBOARD_PREVIEW} from "@/lib/client-dashboard-appearance";
import DashboardSummary from "@/components/portal/dashboard-summary";
import styles from "./dashboard-appearance.module.css";

const devices=[{id:"desktop",label:"Desktop",width:"100%"},{id:"tablet",label:"Tablet",width:"768px"},{id:"mobile",label:"Mobile",width:"375px"}];
function Thumbnail({layout}){
  return <span className={styles.thumbnail} data-thumbnail={layout} aria-hidden="true">
    <i className={styles.miniHeader}/><span className={styles.miniGrid}>
      <i className={styles.miniBudget}><b/><em/></i><i className={styles.miniHours}><b/><em/></i>
      <i className={styles.miniReview}><b/><em/></i><i className={styles.miniExtra}><b/><em/></i>
    </span>
  </span>;
}
export default function DashboardAppearance({initialData,initialClientId=""}){
  const [clients,setClients]=useState(initialData.clients);
  const [clientId,setClientId]=useState(clients.some(client=>client.id===initialClientId)?initialClientId:clients[0]?.id||"");
  const client=clients.find(item=>item.id===clientId);
  const [selected,setSelected]=useState(client?.style||"classic");
  const [device,setDevice]=useState("desktop");
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const [error,setError]=useState(initialData.error||"");
  const [conflict,setConflict]=useState(false);
  const saved=client?.style||"classic";
  const dirty=Boolean(client&&selected!==saved);
  const selectedInfo=DASHBOARD_STYLES.find(item=>item.id===selected);
  function chooseClient(id){
    if(dirty&&!window.confirm("Discard this unsaved layout selection and switch clients?"))return;
    const next=clients.find(item=>item.id===id);
    setClientId(id);setSelected(next?.style||"classic");setNotice("");setError("");setConflict(false);
  }
  async function save(event){
    event.preventDefault();
    if(!client||!dirty||busy||!initialData.ready||conflict)return;
    setBusy(true);setNotice("");setError("");
    try{
      const response=await fetch("/api/admin/dashboard-appearance",{method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",
        body:JSON.stringify({clientId,dashboardStyle:selected,expectedStyle:saved})});
      const result=await response.json().catch(()=>({}));
      if(!response.ok){
        if(response.status===409)setConflict(true);
        throw Error(result.error||"The dashboard style could not be saved.");
      }
      if(result.clientId!==clientId||result.dashboardStyle!==selected)throw Error("Could not confirm the saved style. Reload the settings.");
      setClients(previous=>previous.map(item=>item.id===clientId?{...item,style:result.dashboardStyle}:item));
      setNotice(selectedInfo.name+" is saved for "+client.name+". It appears on the client's next dashboard load.");
      if(response.headers.get("x-aoc-audit-status")==="incomplete")setNotice(previous=>previous+" Activity log completion could not be confirmed.");
    }catch(failure){setError(failure.message||"The dashboard style could not be saved.");}
    finally{setBusy(false);}
  }
  return <div className={styles.page}>
    <section className={styles.settings}>
      <div className={styles.intro}>
        <div><p className={styles.eyebrow}>Client portal · Appearance</p><h2>Make the overview your own</h2><p>Select a layout, inspect the responsive preview, then apply it to a single client. No project data, credits or AI settings are changed.</p></div>
        <label className={styles.clientPicker}>Client account
          <select value={clientId} onChange={event=>chooseClient(event.target.value)} disabled={busy||!clients.length}>
            {!clients.length&&<option value="">No clients available</option>}
            {clients.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <small>Live layout: <strong>{DASHBOARD_STYLES.find(item=>item.id===saved)?.name||"Classic"}</strong></small>
        </label>
      </div>
      {!initialData.ready&&!initialData.error&&<p className={styles.warning} role="status">Style saving is not available yet. Apply the dashboard appearance migration. You can still explore the previews.</p>}
      <form onSubmit={save}>
        <fieldset className={styles.fieldset} disabled={busy}>
          <legend>Dashboard style</legend>
          <div className={styles.choices}>
            {DASHBOARD_STYLES.map(item=><label key={item.id} className={styles.choice} data-selected={selected===item.id?"true":"false"}>
              <input type="radio" name="dashboardStyle" value={item.id} checked={selected===item.id} onChange={()=>{setSelected(item.id);setNotice("");setError("");}}/>
              <Thumbnail layout={item.id}/>
              <span className={styles.choiceTitle}><strong>{item.name}</strong><span className={styles.radioMark}/></span>
              <span className={styles.description}>{item.description}</span>
              <span className={styles.selectionState}>{item.id===saved?"Live":item.id===selected?"Selected":"Preview"}</span>
            </label>)}
          </div>
        </fieldset>
        <div className={styles.actions}>
          <p>{dirty?"Unsaved layout · "+selectedInfo.name:client?"Your selection matches the saved layout.":"Create a client account to save a style."}</p>
          <div><button type="button" className={styles.secondary} disabled={!dirty||busy} onClick={()=>{setSelected(saved);setNotice("");setError("");}}>Discard changes</button>
            <button type="submit" className={styles.primary} disabled={!initialData.ready||!dirty||busy||conflict}>{busy?"Saving…":"Save dashboard style"}</button></div>
        </div>
        {notice&&<p className={styles.success} role="status">{notice}</p>}
        {error&&<p className={styles.error} role="alert">{error} {conflict&&<button type="button" onClick={()=>window.location.reload()}>Reload settings</button>}</p>}
      </form>
    </section>
    <section className={styles.preview} aria-label="Dashboard preview">
      <div className={styles.previewHeader}><div><p className={styles.eyebrow}>Live layout preview</p><h2>{selectedInfo.name}</h2><p>Illustrative values only · not this client's actual figures</p></div>
        <div className={styles.devices} role="group" aria-label="Preview width">
          {devices.map(item=><button key={item.id} type="button" aria-pressed={device===item.id} onClick={()=>setDevice(item.id)}>{item.label}</button>)}
        </div>
      </div>
      <div className={styles.previewStage}><div className={styles.previewWidth} style={{maxWidth:devices.find(item=>item.id===device).width}}>
        <DashboardSummary layout={selected} model={DASHBOARD_PREVIEW} preview/>
      </div></div>
      <p className={styles.previewHint}>{selected==="classic"?"Classic is a schematic preview of the existing three-card layout. ":""}The preview adapts to the available width; open the client dashboard to see the layout with live Hubstaff values.</p>
    </section>
  </div>;
}
