-- The two schedulers share one rolling interval, including failed attempts.
create schema if not exists lider_ops;
revoke all on schema lider_ops from public, anon, authenticated, service_role;

create table if not exists lider_ops.rotation (
  singleton boolean primary key default true check (singleton),
  last_start timestamptz not null default clock_timestamp(),
  last_run text,
  pending uuid,
  dispatched_at timestamptz,
  checked_at timestamptz,
  result text
);
alter table lider_ops.rotation enable row level security;
revoke all on lider_ops.rotation from public, anon, authenticated, service_role;
-- Conservative first window protects against a pre-migration run.
insert into lider_ops.rotation(singleton) values (true) on conflict do nothing;

create or replace function public.claim_lider_rotation(p_run text, p_ticket text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  s lider_ops.rotation%rowtype;
begin
  select * into strict s from lider_ops.rotation where singleton for update;
  if p_run is null or p_run !~ '^[0-9]{1,20}$' or p_run = s.last_run or p_ticket is null
     or clock_timestamp() < s.last_start + interval '2 hours' then
    return false;
  end if;
  if p_ticket <> '' and (s.pending::text is distinct from p_ticket
      or s.dispatched_at is null or s.dispatched_at <= clock_timestamp() - interval '2 hours') then
    return false;
  end if;
  update lider_ops.rotation set last_start = clock_timestamp(), last_run = p_run,
    pending = null, result = case when p_ticket = '' then 'primary' else 'backup' end
    where singleton;
  return true;
end;
$$;
revoke all on function public.claim_lider_rotation(text,text) from public, anon, authenticated;
grant execute on function public.claim_lider_rotation(text,text) to service_role;

-- Direct HTTP avoids putting a GitHub credential into an asynchronous request queue.
create or replace function lider_ops.dispatch(ticket uuid)
returns integer language plpgsql set search_path = '' as $$
declare
  token text;
  code integer;
begin
  select decrypted_secret into token from vault.decrypted_secrets
    where name = 'lider_rotation_github_token';
  if token is null or btrim(token) = '' then return 0; end if;
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS','8000');
  select status into strict code from extensions.http((
    'POST',
    'https://api.github.com/repos/PedroMoreno1983/comunidad-connect/actions/workflows/lider-catalog-rotation.yml/dispatches',
    array[extensions.http_header('User-Agent','Convive-Lider-Cron'),
          extensions.http_header('Authorization','Bearer ' || btrim(token)),
          extensions.http_header('Accept','application/vnd.github+json')],
    'application/json',
    jsonb_build_object('ref','master','inputs',jsonb_build_object('ticket',ticket::text))::text
  )::extensions.http_request);
  return code;
exception when others then
  return -1; -- Never log headers, response bodies or transport exception details.
end;
$$;

create or replace function lider_ops.tick()
returns text language plpgsql set search_path = '' as $$
declare
  s lider_ops.rotation%rowtype;
  t uuid;
  code integer;
  outcome text;
begin
  select * into strict s from lider_ops.rotation where singleton for update;
  if clock_timestamp() < s.last_start + interval '135 minutes' then
    outcome := 'not_due';
  elsif s.pending is not null and s.dispatched_at > clock_timestamp() - interval '2 hours' then
    outcome := 'pending';
  else
    t := gen_random_uuid();
    code := lider_ops.dispatch(t);
    outcome := case when code = 0 then 'missing_token' when code = -1 then 'transport_error'
      else 'github_' || code::text end;
    -- An ambiguous timeout might already have queued a job. Keep its ticket.
    if code = -1 or code between 200 and 299 then
      update lider_ops.rotation set pending = t, dispatched_at = clock_timestamp() where singleton;
    end if;
  end if;
  update lider_ops.rotation set checked_at = clock_timestamp(), result = outcome where singleton;
  return outcome;
end;
$$;
revoke all on all functions in schema lider_ops from public, anon, authenticated, service_role;
-- Hosted extensions are not available in the offline PGlite migration suite.
do $setup$
begin
  if exists (select 1 from pg_available_extensions where name='pg_cron') then
    create extension if not exists pg_cron;
    create extension if not exists http with schema extensions;
    perform cron.schedule('lider-rotation-watchdog','11,26,41,56 * * * *','select lider_ops.tick()');
  end if;
end;
$setup$;
