-- 089 · Cada venta descuenta del stock lo que lleva su receta (sigue a la 088).
--   · Bebida (suelta o en set; web, Caja o Local): ingredientes y packaging de su receta en Costos, según el tamaño.
--     Las preparaciones (siropes, foams, pulpas) se abren hasta sus ingredientes, con rinde y merma, igual que en Costos.
--     Con leche vegetal descuenta "Leche vegetal" en vez de "Leche entera"; con "Sin hielo" no descuenta hielo.
--   · Mochi: el packaging sale al venderlo (088). Los ingredientes, según settings.stock_empaque.mochi:
--       'produccion' = cuando se carga la producción en Stock · 'venta' = cuando se vende.
--   · Los productos propios del Local (café, medialuna, licuados…) no tienen receta: no descuentan.
--   El stock va en enteros (g, ml, u): lo que sobra de cada descuento (0,3 de oblea) se guarda en caja_stock_restos y se suma
--   al siguiente. Al anular se devuelve lo descontado; el resto puede quedar corrido en menos de 1 unidad.
--   Un insumo empieza a descontar recién cuando se cargó por primera vez cuánto hay (igual que en la 088).

update settings set value = value || '{"mochi":"produccion"}'::jsonb where key = 'stock_empaque' and not value ? 'mochi';

create table if not exists public.caja_stock_restos (
  item_id uuid primary key references public.caja_stock_items(id) on delete cascade,
  resto numeric not null default 0
);
alter table public.caja_stock_restos enable row level security; -- sin políticas: solo lo usan las funciones de abajo
revoke all on public.caja_stock_restos from anon, authenticated;

-- Abre recetas hasta sus insumos. p_recetas: [{receta, qty, vegetal, sin_hielo}]
create or replace function public.caja_receta_insumos(p_recetas jsonb)
returns table (insumo_id uuid, qty numeric)
language sql stable security definer set search_path = public as $$
  with recursive raiz as (
    select (x->>'receta')::uuid as receta_id, (x->>'qty')::numeric as q,
           coalesce((x->>'vegetal')::boolean, false) as vegetal, coalesce((x->>'sin_hielo')::boolean, false) as sin_hielo
      from jsonb_array_elements(coalesce(p_recetas, '[]'::jsonb)) x
  ), arbol as (
    select receta_id, q, vegetal, sin_hielo, 1 as nivel from raiz
    union all
    select l.sub_id, a.q * l.cantidad / (r.rinde * (1 - coalesce(r.merma, 0) / 100)), false, a.sin_hielo, a.nivel + 1
      from arbol a
      join costo_recetas r on r.id = a.receta_id and r.rinde > 0 and coalesce(r.merma, 0) < 100
      join costo_receta_lineas l on l.receta_id = r.id and l.sub_id is not null
     where a.nivel < 8 -- por si una preparación se incluye a sí misma
  ), lineas as (
    select i.id, i.nombre, a.vegetal, a.sin_hielo, a.q * l.cantidad / (r.rinde * (1 - coalesce(r.merma, 0) / 100)) as q
      from arbol a
      join costo_recetas r on r.id = a.receta_id and r.rinde > 0 and coalesce(r.merma, 0) < 100
      join costo_receta_lineas l on l.receta_id = r.id
      join costo_insumos i on i.id = l.insumo_id
  ), final as (
    select case when vegetal and nombre ~* '^leche entera'
                then coalesce((select v.id from costo_insumos v where v.activo and v.nombre ~* '^leche vegetal' order by v.orden limit 1), id)
                else id end as id, q
      from lineas where not (sin_hielo and nombre ~* '^hielo')
  )
  select id, sum(q) from final group by id having sum(q) > 0
$$;
revoke all on function public.caja_receta_insumos(jsonb) from public, anon, authenticated;

-- Todo lo que se lleva una venta: bebidas completas + mochis (packaging, caja del box y, si va por venta, ingredientes)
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
  ), todo as (
    select b.insumo_id, b.qty from rec_beb, caja_receta_insumos(rec_beb.j) b
    union all
    select m.insumo_id, m.qty from rec_mochi, caja_receta_insumos(rec_mochi.j) m
      join costo_insumos i on i.id = m.insumo_id and i.tipo <> 'packaging'
    union all
    select e.insumo_id, e.qty from caja_empaque_de_items(p_items) e
  )
  select t.insumo_id, sum(t.qty) from todo t group by t.insumo_id
$$;
revoke all on function public.caja_consumo_de_items(jsonb) from public, anon, authenticated;

-- Descuenta una lista de insumos [{insumo, qty}] llevando los decimales de un descuento al siguiente
create or replace function public.caja_insumos_sacar(p_insumos jsonb, p_prefijo text, p_nota text, p_quien text) returns void
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; v_resto numeric; v_saca int;
begin
  for r in select i.id, (x->>'qty')::numeric as qty from jsonb_array_elements(coalesce(p_insumos, '[]'::jsonb)) x
             join caja_stock_items i on i.legacy_id = 'insumo:' || (x->>'insumo') and i.activo
            where exists (select 1 from caja_stock_mov m where m.item_id = i.id and m.estado = 'activo') -- ya se contó alguna vez
            order by i.id -- siempre en el mismo orden: dos ventas a la vez no se traban entre sí
  loop
    insert into caja_stock_restos as c (item_id, resto) values (r.id, round(r.qty, 4))
      on conflict (item_id) do update set resto = c.resto + excluded.resto
      returning resto into v_resto;
    v_saca := floor(v_resto);
    continue when v_saca < 1;
    update caja_stock_restos set resto = resto - v_saca where item_id = r.id;
    n := n + 1;
    insert into caja_stock_mov (item_id, lugar, delta, motivo, nota, registro, legacy_id)
    values (r.id, 'cafe', -v_saca, 'otro', left(p_nota, 90), p_quien, p_prefijo || ':e' || n || ':' || md5(clock_timestamp()::text || n));
  end loop;
end $$;
revoke all on function public.caja_insumos_sacar(jsonb, text, text, text) from public, anon, authenticated;

-- La usan los triggers de la 088 (ventas de Caja y Local, y pedidos web entregados)
create or replace function public.caja_empaque_sacar(p_items jsonb, p_prefijo text, p_nota text, p_quien text) returns void
language sql security definer set search_path = public as $$
  select caja_insumos_sacar((select jsonb_agg(jsonb_build_object('insumo', c.insumo_id, 'qty', c.qty)) from caja_consumo_de_items(p_items) c),
                            p_prefijo, 'Venta · ' || p_nota, p_quien)
$$;
revoke all on function public.caja_empaque_sacar(jsonb, text, text, text) from public, anon, authenticated;

-- Producción de mochis cargada en Stock: descuenta los ingredientes. Si se anula esa carga, vuelven
create or replace function public.caja_produccion_insumos() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_rec uuid;
begin
  if tg_op = 'UPDATE' then
    if old.estado = 'activo' and new.estado = 'anulado' then
      update caja_stock_mov set estado = 'anulado', anulado_por = new.anulado_por
       where legacy_id like 'prod:' || new.id || ':%' and estado = 'activo';
    end if;
    return null;
  end if;
  if not exists (select 1 from settings where key = 'stock_empaque' and value->>'mochi' = 'produccion') then return null; end if;
  select r.id into v_rec from caja_stock_items i
    join products p on p.id = i.product_id and p.categoria = 'mochi'
    join costo_recetas r on r.product_id = p.id and r.tipo = 'producto' and r.activo
   where i.id = new.item_id limit 1;
  if v_rec is null then return null; end if;
  perform caja_insumos_sacar(
    (select jsonb_agg(jsonb_build_object('insumo', c.insumo_id, 'qty', c.qty))
       from caja_receta_insumos(jsonb_build_array(jsonb_build_object('receta', v_rec, 'qty', new.delta))) c
       join costo_insumos i on i.id = c.insumo_id and i.tipo <> 'packaging'),
    'prod:' || new.id, 'Producción · ' || (select nombre from caja_stock_items where id = new.item_id), new.registro);
  return null;
exception when others then
  raise warning 'produccion: %', sqlerrm; return null; -- los insumos nunca frenan la carga de producción
end $$;
revoke all on function public.caja_produccion_insumos() from public, anon, authenticated;
create or replace trigger caja_produccion_insumos after insert or update of estado on public.caja_stock_mov
  for each row when (new.motivo = 'produccion' and new.delta > 0)
  execute function public.caja_produccion_insumos();
