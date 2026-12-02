import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import {DriveSourceError} from "../../lib/drive-source-policy.js";
import {streamWithWorkflow} from "../../lib/chatkit-workflow.js";
import {requestedWebsiteSelector,websiteQuestion} from "../../lib/chatkit-website.js";

test("Client Work chat uses a usable index; an unavailable object does not suppress fallback; General gets no index",async t=>{
  const previous=process.env.BETTER_AUTH_URL;
  process.env.BETTER_AUTH_URL="https://portal.test";
  t.after(()=>{if(previous===undefined) delete process.env.BETTER_AUTH_URL;else process.env.BETTER_AUTH_URL=previous;});
  for(const scenario of ["indexed","unavailable","general","sources_unavailable","sources_unavailable_nonstream","sources_revision","website","website_retry","website_general"]) {
    let indexed=0,live=0,websiteReads=0,historyReads=0,sent;
    const websitePrompt = "i mean tell me and search what is text that using class of .home-faq__title? what it is text";
    const websiteMode = scenario.startsWith("website");
    const general = scenario === "general" || scenario === "website_general";
    const thread = "thr_" + "0".repeat(32);
    const itemId = "message_" + "1".repeat(32);
    const mocks={
      ASSISTANT_INSTRUCTIONS:"Synthetic rules",DriveSourceError,streamWithWorkflow,
      assertTrustedOrigin(){},
      getPortalAiContext:async()=>({clientId:"1",userId:"10",aiEnabled:true,hubstaffProjectUrl:"https://assigned.test",approvedWebsiteUrl:"https://approved.test/"}),
      chatKitThreadId:()=>websiteMode ? thread : null,
      chatKitInputText:()=>websiteMode ? scenario === "website_retry" ? "" : websitePrompt : "What needs approval?",
      requestedWebsiteSelector,websiteQuestion,hubstaffConversationContextRequested:()=>true,
      loadPortalConversationMode:async()=>general ? "general" : "work",
      loadPortalConversationContext:async(client,user,threadId,retried)=>{
        historyReads++;assert.deepEqual([client,user,threadId,retried],["1","10",thread,itemId]);
        return "User: " + websitePrompt;
      },
      sharedDocumentQuery:()=>"",sharedDocumentFollowUp:()=>false,
      serializeChatWithSharedDocuments:data=>JSON.stringify(data),
      lookupWebsiteSelector:async (site,query)=>{
        websiteReads++;assert.equal(site,"https://approved.test/");assert.equal(query.selector,".home-faq__title");
        return {status:"matched",page:site,selector:query.selector,match_count:1,texts:["FAQ"]};
      },
      isReplyRequest:()=>true,readJsonRequest:r=>r.json(),
      loadPreparedSourceContext:async()=>{
        if(scenario.startsWith("sources_"))
          throw new DriveSourceError(scenario==="sources_revision"?"source_revision_changed":"prepared_sources_unavailable",
            "PRIVATE SOURCE DETAILS AND CREDENTIAL DIAGNOSTICS",503);
        return {instructions:"",references:[]};
      },
      hubstaffContextQuery:()=>"approval",hubstaffMetricsRequested:()=>false,
      hubstaffActivityAnalyticsRequested:()=>false,hubstaffCredentialAuditRequested:()=>false,
      hubstaffTaskReferences:()=>[],
      indexedHubstaffSnapshot:async(id,url,options)=>{
        indexed++;assert.equal(id,"1");assert.equal(url,"https://assigned.test");
        assert.equal(options.verifyAccess,true);
        return {binding:scenario==="indexed"?"a".repeat(64):"",snapshot:{available:scenario==="indexed",index:{available:scenario==="indexed"}}};
      },
      loadHubstaffAssistantSnapshot:async()=>{live++;return {available:true};},
      appendPreparedInstructions:a=>a,chatKitBackendUrl:()=>"https://mock.invalid/chatkit",
      signChatKitRequest:()=>({}),withDebuggerTrace:(_r,run)=>run(),debuggerSpan:(_name,run)=>run(),
      fetch:async(_url,options)=>{sent=JSON.parse(options.body);return Response.json({mock:true});},
    };
    const key=randomUUID();globalThis[key]=mocks;
    let route;
    try {
      const source=await readFile(new URL("../../app/api/chatkit/route.js",import.meta.url),"utf8");
      const code=`const {${Object.keys(mocks).join(",")}}=globalThis[${JSON.stringify(key)}];\n`
        +source.replace(/^import[\s\S]*?from [^;]+;\r?\n/gm,"");
      route=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
    } finally {delete globalThis[key];}
    const response=await route.POST(new Request("https://portal.test/api/chatkit",{
      method:"POST",headers:{"x-aoc-client":"1","x-aoc-chat-mode":general?"general":"work",
        ...(scenario.startsWith("sources_") && scenario!=="sources_unavailable_nonstream"?{"x-aoc-workflow":"1"}:{})},
      body:JSON.stringify(scenario==="website_retry"
        ? {type:"threads.retry_after_item",params:{item_id:itemId}}
        : {type:"threads.create"}),
    }));
    if(scenario.startsWith("sources_")) {
      assert.equal(response.status,scenario==="sources_unavailable_nonstream"?503:200);
      const wire=await response.text();
      assert.match(wire,/company guidance/);
      assert.match(wire,scenario==="sources_revision"?/changed while loading/:/administrator/);
      assert.doesNotMatch(wire,/PRIVATE SOURCE|CREDENTIAL|connection was interrupted/);
      assert.equal(indexed,0);assert.equal(live,0);assert.equal(sent,undefined);
      continue;
    }
    assert.equal(response.status,200,scenario);
    if(websiteMode){
      assert.equal(indexed,0);
      assert.equal(live,0);
      assert.equal(websiteReads,general?0:1);
      assert.equal(historyReads,scenario==="website_retry"?1:0);
      assert.deepEqual(sent.website_selector?.texts,general?undefined:["FAQ"]);
      assert.equal(sent.shared_documents,undefined);
      continue;
    }
    assert.equal(indexed,scenario==="general"?0:1,scenario);
    assert.equal(live,scenario==="unavailable"?1:0,scenario);
    assert.equal(Boolean(sent.hubstaff_index_binding),scenario==="indexed",scenario);
    if(scenario==="general") assert.equal(sent.hubstaff,null);
  }
});
