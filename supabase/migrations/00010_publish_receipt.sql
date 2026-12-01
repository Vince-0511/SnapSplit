-- ==========================================================================
-- R05/B01: published-image integrity — SIMPLIFIED STORAGE MODEL (MVP).
-- The earlier per-object ALLOW policies were replaced: ALLOW policies cannot
-- deny anything, so instead ALL client-side DELETE and UPDATE on receipts-
-- bucket objects are withdrawn (see revocations below). Receipt images are
-- immutable for every client — including leaders — for the MVP.
--
-- Authorized operations that remain: INSERT (leader upload) and SELECT
--   (room members) via the 00004 policies, unchanged.
-- Concurrency note: Storage operations are NOT serialized by room advisory
-- locks. Immutability is enforced structurally (no client write path exists)
-- rather than by advisory locking.
-- Unused receipt images (replaced drafts, failed scans) may remain in
-- Storage until explicitly authorized maintenance.
-- ==========================================================
-- 1. STORAGE: receipt-specific restrictive RLS policies. No global
-- revocation — QR and payment-proof permissions are preserved. Receipt
-- images get explicit DENY-equivalent behaviour: restrictive policies that
-- exclude DELETE and UPDATE for all clients (receipt images are immutable
-- once uploaded; replacing = new object with a fresh UUID path).
-- UPDATE checks BOTH USING and WITH CHECK so an object cannot be moved into
-- or out of the receipts bucket via an update.
-- ==========================================================

-- No DELETE policy exists for the receipts bucket → DELETE denied for all
-- clients (RLS default-deny). Explicitly stated as restrictive policies:

create policy receipts_no_delete on storage.objects
  for delete to authenticated, anon
  using (
    bucket_id = 'receipts'
    and false  -- restrictive: no client may delete receipt images
  );

create policy receipts_no_update on storage.objects
  for update to authenticated, anon
  using (
    bucket_id = 'receipts'
    and false  -- restrictive: objects cannot be modified...
  )
  with check (
    bucket_id = 'receipts'
    and false  -- ...nor moved into/out of the receipts bucket
  );

-- Permissive policies on OTHER buckets (room-qr delete/update, payment-
-- proof insert/select) are defined in 00004 and remain untouched.

-- ==========================================================
-- publish_receipt
-- ==========================================================================
create or replace function public.publish_receipt(
  p_room_id uuid,
  p_receipt jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms;
  v_merchant text;
  v_image_path text;
  v_subtotal bigint;
  v_tax bigint;
  v_service bigint;
  v_discount bigint;
  v_rounding bigint;
  v_total bigint;
  v_item jsonb;
  v_item_name text;
  v_item_qty bigint;
  v_item_unit bigint;
  v_item_line bigint;
  v_line_sum bigint := 0;
  v_receipt_id uuid;
  v_items_out jsonb := '[]'::jsonb;
begin
  -- ========== C01: room advisory lock FIRST ==========
  perform pg_advisory_xact_lock(hashtextextended(p_room_id::text, 0));

  -- ========== Authentication ==========
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  -- ========== Authorization + state under the lock ==========
  select r.* into v_room from public.rooms r where r.id = p_room_id;
  if not found then
    raise exception 'Room not found or not accessible';
  end if;

  if not exists (
    select 1 from public.participants p
    where p.room_id = p_room_id
      and p.auth_user_id = v_uid
      and p.role = 'LEADER'
  ) then
    raise exception 'Only the room leader can publish the receipt';
  end if;

  if v_room.status not in ('WAITING', 'SELECTING') then
    raise exception 'Receipt scanning is not available for this room';
  end if;

  if exists (
    select 1 from public.receipts
    where room_id = p_room_id and status = 'published'
  ) then
    raise exception 'A receipt has already been published for this room';
  end if;

  -- ========== R02: payload object + null-tolerant string fields ==========
  if p_receipt is null or jsonb_typeof(p_receipt) <> 'object' then
    raise exception 'Invalid request body';
  end if;
  if not (p_receipt ? 'items')
     or jsonb_typeof(p_receipt->'items') is distinct from 'array' then
    raise exception 'An items array is required';
  end if;
  if jsonb_array_length(p_receipt->'items') < 1
     or jsonb_array_length(p_receipt->'items') > 100 then
    raise exception 'Receipts require between 1 and 100 items';
  end if;

  -- currency: required string, MYR only.
  if (p_receipt -> 'currency') is null
     or jsonb_typeof(p_receipt -> 'currency') is distinct from 'string'
     or p_receipt ->> 'currency' <> 'MYR' then
    raise exception 'Unsupported currency. SnapSplit supports Malaysian Ringgit (MYR) only';
  end if;

  -- B02/3: merchantName — absent (jsonb_typeof → SQL NULL), explicit JSON
  -- null, or string (≤80 chars); every other JSON type rejected.
  if jsonb_typeof(p_receipt -> 'merchantName') = 'string' then
    v_merchant := nullif(btrim(p_receipt ->> 'merchantName'), '');
  elsif jsonb_typeof(p_receipt -> 'merchantName') = 'null'
        or (p_receipt -> 'merchantName') is null then
    v_merchant := null; -- explicit null or absent: accepted
  else
    raise exception 'merchantName must be a string or null';
  end if;
  if v_merchant is not null and char_length(v_merchant) > 80 then
    raise exception 'Merchant name is limited to 80 characters';
  end if;

  -- B02/3: imagePath — absent (SQL NULL), explicit JSON null, or string;
  -- every other JSON type rejected.
  if jsonb_typeof(p_receipt -> 'imagePath') = 'string' then
    v_image_path := p_receipt ->> 'imagePath';
  elsif jsonb_typeof(p_receipt -> 'imagePath') = 'null'
        or (p_receipt -> 'imagePath') is null then
    v_image_path := null; -- explicit null or absent: accepted
  else
    raise exception 'imagePath must be a string or null';
  end if;
  if v_image_path is not null then
    if v_image_path !~ ('^receipts/' || p_room_id::text ||
        '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp)$')
    then
      raise exception 'Receipt image does not belong to this room';
    end if;
    if not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'receipts'
        and o.name = substring(v_image_path from length('receipts/') + 1)
    ) then
      raise exception 'Receipt image was not found';
    end if;
  end if;

  -- ========== R01: all six amounts REQUIRED (null/missing rejected) ======
  v_subtotal := public.snaptrap_json_sen(p_receipt, 'subtotalSen'::text, false);
  if v_subtotal is null then
    raise exception 'subtotalSen is required';
  end if;
  v_tax := public.snaptrap_json_sen(p_receipt, 'taxSen'::text, false);
  if v_tax is null then
    raise exception 'taxSen is required (use 0 for explicitly absent tax)';
  end if;
  v_service := public.snaptrap_json_sen(p_receipt, 'serviceChargeSen'::text, false);
  if v_service is null then
    raise exception 'serviceChargeSen is required (use 0 for explicitly absent service charge)';
  end if;
  v_discount := public.snaptrap_json_sen(p_receipt, 'discountSen'::text, false);
  if v_discount is null then
    raise exception 'discountSen is required (use 0 for explicitly absent discount)';
  end if;
  v_rounding := public.snaptrap_json_sen(p_receipt, 'roundingAdjustmentSen'::text, true);
  if v_rounding is null then
    raise exception 'roundingAdjustmentSen is required (use 0 when the receipt shows no rounding)';
  end if;
  v_total := public.snaptrap_json_sen(p_receipt, 'totalSen'::text, false);
  if v_total is null then
    raise exception 'totalSen is required';
  end if;

  -- ========== Strict item validation (R01) ================================
  for v_item in select * from jsonb_array_elements(p_receipt -> 'items') loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'Every item must be an object';
    end if;
    if (v_item -> 'name') is null
       or jsonb_typeof(v_item -> 'name') is distinct from 'string' then
      raise exception 'Every item needs a name';
    end if;
    v_item_name := btrim(v_item ->> 'name');
    if v_item_name = '' or char_length(v_item_name) > 80 then
      raise exception 'Item names must be 1-80 characters';
    end if;

    v_item_qty := public.snaptrap_json_sen(v_item, 'quantity'::text, false);
    if v_item_qty is null then
      raise exception 'Every item requires an explicit quantity';
    end if;
    if v_item_qty < 1 or v_item_qty > 1000 then
      raise exception 'Item quantity must be a whole number between 1 and 1000';
    end if;

    v_item_unit := public.snaptrap_json_sen(v_item, 'unitPriceSen'::text, false);
    if v_item_unit is null then
      raise exception 'Every item requires an explicit unit price (use 0 for genuinely free items)';
    end if;

    v_item_line := public.snaptrap_json_sen(v_item, 'lineTotalSen'::text, false);
    if v_item_line is null then
      raise exception 'Every item requires an explicit line total';
    end if;

    -- B07: direct bigint range check (monetary limit parity — the helper
    -- is NOT used here; 00003's applied signature is untouched).
    v_line_sum := v_line_sum + v_item_line;
    if v_line_sum > 2000000000 or v_line_sum < -2000000000 then
      raise exception 'Item totals are too large';
    end if;

    v_items_out := v_items_out || jsonb_build_object(
      'name', v_item_name,
      'quantity', v_item_qty::integer,
      'unitPriceSen', v_item_unit::integer,
      'lineTotalSen', v_item_line::integer
    );
  end loop;

  -- ========== Exact reconciliation (bigint, 0-sen tolerance) ==============
  if v_line_sum <> v_subtotal then
    raise exception 'Item lines and the printed subtotal do not match — reconcile before publishing';
  end if;
  if v_subtotal + v_tax + v_service - v_discount + v_rounding <> v_total then
    raise exception 'Calculated total does not match the printed total — reconcile before publishing';
  end if;
  if v_total < 0 then
    raise exception 'The receipt total cannot be negative';
  end if;

  -- ========== R08: atomic persistence + real row readback =================
  insert into public.receipts
    (room_id, merchant_name, image_path, currency, status,
     subtotal_sen, tax_sen, service_charge_sen, discount_sen,
     rounding_adjustment_sen, total_sen)
  values
    (p_room_id, v_merchant, v_image_path, 'MYR', 'published',
     v_subtotal::integer, v_tax::integer, v_service::integer,
     v_discount::integer, v_rounding::integer, v_total::integer)
  returning id into v_receipt_id;

  -- 4: insert from the NORMALIZED validated items (v_items_out), not the
  -- original payload — normalized names and validated integer amounts.
  insert into public.receipt_items (receipt_id, name, quantity, unit_price_sen, line_total_sen)
  select
    v_receipt_id,
    (ni ->> 'name'),
    (ni ->> 'quantity')::integer,
    (ni ->> 'unitPriceSen')::integer,
    (ni ->> 'lineTotalSen')::integer
  from jsonb_array_elements(v_items_out) as a(ni);

  update public.rooms set status = 'SELECTING' where id = p_room_id;

  -- R08: return the ACTUAL persisted rows (stable DB-generated item ids).
  return jsonb_build_object(
    'receiptId', v_receipt_id,
    'roomId', p_room_id,
    'merchantName', v_merchant,
    'imagePath', v_image_path,
    'currency', 'MYR',
    'status', 'published',
    'subtotalSen', v_subtotal::integer,
    'taxSen', v_tax::integer,
    'serviceChargeSen', v_service::integer,
    'discountSen', v_discount::integer,
    'roundingAdjustmentSen', v_rounding::integer,
    'totalSen', v_total::integer,
    'items', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', ri.id,
        'name', ri.name,
        'quantity', ri.quantity,
        'unitPriceSen', ri.unit_price_sen,
        'lineTotalSen', ri.line_total_sen
      ) order by ri.created_at), '[]'::jsonb)
      from public.receipt_items ri
      where ri.receipt_id = v_receipt_id
    )
  );
end;
$$;

revoke execute on function public.publish_receipt(uuid, jsonb)
  from public, anon;
grant execute on function public.publish_receipt(uuid, jsonb) to authenticated;
