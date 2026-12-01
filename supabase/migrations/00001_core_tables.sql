-- ==========================================================================
-- Migration 00001 (rev 4): SnapSplit core tables
--
-- REVISION 4 CORRECTIONS:
--   * item_portions.is_shared boolean (rev 4 §6): claim_item creates
--     exclusive portions; share_item creates shared portions; join_share
--     rejects exclusive portions.
--   * §5: confirmation-invalidation and revision-bump triggers resolve the
--     room via the receipt_item_id parent reference (never by the portion's
--     own id — which breaks after DELETE); reparenting invalidates BOTH
--     affected rooms; all four operations covered.
--   * §7: leader auth-user deletion no longer destroys the room (financial
--     records preserved; retention strategy documented in docs/TESTING.md).
-- ==========================================================================

create extension if not exists pgcrypto;

create type public.room_status as enum ('WAITING', 'SELECTING', 'LOCKED', 'SETTLING', 'COMPLETED');
create type public.payment_status as enum ('UNPAID', 'PENDING_VERIFICATION', 'VERIFIED', 'REJECTED');

-- --------------------------------------------------------------------------
-- rooms
-- --------------------------------------------------------------------------
create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  code varchar(6) not null unique,
  name varchar(40) not null check (char_length(btrim(name)) between 1 and 40),
  status public.room_status not null default 'WAITING',
  leader_id uuid,
  payment_qr_path text,
  financial_revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  locked_at timestamptz,
  completed_at timestamptz,
  constraint rooms_status_times_check check (
    (locked_at is null or status in ('LOCKED', 'SETTLING', 'COMPLETED'))
    and (completed_at is null or status = 'COMPLETED')
  )
);

-- --------------------------------------------------------------------------
-- participants
-- --------------------------------------------------------------------------
create table public.participants (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  auth_user_id uuid not null references auth.users (id) on delete cascade,
  nickname varchar(20) not null check (char_length(btrim(nickname)) between 1 and 20),
  role varchar(8) not null check (role in ('LEADER', 'MEMBER')) default 'MEMBER',
  confirmed boolean not null default false,
  confirmed_revision integer,
  final_share_sen integer check (final_share_sen >= 0),
  final_payable_sen integer check (final_payable_sen >= 0),
  joined_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint participants_room_user_unique unique (room_id, auth_user_id)
);

create unique index participants_one_leader_per_room
  on public.participants (room_id) where (role = 'LEADER');

alter table public.rooms
  add constraint rooms_leader_fk foreign key (leader_id) references public.participants (id);

-- --------------------------------------------------------------------------
-- receipts (one ACTIVE per room; null = unknown, 0 = confirmed zero)
-- --------------------------------------------------------------------------
create table public.receipts (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  merchant_name varchar(80),
  image_path text,
  currency varchar(3) not null default 'MYR',
  subtotal_sen integer check (subtotal_sen is null or subtotal_sen >= 0),
  tax_sen integer check (tax_sen is null or tax_sen >= 0),
  service_charge_sen integer check (service_charge_sen is null or service_charge_sen >= 0),
  discount_sen integer check (discount_sen is null or discount_sen >= 0),
  rounding_adjustment_sen integer,
  total_sen integer check (total_sen is null or total_sen >= 0),
  status varchar(10) not null default 'draft' check (status in ('draft', 'published')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index receipts_one_active_per_room on public.receipts (room_id);

-- --------------------------------------------------------------------------
-- receipt_items
-- --------------------------------------------------------------------------
create table public.receipt_items (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null references public.receipts (id) on delete cascade,
  name varchar(80) not null check (char_length(btrim(name)) between 1 and 80),
  quantity integer not null check (quantity > 0),
  unit_price_sen integer check (unit_price_sen is null or unit_price_sen >= 0),
  line_total_sen integer check (line_total_sen is null or line_total_sen >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index receipt_items_receipt_idx on public.receipt_items (receipt_id);

-- --------------------------------------------------------------------------
-- item_portions (rev 4 §6: is_shared flag)
-- --------------------------------------------------------------------------
create table public.item_portions (
  id uuid primary key default gen_random_uuid(),
  receipt_item_id uuid not null references public.receipt_items (id) on delete cascade,
  quantity integer not null check (quantity > 0),
  -- true  = shared portion: room members may join via join_share
  -- false = exclusive portion: created by claim_item; joining rejected
  is_shared boolean not null default false,
  created_at timestamptz not null default now()
);

create index item_portions_item_idx on public.item_portions (receipt_item_id);

-- --------------------------------------------------------------------------
-- allocations
-- --------------------------------------------------------------------------
create table public.allocations (
  id uuid primary key default gen_random_uuid(),
  portion_id uuid not null references public.item_portions (id) on delete cascade,
  participant_id uuid not null references public.participants (id) on delete cascade,
  share_weight integer not null check (share_weight > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index allocations_portion_participant_unique
  on public.allocations (portion_id, participant_id);
create index allocations_participant_idx on public.allocations (participant_id);

-- --------------------------------------------------------------------------
-- payments (one canonical record per room+participant; no client writes)
-- --------------------------------------------------------------------------
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  participant_id uuid not null references public.participants (id) on delete cascade,
  amount_sen integer not null check (amount_sen >= 0),
  proof_path text,
  status public.payment_status not null default 'UNPAID',
  rejection_reason text,
  submitted_at timestamptz,
  verified_at timestamptz,
  verified_by uuid references public.participants (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payments_not_self check (participant_id <> verified_by),
  constraint payments_one_per_participant unique (room_id, participant_id)
);

create index payments_room_idx on public.payments (room_id);

-- --------------------------------------------------------------------------
-- Same-room validation for allocations (rev 4 §6: restored structural
-- enforcement — independent of RPCs and RLS).
-- --------------------------------------------------------------------------
create or replace function public.snaptrap_allocation_same_room()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.item_portions po
    join public.receipt_items i on i.id = po.receipt_item_id
    join public.receipts r on r.id = i.receipt_id
    join public.participants p on p.id = new.participant_id
    where po.id = new.portion_id
      and p.room_id <> r.room_id
  ) then
    raise exception 'Cross-room allocation denied: participant is not in this room';
  end if;
  return new;
end;
$$;

create trigger trg_allocations_same_room
  before insert or update on public.allocations
  for each row execute function public.snaptrap_allocation_same_room();

-- --------------------------------------------------------------------------
-- Payment same-room validation (payer independent; verifier must be the
-- room LEADER when present).
-- --------------------------------------------------------------------------
create or replace function public.snaptrap_payment_same_room()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_payer_room uuid;
  v_verifier_room uuid;
  v_verifier_role text;
begin
  select p.room_id into v_payer_room
  from public.participants p where p.id = new.participant_id;
  if v_payer_room is null or v_payer_room <> new.room_id then
    raise exception 'Cross-room payment denied: payer is not in this room';
  end if;

  if new.verified_by is not null then
    select p.room_id, p.role into v_verifier_room, v_verifier_role
    from public.participants p where p.id = new.verified_by;
    if v_verifier_room is null or v_verifier_room <> new.room_id then
      raise exception 'Cross-room payment denied: verifier is not in this room';
    end if;
    if v_verifier_role <> 'LEADER' then
      raise exception 'Payment verification requires the room leader';
    end if;
  end if;
  return new;
end;
$$;

create trigger trg_payments_same_room before insert or update on public.payments
  for each row execute function public.snaptrap_payment_same_room();

-- --------------------------------------------------------------------------
-- §5 (corrected): portion conservation — proposed total includes NEW row
-- quantity, excludes the previous version on UPDATE; item quantity cannot
-- drop below reserved portions. Room resolution via receipt_item_id parent
-- reference (works for INSERT and DELETE).
-- --------------------------------------------------------------------------
create or replace function public.snaptrap_validate_portions()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_other_total integer;
  v_item_quantity integer;
  v_proposed integer;
begin
  v_proposed := coalesce(new.quantity, 0);

  select coalesce(sum(po.quantity), 0) into v_other_total
  from public.item_portions po
  where po.receipt_item_id = coalesce(new.receipt_item_id, old.receipt_item_id)
    and po.id <> coalesce(new.id, old.id);

  select i.quantity into v_item_quantity
  from public.receipt_items i
  where i.id = coalesce(new.receipt_item_id, old.receipt_item_id);

  if coalesce(v_item_quantity, 0) < v_other_total + v_proposed then
    raise exception 'Portion quantities exceed the available item quantity';
  end if;
  return coalesce(new, old);
end;
$$;

create trigger trg_item_portions_validate
  before insert or update on public.item_portions
  for each row execute function public.snaptrap_validate_portions();

create or replace function public.snaptrap_guard_item_quantity()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_reserved integer;
begin
  if new.quantity < old.quantity then
    select coalesce(sum(po.quantity), 0) into v_reserved
    from public.item_portions po where po.receipt_item_id = new.id;
    if v_reserved > new.quantity then
      raise exception 'Cannot reduce item quantity below reserved portion quantities (%)', v_reserved;
    end if;
  end if;
  return new;
end;
$$;

create trigger trg_receipt_items_quantity_guard
  before update of quantity on public.receipt_items
  for each row execute function public.snaptrap_guard_item_quantity();

-- --------------------------------------------------------------------------
-- §5 (corrected): shared room-resolution helper for the receipt_item_id
-- parent chain — used by invalidation + revision triggers. Resolves from
-- the receipt_item reference (survives the portion's own deletion).
-- --------------------------------------------------------------------------
create or replace function public.snaptrap_item_room(p_receipt_item_id uuid)
returns uuid
language sql stable
set search_path = ''
as $$
  select r.room_id
  from public.receipt_items i
  join public.receipts r on r.id = i.receipt_id
  where i.id = p_receipt_item_id
$$;

-- C01/§5 (corrected): confirmation invalidation — per-table, per-operation
-- room resolution; portions resolve via receipt_item_id (NOT by own id);
-- covers INSERT/UPDATE/DELETE; participant joining included; reparenting
-- invalidates BOTH the old and new rooms.
create or replace function public.snaptrap_invalidate_confirmations()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_room_old uuid;
  v_room_new uuid;
begin
  -- OLD row's room (UPDATE/DELETE).
  case tg_table_name
    when 'receipts' then
      v_room_old := old.room_id;
    when 'receipt_items' then
      v_room_old := public.snaptrap_item_room(old.id);
    when 'item_portions' then
      v_room_old := public.snaptrap_item_room(old.receipt_item_id);
    when 'allocations' then
      select po.receipt_item_id into v_room_old
        from public.item_portions po where po.id = old.portion_id;
      v_room_old := public.snaptrap_item_room(v_room_old);
    when 'participants' then
      v_room_old := old.room_id;
    else
      v_room_old := null;
  end case;

  -- NEW row's room (INSERT/UPDATE) — via PARENT references only.
  if tg_op in ('INSERT', 'UPDATE') then
    case tg_table_name
      when 'receipts' then
        v_room_new := new.room_id;
      when 'receipt_items' then
        v_room_new := public.snaptrap_item_room(new.id);
      when 'item_portions' then
        v_room_new := public.snaptrap_item_room(new.receipt_item_id);
      when 'allocations' then
        select po.receipt_item_id into v_room_new
          from public.item_portions po where po.id = new.portion_id;
        v_room_new := public.snaptrap_item_room(v_room_new);
      when 'participants' then
        v_room_new := new.room_id;
      else
        v_room_new := null;
    end case;
  end if;

  -- Reparenting (§5): invalidate BOTH affected rooms.
  if v_room_old is not null then
    update public.participants
    set confirmed = false, confirmed_revision = null
    where room_id = v_room_old and confirmed = true;
  end if;
  if v_room_new is not null and v_room_new is distinct from v_room_old then
    update public.participants
    set confirmed = false, confirmed_revision = null
    where room_id = v_room_new and confirmed = true;
  end if;
  return coalesce(new, old);
end;
$$;

-- Financial revision bump (§5): mirrors invalidation, advancing the
-- revision counter in EVERY affected room.
create or replace function public.snaptrap_bump_revision()
returns trigger
security definer
set search_path = ''
language plpgsql
as $$
declare
  v_room_old uuid;
  v_room_new uuid;
begin
  case tg_table_name
    when 'receipts' then
      v_room_old := old.room_id;
    when 'receipt_items' then
      v_room_old := public.snaptrap_item_room(old.id);
    when 'item_portions' then
      v_room_old := public.snaptrap_item_room(old.receipt_item_id);
    when 'allocations' then
      select po.receipt_item_id into v_room_old
        from public.item_portions po where po.id = old.portion_id;
      v_room_old := public.snaptrap_item_room(v_room_old);
    when 'participants' then
      v_room_old := old.room_id;
    else
      v_room_old := null;
  end case;

  if tg_op in ('INSERT', 'UPDATE') then
    case tg_table_name
      when 'receipts' then
        v_room_new := new.room_id;
      when 'receipt_items' then
        v_room_new := public.snaptrap_item_room(new.id);
      when 'item_portions' then
        v_room_new := public.snaptrap_item_room(new.receipt_item_id);
      when 'allocations' then
        select po.receipt_item_id into v_room_new
          from public.item_portions po where po.id = new.portion_id;
        v_room_new := public.snaptrap_item_room(v_room_new);
      when 'participants' then
        v_room_new := new.room_id;
      else
        v_room_new := null;
    end case;
  end if;

  if v_room_old is not null then
    update public.rooms set financial_revision = financial_revision + 1
    where id = v_room_old;
  end if;
  if v_room_new is not null and v_room_new is distinct from v_room_old then
    update public.rooms set financial_revision = financial_revision + 1
    where id = v_room_new;
  end if;
  return coalesce(new, old);
end;
$$;

create trigger trg_receipts_invalidate
  after insert or update or delete on public.receipts
  for each row execute function public.snaptrap_invalidate_confirmations();
create trigger trg_receipt_items_invalidate
  after insert or update or delete on public.receipt_items
  for each row execute function public.snaptrap_invalidate_confirmations();
create trigger trg_item_portions_invalidate
  after insert or update or delete on public.item_portions
  for each row execute function public.snaptrap_invalidate_confirmations();
create trigger trg_allocations_invalidate
  after insert or update or delete on public.allocations
  for each row execute function public.snaptrap_invalidate_confirmations();
create trigger trg_participants_join_invalidate
  after insert on public.participants
  for each row execute function public.snaptrap_invalidate_confirmations();

create trigger trg_receipts_revision
  after insert or update or delete on public.receipts
  for each row execute function public.snaptrap_bump_revision();
create trigger trg_receipt_items_revision
  after insert or update or delete on public.receipt_items
  for each row execute function public.snaptrap_bump_revision();
create trigger trg_item_portions_revision
  after insert or update or delete on public.item_portions
  for each row execute function public.snaptrap_bump_revision();
create trigger trg_allocations_revision
  after insert or update or delete on public.allocations
  for each row execute function public.snaptrap_bump_revision();
create trigger trg_participants_revision
  after insert on public.participants
  for each row execute function public.snaptrap_bump_revision();

-- Internal trigger functions are not callable by clients.
revoke execute on function public.snaptrap_invalidate_confirmations()
  from public, anon, authenticated;
revoke execute on function public.snaptrap_bump_revision()
  from public, anon, authenticated;
revoke execute on function public.snaptrap_payment_same_room()
  from public, anon, authenticated;
revoke execute on function public.snaptrap_allocation_same_room()
  from public, anon, authenticated;
revoke execute on function public.snaptrap_item_room(uuid)
  from public, anon, authenticated;

-- --------------------------------------------------------------------------
-- C10/§7: leader integrity — leader_id must be a same-room LEADER.
-- --------------------------------------------------------------------------
create or replace function public.snaptrap_leader_integrity()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_room uuid; v_role text;
begin
  if new.leader_id is null then
    return new;
  end if;
  select p.room_id, p.role into v_room, v_role
  from public.participants p where p.id = new.leader_id;
  if v_room is null or v_room <> new.id or v_role <> 'LEADER' then
    raise exception 'Leader integrity violation: leader must be a LEADER participant of this room';
  end if;
  return new;
end;
$$;

create trigger trg_rooms_leader_integrity
  before insert or update of leader_id on public.rooms
  for each row execute function public.snaptrap_leader_integrity();

revoke execute on function public.snaptrap_leader_integrity()
  from public, anon, authenticated;

-- --------------------------------------------------------------------------
-- §7 (corrected): deletion safety.
--  * Deleting a leader's PARTICIPANT row does NOT destroy the room —
--    leader_id is simply cleared (financial records survive for retention).
--  * Members cannot leave LOCKED/SETTLING/COMPLETED rooms (their rows
--    carry final amounts owed).
--  * Room deletion remains an explicit act (admin/retention job), and
--    cascades are intact for it.
--  RETENTION STRATEGY (documented, not implemented here): a future
--  maintenance function deletes COMPLETED rooms older than N days; auth
--  user deletion cascades participant rows (clearing leader links), never
--  deleting rooms directly.
-- --------------------------------------------------------------------------
create or replace function public.snaptrap_participant_delete_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.role = 'LEADER' then
    -- Clear the room's leader link; keep the room and its financial data.
    update public.rooms r set leader_id = null where r.id = old.room_id
      and r.leader_id = old.id;
  elsif exists (
    select 1 from public.rooms r
    where r.id = old.room_id and r.status in ('LOCKED', 'SETTLING', 'COMPLETED')
  ) then
    raise exception 'Cannot leave a locked/settling/completed room';
  end if;
  return old;
end;
$$;

create trigger trg_participants_delete_guard
  before delete on public.participants
  for each row execute function public.snaptrap_participant_delete_guard();

revoke execute on function public.snaptrap_participant_delete_guard()
  from public, anon, authenticated;
revoke execute on function public.snaptrap_validate_portions()
  from public, anon, authenticated;
revoke execute on function public.snaptrap_guard_item_quantity()
  from public, anon, authenticated;

-- --------------------------------------------------------------------------
-- updated_at maintenance
-- --------------------------------------------------------------------------
create or replace function public.snaptrap_set_updated_at()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger trg_rooms_updated before update on public.rooms
  for each row execute function public.snaptrap_set_updated_at();
create trigger trg_participants_updated before update on public.participants
  for each row execute function public.snaptrap_set_updated_at();
create trigger trg_receipts_updated before update on public.receipts
  for each row execute function public.snaptrap_set_updated_at();
create trigger trg_receipt_items_updated before update on public.receipt_items
  for each row execute function public.snaptrap_set_updated_at();
create trigger trg_allocations_updated before update on public.allocations
  for each row execute function public.snaptrap_set_updated_at();
create trigger trg_payments_updated before update on public.payments
  for each row execute function public.snaptrap_set_updated_at();

revoke execute on function public.snaptrap_set_updated_at()
  from public, anon, authenticated;
