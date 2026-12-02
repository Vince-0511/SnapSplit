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
          v_w bigint := case when po.is_shared then a.share_weight else po.quantity end;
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

  -- Distribute receipt-level adjustments proportionally to food subtotal
  v_adjust_total := v_receipt.tax_sen + v_receipt.service_charge_sen
                    - v_receipt.discount_sen + v_receipt.rounding_adjustment_sen;

  for v_p in select key as pid, (value::text)::bigint as food from jsonb_each(v_food_subtotal)
  loop
    declare
      v_uuid uuid := (v_p.pid)::uuid;
      v_food bigint := v_p.food;
      v_exact numeric;
      v_base bigint;
      v_frac numeric;
    begin
      if v_food_total = 0 then
        v_base_adj := jsonb_set(v_base_adj, array[v_uuid::text], to_jsonb(0::bigint));
      else
        v_exact := (v_adjust_total::numeric * v_food) / v_food_total;
        v_base := floor(v_exact)::bigint;
        v_frac := v_exact - v_base;
        v_base_adj := jsonb_set(v_base_adj, array[v_uuid::text], to_jsonb(v_base));
        v_fracs := jsonb_set(v_fracs, array[v_uuid::text], to_jsonb(v_frac));
      end if;
    end;
  end loop;

  v_sum := (select coalesce(sum((v_base_adj ->> key)::bigint), 0) from jsonb_each(v_base_adj));
  v_leftover := v_adjust_total - v_sum;

  for v_p in
    select key as pid, (value::text)::numeric as frac
    from jsonb_each(v_fracs)
    order by (value::text)::numeric desc, key asc
  loop
    exit when v_leftover <= 0;
    v_base_adj := jsonb_set(v_base_adj, array[v_p.pid],
      to_jsonb((v_base_adj ->> v_p.pid)::bigint + 1));
    v_leftover := v_leftover - 1;
  end loop;
  for v_p in select key as pid from jsonb_each(v_base_adj) order by key asc
  loop
    exit when v_leftover <= 0;
    v_base_adj := jsonb_set(v_base_adj, array[v_p.pid],
      to_jsonb((v_base_adj ->> v_p.pid)::bigint + 1));
    v_leftover := v_leftover - 1;
  end loop;

  -- Final shares + payables
  for v_p in select key as pid from jsonb_each(v_food_subtotal) order by key asc
  loop
    declare
      v_uuid uuid := (v_p.pid)::uuid;
      v_final_share bigint := (v_food_subtotal ->> v_p.pid)::bigint + (v_base_adj ->> v_p.pid)::bigint;
      v_payable bigint;
      v_role text := (select p.role from public.participants p where p.id = v_uuid);
    begin
      if v_final_share < 0 then
        raise exception 'Negative final share for participant %', v_uuid;
      end if;
      if v_role = 'LEADER' then
        v_payable := 0;
      else
        v_payable := v_final_share;
      end if;
      update public.participants p
      set final_share_sen = v_final_share::integer,
          final_payable_sen = v_payable::integer
      where p.id = v_uuid;
      v_total_distributed := v_total_distributed + v_final_share;
      v_shares_out := v_shares_out || jsonb_build_object(
        'participantId', v_uuid,
        'nickname', v_role,
        'finalShareSen', v_final_share,
        'finalPayableSen', v_payable
      );
    end;
  end loop;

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