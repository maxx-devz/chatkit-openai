import test from "node:test";
import assert from "node:assert/strict";

import {
  isReplyFetch,
  isReplyRequest,
  observeWorkflowStream,
  streamWithWorkflow,
  workflowMarker,
} from "../lib/chatkit-workflow.js";
import { createClientAiWorkflowStore } from "../components/portal/client-ai-workflow-store.js";

const encoder = new TextEncoder();

test("only reply operations start the client workflow", async () => {
  assert.equal(isReplyRequest({ type: "threads.create" }), true);
  assert.equal(isReplyRequest({ type: "threads.add_user_message" }), true);
  assert.equal(isReplyRequest({ type: "threads.retry_after_item" }), true);
  assert.equal(isReplyRequest({ type: "threads.list" }), false);
  assert.equal(await isReplyFetch("/api/chatkit", { body: JSON.stringify({ type: "threads.create" }) }), true);
  assert.equal(await isReplyFetch(new Request("https://example.test/api/chatkit", {
    method: "POST", body: JSON.stringify({ type: "threads.list" }),
  })), false);
});

test("workflow markers arrive before the backend while ChatKit bytes remain unchanged", async () => {
  let release;
  const backend = new Promise((resolve) => { release = resolve; });
  const response = streamWithWorkflow(async (send) => {
    send("hubstaff");
    await backend;
    send("backend");
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"type":"thread.item.done","item":{"type":"assistant_message"}}\n\n'));
        controller.close();
      },
    }), { headers: { "Content-Type": "text/event-stream" } });
  });
  const reader = response.body.getReader();
  const first = await reader.read();
  const second = await reader.read();
  assert.equal(new TextDecoder().decode(first.value), workflowMarker("access"));
  assert.equal(new TextDecoder().decode(second.value), workflowMarker("hubstaff"));
  release();
  const remaining = [];
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    remaining.push(new TextDecoder().decode(chunk.value));
  }
  assert.equal(remaining.join(""), `${workflowMarker("backend")}data: {"type":"thread.item.done","item":{"type":"assistant_message"}}\n\n`);
});

test("client observes markers split across chunks without changing the SSE reply", async () => {
  const wire = `${workflowMarker("access")}${workflowMarker("backend")}data: {"type":"thread.item.done"}\n\n`;
  const parts = [wire.slice(0, 8), wire.slice(8, 29), wire.slice(29)];
  const response = new Response(new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part));
      controller.close();
    },
  }), { headers: { "Content-Type": "text/event-stream" } });
  const stages = [];
  const observed = observeWorkflowStream(response, (stage) => stages.push(stage));
  assert.equal(await observed.text(), wire);
  assert.deepEqual(stages, ["access", "backend"]);
});

test("waiting ends on visible output, not metadata, reasoning, or empty placeholders", async () => {
  const event = (type, data) => "data: " + JSON.stringify({ type, ...data }) + "\r\n\r\n";
  const prelude = workflowMarker("ready")
    + workflowMarker("stream")
    + event("thread.created")
    + event("thread.item.added", { item: { type: "workflow", workflow: { type: "reasoning" } } })
    + event("thread.item.added", { item: { type: "assistant_message", content: [] } })
    + event("thread.item.updated", { update: { type: "assistant_message.content_part.added", content: { text: "" } } })
    + event("thread.item.updated", { update: { type: "assistant_message.content_part.text_delta", delta: " " } });
  const output = event("thread.item.updated", { update: { type: "assistant_message.content_part.text_delta", delta: "Here is your reply." } });
  const suffix = event("thread.item.done", { item: { type: "assistant_message", content: [{ text: "Here is your reply." }] } });
  const parts = [prelude, output.slice(0, 47), output.slice(47, -3), output.slice(-3), suffix];
  const response = streamWithWorkflow(async () => new Response(new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part));
      controller.close();
    },
  }), { headers: { "Content-Type": "text/event-stream" } }));
  const stages = [];
  const reader = observeWorkflowStream(response, (stage) => stages.push(stage)).body.getReader();
  const decoder = new TextDecoder();
  let wire = "";
  for (const part of [workflowMarker("access"), ...parts]) {
    const { value } = await reader.read();
    assert.equal(decoder.decode(value), part);
    wire += part;
    assert.deepEqual(stages, wire.endsWith(output) || wire.endsWith(suffix)
      ? ["access", "ready", "stream"]
      : wire.includes(prelude) ? ["access", "ready"] : ["access"]);
  }
  assert.equal((await reader.read()).done, true);
});

test("a visible generated widget can also finish waiting", async () => {
  const wire = 'data: {"type":"thread.item.done","item":{"type":"widget","widget":{"type":"Card"}}}\n\n';
  const stages = [];
  const response = new Response(wire, { headers: { "Content-Type": "text/event-stream" } });
  assert.equal(await observeWorkflowStream(response, (stage) => stages.push(stage)).text(), wire);
  assert.deepEqual(stages, ["stream"]);
});

test("a failed backend becomes a ChatKit-compatible stream error", async () => {
  const response = streamWithWorkflow(async () => Response.json({ error: "Assistant unavailable" }, { status: 503 }));
  const wire = await response.text();
  assert.match(wire, /^: aoc-workflow access\n\n/);
  assert.match(wire, /"type":"error"/);
  assert.match(wire, /Assistant unavailable/);
});

test("workflow state ignores stale stages when a new prompt begins", () => {
  const workflow = createClientAiWorkflowStore();
  const first = workflow.start("work");
  workflow.advance(first, "hubstaff");
  const second = workflow.start("general");
  workflow.advance(first, "backend");
  workflow.advance(second, "backend");
  assert.deepEqual(workflow.getSnapshot().steps, ["sending", "backend"]);
  assert.equal(workflow.getSnapshot().mode, "general");
  workflow.finish(first);
  assert.equal(workflow.getSnapshot().closing, false);
  workflow.finish(second);
  assert.equal(workflow.getSnapshot().closing, true);
});

test("split preparation errors reach the portal before ChatKit reads the unchanged bytes", async () => {
  const message='The assistant needs an administrator to restore its company guidance connection.';
  const wire=workflowMarker('access')+'data: '+JSON.stringify({type:'error',message,allow_retry:true})+'\r\n\r\n';
  const errors=[],stages=[];
  const response=new Response(new ReadableStream({start(controller){
    for(let n=0;n<wire.length;n+=17)controller.enqueue(encoder.encode(wire.slice(n,n+17)));
    controller.close();
  }}),{headers:{'Content-Type':'text/event-stream'}});
  const observed=observeWorkflowStream(response,stage=>stages.push(stage),error=>errors.push(error));
  const reader=observed.body.getReader();let result='';
  while(true){const {done,value}=await reader.read();if(done)break;const chunk=new TextDecoder().decode(value);result+=chunk;
    if(result.includes('"allow_retry":true}\r\n'))assert.deepEqual(errors,[message]);
  }
  assert.equal(result,wire);assert.deepEqual(errors,[message]);assert.deepEqual(stages,['access']);
});

test("oversized lines cannot forge error notifications; UI observers cannot corrupt the stream", async () => {
  const fake='data: '+JSON.stringify({type:'error',message:'not an independent event'});
  const valid='data: '+JSON.stringify({type:'error',message:'Safe preparation failure'})+'\n\n';
  const parts=['data: '+ 'x'.repeat(9000),fake+'\n',valid];
  const errors=[];
  const response=new Response(new ReadableStream({start(controller){for(const part of parts)controller.enqueue(encoder.encode(part));controller.close();}}),{headers:{'Content-Type':'text/event-stream'}});
  const observed=observeWorkflowStream(response,()=>{},message=>{errors.push(message);throw Error('UI observer failed');});
  assert.equal(await observed.text(),parts.join(''));
  assert.deepEqual(errors,['Safe preparation failure']);
});

test("a late ChatKit error still reaches the portal after the first text delta", async () => {
  const output = 'data: {"type":"thread.item.updated","update":{"type":"assistant_message.content_part.text_delta","delta":"A partial reply"}}\n\n';
  const error = 'data: {"type":"error","message":"The assistant could not finish this reply.","allow_retry":true}\n\n';
  const response = new Response(output + output + error, { headers: { "Content-Type": "text/event-stream" } });
  const stages = [];
  const errors = [];
  const observed = observeWorkflowStream(response, (stage) => stages.push(stage), (message) => errors.push(message));
  assert.equal(await observed.text(), output + output + error);
  assert.deepEqual(stages, ["stream"]);
  assert.deepEqual(errors, ["The assistant could not finish this reply."]);
});
