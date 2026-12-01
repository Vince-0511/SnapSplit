-- ==========================================================================
-- Migration 00006: fix create_room format-string escaping (runtime defect)
--
-- RUNTIME FINDING (S09): the dynamic SQL inside format() contained a bare
-- '% 32' which format() interprets as a specifier → "unrecognized format()
-- type specifier". Fix: escape as %% inside the format string.
-- ==========================================================================

create or replace function public.create_room(p_room_name text, p_nickname text)
returns table (out_room_id uuid, out_code varchar, out_name varchar, out_status public.room_status)
language plpgsql security definer set search_path = ''
as $fn$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms;
  v_leader public.participants;
  v_code text;
  v_attempt int := 0;
  v_pgcrypto_schema text;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  p_room_name := btrim(coalesce(p_room_name, ''));
  p_nickname := btrim(coalesce(p_nickname, ''));
  if char_length(p_room_name) not between 1 and 40 then
    raise exception 'Room name must be 1-40 characters';
  end if;
  if char_length(p_nickname) not between 1 and 20 then
    raise exception 'Nickname must be 1-20 characters';
  end if;

  select n.nspname into v_pgcrypto_schema
  from pg_catalog.pg_extension e
  join pg_catalog.pg_namespace n on n.oid = e.extnamespace
  where e.extname = 'pgcrypto';
  if v_pgcrypto_schema is null then
    raise exception 'pgcrypto extension is required but not installed';
  end if;

  loop
    v_attempt := v_attempt + 1;
    -- %% 32 is the format()-escaped modulo (the ONLY fix vs rev 4).
    execute format(
      $dyn$
        select array_to_string(
          array_agg(
            substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789',
                   1 + (get_byte(b, 0) %% 32)::int, 1)
          ), '')
        from (
          select %I.gen_random_bytes(1) as b from generate_series(1, 6)
        ) bytes
      $dyn$,
      v_pgcrypto_schema
    ) into v_code;

    begin
      insert into public.rooms (code, name, status)
      values (v_code, p_room_name, 'WAITING')
      returning * into v_room;
      exit;
    exception when unique_violation then
      if v_attempt >= 5 then
        raise exception 'Could not generate a unique room code, please retry';
      end if;
    end;
  end loop;

  insert into public.participants (room_id, auth_user_id, nickname, role)
  values (v_room.id, v_uid, p_nickname, 'LEADER')
  returning * into v_leader;

  update public.rooms set leader_id = v_leader.id where id = v_room.id;

  return query select v_room.id, v_room.code, v_room.name, v_room.status;
end;
$fn$;

revoke execute on function public.create_room(text, text) from public, anon;
grant execute on function public.create_room(text, text) to authenticated;
