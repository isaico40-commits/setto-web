-- 098 · Compras, gastos y producción desde el Local.
--   1) caja_compras.insumo_id: cada cosa de la lista de compras queda atada a su insumo. Si el nombre coincide se ata sola (venga
--      de la lista, del stock o de la app de compras). Lo atado lleva siempre el nombre del insumo: así caja_compra_cargar (091)
--      la tilda al comprar y el stock (090) no la anota dos veces, sin tocar esas funciones.
--   2) caja_categoria_gasto: crear una categoría de gasto. Arranca creada "Comida".
--   3) caja_produccion_catalogo / caja_produccion_cargar: la tanda de mochis desde el Local, mostrando antes qué insumos baja.
--      El descuento lo sigue haciendo el trigger de la 089 con la receta de cada mochi, igual que al sumar en Caja → Stock.
--   Se puede correr más de una vez. No borra filas.

/* ---------- 1) lista de compras ↔ insumos ---------- */
alter table public.caja_compras add column if not exists insumo_id uuid references public.costo_insumos(id);
create index if not exists caja_compras_insumo_idx on public.caja_compras (insumo_id) where insumo_id is not null;

create or replace function public.caja_compra_vincular() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_nom text := caja_compra_norm(new.item); v_id uuid; v_ins text;
begin
  if new.insumo_id is null then
    select id into v_id from costo_insumos
     where activo and (caja_compra_norm(nombre) = v_nom
        or regexp_replace(caja_compra_norm(nombre), '(es|s)$', '') = regexp_replace(v_nom, '(es|s)$', ''))
     order by (caja_compra_norm(nombre) = v_nom) desc, orden limit 1;
    new.insumo_id := v_id;
  end if;
  if new.insumo_id is not null then
    select nombre into v_ins from costo_insumos where id = new.insumo_id;
    new.item := left(coalesce(v_ins, new.item), 100);
  end if;
  return new;
end $$;
revoke all on function public.caja_compra_vincular() from public, anon, authenticated;
create or replace trigger caja_compra_vincular before insert or update of item, insumo_id on public.caja_compras
  for each row execute function public.caja_compra_vincular();

-- si le cambian el nombre al insumo, lo pendiente también cambia
create or replace function public.caja_compra_renombrar() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update caja_compras set item = left(new.nombre, 100) where insumo_id = new.id and estado = 'pendiente';
  return null;
end $$;
revoke all on function public.caja_compra_renombrar() from public, anon, authenticated;
create or replace trigger caja_compra_renombrar after update of nombre on public.costo_insumos
  for each row when (new.nombre is distinct from old.nombre) execute function public.caja_compra_renombrar();

-- lo que hoy está pendiente (el trigger busca el insumo)
update public.caja_compras set item = item where estado = 'pendiente' and insumo_id is null;

/* ---------- 2) categorías de gastos ---------- */
create or replace function public.caja_categoria_gasto(p_nombre text) returns public.caja_categorias
language plpgsql security definer set search_path = public as $$
declare v_nom text := left(btrim(regexp_replace(coalesce(p_nombre, ''), '\s+', ' ', 'g')), 40); v_id text; c caja_categorias;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  if length(v_nom) < 2 then raise exception 'Escribí el nombre de la categoría'; end if;
  perform pg_advisory_xact_lock(hashtext('caja_categoria_gasto'));
  -- si ya está (aunque sea con otras mayúsculas o acentos) se usa esa
  update caja_categorias set activa = true where id = (select id from caja_categorias
    where tipo = 'gasto' and caja_compra_norm(nombre) = caja_compra_norm(v_nom) order by activa desc, orden limit 1) returning * into c;
  if c.id is not null then return c; end if;
  v_id := 'g_' || left(btrim(regexp_replace(caja_compra_norm(v_nom), '[^a-z0-9]+', '_', 'g'), '_'), 30);
  if v_id = 'g_' or exists (select 1 from caja_categorias where id = v_id) then v_id := left(v_id, 24) || '_' || left(md5(clock_timestamp()::text), 6); end if;
  insert into caja_categorias (id, nombre, tipo, orden) values (v_id, upper(left(v_nom, 1)) || substr(v_nom, 2), 'gasto', 7) returning * into c;
  return c;
end $$;
revoke all on function public.caja_categoria_gasto(text) from public, anon;
grant execute on function public.caja_categoria_gasto(text) to authenticated;

insert into public.caja_categorias (id, nombre, tipo, orden)
select 'g_comida', 'Comida', 'gasto', 7
 where not exists (select 1 from public.caja_categorias where tipo = 'gasto' and public.caja_compra_norm(nombre) = 'comida')
on conflict (id) do nothing;

/* ---------- 3) tanda de mochis ---------- */
-- Cada mochi activo con lo que lleva UNO según su receta (preparaciones abiertas, con rinde y merma). Sin packaging: ese baja al vender.
create or replace function public.caja_produccion_catalogo() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  return jsonb_build_object(
    'descuenta', exists (select 1 from settings where key = 'stock_empaque' and value->>'mochi' = 'produccion'),
    'mochis', coalesce((select jsonb_agg(jsonb_build_object('item', i.id, 'nombre', i.nombre, 'hay', a.cafe + a.produ, 'product', i.product_id, 'receta', r.id is not null,
        'insumos', coalesce((select jsonb_agg(jsonb_build_object('insumo', c.insumo_id, 'qty', c.qty))
            from caja_receta_insumos(jsonb_build_array(jsonb_build_object('receta', r.id, 'qty', 1))) c
            join costo_insumos ci on ci.id = c.insumo_id and ci.tipo <> 'packaging'), '[]'::jsonb)) order by i.orden, i.nombre)
      from caja_stock_items i join caja_stock_actual a on a.id = i.id
      left join lateral (select x.id from costo_recetas x join products p on p.id = x.product_id and p.categoria = 'mochi'
                          where x.product_id = i.product_id and x.tipo = 'producto' and x.activo limit 1) r on true
     where i.activo and coalesce(i.legacy_id, '') not like 'insumo:%'), '[]'::jsonb));
end $$;
revoke all on function public.caja_produccion_catalogo() from public, anon;
grant execute on function public.caja_produccion_catalogo() to authenticated;

-- p_lineas: [{ item, cantidad }]. p_key evita que un doble toque la cargue dos veces.
create or replace function public.caja_produccion_cargar(p_key uuid, p_lineas jsonb, p_por text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_leg text := 'tanda:' || p_key; l jsonb; n int := 0; v_cant int; v_item uuid; v_movs uuid[] := '{}'; v_id uuid;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  if coalesce(btrim(p_por), '') = '' then raise exception 'Elegí quién está cargando'; end if;
  if p_key is null then raise exception 'Falta la clave de la tanda'; end if;
  if coalesce(jsonb_typeof(p_lineas), '') <> 'array' or jsonb_array_length(p_lineas) = 0 then raise exception 'Poné cuántos hiciste'; end if;
  perform pg_advisory_xact_lock(hashtext(v_leg));
  if exists (select 1 from caja_stock_mov where legacy_id like v_leg || ':%') then return jsonb_build_object('repetida', true); end if;
  for l in select * from jsonb_array_elements(p_lineas) loop
    n := n + 1; v_cant := (l->>'cantidad')::int; v_item := (l->>'item')::uuid;
    if v_cant is null or v_cant < 1 or v_cant > 999 then raise exception 'Revisá las cantidades'; end if;
    if not exists (select 1 from caja_stock_items where id = v_item and activo and coalesce(legacy_id, '') not like 'insumo:%') then raise exception 'Uno de los mochis ya no está en el stock'; end if;
    insert into caja_stock_mov (item_id, lugar, delta, motivo, registro, legacy_id)
    values (v_item, 'cafe', v_cant, 'produccion', p_por, v_leg || ':' || n) returning id into v_id;
    v_movs := v_movs || v_id;
  end loop;
  return jsonb_build_object('insumos', (select count(distinct m.item_id) from caja_stock_mov m join unnest(v_movs) t(id) on m.legacy_id like 'prod:' || t.id || ':%'));
end $$;
revoke all on function public.caja_produccion_cargar(uuid, jsonb, text) from public, anon;
grant execute on function public.caja_produccion_cargar(uuid, jsonb, text) to authenticated;
