-- Tâches récurrentes (ménage…) : la suivante est créée quand on coche, en alternant si demandé.
alter table public.todos
 add column repeat text check (repeat in ('semaine','mois')),
 add column rotate boolean not null default false,
 add column previous uuid unique references public.todos(id) on delete set null,
 add constraint rotate_needs_repeat check (not rotate or repeat is not null);
grant insert(repeat, rotate), update(repeat, rotate) on public.todos to authenticated;

create function public.todo_repeat() returns trigger language plpgsql security definer set search_path='' as $$
declare base date;
begin
 if new.repeat is null or old.done_at is not null or new.done_at is null then return null; end if;
 if exists(select from public.todos where previous = new.id) then return null; end if;
 base := greatest(coalesce(new.due, public.paris_today()), public.paris_today() - case new.repeat when 'semaine' then 6 else 27 end);
 insert into public.todos(title, notes, due, assignee, tags, created_by, repeat, rotate, previous)
 values(new.title, new.notes,
  (base + case new.repeat when 'semaine' then interval '7 days' else interval '1 month' end)::date,
  case when new.rotate and exists(select from public.members where seat = 3 - new.assignee) then 3 - new.assignee else new.assignee end,
  new.tags, new.created_by, new.repeat, new.rotate, new.id);
 return null;
end $$;
create trigger todo_repeat after update of done_at on public.todos for each row execute function public.todo_repeat();
revoke execute on function public.todo_repeat() from public, anon, authenticated;
