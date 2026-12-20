// Edge Function · whatsapp-plantillas (la llama el panel con la sesión del equipo, desde Campañas)
//   { accion: "listar" }            → plantillas de la cuenta de WhatsApp con su estado (APPROVED, PENDING, REJECTED…)
//   { accion: "crear", plantilla }  → la valida y la manda a Meta para aprobar (categoría marketing, siempre con "No quiero más novedades")
//   { accion: "crear_sello" }       → crea la plantilla de UTILIDAD del sello del Local (settings.club_wa.plantilla, migración 083)
//   { accion: "gasto", atras? }     → lo que cobró Meta en el mes (0 = este, 1 = el anterior), por categoría y por día
// No edita ni borra: en Meta un nombre borrado no se puede volver a usar, así que para cambiar una se hace otra.
// Secretos: META_ACCESS_TOKEN, SITE_URL (para el botón a la web). WA_WABA_ID es opcional (por defecto la cuenta de Setto).
import { env, esEquipo, graph, json, CORS, sb } from "../_shared/supa.ts";
import { validarPlantilla, componentesPlantilla, plantillaParaPanel, rangoMes, resumenGasto, plantillaSello } from "../_shared/crm.ts";

const WABA = () => env("WA_WABA_ID").replace(/\D/g, "") || "1427186512680891";

async function listar() {
  const d = await graph(`${WABA()}/message_templates?fields=name,status,category,language,components,rejected_reason&limit=100`, "GET");
  return (d.data ?? []).map(plantillaParaPanel);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (!(await esEquipo(req))) return json({ error: "Solo el equipo puede ver y crear plantillas" }, 401);
  if (!env("META_ACCESS_TOKEN")) return json({ error: "Faltan las credenciales de WhatsApp en los secretos de Supabase" }, 400);
  const { accion, plantilla, atras } = await req.json().catch(() => ({}));
  try {
    if (accion === "listar") return json({ plantillas: await listar() });
    if (accion === "crear") {
      const errores = validarPlantilla(plantilla);
      if (plantilla?.link && !env("SITE_URL")) errores.push("Falta SITE_URL en los secretos de Supabase para el botón a la web");
      if (errores.length) return json({ error: errores.join(". ") }, 400);
      if ((await listar()).some((t: { nombre: string }) => t.nombre === plantilla.nombre)) return json({ error: "Ya hay una plantilla con ese nombre. Usá otro (por ejemplo, sumale _v2)" }, 409);
      const r = await graph(`${WABA()}/message_templates`, "POST", componentesPlantilla(plantilla, env("SITE_URL")));
      return json({ ok: true, id: r.id, estado: r.status, categoria: r.category });
    }
    if (accion === "crear_sello") {
      const { data: st } = await sb.from("settings").select("value").eq("key", "club_wa").maybeSingle();
      const nombre = String(st?.value?.plantilla || "sello_local_v1"), idioma = String(st?.value?.idioma || "es_AR");
      if ((await listar()).some((t: { nombre: string }) => t.nombre === nombre)) return json({ error: `La plantilla ${nombre} ya existe` }, 409);
      const r = await graph(`${WABA()}/message_templates`, "POST", plantillaSello(nombre, idioma));
      return json({ ok: true, id: r.id, estado: r.status, categoria: r.category });
    }
    if (accion === "gasto") {
      const { start, end } = rangoMes(new Date(), Math.max(0, Math.min(12, Number(atras) || 0)));
      const campos = `currency,pricing_analytics.start(${start}).end(${end}).granularity(DAILY).dimensions(["PRICING_CATEGORY","PRICING_TYPE"])`;
      const d = await graph(`${WABA()}?fields=${encodeURIComponent(campos)}`, "GET");
      return json({ moneda: d.currency || "USD", desde: start, hasta: end, ...resumenGasto(d.pricing_analytics) });
    }
    return json({ error: "Acción desconocida" }, 400);
  } catch (e) {
    return json({ error: `Meta respondió: ${(e as Error).message}` }, 502);
  }
});
