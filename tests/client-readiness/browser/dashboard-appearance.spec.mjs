import {expect,test} from "@playwright/test";
const layouts=["donut","bento","compact","dark","action"];

test("visual selector previews styles and saves only the selected client",async({page})=>{
  const requests=[];
  await page.route("**/api/admin/dashboard-appearance",async route=>{
    const value=route.request().postDataJSON();requests.push(value);
    await route.fulfill({json:{clientId:value.clientId,dashboardStyle:value.dashboardStyle}});
  });
  await page.goto("/dashboard-appearance");
  const preview=page.getByRole("region",{name:"Dashboard preview"});
  const save=page.getByRole("button",{name:"Save dashboard style"});
  await expect(save).toBeDisabled();
  for(const layout of layouts){
    await page.locator('label:has(input[name="dashboardStyle"][value="'+layout+'"])').click();
    await expect(preview.locator('[data-dashboard-style="'+layout+'"]')).toBeVisible();
    await page.getByRole("button",{name:"Mobile",exact:true}).click();
    await expect(preview.getByText("$538.85",{exact:true})).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  }
  expect(requests).toHaveLength(0);
  await save.click();await expect(page.getByText(/Action center is saved for Fixture Client/)).toBeVisible();
  expect(requests).toEqual([{clientId:"1",dashboardStyle:"action",expectedStyle:"classic"}]);
  await page.getByLabel("Client account").selectOption("2");
  await expect(preview.locator('[data-dashboard-style="dark"]')).toBeVisible();
  await expect(save).toBeDisabled();
  await page.getByLabel("Client account").selectOption("1");
  await expect(preview.locator('[data-dashboard-style="action"]')).toBeVisible();
});
test("all five layouts render live fixture values and open the real review stage",async({page})=>{
  test.setTimeout(120000);
  await page.route("**/api/**",async route=>{
    const url=new URL(route.request().url());let payload={ok:true};
    if(url.pathname==="/api/hubstaff")payload={configured:true,project:{name:"Fixture Project",url:"https://example.com"},
      hours:{used:4.69,remaining:null,limit:null},costBudget:{limit:750,spent:211.15,remaining:538.85,currency:"USD",recurrence:"monthly",
        periodStart:"2026-12-01",periodEnd:"2026-12-31",remainingHours:11.97,remainingMinutes:718},
      source:{monthStart:"2026-12-01",monthEnd:"2026-12-03",timeZone:"Asia/Manila",fetchedAt:new Date().toISOString()}};
    if(url.pathname==="/api/hubstaff/workflow")payload={configured:true,columns:[{id:"review",name:"Client review",stage:"review",taskCount:6}]};
    if(url.pathname==="/api/hubstaff/tasks")payload={tasks:[{id:"review-task",title:"Fixture review task",href:"https://example.com"}]};
    if(url.pathname==="/api/client-documents")payload={items:[],journey:null,hasMore:false};
    await route.fulfill({json:payload});
  });
  for(const layout of layouts){
    await page.goto("/?view=dashboard&role=client_viewer&appearance="+layout);
    const overview=page.locator('[data-dashboard-style="'+layout+'"]');
    await expect(overview.getByText("$538.85",{exact:true})).toBeVisible();
    await expect(overview.getByText("4.69",{exact:false}).first()).toBeVisible();
    await expect(overview.getByText("Dec 1 – 31, 2026",{exact:true})).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    await overview.getByRole("link",{name:"View review tasks"}).click();
    await expect(page.locator("#client-review")).toHaveAttribute("aria-expanded","true");
    await expect(page.getByText("Fixture review task",{exact:true})).toBeVisible();
    await page.screenshot({path:test.info().outputPath("dashboard-"+layout+".png"),fullPage:true});
  }
});
