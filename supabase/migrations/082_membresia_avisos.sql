-- 082 · Membresías, etapa 3: avisos push.
--   · El miembro activa los avisos desde Mi membresía (por celular: sirven también para la membresía que renueve).
--   · Todos los días de envío, 30 min antes de su horario habitual, le llega "¿Querés tu café de hoy?" con Sí / Hoy no.
--     Sí = pide 1 combo con su bebida habitual para ese horario (se descuenta y se puede cancelar hasta 15 min antes).
--     Hoy no = no se prepara nada. Sin respuesta, no se prepara nada.
--   · Cuando el equipo marca Entregado, le avisa "Tu café llegó".
--   · Mi membresía muestra la misma pregunta arriba (para quien no tiene avisos).
--   Un pg_cron cada minuto (membresia_avisos_tick) dispara los avisos por la Edge Function push-pedido (tipo "membresia"),
--   con las mismas claves de Vault que los avisos de pedidos (push_hook_url, push_hook_secret, VAPID).
-- No borra nada.

create extension if not exists pg_cron;

alter table public.membresias add column if not exists bebida text;   -- bebida habitual
alter table public.membresias add column if not exists avisos boolean not null default true;

create table if not exists public.membresia_push_subs (
  id uuid primary key default gen_random_uuid(),
  phone text not null,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now(),
  unique (phone, endpoint)
);
alter table public.membresia_push_subs enable row level security; -- sin políticas: solo funciones y Edge Function
revoke all on public.membresia_push_subs from anon, authenticated;

-- registro de avisos mandados y respuestas (uno por membresía, día y tipo)
create table if not exists public.membresia_avisos (
  membresia_id uuid not null references public.membresias(id) on delete cascade,
  dia date not null,
  tipo text not null,              -- diario
  respuesta text,                  -- si | no
  enviado_at timestamptz,
  respondido_at timestamptz,
  primary key (membresia_id, dia, tipo)
);
alter table public.membresia_avisos enable row level security;
revoke all on public.membresia_avisos from anon, authenticated;

-- bebida que se usa al responder "Sí": la habitual, si no la última que pidió, si no Cortado
create or replace function public.membresia_bebida(p_id uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select bebida from membresias where id = p_id),
    (select p.bebida from membresia_pedidos p join membresias x on x.id = p.membresia_id
       where x.phone = (select phone from membresias where id = p_id) order by p.created_at desc limit 1),
    'Cortado')
$$;
revoke all on function public.membresia_bebida(uuid) from public, anon, authenticated;

-- ¿hay que preguntarle hoy? (horario habitual, día de envío, saldo, sin pedido de hoy, sin "Hoy no")
create or replace function public.membresia_pregunta(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m membresias%rowtype; v_hoy date := membresia_hoy(); f jsonb;
begin
  select * into m from membresias where id = p_id;
  if not found or m.estado <> 'activa' or m.horario is null or m.direccion is null or m.combos <= m.usados then return null; end if;
  if v_hoy < m.desde or v_hoy > m.hasta then return null; end if;
  select x into f from jsonb_array_elements(membresia_franjas_dia(v_hoy)) x where x->>'hora' = m.horario;
  if f is null or not (f->>'abierta')::boolean then return null; end if;
  if exists (select 1 from membresia_pedidos p join membresias x on x.id = p.membresia_id
              where x.phone = m.phone and p.dia = v_hoy and p.estado <> 'cancelado') then return null; end if;
  if exists (select 1 from membresia_avisos where membresia_id = m.id and dia = v_hoy and tipo = 'diario' and respuesta is not null) then return null; end if;
  return jsonb_build_object('dia', v_hoy, 'hora', m.horario, 'bebida', membresia_bebida(m.id), 'libre', (f->>'libre')::int);
end $$;
revoke all on function public.membresia_pregunta(uuid) from public, anon, authenticated;

-- Mi membresía: suma bebida habitual y la pregunta del día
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

-- PÚBLICO · dirección, horario y bebida habitual (reemplaza la de 081: suma p_bebida)
drop function if exists public.membresia_mis_datos(text, text, text);
create or replace function public.membresia_mis_datos(p_token text, p_direccion text, p_horario text default null, p_bebida text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m membresias%rowtype; v_dir text := nullif(left(regexp_replace(trim(coalesce(p_direccion, '')), '\s+', ' ', 'g'), 120), '');
begin
  if coalesce(length(p_token), 0) < 20 then raise exception 'Link inválido'; end if;
  select * into m from membresias where token = p_token for update;
  if not found or m.estado <> 'activa' then raise exception 'No encontramos tu membresía'; end if;
  if v_dir is null or length(v_dir) < 5 then raise exception 'Escribí la dirección completa (calle y número)'; end if;
  if p_horario is not null and p_horario !~ '^\d{2}:\d{2}$' then raise exception 'Horario inválido'; end if;
  if p_bebida is not null and p_bebida not in ('Cortado', 'Espresso', 'Latte', 'Lágrima') then raise exception 'Bebida inválida'; end if;
  -- valen para todas sus membresías vigentes o próximas
  update membresias set direccion = v_dir, horario = coalesce(p_horario, horario), bebida = coalesce(p_bebida, bebida)
   where phone = m.phone and estado = 'activa' and hasta >= membresia_hoy();
  return membresia_ver(p_token);
end $$;
revoke all on function public.membresia_mis_datos(text, text, text, text) from public;
grant execute on function public.membresia_mis_datos(text, text, text, text) to anon, authenticated;

-- PÚBLICO · activar / desactivar avisos en este dispositivo
create or replace function public.membresia_push_suscribir(p_token text, p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = public as $$
declare m membresias%rowtype;
begin
  if coalesce(p_endpoint, '') !~ '^https://' or length(p_endpoint) > 1000 then raise exception 'Suscripción inválida'; end if;
  if coalesce(length(p_p256dh), 0) not between 20 and 200 or coalesce(length(p_auth), 0) not between 8 and 100 then raise exception 'Suscripción inválida'; end if;
  if coalesce(length(p_token), 0) < 20 then raise exception 'Link inválido'; end if;
  select * into m from membresias where token = p_token;
  if not found or m.estado <> 'activa' then raise exception 'No encontramos tu membresía'; end if;
  if (select count(*) from membresia_push_subs where phone = m.phone and endpoint <> p_endpoint) >= 5 then raise exception 'Ya tenés avisos en 5 dispositivos'; end if;
  insert into membresia_push_subs (phone, endpoint, p256dh, auth) values (m.phone, p_endpoint, p_p256dh, p_auth)
  on conflict (phone, endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth;
  update membresias set avisos = true where phone = m.phone and estado = 'activa' and hasta >= membresia_hoy();
end $$;
revoke all on function public.membresia_push_suscribir(text, text, text, text) from public;
grant execute on function public.membresia_push_suscribir(text, text, text, text) to anon, authenticated;

create or replace function public.membresia_push_desuscribir(p_token text, p_endpoint text)
returns void language sql security definer set search_path = public as $$
  delete from membresia_push_subs where endpoint = p_endpoint and phone = (select phone from membresias where token = p_token and length(p_token) >= 20);
$$;
revoke all on function public.membresia_push_desuscribir(text, text) from public;
grant execute on function public.membresia_push_desuscribir(text, text) to anon, authenticated;

-- PÚBLICO · responder la pregunta del día (desde el aviso o desde Mi membresía)
--   si: pide 1 combo para su horario habitual (con p_bebida o la habitual) · no: hoy no se prepara nada
create or replace function public.membresia_responder(p_token text, p_dia date, p_respuesta text, p_bebida text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m membresias%rowtype; q jsonb; v_beb text;
begin
  if coalesce(length(p_token), 0) < 20 then raise exception 'Link inválido'; end if;
  if p_respuesta not in ('si', 'no') then raise exception 'Respuesta inválida'; end if;
  select * into m from membresias where token = p_token;
  if not found or m.estado <> 'activa' then raise exception 'No encontramos tu membresía'; end if;
  if p_dia is distinct from membresia_hoy() then raise exception 'Ese aviso ya pasó'; end if;
  -- ya pidió hoy: no duplicar (puede tocar Sí en el aviso y en la página)
  if p_respuesta = 'si' and exists (select 1 from membresia_pedidos p join membresias x on x.id = p.membresia_id
                                     where x.phone = m.phone and p.dia = p_dia and p.estado <> 'cancelado') then
    return membresia_ver(p_token) || jsonb_build_object('mensaje', 'Ya tenés tu pedido de hoy.');
  end if;
  q := membresia_pregunta(m.id);
  if p_respuesta = 'si' then
    if q is null then raise exception 'Ya no se puede pedir para tu horario de hoy: elegí otro abajo'; end if;
    v_beb := coalesce(nullif(trim(coalesce(p_bebida, '')), ''), q->>'bebida');
    perform membresia_pedir(p_token, p_dia, q->>'hora', 1, v_beb, null);
  end if;
  insert into membresia_avisos (membresia_id, dia, tipo, respuesta, respondido_at) values (m.id, p_dia, 'diario', p_respuesta, now())
  on conflict (membresia_id, dia, tipo) do update set respuesta = excluded.respuesta, respondido_at = now();
  return membresia_ver(p_token) || jsonb_build_object('mensaje',
    case when p_respuesta = 'si' then format('Listo: te lo llevamos hoy a las %s.', q->>'hora') else 'Ok, hoy no te preparamos nada.' end);
end $$;
revoke all on function public.membresia_responder(text, date, text, text) from public;
grant execute on function public.membresia_responder(text, date, text, text) to anon, authenticated;

-- llamar a la Edge Function push-pedido (mismas claves de Vault que 025). Nunca frena nada.
create or replace function public.membresia_hook(p_body jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare v_url text; v_key text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'push_hook_url' limit 1;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'push_hook_secret' limit 1;
  if v_url is null or v_key is null then return; end if;
  perform net.http_post(url := v_url, body := p_body,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-setto-hook', v_key), timeout_milliseconds := 8000);
exception when others then return;
end $$;
revoke all on function public.membresia_hook(jsonb) from public, anon, authenticated;

-- cada minuto: a quién le toca el aviso del día (30 min antes de su horario, mientras su turno siga abierto)
create or replace function public.membresia_avisos_tick() returns int
language plpgsql security definer set search_path = public as $$
declare r record; v_hoy date := membresia_hoy(); n int := 0;
begin
  for r in
    select m.id, m.horario from membresias m
     where m.estado = 'activa' and m.avisos and m.horario is not null and m.direccion is not null
       and m.combos > m.usados and v_hoy between m.desde and m.hasta
       and now() >= membresia_momento(v_hoy, m.horario::time) - interval '30 minutes'
       and exists (select 1 from membresia_push_subs s where s.phone = m.phone)
       and not exists (select 1 from membresia_avisos a where a.membresia_id = m.id and a.dia = v_hoy and a.tipo = 'diario')
  loop
    if membresia_pregunta(r.id) is null then continue; end if; -- ya pidió, dijo que no, no es día de envío o el turno cerró
    insert into membresia_avisos (membresia_id, dia, tipo, enviado_at) values (r.id, v_hoy, 'diario', now()) on conflict do nothing;
    if found then perform membresia_hook(jsonb_build_object('tipo', 'membresia', 'evento', 'diario', 'id', r.id, 'dia', v_hoy)); n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke all on function public.membresia_avisos_tick() from public, anon, authenticated;

-- "Tu café llegó" cuando el equipo marca Entregado
create or replace function public.membresia_pedido_aviso() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.estado = 'entregado' and old.estado = 'pendiente'
     and exists (select 1 from membresia_push_subs s join membresias m on m.phone = s.phone where m.id = new.membresia_id) then
    perform membresia_hook(jsonb_build_object('tipo', 'membresia', 'evento', 'entregado', 'id', new.id));
  end if;
  return new;
exception when others then return new;
end $$;
revoke all on function public.membresia_pedido_aviso() from public, anon, authenticated;
drop trigger if exists membresia_pedidos_aviso on public.membresia_pedidos;
create trigger membresia_pedidos_aviso after update of estado on public.membresia_pedidos
  for each row execute function public.membresia_pedido_aviso();

-- la Edge Function (service_role) arma el aviso con esto
create or replace function public.membresia_aviso_datos(p_evento text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m membresias%rowtype; p membresia_pedidos%rowtype; q jsonb;
begin
  if p_evento = 'entregado' then
    select * into p from membresia_pedidos where id = p_id;
    if not found then return null; end if;
    select * into m from membresias where id = p.membresia_id;
  else
    select * into m from membresias where id = p_id;
    if not found then return null; end if;
    q := membresia_pregunta(m.id);
    if q is null then return null; end if;
  end if;
  return jsonb_build_object('token', m.token, 'nombre', split_part(coalesce(m.nombre, ''), ' ', 1), 'saldo', m.combos - m.usados,
    'hasta', m.hasta, 'hoy', membresia_hoy(), 'pregunta', q,
    'pedido', case when p.id is null then null else jsonb_build_object('cantidad', p.cantidad, 'bebida', p.bebida, 'hora', to_char(p.hora, 'HH24:MI')) end,
    'subs', coalesce((select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)) from membresia_push_subs s where s.phone = m.phone), '[]'::jsonb));
end $$;
revoke all on function public.membresia_aviso_datos(text, uuid) from public, anon, authenticated;
grant execute on function public.membresia_aviso_datos(text, uuid) to service_role;

create or replace function public.membresia_push_borrar(p_endpoints text[]) returns void
language sql security definer set search_path = public as $$ delete from membresia_push_subs where endpoint = any(p_endpoints) $$;
revoke all on function public.membresia_push_borrar(text[]) from public, anon, authenticated;
grant execute on function public.membresia_push_borrar(text[]) to service_role;

-- programar el aviso (cada minuto; si ya existía, se reemplaza)
select cron.unschedule(jobid) from cron.job where jobname = 'membresia-avisos';
select cron.schedule('membresia-avisos', '* * * * *', 'select public.membresia_avisos_tick()');
