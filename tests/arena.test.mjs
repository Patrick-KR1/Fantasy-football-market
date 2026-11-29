import test from 'node:test';
import assert from 'node:assert/strict';
import {loadTs} from './load-ts.mjs';
const {simulateArena,arenaMinute}=loadTs('../lib/kickx/arena.ts');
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
