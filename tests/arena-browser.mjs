import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {loadTs} from './load-ts.mjs';
const{chromium}=await import(pathToFileURL(resolve(process.env.KICKX_BROWSER_MODULE||'/tmp/kickx-browser','node_modules/playwright/index.mjs')).href);
const formation=loadTs('../lib/kickx/squad.ts');
const mock=loadTs('../server/kickx/mock-data.ts',{'server-only':{},'@/lib/kickx/squad':loadTs('../lib/kickx/squad.ts')});
const base='http://localhost:3118',server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-H','localhost','-p','3118'],{stdio:'ignore'});
let browser;const errors=[];
try{
 for(let i=0;i<40;i++){try{if((await fetch(base)).ok)break;}catch{}if(i===39)throw Error('App did not start');await new Promise(r=>setTimeout(r,500));}
 await mkdir('test-artifacts',{recursive:true});browser=await chromium.launch({executablePath:process.env.KICKX_CHROMIUM_PATH||undefined});
 for(const width of[320,390,1440]){
  const context=await browser.newContext({viewport:{width,height:950},reducedMotion:'reduce'}),publicState={...mock.mockPublicData(),session:mock.mockSession,member:mock.mockMemberData()};
  let defense=false,gets=0,finishes=0,starts=0,finished=false;
  const lineup=(id,nickname,f)=>({id,nickname,formation:f,players:formation.formationRule(f).positions.map((position,slot)=>({id:id+slot,name:slot===10?'해리 케인':slot===8?'손흥민':['얀 오블라크','알렉산더 아놀드','버질 반 다이크','김민재','뤼카 에르난데스','로드리','페드리','주드 벨링엄','손흥민','무함마드 살라','해리 케인'][slot],position,slot,photo:slot===0?null:`https://example.test/arena-test-photos/${id}-${slot}${slot===1?'-missing':''}.svg`}))});
  const result={id:'browser-match',version:'squad-arena-v1',home:{...lineup('home','축구팬','4-2-3-1'),pitch:width===320?null:'pitch-cosmos'},away:lineup('away','상대팀','3-5-2'),score:{home:1,away:0},events:[{minute:0,kind:'kickoff',text:'전반 시작'},{minute:12,kind:'goal',side:'home',scorer:'해리 케인',assist:'손흥민',text:'골! 해리 케인, 손흥민의 도움.'},{minute:45,kind:'half',text:'후반 시작'},{minute:90,kind:'end',text:'경기 종료'}]};
  let pending=null;
  await context.route('https://example.test/arena-test-photos/**',route=>route.request().url().includes('-missing')?route.fulfill({status:404,body:''}):route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#dce5ee"/><circle cx="50" cy="35" r="22" fill="#63788c"/><path d="M10 100c0-45 80-45 80 0" fill="#63788c"/></svg>'}));
  await context.route('**/api/**',async route=>{
   const req=route.request(),path=new URL(req.url()).pathname;
   if(path==='/api/kickx/engagement')return route.fulfill({json:{status:'ready',data:{loadout:{pitch:'pitch-cosmos'},catalog:[{id:'pitch-cosmos',name:'스타라이트',category:'pitch'}]}}});
   if(path==='/api/kickx')return route.fulfill({json:{status:'ready',data:publicState}});
   if(path==='/api/kickx/arena'){
    if(req.method()==='POST'){
     const body=req.postDataJSON();assert.equal(body.userId,undefined);assert.equal(body.result,undefined);
     if(body.action==='defense'){defense=body.enabled;return route.fulfill({json:{ok:true}});}
     if(body.action==='start'){assert.equal(body.opponentId,undefined);starts++;pending={id:'browser-match',createdAt:new Date(Date.now()-31000).toISOString(),result};return route.fulfill({json:pending});}
     if(body.action==='finish'){finishes++;finished=true;pending=null;return route.fulfill({json:{...result,reward:3}});}
     return route.fulfill({json:result});
    }
    gets++;return route.fulfill({json:{status:'ready',data:{serverNow:new Date().toISOString(),complete:true,defense:{enabled:defense,nextRewardAt:new Date(Date.now()+43200000).toISOString()},tickets:finished?3:0,remaining:starts?9:10,opponentCount:1,pending,history:finished?[{id:'browser-match',opponent:'상대팀',home:1,away:0,outcome:'win',reward:3,at:new Date().toISOString()}]:[]}}});
   }
   return route.fulfill({json:{status:'ready',data:{hasUnread:false,items:[],daily:{items:[]},weekly:{items:[]},catalog:[],inventory:{},loadout:{},unclaimedDaily:[],attendance:[]}}});
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(base+'/arena',{waitUntil:'networkidle'});
  await page.getByRole('button',{name:'매칭 시작',exact:true}).waitFor();
  const nav=await page.locator('.primary-nav a').allTextContents();if(nav.length)assert.ok(nav.indexOf('스쿼드')<nav.indexOf('아레나')&&nav.indexOf('아레나')<nav.indexOf('랭킹'));
  await page.getByRole('switch').click();await page.waitForFunction(()=>document.querySelector('[role=switch]')?.getAttribute('aria-checked')==='true');
  await page.getByRole('button',{name:'매칭 시작',exact:true}).click();await page.locator('.arena-broadcast').waitFor();
  assert.match(await page.getByRole('list',{name:'축구팬 득점 기록'}).innerText(),/해리 케인[\s\S]*손흥민/);
  assert.ok(!(await page.getByRole('list',{name:'축구팬 득점 기록'}).innerText()).includes('축구팬'));
  assert.match(await page.locator('.arena-console header').innerText(),/후반전/);
  assert.match(await page.getByLabel('경기 시간',{exact:true}).innerText(),/^\d{2}:\d{2}$/);
  assert.equal(await page.getByText('전반 30초 · 후반 30초',{exact:true}).count(),0);
  assert.equal(await page.locator('.arena-opponents').count(),0);
  assert.equal(await page.locator('.arena-footballer').count(),22);
  assert.equal(await page.locator('.arena-shirt').count(),0);
  await page.locator('.arena-stage').scrollIntoViewIfNeeded();
  await page.waitForFunction(()=>document.querySelectorAll('.arena-face-photo svg').length===4&&[...document.querySelectorAll('.arena-face-photo img')].every(img=>img.complete&&img.naturalWidth>0));
  assert.equal(await page.locator('.arena-face-photo img').count(),18);
  assert.equal(await page.locator('.arena-face-photo svg').count(),4);
  assert.equal(await page.locator('.arena-face small').count(),22);
  assert.equal(await page.locator('.arena-half.home .arena-line').count(),5);
  assert.equal(await page.locator('.arena-half.away .arena-line').count(),4);
  assert.equal(await page.locator('.arena-pitch').getAttribute('data-pitch'),width===320?'default':'pitch-cosmos');
  assert.ok(Math.abs(Number(await page.getByRole('progressbar').getAttribute('aria-valuenow'))-50)<=1);
  const track=await page.getByRole('progressbar').boundingBox(),fill=await page.locator('.arena-defense-track i').boundingBox();
  assert.ok(Math.abs(fill.width/track.width-.5)<.02,'Defense gauge fill did not reflect elapsed time');
  assert.ok((await page.locator('.arena-summary').boundingBox()).height<95);
  const stage=await page.locator('.arena-stage').boundingBox(),consoleBox=await page.locator('.arena-console').boundingBox();
  if(width===1440)assert.ok(stage.width/consoleBox.width>2.9&&stage.width/consoleBox.width<3.1);
  else assert.ok(consoleBox.y>=stage.y+stage.height);
  const awayBox=await page.locator('.arena-half.away').boundingBox(),homeBox=await page.locator('.arena-half.home').boundingBox();
  assert.ok(awayBox.y+awayBox.height<homeBox.y);
  const before=gets;await page.waitForTimeout(650);assert.equal(gets,before,'Commentary polled the database');
  await page.screenshot({path:`test-artifacts/arena-live-${width}.png`,fullPage:true});
  pending={...pending,createdAt:new Date(Date.now()-60100).toISOString()};
  await page.reload({waitUntil:'networkidle'});await page.getByText('승리 · 골든 티켓 3장 지급 완료',{exact:true}).waitFor();
  assert.equal(finishes,1);assert.equal(starts,1);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.getByRole('button',{name:'대전 목록으로'}).click();await page.getByRole('button',{name:'기록 보기'}).waitFor();
  await page.getByRole('button',{name:'기록 보기'}).click();await page.getByText('경기 다시보기',{exact:true}).waitFor();assert.equal(finishes,1,'Replay awarded again');
  await context.close();
 }
 assert.deepEqual(errors,[]);console.log('Arena: compact summary, defense gauge, equipped/default pitch, 22 formation slots, 3:1 desktop layout, random matching, minute-second clock, grouped records, resume/replay and mobile widths passed');
}finally{await browser?.close();server.kill();}
