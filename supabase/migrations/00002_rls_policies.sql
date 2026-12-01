-- ==========================================================================
-- Migration 00002 (rev 3): RLS + RPC-only mutation model
--
-- REVISION 3 CORRECTIONS:
--   C03: RPC-ONLY MUTATIONS. All client roles get SELECT-only on application
--        tables (RLS-protected). INSERT/UPDATE/DELETE/TRUNCATE revoked
--        (including inherited PUBLIC grants). Every mutation goes through
--        SECURITY DEFINER RPCs that hold the room advisory lock. Conflicting
--        direct-write RLS policies are removed.
--   C05: locked-room guard resolves rooms via PARENT references (never by
--        the new row's own id), covers INSERT as well as UPDATE/DELETE, and
--        blocks reparenting (old vs new path checks).
--   C13: receipt storage policy corrections live in 00004; table-side
--        policies here are read-only for clients.
-- ==========================================================================

-- --------------------------------------------------------------------------
-- Authorization helpers (SECURITY DEFINER, locked search_path).
-- Direct invocation cannot disclose room data: they return booleans about
-- the caller's own membership only. Execution revoked from anon/public.
-- --------------------------------------------------------------------------
create or replace function public.snaptrap_is_room_member(p_room_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.participants p
    where p.room_id = p_room_id and p.auth_user_id = auth.uid()
  )
$$;

create or replace function public.snaptrap_is_room_leader(p_room_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.participants p
    where p.room_id = p_room_id and p.auth_user_id = auth.uid() and p.role = 'LEADER'
  )
$$;

-- is_locked reveals state only to room members; outsiders get false
-- (defense in depth — see forward migration 00008).
create or replace function public.snaptrap_is_locked(p_room_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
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

-- §2 (corrected): RLS policies themselves run as the policy-checking user,
-- so `authenticated` MUST be able to execute the helpers referenced inside
-- USING/WITH CHECK clauses. These helpers return only booleans about the
-- CALLER's own membership for an explicitly passed room id — they disclose
-- no room data beyond what the caller already knows. Trigger functions stay
-- revoked (they are never referenced by policies).
revoke execute on function public.snaptrap_is_room_member(uuid) from public, anon;
revoke execute on function public.snaptrap_is_room_leader(uuid) from public, anon;
revoke execute on function public.snaptrap_is_locked(uuid) from public, anon;
grant execute on function public.snaptrap_is_room_member(uuid) to authenticated;
grant execute on function public.snaptrap_is_room_leader(uuid) to authenticated;
grant execute on function public.snaptrap_is_locked(uuid) to authenticated;

-- --------------------------------------------------------------------------
-- Enable RLS everywhere
-- --------------------------------------------------------------------------
alter table public.rooms enable row level security;
alter table public.participants enable row level security;
alter table public.receipts enable row level security;
alter table public.receipt_items enable row level security;
alter table public.item_portions enable row level security;
alter table public.allocations enable row level security;
alter table public.payments enable row level security;

-- --------------------------------------------------------------------------
-- SELECT-ONLY policies (RLS protects reads; writes are RPC-only).
-- --------------------------------------------------------------------------
create policy rooms_select_member on public.rooms
  for select to authenticated
  using (public.snaptrap_is_room_member(id));

create policy participants_select_member on public.participants
  for select to authenticated
  using (public.snaptrap_is_room_member(room_id));

create policy receipts_select_member on public.receipts
  for select to authenticated
  using (public.snaptrap_is_room_member(room_id));

create policy receipt_items_select_member on public.receipt_items
  for select to authenticated
  using (
    exists (
      select 1 from public.receipts r
      where r.id = receipt_id and public.snaptrap_is_room_member(r.room_id)
    )
  );

create policy item_portions_select_member on public.item_portions
  for select to authenticated
  using (
    exists (
      select 1
      from public.receipt_items i
      join public.receipts r on r.id = i.receipt_id
      where i.id = item_portions.receipt_item_id
        and public.snaptrap_is_room_member(r.room_id)
    )
  );

create policy allocations_select_member on public.allocations
  for select to authenticated
  using (
    exists (
      select 1
      from public.item_portions p
      join public.receipt_items i on i.id = p.receipt_item_id
      join public.receipts r on r.id = i.receipt_id
      where p.id = allocations.portion_id
        and public.snaptrap_is_room_member(r.room_id)
    )
  );

create policy payments_select_own_or_leader on public.payments
  for select to authenticated
  using (
    public.snaptrap_is_room_leader(payments.room_id)
    or exists (
      select 1 from public.participants p
      where p.id = payments.participant_id and p.auth_user_id = auth.uid()
    )
  );

-- --------------------------------------------------------------------------
-- C03: RPC-only mutation model — revoke all data-changing privileges from
-- client roles. Postgres grants table privileges to PUBLIC by default only
-- via the owner; Supabase's default grants give `anon`/`authenticated`
-- broad CRUD, so we revoke explicitly (direct + PUBLIC-inherited).
-- SECURITY DEFINER functions run as the table owner and are unaffected.
-- --------------------------------------------------------------------------
revoke insert, update, delete, truncate on
  public.rooms, public.participants, public.receipts, public.receipt_items,
  public.item_portions, public.allocations, public.payments
from public, anon, authenticated;

revoke all on
  public.rooms, public.participants, public.receipts, public.receipt_items,
  public.item_portions, public.allocations, public.payments
from anon;

-- Explicit SELECT grants (RLS still scopes rows).
grant select on
  public.rooms, public.participants, public.receipts, public.receipt_items,
  public.item_portions, public.allocations, public.payments
to authenticated;

-- --------------------------------------------------------------------------
-- C05 (corrected): locked-room financial immutability — resolves room via
-- PARENT references (new rows don't exist yet, so never look up by own id),
-- covers INSERT + UPDATE + DELETE, and blocks reparenting by checking the
-- old and new parent chains.
-- --------------------------------------------------------------------------
create or replace function public.snaptrap_block_locked_financial()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_room_old uuid;
  v_room_new uuid;
begin
  -- Resolve OLD row's room (for UPDATE/DELETE).
  case tg_table_name
    when 'receipts' then
      v_room_old := old.room_id;
    when 'receipt_items' then
      select r.room_id into v_room_old from public.receipts r
      where r.id = old.receipt_id;
    when 'item_portions' then
      select r.room_id into v_room_old
      from public.item_portions p
      join public.receipt_items i on i.id = p.receipt_item_id
      join public.receipts r on r.id = i.receipt_id
      where p.id = old.id;
    when 'allocations' then
      select r.room_id into v_room_old
      from public.allocations a
      join public.item_portions p on p.id = a.portion_id
      join public.receipt_items i on i.id = p.receipt_item_id
      join public.receipts r on r.id = i.receipt_id
      where a.id = old.id;
    else
      v_room_old := null;
  end case;

  -- Resolve NEW row's room via PARENT references only (never new.id).
  if tg_op in ('INSERT', 'UPDATE') then
    case tg_table_name
      when 'receipts' then
        v_room_new := new.room_id;
      when 'receipt_items' then
        select r.room_id into v_room_new from public.receipts r
        where r.id = new.receipt_id;
      when 'item_portions' then
        select r.room_id into v_room_new
        from public.receipt_items i
        join public.receipts r on r.id = i.receipt_id
        where i.id = new.receipt_item_id;
      when 'allocations' then
        select r.room_id into v_room_new
        from public.item_portions p
        join public.receipt_items i on i.id = p.receipt_item_id
        join public.receipts r on r.id = i.receipt_id
        where p.id = new.portion_id;
      else
        v_room_new := null;
    end case;
  end if;

  if v_room_old is not null and public.snaptrap_is_locked(v_room_old) then
    raise exception 'Room is locked: financial records are immutable';
  end if;
  -- Reparenting protection: moving a row into a locked room's tree is denied.
  if v_room_new is not null and public.snaptrap_is_locked(v_room_new) then
    raise exception 'Room is locked: financial records are immutable';
  end if;
  return coalesce(new, old);
end;
$$;

create trigger trg_receipts_lock_guard before insert or update or delete on public.receipts
  for each row execute function public.snaptrap_block_locked_financial();
create trigger trg_receipt_items_lock_guard before insert or update or delete on public.receipt_items
  for each row execute function public.snaptrap_block_locked_financial();
create trigger trg_item_portions_lock_guard before insert or update or delete on public.item_portions
  for each row execute function public.snaptrap_block_locked_financial();
create trigger trg_allocations_lock_guard before insert or update or delete on public.allocations
  for each row execute function public.snaptrap_block_locked_financial();

revoke execute on function public.snaptrap_block_locked_financial() from public, anon, authenticated;
