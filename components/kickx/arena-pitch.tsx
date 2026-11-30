'use client';
import {usePlayerPhoto} from './player-photo';
import {formationRule} from '@/lib/kickx/squad';
import type {ArenaLineup} from '@/lib/kickx/arena';
import {cosmeticTheme} from '@/lib/kickx/engagement';
import {useEngagement} from './engagement-provider';
import {PitchScenery} from './pitch-scenery';
function ArenaFace({photo:url,name,position}:{photo?:string|null;name:string;position:string}){
 const{photo,onLoad,onError}=usePlayerPhoto(url);
 return <span className="arena-face"><span className="arena-face-photo">
  {photo?
   // eslint-disable-next-line @next/next/no-img-element
   <img src={photo} alt={name} loading="lazy" decoding="async" onLoad={onLoad} onError={onError}/>:
   <svg viewBox="0 0 64 64" role="img" aria-label={`${name} 기본 이미지`}><circle cx="32" cy="23" r="12"/><path d="M7 64c0-17 10-26 25-26s25 9 25 26Z"/></svg>}
 </span><small>{position}</small></span>;
}
function Lineup({team,side}:{team:ArenaLineup;side:'home'|'away'}){
 if(!team.players?.length||!team.formation)return <div className={`arena-half ${side} unavailable`}>이 경기의 스쿼드 배치 기록이 없습니다.</div>;
 const rows=formationRule(team.formation).rows;
 const ordered=side==='home'?[...rows].reverse():rows;
 return <div className={`arena-half ${side}`} aria-label={`${side==='home'?'내':'상대'} 스쿼드 · ${team.formation}`} style={{gridTemplateRows:`repeat(${rows.length},minmax(0,1fr))`}}>
  {ordered.map(row=><div className="arena-line" key={row.slots[0]}>{row.slots.map(slot=>{
   const player=team.players?.find(p=>p.slot===slot)??team.players?.[slot];
   return player?<div className="arena-footballer" key={slot} data-slot={slot} title={`${player.name} · ${player.position}`}><ArenaFace photo={player.photo} name={player.name} position={player.position}/><span className="arena-player-label">{player.name}</span></div>:null;
  })}</div>)}
 </div>;
}
export function ArenaPitch({home,away}:{home:ArenaLineup;away:ArenaLineup}){
 const{state}=useEngagement();
 const pitch=home.pitch!==undefined?home.pitch:state.loadout.pitch;
 const name=state.catalog.find(item=>item.id===pitch)?.name??(pitch?'장착 경기장':'기본 경기장');
 const theme=cosmeticTheme(pitch);
 return <section className="arena-stage" aria-label="양 팀 스쿼드 경기장"><header><span>{name}</span><small>상대 스쿼드 ↑ · 내 스쿼드 ↓</small></header>
  <div className={`pitch arena-pitch pitch-theme-${theme}`} data-pitch={pitch??'default'}>
   <svg className="arena-field-lines" viewBox="0 0 680 900" preserveAspectRatio="none" fill="none" aria-hidden="true"><rect x="18" y="18" width="644" height="864"/><path d="M18 450h644"/><circle cx="340" cy="450" r="68"/><circle cx="340" cy="450" r="3"/><path d="M180 18v125h320V18M250 18v50h180V18M180 882V757h320v125M250 882v-50h180v50"/><path d="M285 143a65 65 0 0 0 110 0M285 757a65 65 0 0 1 110 0"/></svg>
   <PitchScenery theme={theme}/>
   <div className="arena-pitch-team away"><strong>{away.nickname}</strong><span>{away.formation??'배치 기록 없음'}</span></div>
   <Lineup team={away} side="away"/><Lineup team={home} side="home"/>
   <div className="arena-pitch-team home"><strong>{home.nickname}</strong><span>{home.formation??'배치 기록 없음'}</span></div>
  </div>
 </section>;
}
