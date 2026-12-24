-- 088 · Empaque que se descuenta solo y avisos de poco stock.
--   1) Cada mochi vendido (suelto o en set; por la web, la Caja o el Local) descuenta el packaging de su receta en Costos:
--      compotera, tapa y sticker. Un mochi sin receta usa la del primer mochi que tenga packaging cargado.
--   2) Cada box de mochis descuenta 1 caja (y no las compoteras de los mochis que van adentro).
--   3) Cuando un producto baja a "poco" o se termina, le llega un push al equipo (evento "stock" de push-pedido).
--   Un descartable empieza a descontar recién cuando se cargó por primera vez cuánto hay, así no arranca en negativo.
--   Se guarda con motivo 'otro' (el Dashboard cuenta 'venta' como mochis vendidos) y con el mismo prefijo de legacy_id
--   que usa el mochi, así anular o editar la venta también devuelve el empaque. No toca las funciones que ya existen ni borra nada.

-- La caja del box: insumo de packaging + su ítem de stock. Queda elegida en settings.stock_empaque.caja
do $$
declare v_ins uuid;
begin
  if not exists (select 1 from settings where key = 'stock_empaque') then
    select id into v_ins from costo_insumos where tipo = 'packaging' and activo and nombre ~* '\ycajas?\y' order by orden limit 1;
    if v_ins is null then
      insert into costo_insumos (nombre, tipo, unidad, paquete, orden)
      values ('Caja para box de mochis', 'packaging', 'u', null, (select coalesce(max(orden), 0) + 1 from costo_insumos))
      returning id into v_ins;
    end if;
    insert into caja_stock_items (nombre, unidad, legacy_id, orden)
    select nombre, 'u', 'insumo:' || id, 600 from costo_insumos where id = v_ins
    on conflict do nothing;
    insert into settings (key, value) values ('stock_empaque', jsonb_build_object('caja', v_ins));
  end if;
end $$;

-- Qué packaging se lleva una venta: [{insumo, cantidad}]
create or replace function public.caja_empaque_de_items(p_items jsonb)
returns table (insumo_id uuid, qty int)
language sql stable security definer set search_path = public as $$
  with it as (
    select x, exists (select 1 from products p where p.id = x->>'id' and p.categoria = 'promo') as box
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) x
  ), mochis as (
    select m.product_id, m.qty
      from caja_mochis_de_items((select jsonb_agg(x) from it where not box)) m
  ), con_pk as ( -- recetas de mochi que tienen packaging
    select r.id, r.product_id, p.orden
      from costo_recetas r join products p on p.id = r.product_id and p.categoria = 'mochi'
     where r.tipo = 'producto' and r.activo
       and exists (select 1 from costo_receta_lineas l join costo_insumos i on i.id = l.insumo_id
                    where l.receta_id = r.id and i.tipo = 'packaging')
  ), lineas as (
    select l.insumo_id, l.cantidad * m.qty as q
      from mochis m
      cross join lateral (select c.id from con_pk c order by (c.product_id = m.product_id) desc, c.orden, c.product_id limit 1) rec
      join costo_receta_lineas l on l.receta_id = rec.id
      join costo_insumos i on i.id = l.insumo_id and i.tipo = 'packaging'
    union all
    select (s.value->>'caja')::uuid, greatest(coalesce((x->>'qty')::int, 1), 1)
      from it join settings s on s.key = 'stock_empaque'
     where box and s.value->>'caja' is not null
  )
  select l.insumo_id, round(sum(l.q))::int from lineas l group by l.insumo_id having round(sum(l.q)) > 0
$$;
revoke all on function public.caja_empaque_de_items(jsonb) from public, anon, authenticated;

create or replace function public.caja_empaque_sacar(p_items jsonb, p_prefijo text, p_nota text, p_quien text) returns void
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select i.id, e.qty from caja_empaque_de_items(p_items) e
             join caja_stock_items i on i.legacy_id = 'insumo:' || e.insumo_id and i.activo
            where exists (select 1 from caja_stock_mov m where m.item_id = i.id and m.estado = 'activo') -- ya se contó alguna vez
  loop
    n := n + 1;
    insert into caja_stock_mov (item_id, lugar, delta, motivo, nota, registro, legacy_id)
    values (r.id, 'cafe', -r.qty, 'otro', left('Venta · ' || p_nota, 90), p_quien, p_prefijo || ':e' || n || ':' || md5(clock_timestamp()::text || n));
  end loop;
end $$;
revoke all on function public.caja_empaque_sacar(jsonb, text, text, text) from public, anon, authenticated;

-- Ventas de la Caja y del Local. Corre después de caja_venta_stock (orden alfabético), que al editar o anular ya devolvió lo anterior
create or replace function public.caja_venta_empaque() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.legacy_id, '') like 'pedido:%' then return null; end if;
  if tg_op = 'UPDATE' then
    if old.items is not distinct from new.items and old.estado is not distinct from new.estado then return null; end if;
  end if;
  if new.estado <> 'activo' or new.tipo <> 'entrada' or new.items is null then return null; end if;
  perform caja_empaque_sacar(new.items, 'venta:' || new.id, coalesce(nullif(trim(new.detalle), ''), 'Caja'),
    coalesce(case when tg_op = 'UPDATE' then nullif(trim(new.editado_por), '') end, new.registro));
  return null;
exception when others then
  raise warning 'empaque: %', sqlerrm; return null; -- el empaque nunca frena una venta
end $$;
revoke all on function public.caja_venta_empaque() from public, anon, authenticated;
drop trigger if exists caja_venta_stock_empaque on public.caja_movimientos;
create trigger caja_venta_stock_empaque after insert or update on public.caja_movimientos
  for each row execute function public.caja_venta_empaque();

-- Pedidos web entregados (si el pedido deja de estar entregado, pedido_a_caja anula todo lo que empieza con pedido:<id>)
create or replace function public.pedido_empaque() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform caja_empaque_sacar(new.items, 'pedido:' || new.id, 'Pedido web ' || new.code, 'Pedidos web');
  return null;
exception when others then
  raise warning 'empaque: %', sqlerrm; return null;
end $$;
revoke all on function public.pedido_empaque() from public, anon, authenticated;
drop trigger if exists pedido_empaque on public.orders;
create trigger pedido_empaque after update of status on public.orders
  for each row when (new.status = 'entregado' and old.status is distinct from 'entregado')
  execute function public.pedido_empaque();

-- Con cuánto se considera "poco": lo que se puso a mano o, si no, 20 descartables / 2 mochis de la carta (igual que js/caja.js)
create or replace function public.caja_stock_poco(p_item uuid) returns int
language sql stable security definer set search_path = public as $$
  select case when i.minimo > 0 then i.minimo
              when exists (select 1 from costo_insumos c where i.legacy_id = 'insumo:' || c.id and c.tipo = 'packaging') then 20
              when exists (select 1 from products p where p.id = i.product_id and p.activo) then 2
              else 0 end
    from caja_stock_items i where i.id = p_item
$$;
revoke all on function public.caja_stock_poco(uuid) from public, anon, authenticated;

-- Avisa una sola vez al pasar a "poco" y otra al terminarse
create or replace function public.caja_stock_aviso() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_hay int; v_antes int; v_poco int;
begin
  select cafe + produ into v_hay from caja_stock_actual where id = new.item_id and activo;
  if v_hay is null then return null; end if;
  v_antes := v_hay - new.delta; v_poco := caja_stock_poco(new.item_id);
  if (v_antes > v_poco and v_hay <= v_poco) or (v_antes > 0 and v_hay <= 0) then
    perform equipo_avisar('stock', new.item_id);
  end if;
  return null;
exception when others then
  return null; -- un aviso que falla nunca frena nada
end $$;
revoke all on function public.caja_stock_aviso() from public, anon, authenticated;
drop trigger if exists caja_stock_aviso on public.caja_stock_mov;
create trigger caja_stock_aviso after insert on public.caja_stock_mov
  for each row when (new.delta < 0 and new.motivo <> 'traslado')
  execute function public.caja_stock_aviso();
