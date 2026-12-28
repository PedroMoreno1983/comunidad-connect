-- Private inputs for monitoring. No triggers on accounting or communications.
create table public.coco_control_contracts(
 id uuid primary key default gen_random_uuid(),community_id uuid not null references public.coco_control_sites on delete cascade,
 provider text not null,concept text not null,reference text not null,starts date not null,ends date not null check(ends>=starts),
 monthly_limit bigint not null check(monthly_limit>0), unique(community_id,reference)
);
create table public.coco_control_offers(
 id uuid primary key default gen_random_uuid(),community_id uuid not null references public.coco_control_sites on delete cascade,
 item text not null,provider text not null,reference text not null,price bigint not null check(price>0),
 installation bigint not null check(installation>=0),warranty integer not null check(warranty>=0),expires date not null,
 created_at timestamptz not null default now(),unique(community_id,item,reference)
);
create table public.coco_control_samples(
 community_id uuid references public.coco_control_sites on delete cascade, reference text, txn_date date not null,
 amount bigint not null, status text not null, matched_payment_id uuid, primary key(community_id,reference)
);
create table public.coco_control_runs(
 community_id uuid references public.coco_control_sites on delete cascade,day date not null, started timestamptz not null default now(),
 finished timestamptz,origin text not null, checks jsonb,primary key(community_id,day)
);
create table public.coco_control_ticks(id uuid primary key default gen_random_uuid(),created_at timestamptz not null default now());
alter table public.coco_control_events add column evidence jsonb;
alter table public.coco_control_contracts enable row level security;
alter table public.coco_control_offers enable row level security;
alter table public.coco_control_samples enable row level security;
alter table public.coco_control_runs enable row level security;
alter table public.coco_control_ticks enable row level security;
revoke all on public.coco_control_contracts, public.coco_control_offers, public.coco_control_samples, public.coco_control_runs, public.coco_control_ticks from public,anon,authenticated,service_role;
grant select,insert on public.coco_control_contracts, public.coco_control_offers to service_role;
grant select on public.coco_control_samples to service_role;
grant select,insert,update on public.coco_control_runs to service_role;
grant select,delete on public.coco_control_ticks to service_role;
