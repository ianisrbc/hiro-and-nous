create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select cron.schedule('hiro-calendar-sync','*/5 * * * *',$job$
 select net.http_post(
 url:='https://jogrjkvydfbdirdryvks.supabase.co/functions/v1/calendar-worker',
 headers:=jsonb_build_object('Authorization','Bearer '||secret,'Content-Type','application/json'),
 body:='{}'::jsonb,timeout_milliseconds:=60000)
 from public.worker_key where exists(select from public.destination) and exists(
 select from public.sync_jobs where next_at<=now() and attempts<5 and status in ('en attente','échec temporaire','synchronisé'))
$job$);
-- App du foyer : signal push immédiat à chaque notification, et tâches de fond toutes les heures
-- (rappels de papiers, purge à 90 jours, push en attente).
insert into public.push_hook(id,url) values(true,'https://jogrjkvydfbdirdryvks.supabase.co/functions/v1/calendar-worker')
 on conflict(id) do update set url=excluded.url;
select cron.schedule('hiro-household','7 * * * *',$job$
 select net.http_post(
 url:='https://jogrjkvydfbdirdryvks.supabase.co/functions/v1/calendar-worker',
 headers:=jsonb_build_object('Authorization','Bearer '||secret,'Content-Type','application/json'),
 body:='{"household":true}'::jsonb,timeout_milliseconds:=60000)
 from public.worker_key
$job$);
