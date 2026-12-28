-- 096 · Un mochi es una sola cosa en todo el sistema.
--   Antes: un mochi creado en Stock quedaba suelto (sin receta ni costo) si no estaba en la web, y en el Local había que
--   cargarlo otra vez. Ahora cada mochi del stock tiene siempre su producto (products, categoría mochi) y de ahí cuelgan:
--     · la receta (costo_recetas.product_id) → costo, ingredientes al producir, merma
--     · la web (products.activo): si no está publicado queda oculto
--     · el botón del Local: un local_productos que lleva 1 de ese mochi y nada más. Si está publicado en la web no hace
--       falta: el Local ya lo muestra.
--   El nombre y el precio se cambian en cualquiera de esos lugares y se copian solos a los otros.
--   Se puede correr más de una vez. No borra filas ni mueve stock. Requiere la 093 y la 095.

-- "Mochi de mantecol" → "Mantecol"
create or replace function public.mochi_sabor(p text) returns text
language sql immutable set search_path = public as $$
  select upper(left(s, 1)) || substr(s, 2)
    from (select btrim(regexp_replace(regexp_replace(btrim(coalesce(p, '')), '\s+', ' ', 'g'), '^mochis?(\s+(de\s+)?|$)', '', 'i')) as s) x
$$;
-- para comparar sin mayúsculas ni acentos
create or replace function public.mochi_clave(p text) returns text
language sql immutable set search_path = public as $$
  select translate(lower(public.mochi_sabor(p)), 'áéíóúüñ', 'aeiouun')
$$;

-- El botón del Local de un mochi (el primero que se creó)
create or replace function public.mochi_boton(p_item uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select l.id from local_productos l
   where l.activo and l.receta_id is null and jsonb_array_length(l.stock) = 1
     and l.stock->0->>'item' = p_item::text and (l.stock->0->>'qty')::int = 1
   order by l.created_at, l.id limit 1
$$;

/* ---------- stock → producto ---------- */
create or replace function public.mochi_item_antes() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_sab text; v_id text; v_base text; n int := 1; p products;
begin
  if coalesce(new.legacy_id, '') like 'insumo:%' then return new; end if;
  if new.product_id is null and new.activo then
    v_sab := left(mochi_sabor(new.nombre), 50);
    if v_sab = '' then raise exception 'Poné el nombre del mochi'; end if;
    select x.id into v_id from products x
     where x.categoria = 'mochi' and mochi_clave(x.nombre) = mochi_clave(v_sab)
       and not exists (select 1 from caja_stock_items i where i.product_id = x.id and i.id <> new.id)
     order by x.activo desc, x.orden limit 1;
    if v_id is null then
      v_base := 'mochi-' || coalesce(nullif(btrim(left(regexp_replace(mochi_clave(v_sab), '[^a-z0-9]+', '-', 'g'), 40), '-'), ''), 'nuevo');
      v_id := v_base;
      while exists (select 1 from products where id = v_id) loop n := n + 1; v_id := v_base || '-' || n; end loop;
      insert into products (id, categoria, nombre, descripcion, img, precio, activo, agotado, rotativo, orden)
      values (v_id, 'mochi', v_sab, '', '',
              coalesce((select x.precio from products x where x.categoria = 'mochi' and x.activo and x.precio > 0 group by x.precio order by count(*) desc, x.precio limit 1), 0),
              false, false, false, coalesce((select max(x.orden) from products x where x.categoria = 'mochi'), 0) + 1);
    end if;
    new.product_id := v_id;
  end if;
  select * into p from products where id = new.product_id;
  if p.categoria = 'mochi' then
    -- al vincularlo manda el nombre del producto; si se está cambiando el nombre, manda el nuevo
    if tg_op = 'INSERT' or new.product_id is distinct from old.product_id then new.nombre := 'Mochi ' || btrim(p.nombre);
    elsif new.nombre is distinct from old.nombre then
      if mochi_sabor(new.nombre) = '' then raise exception 'Poné el nombre del mochi'; end if;
      new.nombre := 'Mochi ' || mochi_sabor(new.nombre);
    end if;
  end if;
  return new;
end $$;
create or replace trigger mochi_item_antes before insert or update of nombre, product_id, activo on public.caja_stock_items
  for each row execute function public.mochi_item_antes();

create or replace function public.mochi_item_despues() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.legacy_id, '') like 'insumo:%' then return null; end if;
  if new.nombre is distinct from old.nombre then
    update products set nombre = mochi_sabor(new.nombre), updated_at = now()
     where id = new.product_id and categoria = 'mochi' and btrim(nombre) <> mochi_sabor(new.nombre);
  end if;
  if old.activo and not new.activo then update local_productos set activo = false where id = mochi_boton(new.id); end if;
  return null;
end $$;
create or replace trigger mochi_item_despues after update of nombre, activo on public.caja_stock_items
  for each row execute function public.mochi_item_despues();

/* ---------- producto → stock, receta y botón del Local ---------- */
create or replace function public.mochi_producto_despues() returns trigger
language plpgsql security definer set search_path = public as $$
declare it caja_stock_items; v_nom text := 'Mochi ' || btrim(new.nombre);
begin
  if new.categoria <> 'mochi' then return null; end if;
  if tg_op = 'INSERT' then
    if pg_trigger_depth() > 1 then return null; end if; -- lo está creando el stock
    if exists (select 1 from products x where x.categoria = 'mochi' and x.id <> new.id and mochi_clave(x.nombre) = mochi_clave(new.nombre)) then
      raise exception 'Ya existe el mochi % (puede estar oculto). Editá ese en vez de crear otro', btrim(new.nombre);
    end if;
    insert into caja_stock_items (nombre, unidad, product_id, orden)
    values (v_nom, 'unidades', new.id, coalesce((select max(orden) from caja_stock_items where coalesce(legacy_id, '') not like 'insumo:%'), 0) + 1);
    return null;
  end if;
  select * into it from caja_stock_items where product_id = new.id;
  if new.nombre is distinct from old.nombre then
    if exists (select 1 from products x where x.categoria = 'mochi' and x.id <> new.id and mochi_clave(x.nombre) = mochi_clave(new.nombre)) then
      raise exception 'Ya hay otro mochi que se llama %', btrim(new.nombre);
    end if;
    update caja_stock_items set nombre = v_nom where id = it.id and nombre <> v_nom;
    update costo_recetas set nombre = left(btrim(new.nombre), 60) where product_id = new.id and tipo = 'producto' and nombre <> left(btrim(new.nombre), 60);
  end if;
  if it.id is not null then
    if new.activo then
      -- recién publicado en la web: el Local ya lo muestra desde la carta
      if not old.activo then update local_productos set activo = false where id = mochi_boton(it.id); end if;
    else
      update local_productos set nombre = left(v_nom, 40), precio = case when new.precio > 0 then new.precio else precio end
       where id = mochi_boton(it.id) and (nombre <> left(v_nom, 40) or (new.precio > 0 and precio <> new.precio));
    end if;
  end if;
  return null;
end $$;
create or replace trigger mochi_producto_despues after insert or update of nombre, precio, activo on public.products
  for each row execute function public.mochi_producto_despues();

-- Borrarlo del Panel dejaría el stock y la receta sin dueño
create or replace function public.mochi_producto_borrar() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.categoria = 'mochi' and exists (select 1 from caja_stock_items where product_id = old.id and activo) then
    raise exception 'Este mochi está en el stock. Para sacarlo de la web destildá "Visible en la web"; para sacarlo del todo, ocultalo primero en Caja → Stock';
  end if;
  return old;
end $$;
create or replace trigger mochi_producto_borrar before delete on public.products
  for each row execute function public.mochi_producto_borrar();

/* ---------- botón del Local → producto ---------- */
-- Uno nuevo con el nombre de un mochi que ya existe queda vinculado solo
create or replace function public.mochi_boton_antes() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_item uuid;
begin
  if new.receta_id is null and new.stock = '[]'::jsonb and new.nombre ~* '^\s*mochis?\s' then
    select i.id into v_item from caja_stock_items i
     where i.activo and coalesce(i.legacy_id, '') not like 'insumo:%' and mochi_clave(i.nombre) = mochi_clave(new.nombre) limit 1;
    if v_item is not null then new.stock := jsonb_build_array(jsonb_build_object('item', v_item, 'qty', 1)); end if;
  end if;
  return new;
end $$;
create or replace trigger mochi_boton_antes before insert on public.local_productos
  for each row execute function public.mochi_boton_antes();

create or replace function public.mochi_boton_despues() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_item uuid; p products; v_nom text; v_recien boolean;
begin
  if not new.activo or new.receta_id is not null or jsonb_array_length(new.stock) <> 1 then return null; end if;
  v_item := (new.stock->0->>'item')::uuid;
  if mochi_boton(v_item) is distinct from new.id then return null; end if;
  select x.* into p from products x join caja_stock_items i on i.product_id = x.id where i.id = v_item and x.categoria = 'mochi' and not x.activo;
  if p.id is null then return null; end if; -- publicado en la web: ahí manda la carta
  v_recien := tg_op = 'INSERT' or new.stock is distinct from old.stock or new.receta_id is distinct from old.receta_id;
  v_nom := left('Mochi ' || btrim(p.nombre), 40);
  if new.nombre <> v_nom and not v_recien and new.nombre is distinct from old.nombre and mochi_sabor(new.nombre) <> '' then
    update products set nombre = mochi_sabor(new.nombre), precio = new.precio, updated_at = now() where id = p.id;
  else
    update products set precio = new.precio, updated_at = now() where id = p.id and precio <> new.precio;
  end if;
  -- el botón queda con el nombre del mochi ("mochi de mantecol" → "Mochi Mantecol")
  select left('Mochi ' || btrim(nombre), 40) into v_nom from products where id = p.id;
  update local_productos set nombre = v_nom where id = new.id and nombre <> v_nom;
  return null;
end $$;
create or replace trigger mochi_boton_despues after insert or update of nombre, precio, stock, receta_id, activo on public.local_productos
  for each row execute function public.mochi_boton_despues();

/* ---------- ficha única (Caja → Stock, Recetas y Local) ---------- */
-- p_datos = {nombre, precio, minimo, local} · p_item null = crear uno nuevo · local: true/false = botón en el Local
create or replace function public.mochi_guardar(p_item uuid, p_datos jsonb, p_por text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare it caja_stock_items; p products; v_nom text; v_pre int; v_lp uuid; v_antes jsonb;
begin
  if not public.is_staff() then raise exception 'Solo el equipo puede hacer esto'; end if;
  if coalesce(btrim(p_por), '') = '' then raise exception 'Elegí quién está cargando'; end if;
  v_nom := mochi_sabor(p_datos->>'nombre');
  if v_nom = '' or length(v_nom) > 50 then raise exception 'Poné el nombre del mochi (hasta 50 letras)'; end if;
  v_pre := nullif(p_datos->>'precio', '')::int;
  if v_pre is not null and (v_pre < 1 or v_pre > 10000000) then raise exception 'Precio inválido'; end if;

  if p_item is null then
    perform pg_advisory_xact_lock(hashtext('mochi:' || mochi_clave(v_nom)));
    select * into it from caja_stock_items i where coalesce(i.legacy_id, '') not like 'insumo:%' and mochi_clave(i.nombre) = mochi_clave(v_nom) limit 1;
    if it.id is not null and it.activo then raise exception 'Ya existe %: buscalo en Stock → Mochis', it.nombre; end if;
    if it.id is not null then update caja_stock_items set activo = true where id = it.id; -- estaba oculto: vuelve con su receta y su historia
    else
      insert into caja_stock_items (nombre, unidad, orden)
      values ('Mochi ' || v_nom, 'unidades', coalesce((select max(orden) from caja_stock_items where coalesce(legacy_id, '') not like 'insumo:%'), 0) + 1) returning * into it;
    end if;
  end if;
  select * into it from caja_stock_items where id = coalesce(p_item, it.id) and coalesce(legacy_id, '') not like 'insumo:%' for update;
  if it.id is null then raise exception 'No encontré ese mochi'; end if;
  select * into p from products where id = it.product_id;
  v_antes := jsonb_build_object('nombre', it.nombre, 'precio', p.precio, 'minimo', it.minimo, 'local', mochi_boton(it.id) is not null);

  if p.categoria = 'mochi' then
    if v_pre is not null and v_pre <> p.precio and p.antes is not null then raise exception 'Está en promo en la web: el precio se cambia en Panel → Carta'; end if;
    update products set nombre = v_nom, precio = coalesce(v_pre, precio), updated_at = now()
     where id = p.id and (btrim(nombre) <> v_nom or (v_pre is not null and precio <> v_pre));
  else
    update caja_stock_items set nombre = btrim(p_datos->>'nombre') where id = it.id;
  end if;
  update caja_stock_items set minimo = greatest(0, coalesce(nullif(p_datos->>'minimo', '')::int, minimo)) where id = it.id;

  select * into p from products where id = it.product_id;
  if p_datos ? 'local' and p.categoria = 'mochi' and not p.activo then
    v_lp := mochi_boton(it.id);
    if (p_datos->>'local')::boolean and v_lp is null then
      if p.precio < 1 then raise exception 'Poné el precio para venderlo en el Local'; end if;
      if exists (select 1 from local_productos where activo and lower(btrim(nombre)) = lower(left('Mochi ' || btrim(p.nombre), 40))) then
        raise exception 'En el Local ya hay otro producto que se llama Mochi %', btrim(p.nombre);
      end if;
      -- si ya tuvo botón, vuelve el mismo (conserva sus ventas)
      select l.id into v_lp from local_productos l
       where not l.activo and l.receta_id is null and l.stock = jsonb_build_array(jsonb_build_object('item', it.id, 'qty', 1)) order by l.created_at desc limit 1;
      if v_lp is not null then update local_productos set activo = true, nombre = left('Mochi ' || btrim(p.nombre), 40), precio = p.precio where id = v_lp;
      else
        insert into local_productos (nombre, precio, stock, orden)
        values (left('Mochi ' || btrim(p.nombre), 40), p.precio, jsonb_build_array(jsonb_build_object('item', it.id, 'qty', 1)), coalesce((select max(orden) + 1 from local_productos), 0));
      end if;
    elsif not (p_datos->>'local')::boolean and v_lp is not null then update local_productos set activo = false where id = v_lp; end if;
  end if;

  select * into it from caja_stock_items where id = it.id;
  insert into caja_log (tabla, fila_id, accion, por, antes, despues)
  values ('mochi', it.id::text, case when p_item is null then 'creada' else 'editada' end, p_por, case when p_item is not null then v_antes end,
          jsonb_build_object('nombre', it.nombre, 'precio', p.precio, 'minimo', it.minimo, 'local', mochi_boton(it.id) is not null));
  return jsonb_build_object('item', it.id, 'product_id', it.product_id, 'nombre', it.nombre,
    'lp', (select to_jsonb(l) from local_productos l where l.id = mochi_boton(it.id)));
end $$;

revoke all on function public.mochi_boton(uuid), public.mochi_item_antes(), public.mochi_item_despues(), public.mochi_producto_despues(),
  public.mochi_producto_borrar(), public.mochi_boton_antes(), public.mochi_boton_despues() from public, anon, authenticated;
revoke all on function public.mochi_guardar(uuid, jsonb, text) from public, anon;
grant execute on function public.mochi_guardar(uuid, jsonb, text) to authenticated;

/* ---------- poner al día lo que ya está cargado ---------- */
-- 1) los mochis del stock que estaban sueltos reciben su producto (oculto en la web)
update public.caja_stock_items set activo = activo where activo and product_id is null and coalesce(legacy_id, '') not like 'insumo:%';
-- 2) un solo nombre: el de la carta
update public.caja_stock_items i set nombre = 'Mochi ' || btrim(p.nombre)
  from public.products p where p.id = i.product_id and p.categoria = 'mochi' and i.nombre <> 'Mochi ' || btrim(p.nombre);
update public.costo_recetas r set nombre = left(btrim(p.nombre), 60)
  from public.products p where p.id = r.product_id and p.categoria = 'mochi' and r.tipo = 'producto' and r.nombre <> left(btrim(p.nombre), 60);
-- 3) los botones del Local que son un mochi y no descontaban nada (el de mantecol)
update public.local_productos l set stock = jsonb_build_array(jsonb_build_object('item', i.id, 'qty', 1))
  from public.caja_stock_items i
 where l.activo and l.receta_id is null and l.stock = '[]'::jsonb and l.nombre ~* '^\s*mochis?\s'
   and i.activo and coalesce(i.legacy_id, '') not like 'insumo:%' and public.mochi_clave(i.nombre) = public.mochi_clave(l.nombre);
