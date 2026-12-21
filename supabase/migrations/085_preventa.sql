-- 085 · Preventa de mochis. settings.preventa = { "mochi-tiramisu": { "desde": "2026-12-22", "cupo": 19, "abre": "2026-12-21T19:30:00Z" } }
--   (también acepta la forma corta { "mochi-tiramisu": "2026-12-22" }, sin cupo).
--   Hasta "desde" (hora de Argentina) el pedido web no se frena por el stock de hoy de ese mochi:
--   se pide hoy y se retira o entrega desde ese día (la web solo ofrece esos horarios).
--   "cupo" (opcional) = unidades de la preventa: cuenta los pedidos no cancelados desde "abre" que traen ese mochi.
--   Desde "desde" vuelve el control normal, y los pedidos de preventa pendientes ya cuentan como reservados.
-- Reemplaza pedido_controla_stock() y stock_publico() (que ahora muestra lo que queda de la preventa). No borra nada.

-- mochis en preventa hoy: fecha, cupo (null = sin tope) y cuántos quedan
create or replace function public.preventa_activa() returns table(product_id text, desde date, cupo int, quedan int)
language plpgsql stable security definer set search_path = public as $$
declare v jsonb := (select value from settings where key = 'preventa'); k text; e jsonb; d date; c int; a timestamptz;
  v_hoy date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
begin
  if v is null or jsonb_typeof(v) <> 'object' then return; end if;
  for k, e in select * from jsonb_each(v) loop
    begin
      if jsonb_typeof(e) = 'string' then d := (e #>> '{}')::date; c := null; a := null;
      else d := (e->>'desde')::date; c := nullif(e->>'cupo', '')::int; a := nullif(e->>'abre', '')::timestamptz; end if;
    exception when others then continue; -- una fecha mal cargada no abre nada
    end;
    if d is null or d <= v_hoy then continue; end if;
    product_id := k; desde := d; cupo := c;
    quedan := case when c is null then null else greatest(0, c - coalesce((
      select sum(r.qty) from orders o cross join lateral caja_mochis_de_items(o.items) r
       where o.status <> 'cancelado' and r.product_id = k and (a is null or o.created_at >= a)), 0))::int end;
    return next;
  end loop;
end $$;
revoke all on function public.preventa_activa() from public;

create or replace function public.pedido_controla_stock() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record; pv record;
begin
  if not coalesce((select (value->>'activo')::boolean from settings where key = 'stock_web'), false)
     or not coalesce((select (value->>'bloquear')::boolean from settings where key = 'stock_web'), true) then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('setto-stock'));
  for r in
    select m.qty, d.disponible, p.nombre, m.product_id
      from caja_mochis_de_items(new.items) m
      join stock_disponible() d on d.product_id = m.product_id
      join products p on p.id = m.product_id
  loop
    -- en preventa: no se mira el stock de hoy, solo el cupo de la preventa
    select * into pv from preventa_activa() x where x.product_id = r.product_id;
    if found then
      if pv.quedan is not null and r.qty > pv.quedan then
        if pv.quedan <= 0 then raise exception 'Se terminó la preventa de mochi %. Sacalo del pedido o elegí otro sabor.', r.nombre;
        else raise exception 'De la preventa de mochi % quedan %. Bajá la cantidad para poder enviar el pedido.', r.nombre, pv.quedan; end if;
      end if;
      continue;
    end if;
    if r.qty > r.disponible then
      if r.disponible <= 0 then
        raise exception 'Nos quedamos sin mochi % por hoy. Sacalo del pedido o elegí otro sabor.', r.nombre;
      else
        raise exception 'De mochi % nos quedan %. Bajá la cantidad para poder enviar el pedido.', r.nombre, r.disponible;
      end if;
    end if;
  end loop;
  return new;
end $$;

-- la web ve lo que queda de la preventa en lugar del stock de hoy (sin cupo: no se muestra número)
create or replace function public.stock_publico() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when coalesce((select (value->>'activo')::boolean from settings where key = 'stock_web'), false) then
    coalesce((select jsonb_object_agg(d.product_id, greatest(d.disponible, 0)) from stock_disponible() d
               where d.product_id not in (select product_id from preventa_activa())), '{}'::jsonb)
    || coalesce((select jsonb_object_agg(product_id, quedan) from preventa_activa() where quedan is not null), '{}'::jsonb)
  end
$$;
