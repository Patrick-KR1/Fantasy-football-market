import assert from 'node:assert/strict';
import {spawn}from'node:child_process';
import {resolve}from'node:path';
import {pathToFileURL}from'node:url';
import{loadTs}from'./load-ts.mjs';
const{chromium}=await import(pathToFileURL(resolve(process.env.KICKX_BROWSER_MODULE||'/tmp/kickx-browser','node_modules/playwright/index.mjs')).href);
const mock=loadTs('../server/kickx/mock-data.ts',{'server-only':{},'@/lib/kickx/squad':loadTs('../lib/kickx/squad.ts')});
const{emptyEngagement}=loadTs('../lib/kickx/engagement.ts');
const base='http://localhost:3121',server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-H','localhost','-p','3121'],{stdio:'ignore'});let browser;
try{
 for(let i=0;i<40;i++){try{if((await fetch(base)).ok)break;}catch{}await new Promise(r=>setTimeout(r,500));}
 browser=await chromium.launch({executablePath:process.env.KICKX_CHROMIUM_PATH||undefined});
 for(const width of[390,1440]){
 const context=await browser.newContext({viewport:{width,height:1000}}),state={...mock.mockPublicData(),session:mock.mockSession,member:mock.mockMemberData()};
 const eng={...emptyEngagement(),goldenTickets:29,catalog:[{id:'nameplate-inferno',category:'nameplate',theme:'inferno',name:'인페르노',description:'불꽃 네임태그',price:20,currency:'golden-ticket'},{id:'nameplate-circuit',category:'nameplate',theme:'circuit',name:'제로 서킷',description:'회로 네임태그',price:18000,currency:'points'},{id:'attendance-ticket',category:'ticket',theme:'ticket',name:'출석 복구권',description:'출석 복구',price:1,currency:'golden-ticket'}]};let purchases=0;
 await context.route('**/api/**',route=>{
 const r=route.request(),path=new URL(r.url()).pathname;
 if(path==='/api/kickx')return route.fulfill({json:{status:'ready',data:state}});
 if(path==='/api/kickx/engagement'){
 if(r.method()==='POST'){const body=r.postDataJSON();assert.equal(body.action,'purchase');assert.equal(body.input.currency,undefined);assert.equal(body.input.price,undefined);purchases++;eng.goldenTickets-=20;eng.inventory['nameplate-inferno']=1;return route.fulfill({json:eng});}
 return route.fulfill({json:{status:'ready',data:eng}});}
 return route.fulfill({json:{status:'ready',data:{hasUnread:false,items:[]}}});
 });
 const page=await context.newPage();await page.goto(base+'/',{waitUntil:'networkidle'});
 eng.goldenTickets=30;if(!await page.getByRole('link',{name:'포인트 상점',exact:true}).count()){await page.getByRole('button',{name:'주 메뉴 더보기',exact:true}).click();await page.getByRole('menuitem',{name:'포인트 상점',exact:true}).click();}else await page.getByRole('link',{name:'포인트 상점',exact:true}).first().click();
 await page.getByText('골든 티켓 30장',{exact:true}).waitFor();
 const card=page.locator('.shop-card').filter({has:page.getByRole('heading',{name:'인페르노',exact:true})});
 assert.match(await card.innerText(),/골든 티켓 20장/);await card.getByRole('button',{name:'구매',exact:true}).click();
 const modal=page.getByRole('dialog');assert.match(await modal.innerText(),/구매 후 골든 티켓[\s\S]*골든 티켓 10장/);
 await modal.getByRole('button',{name:'골든 티켓으로 구매하기',exact:true}).click();await page.getByText('골든 티켓 10장',{exact:true}).waitFor();assert.equal(purchases,1);
 await page.locator('.shop-card').filter({has:page.getByRole('heading',{name:'제로 서킷',exact:true})}).getByRole('button',{name:'구매',exact:true}).click();await page.getByRole('button',{name:'포인트로 구매하기',exact:true}).waitFor();await page.keyboard.press('Escape');
 eng.goldenTickets=0;await page.reload({waitUntil:'networkidle'});
 await page.locator('.shop-card').filter({has:page.getByRole('heading',{name:'출석 복구권',exact:true})}).getByRole('button',{name:'구매',exact:true}).click();
 assert.equal(await page.getByRole('button',{name:'골든 티켓이 부족합니다',exact:true}).isDisabled(),true);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await context.close();
 }
 console.log('Shop golden-ticket balances, prices, confirmation, point purchase and insufficient balance passed on mobile/desktop');
}finally{await browser?.close();server.kill();}
