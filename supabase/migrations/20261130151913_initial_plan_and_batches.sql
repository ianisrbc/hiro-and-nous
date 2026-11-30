create or replace function public.check_changes(diff jsonb,rev int) returns boolean language plpgsql set search_path='' as $$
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
 or (c.owner>0 and (not exists(select from public.members where seat=c.owner union all select from public.invitations where seat=c.owner) or public.conflicts(c.day,c.kind,c.owner))) then return false;end if;
 end loop;return true;
end $$;

create function public.apply_batch(diff jsonb) returns void language sql set search_path='' as $$
 with changed as (insert into public.slots(day,kind,owner,version)
 select day,kind,owner,version+1 from jsonb_to_recordset(diff) as x(day date,kind text,owner smallint,version int)
 on conflict(day,kind) do update set owner=excluded.owner,version=excluded.version returning *)
 insert into public.sync_jobs(day,kind,version) select day,kind,version from changed
 on conflict(day,kind) do update set version=excluded.version,status='en attente',attempts=0,lease=null,next_at=now();
$$;
revoke all on function public.apply_batch(jsonb) from public,anon,authenticated;

-- Snapshot for the editor. Only display names are shared before the other parent's first login.
create function public.planning_context() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('initialized',exists(select from public.slots),'people',(
 select jsonb_agg(jsonb_build_object('seat',seat,'name',name) order by seat) from (
 select seat,name from public.members union all select i.seat,i.name from public.invitations i where not exists(select from public.members m where m.seat=i.seat)
 ) roster)) where public.my_seat() is not null
$$;
create function public.submit_batch(diff jsonb,rev int,initial boolean) returns uuid language plpgsql security definer set search_path='' as $$
declare who int:=public.my_seat(); pid uuid;
begin
 if who is null or initial is null then raise exception 'Accès refusé';end if;
 perform pg_advisory_xact_lock(47681);
 if not initial then return public.propose(diff,rev);end if;
 if exists(select from public.slots) then raise exception 'Le premier planning a déjà été créé. Relisez le lot avant de demander sa validation.';end if;
 if not public.check_changes(diff,rev) then raise exception 'Le planning ou les contraintes ont changé. Recomposez le lot.';end if;
 insert into public.proposals(author,changes,revision,status) values(who,diff,rev,'planning initial') returning id into pid;
 insert into public.approvals values(pid,who);
 perform public.apply_batch(diff);
 insert into public.notifications(body) values('Le premier planning du foyer a été créé.');
 return pid;
end $$;
revoke all on function public.planning_context(),public.submit_batch(jsonb,int,boolean) from public,anon,authenticated;
grant execute on function public.planning_context(),public.submit_batch(jsonb,int,boolean) to authenticated;
create or replace function public.decide(pid uuid,accept boolean) returns text language plpgsql security definer set search_path='' as $$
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
 perform public.apply_batch(p.changes);
 outcome='appliquée';
 end if;
 update public.proposals set status=outcome where id=pid;
 insert into public.notifications(body) values('Proposition '||outcome||'.');
 return outcome;
end $$;
