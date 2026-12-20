-- 081 · Membresías (etapa 2): pedidos con envío por franjas.
--   - El miembro guarda su dirección (y un horario habitual, que usará el aviso de la etapa 3).
--   - Desde /membresia.html?m=<token> pide: día (hoy o los próximos días de envío), franja de 15 min, cantidad, bebida y nota.
--     El combo se descuenta al pedir (queda como uso "envio"). Puede cancelar hasta 15 min antes de la franja y el combo vuelve.
--   - Franjas, horario, días, anticipación, límite para cancelar y tope de combos por franja en settings.membresias.envios.
--   - El Local ve los envíos del día por franja, marca Entregado o cancela (el equipo puede cancelar siempre y el combo vuelve).
--   Requiere la 080. Se puede correr más de una vez. No toca membresías ni usos existentes.

alter table public.membresias add column if not exists direccion text;
alter table public.membresias add column if not exists horario text;

-- configuración de envíos dentro de settings.membresias (solo si todavía no está)
update public.settings
   set value = value || jsonb_build_object('envios', jsonb_build_object(
         'activo', true, 'desde', '09:00', 'hasta', '18:00', 'cada', 15, 'anticipacion', 15, 'cancelar', 15,
         'dias', jsonb_build_array(1, 2, 3, 4, 5), 'cupo_franja', 6, 'zona', 'Hasta 3 cuadras del local (San Luis 1834)')),
       updated_at = now()
 where key = 'membresias' and not (value ? 'envios');

create table if not exists public.membresia_pedidos (
  id           uuid primary key default gen_random_uuid(),
  membresia_id uuid not null references public.membresias(id),
  uso_id       uuid references public.membresia_usos(id),
  dia          date not null,
  hora         time not null,
  cantidad     integer not null,
  bebida       text not null,
  nota         text,
  direccion    text not null,
  estado       text not null default 'pendiente',
  created_at   timestamptz not null default now(),
  entregado_at timestamptz,
  entregado_por text,
  cancelado_at timestamptz,
  cancelado_por text,
  constraint membresia_pedidos_estado_chk check (estado in ('pendiente', 'entregado', 'cancelado')),
  constraint membresia_pedidos_cant_chk check (cantidad between 1 and 20)
);
create index if not exists membresia_pedidos_dia_idx on public.membresia_pedidos (dia, hora);
create index if not exists membresia_pedidos_m_idx on public.membresia_pedidos (membresia_id, dia desc);

alter table public.membresia_pedidos enable row level security;
drop policy if exists "membresia_pedidos lee" on public.membresia_pedidos;
create policy "membresia_pedidos lee" on public.membresia_pedidos for select to authenticated using (public.is_staff());
revoke all on public.membresia_pedidos from anon;
revoke insert, update, delete, truncate on public.membresia_pedidos from authenticated;
grant select on public.membresia_pedidos to authenticated;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'membresia_pedidos') then
    alter publication supabase_realtime add table public.membresia_pedidos;
  end if;
exception when undefined_object then null;
end $$;

-- ---------- helpers ----------
create or replace function public.membresia_envios_cfg() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select value->'envios' from settings where key = 'membresias'), '{}'::jsonb)
$$;
revoke all on function public.membresia_envios_cfg() from public, anon, authenticated;

-- momento de una franja (día + hora de Mar del Plata)
create or replace function public.membresia_momento(p_dia date, p_hora time) returns timestamptz
language sql immutable as $$ select (p_dia + p_hora) at time zone 'America/Argentina/Buenos_Aires' $$;

-- franjas de un día con lugar libre (combos) y si todavía se puede pedir
create or replace function public.membresia_franjas_dia(p_dia date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  c jsonb := membresia_envios_cfg();
  v_cada int := greatest(5, coalesce((c->>'cada')::int, 15));
  v_ant int := coalesce((c->>'anticipacion')::int, 15);
  v_cupo int := coalesce((c->>'cupo_franja')::int, 0);
  v_desde time := coalesce(nullif(c->>'desde', ''), '09:00')::time;
  v_hasta time := coalesce(nullif(c->>'hasta', ''), '18:00')::time;
  r jsonb := '[]'::jsonb; h time; v_usado int;
begin
  if coalesce((c->>'activo')::boolean, true) = false then return r; end if;
  if not (extract(isodow from p_dia)::int in (select (x)::int from jsonb_array_elements_text(coalesce(c->'dias', '[1,2,3,4,5]'::jsonb)) x)) then return r; end if;
  h := v_desde;
  while h + make_interval(mins => v_cada) <= v_hasta and h >= v_desde loop
    select coalesce(sum(cantidad), 0) into v_usado from membresia_pedidos where dia = p_dia and hora = h and estado <> 'cancelado';
    r := r || jsonb_build_object('hora', to_char(h, 'HH24:MI'),
      'libre', case when v_cupo > 0 then greatest(0, v_cupo - v_usado) else 99 end,
      'abierta', membresia_momento(p_dia, h) >= now() + make_interval(mins => v_ant));
    exit when h + make_interval(mins => v_cada) < h; -- no pasar la medianoche
    h := h + make_interval(mins => v_cada);
  end loop;
  return r;
end $$;
revoke all on function public.membresia_franjas_dia(date) from public, anon, authenticated;

-- días en que se puede pedir para una membresía (hoy y los próximos 6, dentro de sus fechas y con franjas abiertas)
create or replace function public.membresia_dias(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m membresias%rowtype; d date; r jsonb := '[]'::jsonb; f jsonb;
begin
  select * into m from membresias where id = p_id;
  if not found or m.estado <> 'activa' then return r; end if;
  for d in select generate_series(greatest(membresia_hoy(), m.desde), least(membresia_hoy() + 6, m.hasta), interval '1 day')::date loop
    f := membresia_franjas_dia(d);
    if exists (select 1 from jsonb_array_elements(f) x where (x->>'abierta')::boolean) then
      r := r || jsonb_build_object('dia', d, 'franjas', f);
    end if;
  end loop;
  return r;
end $$;
revoke all on function public.membresia_dias(uuid) from public, anon, authenticated;

create or replace function public.membresia_pedido_json(p membresia_pedidos) returns jsonb
language sql stable as $$
  select jsonb_build_object('id', p.id, 'dia', p.dia, 'hora', to_char(p.hora, 'HH24:MI'), 'cantidad', p.cantidad, 'bebida', p.bebida,
    'nota', p.nota, 'direccion', p.direccion, 'estado', p.estado, 'entregado_at', p.entregado_at,
    'cancelable', p.estado = 'pendiente' and now() <= membresia_momento(p.dia, p.hora) - make_interval(mins => coalesce((membresia_envios_cfg()->>'cancelar')::int, 15)))
$$;

-- cancelar un pedido: el combo vuelve al saldo (uso deshecho)
create or replace function public.membresia_pedido_cancelar_int(p_id uuid, p_quien text) returns void
language plpgsql security definer set search_path = public as $$
declare p membresia_pedidos%rowtype;
begin
  select * into p from membresia_pedidos where id = p_id for update;
  if not found then raise exception 'No encontré ese pedido'; end if;
  if p.estado <> 'pendiente' then raise exception 'Ese pedido ya está %', p.estado; end if;
  update membresia_pedidos set estado = 'cancelado', cancelado_at = now(), cancelado_por = p_quien where id = p.id;
  if p.uso_id is not null then
    update membresia_usos set deshecho_at = now(), deshecho_por = p_quien where id = p.uso_id and deshecho_at is null;
    if found then update membresias set usados = greatest(0, usados - p.cantidad) where id = p.membresia_id; end if;
  end if;
end $$;
revoke all on function public.membresia_pedido_cancelar_int(uuid, text) from public, anon, authenticated;

-- ---------- PÚBLICO (con el link del miembro) ----------
create or replace function public.membresia_ver(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m membresias%rowtype; v_sig jsonb; c jsonb := membresia_envios_cfg();
begin
  if coalesce(length(p_token), 0) < 20 then return null; end if;
  select * into m from membresias where token = p_token;
  if not found then return null; end if;
  select jsonb_build_object('plan', n.plan_nombre, 'combos', n.combos, 'desde', n.desde, 'hasta', n.hasta, 'token', n.token) into v_sig
    from membresias n where n.phone = m.phone and n.estado = 'activa' and n.desde > m.hasta order by n.desde limit 1;
  return jsonb_build_object(
    'nombre', split_part(coalesce(m.nombre, ''), ' ', 1), 'tel', right(m.phone, 4),
    'plan', m.plan_nombre, 'combos', m.combos, 'usados', m.usados, 'saldo', m.combos - m.usados,
    'desde', m.desde, 'hasta', m.hasta, 'hoy', membresia_hoy(), 'estado', m.estado, 'pausas', m.pausas,
    'combo', (select value->>'combo' from settings where key = 'membresias'),
    'direccion', m.direccion, 'horario', m.horario,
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

create or replace function public.membresia_mis_datos(p_token text, p_direccion text, p_horario text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m membresias%rowtype; v_dir text := nullif(left(regexp_replace(trim(coalesce(p_direccion, '')), '\s+', ' ', 'g'), 120), '');
begin
  if coalesce(length(p_token), 0) < 20 then raise exception 'Link inválido'; end if;
  select * into m from membresias where token = p_token for update;
  if not found or m.estado <> 'activa' then raise exception 'No encontramos tu membresía'; end if;
  if v_dir is null or length(v_dir) < 5 then raise exception 'Escribí la dirección completa (calle y número)'; end if;
  if p_horario is not null and p_horario !~ '^\d{2}:\d{2}$' then raise exception 'Horario inválido'; end if;
  -- la dirección y el horario valen para todas sus membresías vigentes o próximas
  update membresias set direccion = v_dir, horario = coalesce(p_horario, horario)
   where phone = m.phone and estado = 'activa' and hasta >= membresia_hoy();
  return membresia_ver(p_token);
end $$;
revoke all on function public.membresia_mis_datos(text, text, text) from public;
grant execute on function public.membresia_mis_datos(text, text, text) to anon, authenticated;

create or replace function public.membresia_pedir(p_token text, p_dia date, p_hora text, p_cantidad int, p_bebida text, p_nota text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  m membresias%rowtype; c jsonb := membresia_envios_cfg(); f jsonb; v_hora time; v_cant int := coalesce(p_cantidad, 1); v_uso uuid;
  v_beb text := trim(coalesce(p_bebida, ''));
begin
  if coalesce(length(p_token), 0) < 20 then raise exception 'Link inválido'; end if;
  select * into m from membresias where token = p_token for update;
  if not found or m.estado <> 'activa' then raise exception 'No encontramos tu membresía'; end if;
  if coalesce((c->>'activo')::boolean, true) = false then raise exception 'Los envíos están pausados por ahora. Podés usar tu combo en el local.'; end if;
  if m.direccion is null then raise exception 'Primero guardá tu dirección'; end if;
  if p_dia is null or p_dia < membresia_hoy() or p_dia > membresia_hoy() + 6 then raise exception 'Elegí hoy o uno de los próximos días'; end if;
  if p_dia < m.desde then raise exception 'Tu membresía arranca el %', to_char(m.desde, 'DD/MM'); end if;
  if p_dia > m.hasta then raise exception 'Tu membresía vence el %', to_char(m.hasta, 'DD/MM'); end if;
  if v_cant < 1 or v_cant > 20 then raise exception 'Cantidad inválida'; end if;
  if m.combos - m.usados < v_cant then raise exception 'Te quedan % combo%', m.combos - m.usados, case when m.combos - m.usados = 1 then '' else 's' end; end if;
  if v_beb not in ('Cortado', 'Espresso', 'Latte', 'Lágrima') then raise exception 'Elegí la bebida'; end if;
  if length(coalesce(p_nota, '')) > 140 then raise exception 'La nota es muy larga'; end if;
  perform pg_advisory_xact_lock(hashtext('membresia_franja:' || p_dia || coalesce(p_hora, '')));
  select x into f from jsonb_array_elements(membresia_franjas_dia(p_dia)) x where x->>'hora' = p_hora;
  if f is null then raise exception 'Ese horario no está disponible'; end if;
  if not (f->>'abierta')::boolean then raise exception 'Ese horario ya cerró: elegí uno más tarde'; end if;
  if (f->>'libre')::int < v_cant then raise exception 'Ese horario está lleno: elegí el siguiente'; end if;
  v_hora := (p_hora)::time;
  insert into membresia_usos (membresia_id, cantidad, canal, quien) values (m.id, v_cant, 'envio', 'Cliente') returning id into v_uso;
  update membresias set usados = usados + v_cant where id = m.id;
  insert into membresia_pedidos (membresia_id, uso_id, dia, hora, cantidad, bebida, nota, direccion)
  values (m.id, v_uso, p_dia, v_hora, v_cant, v_beb, nullif(trim(coalesce(p_nota, '')), ''), m.direccion);
  return membresia_ver(p_token);
end $$;
revoke all on function public.membresia_pedir(text, date, text, int, text, text) from public;
grant execute on function public.membresia_pedir(text, date, text, int, text, text) to anon, authenticated;

create or replace function public.membresia_cancelar(p_token text, p_pedido uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m membresias%rowtype; p membresia_pedidos%rowtype; v_lim int := coalesce((membresia_envios_cfg()->>'cancelar')::int, 15);
begin
  if coalesce(length(p_token), 0) < 20 then raise exception 'Link inválido'; end if;
  select * into m from membresias where token = p_token;
  if not found then raise exception 'No encontramos tu membresía'; end if;
  select * into p from membresia_pedidos where id = p_pedido and membresia_id in (select id from membresias where phone = m.phone);
  if not found then raise exception 'No encontramos ese pedido'; end if;
  if p.estado <> 'pendiente' then raise exception 'Ese pedido ya está %', p.estado; end if;
  if now() > membresia_momento(p.dia, p.hora) - make_interval(mins => v_lim) then
    raise exception 'Ya lo estamos preparando: se puede cancelar hasta % min antes', v_lim;
  end if;
  perform membresia_pedido_cancelar_int(p.id, 'Cliente');
  return membresia_ver(p_token);
end $$;
revoke all on function public.membresia_cancelar(text, uuid) from public;
grant execute on function public.membresia_cancelar(text, uuid) to anon, authenticated;

-- ---------- Local (equipo) ----------
create or replace function public.membresia_envios(p_dia date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_dia date := coalesce(p_dia, membresia_hoy());
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  return jsonb_build_object('dia', v_dia, 'cfg', membresia_envios_cfg(),
    'pedidos', coalesce((select jsonb_agg(membresia_pedido_json(p) || jsonb_build_object('nombre', m.nombre, 'phone', m.phone, 'membresia_id', m.id,
                           'saldo', m.combos - m.usados) order by p.hora, p.direccion)
                         from membresia_pedidos p join membresias m on m.id = p.membresia_id where p.dia = v_dia), '[]'::jsonb));
end $$;
revoke all on function public.membresia_envios(date) from public, anon;
grant execute on function public.membresia_envios(date) to authenticated;

create or replace function public.membresia_entregar(p_id uuid, p_quien text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p membresia_pedidos%rowtype;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  select * into p from membresia_pedidos where id = p_id for update;
  if not found then raise exception 'No encontré ese pedido'; end if;
  if p.estado = 'cancelado' then raise exception 'Ese pedido está cancelado'; end if;
  if p.estado = 'entregado' then -- tocar de nuevo lo vuelve a pendiente (por si se marcó mal)
    update membresia_pedidos set estado = 'pendiente', entregado_at = null, entregado_por = null where id = p.id;
  else
    update membresia_pedidos set estado = 'entregado', entregado_at = now(), entregado_por = local_quien(p_quien) where id = p.id;
  end if;
  select * into p from membresia_pedidos where id = p_id;
  return membresia_pedido_json(p);
end $$;
revoke all on function public.membresia_entregar(uuid, text) from public, anon;
grant execute on function public.membresia_entregar(uuid, text) to authenticated;

create or replace function public.membresia_pedido_cancelar(p_id uuid, p_quien text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p membresia_pedidos%rowtype;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  perform membresia_pedido_cancelar_int(p_id, local_quien(p_quien));
  select * into p from membresia_pedidos where id = p_id;
  return membresia_pedido_json(p);
end $$;
revoke all on function public.membresia_pedido_cancelar(uuid, text) from public, anon;
grant execute on function public.membresia_pedido_cancelar(uuid, text) to authenticated;

-- dirección y horario habitual cargados por el equipo
create or replace function public.membresia_datos(p_id uuid, p_direccion text, p_horario text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m membresias%rowtype;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  select * into m from membresias where id = p_id;
  if not found then raise exception 'No encontré esa membresía'; end if;
  if p_horario is not null and p_horario <> '' and p_horario !~ '^\d{2}:\d{2}$' then raise exception 'Horario inválido'; end if;
  update membresias set direccion = nullif(left(regexp_replace(trim(coalesce(p_direccion, '')), '\s+', ' ', 'g'), 120), ''),
                        horario = nullif(p_horario, '')
   where phone = m.phone and estado = 'activa' and hasta >= membresia_hoy();
  return membresia_json(p_id);
end $$;
revoke all on function public.membresia_datos(uuid, text, text) from public, anon;
grant execute on function public.membresia_datos(uuid, text, text) to authenticated;

-- deshacer un uso de envío desde el Local también cancela su pedido
create or replace function public.membresia_deshacer(p_uso uuid, p_quien text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u membresia_usos%rowtype; v_ped uuid;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  select * into u from membresia_usos where id = p_uso for update;
  if not found then raise exception 'No encontré ese uso'; end if;
  if u.deshecho_at is not null then raise exception 'Ese uso ya estaba deshecho'; end if;
  select id into v_ped from membresia_pedidos where uso_id = u.id and estado = 'pendiente';
  if v_ped is not null then perform membresia_pedido_cancelar_int(v_ped, local_quien(p_quien)); return membresia_json(u.membresia_id); end if;
  if (u.created_at at time zone 'America/Argentina/Buenos_Aires')::date <> membresia_hoy() then raise exception 'Solo se pueden deshacer los usos de hoy'; end if;
  update membresia_usos set deshecho_at = now(), deshecho_por = local_quien(p_quien) where id = u.id;
  update membresias set usados = greatest(0, usados - u.cantidad) where id = u.membresia_id;
  return membresia_json(u.membresia_id);
end $$;
revoke all on function public.membresia_deshacer(uuid, text) from public, anon;
grant execute on function public.membresia_deshacer(uuid, text) to authenticated;

-- planes y cupo: conserva la configuración de envíos (y permite editarla)
create or replace function public.membresia_config(p_value jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p jsonb; v_planes jsonb := '[]'::jsonb; e jsonb := coalesce(p_value->'envios', membresia_envios_cfg()); v_env jsonb;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  for p in select * from jsonb_array_elements(coalesce(p_value->'planes', '[]'::jsonb)) loop
    if coalesce(p->>'id', '') !~ '^[a-z0-9-]{1,20}$' then raise exception 'Plan sin id válido'; end if;
    if coalesce((p->>'combos')::int, 0) not between 1 and 60 then raise exception 'Combos de % entre 1 y 60', p->>'nombre'; end if;
    if coalesce((p->>'precio')::int, 0) not between 1 and 10000000 then raise exception 'Revisá el precio de %', p->>'nombre'; end if;
    if coalesce((p->>'dias')::int, 0) not between 1 and 62 then raise exception 'Días de % entre 1 y 62', p->>'nombre'; end if;
    v_planes := v_planes || jsonb_build_object('id', p->>'id', 'nombre', left(coalesce(nullif(trim(p->>'nombre'), ''), p->>'id'), 20),
      'combos', (p->>'combos')::int, 'precio', (p->>'precio')::int, 'dias', (p->>'dias')::int, 'detalle', left(coalesce(trim(p->>'detalle'), ''), 40));
  end loop;
  if jsonb_array_length(v_planes) = 0 then raise exception 'Dejá al menos un plan'; end if;
  if coalesce(e->>'desde', '') !~ '^\d{2}:\d{2}$' or coalesce(e->>'hasta', '') !~ '^\d{2}:\d{2}$' or (e->>'hasta')::time <= (e->>'desde')::time then
    raise exception 'Revisá el horario de envíos (desde y hasta)';
  end if;
  v_env := jsonb_build_object('activo', coalesce((e->>'activo')::boolean, true), 'desde', e->>'desde', 'hasta', e->>'hasta',
    'cada', 15, 'anticipacion', greatest(0, least(240, coalesce((e->>'anticipacion')::int, 15))),
    'cancelar', greatest(0, least(240, coalesce((e->>'cancelar')::int, 15))),
    'dias', coalesce((select jsonb_agg(distinct (x)::int) from jsonb_array_elements_text(coalesce(e->'dias', '[]'::jsonb)) x where (x)::int between 1 and 7), '[]'::jsonb),
    'cupo_franja', greatest(0, least(100, coalesce((e->>'cupo_franja')::int, 6))),
    'zona', left(coalesce(trim(e->>'zona'), ''), 80));
  insert into settings (key, value) values ('membresias', jsonb_build_object(
      'activo', coalesce((p_value->>'activo')::boolean, true),
      'cupo', greatest(0, least(500, coalesce((p_value->>'cupo')::int, 20))),
      'combo', left(coalesce(trim(p_value->>'combo'), ''), 120),
      'planes', v_planes, 'envios', v_env))
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return (select value from settings where key = 'membresias');
end $$;
revoke all on function public.membresia_config(jsonb) from public, anon;
grant execute on function public.membresia_config(jsonb) to authenticated;

-- "Hoy usó" en el Local cuenta solo lo del mostrador (un pedido de envío hecho hoy puede ser para otro día)
create or replace function public.membresia_json(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(m) || jsonb_build_object(
    'saldo', m.combos - m.usados,
    'vigente', m.estado = 'activa' and membresia_hoy() between m.desde and m.hasta,
    'por_empezar', m.estado = 'activa' and membresia_hoy() < m.desde,
    'vencida', m.estado = 'activa' and membresia_hoy() > m.hasta,
    'hoy', coalesce((select sum(u.cantidad) from membresia_usos u where u.membresia_id = m.id and u.deshecho_at is null and u.canal = 'mostrador'
                      and (u.created_at at time zone 'America/Argentina/Buenos_Aires')::date = membresia_hoy()), 0),
    'usos', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'cantidad', u.cantidad, 'canal', u.canal, 'quien', u.quien,
                        'at', u.created_at, 'deshecho', u.deshecho_at is not null) order by u.created_at desc)
                      from (select * from membresia_usos where membresia_id = m.id order by created_at desc limit 30) u), '[]'::jsonb))
  from membresias m where m.id = p_id;
$$;
revoke all on function public.membresia_json(uuid) from public, anon, authenticated;
