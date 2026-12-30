-- 097 · Bebidas y sets que se venden solo en el Local.
--   products.activo sigue siendo "publicado en la web" (y lo publicado se vende también en el Local).
--   products.solo_local = se vende en el mostrador aunque no esté publicado. Se tilda en Caja → Recetas → Dónde se vende.
--   Los mochis no lo usan: ya tienen su botón del Local (migración 096).
--   Se puede correr más de una vez. No cambia ningún producto existente.
alter table public.products add column if not exists solo_local boolean not null default false;
alter table public.products drop constraint if exists products_solo_local_chk;
alter table public.products add constraint products_solo_local_chk check (not solo_local or categoria in ('dirty', 'set'));

-- Dos funciones miraban solo "activo": cobrar una comanda y la lista de bebidas para cargar merma.
-- Se cambia esa condición y nada más; si alguna ya no la tiene así, corta con un error en vez de seguir.
do $$
declare d text; f record;
begin
  for f in select * from (values
    ('public.local_lineas(jsonb)', 'from products where id = it->>''id'' and activo;', 'from products where id = it->>''id'' and (activo or solo_local);'),
    ('public.merma_catalogo()', 'where p.activo and (p.categoria = ''dirty''', 'where (p.activo or p.solo_local) and (p.categoria = ''dirty''')
  ) v(fn, antes, ahora) loop
    d := pg_get_functiondef(f.fn::regprocedure);
    continue when position(f.ahora in d) > 0;
    if position(f.antes in d) = 0 then raise exception 'No encontré la condición a cambiar en %', f.fn; end if;
    execute replace(d, f.antes, f.ahora);
  end loop;
end $$;
