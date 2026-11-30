create table public.worker_key(id boolean primary key check(id),secret text not null default (gen_random_uuid()::text||gen_random_uuid()::text));
insert into public.worker_key(id) values(true);
alter table public.worker_key enable row level security;
revoke all on public.worker_key from public,anon,authenticated,service_role;
create function public.worker_allowed(candidate text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.worker_key where secret=candidate)
$$;
revoke all on function public.worker_allowed(text) from public,anon,authenticated;
grant execute on function public.worker_allowed(text) to service_role;
