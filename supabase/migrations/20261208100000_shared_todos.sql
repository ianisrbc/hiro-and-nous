-- Liste de choses à faire commune aux deux parents.
create function public.valid_tags(t text[]) returns boolean language sql immutable set search_path='' as $$
 select cardinality(t) <= 8
 and coalesce((select bool_and(length(x) between 1 and 30 and x = lower(btrim(x)) and position(',' in x) = 0) from unnest(t) x), true)
 and cardinality(t) = (select count(distinct x) from unnest(t) x)
$$;
create table public.todos(
 id uuid primary key default gen_random_uuid(),
 title text not null check(length(btrim(title)) between 1 and 200),
 notes text check(length(notes) <= 2000),
 due date,
 assignee smallint references public.members(seat),
 tags text[] not null default '{}' check(public.valid_tags(tags)),
 created_by smallint not null references public.members(seat),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 done_at timestamptz,
 done_by smallint references public.members(seat),
 check((done_at is null) = (done_by is null))
);
create index todos_open on public.todos(due) where done_at is null;
alter table public.todos enable row level security;
revoke all on public.todos from public, anon, authenticated;
grant all on public.todos to service_role;
grant select, delete on public.todos to authenticated;
grant insert(title, notes, due, assignee, tags) on public.todos to authenticated;
grant update(title, notes, due, assignee, tags, done_at) on public.todos to authenticated;
create policy family_read on public.todos for select to authenticated using ((select public.my_seat()) is not null);
create policy family_insert on public.todos for insert to authenticated with check ((select public.my_seat()) is not null);
create policy family_update on public.todos for update to authenticated using ((select public.my_seat()) is not null) with check ((select public.my_seat()) is not null);
create policy family_delete on public.todos for delete to authenticated using ((select public.my_seat()) is not null);

-- L'auteur, la date et la personne qui coche sont fixés par la base.
create function public.todo_stamp() returns trigger language plpgsql set search_path='' as $$
declare who smallint := public.my_seat();
begin
 new.title := btrim(new.title);
 new.updated_at := now();
 if tg_op = 'INSERT' then
  new.created_by := coalesce(who, new.created_by);
  new.created_at := now();
  new.done_at := null;
  new.done_by := null;
 elsif new.done_at is distinct from old.done_at then
  if new.done_at is null then new.done_by := null;
  else new.done_at := now(); new.done_by := coalesce(who, new.done_by, old.created_by);
  end if;
 else
  new.done_by := old.done_by;
 end if;
 return new;
end $$;
create trigger todo_stamp before insert or update on public.todos for each row execute function public.todo_stamp();

-- Prévenir quand une tâche est confiée à l'autre parent.
create function public.todo_assigned() returns trigger language plpgsql security definer set search_path='' as $$
declare who smallint := public.my_seat();
begin
 if new.assignee is not null and new.assignee is distinct from who
 and (tg_op = 'INSERT' or new.assignee is distinct from old.assignee) then
  insert into public.notifications(body)
  select coalesce((select name from public.members where seat = who), 'Un parent')
   || ' a confié « ' || new.title || ' » à ' || m.name || '.'
  from public.members m where m.seat = new.assignee;
 end if;
 return null;
end $$;
create trigger todo_assigned after insert or update of assignee on public.todos for each row execute function public.todo_assigned();
revoke execute on function public.todo_stamp(), public.todo_assigned() from public, anon, authenticated;

do $$ begin if exists(select from pg_publication where pubname='supabase_realtime') then alter publication supabase_realtime add table public.todos; end if; end $$;
