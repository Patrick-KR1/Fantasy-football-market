-- Personal-site squad arena. Existing points, holdings, prices and team UI stay independent.
begin;
set local lock_timeout='3s';
create table kickx_private.arena_settings(id boolean primary key default true check(id),enabled boolean not null default true,reward_on text not null default 'win'check(reward_on in('win','play')),reward integer not null default 3 check(reward=3));
insert into kickx_private.arena_settings(id)values(true);
create table kickx_private.arena_accounts(
 user_id uuid primary key references auth.users(id)on delete cascade,
 played integer not null default 0,wins integer not null default 0,draws integer not null default 0,losses integer not null default 0,
 points integer not null default 0,diamonds bigint not null default 0,streak integer not null default 0,best_streak integer not null default 0,
 goals_for integer not null default 0,goals_against integer not null default 0,clean_sheets integer not null default 0,
 comebacks integer not null default 0,upsets integer not null default 0,hat_tricks integer not null default 0,
 tactic text not null default 'balanced'check(tactic in('balanced','possession','press','counter')),captain text,
 check(played=wins+draws+losses and least(played,wins,draws,losses,points,diamonds,streak,best_streak,goals_for,goals_against,clean_sheets,comebacks,upsets,hat_tricks)>=0)
);
create table kickx_private.arena_days(user_id uuid not null references auth.users(id)on delete cascade,day date not null,attempts smallint not null default 0 check(attempts between 0 and 10),primary key(user_id,day));
create table kickx_private.arena_matches(
 id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users(id)on delete cascade,
 opponent_id uuid not null references auth.users(id)on delete cascade,request_id uuid not null,day date not null,ordinal smallint not null check(ordinal between 1 and 10),
 state text not null default 'pending'check(state in('pending','complete')),seed text not null default gen_random_uuid()::text,
 engine_version text not null default 'squad-arena-v1',reward_on text not null check(reward_on in('win','play')),reward_amount integer not null check(reward_amount=3),
 snapshot jsonb,result jsonb,home_goals integer,away_goals integer,outcome text check(outcome in('win','draw','loss')),reward integer,opponent_name text not null,
 created_at timestamptz not null default clock_timestamp(),finished_at timestamptz,
 unique(user_id,request_id),unique(user_id,day,ordinal),check(user_id<>opponent_id),
 check((state='pending'and finished_at is null and snapshot is not null and home_goals is null and away_goals is null and reward is null)or(state='complete'and finished_at is not null and home_goals is not null and away_goals is not null and outcome is not null and reward is not null and home_goals between 0 and 40 and away_goals between 0 and 40 and reward in(0,3)))
);
create index arena_matches_member_time on kickx_private.arena_matches(user_id,created_at desc,id desc);
create index arena_matches_opponent on kickx_private.arena_matches(opponent_id);
create unique index arena_one_pending on kickx_private.arena_matches(user_id)where state='pending';
create index arena_accounts_ladder on kickx_private.arena_accounts(points desc,wins desc,user_id);
do $$declare t text;begin foreach t in array array['arena_settings','arena_accounts','arena_days','arena_matches']loop
 execute format('alter table kickx_private.%I enable row level security',t);
 execute format('revoke all on kickx_private.%I from public,anon,authenticated',t);
 execute format('grant all on kickx_private.%I to service_role',t);end loop;end $$;

create function kickx_private.arena_positions(formation text)returns text[]language plpgsql immutable set search_path=''as $$
declare lines text[];positions text[]:=array['GK'];i integer;j integer;begin
 if formation is null or not formation=any(array['4-3-3','4-4-2','4-2-3-1','4-3-1-2','4-2-2-2','4-3-2-1','4-1-4-1','4-1-2-3','4-5-1','4-4-1-1','4-2-4','3-5-2','3-4-3','3-4-1-2','3-4-2-1','3-2-4-1','5-3-2','5-4-1','5-2-3'])then return '{}'::text[];end if;
 lines:=string_to_array(formation,'-');for i in 1..cardinality(lines)loop for j in 1..lines[i]::integer loop
 positions:=array_append(positions,case when i=1 then'DF'when i=cardinality(lines)then'FW'else'MF'end);end loop;end loop;return positions;
end $$;
create view kickx_private.arena_squads with(security_invoker=true)as
 with candidate as materialized(select s.*,kickx_private.arena_positions(s.formation_id)positions from public.squads s join public.profiles p on p.id=s.user_id
 where cardinality(s.slots)=11 and array_position(s.slots,null)is null and not exists(select 1 from public.member_restrictions r where r.user_id=s.user_id and r.suspended_until>clock_timestamp()))
 select s.user_id,s.formation_id,s.slots from candidate s cross join lateral unnest(s.slots)with ordinality x(player_id,slot)
 join public.holdings h on h.user_id=s.user_id and h.player_id=x.player_id and h.bench_started_at is null
 join public.players p on p.id=x.player_id and p.position=s.positions[x.slot]
 where cardinality(s.positions)=11 group by s.user_id,s.formation_id,s.slots having count(*)=11 and count(distinct x.player_id)=11;
revoke all on kickx_private.arena_squads from public,anon,authenticated;
grant select on kickx_private.arena_squads to service_role;
create function kickx_private.arena_number(v jsonb)returns numeric language sql immutable set search_path=''as $$
 select case when jsonb_typeof(v)='number'then case when(v::text)::numeric between 0 and 1000000 then(v::text)::numeric end end
$$;
create function kickx_private.arena_assert_user(u uuid,writing boolean default false)returns void language plpgsql stable set search_path=''as $$
begin
 if u is null or not exists(select 1 from public.profiles where id=u)then raise exception'ARENA_PROFILE_REQUIRED';end if;
 if auth.uid()is not null and auth.uid()is distinct from u then raise exception'AUTH_REQUIRED';end if;
 if writing and exists(select 1 from public.member_restrictions where user_id=u and suspended_until>clock_timestamp())then raise exception'MEMBER_SUSPENDED';end if;
end $$;

-- At most five verified appearances per player. Raw provider payloads never enter match storage.
create function kickx_private.arena_team(u uuid,p_tactic text default null,p_captain text default null)returns jsonb
language sql stable set search_path=''set jit=off as $$
 select jsonb_build_object('id',u,'nickname',profile.nickname,'avatar',profile.avatar,'formation',s.formation_id,
 'tactic',coalesce(p_tactic,a.tactic,'balanced'),'captain',coalesce(p_captain,a.captain),
 'players',(select jsonb_agg(jsonb_build_object('id',p.id,'name',coalesce(p.name_ko,p.name),'position',p.position,'clubId',p.team_id,'clubName',t.name,
 'nation',p.country,'photo',p.photo,'slot',x.slot-1,'minutes',coalesce(recent.minutes,0),'appearances',recent.n,'form',recent.form,
 'reference',(select(report_parameters#>>array['positionBenchmarks',p.position])::numeric from public.kickx_policy),'stats',recent.stats)order by x.slot)
 from unnest(s.slots)with ordinality x(player_id,slot)join public.players p on p.id=x.player_id left join public.teams t on t.id=p.team_id
 cross join lateral(select count(*)n,sum(kickx_private.arena_number(m.stats->'minutes_played'))minutes,avg(m.score)form,
 jsonb_build_object('goals',sum(kickx_private.arena_number(m.stats->'goals')),'assists',sum(kickx_private.arena_number(m.stats->'goal_assist')),
 'shots',sum(kickx_private.arena_number(m.stats->'total_shots')),'onTarget',sum(kickx_private.arena_number(m.stats->'shots_on_target')),
 'keyPass',sum(kickx_private.arena_number(m.stats->'key_pass')),'dribbles',sum(kickx_private.arena_number(m.stats->'won_contest')),
 'tackles',sum(kickx_private.arena_number(m.stats->'won_tackle')),'interceptions',sum(kickx_private.arena_number(m.stats->'interception')),
 'clearances',sum(kickx_private.arena_number(m.stats->'total_clearance')),'recoveries',sum(kickx_private.arena_number(m.stats->'ball_recovery')),
 'duelsWon',sum(kickx_private.arena_number(m.stats->'duel_won')),'duelsLost',sum(kickx_private.arena_number(m.stats->'duel_lost')),
 'passes',sum(kickx_private.arena_number(m.stats->'total_pass')),'completed',sum(kickx_private.arena_number(m.stats->'accurate_pass')),
 'saves',sum(kickx_private.arena_number(m.stats->'saves')),'conceded',sum(kickx_private.arena_number(m.stats->'goals_conceded')),
 'errors',sum(kickx_private.arena_number(m.stats->'error_lead_to_a_goal')),'fouls',sum(kickx_private.arena_number(m.stats->'fouls')),
 'bigMiss',sum(kickx_private.arena_number(m.stats->'big_chance_missed')))stats
 from(select ms.stats,r.score from public.football_match_stats ms join public.performance_results r using(player_id,fixture_id)
 join public.fixtures f on f.id=ms.fixture_id where ms.player_id=p.id and r.rule_version='report-v3'and r.status in('ready','provisional')
 and f.status='FT'and f.league_id in('bsd-1','bsd-3','bsd-4','bsd-5','bsd-6')and kickx_private.arena_number(ms.stats->'minutes_played')between 1 and 180
 order by f.starts_at desc,f.id desc limit 5)m)recent))
 from kickx_private.arena_squads s join public.profiles profile on profile.id=s.user_id left join kickx_private.arena_accounts a on a.user_id=s.user_id where s.user_id=u
$$;

create function public.kickx_arena_state(p_user uuid)returns jsonb language plpgsql set search_path=''set jit=off as $$
declare d date:=(clock_timestamp()at time zone'Asia/Seoul')::date;account kickx_private.arena_accounts%rowtype;used integer;raw_team jsonb;policy kickx_private.arena_settings%rowtype;pending jsonb;begin
 perform kickx_private.arena_assert_user(p_user);
 select * into policy from kickx_private.arena_settings;select * into account from kickx_private.arena_accounts where user_id=p_user;
 select attempts into used from kickx_private.arena_days where user_id=p_user and day=d;
 raw_team:=kickx_private.arena_team(p_user);
 select jsonb_build_object('id',id,'seed',seed,'createdAt',created_at,'snapshot',snapshot,'version',engine_version)into pending from kickx_private.arena_matches where user_id=p_user and state='pending';
 return jsonb_build_object('day',d,'resetsAt',((d+1)::timestamp at time zone'Asia/Seoul'),'enabled',policy.enabled,'limit',10,'used',coalesce(used,0),'remaining',10-coalesce(used,0),
 'reward',policy.reward,'rewardOn',policy.reward_on,'diamonds',coalesce(account.diamonds,0),'complete',raw_team is not null,'team',raw_team,'pending',pending,
 'opponents',(select count(*)from kickx_private.arena_squads where user_id<>p_user),
 'career',jsonb_build_object('played',coalesce(account.played,0),'wins',coalesce(account.wins,0),'draws',coalesce(account.draws,0),'losses',coalesce(account.losses,0),'points',coalesce(account.points,0),'streak',coalesce(account.streak,0),'bestStreak',coalesce(account.best_streak,0),'goalsFor',coalesce(account.goals_for,0),'goalsAgainst',coalesce(account.goals_against,0),'cleanSheets',coalesce(account.clean_sheets,0),'comebacks',coalesce(account.comebacks,0),'upsets',coalesce(account.upsets,0),'hatTricks',coalesce(account.hat_tricks,0)),
 'history',(select coalesce(jsonb_agg(item order by at desc,id desc),'[]')from(select m.id,m.created_at at,jsonb_build_object('id',m.id,'createdAt',m.created_at,'opponent',m.opponent_name,'homeGoals',m.home_goals,'awayGoals',m.away_goals,'outcome',m.outcome,'reward',m.reward,'replayAvailable',m.result is not null)item from kickx_private.arena_matches m where m.user_id=p_user and m.state='complete'order by m.created_at desc,m.id desc limit 20)h),
 'leaderboard',(select coalesce(jsonb_agg(item order by points desc,wins desc,id),'[]')from(select a.points,a.wins,p.id,jsonb_build_object('userId',p.id,'nickname',p.nickname,'points',a.points,'wins',a.wins,'played',a.played)item from kickx_private.arena_accounts a join public.profiles p on p.id=a.user_id where a.played>0 order by a.points desc,a.wins desc,p.id limit 20)l));
end $$;

create function public.kickx_arena_reserve(p_user uuid,p_request uuid,p_tactic text,p_captain text default null)returns jsonb
language plpgsql set search_path=''set jit=off as $$
declare m kickx_private.arena_matches%rowtype;opponent uuid;mine jsonb;theirs jsonb;used integer;d date;policy kickx_private.arena_settings%rowtype;begin
 perform kickx_private.arena_assert_user(p_user,true);
 if p_request is null or p_tactic is null or p_tactic not in('balanced','possession','press','counter')then raise exception'INVALID_INPUT';end if;
 perform pg_advisory_xact_lock(hashtextextended('kickx:arena:'||p_user::text,0));
 select * into m from kickx_private.arena_matches where user_id=p_user and request_id=p_request;
 if not found then select * into m from kickx_private.arena_matches where user_id=p_user and state='pending';end if;
 if m.id is not null then
  if m.state='complete'and m.result is null then raise exception'ARENA_REPLAY_EXPIRED';end if;
  return jsonb_build_object('id',m.id,'state',m.state,'seed',m.seed,'createdAt',m.created_at,'snapshot',m.snapshot,'result',m.result,'version',m.engine_version);
 end if;
 select * into policy from kickx_private.arena_settings;if not policy.enabled then raise exception'ARENA_DISABLED';end if;
 perform public.kickx_economy_lock();
 mine:=kickx_private.arena_team(p_user,p_tactic,p_captain);if mine is null then raise exception'ARENA_INCOMPLETE_SQUAD';end if;
 if p_captain is not null and not exists(select 1 from jsonb_array_elements(mine->'players')p where p->>'id'=p_captain)then raise exception'ARENA_INVALID_CAPTAIN';end if;
 select user_id into opponent from kickx_private.arena_squads where user_id<>p_user order by random()limit 1;
 if opponent is null then raise exception'ARENA_NO_OPPONENT';end if;
 theirs:=kickx_private.arena_team(opponent);if theirs is null then raise exception'ARENA_NO_OPPONENT';end if;
 d:=(clock_timestamp()at time zone'Asia/Seoul')::date;
 insert into kickx_private.arena_days(user_id,day)values(p_user,d)on conflict do nothing;
 update kickx_private.arena_days set attempts=attempts+1 where user_id=p_user and day=d and attempts<10 returning attempts into used;
 if used is null then raise exception'ARENA_DAILY_LIMIT';end if;
 insert into kickx_private.arena_accounts(user_id,tactic,captain)values(p_user,p_tactic,p_captain)on conflict(user_id)do update set tactic=excluded.tactic,captain=excluded.captain;
 insert into kickx_private.arena_matches(user_id,opponent_id,request_id,day,ordinal,reward_on,reward_amount,snapshot,opponent_name)
 values(p_user,opponent,p_request,d,used,policy.reward_on,policy.reward,jsonb_build_object('home',mine,'away',theirs),theirs->>'nickname')returning * into m;
 return jsonb_build_object('id',m.id,'state',m.state,'seed',m.seed,'createdAt',m.created_at,'snapshot',m.snapshot,'result',m.result,'version',m.engine_version);
end $$;

create function public.kickx_arena_finish(p_user uuid,p_match uuid,p_result jsonb)returns jsonb language plpgsql set search_path=''set jit=off as $$
declare m kickx_private.arena_matches%rowtype;hg integer;ag integer;v_outcome text;v_reward integer;v_points integer;answer jsonb;begin
 perform kickx_private.arena_assert_user(p_user,true);perform pg_advisory_xact_lock(hashtextextended('kickx:arena:'||p_user::text,0));
 select * into m from kickx_private.arena_matches where id=p_match and user_id=p_user for update;
 if not found then raise exception'ARENA_MATCH_NOT_FOUND';end if;
 if m.state='complete'then if m.result is null then raise exception'ARENA_REPLAY_EXPIRED';end if;return m.result;end if;
 if p_result->>'version'is distinct from m.engine_version or p_result->>'id'is distinct from m.id::text
 or p_result#>>'{home,id}'is distinct from p_user::text or p_result#>>'{away,id}'is distinct from m.opponent_id::text
 or jsonb_typeof(p_result->'events')is distinct from'array'or jsonb_typeof(p_result#>'{score,home}')is distinct from'number'or jsonb_typeof(p_result#>'{score,away}')is distinct from'number'
 or octet_length(p_result::text)>100000 then raise exception'ARENA_INVALID_RESULT';end if;
 if (p_result#>>'{score,home}')::numeric<>trunc((p_result#>>'{score,home}')::numeric)or(p_result#>>'{score,away}')::numeric<>trunc((p_result#>>'{score,away}')::numeric)then raise exception'ARENA_INVALID_RESULT';end if;
 hg:=(p_result#>>'{score,home}')::integer;ag:=(p_result#>>'{score,away}')::integer;
 if hg not between 0 and 40 or ag not between 0 and 40 or jsonb_array_length(p_result->'events')not between 3 and 96
 or(select count(*)from jsonb_array_elements(p_result->'events')e where e->>'kind'='goal'and e->>'side'='home')<>hg
 or(select count(*)from jsonb_array_elements(p_result->'events')e where e->>'kind'='goal'and e->>'side'='away')<>ag then raise exception'ARENA_INVALID_RESULT';end if;
 v_outcome:=case when hg>ag then'win'when hg=ag then'draw'else'loss'end;
 v_reward:=case when m.reward_on='play'or v_outcome='win'then m.reward_amount else 0 end;
 v_points:=case v_outcome when'win'then 25 when'draw'then 10 else 3 end;
 answer:=p_result||jsonb_build_object('outcome',v_outcome,'reward',v_reward,'points',v_points);
 update kickx_private.arena_matches set state='complete',snapshot=null,result=answer,home_goals=hg,away_goals=ag,
 outcome=v_outcome,reward=v_reward,finished_at=clock_timestamp()where id=m.id;
 update kickx_private.arena_accounts set played=played+1,wins=wins+(v_outcome='win')::integer,draws=draws+(v_outcome='draw')::integer,losses=losses+(v_outcome='loss')::integer,
 diamonds=diamonds+v_reward,points=arena_accounts.points+v_points,goals_for=goals_for+hg,goals_against=goals_against+ag,
 streak=case when v_outcome='win'then streak+1 else 0 end,best_streak=greatest(best_streak,case when v_outcome='win'then streak+1 else 0 end),
 clean_sheets=clean_sheets+(ag=0)::integer,comebacks=comebacks+case when v_outcome='win'and p_result#>>'{story,comeback}'='true'then 1 else 0 end,
 upsets=upsets+case when v_outcome='win'and p_result#>>'{story,upset}'='true'then 1 else 0 end,hat_tricks=hat_tricks+case when p_result#>>'{story,hatTrick}'='true'then 1 else 0 end where user_id=p_user;
 -- Keep twenty full replays, compact summaries for ninety days, and nine quota rows.
 update kickx_private.arena_matches set result=null where user_id=p_user and result is not null and id in(select id from kickx_private.arena_matches where user_id=p_user and state='complete'order by created_at desc,id desc offset 20);
 delete from kickx_private.arena_matches where user_id=p_user and state='complete'and day<(clock_timestamp()at time zone'Asia/Seoul')::date-90;
 delete from kickx_private.arena_days where user_id=p_user and day<(clock_timestamp()at time zone'Asia/Seoul')::date-8;
 return answer;
end $$;
create function public.kickx_arena_replay(p_user uuid,p_match uuid)returns jsonb language plpgsql stable set search_path=''as $$
declare m kickx_private.arena_matches%rowtype;begin
 perform kickx_private.arena_assert_user(p_user);select * into m from kickx_private.arena_matches where id=p_match and user_id=p_user and state='complete';
 if not found then raise exception'ARENA_MATCH_NOT_FOUND';end if;if m.result is null then raise exception'ARENA_REPLAY_EXPIRED';end if;return m.result;
end $$;
do $$declare f record;begin for f in select oid::regprocedure fn from pg_proc where pronamespace in('public'::regnamespace,'kickx_private'::regnamespace)and proname like'%'and(proname like'arena_%'or proname like'kickx_arena_%')loop
 execute format('revoke all on function %s from public,anon,authenticated',f.fn);execute format('grant execute on function %s to service_role',f.fn);end loop;end $$;
notify pgrst,'reload schema';
commit;
