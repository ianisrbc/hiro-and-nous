-- Lots typés : fermeture de crèche sur une période, ou demande express « Je ne peux pas ».
alter table public.proposals
 add column kind text not null default 'lot' check (kind in ('lot','fermeture','express')),
 add column label text check (length(label) between 1 and 60),
 add column note text check (length(note) <= 140),
 add column expires_at timestamptz;

-- Même moteur de validation, avec une taille de lot propre à chaque parcours.
create function public.check_changes_upto(diff jsonb, rev int, most int) returns boolean language plpgsql set search_path='' as $$
declare c record; current_slot public.slots; cfg public.settings;
begin
 select * into strict cfg from public.settings where id=1 for share;
 if rev is distinct from cfg.revision or jsonb_typeof(diff) is distinct from 'array' then return false; end if;
 if jsonb_array_length(diff) not between 1 and most then return false; end if;
 if exists(select from jsonb_to_recordset(diff) as x(day date,kind text) group by day,kind having count(*)>1) then return false; end if;
 for c in select * from jsonb_to_recordset(diff) as x(day date,kind text,owner int,version int) loop
  if c.day is null or c.kind is null or c.kind not in ('matin','soir') or c.owner is null or c.owner not between -1 and 2 then return false; end if;
  select * into current_slot from public.slots where day=c.day and kind=c.kind;
  if c.version is distinct from coalesce(current_slot.version,0) or c.owner=coalesce(current_slot.owner,0)
  or (current_slot.day is null and not extract(isodow from c.day)::int=any(cfg.days))
  or (c.owner>0 and (not exists(select from public.members where seat=c.owner union all select from public.invitations where seat=c.owner) or public.conflicts(c.day,c.kind,c.owner))) then return false; end if;
 end loop;
 return true;
end $$;
create or replace function public.check_changes(diff jsonb, rev int) returns boolean language sql set search_path='' as $$
 select public.check_changes_upto(diff, rev, 28)
$$;
create function public.batch_size(kind text) returns int language sql immutable set search_path='' as $$
 select case kind when 'fermeture' then 120 when 'express' then 1 else 28 end
$$;

create function public.paris_today() returns date language sql stable set search_path='' as $$
 select (now() at time zone 'Europe/Paris')::date
$$;

-- Fermer la crèche jusqu'à 60 jours d'un coup, directement ou avec l'accord de l'autre parent.
create function public.close_period(first date, last date, motif text, direct boolean) returns uuid language plpgsql security definer set search_path='' as $$
declare who smallint := public.my_seat(); cfg public.settings; diff jsonb; pid uuid; name text; span text;
begin
 if who is null or direct is null then raise exception 'Accès refusé'; end if;
 motif := btrim(coalesce(motif, ''));
 if first is null or last is null or last < first then raise exception 'Choisissez une période valide.'; end if;
 if last - first > 59 then raise exception 'Une fermeture couvre 60 jours au maximum.'; end if;
 if first < public.paris_today() then raise exception 'La fermeture doit commencer aujourd’hui ou plus tard.'; end if;
 if length(motif) not between 1 and 60 then raise exception 'Indiquez un motif de 60 caractères au plus.'; end if;
 perform pg_advisory_xact_lock(47681);
 select * into strict cfg from public.settings where id=1;
 select jsonb_agg(jsonb_build_object('day',dd.day,'kind',k.kind,'owner',-1,'version',coalesce(s.version,0)) order by dd.day,k.kind)
 into diff
 from (select g::date as day from generate_series(first::timestamp, last::timestamp, interval '1 day') g) dd
 cross join (values ('matin'),('soir')) k(kind)
 left join public.slots s on s.day = dd.day and s.kind = k.kind
 where (s.day is not null or extract(isodow from dd.day)::int = any(cfg.days)) and coalesce(s.owner,0) <> -1;
 if diff is null then raise exception 'La crèche est déjà fermée sur toute cette période.'; end if;
 if not public.check_changes_upto(diff, cfg.revision, 120) then raise exception 'Le planning a changé. Réessayez.'; end if;
 insert into public.proposals(author,changes,revision,status,kind,label)
  values(who, diff, cfg.revision, case when direct then 'appliquée directement' else 'en attente' end, 'fermeture', motif)
  returning id into pid;
 insert into public.approvals values(pid, who);
 select m.name into name from public.members m where m.seat = who;
 span := to_char(first,'DD/MM') || case when last > first then ' au ' || to_char(last,'DD/MM') else '' end;
 if direct then
  perform public.apply_batch(diff);
  insert into public.notifications(body, kind) values(coalesce(name,'Un parent') || ' a fermé la crèche (' || motif || ') : ' || span || '.', 'planning');
 else
  insert into public.notifications(body, kind) values(coalesce(name,'Un parent') || ' propose de fermer la crèche (' || motif || ') : ' || span || '.', 'planning');
 end if;
 return pid;
end $$;

-- Demande express : le créneau d'aujourd'hui ou de demain passe à l'autre parent s'il accepte.
create function public.ask_cover(d date, k text, note text) returns uuid language plpgsql security definer set search_path='' as $$
declare who smallint := public.my_seat(); other smallint; cfg public.settings; s public.slots; at timestamptz; diff jsonb; pid uuid; name text;
begin
 if who is null then raise exception 'Accès refusé'; end if;
 note := nullif(btrim(coalesce(note,'')), '');
 if length(note) > 140 then raise exception 'Le message fait 140 caractères au plus.'; end if;
 if d is null or d not between public.paris_today() and public.paris_today() + 1 then raise exception 'La demande express vaut pour aujourd’hui ou demain.'; end if;
 perform pg_advisory_xact_lock(47681);
 select * into strict cfg from public.settings where id=1;
 select * into s from public.slots where day = d and kind = k;
 if s.day is null or s.owner is distinct from who then raise exception 'Ce créneau ne vous est pas attribué.'; end if;
 at := (d + case k when 'matin' then cfg.matin else cfg.soir end) at time zone 'Europe/Paris';
 if at <= now() then raise exception 'Ce créneau est déjà passé.'; end if;
 other := 3 - who;
 if not exists(select from public.members where seat = other) then raise exception 'L’autre parent n’a pas encore rejoint le foyer.'; end if;
 if exists(select from public.proposals p where p.kind='express' and p.status='en attente' and p.expires_at > now()
  and p.changes @> jsonb_build_array(jsonb_build_object('day', d, 'kind', k))) then raise exception 'Une demande est déjà en cours pour ce créneau.'; end if;
 diff := jsonb_build_array(jsonb_build_object('day', d, 'kind', k, 'owner', other, 'version', s.version));
 if not public.check_changes_upto(diff, cfg.revision, 1) then raise exception 'L’autre parent est indisponible sur ce créneau d’après ses contraintes.'; end if;
 insert into public.proposals(author,changes,revision,kind,note,expires_at) values(who, diff, cfg.revision, 'express', note, at) returning id into pid;
 insert into public.approvals values(pid, who);
 select m.name into name from public.members m where m.seat = who;
 insert into public.notifications(body, kind, recipient, url) values(
  coalesce(name,'Un parent') || ' ne peut pas assurer ' || case k when 'matin' then 'le dépôt' else 'la récupération' end
  || case when d = public.paris_today() then ' aujourd’hui' else ' demain' end || ' à ' || to_char(case k when 'matin' then cfg.matin else cfg.soir end, 'HH24:MI')
  || '. Peux-tu le prendre ?' || coalesce(' « ' || note || ' »', ''), 'urgent', other, '#accueil');
 return pid;
end $$;

create or replace function public.decide(pid uuid, accept boolean) returns text language plpgsql security definer set search_path='' as $$
declare who int := public.my_seat(); p public.proposals; outcome text;
begin
 if who is null or accept is null then raise exception 'Accès refusé'; end if;
 perform pg_advisory_xact_lock(47681);
 select * into strict p from public.proposals where id=pid for update;
 if p.status<>'en attente' then return p.status; end if;
 if not accept then outcome := case when who=p.author then 'annulée' else 'refusée' end;
 elsif who=p.author then return p.status;
 elsif p.expires_at is not null and p.expires_at <= now() then outcome := 'expirée';
 elsif not public.check_changes_upto(p.changes, p.revision, public.batch_size(p.kind)) then outcome := 'à recalculer';
 else
  insert into public.approvals values(pid,who);
  perform public.apply_batch(p.changes);
  outcome := 'appliquée';
 end if;
 update public.proposals set status=outcome where id=pid;
 insert into public.notifications(body, kind, url) values(
  case p.kind when 'express' then 'Demande express ' when 'fermeture' then 'Fermeture « ' || p.label || ' » ' else 'Proposition ' end || outcome || '.',
  case when p.kind = 'express' then 'urgent' else 'planning' end, '#accueil');
 return outcome;
end $$;

revoke all on function public.check_changes_upto(jsonb,int,int), public.batch_size(text), public.close_period(date,date,text,boolean), public.ask_cover(date,text,text) from public, anon, authenticated;
grant execute on function public.paris_today() to authenticated;
grant execute on function public.close_period(date,date,text,boolean), public.ask_cover(date,text,text) to authenticated;
