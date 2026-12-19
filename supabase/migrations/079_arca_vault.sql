-- 079 · ARCA: certificado y clave privada guardados en Supabase Vault (cifrados), como push_config (025).
--   - arca_key: clave privada RSA (PEM), generada del lado del servidor; nunca va a archivos, repo ni chat.
--   - arca_cert_homo / arca_cert_prod: certificado (.crt PEM) que devuelve ARCA para cada ambiente.
--   - Solo la lee la Edge Function arca-factura (service role). Si existen los secretos ARCA_CERT/ARCA_KEY de la función, se usan esos.
--   - Requiere 078. Se puede correr más de una vez.
create or replace function public.arca_credenciales() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(name, decrypted_secret), '{}'::jsonb) from vault.decrypted_secrets
   where name in ('arca_key', 'arca_cert_homo', 'arca_cert_prod');
$$;
revoke all on function public.arca_credenciales() from public, anon, authenticated;
grant execute on function public.arca_credenciales() to service_role;
