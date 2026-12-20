-- 083 · Local: aviso de WhatsApp al sumar un sello en el mostrador + pedido de reseña de esa comanda.
--   1) Cuando una comanda del Local suma su sello (celular anotado a mano, cobrada; trigger comandas_club de la 065) y el
--      cliente dio permiso de WhatsApp, se le manda la plantilla de UTILIDAD settings.club_wa.plantilla (sello_local_v1):
--      "Sumamos 1 sello… Ya llevás 3 de 8 sellos." con el botón de respuesta rápida "Ver mi tarjeta".
--   2) Si toca el botón (o contesta cualquier cosa), se abre la ventana gratis de 24 h. El webhook le responde con su tarjeta.
--   3) settings.club_wa.demora_min después del sello (90 por defecto), si en ese rato nos escribió y todavía no reseñó,
--      le llega GRATIS (texto libre, dentro de las 24 h) "¿Qué te pareció…?" con el link a la reseña de ESA comanda
--      (/listo?local=<resena_code>, el mismo del QR del ticket, migración 066). Si no tocó nada, no se manda nada.
--   - Solo entre las 9 y las 22 h (Argentina): si la demora cae de noche, sale a la mañana siguiente si la ventana sigue abierta.
--   - Una reseña por celular por día aunque compre dos veces.
--   - Arranca APAGADO: se prende en Panel → Ajustes → Setto Club cuando Meta apruebe la plantilla.
--   Requiere 065 y 066. Se puede correr más de una vez. No toca comandas existentes (no les manda nada).

alter table public.comandas add column if not exists wa_sello_at timestamptz;    -- cuándo salió el aviso del sello
alter table public.comandas add column if not exists wa_sello_wamid text;        -- para reconocer el toque en "Ver mi tarjeta"
alter table public.comandas add column if not exists wa_resena_at timestamptz;   -- cuándo se le pidió la reseña
alter table public.comandas add column if not exists wa_estado text;             -- último resultado (sello, sin permiso, fallo…), lo muestra el Local
create index if not exists comandas_wa_sello_idx on public.comandas (wa_sello_at) where wa_sello_at is not null and wa_resena_at is null;
create index if not exists comandas_wa_wamid_idx on public.comandas (wa_sello_wamid) where wa_sello_wamid is not null;

insert into public.settings (key, value)
values ('club_wa', '{"activo": false, "plantilla": "sello_local_v1", "idioma": "es_AR", "demora_min": 90}'::jsonb)
on conflict (key) do nothing;

-- llamar a la Edge Function whatsapp-pedido (mismas claves de Vault que 036). Nunca frena nada.
create or replace function public.comanda_wa_hook(p_comanda uuid, p_tipo text) returns void
language plpgsql security definer set search_path = public as $$
declare v_url text; v_key text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'push_hook_url' limit 1;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'push_hook_secret' limit 1;
  if v_url is null or v_key is null then return; end if;
  perform net.http_post(url := regexp_replace(v_url, '/push-pedido$', '/whatsapp-pedido'),
    body := jsonb_build_object('comanda_id', p_comanda, 'tipo', p_tipo),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-setto-hook', v_key), timeout_milliseconds := 15000);
exception when others then return;
end $$;
revoke all on function public.comanda_wa_hook(uuid, text) from public, anon, authenticated;

-- 1) la comanda acaba de sumar su sello → aviso (la Edge Function revisa permiso, plantilla y que no se haya mandado)
create or replace function public.comandas_wa() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.sellos > 0 and coalesce(old.sellos, 0) = 0 and new.phone is not null and new.wa_sello_at is null
     and coalesce(((select value from settings where key = 'club_wa')->>'activo')::boolean, false)
     and coalesce(((select value from settings where key = 'wa_avisos')->>'activo')::boolean, true) then
    perform public.comanda_wa_hook(new.id, 'sello');
  end if;
  return null;
exception when others then return null; -- un aviso que falla nunca frena la comanda
end $$;
revoke all on function public.comandas_wa() from public, anon, authenticated;
drop trigger if exists comandas_wa on public.comandas;
-- "of phone, pagado, estado": sellos lo cambia el BEFORE de la 065, no el UPDATE, así que "of sellos" no dispararía
create trigger comandas_wa after update of phone, pagado, estado on public.comandas
  for each row when (new.sellos > 0 and old.sellos = 0) execute function public.comandas_wa();

-- local_club: el permiso de WhatsApp se anota ANTES de cargar el celular, así el aviso del sello ya lo encuentra
create or replace function public.local_club(p_id uuid, p_phone text, p_whatsapp boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_phone text := public.norm_phone(p_phone);
  c comandas%rowtype; r jsonb;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  if v_phone is null then raise exception 'Revisá el celular: no parece válido'; end if;
  select * into c from comandas where id = p_id for update;
  if not found then raise exception 'No encontré esa comanda'; end if;
  if c.estado = 'anulada' then raise exception 'La comanda #% está anulada', c.numero; end if;
  if c.phone is not null and c.phone <> v_phone and c.sellos > 0 then
    raise exception 'La comanda #% ya sumó sellos a otro celular', c.numero;
  end if;
  if p_whatsapp then perform public.consentimiento_panel(v_phone, array['whatsapp']); end if;
  update comandas set phone = v_phone where id = p_id; -- el trigger comandas_club suma si ya está cobrada (y comandas_wa avisa)
  select to_jsonb(x) into r from comandas x where id = p_id;
  return jsonb_build_object('comanda', r, 'tarjeta', public.local_club_ver(v_phone));
end $$;
revoke all on function public.local_club(uuid, text, boolean) from public, anon;
grant execute on function public.local_club(uuid, text, boolean) to authenticated;

-- 2) cada 5 minutos: a quién le toca el pedido de reseña (tocó el botón o nos escribió después del aviso del sello)
create or replace function public.local_resenas_tick() returns int
language plpgsql security definer set search_path = public as $$
declare
  v_cfg  jsonb := coalesce((select value from settings where key = 'club_wa'), '{}'::jsonb);
  v_dem  int := greatest(15, least(600, coalesce((v_cfg->>'demora_min')::int, 90)));
  v_hora int := extract(hour from now() at time zone 'America/Argentina/Buenos_Aires');
  c record; n int := 0;
begin
  if not coalesce((v_cfg->>'activo')::boolean, false) then return 0; end if;
  if v_hora < 9 or v_hora >= 22 then return 0; end if;
  for c in
    select x.id, x.phone from comandas x
     where x.wa_sello_at is not null and x.wa_resena_at is null
       and x.wa_sello_at <= now() - make_interval(mins => v_dem)
       and x.wa_sello_at > now() - interval '23 hours'
       and x.pagado and x.estado <> 'anulada'
       and not exists (select 1 from reviews r where r.comanda_id = x.id)
       and exists (select 1 from message_logs m where m.phone = x.phone and m.direccion = 'entrante'
                    and m.created_at > x.wa_sello_at and m.created_at > now() - interval '23 hours'
                    and m.estado not in ('baja'))
       and not exists (select 1 from comandas y where y.phone = x.phone and y.id <> x.id and y.wa_resena_at > now() - interval '20 hours')
     order by x.wa_sello_at
     limit 20
  loop
    -- se marca antes de llamar: si la función falla, no se reintenta (mejor uno menos que uno repetido)
    update comandas set wa_resena_at = now() where id = c.id and wa_resena_at is null;
    if found then perform public.comanda_wa_hook(c.id, 'resena'); n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke all on function public.local_resenas_tick() from public, anon, authenticated;

do $$ begin
  perform cron.unschedule('setto-local-resenas');
exception when others then null; end $$;
select cron.schedule('setto-local-resenas', '*/5 * * * *', 'select public.local_resenas_tick()');
