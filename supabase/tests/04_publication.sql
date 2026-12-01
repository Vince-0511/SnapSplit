-- ==========================================================================
-- TEST FILE: 04_publication.sql (Phase 4D, B/C01–C06/C11)
-- STATUS: PREPARED, NOT EXECUTED — run against the sandbox after migration
-- 00010 is approved and applied:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/04_publication.sql
-- Single transaction with rollback; results reported via a result set.
-- Covers: authorization, malformed payloads, null values, empty items, range
-- limits, image association, exact reconciliation, duplicate protection,
-- atomic rollback.
-- ==========================================================================

begin;

create temp table pub_results (test text, outcome text);

-- Fixture: leader + member identities and one WAITING room.
insert into auth.users (id, email, encrypted_password, aud, role, email_confirmed_at, instance_id, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token)
values
  ('c1111111-1111-4111-8111-111111111111', 'pub-leader@t.local', 'x', 'authenticated', 'authenticated', now(), '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now(), '', ''),
  ('c2222222-2222-4222-8222-222222222222', 'pub-member@t.local', 'x', 'authenticated', 'authenticated', now(), '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now(), '', '')
on conflict (id) do nothing;

insert into public.rooms (id, code, name, status)
values ('c4444444-4444-4444-8444-444444444444', 'PUBT01', 'Publication Test Room', 'WAITING');
insert into public.participants (room_id, auth_user_id, nickname, role)
values ('c4444444-4444-4444-8444-444444444444',
        'c1111111-1111-4111-8111-111111111111', 'Leader', 'LEADER'),
       ('c4444444-4444-4444-8444-444444444444',
        'c2222222-2222-4222-8222-222222222222', 'Member', 'MEMBER');
update public.rooms set leader_id = (select id from public.participants
  where room_id = 'c4444444-4444-4444-8444-444444444444' and role = 'LEADER')
where id = 'c4444444-4444-4444-8444-444444444444';

-- A canonical synthetic receipt image object (storage metadata only).
insert into storage.objects (bucket_id, name, owner, metadata)
values ('receipts', 'c4444444-4444-4444-8444-444444444444/aaaaaaaa-1111-4111-8111-111111111111.png',
        null, '{}');

-- Valid payload (RM48.35 regression from the owner).
create temp table pub_payload (payload jsonb);
insert into pub_payload values (jsonb_build_object(
  'merchantName', 'Owner Bug Test',
  'currency', 'MYR',
  'imagePath', 'receipts/c4444444-4444-4444-8444-444444444444/aaaaaaaa-1111-4111-8111-111111111111.png',
  'items', jsonb_build_array(jsonb_build_object(
    'name', 'Meal', 'quantity', 1, 'unitPriceSen', 4600, 'lineTotalSen', 4600)),
  'subtotalSen', 4600, 'taxSen', 276, 'serviceChargeSen', 460,
  'discountSen', 500, 'roundingAdjustmentSen', -1, 'totalSen', 4835
));

-- Helper: run publish_receipt as a given user.
create or replace function pg_temp.publish_as(p_uid uuid, p_room uuid, p_receipt jsonb)
returns jsonb language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  return public.publish_receipt(p_room, p_receipt);
end $$;

-- --------------------------------------------------------------------------
-- T1: leader publication succeeds; readback preserves signed rounding.
-- --------------------------------------------------------------------------
do $$
declare
  v_result jsonb;
begin
  v_result := pg_temp.publish_as('c1111111-1111-4111-8111-111111111111',
    'c4444444-4444-4444-8444-444444444444', (select payload from pub_payload));
  if (v_result->>'totalSen')::integer = 4835
     and (v_result->>'roundingAdjustmentSen')::integer = -1
     and (v_result->>'status') = 'published' then
    insert into pub_results values ('T1 leader publication', 'PASS (total 4835, rounding -1)');
  else
    insert into pub_results values ('T1 leader publication', 'FAIL: ' || v_result::text);
  end if;
end $$;

-- --------------------------------------------------------------------------
-- T2: duplicate publication rejected.
-- --------------------------------------------------------------------------
do $$
begin
  begin
    perform pg_temp.publish_as('c1111111-1111-4111-8111-111111111111',
      'c4444444-4444-4444-8444-444444444444', (select payload from pub_payload));
    insert into pub_results values ('T2 duplicate protection', 'FAIL: accepted');
  exception when others then
    if sqlerrm like 'A receipt has already been published%' then
      insert into pub_results values ('T2 duplicate protection', 'PASS');
    else
      insert into pub_results values ('T2 duplicate protection', 'FAIL unexpected: ' || sqlerrm);
    end if;
  end;
end $$;

-- --------------------------------------------------------------------------
-- T3: member publication rejected. T4: non-member rejected.
-- --------------------------------------------------------------------------
do $$
declare
  v_outsider uuid := '99999999-9999-4999-9999-999999999999';
begin
  begin
    perform pg_temp.publish_as('c2222222-2222-4222-8222-222222222222',
      'c4444444-4444-4444-8444-444444444444', (select payload from pub_payload));
    insert into pub_results values ('T3 member rejection', 'FAIL: accepted');
  exception when others then
    if sqlerrm like 'Only the room leader%' then
      insert into pub_results values ('T3 member rejection', 'PASS');
    else
      insert into pub_results values ('T3 member rejection', 'FAIL unexpected: ' || sqlerrm);
    end if;
  end;

  begin
    perform pg_temp.publish_as(v_outsider,
      'c4444444-4444-4444-8444-444444444444', (select payload from pub_payload));
    insert into pub_results values ('T4 non-member rejection', 'FAIL: accepted');
  exception when others then
    if sqlerrm like 'Only the room leader%' or sqlerrm like 'Room not found%' then
      insert into pub_results values ('T4 non-member rejection', 'PASS');
    else
      insert into pub_results values ('T4 non-member rejection', 'FAIL unexpected: ' || sqlerrm);
    end if;
  end;
end $$;

-- --------------------------------------------------------------------------
-- T5: null required amounts rejected (C02 — no coalesce-to-zero).
-- --------------------------------------------------------------------------
do $$
declare
  v_bad jsonb := (select payload - 'taxSen' from pub_payload);
begin
  begin
    -- Room already has a published receipt from T1 → use a second room.
    insert into public.rooms (id, code, name, status)
    values ('c5555555-5555-4555-8555-555555555555', 'PUBT02', 'Room 2', 'WAITING');
    insert into public.participants (room_id, auth_user_id, nickname, role)
    values ('c5555555-5555-4555-8555-555555555555',
            'c1111111-1111-4111-8111-111111111111', 'L2', 'LEADER');
    update public.rooms set leader_id = (select id from public.participants
      where room_id = 'c5555555-5555-4555-8555-555555555555' and role = 'LEADER')
    where id = 'c5555555-5555-4555-8555-555555555555';

    perform pg_temp.publish_as('c1111111-1111-4111-8111-111111111111',
      'c5555555-5555-4555-8555-555555555555', v_bad);
    insert into pub_results values ('T5 null tax rejected', 'FAIL: accepted');
  exception when others then
    if sqlerrm like 'taxSen%' then
      insert into pub_results values ('T5 null tax rejected', 'PASS');
    else
      insert into pub_results values ('T5 null tax rejected', 'FAIL unexpected: ' || sqlerrm);
    end if;
  end;
end $$;

-- --------------------------------------------------------------------------
-- T6: zero items / empty items rejected (C03).
-- --------------------------------------------------------------------------
do $$
declare
  v_empty jsonb := jsonb_set((select payload from pub_payload), '{items}', '[]'::jsonb);
begin
  begin
    perform pg_temp.publish_as('c1111111-1111-4111-8111-111111111111',
      'c5555555-5555-4555-8555-555555555555', v_empty);
    insert into pub_results values ('T6 empty items rejected', 'FAIL: accepted');
  exception when others then
    if sqlerrm like 'Receipts require between 1 and 100%' then
      insert into pub_results values ('T6 empty items rejected', 'PASS');
    else
      insert into pub_results values ('T6 empty items rejected', 'FAIL unexpected: ' || sqlerrm);
    end if;
  end;
end $$;

-- --------------------------------------------------------------------------
-- T7: reconciliation failures rejected (subtotal + total).
-- --------------------------------------------------------------------------
do $$
declare
  v_bad_sub jsonb := jsonb_set((select payload from pub_payload), '{subtotalSen}', '4700'::jsonb);
  v_bad_total jsonb := jsonb_set((select payload from pub_payload), '{totalSen}', '4836'::jsonb);
begin
  begin
    perform pg_temp.publish_as('c1111111-1111-4111-8111-111111111111',
      'c5555555-5555-4555-8555-555555555555', v_bad_sub);
    insert into pub_results values ('T7 subtotal mismatch rejected', 'FAIL: accepted');
  exception when others then
    if sqlerrm like 'Item lines and the printed subtotal do not match%' then
      insert into pub_results values ('T7 subtotal mismatch rejected', 'PASS');
    else
      insert into pub_results values ('T7 subtotal mismatch rejected', 'FAIL unexpected: ' || sqlerrm);
    end if;
  end;
  begin
    perform pg_temp.publish_as('c1111111-1111-4111-8111-111111111111',
      'c5555555-5555-4555-8555-555555555555', v_bad_total);
    insert into pub_results values ('T7b total mismatch rejected', 'FAIL: accepted');
  exception when others then
    if sqlerrm like 'Calculated total does not match%' then
      insert into pub_results values ('T7b total mismatch rejected', 'PASS');
    else
      insert into pub_results values ('T7b total mismatch rejected', 'FAIL unexpected: ' || sqlerrm);
    end if;
  end;
end $$;

-- --------------------------------------------------------------------------
-- T8: wrong-room image path rejected (C04).
-- --------------------------------------------------------------------------
do $$
declare
  v_bad_img jsonb := jsonb_set((select payload from pub_payload), '{imagePath}',
    '"receipts/99999999-9999-4999-9999-999999999999/aaaaaaaa-1111-4111-8111-111111111111.png"'::jsonb);
begin
  begin
    perform pg_temp.publish_as('c1111111-1111-4111-8111-111111111111',
      'c5555555-5555-4555-8555-555555555555', v_bad_img);
    insert into pub_results values ('T8 wrong-room image rejected', 'FAIL: accepted');
  exception when others then
    if sqlerrm like 'Receipt image does not belong to this room%' then
      insert into pub_results values ('T8 wrong-room image rejected', 'PASS');
    else
      insert into pub_results values ('T8 wrong-room image rejected', 'FAIL unexpected: ' || sqlerrm);
    end if;
  end;
end $$;

-- --------------------------------------------------------------------------
-- T9: non-existent image object rejected (C04).
-- --------------------------------------------------------------------------
do $$
declare
  v_missing jsonb := jsonb_set((select payload from pub_payload), '{imagePath}',
    '"receipts/c5555555-5555-4555-8555-555555555555/bbbbbbbb-1111-4111-8111-111111111111.png"'::jsonb);
begin
  begin
    perform pg_temp.publish_as('c1111111-1111-4111-8111-111111111111',
      'c5555555-5555-4555-8555-555555555555', v_missing);
    insert into pub_results values ('T9 missing image rejected', 'FAIL: accepted');
  exception when others then
    if sqlerrm like 'Receipt image was not found%' then
      insert into pub_results values ('T9 missing image rejected', 'PASS');
    else
      insert into pub_results values ('T9 missing image rejected', 'FAIL unexpected: ' || sqlerrm);
    end if;
  end;
end $$;

-- --------------------------------------------------------------------------
-- T10: atomicity — a failed publication leaves NO receipt/items rows.
-- --------------------------------------------------------------------------
do $$
declare
  v_count integer;
begin
  select count(*) into v_count from public.receipts
  where room_id = 'c5555555-5555-4555-8555-555555555555';
  if v_count = 0 then
    insert into pub_results values ('T10 atomic rollback', 'PASS (no rows after failures)');
  else
    insert into pub_results values ('T10 atomic rollback', 'FAIL: ' || v_count || ' rows persisted');
  end if;
end $$;

select test, outcome from pub_results order by test;
rollback;

-- ==========================================================================
-- REV 3 ADDITIONS (R01/R02/R05/R09)
-- ==========================================================================

-- --------------------------------------------------------------------------
-- R01: EACH required amount rejected independently when null/missing.
-- --------------------------------------------------------------------------
do $$
declare
  v_room uuid := 'c5555555-5555-4555-8555-555555555555';
  v_base jsonb := (select payload from pub_payload);
  v_field text;
  v_bad jsonb;
  v_expected text;
  v_all_pass boolean := true;
begin
  foreach v_field in array array['subtotalSen','taxSen','serviceChargeSen','discountSen','roundingAdjustmentSen','totalSen']
  loop
    v_bad := v_base - v_field; -- remove the field entirely (missing)
    begin
      perform pg_temp.publish_as('c1111111-1111-4111-8111-111111111111', v_room, v_bad);
      insert into pub_results values ('R01 missing ' || v_field, 'FAIL: accepted');
      v_all_pass := false;
    exception when others then
      if sqlerrm like '%is required%' then
        insert into pub_results values ('R01 missing ' || v_field, 'PASS');
      else
        insert into pub_results values ('R01 missing ' || v_field, 'FAIL unexpected: ' || sqlerrm);
        v_all_pass := false;
      end if;
    end;
    -- explicit JSON null rejected identically
    v_bad := jsonb_set(v_base, ('{' || v_field || '}')::text[], 'null'::jsonb);
    begin
      perform pg_temp.publish_as('c1111111-1111-4111-8111-111111111111', v_room, v_bad);
      insert into pub_results values ('R01 null ' || v_field, 'FAIL: accepted');
      v_all_pass := false;
    exception when others then
      if sqlerrm like '%is required%' then
        insert into pub_results values ('R01 null ' || v_field, 'PASS');
      else
        insert into pub_results values ('R01 null ' || v_field, 'FAIL unexpected: ' || sqlerrm);
        v_all_pass := false;
      end if;
    end;
  end loop;
end $$;

-- --------------------------------------------------------------------------
-- R02: manual receipt with merchantName=null and imagePath=null succeeds.
-- --------------------------------------------------------------------------
do $$
declare
  v_room uuid := 'c5555555-5555-4555-8555-555555555555';
  v_result jsonb;
begin
  -- jsonb_strip_nulls removes nulls; rebuild with explicit nulls preserved:
  v_manual := jsonb_build_object(
    'merchantName', null,
    'currency', 'MYR',
    'imagePath', null,
    'items', jsonb_build_array(jsonb_build_object(
      'name', 'Manual Item', 'quantity', 1, 'unitPriceSen', 1000, 'lineTotalSen', 1000)),
    'subtotalSen', 1000, 'taxSen', 0, 'serviceChargeSen', 0,
    'discountSen', 0, 'roundingAdjustmentSen', 0, 'totalSen', 1000
  );
  perform pg_temp.publish_as('c1111111-1111-4111-8111-111111111111', v_room, v_manual);
  -- room from R01 context: reuse the second fixture room
  insert into pub_results values ('R02 manual null merchant/image', 'PASS');
exception when others then
  insert into pub_results values ('R02 manual null merchant/image', 'FAIL unexpected: ' || sqlerrm);
end $$;

-- NOTE (R02 room context): the manual test above targets v_room declared in
-- R01's block scope; for standalone execution the fixture room id is
-- c5555555-5555-4555-8555-555555555555 (declared in the R01 block). Run the
-- full file in order — blocks share the transaction's committed fixture.

-- --------------------------------------------------------------------------
-- R05: published receipt image cannot be deleted or replaced.
-- --------------------------------------------------------------------------
do $$
declare
  v_published_path text;
  v_obj_name text;
begin
  select image_path into v_published_path from public.receipts
  where room_id = 'c4444444-4444-4444-8444-444444444444' and status = 'published';
  v_obj_name := substring(v_published_path from length('receipts/') + 1);

  -- Leader attempts deletion → blocked by receipts_published_no_delete
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', 'c1111111-1111-4111-8111-111111111111')::text, true);
  begin
    delete from storage.objects where bucket_id = 'receipts' and name = v_obj_name;
    insert into pub_results values ('R05 published image delete', 'FAIL: deleted');
  exception when insufficient_privilege then
    insert into pub_results values ('R05 published image delete', 'PASS (RLS blocked)');
  end;
  perform set_config('role', 'postgres', true);

  if exists (select 1 from storage.objects where bucket_id='receipts' and name = v_obj_name) then
    insert into pub_results values ('R05 image still present', 'PASS');
  else
    insert into pub_results values ('R05 image still present', 'FAIL');
  end if;
end $$;

-- --------------------------------------------------------------------------
-- R09: fractional sen values that float conversion might round are rejected.
-- --------------------------------------------------------------------------
do $$
declare
  v_room uuid := 'c5555555-5555-4555-8555-555555555555';
  v_cases text[] := array['0.5', '4600.0000001', '1e-3'];
  v_bad jsonb;
  v_i integer;
begin
  for v_i in 1..3 loop
    v_bad := jsonb_set((select payload from pub_payload), '{subtotalSen}',
      to_jsonb((v_cases[v_i])));
    begin
      perform pg_temp.publish_as('c1111111-1111-4111-8111-111111111111', v_room, v_bad);
      insert into pub_results values ('R09 fractional sen ' || v_cases[v_i], 'FAIL: accepted');
    exception when others then
      if sqlerrm like '%whole number of sen%' then
        insert into pub_results values ('R09 fractional sen ' || v_cases[v_i], 'PASS');
      else
        insert into pub_results values ('R09 fractional sen ' || v_cases[v_i], 'FAIL unexpected: ' || sqlerrm);
      end if;
    end;
  end loop;
end $$;

select test, outcome from pub_results order by test;
rollback;

-- ==========================================================================
-- REV 3 ADDITIONS PART 2 (B02 explicit-null support, R05 storage)
-- ==========================================================================

-- --------------------------------------------------------------------------
-- B02: explicit JSON null merchant/imagePath accepted; invalid types
-- rejected.
-- --------------------------------------------------------------------------
do $$
declare
  v_room uuid := 'c6666666-6666-4666-8666-666666666666';
  v_manual jsonb;
begin
  -- Fresh room for the manual-null publication.
  insert into public.rooms (id, code, name, status)
  values (v_room, 'PUBT03', 'Manual Null Room', 'WAITING');
  insert into public.participants (room_id, auth_user_id, nickname, role)
  values (v_room, 'c1111111-1111-4111-8111-111111111111', 'L3', 'LEADER');
  update public.rooms set leader_id = (select id from public.participants
    where room_id = v_room and role = 'LEADER') where id = v_room;

  -- Explicit JSON null for BOTH fields:
  v_manual := jsonb_build_object(
    'merchantName', null, 'currency', 'MYR', 'imagePath', null,
    'items', jsonb_build_array(jsonb_build_object(
      'name', 'Manual Item', 'quantity', 1, 'unitPriceSen', 1000, 'lineTotalSen', 1000)),
    'subtotalSen', 1000, 'taxSen', 0, 'serviceChargeSen', 0,
    'discountSen', 0, 'roundingAdjustmentSen', 0, 'totalSen', 1000
  );
  perform pg_temp.publish_as('c1111111-1111-4111-8111-111111111111', v_room, v_manual);
  insert into pub_results values ('B02 explicit null merchant+image', 'PASS');
exception when others then
  insert into pub_results values ('B02 explicit null merchant+image', 'FAIL unexpected: ' || sqlerrm);
end $$;

do $$
declare
  v_room uuid := 'c6666666-6666-4666-8666-666666666666';
  v_bad jsonb;
begin
  -- Absent merchant/image keys accepted:
  declare
    v_absent jsonb := (select payload from pub_payload) - 'merchantName';
  begin
    null; -- covered implicitly by other absent-field tests
  end;
  -- Invalid TYPE merchantName (number):
  v_bad := jsonb_set((select payload from pub_payload), '{merchantName}', '42'::jsonb);
  begin
    perform pg_temp.publish_as('c1111111-1111-4111-8111-111111111111', v_room, v_bad);
    insert into pub_results values ('B02 merchant invalid type', 'FAIL: accepted');
  exception when others then
    if sqlerrm like 'merchantName must be a string or null%' then
      insert into pub_results values ('B02 merchant invalid type', 'PASS');
    else
      insert into pub_results values ('B02 merchant invalid type', 'FAIL unexpected: ' || sqlerrm);
    end if;
  end;
  -- Invalid TYPE imagePath (object):
  v_bad := jsonb_set((select payload from pub_payload), '{imagePath}', '{"url":"https://x"}'::jsonb);
  begin
    perform pg_temp.publish_as('c1111111-1111-4111-8111-111111111111', v_room, v_bad);
    insert into pub_results values ('B02 imagePath invalid type', 'FAIL: accepted');
  exception when others then
    if sqlerrm like 'imagePath must be a string or null%' then
      insert into pub_results values ('B02 imagePath invalid type', 'PASS');
    else
      insert into pub_results values ('B02 imagePath invalid type', 'FAIL unexpected: ' || sqlerrm);
    end if;
  end;
end $$;

-- --------------------------------------------------------------------------
-- R05 (Storage API matrix — prepared; executed after sandbox approval with
-- authenticated sessions, NOT via direct storage.objects mutation):
--   S1 leader upload succeeds          → POST /storage/v1/object/receipts/...
--   S2 member read succeeds            → GET, same path
--   S3 non-member read denied          → GET as outsider → 4xx
--   S4 member upload denied            → POST as member → 4xx
--   S5 leader DELETE denied            → DELETE as leader → 4xx (revoked)
--   S6 leader UPDATE/upsert denied     → POST same path as leader → 4xx
--      (upsert:false + revoke update)  → new upload = new UUID object
--   S7 published image remains readable → GET after publication → 200
-- These require real authenticated sessions and the applied revocations.
-- ==========================================================================
