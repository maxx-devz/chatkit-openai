import {OUTPUT_ID} from "./assistant-output-format.js";
const ids=(value,max=20)=>Array.isArray(value)?[...new Set(value.filter(id=>typeof id==="string"&&OUTPUT_ID.test(id)))].slice(-max):[];
export function normalizeAdminDashboardView(value){
  if(!value||typeof value!=="object"||Array.isArray(value))return null;
  return {open:ids(value.open,4),minimized:ids(value.minimized),closed:ids(value.closed),known:ids(value.known)};
}
export function adminDashboardLayout(value,outputs){
  const available=outputs.map(output=>output.id),view=normalizeAdminDashboardView(value);
  if(!view)return {open:available.slice(-4),minimized:[],closed:[],known:available};
  const fresh=available.filter(id=>!view.known.includes(id));
  const open=[...view.open.filter(id=>available.includes(id)),...fresh].slice(-4);
  return {open:open.length?open:available.slice(-4),
    minimized:view.minimized.filter(id=>available.includes(id)),closed:view.closed.filter(id=>available.includes(id)),known:available};
}
export function adminDashboardAction(value,outputs,action,id){
  const view=adminDashboardLayout(value,outputs);
  if(!outputs.some(output=>output.id===id))return view;
  const without=list=>list.filter(item=>item!==id);
  if(action==="open")return {...view,open:[...without(view.open),id].slice(-4),minimized:without(view.minimized),closed:without(view.closed)};
  if(action==="close")return {...view,closed:[...without(view.closed),id],minimized:without(view.minimized)};
  if(action==="minimize")return {...view,closed:without(view.closed),minimized:view.minimized.includes(id)?without(view.minimized):[...view.minimized,id]};
  return view;
}
