-- ==========================================================================
-- Migration 00003 (rev 3): room + allocation + confirmation RPCs
--
-- REVISION 3 CORRECTIONS:
--   C06: pgcrypto explicitly created; gen_random_bytes schema-qualified
--        via pg_extension lookup at creation time. Join regex matches the
--        generated alphabet (no 0/O/1/I).
--   C07: every PL/pgSQL function uses table aliases + qualified columns;
--        RETURNS TABLE output names no longer collide with columns
--        (join_room outputs prefixed out_*).
--   C08: join_room takes the same room advisory lock as financial ops and
--        RE-READS room status after locking; locked rooms refuse new joins;
--        session recovery preserved; generic errors kept.
--   C11: sharing is self-service — share_portion creates a portion with the
--        CALLER as sole sharer; others join via join_share themselves
--        (explicit acceptance). No one can modify another participant's
--        allocation. share_with and its p_weights misuse removed.
--   C12: release_share deletes an emptied portion atomically (quantity
--        returns); validates portion ∈ room; removed bogus math from
--        claim_item.
--   C15: confirm_allocations RPC — takes the room lock, records the CURRENT
--        financial_revision; stale requests fail because the revision has
--        moved. Direct client confirmation writes revoked (C03).
--   C04: payment records are created by lock_bill only (contract). No
--        client payment inserts. Deferred lifecycle documented.
--   C16: lock_bill contract updated (complete allocation, portion coverage,
--        revision-matched confirmations, exact reconciliation, atomic
--        transition, UNPAID payment records created at lock).
--
-- RPC-ONLY MODEL (C03): these functions are the ONLY mutation paths.
-- All run as owner (SECURITY DEFINER), verify auth.uid(), and take the
-- room advisory lock where financial state changes.
-- ==========================================================================

-- --------------------------------------------------------------------------------------
-- C06: create_room generates CSPRNG room codes with pgcrypto's gen_random_bytes.
-- pgcrypto's schema is resolved from the extension registry (normally "extensions"
-- on Supabase) and NEVER assumed to be pg_catalog. Alphabet: 32 unambiguous
-- characters (no 0/O/1/I); join validation regex matches it exactly.
--
-- SECURITY DEFINER justification: rooms/participants have no client INSERT
-- privilege (C03); the circular rooms.leader_id link must complete atomically;
-- identity from auth.uid() only.
-- --------------------------------------------------------------------------------------
create or replace function public.create_room(p_room_name text, p_nickname text)
returns table (out_room_id uuid, out_code varchar, out_name varchar, out_status public.room_status)
language plpgsql security definer set search_path = ''
as $fn$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms;
  v_leader public.participants;
  v_code text;
  v_attempt int := 0;
  v_pgcrypto_schema text;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  p_room_name := btrim(coalesce(p_room_name, ''));
  p_nickname := btrim(coalesce(p_nickname, ''));
  if char_length(p_room_name) not between 1 and 40 then
    raise exception 'Room name must be 1-40 characters';
  end if;
  if char_length(p_nickname) not between 1 and 20 then
    raise exception 'Nickname must be 1-20 characters';
  end if;

  -- §1: resolve pgcrypto's actual schema (never assumed pg_catalog).
  select n.nspname into v_pgcrypto_schema
  from pg_catalog.pg_extension e
  join pg_catalog.pg_namespace n on n.oid = e.extnamespace
  where e.extname = 'pgcrypto';
  if v_pgcrypto_schema is null then
    raise exception 'pgcrypto extension is required but not installed';
  end if;

  loop
    v_attempt := v_attempt + 1;
    -- §1: dollar-quoted dynamic SQL — no nested-quote escaping. Each of 6
    -- CSPRNG bytes maps to one character of the 32-char unambiguous
    -- alphabet; the function reference is schema-qualified via %I.
    execute format(
      $dyn$
        select array_to_string(
          array_agg(
            substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789',
                   1 + (get_byte(b, 0) % 32)::int, 1)
          ), '')
        from (
          select %I.gen_random_bytes(1) as b from generate_series(1, 6)
        ) bytes
      $dyn$,
      v_pgcrypto_schema
    ) into v_code;

    begin
      insert into public.rooms (code, name, status)
      values (v_code, p_room_name, 'WAITING')
      returning * into v_room;
      exit;
    exception when unique_violation then
      if v_attempt >= 5 then
        raise exception 'Could not generate a unique room code, please retry';
      end if;
    end;
  end loop;

  insert into public.participants (room_id, auth_user_id, nickname, role)
  values (v_room.id, v_uid, p_nickname, 'LEADER')
  returning * into v_leader;

  update public.rooms set leader_id = v_leader.id where id = v_room.id;

  return query select v_room.id, v_room.code, v_room.name, v_room.status;
end;
$fn$;

-- --------------------------------------------------------------------------
-- join_room (§4 rev 4): resolve code → room id, then acquire the EXACT
-- same room-ID advisory lock used by financial mutations (consistent lock
-- ordering, no code-keyed locks), re-read state after locking, preserve
-- existing-participant recovery, generic errors.
-- --------------------------------------------------------------------------
create or replace function public.join_room(p_room_code text, p_nickname text)
returns table (
  out_participant_id uuid, out_room_id uuid, out_room_code varchar,
  out_room_name varchar, out_room_status public.room_status, out_is_existing boolean
)
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_room_row public.rooms;
  v_participant_row public.participants;
  v_existing boolean := false;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  p_room_code := upper(btrim(coalesce(p_room_code, '')));
  p_nickname := btrim(coalesce(p_nickname, ''));
  -- §1: regex matches the generated alphabet exactly (no 0/O/1/I).
  if p_room_code !~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$' then
    raise exception 'Room codes are 6 letters or digits';
  end if;
  if char_length(p_nickname) not between 1 and 20 then
    raise exception 'Nickname must be 1-20 characters';
  end if;

  -- Resolve the code to a room id first (read-only, no lock held yet).
  select r.* into v_room_row from public.rooms r where r.code = p_room_code;
  if not found then
    raise exception 'Room not found. Check the 6-character code.';
  end if;

  -- §4: acquire the SAME room-ID advisory lock as claim/share/confirm.
  perform pg_advisory_xact_lock(hashtextextended(v_room_row.id::text, 0));

  -- Re-read state AFTER the lock (status may have changed meanwhile).
  select r.* into v_room_row from public.rooms r where r.id = v_room_row.id;

  -- Existing participant: recover seat (works even after locking).
  select p.* into v_participant_row
  from public.participants p
  where p.room_id = v_room_row.id and p.auth_user_id = v_uid;
  if found then
    v_existing := true;
  else
    if v_room_row.status not in ('WAITING', 'SELECTING') then
      -- Generic wording: don't reveal state details beyond joining rules.
      raise exception 'Room not found. Check the 6-character code.';
    end if;

    begin
      insert into public.participants (room_id, auth_user_id, nickname, role)
      values (v_room_row.id, v_uid, p_nickname, 'MEMBER')
      returning * into v_participant_row;
    exception when unique_violation then
      -- Concurrent duplicate join — fetch the winner, is_existing=true.
      select p.* into v_participant_row
      from public.participants p
      where p.room_id = v_room_row.id and p.auth_user_id = v_uid;
      v_existing := true;
    end;
  end if;

  return query select
    v_participant_row.id, v_room_row.id, v_room_row.code,
    v_room_row.name, v_room_row.status, v_existing;
end;
$$;

-- --------------------------------------------------------------------------
-- C11/C12: self-service sharing.
--   claim_item(room, item, qty)       — caller takes whole units
--   share_item(room, item, qty)       — caller creates a shared portion and
--                                       becomes its first (weight 1) member;
--                                       OTHERS then join it themselves.
--   join_share(room, portion, weight) — caller adds THEMSELVES to a portion
--                                       (explicit acceptance); weight > 0.
--   release_share(room, portion)      — caller removes themselves; a portion
--                                       with no allocations is deleted
--                                       atomically, restoring capacity.
-- Nobody can add or modify another participant's allocation (C11).
-- --------------------------------------------------------------------------
create or replace function public.claim_item(
  p_room_id uuid, p_receipt_item_id uuid, p_quantity integer
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_me public.participants;
  v_available integer;
  v_portion_row public.item_portions;
begin
  if v_uid is null then raise exception 'Authentication required'; end if;
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Quantity must be a positive whole number';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_room_id::text, 0));

  select p.* into v_me from public.participants p
  where p.room_id = p_room_id and p.auth_user_id = v_uid;
  if not found then raise exception 'You are not a participant of this room'; end if;
  -- §6: allocation RPCs are valid only while SELECTING.
  if (select r.status from public.rooms r where r.id = p_room_id) <> 'SELECTING' then
    raise exception 'Allocations are only open while the room is SELECTING';
  end if;

  -- Item must belong to THIS room's published receipt.
  if not exists (
    select 1
    from public.receipt_items i
    join public.receipts r on r.id = i.receipt_id
    where i.id = p_receipt_item_id and r.room_id = p_room_id and r.status = 'published'
  ) then
    raise exception 'Receipt item not found in this room';
  end if;

  select i.quantity - coalesce(sum(po.quantity), 0)
    into v_available
  from public.receipt_items i
  left join public.item_portions po on po.receipt_item_id = i.id
  where i.id = p_receipt_item_id
  group by i.quantity;

  if v_available is null or v_available < p_quantity then
    raise exception 'Not enough units left: % available', coalesce(v_available, 0);
  end if;

  -- §6: claim_item creates an EXCLUSIVE portion (is_shared = false).
  insert into public.item_portions (receipt_item_id, quantity, is_shared)
  values (p_receipt_item_id, p_quantity, false)
  returning * into v_portion_row;

  insert into public.allocations (portion_id, participant_id, share_weight)
  values (v_portion_row.id, v_me.id, 1);
end;
$$;

create or replace function public.share_item(
  p_room_id uuid, p_receipt_item_id uuid, p_quantity integer
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_me public.participants;
  v_available integer;
  v_portion_row public.item_portions;
begin
  if v_uid is null then raise exception 'Authentication required'; end if;
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Quantity must be a positive whole number';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_room_id::text, 0));

  select p.* into v_me from public.participants p
  where p.room_id = p_room_id and p.auth_user_id = v_uid;
  if not found then raise exception 'You are not a participant of this room'; end if;
  -- §6: allocation RPCs are valid only while SELECTING.
  if (select r.status from public.rooms r where r.id = p_room_id) <> 'SELECTING' then
    raise exception 'Allocations are only open while the room is SELECTING';
  end if;
  if not exists (
    select 1
    from public.receipt_items i
    join public.receipts r on r.id = i.receipt_id
    where i.id = p_receipt_item_id and r.room_id = p_room_id and r.status = 'published'
  ) then
    raise exception 'Receipt item not found in this room';
  end if;

  select i.quantity - coalesce(sum(po.quantity), 0)
    into v_available
  from public.receipt_items i
  left join public.item_portions po on po.receipt_item_id = i.id
  where i.id = p_receipt_item_id
  group by i.quantity;

  if v_available is null or v_available < p_quantity then
    raise exception 'Not enough units left: % available', coalesce(v_available, 0);
  end if;

  -- §6: share_item creates a SHARED portion (is_shared = true); caller is
  -- the first member (weight 1). Others join themselves via join_share.
  insert into public.item_portions (receipt_item_id, quantity, is_shared)
  values (p_receipt_item_id, p_quantity, true)
  returning * into v_portion_row;

  insert into public.allocations (portion_id, participant_id, share_weight)
  values (v_portion_row.id, v_me.id, 1);

  return v_portion_row.id;
end;
$$;

create or replace function public.join_share(
  p_room_id uuid, p_portion_id uuid, p_weight integer
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_me public.participants;
  v_portion_room uuid;
  v_is_shared boolean;
begin
  if v_uid is null then raise exception 'Authentication required'; end if;
  if p_weight is null or p_weight <= 0 then
    raise exception 'Weight must be a positive whole number';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_room_id::text, 0));

  select p.* into v_me from public.participants p
  where p.room_id = p_room_id and p.auth_user_id = v_uid;
  if not found then raise exception 'You are not a participant of this room'; end if;
  -- §6: allocation RPCs are valid only while SELECTING.
  if (select r.status from public.rooms r where r.id = p_room_id) <> 'SELECTING' then
    raise exception 'Allocations are only open while the room is SELECTING';
  end if;

  -- Portion must belong to the specified room; exclusive portions cannot
  -- be joined (§6).
  select r.room_id, po.is_shared into v_portion_room, v_is_shared
  from public.item_portions po
  join public.receipt_items i on i.id = po.receipt_item_id
  join public.receipts r on r.id = i.receipt_id
  where po.id = p_portion_id;
  if v_portion_room is null or v_portion_room <> p_room_id then
    raise exception 'Portion not found in this room';
  end if;
  if not v_is_shared then
    raise exception 'This portion is exclusive and cannot be joined';
  end if;

  -- The caller joins THEMSELVES (explicit acceptance). Duplicate membership
  -- in one portion is rejected by the unique index with a friendly message.
  begin
    insert into public.allocations (portion_id, participant_id, share_weight)
    values (p_portion_id, v_me.id, p_weight);
  exception when unique_violation then
    raise exception 'You have already joined this portion';
  end;
end;
$$;

create or replace function public.release_share(p_room_id uuid, p_portion_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_me public.participants;
  v_portion_room uuid;
  v_remaining integer;
begin
  if v_uid is null then raise exception 'Authentication required'; end if;

  perform pg_advisory_xact_lock(hashtextextended(p_room_id::text, 0));

  select p.* into v_me from public.participants p
  where p.room_id = p_room_id and p.auth_user_id = v_uid;
  if not found then raise exception 'You are not a participant of this room'; end if;
  -- §6: allocation RPCs are valid only while SELECTING.
  if (select r.status from public.rooms r where r.id = p_room_id) <> 'SELECTING' then
    raise exception 'Allocations are only open while the room is SELECTING';
  end if;

  select r.room_id into v_portion_room
  from public.item_portions po
  join public.receipt_items i on i.id = po.receipt_item_id
  join public.receipts r on r.id = i.receipt_id
  where po.id = p_portion_id;
  if v_portion_room is null or v_portion_room <> p_room_id then
    raise exception 'Portion not found in this room';
  end if;

  delete from public.allocations a
  where a.portion_id = p_portion_id and a.participant_id = v_me.id;

  -- C12: an emptied portion is removed atomically → capacity restored.
  select count(*) into v_remaining
  from public.allocations a where a.portion_id = p_portion_id;
  if v_remaining = 0 then
    delete from public.item_portions po where po.id = p_portion_id;
  end if;
end;
$$;

-- --------------------------------------------------------------------------
-- §3 rev 4: confirm_allocations(p_room_id, p_expected_revision) — the ONLY
-- way to set confirmed=true. Acquires the room-ID advisory lock first,
-- validates membership and SELECTING state, then rejects the request when
-- the expected revision no longer matches — only the revision the
-- participant actually reviewed gets confirmed.
-- --------------------------------------------------------------------------
create or replace function public.confirm_allocations(
  p_room_id uuid,
  p_expected_revision integer
)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_me public.participants;
  v_room_status public.room_status;
  v_current_revision integer;
begin
  if v_uid is null then raise exception 'Authentication required'; end if;
  if p_expected_revision is null or p_expected_revision < 1 then
    raise exception 'Expected revision must be provided';
  end if;

  -- Lock FIRST (same key as every other room mutation).
  perform pg_advisory_xact_lock(hashtextextended(p_room_id::text, 0));

  -- §3 fix: qualified columns, correct alias (r), no p.* multi-target INTO.
  select r.status, r.financial_revision
    into v_room_status, v_current_revision
  from public.rooms r
  where r.id = p_room_id;
  if not found then raise exception 'Room not found'; end if;

  if v_room_status <> 'SELECTING' then
    raise exception 'Confirmations are only open while the room is SELECTING';
  end if;

  select p.* into v_me from public.participants p
  where p.room_id = p_room_id and p.auth_user_id = v_uid;
  if not found then raise exception 'You are not a participant of this room'; end if;

  -- Stale-confirmation rejection: the reviewed revision must be current.
  if p_expected_revision <> v_current_revision then
    raise exception 'The bill has changed since you reviewed it — please re-check your selections (expected %, current %)',
      p_expected_revision, v_current_revision;
  end if;

  update public.participants p
  set confirmed = true, confirmed_revision = v_current_revision
  where p.id = v_me.id;

  return v_current_revision;
end;
$$;

-- C03/C15: no direct client confirmation writes remain (INSERT/UPDATE/DELETE
-- already revoked on all tables in 00002).

-- --------------------------------------------------------------------------
-- Execution privileges: authenticated only; PUBLIC/anon revoked (C18).
-- --------------------------------------------------------------------------
revoke execute on function public.create_room(text, text) from public, anon;
revoke execute on function public.join_room(text, text) from public, anon;
revoke execute on function public.claim_item(uuid, uuid, integer) from public, anon;
revoke execute on function public.share_item(uuid, uuid, integer) from public, anon;
revoke execute on function public.join_share(uuid, uuid, integer) from public, anon;
revoke execute on function public.release_share(uuid, uuid) from public, anon;
revoke execute on function public.confirm_allocations(uuid, integer) from public, anon;
grant execute on function public.create_room(text, text) to authenticated;
grant execute on function public.join_room(text, text) to authenticated;
grant execute on function public.claim_item(uuid, uuid, integer) to authenticated;
grant execute on function public.share_item(uuid, uuid, integer) to authenticated;
grant execute on function public.join_share(uuid, uuid, integer) to authenticated;
grant execute on function public.release_share(uuid, uuid) to authenticated;
grant execute on function public.confirm_allocations(uuid, integer) to authenticated;

-- ==========================================================================
-- DEFERRED AUTHORITATIVE FUNCTIONS (contracts only — C16/C04 finalized).
-- None exist yet: absence is fail-safe. All will use the SAME room advisory
-- lock (hashtextextended(room_id, 0)) acquired FIRST, per C03/C08.
--
-- publish_receipt(p_room_id, p_receipt jsonb)  — LEADER only
--   Lock room. Validate leader + room not locked + status WAITING.
--   Validate all monetary fields non-null (unknown=null resolved first),
--   reconciliation: SUM(line_total_sen) + tax + service_charge − discount
--   + rounding = total at 0-sen tolerance. Insert receipt + items in one
--   transaction; set room → SELECTING. (Revision bump triggers fire.)
--
-- lock_bill(p_room_id)  — LEADER only (C16):
--   1. Lock room (advisory + rooms row FOR UPDATE). Re-read status.
--   2. Require: status SELECTING; receipt published; all monetary fields
--      non-null; reconciliation exact (0-sen tolerance).
--   3. Require COMPLETE allocation: for every item, SUM(portions) =
--      item quantity; every portion has ≥ 1 allocation.
--   4. Require: every non-leader participant confirmed with
--      confirmed_revision = rooms.financial_revision (stale confirmations
--      rejected); leader's own confirmation not required (leader reviews).
--   5. Compute shares with exact rational arithmetic (weights), distribute
--      remainder sen via deterministic largest-remainder with
--      participant-id tie-break; verify Σshares = total exactly.
--   6. Persist final_share_sen / final_payable_sen (leader payable = 0;
--      zero-payable participants get no payment record).
--   7. Create UNPAID payments rows for non-leader participants with
--      positive payable (C04 lifecycle start).
--   8. Set room → LOCKED, locked_at. All in ONE transaction.
--
-- submit_payment(p_room_id)  — MEMBER only:
--   Lock room. Require status SETTLING; caller has UNPAID or REJECTED
--   record; amount = own final_payable_sen (server-side, never client);
--   proof path payment-proofs/<room>/<participant>/<uuid>; transition →
--   PENDING_VERIFICATION (submitted_at). REJECTED payments resubmittable
--   (rejection_reason cleared). Leader/zero-payable: no record exists.
--
-- verify_payment(p_room_id, p_participant_id)  — LEADER only:
--   Lock room. Payment must be PENDING_VERIFICATION; payer ≠ leader
--   (payments_not_self + zero-payable exclusion); sets VERIFIED +
--   verified_by/verified_at. NEVER callable by AI or service role —
--   no grant will be issued to any non-leader path.
--
-- reject_payment(p_room_id, p_participant_id, p_reason)  — LEADER only:
--   Same preconditions; sets REJECTED + reason; member may resubmit.
--
-- complete_room(p_room_id)  — LEADER only:
--   All non-leader participants VERIFIED (or payable 0) → COMPLETED +
--   completed_at. Records become read-only (locked-room guards).
-- ==========================================================================
