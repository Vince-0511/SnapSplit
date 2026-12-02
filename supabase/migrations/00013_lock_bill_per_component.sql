-- 00013: forward migration consolidating the Phase 5B financial-calculation
-- correction. The committed 00011 (lump-sum adjustment distribution) stays
-- as-is in history; this migration replaces lock_bill with the corrected
-- per-component algorithm verified on the sandbox.
--
-- Bugs corrected (see docs/phase5b-lock-bill-fix.md):
--   B1: adjustments were lump-summed with the remainder forced into rounding;
--       each component (tax, service charge, discount, rounding) is now
--       allocated independently via floor + largest-remainder with
--       participant-ID ascending tie-break.
--   B2: stale table aliases (po./a.) referenced outside their join scope
--       caused every lock to fail with 42P01; weights now read from the
--       allocation loop record.
--   B3: jsonb_set with a two-element path does not create intermediate
--       objects, silently dropping every component adjustment; component
--       keys are now flat ("pid:component").
--
-- Also records snaptrap_json_sen (jsonb sen-field parser used by
-- publish_receipt) in migration history: it was previously created on the
-- sandbox by direct SQL apply.

create or replace function public.snaptrap_json_sen(
  p_payload jsonb,
  p_key text,
  p_allow_negative boolean
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_raw jsonb;
  v_num numeric;
  v_sen bigint;
begin
  v_raw := p_payload -> p_key;
  if v_raw is null or jsonb_typeof(v_raw) = 'null' then
    return null;
  end if;
  if jsonb_typeof(v_raw) <> 'number' then
    raise exception '% must be a number', p_key;
  end if;
  v_num := (v_raw #>> '{}')::numeric;
  if v_num <> floor(v_num) then
    raise exception '% must be a whole number of sen (no decimals)', p_key;
  end if;
  if v_num > 2147483647 or v_num < -2147483648 then
    raise exception '% is out of range', p_key;
  end if;
  v_sen := v_num::bigint;
  if not p_allow_negative and v_sen < 0 then
    raise exception '% must be non-negative', p_key;
  end if;
  if v_sen > 2000000000 or v_sen < -2000000000 then
    raise exception '% is outside the supported monetary range', p_key;
  end if;
  return v_sen;
end;
$$;

create or replace function public.lock_bill(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$

declare
  v_uid uuid := auth.uid();
  v_room public.rooms;
  v_receipt public.receipts;
  v_adjust_total bigint;
  v_part record;
  v_item record;
  v_alloc record;
  v_entry record;
  v_p record;
  v_pid uuid;
  v_participant_ids uuid[] := '{}';
  v_food_subtotal jsonb := '{}'::jsonb;
  v_food_total bigint := 0;
  v_food_item jsonb := '{}'::jsonb;
  v_line_sum_by_item jsonb := '{}'::jsonb;
  v_missing_confirmations integer := 0;
  v_share bigint;
  v_payable bigint;
  v_total_distributed bigint := 0;
  v_shares_out jsonb := '[]'::jsonb;
  v_component_adj jsonb := '{}'::jsonb;
  v_base_adj jsonb := '{}'::jsonb;
  v_fracs jsonb := '{}'::jsonb;
  v_sum bigint;
  v_leftover bigint;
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
    raise exception 'Only the room leader can lock the bill';
  end if;

  if v_room.status <> 'SELECTING' then
    raise exception 'Bill locking is only available while the room is selecting';
  end if;

  select r.* into v_receipt from public.receipts r
  where r.room_id = p_room_id and r.status = 'published';
  if not found then
    raise exception 'No published receipt exists for this room';
  end if;

  select count(*) into v_missing_confirmations
  from public.participants p
  where p.room_id = p_room_id
    and p.role = 'MEMBER'
    and (p.confirmed = false or p.confirmed_revision is distinct from v_room.financial_revision);
  if v_missing_confirmations > 0 then
    raise exception '% member(s) have not confirmed the current allocation', v_missing_confirmations;
  end if;

  for v_part in
    select p.id from public.participants p
    where p.room_id = p_room_id
    order by p.id
  loop
    v_participant_ids := array_append(v_participant_ids, v_part.id);
    v_food_subtotal := jsonb_set(v_food_subtotal, array[v_part.id::text], to_jsonb(0::bigint));
  end loop;

  for v_item in
    select i.id, i.line_total_sen, i.quantity, i.name
    from public.receipt_items i
    where i.receipt_id = v_receipt.id
    order by i.created_at
  loop
    declare
      v_weights jsonb := '{}'::jsonb;
      v_total_weight bigint := 0;
      v_base_shares jsonb := '{}'::jsonb;
      v_fracs jsonb := '{}'::jsonb;
      v_sum bigint;
      v_leftover bigint;
      v_portion_sum bigint;
    begin
      for v_alloc in
        select a.participant_id, a.share_weight, po.quantity, po.is_shared
        from public.allocations a
        join public.item_portions po on po.id = a.portion_id
        where po.receipt_item_id = v_item.id
      loop
        declare
          v_w bigint := case when v_alloc.is_shared then v_alloc.share_weight else v_alloc.quantity end;
        begin
          if v_w <= 0 then
            raise exception 'Invalid allocation weight for item %', v_item.id;
          end if;
          v_weights := jsonb_set(v_weights, array[v_alloc.participant_id::text],
            to_jsonb(coalesce((v_weights ->> v_alloc.participant_id::text)::bigint, 0) + v_w));
          v_total_weight := v_total_weight + v_w;
        end;
      end loop;

      select coalesce(sum(po.quantity), 0) into v_portion_sum
      from public.item_portions po
      where po.receipt_item_id = v_item.id;

      if v_portion_sum <> v_item.quantity then
        raise exception 'Item "%" is not fully allocated (allocated % of %)',
          v_item.name, v_portion_sum, v_item.quantity;
      end if;

      if v_total_weight <= 0 then
        raise exception 'Item "%" has no allocations', v_item.name;
      end if;

      for v_entry in
        select key as pid, (value::text)::bigint as w
        from jsonb_each(v_weights)
        order by key
      loop
        declare
          v_uuid uuid := (v_entry.pid)::uuid;
          v_share bigint := floor((v_item.line_total_sen::numeric * v_entry.w) / v_total_weight)::bigint;
          v_frac numeric := (v_item.line_total_sen::numeric * v_entry.w) / v_total_weight - v_share;
        begin
          v_base_shares := jsonb_set(v_base_shares, array[v_uuid::text], to_jsonb(v_share));
          v_fracs := jsonb_set(v_fracs, array[v_uuid::text], to_jsonb(v_frac));
        end;
      end loop;

      v_sum := (select coalesce(sum((v_base_shares ->> key)::bigint), 0) from jsonb_each(v_base_shares));
      v_leftover := v_item.line_total_sen - v_sum;

      for v_p in
        select key as pid, (value::text)::numeric as frac
        from jsonb_each(v_fracs)
        order by (value::text)::numeric desc, key asc
      loop
        exit when v_leftover <= 0;
        v_base_shares := jsonb_set(v_base_shares, array[v_p.pid],
          to_jsonb((v_base_shares ->> v_p.pid)::bigint + 1));
        v_leftover := v_leftover - 1;
      end loop;
      for v_p in select key as pid from jsonb_each(v_base_shares) order by key asc
      loop
        exit when v_leftover <= 0;
        v_base_shares := jsonb_set(v_base_shares, array[v_p.pid],
          to_jsonb((v_base_shares ->> v_p.pid)::bigint + 1));
        v_leftover := v_leftover - 1;
      end loop;

      -- Apply to food subtotals
      for v_entry in select key as pid, value as sen from jsonb_each(v_base_shares) loop
        declare
          v_uuid uuid := (v_entry.pid)::uuid;
          v_sen bigint := v_entry.sen::bigint;
        begin
          v_food_subtotal := jsonb_set(v_food_subtotal, array[v_uuid::text],
            to_jsonb((v_food_subtotal ->> v_uuid::text)::bigint + v_sen));
          v_food_total := v_food_total + v_sen;
        end;
      end loop;

      -- Conservation per item
      declare
        v_item_alloc_sum bigint := (
          select coalesce(sum((v_base_shares ->> key)::bigint), 0)
          from jsonb_each(v_base_shares)
        );
      begin
        if v_item_alloc_sum <> v_item.line_total_sen then
          raise exception 'Item "%" allocation does not conserve the line total', v_item.name;
        end if;
      end;
    end;
  end loop;

  if v_food_total <> v_receipt.subtotal_sen then
    raise exception 'Food allocations sum to % but the receipt subtotal is %',
      v_food_total, v_receipt.subtotal_sen;
  end if;

  -- Distribute receipt-level adjustments INDEPENDENTLY per component.
  -- Each adjustment uses proportional allocation with largest-remainder
  -- (participant-id tie-break). This matches owner expectations.
  -- Results stored in v_component_adj: pid -> {tax, service, discount, rounding}

  begin
    -- Helper function: allocate v_amount across participants proportionally
    -- to food subtotal using largest-remainder. Returns jsonb pid -> sen.
    -- Since PL/pgSQL doesn't support closures, we inline the logic for each
    -- of the 4 components.
    
    -- TAX allocation
    declare
      v_bases jsonb := '{}'::jsonb;
      v_fracs jsonb := '{}'::jsonb;
      v_sum bigint;
      v_left bigint;
      v_entry record;
      v_p record;
      v_pid uuid;
    begin
      for v_p in select key as pid, (value::text)::bigint as food from jsonb_each(v_food_subtotal) loop
        if v_food_total = 0 then
          v_bases := jsonb_set(v_bases, array[v_p.pid], to_jsonb(0::bigint));
          v_fracs := jsonb_set(v_fracs, array[v_p.pid], to_jsonb(0::numeric));
        else
          declare
            v_exact numeric := (v_receipt.tax_sen::numeric * v_p.food) / v_food_total;
          begin
            v_bases := jsonb_set(v_bases, array[v_p.pid], to_jsonb(floor(v_exact)::bigint));
            v_fracs := jsonb_set(v_fracs, array[v_p.pid], to_jsonb(v_exact - floor(v_exact)));
          end;
        end if;
      end loop;
      v_sum := (select coalesce(sum((v_bases ->> key)::bigint), 0) from jsonb_each(v_bases));
      v_left := v_receipt.tax_sen - v_sum;
      for v_p in select key as pid, (value::text)::numeric as frac from jsonb_each(v_fracs)
        order by (value::text)::numeric desc, key asc
      loop
        exit when v_left <= 0;
        v_bases := jsonb_set(v_bases, array[v_p.pid], to_jsonb((v_bases ->> v_p.pid)::bigint + 1));
        v_left := v_left - 1;
      end loop;
      for v_p in select key as pid from jsonb_each(v_bases) order by key asc loop
        exit when v_left <= 0;
        v_bases := jsonb_set(v_bases, array[v_p.pid], to_jsonb((v_bases ->> v_p.pid)::bigint + 1));
        v_left := v_left - 1;
      end loop;
      for v_entry in select key as pid, value as sen from jsonb_each(v_bases) loop
        v_component_adj := jsonb_set(v_component_adj,
          array[v_entry.pid || ':tax'], to_jsonb(v_entry.sen::bigint));
      end loop;
    end;

    -- SERVICE CHARGE allocation
    declare
      v_bases jsonb := '{}'::jsonb;
      v_fracs jsonb := '{}'::jsonb;
      v_sum bigint;
      v_left bigint;
      v_entry record;
      v_p record;
    begin
      for v_p in select key as pid, (value::text)::bigint as food from jsonb_each(v_food_subtotal) loop
        if v_food_total = 0 then
          v_bases := jsonb_set(v_bases, array[v_p.pid], to_jsonb(0::bigint));
        else
          declare
            v_exact numeric := (v_receipt.service_charge_sen::numeric * v_p.food) / v_food_total;
          begin
            v_bases := jsonb_set(v_bases, array[v_p.pid], to_jsonb(floor(v_exact)::bigint));
            v_fracs := jsonb_set(v_fracs, array[v_p.pid], to_jsonb(v_exact - floor(v_exact)));
          end;
        end if;
      end loop;
      v_sum := (select coalesce(sum((v_bases ->> key)::bigint), 0) from jsonb_each(v_bases));
      v_left := v_receipt.service_charge_sen - v_sum;
      for v_p in select key as pid, (value::text)::numeric as frac from jsonb_each(v_fracs)
        order by (value::text)::numeric desc, key asc
      loop
        exit when v_left <= 0;
        v_bases := jsonb_set(v_bases, array[v_p.pid], to_jsonb((v_bases ->> v_p.pid)::bigint + 1));
        v_left := v_left - 1;
      end loop;
      for v_p in select key as pid from jsonb_each(v_bases) order by key asc loop
        exit when v_left <= 0;
        v_bases := jsonb_set(v_bases, array[v_p.pid], to_jsonb((v_bases ->> v_p.pid)::bigint + 1));
        v_left := v_left - 1;
      end loop;
      for v_entry in select key as pid, value as sen from jsonb_each(v_bases) loop
        v_component_adj := jsonb_set(v_component_adj,
          array[v_entry.pid || ':service'], to_jsonb(v_entry.sen::bigint));
      end loop;
    end;

    -- DISCOUNT allocation (stored positive, subtracted later)
    declare
      v_bases jsonb := '{}'::jsonb;
      v_fracs jsonb := '{}'::jsonb;
      v_sum bigint;
      v_left bigint;
      v_entry record;
      v_p record;
    begin
      for v_p in select key as pid, (value::text)::bigint as food from jsonb_each(v_food_subtotal) loop
        if v_food_total = 0 then
          v_bases := jsonb_set(v_bases, array[v_p.pid], to_jsonb(0::bigint));
        else
          declare
            v_exact numeric := (v_receipt.discount_sen::numeric * v_p.food) / v_food_total;
          begin
            v_bases := jsonb_set(v_bases, array[v_p.pid], to_jsonb(floor(v_exact)::bigint));
            v_fracs := jsonb_set(v_fracs, array[v_p.pid], to_jsonb(v_exact - floor(v_exact)));
          end;
        end if;
      end loop;
      v_sum := (select coalesce(sum((v_bases ->> key)::bigint), 0) from jsonb_each(v_bases));
      v_left := v_receipt.discount_sen - v_sum;
      for v_p in select key as pid, (value::text)::numeric as frac from jsonb_each(v_fracs)
        order by (value::text)::numeric desc, key asc
      loop
        exit when v_left <= 0;
        v_bases := jsonb_set(v_bases, array[v_p.pid], to_jsonb((v_bases ->> v_p.pid)::bigint + 1));
        v_left := v_left - 1;
      end loop;
      for v_p in select key as pid from jsonb_each(v_bases) order by key asc loop
        exit when v_left <= 0;
        v_bases := jsonb_set(v_bases, array[v_p.pid], to_jsonb((v_bases ->> v_p.pid)::bigint + 1));
        v_left := v_left - 1;
      end loop;
      for v_entry in select key as pid, value as sen from jsonb_each(v_bases) loop
        v_component_adj := jsonb_set(v_component_adj,
          array[v_entry.pid || ':discount'], to_jsonb(v_entry.sen::bigint));
      end loop;
    end;

    -- ROUNDING allocation (signed)
    declare
      v_bases jsonb := '{}'::jsonb;
      v_fracs jsonb := '{}'::jsonb;
      v_sum bigint;
      v_left bigint;
      v_entry record;
      v_p record;
    begin
      for v_p in select key as pid, (value::text)::bigint as food from jsonb_each(v_food_subtotal) loop
        if v_food_total = 0 then
          v_bases := jsonb_set(v_bases, array[v_p.pid], to_jsonb(0::bigint));
        else
          declare
            v_exact numeric := (v_receipt.rounding_adjustment_sen::numeric * v_p.food) / v_food_total;
          begin
            v_bases := jsonb_set(v_bases, array[v_p.pid], to_jsonb(floor(v_exact)::bigint));
            v_fracs := jsonb_set(v_fracs, array[v_p.pid], to_jsonb(v_exact - floor(v_exact)));
          end;
        end if;
      end loop;
      v_sum := (select coalesce(sum((v_bases ->> key)::bigint), 0) from jsonb_each(v_bases));
      v_left := v_receipt.rounding_adjustment_sen - v_sum;
      for v_p in select key as pid, (value::text)::numeric as frac from jsonb_each(v_fracs)
        order by (value::text)::numeric desc, key asc
      loop
        exit when v_left <= 0;
        v_bases := jsonb_set(v_bases, array[v_p.pid], to_jsonb((v_bases ->> v_p.pid)::bigint + 1));
        v_left := v_left - 1;
      end loop;
      for v_p in select key as pid from jsonb_each(v_bases) order by key asc loop
        exit when v_left <= 0;
        v_bases := jsonb_set(v_bases, array[v_p.pid], to_jsonb((v_bases ->> v_p.pid)::bigint + 1));
        v_left := v_left - 1;
      end loop;
      for v_entry in select key as pid, value as sen from jsonb_each(v_bases) loop
        v_component_adj := jsonb_set(v_component_adj,
          array[v_entry.pid || ':rounding'], to_jsonb(v_entry.sen::bigint));
      end loop;
    end;
  end;

  -- Build per-participant final amounts from independent components
  declare
    v_final_share bigint;
    v_payable bigint;
    v_role text;
  begin
    for v_p in select key as pid from jsonb_each(v_food_subtotal) order by key asc loop
      declare
        v_pid uuid := (v_p.pid)::uuid;
        v_food bigint := (v_food_subtotal ->> v_p.pid)::bigint;
        v_tax bigint := coalesce((v_component_adj ->> (v_p.pid || ':tax'))::bigint, 0);
        v_svc bigint := coalesce((v_component_adj ->> (v_p.pid || ':service'))::bigint, 0);
        v_dis bigint := coalesce((v_component_adj ->> (v_p.pid || ':discount'))::bigint, 0);
        v_rnd bigint := coalesce((v_component_adj ->> (v_p.pid || ':rounding'))::bigint, 0);
        v_adj_total bigint := v_tax + v_svc - v_dis + v_rnd;
      begin
        v_final_share := v_food + v_adj_total;
        if v_final_share < 0 then
          raise exception 'Negative final share for participant %', v_pid;
        end if;
        select p.role into v_role from public.participants p where p.id = v_pid;
        if v_role = 'LEADER' then
          v_payable := 0;
        else
          v_payable := v_final_share;
        end if;
        update public.participants p
        set final_share_sen = v_final_share::integer,
            final_payable_sen = v_payable::integer
        where p.id = v_pid;
        v_total_distributed := v_total_distributed + v_final_share;
        v_shares_out := v_shares_out || jsonb_build_object(
          'participantId', v_pid,
          'nickname',
          (select p.nickname from public.participants p where p.id = v_pid),
          'finalShareSen', v_final_share,
          'finalPayableSen', v_payable
        );
      end;
    end loop;
  end;


  if v_total_distributed <> v_receipt.total_sen then
    raise exception 'Final shares sum to % but the receipt total is % — locking aborted',
      v_total_distributed, v_receipt.total_sen;
  end if;

  update public.rooms set status = 'LOCKED', locked_at = now() where id = p_room_id;

  return jsonb_build_object(
    'roomId', p_room_id,
    'status', 'LOCKED',
    'totalSen', v_receipt.total_sen,
    'adjustTotalSen', v_adjust_total,
    'participants', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'participantId', p.id,
        'nickname', p.nickname,
        'role', p.role,
        'finalShareSen', p.final_share_sen,
        'finalPayableSen', p.final_payable_sen
      ) order by p.id), '[]'::jsonb)
      from public.participants p where p.room_id = p_room_id
    )
  );
end;
$$;

grant execute on function public.snaptrap_json_sen(jsonb, text, boolean) to authenticated;
grant execute on function public.lock_bill(uuid) to authenticated;
