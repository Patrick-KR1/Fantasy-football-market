begin;
set local lock_timeout='3s';
-- Read only the equipped pitch; cosmetic inventory stays private to its existing APIs.
create function kickx_private.arena_equipped_pitch(u uuid)returns text language sql stable security definer set search_path='' as $$select pitch from kickx_private.cosmetic_loadouts where user_id=u$$;
revoke all on function kickx_private.arena_equipped_pitch(uuid)from public,anon,authenticated;
grant execute on function kickx_private.arena_equipped_pitch(uuid)to service_role;
-- Match selection stays on the server; clients cannot choose or bias the opponent.
create function public.kickx_arena_match(p_user uuid,p_request uuid)returns jsonb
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
 mine:=mine||jsonb_build_object('pitch',kickx_private.arena_equipped_pitch(p_user));
 if p_captain is not null and not exists(select 1 from jsonb_array_elements(mine->'players')p where p->>'id'=p_captain)then raise exception'ARENA_INVALID_CAPTAIN';end if;
 select s.user_id into opponent from kickx_private.arena_squads s join kickx_private.arena_defenses a on a.user_id=s.user_id where a.enabled and s.user_id<>p_user order by random() limit 1;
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

-- Older open tabs use the same random policy without an API outage during rollout.
create or replace function public.kickx_arena_begin(p_user uuid,p_request uuid,p_opponent uuid)returns jsonb
language sql set search_path=''set jit=off as $$select public.kickx_arena_match(p_user,p_request)$$;
revoke all on function public.kickx_arena_match(uuid,uuid)from public,anon,authenticated;
grant execute on function public.kickx_arena_match(uuid,uuid)to service_role;
create or replace function public.kickx_arena_state(p_user uuid)returns jsonb language plpgsql set search_path='' set jit=off as $$
declare d date:=(clock_timestamp()at time zone'Asia/Seoul')::date;begin
 perform kickx_private.arena_assert_user(p_user);
 perform kickx_private.arena_defense_validate(p_user);perform kickx_private.arena_defense_credit(p_user);
 return jsonb_build_object('serverNow',clock_timestamp(),'complete',exists(select 1 from kickx_private.arena_squads where user_id=p_user),
 'defense',coalesce((select jsonb_build_object('enabled',enabled,'registeredAt',registered_at,'nextRewardAt',rewarded_at+interval '24 hours') from kickx_private.arena_defenses where user_id=p_user),'{"enabled":false}'::jsonb),
 'tickets',coalesce((select golden_tickets from kickx_private.arena_accounts where user_id=p_user),0),
 'remaining',10-coalesce((select attempts from kickx_private.arena_days where user_id=p_user and day=d),0),'resetsAt',((d+1)::timestamp at time zone'Asia/Seoul'),
 'opponentCount',(select count(*)from kickx_private.arena_defenses a join kickx_private.arena_squads s on s.user_id=a.user_id where a.enabled and a.user_id<>p_user),'opponents','[]'::jsonb,
 'pending',(select jsonb_build_object('id',id,'seed',seed,'createdAt',created_at,'snapshot',snapshot,'version',engine_version)from kickx_private.arena_matches where user_id=p_user and state='pending'),
 'history',(select coalesce(jsonb_agg(x),'[]')from(select id,opponent_name as opponent,home_goals as home,away_goals as away,outcome,reward,finished_at as at from kickx_private.arena_matches where user_id=p_user and state='complete'order by created_at desc,id desc limit 20)x));
end $$;
notify pgrst,'reload schema';
commit;
