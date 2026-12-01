-- ==========================================================================
-- Migration 00009: receipt scan rate limiting (Phase 4A — prepared, NOT
-- applied remotely; owner approval required before `supabase db push`).
--
-- DESIGN
-- A database-backed limiter is required because Edge Functions are stateless
-- (in-memory counters reset per worker) and frontend cooldowns are trivially
-- bypassed. Design:
--
--   scan_rate_limits (
--     auth_user_id  uuid  PK/unique  — one row per caller
--     scan_count    integer          — scans used in the current window
--     window_start  timestamptz      — start of the current window
--   )
--
--   consume_scan_quota(p_auth_user_id uuid)
--     SECURITY DEFINER, called by scan-receipt immediately BEFORE the Gemini
--     request (after image/config validation). FIXED-WINDOW (not sliding):
--     if window_start is older than 1 hour, reset. Allows max 5 scans/hour
--     per user plus a provisional 60 scans/hour project ceiling (the true
--     provider quota is not yet verified). Raises 'Scan limit reached' when
--     exhausted.
--     Semantics (corrected documentation):
--       * There is NO intentional off-by-one allowance — scan N is rejected
--         once scan_count reaches the max.
--       * A provider failure still consumes quota: the call was attempted.
--       * Atomic consumption does NOT prevent duplicate concurrent Gemini
--         calls by itself — duplicate prevention is the separate per-room
--         scan lease below.
--
-- RLS: tables are internal only — enabled with no policies; clients have no
-- grants. consume_scan_quota is granted exclusively to service_role; the
-- user id comes from the VERIFIED JWT, never from the request body.
--
-- DUPLICATE-SCAN PREVENTION (C11): acquire_scan_lease grants ONE in-flight
-- scan lease per room. Concurrent scans for the same room are rejected with
-- 'Scan in progress'. Leases expire after 2 minutes (crashed workers) and
-- are released on success or failure by release_scan_lease with the unique
-- lease token, so one request can never release another's lease.
-- ==========================================================================

create table if not exists public.scan_rate_limits (
  auth_user_id uuid primary key references auth.users (id) on delete cascade,
  scan_count integer not null default 0 check (scan_count >= 0),
  window_start timestamptz not null default now()
);

-- RLS: enabled with NO policies — clients (anon/authenticated) have no row
-- access whatsoever; the table is only touched by consume_scan_quota().
alter table public.scan_rate_limits enable row level security;

-- Project-wide ceiling: anonymous identities can be recreated freely, so a
-- per-user limit alone is bypassable. A single control row caps the whole
-- project per window (e.g. 60 scans/hour) regardless of identity churn.
create table if not exists public.scan_quota_project (
  id integer primary key default 1 check (id = 1),
  scan_count integer not null default 0 check (scan_count >= 0),
  window_start timestamptz not null default now()
);

alter table public.scan_quota_project enable row level security;

create or replace function public.consume_scan_quota(p_auth_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.scan_rate_limits;
  v_project_row public.scan_quota_project;
  v_max_scans_per_user constant integer := 5;   -- retained until provider quota verified
  v_max_scans_project constant integer := 60;   -- project-wide ceiling
  v_window constant interval := interval '1 hour';
begin
  if p_auth_user_id is null then
    raise exception 'Authentication required';
  end if;

  -- ---------- Per-user quota ----------
  -- INSERT ... ON CONFLICT DO NOTHING then SELECT ... FOR UPDATE: the unique
  -- key serializes concurrent FIRST requests (one inserts, the rest race on
  -- the conflict and block on the winner's row lock) — quota consumption is
  -- atomic; no concurrent duplicate scans slip through.
  insert into public.scan_rate_limits (auth_user_id, scan_count, window_start)
  values (p_auth_user_id, 0, now())
  on conflict (auth_user_id) do nothing;

  select * into v_row from public.scan_rate_limits
  where auth_user_id = p_auth_user_id
  for update;

  -- Reset the window if expired (fixed window).
  if v_row.window_start < now() - v_window then
    update public.scan_rate_limits
    set scan_count = 0, window_start = now()
    where auth_user_id = p_auth_user_id;
    v_row.scan_count := 0;
  end if;

  if v_row.scan_count >= v_max_scans_per_user then
    raise exception 'Scan limit reached. Please wait before scanning again.';
  end if;

  -- ---------- Project-wide quota ----------
  insert into public.scan_quota_project (id, scan_count, window_start)
  values (1, 0, now())
  on conflict (id) do nothing;

  select * into v_project_row from public.scan_quota_project
  where id = 1
  for update;

  if v_project_row.window_start < now() - v_window then
    update public.scan_quota_project
    set scan_count = 0, window_start = now()
    where id = 1;
    v_project_row.scan_count := 0;
  end if;

  if v_project_row.scan_count >= v_max_scans_project then
    raise exception 'Scan limit reached. Please wait before scanning again.';
  end if;

  -- Atomic consumption: both counters increment in the same transaction —
  -- a failure after this point rolls the whole check back (counts only
  -- actually-consumed scans... a Gemini failure still consumed quota, which
  -- is accepted as abuse-prevention semantics, documented in ARCHITECTURE).
  update public.scan_rate_limits
  set scan_count = scan_count + 1
  where auth_user_id = p_auth_user_id;
  update public.scan_quota_project
  set scan_count = scan_count + 1
  where id = 1;
end;
$$;

-- Internal only: no client grants, no RLS policies, no PUBLIC execute.
revoke all on public.scan_rate_limits from anon, authenticated, public;
revoke all on public.scan_quota_project from anon, authenticated, public;
-- Explicit EXECUTE revocation for the privileged quota function; execution
-- is granted exclusively to service_role (Edge Functions use it AFTER the
-- caller's JWT is verified and authorization completes).
revoke execute on function public.consume_scan_quota(uuid)
  from public, anon, authenticated;
grant execute on function public.consume_scan_quota(uuid) to service_role;


-- --------------------------------------------------------------------------
-- C11: per-room in-flight scan lease.
-- Simplest sufficient design: one row per room in a dedicated table, unique
-- on room_id, with a lease token (uuid) and an expires_at timestamp.
--   acquire_scan_lease(room_id)   → token, or raises 'Scan in progress'
--   release_scan_lease(room_id, token) → deletes ONLY the matching token's
--   row; expired leases are replaced by acquisition (no destructive cleanup
--   job needed).
-- SECURITY: tables have RLS enabled with no policies; functions are granted
-- to service_role only; callers never touch the tables directly.
-- --------------------------------------------------------------------------
create table if not exists public.scan_lease (
  room_id uuid primary key references public.rooms (id) on delete cascade,
  lease_token uuid not null default gen_random_uuid(),
  acquired_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '2 minutes'
);

alter table public.scan_lease enable row level security;

create or replace function public.acquire_scan_lease(p_room_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token uuid;
begin
  if p_room_id is null then
    raise exception 'Room required';
  end if;

  -- B01 (corrected): atomic INSERT ... ON CONFLICT DO UPDATE.
  -- A fresh insert always succeeds and returns its own token; an existing
  -- row is updated ONLY when its lease has expired (crashed worker takeover).
  -- An active lease means the update touches zero rows and the token stays
  -- null → contention. RETURNING ... INTO a declared local variable — the
  -- invalid `INTO table.column` form is gone.
  insert into public.scan_lease (room_id, lease_token, acquired_at, expires_at)
  values (p_room_id, gen_random_uuid(), now(), now() + interval '2 minutes')
  on conflict (room_id) do update
    set lease_token = gen_random_uuid(),
        acquired_at = now(),
        expires_at = now() + interval '2 minutes'
    where public.scan_lease.expires_at < now()
  returning lease_token into v_token;

  if v_token is null then
    raise exception 'Scan in progress. Please wait a moment and try again.';
  end if;
  return v_token;
end;
$$;

create or replace function public.release_scan_lease(p_room_id uuid, p_token uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Delete ONLY the row whose token matches — one request can never release
  -- another's lease. No-op when expired and re-acquired by someone else.
  delete from public.scan_lease
  where room_id = p_room_id and lease_token = p_token;
end;
$$;

revoke all on public.scan_lease from anon, authenticated, public;
revoke execute on function public.acquire_scan_lease(uuid) from public, anon, authenticated;
revoke execute on function public.release_scan_lease(uuid, uuid) from public, anon, authenticated;
grant execute on function public.acquire_scan_lease(uuid) to service_role;
grant execute on function public.release_scan_lease(uuid, uuid) to service_role;
