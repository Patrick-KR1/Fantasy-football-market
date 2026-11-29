'use client';
import Link from 'next/link';
import {useEffect,useRef,useState} from 'react';
import {Shield,Swords,Ticket,Trophy} from 'lucide-react';
import {apiRequest} from '@/lib/kickx/client';
import {arenaMinute,emptyArena,type ArenaMatch,type ArenaResult} from '@/lib/kickx/arena';
import {usePlatform,useResource} from './provider';
import {MemberNotice,PageHeading} from './ui';
export function ArenaScreen(){
 const{data}=usePlatform(),signed=!!data.session?.profile;
 const remote=useResource(signed?'/api/kickx/arena':null,emptyArena);
 const[stateMatch,setMatch]=useState<ArenaMatch|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[now,setNow]=useState(Date.now()),[settled,setSettled]=useState<string|null>(null),[replay,setReplay]=useState(false);
 const requestId=useRef<string|null>(null),finishing=useRef(false),offset=useRef(0);
 useEffect(()=>{if(remote.data.serverNow)offset.current=Date.parse(remote.data.serverNow)-Date.now();},[remote.data.serverNow]);
 const match=stateMatch??remote.data.pending;
 useEffect(()=>{if(!match||replay)return;const timer=setInterval(()=>setNow(Date.now()),200);return()=>clearInterval(timer);},[match,replay]);
 const elapsed=match?now+offset.current-Date.parse(match.createdAt):0,minute=replay?90:arenaMinute(elapsed);
 async function finish(id:string){if(finishing.current)return;finishing.current=true;if(match)setMatch(match);setError('');try{
  await apiRequest('/api/kickx/arena','POST',{action:'finish',matchId:id});setSettled(id);remote.reload();
 }catch(e){setError(e instanceof Error?e.message:'경기 결과 저장에 실패했습니다.');}finally{finishing.current=false;}}
 useEffect(()=>{if(match&&!replay&&minute===90&&settled!==match.id&&!error)void finish(match.id);},[match,minute,replay,settled,error]); // eslint-disable-line react-hooks/exhaustive-deps
 async function defend(){setBusy(true);setError('');try{await apiRequest('/api/kickx/arena','POST',{action:'defense',enabled:!remote.data.defense.enabled});remote.reload();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 async function start(opponentId:string){setBusy(true);setError('');try{
  requestId.current??=crypto.randomUUID();const m=await apiRequest<ArenaMatch>('/api/kickx/arena','POST',{action:'start',requestId:requestId.current,opponentId});
  requestId.current=null;setReplay(false);setSettled(null);setNow(Date.now());setMatch(m);remote.reload();
 }catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 async function showReplay(id:string){setBusy(true);setError('');try{
  const result=await apiRequest<ArenaResult>('/api/kickx/arena','POST',{action:'replay',matchId:id});setMatch({id,createdAt:'',result});setReplay(true);
 }catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 const events=match?.result.events.filter(e=>e.minute<=minute)??[],goals=events.filter(e=>e.kind==='goal');
 const home=goals.filter(e=>e.side==='home').length,away=goals.filter(e=>e.side==='away').length;
 const active=!!match&&!replay&&settled!==match.id;
 return <>
  <PageHeading eyebrow="SQUAD ARENA" title="아레나" description="내 스쿼드로 도전하고, 방어팀을 등록해 골든 티켓을 모으세요."/>
  {!signed?<MemberNotice/>:<div className="arena-page">
   <div className="arena-stats"><div><Ticket/><span>골든 티켓</span><strong>{remote.data.tickets.toLocaleString()}<small>장</small></strong></div><div><Swords/><span>오늘 남은 대전</span><strong>{remote.data.remaining}<small>/ 10회</small></strong></div><div><Trophy/><span>대전 보상</span><strong>승 3 · 무 1 · 패 0<small>장</small></strong></div></div>
   {remote.status==='loading'&&<p role="status">아레나를 불러오고 있습니다.</p>}
   {remote.status==='error'&&<div role="alert" className="arena-error">아레나 정보를 불러오지 못했습니다. <button className="button secondary small" onClick={remote.reload}>다시 확인</button></div>}
   {error&&<p role="alert" className="arena-error">{error}</p>}
   <section className={`arena-defense ${remote.data.defense.enabled?'enabled':''}`}><div><h2><Shield size={24}/> 방어팀 <b>{remote.data.defense.enabled?'ON':'OFF'}</b></h2><p>{remote.data.defense.enabled?'다른 이용자가 내 현재 스쿼드에 도전할 수 있습니다.':'스쿼드 11명을 완성하고 방어팀을 등록하세요.'}</p><small>등록을 24시간 유지할 때마다 골든 티켓 1장 · 11명 미만이 되면 자동 OFF</small>{remote.data.defense.enabled&&remote.data.defense.nextRewardAt&&<p>다음 보상: {new Date(remote.data.defense.nextRewardAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})}</p>}</div><button type="button" role="switch" aria-checked={remote.data.defense.enabled} className="button" disabled={busy||remote.status!=='ready'||(!remote.data.complete&&!remote.data.defense.enabled)} onClick={()=>void defend()}>{remote.data.defense.enabled?'방어 등록 해제':'방어팀 등록'}</button></section>
   {remote.status==='ready'&&!remote.data.complete&&<p className="arena-guide">공격과 방어 등록에는 포지션에 맞는 선수 11명이 필요합니다. <Link href="/squad">스쿼드 구성하기 →</Link></p>}
   {match&&<section className="arena-broadcast" aria-label="경기 문자중계"><header><span>{replay?'경기 다시보기':minute===90?'경기 종료':minute>=45?'후반전':'전반전'}</span><strong className="num">{minute}′</strong><small>전반 30초 · 후반 30초</small></header><div className="arena-score"><strong>{match.result.home.nickname}</strong><b className="num">{home} : {away}</b><strong>{match.result.away.nickname}</strong></div><div className="arena-goals">{goals.length?goals.map((g,i)=><p key={i}><b>{g.minute}′ {g.scorer}</b>{g.assist&&<span> · 도움 {g.assist}</span>}<small>{g.side==='home'?match.result.home.nickname:match.result.away.nickname}</small></p>):<p>아직 득점이 없습니다.</p>}</div><div className="arena-progress"><i style={{width:`${minute/90*100}%`}}/></div><ol className="arena-events" aria-live="polite" aria-relevant="additions">{[...events].reverse().map(e=><li key={e.minute} className={e.kind}><time>{e.minute}′</time><span>{e.text}</span></li>)}</ol>{minute===90&&<div className="arena-result">{!replay&&settled!==match.id?<><p>{error?'결과 저장을 다시 시도해 주세요.':'경기 결과와 보상을 저장하고 있습니다.'}</p>{error&&<button className="button" onClick={()=>void finish(match.id)}>결과 저장 다시 시도</button>}</>:<><strong>{home>away?'승리 · 골든 티켓 3장':home===away?'무승부 · 골든 티켓 1장':'패배 · 골든 티켓 0장'}{replay?' · 지급된 경기':' 지급 완료'}</strong><button className="button secondary" onClick={()=>{setMatch(null);setReplay(false);setError('');remote.reload();}}>대전 목록으로</button></>}</div>}</section>}
   {!active&&<section><h2>등록된 방어팀</h2><p className="fine-print">매일 한국 시간 0시에 대전 횟수가 초기화됩니다. 경기는 실제 시간 1분 동안 진행됩니다.</p><div className="arena-opponents">{remote.data.opponents.map(o=><article key={o.id}><div><Shield/><strong>{o.nickname}</strong><span>{o.formation}</span></div><button className="button" disabled={busy||!remote.data.complete||remote.data.remaining===0} onClick={()=>void start(o.id)}>대전하기</button></article>)}</div>{remote.status==='ready'&&!remote.data.opponents.length&&<p className="arena-empty">현재 등록된 다른 이용자의 방어팀이 없습니다.</p>}</section>}
   <section><h2>최근 대전 기록</h2><div className="arena-history">{remote.data.history.map(h=><article key={h.id}><span>{new Date(h.at).toLocaleDateString('ko-KR',{timeZone:'Asia/Seoul'})}</span><b className={h.outcome}>{h.outcome==='win'?'승':h.outcome==='draw'?'무':'패'}</b><strong>vs {h.opponent}</strong><span>{h.home} : {h.away}</span><span>티켓 +{h.reward}</span><button className="button secondary small" disabled={busy||active} onClick={()=>void showReplay(h.id)}>기록 보기</button></article>)}</div>{!remote.data.history.length&&<p className="arena-empty">아직 대전 기록이 없습니다.</p>}</section>
  </div>}
 </>;
}
