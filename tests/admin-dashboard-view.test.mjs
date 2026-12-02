import test from "node:test";
import assert from "node:assert/strict";
import {normalizeAdminDashboardView,adminDashboardLayout,adminDashboardAction} from "../lib/admin-dashboard-view.js";
const outputs=Array.from({length:6},(_,i)=>({id:"00000000-0000-4000-8000-"+String(i).padStart(12,"0")}));
test("new conversations open the latest four widgets and older saved widgets can be reopened",()=>{
 const original=adminDashboardLayout(null,outputs);
 assert.deepEqual(original.open,outputs.slice(-4).map(o=>o.id));
 const next=adminDashboardAction(original,outputs,"open",outputs[0].id);
 assert.equal(next.open.length,4);assert.ok(next.open.includes(outputs[0].id));assert.ok(!next.open.includes(outputs[2].id));
});
test("closing and minimizing preserve saved output IDs and restore from serialized history",()=>{
 let view=adminDashboardAction(null,outputs,"minimize",outputs[5].id);
 view=adminDashboardAction(view,outputs,"close",outputs[4].id);
 const restored=adminDashboardLayout(JSON.parse(JSON.stringify(view)),outputs);
 assert.deepEqual(restored.minimized,[outputs[5].id]);assert.deepEqual(restored.closed,[outputs[4].id]);
 assert.deepEqual(restored.known,outputs.map(o=>o.id));
 const reopened=adminDashboardAction(restored,outputs,"open",outputs[4].id);
 assert.equal(reopened.closed.length,0);assert.deepEqual(reopened.minimized,[outputs[5].id]);
});
test("new widgets appear without resetting older minimized state",()=>{
 const previous=adminDashboardAction(null,outputs.slice(0,5),"minimize",outputs[4].id);
 const updated=adminDashboardLayout(previous,outputs);
 assert.ok(updated.open.includes(outputs[5].id));assert.deepEqual(updated.minimized,[outputs[4].id]);
});
test("stored view rejects malformed IDs and cannot refer to another conversation's outputs",()=>{
 assert.equal(normalizeAdminDashboardView([]),null);
 const view=normalizeAdminDashboardView({open:["<script>",outputs[0].id,outputs[0].id],closed:["invalid"],minimized:[outputs[1].id],known:outputs.map(o=>o.id)});
 assert.deepEqual(view.open,[outputs[0].id]);assert.deepEqual(view.closed,[]);
 const scoped=adminDashboardLayout(view,[outputs[3]]);
 assert.deepEqual(scoped.open,[outputs[3].id]);assert.deepEqual(scoped.minimized,[]);
});
