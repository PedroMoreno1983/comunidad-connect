create table public.datawise_crm_members (
 user_id uuid primary key references auth.users(id) on delete cascade,
 email text not null unique check (email ~ '^[^@]+@datawiseconsultoria[.]com$')
);
alter table public.datawise_crm_members enable row level security;
revoke all on public.datawise_crm_members from public, anon, authenticated, service_role;
grant select on public.datawise_crm_members to service_role;
create unique index datawise_crm_phone on public.datawise_crm ((contact->>'phone')) where contact->>'phone' <> '';
