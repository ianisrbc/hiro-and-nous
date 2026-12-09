-- Liste de courses commune, rangée par rayon.
create table public.groceries(
 id uuid primary key default gen_random_uuid(),
 name text not null check (length(btrim(name)) between 1 and 80),
 qty text check (length(qty) <= 30),
 aisle text not null default 'autre' check (aisle in ('fruits','frais','boulangerie','epicerie','boissons','surgeles','bebe','hygiene','maison','autre')),
 created_by smallint not null references public.members(seat),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 done_at timestamptz,
 done_by smallint references public.members(seat),
 check ((done_at is null) = (done_by is null))
);
create index groceries_open on public.groceries(aisle) where done_at is null;
alter table public.groceries enable row level security;
revoke all on public.groceries from public, anon, authenticated;
grant all on public.groceries to service_role;
grant select, delete on public.groceries to authenticated;
grant insert(id, name, qty, aisle) on public.groceries to authenticated;
grant update(name, qty, aisle, done_at) on public.groceries to authenticated;
create policy family_all on public.groceries for all to authenticated
 using ((select public.my_seat()) is not null) with check ((select public.my_seat()) is not null);

create function public.grocery_stamp() returns trigger language plpgsql set search_path='' as $$
declare who smallint := public.my_seat();
begin
 new.name := btrim(new.name);
 new.qty := nullif(btrim(coalesce(new.qty,'')), '');
 new.updated_at := now();
 if tg_op = 'INSERT' then
  new.created_by := coalesce(who, new.created_by);
  new.created_at := now(); new.done_at := null; new.done_by := null;
 elsif new.done_at is distinct from old.done_at then
  if new.done_at is null then new.done_by := null;
  else new.done_at := now(); new.done_by := coalesce(who, new.done_by, old.created_by); end if;
 else
  new.done_by := old.done_by;
 end if;
 return new;
end $$;
create trigger grocery_stamp before insert or update on public.groceries for each row execute function public.grocery_stamp();
revoke execute on function public.grocery_stamp() from public, anon, authenticated;

create or replace function public.purge_household() returns void language sql set search_path='' as $$
 delete from public.notifications where created_at < now() - interval '90 days';
 delete from public.groceries where done_at < now() - interval '90 days';
$$;
do $$ begin if exists(select from pg_publication where pubname='supabase_realtime') then alter publication supabase_realtime add table public.groceries; end if; end $$;
