-- Use a roster-specific query plan for recent stats; keep it independent of the size of other squads.
begin;
set local lock_timeout='3s';
create or replace function kickx_private.arena_team(u uuid,p_tactic text default null,p_captain text default null)returns jsonb
language plpgsql stable set search_path=''set jit=off set plan_cache_mode=force_custom_plan as $$
declare answer jsonb;begin
 select jsonb_build_object('id',u,'nickname',profile.nickname,'avatar',profile.avatar,'formation',s.formation_id,
 'tactic',coalesce(p_tactic,a.tactic,'balanced'),'captain',coalesce(p_captain,a.captain),
 'players',(select jsonb_agg(jsonb_build_object('id',p.id,'name',coalesce(p.name_ko,p.name),'position',p.position,'clubId',p.team_id,'clubName',t.name,
 'nation',p.country,'photo',p.photo,'slot',x.slot-1,'minutes',coalesce(recent.minutes,0),'appearances',recent.n,'form',recent.form,
 'reference',(select(report_parameters#>>array['positionBenchmarks',p.position])::numeric from public.kickx_policy),'stats',recent.stats)order by x.slot)
 from unnest(s.slots)with ordinality x(player_id,slot)join public.players p on p.id=x.player_id left join public.teams t on t.id=p.team_id
 cross join lateral(select count(*)n,sum(n.minutes_played)minutes,avg(m.score)form,
 jsonb_build_object('goals',sum(n.goals),'assists',sum(n.goal_assist),
 'shots',sum(n.total_shots),'onTarget',sum(n.shots_on_target),
 'keyPass',sum(n.key_pass),'dribbles',sum(n.won_contest),
 'tackles',sum(n.won_tackle),'interceptions',sum(n.interception),
 'clearances',sum(n.total_clearance),'recoveries',sum(n.ball_recovery),
 'duelsWon',sum(n.duel_won),'duelsLost',sum(n.duel_lost),
 'passes',sum(n.total_pass),'completed',sum(n.accurate_pass),
 'saves',sum(n.saves),'conceded',sum(n.goals_conceded),
 'errors',sum(n.error_lead_to_a_goal),'fouls',sum(n.fouls),
 'bigMiss',sum(n.big_chance_missed))stats
 from(select ms.stats,r.score from public.football_match_stats ms join public.performance_results r using(player_id,fixture_id)
 join public.fixtures f on f.id=ms.fixture_id where ms.player_id=p.id and r.rule_version='report-v3'and r.status in('ready','provisional')
 and f.status='FT'and f.league_id in('bsd-1','bsd-3','bsd-4','bsd-5','bsd-6')and (case when jsonb_typeof(ms.stats->'minutes_played')='number'then(ms.stats->>'minutes_played')::numeric end)between 1 and 180
 order by f.starts_at desc,f.id desc limit 5)m cross join lateral jsonb_to_record((select coalesce(jsonb_object_agg(k,v),'{}'::jsonb)from jsonb_each(m.stats)j(k,v)
 where case when jsonb_typeof(v)='number'then(v::text)::numeric between 0 and 1000000 else false end))n(minutes_played numeric,goals numeric,goal_assist numeric,total_shots numeric,shots_on_target numeric,key_pass numeric,won_contest numeric,won_tackle numeric,interception numeric,total_clearance numeric,ball_recovery numeric,duel_won numeric,duel_lost numeric,total_pass numeric,accurate_pass numeric,saves numeric,goals_conceded numeric,error_lead_to_a_goal numeric,fouls numeric,big_chance_missed numeric))recent))
 into answer from kickx_private.arena_squads s join public.profiles profile on profile.id=s.user_id left join kickx_private.arena_accounts a on a.user_id=s.user_id where s.user_id=u;
 return answer;
end;
$$;
revoke all on function kickx_private.arena_team(uuid,text,text) from public,anon,authenticated;
grant execute on function kickx_private.arena_team(uuid,text,text) to service_role;
notify pgrst,'reload schema';
commit;
