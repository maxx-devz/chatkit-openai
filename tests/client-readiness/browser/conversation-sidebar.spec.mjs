import {test,expect} from '@playwright/test';

async function fixture(page) {
  await page.route('https://cdn.platform.openai.com/**',route=>route.fulfill({contentType:'application/javascript',body:"if(!customElements.get('openai-chatkit'))customElements.define('openai-chatkit',class extends HTMLElement{setOptions(){if(!this.querySelector('textarea'))this.innerHTML='<div role=\"region\" aria-label=\"Connected assistant\"><textarea aria-label=\"Your message\"></textarea></div>';setTimeout(()=>this.dispatchEvent(new CustomEvent('chatkit.ready')),20)}async setThreadId(){}})"}));
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/api/ai-access')return route.fulfill({json:{ai:{enabled:true,uploadsEnabled:false}}});
    if(path==='/api/conversations')return route.fulfill({json:{conversations:[
      {id:'one',title:'A very long conversation title that needs additional room to become visible',createdAt:'2026-12-02',messageCount:6},
      {id:'two',title:'Another project conversation',createdAt:'2026-12-01',messageCount:3},
    ]}});
    return route.fulfill({json:{ok:true}});
  });
}

test('desktop conversation history can widen, collapse, restore and persist without an AI request',async({page,isMobile})=>{
  test.skip(isMobile,'desktop project only');
  await fixture(page);
  await page.goto('/assistant');
  const history=page.getByRole('complementary',{name:'Conversation history'});
  const separator=page.getByRole('separator',{name:'Resize conversation history'});
  await expect(history).toBeVisible();
  const initial=await history.boundingBox();
  const divider=await separator.boundingBox();
  await page.mouse.move(divider.x+divider.width/2,divider.y+80);
  await page.mouse.down();
  await page.mouse.move(divider.x+150,divider.y+80,{steps:5});
  await page.mouse.up();
  await expect.poll(async()=>Number((await history.boundingBox()).width)).toBeGreaterThan(initial.width+100);
  await separator.press('Home');
  await expect(history).toBeHidden();
  const restore=page.getByRole('button',{name:'Show conversation history'});
  await expect(restore).toBeVisible();
  await restore.click();
  await expect(history).toBeVisible();
  const widened=await history.boundingBox();
  expect(widened.width).toBeGreaterThan(initial.width+100);
  await page.reload();
  await expect(page.getByRole('complementary',{name:'Conversation history'})).toBeVisible();
  await expect.poll(async()=>Number((await page.getByRole('complementary',{name:'Conversation history'}).boundingBox()).width)).toBeGreaterThan(initial.width+100);
});

test('touch layout keeps the horizontal conversation history available',async({page,isMobile})=>{
  test.skip(!isMobile,'touch project only');
  await fixture(page);
  await page.addInitScript(()=>localStorage.setItem('aoc-conversation-sidebar-v1:1',JSON.stringify({collapsed:true,width:360})));
  await page.goto('/assistant');
  await expect(page.getByRole('complementary',{name:'Conversation history'})).toBeVisible();
  await expect(page.getByRole('separator',{name:'Resize conversation history'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Show conversation history'})).toHaveCount(0);
});
