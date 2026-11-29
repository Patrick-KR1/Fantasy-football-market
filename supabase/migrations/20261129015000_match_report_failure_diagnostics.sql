begin;

-- Private operational category only: never store a provider response, prompt or key.
-- Existing column-level grants keep this field unavailable to browser clients.
alter table public.player_analyses add column last_error_code text
 check (last_error_code in ('rate-limit','provider','invalid-output','timeout','unknown'));

-- Preserve the current pricing fingerprint, lease checks and retry policy.
do $patch$
declare original text; patched text;
begin
 original:=pg_get_functiondef('public.kickx_finish_match_report(text,text,uuid,text,jsonb,text,text)'::regprocedure);
 patched:=replace(original,
  $from$set body=p_body::text,status='ready',model=$from$,
  $to$set body=p_body::text,status='ready',last_error_code=null,model=$to$);
 if patched=original then raise exception 'REPORT_SUCCESS_DEFINITION_CHANGED';end if;
 original:=patched;
 patched:=replace(original,
  $from$set status='failed',body='',claim_token=null,$from$,
  $to$set status='failed',body='',claim_token=null,
  last_error_code=case when p_error in ('rate-limit','provider','invalid-output','timeout') then p_error else 'unknown' end,$to$);
 if patched=original then raise exception 'REPORT_FAILURE_DEFINITION_CHANGED';end if;
 execute patched;
end $patch$;

commit;
