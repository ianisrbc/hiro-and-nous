create table public.invitations(seat smallint primary key check(seat in (1,2)),email text not null unique check(email=lower(trim(email))),name text not null check(length(name) between 1 and 60));
alter table public.invitations enable row level security;
revoke all on public.invitations from public,anon,authenticated;
grant all on public.invitations to service_role;
create function public.invited_google_signup(event jsonb) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if event#>>'{user,app_metadata,provider}'='google' and exists(select from public.invitations where email=lower(event#>>'{user,email}')) then return '{}'::jsonb;end if;
 return '{"error":{"http_code":403,"message":"Invitation au foyer requise."}}'::jsonb;
end $$;
revoke all on function public.invited_google_signup(jsonb) from public,anon,authenticated;
grant execute on function public.invited_google_signup(jsonb) to supabase_auth_admin;
create function public.join_family() returns smallint language plpgsql security definer set search_path='' as $$
declare person public.invitations;
begin
 if public.my_seat() is not null then return public.my_seat();end if;
 select i.* into person from public.invitations i join auth.identities g on g.user_id=auth.uid() and g.provider='google' and lower(g.identity_data->>'email')=i.email and (g.identity_data->>'email_verified')::boolean is true;
 if person.seat is null then raise exception 'Compte Google non invité au foyer.';end if;
 insert into public.members values(person.seat,auth.uid(),person.name) on conflict do nothing;
 if public.my_seat() is null then raise exception 'Invitation déjà associée à un compte.';end if;
 return person.seat;
end $$;
revoke all on function public.join_family() from public,anon;
grant execute on function public.join_family() to authenticated;
