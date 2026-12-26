-- 092 · Local: cobrar una comanda con varios métodos (una parte en efectivo y otra por transferencia, etc.)
--   - comandas.pagos = [{medio, monto}, …] cuando el pago se dividió; null = un solo método (como siempre).
--   - En la Caja, cada parte es su propia entrada: cada una va a su cuenta, con su comisión, y la tarjeta se acredita sola.
--       · La primera (comandas.caja_mov_id) lleva los productos: es la única que mueve stock.
--       · Las otras llevan legacy_id 'comanda-parte:<id de la primera>:…' y no tienen productos.
--   - Van juntas: si se anula una parte en la Caja se anulan todas y la comanda vuelve a "sin cobrar".
--   - Funciones nuevas (las de antes siguen igual): local_crear_dividido, local_cobrar_dividido, local_dividir_pago.
--   Se puede correr más de una vez. No toca comandas ni movimientos ya cargados.

alter table public.comandas add column if not exists pagos jsonb;
create index if not exists caja_mov_parte_idx on public.caja_movimientos (split_part(legacy_id, ':', 2)) where legacy_id like 'comanda-parte:%';

-- revisa las partes: 2 a 4 métodos distintos, en pesos enteros, que sumen el total
create or replace function public.local_pagos_ok(p_pagos jsonb, p_total int) returns void
language plpgsql stable security definer set search_path = public as $$
declare x jsonb; m record; v_suma bigint := 0; v_medios text[] := '{}';
begin
  if coalesce(jsonb_typeof(p_pagos), '') <> 'array' or jsonb_array_length(p_pagos) not between 2 and 4 then raise exception 'Elegí al menos dos formas de pago'; end if;
  for x in select * from jsonb_array_elements(p_pagos) loop
    select * into m from local_medio(x->>'medio');
    if x->>'medio' = any(v_medios) then raise exception '% está repetido', m.etiqueta; end if;
    if coalesce(x->>'monto', '') !~ '^[0-9]{1,8}$' or (x->>'monto')::int < 1 then raise exception 'Revisá el monto de %', m.etiqueta; end if;
    if not exists (select 1 from caja_cuentas where id = m.cuenta and activa) then raise exception 'La cuenta % no está activa en la caja', m.cuenta; end if;
    v_medios := v_medios || (x->>'medio'); v_suma := v_suma + (x->>'monto')::int;
  end loop;
  if v_suma <> p_total then raise exception 'Las partes suman $ % y la comanda es de $ %', v_suma, p_total; end if;
end $$;
revoke all on function public.local_pagos_ok(jsonb, int) from public, anon, authenticated;

-- carga en la Caja las partes que siguen a la primera
create or replace function public.local_partes_cargar(p_mov uuid, p_pagos jsonb, p_quien text) returns void
language plpgsql security definer set search_path = public as $$
declare m0 caja_movimientos%rowtype; r record;
begin
  select * into m0 from caja_movimientos where id = p_mov;
  for r in select e.x, e.n from jsonb_array_elements(p_pagos) with ordinality e(x, n) where e.n > 1 loop
    insert into caja_movimientos (fecha, tipo, detalle, monto, cuenta_id, medio, categoria_id, registro, legacy_id, created_at)
    values (m0.fecha, 'entrada', left(m0.detalle, 64) || ' · otra parte', (r.x->>'monto')::int, (select cuenta from local_medio(r.x->>'medio')), r.x->>'medio',
            m0.categoria_id, p_quien, 'comanda-parte:' || p_mov || ':' || md5(clock_timestamp()::text || r.n), m0.created_at);
  end loop;
end $$;
revoke all on function public.local_partes_cargar(uuid, jsonb, text) from public, anon, authenticated;

-- la comanda copia lo que dicen las entradas activas de la Caja
create or replace function public.comanda_pagos_sync(p_mov uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_pagos jsonb; v_pago text; v_cuenta text; v_efe boolean;
begin
  select jsonb_agg(jsonb_build_object('medio', t.medio, 'monto', t.monto::int) order by t.ord, t.id),
         string_agg(t.etiqueta, ' + ' order by t.ord, t.id), max(t.cuenta_id) filter (where t.pos = 0), bool_or(t.medio = 'efectivo')
    into v_pagos, v_pago, v_cuenta, v_efe
    from (select m.id, m.medio, m.monto, m.cuenta_id, case when m.id = p_mov then 0 else 1 end as pos, array_position(array['efectivo', 'qr', 'transferencia', 'tarjeta'], m.medio) as ord,
                 case when m.medio is null then 'Mercado Pago' else (select etiqueta from local_medio(m.medio)) end as etiqueta
            from caja_movimientos m
           where m.estado = 'activo' and (m.id = p_mov or (m.legacy_id like 'comanda-parte:%' and split_part(m.legacy_id, ':', 2) = p_mov::text))) t;
  update comandas set pagos = v_pagos, pago = v_pago, cuenta_id = v_cuenta, paga_con = case when v_efe then paga_con end
   where caja_mov_id = p_mov and (pagos is distinct from v_pagos or pago is distinct from v_pago or cuenta_id is distinct from v_cuenta);
end $$;
revoke all on function public.comanda_pagos_sync(uuid) from public, anon, authenticated;

-- ---------- cobrar ----------
create or replace function public.local_cobrar_dividido_int(p_id uuid, p_pagos jsonb, p_paga_con int, p_quien text) returns void
language plpgsql security definer set search_path = public as $$
declare c comandas%rowtype; v_mov uuid; v_efe int; v_1 text := p_pagos->0->>'medio';
begin
  select * into c from comandas where id = p_id for update;
  if not found then raise exception 'No encontré esa comanda'; end if;
  if c.estado = 'anulada' then raise exception 'La comanda #% está anulada', c.numero; end if;
  if c.pagado then raise exception 'La comanda #% ya está cobrada', c.numero; end if;
  perform local_pagos_ok(p_pagos, c.total);
  select (x->>'monto')::int into v_efe from jsonb_array_elements(p_pagos) x where x->>'medio' = 'efectivo';
  if v_efe is not null and p_paga_con is not null and (p_paga_con < v_efe or p_paga_con > 10000000) then raise exception 'Con eso no alcanza para la parte en efectivo'; end if;
  insert into caja_movimientos (fecha, tipo, detalle, monto, cuenta_id, medio, categoria_id, registro, legacy_id, items)
  values ((now() at time zone 'America/Argentina/Buenos_Aires')::date, 'entrada', left('Local #' || c.numero || coalesce(' · ' || nullif(trim(c.nombre), ''), ''), 80),
          (p_pagos->0->>'monto')::int, (select cuenta from local_medio(v_1)), v_1, 'local', p_quien, 'comanda:' || c.id || ':' || md5(clock_timestamp()::text), c.items)
  returning id into v_mov;
  perform local_partes_cargar(v_mov, p_pagos, p_quien);
  update comandas set pagado = true, caja_mov_id = v_mov, cobrada_at = now(), paga_con = case when v_efe is not null then p_paga_con end, pagos = p_pagos where id = c.id;
  perform comanda_pagos_sync(v_mov);
end $$;
revoke all on function public.local_cobrar_dividido_int(uuid, jsonb, int, text) from public, anon, authenticated;

create or replace function public.local_cobrar_dividido(p_id uuid, p_pagos jsonb, p_paga_con int default null, p_quien text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  perform local_cobrar_dividido_int(p_id, p_pagos, p_paga_con, local_quien(p_quien));
  select to_jsonb(c) into r from comandas c where id = p_id;
  return r;
end $$;
revoke all on function public.local_cobrar_dividido(uuid, jsonb, int, text) from public, anon;
grant execute on function public.local_cobrar_dividido(uuid, jsonb, int, text) to authenticated;

-- crea la comanda y la cobra junto: si algo del pago está mal, no queda nada a medias
create or replace function public.local_crear_dividido(p_items jsonb, p_pagos jsonb, p_nombre text default null, p_nota text default null, p_descuento int default 0,
  p_paga_con int default null, p_quien text default null, p_codigo text default null, p_phone text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  v_id := (local_crear(p_items => p_items, p_nombre => p_nombre, p_nota => p_nota, p_descuento => p_descuento, p_pago => null, p_paga_con => null,
                       p_quien => p_quien, p_codigo => p_codigo, p_phone => p_phone)->>'id')::uuid;
  return local_cobrar_dividido(v_id, p_pagos, p_paga_con, p_quien);
end $$;
revoke all on function public.local_crear_dividido(jsonb, jsonb, text, text, int, int, text, text, text) from public, anon;
grant execute on function public.local_crear_dividido(jsonb, jsonb, text, text, int, int, text, text, text) to authenticated;

-- ---------- cambiar cómo pagó ----------
-- p_pagos con una sola parte = vuelve a un solo método
create or replace function public.local_repartir_int(p_id uuid, p_pagos jsonb, p_quien text) returns void
language plpgsql security definer set search_path = public as $$
declare c comandas%rowtype;
begin
  select * into c from comandas where id = p_id for update;
  if not found then raise exception 'No encontré esa comanda'; end if;
  if c.estado = 'anulada' then raise exception 'La comanda #% está anulada', c.numero; end if;
  if not c.pagado then raise exception 'La comanda #% todavía no está cobrada', c.numero; end if;
  if c.caja_mov_id is null then raise exception 'La comanda #% es de $ 0: no hay nada para dividir', c.numero; end if;
  if jsonb_array_length(p_pagos) > 1 then perform local_pagos_ok(p_pagos, c.total); end if;
  if exists (select 1 from caja_movimientos where estado = 'activo' and acreditado_id is not null
              and (id = c.caja_mov_id or (legacy_id like 'comanda-parte:%' and split_part(legacy_id, ':', 2) = c.caja_mov_id::text))) then
    raise exception 'Esa venta ya figura acreditada por Getnet. Para corregirla, primero anulá la acreditación.';
  end if;
  -- con pagos en null los triggers no toman esto como una anulación de la venta
  update comandas set pagos = null, paga_con = null where id = c.id;
  update caja_movimientos set estado = 'anulado', anulado_por = p_quien, anulado_motivo = 'Cambió la forma de pago de la comanda #' || c.numero
   where estado = 'activo' and legacy_id like 'comanda-parte:%' and split_part(legacy_id, ':', 2) = c.caja_mov_id::text;
  update caja_movimientos set monto = (p_pagos->0->>'monto')::int, medio = p_pagos->0->>'medio', editado_por = p_quien where id = c.caja_mov_id;
  if jsonb_array_length(p_pagos) > 1 then
    perform local_partes_cargar(c.caja_mov_id, p_pagos, p_quien);
    perform comanda_pagos_sync(c.caja_mov_id);
  end if; -- con un solo método, la comanda ya la actualizó comanda_mov_medio
end $$;
revoke all on function public.local_repartir_int(uuid, jsonb, text) from public, anon, authenticated;

create or replace function public.local_dividir_pago(p_id uuid, p_pagos jsonb, p_quien text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  if coalesce(jsonb_typeof(p_pagos), '') <> 'array' or jsonb_array_length(p_pagos) < 2 then raise exception 'Elegí al menos dos formas de pago'; end if;
  perform local_repartir_int(p_id, p_pagos, local_quien(p_quien));
  select to_jsonb(x) into r from comandas x where id = p_id;
  return r;
end $$;
revoke all on function public.local_dividir_pago(uuid, jsonb, text) from public, anon;
grant execute on function public.local_dividir_pago(uuid, jsonb, text) to authenticated;

-- igual que en la 086, más el caso de una comanda que estaba dividida
create or replace function public.local_cambiar_pago(p_id uuid, p_pago text, p_quien text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c comandas%rowtype; m record; r jsonb;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  select * into c from comandas where id = p_id for update;
  if not found then raise exception 'No encontré esa comanda'; end if;
  if not c.pagado then raise exception 'La comanda #% todavía no está cobrada', c.numero; end if;
  select * into m from local_medio(p_pago);
  if c.pagos is not null then
    perform local_repartir_int(p_id, jsonb_build_array(jsonb_build_object('medio', p_pago, 'monto', c.total)), local_quien(p_quien));
  else
    update caja_movimientos set cuenta_id = m.cuenta, medio = p_pago, editado_por = local_quien(p_quien)
     where id = c.caja_mov_id and estado = 'activo' and (cuenta_id is distinct from m.cuenta or medio is distinct from p_pago);
  end if;
  update comandas set pago = m.etiqueta, cuenta_id = m.cuenta, paga_con = null where id = p_id;
  select to_jsonb(x) into r from comandas x where id = p_id;
  return r;
end $$;
revoke all on function public.local_cambiar_pago(uuid, text, text) from public, anon;
grant execute on function public.local_cambiar_pago(uuid, text, text) to authenticated;

-- ---------- lo que se corrige desde la Caja ----------
create or replace function public.comanda_mov_medio() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_pago text; v_mov uuid;
begin
  if new.estado <> 'activo' then return null; end if;
  if coalesce(new.legacy_id, '') like 'comanda:%' then v_mov := new.id;
  elsif coalesce(new.legacy_id, '') like 'comanda-parte:%' then v_mov := split_part(new.legacy_id, ':', 2)::uuid;
  else return null; end if;
  if exists (select 1 from comandas where caja_mov_id = v_mov and pagos is not null) then
    perform comanda_pagos_sync(v_mov);
  elsif v_mov = new.id then
    v_pago := case when new.medio is null then 'Mercado Pago' else (select etiqueta from local_medio(new.medio)) end;
    update comandas set pago = v_pago, cuenta_id = new.cuenta_id, paga_con = case when new.medio = 'efectivo' then paga_con end
     where caja_mov_id = new.id and (pago is distinct from v_pago or cuenta_id is distinct from new.cuenta_id);
  end if;
  return null;
end $$;
revoke all on function public.comanda_mov_medio() from public, anon, authenticated;

create or replace function public.comanda_mov_anulado() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_mov uuid;
begin
  if new.estado <> 'anulado' or old.estado <> 'activo' then return null; end if;
  if coalesce(new.legacy_id, '') like 'comanda:%' then
    update caja_movimientos set estado = 'anulado', anulado_por = new.anulado_por, anulado_motivo = new.anulado_motivo
     where estado = 'activo' and legacy_id like 'comanda-parte:%' and split_part(legacy_id, ':', 2) = new.id::text;
    update comandas set pagado = false, pago = null, pagos = null, cuenta_id = null, caja_mov_id = null, cobrada_at = null, paga_con = null
     where caja_mov_id = new.id and estado <> 'anulada';
  elsif coalesce(new.legacy_id, '') like 'comanda-parte:%' then
    v_mov := split_part(new.legacy_id, ':', 2)::uuid;
    if exists (select 1 from comandas where caja_mov_id = v_mov and pagos is not null) then
      update caja_movimientos set estado = 'anulado', anulado_por = new.anulado_por, anulado_motivo = new.anulado_motivo where id = v_mov and estado = 'activo';
    end if;
  end if;
  return null;
end $$;
revoke all on function public.comanda_mov_anulado() from public, anon, authenticated;
