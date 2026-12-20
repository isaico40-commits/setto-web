// Edge Function · arca-factura (la llama el Local con la sesión del equipo)
// Emite Factura C (monotributo, consumidor final) por WSFEv1 de ARCA para las ventas del Local marcadas "pendiente",
// y la Nota de Crédito C cuando anulan una venta ya facturada. Guarda CAE, número y vencimiento en la comanda.
// Certificado y clave: secretos ARCA_CERT / ARCA_KEY de la función o, si no están, Supabase Vault (079: arca_key,
// arca_cert_homo, arca_cert_prod). Nunca van al repo.
// Datos del emisor, punto de venta y ambiente (homo/prod): settings.arca (078).
//
// POST { accion: "estado" }              → prueba la conexión (FEDummy + login + último número)
// POST { accion: "emitir", id }          → emite la factura (o la nota de crédito) de esa comanda
// POST { accion: "pendientes" }          → emite todo lo pendiente, de a una, en orden de cobro
import forge from "npm:node-forge@1.3.1";
import { env, sb, esEquipo, json, CORS } from "../_shared/supa.ts";

const URLS = {
  homo: { wsaa: "https://wsaahomo.afip.gov.ar/ws/services/LoginCms", wsfe: "https://wswhomo.afip.gov.ar/wsfev1/service.asmx" },
  prod: { wsaa: "https://wsaa.afip.gov.ar/ws/services/LoginCms", wsfe: "https://servicios1.afip.gov.ar/wsfev1/service.asmx" },
};
const FACTURA_C = 11, NC_C = 13;
type Amb = "homo" | "prod";
type Cfg = { activo: boolean; ambiente: Amb; pto_vta: number; cuit: string; cert: string; key: string };

const xmlDes = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const tag = (xml: string, t: string) => xml.match(new RegExp(`<(?:\\w+:)?${t}>([\\s\\S]*?)</(?:\\w+:)?${t}>`))?.[1];
const tags = (xml: string, t: string) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${t}>([\\s\\S]*?)</(?:\\w+:)?${t}>`, "g"))].map((m) => m[1]);
const hoyAR = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10); // Argentina no tiene horario de verano
const fch = (iso: string) => iso.replaceAll("-", "");
const deFch = (s?: string) => (s && /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null);

async function config(): Promise<Cfg> {
  const { data } = await sb.from("settings").select("value").eq("key", "arca").maybeSingle();
  const v = data?.value ?? {};
  const ambiente: Amb = v.ambiente === "prod" ? "prod" : "homo";
  let cert = env("ARCA_CERT"), key = env("ARCA_KEY");
  if (!cert || !key) {
    const { data: cr } = await sb.rpc("arca_credenciales");
    cert = cert || cr?.[`arca_cert_${ambiente}`] || "";
    key = key || cr?.arca_key || "";
  }
  return { activo: !!v.activo, ambiente, pto_vta: Number(v.pto_vta) || 0, cuit: String(v.cuit || "").replace(/\D/g, ""), cert, key };
}

const log = (amb: Amb, operacion: string, ok: boolean, detalle: unknown, comanda_id: string | null = null) =>
  sb.from("arca_log").insert({ ambiente: amb, operacion, ok, detalle, comanda_id });

async function soap(url: string, action: string, body: string) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: action },
    body: `<?xml version="1.0" encoding="utf-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:wsaa="http://wsaa.view.sua.dvadac.desein.afip.gov" xmlns:ar="http://ar.gov.afip.dif.FEV1/"><soapenv:Header/><soapenv:Body>${body}</soapenv:Body></soapenv:Envelope>`,
  });
  const txt = await r.text();
  const falla = tag(txt, "faultstring");
  if (falla) throw new Error(`ARCA: ${xmlDes(falla).trim()}`);
  if (!r.ok) throw new Error(`ARCA respondió ${r.status}`);
  return txt;
}

// ---------- WSAA: ticket de acceso (12 h), guardado en arca_ta ----------
function firmarTRA(cfg: Cfg, servicio: string) {
  const cert = forge.pki.certificateFromPem(cfg.cert.replace(/\\n/g, "\n"));
  const key = forge.pki.privateKeyFromPem(cfg.key.replace(/\\n/g, "\n"));
  const ahora = Date.now();
  const tra = `<?xml version="1.0" encoding="UTF-8"?><loginTicketRequest version="1.0"><header>` +
    `<uniqueId>${Math.floor(ahora / 1000)}</uniqueId>` +
    `<generationTime>${new Date(ahora - 10 * 60e3).toISOString()}</generationTime>` +
    `<expirationTime>${new Date(ahora + 10 * 60e3).toISOString()}</expirationTime>` +
    `</header><service>${servicio}</service></loginTicketRequest>`;
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(tra, "utf8");
  p7.addCertificate(cert);
  p7.addSigner({
    key, certificate: cert, digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: new Date() as unknown as string },
    ],
  });
  p7.sign();
  return forge.util.encode64(forge.asn1.toDer(p7.toAsn1()).getBytes());
}

async function auth(cfg: Cfg) {
  const { data: ta } = await sb.from("arca_ta").select("token, sign, expira").eq("servicio", "wsfe").eq("ambiente", cfg.ambiente).maybeSingle();
  if (ta && new Date(ta.expira).getTime() - Date.now() > 10 * 60e3) return { Token: ta.token, Sign: ta.sign, Cuit: cfg.cuit };
  const res = await soap(URLS[cfg.ambiente].wsaa, "", `<wsaa:loginCms><wsaa:in0>${firmarTRA(cfg, "wsfe")}</wsaa:in0></wsaa:loginCms>`);
  const ticket = xmlDes(tag(res, "loginCmsReturn") || "");
  const token = tag(ticket, "token"), sign = tag(ticket, "sign"), expira = tag(ticket, "expirationTime");
  if (!token || !sign || !expira) throw new Error("ARCA no devolvió el ticket de acceso");
  await sb.from("arca_ta").upsert({ servicio: "wsfe", ambiente: cfg.ambiente, token, sign, expira, updated_at: new Date().toISOString() });
  await log(cfg.ambiente, "login", true, { expira });
  return { Token: token, Sign: sign, Cuit: cfg.cuit };
}
const authXml = (a: { Token: string; Sign: string; Cuit: string }) =>
  `<ar:Auth><ar:Token>${a.Token}</ar:Token><ar:Sign>${a.Sign}</ar:Sign><ar:Cuit>${a.Cuit}</ar:Cuit></ar:Auth>`;

// ---------- WSFEv1 ----------
function erroresFE(xml: string) {
  const errs = tag(xml, "Errors");
  if (!errs) return null;
  return tags(errs, "Err").map((e) => `${tag(e, "Code")} ${xmlDes(tag(e, "Msg") || "")}`).join(" · ");
}

async function ultimo(cfg: Cfg, a: ReturnType<typeof authXml>, tipo: number) {
  const res = await soap(URLS[cfg.ambiente].wsfe, "http://ar.gov.afip.dif.FEV1/FECompUltimoAutorizado",
    `<ar:FECompUltimoAutorizado>${a}<ar:PtoVta>${cfg.pto_vta}</ar:PtoVta><ar:CbteTipo>${tipo}</ar:CbteTipo></ar:FECompUltimoAutorizado>`);
  const e = erroresFE(res);
  if (e) throw new Error(`ARCA: ${e}`);
  return Number(tag(res, "CbteNro") || 0);
}

type Asoc = { tipo: number; pto: number; nro: number; fecha: string };
async function solicitar(cfg: Cfg, a: string, tipo: number, nro: number, fecha: string, total: number, asoc?: Asoc) {
  const imp = total.toFixed(2);
  const det =
    `<ar:Concepto>1</ar:Concepto><ar:DocTipo>99</ar:DocTipo><ar:DocNro>0</ar:DocNro>` +
    `<ar:CbteDesde>${nro}</ar:CbteDesde><ar:CbteHasta>${nro}</ar:CbteHasta><ar:CbteFch>${fch(fecha)}</ar:CbteFch>` +
    `<ar:ImpTotal>${imp}</ar:ImpTotal><ar:ImpTotConc>0</ar:ImpTotConc><ar:ImpNeto>${imp}</ar:ImpNeto>` +
    `<ar:ImpOpEx>0</ar:ImpOpEx><ar:ImpTrib>0</ar:ImpTrib><ar:ImpIVA>0</ar:ImpIVA>` +
    `<ar:MonId>PES</ar:MonId><ar:MonCotiz>1</ar:MonCotiz><ar:CondicionIVAReceptorId>5</ar:CondicionIVAReceptorId>` +
    (asoc ? `<ar:CbtesAsoc><ar:CbteAsoc><ar:Tipo>${asoc.tipo}</ar:Tipo><ar:PtoVta>${asoc.pto}</ar:PtoVta><ar:Nro>${asoc.nro}</ar:Nro>` +
      `<ar:Cuit>${cfg.cuit}</ar:Cuit><ar:CbteFch>${fch(asoc.fecha)}</ar:CbteFch></ar:CbteAsoc></ar:CbtesAsoc>` : "");
  const res = await soap(URLS[cfg.ambiente].wsfe, "http://ar.gov.afip.dif.FEV1/FECAESolicitar",
    `<ar:FECAESolicitar>${a}<ar:FeCAEReq><ar:FeCabReq><ar:CantReg>1</ar:CantReg><ar:PtoVta>${cfg.pto_vta}</ar:PtoVta>` +
    `<ar:CbteTipo>${tipo}</ar:CbteTipo></ar:FeCabReq><ar:FeDetReq><ar:FECAEDetRequest>${det}</ar:FECAEDetRequest>` +
    `</ar:FeDetReq></ar:FeCAEReq></ar:FECAESolicitar>`);
  const obs = tags(res, "Obs").map((o) => `${tag(o, "Code")} ${xmlDes(tag(o, "Msg") || "")}`).join(" · ");
  return {
    resultado: tag(res, "Resultado"), cae: tag(res, "CAE") || null, vto: deFch(tag(res, "CAEFchVto")),
    error: erroresFE(res) || obs || null, raw: res.slice(0, 4000),
  };
}

// ---------- emitir una comanda (factura o nota de crédito) ----------
async function emitir(cfg: Cfg, id: string) {
  const { data: c0 } = await sb.from("comandas").select("factura_estado, nc_estado").eq("id", id).maybeSingle();
  if (!c0) return { id, error: "No encontré esa comanda" };
  const esNC = c0.factura_estado === "emitida";
  const { data: c } = await sb.rpc("arca_tomar", { p_id: id, p_tipo: esNC ? "nc" : "factura" });
  if (!c) return { id, error: esNC ? "No hay nota de crédito pendiente" : "Esa venta no está pendiente de factura (o ya se está emitiendo)" };
  const libre = () => sb.from("comandas").update({ factura_lock: null }).eq("id", id);
  if (!(c.total > 0)) {
    await sb.from("comandas").update(esNC ? { nc_estado: "error", nc_error: "Total en $0" } : { factura_estado: "error", factura_error: "Total en $0: no se factura" }).eq("id", id);
    await libre();
    return { id, error: "Total en $0" };
  }
  const tipo = esNC ? NC_C : FACTURA_C;
  const fecha = hoyAR();
  try {
    const a = authXml(await auth(cfg));
    let nro = (await ultimo(cfg, a, tipo)) + 1;
    const asoc = esNC ? { tipo: c.factura_tipo, pto: c.factura_pto, nro: Number(c.factura_nro), fecha: c.factura_fecha } : undefined;
    let r = await solicitar(cfg, a, tipo, nro, fecha, c.total, asoc);
    if (r.resultado !== "A" && /10016/.test(r.error || "")) { // otro equipo emitió en el medio: número siguiente
      nro = (await ultimo(cfg, a, tipo)) + 1;
      r = await solicitar(cfg, a, tipo, nro, fecha, c.total, asoc);
    }
    await log(cfg.ambiente, esNC ? "nota_credito" : "factura", r.resultado === "A", { tipo, pto: cfg.pto_vta, nro, total: c.total, cae: r.cae, vto: r.vto, error: r.error, raw: r.resultado === "A" ? undefined : r.raw }, id);
    if (r.resultado === "A" && r.cae) {
      const upd = esNC
        ? { nc_estado: "emitida", nc_nro: nro, nc_cae: r.cae, nc_cae_vto: r.vto, nc_fecha: fecha, nc_error: null, factura_lock: null }
        : { factura_estado: "emitida", factura_tipo: tipo, factura_pto: cfg.pto_vta, factura_nro: nro, factura_cae: r.cae, factura_cae_vto: r.vto,
            factura_fecha: fecha, factura_at: new Date().toISOString(), factura_error: null, factura_lock: null };
      const { error } = await sb.from("comandas").update(upd).eq("id", id);
      if (error) return { id, error: `Factura ${nro} emitida (CAE ${r.cae}) pero no se pudo guardar: ${error.message}. Quedó en el registro de ARCA.` };
      return { id, ok: true, tipo, nro, cae: r.cae };
    }
    const msg = r.error || "ARCA rechazó el comprobante";
    await sb.from("comandas").update(esNC ? { nc_estado: "error", nc_error: msg, factura_lock: null } : { factura_estado: "error", factura_error: msg, factura_lock: null }).eq("id", id);
    return { id, error: msg };
  } catch (e) {
    const msg = (e as Error).message || String(e);
    await log(cfg.ambiente, esNC ? "nota_credito" : "factura", false, { error: msg }, id);
    await sb.from("comandas").update(esNC ? { nc_estado: "error", nc_error: msg, factura_lock: null } : { factura_estado: "error", factura_error: msg, factura_lock: null }).eq("id", id);
    return { id, error: msg };
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (!(await esEquipo(req))) return json({ error: "Solo el equipo puede facturar" }, 401);
  const cfg = await config();
  if (!cfg.key) return json({ error: "Falta la clave de ARCA en Supabase" }, 400);
  if (!cfg.cert) return json({ error: `Falta el certificado de ARCA para ${cfg.ambiente === "prod" ? "producción" : "prueba"}` }, 400);
  if (!cfg.cuit || !cfg.pto_vta) return json({ error: "Falta el CUIT o el punto de venta en la configuración de ARCA" }, 400);
  const { accion, id } = await req.json().catch(() => ({}));

  if (accion === "estado") {
    try {
      const dummy = await soap(URLS[cfg.ambiente].wsfe, "http://ar.gov.afip.dif.FEV1/FEDummy", "<ar:FEDummy/>");
      const a = authXml(await auth(cfg));
      return json({ ok: true, ambiente: cfg.ambiente, activo: cfg.activo, pto_vta: cfg.pto_vta,
        servidor: { app: tag(dummy, "AppServer"), db: tag(dummy, "DbServer"), auth: tag(dummy, "AuthServer") },
        ultima_factura: await ultimo(cfg, a, FACTURA_C), ultima_nc: await ultimo(cfg, a, NC_C) });
    } catch (e) {
      await log(cfg.ambiente, "estado", false, { error: (e as Error).message });
      return json({ error: (e as Error).message }, 502);
    }
  }

  if (!cfg.activo) return json({ error: "La facturación con ARCA está apagada en la configuración" }, 400);
  if (accion === "emitir" && id) {
    const r = await emitir(cfg, id);
    return r.error ? json(r, 502) : json(r);
  }
  if (accion === "pendientes") {
    const { data: ps } = await sb.from("comandas").select("id")
      .or("factura_estado.in.(pendiente,error),nc_estado.in.(pendiente,error)")
      .order("cobrada_at", { ascending: true }).limit(50);
    const res = [];
    for (const p of ps ?? []) res.push(await emitir(cfg, p.id));
    return json({ ok: true, emitidas: res.filter((r) => r.ok).length, errores: res.filter((r) => r.error), total: res.length });
  }
  return json({ error: "Acción desconocida" }, 400);
});
