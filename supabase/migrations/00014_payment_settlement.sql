-- ==========================================================================
-- Migration 00014: payment settlement RPCs (Phase 6B)
--
-- Implements the deferred contracts documented in 00003:
--   submit_payment(p_room_id, p_proof_path)  — MEMBER only
--   verify_payment(p_room_id, p_payer_participant_id)  — LEADER only
--   reject_payment(p_room_id, p_payer_participant_id, p_reason)  — LEADER only
--   complete_room(p_room_id)  — LEADER only (explicit manual completion)
--
-- Data contract (docs/DATA_CONTRACT.md): UNPAID = no payments row exists.
-- A row is created by submit_payment (C04: lifecycle starts at submission).
-- lock_bill creates no payment rows; a member's payment status is derived
-- UNPAID when no row exists.
--
-- Room lifecycle: LOCKED → SETTLING on first successful submission; →
-- COMPLETED automatically (server-side, same transaction) when every
-- participant with positive final_payable_sen has a VERIFIED payment.
-- Zero-payable participants never block completion.
--
-- All RPCs acquire the standard room advisory lock
-- (hashtextextended(room_id, 0)) FIRST, per C03/C08. Financial values are
-- read from persisted participants.final_payable_sen — client-provided
-- totals are never accepted.
-- ==========================================================================

-- --------------------------------------------------------------------------
-- submit_payment(p_room_id, p_proof_path) — MEMBER only.
-- Validates: caller membership, positive persisted payable, proof path
-- canonical (payment-proofs/<room>/<payer>/<uuid>.<ext>), object existence
-- in the private bucket, room LOCKED or SETTLING, current status UNPAID
-- (no row) or REJECTED. Transitions:
--   LOCKED → SETTLING (first submission)
--   UNPAID → PENDING_VERIFICATION
--   REJECTED → PENDING_VERIFICATION (reason retained until resubmission)
-- Auto-completes the room when the last positive-payable member verifies
-- is not triggered here; completion happens in verify_payment / complete_room.
-- --------------------------------------------------------------------------
create or replace function public.submit_payment(
  p_room_id uuid,
  p_proof_path text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms;
  v_me public.participants;
  v_payment public.payments;
  v_filename text;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_room_id::text, 0));

  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select r.* into v_room from public.rooms r where r.id = p_room_id;
  if not found then
    raise exception 'Room not found or not accessible';
  end if;

  if v_room.status not in ('LOCKED', 'SETTLING') then
    raise exception 'Payment submission is only available after the bill is locked';
  end if;

  select p.* into v_me from public.participants p
  where p.room_id = p_room_id and p.auth_user_id = v_uid;
  if not found then
    raise exception 'You are not a participant of this room';
  end if;

  if v_me.role = 'LEADER' then
    raise exception 'The room leader does not submit payment proofs';
  end if;

  if coalesce(v_me.final_payable_sen, 0) <= 0 then
    raise exception 'No payment is required for your share';
  end if;

  -- Canonical private proof path: payment-proofs/<room_id>/<payer_id>/<uuid>.<ext>
  if p_proof_path is null then
    raise exception 'A payment proof image is required';
  end if;
  if p_proof_path !~ ('^payment-proofs/' || p_room_id::text || '/' || v_me.id::text ||
      '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp)$') then
    raise exception 'Payment proof path does not belong to you in this room';
  end if;
  v_filename := substring(p_proof_path from length('payment-proofs/') + 1);
  if not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'payment-proofs' and o.name = v_filename
  ) then
    raise exception 'Payment proof image was not found';
  end if;

  -- Current payment record (null row = UNPAID per the data contract).
  select pay.* into v_payment from public.payments pay
  where pay.room_id = p_room_id and pay.participant_id = v_me.id;
  if found and v_payment.status not in ('UNPAID', 'REJECTED') then
    if v_payment.status = 'PENDING_VERIFICATION' then
      raise exception 'Your payment is already awaiting verification';
    end if;
    raise exception 'Your payment is already verified';
  end if;

  if found then
    -- REJECTED → PENDING_VERIFICATION: replace evidence, keep history.
    update public.payments pay
    set proof_path = p_proof_path,
        status = 'PENDING_VERIFICATION',
        amount_sen = v_me.final_payable_sen,
        submitted_at = now()
        -- rejection_reason intentionally retained: the member can still
        -- see why the previous proof was rejected.
    where pay.id = v_payment.id;
  else
    insert into public.payments (room_id, participant_id, amount_sen, proof_path, status, submitted_at)
    values (p_room_id, v_me.id, v_me.final_payable_sen, p_proof_path, 'PENDING_VERIFICATION', now());
  end if;

  -- First successful submission moves the room into settlement.
  if v_room.status = 'LOCKED' then
    update public.rooms set status = 'SETTLING' where id = p_room_id;
  end if;

  return jsonb_build_object(
    'roomId', p_room_id,
    'participantId', v_me.id,
    'status', 'PENDING_VERIFICATION',
    'amountSen', v_me.final_payable_sen
  );
end;
$$;

-- --------------------------------------------------------------------------
-- verify_payment(p_room_id, p_payer_participant_id) — LEADER only.
-- PENDING_VERIFICATION → VERIFIED. Same-transaction server-side completion
-- check: when every participant with positive final_payable_sen is VERIFIED,
-- the room transitions to COMPLETED. Duplicate verification is impossible
-- (status precondition) so verified collection can never double-count.
-- --------------------------------------------------------------------------
create or replace function public.verify_payment(
  p_room_id uuid,
  p_payer_participant_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms;
  v_room_status public.room_status;
  v_payment public.payments;
  v_unsettled integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_room_id::text, 0));

  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select r.* into v_room from public.rooms r where r.id = p_room_id;
  if not found then
    raise exception 'Room not found or not accessible';
  end if;

  if not exists (
    select 1 from public.participants p
    where p.room_id = p_room_id and p.auth_user_id = v_uid and p.role = 'LEADER'
  ) then
    raise exception 'Only the room leader can verify payments';
  end if;

  if v_room.status <> 'SETTLING' then
    raise exception 'Payment verification is only available while the room is settling';
  end if;

  select pay.* into v_payment from public.payments pay
  where pay.room_id = p_room_id and pay.participant_id = p_payer_participant_id;
  if not found then
    raise exception 'No payment record exists for this participant';
  end if;

  if v_payment.status <> 'PENDING_VERIFICATION' then
    if v_payment.status = 'VERIFIED' then
      raise exception 'This payment is already verified';
    end if;
    raise exception 'Only a pending payment can be verified';
  end if;

  update public.payments pay
  set status = 'VERIFIED',
      verified_at = now(),
      verified_by = (
        select p.id from public.participants p
        where p.room_id = p_room_id and p.auth_user_id = v_uid
      )
  where pay.id = v_payment.id;

  -- Server-side completion check in the SAME transaction: every
  -- participant with positive payable must have a VERIFIED payment.
  select count(*) into v_unsettled
  from public.participants p
  where p.room_id = p_room_id
    and p.role = 'MEMBER'
    and coalesce(p.final_payable_sen, 0) > 0
    and not exists (
      select 1 from public.payments pay
      where pay.room_id = p_room_id
        and pay.participant_id = p.id
        and pay.status = 'VERIFIED'
    );
  if v_unsettled = 0 then
    update public.rooms set status = 'COMPLETED', completed_at = now()
    where id = p_room_id;
  end if;

  select r.status into v_room_status from public.rooms r where r.id = p_room_id;
  return jsonb_build_object(
    'roomId', p_room_id,
    'participantId', p_payer_participant_id,
    'status', 'VERIFIED',
    'roomStatus', v_room_status
  );
end;
$$;

-- --------------------------------------------------------------------------
-- reject_payment(p_room_id, p_payer_participant_id, p_reason) — LEADER only.
-- PENDING_VERIFICATION → REJECTED with a required non-empty reason
-- (bounded to 500 chars). The member sees the reason and may resubmit.
-- Previous proof objects are never deleted (immutable evidence history).
-- --------------------------------------------------------------------------
create or replace function public.reject_payment(
  p_room_id uuid,
  p_payer_participant_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_payment public.payments;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_room_id::text, 0));

  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select r.* into v_room from public.rooms r where r.id = p_room_id;
  if not found then
    raise exception 'Room not found or not accessible';
  end if;

  if not exists (
    select 1 from public.participants p
    where p.room_id = p_room_id and p.auth_user_id = v_uid and p.role = 'LEADER'
  ) then
    raise exception 'Only the room leader can reject payments';
  end if;

  if v_room.status <> 'SETTLING' then
    raise exception 'Payment rejection is only available while the room is settling';
  end if;

  if v_reason = '' then
    raise exception 'A rejection reason is required';
  end if;
  if length(v_reason) > 500 then
    raise exception 'Rejection reason must be 500 characters or fewer';
  end if;

  select pay.* into v_payment from public.payments pay
  where pay.room_id = p_room_id and pay.participant_id = p_payer_participant_id;
  if not found then
    raise exception 'No payment record exists for this participant';
  end if;

  if v_payment.status <> 'PENDING_VERIFICATION' then
    if v_payment.status = 'VERIFIED' then
      raise exception 'A verified payment cannot be rejected';
    end if;
    raise exception 'Only a pending payment can be rejected';
  end if;

  update public.payments pay
  set status = 'REJECTED',
      rejection_reason = v_reason,
      verified_at = null,
      verified_by = null
  where pay.id = v_payment.id;

  return jsonb_build_object(
    'roomId', p_room_id,
    'participantId', p_payer_participant_id,
    'status', 'REJECTED'
  );
end;
$$;

-- --------------------------------------------------------------------------
-- complete_room(p_room_id) — LEADER only, explicit manual completion.
-- Covers the no-external-payments case (all members zero-payable) and
-- idempotent completion. Guard: every positive-payable member must be
-- VERIFIED before completion.
-- --------------------------------------------------------------------------
create or replace function public.complete_room(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms;
  v_unsettled integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_room_id::text, 0));

  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select r.* into v_room from public.rooms r where r.id = p_room_id;
  if not found then
    raise exception 'Room not found or not accessible';
  end if;

  if not exists (
    select 1 from public.participants p
    where p.room_id = p_room_id and p.auth_user_id = v_uid and p.role = 'LEADER'
  ) then
    raise exception 'Only the room leader can complete the room';
  end if;

  if v_room.status = 'COMPLETED' then
    return jsonb_build_object('roomId', p_room_id, 'roomStatus', 'COMPLETED');
  end if;

  if v_room.status not in ('LOCKED', 'SETTLING') then
    raise exception 'Room completion is only available after the bill is locked';
  end if;

  select count(*) into v_unsettled
  from public.participants p
  where p.room_id = p_room_id
    and p.role = 'MEMBER'
    and coalesce(p.final_payable_sen, 0) > 0
    and not exists (
      select 1 from public.payments pay
      where pay.room_id = p_room_id
        and pay.participant_id = p.id
        and pay.status = 'VERIFIED'
    );
  if v_unsettled > 0 then
    raise exception '% member(s) still have unverified payments', v_unsettled;
  end if;

  update public.rooms set status = 'COMPLETED', completed_at = now()
  where id = p_room_id;

  return jsonb_build_object('roomId', p_room_id, 'roomStatus', 'COMPLETED');
end;
$$;

revoke execute on function public.submit_payment(uuid, text) from public, anon;
revoke execute on function public.verify_payment(uuid, uuid) from public, anon;
revoke execute on function public.reject_payment(uuid, uuid, text) from public, anon;
revoke execute on function public.complete_room(uuid) from public, anon;
grant execute on function public.submit_payment(uuid, text) to authenticated;
grant execute on function public.verify_payment(uuid, uuid) to authenticated;
grant execute on function public.reject_payment(uuid, uuid, text) to authenticated;
grant execute on function public.complete_room(uuid) to authenticated;
