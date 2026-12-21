-- 085 · Preventa de mochis: settings.preventa = { "mochi-tiramisu": "2026-12-22" }.
--   Hasta esa fecha (hora de Argentina) el pedido web no se frena por stock de ese mochi:
--   se pide hoy y se retira o entrega desde ese día (la web solo ofrece esos horarios).
--   Desde esa fecha vuelve el control normal, y los pedidos de preventa pendientes ya cuentan como reservados.
-- Solo reemplaza pedido_controla_stock(). No borra nada.

create or replace function public.pedido_controla_stock() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record; v_pv jsonb := coalesce((select value from settings where key = 'preventa'), '{}'::jsonb);
  v_hoy date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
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
    -- en preventa: no se mira el stock de hoy
    begin
      if jsonb_typeof(v_pv) = 'object' and (v_pv->>r.product_id) is not null and (v_pv->>r.product_id)::date > v_hoy then continue; end if;
    exception when others then null; -- una fecha mal cargada no abre nada
    end;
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
