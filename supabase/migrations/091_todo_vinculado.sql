-- 091 · Costos, Stock, Compras y Local hablan entre sí.
--   1) caja_compra_cargar: una compra se carga una sola vez y hace todo: gasto en la Caja, precio en Costos, suma al stock y
--      tilda la lista. Al anular ese gasto vuelve todo atrás (el precio queda guardado como anulado, no se borra).
--   2) Los productos propios del Local pueden llevar receta (local_productos.receta_id): dan su costo y descuentan stock al venderse.
--      Arrancan cargadas las recetas estándar con las que se calcularon sus costos el 23/12.
--   3) Una sola receta por producto: el especial que es oferta de un producto de la carta (oferta_de) usa la de ese producto.
--   4) Cada combo de membresía usado descuenta la receta de "Cafe + Medialuna"; si se deshace, vuelve.
--   Se puede correr más de una vez. No borra filas.

/* ---------- 1) compras ---------- */
alter table public.costo_precios add column if not exists compra_id uuid;
alter table public.costo_precios add column if not exists anulado_at timestamptz;
create index if not exists costo_precios_compra_idx on public.costo_precios (compra_id) where compra_id is not null;
alter policy "costo_precios lee" on public.costo_precios using (public.is_staff() and anulado_at is null);

create or replace view public.costo_precio_actual with (security_invoker = true) as
  select distinct on (p.insumo_id) p.insumo_id, p.id as precio_id, p.precio, p.paquete,
         round(p.precio / p.paquete, 6) as por_unidad, p.fecha, p.origen, p.lugar, p.registro, p.created_at, p.detalle
  from public.costo_precios p
  where p.anulado_at is null
  order by p.insumo_id, p.fecha desc, p.created_at desc;

-- p_datos: { key, fecha, lugar, total, cuenta_id | socio_id | sin_gasto,
--            lineas: [{ compra, insumo | nuevo {nombre, tipo, unidad}, nombre, paquetes, paquete, precio }] }
--   precio = lo que salió cada paquete. Una línea sin insumo solo suma al gasto. key evita que un doble toque la cargue dos veces.
create or replace function public.caja_compra_cargar(p_datos jsonb, p_por text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_key uuid := (p_datos->>'key')::uuid; v_leg text; v_mov uuid; l jsonb; n int := 0;
  v_hoy date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_fecha date := coalesce(nullif(p_datos->>'fecha', '')::date, v_hoy);
  v_lugar text := nullif(btrim(p_datos->>'lugar'), '');
  v_sin boolean := coalesce((p_datos->>'sin_gasto')::boolean, false);
  v_ins costo_insumos; v_id uuid; v_item uuid; v_precio numeric; v_paqs numeric; v_paq numeric; v_cant int; v_nom text; v_pid uuid;
  v_suma numeric := 0; v_mat numeric := 0; v_pack numeric := 0; v_total numeric; v_noms text[] := '{}'; v_ids uuid[] := '{}'; v_det text;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  if coalesce(btrim(p_por), '') = '' then raise exception 'Elegí quién está cargando'; end if;
  if v_key is null then raise exception 'Falta la clave de la compra'; end if;
  if v_fecha > v_hoy then raise exception 'La fecha no puede ser futura'; end if;
  if coalesce(jsonb_typeof(p_datos->'lineas'), '') <> 'array' or jsonb_array_length(p_datos->'lineas') = 0 then raise exception 'Agregá qué compraste'; end if;
  if jsonb_array_length(p_datos->'lineas') > 60 then raise exception 'Son demasiadas cosas para una sola compra'; end if;
  v_leg := 'compra:' || v_key;
  perform pg_advisory_xact_lock(hashtext(v_leg));
  select id into v_mov from caja_movimientos where legacy_id = v_leg;
  if v_mov is not null or exists (select 1 from caja_stock_mov where legacy_id like v_leg || ':%') then
    return jsonb_build_object('movimiento', v_mov, 'repetida', true);
  end if;

  for l in select * from jsonb_array_elements(p_datos->'lineas') loop
    n := n + 1; v_ins := null;
    v_paqs := coalesce((l->>'paquetes')::numeric, 1); v_precio := nullif((l->>'precio')::numeric, 0);
    if v_paqs <= 0 or v_paqs > 10000 then raise exception 'Revisá la cantidad de %', coalesce(l->>'nombre', 'la compra'); end if;
    if v_precio < 0 or v_precio > 100000000 then raise exception 'Revisá el precio de %', coalesce(l->>'nombre', 'la compra'); end if;
    v_id := nullif(l->>'insumo', '')::uuid;
    if v_id is null and jsonb_typeof(l->'nuevo') = 'object' then
      v_id := costo_insumo_guardar(null, l->'nuevo'->>'nombre', l->'nuevo'->>'tipo', l->'nuevo'->>'unidad', (l->>'paquete')::numeric, true, p_por);
    end if;

    if v_id is not null then
      select * into v_ins from costo_insumos where id = v_id;
      if v_ins.id is null then raise exception 'No encontré uno de los insumos'; end if;
      v_nom := v_ins.nombre; v_paq := (l->>'paquete')::numeric;
      if coalesce(v_paq, 0) <= 0 then raise exception 'Poné cuánto trae el paquete de %', v_nom; end if;
      if v_paqs * v_paq > 100000000 then raise exception 'Revisá la cantidad de %', v_nom; end if;
      v_cant := round(v_paqs * v_paq);
      if v_cant < 1 then raise exception 'Revisá la cantidad de %', v_nom; end if;
      if v_precio is not null then
        if v_lugar is null then raise exception 'Elegí dónde lo compraste'; end if;
        v_pid := costo_precio_cargar(v_ins.id, v_precio, v_paq, v_fecha, v_lugar, 'compras', p_por, null);
        update costo_precios set compra_id = v_key where id = v_pid;
      end if;
      -- su ítem en el stock (si no estaba, se crea; si estaba oculto, vuelve)
      select id into v_item from caja_stock_items where legacy_id = 'insumo:' || v_ins.id;
      if v_item is null then
        insert into caja_stock_items (nombre, unidad, legacy_id, orden)
        values (v_nom || case when exists (select 1 from caja_stock_items where nombre = v_nom) then ' (insumo)' else '' end, v_ins.unidad, 'insumo:' || v_ins.id, 700)
        returning id into v_item;
      else update caja_stock_items set activo = true where id = v_item and not activo; end if;
      insert into caja_stock_mov (item_id, lugar, delta, motivo, nota, registro, legacy_id)
      values (v_item, 'cafe', v_cant, 'produccion', 'Compra', p_por, v_leg || ':' || n);
      -- lo que estaba en la lista por este insumo, aunque no se haya tildado
      v_ids := v_ids || coalesce((select array_agg(id) from caja_compras where estado = 'pendiente'
                 and (legacy_id like 'stock:' || v_item || ':%' or caja_compra_norm(item) = caja_compra_norm(v_nom))), '{}');
    else
      v_nom := nullif(left(btrim(l->>'nombre'), 60), '');
      if v_nom is null then raise exception 'Falta el nombre de una de las cosas'; end if;
    end if;
    if nullif(l->>'compra', '') is not null then v_ids := v_ids || (l->>'compra')::uuid; end if;
    v_noms := v_noms || (v_nom || case when v_paqs <> 1 then ' x' || replace(trim_scale(v_paqs)::text, '.', ',') else '' end);
    v_suma := v_suma + coalesce(v_precio, 0) * v_paqs;
    if v_ins.tipo = 'packaging' then v_pack := v_pack + coalesce(v_precio, 0) * v_paqs; else v_mat := v_mat + coalesce(v_precio, 0) * v_paqs; end if;
  end loop;

  if not v_sin then
    v_total := round(coalesce(nullif((p_datos->>'total')::numeric, 0), v_suma), 2);
    if v_total <= 0 or v_total > 1000000000 then raise exception 'Poné cuánto pagaste'; end if;
    v_det := case when v_lugar is not null then v_lugar || ': ' else '' end || array_to_string(v_noms, ', ');
    if length(v_det) > 140 then v_det := left(v_det, 139) || '…'; end if;
    if nullif(p_datos->>'cuenta_id', '') is not null
       and not exists (select 1 from caja_cuentas where id = p_datos->>'cuenta_id' and activa and not coalesce(por_cobrar, false)) then raise exception 'Con esa cuenta no se puede pagar'; end if;
    insert into caja_movimientos (fecha, tipo, detalle, monto, categoria_id, cuenta_id, socio_id, registro, legacy_id)
    values (v_fecha, 'gasto', v_det, v_total, case when v_pack > v_mat then 'packaging' else 'insumos' end,
            nullif(p_datos->>'cuenta_id', ''), nullif(p_datos->>'socio_id', ''), p_por, v_leg)
    returning id into v_mov;
  end if;
  update caja_compras set estado = 'comprado', comprada_por = p_por, comprada_at = now(), movimiento_id = v_mov
   where id = any(v_ids) and estado = 'pendiente';
  return jsonb_build_object('movimiento', v_mov, 'total', v_total);
end $$;
revoke all on function public.caja_compra_cargar(jsonb, text) from public, anon;
grant execute on function public.caja_compra_cargar(jsonb, text) to authenticated;

-- Anular el gasto de una compra devuelve todo: stock, precio y lista
create or replace function public.caja_compra_anulada() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update caja_compras set estado = 'pendiente', comprada_por = null, comprada_at = null, movimiento_id = null where movimiento_id = new.id and estado = 'comprado';
  update caja_stock_mov set estado = 'anulado', anulado_por = new.anulado_por where legacy_id like new.legacy_id || ':%' and estado = 'activo';
  update costo_precios set anulado_at = now() where compra_id = substring(new.legacy_id from 8)::uuid and anulado_at is null;
  return null;
end $$;
revoke all on function public.caja_compra_anulada() from public, anon, authenticated;
create or replace trigger caja_compra_anulada after update of estado on public.caja_movimientos
  for each row when (new.legacy_id like 'compra:%' and new.estado = 'anulado' and old.estado = 'activo')
  execute function public.caja_compra_anulada();

/* ---------- 2) recetas de los productos del Local ---------- */
-- La receta es una más de Costos (tipo 'base', rinde 1 u): así calcula el costo igual que las preparaciones y se puede usar dentro de otra.
alter table public.local_productos add column if not exists receta_id uuid references public.costo_recetas(id);

create or replace function public.local_receta_guardar(p_lp uuid, p_datos jsonb, p_lineas jsonb, p_por text) returns uuid
language plpgsql security definer set search_path = public as $$
declare lp local_productos; v_id uuid; v_nom text;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  select * into lp from local_productos where id = p_lp for update;
  if lp.id is null then raise exception 'No encontré ese producto del local'; end if;
  v_nom := lp.nombre || ' (Local)';
  if exists (select 1 from costo_recetas where activo and tipo = 'base' and lower(trim(nombre)) = lower(v_nom) and id is distinct from lp.receta_id) then
    v_nom := v_nom || ' ' || left(lp.id::text, 4);
  end if;
  v_id := costo_receta_guardar(lp.receta_id, p_datos || jsonb_build_object('nombre', v_nom, 'tipo', 'base', 'rinde_unidad', 'u'), p_lineas, p_por);
  update local_productos set receta_id = v_id where id = lp.id and receta_id is distinct from v_id;
  return v_id;
end $$;
revoke all on function public.local_receta_guardar(uuid, jsonb, jsonb, text) from public, anon;
grant execute on function public.local_receta_guardar(uuid, jsonb, jsonb, text) to authenticated;

-- Recetas estándar del 23/12 (recetas-local-16oz.xlsx), solo para los que todavía no tienen
do $$
declare
  v8 constant text := 'Vaso polipapel 8oz:1,Tapa vaso polipapel 8oz:1'; v12 constant text := 'Vaso polipapel 12oz:1,Tapa vaso polipapel 12oz:1';
  v16 constant text := 'Vaso Darnel 16 oz:1,Tapa vaso plastico darnel 16oz:1,stickers:1';
  r record; x text; v_rec uuid; v_ins uuid; v_sub uuid; k int; v_falta text;
begin
  for r in
    select lp.id, lp.nombre, v.rec from (values
      ('Espresso', 'Cafe cabrales brazil:15,' || v8), ('Americano', 'Cafe cabrales brazil:15,' || v8),
      ('Cortado', 'Cafe cabrales brazil:15,Leche entera:60,' || v8), ('Lagrima', 'Cafe cabrales brazil:15,Leche entera:150,' || v8),
      ('Latte', 'Cafe cabrales brazil:15,Leche entera:180,' || v8), ('Matcha Latte', 'Matcha:3,Leche entera:180,' || v8),
      ('Espresso doble', 'Cafe cabrales brazil:30,' || v12), ('Americano doble', 'Cafe cabrales brazil:30,' || v12),
      ('Cortado doble', 'Cafe cabrales brazil:30,Leche entera:100,' || v12), ('Lagrima doble', 'Cafe cabrales brazil:30,Leche entera:200,' || v12),
      ('Medialuna', 'docena de medialunas:1'), ('Roll de canela', 'Roll de Canela:1'), ('Gaseosa', 'Gaseosa linea coca:1'), ('monoporcion', 'Monoporcion torta:0.5'),
      ('Tostado 4 triángulos', 'Tostado:4'), ('Medio Tostado', 'Tostado:2'),
      -- el café del combo es un promedio de espresso, cortado, lágrima y latte
      ('Cafe + Medialuna', 'Cafe cabrales brazil:15,Leche entera:97.5,docena de medialunas:1,' || v8),
      ('Galeria Cafe + medialuna', 'Cafe cabrales brazil:15,Leche entera:97.5,docena de medialunas:1,' || v8),
      ('Cafe + Medialuna JyQ', 'Cafe cabrales brazil:15,Leche entera:97.5,docena de medialunas:1,Jamon y queso:40,' || v8),
      ('Licuado Banana', 'bananas:180,Leche entera:250,Azúcar:15,hielo:80,' || v16), ('Licuado Frutilla', 'Frutillas:150,Leche entera:250,Azúcar:20,hielo:80,' || v16),
      ('Licuado Durazno', 'Duraznos:180,Leche entera:250,Azúcar:15,hielo:80,' || v16),
      ('Licuado Banana Frutilla', 'bananas:100,Frutillas:80,Leche entera:250,Azúcar:15,hielo:80,' || v16),
      ('Smoothie Frutos Rojos', 'Frutos Rojos:120,bananas:60,Leche entera:150,>Simple Syrup:20,hielo:120,' || v16),
      ('Smoothie Mango Maracuyá', 'Mango:150,Maracuya:40,>Simple Syrup:20,hielo:120,' || v16),
      ('Smoothie Tropical', 'Anana:0.1667,Mango:80,bananas:60,>Simple Syrup:20,hielo:120,' || v16),
      ('Smoothie Strawberry Matcha', 'Frutillas:120,bananas:90,Matcha:3,Leche entera:180,>Simple Syrup:20,hielo:120,' || v16),
      ('Limonada Clásica', 'Limon:150,>Simple Syrup:40,hielo:150,' || v16), ('Limonada Lavanda', 'Limon:150,>Lavender Syrup:40,hielo:150,' || v16),
      ('Limonada Lemon Matcha', 'Limon:150,>Simple Syrup:40,Matcha:3,hielo:150,' || v16), ('Limonada Maracuyá', 'Limon:120,Maracuya:50,>Simple Syrup:40,hielo:150,' || v16),
      ('Milkshake Chocolate', 'Kilo de helado:200,Leche entera:120,Chocolate Alpino:20,' || v16), ('Milkshake Frutilla', 'Kilo de helado:200,Leche entera:120,>Pulpa de frutilla:50,' || v16),
      ('Milkshake Oreo', 'Kilo de helado:200,Leche entera:120,Oreo:0.25,' || v16),
      ('Milkshake Banana Split', 'Kilo de helado:200,Leche entera:120,bananas:80,Dulce de leche repostero:20,Guindas:10,' || v16),
      ('+ Extra fruta', 'Frutillas:60')
    ) v(nombre, rec) join local_productos lp on lower(trim(lp.nombre)) = lower(v.nombre) and lp.activo and lp.receta_id is null
  loop
    -- si falta algún ingrediente en Costos no se carga a medias
    select string_agg(y, ', ') into v_falta from unnest(string_to_array(r.rec, ',')) y
     where not case when y like '>%' then exists (select 1 from costo_recetas where activo and tipo = 'base' and nombre = substr(split_part(y, ':', 1), 2))
                    else exists (select 1 from costo_insumos where activo and nombre = split_part(y, ':', 1)) end;
    if v_falta is not null then raise notice 'Sin receta: % (falta %)', r.nombre, v_falta; continue; end if;
    insert into costo_recetas (nombre, tipo, rinde, rinde_unidad, merma, nota, orden, updated_por)
    values (r.nombre || ' (Local)', 'base', 1, 'u', 0, 'Cantidades estándar del 23/12, sin medir en el local: ajustalas.', (select coalesce(max(orden), 0) + 1 from costo_recetas), 'Claude (pedido de Isa)')
    returning id into v_rec;
    k := 0;
    foreach x in array string_to_array(r.rec, ',') loop
      k := k + 1; v_ins := null; v_sub := null;
      if x like '>%' then select id into v_sub from costo_recetas where activo and tipo = 'base' and nombre = substr(split_part(x, ':', 1), 2);
      else select id into v_ins from costo_insumos where activo and nombre = split_part(x, ':', 1) limit 1; end if;
      insert into costo_receta_lineas (receta_id, insumo_id, sub_id, cantidad, orden, parte)
      values (v_rec, v_ins, v_sub, split_part(x, ':', 2)::numeric, k,
              case when exists (select 1 from costo_insumos where id = v_ins and tipo = 'packaging') then 'Packaging' when r.rec ~ 'Vaso' then 'Bebida' end);
    end loop;
    update local_productos set receta_id = v_rec where id = r.id;
  end loop;
end $$;

-- Igual que en la 089, más los productos del Local con receta (rec_lp)
create or replace function public.caja_consumo_de_items(p_items jsonb)
returns table (insumo_id uuid, qty numeric)
language sql stable security definer set search_path = public as $$
  with it as (
    select x, greatest(coalesce((x->>'qty')::int, 1), 1) as q,
           case when x->>'id' = 'premio' then substring(x->>'nombre' from '^Premio Setto Club: (.*) \([0-9]+ oz\) de regalo$') end as premio
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) x
  ), beb as ( -- la bebida de cada línea y su tamaño
    select it.q,
           case when p.categoria = 'set' or (p.categoria = 'especial' and p.formato = 'set') then coalesce(nullif(it.x->>'bebida', ''), p.set_bebida)
                when p.categoria = 'dirty' or (p.categoria = 'especial' and p.formato = 'dirty') then p.id end as pid,
           coalesce(nullif(it.x->>'size', ''), substring(it.x->>'nombre' from '\(([0-9]+ oz)\) de regalo$'), '12 oz') as tam,
           coalesce(it.x->>'leche', '') ~* 'vegetal|almendra|avena|coco|soja' as vegetal,
           coalesce(it.x->>'sin', '') ~* 'hielo' as sin_hielo
      from it join products p
        on p.id = case when it.premio is null then it.x->>'id'
                       else (select s.id from products s where s.categoria = 'set' and s.nombre = it.premio limit 1) end
  ), rec_beb as ( -- la receta propia o, si es un especial sin receta, la del producto de la carta
    select jsonb_agg(jsonb_build_object('receta', r.id, 'qty', beb.q, 'vegetal', beb.vegetal, 'sin_hielo', beb.sin_hielo)) as j
      from beb cross join lateral (
        select c.id from costo_recetas c
         where c.tipo = 'producto' and c.activo and c.tamano = beb.tam
           and c.product_id in (beb.pid, (select oferta_de from products where id = beb.pid))
         order by (c.product_id = beb.pid) desc limit 1) r
     where beb.pid is not null
  ), rec_mochi as (
    select jsonb_agg(jsonb_build_object('receta', r.id, 'qty', m.qty)) as j
      from caja_mochis_de_items(p_items) m
      join costo_recetas r on r.product_id = m.product_id and r.tipo = 'producto' and r.activo
     where exists (select 1 from settings where key = 'stock_empaque' and value->>'mochi' = 'venta')
  ), rec_lp as (
    select jsonb_agg(jsonb_build_object('receta', r.id, 'qty', it.q)) as j
      from it join local_productos lp on it.x->>'id' = 'lp:' || lp.id
      join costo_recetas r on r.id = lp.receta_id and r.activo
  ), todo as (
    select b.insumo_id, b.qty from rec_beb, caja_receta_insumos(rec_beb.j) b
    union all
    select b.insumo_id, b.qty from rec_lp, caja_receta_insumos(rec_lp.j) b
    union all
    select m.insumo_id, m.qty from rec_mochi, caja_receta_insumos(rec_mochi.j) m
      join costo_insumos i on i.id = m.insumo_id and i.tipo <> 'packaging'
    union all
    select e.insumo_id, e.qty from caja_empaque_de_items(p_items) e
  )
  select t.insumo_id, sum(t.qty) from todo t group by t.insumo_id
$$;
revoke all on function public.caja_consumo_de_items(jsonb) from public, anon, authenticated;

/* ---------- 3) una sola receta por bebida ---------- */
-- Queda la última que se editó y pasa a ser del producto de la carta; la otra se oculta (no se borra)
do $$
declare e record; o record;
begin
  for e in select r.*, p.oferta_de from costo_recetas r join products p on p.id = r.product_id
            where r.activo and r.tipo = 'producto' and p.categoria = 'especial' and p.oferta_de is not null
  loop
    select * into o from costo_recetas where activo and tipo = 'producto' and product_id = e.oferta_de and tamano is not distinct from e.tamano;
    if o.id is not null and o.updated_at >= e.updated_at then
      update costo_recetas set activo = false where id = e.id;
    else
      if o.id is not null then update costo_recetas set activo = false where id = o.id; end if;
      update costo_recetas set product_id = e.oferta_de where id = e.id;
    end if;
  end loop;
end $$;

/* ---------- 4) membresías ---------- */
create or replace function public.membresia_uso_stock() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_lp uuid;
begin
  if tg_op = 'UPDATE' then
    update caja_stock_mov set estado = 'anulado', anulado_por = coalesce(new.deshecho_por, 'Membresías')
     where legacy_id like 'membresia:' || new.id || ':%' and estado = 'activo';
    return null;
  end if;
  select id into v_lp from local_productos where activo and nombre ~* '^\s*caf[eé] \+ medialuna\s*$' limit 1; -- el mismo que usa js/costos-calc.js
  if v_lp is null then return null; end if;
  perform caja_insumos_sacar(
    (select jsonb_agg(jsonb_build_object('insumo', c.insumo_id, 'qty', c.qty))
       from caja_consumo_de_items(jsonb_build_array(jsonb_build_object('id', 'lp:' || v_lp, 'qty', new.cantidad))) c),
    'membresia:' || new.id, 'Membresía · ' || coalesce((select nombre from membresias where id = new.membresia_id), 'combo'), coalesce(new.quien, 'Membresías'));
  return null;
exception when others then
  raise warning 'membresia stock: %', sqlerrm; return null; -- el stock nunca frena un café
end $$;
revoke all on function public.membresia_uso_stock() from public, anon, authenticated;
create or replace trigger membresia_uso_stock_alta after insert on public.membresia_usos
  for each row when (new.deshecho_at is null) execute function public.membresia_uso_stock();
create or replace trigger membresia_uso_stock_deshecho after update of deshecho_at on public.membresia_usos
  for each row when (old.deshecho_at is null and new.deshecho_at is not null) execute function public.membresia_uso_stock();
