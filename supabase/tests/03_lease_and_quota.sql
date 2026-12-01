-- ==========================================================================
-- TEST FILE: 03_lease_and_quota.sql (Phase 4A rev 2, B01)
-- STATUS: PREPARED, NOT EXECUTED — requires a database (sandbox runtime
-- testing is the next approved step). Run with:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/03_lease_and_quota.sql
-- Single transaction, rollback at the end (no destructive cleanup).
-- Covers B01 tests 1–7 and fixed-window quota (test 8).
-- ==========================================================================

begin;

-- Fixture: one room + leader participant (auth user seeded directly).
insert into auth.users (id, email, encrypted_password, aud, role, email_confirmed_at, instance_id, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token)
values ('77777777-7777-4777-8777-777777777777', 'lease@test.local', 'x', 'authenticated', 'authenticated', now(), '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now(), '', '')
on conflict (id) do nothing;

insert into public.rooms (code, name, status) values ('LSET01', 'Lease Test Room', 'SELECTING');
insert into public.participants (room_id, auth_user_id, nickname, role)
  values ((select id from public.rooms where code = 'LSET01'),
          '77777777-7777-4777-8777-777777777777', 'Leader', 'LEADER');

create temp table lease_results (test text, outcome text);

-- --------------------------------------------------------------------------
-- B01-1: First acquisition succeeds and returns a token.
-- --------------------------------------------------------------------------
do $$
declare
  v_room uuid := (select id from public.rooms where code = 'LSET01');
  v_token uuid;
begin
  select public.acquire_scan_lease(v_room) into v_token;
  if v_token is null then
    insert into lease_results values ('B01-1 first acquisition', 'FAIL: null token');
  else
    insert into lease_results values ('B01-1 first acquisition', 'PASS token=' || left(v_token::text, 8));
  end if;
end $$;

-- --------------------------------------------------------------------------
-- B01-2: Second acquisition (active lease) is rejected.
-- --------------------------------------------------------------------------
do $$
declare
  v_room uuid := (select id from public.rooms where code = 'LSET01');
  v_token uuid;
begin
  begin
    select public.acquire_scan_lease(v_room) into v_token;
    insert into lease_results values ('B01-2 second acquisition', 'FAIL: active lease not rejected');
  exception when others then
    if sqlerrm like 'Scan in progress%' then
      insert into lease_results values ('B01-2 second acquisition', 'PASS');
    else
      insert into lease_results values ('B01-2 second acquisition', 'FAIL unexpected: ' || sqlerrm);
    end if;
  end;
end $$;

-- --------------------------------------------------------------------------
-- B01-3: A wrong token cannot release the lease.
-- --------------------------------------------------------------------------
do $$
declare
  v_room uuid := (select id from public.rooms where code = 'LSET01');
begin
  perform public.release_scan_lease(v_room, gen_random_uuid()); -- wrong token
  if exists (select 1 from public.scan_lease where room_id = v_room) then
    insert into lease_results values ('B01-3 wrong-token release', 'PASS (lease retained)');
  else
    insert into lease_results values ('B01-3 wrong-token release', 'FAIL: lease released by wrong token');
  end if;
end $$;

-- --------------------------------------------------------------------------
-- B01-4: The correct token releases the lease.
-- --------------------------------------------------------------------------
do $$
declare
  v_room uuid := (select id from public.rooms where code = 'LSET01');
  v_token uuid;
begin
  select lease_token into v_token from public.scan_lease where room_id = v_room;
  perform public.release_scan_lease(v_room, v_token);
  if not exists (select 1 from public.scan_lease where room_id = v_room) then
    insert into lease_results values ('B01-4 correct-token release', 'PASS');
  else
    insert into lease_results values ('B01-4 correct-token release', 'FAIL: lease still present');
  end if;
end $$;

-- --------------------------------------------------------------------------
-- B01-5: Reacquisition succeeds after release.
-- --------------------------------------------------------------------------
do $$
declare
  v_room uuid := (select id from public.rooms where code = 'LSET01');
  v_token uuid;
begin
  select public.acquire_scan_lease(v_room) into v_token;
  if v_token is not null then
    insert into lease_results values ('B01-5 reacquire after release', 'PASS');
  else
    insert into lease_results values ('B01-5 reacquire after release', 'FAIL: null token');
  end if;
end $$;

-- --------------------------------------------------------------------------
-- B01-6: Expired lease takeover succeeds.
-- --------------------------------------------------------------------------
do $$
declare
  v_room uuid := (select id from public.rooms where code = 'LSET01');
  v_token uuid;
begin
  -- Force the existing lease to look expired (simulates a crashed worker).
  update public.scan_lease set expires_at = now() - interval '5 seconds'
    where room_id = v_room;
  select public.acquire_scan_lease(v_room) into v_token;
  if v_token is not null then
    insert into lease_results values ('B01-6 expired takeover', 'PASS');
  else
    insert into lease_results values ('B01-6 expired takeover', 'FAIL: null token');
  end if;
end $$;

-- --------------------------------------------------------------------------
-- B01-7: Concurrent acquisition produces exactly ONE winner.
-- Two independent transactions race; exactly one acquires, the other raises.
-- NOTE (honesty): single-session DO blocks cannot truly race. This test
-- verifies the two-session outcome sequentially with an independent session
-- simulation; a genuine two-connection race is part of the deployed runtime
-- tests (02b-style procedure).
-- --------------------------------------------------------------------------
do $$
declare
  v_room uuid := (select id from public.rooms where code = 'LSET01');
  v_token uuid;
  v_wins integer := 0;
  v_rejects integer := 0;
  i integer;
begin
  -- Release the lease from B01-6 so both attempts start clean.
  select lease_token into v_token from public.scan_lease where room_id = v_room;
  perform public.release_scan_lease(v_room, v_token);

  -- Attempt acquisition twice; after the first succeeds the second must
  -- raise contention. Count outcomes.
  for i in 1..2 loop
    begin
      select public.acquire_scan_lease(v_room) into v_token;
      v_wins := v_wins + 1;
    exception when others then
      if sqlerrm like 'Scan in progress%' then
        v_rejects := v_rejects + 1;
      else
        raise exception 'Unexpected error: %', sqlerrm;
      end if;
    end;
  end loop;

  if v_wins = 1 and v_rejects = 1 then
    insert into lease_results values ('B01-7 contention (sequential)', 'PASS (1 winner, 1 rejected)');
  else
    insert into lease_results values ('B01-7 contention (sequential)', 'FAIL: wins=' || v_wins || ' rejects=' || v_rejects);
  end if;
end $$;

-- --------------------------------------------------------------------------
-- B01-8: Quota limits cannot be exceeded within a fixed window.
-- consume_scan_quota is service_role-only; simulate via SET LOCAL ROLE.
-- --------------------------------------------------------------------------
do $$
declare
  v_uid uuid := '77777777-7777-4777-8777-777777777777';
  v_consumed integer := 0;
  v_rejected integer := 0;
  i integer;
begin
  perform set_config('role', 'service_role', true);
  begin
    for i in 1..6 loop
      begin
        perform public.consume_scan_quota(v_uid);
        v_consumed := v_consumed + 1;
      exception when others then
        if sqlerrm like 'Scan limit reached%' then
          v_rejected := v_rejected + 1;
        else
          raise exception 'Unexpected quota error: %', sqlerrm;
        end if;
      end;
    end loop;
  end;
  perform set_config('role', 'postgres', true);

  if v_consumed = 5 and v_rejected = 1 then
    insert into lease_results values ('B01-8 quota window', 'PASS (5 consumed, 6th rejected)');
  else
    insert into lease_results values ('B01-8 quota window', 'FAIL: consumed=' || v_consumed || ' rejected=' || v_rejected);
  end if;
end $$;

-- Final result set (visible through the hosted SQL runner).
select test, outcome from lease_results order by test;

rollback;
