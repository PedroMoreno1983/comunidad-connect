-- Access to portfolio summaries only. Membership is provisioned by the platform.
create table public.coco_control_access(
 actor uuid references public.profiles(id) on delete cascade,
 community_id uuid references public.coco_control_sites on delete cascade,
 valid_until timestamptz not null, revoked_at timestamptz,
 primary key(actor,community_id)
);
create table public.coco_control_attempts(
 id uuid primary key default gen_random_uuid(),
 community_id uuid not null references public.coco_control_sites on delete cascade,
 day date not null,origin text not null,started timestamptz not null default now(),finished timestamptz,
 outcome text not null default 'running' check(outcome in ('running','failed','blocked','completed','timeout','retrying')),
 step smallint not null default 1
);
create index coco_attempts_site_day on public.coco_control_attempts(community_id,day,started desc);
create table public.coco_control_documents(
 community_id uuid not null references public.coco_control_sites on delete cascade,
 digest text not null,kind text not null,reference text not null,content text not null,
 actor uuid not null,created_at timestamptz not null default now(),
 primary key(community_id,digest),unique(community_id,kind,reference)
);
alter table public.coco_control_documents enable row level security;
alter table public.coco_control_access enable row level security;
alter table public.coco_control_attempts enable row level security;
revoke all on public.coco_control_access,public.coco_control_attempts,public.coco_control_documents from anon,authenticated,public,service_role;
grant select on public.coco_control_access to service_role;
grant select,insert on public.coco_control_documents to service_role;
grant select,insert,update on public.coco_control_attempts to service_role;
create unique index coco_invoice_used_once on public.coco_control_events(community_id,(evidence->'verified'->>'invoice')) where evidence->'verified'->>'invoice' is not null;
