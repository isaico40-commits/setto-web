-- =====================================================================
-- 075 · Caja: anotar quién puso la plata en la Inversión (nombre libre)
--
-- Nueva columna caja_movimientos.persona: el nombre de alguien que NO es
-- socio (un familiar, un amigo, un conocido) y que:
--   - aportó plata a una cuenta de la caja (tipo 'aporte'),
--   - pagó de su bolsillo una compra del local (tipo 'inversion'),
--   - o recibe una devolución (tipo 'devolucion').
-- Setto le queda debiendo a esa persona lo que puso menos lo que se le devolvió.
-- Eso lo calcula la pestaña Inversión; no toca la deuda con los socios
-- (caja_deudas / caja_efectos siguen igual), ni saldos de otras cuentas.
--
-- Los aportes de siempre (con socio) siguen funcionando igual.
-- Se puede correr más de una vez sin romper nada.
-- =====================================================================

alter table public.caja_movimientos add column if not exists persona text;

alter table public.caja_movimientos drop constraint if exists caja_mov_persona;
alter table public.caja_movimientos add constraint caja_mov_persona check (
  persona is null or (
    length(trim(persona)) between 1 and 60
    and tipo in ('inversion','aporte','devolucion')
    and socio_id is null
  )
);

alter table public.caja_movimientos drop constraint if exists caja_mov_forma;
alter table public.caja_movimientos add constraint caja_mov_forma check (
  case tipo
    when 'entrada'       then cuenta_id is not null and socio_id is null and cuenta_destino_id is null
    when 'gasto'         then cuenta_destino_id is null and ((cuenta_id is not null) <> (socio_id is not null))
    -- la paga la caja, un socio de su bolsillo u otra persona: uno solo de los tres
    when 'inversion'     then cuenta_destino_id is null
                              and ((cuenta_id is not null)::int + (socio_id is not null)::int + (persona is not null)::int) = 1
    -- un socio u otra persona
    when 'aporte'        then cuenta_id is not null and cuenta_destino_id is null and ((socio_id is not null) <> (persona is not null))
    when 'devolucion'    then cuenta_id is not null and cuenta_destino_id is null and ((socio_id is not null) <> (persona is not null))
    when 'retiro'        then cuenta_id is not null and socio_id is not null and cuenta_destino_id is null
    when 'transferencia' then cuenta_id is not null and cuenta_destino_id is not null and cuenta_id <> cuenta_destino_id and socio_id is null
    when 'ajuste'        then cuenta_id is not null and socio_id is null and cuenta_destino_id is null
  end
);

create index if not exists caja_mov_persona_idx on public.caja_movimientos (lower(trim(persona))) where persona is not null;
