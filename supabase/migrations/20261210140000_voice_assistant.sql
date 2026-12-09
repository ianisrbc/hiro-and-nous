-- Consommation de l'assistant vocal (Claude), pour le plafond mensuel.
create table public.assistant_usage(
 id bigint generated always as identity primary key,
 seat smallint not null check (seat in (1,2)),
 created_at timestamptz not null default now(),
 input_tokens int not null check (input_tokens >= 0),
 output_tokens int not null check (output_tokens >= 0)
);
create index assistant_usage_month on public.assistant_usage(created_at);
alter table public.assistant_usage enable row level security;
revoke all on public.assistant_usage from public, anon, authenticated;
grant select, insert on public.assistant_usage to service_role;
