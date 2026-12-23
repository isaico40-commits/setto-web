-- 086 · Cómo pagó cada venta, igual en el Local y en la Caja
--   La Caja guardaba solo a qué cuenta entró la plata (Efectivo o Mercado Pago). Ahora cada entrada guarda también
--   el medio: efectivo, qr, transferencia o tarjeta. Las cuentas y los saldos NO cambian: QR, transferencia y tarjeta
--   siguen entrando a Mercado Pago.
--   - Local: al cobrar o cambiar la forma de pago, el medio viaja a la Caja. Si se corrige en la Caja, se corrige en la comanda.
--   - Pedidos web: el medio sale de la forma de pago del pedido.
--   - Lo ya cargado se completa desde las comandas y los pedidos. Lo cargado a mano en Mercado Pago queda "sin detallar".
-- Se corre una sola vez en el SQL Editor (si se corre de nuevo, no pasa nada).

begin;

alter table public.caja_movimientos add column if not exists medio text;
alter table public.caja_movimientos drop constraint if exists caja_mov_medio;
alter table public.caja_movimientos add constraint caja_mov_medio
  check (medio is null or medio in ('efectivo', 'qr', 'transferencia', 'tarjeta'));

-- texto de la forma de pago (comanda o pedido web) → medio
create or replace function public.caja_medio_de(p_pago text) returns text
language sql immutable set search_path = public as $$
  select case
    when p_pago ilike '%efectivo%' then 'efectivo'
    when p_pago ilike '%tarjeta%' then 'tarjeta'
    when p_pago ilike '%transferencia%' then 'transferencia'
    when p_pago ilike '%qr%' then 'qr'
  end
$$;
revoke all on function public.caja_medio_de(text) from public, anon, authenticated;

-- el medio siempre coincide con la cuenta: Efectivo es efectivo, y en Mercado Pago nunca queda "efectivo"
create or replace function public.caja_mov_medio() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.tipo <> 'entrada' then new.medio := null;
  elsif new.cuenta_id = 'efectivo' then new.medio := 'efectivo';
  elsif new.medio = 'efectivo' then new.medio := null;
  end if;
  return new;
end $$;
revoke all on function public.caja_mov_medio() from public, anon, authenticated;

-- ---------- completar lo que ya estaba cargado (sin tocar montos, cuentas ni el historial de cambios) ----------
alter table public.caja_movimientos disable trigger user;
update public.caja_movimientos m set medio = 'efectivo'
 where m.tipo = 'entrada' and m.cuenta_id = 'efectivo' and m.medio is null;
update public.caja_movimientos m set medio = caja_medio_de(c.pago)
  from public.comandas c
 where c.caja_mov_id = m.id and m.tipo = 'entrada' and m.cuenta_id = 'mp' and m.medio is null and caja_medio_de(c.pago) <> 'efectivo';
update public.caja_movimientos m set medio = caja_medio_de(o.pago)
  from public.orders o
 where o.caja_mov_id = m.id and m.tipo = 'entrada' and m.cuenta_id = 'mp' and m.medio is null and caja_medio_de(o.pago) <> 'efectivo';
alter table public.caja_movimientos enable trigger user;

-- el nombre importa: corre antes que caja_mov_guard, así el historial de cambios guarda el medio final
drop trigger if exists caja_medio on public.caja_movimientos;
create trigger caja_medio before insert or update on public.caja_movimientos
  for each row execute function public.caja_mov_medio();

-- ---------- Local: cobrar (igual que la 058, más el medio) ----------
create or replace function public.local_cobrar_int(p_id uuid, p_pago text, p_paga_con int, p_quien text) returns void
language plpgsql security definer set search_path = public as $$
declare c comandas%rowtype; m record; v_mov uuid; v_det text;
begin
  select * into c from comandas where id = p_id for update;
  if not found then raise exception 'No encontré esa comanda'; end if;
  if c.estado = 'anulada' then raise exception 'La comanda #% está anulada', c.numero; end if;
  if c.pagado then raise exception 'La comanda #% ya está cobrada', c.numero; end if;
  select * into m from local_medio(p_pago);
  if not exists (select 1 from caja_cuentas where id = m.cuenta and activa) then raise exception 'La cuenta % no está activa en la caja', m.cuenta; end if;
  if p_paga_con is not null and (p_paga_con < c.total or p_paga_con > 10000000) then raise exception 'Con eso no alcanza para pagar'; end if;
  if c.total > 0 then
    v_det := left('Local #' || c.numero || coalesce(' · ' || nullif(trim(c.nombre), ''), ''), 80);
    insert into caja_movimientos (fecha, tipo, detalle, monto, cuenta_id, medio, categoria_id, registro, legacy_id, items)
    values ((now() at time zone 'America/Argentina/Buenos_Aires')::date, 'entrada', v_det, c.total, m.cuenta, p_pago, 'local', p_quien,
            'comanda:' || c.id || ':' || md5(clock_timestamp()::text), c.items)
    returning id into v_mov;
  end if;
  update comandas set pagado = true, pago = m.etiqueta, cuenta_id = m.cuenta, caja_mov_id = v_mov, cobrada_at = now(),
         paga_con = case when p_pago = 'efectivo' then p_paga_con end
   where id = c.id;
end $$;
revoke all on function public.local_cobrar_int(uuid, text, int, text) from public, anon, authenticated;

-- ---------- Local: cambiar la forma de pago (ahora también avisa a la Caja de QR → tarjeta, etc.) ----------
create or replace function public.local_cambiar_pago(p_id uuid, p_pago text, p_quien text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c comandas%rowtype; m record; r jsonb;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  select * into c from comandas where id = p_id for update;
  if not found then raise exception 'No encontré esa comanda'; end if;
  if not c.pagado then raise exception 'La comanda #% todavía no está cobrada', c.numero; end if;
  select * into m from local_medio(p_pago);
  update comandas set pago = m.etiqueta, cuenta_id = m.cuenta, paga_con = null where id = p_id;
  update caja_movimientos set cuenta_id = m.cuenta, medio = p_pago, editado_por = local_quien(p_quien)
   where id = c.caja_mov_id and estado = 'activo' and (cuenta_id is distinct from m.cuenta or medio is distinct from p_pago);
  select to_jsonb(x) into r from comandas x where id = p_id;
  return r;
end $$;
revoke all on function public.local_cambiar_pago(uuid, text, text) from public, anon;
grant execute on function public.local_cambiar_pago(uuid, text, text) to authenticated;

-- si corrigen el medio desde la Caja, la comanda del Local queda igual
create or replace function public.comanda_mov_medio() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_pago text;
begin
  if new.estado = 'activo' and coalesce(new.legacy_id, '') like 'comanda:%'
     and (new.medio is distinct from old.medio or new.cuenta_id is distinct from old.cuenta_id) then
    v_pago := case when new.medio is null then 'Mercado Pago' else (select etiqueta from local_medio(new.medio)) end;
    update comandas set pago = v_pago, cuenta_id = new.cuenta_id, paga_con = case when new.medio = 'efectivo' then paga_con end
     where caja_mov_id = new.id and (pago is distinct from v_pago or cuenta_id is distinct from new.cuenta_id);
  end if;
  return null;
end $$;
revoke all on function public.comanda_mov_medio() from public, anon, authenticated;
drop trigger if exists comanda_mov_medio on public.caja_movimientos;
create trigger comanda_mov_medio after update on public.caja_movimientos
  for each row execute function public.comanda_mov_medio();

-- ---------- pedido web entregado → caja (igual que la 047, más el medio) ----------
create or replace function public.pedido_a_caja() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_total numeric; v_cuenta text; v_mov uuid; n int := 0;
  v_item uuid; v_fecha date; r record;
  v_quien constant text := 'Pedidos web';
begin
  if new.status = 'entregado' and old.status is distinct from 'entregado' then
    v_fecha := (coalesce(new.closed_at, now()) at time zone 'America/Argentina/Buenos_Aires')::date;
    -- plata: total sin la línea de envío
    select coalesce(sum((x->>'subtotal')::numeric), 0) into v_total
      from jsonb_array_elements(coalesce(new.items, '[]'::jsonb)) x where x->>'id' = 'envio';
    v_total := coalesce(new.total, 0) - v_total;
    v_cuenta := case when coalesce(new.pago, '') ilike '%efectivo%' then 'efectivo' else 'mp' end;
    if v_total > 0 then
      insert into caja_movimientos (fecha, tipo, detalle, monto, cuenta_id, medio, categoria_id, registro, legacy_id)
      values (v_fecha, 'entrada', 'Pedido web ' || new.code || ' · ' || coalesce(new.nombre, ''), v_total, v_cuenta, caja_medio_de(new.pago), 'venta_directa', v_quien, 'pedido:' || new.id)
      on conflict (legacy_id) do nothing
      returning id into v_mov;
      if v_mov is null then select id into v_mov from caja_movimientos where legacy_id = 'pedido:' || new.id; end if;
      -- si se había anulado (el pedido volvió a pendiente y otra vez a entregado), se carga uno nuevo
      if exists (select 1 from caja_movimientos where id = v_mov and estado = 'anulado') then
        insert into caja_movimientos (fecha, tipo, detalle, monto, cuenta_id, medio, categoria_id, registro)
        values (v_fecha, 'entrada', 'Pedido web ' || new.code || ' · ' || coalesce(new.nombre, ''), v_total, v_cuenta, caja_medio_de(new.pago), 'venta_directa', v_quien)
        returning id into v_mov;
      end if;
      new.caja_mov_id := v_mov;
    end if;
    -- stock: cada mochi sale del Café (sueltos, el de cada set, el set de regalo del Club y los de cada box)
    for r in select * from caja_mochis_de_items(new.items) loop
      n := n + 1;
      select id into v_item from caja_stock_items where product_id = r.product_id and activo;
      continue when v_item is null;
      insert into caja_stock_mov (item_id, lugar, delta, motivo, nota, registro, legacy_id)
      values (v_item, 'cafe', -r.qty, 'venta', 'Pedido web ' || new.code, v_quien, 'pedido:' || new.id || ':' || n || ':' || md5(clock_timestamp()::text))
      on conflict do nothing;
    end loop;

  elsif old.status = 'entregado' and new.status is distinct from 'entregado' then
    update caja_movimientos set estado = 'anulado', anulado_por = v_quien,
           anulado_motivo = 'El pedido ' || new.code || ' dejó de figurar como entregado'
     where id = old.caja_mov_id and estado = 'activo';
    update caja_stock_mov set estado = 'anulado', anulado_por = v_quien
     where legacy_id like 'pedido:' || new.id || ':%' and estado = 'activo';
    new.caja_mov_id := null;
  end if;
  return new;
end $$;
revoke execute on function public.pedido_a_caja() from public, anon, authenticated;

commit;
