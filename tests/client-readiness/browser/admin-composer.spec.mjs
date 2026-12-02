import {test,expect} from "@playwright/test";
import {ADMIN_WIDGETS} from "../../../lib/admin-assistant-widgets.js";
import {buildAdminHourWidget} from "../../../lib/admin-hour-widget.js";
import {adminWidgetNotice} from "../../../lib/admin-assistant-visuals.js";
const report={version:1,id:"40cc95ac-79a3-4f62-bac7-c28de16e2e0a",title:"Synthetic time distribution",kind:"report",createdAt:"2026-12-02T00:00:00Z",content:{
 summary:"Synthetic fixture only.",metrics:[{label:"Total hours",value:"10",detail:"Test dataset"}],sections:[],notes:[],table:null,
 charts:[{type:"donut",title:"Hours by category",labels:["A","B"],series:[{name:"Hours",values:[0,10],color:""}],unit:"hours",source:"Synthetic fixture",period:"Test period"}]}};
async function setup(page,{failure=false,output=report}={}){
 const state={requests:[]};
 await page.route("**/api/**",async route=>{
  const url=new URL(route.request().url());
  if(url.pathname==="/api/admin/provider-settings")return route.fulfill({json:{activeProvider:"openai",providers:[{id:"openai",model:"fixture-model"}]}});
  if(url.pathname==="/api/admin/assistant"&&route.request().method()==="POST"){
    const req=route.request();state.requests.push({body:req.postData(),headers:req.headers()});
    const payload=failure?[{type:"error",code:"invalid_dashboard",message:"The selected widget could not be built from the response."}]:[
      {type:"dashboard",output},{type:"delta",delta:"Your widget is ready in the dashboard below."},{type:"done",model:"fixture-model"}];
    return route.fulfill({contentType:"application/x-ndjson",body:payload.map(v=>JSON.stringify(v)).join("\n")+"\n"});
  }
  return route.fulfill({json:{ok:true}});
 });
 await page.goto("/admin-composer");await expect(page.getByRole("combobox",{name:"Message AOC Admin Assistant"})).toBeVisible();return state;
}
test("plus opens upload and nested widgets without a provider request, with Escape and keyboard support",async({page})=>{
 const state=await setup(page),plus=page.getByRole("button",{name:"Add files or widgets"});
 await plus.click();await expect(page.getByRole("menuitem",{name:/Upload files/})).toBeVisible();
 await page.getByRole("menuitem",{name:/Dashboard widgets/}).click();
 await expect(page.getByRole("menuitem",{name:/Line chart/})).toBeVisible();
 await page.getByRole("menuitem",{name:/Pie chart/}).click();
 const input=page.getByRole("combobox",{name:"Message AOC Admin Assistant"});await expect(input).toHaveValue("@Pie chart ");
 await expect(page.locator("mark").first()).toHaveCSS("color","rgb(7, 94, 181)");
 await plus.click();await page.keyboard.press("Escape");await expect(page.getByRole("menu")).toHaveCount(0);await expect(plus).toBeFocused();
 expect(state.requests).toHaveLength(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 await page.screenshot({path:test.info().outputPath("admin-widget-composer.png"),fullPage:true});
});
test("@ completion selects the widget at the caret and Enter sends once, then controls render outside chat",async({page})=>{
 const state=await setup(page),input=page.getByRole("combobox",{name:"Message AOC Admin Assistant"});
 await input.fill("Create @pi");await expect(page.getByRole("option",{name:/Pie chart/})).toBeVisible();
 await input.press("Enter");await expect(input).toHaveValue("Create @Pie chart ");expect(state.requests).toHaveLength(0);
 await input.press("Shift+Enter");await input.pressSequentially("A = 0 hours, B = 10 hours, fixture data.");
 await input.press("Enter");
 await expect(page.getByRole("heading",{name:"Synthetic time distribution"})).toBeVisible();
 expect(state.requests).toHaveLength(1);expect(JSON.parse(state.requests[0].body).widgetType).toBe("pie");
 const workspace=page.getByRole("region",{name:"Generated admin dashboard"});
 await expect(workspace.getByRole("img",{name:/Hours by category/})).toBeVisible();
 await page.getByRole("button",{name:"Minimize Synthetic time distribution"}).click();await expect(workspace.getByRole("img")).toHaveCount(0);
 await page.getByRole("button",{name:"Expand Synthetic time distribution"}).click();
 await page.getByRole("button",{name:"Maximize Synthetic time distribution"}).click();
 await expect(page.getByRole("dialog")).toBeVisible();await page.keyboard.press("Escape");await expect(page.getByRole("dialog")).toHaveCount(0);
 await page.getByRole("button",{name:"Close Synthetic time distribution"}).click();await expect(workspace.getByRole("img")).toHaveCount(0);
 await page.getByRole("combobox",{name:"Open saved admin widget"}).selectOption(report.id);await expect(workspace.getByRole("img")).toBeVisible();
 expect(state.requests).toHaveLength(1);
 await page.screenshot({path:test.info().outputPath("admin-generated-widget.png"),fullPage:true});
});
test("files are staged until Ask assistant, removable, and contents are excluded from saved browser history",async({page})=>{
 const state=await setup(page);
 await page.locator('input[type=file]').setInputFiles({name:"fixture.csv",mimeType:"text/csv",buffer:Buffer.from("Category,Hours\nFIXTURE_FILE_CONTENT_ONLY,10")});
 await expect(page.getByRole("list",{name:"Attached files"})).toContainText("fixture.csv");expect(state.requests).toHaveLength(0);
 await page.getByRole("button",{name:"Remove fixture.csv"}).click();await expect(page.getByRole("list",{name:"Attached files"})).toHaveCount(0);
 await page.locator('input[type=file]').setInputFiles({name:"fixture.csv",mimeType:"text/csv",buffer:Buffer.from("Category,Hours\nFIXTURE_FILE_CONTENT_ONLY,10")});
 await page.getByRole("combobox",{name:"Message AOC Admin Assistant"}).fill("Summarize the attachment");
 await page.getByRole("button",{name:"Ask assistant",exact:true}).click();
 await expect(page.getByText("Your widget is ready in the dashboard below.",{exact:true})).toBeVisible();
 expect(state.requests).toHaveLength(1);expect(state.requests[0].headers["content-type"]).toMatch(/multipart\/form-data/);
 expect(state.requests[0].body).toContain("FIXTURE_FILE_CONTENT_ONLY");
 const saved=await page.evaluate(()=>localStorage.getItem("aoc-admin-assistant-history-v1"));
 expect(saved).not.toContain("FIXTURE_FILE_CONTENT_ONLY");expect(saved).toContain("fixture.csv");
});
test("suggestions close on outside focus, unknown mentions do not execute widgets, and history isolates client context",async({page})=>{
 const state=await setup(page),input=page.getByRole("combobox",{name:"Message AOC Admin Assistant"});
 await input.fill("@unknown");await expect(page.getByText(/No matching widget/)).toBeVisible();
 await page.getByRole("heading",{name:"AOC Admin Assistant"}).click();await expect(page.getByRole("listbox")).toHaveCount(0);
 await page.getByLabel("Client context").selectOption("alpha");await input.fill("@Pie chart Show A=0, B=10 from supplied fixture.");
 await page.getByRole("button",{name:"Ask assistant",exact:true}).click();await expect(page.getByRole("region",{name:"Generated admin dashboard"})).toBeVisible();
 await page.getByLabel("Client context").selectOption("beta");await expect(page.getByRole("region",{name:"Generated admin dashboard"})).toHaveCount(0);
 await expect(input).toHaveValue("");await page.getByLabel("Client context").selectOption("alpha");
 await expect(page.getByRole("region",{name:"Generated admin dashboard"})).toBeVisible();
 expect(state.requests).toHaveLength(1);
});
test("failed widget responses show the error without a false dashboard or automatic paid retry",async({page})=>{
 const state=await setup(page,{failure:true});
 await page.getByRole("combobox",{name:"Message AOC Admin Assistant"}).fill("@Pie chart A=1 B=2 fixture.");
 await page.getByRole("button",{name:"Ask assistant",exact:true}).click();
 await expect(page.getByRole("region",{name:"AOC Admin Assistant",exact:true}).getByRole("alert")).toContainText("could not be built");
 await expect(page.getByRole("region",{name:"Generated admin dashboard"})).toHaveCount(0);
 expect(state.requests).toHaveLength(1);
});

const verifiedHours={kind:"hubstaff_hours",range:{start:"2026-12-01",stop:"2026-12-02",days:2},complete:true,fetchedAt:"2026-12-02T00:00:00Z",
 rows:[{client:"Alpha",trackedHours:3,knownHours:3,remainingHours:7,estimatedRemainingHours:null,status:"complete",daily:[{date:"2026-12-01",hours:1},{date:"2026-12-02",hours:2}]},
 {client:"Beta",trackedHours:0,knownHours:0,remainingHours:2,estimatedRemainingHours:null,status:"complete",daily:[{date:"2026-12-01",hours:0},{date:"2026-12-02",hours:0}]}]};
for(const widget of ADMIN_WIDGETS)test("verified "+widget.label+" renders and supports local controls",async({page})=>{
 const output=buildAdminHourWidget(verifiedHours,widget.id);
 const state=await setup(page,{output});
 await page.getByRole("button",{name:"Choose a dashboard widget"}).click();
 await page.getByRole("menuitem",{name:new RegExp("^"+widget.label)}).click();
 await page.getByRole("combobox",{name:"Message AOC Admin Assistant"}).pressSequentially("Show verified project hours");
 await page.getByRole("button",{name:"Ask assistant",exact:true}).click();
 const region=page.getByRole("region",{name:"Generated admin dashboard"});
 await expect(region).toBeVisible();await expect(region.getByRole("heading",{name:output.title})).toBeVisible();
 if(widget.id==="html")await expect(page.frameLocator('iframe[title="'+output.title+' preview"]').getByRole("heading",{name:"Project hours",exact:true})).toBeVisible();
 else if(widget.id==="table")await expect(region.getByRole("table",{name:"Report data",exact:true})).toBeVisible();
 else await expect(region.getByRole("img").first()).toBeVisible();
 const inlineFrame=widget.id==="html"?region.locator("iframe"):null;
 if(inlineFrame)await inlineFrame.evaluate(el=>{el.dataset.retained="true";});
 await region.getByRole("button",{name:"Maximize "+output.title}).click();const dialog=page.getByRole("dialog");await expect(dialog).toBeVisible();
 await dialog.getByRole("button",{name:"Close "+output.title}).click();await expect(dialog).toHaveCount(0);
 if(inlineFrame)await expect(inlineFrame).toHaveAttribute("data-retained","true");
 await region.getByRole("button",{name:"Minimize "+output.title}).click();await region.getByRole("button",{name:"Expand "+output.title}).click();
 if(widget.id==="html")await expect(page.frameLocator('iframe[title="'+output.title+' preview"]').getByRole("heading",{name:"Project hours",exact:true})).toBeVisible();
 expect(state.requests).toHaveLength(1);expect(JSON.parse(state.requests[0].body).widgetType).toBe(widget.id);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 if(widget.id==="bar"||widget.id==="html")await page.screenshot({path:test.info().outputPath("verified-"+widget.id+"-widget.png"),fullPage:true});
});
test("missing source data produces a clear widget notice rather than a retry error or fabricated chart",async({page})=>{
 const output=adminWidgetNotice("bar","Which date range should the bar chart show?");
 const state=await setup(page,{output});
 await page.getByRole("combobox",{name:"Message AOC Admin Assistant"}).fill("@Bar chart Show the requested dataset");
 await page.getByRole("button",{name:"Ask assistant",exact:true}).click();
 const region=page.getByRole("region",{name:"Generated admin dashboard"});
 await expect(region.getByText("Data needed",{exact:true})).toBeVisible();
 await expect(region.getByText("Which date range should the bar chart show?",{exact:true})).toBeVisible();
 await expect(page.getByRole("button",{name:"Retry response"})).toHaveCount(0);
 expect(state.requests).toHaveLength(1);
});

function historySession(title,outputs,view){
 return {id:"admin-session-"+title.replaceAll(" ","-"),title,customTitle:true,clientSlug:"",updatedAt:"2026-12-02T00:00:00Z",
  messages:outputs.flatMap((output,i)=>[{id:title+"-user-"+i,role:"user",content:"Create "+output.title},
   {id:title+"-assistant-"+i,role:"assistant",content:"Your widget is ready in the dashboard above.",dashboard:output}]),
  ...(view?{dashboardView:view}:{})};
}
async function seedHistory(page,sessions){
 await page.addInitScript(value=>{if(!localStorage.getItem("aoc-admin-assistant-history-v1"))localStorage.setItem("aoc-admin-assistant-history-v1",JSON.stringify(value));},sessions);
}
const copyOutput=(id,title)=>({...report,id:"00000000-0000-4000-8000-"+String(id).padStart(12,"0"),title});

test("fullscreen close restores the original inline chart, disclosure and focus",async({page})=>{
 const state=await setup(page);
 await page.getByRole("combobox",{name:"Message AOC Admin Assistant"}).fill("@Pie chart A=0 B=10 supplied test data");
 await page.getByRole("button",{name:"Ask assistant",exact:true}).click();
 const workspace=page.getByRole("region",{name:"Generated admin dashboard"});
 const article=workspace.getByRole("article",{name:report.title,exact:true});
 const disclosure=article.locator("details").first();
 await disclosure.locator("summary").click();await expect(disclosure).toHaveAttribute("open","");
 const maximize=article.getByRole("button",{name:"Maximize "+report.title});
 await maximize.click();
 const dialog=page.getByRole("dialog");await expect(dialog).toBeVisible();
 await dialog.getByRole("button",{name:"Close "+report.title}).click();
 await expect(dialog).toHaveCount(0);await expect(disclosure).toHaveAttribute("open","");
 await expect(article.getByRole("img")).toBeVisible();await expect(maximize).toBeFocused();
 expect(await page.evaluate(()=>document.body.style.overflow)).not.toBe("hidden");
 const boxes=await Promise.all([workspace.boundingBox(),page.getByRole("combobox",{name:"Message AOC Admin Assistant"}).boundingBox()]);
 expect(boxes[0].y).toBeGreaterThan(boxes[1].y+boxes[1].height);
 expect(state.requests).toHaveLength(1);
 await page.screenshot({path:test.info().outputPath("dashboard-below-restored.png"),fullPage:true});
});

test("each conversation keeps minimized and closed previews across history changes and reloads",async({page})=>{
 const first=copyOutput(101,"Alpha saved preview"),second=copyOutput(102,"Beta saved preview");
 await seedHistory(page,[historySession("Preview Alpha History",[first]),historySession("Preview Beta History",[second])]);
 const state=await setup(page);
 const workspace=page.getByRole("region",{name:"Generated admin dashboard"});
 await workspace.getByRole("button",{name:"Minimize "+first.title}).click();
 await page.getByRole("button",{name:/^Preview Beta History All AOC operations/}).click();
 await expect(workspace.getByRole("heading",{name:second.title})).toBeVisible();
 await workspace.getByRole("button",{name:"Close "+second.title}).click();
 await page.getByRole("button",{name:/^Preview Alpha History All AOC operations/}).click();
 await expect(workspace.getByRole("button",{name:"Expand "+first.title})).toBeVisible();
 await expect(workspace.getByRole("img")).toHaveCount(0);
 await page.reload();
 await expect(workspace.getByRole("button",{name:"Expand "+first.title})).toBeVisible();
 await page.getByRole("button",{name:/^Preview Beta History All AOC operations/}).click();
 await expect(workspace.getByText("Preview closed",{exact:false})).toBeVisible();
 await expect(workspace.getByRole("img")).toHaveCount(0);
 await page.getByRole("button",{name:"View preview below"}).click();
 await expect(workspace.getByRole("img")).toBeVisible();
 await expect(workspace.getByText("Preview closed",{exact:false})).toHaveCount(0);
 await expect(page.getByText("Your widget is ready in the dashboard below.",{exact:true})).toBeVisible();
 const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem("aoc-admin-assistant-history-v1")));
 expect(saved.find(s=>s.title==="Preview Alpha History").dashboardView.minimized).toEqual([first.id]);
 expect(saved.find(s=>s.title==="Preview Beta History").dashboardView.closed).toEqual([]);
 expect(state.requests).toHaveLength(0);
});

test("old saved widgets reopen below chat and followups retain bounded widget metadata",async({page})=>{
 const outputs=Array.from({length:6},(_,i)=>copyOutput(200+i,"Saved output "+i));
 await seedHistory(page,[historySession("Many saved previews",outputs)]);
 const state=await setup(page);
 const workspace=page.getByRole("region",{name:"Generated admin dashboard"});
 await expect(workspace.getByRole("article")).toHaveCount(4);
 await expect(workspace.getByRole("heading",{name:"Saved output 0",exact:true})).toHaveCount(0);
 await page.getByRole("button",{name:"View preview below"}).first().click();
 await expect(workspace.getByRole("heading",{name:"Saved output 0",exact:true})).toBeVisible();
 await expect(workspace.getByRole("article")).toHaveCount(4);
 await workspace.getByRole("button",{name:"Maximize Saved output 0",exact:true}).click();
 const dialog=page.getByRole("dialog");await expect(dialog).toBeVisible();await page.keyboard.press("Escape");
 await expect(dialog).toHaveCount(0);
 await page.getByRole("combobox",{name:"Open saved admin widget"}).selectOption(outputs[1].id);
 await expect(workspace.getByRole("heading",{name:"Saved output 1",exact:true})).toBeVisible();
 await page.getByRole("combobox",{name:"Message AOC Admin Assistant"}).fill("Where is my saved preview?");
 await page.getByRole("button",{name:"Ask assistant",exact:true}).click();
 await expect.poll(()=>state.requests.length).toBe(1);
 const payload=JSON.parse(state.requests[0].body);
 expect(JSON.stringify(payload.messages)).toContain("Saved widget in this conversation:");
 expect(JSON.stringify(payload.messages)).toContain("below_chat");
 expect(JSON.stringify(payload.messages)).toContain("Saved output 0");
 expect(JSON.stringify(payload.messages)).not.toContain("<iframe");
});
