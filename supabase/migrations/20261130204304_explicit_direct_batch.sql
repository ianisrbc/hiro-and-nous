-- A parent explicitly chooses this path after reviewing the entire draft.
create function public.submit_direct_batch(diff jsonb,rev integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare who smallint := public.my_seat(); pid uuid;
begin
  if who is null then raise exception 'Accès refusé'; end if;
  perform pg_advisory_xact_lock(47681);
  if not public.check_changes(diff,rev) then
    raise exception 'Le planning ou les disponibilités ont changé. Relisez le lot.';
  end if;
  insert into public.proposals(author,changes,revision,status)
    values(who,diff,rev,'appliquée directement') returning id into pid;
  insert into public.approvals values(pid,who);
  perform public.apply_batch(diff);
  insert into public.notifications(body) values('Un parent a appliqué un lot directement.');
  return pid;
end $$;
revoke all on function public.submit_direct_batch(jsonb,integer) from public,anon,authenticated;
grant execute on function public.submit_direct_batch(jsonb,integer) to authenticated;
