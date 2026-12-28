-- Production only. Run after /control/daily is deployed. No persistent API key.
-- A successful run suppresses all remaining HTTP calls for that Chilean date.
select cron.schedule('coco-control-recovery','*/10 13-23 * * *',$job$
delete from public.coco_control_ticks where created_at<now()-interval '3 minutes';
with ticket as (insert into public.coco_control_ticks(created_at) select now() where exists (
 select 1 from public.coco_control_sites s where not exists (select 1 from public.coco_control_runs r where r.community_id=s.community_id and r.day=(now() at time zone 'America/Santiago')::date and (r.finished is not null or r.started>now()-interval '10 minutes'))
) returning id)
select net.http_post(url:='https://conviveconnect.com/api/agent-center/control/daily',body:='{}'::jsonb,
 headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||id::text),timeout_milliseconds:=60000) from ticket;
$job$);
