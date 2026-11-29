import test from 'node:test';
import assert from 'node:assert/strict';
import {loadTs} from './load-ts.mjs';
const engine=loadTs('../lib/kickx/arena.ts');
const user='00000000-0000-0000-0000-000000000801',opponent='00000000-0000-0000-0000-000000000802',id='00000000-0000-0000-0000-000000000803';
const team=id=>({id,nickname:id,players:Array.from({length:11},(_,n)=>({id:id+n,name:'선수'+n,position:n===0?'GK':'FW',appearances:0,stats:{}}))});
const stored={id,seed:'private-server-seed',createdAt:'2026-11-29T00:00:00Z',snapshot:{home:team(user),away:team(opponent)}};
class HttpError extends Error{constructor(status,message){super(message);this.status=status;}}
function api({signed=true,origin=true}={}){
 const calls=[];
 const db={rpc:async(name,args)=>{calls.push({name,args});return {data:name==='kickx_arena_load'||name==='kickx_arena_match'?stored:name==='kickx_arena_state'?{pending:stored}:args.p_result??null,error:null};}};
 const handlers=loadTs('../server/kickx/arena.ts',{'server-only':{},'./http':{authenticatedClient:async()=>{if(!signed)throw new HttpError(401,'AUTH');return{user:{id:user}};},requireOrigin:()=>{if(!origin)throw new HttpError(403,'ORIGIN');},readJson:r=>r.json(),json:data=>Response.json(data),HttpError,failure:e=>Response.json({error:e.message},{status:e.status||500})},'./admin-db':{createAdminDatabase:()=>db},'@/lib/kickx/arena':engine});
 return {...handlers,calls};
}
const request=body=>new Request('https://kickx.test/api/kickx/arena',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
test('arena reads authenticate and omit the simulation seed and source snapshot',async()=>{
 const a=api(),body=await(await a.arenaGet()).json();
 assert.equal(a.calls[0].args.p_user,user);assert.equal(body.data.pending.seed,undefined);assert.equal(body.data.pending.snapshot,undefined);assert.ok(body.data.pending.result.events.length>0);
});
test('settlement ignores a client result and derives the result from the owned DB snapshot',async()=>{
 const a=api();await a.arenaPost(request({action:'finish',matchId:id,userId:opponent,result:{score:{home:40,away:0}}}));
 const finish=a.calls.find(c=>c.name==='kickx_arena_finish');
 assert.equal(finish.args.p_user,user);assert.deepEqual(finish.args.p_result,engine.simulateArena(id,stored.seed,stored.snapshot.home,stored.snapshot.away));
});
test('guests, cross-origin requests and invalid input cannot reach privileged arena RPCs',async()=>{
 for(const settings of [{signed:false},{origin:false}]){const a=api(settings),r=await a.arenaPost(request({action:'start',requestId:id,opponentId:opponent}));assert.ok([401,403].includes(r.status));assert.equal(a.calls.length,0);}
 for(const body of [{action:'start',requestId:'invalid',opponentId:opponent},{action:'defense',enabled:'true'},{action:'finish',matchId:'bad'},{action:'unrecognized'}]){const a=api();assert.equal((await a.arenaPost(request(body))).status,400);assert.equal(a.calls.length,0);}
});

test('matchmaking ignores a supplied opponent and asks the server to select a defense',async()=>{
 const a=api();const r=await a.arenaPost(request({action:'start',requestId:id,opponentId:'client-selected-opponent'}));
 assert.equal(r.status,200);assert.deepEqual(a.calls[0],{name:'kickx_arena_match',args:{p_user:user,p_request:id}});
});
