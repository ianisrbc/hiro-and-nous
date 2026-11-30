-- Single private household. Bind the two seats administratively to verified Google Auth users.
create table public.members(seat smallint primary key check(seat in (1,2)), uid uuid unique not null references auth.users(id), name text not null check(length(name) between 1 and 60));
create function public.my_seat() returns smallint language sql stable security definer set search_path='' as $$
 select seat from public.members where uid=auth.uid()
$$;
create table public.settings(id int primary key check(id=1), days int[] not null check(cardinality(days) between 1 and 7 and days <@ array[1,2,3,4,5,6,7]), matin time not null, soir time not null, minutes int not null check(minutes between 1 and 180), revision int not null default 0, check(matin<soir));
-- Illustrative seed for new installations. Each household configures its own times.
insert into public.settings values(1,array[1,2,3,4,5],'08:00','17:00',15,0);
create table public.slots(day date not null, kind text not null check(kind in ('matin','soir')), owner smallint not null check(owner between -1 and 2), version int not null, primary key(day,kind));
create table public.rules(id uuid primary key default gen_random_uuid(),seat smallint not null references public.members, day date, weekday smallint check(weekday between 1 and 7), kind text not null check(kind in ('matin','soir')), check(num_nonnulls(day,weekday)=1));
create table public.preferences(id uuid primary key default gen_random_uuid(),seat smallint not null references public.members,body text not null check(length(body) between 1 and 500));
create table public.messages(id uuid primary key default gen_random_uuid(),seat smallint not null references public.members,body text not null check(length(body) between 1 and 4000),assistant boolean not null default false,created_at timestamptz not null default now());
create table public.proposals(id uuid primary key default gen_random_uuid(),author smallint not null references public.members,changes jsonb not null,revision int not null,status text not null default 'en attente',created_at timestamptz not null default now());
create table public.approvals(proposal uuid references public.proposals,seat smallint references public.members,primary key(proposal,seat));
create table public.notifications(id uuid primary key default gen_random_uuid(),body text not null,created_at timestamptz not null default now());
create table public.sync_jobs(day date,kind text,version int not null,status text not null default 'en attente',attempts int not null default 0,next_at timestamptz not null default now(),primary key(day,kind));
create table public.busy(seat smallint references public.members,starts timestamptz not null,ends timestamptz not null,expires timestamptz not null);
do $$ declare t text;begin
 foreach t in array array['members','settings','slots','rules','preferences','messages','proposals','approvals','notifications','sync_jobs','busy'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 execute format('grant select on public.%I to authenticated',t);
 execute format('grant all on public.%I to service_role',t);
 execute format('create policy family_read on public.%I for select to authenticated using ((select public.my_seat()) is not null)',t);
 end loop;
 foreach t in array array['rules','preferences','messages'] loop
 execute format('create policy own_insert on public.%I for insert to authenticated with check(seat=public.my_seat())',t);
 execute format('create policy own_delete on public.%I for delete to authenticated using(seat=public.my_seat())',t);
 execute format('grant delete on public.%I to authenticated',t);
 end loop;
end $$;
grant insert(seat,body) on public.messages,public.preferences to authenticated;
grant insert(seat,day,weekday,kind) on public.rules to authenticated;
grant update(body) on public.preferences to authenticated;
create policy own_edit on public.preferences for update to authenticated using(seat=public.my_seat()) with check(seat=public.my_seat());
grant update(days,matin,soir,minutes) on public.settings to authenticated;
create policy family_edit on public.settings for update to authenticated using(public.my_seat() is not null);

create function public.config_changed() returns trigger language plpgsql set search_path='' as $$
begin new.revision=old.revision+1;return new;end $$;
create trigger config_changed before update on public.settings for each row execute function public.config_changed();
create function public.conflicts(d date,k text,o int) returns boolean language sql stable set search_path='' as $$
 select exists(select from public.rules where seat=o and kind=k and (day=d or weekday=extract(isodow from d))) or exists(
 select from public.busy b,public.settings s where b.seat=o and b.expires>now() and tstzrange(b.starts,b.ends,'[)') &&
 tstzrange((d+case k when 'matin' then s.matin else s.soir end) at time zone 'Europe/Paris',
 ((d+case k when 'matin' then s.matin else s.soir end) at time zone 'Europe/Paris')+make_interval(mins=>s.minutes),'[)'))
$$;
create function public.check_changes(diff jsonb,rev int) returns boolean language plpgsql set search_path='' as $$
declare c record; current_slot public.slots; cfg public.settings;
begin
 select * into strict cfg from public.settings where id=1 for share;
 if rev is distinct from cfg.revision or jsonb_typeof(diff) is distinct from 'array' then return false;end if;
 if jsonb_array_length(diff) not between 1 and 28 then return false;end if;
 if exists(select from jsonb_to_recordset(diff) as x(day date,kind text) group by day,kind having count(*)>1) then return false;end if;
 for c in select * from jsonb_to_recordset(diff) as x(day date,kind text,owner int,version int) loop
 if c.day is null or c.kind is null or c.kind not in ('matin','soir') or c.owner is null or c.owner not between -1 and 2 then return false;end if;
 select * into current_slot from public.slots where day=c.day and kind=c.kind;
 if c.version is distinct from coalesce(current_slot.version,0) or c.owner=coalesce(current_slot.owner,0)
 or (current_slot.day is null and not extract(isodow from c.day)::int=any(cfg.days))
 or (c.owner>0 and (not exists(select from public.members where seat=c.owner) or public.conflicts(c.day,c.kind,c.owner))) then return false;end if;
 end loop;return true;
end $$;
create function public.propose(diff jsonb,rev int) returns uuid language plpgsql security definer set search_path='' as $$
declare who int:=public.my_seat(); pid uuid;
begin
 if who is null then raise exception 'Accès refusé';end if;
 perform pg_advisory_xact_lock(47681);
 if not public.check_changes(diff,rev) then raise exception 'Créneau indisponible ou planning modifié. Recalculez la proposition.';end if;
 insert into public.proposals(author,changes,revision) values(who,diff,rev) returning id into pid;
 insert into public.approvals values(pid,who);
 insert into public.notifications(body) values('Une proposition attend votre accord.');
 return pid;
end $$;
create function public.decide(pid uuid,accept boolean) returns text language plpgsql security definer set search_path='' as $$
declare who int:=public.my_seat(); p public.proposals; outcome text;
begin
 if who is null or accept is null then raise exception 'Accès refusé';end if;
 perform pg_advisory_xact_lock(47681);
 select * into strict p from public.proposals where id=pid for update;
 if p.status<>'en attente' then return p.status;end if;
 if not accept then outcome=case when who=p.author then 'annulée' else 'refusée' end;
 elsif who=p.author then return p.status;
 elsif not public.check_changes(p.changes,p.revision) then outcome='à recalculer';
 else
 insert into public.approvals values(pid,who);
 with changed as (insert into public.slots(day,kind,owner,version)
 select day,kind,owner,version+1 from jsonb_to_recordset(p.changes) as x(day date,kind text,owner smallint,version int)
 on conflict(day,kind) do update set owner=excluded.owner,version=excluded.version returning *)
 insert into public.sync_jobs(day,kind,version) select day,kind,version from changed
 on conflict(day,kind) do update set version=excluded.version,status='en attente',attempts=0,next_at=now();
 outcome='appliquée';
 end if;
 update public.proposals set status=outcome where id=pid;
 insert into public.notifications(body) values('Proposition '||outcome||'.');
 return outcome;
end $$;
revoke all on function public.propose(jsonb,int),public.decide(uuid,boolean),public.my_seat(),public.check_changes(jsonb,int),public.conflicts(date,text,int) from public,anon,authenticated;
grant execute on function public.my_seat(),public.propose(jsonb,int),public.decide(uuid,boolean) to authenticated;
