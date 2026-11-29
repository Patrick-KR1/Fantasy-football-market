import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {loadTs} from './load-ts.mjs';
const{chromium}=await import(pathToFileURL(resolve(process.env.KICKX_BROWSER_MODULE||'/tmp/kickx-browser','node_modules/playwright/index.mjs')).href);
const mock=loadTs('../server/kickx/mock-data.ts',{'server-only':{},'@/lib/kickx/squad':loadTs('../lib/kickx/squad.ts')});
const base='http://localhost:3118',server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-H','localhost','-p','3118'],{stdio:'ignore'});
let browser;const errors=[];
try{
 for(let i=0;i<40;i++){try{if((await fetch(base)).ok)break;}catch{}if(i===39)throw Error('App did not start');await new Promise(r=>setTimeout(r,500));}
 await mkdir('test-artifacts',{recursive:true});browser=await chromium.launch({executablePath:process.env.KICKX_CHROMIUM_PATH||undefined});
 for(const width of[320,390,1440]){
  const context=await browser.newContext({viewport:{width,height:950}}),publicState={...mock.mockPublicData(),session:mock.mockSession,member:mock.mockMemberData()};
  let defense=false,gets=0,finishes=0,starts=0,finished=false;
  const result={id:'browser-match',version:'squad-arena-v1',home:{id:'home',nickname:'축구팬'},away:{id:'away',nickname:'상대팀'},score:{home:1,away:0},events:[{minute:0,kind:'kickoff',text:'전반 시작'},{minute:12,kind:'goal',side:'home',scorer:'해리 케인',assist:'손흥민',text:'골! 해리 케인, 손흥민의 도움.'},{minute:45,kind:'half',text:'후반 시작'},{minute:90,kind:'end',text:'경기 종료'}]};
  let pending=null;
  await context.route('**/api/**',async route=>{
   const req=route.request(),path=new URL(req.url()).pathname;
   if(path==='/api/kickx')return route.fulfill({json:{status:'ready',data:publicState}});
   if(path==='/api/kickx/arena'){
    if(req.method()==='POST'){
     const body=req.postDataJSON();assert.equal(body.userId,undefined);assert.equal(body.result,undefined);
     if(body.action==='defense'){defense=body.enabled;return route.fulfill({json:{ok:true}});}
     if(body.action==='start'){starts++;pending={id:'browser-match',createdAt:new Date(Date.now()-31000).toISOString(),result};return route.fulfill({json:pending});}
     if(body.action==='finish'){finishes++;finished=true;pending=null;return route.fulfill({json:{...result,reward:3}});}
     return route.fulfill({json:result});
    }
    gets++;return route.fulfill({json:{status:'ready',data:{serverNow:new Date().toISOString(),complete:true,defense:{enabled:defense,nextRewardAt:new Date(Date.now()+86400000).toISOString()},tickets:finished?3:0,remaining:starts?9:10,opponents:[{id:'00000000-0000-0000-0000-000000000802',nickname:'상대팀',formation:'4-3-3'}],pending,history:finished?[{id:'browser-match',opponent:'상대팀',home:1,away:0,outcome:'win',reward:3,at:new Date().toISOString()}]:[]}}});
   }
   return route.fulfill({json:{status:'ready',data:{hasUnread:false,items:[],daily:{items:[]},weekly:{items:[]},catalog:[],inventory:{},loadout:{},unclaimedDaily:[],attendance:[]}}});
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(base+'/arena',{waitUntil:'networkidle'});
  await page.getByRole('button',{name:'대전하기',exact:true}).waitFor();
  const nav=await page.locator('.primary-nav a').allTextContents();if(nav.length)assert.ok(nav.indexOf('스쿼드')<nav.indexOf('아레나')&&nav.indexOf('아레나')<nav.indexOf('랭킹'));
  await page.getByRole('switch').click();await page.waitForFunction(()=>document.querySelector('[role=switch]')?.getAttribute('aria-checked')==='true');
  await page.getByRole('button',{name:'대전하기',exact:true}).click();await page.locator('.arena-broadcast').waitFor();
  assert.match(await page.locator('.arena-goals').innerText(),/해리 케인[\s\S]*손흥민/);assert.match(await page.locator('.arena-broadcast header').innerText(),/후반전/);
  const before=gets;await page.waitForTimeout(650);assert.equal(gets,before,'Commentary polled the database');
  await page.screenshot({path:`test-artifacts/arena-live-${width}.png`,fullPage:true});
  pending={...pending,createdAt:new Date(Date.now()-60100).toISOString()};
  await page.reload({waitUntil:'networkidle'});await page.getByText('승리 · 골든 티켓 3장 지급 완료',{exact:true}).waitFor();
  assert.equal(finishes,1);assert.equal(starts,1);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.getByRole('button',{name:'대전 목록으로'}).click();await page.getByRole('button',{name:'기록 보기'}).waitFor();
  await page.getByRole('button',{name:'기록 보기'}).click();await page.getByText('경기 다시보기',{exact:true}).waitFor();assert.equal(finishes,1,'Replay awarded again');
  await context.close();
 }
 assert.deepEqual(errors,[]);console.log('Arena: defense toggle, halftime commentary, scorers/assists, no polling, reload settlement, replay, mobile widths passed');
}finally{await browser?.close();server.kill();}
