// Avisos del pedido por WhatsApp (texto libre, sin plantilla). Solo dentro de las 24 h desde el último mensaje del cliente:
// el cliente nos escribe al mandar el pedido desde la web, así que la ventana queda abierta mientras se prepara.
// Fuera de esa ventana WhatsApp no deja mandar texto libre: no se manda y el panel sigue mostrando el botón para hacerlo a mano.
// Lo usan whatsapp-pedido (cambios de estado desde el panel) y whatsapp-webhook (el "Recibido" al llegar el pedido).
import { env, sb, VERSION } from "./supa.ts";
import { textoAviso, textoGift, textoResenaLocal, soloDigitos } from "./crm.ts";

// qué clave de orders.avisos marca cada aviso (el panel la lee para saber si ya se avisó)
const MARCA: Record<string, string> = { recibido: "recibido", preparando: "preparando", listo: "listo", entregado: "resena", cambio: "cambio", cancelado: "cancelado" };

export async function avisarPedido(order_id: string, tipo: string) {
  if (!env("META_ACCESS_TOKEN") || !env("WA_PHONE_NUMBER_ID")) return { omitido: "faltan credenciales" };
  const { data: st } = await sb.from("settings").select("key,value").in("key", ["mensajes", "wa_avisos", "club", "transferencia"]);
  const cfg = Object.fromEntries((st ?? []).map((r: any) => [r.key, r.value]));
  if (cfg.wa_avisos?.activo === false) return { omitido: "avisos apagados" };
  const { data: o } = await sb.from("orders").select("id,code,nombre,phone,wa_phone,track,modo,sellos,cambio,avisos,primera_compra,pago,total").eq("id", order_id).maybeSingle();
  if (!o) return { omitido: "no existe" };
  const marca = MARCA[tipo];
  if (!marca) return { omitido: "sin aviso" };
  // el mismo aviso no se manda dos veces (salvo un cambio nuevo, que trae otra fecha)
  const ya = o.avisos?.[marca];
  if (ya && (tipo !== "cambio" || ya === o.cambio?.at)) return { omitido: "ya avisado" };
  const tel = o.wa_phone || o.phone; // si tipeó mal su número, el que nos escribió (lo guarda el webhook)
  const desde = new Date(Date.now() - 23.5 * 3600e3).toISOString();
  const { count } = await sb.from("message_logs").select("id", { count: "exact", head: true }).eq("phone", tel).eq("direccion", "entrante").gte("created_at", desde);
  if (!count) return { omitido: "fuera de las 24 h" };
  // primera compra sin reseña todavía → el pedido de reseña suma el aviso del sello de regalo (migración 045)
  let sello_resena = false;
  if (tipo === "entregado" && o.primera_compra && cfg.club?.activo !== false && cfg.club?.sello_resena !== false) {
    const [{ count: rv }, { count: ya }] = await Promise.all([
      sb.from("reviews").select("id", { count: "exact", head: true }).eq("order_id", o.id),
      sb.from("sellos_resena").select("phone", { count: "exact", head: true }).eq("phone", o.phone)]);
    sello_resena = !rv && !ya;
  }
  const texto = textoAviso(tipo, { ...o, sello_resena }, cfg.mensajes ?? null, env("SITE_URL"), cfg.transferencia);
  if (!texto) return { omitido: "sin texto" };
  const r = await fetch(`https://graph.facebook.com/${VERSION}/${env("WA_PHONE_NUMBER_ID")}/messages`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${env("META_ACCESS_TOKEN")}` },
    body: JSON.stringify({ messaging_product: "whatsapp", to: tel, type: "text", text: { body: texto, preview_url: false } }) });
  const d = await r.json().catch(() => ({}));
  const wamid = d.messages?.[0]?.id ?? null;
  const error = wamid ? null : `${d.error?.code ?? r.status} ${d.error?.error_data?.details || d.error?.message || ""}`.trim();
  await sb.from("message_logs").insert({ phone: tel, wamid, estado: wamid ? "enviado" : "fallo", error, texto: `[aviso ${tipo}] ${o.code}` });
  if (!wamid) return { error };
  await sb.from("orders").update({ avisos: { ...(o.avisos || {}), [marca]: tipo === "cambio" && o.cambio?.at ? o.cambio.at : new Date().toISOString() } }).eq("id", o.id);
  return { ok: true, wamid };
}

// Gift card activada (lo dispara el trigger giftcards_wa de la migración 039): le manda al comprador el link para regalarla.
// Misma regla de las 24 h: el comprador nos escribe al reservarla desde la web. Si no se puede, el panel muestra el botón manual.
export async function avisarGift(giftcard_id: string) {
  if (!env("META_ACCESS_TOKEN") || !env("WA_PHONE_NUMBER_ID")) return { omitido: "faltan credenciales" };
  const { data: st } = await sb.from("settings").select("key,value").in("key", ["mensajes", "wa_avisos", "club"]);
  const cfg = Object.fromEntries((st ?? []).map((r: any) => [r.key, r.value]));
  if (cfg.wa_avisos?.activo === false) return { omitido: "avisos apagados" };
  const { data: g } = await sb.from("giftcards").select("id,code,para,monto,token,phone,estado,link_wa_at").eq("id", giftcard_id).maybeSingle();
  if (!g) return { omitido: "no existe" };
  if (g.estado !== "activa") return { omitido: "no está activa" };
  if (g.link_wa_at) return { omitido: "ya avisado" };
  const desde = new Date(Date.now() - 23.5 * 3600e3).toISOString();
  const { count } = await sb.from("message_logs").select("id", { count: "exact", head: true }).eq("phone", g.phone).eq("direccion", "entrante").gte("created_at", desde);
  if (!count) return { omitido: "fuera de las 24 h" };
  const texto = textoGift(g, cfg.mensajes ?? null, env("SITE_URL"));
  const r = await fetch(`https://graph.facebook.com/${VERSION}/${env("WA_PHONE_NUMBER_ID")}/messages`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${env("META_ACCESS_TOKEN")}` },
    body: JSON.stringify({ messaging_product: "whatsapp", to: g.phone, type: "text", text: { body: texto, preview_url: true } }) });
  const d = await r.json().catch(() => ({}));
  const wamid = d.messages?.[0]?.id ?? null;
  const error = wamid ? null : `${d.error?.code ?? r.status} ${d.error?.error_data?.details || d.error?.message || ""}`.trim();
  await sb.from("message_logs").insert({ phone: g.phone, wamid, estado: wamid ? "enviado" : "fallo", error, texto: `[aviso gift] ${g.code}` });
  if (!wamid) return { error };
  await sb.from("giftcards").update({ link_wa_at: new Date().toISOString() }).eq("id", g.id);
  return { ok: true, wamid };
}

// Local (migración 084): la comanda sumó su sello → plantilla de utilidad "Sumamos 1 sello… Ya llevás N de M" con "Ver mi tarjeta".
// Después, si el cliente tocó el botón o nos escribió (ventana de 24 h abierta), local_resenas_tick pide la reseña: texto libre, gratis.
async function enviar(body: unknown) {
  const r = await fetch(`https://graph.facebook.com/${VERSION}/${env("WA_PHONE_NUMBER_ID")}/messages`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${env("META_ACCESS_TOKEN")}` }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  const wamid: string | null = d.messages?.[0]?.id ?? null;
  return { wamid, error: wamid ? null : `${d.error?.code ?? r.status} ${d.error?.error_data?.details || d.error?.message || ""}`.trim() };
}
export async function avisarComanda(comanda_id: string, tipo: string) {
  if (!env("META_ACCESS_TOKEN") || !env("WA_PHONE_NUMBER_ID")) return { omitido: "faltan credenciales" };
  const { data: st } = await sb.from("settings").select("key,value").in("key", ["wa_avisos", "club", "club_wa"]);
  const cfg = Object.fromEntries((st ?? []).map((r: any) => [r.key, r.value]));
  if (cfg.wa_avisos?.activo === false || cfg.club_wa?.activo !== true) return { omitido: "apagado" };
  const { data: c } = await sb.from("comandas").select("id,numero,phone,sellos,pagado,estado,items,resena_code,created_at,wa_sello_at,wa_sello_wamid,wa_resena_at").eq("id", comanda_id).maybeSingle();
  if (!c?.phone) return { omitido: "sin celular" };
  if (!c.pagado || c.estado === "anulada") return { omitido: "no cobrada" };
  const marcar = (x: Record<string, unknown>) => sb.from("comandas").update(x).eq("id", c.id);

  if (tipo === "sello") {
    if (c.wa_sello_at) return { omitido: "ya avisado" };
    if (!(c.sellos > 0)) return { omitido: "sin sello" };
    const { data: ok } = await sb.rpc("puede_contactar", { p_phone: c.phone, p_canal: "whatsapp" });
    if (!ok) { await marcar({ wa_estado: "sin permiso" }); return { omitido: "sin permiso de WhatsApp" }; }
    const { data: cu } = await sb.from("customers").select("sellos").eq("phone", c.phone).maybeSingle();
    const meta = Number(cfg.club?.meta) || 8, sellos = Math.min(meta, Number(cu?.sellos ?? c.sellos) || 0);
    const { wamid, error } = await enviar({ messaging_product: "whatsapp", to: soloDigitos(c.phone), type: "template",
      template: { name: cfg.club_wa?.plantilla || "sello_local_v1", language: { code: cfg.club_wa?.idioma || "es_AR" },
        components: [{ type: "body", parameters: [{ type: "text", text: String(sellos) }, { type: "text", text: String(meta) }] }] } });
    await sb.from("message_logs").insert({ phone: c.phone, wamid, estado: wamid ? "enviado" : "fallo", error, texto: `[local sello] #${c.numero}` });
    if (!wamid) { await marcar({ wa_estado: "fallo" }); return { error }; }
    await marcar({ wa_sello_at: new Date().toISOString(), wa_sello_wamid: wamid, wa_estado: "sello" });
    return { ok: true, wamid };
  }

  if (tipo === "resena") {
    if (!c.wa_sello_at) return { omitido: "sin aviso de sello" };
    const desde = new Date(Date.now() - 23.5 * 3600e3).toISOString();
    const { count } = await sb.from("message_logs").select("id", { count: "exact", head: true }).eq("phone", c.phone).eq("direccion", "entrante").gte("created_at", desde > c.wa_sello_at ? desde : c.wa_sello_at);
    if (!count) { await marcar({ wa_estado: "sin respuesta" }); return { omitido: "fuera de las 24 h" }; }
    const { data: ok } = await sb.rpc("puede_contactar", { p_phone: c.phone, p_canal: "whatsapp" });
    if (!ok) { await marcar({ wa_estado: "sin permiso" }); return { omitido: "sin permiso de WhatsApp" }; }
    const { count: rv } = await sb.from("reviews").select("id", { count: "exact", head: true }).eq("comanda_id", c.id);
    if (rv) return { omitido: "ya reseñó" };
    // sello de regalo por reseña: mismas reglas que dar_sello_resena_local (066), solo para avisarlo
    let regalo = false;
    if (cfg.club?.activo !== false && cfg.club?.sello_resena !== false) {
      const [{ count: ya }, { count: o }, { count: x }] = await Promise.all([
        sb.from("sellos_resena").select("phone", { count: "exact", head: true }).eq("phone", c.phone),
        sb.from("orders").select("id", { count: "exact", head: true }).eq("phone", c.phone).neq("status", "cancelado").lt("created_at", c.created_at),
        sb.from("comandas").select("id", { count: "exact", head: true }).eq("phone", c.phone).eq("pagado", true).neq("estado", "anulada").neq("id", c.id).lt("created_at", c.created_at)]);
      regalo = !ya && !o && !x;
    }
    const { wamid, error } = await enviar({ messaging_product: "whatsapp", to: soloDigitos(c.phone), type: "text",
      text: { body: textoResenaLocal(c.items || [], c.resena_code, env("SITE_URL"), regalo), preview_url: true } });
    await sb.from("message_logs").insert({ phone: c.phone, wamid, estado: wamid ? "enviado" : "fallo", error, texto: `[local reseña] #${c.numero}` });
    await marcar({ wa_estado: wamid ? "resena" : "fallo" });
    return wamid ? { ok: true, wamid } : { error };
  }
  return { omitido: "sin aviso" };
}
