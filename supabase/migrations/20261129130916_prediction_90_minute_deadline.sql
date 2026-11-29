-- Predictions and edits close 90 minutes before kickoff. Preserve saved picks and rewards.
begin;
set local lock_timeout='3s';
set local statement_timeout='15s';

create or replace function public.kickx_predictions() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=auth.uid();t text;result jsonb;begin
 if u is null then raise exception 'AUTH_REQUIRED';end if;
 select primary_team_id into t from public.profiles where id=u;
 if not found then raise exception 'PROFILE_REQUIRED';end if;
 if t is null then raise exception 'PRIMARY_TEAM_REQUIRED';end if;
 with games as(
 select w.past,f.starts_at,f.id,jsonb_build_object('id',f.id,'homeId',f.home_team_id,'awayId',f.away_team_id,
 'homeName',coalesce(h.name_ko,h.name),'awayName',coalesce(a.name_ko,a.name),'startsAt',f.starts_at,'status',f.status,
 'homeScore',f.home_score,'awayScore',f.away_score,'penaltiesHome',f.penalties_home,'penaltiesAway',f.penalties_away,
 'leagueName',l.name,'canPredict',not w.past and f.starts_at>now()+interval '90 minutes' and f.status in('NS','TBD') and p.settled_at is null,
 'choice',p.choice,'actual',coalesce(p.actual,kickx_private.prediction_result(f,t)),
 'reward',p.reward,'settledAt',p.settled_at) item
 from kickx_private.prediction_window(t) w join public.fixtures f on f.id=w.fixture_id
 join public.teams h on h.id=f.home_team_id join public.teams a on a.id=f.away_team_id
 left join public.leagues l on l.id=f.league_id
 left join kickx_private.match_predictions p on p.user_id=u and p.fixture_id=f.id and p.team_id=t)
 select jsonb_build_object('teamId',t,'teamName',(select coalesce(name_ko,name) from public.teams where id=t),
 'serverTime',now(),'past',coalesce((select jsonb_agg(item order by starts_at desc,id desc) from games where past),'[]'::jsonb),
 'upcoming',coalesce((select jsonb_agg(item order by starts_at,id) from games where not past),'[]'::jsonb)) into result;
 return result;
end $$;

create or replace function public.kickx_predict(p_fixture text,p_choice text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=public.kickx_require_active_member();t text;f public.fixtures%rowtype;begin
 if p_choice is null or p_choice not in('win','draw','loss') then raise exception 'INVALID_INPUT';end if;
 perform public.kickx_economy_lock();
 select primary_team_id into t from public.profiles where id=u;
 if t is null then raise exception 'PRIMARY_TEAM_REQUIRED';end if;
 select * into f from public.fixtures where id=p_fixture for share;
 if not found or t not in(f.home_team_id,f.away_team_id) then raise exception 'PREDICTION_UNAVAILABLE';end if;
 if f.starts_at<=clock_timestamp()+interval '90 minutes' or f.status not in('NS','TBD') then raise exception 'PREDICTION_CLOSED';end if;
 if not exists(select 1 from kickx_private.prediction_window(t) w where not w.past and w.fixture_id=p_fixture)
 then raise exception 'PREDICTION_UNAVAILABLE';end if;
 perform public.kickx_open_wallet();
 if f.starts_at<=clock_timestamp()+interval '90 minutes' then raise exception 'PREDICTION_CLOSED';end if;
 insert into kickx_private.match_predictions(user_id,fixture_id,team_id,choice) values(u,p_fixture,t,p_choice)
 on conflict(user_id,fixture_id) do update set choice=excluded.choice,updated_at=clock_timestamp()
 where match_predictions.settled_at is null and match_predictions.team_id=excluded.team_id;
 if not found then raise exception 'PREDICTION_CLOSED';end if;
 return public.kickx_predictions();
end $$;

revoke all on function public.kickx_predictions(),public.kickx_predict(text,text) from public,anon;
grant execute on function public.kickx_predictions(),public.kickx_predict(text,text) to authenticated,service_role;
notify pgrst,'reload schema';
commit;
