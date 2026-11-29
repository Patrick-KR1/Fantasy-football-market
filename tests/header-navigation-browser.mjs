import assert from 'node:assert/strict';
import {spawn}from'node:child_process';
import{mkdir,writeFile}from'node:fs/promises';
import{resolve}from'node:path';
import{pathToFileURL}from'node:url';
import{loadTs}from'./load-ts.mjs';
const{chromium}=await import(pathToFileURL(resolve(process.env.KICKX_BROWSER_MODULE||'/tmp/kickx-browser','node_modules/playwright/index.mjs')).href);
const mock=loadTs('../server/kickx/mock-data.ts',{'server-only':{},'@/lib/kickx/squad':loadTs('../lib/kickx/squad.ts')});
const{emptyEngagement}=loadTs('../lib/kickx/engagement.ts');
const widths=[320,360,390,480,600,640,768,860,861,930,1024,1100,1101,1180,1280,1316,1360,1361,1440,1560,1561,1645,1800,1920,2000,2001,2048,2200,2560];
const labels=['홈','선수 시장','스쿼드','아레나','랭킹','구단 커뮤니티','선수 뽑기','포인트 상점'];
const base='http://localhost:3123',server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-H','localhost','-p','3123'],{stdio:'ignore',env:{...process.env,KICKX_DATABASE_ENABLED:'false'}});
let browser;const reports=[],errors=[];
try{
 for(let i=0;i<40;i++){try{if((await fetch(base+'/arena',{signal:AbortSignal.timeout(2000)})).ok)break;}catch{}if(i===39)throw Error('Navigation server did not start');await new Promise(r=>setTimeout(r,400));}
 await mkdir('test-artifacts',{recursive:true});browser=await chromium.launch({executablePath:process.env.KICKX_CHROMIUM_PATH||undefined});
 for(const mode of['decorated','guest','plain']){
  const data={...mock.mockPublicData(),session:mode==='guest'?null:structuredClone(mock.mockSession),member:mode==='guest'?null:mock.mockMemberData()};
  if(data.session)data.session.profile.nickname=mode==='decorated'?'김승현축구매니저':'김승현';
  const engagement={...emptyEngagement(),loadout:{faces:true,nameplate:mode==='decorated'?'nameplate-glacier':null},catalog:[{id:'nameplate-glacier',name:'글레이셜',category:'nameplate',theme:'glacier',price:20}]};
  const context=await browser.newContext({viewport:{width:1316,height:950},reducedMotion:'reduce'});
  await context.route('**/api/**',route=>{
   const path=new URL(route.request().url()).pathname;
   if(path==='/api/kickx')return route.fulfill({json:{status:'ready',data}});
   if(path==='/api/kickx/engagement')return route.fulfill({json:{status:'ready',data:engagement}});
   if(path==='/api/kickx/arena')return route.fulfill({json:{status:'ready',data:{serverNow:new Date().toISOString(),complete:false,defense:{enabled:false},tickets:0,remaining:10,resetsAt:new Date(Date.now()+86400000).toISOString(),opponentCount:0,pending:null,history:[]}}});
   return route.fulfill({json:{status:'ready',data:{hasUnread:false,items:[],catalog:[],loadout:{},daily:{items:[]},weekly:{items:[]}}}});
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(base+'/arena',{waitUntil:'networkidle'});await page.evaluate(()=>document.fonts.ready);
  if(mode==='decorated')await page.locator('.account-trigger .kx-nameplate').waitFor();
  for(const width of widths){
   await page.setViewportSize({width,height:950});await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))));await page.waitForTimeout(100);
   const result=await page.evaluate(()=>{
    const nav=document.querySelector('.main-nav'),nr=nav.getBoundingClientRect(),head=document.querySelector('.masthead').getBoundingClientRect(),logo=document.querySelector('.masthead>.logo').getBoundingClientRect(),account=document.querySelector('.masthead-account').getBoundingClientRect();
    const links=[...nav.querySelectorAll(':scope>a')].map(a=>{const range=document.createRange();range.selectNodeContents(a);const t=range.getBoundingClientRect();return{text:a.textContent,visible:[t.left+1,t.left+t.width/2,t.right-1].every(x=>x>=0&&x<=innerWidth&&document.elementFromPoint(x,t.top+t.height/2)?.closest('a')===a)};});
    return{links,oneRow:nr.top<Math.min(logo.bottom,account.bottom)&&nr.bottom>Math.max(logo.top,account.top),overlap:nr.left<account.right&&nr.right>account.left&&nr.top<account.bottom&&nr.bottom>account.top,overflow:document.documentElement.scrollWidth>innerWidth,headerHeight:head.height};
   });
   let hidden=[];const more=page.locator('.main-nav-more-button');
   if(await more.isVisible()){
    await more.focus();await page.keyboard.press('ArrowDown');await page.locator('.main-nav-overflow').waitFor();
    await page.waitForFunction(()=>document.activeElement?.closest('.main-nav-overflow'));
    hidden=await page.locator('.main-nav-overflow a').allTextContents();
    const box=await page.locator('.main-nav-overflow').boundingBox();assert(box.x>=0&&box.x+box.width<=width+1,`${mode} ${width}: dropdown outside viewport`);
    await page.keyboard.press('Escape');await page.locator('.main-nav-overflow').waitFor({state:'detached'});
    if(await more.isVisible())await page.waitForFunction(()=>document.querySelector('.main-nav-more-button')===document.activeElement);
    else assert.equal(await page.locator('.main-nav>a').count(),labels.length,'A removed overflow trigger must reveal every destination');
   }
   assert.deepEqual([...result.links.map(l=>l.text),...hidden],labels,`${mode} ${width}: missing menu destination`);
   reports.push({mode,width,...result,more:hidden.length});
   if(mode==='decorated'&&[320,930,1316,1645,2560].includes(width))await page.locator('.masthead').screenshot({path:`test-artifacts/inline-header-${width}.png`});
   if([320,930].includes(width)){
    if(hidden.includes('포인트 상점')){await more.click();await page.getByRole('menuitem',{name:'포인트 상점',exact:true}).click();}
    else await page.getByRole('link',{name:'포인트 상점',exact:true}).first().click();
    await page.waitForURL(base+'/shop');
    assert.equal(await page.locator('.main-nav-overflow').count(),0,'Selecting a destination must close the menu');
    await page.goto(base+'/arena',{waitUntil:'networkidle'});
   }
  }
  await context.close();
 }
 const failed=reports.filter(r=>r.links.some(l=>!l.visible)||!r.oneRow||r.overlap||r.overflow);
 await writeFile('test-artifacts/header-navigation.json',JSON.stringify({reports,errors,failed},null,2));console.log(JSON.stringify({checked:reports.length,failed,errors}));
 assert.deepEqual(errors,[]);assert.equal(failed.length,0,'Header moved, clipped or overlapped');
}finally{await browser?.close();server.kill();}
