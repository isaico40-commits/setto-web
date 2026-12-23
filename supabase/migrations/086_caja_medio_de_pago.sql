-- 086 · Cómo pagó cada venta, comisiones y lo que Getnet todavía no acreditó
--   La Caja guardaba solo a qué cuenta entró la plata (Efectivo o Mercado Pago), y sumaba el total de la venta aunque
--   la tarjeta se acredite después y con comisión. Por eso al contar faltaba plata. Ahora:
--   1) Cada entrada guarda el medio (efectivo, qr, transferencia, tarjeta), igual que el Local. Los pedidos web y las
--      comandas lo traen solos, y si se corrige en la Caja se corrige en la comanda.
--   2) caja_medios: a qué cuenta entra cada medio y su % de comisión (tarjeta 3 %, QR 1 %; se edita desde la Caja).
--   3) La comisión se descuenta del saldo. La venta sigue figurando por lo que pagó el cliente.
--   4) Las tarjetas entran a la cuenta "Getnet" (por cobrar). caja_acreditar() pasa a Mercado Pago lo que llegó de verdad
--      y corrige la comisión de esas ventas con el dato real.
--   Vale para lo cargado desde el último conteo de Mercado Pago. Lo anterior ya quedó ajustado en ese conteo: solo se le
--   completa el medio, sin tocar saldos.
-- Se corre una sola vez en el SQL Editor (si se corre de nuevo, no pasa nada).

begin;

alter table public.caja_movimientos add column if not exists medio text;
alter table public.caja_movimientos drop constraint if exists caja_mov_medio;
alter table public.caja_movimientos add constraint caja_mov_medio
  check (medio is null or medio in ('efectivo', 'qr', 'transferencia', 'tarjeta'));

alter table public.caja_movimientos add column if not exists comision numeric(14,2) not null default 0;
alter table public.caja_movimientos add column if not exists acreditado_id uuid references public.caja_movimientos(id);
alter table public.caja_movimientos drop constraint if exists caja_mov_comision;
alter table public.caja_movimientos add constraint caja_mov_comision check (comision = 0 or (tipo = 'entrada' and comision > 0 and comision <= monto));
create index if not exists caja_mov_acreditado_idx on public.caja_movimientos (acreditado_id) where acreditado_id is not null;

-- cuentas "por cobrar": plata que es nuestra pero todavía no llegó (no suma en el total de la caja)
alter table public.caja_cuentas add column if not exists por_cobrar boolean not null default false;
insert into public.caja_cuentas (id, nombre, saldo_inicial, orden, por_cobrar) values ('getnet', 'Getnet', 0, 3, true) on conflict (id) do nothing;
insert into public.caja_categorias (id, nombre, tipo, orden) values ('comisiones', 'Comisiones de cobro', 'gasto', 8) on conflict (id) do nothing;

create table if not exists public.caja_medios (
  id text primary key check (id in ('efectivo', 'qr', 'transferencia', 'tarjeta')),
  cuenta_id text not null references public.caja_cuentas(id),
  comision_pct numeric(5,2) not null default 0 check (comision_pct >= 0 and comision_pct <= 30),
  desde timestamptz not null,          -- lo cargado antes ya se ajustó contando: no se le cambia cuenta ni comisión
  updated_at timestamptz not null default now()
);
alter table public.caja_medios enable row level security;
drop policy if exists "caja_medios lee" on public.caja_medios;
create policy "caja_medios lee" on public.caja_medios for select to authenticated using (public.is_staff());
drop policy if exists "caja_medios cambia" on public.caja_medios;
create policy "caja_medios cambia" on public.caja_medios for update to authenticated using (public.is_staff()) with check (public.is_staff());
revoke all on public.caja_medios from public, anon, authenticated;
grant select on public.caja_medios to authenticated;
grant update (comision_pct, updated_at) on public.caja_medios to authenticated;
insert into public.caja_medios (id, cuenta_id, comision_pct, desde)
select v.id, v.cta, v.pct, coalesce((select max(created_at) from public.caja_movimientos where tipo = 'ajuste' and cuenta_id = 'mp' and estado = 'activo'), now())
  from (values ('efectivo', 'efectivo', 0), ('qr', 'mp', 1), ('transferencia', 'mp', 0), ('tarjeta', 'getnet', 3)) v(id, cta, pct)
on conflict (id) do nothing;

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

-- el medio manda: de ahí salen la cuenta y la comisión
create or replace function public.caja_mov_medio() returns trigger
language plpgsql security definer set search_path = public as $$
declare k caja_medios%rowtype; v_creado timestamptz := new.created_at;
begin
  if tg_op = 'UPDATE' then
    v_creado := old.created_at;
    if old.estado = 'anulado' then return new; end if; -- lo rechaza caja_mov_guard
    if old.acreditado_id is not null and new.acreditado_id is not null
       and (new.monto <> old.monto or new.tipo <> old.tipo or new.medio is distinct from old.medio or new.cuenta_id is distinct from old.cuenta_id) then
      raise exception 'Esa venta ya figura acreditada por Getnet. Para corregirla, primero anulá la acreditación.';
    end if;
    -- cambiaron solo la cuenta (versión vieja de la app): el medio de antes ya no vale
    if new.cuenta_id is distinct from old.cuenta_id and new.medio is not distinct from old.medio then new.medio := null; end if;
  end if;
  if new.tipo <> 'entrada' then new.medio := null; new.comision := 0; return new; end if;
  if new.medio is null then new.medio := case new.cuenta_id when 'efectivo' then 'efectivo' when 'getnet' then 'tarjeta' end; end if;
  if new.medio is null then new.comision := 0; return new; end if;
  select * into k from caja_medios where id = new.medio;
  if v_creado >= k.desde then new.cuenta_id := k.cuenta_id;
  else new.cuenta_id := case when new.medio = 'efectivo' then 'efectivo' else 'mp' end; end if;
  if tg_op = 'INSERT' or new.monto <> old.monto or new.medio is distinct from old.medio or new.tipo <> old.tipo then
    new.comision := case when v_creado >= k.desde then round(new.monto * k.comision_pct / 100, 2) else 0 end;
  end if;
  return new;
end $$;
revoke all on function public.caja_mov_medio() from public, anon, authenticated;

-- ---------- completar lo que ya estaba cargado (sin tocar montos ni el historial de cambios) ----------
alter table public.caja_movimientos disable trigger user;
update public.caja_movimientos m set medio = 'efectivo'
 where m.tipo = 'entrada' and m.cuenta_id = 'efectivo' and m.medio is null;
update public.caja_movimientos m set medio = caja_medio_de(c.pago)
  from public.comandas c
 where c.caja_mov_id = m.id and m.tipo = 'entrada' and m.cuenta_id = 'mp' and m.medio is null and caja_medio_de(c.pago) <> 'efectivo';
update public.caja_movimientos m set medio = caja_medio_de(o.pago)
  from public.orders o
 where o.caja_mov_id = m.id and m.tipo = 'entrada' and m.cuenta_id = 'mp' and m.medio is null and caja_medio_de(o.pago) <> 'efectivo';
-- desde el último conteo: las tarjetas pasan a Getnet y se descuenta la comisión
update public.caja_movimientos m set cuenta_id = k.cuenta_id, comision = round(m.monto * k.comision_pct / 100, 2)
  from public.caja_medios k
 where k.id = m.medio and m.tipo = 'entrada' and m.estado = 'activo' and m.medio <> 'efectivo' and m.created_at >= k.desde
   and m.comision = 0 and m.acreditado_id is null and (m.cuenta_id <> k.cuenta_id or k.comision_pct > 0);
update public.comandas c set cuenta_id = m.cuenta_id from public.caja_movimientos m
 where m.id = c.caja_mov_id and c.cuenta_id is distinct from m.cuenta_id;
alter table public.caja_movimientos enable trigger user;

-- el nombre importa: corre antes que caja_mov_guard, así el historial de cambios guarda el medio final
drop trigger if exists caja_medio on public.caja_movimientos;
create trigger caja_medio before insert or update on public.caja_movimientos
  for each row execute function public.caja_mov_medio();

-- ---------- saldos: la entrada suma lo que queda después de la comisión ----------
create or replace view public.caja_efectos with (security_invoker = true) as
  select m.id, m.fecha, m.cuenta_id as cuenta_id, null::text as socio_id,
    case m.tipo
      when 'entrada' then m.monto - m.comision
      when 'aporte' then m.monto
      when 'ajuste' then m.monto
      when 'gasto' then -m.monto
      when 'inversion' then -m.monto
      when 'devolucion' then -m.monto
      when 'retiro' then -m.monto
      when 'transferencia' then -m.monto
    end as delta_cuenta, 0::numeric as delta_deuda
  from public.caja_movimientos m where m.estado = 'activo' and m.cuenta_id is not null
  union all
  select m.id, m.fecha, m.cuenta_destino_id, null, m.monto, 0
  from public.caja_movimientos m where m.estado = 'activo' and m.tipo = 'transferencia'
  union all
  select m.id, m.fecha, null, m.socio_id, 0,
    case m.tipo when 'gasto' then m.monto when 'inversion' then m.monto when 'aporte' then m.monto when 'devolucion' then -m.monto end
  from public.caja_movimientos m where m.estado = 'activo' and m.tipo in ('gasto','inversion','aporte','devolucion') and m.socio_id is not null;

-- ---------- Getnet acreditó: pasa a Mercado Pago lo que llegó de verdad ----------
--   p_ids = ventas con tarjeta que entraron en esa acreditación; p_anterior = parte del saldo de Getnet que no es de esas ventas
--   (lo que se cargó con "Contar" al arrancar). La diferencia con lo esperado corrige la comisión de esas ventas.
create or replace function public.caja_acreditar(p_ids uuid[], p_cobrado numeric, p_registro text, p_anterior numeric default 0, p_fecha date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_n int; v_bruto numeric; v_com numeric; v_real numeric; v_id uuid := gen_random_uuid(); v_resto numeric; v_dif numeric; r record; i int := 0; c numeric;
begin
  if not public.is_staff() then raise exception 'Solo el equipo puede hacer esto'; end if;
  if p_cobrado is null or p_cobrado <= 0 then raise exception 'Poné cuánto acreditó Getnet'; end if;
  if coalesce(trim(p_registro), '') = '' then raise exception 'Elegí quién está cargando'; end if;
  if coalesce(p_anterior, 0) < 0 then raise exception 'El saldo anterior no es válido'; end if;
  perform 1 from caja_movimientos where id = any(p_ids) for update;
  select count(*), coalesce(sum(monto), 0), coalesce(sum(comision), 0) into v_n, v_bruto, v_com from caja_movimientos
   where id = any(p_ids) and tipo = 'entrada' and estado = 'activo' and cuenta_id = 'getnet' and acreditado_id is null;
  if v_n <> (select count(distinct x) from unnest(coalesce(p_ids, '{}')) x) then raise exception 'Alguna de esas ventas ya se acreditó o cambió. Actualizá y probá de nuevo.'; end if;
  if v_n = 0 and coalesce(p_anterior, 0) = 0 then raise exception 'Elegí qué ventas acreditó Getnet'; end if;
  v_dif := round(v_bruto - v_com + coalesce(p_anterior, 0) - p_cobrado, 2); -- >0: descontaron más de lo previsto
  insert into caja_movimientos (id, fecha, tipo, detalle, monto, cuenta_id, cuenta_destino_id, registro, legacy_id)
  values (v_id, coalesce(p_fecha, (now() at time zone 'America/Argentina/Buenos_Aires')::date), 'transferencia',
          'Acreditación Getnet' || case when v_n > 0 then ' · ' || v_n || case when v_n = 1 then ' venta' else ' ventas' end else '' end,
          p_cobrado, 'getnet', 'mp', trim(p_registro), 'acredita:' || v_id);
  if v_n > 0 then
    v_real := v_com + v_dif;
    if v_real < 0 then raise exception 'Getnet no puede acreditar más que lo vendido ($ %). Revisá el monto o sumá las ventas que faltan.', v_bruto + coalesce(p_anterior, 0); end if;
    if v_real > v_bruto * 0.3 then raise exception 'Con ese monto la comisión sería más del 30 %%. Revisá el monto o sacá las ventas que no entraron.'; end if;
    v_resto := v_real;
    for r in select id, monto from caja_movimientos where id = any(p_ids) order by monto, id loop
      i := i + 1;
      c := case when i = v_n then v_resto else least(round(v_real * r.monto / v_bruto, 2), v_resto) end;
      v_resto := v_resto - c;
      update caja_movimientos set comision = c, acreditado_id = v_id, editado_por = trim(p_registro) where id = r.id;
    end loop;
  elsif v_dif <> 0 then
    insert into caja_movimientos (tipo, detalle, monto, cuenta_id, registro, legacy_id)
    values ('ajuste', 'Diferencia al acreditar Getnet', -v_dif, 'getnet', trim(p_registro), 'acredita-dif:' || v_id);
  end if;
  return jsonb_build_object('id', v_id, 'ventas', v_n, 'comision', v_real, 'diferencia', v_dif);
end $$;
revoke all on function public.caja_acreditar(uuid[], numeric, text, numeric, date) from public, anon;
grant execute on function public.caja_acreditar(uuid[], numeric, text, numeric, date) to authenticated;

-- si se anula la acreditación, sus ventas vuelven a quedar pendientes en Getnet
create or replace function public.caja_acredita_anulada() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.estado = 'anulado' and old.estado = 'activo' and coalesce(new.legacy_id, '') like 'acredita:%' then
    update caja_movimientos set acreditado_id = null, editado_por = new.anulado_por where acreditado_id = new.id and estado = 'activo';
    update caja_movimientos set estado = 'anulado', anulado_por = new.anulado_por, anulado_motivo = new.anulado_motivo
     where legacy_id = 'acredita-dif:' || new.id and estado = 'activo';
  end if;
  return null;
end $$;
revoke all on function public.caja_acredita_anulada() from public, anon, authenticated;
drop trigger if exists caja_acredita_anulada on public.caja_movimientos;
create trigger caja_acredita_anulada after update of estado on public.caja_movimientos
  for each row execute function public.caja_acredita_anulada();

-- a qué cuenta entra cada medio (antes estaba fijo acá adentro)
create or replace function public.local_medio(p_pago text, out etiqueta text, out cuenta text)
language plpgsql stable security definer set search_path = public as $$
begin
  etiqueta := case p_pago when 'efectivo' then 'Efectivo' when 'qr' then 'QR Mercado Pago' when 'transferencia' then 'Transferencia' when 'tarjeta' then 'Tarjeta' end;
  if etiqueta is null then raise exception 'Elegí cómo paga'; end if;
  select cuenta_id into cuenta from caja_medios where id = p_pago;
end $$;
revoke all on function public.local_medio(text) from public, anon, authenticated;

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
  if new.estado = 'activo' and coalesce(new.legacy_id, '') like 'comanda:%' then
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
