-- 078 · Local: factura electrónica con ARCA (web service WSFEv1), Factura C de monotributo a consumidor final.
--   - Interruptor general: settings.arca.activo. Apagado = las ventas no quedan "para facturar" y no se emite nada.
--     Prendido = cada venta cobrada en el Local lleva "¿Factura? sí / no" (por defecto settings.arca.por_defecto).
--   - La emite la Edge Function "arca-factura" (WSAA + WSFEv1). El certificado y la clave privada viven SOLO como
--     secretos de la función (ARCA_CERT, ARCA_KEY), nunca en la base ni en el repo.
--   - settings.arca: datos del emisor que salen impresos en el ticket (no son secretos: van en cada factura) y el punto de venta.
--   - arca_ta: ticket de acceso de WSAA (dura 12 h). Solo lo lee/escribe la función (service role).
--   - arca_log: cada pedido a ARCA y su respuesta resumida, para auditar o reclamar.
--   - Si anulan una venta que ya tiene factura, queda la Nota de Crédito C pendiente y la emite la función.
--   - Requiere 058. Reemplaza a las 067/068 que nunca se corrieron. La 077 es la de códigos en el Local (PR #141): no se pisan.
--   - Se puede correr más de una vez. No toca ventas existentes.

insert into public.settings (key, value) values ('arca', jsonb_build_object(
  'activo', false, 'por_defecto', true, 'ambiente', 'homo', 'pto_vta', null,
  'razon_social', 'Isaias Martin Garcia', 'cuit', '20392887076', 'condicion', 'Responsable Monotributo',
  'domicilio', '', 'inicio_actividades', '', 'iibb', ''
)) on conflict (key) do nothing;

-- ---------- datos de la factura en la comanda ----------
alter table public.comandas add column if not exists facturar boolean;          -- null = se cobró con ARCA apagado
alter table public.comandas add column if not exists factura_estado text check (factura_estado is null or factura_estado in ('no', 'pendiente', 'emitida', 'error'));
alter table public.comandas add column if not exists factura_tipo int;
alter table public.comandas add column if not exists factura_pto int;
alter table public.comandas add column if not exists factura_nro bigint;
alter table public.comandas add column if not exists factura_cae text;
alter table public.comandas add column if not exists factura_cae_vto date;
alter table public.comandas add column if not exists factura_fecha date;
alter table public.comandas add column if not exists factura_at timestamptz;
alter table public.comandas add column if not exists factura_error text;
alter table public.comandas add column if not exists factura_lock timestamptz; -- evita emitir dos veces la misma venta
alter table public.comandas add column if not exists nc_estado text check (nc_estado is null or nc_estado in ('pendiente', 'emitida', 'error'));
alter table public.comandas add column if not exists nc_nro bigint;
alter table public.comandas add column if not exists nc_cae text;
alter table public.comandas add column if not exists nc_cae_vto date;
alter table public.comandas add column if not exists nc_fecha date;
alter table public.comandas add column if not exists nc_error text;
create index if not exists comandas_factura_pend_idx on public.comandas (cobrada_at)
  where factura_estado in ('pendiente', 'error') or nc_estado in ('pendiente', 'error');

-- ---------- al cobrar / anular: factura sí o no, y nota de crédito si ya estaba facturada ----------
create or replace function public.comandas_factura() returns trigger
language plpgsql security definer set search_path = public as $$
declare a jsonb := (select value from settings where key = 'arca');
begin
  if new.pagado and not old.pagado and new.facturar is null and coalesce((a->>'activo')::boolean, false) then
    new.facturar := coalesce((a->>'por_defecto')::boolean, true);
  end if;
  if new.factura_estado is distinct from 'emitida' then
    new.factura_estado := case when not new.pagado or new.estado = 'anulada' or new.facturar is null then null
                               when new.facturar then 'pendiente' else 'no' end;
  elsif old.factura_estado = 'emitida' and new.nc_estado is null
        and (new.estado = 'anulada' or not new.pagado) and old.estado <> 'anulada' and old.pagado then
    new.nc_estado := 'pendiente'; -- ARCA no deja "borrar" una factura: se anula con nota de crédito
  end if;
  return new;
end $$;
revoke all on function public.comandas_factura() from public, anon, authenticated;
drop trigger if exists comandas_factura on public.comandas;
create trigger comandas_factura before update of pagado, estado, facturar on public.comandas
  for each row execute function public.comandas_factura();

-- ---------- elegir si una venta se factura (desde el cobro o la comanda) ----------
create or replace function public.local_facturar(p_id uuid, p_facturar boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c comandas%rowtype; r jsonb;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  select * into c from comandas where id = p_id for update;
  if not found then raise exception 'No encontré esa comanda'; end if;
  if c.factura_estado = 'emitida' then raise exception 'La comanda #% ya tiene factura emitida', c.numero; end if;
  if c.factura_lock is not null and c.factura_lock > now() - interval '2 minutes' then raise exception 'La factura de la #% se está emitiendo', c.numero; end if;
  update comandas set facturar = p_facturar where id = p_id;
  select to_jsonb(x) into r from comandas x where id = p_id;
  return r;
end $$;
revoke all on function public.local_facturar(uuid, boolean) from public, anon;
grant execute on function public.local_facturar(uuid, boolean) to authenticated;

-- ---------- ticket de acceso de WSAA (solo service role) ----------
create table if not exists public.arca_ta (
  servicio   text not null,
  ambiente   text not null check (ambiente in ('homo', 'prod')),
  token      text not null,
  sign       text not null,
  expira     timestamptz not null,
  updated_at timestamptz not null default now(),
  primary key (servicio, ambiente)
);
alter table public.arca_ta enable row level security; -- sin policies: nadie salvo service role
revoke all on public.arca_ta from anon, authenticated;

-- ---------- registro de pedidos a ARCA ----------
create table if not exists public.arca_log (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  ambiente   text not null,
  operacion  text not null,
  comanda_id uuid references public.comandas(id) on delete set null,
  ok         boolean not null,
  detalle    jsonb
);
create index if not exists arca_log_fecha_idx on public.arca_log (created_at desc);
alter table public.arca_log enable row level security;
revoke all on public.arca_log from anon;
revoke insert, update, delete, truncate on public.arca_log from authenticated;
drop policy if exists "arca_log lee" on public.arca_log;
create policy "arca_log lee" on public.arca_log for select to authenticated using (public.is_staff());

-- ---------- tomar una venta para emitir (la usa la función; impide dos emisiones a la vez) ----------
create or replace function public.arca_tomar(p_id uuid, p_tipo text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  if p_tipo = 'factura' then
    update comandas set factura_lock = now()
     where id = p_id and factura_estado in ('pendiente', 'error') and pagado and estado <> 'anulada'
       and (factura_lock is null or factura_lock < now() - interval '2 minutes')
    returning to_jsonb(comandas.*) into r;
  else
    update comandas set factura_lock = now()
     where id = p_id and factura_estado = 'emitida' and nc_estado in ('pendiente', 'error')
       and (factura_lock is null or factura_lock < now() - interval '2 minutes')
    returning to_jsonb(comandas.*) into r;
  end if;
  return r;
end $$;
revoke all on function public.arca_tomar(uuid, text) from public, anon, authenticated;
grant execute on function public.arca_tomar(uuid, text) to service_role;
