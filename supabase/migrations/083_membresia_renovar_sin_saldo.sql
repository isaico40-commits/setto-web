-- 083 · Renovar una membresía que ya gastó todos sus combos
-- Antes: la nueva arrancaba al día siguiente del vencimiento de la anterior aunque esa tuviera 0 combos
-- (el cliente quedaba días sin poder usar nada). Ahora:
--   - si la anterior todavía tiene combos, la nueva arranca cuando termina esa (igual que antes);
--   - si ya los gastó todos, la nueva arranca HOY.
--   - la nueva hereda dirección, horario, bebida y avisos de la anterior.
--   - Mi membresía: el link viejo (sin combos) muestra/abre la nueva.
-- También corrige las que quedaron mal cargadas (renovaciones que esperan detrás de una membresía sin combos).

create or replace function public.membresia_alta(p_phone text, p_nombre text, p_plan text, p_pago text,
  p_paga_con int default null, p_quien text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_cfg jsonb := coalesce((select value from settings where key = 'membresias'), '{}'::jsonb);
  v_plan jsonb; v_phone text := public.norm_phone(p_phone); v_nom text := nullif(left(regexp_replace(trim(coalesce(p_nombre, '')), '\s+', ' ', 'g'), 40), '');
  v_quien text := local_quien(p_quien); v_desde date := membresia_hoy(); v_ult date; v_ocup int; v_cupo int;
  v_c jsonb; v_id uuid;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  if coalesce((v_cfg->>'activo')::boolean, true) = false then raise exception 'Las membresías están apagadas'; end if;
  if v_phone is null then raise exception 'Revisá el celular: no parece válido'; end if;
  if v_nom is null then raise exception 'Poné el nombre del cliente'; end if;
  select x into v_plan from jsonb_array_elements(coalesce(v_cfg->'planes', '[]'::jsonb)) x where x->>'id' = p_plan;
  if v_plan is null then raise exception 'No encontré ese plan'; end if;
  if coalesce((v_plan->>'combos')::int, 0) < 1 or coalesce((v_plan->>'precio')::int, 0) < 1 or coalesce((v_plan->>'dias')::int, 0) < 1 then
    raise exception 'El plan % no tiene combos, precio o días cargados', v_plan->>'nombre';
  end if;
  perform pg_advisory_xact_lock(hashtext('membresias'));
  -- si ya tiene una vigente CON combos, la nueva arranca cuando termina esa; si ya los gastó todos, arranca hoy
  select max(hasta) into v_ult from membresias where phone = v_phone and estado = 'activa' and hasta >= membresia_hoy() and usados < combos;
  if v_ult is not null then v_desde := v_ult + 1;
  else
    v_cupo := nullif((v_cfg->>'cupo')::int, 0);
    select count(distinct phone) into v_ocup from membresias where estado = 'activa' and hasta >= membresia_hoy();
    if v_cupo is not null and v_ocup >= v_cupo then raise exception 'Cupo completo: ya hay % miembros', v_ocup; end if;
  end if;
  -- la venta: una comanda cobrada con la línea de la membresía (Caja + ARCA como cualquier venta del local)
  v_c := local_crear(jsonb_build_array(jsonb_build_object('tipo', 'libre', 'nombre', left('Membresía ' || (v_plan->>'nombre') || ' · ' || (v_plan->>'combos') || ' combos', 60),
                       'precio', (v_plan->>'precio')::int, 'qty', 1)),
                     v_nom, null, 0, p_pago, p_paga_con, v_quien);
  update comandas set estado = 'entregada', entregada_at = now() where id = (v_c->>'id')::uuid;
  insert into membresias (phone, nombre, plan, plan_nombre, combos, precio, desde, hasta, comanda_id, registro)
  values (v_phone, v_nom, v_plan->>'id', v_plan->>'nombre', (v_plan->>'combos')::int, (v_plan->>'precio')::int,
          v_desde, v_desde + (v_plan->>'dias')::int - 1, (v_c->>'id')::uuid, v_quien)
  returning id into v_id;
  -- renovación: hereda dirección, horario, bebida y avisos de la anterior
  update membresias n set direccion = p.direccion, horario = p.horario, bebida = p.bebida, avisos = p.avisos
    from (select direccion, horario, bebida, avisos from membresias where phone = v_phone and id <> v_id and estado = 'activa'
          order by created_at desc limit 1) p
   where n.id = v_id;
  insert into customers (phone, nombre, sellos) values (v_phone, v_nom, 0) on conflict (phone) do nothing;
  return jsonb_build_object('membresia', membresia_json(v_id), 'comanda', (select to_jsonb(c) from comandas c where id = (v_c->>'id')::uuid));
end $$;
revoke all on function public.membresia_alta(text, text, text, text, int, text) from public, anon;
grant execute on function public.membresia_alta(text, text, text, text, int, text) to authenticated;

create or replace function public.membresia_ver(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m membresias%rowtype; v_sig jsonb; c jsonb := membresia_envios_cfg();
begin
  if coalesce(length(p_token), 0) < 20 then return null; end if;
  select * into m from membresias where token = p_token;
  if not found then return null; end if;
  select jsonb_build_object('plan', n.plan_nombre, 'combos', n.combos, 'desde', n.desde, 'hasta', n.hasta, 'token', n.token) into v_sig
    from membresias n where n.phone = m.phone and n.estado = 'activa' and n.id <> m.id
     and (n.desde > m.hasta or (m.usados >= m.combos and n.created_at > m.created_at))
   order by n.desde, n.created_at limit 1;
  return jsonb_build_object(
    'nombre', split_part(coalesce(m.nombre, ''), ' ', 1), 'tel', right(m.phone, 4),
    'plan', m.plan_nombre, 'combos', m.combos, 'usados', m.usados, 'saldo', m.combos - m.usados,
    'desde', m.desde, 'hasta', m.hasta, 'hoy', membresia_hoy(), 'estado', m.estado, 'pausas', m.pausas,
    'combo', (select value->>'combo' from settings where key = 'membresias'),
    'direccion', m.direccion, 'horario', m.horario, 'bebida', membresia_bebida(m.id),
    'pregunta', membresia_pregunta(m.id),
    'envios', jsonb_build_object('activo', coalesce((c->>'activo')::boolean, true), 'zona', c->>'zona',
                 'cancelar', coalesce((c->>'cancelar')::int, 15), 'desde', c->>'desde', 'hasta', c->>'hasta',
                 'dias_semana', coalesce(c->'dias', '[1,2,3,4,5]'::jsonb)),
    'bebidas', jsonb_build_array('Cortado', 'Espresso', 'Latte', 'Lágrima'),
    'dias', case when m.estado = 'activa' and m.combos > m.usados then membresia_dias(m.id) else '[]'::jsonb end,
    'pedidos', coalesce((select jsonb_agg(membresia_pedido_json(p) order by p.dia desc, p.hora desc)
                         from (select * from membresia_pedidos where membresia_id = m.id and (estado = 'pendiente' or dia >= membresia_hoy() - 3)
                               order by dia desc, hora desc limit 20) p), '[]'::jsonb),
    'siguiente', v_sig,
    'usos', coalesce((select jsonb_agg(jsonb_build_object('cantidad', u.cantidad, 'canal', u.canal, 'at', u.created_at) order by u.created_at desc)
                      from membresia_usos u where u.membresia_id = m.id and u.deshecho_at is null), '[]'::jsonb));
end $$;
revoke all on function public.membresia_ver(text) from public;
grant execute on function public.membresia_ver(text) to anon, authenticated;

-- Arreglo de las ya cargadas: si todo lo que tenía vigente antes ya no tiene combos, la renovación arranca hoy
-- (mantiene la misma cantidad de días)
update membresias n
   set hasta = membresia_hoy() + (n.hasta - n.desde), desde = membresia_hoy()
 where n.estado = 'activa' and n.desde > membresia_hoy()
   and not exists (select 1 from membresias o where o.phone = n.phone and o.id <> n.id and o.estado = 'activa'
                    and o.desde < n.desde and o.hasta >= membresia_hoy() and o.usados < o.combos);
