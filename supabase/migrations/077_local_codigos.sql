-- 077 · Local: códigos de descuento en el mostrador.
--   - En la pestaña Local se escribe el código (el mismo de Panel → Campañas) y se descuenta en la comanda.
--     Misma cuenta que la web (create_order_v7): porcentaje con tope, monto fijo, regalo (bebida dirty o mochi más barato),
--     compra mínima, "requiere" producto, mínimo aparte del regalo y % extra. Envío gratis no aplica en el local.
--   - Vigencia, pausa, usos totales y usos por celular: los controla promo_problema (igual que en la web).
--     Un código personal pide el celular al que se mandó.
--   - El uso queda en promo_usos con comanda_id (en vez de order_id). Si se anula la comanda, el uso se devuelve solo.
--   - comandas.descuento sigue siendo el descuento TOTAL (código + descuento a mano), así la Caja y el Dashboard no cambian.
--     comandas.codigo / codigo_monto dicen cuánto fue del código.
--   - local_codigo_ver: el Local lo llama para mostrar cuánto descuenta antes de cobrar (no consume el uso).
--   - local_crear suma p_codigo y p_phone (con default, así la versión vieja del Local sigue andando).
--   Se puede correr más de una vez. Requiere la 053, 054, 058 y 062.

-- 1) promo_usos acepta comandas del local
alter table public.promo_usos alter column order_id drop not null;
alter table public.promo_usos alter column phone drop not null;
alter table public.promo_usos add column if not exists comanda_id uuid references public.comandas(id) on delete cascade;
create unique index if not exists promo_usos_comanda on public.promo_usos (comanda_id) where comanda_id is not null;
alter table public.promo_usos drop constraint if exists promo_usos_origen_chk;
alter table public.promo_usos add constraint promo_usos_origen_chk check (num_nonnulls(order_id, comanda_id) = 1);

-- 2) comandas guardan el código usado
alter table public.comandas add column if not exists codigo text;
alter table public.comandas add column if not exists codigo_monto integer not null default 0;

-- 3) cuánto descuenta un código sobre las líneas de una comanda (ya recalculadas por local_lineas). Tira excepción con el motivo.
create or replace function public.local_codigo_calc(p_code text, p_phone text, p_lines jsonb, p_lock boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  pc promo_codigos%rowtype; pp promos%rowtype;
  v_code text := upper(trim(coalesce(p_code, '')));
  v_phone text := public.norm_phone(p_phone);
  v_sub int; v_cod int := 0; v_err text;
begin
  if p_lock then select * into pc from promo_codigos where code = v_code for update;
  else select * into pc from promo_codigos where code = v_code; end if;
  v_err := public.promo_problema(v_code, v_phone);
  if v_err is not null then raise exception '%', v_err; end if;
  if pc.phone is not null and v_phone is null then raise exception 'Este código es personal: anotá el celular al que se lo mandamos'; end if;
  if p_lock then select * into pp from promos where id = pc.promo_id for update;
  else select * into pp from promos where id = pc.promo_id; end if;
  select coalesce(sum((x->>'subtotal')::int), 0) into v_sub from jsonb_array_elements(p_lines) x;

  if pp.requiere is not null and not exists (select 1 from jsonb_array_elements(p_lines) l where l->>'id' = pp.requiere) then
    raise exception 'Este código es para comandas con %', coalesce((select trim(nombre) from products where id = pp.requiere), 'un producto de la carta');
  end if;
  if v_sub < pp.minimo then raise exception 'Este código es para compras desde $%', replace(to_char(pp.minimo, 'FM999,999,999'), ',', '.'); end if;
  if pp.tipo = 'porcentaje' then
    v_cod := (round(v_sub * pp.valor / 100.0 / 10.0) * 10)::int;
    if pp.tope > 0 then v_cod := least(v_cod, pp.tope); end if;
  elsif pp.tipo = 'monto' then
    v_cod := pp.valor;
  elsif pp.tipo = 'regalo' then
    select min((l->>'precio')::int) into v_cod from jsonb_array_elements(p_lines) l join products pr2 on pr2.id = l->>'id'
     where case when pp.regalo = 'bebida' then pr2.categoria = 'dirty' or (pr2.categoria = 'especial' and pr2.formato = 'dirty')
                else pr2.categoria = 'mochi' or (pr2.categoria = 'especial' and coalesce(pr2.formato, 'mochi') = 'mochi') end
       and (pp.requiere is null or l->>'id' <> pp.requiere or (l->>'qty')::int > 1);
    if v_cod is null then raise exception 'Para usar este código sumá %', case when pp.regalo = 'bebida' then 'una bebida (dirty) a la comanda' else 'un mochi a la comanda' end; end if;
    if pp.minimo_aparte and v_sub - v_cod < pp.minimo then
      raise exception 'Para usar este código tiene que llevar $% además del regalo', replace(to_char(pp.minimo, 'FM999,999,999'), ',', '.');
    end if;
    if pp.extra_pct > 0 then v_cod := v_cod + (round((v_sub - v_cod) * pp.extra_pct / 100.0 / 10.0) * 10)::int; end if;
  else
    raise exception 'Este código es de envío gratis: solo sirve en pedidos web con envío';
  end if;
  v_cod := greatest(0, least(v_cod, v_sub));
  return jsonb_build_object('code', pc.code, 'promo_id', pp.id, 'titulo', pp.titulo, 'monto', v_cod, 'personal', pc.phone is not null, 'phone', v_phone);
end $$;
revoke all on function public.local_codigo_calc(text, text, jsonb, boolean) from public, anon, authenticated;

-- 4) vista previa para el Local: cuánto descuenta (o por qué no sirve). No consume el uso.
create or replace function public.local_codigo_ver(p_items jsonb, p_codigo text, p_phone text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; v_personal boolean;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  select phone is not null into v_personal from promo_codigos where code = upper(trim(coalesce(p_codigo, '')));
  begin
    r := public.local_codigo_calc(p_codigo, p_phone, public.local_lineas(p_items), false);
    return r - 'promo_id';
  exception when others then
    return jsonb_build_object('error', sqlerrm, 'personal', coalesce(v_personal, false));
  end;
end $$;
revoke all on function public.local_codigo_ver(jsonb, text, text) from public, anon;
grant execute on function public.local_codigo_ver(jsonb, text, text) to authenticated;

-- 5) local_crear con código (p_descuento = descuento a mano, aparte del código)
drop function if exists public.local_crear(jsonb, text, text, int, text, int, text);
create or replace function public.local_crear(p_items jsonb, p_nombre text default null, p_nota text default null, p_descuento int default 0,
  p_pago text default null, p_paga_con int default null, p_quien text default null, p_codigo text default null, p_phone text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_dia date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_lines jsonb; v_sub int; v_desc int := coalesce(p_descuento, 0); v_num int; v_id uuid; v_quien text; r jsonb;
  v_c jsonb; v_cod int := 0;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  if length(coalesce(p_nombre, '')) > 40 then raise exception 'El nombre es muy largo'; end if;
  if length(coalesce(p_nota, '')) > 200 then raise exception 'La nota es muy larga'; end if;
  v_lines := local_lineas(p_items);
  select coalesce(sum((x->>'subtotal')::int), 0) into v_sub from jsonb_array_elements(v_lines) x;
  if nullif(trim(coalesce(p_codigo, '')), '') is not null then
    v_c := local_codigo_calc(p_codigo, p_phone, v_lines, true);
    v_cod := (v_c->>'monto')::int;
  end if;
  if v_desc < 0 or v_desc > v_sub - v_cod then raise exception 'El descuento no puede superar el total'; end if;
  v_quien := local_quien(p_quien);
  perform pg_advisory_xact_lock(hashtext('comandas:' || v_dia));
  select coalesce(max(numero), 0) + 1 into v_num from comandas where dia = v_dia;
  insert into comandas (dia, numero, nombre, nota, items, subtotal, descuento, total, registro, codigo, codigo_monto)
  values (v_dia, v_num, nullif(trim(coalesce(p_nombre, '')), ''), nullif(trim(coalesce(p_nota, '')), ''), v_lines, v_sub, v_desc + v_cod, v_sub - v_desc - v_cod, v_quien,
          v_c->>'code', v_cod)
  returning id into v_id;
  if v_c is not null then
    insert into promo_usos (promo_id, code, comanda_id, phone, monto) values ((v_c->>'promo_id')::uuid, v_c->>'code', v_id, v_c->>'phone', v_cod);
    update promo_codigos set usos = usos + 1 where code = v_c->>'code';
  end if;
  if nullif(p_pago, '') is not null then perform local_cobrar_int(v_id, p_pago, p_paga_con, v_quien); end if;
  select to_jsonb(c) into r from comandas c where id = v_id;
  return r;
end $$;
revoke all on function public.local_crear(jsonb, text, text, int, text, int, text, text, text) from public, anon;
grant execute on function public.local_crear(jsonb, text, text, int, text, int, text, text, text) to authenticated;

-- 6) anular la comanda devuelve el uso del código
create or replace function public.comandas_promo() returns trigger
language plpgsql security definer set search_path = public as $$
declare u record;
begin
  begin
    if new.estado = 'anulada' and old.estado is distinct from 'anulada' then
      for u in select * from promo_usos where comanda_id = new.id and not devuelto loop
        update promo_usos set devuelto = true where id = u.id;
        update promo_codigos set usos = greatest(usos - 1, 0) where code = u.code;
      end loop;
    end if;
  exception when others then raise warning 'comandas_promo #%: %', new.numero, sqlerrm; -- nunca frena la anulación
  end;
  return null;
end $$;
drop trigger if exists comandas_promo on public.comandas;
create trigger comandas_promo after update of estado on public.comandas for each row execute function public.comandas_promo();

-- 7) resumen de promos: las comandas cobradas cuentan como entregadas/vendidas
create or replace function public.promos_resumen() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb := '{}'::jsonb; k text;
begin
  if not public.is_staff() then raise exception 'Solo el equipo puede hacer esto'; end if;
  foreach k in array array['promo','campana','automatica'] loop
    r := r || jsonb_build_object(k, coalesce((
      select jsonb_object_agg(id, jsonb_build_object('codigos', codigos, 'usados', usados, 'descontado', descontado, 'entregados', entregados, 'vendido', vendido))
      from (
        select x.id::text as id,
               (select count(*) from promo_codigos c where case k when 'promo' then c.promo_id when 'campana' then c.campaign_id else c.automation_id end = x.id) as codigos,
               count(u.id) as usados, coalesce(sum(u.monto), 0) as descontado,
               count(u.id) filter (where o.status = 'entregado' or (m.pagado and m.estado <> 'anulada')) as entregados,
               coalesce(sum(coalesce(o.total, m.total)) filter (where o.status = 'entregado' or (m.pagado and m.estado <> 'anulada')), 0) as vendido
        from (select distinct case k when 'promo' then c.promo_id when 'campana' then c.campaign_id else c.automation_id end as id from promo_codigos c) x
        left join promo_codigos c on case k when 'promo' then c.promo_id when 'campana' then c.campaign_id else c.automation_id end = x.id
        left join promo_usos u on u.code = c.code and not u.devuelto
        left join orders o on o.id = u.order_id
        left join comandas m on m.id = u.comanda_id
        where x.id is not null
        group by x.id) t), '{}'::jsonb));
  end loop;
  return r;
end $$;
