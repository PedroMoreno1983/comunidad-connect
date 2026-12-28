-- Opt-in per community. Server-only daily reports and immutable decisions.
create table public.coco_control_sites (
 community_id uuid primary key references public.communities(id) on delete cascade
);
create table public.coco_control_reports (
 community_id uuid references public.coco_control_sites on delete cascade,
 day date not null, checked_at timestamptz not null, report jsonb not null,
 primary key(community_id, day)
);
create table public.coco_control_events (
 community_id uuid references public.coco_control_sites on delete cascade,
 item text not null, revision integer not null check (revision > 0),
 actor uuid not null, created_at timestamptz not null default now(),
 state text not null check(state in ('active','closed','dismissed')),
 source jsonb not null, note text not null, deadline date,
 primary key(community_id,item,revision)
);
alter table public.coco_control_sites enable row level security;
alter table public.coco_control_reports enable row level security;
alter table public.coco_control_events enable row level security;
revoke all on public.coco_control_sites,public.coco_control_reports,public.coco_control_events from anon,authenticated,public,service_role;
grant select on public.coco_control_sites to service_role;
grant select,insert,update on public.coco_control_reports to service_role;
grant select,insert on public.coco_control_events to service_role;
