-- 080 · Membresías de café (etapa 1: alta en el Local, saldo y uso en el mostrador).
--   - Planes en settings.membresias (Full 10 combos $42.000 y Semi 6 combos $26.500, 14 días; cupo 20).
--     El combo es café caliente de 8 oz (cortado, espresso, latte o lágrima) + medialuna.
--   - Alta = una comanda cobrada en el Local ("Membresía Full · 2 semanas") → entra a la Caja y a ARCA como cualquier venta.
--   - El saldo se descuenta desde el Local buscando al miembro por nombre o celular (sin QR ni tarjeta). Cada uso queda en membresia_usos.
--   - El cliente ve su saldo en /membresia.html?m=<token> (función pública membresia_ver: solo su membresía, sin datos de otros).
--   - Si tiene una membresía vigente y compra otra, la nueva arranca al día siguiente del vencimiento de la actual.
--   - Pedidos con envío y avisos son la etapa 2 y 3 (no están acá).
--   Se puede correr más de una vez. No toca comandas, caja ni Club existentes.

insert into public.settings (key, value)
values ('membresias', jsonb_build_object(
  'activo', true,
  'cupo', 20,
  'combo', 'Café caliente 8 oz (cortado, espresso, latte o lágrima) + medialuna',
  'planes', jsonb_build_array(
    jsonb_build_object('id', 'full', 'nombre', 'Full', 'combos', 10, 'precio', 42000, 'dias', 14, 'detalle', 'De lunes a viernes'),
    jsonb_build_object('id', 'semi', 'nombre', 'Semi', 'combos', 6, 'precio', 26500, 'dias', 14, 'detalle', '3 por semana'))))
on conflict (key) do nothing;

create table if not exists public.membresias (
  id          uuid primary key default gen_random_uuid(),
  token       text not null unique default replace(gen_random_uuid()::text, '-', ''),
  phone       text not null,
  nombre      text,
  plan        text not null,
  plan_nombre text not null,
  combos      integer not null,
  usados      integer not null default 0,
  precio      integer not null,
  desde       date not null,
  hasta       date not null,
  pausas      integer not null default 0,
  estado      text not null default 'activa',
  comanda_id  uuid references public.comandas(id),
  registro    text not null,
  created_at  timestamptz not null default now(),
  anulada_at  timestamptz,
  anulada_motivo text,
  constraint membresias_estado_chk check (estado in ('activa', 'anulada')),
  constraint membresias_saldo_chk check (combos > 0 and usados >= 0 and usados <= combos),
  constraint membresias_fechas_chk check (hasta >= desde)
);
create index if not exists membresias_phone_idx on public.membresias (phone, hasta desc);
create index if not exists membresias_hasta_idx on public.membresias (hasta desc) where estado = 'activa';

create table if not exists public.membresia_usos (
  id           uuid primary key default gen_random_uuid(),
  membresia_id uuid not null references public.membresias(id),
  cantidad     integer not null,
  canal        text not null default 'mostrador',
  quien        text not null,
  created_at   timestamptz not null default now(),
  deshecho_at  timestamptz,
  deshecho_por text,
  constraint membresia_usos_cant_chk check (cantidad between 1 and 20),
  constraint membresia_usos_canal_chk check (canal in ('mostrador', 'envio'))
);
create index if not exists membresia_usos_m_idx on public.membresia_usos (membresia_id, created_at desc);

alter table public.membresias enable row level security;
alter table public.membresia_usos enable row level security;
drop policy if exists "membresias lee" on public.membresias;
create policy "membresias lee" on public.membresias for select to authenticated using (public.is_staff());
drop policy if exists "membresia_usos lee" on public.membresia_usos;
create policy "membresia_usos lee" on public.membresia_usos for select to authenticated using (public.is_staff());
-- nadie escribe directo: solo las funciones de abajo (security definer)
revoke all on public.membresias, public.membresia_usos from anon;
revoke insert, update, delete, truncate on public.membresias, public.membresia_usos from authenticated;
grant select on public.membresias, public.membresia_usos to authenticated;

-- ---------- helpers ----------
create or replace function public.membresia_hoy() returns date
language sql stable as $$ select (now() at time zone 'America/Argentina/Buenos_Aires')::date $$;

-- fila → json para el Local (saldo, estado del día y usos recientes)
create or replace function public.membresia_json(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(m) - 'token' || jsonb_build_object(
    'token', m.token,
    'saldo', m.combos - m.usados,
    'vigente', m.estado = 'activa' and membresia_hoy() between m.desde and m.hasta,
    'por_empezar', m.estado = 'activa' and membresia_hoy() < m.desde,
    'vencida', m.estado = 'activa' and membresia_hoy() > m.hasta,
    'hoy', coalesce((select sum(u.cantidad) from membresia_usos u where u.membresia_id = m.id and u.deshecho_at is null
                      and (u.created_at at time zone 'America/Argentina/Buenos_Aires')::date = membresia_hoy()), 0),
    'usos', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'cantidad', u.cantidad, 'canal', u.canal, 'quien', u.quien,
                        'at', u.created_at, 'deshecho', u.deshecho_at is not null) order by u.created_at desc)
                      from (select * from membresia_usos where membresia_id = m.id order by created_at desc limit 30) u), '[]'::jsonb))
  from membresias m where m.id = p_id;
$$;
revoke all on function public.membresia_json(uuid) from public, anon, authenticated;

-- ---------- Local (equipo) ----------
-- miembros: vigentes, por empezar y vencidas de las últimas 3 semanas
create or replace function public.membresia_lista() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  select coalesce(jsonb_agg(membresia_json(m.id) order by m.hasta, m.nombre), '[]'::jsonb) into r
    from membresias m where m.estado = 'activa' and m.hasta >= membresia_hoy() - 21;
  return jsonb_build_object('cfg', coalesce((select value from settings where key = 'membresias'), '{}'::jsonb),
    'miembros', r,
    'ocupados', (select count(distinct phone) from membresias where estado = 'activa' and hasta >= membresia_hoy()));
end $$;
revoke all on function public.membresia_lista() from public, anon;
grant execute on function public.membresia_lista() to authenticated;

-- alta: cobra la comanda (entra a la Caja) y crea la membresía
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
  -- si ya tiene una vigente, la nueva arranca cuando termina esa
  select max(hasta) into v_ult from membresias where phone = v_phone and estado = 'activa' and hasta >= membresia_hoy();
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
  insert into customers (phone, nombre, sellos) values (v_phone, v_nom, 0) on conflict (phone) do nothing;
  return jsonb_build_object('membresia', membresia_json(v_id), 'comanda', (select to_jsonb(c) from comandas c where id = (v_c->>'id')::uuid));
end $$;
revoke all on function public.membresia_alta(text, text, text, text, int, text) from public, anon;
grant execute on function public.membresia_alta(text, text, text, text, int, text) to authenticated;

-- usar combos en el mostrador (o, en la etapa 2, en un envío)
create or replace function public.membresia_usar(p_id uuid, p_cantidad int, p_quien text default null, p_canal text default 'mostrador')
returns jsonb language plpgsql security definer set search_path = public as $$
declare m membresias%rowtype; v_cant int := coalesce(p_cantidad, 1);
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  select * into m from membresias where id = p_id for update;
  if not found then raise exception 'No encontré esa membresía'; end if;
  if m.estado <> 'activa' then raise exception 'La membresía está anulada'; end if;
  if membresia_hoy() < m.desde then raise exception 'Esta membresía arranca el %', to_char(m.desde, 'DD/MM'); end if;
  if membresia_hoy() > m.hasta then raise exception 'La membresía venció el %', to_char(m.hasta, 'DD/MM'); end if;
  if v_cant < 1 or v_cant > 20 then raise exception 'Cantidad inválida'; end if;
  if m.combos - m.usados < v_cant then raise exception 'Le queda% % combo%', case when m.combos - m.usados = 1 then '' else 'n' end, m.combos - m.usados, case when m.combos - m.usados = 1 then '' else 's' end; end if;
  insert into membresia_usos (membresia_id, cantidad, canal, quien) values (m.id, v_cant, coalesce(p_canal, 'mostrador'), local_quien(p_quien));
  update membresias set usados = usados + v_cant where id = m.id;
  return membresia_json(m.id);
end $$;
revoke all on function public.membresia_usar(uuid, int, text, text) from public, anon;
grant execute on function public.membresia_usar(uuid, int, text, text) to authenticated;

-- deshacer un uso cargado por error (solo del mismo día)
create or replace function public.membresia_deshacer(p_uso uuid, p_quien text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u membresia_usos%rowtype;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  select * into u from membresia_usos where id = p_uso for update;
  if not found then raise exception 'No encontré ese uso'; end if;
  if u.deshecho_at is not null then raise exception 'Ese uso ya estaba deshecho'; end if;
  if (u.created_at at time zone 'America/Argentina/Buenos_Aires')::date <> membresia_hoy() then raise exception 'Solo se pueden deshacer los usos de hoy'; end if;
  update membresia_usos set deshecho_at = now(), deshecho_por = local_quien(p_quien) where id = u.id;
  update membresias set usados = greatest(0, usados - u.cantidad) where id = u.membresia_id;
  return membresia_json(u.membresia_id);
end $$;
revoke all on function public.membresia_deshacer(uuid, text) from public, anon;
grant execute on function public.membresia_deshacer(uuid, text) to authenticated;

-- pausa: una por membresía, corre el vencimiento (y el de las que vienen después)
create or replace function public.membresia_pausar(p_id uuid, p_dias int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m membresias%rowtype;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  select * into m from membresias where id = p_id for update;
  if not found or m.estado <> 'activa' then raise exception 'No encontré esa membresía'; end if;
  if m.pausas > 0 then raise exception 'Ya usó la pausa de esta membresía'; end if;
  if p_dias is null or p_dias < 1 or p_dias > 7 then raise exception 'La pausa es de 1 a 7 días'; end if;
  if membresia_hoy() > m.hasta then raise exception 'La membresía ya venció'; end if;
  update membresias set desde = desde + p_dias, hasta = hasta + p_dias
   where phone = m.phone and estado = 'activa' and desde > m.hasta;
  update membresias set hasta = hasta + p_dias, pausas = pausas + 1 where id = m.id;
  return membresia_json(m.id);
end $$;
revoke all on function public.membresia_pausar(uuid, int) from public, anon;
grant execute on function public.membresia_pausar(uuid, int) to authenticated;

-- anular un alta hecha por error: anula también su comanda (y su entrada en la Caja)
create or replace function public.membresia_anular(p_id uuid, p_motivo text, p_quien text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m membresias%rowtype; v_c jsonb;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Contá en pocas palabras por qué se anula'; end if;
  select * into m from membresias where id = p_id for update;
  if not found or m.estado <> 'activa' then raise exception 'No encontré esa membresía'; end if;
  if m.usados > 0 then raise exception 'Ya usó % combo%: deshacé los usos antes de anular', m.usados, case when m.usados = 1 then '' else 's' end; end if;
  update membresias set estado = 'anulada', anulada_at = now(), anulada_motivo = left(trim(p_motivo), 140) where id = m.id;
  if m.comanda_id is not null and exists (select 1 from comandas where id = m.comanda_id and estado <> 'anulada') then
    v_c := local_anular(m.comanda_id, 'Membresía anulada: ' || trim(p_motivo), p_quien);
  end if;
  return jsonb_build_object('membresia', membresia_json(m.id), 'comanda', v_c);
end $$;
revoke all on function public.membresia_anular(uuid, text, text) from public, anon;
grant execute on function public.membresia_anular(uuid, text, text) to authenticated;

-- planes, precios y cupo (los edita el equipo desde el Local)
create or replace function public.membresia_config(p_value jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p jsonb; v_planes jsonb := '[]'::jsonb;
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
  insert into settings (key, value) values ('membresias', jsonb_build_object(
      'activo', coalesce((p_value->>'activo')::boolean, true),
      'cupo', greatest(0, least(500, coalesce((p_value->>'cupo')::int, 20))),
      'combo', left(coalesce(trim(p_value->>'combo'), ''), 120),
      'planes', v_planes))
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return (select value from settings where key = 'membresias');
end $$;
revoke all on function public.membresia_config(jsonb) from public, anon;
grant execute on function public.membresia_config(jsonb) to authenticated;

-- ---------- PÚBLICO · el cliente ve su membresía con el link (sin celular completo ni datos de otros) ----------
create or replace function public.membresia_ver(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m membresias%rowtype; v_sig jsonb;
begin
  if coalesce(length(p_token), 0) < 20 then return null; end if;
  select * into m from membresias where token = p_token;
  if not found then return null; end if;
  -- la que sigue (si ya renovó)
  select jsonb_build_object('plan', n.plan_nombre, 'combos', n.combos, 'desde', n.desde, 'hasta', n.hasta, 'token', n.token) into v_sig
    from membresias n where n.phone = m.phone and n.estado = 'activa' and n.desde > m.hasta order by n.desde limit 1;
  return jsonb_build_object(
    'nombre', split_part(coalesce(m.nombre, ''), ' ', 1), 'tel', right(m.phone, 4),
    'plan', m.plan_nombre, 'combos', m.combos, 'usados', m.usados, 'saldo', m.combos - m.usados,
    'desde', m.desde, 'hasta', m.hasta, 'hoy', membresia_hoy(), 'estado', m.estado, 'pausas', m.pausas,
    'combo', (select value->>'combo' from settings where key = 'membresias'),
    'siguiente', v_sig,
    'usos', coalesce((select jsonb_agg(jsonb_build_object('cantidad', u.cantidad, 'canal', u.canal, 'at', u.created_at) order by u.created_at desc)
                      from membresia_usos u where u.membresia_id = m.id and u.deshecho_at is null), '[]'::jsonb));
end $$;
revoke all on function public.membresia_ver(text) from public;
grant execute on function public.membresia_ver(text) to anon, authenticated;
