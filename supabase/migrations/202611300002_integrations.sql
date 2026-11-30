create table public.oauth_states(state uuid primary key,seat smallint not null references public.members,uid uuid not null,verifier text not null,expires timestamptz not null);
create table public.connections(seat smallint primary key references public.members,secret text not null,personal text[] not null default '{}');
create table public.destination(id int primary key check(id=1),seat smallint not null references public.members,calendar text not null);
create table public.event_links(day date,kind text,event_id text not null,etag text not null,primary key(day,kind));
create table public.limits(seat smallint, bucket bigint, n int not null,primary key(seat,bucket));
do $$ declare t text;begin foreach t in array array['oauth_states','connections','destination','event_links','limits'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 execute format('grant all on public.%I to service_role',t);end loop;end $$;
create function public.take_quota(person int) returns boolean language plpgsql set search_path='' as $$
declare bucket_now bigint:=floor(extract(epoch from now())/3600);used int;
begin delete from public.limits where bucket<bucket_now;
 insert into public.limits values(person,bucket_now,1) on conflict(seat,bucket) do update set n=public.limits.n+1 returning n into used;return used<=30;end $$;
create function public.replace_busy(person int,periods jsonb) returns void language plpgsql set search_path='' as $$
begin perform pg_advisory_xact_lock(47681);delete from public.busy where seat=person;
 insert into public.busy select person,start,"end",now()+interval '15 minutes' from jsonb_to_recordset(periods) as x(start timestamptz,"end" timestamptz);end $$;
alter table public.sync_jobs add column lease uuid;
create function public.claim_jobs() returns setof public.sync_jobs language sql set search_path='' as $$
 update public.sync_jobs j set lease=gen_random_uuid(),next_at=now()+interval '3 minutes'
 from (select day,kind from public.sync_jobs where next_at<=now() and attempts<5 and status in ('en attente','échec temporaire','synchronisé') order by next_at limit 4 for update skip locked) batch
 where j.day=batch.day and j.kind=batch.kind returning j.*
$$;
revoke all on function public.claim_jobs(),public.take_quota(int),public.replace_busy(int,jsonb) from public,anon,authenticated;
grant execute on function public.claim_jobs(),public.take_quota(int),public.replace_busy(int,jsonb) to service_role;
create function public.queue_schedule() returns trigger language plpgsql security definer set search_path='' as $$
begin update public.sync_jobs set status='en attente',lease=null,next_at=now(),attempts=0;return new;end $$;
create trigger schedule_sync after update on public.settings for each row execute function public.queue_schedule();
create function public.rule_lock() returns trigger language plpgsql set search_path='' as $$
begin perform pg_advisory_xact_lock(47681);return null;end $$;
create trigger rule_lock before insert or delete on public.rules for each statement execute function public.rule_lock();
do $$ begin if exists(select from pg_publication where pubname='supabase_realtime') then alter publication supabase_realtime add table public.notifications,public.messages,public.rules,public.settings,public.preferences;end if;end $$;
