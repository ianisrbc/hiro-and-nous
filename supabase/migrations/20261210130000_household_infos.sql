-- Fiche de Hiro (santé, tailles, contacts) et informations de la maison.
create table public.infos(
 id uuid primary key default gen_random_uuid(),
 section text not null check (section in ('sante','tailles','contacts','maison')),
 label text not null check (length(btrim(label)) between 1 and 80),
 value text not null default '' check (length(value) <= 500),
 phone text check (phone ~ '^\+?[0-9 .()-]{3,25}$'),
 position int not null default 0,
 updated_by smallint references public.members(seat),
 updated_at timestamptz not null default now()
);
-- Codes (immeuble, alarme…) : seul le libellé est lisible, la valeur chiffrée passe par la fonction Edge.
create table public.codes(
 id uuid primary key default gen_random_uuid(),
 label text not null check (length(btrim(label)) between 1 and 60),
 secret text not null check (length(secret) <= 400),
 updated_by smallint references public.members(seat),
 updated_at timestamptz not null default now()
);
-- Papiers rangés dans le bucket privé « documents ».
create table public.documents(
 id uuid primary key default gen_random_uuid(),
 title text not null check (length(btrim(title)) between 1 and 120),
 path text not null unique check (path ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,100}$'),
 mime text not null check (length(mime) <= 100),
 size int not null check (size between 1 and 20971520),
 expires date,
 reminded_at timestamptz,
 created_by smallint not null references public.members(seat),
 created_at timestamptz not null default now()
);
do $$ declare t text; begin
 foreach t in array array['infos','codes','documents'] loop
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on public.%I from public, anon, authenticated', t);
  execute format('grant all on public.%I to service_role', t);
  execute format('grant delete on public.%I to authenticated', t);
  execute format('create policy family_all on public.%I for all to authenticated using ((select public.my_seat()) is not null) with check ((select public.my_seat()) is not null)', t);
 end loop;
end $$;
grant select on public.infos, public.documents to authenticated;
grant select(id, label, updated_by, updated_at) on public.codes to authenticated;
grant insert(section, label, value, phone, position), update(label, value, phone, position) on public.infos to authenticated;
grant insert(title, path, mime, size, expires), update(title, expires) on public.documents to authenticated;

create function public.household_stamp() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_table_name = 'documents' then
  if tg_op = 'INSERT' then new.created_by := coalesce(public.my_seat(), new.created_by); new.created_at := now(); new.reminded_at := null;
  elsif new.expires is distinct from old.expires then new.reminded_at := null; end if;
 else
  new.updated_by := coalesce(public.my_seat(), new.updated_by); new.updated_at := now();
 end if;
 return new;
end $$;
create trigger infos_stamp before insert or update on public.infos for each row execute function public.household_stamp();
create trigger documents_stamp before insert or update on public.documents for each row execute function public.household_stamp();

-- Rappel 30 jours avant l'expiration d'un papier (appelé par le worker).
create function public.document_reminders() returns int language plpgsql set search_path='' as $$
declare n int;
begin
 with due as (
  update public.documents set reminded_at = now()
  where expires is not null and reminded_at is null and expires <= public.paris_today() + 30
  returning title, expires)
 insert into public.notifications(body, kind, url)
 select '« ' || title || ' » ' || case when expires < public.paris_today() then 'a expiré le ' else 'expire le ' end || to_char(expires, 'DD/MM/YYYY') || '.', 'document', '#infos'
 from due;
 get diagnostics n = row_count;
 return n;
end $$;
revoke execute on function public.household_stamp(), public.document_reminders() from public, anon, authenticated;
grant execute on function public.document_reminders() to service_role;

-- Stockage privé : seuls les deux parents lisent et déposent, par URL signée de courte durée.
do $$ begin
 if exists(select from pg_namespace where nspname = 'storage') and to_regclass('storage.buckets') is not null then
  execute $s$insert into storage.buckets(id, name, public, file_size_limit) values ('documents', 'documents', false, 20971520) on conflict (id) do nothing$s$;
  execute $s$create policy family_documents_read on storage.objects for select to authenticated using (bucket_id = 'documents' and (select public.my_seat()) is not null)$s$;
  execute $s$create policy family_documents_insert on storage.objects for insert to authenticated with check (bucket_id = 'documents' and (select public.my_seat()) is not null)$s$;
  execute $s$create policy family_documents_delete on storage.objects for delete to authenticated using (bucket_id = 'documents' and (select public.my_seat()) is not null)$s$;
 end if;
end $$;

create or replace function public.reserve_action(person integer, operation text)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  requested_at timestamptz := statement_timestamp();
  window_start timestamptz := date_trunc('hour', requested_at, 'UTC');
  allowance integer := case operation
    when 'chat' then 30 when 'audio' then 30 when 'connect' then 30
    when 'save' then 60 when 'list' then 120 when 'busy' then 120 when 'retry' then 30
    when 'code' then 60 when 'voice' then 30 when 'push' then 30
  end;
begin
  if allowance is null or person is null or person not in (1,2) then
    raise exception 'Opération ou membre invalide';
  end if;
  delete from public.action_usage where hour_start < window_start;
  insert into public.action_usage as usage (seat,action,hour_start,used)
    values (person,operation,window_start,1)
    on conflict (seat,action,hour_start) do update set used = usage.used + 1
    where usage.used < allowance;
  if found then return 0; end if;
  return ceil(extract(epoch from window_start + interval '1 hour' - requested_at))::integer;
end $$;
