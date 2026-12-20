// Edge Function · whatsapp-webhook (se publica sin verificar JWT: Meta no manda uno; se valida con la firma)
// GET: verificación del webhook en la app de Meta (hub.verify_token = WA_VERIFY_TOKEN).
// POST: mensajes entrantes y estados de los enviados. Firma X-Hub-Signature-256 con WA_APP_SECRET.
//   - Guarda respuestas y estados en message_logs. Si el chat vino de un anuncio de Meta, guarda de cuál (migración 050).
//   - Si el mensaje es un pedido de la web ("Te paso mi pedido STT-1234…"), le responde el aviso de "Recibido".
//     Lo busca por el link de seguimiento: si tipeó mal su número en la web, guarda en orders.wa_phone el número real.
//   - Botón de respuesta rápida de una campaña (ej. "Confirmo asistencia", migración 076): guarda el toque con el campaign_id
//     y, si la campaña tiene respuesta_auto, le contesta una sola vez (gratis: va dentro de las 24 h).
//   - Botón "Ver mi tarjeta" del aviso del sello del Local (migración 083): le contesta con sus sellos y el link a la tarjeta.
//     El toque (como cualquier respuesta) queda en message_logs y abre la ventana para el pedido de reseña de esa comanda.
//   - "BAJA" (o "stop", "no quiero recibir…", o los botones "No quiero más novedades" / "No quiero más avisos" de las plantillas) revoca el permiso de WhatsApp y saca de los avisos de drops; "ALTA" lo vuelve a dar. Responde confirmando.
import { env, sb, VERSION } from "../_shared/supa.ts";
import { firmaValida, leerWebhook, intencion, codigoPedido, trackPedido, textoTarjeta } from "../_shared/crm.ts";
import { avisarPedido } from "../_shared/avisos.ts";

async function responder(to: string, texto: string) { // dentro de las 24 h desde que nos escribió: texto libre, sin plantilla
  const id = env("WA_PHONE_NUMBER_ID"), token = env("META_ACCESS_TOKEN"); if (!id || !token) return;
  await fetch(`https://graph.facebook.com/${VERSION}/${id}/messages`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body: texto } }) }).catch(() => {});
}

Deno.serve(async (req) => {
  const u = new URL(req.url);
  if (req.method === "GET") {
    const ok = u.searchParams.get("hub.mode") === "subscribe" && !!env("WA_VERIFY_TOKEN") && u.searchParams.get("hub.verify_token") === env("WA_VERIFY_TOKEN");
    return ok ? new Response(u.searchParams.get("hub.challenge") ?? "") : new Response("no", { status: 403 });
  }
  if (req.method !== "POST") return new Response("no", { status: 405 });
  const crudo = await req.text();
  if (!(await firmaValida(crudo, req.headers.get("x-hub-signature-256"), env("WA_APP_SECRET")))) return new Response("firma inválida", { status: 401 });
  const { entrantes, estados } = leerWebhook(JSON.parse(crudo || "{}"));

  for (const s of estados) {
    await sb.from("message_logs").update({ estado: s.estado, error: s.error ?? null, updated_at: new Date().toISOString() }).eq("wamid", s.wamid).eq("direccion", "saliente");
  }
  for (const m of entrantes) {
    const i = intencion(m.texto);
    const { data: norm } = await sb.rpc("norm_phone", { p: m.phone }); // mismo formato que pedidos y permisos
    m.phone = norm || m.phone;
    // tocó un botón de una campaña: de cuál vino (por el mensaje al que responde) y si ya lo había tocado antes
    let camp: { id: string; respuesta_auto: string | null } | null = null, yaToco = false;
    if (m.boton && m.contexto && !i) {
      const { data: s } = await sb.from("message_logs").select("campaign_id").eq("wamid", m.contexto).eq("direccion", "saliente").not("campaign_id", "is", null).limit(1).maybeSingle();
      if (s?.campaign_id) {
        const { data: c, error: ec } = await sb.from("marketing_campaigns").select("id,respuesta_auto").eq("id", s.campaign_id).maybeSingle();
        camp = c ?? (ec ? { id: s.campaign_id, respuesta_auto: null } : null); // sin la migración 076 igual se cuenta el toque
        if (camp) yaToco = !!(await sb.from("message_logs").select("id").eq("campaign_id", camp.id).eq("direccion", "entrante").eq("phone", m.phone).eq("texto", m.texto).limit(1).maybeSingle()).data;
      }
    }
    const fila = { phone: m.phone, direccion: "entrante", wamid: m.wamid, estado: i === "baja" ? "baja" : i === "alta" ? "alta" : "recibido", texto: m.texto, ...(camp ? { campaign_id: camp.id } : {}) };
    const { error: errAd } = await sb.from("message_logs").insert(m.anuncio ? { ...fila, ...m.anuncio } : fila);
    if (errAd && m.anuncio) await sb.from("message_logs").insert(fila); // sin la migración 050 igual se guarda el mensaje
    if (camp?.respuesta_auto && !yaToco) { await responder(m.wa, camp.respuesta_auto); continue; }
    if (camp) continue; // un botón de campaña no es un pedido
    if (m.boton && m.contexto && !i) { // "Ver mi tarjeta" del aviso de sello del Local (083)
      const { data: cm } = await sb.from("comandas").select("id,phone").eq("wa_sello_wamid", m.contexto).maybeSingle();
      if (cm) {
        const [{ data: cu }, { data: cl }] = await Promise.all([
          sb.from("customers").select("sellos").eq("phone", cm.phone).maybeSingle(),
          sb.from("settings").select("value").eq("key", "club").maybeSingle()]);
        await responder(m.wa, textoTarjeta(Number(cu?.sellos) || 0, cl?.value ?? null, env("SITE_URL"), cm.phone));
        continue;
      }
    }
    const cod = !i && codigoPedido(m.texto), tr = !i && trackPedido(m.texto);
    let o: { id: string; phone: string; wa_phone: string | null } | null = null;
    if (tr) o = (await sb.from("orders").select("id,phone,wa_phone").eq("track", tr).eq("status", "pendiente").maybeSingle()).data;
    if (!o && cod) o = (await sb.from("orders").select("id,phone,wa_phone").eq("code", cod).eq("phone", m.phone).eq("status", "pendiente").maybeSingle()).data;
    if (o) {
      if (o.phone !== m.phone && o.wa_phone !== m.phone) await sb.from("orders").update({ wa_phone: m.phone }).eq("id", o.id);
      await avisarPedido(o.id, "recibido");
    }
    if (!i) continue;
    const { data: tiene } = await sb.rpc("puede_contactar", { p_phone: m.phone, p_canal: "whatsapp" });
    if (i === "baja") await sb.from("drop_wa").delete().eq("phone", m.phone); // también deja de recibir los avisos de drops
    if (i === "baja" && tiene) await sb.from("customer_consents").insert({ phone: m.phone, canal: "whatsapp", finalidad: "novedades", estado: "revocado", origen: "whatsapp" });
    if (i === "alta" && !tiene) await sb.from("customer_consents").insert({ phone: m.phone, canal: "whatsapp", finalidad: "novedades", estado: "otorgado", origen: "whatsapp", aviso_version: "whatsapp-alta" });
    await responder(m.wa, i === "baja" ? "Listo, no te vamos a mandar más novedades de Setto. Si algún día querés volver, escribí ALTA." : "¡Listo! Te vamos a avisar las novedades de Setto por acá. Para dejar de recibirlas, escribí BAJA.");
  }
  return new Response("ok");
});
