export type ArenaPlayer={id:string;name:string;position:string;form:number|null;reference:number|null;appearances:number;slot?:number;photo?:string|null;clubId?:string;stats:Record<string,number|null>};
export type ArenaTeam={id:string;nickname:string;formation:string;pitch?:string|null;players:ArenaPlayer[]};
export type ArenaEvent={minute:number;kind:'kickoff'|'attack'|'save'|'goal'|'half'|'end';side?:'home'|'away';text:string;scorer?:string;assist?:string};
export type ArenaLineup={id:string;nickname:string;formation?:string;pitch?:string|null;players?:Pick<ArenaPlayer,'id'|'name'|'position'|'slot'|'photo'|'clubId'>[]};
export type ArenaResult={version:string;id:string;home:ArenaLineup;away:ArenaLineup;score:{home:number;away:number};events:ArenaEvent[]};
export type ArenaMatch={id:string;createdAt:string;result:ArenaResult};
export type ArenaState={serverNow:string;complete:boolean;defense:{enabled:boolean;registeredAt?:string;nextRewardAt?:string};tickets:number;remaining:number;resetsAt:string;opponentCount:number;pending:ArenaMatch|null;history:{id:string;opponent:string;home:number;away:number;outcome:string;reward:number;at:string}[]};
export const emptyArena=():ArenaState=>({serverNow:'',complete:false,defense:{enabled:false},tickets:0,remaining:10,resetsAt:'',opponentCount:0,pending:null,history:[]});
const finite=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)?n:0;
function strength(team:ArenaTeam){
 return team.players.reduce((sum,p)=>{
  const form=finite(p.form),reference=finite(p.reference);
  const ratio=reference>0?Math.max(.5,Math.min(1.6,form/reference)):1;
  const games=Math.max(1,finite(p.appearances));
  const actions=finite(p.stats?.goals)+finite(p.stats?.assists)+.2*(finite(p.stats?.tackles)+finite(p.stats?.saves));
  return sum+ratio+Math.min(.3,actions/games*.04);
 },0)/11;
}
/** Server derives the entire simulation from a stored random seed and fixed squads.
 * Player price and member wealth are deliberately absent from the calculation. */
export function simulateArena(id:string,seed:string,home:ArenaTeam,away:ArenaTeam):ArenaResult{
 let state=2166136261;for(const c of seed)state=Math.imul(state^c.charCodeAt(0),16777619)>>>0;
 const random=()=>{state^=state<<13;state^=state>>>17;state^=state<<5;return(state>>>0)/4294967296;};
 const hs=strength(home),as=strength(away),score={home:0,away:0};
 const events:ArenaEvent[]=[{minute:0,kind:'kickoff',text:'주심의 휘슬! 전반전이 시작됩니다.'}];
 for(let minute=3;minute<90;minute+=3){
  if(minute===45){events.push({minute:45,kind:'half',text:'전반 종료. 후반전이 시작됩니다.'});continue;}
  const side=random()<hs/(hs+as)?'home':'away',team=side==='home'?home:away;
  const attackers=team.players.filter(p=>p.position!=='GK');
  const weights=attackers.map(p=>p.position==='FW'?4:p.position==='MF'?2:1);
  let pick=random()*weights.reduce((a,b)=>a+b,0),index=0;
  while(index<weights.length-1&&pick>=weights[index]){pick-=weights[index++];}
  const player=attackers[index],others=attackers.filter(p=>p.id!==player.id),assist=others[Math.floor(random()*others.length)];
  const goal=random()<.13*Math.min(1.4,(side==='home'?hs/as:as/hs));
  if(goal){score[side]++;const assisted=random()<.78;events.push({minute,kind:'goal',side,scorer:player.name,...(assisted?{assist:assist.name}:{}),text:`골! ${player.name}, 골망을 흔듭니다!${assisted?` ${assist.name}의 도움.`:''}`});}
  else{const saved=random()<.4;events.push({minute,kind:saved?'save':'attack',side,text:saved?`${player.name}의 슈팅! 상대 골키퍼가 막아냅니다.`:`${player.name}을 중심으로 공격을 전개합니다.`});}
 }
 events.push({minute:90,kind:'end',text:`경기 종료! 최종 스코어 ${score.home} : ${score.away}`});
 return{version:'squad-arena-v1',id,home:arenaLineup(home),away:arenaLineup(away),score,events};
}
export function arenaMinute(elapsedMs:number){return Math.max(0,Math.min(90,Math.floor(elapsedMs*90/60000)));}

/** Public lineups retain the exact match-start positions, without raw performance inputs. */
function arenaLineup(team:ArenaTeam):ArenaLineup{
 return{id:team.id,nickname:team.nickname,formation:team.formation,pitch:team.pitch,
 players:team.players.map((p,i)=>({id:p.id,name:p.name,position:p.position,slot:p.slot??i,photo:p.photo,clubId:p.clubId}))};
}
export function arenaClock(elapsedMs:number){
 const seconds=Math.max(0,Math.min(5400,Math.floor(elapsedMs*5400/60000)));
 return`${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;
}
export function defenseProgress(nextRewardAt:string|undefined,now:number){
 const end=nextRewardAt?Date.parse(nextRewardAt):NaN;
 if(!Number.isFinite(end))return{percent:0,remainingMs:86400000,elapsedMs:0};
 const remainingMs=Math.max(0,Math.min(86400000,end-now));
 return{percent:(1-remainingMs/86400000)*100,remainingMs,elapsedMs:86400000-remainingMs};
}
