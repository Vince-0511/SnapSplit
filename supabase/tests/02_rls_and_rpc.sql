-- ==========================================================================
-- TEST FILE: 02_rls_and_rpc.sql (rev 4 — §8 corrections)
-- HOW TO RUN (isolated disposable project — see docs/TESTING.md):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/02_rls_and_rpc.sql
-- STATUS: PREPARED, NOT EXECUTED. Single transaction, rolled back at the
-- end. Fixtures use known literal UUIDs (RLS-safe; no queries for ids that
-- RLS hides from the acting role). Privileged role is reset explicitly
-- after fixture setup and before every authorization block.
-- ==========================================================================

begin;

-- Results are collected in a temp table and printed as the final result
-- set (the hosted SQL runner hides RAISE NOTICE output).
create temp table test_results (result text, detail text);
grant insert on test_results to anon, authenticated;


-- ==========================================================================
-- FIXTURE SETUP (runs as postgres / migration owner — NOT a test itself)
-- ==========================================================================
insert into auth.users (id, email, encrypted_password, aud, role, email_confirmed_at, instance_id, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token)
values
  ('11111111-1111-4111-8111-111111111111', 'r4a@test.local', 'x', 'authenticated', 'authenticated', now(), '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now(), '', ''),
  ('22222222-2222-4222-8222-222222222222', 'r4b@test.local', 'x', 'authenticated', 'authenticated', now(), '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now(), '', ''),
  ('33333333-3333-4333-8333-333333333333', 'r4c@test.local', 'x', 'authenticated', 'authenticated', now(), '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now(), '', ''),
  ('44444444-4444-4444-8444-444444444444', 'r4d@test.local', 'x', 'authenticated', 'authenticated', now(), '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now(), '', '')
on conflict (id) do nothing;

-- Known fixture ids (never queried through RLS-hidden views):
--   leader user/participant: 1111…, member user/participant: 2222…,
--   outsider user: 3333…

do $$
declare
  v_leader uuid;
begin
  -- Room A with published receipt: item "Coffee" qty 4 (sufficient capacity
  -- for share tests), plus item "Cake" qty 1 (exclusive-claim tests).
  insert into public.rooms (code, name, status) values ('REV4AB', 'Rev4 Room A', 'SELECTING');
  insert into public.participants (room_id, auth_user_id, nickname, role)
    values ((select id from public.rooms where code = 'REV4AB'),
            '11111111-1111-4111-8111-111111111111', 'LeaderA', 'LEADER')
    returning id into v_leader;
  update public.rooms set leader_id = v_leader where code = 'REV4AB';
  insert into public.participants (room_id, auth_user_id, nickname, role)
    values ((select id from public.rooms where code = 'REV4AB'),
            '22222222-2222-4222-8222-222222222222', 'MemberA', 'MEMBER');

  insert into public.receipts (room_id, status, subtotal_sen, tax_sen,
    service_charge_sen, discount_sen, rounding_adjustment_sen, total_sen)
    values ((select id from public.rooms where code = 'REV4AB'), 'published',
            5000, 0, 0, 0, 0, 5000);
  insert into public.receipt_items (receipt_id, name, quantity, unit_price_sen, line_total_sen)
    values ((select r.id from public.receipts r
             join public.rooms rm on rm.id = r.room_id where rm.code = 'REV4AB'),
            'Coffee', 4, 1000, 4000);
  insert into public.receipt_items (receipt_id, name, quantity, unit_price_sen, line_total_sen)
    values ((select r.id from public.receipts r
             join public.rooms rm on rm.id = r.room_id where rm.code = 'REV4AB'),
            'Cake', 1, 1000, 1000);

  -- Seed one allocation (shared Coffee portion for the member) so the
  -- locked-room delete test (S08b) actually targets an existing row.
  insert into public.item_portions (receipt_item_id, quantity, is_shared)
    values ((select i.id from public.receipt_items i
             join public.receipts r on r.id = i.receipt_id
             join public.rooms rm on rm.id = r.room_id
             where rm.code = 'REV4AB' and i.name = 'Coffee'), 1, true);
  insert into public.allocations (portion_id, participant_id, share_weight)
    values ((select po.id from public.item_portions po
             join public.receipt_items i on i.id = po.receipt_item_id
             join public.receipts r on r.id = i.receipt_id
             join public.rooms rm on rm.id = r.room_id
             where rm.code = 'REV4AB' and i.name = 'Coffee' limit 1),
            (select p.id from public.participants p
             join public.rooms rm on rm.id = p.room_id
             where rm.code = 'REV4AB'
               and p.auth_user_id = '22222222-2222-4222-8222-222222222222'), 1);
end $$;

-- --------------------------------------------------------------------------
-- Helper: act as a specific user. ALWAYS followed by an explicit reset in
-- each test block (§8: role switching hygiene).
-- --------------------------------------------------------------------------
create or replace function pg_temp.act_as(p_uid uuid, p_role text default null)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  if p_role is null and p_uid is null then
    -- Reset to the privileged fixture role.
    perform set_config('role', 'postgres', true);
  elsif p_role = 'anon' then
    perform set_config('role', 'anon', true);
  else
    -- Authenticated session with an explicit user id.
    perform set_config('role', coalesce(p_role, 'authenticated'), true);
    perform set_config('request.jwt.claims',
      json_build_object('sub', p_uid, 'role', coalesce(p_role, 'authenticated'))::text, true);
  end if;
end $$;

-- ==========================================================================
-- S01 (corrected): anon role — SELECT revoked in 00002 → permission denied.
-- ==========================================================================
do $$
begin
  perform pg_temp.act_as(null, 'anon');
  begin
    perform count(*) from public.rooms;
    raise exception 'FAIL S01: anon SELECT allowed';
  exception when insufficient_privilege then
    raise notice 'PASS S01 (anon SELECT revoked)';
  insert into test_results values ('PASS', 'PASS S01 (anon SELECT revoked)');
  end;
  perform pg_temp.act_as(null); -- reset
end $$;

-- ==========================================================================
-- S02: authenticated non-member sees zero rooms (RLS, known outsider id).
-- ==========================================================================
do $$
declare
  v_count integer;
begin
  perform pg_temp.act_as('33333333-3333-4333-8333-333333333333');
  select count(*) into v_count from public.rooms;
  if v_count <> 0 then raise exception 'FAIL S02: non-member sees % rooms', v_count; end if;
  perform pg_temp.act_as(null);
  raise notice 'PASS S02';
  insert into test_results values ('PASS', 'PASS S02');
end $$;

-- ==========================================================================
-- S03: member reads own room, roster, receipt, allocations.
-- ==========================================================================
do $$
declare
  v_rooms integer; v_parts integer; v_allocs integer;
begin
  perform pg_temp.act_as('22222222-2222-4222-8222-222222222222');
  select count(*) into v_rooms from public.rooms where code = 'REV4AB';
  select count(*) into v_parts from public.participants;
  select count(*) into v_allocs from public.allocations;
  if v_rooms <> 1 or v_parts <> 2 or v_allocs <> 1 then
    raise exception 'FAIL S03: member visibility wrong (%/%/%)', v_rooms, v_parts, v_allocs;
  end if;
  perform pg_temp.act_as(null);
  raise notice 'PASS S03';
  insert into test_results values ('PASS', 'PASS S03');
end $$;

-- ==========================================================================
-- S04: cross-room read denied (second room seeded as postgres, read as
-- member of room A only).
-- ==========================================================================
do $$
declare
  v_room_b uuid; v_count integer;
begin
  perform pg_temp.act_as(null); -- privileged for fixture
  insert into public.rooms (code, name) values ('REV4ZZ', 'Room B') returning id into v_room_b;

  perform pg_temp.act_as('22222222-2222-4222-8222-222222222222');
  select count(*) into v_count from public.rooms where id = v_room_b;
  if v_count <> 0 then raise exception 'FAIL S04: cross-room read allowed'; end if;
  perform pg_temp.act_as(null);
  raise notice 'PASS S04';
  insert into test_results values ('PASS', 'PASS S04');
end $$;

-- ==========================================================================
-- S05 (C03): client mutation privileges revoked — direct writes fail.
-- ==========================================================================
do $$
declare
  v_uid uuid := '22222222-2222-4222-8222-222222222222';
begin
  perform pg_temp.act_as(v_uid);

  begin
    update public.participants set role = 'LEADER' where auth_user_id = v_uid;
    raise exception 'FAIL S05a: role escalation allowed';
  exception when insufficient_privilege then
    raise notice 'PASS S05a';
  insert into test_results values ('PASS', 'PASS S05a');
  end;

  begin
    update public.participants set final_payable_sen = 0;
    raise exception 'FAIL S05b: final amount write allowed';
  exception when insufficient_privilege then
    raise notice 'PASS S05b';
  insert into test_results values ('PASS', 'PASS S05b');
  end;

  begin
    update public.rooms set status = 'COMPLETED';
    raise exception 'FAIL S05c: room status write allowed';
  exception when insufficient_privilege then
    raise notice 'PASS S05c';
  insert into test_results values ('PASS', 'PASS S05c');
  end;

  begin
    update public.receipts set total_sen = 1;
    raise exception 'FAIL S05d: receipt write allowed';
  exception when insufficient_privilege then
    raise notice 'PASS S05d';
  insert into test_results values ('PASS', 'PASS S05d');
  end;

  begin
    insert into public.allocations (portion_id, participant_id, share_weight)
      select id, '22222222-2222-4222-8222-222222222222', 1 from public.item_portions limit 1;
    raise exception 'FAIL S05e: allocation write allowed';
  exception when insufficient_privilege then
    raise notice 'PASS S05e';
  insert into test_results values ('PASS', 'PASS S05e');
  end;

  begin
    insert into public.payments (room_id, participant_id, amount_sen, status)
      values ((select id from public.rooms where code = 'REV4AB'),
              '22222222-2222-4222-8222-222222222222', 9999, 'VERIFIED');
    raise exception 'FAIL S05f: payment insert allowed';
  exception when insufficient_privilege then
    raise notice 'PASS S05f';
  insert into test_results values ('PASS', 'PASS S05f');
  end;

  begin
    update public.participants set confirmed = true;
    raise exception 'FAIL S05g: confirmation write allowed';
  exception when insufficient_privilege then
    raise notice 'PASS S05g';
  insert into test_results values ('PASS', 'PASS S05g');
  end;

  perform pg_temp.act_as(null);
end $$;

-- ==========================================================================
-- S06: join_room RPC — happy path, duplicate (is_existing), bad codes.
-- ==========================================================================
do $$
declare
  v_out record;
begin
  perform pg_temp.act_as('33333333-3333-4333-8333-333333333333');

  begin
    select * into v_out from public.join_room('OOO111', 'Sam');
    raise exception 'FAIL S06a: disallowed alphabet accepted';
  exception when others then
    if sqlerrm like 'Room codes are%' then raise notice 'PASS S06a';
  insert into test_results values ('PASS', 'PASS S06a');
    else raise exception 'FAIL S06a unexpected: %', sqlerrm; end if;
  end;

  begin
    select * into v_out from public.join_room('QQQQ99', 'Sam');
    raise exception 'FAIL S06b: unknown code accepted';
  exception when others then
    if sqlerrm like 'Room not found%' then raise notice 'PASS S06b';
  insert into test_results values ('PASS', 'PASS S06b');
    else raise exception 'FAIL S06b unexpected: %', sqlerrm; end if;
  end;

  select * into v_out from public.join_room('REV4AB', 'Newbie');
  if v_out.out_is_existing then raise exception 'FAIL S06c: new join flagged existing'; end if;

  select * into v_out from public.join_room('REV4AB', 'Newbie');
  if not v_out.out_is_existing then raise exception 'FAIL S06d: duplicate not recovered'; end if;
  perform pg_temp.act_as(null);
  raise notice 'PASS S06';
  insert into test_results values ('PASS', 'PASS S06');
end $$;

-- ==========================================================================
-- S07: locked room refuses new joins; existing member still recovers.
-- ==========================================================================
do $$
declare
  v_out record;
begin
  perform pg_temp.act_as(null); -- privileged fixture change
  update public.rooms set status = 'LOCKED' where code = 'REV4AB';

  -- 4444… is a genuine non-member (3333… joined in S06, so their join is
  -- seat recovery, not a new join).
  perform pg_temp.act_as('44444444-4444-4444-8444-444444444444');
  begin
    select * into v_out from public.join_room('REV4AB', 'Late');
    raise exception 'FAIL S07: locked room accepted a new participant';
  exception when others then
    if sqlerrm like 'Room not found%' then raise notice 'PASS S07a (generic error)';
  insert into test_results values ('PASS', 'PASS S07a (generic error)');
    else raise exception 'FAIL S07a unexpected: %', sqlerrm; end if;
  end;

  perform pg_temp.act_as('22222222-2222-4222-8222-222222222222');
  select * into v_out from public.join_room('REV4AB', 'MemberA');
  if not v_out.out_is_existing then
    raise exception 'FAIL S07b: locked-room seat recovery failed';
  end if;
  perform pg_temp.act_as(null);
  raise notice 'PASS S07b';
  insert into test_results values ('PASS', 'PASS S07b');
end $$;

-- ==========================================================================
-- S08 (C05): locked-room financial immutability triggers.
-- ==========================================================================
do $$
begin
  perform pg_temp.act_as(null); -- postgres role; triggers fire regardless of role

  begin
    update public.receipts set total_sen = 999
      where room_id = (select id from public.rooms where code = 'REV4AB');
    raise exception 'FAIL S08a: locked receipt mutated';
  exception when others then
    if sqlerrm like 'Room is locked%' then raise notice 'PASS S08a';
  insert into test_results values ('PASS', 'PASS S08a');
    else raise exception 'FAIL S08a unexpected: %', sqlerrm; end if;
  end;

  begin
    delete from public.allocations a
      where a.participant_id = (select p.id from public.participants p
                                join public.rooms rm on rm.id = p.room_id
                                where rm.code = 'REV4AB'
                                  and p.auth_user_id = '22222222-2222-4222-8222-222222222222')
        and a.portion_id in (
          select po.id from public.item_portions po
          join public.receipt_items i on i.id = po.receipt_item_id
          join public.receipts r on r.id = i.receipt_id
          join public.rooms rm on rm.id = r.room_id
          where rm.code = 'REV4AB');
    raise exception 'FAIL S08b: locked allocation deleted';
  exception when others then
    if sqlerrm like 'Room is locked%' then raise notice 'PASS S08b';
  insert into test_results values ('PASS', 'PASS S08b');
    else raise exception 'FAIL S08b unexpected: %', sqlerrm; end if;
  end;
end $$;

-- ==========================================================================
-- S09: create_room RPC + leader integrity + alphabet-regex match.
-- ==========================================================================
do $$
declare
  v_out record;
begin
  perform pg_temp.act_as('33333333-3333-4333-8333-333333333333');
  select * into v_out from public.create_room('Audit Room', 'Creator');
  if v_out.out_code !~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$' then
    raise exception 'FAIL S09: generated code outside alphabet: %', v_out.out_code;
  end if;
  if (select count(*) from public.participants
      where room_id = v_out.out_room_id and role = 'LEADER') <> 1 then
    raise exception 'FAIL S09: leader participant missing';
  end if;
  if (select leader_id from public.rooms where id = v_out.out_room_id) is null then
    raise exception 'FAIL S09: leader_id not linked';
  end if;
  perform pg_temp.act_as(null);
  raise notice 'PASS S09';
  insert into test_results values ('PASS', 'PASS S09');
end $$;

-- ==========================================================================
-- S10 (corrected §8): sharing flow.
--  * no receipts.code references (columns are rooms.code only)
--  * item Coffee has qty 4 (sufficient capacity; nothing over-claims)
--  * DIFFERENT participants: member (2222…) creates the share, the NEW
--    joiner from S06 (3333…, now a member) joins it themselves
--  * exclusive portions cannot be joined
-- ==========================================================================
do $$
declare
  v_room uuid; v_coffee uuid; v_cake uuid; v_portion uuid;
begin
  perform pg_temp.act_as(null); -- reset before switching into fixture reads
  -- Room back to SELECTING (S07 locked it).
  update public.rooms set status = 'SELECTING' where code = 'REV4AB';
  select id into v_room from public.rooms where code = 'REV4AB';
  select i.id into v_coffee from public.receipt_items i
    join public.receipts r on r.id = i.receipt_id
    where r.room_id = v_room and i.name = 'Coffee';
  select i.id into v_cake from public.receipt_items i
    join public.receipts r on r.id = i.receipt_id
    where r.room_id = v_room and i.name = 'Cake';

  -- Member claims an EXCLUSIVE unit of Cake.
  perform pg_temp.act_as('22222222-2222-4222-8222-222222222222');
  perform public.claim_item(v_room, v_cake, 1);

  -- §8: exclusive portion cannot be joined by anyone else.
  perform pg_temp.act_as('33333333-3333-4333-8333-333333333333');
  begin
    perform public.join_share(v_room,
      (select po.id from public.item_portions po
       where po.receipt_item_id = v_cake and po.is_shared = false limit 1), 1);
    raise exception 'FAIL S10x: exclusive portion joined';
  exception when others then
    if sqlerrm like 'This portion is exclusive%' then raise notice 'PASS S10x';
  insert into test_results values ('PASS', 'PASS S10x');
    else raise exception 'FAIL S10x unexpected: %', sqlerrm; end if;
  end;

  -- Member (2222) creates a SHARED portion of Coffee.
  perform pg_temp.act_as('22222222-2222-4222-8222-222222222222');
  select public.share_item(v_room, v_coffee, 1) into v_portion;

  -- DIFFERENT participant (3333, joined in S06) joins the share themselves.
  perform pg_temp.act_as('33333333-3333-4333-8333-333333333333');
  perform public.join_share(v_room, v_portion, 1);

  begin
    perform public.join_share(v_room, v_portion, 1);
    raise exception 'FAIL S10d: duplicate portion membership accepted';
  exception when others then
    if sqlerrm like 'You have already joined%' then raise notice 'PASS S10d';
  insert into test_results values ('PASS', 'PASS S10d');
    else raise exception 'FAIL S10d unexpected: %', sqlerrm; end if;
  end;

  if (select count(*) from public.allocations where portion_id = v_portion) <> 2 then
    raise exception 'FAIL S10: expected 2 sharers on the portion';
  end if;
  perform pg_temp.act_as(null);
  raise notice 'PASS S10';
  insert into test_results values ('PASS', 'PASS S10');
end $$;

-- ==========================================================================
-- S11 (§8): release_share restores availability AND advances the revision.
-- ==========================================================================
do $$
declare
  v_room uuid; v_coffee uuid; v_portion uuid;
  v_avail_before integer; v_avail_after integer;
  v_rev_before integer; v_rev_after integer;
begin
  perform pg_temp.act_as(null);
  select id into v_room from public.rooms where code = 'REV4AB';
  select i.id into v_coffee from public.receipt_items i
    join public.receipts r on r.id = i.receipt_id
    where r.room_id = v_room and i.name = 'Coffee';
  select financial_revision into v_rev_before from public.rooms where id = v_room;
  select i.quantity - coalesce(sum(po.quantity), 0) into v_avail_before
    from public.receipt_items i
    left join public.item_portions po on po.receipt_item_id = i.id
    where i.id = v_coffee group by i.quantity;

  -- Member creates a share then releases it (they are its only member).
  perform pg_temp.act_as('22222222-2222-4222-8222-222222222222');
  select public.share_item(v_room, v_coffee, 1) into v_portion;
  perform public.release_share(v_room, v_portion);
  perform pg_temp.act_as(null);

  select financial_revision into v_rev_after from public.rooms where id = v_room;
  select i.quantity - coalesce(sum(po.quantity), 0) into v_avail_after
    from public.receipt_items i
    left join public.item_portions po on po.receipt_item_id = i.id
    where i.id = v_coffee group by i.quantity;

  -- After releasing the only member's share, capacity returns EXACTLY to
  -- the pre-share level (portion deleted atomically).
  if v_avail_after <> v_avail_before then
    raise exception 'FAIL S11: availability not restored exactly (% → %)', v_avail_before, v_avail_after;
  end if;
  if v_rev_after <= v_rev_before then
    raise exception 'FAIL S11: financial revision not advanced (% → %)', v_rev_before, v_rev_after;
  end if;
  raise notice 'PASS S11';
  insert into test_results values ('PASS', 'PASS S11');
end $$;

-- ==========================================================================
-- S12 (corrected §8): stale confirmation REJECTED; current revision OK.
-- ==========================================================================
do $$
declare
  v_room uuid; v_reviewed_rev integer; v_current_rev integer; v_coffee uuid;
begin
  perform pg_temp.act_as(null);
  select id into v_room from public.rooms where code = 'REV4AB';

  -- Member reviews the CURRENT revision and confirms it.
  perform pg_temp.act_as('22222222-2222-4222-8222-222222222222');
  select financial_revision into v_reviewed_rev from public.rooms where id = v_room;
  perform public.confirm_allocations(v_room, v_reviewed_rev);
  raise notice 'PASS S12a (current revision confirmed)';
  insert into test_results values ('PASS', 'PASS S12a (current revision confirmed)');

  -- A financial change occurs afterwards (member claims another unit).
  select i.id into v_coffee from public.receipt_items i
    join public.receipts r on r.id = i.receipt_id
    where r.room_id = v_room and i.name = 'Coffee';
  perform public.claim_item(v_room, v_coffee, 1);
  perform pg_temp.act_as(null);

  -- Simulate a STALE retry of the SAME old revision → must be rejected.
  perform pg_temp.act_as('22222222-2222-4222-8222-222222222222');
  begin
    perform public.confirm_allocations(v_room, v_reviewed_rev);
    raise exception 'FAIL S12: stale confirmation accepted';
  exception when others then
    if sqlerrm like 'The bill has changed%' then raise notice 'PASS S12b (stale rejected)';
  insert into test_results values ('PASS', 'PASS S12b (stale rejected)');
    else raise exception 'FAIL S12b unexpected: %', sqlerrm; end if;
  end;

  select financial_revision into v_current_rev from public.rooms where id = v_room;
  if v_current_rev <= v_reviewed_rev then
    raise exception 'FAIL S12: revision did not advance';
  end if;
  perform pg_temp.act_as(null);
end $$;

-- ==========================================================================
-- S13: payment authorization — client insert denied.
-- ==========================================================================
do $$
begin
  perform pg_temp.act_as('22222222-2222-4222-8222-222222222222');
  begin
    insert into public.payments (room_id, participant_id, amount_sen, status)
      values ((select id from public.rooms where code = 'REV4AB'),
              '22222222-2222-4222-8222-222222222222', 1000, 'PENDING_VERIFICATION');
    raise exception 'FAIL S13: client payment insert allowed';
  exception when insufficient_privilege then
    raise notice 'PASS S13';
  insert into test_results values ('PASS', 'PASS S13');
  end;
  perform pg_temp.act_as(null);
end $$;

-- ==========================================================================
-- S14: deferred financial functions must NOT exist.
-- ==========================================================================
do $$
declare
  v_count integer;
begin
  perform pg_temp.act_as(null);
  select count(*) into v_count from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname in ('publish_receipt','lock_bill','submit_payment',
                      'verify_payment','reject_payment','complete_room');
  if v_count <> 0 then
    raise exception 'FAIL S14: deferred financial function(s) exist';
  end if;
  raise notice 'PASS S14';
  insert into test_results values ('PASS', 'PASS S14');
end $$;

-- ==========================================================================
-- S15–S18: storage authorization scenarios — SKIPPED (require the storage
-- schema fixtures of a running stack; marked SKIPPED, never PASS).
--   S15 anon/non-member storage read → denied
--   S16 member reads room receipt/QR; other member's proof → denied
--   S17 locked room receipt image replace/delete → denied
--   S18 malformed UUID path → denied without error leak
-- ==========================================================================
do $$ begin
  raise notice 'SKIPPED S15-S18: storage scenarios require a running stack';
  insert into test_results values ('SKIPPED', 'SKIPPED S15-S18: storage scenarios require a running stack');
end $$;

-- Final result set (visible through the hosted SQL runner):
select result, detail from test_results order by detail;

rollback;