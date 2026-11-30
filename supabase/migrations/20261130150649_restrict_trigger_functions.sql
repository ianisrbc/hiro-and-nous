-- Triggers execute via their table. They do not need RPC permissions.
revoke execute on function public.queue_schedule(),public.config_changed(),public.rule_lock()
from public,anon,authenticated;
