-- 076 · Respuesta automática al botón de una campaña de WhatsApp (ej. "Confirmo asistencia").
--   respuesta_auto: lo que le contesta el webhook a quien toca el botón de respuesta rápida de la plantilla
--   (texto libre, gratis porque va dentro de las 24 h). Vacío = no contesta nada.
--   El webhook guarda el toque en message_logs con el campaign_id de la campaña: así el panel cuenta cuántos tocaron.

alter table public.marketing_campaigns add column if not exists respuesta_auto text
  check (respuesta_auto is null or char_length(respuesta_auto) <= 1000);

-- el equipo la escribe al crear o editar el borrador (055 limita el update a borradores)
grant update (nombre, segmento, plantilla, idioma, variables, promo_id, respuesta_auto) on public.marketing_campaigns to authenticated;

-- el webhook busca la campaña por el wamid del mensaje al que responde el botón
create index if not exists message_logs_campaign_dir on public.message_logs(campaign_id, direccion) where campaign_id is not null;
