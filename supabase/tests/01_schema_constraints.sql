-- ==========================================================================
-- TEST FILE: 01_schema_constraints.sql (rev 3 — C17)
-- HOW TO RUN (when a database is available — Phase 3B):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/01_schema_constraints.sql
-- Runs in a single transaction that ROLLS BACK, leaving the database clean.
-- STATUS: PREPARED, NOT EXECUTED. Requires migrations 00001–00003 applied
-- and two auth users seeded (helper does this via auth.users INSERT; works
-- on a local stack where direct auth seeding is permitted).
-- ==========================================================================

begin;

-- Results are collected in a temp table and printed as the final result
-- set (the hosted SQL runner hides RAISE NOTICE output).
create temp table test_results (result text, detail text);


-- --------------------------------------------------------------------------
-- Fixture: two auth users + two rooms with leaders.
-- --------------------------------------------------------------------------
insert into auth.users (id, email, encrypted_password, aud, role, email_confirmed_at, instance_id, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token)
values
  ('00000000-0000-4000-8000-000000000001', 'user1@test.local', 'x', 'authenticated', 'authenticated', now(), '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now(), '', ''),
  ('00000000-0000-4000-8000-000000000002', 'user2@test.local', 'x', 'authenticated', 'authenticated', now(), '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now(), '', '')
on conflict (id) do nothing;

insert into public.rooms (code, name) values ('TSTAAB', 'Room A') returning id;
-- (room ids captured via psql variables would be used here; this file uses
-- DO blocks with lookups by code for self-containment.)

-- ==========================================================================
-- T01: room_status enum rejects invalid values
-- ==========================================================================
do $$
begin
  begin
    insert into public.rooms (code, name, status) values ('TSTT1', 'x', 'BROKEN');
    raise exception 'FAIL T01: invalid room status accepted';
  exception when invalid_text_representation or invalid_parameter_value then
    raise notice 'PASS T01';
  insert into test_results values ('PASS', 'PASS T01');
  end;
end $$;

-- ==========================================================================
-- T02: room name length constraint (>40 rejected). varchar(40) raises
-- string_data_right_truncation (22001) before the CHECK fires; both are
-- valid rejections.
-- ==========================================================================
do $$
begin
  begin
    insert into public.rooms (code, name) values ('TSTT2', repeat('x', 41));
    raise exception 'FAIL T02: over-long room name accepted';
  exception when check_violation or string_data_right_truncation then
    raise notice 'PASS T02';
  insert into test_results values ('PASS', 'PASS T02');
  end;
end $$;

-- ==========================================================================
-- T03 (was placeholder): one leader per room — REAL assertion.
-- ==========================================================================
do $$
declare
  v_room_a uuid;
begin
  select id into v_room_a from public.rooms where code = 'TSTAAB';
  insert into public.participants (room_id, auth_user_id, nickname, role)
    values (v_room_a, '00000000-0000-4000-8000-000000000001', 'LeaderA', 'LEADER');
  begin
    insert into public.participants (room_id, auth_user_id, nickname, role)
      values (v_room_a, '00000000-0000-4000-8000-000000000002', 'LeaderB', 'LEADER');
    raise exception 'FAIL T03: second leader accepted';
  exception when unique_violation then
    raise notice 'PASS T03';
  insert into test_results values ('PASS', 'PASS T03');
  end;
end $$;

-- ==========================================================================
-- T04: receipt_items quantity must be positive
-- ==========================================================================
do $$
declare
  v_room uuid; v_receipt uuid;
begin
  insert into public.rooms (code, name) values ('TSTT4', 'qty test') returning id into v_room;
  insert into public.receipts (room_id) values (v_room) returning id into v_receipt;
  begin
    insert into public.receipt_items (receipt_id, name, quantity) values (v_receipt, 'x', 0);
    raise exception 'FAIL T04: zero quantity accepted';
  exception when check_violation then
    raise notice 'PASS T04';
  insert into test_results values ('PASS', 'PASS T04');
  end;
end $$;

-- ==========================================================================
-- T05 (C02 regression): portion conservation — proposed total INCLUDES the
-- new row; over-portioning rejected.
-- ==========================================================================
do $$
declare
  v_room uuid; v_receipt uuid; v_item uuid;
begin
  insert into public.rooms (code, name) values ('TSTT5', 'portion test') returning id into v_room;
  insert into public.receipts (room_id) values (v_room) returning id into v_receipt;
  insert into public.receipt_items (receipt_id, name, quantity, unit_price_sen, line_total_sen)
    values (v_receipt, 'Iced Coffee', 3, 1000, 3000) returning id into v_item;
  insert into public.item_portions (receipt_item_id, quantity) values (v_item, 2);
  begin
    insert into public.item_portions (receipt_item_id, quantity) values (v_item, 2); -- 2+2 > 3
    raise exception 'FAIL T05: over-portioning accepted';
  exception when others then
    if sqlerrm like 'Portion quantities exceed%' then
      raise notice 'PASS T05';
  insert into test_results values ('PASS', 'PASS T05');
    else
      raise exception 'FAIL T05 unexpected error: %', sqlerrm;
    end if;
  end;
end $$;

-- ==========================================================================
-- T05b (C02 regression): UPDATE excludes its own previous quantity.
-- ==========================================================================
do $$
declare
  v_room uuid; v_receipt uuid; v_item uuid; v_portion uuid;
begin
  insert into public.rooms (code, name) values ('TST55B', 'portion upd') returning id into v_room;
  insert into public.receipts (room_id) values (v_room) returning id into v_receipt;
  insert into public.receipt_items (receipt_id, name, quantity) values (v_receipt, 'x', 3)
    returning id into v_item;
  insert into public.item_portions (receipt_item_id, quantity) values (v_item, 2)
    returning id into v_portion;
  update public.item_portions set quantity = 3 where id = v_portion; -- self-excluded: 3 ≤ 3 OK
  raise notice 'PASS T05b';
  insert into test_results values ('PASS', 'PASS T05b');
end $$;

-- ==========================================================================
-- T05c (C02): item quantity cannot drop below reserved portions.
-- ==========================================================================
do $$
declare
  v_room uuid; v_receipt uuid; v_item uuid;
begin
  insert into public.rooms (code, name) values ('TST66C', 'item qty') returning id into v_room;
  insert into public.receipts (room_id) values (v_room) returning id into v_receipt;
  insert into public.receipt_items (receipt_id, name, quantity) values (v_receipt, 'x', 3)
    returning id into v_item;
  insert into public.item_portions (receipt_item_id, quantity) values (v_item, 2);
  begin
    update public.receipt_items set quantity = 1 where id = v_item; -- 1 < reserved 2
    raise exception 'FAIL T05c: item quantity reduced below reserved portions';
  exception when others then
    if sqlerrm like 'Cannot reduce item quantity%' then
      raise notice 'PASS T05c';
  insert into test_results values ('PASS', 'PASS T05c');
    else
      raise exception 'FAIL T05c unexpected error: %', sqlerrm;
    end if;
  end;
end $$;

-- ==========================================================================
-- T06 (was placeholder; C09/C05 regression): cross-room allocation denied.
-- Uses the same-room trigger — REAL assertion (auth user needed for
-- participants FK; seeded above).
-- ==========================================================================
do $$
declare
  v_room_a uuid; v_room_b uuid; v_receipt uuid; v_item uuid; v_portion uuid;
  v_part_b uuid;
begin
  select id into v_room_a from public.rooms where code = 'TSTAAB';
  insert into public.rooms (code, name) values ('TST66B', 'Room B') returning id into v_room_b;
  insert into public.receipts (room_id) values (v_room_a) returning id into v_receipt;
  insert into public.receipt_items (receipt_id, name, quantity) values (v_receipt, 'x', 1)
    returning id into v_item;
  insert into public.item_portions (receipt_item_id, quantity) values (v_item, 1)
    returning id into v_portion;
  insert into public.participants (room_id, auth_user_id, nickname)
    values (v_room_b, '00000000-0000-4000-8000-000000000002', 'Bob')
    returning id into v_part_b;
  begin
    insert into public.allocations (portion_id, participant_id, share_weight)
      values (v_portion, v_part_b, 1);
    raise exception 'FAIL T06: cross-room allocation accepted';
  exception when others then
    if sqlerrm like 'Cross-room allocation denied%' then
      raise notice 'PASS T06';
  insert into test_results values ('PASS', 'PASS T06');
    else
      raise exception 'FAIL T06 unexpected error: %', sqlerrm;
    end if;
  end;
end $$;

-- ==========================================================================
-- T07 (was placeholder): payments_not_self + C09 verifier must be leader.
-- ==========================================================================
do $$
declare
  v_room uuid; v_leader uuid; v_member uuid;
begin
  insert into public.rooms (code, name) values ('TSTT7', 'pay test') returning id into v_room;
  insert into public.participants (room_id, auth_user_id, nickname, role)
    values (v_room, '00000000-0000-4000-8000-000000000001', 'L', 'LEADER')
    returning id into v_leader;
  insert into public.participants (room_id, auth_user_id, nickname, role)
    values (v_room, '00000000-0000-4000-8000-000000000002', 'M', 'MEMBER')
    returning id into v_member;
  begin
    insert into public.payments (room_id, participant_id, amount_sen, verified_by)
      values (v_room, v_member, 1000, v_member);  -- self-verification by a MEMBER
    raise exception 'FAIL T07: self-verification accepted';
  exception
    when check_violation then
      raise notice 'PASS T07 (payments_not_self)';
  insert into test_results values ('PASS', 'PASS T07 (payments_not_self)');
    when others then
      -- The same-room trigger rejects a MEMBER verifier first ('requires the
      -- room leader') — also a correct rejection of self-verification.
      if sqlerrm like 'Payment verification requires the room leader%' then
        raise notice 'PASS T07 (member verifier rejected by leader check)';
  insert into test_results values ('PASS', 'PASS T07 (member verifier rejected by leader check)');
      else
        raise exception 'FAIL T07 unexpected: %', sqlerrm;
      end if;
  end;

  -- C09: verifier from another room denied even when not self.
  declare
    v_room2 uuid; v_other_leader uuid;
  begin
    insert into public.rooms (code, name) values ('TST77B', 'pay test 2') returning id into v_room2;
    insert into public.participants (room_id, auth_user_id, nickname, role)
      values (v_room2, '00000000-0000-4000-8000-000000000002', 'L2', 'LEADER')
      returning id into v_other_leader;
    begin
      insert into public.payments (room_id, participant_id, amount_sen, verified_by)
        values (v_room, (select id from public.participants where room_id = v_room and role = 'MEMBER'),
                1000, v_other_leader);
      raise exception 'FAIL T07b: cross-room verifier accepted';
    exception when others then
      if sqlerrm like 'Cross-room payment denied%' then
        raise notice 'PASS T07b';
  insert into test_results values ('PASS', 'PASS T07b');
      else
        raise exception 'FAIL T07b unexpected: %', sqlerrm;
      end if;
    end;
  end;
end $$;

-- ==========================================================================
-- T08: negative money rejected
-- ==========================================================================
do $$
declare
  v_room uuid; v_receipt uuid;
begin
  insert into public.rooms (code, name) values ('TSTT8', 'neg test') returning id into v_room;
  insert into public.receipts (room_id) values (v_room) returning id into v_receipt;
  begin
    update public.receipts set subtotal_sen = -1 where id = v_receipt;
    raise exception 'FAIL T08: negative subtotal accepted';
  exception when check_violation then
    raise notice 'PASS T08';
  insert into test_results values ('PASS', 'PASS T08');
  end;
end $$;

-- ==========================================================================
-- T09: unknown (NULL) monetary fields allowed; zero explicit
-- ==========================================================================
do $$
declare
  v_room uuid; v_receipt uuid;
begin
  insert into public.rooms (code, name) values ('TSTT9', 'null test') returning id into v_room;
  insert into public.receipts (room_id) values (v_room) returning id into v_receipt;
  update public.receipts set tax_sen = null where id = v_receipt;   -- unknown
  update public.receipts set tax_sen = 0    where id = v_receipt;   -- confirmed zero
  raise notice 'PASS T09';
  insert into test_results values ('PASS', 'PASS T09');
end $$;

-- ==========================================================================
-- T10 (C10): leader integrity — rooms.leader_id must be same-room LEADER.
-- ==========================================================================
do $$
declare
  v_room uuid; v_member uuid;
begin
  insert into public.rooms (code, name) values ('TST10', 'leader int') returning id into v_room;
  insert into public.participants (room_id, auth_user_id, nickname, role)
    values (v_room, '00000000-0000-4000-8000-000000000001', 'M', 'MEMBER')
    returning id into v_member;
  begin
    update public.rooms set leader_id = v_member where id = v_room;
    raise exception 'FAIL T10: MEMBER accepted as leader_id';
  exception when others then
    if sqlerrm like 'Leader integrity violation%' then
      raise notice 'PASS T10';
  insert into test_results values ('PASS', 'PASS T10');
    else
      raise exception 'FAIL T10 unexpected: %', sqlerrm;
    end if;
  end;
end $$;

-- ==========================================================================
-- T11 (C01): confirmation invalidation on allocation change + revision bump.
-- ==========================================================================
do $$
declare
  v_room uuid; v_receipt uuid; v_item uuid; v_portion uuid;
  v_leader uuid; v_member uuid; v_rev_before integer;
begin
  insert into public.rooms (code, name) values ('TST11', 'confirm test') returning id into v_room;
  insert into public.receipts (room_id, status) values (v_room, 'published') returning id into v_receipt;
  insert into public.receipt_items (receipt_id, name, quantity) values (v_receipt, 'x', 2)
    returning id into v_item;
  insert into public.item_portions (receipt_item_id, quantity) values (v_item, 1)
    returning id into v_portion;
  insert into public.participants (room_id, auth_user_id, nickname, role, confirmed, confirmed_revision)
    values (v_room, '00000000-0000-4000-8000-000000000001', 'L', 'LEADER', true, 1)
    returning id into v_leader;
  insert into public.participants (room_id, auth_user_id, nickname, role, confirmed, confirmed_revision)
    values (v_room, '00000000-0000-4000-8000-000000000002', 'M', 'MEMBER', true, 1)
    returning id into v_member;

  select financial_revision into v_rev_before from public.rooms where id = v_room;

  -- Financial change (allocation insert) must invalidate confirmations.
  insert into public.allocations (portion_id, participant_id, share_weight)
    values (v_portion, v_member, 1);

  if exists (select 1 from public.participants where room_id = v_room and confirmed = true) then
    raise exception 'FAIL T11: confirmations not invalidated';
  end if;
  if (select financial_revision from public.rooms where id = v_room) = v_rev_before then
    raise exception 'FAIL T11: financial revision not bumped';
  end if;
  raise notice 'PASS T11';
  insert into test_results values ('PASS', 'PASS T11');
end $$;

-- ==========================================================================
-- T12 (C04): one canonical payment per (room, participant).
-- ==========================================================================
do $$
declare
  v_room uuid; v_member uuid;
begin
  insert into public.rooms (code, name) values ('TST12', 'pay uniq') returning id into v_room;
  insert into public.participants (room_id, auth_user_id, nickname, role)
    values (v_room, '00000000-0000-4000-8000-000000000002', 'M', 'MEMBER')
    returning id into v_member;
  insert into public.payments (room_id, participant_id, amount_sen, status)
    values (v_room, v_member, 1000, 'UNPAID');
  begin
    insert into public.payments (room_id, participant_id, amount_sen, status)
      values (v_room, v_member, 1000, 'UNPAID');
    raise exception 'FAIL T12: duplicate payment record accepted';
  exception when unique_violation then
    raise notice 'PASS T12';
  insert into test_results values ('PASS', 'PASS T12');
  end;
end $$;

-- Cleanup: single-transaction rollback leaves nothing behind.
-- Final result set (visible through the hosted SQL runner):
select result, detail from test_results order by detail;

rollback;