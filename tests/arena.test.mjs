import test from 'node:test';
import assert from 'node:assert/strict';
import {loadTs} from './load-ts.mjs';
const {simulateArena,arenaMinute,arenaClock,defenseProgress}=loadTs('../lib/kickx/arena.ts');
const team=(id)=>({id,nickname:id,formation:'4-3-3',players:Array.from({length:11},(_,i)=>({id:id+i,name:'선수'+i,position:i===0?'GK':i<5?'DF':i<8?'MF':'FW',form:7,reference:7,appearances:5,stats:{goals:i>7?2:0}}))});
test('the server seed fixes scores, scorer identities, assists and commentary',()=>{
 const h=team('home'),a=team('away'),r=simulateArena('match','seed',h,a);
 assert.deepEqual(r,simulateArena('match','seed',h,a));
 for(const side of ['home','away']){
  const goals=r.events.filter(e=>e.kind==='goal'&&e.side===side),players=(side==='home'?h:a).players;
  assert.equal(r.score[side],goals.length);
  for(const g of goals){assert.ok(players.some(p=>p.name===g.scorer&&p.position!=='GK'));if(g.assist){assert.ok(players.some(p=>p.name===g.assist));assert.notEqual(g.assist,g.scorer);}}
 }
 assert.ok(r.events.some(e=>e.minute===45&&e.kind==='half'));assert.equal(r.events.at(-1).minute,90);
 const rich=structuredClone(h);rich.price=999999999;rich.balance=999999999;
 assert.deepEqual(simulateArena('match','seed',rich,a),r);
});
test('a minute of real time is split into two thirty-second halves',()=>{
 assert.equal(arenaMinute(-100),0);assert.equal(arenaMinute(0),0);assert.equal(arenaMinute(29999),44);assert.equal(arenaMinute(30000),45);assert.equal(arenaMinute(59999),89);assert.equal(arenaMinute(60000),90);assert.equal(arenaMinute(80000),90);
});

test('match clock includes simulated seconds and defense progress follows the next reward',()=>{
 assert.equal(arenaClock(0),'00:00');assert.equal(arenaClock(1000),'01:30');assert.equal(arenaClock(30000),'45:00');assert.equal(arenaClock(45000),'67:30');assert.equal(arenaClock(60000),'90:00');assert.equal(arenaClock(90000),'90:00');
 const now=Date.parse('2026-11-29T00:00:00Z');
 assert.deepEqual(defenseProgress(new Date(now+43200000).toISOString(),now),{percent:50,remainingMs:43200000,elapsedMs:43200000});
 assert.equal(defenseProgress(new Date(now-1).toISOString(),now).percent,100);
 assert.equal(defenseProgress(undefined,now).percent,0);
});
test('lineups preserve match-start slots and formation without exposing performance inputs',()=>{
 const h=team('home');h.pitch='pitch-cosmos';h.formation='3-5-2';
 const r=simulateArena('match','seed',h,team('away'));
 assert.equal(r.home.formation,'3-5-2');assert.equal(r.home.pitch,'pitch-cosmos');assert.equal(r.home.players.length,11);
 assert.deepEqual(r.home.players.map(p=>p.slot),Array.from({length:11},(_,i)=>i));
 assert.equal(r.home.players[0].stats,undefined);assert.equal(r.home.players[0].form,undefined);
 assert.ok(r.events.every(e=>!e.text.includes('home')&&!e.text.includes('away')));
});
