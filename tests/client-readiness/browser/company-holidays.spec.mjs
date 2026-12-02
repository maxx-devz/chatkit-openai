import {test,expect} from "@playwright/test";
import {holidayWindow,addCalendarDays} from "../../../lib/company-holidays-policy.js";
async function fixture(page,{admin=false,empty=false,unavailable=false}={}){
 const state={calls:0,failure:unavailable};
 await page.clock.install({time:new Date("2026-12-02T04:00:00Z")});
 await page.route("**/api/**",async route=>{
  const url=new URL(route.request().url());
  if(url.pathname.endsWith("/company-holidays")){
   state.calls++;const now=await page.evaluate(()=>new Date().toISOString()),range=holidayWindow(new Date(now));
   const body=state.failure?{available:false,message:"Holiday dates are temporarily unavailable."}:{available:true,timeZone:"Asia/Shanghai",range,
    holidays:empty?[]:[{id:"1",name:"Fixture holiday",date:"2026-12-03"},{id:"2",name:"Future holiday",date:addCalendarDays(range.start,30)}],
    partial:false,fetchedAt:now,...(admin?{scheduleUrl:"https://app.hubstaff.com/organizations/117500/schedules?start_date="+range.start+"&stop_date="+range.stop+"&events_filter%5B%5D=holidays"}:{})};
   return route.fulfill({status:state.failure?503:200,json:body});
  }
  if(url.pathname==="/api/client/members")return route.fulfill({json:{members:[],events:[]}});
  return route.fulfill({json:{ready:false,ok:true}});
 });
 await page.goto(admin?"/holiday-admin":"/?view=account");
 return state;
}
for(const admin of [false,true]){
 const role=admin?"admin":"client";
 test(role+" header shows verified holiday dates and accessible calendar controls without overflow",async({page})=>{
  await fixture(page,{admin});
  const trigger=page.getByRole("button",{name:/Holiday tomorrow/});await expect(trigger).toBeVisible();await trigger.click();
  const panel=page.getByRole("dialog",{name:"Upcoming AOC holidays"});await expect(panel).toBeVisible();
  await expect(panel.getByText("Fixture holiday",{exact:true})).toBeVisible();await expect(panel.getByText("Tomorrow",{exact:true})).toBeVisible();
  await expect(panel.getByText("Future holiday",{exact:true})).toBeVisible();await expect(panel.getByText("In 30 days",{exact:true})).toBeVisible();
  await expect(panel.getByRole("link",{name:/Open Hubstaff/})).toHaveCount(admin?1:0);
  const bounds=await panel.boundingBox();expect(bounds.x).toBeGreaterThanOrEqual(0);expect(bounds.x+bounds.width).toBeLessThanOrEqual(page.viewportSize().width+1);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await page.screenshot({path:test.info().outputPath(role+"-holiday-header.png"),fullPage:true});
  await page.keyboard.press("Escape");await expect(panel).toHaveCount(0);await expect(trigger).toBeFocused();
  await trigger.click();await page.getByRole("button",{name:"Close holiday panel"}).click();await expect(panel).toHaveCount(0);
  await trigger.focus();await page.keyboard.press("Enter");await expect(panel).toBeVisible();await page.mouse.click(4,4);await expect(panel).toHaveCount(0);
 });
 test(role+" calendar refreshes on a rolling date window and changes tomorrow to today at Shanghai midnight",async({page})=>{
  const state=await fixture(page,{admin});
  await expect(page.getByRole("button",{name:/Holiday tomorrow/})).toBeVisible();
  const calls=state.calls;
  await page.clock.setSystemTime(new Date("2026-12-02T16:00:00Z"));await page.clock.runFor(60001);
  await expect.poll(()=>state.calls).toBeGreaterThan(calls);
  await expect(page.getByRole("button",{name:/Holiday today/})).toBeVisible();
  await page.getByRole("button",{name:/Holiday today/}).click();
  const panel=page.getByRole("dialog",{name:"Upcoming AOC holidays"});
  await expect(panel.getByText("Today",{exact:true})).toBeVisible();
  await expect(panel.locator("p").filter({hasText:/Thu, Dec 3, 2026.+Sat, Jan 2, 2027/})).toBeVisible();
 });
 test(role+" does not confuse source failure with an empty confirmed calendar",async({page})=>{
  const state=await fixture(page,{admin,unavailable:true});
  await page.getByRole("button",{name:/AOC holidays/}).click();
  const panel=page.getByRole("dialog",{name:"Upcoming AOC holidays"});
  await expect(panel.getByText("Calendar temporarily unavailable",{exact:true})).toBeVisible();
  await expect(panel.getByText(/No AOC holidays/)).toHaveCount(0);
  state.failure=false;await panel.getByRole("button",{name:"Try again"}).click();
  await expect(panel.getByText("Fixture holiday",{exact:true})).toBeVisible();
 });
}
test("client notification bell marks holiday notices as read locally and preserves them across reloads",async({page})=>{
 const state=await fixture(page);
 const bell=page.getByRole("button",{name:"Holiday notifications, 2 unread",exact:true});await expect(bell).toBeVisible();await bell.click();
 const panel=page.getByRole("dialog",{name:"Holiday notifications",exact:true});
 await expect(panel.getByText("Fixture holiday",{exact:true})).toBeVisible();
 await expect(page.getByRole("button",{name:"Holiday notifications",exact:true})).toBeVisible();
 await page.keyboard.press("Escape");await expect(panel).toHaveCount(0);
 await page.reload();await expect(page.getByRole("button",{name:"Holiday notifications",exact:true})).toBeVisible();
 expect(state.calls).toBeGreaterThan(0);
});
test("confirmed empty calendar shows the selected rolling window",async({page})=>{
 await fixture(page,{empty:true});await page.getByRole("button",{name:/AOC holidays/}).click();
 const panel=page.getByRole("dialog",{name:"Upcoming AOC holidays"});
 await expect(panel.getByText("No AOC holidays are listed in the next 30 days.",{exact:true})).toBeVisible();
});
