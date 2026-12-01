-- ==========================================================================
-- Migration 00007: fix payment_proofs_insert storage policy (runtime defect)
--
-- RUNTIME FINDING (final security check SC1): the policy aliased public.rooms
-- as `r` and then referenced `r.name` inside its WITH CHECK — resolving to
-- rooms.name (the display name) instead of storage.objects.name. Every path
-- segment parsed to NULL, so NO member could ever upload a payment proof.
-- Fix: query storage.objects without the conflicting alias (matching the
-- correct payment_proofs_read policy). SC2-SC6 continue to hold.
-- ==========================================================================

drop policy if exists payment_proofs_insert on storage.objects;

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
