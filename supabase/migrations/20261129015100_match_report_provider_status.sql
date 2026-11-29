begin;

alter table public.player_analyses drop constraint player_analyses_last_error_code_check;
alter table public.player_analyses add constraint player_analyses_last_error_code_check
 check(last_error_code in ('rate-limit','provider','invalid-output','timeout','unknown')
  or last_error_code ~ '^provider-[45][0-9]{2}$');

do $patch$
declare original text; patched text;
begin
 original:=pg_get_functiondef('public.kickx_finish_match_report(text,text,uuid,text,jsonb,text,text)'::regprocedure);
 patched:=replace(original,
  $from$when p_error in ('rate-limit','provider','invalid-output','timeout') then p_error$from$,
  $to$when p_error in ('rate-limit','provider','invalid-output','timeout') or p_error ~ '^provider-[45][0-9]{2}$' then p_error$to$);
 if patched=original then raise exception 'REPORT_DIAGNOSTIC_DEFINITION_CHANGED';end if;
 execute patched;
end $patch$;

commit;
