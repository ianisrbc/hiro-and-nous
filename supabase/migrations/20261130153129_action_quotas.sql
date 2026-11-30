-- Leave the former counter available to the preceding Edge revision during rollout.
create table public.action_usage (
  seat smallint not null check (seat in (1, 2)),
  action text not null,
  hour_start timestamptz not null,
  used integer not null check (used > 0),
  primary key (seat, action, hour_start)
);
alter table public.action_usage enable row level security;
revoke all on public.action_usage from public, anon, authenticated, service_role;
grant select,insert,update,delete on public.action_usage to service_role;

-- Returns zero when admitted, otherwise the seconds to the next UTC hour.
create function public.reserve_action(person integer, operation text)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  requested_at timestamptz := statement_timestamp();
  window_start timestamptz := date_trunc('hour', requested_at, 'UTC');
  allowance integer := case operation
    when 'chat' then 30 when 'audio' then 30 when 'connect' then 30
    when 'save' then 60 when 'list' then 120 when 'busy' then 120 when 'retry' then 30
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
revoke all on function public.reserve_action(integer,text) from public,anon,authenticated;
grant execute on function public.reserve_action(integer,text) to service_role;
