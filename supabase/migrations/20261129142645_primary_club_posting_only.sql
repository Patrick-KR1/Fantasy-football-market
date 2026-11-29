-- Only the primary club accepts posts and post edits.
-- Subteam reads, comments, likes and votes keep their existing participation policy.
begin;
set local lock_timeout='3s';
set local statement_timeout='15s';
create or replace function public.kickx_can_write_lounge(u uuid,s text,t text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profiles p where p.id=u
  and (s='player' or s='club' and p.primary_team_id is not null and t=p.primary_team_id))
$$;
revoke all on function public.kickx_can_write_lounge(uuid,text,text) from public,anon,authenticated;
grant execute on function public.kickx_can_write_lounge(uuid,text,text) to service_role;
notify pgrst,'reload schema';
commit;
