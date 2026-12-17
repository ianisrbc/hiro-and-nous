-- Date de chaque mesure de Hiro (taille, poids…) et historique des anciennes valeurs.
alter table public.infos add column measured_on date;
grant insert(measured_on), update(measured_on) on public.infos to authenticated;

create table public.info_history(
 id uuid primary key default gen_random_uuid(),
 info_id uuid not null references public.infos(id) on delete cascade,
 value text not null check (length(value) <= 500),
 measured_on date not null,
 recorded_by smallint references public.members(seat)
);
create index info_history_info on public.info_history(info_id, measured_on desc);
alter table public.info_history enable row level security;
revoke all on public.info_history from public, anon, authenticated;
grant all on public.info_history to service_role;
grant select, delete on public.info_history to authenticated;
create policy family_all on public.info_history for all to authenticated
 using ((select public.my_seat()) is not null) with check ((select public.my_seat()) is not null);

-- Quand la valeur change, l'ancienne part dans l'historique avec sa date.
create function public.info_archive() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.value <> '' and new.value is distinct from old.value then
  insert into public.info_history(info_id, value, measured_on, recorded_by)
  values (old.id, old.value, coalesce(old.measured_on, (old.updated_at at time zone 'Europe/Paris')::date), old.updated_by);
 end if;
 return new;
end $$;
revoke execute on function public.info_archive() from public, anon, authenticated;
create trigger infos_archive after update on public.infos for each row execute function public.info_archive();
