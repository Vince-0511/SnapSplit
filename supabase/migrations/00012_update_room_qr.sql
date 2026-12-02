-- ==========================================================================
-- Migration 00012: update_room_qr — leader-only QR path update
-- (Phase 6A. SECURITY DEFINER because rooms have no client UPDATE grants.)
-- Validates: auth.uid() identity, leader authorization, room in
-- LOCKED/SETTLING state, canonical room-qr path, uploaded object exists.
-- ==========================================================================

create or replace function public.update_room_qr(
  p_room_id uuid,
  p_qr_path text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms;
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
    raise exception 'Only the room leader can upload the QR image';
  end if;

  if v_room.status not in ('LOCKED', 'SETTLING') then
    raise exception 'QR upload is only available after the bill is locked';
  end if;

  -- Validate the canonical path and object existence
  if p_qr_path is not null then
    if p_qr_path !~ ('^room-qr/' || p_room_id::text ||
        '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp)$')
    then
      raise exception 'QR image path does not belong to this room';
    end if;
    if not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'room-qr'
        and o.name = substring(p_qr_path from length('room-qr/') + 1)
    ) then
      raise exception 'QR image was not found';
    end if;
  end if;

  update public.rooms set payment_qr_path = p_qr_path where id = p_room_id;
end;
$$;

revoke execute on function public.update_room_qr(uuid, text) from public, anon;
grant execute on function public.update_room_qr(uuid, text) to authenticated;
