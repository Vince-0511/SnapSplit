-- ==========================================================================
-- Migration 00004 (rev 3): private storage buckets + policies
--
-- REVISION 3 CORRECTIONS (C14):
--   * Receipt image immutable once locked (INSERT/UPDATE/DELETE all check
--        the locked state; UPDATE checks old AND new paths).
--   * QR modifications blocked after COMPLETED for ALL operations
--        (insert/update/delete).
--   * Malformed UUID path segments fail safely (safe uuid casting — no
--        22P02 errors leaking; invalid paths simply deny access).
--   * Payment-proof upload requires room status SETTLING (eligible
--        settlement operation) — proof uploads unavailable until the
--        payment phase otherwise.
--   * Leader cannot upload on behalf of another participant (path segment 2
--        must be the caller's own participant id).
--   * Signed-URL expiry and remaining server-side validation documented.
--
-- Buckets are PRIVATE; access via short-lived signed URLs generated for
-- authorized members. Recommended signed-URL TTL: 300 s (5 minutes).
-- ==========================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('receipts',       'receipts',       false, 10485760,
    array['image/jpeg','image/png','image/webp','image/heic','image/heif']),
  ('room-qr',        'room-qr',        false, 5242880,
    array['image/jpeg','image/png','image/webp','image/heic','image/heif']),
  ('payment-proofs', 'payment-proofs', false, 10485760,
    array['image/jpeg','image/png','image/webp','image/heic','image/heif'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- --------------------------------------------------------------------------
-- Safe helpers (C14): parse path segments; invalid/missing UUID segments
-- return NULL instead of raising (denies access without leaking errors).
-- --------------------------------------------------------------------------
create or replace function public.snaptrap_path_segment(p_name text, p_segment int)
returns text
language sql immutable
set search_path = ''
as $$
  select (string_to_array(p_name, '/'))[p_segment]
$$;

create or replace function public.snaptrap_safe_uuid(p_text text)
returns uuid
language sql immutable
set search_path = ''
as $$
  -- NULL when p_text is not a valid UUID (no exception raised).
  select case when p_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then p_text::uuid else null end
$$;

-- Caller's participant row for a room (null when not a member).
create or replace function public.snaptrap_my_participant(p_room_id uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select p.id from public.participants p
  where p.room_id = p_room_id and p.auth_user_id = auth.uid()
    and p.role = 'MEMBER'
$$;

revoke execute on function public.snaptrap_my_participant(uuid) from public, anon, authenticated;

-- ==========================================================================
-- receipts bucket: receipts/<room_id>/<uuid>.<ext>
-- ==========================================================================
create policy receipts_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'receipts'
    and public.snaptrap_is_room_member(
      public.snaptrap_safe_uuid(public.snaptrap_path_segment(name, 1)))
  );

-- Leader may upload ONLY while the room is unlocked (C13/C14).
create policy receipts_leader_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'receipts'
    and public.snaptrap_is_room_leader(
      public.snaptrap_safe_uuid(public.snaptrap_path_segment(name, 1)))
    and not public.snaptrap_is_locked(
      public.snaptrap_safe_uuid(public.snaptrap_path_segment(name, 1)))
  );

-- C13: UPDATE checks the OLD path's room (cannot modify a locked room's
-- image) AND the NEW path (cannot move an image into/out of rooms by
-- editing the path).
create policy receipts_leader_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'receipts'
    and public.snaptrap_is_room_leader(
      public.snaptrap_safe_uuid(public.snaptrap_path_segment(name, 1)))
    and not public.snaptrap_is_locked(
      public.snaptrap_safe_uuid(public.snaptrap_path_segment(name, 1)))
  )
  with check (
    bucket_id = 'receipts'
    and public.snaptrap_is_room_leader(
      public.snaptrap_safe_uuid(public.snaptrap_path_segment(name, 1)))
    and not public.snaptrap_is_locked(
      public.snaptrap_safe_uuid(public.snaptrap_path_segment(name, 1)))
  );

create policy receipts_leader_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'receipts'
    and public.snaptrap_is_room_leader(
      public.snaptrap_safe_uuid(public.snaptrap_path_segment(name, 1)))
    and not public.snaptrap_is_locked(
      public.snaptrap_safe_uuid(public.snaptrap_path_segment(name, 1)))
  );

-- ==========================================================================
-- room-qr bucket: room-qr/<room_id>/duitnow.<ext>
-- QR may be rotated during LOCKED/SETTLING (leader needs it to collect);
-- ALL operations denied once COMPLETED (C14).
-- ==========================================================================
create policy room_qr_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'room-qr'
    and public.snaptrap_is_room_member(
      public.snaptrap_safe_uuid(public.snaptrap_path_segment(name, 1)))
  );

create policy room_qr_leader_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'room-qr'
    and public.snaptrap_is_room_leader(
      public.snaptrap_safe_uuid(public.snaptrap_path_segment(name, 1)))
    and not exists (
      select 1 from public.rooms r
      where r.id = public.snaptrap_safe_uuid(public.snaptrap_path_segment(name, 1))
        and r.status = 'COMPLETED'
    )
  );

create policy room_qr_leader_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'room-qr'
    and public.snaptrap_is_room_leader(
      public.snaptrap_safe_uuid(public.snaptrap_path_segment(name, 1)))
    and not exists (
      select 1 from public.rooms r
      where r.id = public.snaptrap_safe_uuid(public.snaptrap_path_segment(name, 1))
        and r.status = 'COMPLETED'
    )
  )
  with check (
    bucket_id = 'room-qr'
    and public.snaptrap_is_room_leader(
      public.snaptrap_safe_uuid(public.snaptrap_path_segment(name, 1)))
    and not exists (
      select 1 from public.rooms r
      where r.id = public.snaptrap_safe_uuid(public.snaptrap_path_segment(name, 1))
        and r.status = 'COMPLETED'
    )
  );

create policy room_qr_leader_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'room-qr'
    and public.snaptrap_is_room_leader(
      public.snaptrap_safe_uuid(public.snaptrap_path_segment(name, 1)))
    and not exists (
      select 1 from public.rooms r
      where r.id = public.snaptrap_safe_uuid(public.snaptrap_path_segment(name, 1))
        and r.status = 'COMPLETED'
    )
  );

-- ==========================================================================
-- payment-proofs bucket: payment-proofs/<room_id>/<participant_id>/<uuid>.<ext>
-- ==========================================================================
-- Read: submitting participant + room leader only.
create policy payment_proofs_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'payment-proofs'
    and (
      public.snaptrap_is_room_leader(
        public.snaptrap_safe_uuid(public.snaptrap_path_segment(name, 1)))
      or exists (
        select 1 from public.participants p
        where p.id = public.snaptrap_safe_uuid(public.snaptrap_path_segment(name, 2))
          and p.auth_user_id = auth.uid()
      )
    )
  );

-- Insert: only into YOUR OWN folder, room must be SETTLING (eligible
-- settlement operation), caller must be a MEMBER (not the leader — C14:
-- leader never uploads proofs, and nobody uploads on another's behalf).
create policy payment_proofs_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'payment-proofs'
    and exists (
      select 1
      from public.participants p
      join public.rooms rm on rm.id = p.room_id
      where p.id = public.snaptrap_safe_uuid(
              public.snaptrap_path_segment(storage.objects.name, 2))
        and p.auth_user_id = auth.uid()
        and p.room_id = public.snaptrap_safe_uuid(
              public.snaptrap_path_segment(storage.objects.name, 1))
        and p.role = 'MEMBER'
        and rm.status = 'SETTLING'
    )
  );

-- No UPDATE/DELETE policies on payment-proofs: submitted evidence is
-- immutable for clients. Rejection/resubmission replaces the proof via the
-- deferred submit_payment RPC (new object, new UUID filename).
--
-- REMAINING SERVER-SIDE VALIDATION (later phases):
--   * magic-byte content sniffing (MIME/extension untrusted)
--   * image re-encoding/downscaling before Gemini processing (Phase 4)
--   * per-user upload rate limits at the Edge Function layer
--   * signed URLs: generate server-side with short TTL (~300 s), never
--     long-lived or public
-- ==========================================================================
