-- 094 · Agenda del local (Local → pestaña "Agenda"): calendario con tareas fijas, tareas a mano y turnos.
--   - agenda_fijas: tareas que se repiten ciertos días de la semana (1 = lunes … 7 = domingo). Se editan desde la pestaña.
--     No se borran: se ocultan (activo = false), así los días que ya pasaron conservan lo que se hizo.
--   - agenda_hechas: una fila por tarea fija y día, con quién la hizo. Destildar borra la fila.
--   - agenda_turnos: quién va cada día (de / a, opcional) y a qué hora entró y salió (opcional).
--     No calcula porcentajes ni plata. No tiene nada que ver con la 064 (fichaje de noviembre), que no se corre.
--   - Las tareas a mano NO llevan tabla nueva: son las de Caja → Tareas (caja_tareas), que ya tenía la columna "vence".
--   - "accion" une la tarea con la pantalla donde se hace: reponer | mochis | stock | compras | comandas | membresias | caja | preps.
--   La lista de abajo es un punto de partida: si ya hay tareas cargadas, no agrega ni pisa nada.
--   Se puede correr más de una vez. No toca nada existente.

create table if not exists public.agenda_fijas (
  id         uuid primary key default gen_random_uuid(),
  titulo     text not null check (length(trim(titulo)) between 1 and 120),
  detalle    text check (length(detalle) <= 300),
  grupo      text not null default 'apertura' check (grupo in ('apertura', 'produccion', 'stock', 'cierre')),
  dias       smallint[] not null default '{1,2,3,4,5,6,7}'
             check (cardinality(dias) between 1 and 7 and dias <@ '{1,2,3,4,5,6,7}'::smallint[]),
  asignada   text not null default 'Cualquiera',
  accion     text check (accion in ('reponer', 'mochis', 'stock', 'compras', 'comandas', 'membresias', 'caja', 'preps')),
  orden      int not null default 100,
  desde      date not null default (now() at time zone 'America/Argentina/Buenos_Aires')::date,
  activo     boolean not null default true,
  creada_por text not null default 'Setto',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.agenda_hechas (
  fija_id   uuid not null references public.agenda_fijas(id),
  dia       date not null,
  hecha_por text not null,
  hecha_at  timestamptz not null default now(),
  primary key (fija_id, dia)
);
create index if not exists agenda_hechas_dia_idx on public.agenda_hechas (dia);

create table if not exists public.agenda_turnos (
  id         uuid primary key default gen_random_uuid(),
  socio_id   text not null references public.caja_socios(id),
  dia        date not null,
  de         time,
  a          time,
  entro      timestamptz,
  salio      timestamptz,
  created_at timestamptz not null default now(),
  constraint agenda_turnos_algo_chk check (de is not null or entro is not null),
  constraint agenda_turnos_plan_chk check (a is null or de is not null),
  constraint agenda_turnos_real_chk check (salio is null or (entro is not null and salio > entro and salio - entro <= interval '24 hours'))
);
create index if not exists agenda_turnos_dia_idx on public.agenda_turnos (dia);
-- nadie puede estar adentro dos veces (dos celulares tocando "Entré" a la vez)
create unique index if not exists agenda_turnos_adentro on public.agenda_turnos (socio_id) where entro is not null and salio is null;

do $$
declare t text;
begin
  foreach t in array array['agenda_fijas', 'agenda_hechas', 'agenda_turnos'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "%1$s staff" on public.%1$I', t);
    execute format('create policy "%1$s staff" on public.%1$I for all to authenticated using (public.is_staff()) with check (public.is_staff())', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update on public.%I to authenticated', t);
    begin execute format('alter publication supabase_realtime add table public.%I', t); exception when others then null; end;
  end loop;
end $$;
grant delete on public.agenda_hechas, public.agenda_turnos to authenticated;

insert into public.agenda_fijas (titulo, detalle, grupo, dias, accion, orden)
select v.titulo, v.detalle, v.grupo, v.dias::smallint[], v.accion, v.orden
  from (values
    ('Recibir y reponer facturas',             'Medialunas, rolls y monoporciones: contar lo que quedó y cargar lo que trajo el proveedor.', 'apertura', '{1,2,3,4,5,6,7}', 'reponer', 10),
    ('Preparar los foams del día',             'Cold foam, vainilla, coco y lavanda.',                                                        'apertura', '{1,2,3,4,5,6,7}', 'preps',   20),
    ('Revisar leche, hielo y fruta',           'Que alcance para el día. Lo que falte, a la lista de compras.',                               'apertura', '{1,2,3,4,5,6,7}', 'stock',   30),
    ('Mirar los envíos de membresía',          null,                                                                                          'apertura', '{1,2,3,4,5}',     'membresias', 40),
    ('Hacer rellenos de mochis',               'Crema de oreos, de matcha, relleno de chocolate y banana caramelizada para la tanda de mañana.', 'produccion', '{3,7}',      'preps',   10),
    ('Hacer mochis',                           'Mirá cuántos quedan antes de decidir la tanda. Al terminar, cargala en Stock.',              'produccion', '{1,4}',       'mochis',  20),
    ('Hacer almíbares y pulpas',               'Simple, coco, lavanda, vainilla, caramelo y pulpas de frutilla y mango. Fijarse el estado de lo que quedó.', 'produccion', '{2}', 'preps', 30),
    ('Contar materias primas',                 'Contar y corregir en Stock, así la lista de compras sale bien.',                              'stock', '{1}',   'stock',   10),
    ('Contar descartables',                    'Vasos y tapas (8, 12 y 16 oz), compoteras, potes de foam y bolsas.',                          'stock', '{3}',   'stock',   20),
    ('Hacer las compras',                      'Lo que está en la lista: insumos y descartables.',                                            'stock', '{2,5}', 'compras', 30),
    ('Dejar infusionando el cold brew',        '16 horas de heladera, si queda poco para mañana.',                                            'cierre', '{1,2,3,4,5,6,7}', 'preps',    10),
    ('Cerrar las comandas abiertas',           'Que no quede ninguna sin cobrar.',                                                            'cierre', '{1,2,3,4,5,6,7}', 'comandas', 20),
    ('Contar el efectivo',                     'Contar los billetes y anotar el conteo en la Caja.',                                          'cierre', '{1,2,3,4,5,6,7}', 'caja',     30),
    ('Limpiar máquina, licuadora y barra',     null,                                                                                          'cierre', '{1,2,3,4,5,6,7}', null,       40),
    ('Piso, baño y basura',                    null,                                                                                          'cierre', '{1,2,3,4,5,6,7}', null,       50),
    ('Limpiar a fondo heladera y freezer',     'De paso, revisar fechas y tirar lo que no va más.',                                           'cierre', '{3}',             null,       60)
  ) v(titulo, detalle, grupo, dias, accion, orden)
 where not exists (select 1 from public.agenda_fijas);
