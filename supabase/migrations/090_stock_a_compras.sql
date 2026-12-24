-- 090 · Lo que queda poco se anota solo en la lista de compras.
--   1) Materias primas en g/ml sin mínimo propio: "poco" = un cuarto del paquete (antes avisaba recién al terminarse).
--      Leche, azúcar, hielo y matcha arrancan con un mínimo a mano, porque un cuarto de paquete no alcanza para 5 bebidas.
--   2) Cuando un insumo baja a poco se agrega a caja_compras (creada_por 'Stock', con el lugar del último precio) y, si se
--      termina, pasa a urgente. No se repite si ya está pendiente, tampoco si alguien lo anotó a mano con el mismo nombre.
--   3) Si un conteo o una venta anulada lo vuelve a dejar arriba, se saca de la lista. Si fue por una compra cargada en Stock,
--      queda para tildarlo o cargar el gasto.
--   Los mochis no van (se producen). La pulpa de mango es casera: lo que se anota es el mango (settings.stock_compras.casero).
--   No borra nada.

-- Con cuánto se considera "poco" (igual que pocoDe en js/caja.js)
create or replace function public.caja_stock_poco(p_item uuid) returns int
language sql stable security definer set search_path = public as $$
  select case when i.minimo > 0 then i.minimo
              when c.tipo = 'packaging' then 20
              when c.id is not null and c.unidad in ('g', 'ml') then coalesce(round(c.paquete * 0.25), 0)::int
              when exists (select 1 from products p where p.id = i.product_id and p.activo) then 2
              else 0 end
    from caja_stock_items i left join costo_insumos c on i.legacy_id = 'insumo:' || c.id
   where i.id = p_item
$$;
revoke all on function public.caja_stock_poco(uuid) from public, anon, authenticated;

update public.caja_stock_items i set minimo = v.m
  from (values ('leche entera', 2000), ('azúcar', 500), ('hielo', 1000), ('matcha', 15)) v(n, m), public.costo_insumos c
 where i.legacy_id = 'insumo:' || c.id and lower(trim(c.nombre)) = v.n and c.activo and i.minimo = 0
   and exists (select 1 from public.caja_stock_mov m where m.item_id = i.id and m.estado = 'activo');

insert into public.settings (key, value)
select 'stock_compras', jsonb_build_object('casero', coalesce(jsonb_object_agg(p.id, m.id), '{}'::jsonb))
  from public.costo_insumos p, public.costo_insumos m
 where p.nombre = 'Pulpa de mango' and p.activo and m.nombre = 'Mango' and m.activo
on conflict (key) do nothing;

create or replace function public.caja_compra_norm(t text) returns text
language sql immutable set search_path = public as $$
  select translate(lower(btrim(regexp_replace(coalesce(t, ''), '\s+', ' ', 'g'))), 'áéíóúüñ', 'aeiouun')
$$;
revoke all on function public.caja_compra_norm(text) from public, anon, authenticated;

-- Anota un ítem del stock en la lista (o lo pasa a urgente si ya estaba y se terminó)
create or replace function public.caja_compra_de_stock(p_item uuid, p_hay int) returns void
language plpgsql security definer set search_path = public as $$
declare v_ins costo_insumos; v_comprar costo_insumos; v_id uuid; v_lugar text; v_nota text; v_cas text;
begin
  select c.* into v_ins from caja_stock_items i join costo_insumos c on i.legacy_id = 'insumo:' || c.id
   where i.id = p_item and i.activo and c.activo;
  if v_ins.id is null then return; end if;
  select value->'casero'->>v_ins.id::text into v_cas from settings where key = 'stock_compras';
  if v_cas is not null then select * into v_comprar from costo_insumos where id::text = v_cas and activo; end if;
  if v_comprar.id is null then v_comprar := v_ins; end if;

  perform pg_advisory_xact_lock(hashtext('compra:' || v_comprar.id)); -- dos ventas a la vez no lo anotan dos veces
  select id into v_id from caja_compras
   where estado = 'pendiente' and (legacy_id like 'stock:' || p_item || ':%' or caja_compra_norm(item) = caja_compra_norm(v_comprar.nombre))
   order by created_at limit 1;
  if v_id is not null then
    if p_hay <= 0 then update caja_compras set urgente = true where id = v_id and not urgente; end if;
    return;
  end if;
  -- ya lo compraron y falta cargarlo en Stock: no volver a pedirlo
  if exists (select 1 from caja_compras where estado = 'comprado' and legacy_id like 'stock:' || p_item || ':%'
              and comprada_at > now() - interval '3 days') then return; end if;

  select nullif(btrim(regexp_replace(coalesce(lugar, ''), '\s*\(.*\)\s*$', '')), '') into v_lugar
    from costo_precio_actual where insumo_id = v_comprar.id;
  v_nota := case when p_hay <= 0 then 'No queda' else 'Quedaban ' || p_hay || ' ' || v_ins.unidad end
         || case when v_comprar.id <> v_ins.id then ' de ' || v_ins.nombre else '' end;
  insert into caja_compras (item, donde, urgente, nota, creada_por, legacy_id)
  values (left(v_comprar.nombre, 100), v_lugar, p_hay <= 0, v_nota, 'Stock', 'stock:' || p_item || ':' || gen_random_uuid());
end $$;
revoke all on function public.caja_compra_de_stock(uuid, int) from public, anon, authenticated;

create or replace function public.caja_stock_a_compras() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_hay int; v_antes int; v_poco int;
begin
  select cafe + produ into v_hay from caja_stock_actual where id = new.item_id and activo;
  if v_hay is null then return null; end if;
  v_poco := caja_stock_poco(new.item_id);
  v_antes := v_hay - case when tg_op = 'INSERT' then new.delta when new.estado = 'activo' then new.delta else -new.delta end;
  if v_hay <= v_poco then
    if v_antes > v_poco or (v_antes > 0 and v_hay <= 0) or (new.motivo = 'conteo' and new.estado = 'activo') then
      perform caja_compra_de_stock(new.item_id, v_hay);
    end if;
  elsif v_antes <= v_poco and new.motivo <> 'produccion' then
    update caja_compras set estado = 'quitada' where estado = 'pendiente' and legacy_id like 'stock:' || new.item_id || ':%';
  end if;
  return null;
exception when others then
  raise warning 'stock a compras: %', sqlerrm; return null; -- la lista nunca frena una venta
end $$;
revoke all on function public.caja_stock_a_compras() from public, anon, authenticated;
create or replace trigger caja_stock_a_compras_alta after insert on public.caja_stock_mov
  for each row when (new.motivo <> 'traslado' and new.estado = 'activo') execute function public.caja_stock_a_compras();
create or replace trigger caja_stock_a_compras_cambio after update of estado on public.caja_stock_mov
  for each row when (new.motivo <> 'traslado' and old.estado is distinct from new.estado) execute function public.caja_stock_a_compras();

-- Cambiar a mano con cuánto avisar también cuenta
create or replace function public.caja_stock_minimo_a_compras() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_hay int;
begin
  select cafe + produ into v_hay from caja_stock_actual where id = new.id and activo;
  if v_hay <= caja_stock_poco(new.id) and exists (select 1 from caja_stock_mov m where m.item_id = new.id and m.estado = 'activo') then
    perform caja_compra_de_stock(new.id, v_hay);
  end if;
  return null;
exception when others then
  raise warning 'stock a compras: %', sqlerrm; return null;
end $$;
revoke all on function public.caja_stock_minimo_a_compras() from public, anon, authenticated;
create or replace trigger caja_stock_minimo_a_compras after update of minimo on public.caja_stock_items
  for each row when (new.minimo > old.minimo) execute function public.caja_stock_minimo_a_compras();

-- Lo que hoy ya está en poco entra a la lista
do $$
declare r record;
begin
  for r in select a.id, a.cafe + a.produ as hay from caja_stock_actual a
            where a.activo and a.cafe + a.produ <= caja_stock_poco(a.id)
              and exists (select 1 from caja_stock_mov m where m.item_id = a.id and m.estado = 'activo')
  loop perform caja_compra_de_stock(r.id, r.hay::int); end loop;
end $$;
