import AdminAssistant from "../../../../../components/admin/admin-assistant";
const clients=[{id:"1",slug:"alpha",name:"Alpha Client"},{id:"2",slug:"beta",name:"Beta Client"}];
export default function Page(){return <main style={{padding:12,maxWidth:1250,margin:"0 auto",fontFamily:"Arial,sans-serif"}}><AdminAssistant clients={clients} historyOwnerId="fixture-admin"/></main>;}
