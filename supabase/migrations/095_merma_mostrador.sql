-- 095 · Merma (lo que se tira) y mochis en el mostrador.
--   1) mermas: cada cosa que se tira queda anotada con cantidad, motivo, quién y cuánta plata se perdió ese día (costo de Costos
--      en ese momento: si después sube un insumo, la merma vieja no cambia). merma_cargar la descuenta del stock; merma_anular
--      la devuelve. No crea un gasto en la Caja: esa plata ya se gastó al comprar o producir.
--   2) caja_mostrador_mov: del total de cada mochi, cuántos están en el mostrador. El resto son congelados. El total
--      (caja_stock_mov, el que mira la web) no cambia al pasarlos de un lado al otro. Cada venta sale primero del mostrador;
--      el mostrador nunca puede tener más que el total.
--   Se puede correr más de una vez. No borra filas ni toca funciones que ya existen. Requiere la 091 y la 093.

/* ---------- tablas ---------- */
create table if not exists public.mermas (
  id uuid primary key default gen_random_uuid(),
  lote uuid not null,                          -- lo que se cargó junto; evita que un doble toque lo anote dos veces
  fecha date not null default (now() at time zone 'America/Argentina/Buenos_Aires')::date,
  tipo text not null check (tipo in ('mochi', 'insumo', 'producto')),
  ref text not null,                           -- mochi: caja_stock_items.id · insumo: costo_insumos.id · producto: products.id o lp:<id>
  tam text,
  nombre text not null,
  unidad text not null default 'u',
  cantidad numeric not null check (cantidad > 0),
  lugar text check (lugar in ('mostrador', 'congelado')),
  motivo text not null check (motivo in ('vencido', 'sobro', 'roto', 'mal', 'regalo')),
  nota text,
  costo numeric,                               -- total perdido; null = no hay costo cargado
  estimado boolean not null default false,
  venta numeric,                               -- a cuánto se hubiera vendido
  registro text not null,
  estado text not null default 'activo' check (estado in ('activo', 'anulado')),
  anulado_por text,
  anulado_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists mermas_fecha_idx on public.mermas (fecha desc);
create index if not exists mermas_lote_idx on public.mermas (lote);

create table if not exists public.caja_mostrador_mov (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.caja_stock_items(id),
  delta integer not null check (delta <> 0),
  motivo text not null check (motivo in ('pasar', 'venta', 'merma', 'ajuste')),
  stock_mov_id uuid,                           -- el movimiento de stock que lo causó: si se anula, esto también
  registro text not null,
  estado text not null default 'activo' check (estado in ('activo', 'anulado')),
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists caja_mostrador_mov_item_idx on public.caja_mostrador_mov (item_id, created_at desc);
create index if not exists caja_mostrador_mov_stock_idx on public.caja_mostrador_mov (stock_mov_id) where stock_mov_id is not null;

-- El equipo lee; se escribe solo con las funciones de abajo
alter table public.mermas enable row level security;
alter table public.caja_mostrador_mov enable row level security;
drop policy if exists "mermas lee" on public.mermas;
create policy "mermas lee" on public.mermas for select to authenticated using (public.is_staff());
drop policy if exists "mostrador lee" on public.caja_mostrador_mov;
create policy "mostrador lee" on public.caja_mostrador_mov for select to authenticated using (public.is_staff());
revoke all on public.mermas, public.caja_mostrador_mov from anon, authenticated;
grant select on public.mermas, public.caja_mostrador_mov to authenticated;

-- Cuántos hay en el mostrador y desde cuándo está el más viejo (se supone que se venden primero los que se sacaron antes)
create or replace view public.caja_mostrador_actual with (security_invoker = true) as
  with s as (
    select item_id, greatest(sum(delta), 0)::int as n from public.caja_mostrador_mov where estado = 'activo' group by item_id
  ), u as (
    select item_id, created_at, sum(delta) over (partition by item_id order by created_at desc, id) as acc
      from public.caja_mostrador_mov where estado = 'activo' and delta > 0
  )
  select s.item_id, s.n as mostrador,
         case when s.n > 0 then (select max(u.created_at) from u where u.item_id = s.item_id and u.acc >= s.n) end as desde
    from s;
revoke all on public.caja_mostrador_actual from anon, authenticated;
grant select on public.caja_mostrador_actual to authenticated;

/* ---------- mostrador ---------- */
-- Sigue al stock: las ventas salen del mostrador, anular devuelve y nunca queda más en el mostrador que en total
create or replace function public.caja_mostrador_de_stock() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_tot int; v_mos int; v_saca int;
begin
  if not exists (select 1 from caja_mostrador_mov where item_id = new.item_id) then return null; end if; -- nunca se pasó al mostrador
  if tg_op = 'UPDATE' then
    update caja_mostrador_mov set estado = 'anulado' where stock_mov_id = new.id and estado = 'activo';
  elsif new.motivo = 'venta' and new.delta < 0 then
    select mostrador into v_mos from caja_mostrador_actual where item_id = new.item_id;
    v_saca := least(coalesce(v_mos, 0), -new.delta);
    if v_saca > 0 then
      insert into caja_mostrador_mov (item_id, delta, motivo, stock_mov_id, registro) values (new.item_id, -v_saca, 'venta', new.id, new.registro);
    end if;
  end if;
  select greatest(cafe + produ, 0) into v_tot from caja_stock_actual where id = new.item_id;
  select mostrador into v_mos from caja_mostrador_actual where item_id = new.item_id;
  if coalesce(v_mos, 0) > v_tot then
    insert into caja_mostrador_mov (item_id, delta, motivo, stock_mov_id, registro)
    values (new.item_id, v_tot - v_mos, 'ajuste', new.id, coalesce(new.anulado_por, new.registro));
  end if;
  return null;
exception when others then
  raise warning 'mostrador: %', sqlerrm; return null; -- el mostrador nunca frena una venta
end $$;
revoke all on function public.caja_mostrador_de_stock() from public, anon, authenticated;
create or replace trigger caja_mostrador_alta after insert on public.caja_stock_mov
  for each row when (new.estado = 'activo' and new.motivo <> 'traslado') execute function public.caja_mostrador_de_stock();
create or replace trigger caja_mostrador_anula after update of estado on public.caja_stock_mov
  for each row when (old.estado = 'activo' and new.estado = 'anulado') execute function public.caja_mostrador_de_stock();

-- p_lineas = [{item, delta}] · delta > 0: del congelado al mostrador · delta < 0: vuelve a congelados
create or replace function public.caja_mostrador_pasar(p_lineas jsonb, p_por text) returns void
language plpgsql security definer set search_path = public as $$
declare x jsonb; it caja_stock_items; v_d int; v_tot int; v_mos int;
begin
  if not public.is_staff() then raise exception 'Solo el equipo puede hacer esto'; end if;
  if coalesce(btrim(p_por), '') = '' then raise exception 'Elegí quién está cargando'; end if;
  if coalesce(jsonb_typeof(p_lineas), '') <> 'array' or jsonb_array_length(p_lineas) not between 1 and 60 then raise exception 'Elegí cuántos mochis pasar'; end if;
  for x in select e from jsonb_array_elements(p_lineas) e order by e->>'item' loop
    v_d := (x->>'delta')::int; continue when coalesce(v_d, 0) = 0;
    select * into it from caja_stock_items where id = (x->>'item')::uuid and coalesce(legacy_id, '') not like 'insumo:%' for update;
    if it.id is null then raise exception 'No encontré uno de los mochis en el stock'; end if;
    select greatest(cafe + produ, 0) into v_tot from caja_stock_actual where id = it.id;
    select mostrador into v_mos from caja_mostrador_actual where item_id = it.id; v_mos := coalesce(v_mos, 0);
    if v_d > v_tot - v_mos then raise exception 'No alcanza: % congelados de %', v_tot - v_mos, it.nombre; end if;
    if -v_d > v_mos then raise exception 'No alcanza: % en el mostrador de %', v_mos, it.nombre; end if;
    insert into caja_mostrador_mov (item_id, delta, motivo, registro) values (it.id, v_d, 'pasar', p_por);
  end loop;
end $$;
revoke all on function public.caja_mostrador_pasar(jsonb, text) from public, anon;
grant execute on function public.caja_mostrador_pasar(jsonb, text) to authenticated;

/* ---------- merma ---------- */
-- Lo que vale una unidad de algo: nombre, costo (precio de hoy de sus insumos) y precio de venta.
--   Mochi: los ingredientes de su receta, sin packaging (se usa recién al venderlo). Sin receta, el promedio de los que tienen (estimado).
--   Producto preparado: ingredientes y packaging, porque el vaso ya se usó.
create or replace function public.merma_ficha(p_tipo text, p_ref text, p_tam text)
returns table (nombre text, unidad text, costo numeric, estimado boolean, venta numeric)
language plpgsql stable security definer set search_path = public as $$
declare it caja_stock_items; ins costo_insumos; p products; lp local_productos;
begin
  unidad := 'u'; estimado := false;
  if p_tipo = 'mochi' then
    select * into it from caja_stock_items i where i.id = p_ref::uuid and coalesce(i.legacy_id, '') not like 'insumo:%';
    if it.id is null then return; end if;
    nombre := it.nombre;
    select x.precio into venta from products x where x.id = it.product_id;
    select sum(c.qty * a.por_unidad), bool_or(a.por_unidad is null) into costo, estimado
      from costo_recetas r cross join lateral caja_receta_insumos(jsonb_build_array(jsonb_build_object('receta', r.id, 'qty', 1))) c
      join costo_insumos i on i.id = c.insumo_id and i.tipo <> 'packaging'
      left join costo_precio_actual a on a.insumo_id = c.insumo_id
     where r.product_id = it.product_id and r.tipo = 'producto' and r.activo;
    if costo is null then
      select avg(y.t) into costo from (
        select sum(c.qty * a.por_unidad) as t
          from costo_recetas r join products x on x.id = r.product_id and x.categoria = 'mochi'
          cross join lateral caja_receta_insumos(jsonb_build_array(jsonb_build_object('receta', r.id, 'qty', 1))) c
          join costo_insumos i on i.id = c.insumo_id and i.tipo <> 'packaging'
          join costo_precio_actual a on a.insumo_id = c.insumo_id
         where r.tipo = 'producto' and r.activo group by r.id) y;
      estimado := costo is not null;
    end if;
  elsif p_tipo = 'insumo' then
    select * into ins from costo_insumos i where i.id = p_ref::uuid;
    if ins.id is null then return; end if;
    nombre := regexp_replace(ins.nombre, '^\s*docena de\s+', '', 'i'); nombre := upper(left(nombre, 1)) || substr(nombre, 2);
    unidad := ins.unidad;
    select a.por_unidad into costo from costo_precio_actual a where a.insumo_id = ins.id;
    -- si se vende tal cual en el Local (medialuna, roll), a cuánto: el producto cuya receta es solo ese insumo
    if ins.unidad = 'u' then
      select min(l.precio / rl.cantidad) into venta
        from local_productos l join costo_receta_lineas rl on rl.receta_id = l.receta_id and rl.insumo_id = ins.id and rl.cantidad > 0
       where l.activo and (select count(*) from costo_receta_lineas z where z.receta_id = l.receta_id) = 1;
    end if;
  elsif p_tipo = 'producto' then
    if p_ref like 'lp:%' then
      select * into lp from local_productos l where l.id = substr(p_ref, 4)::uuid;
      if lp.id is null then return; end if;
      nombre := lp.nombre; venta := lp.precio;
    else
      select * into p from products x where x.id = p_ref and (x.categoria = 'dirty' or (x.categoria = 'especial' and x.formato = 'dirty'));
      if p.id is null then return; end if;
      nombre := btrim(p.nombre) || ' ' || coalesce(p_tam, '12 oz'); venta := case when p_tam = '16 oz' then p.precio_16 else p.precio_12 end;
    end if;
    select sum(c.qty * a.por_unidad), coalesce(bool_or(a.por_unidad is null), false) into costo, estimado
      from caja_consumo_de_items(jsonb_build_array(jsonb_build_object('id', p_ref, 'qty', 1, 'size', p_tam))) c
      left join costo_precio_actual a on a.insumo_id = c.insumo_id;
    if costo is null and lp.id is not null then
      select c.costo into costo from local_costos c where c.lp_id = lp.id order by c.fecha desc, c.created_at desc limit 1;
    end if;
  else return; end if;
  estimado := coalesce(estimado, false) and costo is not null;
  return next;
end $$;
revoke all on function public.merma_ficha(text, text, text) from public, anon, authenticated;

-- Todo lo que se puede tirar, con lo que hay y lo que vale
create or replace function public.merma_catalogo()
returns table (tipo text, ref text, tam text, grupo text, nombre text, unidad text, hay numeric, mostrador int, costo numeric, estimado boolean, venta numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Solo el equipo puede hacer esto'; end if;
  return query
  with c as (
    select 'mochi' as tipo, a.id::text as ref, null::text as tam, 'mochi' as grupo, greatest(a.cafe + a.produ, 0)::numeric as hay, coalesce(m.mostrador, 0) as mostrador, a.orden as orden
      from caja_stock_actual a join caja_stock_items i on i.id = a.id left join caja_mostrador_actual m on m.item_id = a.id
     where a.activo and coalesce(i.legacy_id, '') not like 'insumo:%'
    union all
    select 'insumo', i.id::text, null, case when i.tipo = 'packaging' then 'descartable' else 'materia' end,
           case when s.actualizado is not null then greatest(s.cafe + s.produ, 0)::numeric end, null, i.orden
      from costo_insumos i left join caja_stock_items si on si.legacy_id = 'insumo:' || i.id and si.activo left join caja_stock_actual s on s.id = si.id
     where i.activo
    union all
    select 'producto', p.id, t.t, 'bebida', null, null, p.orden
      from products p cross join (values ('12 oz'), ('16 oz')) t(t)
     where p.activo and (p.categoria = 'dirty' or (p.categoria = 'especial' and p.formato = 'dirty' and p.oferta_de is null))
    union all
    -- lo propio del Local, menos los agregados ("+ …"), lo que lleva mochis (se tira el mochi) y lo que ya está como insumo
    select 'producto', 'lp:' || l.id, null, 'bebida', null, null, 1000
      from local_productos l
     where l.activo and l.nombre not like '+%' and l.stock = '[]'::jsonb
       and not exists (select 1 from costo_receta_lineas z where z.receta_id = l.receta_id having count(*) = 1 and bool_and(z.insumo_id is not null))
  )
  select c.tipo, c.ref, c.tam, case when c.grupo = 'materia' and f.venta is not null then 'comida' else c.grupo end,
         f.nombre, f.unidad, c.hay, c.mostrador, f.costo, f.estimado, f.venta
    from c cross join lateral merma_ficha(c.tipo, c.ref, c.tam) f
   order by c.orden, f.nombre, c.tam;
end $$;
revoke all on function public.merma_catalogo() from public, anon;
grant execute on function public.merma_catalogo() to authenticated;

-- p_lineas = [{tipo, ref, tam, cantidad, lugar}] · todas con el mismo motivo. Se anota lo que se tiró aunque el stock
-- figure en menos: descuenta hasta llegar a 0. Lo que nunca se contó no descuenta (igual que con las ventas).
create or replace function public.merma_cargar(p_key uuid, p_lineas jsonb, p_motivo text, p_nota text, p_por text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  x jsonb; f record; v_id uuid; v_item uuid; v_mov uuid; v_q numeric; v_hay int; v_mos int; v_saca int; v_resto numeric; v_lugar text; v_nota text;
begin
  if not public.is_staff() then raise exception 'Solo el equipo puede hacer esto'; end if;
  if coalesce(btrim(p_por), '') = '' then raise exception 'Elegí quién está cargando'; end if;
  if p_key is null then raise exception 'Falta la clave de la carga'; end if;
  if coalesce(p_motivo, '') not in ('vencido', 'sobro', 'roto', 'mal', 'regalo') then raise exception 'Elegí por qué se tiró'; end if;
  if coalesce(jsonb_typeof(p_lineas), '') <> 'array' or jsonb_array_length(p_lineas) not between 1 and 60 then raise exception 'Elegí qué se tiró'; end if;
  perform pg_advisory_xact_lock(hashtext('merma:' || p_key));
  if not exists (select 1 from mermas where lote = p_key) then
    for x in select e from jsonb_array_elements(p_lineas) e order by e->>'ref' loop
      v_q := (x->>'cantidad')::numeric;
      select * into f from merma_ficha(x->>'tipo', x->>'ref', nullif(x->>'tam', ''));
      if f.nombre is null then raise exception 'No encontré uno de los productos'; end if;
      if v_q is null or v_q <= 0 or v_q > 1000000 then raise exception 'Revisá la cantidad de %', f.nombre; end if;
      if v_q <> trunc(v_q) and (x->>'tipo' <> 'insumo' or f.unidad <> 'u') then raise exception 'La cantidad de % va sin decimales', f.nombre; end if;
      v_lugar := case when x->>'tipo' = 'mochi' then coalesce(nullif(x->>'lugar', ''), 'congelado') end;
      insert into mermas (lote, tipo, ref, tam, nombre, unidad, cantidad, lugar, motivo, nota, costo, estimado, venta, registro)
      values (p_key, x->>'tipo', x->>'ref', nullif(x->>'tam', ''), f.nombre, f.unidad, v_q, v_lugar, p_motivo, nullif(left(btrim(p_nota), 140), ''),
              round(f.costo * v_q, 2), f.estimado, round(f.venta * v_q, 2), p_por)
      returning id into v_id;
      v_nota := left('Merma · ' || f.nombre, 90);

      if x->>'tipo' = 'producto' then
        perform caja_insumos_sacar(
          (select jsonb_agg(jsonb_build_object('insumo', c.insumo_id, 'qty', c.qty))
             from caja_consumo_de_items(jsonb_build_array(jsonb_build_object('id', x->>'ref', 'qty', v_q, 'size', nullif(x->>'tam', '')))) c),
          'merma:' || v_id, v_nota, p_por);
        continue;
      end if;

      v_item := null;
      select i.id into v_item from caja_stock_items i
       where case when x->>'tipo' = 'mochi' then i.id = (x->>'ref')::uuid else i.legacy_id = 'insumo:' || (x->>'ref') and i.activo end for update;
      continue when v_item is null or not exists (select 1 from caja_stock_mov m where m.item_id = v_item and m.estado = 'activo');
      select greatest(cafe + produ, 0) into v_hay from caja_stock_actual where id = v_item;
      v_saca := floor(v_q);
      if v_q <> trunc(v_q) then -- media monoporción: el decimal se junta con el próximo descuento (caja_stock_restos, migración 089)
        insert into caja_stock_restos as r (item_id, resto) values (v_item, v_q - v_saca)
          on conflict (item_id) do update set resto = r.resto + excluded.resto returning resto into v_resto;
        if v_resto >= 1 then update caja_stock_restos set resto = resto - floor(v_resto) where item_id = v_item; v_saca := v_saca + floor(v_resto); end if;
      end if;
      v_saca := least(v_saca, v_hay);
      continue when v_saca < 1;
      v_mov := gen_random_uuid();
      if x->>'tipo' = 'mochi' then
        -- lo que no alcanza del lugar elegido sale del otro
        select coalesce((select mostrador from caja_mostrador_actual where item_id = v_item), 0) into v_mos;
        v_mos := case when v_lugar = 'mostrador' then least(v_saca, v_mos) else greatest(v_saca - (v_hay - v_mos), 0) end;
        if v_mos > 0 then insert into caja_mostrador_mov (item_id, delta, motivo, stock_mov_id, registro) values (v_item, -v_mos, 'merma', v_mov, p_por); end if;
      end if;
      insert into caja_stock_mov (id, item_id, lugar, delta, motivo, nota, registro, legacy_id)
      values (v_mov, v_item, 'cafe', -v_saca, 'merma', v_nota, p_por, 'merma:' || v_id || ':1');
    end loop;
  end if;
  return (select jsonb_build_object('n', count(*), 'costo', sum(costo), 'sin_costo', count(*) filter (where costo is null)) from mermas where lote = p_key);
end $$;
revoke all on function public.merma_cargar(uuid, jsonb, text, text, text) from public, anon;
grant execute on function public.merma_cargar(uuid, jsonb, text, text, text) to authenticated;

create or replace function public.merma_anular(p_id uuid, p_por text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Solo el equipo puede hacer esto'; end if;
  if coalesce(btrim(p_por), '') = '' then raise exception 'Elegí quién está anulando'; end if;
  update mermas set estado = 'anulado', anulado_por = p_por, anulado_at = now() where id = p_id and estado = 'activo';
  if not found then raise exception 'Ya estaba anulada'; end if;
  update caja_stock_mov set estado = 'anulado', anulado_por = p_por where legacy_id like 'merma:' || p_id || ':%' and estado = 'activo';
end $$;
revoke all on function public.merma_anular(uuid, text) from public, anon;
grant execute on function public.merma_anular(uuid, text) to authenticated;
