-- Notifications adressées à un parent, avec lecture et envoi push.
alter table public.notifications
 add column recipient smallint check (recipient in (1,2)),
 add column kind text not null default 'info' check (kind in ('info','urgent','planning','todo','courses','document')),
 add column url text check (length(url) <= 200),
 add column read_at timestamptz,
 add column pushed_at timestamptz;
create index notifications_recent on public.notifications(created_at desc);

-- Une action d'un parent prévient l'autre, jamais lui-même.
create function public.notification_route() returns trigger language plpgsql set search_path='' as $$
declare who smallint := public.my_seat();
begin
 if new.recipient is null and who is not null then new.recipient := 3 - who; end if;
 if new.kind = 'info' then
  new.kind := case when new.body like '%a confié%' then 'todo'
   when new.body ~* '(proposition|lot|planning|crèche|créneau)' then 'planning' else 'info' end;
 end if;
 new.created_at := now(); new.read_at := null; new.pushed_at := null;
 return new;
end $$;
create trigger notification_route before insert on public.notifications for each row execute function public.notification_route();

drop policy family_read on public.notifications;
create policy own_read on public.notifications for select to authenticated
 using ((select public.my_seat()) is not null and (recipient is null or recipient = (select public.my_seat())));
grant update(read_at) on public.notifications to authenticated;
create policy own_update on public.notifications for update to authenticated
 using (recipient = (select public.my_seat())) with check (recipient = (select public.my_seat()));

-- Abonnements Web Push et types coupés, propres à chaque parent.
create table public.push_subscriptions(
 endpoint text primary key check (endpoint like 'https://%' and length(endpoint) <= 1000),
 seat smallint not null default public.my_seat() check (seat in (1,2)),
 p256dh text not null check (length(p256dh) <= 200),
 auth text not null check (length(auth) <= 100),
 created_at timestamptz not null default now()
);
create table public.push_prefs(
 seat smallint primary key default public.my_seat() check (seat in (1,2)),
 muted text[] not null default '{}' check (muted <@ array['info','urgent','planning','todo','courses','document'])
);
do $$ declare t text; begin
 foreach t in array array['push_subscriptions','push_prefs'] loop
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on public.%I from public, anon, authenticated', t);
  execute format('grant all on public.%I to service_role', t);
  execute format('grant select, delete on public.%I to authenticated', t);
  execute format('create policy own_all on public.%I for all to authenticated using (seat = (select public.my_seat())) with check (seat = (select public.my_seat()))', t);
 end loop;
end $$;
grant insert(endpoint, p256dh, auth), update(endpoint, p256dh, auth) on public.push_subscriptions to authenticated;
grant insert(muted), update(muted) on public.push_prefs to authenticated;

-- Le worker reçoit un signal à chaque nouvelle notification (pg_net en production).
create table public.push_hook(id boolean primary key check (id), url text not null check (url like 'https://%'));
alter table public.push_hook enable row level security;
revoke all on public.push_hook from public, anon, authenticated;
grant all on public.push_hook to service_role;
create function public.push_dispatch() returns trigger language plpgsql security definer set search_path='' as $$
declare target text; secret text;
begin
 select url into target from public.push_hook where id;
 select k.secret into secret from public.worker_key k where k.id;
 if target is not null and exists(select from pg_extension where extname = 'pg_net') then
  execute 'select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := 20000)'
   using target, jsonb_build_object('Authorization', 'Bearer ' || secret, 'Content-Type', 'application/json'), '{"push":true}'::jsonb;
 end if;
 return null;
exception when others then return null;
end $$;
create trigger push_dispatch after insert on public.notifications for each statement execute function public.push_dispatch();

create function public.purge_household() returns void language sql set search_path='' as $$
 delete from public.notifications where created_at < now() - interval '90 days';
$$;
revoke execute on function public.notification_route(), public.push_dispatch(), public.purge_household() from public, anon, authenticated;
grant execute on function public.purge_household() to service_role;
do $$ begin if exists(select from pg_publication where pubname='supabase_realtime') then alter publication supabase_realtime add table public.notifications; end if; exception when duplicate_object then null; end $$;
