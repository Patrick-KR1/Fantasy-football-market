import 'server-only';
import {authenticatedClient,failure,HttpError,json,readJson,requireOrigin} from './http';
import {createAdminDatabase} from './admin-db';
import {simulateArena,type ArenaTeam} from '@/lib/kickx/arena';
type Stored={id:string;seed:string;createdAt:string;snapshot:{home:ArenaTeam;away:ArenaTeam}|null;result?:unknown};
const uuid=(v:unknown)=>{if(typeof v!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v))throw new HttpError(400,'대전 정보를 확인해 주세요.');return v;};
const messages:Record<string,string>={ARENA_INCOMPLETE_SQUAD:'포지션에 맞는 선수 11명을 스쿼드에 배치해 주세요.',ARENA_NO_OPPONENT:'상대의 방어 등록이 해제됐습니다. 다른 상대를 선택해 주세요.',ARENA_DAILY_LIMIT:'오늘의 대전 10회를 모두 사용했습니다.',ARENA_MATCH_RUNNING:'아직 경기가 진행 중입니다.',ARENA_DISABLED:'아레나 점검 중입니다.',MEMBER_SUSPENDED:'이용이 제한된 계정입니다.',ARENA_MATCH_NOT_FOUND:'경기를 찾을 수 없습니다.',ARENA_PROFILE_REQUIRED:'프로필 등록 후 이용해 주세요.'};
function checked<T>(r:{data:T|null;error:{message?:string}|null}):T{if(r.error)throw new HttpError(503,messages[r.error.message??'']??'아레나 요청이 지연되고 있습니다. 잠시 후 다시 확인해 주세요.');return r.data as T;}
function playback(m:Stored){if(!m.snapshot)return{id:m.id,createdAt:m.createdAt,result:m.result};return{id:m.id,createdAt:m.createdAt,result:simulateArena(m.id,m.seed,m.snapshot.home,m.snapshot.away)};}
export async function arenaGet(){try{
 const {user}=await authenticatedClient(),db=createAdminDatabase({requestTimeoutMs:8000});
 const state=checked(await db.rpc('kickx_arena_state',{p_user:user.id}));
 if(state.pending)state.pending=playback(state.pending);
 return json({status:'ready',data:state});
}catch(e){return failure(e);}}
export async function arenaPost(request:Request){try{
 requireOrigin(request);const{user}=await authenticatedClient(),body=await readJson(request) as Record<string,unknown>;
 if(!body||typeof body!=='object')throw new HttpError(400,'입력 내용을 확인해 주세요.');
 const db=createAdminDatabase({requestTimeoutMs:8000});
 if(body.action==='defense'){
  if(typeof body.enabled!=='boolean')throw new HttpError(400,'방어 등록 상태를 확인해 주세요.');
  checked(await db.rpc('kickx_arena_defend',{p_user:user.id,p_enabled:body.enabled}));return json({ok:true});
 }
 if(body.action==='start'){
  const match=checked(await db.rpc('kickx_arena_begin',{p_user:user.id,p_request:uuid(body.requestId),p_opponent:uuid(body.opponentId)}));
  return json(playback(match));
 }
 if(body.action==='finish'){
  const id=uuid(body.matchId),m=checked<Stored>(await db.rpc('kickx_arena_load',{p_user:user.id,p_match:id}));
  if(!m.snapshot)return json(m.result);
  const result=simulateArena(m.id,m.seed,m.snapshot.home,m.snapshot.away);
  return json(checked(await db.rpc('kickx_arena_finish',{p_user:user.id,p_match:id,p_result:result})));
 }
 if(body.action==='replay')return json(checked(await db.rpc('kickx_arena_replay',{p_user:user.id,p_match:uuid(body.matchId)})));
 throw new HttpError(400,'지원하지 않는 요청입니다.');
}catch(e){return failure(e);}}
