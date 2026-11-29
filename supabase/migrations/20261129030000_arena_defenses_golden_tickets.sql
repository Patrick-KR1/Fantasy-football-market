begin;
set local lock_timeout='3s';
alter table kickx_private.arena_accounts add column golden_tickets bigint not null default 0 check(golden_tickets>=0);
create table kickx_private.arena_defenses(user_id uuid primary key references auth.users(id) on delete cascade,enabled boolean not null default false,registered_at timestamptz,rewarded_at timestamptz);
create index arena_defense_rewards_due on kickx_private.arena_defenses(rewarded_at)where enabled;
alter table kickx_private.arena_defenses enable row level security;
revoke all on kickx_private.arena_defenses from public,anon,authenticated;
grant all on kickx_private.arena_defenses to service_role;
create function kickx_private.arena_defense_credit(u uuid) returns void language plpgsql security definer set search_path='' set jit=off as $$
declare d kickx_private.arena_defenses%rowtype;n bigint;begin
 select * into d from kickx_private.arena_defenses where user_id=u for update;
 if not found or not d.enabled then return;end if;
 n:=floor(extract(epoch from(clock_timestamp()-d.rewarded_at))/86400)::bigint;
 if n>0 then
 insert into kickx_private.arena_accounts(user_id,golden_tickets)values(u,n) on conflict(user_id)do update set golden_tickets=arena_accounts.golden_tickets+n;
 update kickx_private.arena_defenses set rewarded_at=rewarded_at+n*interval '24 hours' where user_id=u;
 end if;
end $$;
create function kickx_private.arena_defense_validate(u uuid) returns void language plpgsql security definer set search_path='' set jit=off as $$begin
 if exists(select 1 from kickx_private.arena_defenses where user_id=u and enabled) and not exists(select 1 from kickx_private.arena_squads where user_id=u) then
 perform kickx_private.arena_defense_credit(u);
 update kickx_private.arena_defenses set enabled=false,registered_at=null,rewarded_at=null where user_id=u;
 end if;
end $$;
create function kickx_private.arena_roster_changed() returns trigger language plpgsql security definer set search_path='' as $$begin
 if TG_OP='DELETE' then perform kickx_private.arena_defense_validate(old.user_id);else perform kickx_private.arena_defense_validate(new.user_id);end if;return null;
end $$;
create trigger arena_squad_changed after insert or update or delete on public.squads for each row execute function kickx_private.arena_roster_changed();
create trigger arena_holding_changed after update of bench_started_at or delete on public.holdings for each row execute function kickx_private.arena_roster_changed();
create function kickx_private.arena_player_changed() returns trigger language plpgsql security definer set search_path='' as $$declare u uuid;begin
 if old.position is distinct from new.position then
 for u in select h.user_id from public.holdings h join kickx_private.arena_defenses d on d.user_id=h.user_id and d.enabled where h.player_id=new.id loop perform kickx_private.arena_defense_validate(u);end loop;
 end if;return null;
end $$;
create trigger arena_player_position_changed after update of position on public.players for each row execute function kickx_private.arena_player_changed();
create function public.kickx_arena_defend(p_user uuid,p_enabled boolean) returns void language plpgsql set search_path='' set jit=off as $$begin
 perform kickx_private.arena_assert_user(p_user,true);
 perform pg_advisory_xact_lock(hashtextextended('kickx:arena:'||p_user::text,0));
 if p_enabled is null then raise exception 'INVALID_INPUT';end if;
 if p_enabled and not exists(select 1 from kickx_private.arena_squads where user_id=p_user) then raise exception 'ARENA_INCOMPLETE_SQUAD';end if;
 perform kickx_private.arena_defense_credit(p_user);
 insert into kickx_private.arena_defenses(user_id,enabled,registered_at,rewarded_at)
 values(p_user,p_enabled,case when p_enabled then clock_timestamp()end,case when p_enabled then clock_timestamp()end)
 on conflict(user_id)do update set enabled=excluded.enabled,
 registered_at=case when excluded.enabled and arena_defenses.enabled then arena_defenses.registered_at else excluded.registered_at end,
 rewarded_at=case when excluded.enabled and arena_defenses.enabled then arena_defenses.rewarded_at else excluded.rewarded_at end;
end $$;
-- Cheap lobby reads: recent player statistics are loaded only when a match starts.
create or replace function public.kickx_arena_state(p_user uuid)returns jsonb language plpgsql set search_path='' set jit=off as $$
declare d date:=(clock_timestamp()at time zone'Asia/Seoul')::date;begin
 perform kickx_private.arena_assert_user(p_user);
 perform kickx_private.arena_defense_validate(p_user);perform kickx_private.arena_defense_credit(p_user);
 return jsonb_build_object('serverNow',clock_timestamp(),'complete',exists(select 1 from kickx_private.arena_squads where user_id=p_user),
 'defense',coalesce((select jsonb_build_object('enabled',enabled,'registeredAt',registered_at,'nextRewardAt',rewarded_at+interval '24 hours') from kickx_private.arena_defenses where user_id=p_user),'{"enabled":false}'::jsonb),
 'tickets',coalesce((select golden_tickets from kickx_private.arena_accounts where user_id=p_user),0),
 'remaining',10-coalesce((select attempts from kickx_private.arena_days where user_id=p_user and day=d),0),'resetsAt',((d+1)::timestamp at time zone'Asia/Seoul'),
 'opponents',(select coalesce(jsonb_agg(x),'[]') from(select p.id,p.nickname,s.formation_id as formation from kickx_private.arena_defenses a join kickx_private.arena_squads s on s.user_id=a.user_id join public.profiles p on p.id=a.user_id where a.enabled and a.user_id<>p_user order by a.registered_at,a.user_id limit 50)x),
 'pending',(select jsonb_build_object('id',id,'seed',seed,'createdAt',created_at,'snapshot',snapshot,'version',engine_version)from kickx_private.arena_matches where user_id=p_user and state='pending'),
 'history',(select coalesce(jsonb_agg(x),'[]')from(select id,opponent_name as opponent,home_goals as home,away_goals as away,outcome,reward,finished_at as at from kickx_private.arena_matches where user_id=p_user and state='complete'order by created_at desc,id desc limit 20)x));
end $$;
create function public.kickx_arena_begin(p_user uuid,p_request uuid,p_opponent uuid)returns jsonb
language plpgsql set search_path=''set jit=off as $$
declare m kickx_private.arena_matches%rowtype;opponent uuid;mine jsonb;theirs jsonb;used integer;d date;policy kickx_private.arena_settings%rowtype;p_tactic text:='balanced';p_captain text:=null;begin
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
 select s.user_id into opponent from kickx_private.arena_squads s join kickx_private.arena_defenses a on a.user_id=s.user_id where a.enabled and s.user_id<>p_user and s.user_id=p_opponent;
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

do $$declare c record;begin
 for c in select conname from pg_constraint where conrelid='kickx_private.arena_matches'::regclass and contype='c' and pg_get_constraintdef(oid) like '%state%' and pg_get_constraintdef(oid) like '%reward%' loop execute format('alter table kickx_private.arena_matches drop constraint %I',c.conname);end loop;
end $$;
alter table kickx_private.arena_matches add constraint arena_result_state_check check((state='pending'and finished_at is null and snapshot is not null and home_goals is null and away_goals is null and reward is null)or(state='complete'and finished_at is not null and home_goals is not null and away_goals is not null and reward is not null and home_goals between 0 and 40 and away_goals between 0 and 40 and outcome is not null and reward in(0,1,3)));
create or replace function public.kickx_arena_finish(p_user uuid,p_match uuid,p_result jsonb)returns jsonb language plpgsql set search_path=''set jit=off as $$
declare m kickx_private.arena_matches%rowtype;hg integer;ag integer;v_outcome text;v_reward integer;v_points integer;answer jsonb;begin
 perform kickx_private.arena_assert_user(p_user,true);perform pg_advisory_xact_lock(hashtextextended('kickx:arena:'||p_user::text,0));
 select * into m from kickx_private.arena_matches where id=p_match and user_id=p_user for update;
 if not found then raise exception'ARENA_MATCH_NOT_FOUND';end if;
 if m.state='complete'then if m.result is null then raise exception'ARENA_REPLAY_EXPIRED';end if;return m.result;end if;
 if clock_timestamp()<m.created_at+interval '60 seconds' then raise exception 'ARENA_MATCH_RUNNING';end if;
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
 v_reward:=case v_outcome when 'win' then 3 when 'draw' then 1 else 0 end;
 v_points:=case v_outcome when'win'then 25 when'draw'then 10 else 3 end;
 answer:=p_result||jsonb_build_object('outcome',v_outcome,'reward',v_reward,'points',v_points);
 update kickx_private.arena_matches set state='complete',snapshot=null,result=answer,home_goals=hg,away_goals=ag,
 outcome=v_outcome,reward=v_reward,finished_at=clock_timestamp()where id=m.id;
 update kickx_private.arena_accounts set played=played+1,wins=wins+(v_outcome='win')::integer,draws=draws+(v_outcome='draw')::integer,losses=losses+(v_outcome='loss')::integer,
 golden_tickets=golden_tickets+v_reward,points=arena_accounts.points+v_points,goals_for=goals_for+hg,goals_against=goals_against+ag,
 streak=case when v_outcome='win'then streak+1 else 0 end,best_streak=greatest(best_streak,case when v_outcome='win'then streak+1 else 0 end),
 clean_sheets=clean_sheets+(ag=0)::integer,comebacks=comebacks+case when v_outcome='win'and p_result#>>'{story,comeback}'='true'then 1 else 0 end,
 upsets=upsets+case when v_outcome='win'and p_result#>>'{story,upset}'='true'then 1 else 0 end,hat_tricks=hat_tricks+case when p_result#>>'{story,hatTrick}'='true'then 1 else 0 end where user_id=p_user;
 -- Keep twenty full replays, compact summaries for ninety days, and nine quota rows.
 update kickx_private.arena_matches set result=null where user_id=p_user and result is not null and id in(select id from kickx_private.arena_matches where user_id=p_user and state='complete'order by created_at desc,id desc offset 20);
 delete from kickx_private.arena_matches where user_id=p_user and state='complete'and day<(clock_timestamp()at time zone'Asia/Seoul')::date-90;
 delete from kickx_private.arena_days where user_id=p_user and day<(clock_timestamp()at time zone'Asia/Seoul')::date-8;
 return answer;
end $$;
create function public.kickx_arena_load(p_user uuid,p_match uuid)returns jsonb language plpgsql stable set search_path='' as $$
declare m kickx_private.arena_matches%rowtype;begin
 perform kickx_private.arena_assert_user(p_user);
 select * into m from kickx_private.arena_matches where id=p_match and user_id=p_user;
 if not found then raise exception 'ARENA_MATCH_NOT_FOUND';end if;
 return jsonb_build_object('id',m.id,'seed',m.seed,'createdAt',m.created_at,'snapshot',m.snapshot,'result',m.result);
end $$;
create function kickx_private.arena_defense_tick()returns void language plpgsql security definer set search_path='' set jit=off as $$declare u uuid;begin
 for u in select user_id from kickx_private.arena_defenses where enabled and rewarded_at<=clock_timestamp()-interval '24 hours' order by rewarded_at limit 100 loop
 perform kickx_private.arena_defense_validate(u);perform kickx_private.arena_defense_credit(u);
 end loop;
end $$;
do $$begin if to_regprocedure('cron.schedule(text,text,text)') is not null then
 execute $q$select cron.schedule('kickx-arena-defense-rewards','* * * * *','select kickx_private.arena_defense_tick();')$q$;end if;end $$;
-- Disabled legacy entry point: every new match must target a registered defense.
revoke execute on function public.kickx_arena_reserve(uuid,uuid,text,text) from service_role;
do $$declare f record;begin for f in select oid::regprocedure fn from pg_proc where pronamespace in('public'::regnamespace,'kickx_private'::regnamespace)and (proname like'arena_%'or proname like'kickx_arena_%')and proname<>'kickx_arena_reserve'loop
 execute format('revoke all on function %s from public,anon,authenticated',f.fn);execute format('grant execute on function %s to service_role',f.fn);end loop;end $$;
notify pgrst,'reload schema';
commit;
