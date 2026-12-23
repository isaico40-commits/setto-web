-- 087 · Costo de los productos propios del Local (café, medialunas, tostados, licuados…)
--   - Los productos de la carta sacan su costo de las recetas (070). Los de local_productos (062) no tienen receta:
--     acá se guarda cuánto cuesta hacer o comprar UNA unidad, con fecha. Es un historial: el costo de un día usa
--     el último cargado hasta ese día, igual que costo_precios.
--   - Se carga desde Caja → Costos → Productos → "Del local". Lo usan Local → Hoy y el Dashboard de la Caja.
--   - Solo lo ve el equipo. No toca ventas, precios ni stock. Se puede correr más de una vez. Requiere la 062 y la 070.

create table if not exists public.local_costos (
  id         uuid primary key default gen_random_uuid(),
  lp_id      uuid not null references public.local_productos(id) on delete cascade,
  costo      numeric(12,2) not null check (costo >= 0 and costo <= 10000000),
  fecha      date not null default ((now() at time zone 'America/Argentina/Buenos_Aires')::date),
  registro   text not null,
  created_at timestamptz not null default now()
);
create index if not exists local_costos_lp_idx on public.local_costos (lp_id, fecha desc, created_at desc);

alter table public.local_costos enable row level security;
drop policy if exists "local_costos lee" on public.local_costos;
create policy "local_costos lee" on public.local_costos for select to authenticated using (public.is_staff());
revoke all on public.local_costos from public, anon, authenticated;
grant select on public.local_costos to authenticated;

create or replace function public.local_costo_guardar(p_lp uuid, p_costo numeric, p_fecha date, p_por text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_hoy date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  if coalesce(trim(p_por), '') = '' then raise exception 'Falta quién carga'; end if;
  if p_costo is null or p_costo < 0 or p_costo > 10000000 then raise exception 'Costo inválido'; end if;
  if p_fecha is not null and p_fecha > v_hoy then raise exception 'La fecha no puede ser futura'; end if;
  if not exists (select 1 from local_productos where id = p_lp) then raise exception 'No encontré ese producto del local'; end if;
  insert into local_costos (lp_id, costo, fecha, registro) values (p_lp, round(p_costo, 2), coalesce(p_fecha, v_hoy), trim(p_por)) returning id into v_id;
  insert into caja_log (tabla, fila_id, accion, por, despues) select 'local_costo', v_id::text, 'cargado', trim(p_por), to_jsonb(c) from local_costos c where id = v_id;
  return v_id;
end $$;
revoke all on function public.local_costo_guardar(uuid, numeric, date, text) from public, anon;
grant execute on function public.local_costo_guardar(uuid, numeric, date, text) to authenticated;
