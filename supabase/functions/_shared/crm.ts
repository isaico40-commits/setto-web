// Lógica compartida del CRM (Conversions API, WhatsApp y audiencias de Meta). Sin dependencias: se prueba con Node.
// Las Edge Functions meta-capi, whatsapp-webhook, whatsapp-campana y meta-audiencias la usan.

export const GRAPH = "https://graph.facebook.com";

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
export async function sha256(s: string) { return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))); }

// celular como lo pide Meta: solo dígitos con código de país (en la base ya está así: 549223…)
export const soloDigitos = (p: string) => String(p || "").replace(/\D/g, "");
export const hashCelular = (p: string) => sha256(soloDigitos(p));

/* ---------------- Conversions API ---------------- */
export type Pedido = {
  code: string; total: number; closed_at: string | null; phone: string;
  items: { id?: string; qty?: number; precio?: number; subtotal?: number }[];
  landing_page?: string | null;
  origen?: { px?: { fbp?: string; fbc?: string; ua?: string; url?: string } } | null;
};
// px = la persona aceptó el pixel en la web (datos del navegador guardados con el pedido); ads = aceptó anuncios con su celular.
// Sin ninguno de los dos permisos no se manda nada.
export async function eventoPurchase(o: Pedido, permiso: { px: boolean; ads: boolean }, sitio: string) {
  if (!permiso.px && !permiso.ads) return null;
  const px = permiso.px ? o.origen?.px ?? {} : {};
  const user_data: Record<string, unknown> = {};
  if (px.fbp) user_data.fbp = px.fbp;
  if (px.fbc) user_data.fbc = px.fbc;
  if (px.ua) user_data.client_user_agent = px.ua;
  if (permiso.ads) { const h = await hashCelular(o.phone); user_data.ph = [h]; user_data.external_id = [h]; }
  if (!Object.keys(user_data).length) return null; // Meta exige al menos un dato para asociar la compra
  const items = (o.items || []).filter((i) => i.id && i.id !== "gift");
  const web = permiso.px && !!px.ua;
  return {
    event_name: "Purchase",
    event_time: Math.floor(new Date(o.closed_at || Date.now()).getTime() / 1000),
    event_id: "pedido-" + o.code, // el mismo que manda el pixel del navegador: Meta la cuenta una vez
    action_source: web ? "website" : "other",
    ...(web ? { event_source_url: px.url || (sitio ? sitio.replace(/\/$/, "") + (o.landing_page || "/") : undefined) } : {}),
    user_data,
    custom_data: {
      currency: "ARS", value: Number(o.total) || 0, content_type: "product",
      content_ids: [...new Set(items.map((i) => i.id))],
      contents: items.map((i) => ({ id: i.id, quantity: i.qty || 1, item_price: i.precio ?? (i.subtotal && i.qty ? i.subtotal / i.qty : undefined) })),
    },
  };
}

/* ---------------- WhatsApp ---------------- */
// firma del webhook: X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(app secret, cuerpo crudo)
export async function firmaValida(cuerpo: string, firma: string | null, appSecret: string) {
  if (!firma || !appSecret || !firma.startsWith("sha256=")) return false;
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const esperada = hex(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(cuerpo)));
  const dada = firma.slice(7).toLowerCase();
  if (dada.length !== esperada.length) return false;
  let d = 0; for (let i = 0; i < dada.length; i++) d |= dada.charCodeAt(i) ^ esperada.charCodeAt(i); // comparación en tiempo constante
  return d === 0;
}

// anuncio: si el chat empezó desde un anuncio de Meta que abre WhatsApp, de cuál vino (lo manda Meta en "referral")
export type Anuncio = { anuncio_id: string | null; anuncio_tipo: string | null; anuncio_titulo: string | null; anuncio_url: string | null; ctwa_clid: string | null };
// boton: tocó un botón de respuesta rápida de una plantilla; contexto: wamid del mensaje al que responde (para saber de qué campaña vino)
export type Entrante = { phone: string; wa: string; wamid: string; texto: string; anuncio: Anuncio | null; boton: boolean; contexto: string | null }; // wa: el ID de WhatsApp tal cual, para responder
export type Estado = { wamid: string; estado: string; error?: string };
const ESTADOS: Record<string, string> = { sent: "enviado", delivered: "entregado", read: "leido", failed: "fallo" };
export function leerWebhook(body: any) {
  const entrantes: Entrante[] = [], estados: Estado[] = [];
  for (const e of body?.entry ?? []) for (const ch of e?.changes ?? []) {
    const v = ch?.value ?? {};
    for (const m of v.messages ?? []) {
      const texto = m.text?.body ?? m.button?.text ?? m.button?.payload ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? `[${m.type}]`;
      const r = m.referral, corto = (x: unknown, n: number) => (x ? String(x).slice(0, n) : null);
      const anuncio = r ? { anuncio_id: corto(r.source_id, 40), anuncio_tipo: corto(r.source_type, 20), anuncio_titulo: corto(r.headline, 200), anuncio_url: corto(r.source_url, 300), ctwa_clid: corto(r.ctwa_clid, 300) } : null;
      entrantes.push({ phone: soloDigitos(m.from), wa: soloDigitos(m.from), wamid: m.id, texto: String(texto).slice(0, 1000), anuncio,
        boton: m.type === "button" || m.interactive?.type === "button_reply", contexto: m.context?.id ? String(m.context.id) : null });
    }
    for (const s of v.statuses ?? []) {
      estados.push({ wamid: s.id, estado: ESTADOS[s.status] ?? s.status, error: s.errors?.[0] ? `${s.errors[0].code} ${s.errors[0].title ?? s.errors[0].message ?? ""}`.trim() : undefined });
    }
  }
  return { entrantes, estados };
}
const quitarTildes = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
// "BAJA", "stop", "no quiero recibir más", el botón "No quiero más novedades" de las plantillas… / "ALTA" para volver
export function intencion(texto: string): "baja" | "alta" | null {
  const t = quitarTildes(String(texto || "")).toLowerCase().trim();
  const cola = "[\\s!.,]*(por favor|porfa|gracias)?[\\s!.]*$"; // el mensaje es solo eso, no "bajá el precio?"
  if (new RegExp("^(baja|stop|parar|unsubscribe|desuscrib\\w*|quiero darme de baja|darme de baja)" + cola).test(t) || /no (quiero|me) (recibir|manden|mandes|escriban)/.test(t) || /^no quiero (mas )?(novedades|mensajes|promos|avisos)[\s!.]*$/.test(t)) return "baja";
  if (new RegExp("^alta" + cola).test(t)) return "alta";
  return null;
}

const primerNombre = (n: string | null) => String(n || "").trim().split(/\s+/)[0] || "";
// variables de una campaña: "{nombre}" = nombre del cliente; "extra" suma otras (ej. {codigo}, {premio}, {vence} del premio de la maquinita)
export function valoresCampana(variables: string[], nombre: string | null, extra: Record<string, string> = {}) {
  return (variables || []).map((v) => String(v).replace(/\{(\w+)\}/g, (m, k) => k === "nombre" ? primerNombre(nombre) || "¡hola!" : k in extra ? extra[k] : m).slice(0, 1000));
}
// cuerpo de una plantilla aprobada: variables en orden, "{nombre}" se reemplaza por el nombre del cliente
export function mensajePlantilla(to: string, plantilla: string, idioma: string, variables: string[], nombre: string | null, extra: Record<string, string> = {}) {
  const params = valoresCampana(variables, nombre, extra).map((text) => ({ type: "text", text }));
  return {
    messaging_product: "whatsapp", to: soloDigitos(to), type: "template",
    template: { name: plantilla, language: { code: idioma || "es_AR" }, ...(params.length ? { components: [{ type: "body", parameters: params }] } : {}) },
  };
}

// nombre del drop para el WhatsApp: el que se cargó en el panel o "la edición <título>" sin signos sueltos
export function nombreDrop(E: { wa_nombre?: string; titulo?: string }) {
  const propio = String(E?.wa_nombre || "").trim();
  if (propio) return propio.slice(0, 60);
  const t = String(E?.titulo || "").replace(/[¡!]+/g, "").trim();
  if (!t) return "la edición especial";
  return (/^(la |el |los |las )/i.test(t) ? t : /^edici[oó]n /i.test(t) ? t.replace(/^edici[oó]n /i, "la edición ") : "la edición " + t).slice(0, 60);
}

/* ---------------- Premio de la maquinita por vencer ---------------- */
// "el jueves 30/10 a las 18:40" en hora de Argentina (UTC-3, sin horario de verano)
const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
export function venceTexto(iso: string) {
  const d = new Date(new Date(iso).getTime() - 3 * 3600e3), dos = (n: number) => String(n).padStart(2, "0");
  return `el ${DIAS[d.getUTCDay()]} ${d.getUTCDate()}/${d.getUTCMonth() + 1} a las ${dos(d.getUTCHours())}:${dos(d.getUTCMinutes())}`;
}
// mismo mensaje que la plantilla pero como texto libre: sale gratis si la persona nos escribió en las últimas 24 h
export function textoLibre(cuerpo: string, valores: string[]) {
  const t = String(cuerpo || "").replace(/\{\{(\d+)\}\}/g, (m, n) => valores[+n - 1] ?? m).trim();
  return t ? `${t}\n\nSi no querés más novedades, respondé BAJA.` : "";
}

/* ---------------- Avisos del pedido por WhatsApp ---------------- */
// aviso del sello de regalo por la reseña de la primera compra (lo mismo en js/mensajes.js)
export const SELLO_RESENA = "Como es tu primera compra en la web, si nos dejás tu reseña con un comentario o una foto, te regalamos 1 sello extra del Setto Club 🎁";
// Mismos textos por defecto que js/mensajes.js (se editan en Panel → Ajustes → Mensajes y llegan en settings.mensajes).
export const AVISOS: Record<string, string> = {
  aviso_recibido: "¡Hola {nombre}! Recibimos tu pedido {codigo} de Setto. Te avisamos cuando esté listo.\n\nSeguí tu pedido acá: {link}",
  aviso_preparando: "¡Hola {nombre}! Ya estamos preparando tu pedido {codigo} de Setto.\n\nSeguí tu pedido acá: {link}",
  aviso_listo: "¡Hola {nombre}! Tu pedido {codigo} de Setto está listo. Ya podés pasar a buscarlo 🙌\n\nSeguí tu pedido acá: {link}",
  aviso_camino: "¡Hola {nombre}! Tu pedido {codigo} de Setto ya salió y va en camino 🛵\n\nSeguí tu pedido acá: {link}",
  pedir_resena: "¡Gracias por tu pedido, {nombre}! 🙌 {sellos}\n\n{sello_resena}\n\nAcá ves cómo armar tu bebida, tus sellos y, si te gustó, podés dejar tu reseña (con foto si querés):\n{link}",
  pedir_resena_retiro: "¡Gracias por tu pedido, {nombre}! 🙌 {sellos}\n\n{sello_resena}\n\nAcá ves tus sellos del Setto Club, la membresía de café y, si te gustó, podés dejar tu reseña (con foto si querés):\n{link}",
  pedir_cambio: "¡Hola {nombre}! Perdón, nos quedamos sin {faltan} para tu pedido {codigo} 😕\n\nElegí acá con qué lo reemplazamos o si preferís sacarlo (el total se ajusta solo):\n{link}",
  aviso_cancelado: "Hola {nombre}, cancelamos tu pedido {codigo} de Setto. Si tenés alguna duda, respondé este mensaje.",
  // va al final del "Recibido" solo si el pedido es por transferencia y hay alias (Panel → Ajustes → Formas de pago)
  aviso_transferencia: "💸 Para pagar por transferencia:\nAlias: {alias}\nA nombre de: {titular}\nTotal: {total}\n\nCuando transfieras, mandanos el comprobante por acá.",
  gift_activa: "¡Listo! 🎁 Tu gift card de Setto para {para} ya está activa ({monto}).\n\nMandale este link para que la vea y la use:\n{link}",
};
// gift card activada → texto para el comprador con el link de regalo (mismo link que arma el panel)
export function textoGift(g: { para: string | null; monto: number; token: string }, mensajes: Record<string, string> | null, sitio: string) {
  const propio = String(mensajes?.gift_activa ?? "").trim();
  return rellenar(propio || AVISOS.gift_activa, {
    para: String(g.para || "").trim(), monto: "$" + Number(g.monto || 0).toLocaleString("es-AR"),
    link: `${String(sitio || "").replace(/\/$/, "")}/gift-cards?regalo=${g.token}`,
  });
}
// datos de transferencia: settings.transferencia; mientras no se guarden valen estos (lo mismo en js/mensajes.js)
export const TRANSF_DEF = { alias: "setto.club", titular: "Isaias Martin Garcia" };
export function transferencia(v: unknown) {
  const t = v && typeof v === "object" ? v as { alias?: string; titular?: string } : TRANSF_DEF;
  return { alias: String(t.alias || "").trim(), titular: String(t.titular || "").trim() };
}
export const esTransf = (pago: unknown) => /transfer/i.test(String(pago || ""));
export type PedidoAviso = { code: string; nombre: string | null; track: string | null; modo: string | null; pago?: string | null; total?: number | null; sellos?: number | null; sello_resena?: boolean; cambio?: { faltan?: { qty: number; nombre: string; size?: string }[] } | null };
// igual que render() de js/mensajes.js: rellena {variables}, borra líneas "Etiqueta: {var}" vacías y espacios de más
export function rellenar(t: string, vars: Record<string, unknown>) {
  t = t.split("\n").filter((ln) => { const m = ln.match(/^[^{}]*:\s*\{(\w+)\}\s*$/); return !(m && !String(vars[m[1]] ?? "").trim()); }).join("\n");
  t = t.replace(/\{(\w+)\}/g, (_, k) => (vars[k] === undefined || vars[k] === null ? "" : String(vars[k])));
  return t.replace(/[ \t]+\n/g, "\n").replace(/ {2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}
// tipo: recibido | preparando | listo | entregado | cambio | cancelado → texto listo para mandar (o null si no hay aviso)
export function textoAviso(tipo: string, o: PedidoAviso, mensajes: Record<string, string> | null, sitio: string, transf?: unknown) {
  const key = ({ recibido: "aviso_recibido", preparando: "aviso_preparando", listo: o.modo === "envio" ? "aviso_camino" : "aviso_listo",
    entregado: o.modo === "envio" ? "pedir_resena" : "pedir_resena_retiro", cambio: "pedir_cambio", cancelado: "aviso_cancelado" } as Record<string, string>)[tipo];
  if (!key) return null;
  const base = String(sitio || "").replace(/\/$/, ""), q = o.track ? `?seguir=${o.track}` : "";
  const s = Number(o.sellos) || 0;
  const faltan = (o.cambio?.faltan || []).map((f) => `${f.qty} ${String(f.nombre).replace(/^Mochi /, "mochi ")}${f.size ? ` (${f.size})` : ""}`).join(" y ");
  const propio = String(mensajes?.[key] ?? "").trim();
  const texto = rellenar(propio || AVISOS[key], {
    nombre: String(o.nombre || "").trim().split(/\s+/)[0] || "", codigo: o.code, faltan,
    // entregado: con envío va a /listo (cómo armar la bebida); retiro en el local, a /gracias (sellos, membresía y reseña, sin armado)
    link: tipo === "entregado" ? `${base}/${o.modo === "envio" ? "listo" : "gracias"}${q}` : `${base}/${q}`,
    sellos: s > 0 ? `Sumaste ${s === 1 ? "1 sello" : s + " sellos"} al Setto Club.` : "",
    sello_resena: tipo === "entregado" && o.sello_resena ? SELLO_RESENA : "",
  });
  // pedido por transferencia: el "Recibido" ya lleva el alias, así no hay que escribirle aparte
  const t = transferencia(transf);
  if (tipo !== "recibido" || !esTransf(o.pago) || !t.alias) return texto;
  const extra = rellenar(String(mensajes?.aviso_transferencia ?? "").trim() || AVISOS.aviso_transferencia,
    { alias: t.alias, titular: t.titular, total: o.total != null ? "$" + Number(o.total).toLocaleString("es-AR") : "" });
  return extra ? `${texto}\n\n${extra}` : texto;
}
// el mensaje con el pedido que manda el cliente desde la web trae el código: "Te paso mi pedido STT-1234 …"
export const codigoPedido = (texto: string) => (String(texto || "").toUpperCase().match(/\bSTT-\d{3,6}\b/) || [""])[0] || null;
// …y el link de seguimiento (?seguir=<track>): es secreto, así que encuentra el pedido aunque haya tipeado mal su número
export const trackPedido = (texto: string) => (String(texto || "").match(/[?&]seguir=([a-f0-9]{16,64})(?![a-z0-9])/i) || [])[1]?.toLowerCase() || null;

/* ---------------- Audiencias ---------------- */
export function diferencia(deseados: string[], actuales: string[]) {
  const d = new Set(deseados), a = new Set(actuales);
  return { sumar: [...d].filter((x) => !a.has(x)), sacar: [...a].filter((x) => !d.has(x)) };
}
export const tandas = <T>(l: T[], n: number) => Array.from({ length: Math.ceil(l.length / n) }, (_, i) => l.slice(i * n, i * n + n));

/* ---------------- Plantillas de WhatsApp (se arman en Panel → Campañas) ---------------- */
// Lo mismo valida js/plantillas.js en el panel, mientras se escribe. Acá es la última palabra antes de mandarla a Meta.
export const BOTON_BAJA = "No quiero más novedades"; // siempre va: el webhook lo lee como BAJA (intencion())
export type PlantillaNueva = { nombre: string; idioma?: string; encabezado?: string; cuerpo: string; ejemplos?: string[]; pie?: string; respuesta?: string; link?: { texto: string; destino: "inicio" | "especial" } | null };
export const variablesDe = (t: string) => [...String(t || "").matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]));
export function validarPlantilla(p: PlantillaNueva) {
  const e: string[] = [];
  const nombre = String(p?.nombre || ""), cuerpo = String(p?.cuerpo || "").trim(), ej = p?.ejemplos || [];
  if (!/^[a-z0-9_]{3,60}$/.test(nombre)) e.push("El nombre va en minúsculas, sin espacios ni tildes (podés usar _), de 3 a 60 letras");
  if (!cuerpo) e.push("Falta el texto del mensaje");
  if (cuerpo.length > 1024) e.push("El texto pasa los 1024 caracteres");
  const vs = variablesDe(cuerpo), unicas = [...new Set(vs)].sort((a, b) => a - b);
  if (unicas.some((n, i) => n !== i + 1)) e.push("Las variables tienen que ir en orden: {{1}}, {{2}}, {{3}}…");
  if (/^\{\{\s*\d+\s*\}\}/.test(cuerpo) || /\{\{\s*\d+\s*\}\}[\s.!?¡¿,]*$/.test(cuerpo)) e.push("Meta no deja una variable al principio ni al final del texto");
  if (/\}\}\s*\{\{/.test(cuerpo)) e.push("Dos variables pegadas: poné texto entre medio");
  if (unicas.length && cuerpo.replace(/\{\{\s*\d+\s*\}\}/g, "").split(/\s+/).filter(Boolean).length < unicas.length * 3 + 2) e.push("Hay muchas variables para lo corto del texto: Meta la rechaza. Sumá texto fijo");
  unicas.forEach((n) => { if (!String(ej[n - 1] || "").trim()) e.push(`Falta el ejemplo de {{${n}}} (Meta lo pide para revisarla)`); });
  const enc = String(p?.encabezado || "");
  if (enc.length > 60) e.push("El título pasa los 60 caracteres");
  if (/[\n*_~]|\{\{/.test(enc)) e.push("El título va en una línea, sin variables ni formato");
  const pie = String(p?.pie || "");
  if (pie.length > 60) e.push("El pie pasa los 60 caracteres");
  if (/\{\{/.test(pie)) e.push("El pie no puede tener variables");
  const r = String(p?.respuesta || "").trim();
  if (r.length > 25) e.push("El botón de respuesta pasa los 25 caracteres");
  if (r && quitarTildes(r).toLowerCase() === quitarTildes(BOTON_BAJA).toLowerCase()) e.push("Ese botón ya va siempre");
  if (p?.link) {
    if (!String(p.link.texto || "").trim() || p.link.texto.length > 25) e.push("El texto del botón a la web va de 1 a 25 caracteres");
    if (!["inicio", "especial"].includes(p.link.destino)) e.push("Elegí a qué parte de la web lleva el botón");
  }
  return e;
}
// cuerpo para POST /{waba}/message_templates. El botón de baja va primero y siempre; el link lleva UTM con el nombre de la plantilla.
export function componentesPlantilla(p: PlantillaNueva, sitio: string) {
  const cuerpo = String(p.cuerpo).trim(), n = new Set(variablesDe(cuerpo)).size;
  const comps: Record<string, unknown>[] = [];
  if (String(p.encabezado || "").trim()) comps.push({ type: "HEADER", format: "TEXT", text: p.encabezado!.trim() });
  comps.push({ type: "BODY", text: cuerpo, ...(n ? { example: { body_text: [(p.ejemplos || []).slice(0, n).map((x) => String(x).trim())] } } : {}) });
  if (String(p.pie || "").trim()) comps.push({ type: "FOOTER", text: p.pie!.trim() });
  const botones: Record<string, unknown>[] = [{ type: "QUICK_REPLY", text: BOTON_BAJA }];
  if (String(p.respuesta || "").trim()) botones.push({ type: "QUICK_REPLY", text: p.respuesta!.trim() });
  if (p.link && sitio) botones.push({ type: "URL", text: p.link.texto.trim(),
    url: `${sitio.replace(/\/$/, "")}/?utm_source=whatsapp&utm_medium=campana&utm_campaign=${p.nombre}${p.link.destino === "especial" ? "#especial" : ""}` });
  comps.push({ type: "BUTTONS", buttons: botones });
  return { name: p.nombre, language: p.idioma || "es_AR", category: "MARKETING", components: comps };
}
// plantilla como la devuelve Meta → lo que muestra el panel (vista previa + estado)
export function plantillaParaPanel(t: any) {
  const c = (k: string) => (t?.components || []).find((x: any) => x.type === k) || {};
  return {
    nombre: t?.name, idioma: t?.language, estado: t?.status, categoria: t?.category, motivo: t?.rejected_reason && t.rejected_reason !== "NONE" ? t.rejected_reason : null,
    encabezado: c("HEADER").format === "TEXT" ? c("HEADER").text || "" : "", cuerpo: c("BODY").text || "", ejemplos: c("BODY").example?.body_text?.[0] || [],
    pie: c("FOOTER").text || "", botones: (c("BUTTONS").buttons || []).map((b: any) => ({ tipo: b.type, texto: b.text, url: b.url || null })),
  };
}

/* ---------------- Gasto de WhatsApp (reporte pricing_analytics de Meta) ---------------- */
// Meta cobra por mensaje entregado según categoría: marketing siempre se paga; utilidad dentro de las 24 h y servicio son gratis.
// Rango del mes en curso (o anteriores, con atras = 1, 2…) en hora de Argentina (UTC-3), en segundos Unix.
export function rangoMes(ahora: Date, atras = 0) {
  const ar = new Date(ahora.getTime() - 3 * 3600e3);
  const ini = Date.UTC(ar.getUTCFullYear(), ar.getUTCMonth() - atras, 1) + 3 * 3600e3;
  const fin = atras ? Date.UTC(ar.getUTCFullYear(), ar.getUTCMonth() - atras + 1, 1) + 3 * 3600e3 : ahora.getTime();
  return { start: Math.floor(ini / 1000), end: Math.floor(fin / 1000) };
}
export function resumenGasto(pa: any) {
  const cats: Record<string, { volumen: number; costo: number }> = {};
  const dias: Record<string, { volumen: number; costo: number }> = {};
  let total = 0, volumen = 0, gratis = 0;
  for (const bloque of pa?.data ?? []) for (const p of bloque?.data_points ?? []) {
    const v = Number(p.volume) || 0, c = Number(p.cost) || 0, cat = String(p.pricing_category || "OTRA");
    total += c; volumen += v;
    if (String(p.pricing_type || "").startsWith("FREE")) gratis += v;
    (cats[cat] ??= { volumen: 0, costo: 0 }).volumen += v; cats[cat].costo += c;
    const dia = new Date((Number(p.start) - 3 * 3600) * 1000).toISOString().slice(0, 10); // día en hora de Argentina
    (dias[dia] ??= { volumen: 0, costo: 0 }).volumen += v; dias[dia].costo += c;
  }
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return {
    total: r2(total), volumen, gratis,
    categorias: Object.fromEntries(Object.entries(cats).map(([k, x]) => [k, { volumen: x.volumen, costo: r2(x.costo) }])),
    dias: Object.entries(dias).sort(([a], [b]) => a.localeCompare(b)).map(([fecha, x]) => ({ fecha, volumen: x.volumen, costo: r2(x.costo) })),
  };
}

/* ---------------- Local: sello sumado en el mostrador + reseña de la comanda (migración 084) ---------------- */
// Plantilla de UTILIDAD (no marketing): avisa un sello de una compra que ya pasó. Botón de respuesta rápida "Ver mi tarjeta":
// al tocarlo se abre la ventana gratis de 24 h, el webhook le contesta con la tarjeta y después sale gratis el pedido de reseña.
export const BOTON_TARJETA = "Ver mi tarjeta";
export const CUERPO_SELLO = "Sumamos 1 sello a tu tarjeta del Setto Club por tu compra en el local. Ya llevás {{1}} de {{2}} sellos.";
export function plantillaSello(nombre: string, idioma = "es_AR") {
  return { name: nombre, language: idioma, category: "UTILITY", components: [
    { type: "BODY", text: CUERPO_SELLO, example: { body_text: [["3", "8"]] } },
    { type: "FOOTER", text: "Setto · Mar del Plata" },
    { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: BOTON_TARJETA }] },
  ] };
}
type ClubCfg = { meta?: number; premio?: string; premio_set?: boolean; premio_descuento?: number } | null;
export function premioClub(c: ClubCfg) {
  const propio = String(c?.premio || "").trim(); if (propio) return propio;
  const d = c?.premio_descuento ?? 35, op: string[] = [];
  if (c?.premio_set !== false) op.push("un set de regalo");
  if (d > 0) op.push(`${d}% off en esa compra`);
  return op.join(" o ") || "tu premio";
}
// respuesta al botón "Ver mi tarjeta" (texto libre: nos acaba de escribir)
export function textoTarjeta(sellos: number, club: ClubCfg, sitio: string, phone: string) {
  const meta = Number(club?.meta) || 8, falta = Math.max(0, meta - sellos);
  const link = `${String(sitio || "").replace(/\/$/, "")}/gracias?tarjeta=${soloDigitos(phone)}#club`;
  if (falta === 0) return `¡Completaste tu tarjeta del Setto Club! 🎉 Tenés ${sellos} de ${meta} sellos.\n\nAvisanos en tu próxima compra, en el local o en la web, y te damos ${premioClub(club)}.\n\nTu tarjeta: ${link}`;
  return `Tu tarjeta del Setto Club: ${sellos} de ${meta} sellos 🤍\nTe ${falta === 1 ? "falta 1" : `faltan ${falta}`} para ${premioClub(club)}.\n\nLa podés ver cuando quieras acá: ${link}`;
}
// "tu Strawberry Matcha", "tu Strawberry Matcha y tu Mochi Frutilla" o "tu compra" si llevó más cosas
export function queCompro(items: { nombre?: string }[]) {
  const n = [...new Set((items || []).map((i) => String(i?.nombre || "").trim()).filter((x) => x && !/^(envío|envio|premio)/i.test(x)))];
  if (n.length === 1) return `tu ${n[0]}`;
  if (n.length === 2) return `tu ${n[0]} y tu ${n[1]}`;
  return "tu compra en Setto";
}
export const SELLO_RESENA_LOCAL = "Como es tu primera compra, si nos dejás tu reseña con un comentario o una foto, te regalamos 1 sello extra del Setto Club 🎁";
export function textoResenaLocal(items: { nombre?: string }[], code: string, sitio: string, regalo: boolean) {
  const link = `${String(sitio || "").replace(/\/$/, "")}/gracias?local=${encodeURIComponent(code)}`;
  const que = queCompro(items);
  return `¿Qué te ${/ y tu /.test(que) ? "parecieron" : "pareció"} ${que}? 🤍\n\nSi tenés un minuto, contanos acá (con foto si querés):\n${link}${regalo ? `\n\n${SELLO_RESENA_LOCAL}` : ""}`;
}
