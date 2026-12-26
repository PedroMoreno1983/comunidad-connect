-- No network calls. Replace dispatch only inside the rolled-back transaction.
begin;
create or replace function lider_ops.dispatch(ticket uuid) returns integer
language sql as 'select 204';
do $test$
declare
  token text;
begin
  if has_function_privilege('anon','public.claim_lider_rotation(text,text)','execute')
    or has_function_privilege('authenticated','public.claim_lider_rotation(text,text)','execute')
    or not has_function_privilege('service_role','public.claim_lider_rotation(text,text)','execute') then
    raise exception 'wrong permissions';
  end if;
  update lider_ops.rotation set last_start=now()-interval '119 minutes', last_run=null, pending=null;
  if public.claim_lider_rotation('1','') or lider_ops.tick()<>'not_due' then raise exception 'early'; end if;
  update lider_ops.rotation set last_start=now()-interval '121 minutes';
  if lider_ops.tick()<>'not_due' or not public.claim_lider_rotation('1','') then raise exception 'grace'; end if;
  if public.claim_lider_rotation('2','') then raise exception 'duplicate'; end if;
  update lider_ops.rotation set last_start=now()-interval '136 minutes';
  if lider_ops.tick()<>'github_204' then raise exception 'dispatch'; end if;
  select pending::text into strict token from lider_ops.rotation;
  if lider_ops.tick()<>'pending' or public.claim_lider_rotation('2','invalid') then raise exception 'duplicate dispatch'; end if;
  if not public.claim_lider_rotation('2',token) then raise exception 'ticket'; end if;
  if public.claim_lider_rotation('3','') then raise exception 'late primary'; end if;
  update lider_ops.rotation set last_start=now()-interval '136 minutes';
  if public.claim_lider_rotation('4',token) then raise exception 'replay'; end if;
  perform lider_ops.tick();
  select pending::text into strict token from lider_ops.rotation;
  if not public.claim_lider_rotation('5','') then raise exception 'primary'; end if;
  if public.claim_lider_rotation('6',token) then raise exception 'late backup'; end if;
  update lider_ops.rotation set last_start=now()-interval '136 minutes';
  perform lider_ops.tick();
  update lider_ops.rotation set dispatched_at=now()-interval '121 minutes' returning pending::text into token;
  if public.claim_lider_rotation('7',token) then raise exception 'expired'; end if;
end;
$test$;
rollback;
