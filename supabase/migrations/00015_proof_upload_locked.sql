-- 00015: allow payment-proof upload while the room is LOCKED, and fix the
-- insert policy's column shadowing.
--
-- Two problems with the 00004 payment_proofs_insert policy:
--   1. Status deadlock: the policy required r.status = 'SETTLING', but the
--      room only reaches SETTLING through submit_payment — which requires
--      an already-uploaded proof. No proof could ever be uploaded first.
--      LOCKED is added to the eligible statuses (uploading the proof IS the
--      settlement-entry operation).
--   2. Column shadowing: unqualified `name` inside a FROM-join policy body
--      resolves to public.rooms.name (the join's first table) rather than
--      storage.objects.name, so the path-segment checks compared the room's
--      display name and always failed. The room-status lookup is rewritten
--      as an IN subquery so `name` stays scoped to storage.objects.
--
-- All other guards unchanged: own folder, own room, MEMBER role only, no
-- on-behalf uploads. The superseded 00004 insert policy is dropped.
drop policy if exists payment_proofs_insert on storage.objects;
drop policy if exists payment_proofs_insert_locked on storage.objects;

create policy payment_proofs_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'payment-proofs'
    and exists (
      select 1
      from public.participants p
      where p.id = public.snaptrap_safe_uuid(public.snaptrap_path_segment(name, 2))
        and p.auth_user_id = auth.uid()
        and p.room_id = public.snaptrap_safe_uuid(public.snaptrap_path_segment(name, 1))
        and p.role = 'MEMBER'
        and p.room_id in (
          select r.id from public.rooms r where r.status in ('LOCKED', 'SETTLING')
        )
    )
  );
