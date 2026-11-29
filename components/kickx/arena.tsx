'use client';
import Link from 'next/link';
import {useEffect,useRef,useState} from 'react';
import {Shield,Swords,Ticket} from 'lucide-react';
import {apiRequest} from '@/lib/kickx/client';
import {arenaMinute,arenaClock,defenseProgress,emptyArena,type ArenaMatch,type ArenaResult,type ArenaEvent} from '@/lib/kickx/arena';
import {usePlatform,useResource} from './provider';
import {MemberNotice,PageHeading} from './ui';
import {ArenaPitch} from './arena-pitch';
function duration(ms:number,roundUp=false){
 const minutes=Math.max(0,roundUp?Math.ceil(ms/60000):Math.floor(ms/60000));
 return `${Math.floor(minutes/60)}시간 ${String(minutes%60).padStart(2,'0')}분`;
}
function GoalRecords({nickname,goals,side}:{nickname:string;goals:ArenaEvent[];side:'home'|'away'}){
 return <div className={`arena-team-records ${side}`}><strong>{nickname}</strong><ul aria-label={`${nickname} 득점 기록`}>
  {goals.length?goals.map((g,i)=><li key={i}><b><time>{g.minute}′</time> {g.scorer}</b>{g.assist&&<span>도움 {g.assist}</span>}</li>):<li className="no-goals">득점 없음</li>}
 </ul></div>;
}
export function ArenaScreen(){
 const{data}=usePlatform(),signed=!!data.session?.profile;
 const remote=useResource(signed?'/api/kickx/arena':null,emptyArena);
 const[stateMatch,setMatch]=useState<ArenaMatch|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[now,setNow]=useState(Date.now()),[settled,setSettled]=useState<string|null>(null),[replay,setReplay]=useState(false);
 const reloadArena=remote.reload;
 const requestId=useRef<string|null>(null),finishing=useRef(false),offset=useRef(0);
 useEffect(()=>{if(remote.data.serverNow)offset.current=Date.parse(remote.data.serverNow)-Date.now();},[remote.data.serverNow]);
 const match=stateMatch??remote.data.pending;
 useEffect(()=>{
  if((!match||replay)&&!remote.data.defense.enabled)return;
  const timer=setInterval(()=>setNow(Date.now()),match&&!replay?200:1000);return()=>clearInterval(timer);
 },[match,replay,remote.data.defense.enabled]);
 const nextRewardAt=remote.data.defense.enabled?remote.data.defense.nextRewardAt:undefined;
 useEffect(()=>{
  if(!nextRewardAt)return;
  const end=Date.parse(nextRewardAt);if(!Number.isFinite(end))return;
  const timer=setTimeout(remote.reload,Math.max(1000,Math.min(2147483647,end-Date.now()-offset.current+1200)));
  return()=>clearTimeout(timer);
 },[nextRewardAt,remote.reload]);
 const elapsed=match?replay?60000:now+offset.current-Date.parse(match.createdAt):0;
 const minute=arenaMinute(elapsed),clock=arenaClock(elapsed);
 async function finish(id:string){if(finishing.current)return;finishing.current=true;if(match)setMatch(match);setError('');try{
  await apiRequest('/api/kickx/arena','POST',{action:'finish',matchId:id});setSettled(id);remote.reload();
 }catch(e){setError(e instanceof Error?e.message:'경기 결과 저장에 실패했습니다.');}finally{finishing.current=false;}}
 useEffect(()=>{if(match&&!replay&&minute===90&&settled!==match.id&&!error)void finish(match.id);},[match,minute,replay,settled,error]); // eslint-disable-line react-hooks/exhaustive-deps
 async function defend(){setBusy(true);setError('');try{await apiRequest('/api/kickx/arena','POST',{action:'defense',enabled:!remote.data.defense.enabled});remote.reload();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 async function start(){setBusy(true);setError('');try{
  requestId.current??=crypto.randomUUID();
  const m=await apiRequest<ArenaMatch>('/api/kickx/arena','POST',{action:'start',requestId:requestId.current});
  requestId.current=null;setReplay(false);setSettled(null);setNow(Date.now());setMatch(m);remote.reload();
 }catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 async function showReplay(id:string){setBusy(true);setError('');try{
  const result=await apiRequest<ArenaResult>('/api/kickx/arena','POST',{action:'replay',matchId:id});setMatch({id,createdAt:'',result});setReplay(true);
 }catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 const events=match?.result.events.filter(e=>e.minute<=minute)??[],goals=events.filter(e=>e.kind==='goal');
 const homeGoals=goals.filter(e=>e.side==='home'),awayGoals=goals.filter(e=>e.side==='away');
 const home=homeGoals.length,away=awayGoals.length,active=!!match&&!replay&&settled!==match.id;
 const progress=defenseProgress(nextRewardAt,now+offset.current);
 useEffect(()=>{
  if(!signed||active)return;
  const visible=()=>{if(document.visibilityState==='visible')reloadArena();};
  window.addEventListener('focus',visible);return()=>window.removeEventListener('focus',visible);
 },[signed,active,reloadArena]);
 return <>
  <div className="arena-heading"><PageHeading eyebrow="SQUAD ARENA" title="아레나" description="내 스쿼드로 도전하고 골든 티켓을 모으세요."/></div>
  {!signed?<MemberNotice/>:<div className="arena-page">
   <div className="arena-summary" aria-label="아레나 이용 정보">
    <span><Ticket size={17}/><span>골든 티켓</span><strong>{remote.data.tickets.toLocaleString()}장</strong></span>
    <span><Swords size={17}/><span>남은 대전</span><strong>{remote.data.remaining}<small> / 10회</small></strong></span>
    <span className="arena-reward-note">승리 3장 · 무승부 1장 · 패배 0장</span>
   </div>
   {remote.status==='loading'&&<p role="status">아레나를 불러오고 있습니다.</p>}
   {remote.status==='error'&&<div role="alert" className="arena-error">아레나 정보를 불러오지 못했습니다. <button className="button secondary small" onClick={remote.reload}>다시 확인</button></div>}
   {error&&<p role="alert" className="arena-error">{error}</p>}
   <section className={`arena-defense ${remote.data.defense.enabled?'enabled':''}`} aria-label="방어팀 등록">
    <div className="arena-defense-label"><h2><Shield size={19}/> 방어팀 <b>{remote.data.defense.enabled?'ON':'OFF'}</b></h2><p>11명 미만이면 자동 해제</p></div>
    <div className="arena-defense-progress"><div><span>{remote.data.defense.enabled?`유지 ${duration(progress.elapsedMs)}`:'방어 등록 후 유지 시간이 쌓입니다.'}</span><small>24시간마다 <b>티켓 1장</b></small></div>
     <div className="arena-defense-track" role="progressbar" aria-label="다음 방어 보상까지 유지 시간" aria-valuemin={0} aria-valuemax={100} aria-valuenow={remote.data.defense.enabled?Math.floor(progress.percent):0} aria-valuetext={remote.data.defense.enabled?`다음 보상까지 ${duration(progress.remainingMs,true)}`:'방어팀 미등록'}><i style={{width:`${remote.data.defense.enabled?progress.percent:0}%`}}/></div>
     <small>{remote.data.defense.enabled?progress.remainingMs>0?`다음 보상까지 ${duration(progress.remainingMs,true)}`:'보상 지급 확인 중':'등록 중인 내 스쿼드에 다른 이용자가 도전할 수 있습니다.'}</small>
    </div>
    <button type="button" role="switch" aria-checked={remote.data.defense.enabled} className="button secondary small" disabled={busy||remote.status!=='ready'||(!remote.data.complete&&!remote.data.defense.enabled)} onClick={()=>void defend()}>{remote.data.defense.enabled?'등록 해제':'방어팀 등록'}</button>
   </section>
   {remote.status==='ready'&&!remote.data.complete&&<p className="arena-guide">공격과 방어 등록에는 포지션에 맞는 선수 11명이 필요합니다. <Link href="/squad">스쿼드 구성하기 →</Link></p>}
   {!active&&<section className="arena-matchmaking"><div><h2>랜덤 매칭</h2><p>등록된 방어팀 중 한 팀과 무작위로 대전합니다. <span>매일 0시 · 10회 초기화</span></p></div><button className="button" disabled={busy||remote.status!=='ready'||!remote.data.complete||remote.data.remaining===0} onClick={()=>void start()}><Swords size={18}/>{busy?'매칭 중…':'매칭 시작'}</button></section>}
   {match&&<section className="arena-broadcast" aria-label="경기 문자중계">
    <div className="arena-matchview">
     <ArenaPitch home={match.result.home} away={match.result.away}/>
     <aside className="arena-console"><header><span>{replay?'경기 다시보기':minute===90?'경기 종료':minute>=45?'후반전':'전반전'}</span><strong className="num" aria-label="경기 시간">{clock}</strong></header>
      <div className="arena-scoreboard"><GoalRecords nickname={match.result.home.nickname} goals={homeGoals} side="home"/><b className="arena-score num">{home} : {away}</b><GoalRecords nickname={match.result.away.nickname} goals={awayGoals} side="away"/></div>
      <div className="arena-progress" aria-hidden="true"><i style={{width:`${minute/90*100}%`}}/></div>
      <div className="arena-commentary-title">문자중계 <span>LIVE</span></div>
      <ol className="arena-events" aria-live="polite" aria-relevant="additions">{[...events].reverse().map(e=><li key={e.minute} className={`${e.kind} ${e.side??''}`}><time>{e.minute}′</time><span>{e.text}</span></li>)}</ol>
     </aside>
    </div>
    {minute===90&&<div className="arena-result">{!replay&&settled!==match.id?<><p>{error?'결과 저장을 다시 시도해 주세요.':'경기 결과와 보상을 저장하고 있습니다.'}</p>{error&&<button className="button" onClick={()=>void finish(match.id)}>결과 저장 다시 시도</button>}</>:<><strong>{home>away?'승리 · 골든 티켓 3장':home===away?'무승부 · 골든 티켓 1장':'패배 · 골든 티켓 0장'}{replay?' · 지급된 경기':' 지급 완료'}</strong><button className="button secondary small" onClick={()=>{setMatch(null);setReplay(false);setError('');remote.reload();}}>대전 목록으로</button></>}</div>}
   </section>}
   <section className="arena-history-section"><h2>최근 대전 기록</h2><div className="arena-history">{remote.data.history.map(h=><article key={h.id}><span>{new Date(h.at).toLocaleDateString('ko-KR',{timeZone:'Asia/Seoul'})}</span><b className={h.outcome}>{h.outcome==='win'?'승':h.outcome==='draw'?'무':'패'}</b><strong>vs {h.opponent}</strong><span>{h.home} : {h.away}</span><span>티켓 +{h.reward}</span><button className="button secondary small" disabled={busy||active} onClick={()=>void showReplay(h.id)}>기록 보기</button></article>)}</div>{!remote.data.history.length&&<p className="arena-empty">아직 대전 기록이 없습니다.</p>}</section>
  </div>}
 </>;
}
