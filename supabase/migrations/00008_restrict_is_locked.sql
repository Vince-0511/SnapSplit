-- ==========================================================================
-- Migration 00008: restrict helper visibility (defense in depth)
--
-- RUNTIME FINDING (SC8): snaptrap_is_locked was directly callable by any
-- authenticated user for ANY room id, exposing one bit of private state
-- (whether an arbitrary room is locked) without membership. The helpers are
-- needed inside RLS policies (evaluated with the caller's privileges, which
-- is why authenticated needed EXECUTE), so instead of revoking them we make
-- direct disclosure useless:
--   * is_room_member / is_room_leader already return false for non-members
--     (no information gained).
--   * is_locked now additionally requires the caller to be a member of the
--     room — outsiders always get false (matches "no access ⇒ no info").
-- Room-internal behavior (policies, guards, RPCs) is unchanged: callers of
-- is_locked in those contexts are always members of the room in question.
-- ==========================================================================

create or replace function public.snaptrap_is_locked(p_room_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  -- Only members may learn a room's lock state; outsiders see "not locked"
  -- exactly like any unknown room (no private state disclosure).
  select exists (
    select 1 from public.rooms r
    where r.id = p_room_id
      and r.status in ('LOCKED', 'SETTLING', 'COMPLETED')
      and exists (
        select 1 from public.participants p
        where p.room_id = p_room_id and p.auth_user_id = auth.uid()
      )
  )
$$;

revoke execute on function public.snaptrap_is_locked(uuid) from public, anon;
grant execute on function public.snaptrap_is_locked(uuid) to authenticated;
