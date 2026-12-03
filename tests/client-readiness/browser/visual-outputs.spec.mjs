import {test,expect} from "@playwright/test";
import { interactiveOutput } from "../../interactive-report-fixture.mjs";
const thread="thr_"+"a".repeat(32),other="thr_"+"b".repeat(32);
const reportId="40cc95ac-79a3-4f62-bac7-c28de16e2e0a",htmlId="4ae2fd04-7031-44f4-abaa-45ab58d1bc34";
const report={version:1,id:reportId,title:"Monthly work report",kind:"report",createdAt:"2026-12-01T00:00:00Z",content:{
  summary:"This example uses synthetic data only.",metrics:[{label:"Recorded hours",value:"12.5",detail:"Partial example dataset"}],
  sections:[{heading:"Next step",body:"Review the work awaiting your feedback."}],notes:["Missing observations remain unavailable."],
  table:{columns:["Category","Hours"],rows:[["SEO",0],["Development",12.5],["Unavailable",null]]},
  charts:[
    {type:"bar",title:"Hours by category",labels:["SEO","Development and Quality Assurance","Unavailable"],series:[{name:"Hours",values:[0,12.5,null],color:""}],unit:"hours",source:"Synthetic fixture data",period:"November 2026"},
    {type:"line",title:"Weekly trend",labels:["Week 1","Week 2","Week 3"],series:[{name:"Hours",values:[5,null,7.5],color:""}],unit:"hours",source:"Synthetic fixture data",period:"November 2026"},
    {type:"donut",title:"Work distribution",labels:["SEO","Development"],series:[{name:"Hours",values:[0,12.5],color:""}],unit:"hours",source:"Synthetic fixture data",period:"November 2026"}
  ]}};
const html={version:1,id:htmlId,title:"Store landing page design",kind:"html",createdAt:"2026-12-01T00:05:00Z",content:{html:'<style>body{font-family:system-ui;background:#eff6ff;padding:28px}h1{color:#1765ca}.hero{padding:30px;border:1px solid #c3dafa;border-radius:14px;background:white}</style><section class="hero"><h1>Your next great round</h1><p>Static store design preview.</p><button disabled>Shop the collection</button></section><script>document.body.dataset.executed="yes"</script><img src="https://outside.invalid/track.png">'}};
async function fixture(page,{empty=false,holdReport=false,output=report}={}) {
  let releaseReport=()=>{};
  const reportGate=holdReport?new Promise(resolve=>{releaseReport=resolve;}):null;
  const state={items:empty?[]:[output],hidden:[],replies:0,egress:0,delayReport:false,releaseReport};
  await page.route("https://outside.invalid/**",route=>{state.egress++;return route.abort();});
  await page.route("https://cdn.platform.openai.com/**",route=>route.fulfill({contentType:"application/javascript",body:
    'if(!customElements.get("openai-chatkit"))customElements.define("openai-chatkit",class extends HTMLElement{setOptions(options){this.options=options;if(!this.querySelector("textarea")){this.innerHTML=\'<div role="region" aria-label="Connected assistant"><label>Your message<textarea></textarea></label><button>Complete fixture response</button></div>\';this.querySelector("button").onclick=()=>{this.dispatchEvent(new CustomEvent("chatkit.response.start"));this.dispatchEvent(new CustomEvent("chatkit.response.end"));};}if(!this.announced){this.announced=true;setTimeout(()=>this.dispatchEvent(new CustomEvent("chatkit.ready")),100);}}async setThreadId(threadId){this.dispatchEvent(new CustomEvent("chatkit.thread.change",{detail:{threadId}}));}});'}));
  await page.route("**/api/**",async route=>{
    const url=new URL(route.request().url());
    if(url.pathname==="/api/ai-access")return route.fulfill({json:{ai:{enabled:true,uploadsEnabled:false}}});
    if(url.pathname==="/api/conversations")return route.fulfill({json:{conversations:[{id:thread,title:"Report conversation",createdAt:"2026-12-01",messageCount:2},{id:other,title:"Another conversation",createdAt:"2026-12-01",messageCount:2}]}});
    if(url.pathname==="/api/assistant-outputs"){
      if(url.searchParams.get("threadId")!==thread||url.searchParams.get("mode")!=="work")return route.fulfill({json:{items:[]}});
      const id=url.searchParams.get("id");
      if(id){
        const output=[...state.items,...state.hidden].find(item=>item.id===id);
        if(reportGate&&id===reportId)await reportGate;
        if(state.delayReport&&id===reportId)await new Promise(resolve=>setTimeout(resolve,1500));
        return output?route.fulfill({json:{output}}):route.fulfill({status:404,json:{error:"Unavailable"}});
      }
      return route.fulfill({json:{items:state.items.map(({id,title,kind,createdAt,replacesId})=>({id,title,kind,createdAt,replacesId}))}});
    }
    if(url.pathname==="/api/chatkit")state.replies++;
    return route.fulfill({json:{ok:true}});
  });
  await page.goto("/visual-outputs");
  await expect(page.getByRole("region",{name:"Connected assistant"})).toBeVisible();
  await expect(page.locator("[data-chat-empty-scroll-space]")).toBeAttached();
  await page.getByRole("button",{name:/^Report conversation/}).click();
  return state;
}
test("saved reports appear above the intact chat with charts, source periods, accessible tables and CSV",async({page})=>{
  const state=await fixture(page);
  const panel=page.getByRole("region",{name:"Generated dashboard"});
  await expect(panel.getByRole("heading",{name:"Monthly work report"})).toBeVisible();
  await expect(panel.getByRole("img")).toHaveCount(3);
  const plot=panel.getByRole("region",{name:"Hours by category plot; scroll horizontally for more labels"});
  await expect(plot.getByText("Development and Quality Assurance",{exact:true})).toBeVisible();
  expect(await plot.evaluate(el=>el.scrollWidth>=el.clientWidth)).toBe(true);
  await expect(panel.getByText("November 2026 · Source: Synthetic fixture data")).toHaveCount(3);
  await panel.getByText("View chart data",{exact:true}).first().click();
  await expect(panel.getByRole("table",{name:"Hours by category — chart data"})).toBeVisible();
  await expect(panel.getByRole("table",{name:"Hours by category — chart data"}).getByText("Not available",{exact:true})).toBeVisible();
  const download=page.waitForEvent("download");await panel.getByRole("button",{name:"Download CSV",exact:true}).first().click();expect((await download).suggestedFilename()).toBe("Hours by category.csv");
  const chat=await page.locator("#assistant-chat").boundingBox(),output=await panel.boundingBox();
  expect(output.y+output.height).toBeLessThanOrEqual(chat.y);
  await page.screenshot({path:test.info().outputPath("generated-report.png"),fullPage:true});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
  expect(state.replies).toBe(0);
});
test("a completed response automatically reveals the new isolated HTML preview without any extra AI request",async({page})=>{
  const state=await fixture(page);
  await expect(page.getByRole("heading",{name:"Monthly work report"})).toBeVisible();
  state.items=[html,report];
  await page.getByRole("button",{name:"Complete fixture response"}).click();
  await expect(page.getByRole("heading",{name:"Store landing page design"})).toBeVisible();
  const iframe=page.getByTitle("Store landing page design — design preview");await expect(iframe).toHaveAttribute("sandbox","");
  const frame=page.frameLocator('iframe[title="Store landing page design — design preview"]');
  await expect(frame.getByRole("heading",{name:"Your next great round"})).toBeVisible();
  expect(await frame.locator("body").getAttribute("data-executed")).toBeNull();
  expect(state.egress).toBe(0);
  await page.screenshot({path:test.info().outputPath("generated-design.png"),fullPage:true});
  await page.getByLabel("Open saved block").selectOption(reportId);
  await expect(page.getByRole("heading",{name:"Monthly work report"})).toBeVisible();
  expect(state.replies).toBe(0);
});
test("outputs remain tied to the selected conversation and mode, including after reload",async({page})=>{
  const state=await fixture(page);
  await expect(page.getByRole("heading",{name:"Monthly work report"})).toBeVisible();
  await page.getByRole("button",{name:/^Another conversation/}).click();
  await expect(page.getByRole("region",{name:"Generated dashboard"})).toHaveCount(0);
  await page.getByRole("button",{name:/^Report conversation/}).click();
  await expect(page.getByRole("heading",{name:"Monthly work report"})).toBeVisible();
  await page.reload();await page.getByRole("button",{name:/^Report conversation/}).click();
  await expect(page.getByRole("heading",{name:"Monthly work report"})).toBeVisible();
  await page.getByRole("button",{name:"General chat",exact:true}).click();
  await expect(page.getByRole("region",{name:"Generated dashboard"})).toHaveCount(0);
  expect(state.replies).toBe(0);
});
test("there is no extra output panel until a conversation actually has a generated output",async({page})=>{
  const state=await fixture(page,{empty:true});
  await expect(page.getByRole("region",{name:"Generated dashboard"})).toHaveCount(0);
  state.items=[report];await page.getByRole("button",{name:"Complete fixture response"}).click();
  await expect(page.getByRole("heading",{name:"Monthly work report"})).toBeVisible();
  await page.getByRole("button",{name:"Minimize dashboard"}).click();
  await expect(page.getByRole("heading",{name:"Monthly work report"})).toBeHidden();
  await page.getByRole("button",{name:"Expand dashboard"}).click();
  await expect(page.getByRole("heading",{name:"Monthly work report"})).toBeVisible();
  expect(state.replies).toBe(0);
});

test("a saved widget can reopen an older output outside the recent dropdown without leaking into another conversation",async({page})=>{
  const state=await fixture(page);await expect(page.getByRole("heading",{name:"Monthly work report"})).toBeVisible();
  await page.evaluate(()=>window.scrollTo({top:0,behavior:"instant"}));
  await page.evaluate(id=>document.querySelector("openai-chatkit").options.widgets.onAction({type:"show_visual_output",payload:{output:{id}}}),reportId);
  await expect.poll(()=>page.evaluate(()=>document.activeElement?.getAttribute("data-output-id"))).toBe(reportId);
  state.items=[html];state.hidden=[report];await page.getByRole("button",{name:"Complete fixture response"}).click();
  await expect(page.getByRole("heading",{name:"Store landing page design"})).toBeVisible();
  await page.evaluate(id=>document.querySelector("openai-chatkit").options.widgets.onAction({type:"show_visual_output",payload:{output:{id}}}),reportId);
  await expect(page.getByRole("heading",{name:"Monthly work report"})).toBeVisible();await expect(page.locator('article[data-output-id="'+reportId+'"]')).toBeVisible();
  await page.getByRole("button",{name:/^Another conversation/}).click();await expect(page.getByRole("region",{name:"Generated dashboard"})).toHaveCount(0);
  expect(state.replies).toBe(0);
});

test("each dashboard block can minimize, maximize with keyboard focus, restore and close without AI calls",async({page})=>{
  const state=await fixture(page),card=page.locator('article[data-output-id="'+reportId+'"]');
  await expect(card.getByRole("img")).toHaveCount(3);
  await card.getByRole("button",{name:"Minimize Monthly work report",exact:true}).click();
  await expect(card.getByRole("img")).toHaveCount(0);
  await card.getByRole("button",{name:"Expand Monthly work report",exact:true}).click();
  await expect(card.getByRole("img")).toHaveCount(3);
  await card.getByRole("button",{name:"Maximize Monthly work report",exact:true}).click();
  const dialog=page.getByRole("dialog",{name:"Monthly work report \u2014 expanded block"});
  await expect(dialog).toBeVisible();await expect(dialog.getByRole("img")).toHaveCount(3);
  for(let i=0;i<6;i++){await page.keyboard.press("Tab");expect(await dialog.evaluate(node=>node.contains(document.activeElement))).toBe(true);}
  await page.screenshot({path:test.info().outputPath("dashboard-maximized.png"),fullPage:true});
  await page.keyboard.press("Escape");await expect(dialog).not.toBeVisible();
  await expect(card.getByRole("button",{name:"Maximize Monthly work report",exact:true})).toBeFocused();
  await card.getByRole("button",{name:"Close Monthly work report",exact:true}).click();
  await expect(card).toHaveCount(0);
  await page.getByLabel("Open saved block").selectOption(reportId);await expect(card.getByRole("img")).toHaveCount(3);
  expect(state.replies).toBe(0);
});

test("closed and minimized view state survives reload; a chat reference reopens the matching block",async({page})=>{
  const state=await fixture(page),card=page.locator('article[data-output-id="'+reportId+'"]');
  await card.getByRole("button",{name:"Minimize Monthly work report",exact:true}).click();
  await page.reload();await page.getByRole("button",{name:/^Report conversation/}).click();
  await expect(card.getByText("Minimized",{exact:false})).toBeVisible();await expect(card.getByRole("img")).toHaveCount(0);
  await page.getByRole("button",{name:"Close dashboard",exact:true}).click();
  await expect(page.getByRole("region",{name:"Generated dashboard"})).toHaveCount(0);
  await page.reload();await page.getByRole("button",{name:/^Report conversation/}).click();
  await expect(page.getByRole("button",{name:/Open generated dashboard/})).toBeVisible();
  await page.evaluate(id=>document.querySelector("openai-chatkit").options.widgets.onAction({type:"show_visual_output",payload:{output:{id}}}),reportId);
  await expect(card.getByRole("img")).toHaveCount(3);
  await expect.poll(()=>page.evaluate(()=>document.activeElement?.getAttribute("data-output-id"))).toBe(reportId);
  expect(state.replies).toBe(0);
});

test("a requested block revision replaces the open card and preserves the earlier saved version",async({page})=>{
  const state=await fixture(page),updatedId="f871cc44-0774-47b3-b147-29e72ee1e27b";
  const updated={...report,id:updatedId,title:"Updated work report",createdAt:"2026-12-01T01:00:00Z",replacesId:reportId,
    content:{...report.content,charts:report.content.charts.map(c=>({...c,title:c.title+" updated"}))}};
  state.items=[updated,report];await page.getByRole("button",{name:"Complete fixture response"}).click();
  await expect(page.locator('article[data-output-id="'+updatedId+'"]')).toBeVisible();
  await expect(page.locator('article[data-output-id="'+reportId+'"]')).toHaveCount(0);
  await page.getByLabel("Open saved block").selectOption(reportId);
  await expect(page.locator('article[data-output-id="'+reportId+'"]')).toBeVisible();
  const ids=await page.locator('[id^="output-"][id*="-chart-"]').evaluateAll(nodes=>nodes.map(node=>node.id));
  expect(ids.length).toBe(6);expect(new Set(ids).size).toBe(6);
  await page.screenshot({path:test.info().outputPath("dashboard-multiple-blocks.png"),fullPage:true});
  expect(state.replies).toBe(0);
});

test("only four blocks open together and older blocks remain recoverable without a full history download",async({page})=>{
  const state=await fixture(page);
  const newer=[1,2,3,4,5].map(n=>({...report,id:"00000000-0000-4000-8000-"+String(n).padStart(12,"0"),title:"Analysis block "+n,createdAt:"2026-12-01T0"+n+":00:00Z"}));
  state.items=[...newer,report];await page.getByRole("button",{name:"Complete fixture response"}).click();
  await expect(page.locator("article[data-output-id]")).toHaveCount(4);
  await expect(page.locator('article[data-output-id="'+reportId+'"]')).toHaveCount(0);
  await page.getByLabel("Open saved block").selectOption(reportId);
  await expect(page.locator('article[data-output-id="'+reportId+'"]')).toBeVisible();
  await expect(page.locator("article[data-output-id]")).toHaveCount(4);
  expect(state.replies).toBe(0);
});


test("a single saved block loads at full width with a reduced-motion-aware skeleton",async({page})=>{
  await page.emulateMedia({reducedMotion:"no-preference"});
  const state=await fixture(page,{holdReport:true});
  const card=page.locator('article[data-output-id="'+reportId+'"]');
  const loading=card.locator("[data-output-loading]");
  try {
    await expect(loading).toHaveAttribute("role","status");
    await expect(loading).toContainText("Preparing your saved block...");
    expect(await card.evaluate(el=>{
      const grid=el.parentElement,style=getComputedStyle(grid);
      return Math.abs(el.getBoundingClientRect().width-(grid.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)));
    })).toBeLessThan(2);
    const shape=loading.locator('[aria-hidden="true"] > span').first();
    expect(await shape.evaluate(el=>getComputedStyle(el,"::after").animationName)).not.toBe("none");
    await page.emulateMedia({reducedMotion:"reduce"});
    expect(await shape.evaluate(el=>getComputedStyle(el,"::after").animationName)).toBe("none");
  } finally {state.releaseReport();}
  await expect(loading).toHaveCount(0);
  await expect(card.getByRole("img")).toHaveCount(3);
  expect(state.replies).toBe(0);
});

test("unused new-chat space and opt-in page-scroll mode allow normal document scrolling",async({page},info)=>{
  const state=await fixture(page,{empty:true});
  await page.getByRole("button",{name:"Start a new conversation"}).click();
  await page.evaluate(()=>{
    const before=document.createElement("div"),after=document.createElement("div");
    for(const el of [before,after]){el.style.height="1200px";el.setAttribute("aria-hidden","true");}
    document.body.prepend(before);document.body.append(after);
    document.getElementById("assistant-chat").parentElement.style.setProperty("--assistant-panel-height","950px");
  });
  const toggle=page.getByRole("button",{name:"Scroll page",exact:true});
  const frame=page.locator("[data-chat-frame]");
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-pressed","false");
  async function wheelBothWays(target){
    await target.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
    const box=await target.boundingBox(),height=await page.evaluate(()=>innerHeight);
    const x=box.x+box.width/2,y=Math.max(30,Math.min(height-160,box.y+box.height/2));
    await page.mouse.move(x,y);
    const start=await page.evaluate(()=>scrollY);
    await page.mouse.wheel(0,100);
    await expect.poll(()=>page.evaluate(()=>scrollY)).toBeGreaterThan(start);
    const lower=await page.evaluate(()=>scrollY);
    await page.mouse.wheel(0,-100);
    await expect.poll(()=>page.evaluate(()=>scrollY)).toBeLessThan(lower);
  }
  if(info.project.name==="desktop"){
    const empty=page.locator("[data-chat-empty-scroll-space]");
    await expect(empty).toBeVisible();
    await wheelBothWays(empty);
  }
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed","true");
  await expect(frame).toHaveAttribute("inert","");
  const resume=page.getByRole("button",{name:"Resume chat",exact:true});
  await expect(resume).toBeVisible();
  await wheelBothWays(resume);
  await page.keyboard.press("Escape");
  await expect(toggle).toHaveAttribute("aria-pressed","false");
  await expect(frame).not.toHaveAttribute("inert","");
  await expect(resume).toHaveCount(0);
  await expect(page.getByRole("region",{name:"Connected assistant"})).toBeVisible();
  expect(state.replies).toBe(0);
});

test("interactive client report filters and recalculates locally while its sandbox denies portal and network access", async ({page}) => {
  const output = structuredClone(interactiveOutput);
  output.content.layoutHtml += [
    '<script>document.body.dataset.modelScript="executed"</script>',
    '<img src="https://outside.invalid/asset" onerror="document.body.dataset.modelScript=2">',
    '<style>@import "https://outside.invalid/style";</style>',
    '<iframe src="/api/interactive-sandbox-test"></iframe>',
    '<meta http-equiv="refresh" content="0;url=https://outside.invalid/navigation">',
    '<a href="https://outside.invalid/link" target="_top">Untrusted navigation</a>',
    '<form action="/api/interactive-sandbox-test"><input name="test"><button>Submit form</button></form>',
    '<svg><foreignObject><iframe src="https://outside.invalid/svg"></iframe></foreignObject></svg>',
  ].join("");
  const state = await fixture(page, { output });
  let internalRequests = 0;
  await page.route("**/api/interactive-sandbox-test", route => { internalRequests++; return route.abort(); });
  await page.evaluate(() => {
    document.cookie = "fixture_private_cookie=admin-only; path=/";
    localStorage.setItem("fixture_private_storage", "parent-only");
  });
  const iframe = page.getByTitle("Interactive fixture interactive report");
  await expect(iframe).toHaveAttribute("sandbox", "allow-scripts");
  const frame = iframe.contentFrame();
  await expect(frame.getByRole("heading", { name: "Work activity dashboard" })).toBeVisible();
  await expect(frame.getByLabel("Filtered hours")).toHaveText("18 hours");
  await expect(frame.locator(".report-designed")).toHaveCSS("display", "grid");
  await expect(frame.locator('svg[aria-label="Authored decoration"] circle')).toHaveCount(1);
  await frame.locator("summary").filter({ hasText: "Contributor" }).click();
  await frame.getByRole("radio", { name: "Alex" }).check();
  await expect(frame.getByLabel("Filtered hours")).toHaveText("12 hours");
  await frame.getByRole("button", { name: "Last saved day" }).click();
  await expect(frame.getByLabel("Filtered hours")).toHaveText("10 hours");
  await frame.getByText("Calculation inputs", { exact: true }).click();
  await expect(frame.getByLabel("Adjusted hours")).toHaveText("5 hours");
  await frame.getByRole("slider", { name: "Share percent" }).focus();
  await page.keyboard.press("End");
  await expect(frame.getByLabel("Adjusted hours")).toHaveText("10 hours");
  await frame.getByRole("group", { name: "Filtered activity chart type" }).getByRole("button", { name: "Donut" }).click();
  await expect(frame.getByRole("img", { name: "Filtered activity" }).locator("circle")).toHaveCount(1);
  const mark = frame.getByRole("img", { name: "Filtered activity" }).locator("circle");
  await mark.focus();
  await expect(frame.getByRole("tooltip")).toContainText("10");
  await frame.getByRole("group", { name: "Report appearance" }).getByRole("button", { name: "Dark" }).click();
  await expect(frame.locator("html")).toHaveCSS("color-scheme", "dark");
  await frame.getByRole("group", { name: "Report appearance" }).getByRole("button", { name: "Light" }).click();
  await expect(frame.locator("html")).toHaveCSS("color-scheme", "light");
  const overflow = await frame.locator("body").evaluate(body => ({
    width: body.clientWidth, scrollWidth: body.scrollWidth,
    beyondView: [...body.querySelectorAll("*")].filter(node => node.getBoundingClientRect().right > body.clientWidth + 1)
      .slice(0, 8).map(node => ({ element: String(node.className), tag: node.tagName, right: Math.round(node.getBoundingClientRect().right) })),
  }));
  expect(overflow.scrollWidth, JSON.stringify(overflow)).toBeLessThanOrEqual(overflow.width + 1);


  await frame.getByRole("button", { name: "All available dates" }).click();
  await frame.getByRole("tab", { name: "Records" }).click();
  await frame.getByRole("button", { name: "Hours", exact: true }).click();
  await frame.getByRole("button", { name: "Hours", exact: true }).click();
  await expect(frame.getByRole("table", { name: "Report data" }).getByRole("row").nth(1)).toContainText("10");
  await frame.getByLabel("Search report data").fill("2026-12-01");
  await expect(frame.getByLabel("Filtered hours")).toHaveText("2 hours");
  await frame.locator("summary").filter({ hasText: "Category" }).click();
  await frame.getByRole("checkbox", { name: "Review" }).check();
  await expect(frame.getByLabel("Filtered hours")).toHaveText("Not available");
  await frame.getByLabel("Start date").fill("2026-11-01");
  await expect(frame.getByText(/^Data is unavailable for that date range/)).toBeVisible();
  await expect(frame.getByRole("table", { name: "Report data" }).getByRole("row")).toHaveCount(1);

  const access = await frame.locator("body").evaluate(async (_body, origin) => {
    function denied(read) {
      try { read(); return false; } catch { return true; }
    }
    const attempts = [origin + "/api/interactive-sandbox-test", "https://outside.invalid/verify"];
    return {
      dom: denied(() => window.parent.document.body),
      cookie: denied(() => document.cookie),
      storage: denied(() => localStorage.length),
      popup: window.open("about:blank") === null,
      network: await Promise.all(attempts.map(url => fetch(url).then(() => false, () => true))),
    };
  }, new URL(page.url()).origin);
  expect(access).toEqual({ dom: true, cookie: true, storage: true, popup: true, network: [true,true] });
  expect(await frame.locator("body").getAttribute("data-model-script")).toBeNull();
  await expect(frame.locator("iframe, img, meta[http-equiv='refresh'], a, form, foreignObject")).toHaveCount(0);
  expect(await iframe.evaluate(el => el.getBoundingClientRect().right <= window.innerWidth + 1)).toBe(true);
  expect(internalRequests).toBe(0);
  expect(state.egress).toBe(0);
  expect(state.replies).toBe(0);

  await page.getByRole("button", { name: "Data & charts", exact: true }).click();
  await expect(page.getByRole("table", { name: "Report data" })).toBeVisible();
  await page.reload();
  await expect(page.locator("[data-chat-empty-scroll-space]")).toBeAttached();
  await page.getByRole("button", { name: /^Report conversation/ }).click();
  await expect(page.getByTitle("Interactive fixture interactive report").contentFrame().getByLabel("Filtered hours")).toHaveText("18 hours");
  await page.getByRole("button", { name: /^Another conversation/ }).click();
  await expect(page.getByTitle("Interactive fixture interactive report")).toHaveCount(0);
});
