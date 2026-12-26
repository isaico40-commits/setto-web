-- 093 · Local: al crear o editar un producto se elige ahí mismo qué descuenta del stock.
--   - Recetas e insumos: siguen en la receta del producto (local_productos.receta_id, migración 091). Una línea puede ser
--     otra receta ya cargada (ej. "Cafe + Medialuna"): si esa receta cambia, este producto cambia con ella.
--   - Mochis ya armados: local_productos.stock = [{"item": <caja_stock_items.id>, "qty": 1}]. Bajan del stock de mochis (con su
--     packaging), no por ingredientes, que ya se descontaron al producirlos.
--   - local_vinculo_guardar guarda las dos cosas juntas.
--   Se puede correr más de una vez. No borra filas. Requiere la 091.

alter table public.local_productos add column if not exists stock jsonb not null default '[]'::jsonb;

-- p_lineas = [{insumo_id | sub_id, cantidad, parte}] · p_stock = [{item, qty}] · las dos vacías = el producto no descuenta nada
create or replace function public.local_vinculo_guardar(p_lp uuid, p_lineas jsonb, p_stock jsonb, p_por text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare lp local_productos; r costo_recetas; x jsonb; v_stock jsonb := '[]'::jsonb; v_q numeric;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  if coalesce(btrim(p_por), '') = '' then raise exception 'Elegí quién está cargando'; end if;
  select * into lp from local_productos where id = p_lp for update;
  if lp.id is null then raise exception 'No encontré ese producto del local'; end if;
  if coalesce(jsonb_typeof(p_lineas), 'null') <> 'array' or coalesce(jsonb_typeof(p_stock), 'null') <> 'array' then raise exception 'Faltan datos'; end if;
  if jsonb_array_length(p_lineas) > 60 or jsonb_array_length(p_stock) > 20 then raise exception 'Son demasiadas cosas para un solo producto'; end if;

  for x in select * from jsonb_array_elements(p_stock) loop
    v_q := (x->>'qty')::numeric;
    if v_q is null or v_q < 1 or v_q > 50 or v_q <> trunc(v_q) then raise exception 'Los mochis van de a uno (1, 2, 3…)'; end if;
    if not exists (select 1 from caja_stock_items where id = (x->>'item')::uuid and coalesce(legacy_id, '') not like 'insumo:%') then
      raise exception 'No encontré uno de los mochis en el stock';
    end if;
    v_stock := v_stock || jsonb_build_object('item', x->>'item', 'qty', v_q::int);
  end loop;
  update local_productos set stock = v_stock where id = lp.id and stock is distinct from v_stock;

  select * into r from costo_recetas where id = lp.receta_id and activo;
  if jsonb_array_length(p_lineas) > 0 then
    -- lo que no se edita desde el Local (rinde, merma y nota) queda como estaba
    perform local_receta_guardar(lp.id, jsonb_build_object('rinde', coalesce(r.rinde, 1), 'merma', coalesce(r.merma, 0), 'nota', r.nota, 'activo', true), p_lineas, p_por);
  elsif lp.receta_id is not null then
    update local_productos set receta_id = null where id = lp.id;
    -- la receta se oculta, salvo que otra la esté usando
    if r.id is not null and not exists (select 1 from costo_receta_lineas l join costo_recetas o on o.id = l.receta_id where l.sub_id = r.id and o.activo) then
      perform costo_receta_guardar(r.id, jsonb_build_object('nombre', r.nombre, 'tipo', r.tipo, 'rinde', r.rinde, 'rinde_unidad', r.rinde_unidad, 'merma', r.merma, 'nota', r.nota, 'activo', false), null, p_por);
    end if;
  end if;
  return (select to_jsonb(y) from local_productos y where y.id = lp.id);
end $$;
revoke all on function public.local_vinculo_guardar(uuid, jsonb, jsonb, text) from public, anon;
grant execute on function public.local_vinculo_guardar(uuid, jsonb, jsonb, text) to authenticated;

-- Mochis que lleva una venta: igual que en la 059, más los vinculados a un producto del Local.
-- Un mochi del stock que no está en la carta sale como 'stock:<id del ítem>' (lo entiende caja_venta_stock).
create or replace function public.caja_mochis_de_items(p_items jsonb)
returns table(product_id text, qty integer)
language sql stable security definer set search_path = public as $$
  select m.mochi, sum(m.q)::int from (
    select case
             when x->>'id' = 'premio' then
               (select set_mochi from products where categoria = 'set'
                  and nombre = substring(x->>'nombre' from '^Premio Setto Club: (.*) \([0-9]+ oz\) de regalo$') limit 1)
             else
               (select case when categoria = 'set' or (categoria = 'especial' and coalesce(formato,'mochi') = 'set') then set_mochi
                            when categoria = 'mochi' then id
                            when categoria = 'especial' and coalesce(formato,'mochi') = 'mochi' then coalesce(oferta_de, id) end
                  from products where id = x->>'id')
           end as mochi,
           greatest(coalesce((x->>'qty')::int, 1), 1) as q
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) x
    union all
    select mm.id, greatest(coalesce((x->>'qty')::int, 1), 1)
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) x
      cross join lateral jsonb_array_elements_text(case when jsonb_typeof(x->'mochis') = 'array' then x->'mochis' else '[]'::jsonb end) as mm(id)
    union all
    select coalesce(i.product_id, 'stock:' || i.id), greatest(coalesce((x->>'qty')::int, 1), 1) * (s->>'qty')::int
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) x
      join local_productos lp on x->>'id' = 'lp:' || lp.id
      cross join lateral jsonb_array_elements(lp.stock) s
      join caja_stock_items i on i.id = (s->>'item')::uuid
  ) m
  where m.mochi is not null
  group by m.mochi
$$;

-- Igual que en la 048, más los mochis que no están en la carta
create or replace function public.caja_venta_stock() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record; v_item uuid; n int := 0; v_quien text; v_det text;
begin
  if coalesce(new.legacy_id, '') like 'pedido:%' then return null; end if;
  if tg_op = 'UPDATE' then
    if old.items is not distinct from new.items and old.estado is not distinct from new.estado then
      return null;
    end if;
    v_quien := coalesce(nullif(trim(case when new.estado = 'anulado' then new.anulado_por else new.editado_por end), ''), new.registro);
    update caja_stock_mov set estado = 'anulado', anulado_por = v_quien
     where legacy_id like 'venta:' || new.id || ':%' and estado = 'activo';
  else
    v_quien := new.registro;
  end if;
  if new.estado <> 'activo' or new.tipo <> 'entrada' or new.items is null then return null; end if;
  v_det := left(coalesce(nullif(trim(new.detalle), ''), 'Venta'), 80);
  for r in select * from caja_mochis_de_items(new.items) loop
    n := n + 1;
    select id into v_item from caja_stock_items where (product_id = r.product_id or 'stock:' || id = r.product_id) and activo;
    continue when v_item is null;
    insert into caja_stock_mov (item_id, lugar, delta, motivo, nota, registro, legacy_id)
    values (v_item, 'cafe', -r.qty, 'venta', v_det, v_quien,
            'venta:' || new.id || ':' || n || ':' || md5(clock_timestamp()::text || n));
  end loop;
  return null;
end $$;
