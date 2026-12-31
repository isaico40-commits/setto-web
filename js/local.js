/*
  Local de Setto: tickear comandas en el mostrador, cobrarlas y rechequearlas en "Pedidos".
  - Los precios que se ven acá son solo para mostrar: la base los vuelve a calcular (local_crear, migración 058).
  - Cobrar crea la entrada en la Caja (categoría "Venta en el local") y descuenta los mochis del stock.
  - Vistas: #tickear (caja del mostrador), #pedidos (comandas abiertas con detalle, total y pago, para rechequear)
    y #hoy (comandas del día). La vieja #barra abre #pedidos. #agenda (calendario, tareas y turnos) está en js/local-agenda.js.
  - Categorías del mostrador: settings.local_categorias = { cats: [{id, nombre}], asign: { "p:<id>" | "lp:<id>": cat } }.
    Sin ajuste, cada producto cae en su categoría por defecto (catDefault). Se editan con "✎ Ordenar" (sin migración).
  - Categoría "Local": productos que no están en la web (facturas, etc., tabla local_productos, migración 062).
    Al crearlos o editarlos se elige qué descuentan del stock: recetas, mochis o insumos (migración 093)
    y "Otro" para cargar uno suelto con nombre y precio a mano.
  - Setto Club en el mostrador (migración 065): celular opcional en la comanda. Al quedar cobrada suma el sello sola
    (mismas reglas que la web); si se anula, lo descuenta. El premio se canjea a mano con "Canjear" (redeem_reward).
  - Ticket del cliente con QR (migración 066): abre /gracias?local=<código> (antes /listo, sigue andando) para dejar la reseña de esa compra;
    si es la primera compra de ese celular, la base regala 1 sello (mismas reglas que la web).
  - Ganancia del día (en Hoy): bruto cobrado − mercadería y packaging (recetas y costos del local, js/costos-calc.js, con los
    precios de ese día) − comisiones de cobro = neta; menos los fijos del día (mes ÷ 30) = lo que queda. Lo que no tiene costo
    cargado se estima con el % de costo del resto y se avisa. Solo cuenta comandas cobradas del Local.
  - "Reponer": lo que trae cada día el proveedor de facturas (medialunas, rolls, monoporciones). Usa las mismas funciones que
    Caja → Cargar compra (caja_compra_cargar, migración 091): stock, gasto y precio en un solo paso. Lista en REPO_ITEMS.
    Si quedaban menos de los que figuran, se elige si se tiraron (va a la merma) o si estaba mal contado.
    Las otras dos pestañas, Mostrador (mochis a la vista y congelados) y Merma, están en js/merma.js (migración 095).
  - "Cargar" (js/local-cargar.js, migración 098) junta todo: compra de insumos, otro gasto, mochis hechos y lo de "Reponer".
*/
(function () {
  const cfg = window.SETTO_CONFIG || {};
  const $ = (s, r = document) => r.querySelector(s);
  const app = $("#app");
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const TZ = "America/Argentina/Buenos_Aires";

  if (!cfg.supabaseUrl || !window.supabase) {
    app.innerHTML = `<div class="loginwrap"><div class="loginbox"><h1 class="ph1">Local</h1><p>El local necesita la base de Supabase configurada en <b>js/config.js</b>. No funciona en modo demo.</p></div></div>`;
    return;
  }
  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { lock: window.settoCandado } });

  /* ---------- formatos ---------- */
  const money = (n) => (Number(n) < 0 ? "−$" : "$") + Math.abs(Math.round(Number(n || 0))).toLocaleString("es-AR");
  const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
  const hora = (iso) => new Date(iso).toLocaleTimeString("es-AR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
  const mins = (iso) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  const clean = (m) => String(m || "").replace(/^.*?ERROR:\s*/, "").replace(/\s*CONTEXT:.*$/s, "");
  const fail = (r) => { if (r.error) throw new Error(clean(r.error.message)); return r.data; };
  const parseMoney = (s) => { const t = String(s || "").replace(/[^\d]/g, ""); return t ? parseInt(t, 10) : NaN; };
  let toastT;
  const toast = (m, ms = 2600) => { const t = $("#toast"); t.textContent = m; t.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), ms); };
  // fotos chicas: en setto.com.ar y en los previews pasan por el optimizador de Vercel (igual que la web)
  const OPT = /(^|\.)setto\.com\.ar$|\.vercel\.app$/.test(location.hostname);
  const IMG = (u) => (OPT && /\.(webp|png|jpe?g)$/i.test(u) && (u.indexOf(cfg.supabaseUrl + "/storage/v1/object/public/") === 0 || /^\/?img\//.test(u)) ? "/_vercel/image?url=" + encodeURIComponent(/^img\//.test(u) ? "/" + u : u) + "&w=256&q=75" : u);
  const ls = { get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (_) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} } };

  /* ---------- estado ---------- */
  const PAGOS = [["efectivo", "Efectivo"], ["qr", "QR Mercado Pago"], ["transferencia", "Transferencia"], ["tarjeta", "Tarjeta"]];
  /* pago dividido (migración 092): comandas.pagos = [{medio, monto}]; sin eso, un solo método por el total */
  const partesDe = (c) => (Array.isArray(c.pagos) && c.pagos.length ? c.pagos.map((x) => ({ medio: x.medio || null, monto: Number(x.monto) || 0 })) : [{ medio: (PAGOS.find(([, l]) => l === c.pago) || [])[0] || (c.cuenta_id === "efectivo" ? "efectivo" : null), monto: Number(c.total) || 0 }]);
  const dividida = (c) => Array.isArray(c.pagos) && c.pagos.length > 1;
  const medioTxt = (k, corto) => (corto && k === "qr" ? "QR" : (PAGOS.find((x) => x[0] === k) || [])[1] || "Mercado Pago");
  const pagoTxt = (c) => (dividida(c) ? partesDe(c).map((x) => `${medioTxt(x.medio, true)} ${money(x.monto)}`).join(" + ") : c.pago || "");
  const vueltoDe = (c) => c.paga_con - (dividida(c) ? partesDe(c).filter((x) => x.medio === "efectivo").reduce((a, x) => a + x.monto, 0) : c.total);
  const CATS_BASE = [["sets", "Sets"], ["dirty", "Dirty"], ["caliente", "Cafetería caliente"], ["smoothies", "Smoothies"], ["licuados", "Licuados"], ["limonadas", "Limonadas"], ["milkshakes", "Milkshakes"], ["mochis", "Mochis"], ["promos", "Promos"], ["comida", "Para comer"], ["extras", "Extras"], ["otros", "Otros"]];
  const VISTAS = ["tickear", "pedidos", "hoy", "agenda", "membresias"];
  const vistaDe = (h) => { const v = h.split("/")[0]; return v === "barra" ? "pedidos" : VISTAS.includes(v) ? v : null; }; // "#agenda/compras" es la agenda en su lista de compras
  const S = {
    me: (() => { try { return localStorage.getItem("setto-caja-yo") || ""; } catch (_) { return ""; } })(),
    view: vistaDe(location.hash.slice(1)) || "tickear",
    socios: [], prods: [], pers: {}, comandas: [], lprods: [], falta062: false, editCats: false, lcats: null,
    cat: ls.get("setto-local-cat", "sets"),
    ticket: ls.get("setto-local-ticket", []), // borrador: sobrevive a un refresco sin querer
    nombre: "", nota: "", desc: 0, descPct: 0, descModo: "pct", verDesc: false, // descuento a mano: descModo "pct" usa descPct (%), "monto" usa desc ($)
    cod: null, // código de descuento: { code, phone, verTel, monto, titulo, error, loading, key }
    tel: "", card: null, wa: false, falta065: false, // Club: celular de la comanda que se está tickeando y su tarjeta
    sending: false, vistas: new Set(), club: {},
    arca: null, falta078: false, // factura electrónica (settings.arca, migración 078)
    ganDet: Object.assign({ todo: true, prods: false, dias: false }, ls.get("setto-local-gan", {})), // qué partes de la ganancia están abiertas
    print: Object.assign({ auto: false, cliente: false, ancho: 80 }, ls.get("setto-local-print", {})),
  };
  const guardarTicket = () => ls.set("setto-local-ticket", S.ticket);

  /* ---------- productos (mismas reglas que la web: js/site.js) ---------- */
  // Setto Weekend (settings.finde): dentro de sus fechas los sets tildados valen su precio de finde, igual que en la web y en finde_precio() de la base
  const findePrecio = (p, sz) => {
    const F = S.finde || {}; if (p.categoria !== "set" || F.visible === false || !Array.isArray(F.sets) || !F.sets.includes(p.id)) return 0;
    const now = Date.now(), ini = Date.parse(F.desde || ""), fin = Date.parse(F.hasta || ""); // misma regla que findeEstado() en js/api.js
    if ((ini && now < ini) || (fin && now >= fin)) return 0;
    const x = (F.precios || {})[p.id] || {}, v = Number(sz === "16 oz" ? x.p16 : x.p12); return v > 0 ? Math.round(v) : 0;
  };
  const on = (p) => p.activo !== false || !!p.solo_local; // publicado en la web o solo para el mostrador (migración 097)
  const find = (id) => S.prods.find((p) => p.id === id);
  const fmtP = (p) => (p.categoria === "especial" ? p.formato || "mochi" : p.categoria);
  const esBebida = (p) => ["set", "dirty"].includes(fmtP(p));
  const esPromo = (p) => p.categoria === "promo";
  const promoCant = (p) => Math.max(2, Math.min(20, Math.round(Number(p.promo_cant) || 5)));
  const leches = () => (S.pers.activo === false ? [] : S.pers.leches || []);
  const sinOpts = () => (S.pers.activo === false ? [] : S.pers.sin || []);
  const lechePrecio = (n) => { const l = leches().find((x) => x.nombre === n); return l ? Number(l.precio) || 0 : 0; };
  const bebOpts = (p) => (p.categoria === "especial" && fmtP(p) === "set" && !p.set_bebida ? S.prods.filter((x) => on(x) && !x.agotado && x.categoria === "especial" && fmtP(x) === "dirty" && Number(x.precio_12) > 0) : []);
  const mochisSabores = () => S.prods.filter((m) => on(m) && !m.agotado && m.categoria === "mochi" && Number(m.precio) > 0);
  const precioBase = (p, sz) => (esBebida(p) ? findePrecio(p, sz || "12 oz") || Number(sz === "16 oz" ? p.precio_16 : p.precio_12) : Number(p.precio)) || 0;
  const nombreDe = (p) => (esBebida(p) || esPromo(p) ? p.nombre.trim() : "Mochi " + p.nombre.trim());
  const sinTxt = (x) => String(x).replace(/^\s*sin\s+/i, "");
  const vendible = (p) => on(p) && !p.agotado && (esBebida(p) ? Number(p.precio_12) > 0 || Number(p.precio_16) > 0 : Number(p.precio) > 0);
  /* líneas propias del local: tipo "lp" (guardado en local_productos) o "libre" (nombre y precio a mano) */
  const findLp = (id) => S.lprods.find((x) => x.id === id);
  const precioLinea = (l) => { if (l.tipo === "lp") return Number((findLp(l.lp) || l).precio) || 0; if (l.tipo === "libre") return Number(l.precio) || 0; const p = find(l.id); return p ? precioBase(p, l.size) + (esBebida(p) ? lechePrecio(l.leche) : 0) : 0; };
  const nombreLinea = (l) => (l.tipo === "lp" ? (findLp(l.lp) || l).nombre : l.tipo === "libre" ? l.nombre : nombreDe(find(l.id)));
  const detalleLinea = (l) => {
    if (l.tipo) return "";
    const p = find(l.id); if (!p) return "";
    if (esPromo(p)) { const c = new Map(); (l.mochis || []).forEach((id) => c.set(id, (c.get(id) || 0) + 1)); return [...c].map(([id, n]) => ((find(id) || {}).nombre || "Mochi").trim() + (n > 1 ? " ×" + n : "")).join(" · "); }
    const pri = (leches()[0] || {}).nombre;
    return [l.bebida && find(l.bebida) ? "Bebida: " + find(l.bebida).nombre.trim() : "", l.leche && (lechePrecio(l.leche) > 0 || l.leche !== pri) ? l.leche : "", ...(l.sin || [])].filter(Boolean).join(" · ");
  };
  const subtotal = () => S.ticket.reduce((a, l) => a + precioLinea(l) * l.qty, 0);
  const codMonto = () => (S.cod && !S.cod.error && !S.cod.loading ? Number(S.cod.monto) || 0 : 0);
  // descuento a mano, siempre en pesos (así lo guarda la base). El % va sobre el total con el código ya restado y redondea a $10, como los códigos
  const PCTS = [5, 10, 15, 20];
  const descuento = () => {
    const base = Math.max(0, subtotal() - codMonto());
    return Math.min(base, S.descModo === "pct" ? (S.descPct >= 100 ? base : Math.round((base * S.descPct) / 1000) * 10) : S.desc);
  };
  const sinDescuento = () => { S.desc = 0; S.descPct = 0; S.descModo = "pct"; S.verDesc = false; };
  const total = () => Math.max(0, subtotal() - codMonto() - descuento());
  const unidades = () => S.ticket.reduce((a, l) => a + l.qty, 0);
  const keyDe = (l) => [l.id, l.tipo === "libre" ? l.nombre + "·" + l.precio : "", l.size || "", l.leche || "", (l.sin || []).join(","), l.bebida || "", (l.mochis || []).join(","), l.nota || ""].join("|");

  /* ---------- categorías del mostrador ---------- */
  // un producto del Especial que es la promo de uno de la carta (oferta_de) no se muestra aparte: va el de la carta, todo junto
  const duplicado = (p) => p.categoria === "especial" && p.oferta_de && S.prods.some((x) => x.id === p.oferta_de && on(x));
  const catDefault = (it) => {
    if (it.p) { const p = it.p; if (esPromo(p)) return "promos"; return { set: "sets", dirty: "dirty", mochi: "mochis" }[fmtP(p)] || "otros"; }
    const n = String(it.x.nombre || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    if (/^\+/.test(n)) return "extras";
    if (/^mochis? /.test(n)) return "mochis";
    if (/^licuado/.test(n)) return "licuados";
    if (/^smoothie/.test(n)) return "smoothies";
    if (/^limonada/.test(n)) return "limonadas";
    if (/^milk ?shake/.test(n)) return "milkshakes";
    if (/espresso|americano|cortado|latte|lagrima|capuch|cappucc|flat white|mocaccino|\bcafe\b|cafe con leche|te |^te$|chocolatada|submarino/.test(n)) return "caliente";
    if (/medialuna|tostado|factura|alfajor|budin|cookie|galleta|torta|sandwich|tostada|scon/.test(n)) return "comida";
    return "otros";
  };
  const catsCfg = () => { const c = S.lcats || {}; return { cats: Array.isArray(c.cats) && c.cats.length ? c.cats : CATS_BASE.map(([id, nombre]) => ({ id, nombre })), asign: c.asign && typeof c.asign === "object" ? c.asign : {} }; };
  const itemsCatalogo = () => [
    ...S.prods.filter((p) => on(p) && !duplicado(p)).map((p) => ({ k: "p:" + p.id, p })),
    ...S.lprods.map((x) => ({ k: "lp:" + x.id, x })),
  ];
  const catDe = (it, cfg) => {
    const ids = cfg.cats.map((c) => c.id), a = cfg.asign[it.k], d = catDefault(it);
    return ids.includes(a) ? a : ids.includes(d) ? d : ids.includes("otros") ? "otros" : ids[ids.length - 1];
  };
  async function guardarCats(cfg, ok) {
    // limpia asignaciones que ya son las de por defecto o de productos que no existen más
    const items = itemsCatalogo(), asign = {};
    Object.entries(cfg.asign).forEach(([k, v]) => { const it = items.find((i) => i.k === k); if (!it || v !== catDefault(it)) asign[k] = v; });
    const value = { cats: cfg.cats.map((c) => ({ id: c.id, nombre: String(c.nombre).trim().slice(0, 30) || "Sin nombre" })), asign };
    const r = await sb.from("settings").upsert({ key: "local_categorias", value, updated_at: new Date().toISOString() });
    if (r.error) { toast(clean(r.error.message)); return false; }
    S.lcats = value; if (ok) toast(ok); return true;
  }

  /* ---------- carga ---------- */
  async function loadBase() {
    const [prods, pers, socios, lprods, finde, club, lcats, arcaCfg] = await Promise.all([
      sb.from("products").select("*").order("orden"),
      sb.from("settings").select("value").eq("key", "personalizacion").maybeSingle(),
      sb.from("caja_socios").select("id,nombre,activo").order("orden"),
      sb.from("local_productos").select("*").eq("activo", true).order("orden"),
      sb.from("settings").select("value").eq("key", "finde").maybeSingle(),
      sb.from("settings").select("value").eq("key", "club").maybeSingle(),
      sb.from("settings").select("value").eq("key", "local_categorias").maybeSingle(),
      sb.from("settings").select("value").eq("key", "arca").maybeSingle(),
    ]);
    S.finde = ((finde && finde.data) || {}).value || {};
    S.club = (!club.error && club.data && club.data.value) || {};
    S.lcats = (!lcats.error && lcats.data && lcats.data.value) || null;
    S.arca = (!arcaCfg.error && arcaCfg.data && arcaCfg.data.value) || null; S.falta078 = !S.arca; // sin la fila: falta correr la 078
    S.falta062 = !!lprods.error; S.lprods = lprods.error ? [] : lprods.data || [];
    S.prods = (fail(prods) || []).filter(on); S.pers = (fail(pers) || {}).value || {}; S.socios = (fail(socios) || []).filter((s) => s.activo);
    // el borrador guardado se limpia si cambió la carta
    S.ticket = S.ticket.filter((l) => { if (l.qty <= 0) return false; if (l.tipo === "libre") return true; if (l.tipo === "lp") return !!findLp(l.lp); const p = find(l.id); return p && vendible(p); }); guardarTicket();
  }
  async function loadComandas() {
    const r = await sb.from("comandas").select("*").eq("dia", hoy()).order("numero", { ascending: false }).limit(400);
    if (r.error && /comandas/.test(r.error.message || "")) throw new Error("FALTA_058");
    const prev = new Set(S.comandas.map((c) => c.id)), primera = !S.comandas.length && !S.cargoUnaVez;
    S.comandas = fail(r) || []; S.cargoUnaVez = true;
    await loadArcaTot();
    const nuevas = S.comandas.filter((c) => c.estado === "barra" && !prev.has(c.id));
    if (!primera && nuevas.length && S.view === "pedidos") { ding(); nuevas.forEach((c) => S.vistas.add(c.id)); }
  }
  // Facturado en ARCA (hoy y en el mes): sale del registro de la función, así cuenta solo lo que ARCA aprobó
  // en el ambiente actual (las pruebas de homologación no se mezclan con las reales). Notas de crédito restan.
  async function loadArcaTot() {
    if (!S.arca || S.falta078) { S.arcaTot = null; return; }
    const amb = S.arca.ambiente || "homo", dia = hoy();
    const r = await sb.from("arca_log").select("operacion,created_at,detalle").eq("ambiente", amb).eq("ok", true)
      .in("operacion", ["factura", "nota_credito"]).gte("created_at", `${dia.slice(0, 8)}01T00:00:00-03:00`).limit(5000);
    if (r.error) { S.arcaTot = null; return; }
    const fdia = new Intl.DateTimeFormat("en-CA", { timeZone: TZ });
    const t = { amb, hoy: 0, mes: 0, fHoy: 0, fMes: 0, ncHoy: 0, ncMes: 0 };
    for (const x of r.data || []) {
      const m = Number((x.detalle || {}).total) || 0, nc = x.operacion === "nota_credito", esHoy = fdia.format(new Date(x.created_at)) === dia;
      t.mes += nc ? -m : m; if (nc) t.ncMes++; else t.fMes++;
      if (esHoy) { t.hoy += nc ? -m : m; if (nc) t.ncHoy++; else t.fHoy++; }
    }
    S.arcaTot = t;
  }
  function arcaTotHtml() {
    const t = S.arcaTot;
    if (!t || (!arcaOn() && !t.fMes)) return "";
    const n = (f, nc) => `${f} factura${f === 1 ? "" : "s"}${nc ? ` · ${nc} nota${nc === 1 ? "" : "s"} de crédito` : ""}`;
    const mes = new Intl.DateTimeFormat("es-AR", { timeZone: TZ, month: "long" }).format(new Date());
    return `<div class="kp arcatot"><div><span>Facturado en ARCA hoy${t.amb === "prod" ? "" : " (prueba)"}</span><b class="num">${money(t.hoy)}</b><small>${n(t.fHoy, t.ncHoy)}</small></div>
      <div><span>Facturado en ${mes}${t.amb === "prod" ? "" : " (prueba)"}</span><b class="num">${money(t.mes)}</b><small>${n(t.fMes, t.ncMes)}</small></div></div>`;
  }
  /* ---------- ganancia del día y promedio ---------- */
  const G = { ok: false, err: "", loading: null, at: 0 };
  const DIAS_PROM = 30;
  const restaDias = (k, n) => { const [y, m, d] = k.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d - n, 12)).toISOString().slice(0, 10); };
  function loadGan(force) {
    if (G.loading) return G.loading;
    if (!force && G.ok && G.dia === hoy() && Date.now() - G.at < 60000) return Promise.resolve();
    G.loading = (async () => {
      const dia = hoy(), T = (t, c) => sb.from(t).select(c);
      const r = await Promise.all([
        T("costo_insumos", "id, nombre"), T("costo_precios", "id, insumo_id, precio, paquete, fecha, created_at").order("fecha", { ascending: false }).limit(5000),
        T("costo_recetas", "*").eq("activo", true), T("costo_receta_lineas", "*").limit(5000),
        T("products", "id,categoria,nombre,formato,precio,precio_12,precio_16,set_bebida,set_mochi,oferta_de,activo"),
        T("costo_fijos", "monto").eq("activo", true), T("caja_medios", "id, comision_pct"), T("local_costos", "lp_id, costo, fecha, created_at").limit(5000), T("local_productos", "*"), T("caja_stock_items", "id, product_id"),
      ]);
      const [ins, precios, rec, lin, prods] = r.slice(0, 5).map(fail), [fj, med, lc, lp, stk] = r.slice(5).map((x) => (x.error ? [] : x.data || []));
      // comandas de los días anteriores, de a 1000 (tope de la API)
      const prev = [];
      for (let i = 0; ; i += 1000) {
        const x = fail(await T("comandas", "id, dia, items, subtotal, total, pago, pagos, cuenta_id, pagado, estado").eq("pagado", true).neq("estado", "anulada").gte("dia", restaDias(dia, DIAS_PROM)).lt("dia", dia).order("created_at").order("id").range(i, i + 999));
        prev.push(...x); if (x.length < 1000) break;
      }
      G.K = CostosCalc.crear({ ins, precios, rec, lin, prods, lcostos: lc, lprods: lp, stock: stk });
      G.fijos = fj.reduce((a, f) => a + (Number(f.monto) || 0), 0) / 30;
      G.com = Object.fromEntries(med.map((m) => [m.id, Number(m.comision_pct) || 0]));
      G.prev = prev; G.dia = dia; G.ok = true; G.err = ""; G.at = Date.now();
    })().catch((e) => { G.err = e.message; }).finally(() => { G.loading = null; if (S.view === "hoy" && $("#sheet").hidden) vHoy(); });
    return G.loading;
  }
  // cuenta de un conjunto de comandas cobradas. pctDef: % de costo para estimar si nada del día tiene costo.
  function cuenta(cs, pctDef) {
    const A = { n: 0, bruto: 0, con: 0, cost: 0, sin: 0, com: 0, prods: {}, faltan: {} };
    cs.forEach((c) => {
      if (!c.pagado || c.estado === "anulada") return;
      const total = Number(c.total) || 0, items = c.items || [], sub = items.reduce((a, i) => a + (Number(i.subtotal) || 0), 0), f = sub > 0 ? total / sub : 0; // el descuento se reparte entre los productos
      const calc = G.K.en(c.dia);
      A.n++; A.bruto += total; partesDe(c).forEach((x) => { A.com += (x.monto * (G.com[x.medio] || 0)) / 100; });
      items.forEach((i) => {
        const v = (Number(i.subtotal) || 0) * f, r = calc.item(i), nom = i.nombre + (i.size ? " " + i.size : ""), x = A.prods[nom] || (A.prods[nom] = { q: 0, v: 0, c: 0, ok: true });
        x.q += Number(i.qty) || 0; x.v += v;
        if (r.ok) { A.con += v; A.cost += r.cost; x.c += r.cost; } else { A.sin += v; x.ok = false; A.faltan[i.nombre] = (A.faltan[i.nombre] || 0) + (Number(i.qty) || 0); }
      });
    });
    A.pct = A.con > 0 ? A.cost / A.con : pctDef != null ? pctDef : null;
    A.merc = A.sin > 0 ? (A.pct == null ? null : A.cost + A.sin * A.pct) : A.cost;
    A.neta = A.merc == null ? null : A.bruto - A.merc - A.com;
    return A;
  }
  const pctT = (v, t) => (v == null || !(t > 0) ? "" : (v > 0 && v / t < 0.01 ? "&lt;1%" : Math.round((v / t) * 100) + "%").replace("-", "−"));
  function gananciaHtml() {
    if (!G.ok) return G.err ? `<p class="muted">No pude calcular la ganancia: ${esc(G.err)} <button class="linkbtn" data-ganre>Reintentar</button></p>` : `<p class="muted">Calculando la ganancia…</p>`;
    const tot = cuenta(G.prev), dias = {}; G.prev.forEach((c) => (dias[c.dia] = dias[c.dia] || []).push(c));
    const D = Object.keys(dias).sort().reverse().map((k) => ({ k, a: cuenta(dias[k], tot.pct) }));
    const A = cuenta(S.comandas, tot.pct), est = A.sin > 0, F = G.fijos, final = A.neta == null ? null : A.neta - F;
    const m = (v) => (v == null ? "—" : money(v)), menos = (v) => (v == null ? "—" : v > 0 ? "−" + money(v) : money(0));
    const fila = (cls, t, sub, v, p) => `<div class="gr ${cls}"><span>${t}${sub ? `<small>${sub}</small>` : ""}</span><b class="num">${v}</b><i class="num">${p}</i></div>`;
    const w = (v) => (A.bruto > 0 && v > 0 ? Math.min(100, (v / A.bruto) * 100) : 0).toFixed(1) + "%";
    const queda = final != null && final > 0 ? final : 0, fijBar = A.neta == null ? 0 : Math.max(0, Math.min(F, A.neta));
    const faltan = Object.entries(A.faltan).sort((a, b) => b[1] - a[1]).map(([n, q]) => `${n}${q > 1 ? " ×" + q : ""}`);
    const prods = Object.entries(A.prods).sort((a, b) => b[1].v - a[1].v);
    // promedio por día con ventas; los fijos corren también los días cerrados, así que se reparten entre los días abiertos
    let prom = "";
    if (D.length) {
      const ult = D[0].k, pri = D[D.length - 1].k, corridos = Math.max(1, Math.round((Date.parse(hoy()) - Date.parse(pri)) / 864e5)), nd = D.length;
      const conN = D.filter((x) => x.a.neta != null), pn = conN.length ? conN.reduce((a, x) => a + x.a.neta, 0) / conN.length : null, pf = pn == null ? null : pn - (F * corridos) / nd;
      const nomD = (k) => new Date(k + "T12:00:00").toLocaleDateString("es-AR", { weekday: "short", day: "numeric", month: "numeric" });
      prom = `<div class="gprom"><h3>Promedio por día <small>${nd} día${nd === 1 ? "" : "s"} con ventas, del ${nomD(pri)} al ${nomD(ult)}, sin contar hoy</small></h3>
        <div class="gp3"><div><span>Bruto</span><b class="num">${m(tot.bruto / nd)}</b></div><div><span>Ganancia neta${tot.sin > 0 ? "*" : ""}</span><b class="num">${m(pn)}</b><small>${pctT(pn, tot.bruto / nd)} de lo que entra</small></div>
          <div class="${pf != null && pf < 0 ? "rojo" : ""}"><span>Con fijos pagos${tot.sin > 0 ? "*" : ""}</span><b class="num">${m(pf)}</b><small>${pctT(pf, tot.bruto / nd)}</small></div></div>
        <details class="gdet"${S.ganDet.dias ? " open" : ""} data-gdet="dias"><summary>Ver día por día</summary><table class="gtab"><thead><tr><th>Día</th><th>Bruto</th><th>Neta</th><th></th></tr></thead><tbody>${D.map(({ k, a }) => `<tr><td>${nomD(k)}</td><td class="num">${m(a.bruto)}</td><td class="num">${m(a.neta)}${a.sin > 0 ? "*" : ""}</td><td class="num">${pctT(a.neta, a.bruto)}</td></tr>`).join("")}</tbody></table></details></div>`;
    }
    return `<details class="gan"${S.ganDet.todo ? " open" : ""} data-gdet="todo"><summary><h2>Bruto y neto del día</h2></summary>
      ${A.n ? `<div class="ganbar" aria-hidden="true"><i class="gm" style="width:${w(A.merc)}"></i><i class="gc" style="width:${w(A.com)}"></i><i class="gf" style="width:${w(fijBar)}"></i><i class="gq" style="width:${w(queda)}"></i></div>` : ""}
      ${fila("tot", "Bruto", "todo lo cobrado en el local", m(A.bruto), A.n ? "100%" : "")}
      ${fila("gm", `Mercadería y packaging${est ? "*" : ""}`, "", menos(A.merc), pctT(A.merc, A.bruto))}
      ${fila("gc", "Comisiones", "QR y tarjeta", menos(A.com), pctT(A.com, A.bruto))}
      ${fila("tot neta" + (A.neta < 0 ? " rojo" : ""), `Ganancia neta${est ? "*" : ""}`, "", m(A.neta), pctT(A.neta, A.bruto))}
      ${F > 0 ? fila("gf", "Costos fijos del día", "alquiler, luz y demás, lo del mes ÷ 30", menos(F), pctT(F, A.bruto)) + fila("tot fin" + (final < 0 ? " rojo" : ""), `${final < 0 ? "Falta para cubrir los fijos" : "Te queda"}${est ? "*" : ""}`, "", m(final), pctT(final, A.bruto)) : ""}
      ${est ? `<p class="gfalta">* Estimado. Falta el costo de: ${esc(faltan.join(", "))} (${money(A.sin)} de lo cobrado). ${A.pct == null ? "Todavía no hay costos para estimarlo." : `Mientras tanto uso el ${Math.round(A.pct * 100)}% de costo del resto.`} <a href="caja.html#costos/local">Cargar recetas ›</a></p>` : ""}
      ${prods.length ? `<details class="gdet"${S.ganDet.prods ? " open" : ""} data-gdet="prods"><summary>Ver por producto</summary><table class="gtab"><thead><tr><th>Producto</th><th>Vendido</th><th>Costo</th><th>Deja</th></tr></thead><tbody>${prods.map(([n, x]) => `<tr><td>${x.q}× ${esc(n)}</td><td class="num">${money(x.v)}</td>${x.ok ? `<td class="num">${money(x.c)}</td><td class="num">${money(x.v - x.c)}</td>` : `<td colspan="2" class="sc">sin costo</td>`}</tr>`).join("")}</tbody></table></details>` : ""}
      ${prom}
      <p class="kpinote">Solo ventas cobradas en el Local. Pedidos web, cafeterías y gastos de la Caja se ven en Caja → Dashboard. No incluye sueldos ni retiros.</p></details>`;
  }
  let reT;
  function softReload() { clearTimeout(reT); reT = setTimeout(async () => { try { await loadComandas(); render(); } catch (_) {} }, 250); }

  /* ---------- login ---------- */
  function drawLogin(msg) {
    app.innerHTML = `<div class="loginwrap"><form class="loginbox" id="login">
      <img class="l" src="img/logo.svg" alt="Setto"><h1 class="ph1">Local</h1>
      <label class="f">Email<input id="lEmail" type="email" autocomplete="username" required></label>
      <label class="f">Contraseña<input id="lPass" type="password" autocomplete="current-password" required></label>
      ${msg ? `<p class="err">${esc(msg)}</p>` : ""}
      <button class="btn solid big" type="submit">Entrar</button>
      <p class="hintp">Es el mismo usuario del panel y de la caja.</p></form></div>`;
    $("#login").addEventListener("submit", async (e) => {
      e.preventDefault();
      const r = await sb.auth.signInWithPassword({ email: $("#lEmail").value.trim(), password: $("#lPass").value });
      if (r.error) return drawLogin(r.error.message === "Invalid login credentials" ? "Email o contraseña incorrectos." : r.error.message);
      start();
    });
  }
  async function start() {
    app.innerHTML = `<div class="loading">Abriendo el local…</div>`;
    const u = (await sb.auth.getSession()).data.session;
    if (!u) return drawLogin();
    const st = await sb.from("staff").select("user_id").eq("user_id", u.user.id).maybeSingle();
    if (st.error || !st.data) { app.innerHTML = `<div class="loginwrap"><div class="loginbox"><h1 class="ph1">Usuario sin permiso</h1><p>Este usuario no está habilitado como equipo de Setto.</p></div></div>`; return; }
    try { await loadBase(); await loadComandas(); }
    catch (e) {
      app.innerHTML = `<div class="loginwrap"><div class="loginbox"><h1 class="ph1">Falta activar el local</h1><p>La base todavía no tiene las comandas. Corré <b>supabase/migrations/058_local_comandas.sql</b> en el SQL Editor de Supabase.</p><p class="err">${esc(e.message === "FALTA_058" ? "No existe la tabla comandas" : e.message)}</p></div></div>`;
      return;
    }
    // la agenda y "Cargar" son scripts que van después de este: con datos rápidos podían no estar todavía
    if (document.readyState === "loading") await new Promise((ok) => document.addEventListener("DOMContentLoaded", ok, { once: true }));
    drawShell(); render();
    if (!S.socios.some((s) => s.nombre === S.me)) whoSheet(true);
    sb.channel("local-live").on("postgres_changes", { event: "*", schema: "public", table: "comandas" }, softReload).subscribe();
    sb.channel("local-membresias").on("postgres_changes", { event: "*", schema: "public", table: "membresia_pedidos" }, envReload).subscribe();
    loadMembresias().catch(() => {});
    if (window.SettoAgenda) window.SettoAgenda.init();
    document.addEventListener("visibilitychange", () => { if (!document.hidden) softReload(); });
    setInterval(() => { if (S.view !== "tickear" && !document.hidden) softReload(); if (!document.hidden && M.cargado) envReload(); }, 20000); // respaldo si se corta el tiempo real
    setInterval(() => { if (S.view === "pedidos" && !document.hidden && $("#sheet").hidden) render(); }, 30000); // los minutos de espera
  }

  /* ---------- estructura ---------- */
  function drawShell() {
    app.innerHTML = `<header class="cbar lbar"><div class="wrap">
        <a class="logo" href="index.html" title="Ver el sitio"><img src="img/logo.svg" alt="Setto"></a>
        <nav class="appsw" aria-label="Cambiar de app"><a href="panel.html">Pedidos</a><a href="caja.html">Caja</a><a href="local.html" aria-current="page">Local</a></nav>
        <nav class="lviews" role="tablist">${[["tickear", "Tickear"], ["pedidos", "Pedidos"], ["hoy", "Hoy"], ["agenda", "Agenda"], ["membresias", "Membresías"]].map(([k, l]) => `<button role="tab" data-go="${k}">${l}<span class="n" data-n="${k}" hidden></span>${k === "membresias" ? `<span class="n ren" data-n="mren" hidden></span>` : ""}</button>`).join("")}</nav>
        <span class="sp"></span>
        <button class="btn sm repobtn" data-cargar title="Compras, otros gastos, mochis hechos, proveedor, mostrador y merma"><i class="masic">＋ </i>Cargar</button>
        <button class="btn sm clubbtn" data-clubnew title="Sumar a alguien al Setto Club"><i class="masic">＋ </i>Club</button>
        <button class="icbtn" data-cfg title="Impresión y factura" aria-label="Configurar impresión y factura">🖨</button>
        <button class="mebtn" data-who><i>${esc((S.me || "?")[0])}</i><span>${esc(S.me || "¿Quién sos?")}</span></button>
      </div></header>
      <main id="view"></main>`;
  }
  function render() {
    if (!$("#view")) return;
    document.body.dataset.view = S.view;
    document.querySelectorAll(".lviews [data-go]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.go === S.view)));
    const enBarra = S.comandas.filter((c) => c.estado === "barra" || c.estado === "lista").length, sinCobrar = S.comandas.filter((c) => c.estado !== "anulada" && !c.pagado).length;
    const nb = $('[data-n="pedidos"]'), nh = $('[data-n="hoy"]');
    if (nb) { nb.textContent = enBarra; nb.hidden = !enBarra; }
    if (nh) { nh.textContent = sinCobrar; nh.hidden = !sinCobrar; nh.title = `${sinCobrar} sin cobrar`; }
    agendaBadge();
    const mb = $("[data-who]"); if (mb) mb.innerHTML = `<i>${esc((S.me || "?")[0])}</i><span>${esc(S.me || "¿Quién sos?")}</span>`;
    ({ tickear: vTickear, pedidos: vPedidos, hoy: vHoy, agenda: vAgenda, membresias: vMembresias })[S.view]();
  }
  /* la Agenda (calendario, tareas y turnos) vive en js/local-agenda.js */
  function vAgenda() { if (window.SettoAgenda && !(document.activeElement && document.activeElement.id === "agTit")) window.SettoAgenda.view(); }
  function agendaBadge() { const n = window.SettoAgenda ? window.SettoAgenda.pendientes() : 0, el = $('[data-n="agenda"]'); if (el) { el.textContent = n; el.hidden = !n; el.title = `${n} tareas de hoy sin hacer`; } }
  function go(v) { closeMenu(); S.view = v; history.replaceState(null, "", "#" + v + (v === "agenda" && window.SettoAgenda ? window.SettoAgenda.sub() : "")); if (v === "pedidos") S.comandas.forEach((c) => S.vistas.add(c.id)); render(); window.scrollTo(0, 0); if (v !== "tickear") softReload(); if (v === "membresias" && M.cargado) loadMembresias().then(() => { if (S.view === "membresias" && $("#sheet").hidden) vMembresias(); }); }

  /* ---------- TICKEAR ---------- */
  function tileHtml(p) {
    const pr = esBebida(p) ? precioBase(p, "12 oz") || precioBase(p, "16 oz") : Number(p.precio);
    const q = S.ticket.filter((l) => l.id === p.id).reduce((a, l) => a + l.qty, 0);
    const img = IMG(p.img || "img/mochito-cup.png");
    if (S.editCats) return `<button class="tile ed" data-pedit="${esc(p.id)}"><span class="ti"><img src="${esc(img)}" alt="" loading="lazy" decoding="async"></span><span class="tn">${esc(p.nombre.trim())}</span><span class="tp">Cambiar categoría</span><span class="tq">✎</span></button>`;
    return `<button class="tile${p.agotado ? " off" : ""}" data-p="${esc(p.id)}" ${vendible(p) ? "" : "disabled"}>
      <span class="ti"><img src="${esc(img)}" alt="" loading="lazy" decoding="async"></span>
      <span class="tn">${esc(p.nombre.trim())}</span>
      <span class="tp num">${p.agotado ? "Agotado" : (esBebida(p) ? "desde " : "") + money(pr)}</span>
      ${q ? `<span class="tq num">${q}</span>` : ""}</button>`;
  }
  function vTickear() {
    const cfg = catsCfg(), items = itemsCatalogo();
    const por = new Map(cfg.cats.map((c) => [c.id, []])); items.forEach((it) => por.get(catDe(it, cfg)).push(it));
    // sin productos la categoría no se muestra (en "Ordenar" sí, para poder llenarla)
    const hay = cfg.cats.filter((c) => S.editCats || por.get(c.id).length);
    if (!hay.some((c) => c.id === S.cat) && hay.length) S.cat = hay[0].id;
    const lista = por.get(S.cat) || [];
    $("#view").innerHTML = `<div class="pos">
      <section class="pos-l">
        <div class="catsrow"><button class="icbtn cscroll" data-cscroll="-1" aria-label="Ver categorías anteriores" hidden>‹</button><div class="cats" role="tablist">${hay.map((c) => `<button role="tab" data-cat="${esc(c.id)}" aria-selected="${c.id === S.cat}">${esc(c.nombre)}${S.editCats ? ` <small class="num">${por.get(c.id).length}</small>` : ""}</button>`).join("")}</div><button class="icbtn cscroll" data-cscroll="1" aria-label="Ver más categorías" hidden>›</button>
          <button class="btn sm catsed" data-catsedit aria-pressed="${S.editCats}">${S.editCats ? "Listo" : "✎ Ordenar"}</button></div>
        ${S.editCats ? `<div class="edbar"><span>Tocá un producto para pasarlo a otra categoría${S.lprods.length ? ", cambiarle el precio o lo que descuenta" : ""}.</span><button class="btn sm" data-catsman>Categorías…</button></div>` : ""}
        ${S.falta062 && S.cat === "otros" ? `<p class="muted">Para cargar productos que no están en la web falta correr <b>supabase/migrations/062_local_productos_propios.sql</b>.</p>` : ""}
        <div class="tiles">${lista.map((it) => (it.p ? tileHtml(it.p) : lpTileHtml(it.x))).join("")}${S.falta062 ? "" : `<button class="tile lp otro" data-otro><span class="tn">＋ Otro producto</span><span class="tp">${S.editCats ? "Cargar uno nuevo en esta categoría" : "Nombre y precio a mano"}</span></button>`}</div>
      </section>
      <aside class="pos-r" id="tk">${ticketHtml()}</aside>
    </div>
    <button class="tk-mini" data-tkopen ${S.ticket.length ? "" : "hidden"}><span><b class="num">${unidades()}</b> ${unidades() === 1 ? "producto" : "productos"}</span><b class="num">${money(total())}</b><span>Ver comanda ›</span></button>`;
    catsScrollInit();
  }
  /* barra de categorías: scroll con la rueda del mouse, flechas ‹ › y la posición se mantiene al cambiar de categoría */
  function catsFlechas() {
    const el = $(".cats"); if (!el) return;
    const max = el.scrollWidth - el.clientWidth - 2;
    document.querySelectorAll("[data-cscroll]").forEach((b) => { b.hidden = max <= 0; b.disabled = +b.dataset.cscroll < 0 ? el.scrollLeft <= 2 : el.scrollLeft >= max; });
  }
  function catsScrollInit() {
    const el = $(".cats"); if (!el) return;
    // posición guardada, corrida lo justo para que se vea la categoría elegida (sin animación)
    catsFlechas(); // primero las flechas: cambian el ancho visible
    let x = S.catsScroll || 0;
    const sel = el.querySelector('[aria-selected="true"]');
    if (sel) { const c = el.getBoundingClientRect(), r = sel.getBoundingClientRect(), ini = r.left - c.left + el.scrollLeft, fin = ini + r.width;
      if (ini < x) x = ini - 24; else if (fin > x + el.clientWidth) x = fin - el.clientWidth + 24; }
    el.scrollTo({ left: Math.max(0, x), behavior: "instant" });
    el.addEventListener("scroll", () => { S.catsScroll = el.scrollLeft; catsFlechas(); }, { passive: true });
    el.addEventListener("wheel", (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && el.scrollWidth > el.clientWidth) { e.preventDefault(); el.scrollLeft += e.deltaY; } }, { passive: false });
    catsFlechas();
  }
  window.addEventListener("resize", catsFlechas);
  function lpTileHtml(x) {
    const q = S.ticket.filter((l) => l.tipo === "lp" && l.lp === x.id).reduce((a, l) => a + l.qty, 0);
    return `<button class="tile lp${S.editCats ? " ed" : ""}" data-lp="${esc(x.id)}"><span class="tn">${esc(x.nombre)}</span><span class="tp num">${money(x.precio)}${S.editCats && !lpVinc(x) ? `<small class="tnv">No baja stock</small>` : ""}</span>${S.editCats ? `<span class="tq">✎</span>` : q ? `<span class="tq num">${q}</span>` : ""}</button>`;
  }
  /* "Ordenar": a qué categoría va un producto de la carta */
  function catChips(sel, attr) { return `<div class="chips">${catsCfg().cats.map((c) => `<button data-${attr}="${esc(c.id)}" aria-pressed="${c.id === sel}">${esc(c.nombre)}</button>`).join("")}</div>`; }
  function prodCatSheet(p) {
    const it = { k: "p:" + p.id, p };
    openSheet(`<div class="sh"><h3>${esc(p.nombre.trim())}</h3><button class="x" data-close aria-label="Cerrar">✕</button></div>
      <div class="og"><span class="eyebrow">¿En qué categoría va?</span>${catChips(catDe(it, catsCfg()), "pcat")}</div>
      <p class="hintp">El precio y la foto de los productos de la web se cambian en el Panel → Carta.</p>`);
    $("#sheet").dataset.pk = it.k;
  }
  /* ---------- código de descuento (el mismo de Panel → Campañas; la base hace la cuenta con local_codigo_ver) ---------- */
  function codHtml() {
    const K = S.cod;
    if (!K) return `<button class="linkbtn" data-cod>+ Código de descuento</button>`;
    if (K.ok) return `<div class="tk-cod ok"><span><b>Código ${esc(K.code)}</b>${K.titulo ? ` · ${esc(K.titulo)}` : ""}${K.phone ? `<small>${esc(K.phone)}</small>` : ""}</span><b class="num">${K.loading ? "…" : K.error ? "" : "−" + money(K.monto)}</b><button class="linkbtn" data-nocod>Quitar</button>${K.error ? `<p class="err">${esc(K.error)}</p>` : ""}</div>`;
    return `<div class="tk-cod"><div class="tk-codin"><input class="inp" id="tkCod" placeholder="Código (ej. SETTO-K7QM)" maxlength="20" autocomplete="off" autocapitalize="characters" value="${esc(K.code || "")}">
      ${K.verTel ? `<input class="inp num" id="tkCodTel" inputmode="tel" placeholder="Celular del cliente" maxlength="20" autocomplete="off" value="${esc(K.phone || "")}">` : ""}
      <button class="btn sm solid" data-codok ${K.loading ? "disabled" : ""}>${K.loading ? "…" : "Aplicar"}</button><button class="linkbtn" data-nocod>Cancelar</button></div>
      ${K.error ? `<p class="err">${esc(K.error)}</p>` : ""}</div>`;
  }
  const codKey = () => JSON.stringify(lineasParaBase());
  async function verCodigo() {
    const K = S.cod; if (!K || !K.code) return;
    if (!S.ticket.length) { K.loading = false; K.error = "Primero cargá los productos"; return redrawTicket(); }
    const key = codKey(); K.loading = true; K.key = key; redrawTicket();
    try {
      const r = fail(await sb.rpc("local_codigo_ver", { p_items: lineasParaBase(), p_codigo: K.code, p_phone: K.phone || (telOk(S.tel) ? S.tel : null) }));
      if (S.cod !== K || K.key !== key) return; // cambió algo mientras tanto
      K.loading = false;
      if (r.error) { K.error = r.error; if (r.personal) K.verTel = true; }
      else { K.ok = true; K.error = ""; K.code = r.code; K.titulo = r.titulo; K.monto = Number(r.monto) || 0; K.phone = r.phone || K.phone || ""; }
    } catch (e) { if (S.cod !== K) return; K.loading = false; K.error = /local_codigo_ver/.test(e.message || "") ? "Falta correr la migración 077 en Supabase" : e.message; }
    redrawTicket();
  }
  async function moverA(k, cat) {
    const cfg = catsCfg(); cfg.asign = Object.assign({}, cfg.asign, { [k]: cat });
    return guardarCats(cfg);
  }
  /* administrar categorías: crear, renombrar, ordenar, borrar */
  let K = null;
  function catsSheet() {
    K = K || { cats: catsCfg().cats.map((c) => ({ ...c })) };
    const cfg = catsCfg(), items = itemsCatalogo(), cuenta = (id) => items.filter((it) => catDe(it, cfg) === id).length;
    openSheet(`<div class="sh"><h3>Categorías</h3><button class="x" data-close aria-label="Cerrar">✕</button></div>
      <p class="muted">El orden de acá es el de la barra de categorías. Si borrás una, sus productos vuelven a su categoría de siempre (o a “Otros”).</p>
      <ul class="catl">${K.cats.map((c, i) => `<li><input class="inp" data-kname="${i}" value="${esc(c.nombre)}" maxlength="30" aria-label="Nombre de la categoría">
        <small class="num">${cuenta(c.id)}</small>
        <button class="icbtn" data-kmove="${i}:-1" ${i ? "" : "disabled"} aria-label="Subir">↑</button><button class="icbtn" data-kmove="${i}:1" ${i < K.cats.length - 1 ? "" : "disabled"} aria-label="Bajar">↓</button>
        ${c.id === "otros" ? `<span class="icbtn ghost" title="“Otros” no se borra: es donde cae lo que no tiene categoría"></span>` : `<button class="icbtn" data-kdel="${i}" aria-label="Borrar ${esc(c.nombre)}">🗑</button>`}</li>`).join("")}</ul>
      <div class="cl-row"><input class="inp" id="kNueva" maxlength="30" placeholder="Nueva categoría (ej. Tés)" autocomplete="off"><button class="btn sm" data-kadd>Agregar</button></div>
      <div class="oadd"><button class="btn solid big" data-ksave>Guardar categorías</button></div>
      ${S.lcats ? `<button class="linkbtn" data-kreset>Volver a las categorías de siempre</button>` : ""}`);
  }
  const slug = (t) => String(t).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "cat";
  /* ---------- descuento a mano: en % (sobre el total) o en pesos ---------- */
  function descHtml() {
    if (!S.verDesc) return `<button class="linkbtn" data-desc>+ Descuento</button>`;
    const pct = S.descModo === "pct";
    return `<div class="tk-desc"><div class="tk-dr"><label for="tkDesc">Descuento</label>
        <span class="tk-dm" role="group" aria-label="Tipo de descuento"><button data-dmodo="pct" aria-pressed="${pct}" aria-label="En porcentaje">%</button><button data-dmodo="monto" aria-pressed="${!pct}" aria-label="En pesos">$</button></span>
        <input class="inp num" id="tkDesc" inputmode="numeric" autocomplete="off" maxlength="${pct ? 3 : 9}" value="${(pct ? S.descPct : S.desc) || ""}" placeholder="0"><b class="num" id="tkDescM">${descTxt()}</b><button class="linkbtn" data-nodesc>Quitar</button></div>
      ${pct ? `<div class="tk-dp">${PCTS.map((v) => `<button data-dpct="${v}" aria-pressed="${S.descPct === v}">${v}%</button>`).join("")}</div>` : ""}</div>`;
  }
  const descTxt = () => (S.descModo === "pct" && descuento() ? "−" + money(descuento()) : "");
  const totHtml = () => `${descuento() || codMonto() ? `<span>Subtotal <s class="num">${money(subtotal())}</s></span>` : ""}<span>Total</span><b class="num">${money(total())}</b>`;
  // al escribir se actualiza solo lo de alrededor, así el teclado no pierde el foco
  function descRefresh() {
    const m = $("#tkDescM"); if (m) m.textContent = descTxt();
    document.querySelectorAll("[data-dpct]").forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.dpct === S.descPct)));
    const tt = $(".tk-tot"); if (tt) tt.innerHTML = totHtml();
    const cb = $("[data-cobrar]"); if (cb) cb.innerHTML = `Cobrar <span class="num">${money(total())}</span>`;
    const kc = $("#tkCard"); if (kc && S.card) kc.innerHTML = clubHtml();
  }
  function ticketHtml() {
    const n = (S.comandas.filter((c) => c.dia === hoy()).reduce((a, c) => Math.max(a, c.numero), 0) || 0) + 1;
    if (!S.ticket.length) return `<div class="tk-h"><h2>Comanda <span class="num">#${n}</span></h2><button class="x tk-x" data-tkclose aria-label="Cerrar">✕</button></div><div class="tk-empty"><img src="img/mochito-cup.png" alt=""><p>Tocá un producto para empezar.</p><small>Los mochis se suman directo. Las bebidas abren sus opciones.</small></div>`;
    return `<div class="tk-h"><h2>Comanda <span class="num">#${n}</span></h2><button class="linkbtn" data-tkclear>Vaciar</button><button class="x tk-x" data-tkclose aria-label="Cerrar">✕</button></div>
      <ul class="tk-lines">${S.ticket.map((l, i) => { const det = detalleLinea(l); return `<li>
        <button class="tl-main" data-edit="${i}"><b>${esc(nombreLinea(l))}${l.size ? ` <small>${esc(l.size)}</small>` : ""}</b>${det ? `<span>${esc(det)}</span>` : ""}${l.nota ? `<em>“${esc(l.nota)}”</em>` : ""}</button>
        <span class="stepper"><button data-q="${i}:-1" aria-label="Uno menos">−</button><b class="num">${l.qty}</b><button data-q="${i}:1" aria-label="Uno más">+</button></span>
        <span class="tl-p num">${money(precioLinea(l) * l.qty)}</span></li>`; }).join("")}</ul>
      <div class="tk-f">
        <div class="tk-in"><input class="inp" id="tkNombre" placeholder="Nombre (opcional)" maxlength="40" value="${esc(S.nombre)}" autocomplete="off"><input class="inp" id="tkNota" placeholder="Nota del pedido" maxlength="200" value="${esc(S.nota)}" autocomplete="off"></div>
        <div class="tk-club"><input class="inp" id="tkTel" type="tel" inputmode="tel" placeholder="Celular · Setto Club (opcional)" maxlength="20" value="${esc(S.tel)}" autocomplete="off"><div id="tkCard">${clubHtml()}</div></div>
        ${codHtml()}
        ${descHtml()}
        <div class="tk-tot">${totHtml()}</div>
        <div class="tk-acts"><button class="btn solid big" data-cobrar ${S.sending ? "disabled" : ""}>Cobrar <span class="num">${money(total())}</span></button>
        <button class="btn" data-sincobrar ${S.sending ? "disabled" : ""}>Guardar sin cobrar</button></div>
      </div>`;
  }
  /* ---------- Setto Club en el mostrador ---------- */
  const telDig = (t) => String(t || "").replace(/\D/g, "");
  const telOk = (t) => telDig(t).length >= 10;
  const ult4 = (ph) => "···" + String(ph || "").slice(-4);
  const puntos = (n, meta) => `<span class="cl-dots" aria-hidden="true">${Array.from({ length: meta }, (_, i) => `<i class="${i < n ? "on" : ""}"></i>`).join("")}</span>`;
  const falta065Html = `<p class="cl-h">Para sumar sellos desde el local falta correr <b>supabase/migrations/065_local_club.sql</b> en el SQL Editor de Supabase.</p>`;
  const es065 = (m) => /local_club|comandas_club|column .*phone/i.test(m || "") && /does not exist|no existe|schema cache/i.test(m || "");
  function clubHtml() {
    if (S.falta065) return falta065Html;
    if (!S.tel.trim()) return `<p class="cl-h">Con el celular suma 1 sello en su tarjeta del Club.</p>`;
    if (!telOk(S.tel)) return `<p class="cl-h">Seguí escribiendo el número (con característica).</p>`;
    const k = S.card;
    if (!k) return `<p class="cl-h">Buscando la tarjeta…</p>`;
    if (k.error) return `<p class="cl-h err">${esc(k.error)}</p>`;
    if (!k.activo) return `<p class="cl-h">El Club está apagado en Ajustes: esta compra no suma sellos.</p>`;
    const meta = k.meta || 8, completa = k.sellos >= meta;
    const suma = total() >= (k.minimo || 0);
    const wa = k.whatsapp ? `<span class="cl-ok">Recibe novedades por WhatsApp ✓</span>` : `<label class="tg sm"><input type="checkbox" id="tkWa" ${S.wa ? "checked" : ""}> Quiere recibir por WhatsApp sus sellos y novedades</label>`;
    return `<div class="cl-card${completa ? " full" : ""}">
        <div class="cl-top"><b>${k.existe ? esc(k.nombre || "Cliente del Club") : "Nuevo en el Club"}</b><span class="num">${k.sellos}/${meta}</span></div>
        ${puntos(Math.min(k.sellos, meta), meta)}
        ${completa ? `<div class="cl-premio"><span>Completó la tarjeta${k.premio ? `: <b>${esc(k.premio)}</b>` : ""}</span><button class="btn sm solid" data-canje="${esc(k.phone)}">Canjear premio</button></div>`
          : `<span class="cl-h">${suma ? `Con esta compra queda en ${Math.min(meta, k.sellos + 1)}/${meta}${k.sellos + 1 >= meta ? " y completa la tarjeta" : ""}.` : `No suma sello: la compra mínima es ${money(k.minimo)}.`}</span>`}
        ${wa}</div>`;
  }
  let telT, telSeq = 0;
  function buscarTarjeta() {
    clearTimeout(telT); S.card = null;
    const el = $("#tkCard"); if (el) el.innerHTML = clubHtml();
    if (!telOk(S.tel) || S.falta065) return;
    const seq = ++telSeq, tel = S.tel;
    telT = setTimeout(async () => {
      const r = await sb.rpc("local_club_ver", { p_phone: tel });
      if (seq !== telSeq) return;
      if (r.error) { if (es065(r.error.message)) S.falta065 = true; else S.card = { error: clean(r.error.message) }; }
      else {
        S.card = r.data;
        // si el cliente ya tiene nombre en el Club y la comanda no, se completa solo
        if (r.data.nombre && !S.nombre.trim()) { S.nombre = r.data.nombre; const n = $("#tkNombre"); if (n) n.value = S.nombre; }
      }
      const c = $("#tkCard"); if (c) c.innerHTML = clubHtml();
    }, 350);
  }
  // anota el celular en la comanda; la base suma el sello si ya está cobrada (o cuando se cobre)
  async function anotarClub(c, tel, wa) {
    const r = await sb.rpc("local_club", { p_id: c.id, p_phone: tel, p_whatsapp: !!wa });
    if (r.error) { if (es065(r.error.message)) S.falta065 = true; throw new Error(S.falta065 ? "falta correr la migración 065" : clean(r.error.message)); }
    S.comandas = S.comandas.map((x) => (x.id === r.data.comanda.id ? r.data.comanda : x));
    return r.data;
  }
  // WhatsApp del sello y la reseña (migración 084): qué pasó con esta comanda
  const WA_TXT = { sello: "WhatsApp del sello enviado", resena: "le pedimos la reseña por WhatsApp", "sin respuesta": "no respondió el WhatsApp", "sin permiso": "sin permiso de WhatsApp", fallo: "el WhatsApp no salió" };
  const waTxt = (c) => (c.wa_estado && WA_TXT[c.wa_estado] ? ` · ${WA_TXT[c.wa_estado]}` : "");
  function premioSheet(k) {
    openSheet(`<div class="sh"><h3>¡Completó la tarjeta!</h3><button class="x" data-close aria-label="Cerrar">✕</button></div>
      <p>${esc(k.nombre || "El cliente")} (${ult4(k.phone)}) tiene <b class="num">${k.sellos}/${k.meta}</b> sellos.${k.premio ? ` Premio: <b>${esc(k.premio)}</b>.` : ""}</p>
      <p class="muted">Si se lo das ahora, tocá Canjear: se descuentan ${k.meta} sellos de la tarjeta. Si lo prefiere para la próxima, queda guardado.</p>
      <div class="oadd"><button class="btn solid big" data-canje="${esc(k.phone)}">Canjear premio</button></div>
      <button class="linkbtn" data-close>Lo usa la próxima</button>`);
  }
  async function canjear(phone, b) {
    if (!b.dataset.armed) { b.dataset.armed = "1"; b.textContent = "¿Canjear? Tocá de nuevo"; return; }
    b.disabled = true;
    const r = await sb.rpc("redeem_reward", { p_phone: phone });
    if (r.error) { b.disabled = false; return toast(clean(r.error.message)); }
    toast(`Premio canjeado · le quedan ${r.data.sellos} sello${r.data.sellos === 1 ? "" : "s"}`);
    if (!$("#sheet").hidden && $("#sheet [data-canje]")) closeSheet();
    if (S.card && S.card.phone === phone) {
      S.card = Object.assign({}, S.card, { sellos: r.data.sellos, canjes: r.data.canjes });
      // si el premio va en esta comanda, queda a mano el descuento
      if (S.ticket.length && !S.verDesc) { S.verDesc = true; S.descModo = "monto"; redrawTicket(); toast("Premio canjeado. Si va en esta comanda, cargalo como descuento"); }
      const c = $("#tkCard"); if (c) c.innerHTML = clubHtml();
    }
  }

  function redrawTicket() {
    const tk = $("#tk"); if (!tk) return;
    if (S.cod && S.cod.ok && !S.cod.loading && S.cod.key !== codKey()) { if (S.ticket.length) return verCodigo(); S.cod.error = "Primero cargá los productos"; }
    const a = document.activeElement && document.activeElement.id; tk.innerHTML = ticketHtml();
    if (a && $("#" + a)) { const el = $("#" + a); el.focus(); try { el.setSelectionRange(el.value.length, el.value.length); } catch (_) {} }
    const mini = $("[data-tkopen]"); if (mini) { mini.hidden = !S.ticket.length; mini.innerHTML = `<span><b class="num">${unidades()}</b> ${unidades() === 1 ? "producto" : "productos"}</span><b class="num">${money(total())}</b><span>Ver comanda ›</span>`; }
    document.querySelectorAll(".tiles [data-p]").forEach((b) => { const p = find(b.dataset.p); if (p) b.outerHTML = tileHtml(p); });
    document.querySelectorAll(".tiles [data-lp]").forEach((b) => { const x = findLp(b.dataset.lp); if (x) b.outerHTML = lpTileHtml(x); });
    if (!S.ticket.length) document.body.classList.remove("tk-on");
  }
  function sumar(l) {
    const k = keyDe(l), ex = S.ticket.find((x) => keyDe(x) === k);
    if (ex) ex.qty = Math.min(50, ex.qty + l.qty); else S.ticket.push(l);
    guardarTicket(); redrawTicket();
    const b = document.querySelector(l.tipo === "lp" ? `.tiles [data-lp="${CSS.escape(l.lp)}"]` : `.tiles [data-p="${CSS.escape(l.id)}"]`); if (b) { b.classList.add("pop"); setTimeout(() => b.classList.remove("pop"), 260); }
  }

  /* hoja de opciones: misma personalización que la web (leche, sacar ingredientes, bebida del set, sabores de la box) + nota */
  let O = null;
  function abrirOpciones(p, idx) {
    const l = idx != null ? S.ticket[idx] : null;
    O = { p, idx, qty: l ? l.qty : 1, size: l ? l.size : "12 oz", leche: l ? l.leche || "" : (leches()[0] || {}).nombre || "", sin: l ? [...(l.sin || [])] : [], bebida: l ? l.bebida || "" : bebOpts(p).length === 1 ? bebOpts(p)[0].id : "", mochis: l ? [...(l.mochis || [])] : [], nota: l ? l.nota || "" : "" };
    drawOpciones();
  }
  function drawOpciones() {
    const { p } = O, beb = esBebida(p), cant = esPromo(p) ? promoCant(p) : 0;
    const box = esPromo(p) ? `<div class="og"><span class="eyebrow">Sabores · ${O.mochis.length}/${cant}</span><div class="boxp">${mochisSabores().map((m) => { const n = O.mochis.filter((x) => x === m.id).length; return `<div class="bx"><span>${esc(m.nombre.trim())}</span><span class="stepper"><button data-bx="${esc(m.id)}:-1" ${n ? "" : "disabled"} aria-label="Uno menos">−</button><b class="num">${n}</b><button data-bx="${esc(m.id)}:1" ${O.mochis.length >= cant ? "disabled" : ""} aria-label="Uno más">+</button></span></div>`; }).join("")}</div></div>` : "";
    const bebSel = bebOpts(p).length ? `<div class="og"><span class="eyebrow">Bebida del set</span><div class="chips">${bebOpts(p).map((x) => `<button data-obeb="${esc(x.id)}" aria-pressed="${x.id === O.bebida}">${esc(x.nombre.trim())}</button>`).join("")}</div></div>` : "";
    const lech = beb && leches().length ? `<div class="og"><span class="eyebrow">Leche</span><div class="chips">${leches().map((x) => `<button data-oleche="${esc(x.nombre)}" aria-pressed="${x.nombre === O.leche}">${esc(x.nombre)}${Number(x.precio) > 0 ? ` <span class="num">+${money(x.precio)}</span>` : ""}</button>`).join("")}</div></div>` : "";
    const sin = beb && sinOpts().length ? `<div class="og"><span class="eyebrow">Sacar</span><div class="chips quitar">${sinOpts().map((x) => `<button data-osin="${esc(x)}" aria-pressed="${O.sin.includes(x)}"><i aria-hidden="true">${O.sin.includes(x) ? "✕" : "−"}</i>${esc(sinTxt(x))}</button>`).join("")}</div></div>` : "";
    const faltaBox = esPromo(p) && O.mochis.length !== cant, faltaBeb = bebOpts(p).length && !O.bebida;
    const precioCon = (sz) => (precioBase(p, sz) + (beb ? lechePrecio(O.leche) : 0)) * O.qty;
    const editando = O.idx != null;
    const btns = beb
      ? `<div class="oadd sz">${["12 oz", "16 oz"].filter((sz) => precioBase(p, sz) > 0).map((sz) => `<button class="btn ${editando && O.size !== sz ? "" : "solid"} big" data-oadd="${sz}" ${faltaBeb ? "disabled" : ""}><b>${sz}</b><span class="num">${money(precioCon(sz))}</span></button>`).join("")}</div>`
      : `<div class="oadd"><button class="btn solid big" data-oadd="" ${faltaBox ? "disabled" : ""}>${faltaBox ? `Elegí ${cant - O.mochis.length} más` : `${editando ? "Guardar" : "Agregar"} · <span class="num">${money(precioCon(""))}</span>`}</button></div>`;
    openSheet(`<div class="sh"><h3>${esc(nombreDe(p))}</h3><span class="stepper big"><button data-oq="-1" aria-label="Uno menos">−</button><b class="num">${O.qty}</b><button data-oq="1" aria-label="Uno más">+</button></span><button class="x" data-close aria-label="Cerrar">✕</button></div>
      ${bebSel}${box}${lech}${sin}
      <div class="og"><input class="inp" id="oNota" placeholder="Nota (ej. poco hielo)" maxlength="80" value="${esc(O.nota)}" autocomplete="off"></div>
      ${beb && faltaBeb ? `<p class="hintp">Elegí la bebida del set.</p>` : ""}
      ${btns}${editando ? `<button class="linkbtn danger" data-odel>Sacar de la comanda</button>` : ""}`);
  }
  function confirmarOpciones(sz) {
    const { p } = O, nota = ($("#oNota") ? $("#oNota").value : O.nota).trim().slice(0, 80);
    const l = { id: p.id, qty: O.qty, size: esBebida(p) ? sz : "", leche: esBebida(p) ? O.leche : "", sin: esBebida(p) ? sinOpts().filter((x) => O.sin.includes(x)) : [], bebida: bebOpts(p).length ? O.bebida : "", mochis: esPromo(p) ? [...O.mochis].sort((a, b) => S.prods.findIndex((x) => x.id === a) - S.prods.findIndex((x) => x.id === b)) : [], nota };
    if (O.idx != null) S.ticket.splice(O.idx, 1);
    closeSheet(); sumar(l);
  }

  /* hoja "Otro producto": nombre y precio a mano. Si se tilda "guardar", queda en la categoría Local para la próxima.
     También sirve para editar una línea propia del local (cantidad y nota) y, en modo edición, el producto guardado. */
  let L = null;
  // lp = producto guardado a editar; nuevo = crear uno guardado sin sumarlo a la comanda (modo "Ordenar")
  function abrirLibre(idx, lp, nuevo) {
    const l = idx != null ? S.ticket[idx] : null, x = lp || (l && l.tipo === "lp" ? findLp(l.lp) : null);
    L = { idx, lp: x ? x.id : null, gestion: !!lp || !!nuevo, cat: lp ? catDe({ k: "lp:" + lp.id, x: lp }, catsCfg()) : S.cat, qty: l ? l.qty : 1, nombre: x ? x.nombre : l ? l.nombre : "", precio: x ? x.precio : l ? l.precio : "", nota: l ? l.nota || "" : "", guardar: !S.falta062 && !l };
    if (vinOn()) abrirVin(x);
    drawLibre();
  }
  function drawLibre() {
    const fijo = L.lp && !L.gestion; // una línea de un producto guardado: el precio se cambia desde "Editar precios"
    const titulo = L.gestion ? (L.lp ? "Producto del local" : "Producto nuevo") : L.idx != null ? "Editar" : "Otro producto";
    const conCat = L.gestion || (!L.lp && L.idx == null && !S.falta062);
    openSheet(`<div class="sh"><h3>${titulo}</h3>${L.gestion ? "" : `<span class="stepper big"><button data-lq="-1" aria-label="Uno menos">−</button><b class="num">${L.qty}</b><button data-lq="1" aria-label="Uno más">+</button></span>`}<button class="x" data-close aria-label="Cerrar">✕</button></div>
      <div class="og lpf"><label class="f">Nombre<input id="lNom" maxlength="40" placeholder="Ej. Medialuna de manteca" value="${esc(L.nombre)}" autocomplete="off" ${fijo ? "readonly" : ""}></label>
        <label class="f">Precio<input id="lPre" class="num" inputmode="numeric" placeholder="$" value="${L.precio ? esc(String(L.precio)) : ""}" autocomplete="off" ${fijo ? "readonly" : ""}></label></div>
      ${L.gestion ? "" : `<div class="og"><input class="inp" id="lNota" placeholder="Nota (opcional)" maxlength="80" value="${esc(L.nota)}" autocomplete="off"></div>`}
      ${!L.gestion && !L.lp && !S.falta062 ? `<label class="tg"><input type="checkbox" id="lGuardar" ${L.guardar ? "checked" : ""}> Guardarlo para la próxima</label>` : ""}
      ${V && conCat ? `<div class="vin" id="lVin" ${L.gestion || L.guardar ? "" : "hidden"}>${vinHtml()}</div>` : ""}
      ${conCat ? `<div class="og" id="lCatBox" ${L.gestion || L.guardar ? "" : "hidden"}><span class="eyebrow">Categoría</span>${catChips(L.cat, "lcat")}</div>` : ""}
      ${fijo ? `<p class="hintp">El precio de los productos guardados se cambia con “✎ Ordenar”.</p>` : ""}
      <div class="oadd"><button class="btn solid big" data-lok>${L.gestion ? "Guardar" : `${L.idx != null ? "Guardar" : "Agregar"} · <span class="num" id="lTot">${money((parseMoney(L.precio) || 0) * L.qty)}</span>`}</button></div>
      ${L.gestion && V ? `<button class="linkbtn" data-lreceta>${V.lp && V.lp.receta_id ? "Ver la receta completa en la Caja" : "Armar una receta desde cero en la Caja"}</button>` : ""}
      ${L.gestion && !V ? `<div class="lprec"><button class="btn" data-lreceta>${!L.lp ? "Guardar y cargar la receta" : (findLp(L.lp) || {}).receta_id ? "Ver o cambiar la receta" : "Cargar la receta"}</button>
        <p class="hintp">${L.lp && (findLp(L.lp) || {}).receta_id ? "Tiene receta: cada venta descuenta sus ingredientes del stock." : "Con receta, cada venta descuenta sus ingredientes del stock y se calcula cuánto te cuesta."}</p></div>` : ""}
      ${L.gestion && L.lp ? `<button class="linkbtn danger" data-lhide>Ocultar de la lista</button>` : L.idx != null ? `<button class="linkbtn danger" data-ldel>Sacar de la comanda</button>` : ""}`);
    if (!L.nombre && $("#lNom")) $("#lNom").focus();
  }
  // receta: después de guardar abre su receta en la Caja
  async function confirmarLibre(receta) {
    const nombre = ($("#lNom").value || "").replace(/\s+/g, " ").trim().slice(0, 40), precio = parseMoney($("#lPre").value);
    if (!nombre) { toast("Poné el nombre"); return $("#lNom").focus(); }
    if (!(precio >= 1 && precio <= 10000000)) { toast("Poné el precio"); return $("#lPre").focus(); }
    const nota = $("#lNota") ? $("#lNota").value.trim().slice(0, 80) : "";
    const guardar = L.gestion || (!L.lp && $("#lGuardar") && $("#lGuardar").checked);
    const conVin = guardar && V && V.ok && vinCambio(); let aviso = "";
    if (conVin) {
      const mal = V.L.find((l) => !(l.q > 0));
      if (mal) { toast(`Poné cuánto lleva de ${mal.n}`); const i = $(`[data-vq="${V.L.indexOf(mal)}"]`); if (i) i.focus(); return; }
      const med = V.L.find((l) => l.k[0] === "s" && (l.q % 1 || l.q > 50)); if (med) return toast("Los mochis van enteros: 1, 2, 3…");
      if (!needMe()) return;
    }
    let lp = L.lp && !L.gestion ? findLp(L.lp) : null;
    if (guardar) {
      const ok = $("[data-lok]"); if (ok) ok.disabled = true;
      try {
        if (mochiNuevo()) {
          if (!needMe()) { if (ok) ok.disabled = false; return; }
          lp = fail(await sb.rpc("mochi_guardar", { p_item: null, p_datos: { nombre, precio, local: true }, p_por: S.me })).lp; aviso = `${lp.nombre} guardado. Cargale la receta en la Caja → Recetas`;
        } else lp = fail(await sb.rpc("local_producto_guardar", { p_id: L.gestion ? L.lp : null, p_nombre: nombre, p_precio: precio, p_activo: true }));
        // si es un mochi, la base le deja el nombre del mochi: se lee como quedó
        if ((lp.stock || []).length === 1) { const r = await sb.from("local_productos").select("*").eq("id", lp.id).maybeSingle(); if (r.data) lp = r.data; }
        S.lprods = [...S.lprods.filter((x) => x.id !== lp.id), lp].sort((a, b) => a.orden - b.orden);
      } catch (e) { if (ok) ok.disabled = false; return toast(e.message); }
      const it = { k: "lp:" + lp.id, x: lp };
      if (L.cat && catDe(it, catsCfg()) !== L.cat) await moverA(it.k, L.cat);
      if (conVin) {
        // al crear con el nombre de uno que ya existe, la base actualiza ese: no se le pisa lo que ya descuenta
        if (!L.lp && lpVinc(lp)) aviso = `${lp.nombre} ya existía: quedó con la receta que tenía`;
        else try {
          lp = fail(await sb.rpc("local_vinculo_guardar", { p_lp: lp.id, p_por: S.me, ...vinDatos() }));
          S.lprods = S.lprods.map((x) => (x.id === lp.id ? lp : x)); G.at = 0;
        } catch (e) { L.lp = lp.id; L.gestion = true; V.lp = lp; drawLibre(); return toast(`Se guardó el producto, pero no lo que descuenta: ${e.message}`, 5000); }
      }
      if (V && !aviso && !lpVinc(lp)) aviso = `${lp.nombre} guardado. No baja stock: no tiene nada vinculado`;
      if (receta) { location.href = "caja.html#costos/local/" + lp.id; return; }
      if (L.gestion) { closeSheet(); toast(aviso || `${lp.nombre}: ${money(lp.precio)}`, aviso ? 4000 : undefined); return vTickear(); }
    }
    const l = lp ? { id: "lp:" + lp.id, tipo: "lp", lp: lp.id, nombre: lp.nombre, precio: lp.precio, qty: L.qty, nota } : { id: "libre", tipo: "libre", nombre, precio, qty: L.qty, nota };
    if (L.idx != null) S.ticket.splice(L.idx, 1);
    closeSheet(); sumar(l); if (guardar) vTickear(); if (aviso) toast(aviso, 4000);
  }

  /* ---------- qué descuenta del stock un producto del local (migración 093) ----------
     Cada línea es "r:<receta>" (otro producto del local, una bebida de la carta o una preparación), "i:<insumo>" o
     "s:<ítem de stock>" (un mochi ya armado). Las dos primeras van a su receta en la Caja; los mochis, a local_productos.stock. */
  let V = null;
  const vinOn = () => !S.falta062 && (!S.lprods.length || "stock" in S.lprods[0]); // sin la 093 queda el botón a la Caja
  const lpVinc = (x) => !!x.receta_id || (x.stock || []).length > 0;
  const vNorm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
  const vNum = (s) => { let t = String(s || "").replace(/\s/g, ""); if (t.includes(",")) t = t.replace(/\./g, "").replace(",", "."); else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ""); const v = parseFloat(t); return v > 0 ? v : 0; };
  const vTxt = (n) => (n ? String(Math.round(n * 10000) / 10000).replace(".", ",") : "");
  const vinClave = () => JSON.stringify(V.L.map((l) => [l.k, l.q]));
  const vinCambio = () => vinClave() !== V.ini;
  async function abrirVin(lp) {
    const yo = (V = { lp: lp || null, L: [], q: "", ini: "[]", ok: false, err: "" });
    try {
      const T = (t, c) => sb.from(t).select(c);
      const [ins, precios, rec, lin, prods, items, act] = (await Promise.all([
        T("costo_insumos", "id, nombre, tipo, unidad, activo"), T("costo_precio_actual", "insumo_id, precio, paquete, fecha, created_at"),
        T("costo_recetas", "*").eq("activo", true), T("costo_receta_lineas", "*").limit(5000),
        T("products", "id,categoria,nombre,formato,precio,precio_12,precio_16,set_bebida,set_mochi,oferta_de,activo"),
        T("caja_stock_items", "id, nombre, product_id, legacy_id, activo"), T("caja_stock_actual", "id, cafe, produ, actualizado"),
      ])).map(fail);
      if (V !== yo) return; // cerró o abrió otra hoja mientras cargaba
      const hay = (id) => { const a = act.find((x) => x.id === id); return a && a.actualizado ? Number(a.cafe) + Number(a.produ) : null; };
      const deLp = new Map(S.lprods.filter((x) => x.receta_id).map((x) => [x.receta_id, x])), ops = [];
      rec.forEach((r) => {
        const x = deLp.get(r.id), p = r.tipo === "producto" && prods.find((y) => y.id === r.product_id);
        if (lp && lp.receta_id === r.id) return;
        if (x) ops.push({ k: "r:" + r.id, t: "Del local", n: x.nombre, u: "u", con: x.stock || [], o: 0 });
        else if (p && r.tamano && p.activo) ops.push({ k: "r:" + r.id, t: "Bebida", n: `${p.nombre.trim()} ${r.tamano}`, u: "u", o: 1 });
        else if (r.tipo === "base" && !/ \(Local\)/.test(r.nombre)) ops.push({ k: "r:" + r.id, t: "Preparación", n: r.nombre, u: r.rinde_unidad, o: 4 });
      });
      items.filter((i) => i.activo && !/^insumo:/.test(i.legacy_id || "")).forEach((i) => ops.push({ k: "s:" + i.id, t: "Mochi", n: /^mochi/i.test(i.nombre) ? i.nombre : "Mochi " + i.nombre, u: "u", q: hay(i.id), st: true, o: 2 }));
      ins.filter((i) => i.activo).forEach((i) => { const it = items.find((y) => y.legacy_id === "insumo:" + i.id && y.activo); ops.push({ k: "i:" + i.id, t: i.tipo === "packaging" ? "Descartable" : "Insumo", n: i.nombre, u: i.unidad, q: it ? hay(it.id) : null, st: true, o: i.tipo === "packaging" ? 5 : 3 }); });
      V.ops = ops; V.K = CostosCalc.crear({ ins, precios, rec, lin, prods, lprods: S.lprods, stock: items }).en(null);
      V.rec = lp ? rec.find((r) => r.id === lp.receta_id) || null : null;
      const linea = (k, q, parte) => { const o = ops.find((y) => y.k === k); return { k, q, parte, n: o ? o.n : ((k[0] === "r" ? rec : k[0] === "i" ? ins : items).find((y) => y.id === k.slice(2)) || {}).nombre || "(borrado)", u: o ? o.u : "u" }; };
      V.L = [...(V.rec ? lin.filter((l) => l.receta_id === V.rec.id).sort((a, b) => a.orden - b.orden).map((l) => linea(l.sub_id ? "r:" + l.sub_id : "i:" + l.insumo_id, Number(l.cantidad), l.parte)) : []), ...((lp && lp.stock) || []).map((s) => linea("s:" + s.item, Number(s.qty)))];
      V.ini = vinClave(); V.ok = true;
    } catch (e) { if (V !== yo) return; V.err = e.message; }
    vinRedraw();
  }
  const vinDatos = () => ({
    p_lineas: V.L.filter((l) => l.k[0] !== "s").map((l) => ({ [l.k[0] === "r" ? "sub_id" : "insumo_id"]: l.k.slice(2), cantidad: l.q, parte: l.parte || ((V.ops.find((o) => o.k === l.k) || {}).t === "Descartable" ? "Packaging" : null) })),
    p_stock: V.L.filter((l) => l.k[0] === "s").map((l) => ({ item: l.k.slice(2), qty: l.q })),
  });
  // costo de uno con lo elegido: null si a algo le falta el precio
  function vinCosto() {
    let c = 0; const falta = [], r = V.rec, ef = r ? Number(r.rinde) * (1 - (Number(r.merma) || 0) / 100) : 1;
    V.L.forEach((l) => {
      const id = l.k.slice(2);
      if (l.k[0] === "s") { const m = V.K.mochis([{ item: id, qty: l.q }]); if (m.ok) c += m.cost; else falta.push(l.n); return; }
      let u; if (l.k[0] === "i") u = V.K.precioU(id); else { const x = V.K.rec(id); u = x.faltan.size ? null : x.unit; }
      if (u == null) falta.push(l.n); else c += (l.q * u) / ef;
    });
    return { c, falta };
  }
  // "Mochi de X" que no existe todavía: se crea como mochi (stock, receta y Local), no como un producto suelto
  const mochiClave = (s) => vNorm(s).replace(/\s+/g, " ").replace(/^mochis?( (de )?|$)/, "");
  const mochiNuevo = () => !!V && V.ok && !V.lp && !V.L.length && !/[+&]| con cafe/.test(vNorm(L.nombre)) && /^mochis? \S/.test(vNorm(L.nombre)) && mochiClave(L.nombre).length > 2 && !mochiYa();
  const mochiYa = () => (V && V.ok && !V.lp && !V.L.length && /^mochis? \S/.test(vNorm(L.nombre)) && V.ops.find((o) => o.k[0] === "s" && mochiClave(o.n) === mochiClave(L.nombre))) || null;
  function vinPie() {
    if (mochiNuevo()) return `<p class="vinp">Es un mochi nuevo: se crea también en Stock y en Recetas.</p>`;
    if (mochiYa()) return `<p class="vinp">Va a bajar del stock de <b>${esc(mochiYa().n)}</b>.</p>`;
    if (!V.L.length) return `<p class="hintp">Sin nada vinculado, venderlo no baja el stock.</p>`;
    const { c, falta } = vinCosto(), pr = parseMoney(L.precio), sin = V.L.filter((l) => { const o = V.ops.find((y) => y.k === l.k); return o && o.st && o.q == null; }).map((l) => l.n);
    return `<p class="vinp">${falta.length ? `Falta la receta o el precio de ${esc(falta.join(", "))} para saber cuánto te cuesta.` : `Te cuesta <b class="num">${money(Math.round(c))}</b>${pr > 0 ? ` · ${pr >= c ? "te quedan" : "perdés"} <b class="num">${money(Math.abs(Math.round(pr - c)))}</b>` : ""}`}</p>
      ${sin.length ? `<p class="hintp">Todavía sin contar en Stock: ${esc(sin.join(", "))}. Empieza a bajar cuando lo cuentes en la Caja.</p>` : ""}`;
  }
  function vinOps() {
    const ya = new Set(V.L.map((l) => l.k)), q = vNorm(V.q), libres = V.ops.filter((o) => !ya.has(o.k));
    let l, tit = "";
    if (q) l = libres.filter((o) => q.split(/\s+/).every((w) => vNorm(o.n + " " + o.t).includes(w))).sort((a, b) => vNorm(b.n).startsWith(q) - vNorm(a.n).startsWith(q) || a.o - b.o || a.n.localeCompare(b.n, "es")).slice(0, 12);
    else if (V.L.length || mochiNuevo() || mochiYa()) return ""; else { // todavía sin nada: lo que se parece al nombre del producto
      const w = vNorm(L.nombre).split(/[^a-z0-9ñ]+/).filter((x) => x.length > 3), pts = (o) => w.filter((x) => vNorm(o.n).includes(x)).length;
      l = w.length ? libres.map((o) => [pts(o), o]).filter(([n]) => n).sort((a, b) => b[0] - a[0] || a[1].o - b[1].o || a[1].n.length - b[1].n.length).slice(0, 5).map(([, o]) => o) : [];
      if (l.length) tit = `<small class="vint">Por el nombre, puede ser</small>`;
    }
    if (!l.length) return q ? `<p class="hintp">No hay nada con ese nombre. Los insumos nuevos se crean en la Caja, en Stock.</p>` : "";
    return `${tit}<div class="vino">${l.map((o) => `<button type="button" data-vadd="${esc(o.k)}"><span><b>${esc(o.n)}</b><small>${o.t}${o.st ? (o.q == null ? " · sin contar" : ` · hay ${o.q.toLocaleString("es-AR")}${o.u === "u" ? "" : " " + o.u}`) : ""}</small></span><i aria-hidden="true">＋</i></button>`).join("")}</div>`;
  }
  function vinHtml() {
    const cab = `<span class="eyebrow">Qué descuenta del stock</span>`;
    if (V.err) return `${cab}<p class="hintp">No se pudo cargar: ${esc(V.err)}</p>`;
    if (!V.ok) return `${cab}<p class="hintp">Buscando recetas y stock…</p>`;
    const r = V.rec, tanda = r && (Number(r.rinde) !== 1 || Number(r.merma)) ? `<p class="hintp">Cantidades para ${vTxt(Number(r.rinde))} unidades${Number(r.merma) ? `, con ${vTxt(Number(r.merma))}% de merma` : ""}.</p>` : "";
    return `${cab}${tanda}${V.L.length ? `<div class="vinl">${V.L.map((l, i) => `<div><span>${esc(l.n)}</span><label><input class="inp num" data-vq="${i}" inputmode="decimal" autocomplete="off" value="${vTxt(l.q)}" placeholder="0" aria-label="Cantidad de ${esc(l.n)}"><small>${l.u}</small></label><button type="button" class="x" data-vdel="${i}" aria-label="Quitar ${esc(l.n)}">✕</button></div>`).join("")}</div>` : ""}
      <div id="vPie">${vinPie()}</div>
      <input class="inp" id="vBus" type="search" placeholder="Buscar receta, mochi o insumo" value="${esc(V.q)}" autocomplete="off" aria-label="Buscar receta, mochi o insumo">
      <div id="vOps">${vinOps()}</div>`;
  }
  function vinRedraw() { const b = $("#lVin"); if (b && V) b.innerHTML = vinHtml(); }
  function vinSumar(k) {
    const o = V.ops.find((x) => x.k === k); if (!o) return;
    V.L.push({ k, q: o.u === "u" ? 1 : 0, n: o.n, u: o.u });
    // un producto del local que lleva mochis los trae con él
    (o.con || []).forEach((s) => { const m = V.ops.find((x) => x.k === "s:" + s.item), l = V.L.find((x) => x.k === "s:" + s.item); if (l) l.q += s.qty; else if (m) V.L.push({ k: m.k, q: s.qty, n: m.n, u: "u" }); });
    V.q = ""; vinRedraw();
    if (o.u !== "u") { const i = $(`[data-vq="${V.L.findIndex((l) => l.k === k)}"]`); if (i) i.focus(); }
  }

  /* ---------- cobrar ---------- */
  function lineasParaBase() { return S.ticket.map((l) => l.tipo === "lp" ? { tipo: "lp", lp: l.lp, qty: l.qty, nota: l.nota || null } : l.tipo === "libre" ? { tipo: "libre", nombre: l.nombre, precio: l.precio, qty: l.qty, nota: l.nota || null } : ({ id: l.id, qty: l.qty, size: l.size || null, leche: l.leche || null, sin: l.sin || [], bebida: l.bebida || null, mochis: l.mochis && l.mochis.length ? l.mochis : null, nota: l.nota || null })); }
  const needMe = () => { if (!S.me) { whoSheet(); toast("Primero elegí quién sos"); return false; } return true; };
  let C = null; // estado de la hoja de cobro
  function cobrarSheet(comanda) {
    // comanda = null → la comanda que se está tickeando; si no, una ya mandada que quedó sin cobrar
    const tot = comanda ? comanda.total : total();
    C = { comanda, total: tot, pago: ls.get("setto-local-pago", "efectivo"), con: null, div: null, facturar: comanda && comanda.facturar != null ? comanda.facturar : arcaDef() };
    drawCobro();
  }
  /* pago dividido: C.div = { medio: monto } mientras se reparte; null = un solo método */
  const divPartes = () => PAGOS.map(([k]) => ({ medio: k, monto: C.div[k] || 0 })).filter((x) => x.monto > 0);
  const divFalta = () => C.total - divPartes().reduce((a, x) => a + x.monto, 0);
  const divOk = () => divFalta() === 0 && divPartes().length > 1;
  const aCobrarEfe = () => (C.div ? C.div.efectivo || 0 : C.pago === "efectivo" ? C.total : 0);
  function divEstado() {
    const f = divFalta(), n = divPartes().length;
    return f > 0 ? `Falta repartir <b class="num">${money(f)}</b>` : f < 0 ? `Te pasaste por <b class="num">${money(-f)}</b>` : n < 2 ? "Poné al menos dos formas de pago" : "✓ Suma justo el total";
  }
  function divHtml() {
    return `<div class="divp">${PAGOS.map(([k, l]) => `<div class="dvr"><label for="dv-${k}">${l}</label><input class="inp num" id="dv-${k}" data-dv="${k}" inputmode="numeric" placeholder="$0" autocomplete="off" value="${C.div[k] || ""}"><button data-dvresto="${k}" aria-label="Poner lo que falta en ${l}">Lo que falta</button></div>`).join("")}</div>
      <p class="dvst${divOk() ? " ok" : ""}" id="dvSt" aria-live="polite">${divEstado()}</p>`;
  }
  function pagaConHtml() {
    const base = aCobrarEfe(), con = C.con; if (!(base > 0)) return "";
    const sug = [...new Set([base, Math.ceil(base / 1000) * 1000, Math.ceil(base / 5000) * 5000, Math.ceil(base / 10000) * 10000, Math.ceil(base / 20000) * 20000].filter((x) => x >= base))].slice(0, 5);
    return `<div class="og"><span class="eyebrow">${C.div ? "Los " + money(base) + " en efectivo los paga con" : "Paga con"} (opcional)</span><div class="chips">${sug.map((v) => `<button data-con="${v}" aria-pressed="${con === v}">${v === base ? "Justo" : money(v)}</button>`).join("")}</div>
        <input class="inp num" id="cCon" inputmode="numeric" placeholder="Otro monto" value="${con != null && !sug.includes(con) ? con : ""}">
        ${con != null ? (con >= base ? `<p class="vuelto">Vuelto <b class="num">${money(con - base)}</b></p>` : `<p class="err">No alcanza</p>`) : ""}</div>`;
  }
  const cobroMal = () => S.sending || (C.div && !divOk()) || (!C.cambiar && C.con != null && aCobrarEfe() > 0 && C.con < aCobrarEfe());
  // al escribir un monto se actualiza solo lo de alrededor, así el teclado no pierde el foco
  function divRefresh() {
    const st = $("#dvSt"); if (st) { st.innerHTML = divEstado(); st.classList.toggle("ok", divOk()); }
    const pc = $("#dvCon"); if (pc) pc.innerHTML = pagaConHtml();
    const b = $("#sheet [data-cobok]"); if (b) b.disabled = cobroMal();
  }
  function drawCobro() {
    const { total: tot, pago } = C;
    openSheet(`<div class="sh"><h3>${C.cambiar ? `#${C.comanda.numero} · Dividir el pago` : `Cobrar ${C.comanda ? `#${C.comanda.numero}` : ""}`}</h3><button class="x" data-close aria-label="Cerrar">✕</button></div>
      <div class="cob-tot num">${money(tot)}</div>
      <div class="og"><span class="eyebrow">${C.div ? "¿Cuánto con cada uno?" : "¿Cómo paga?"}</span>${C.div ? divHtml() : `<div class="pagos">${PAGOS.map(([k, l]) => `<button data-pago="${k}" aria-pressed="${k === pago}">${l}</button>`).join("")}</div>`}
        ${C.cambiar || !(tot > 1) ? "" : `<button class="linkbtn dvtog" data-dvtog>${C.div ? "‹ Pagar con un solo método" : "Dividir entre varios métodos"}</button>`}</div>
      ${C.cambiar ? "" : `<div id="dvCon">${pagaConHtml()}</div>`}
      ${arcaOn() && !C.cambiar ? `<div class="og"><span class="eyebrow">¿Lleva factura?</span><div class="chips fct"><button data-cfact="1" aria-pressed="${C.facturar}">Facturar</button><button data-cfact="0" aria-pressed="${!C.facturar}">Sin factura</button></div></div>` : ""}
      <button class="btn solid big wide" data-cobok ${cobroMal() ? "disabled" : ""}>${S.sending ? "Guardando…" : C.cambiar ? "Guardar" : "Cobrar"}</button>`);
  }
  async function dividirExistente() {
    if (S.sending || !needMe()) return;
    S.sending = true; drawCobro();
    const c = await rpc("local_dividir_pago", { p_id: C.comanda.id, p_pagos: divPartes(), p_quien: S.me }, (x) => `#${x.numero}: ${pagoTxt(x)}`);
    S.sending = false; if (c) { closeSheet(); render(); } else if (C) drawCobro();
  }
  async function enviar(pago, con) {
    if (S.sending || !S.ticket.length || !needMe()) return;
    const partes = pago && C && C.div ? divPartes() : null, pcon = pago && C && aCobrarEfe() > 0 && con != null ? con : null;
    S.sending = true; redrawTicket(); if (C) drawCobro();
    try {
      let c = fail(await sb.rpc(partes ? "local_crear_dividido" : "local_crear", { p_items: lineasParaBase(), p_nombre: S.nombre.trim() || null, p_nota: S.nota.trim() || null, p_descuento: descuento(), ...(partes ? { p_pagos: partes } : { p_pago: pago || null }), p_paga_con: pcon, p_quien: S.me, ...(S.cod && S.cod.ok && !S.cod.error ? { p_codigo: S.cod.code, p_phone: S.cod.phone || (telOk(S.tel) ? S.tel : null) } : {}) }));
      if (pago && !partes) ls.set("setto-local-pago", pago);
      const fact = C ? C.facturar : arcaDef();
      if (pago && arcaOn() && c.facturar != null && c.facturar !== fact) { try { c = fail(await sb.rpc("local_facturar", { p_id: c.id, p_facturar: fact })); } catch (_) {} }
      // Club: la comanda ya salió; si falla el sello, no se frena nada y se puede sumar después desde "Hoy"
      let club = null, clubErr = "";
      if (telOk(S.tel) && !S.falta065) { try { club = await anotarClub(c, S.tel, S.wa); c = club.comanda; } catch (err) { clubErr = err.message; } }
      S.ticket = []; S.nombre = ""; S.nota = ""; sinDescuento(); S.tel = ""; S.card = null; S.wa = false; S.cod = null; guardarTicket();
      S.comandas = [c, ...S.comandas.filter((x) => x.id !== c.id)];
      closeSheet(); document.body.classList.remove("tk-on");
      S.sending = false; render();
      toast(`Comanda #${c.numero} en Pedidos${pago ? " · cobrada" : " · sin cobrar"}${c.paga_con && vueltoDe(c) > 0 ? ` · vuelto ${money(vueltoDe(c))}` : ""}${club ? (c.sellos ? ` · +${c.sellos} sello (${club.tarjeta.sellos}/${club.tarjeta.meta})` : c.pagado ? "" : " · el sello se suma al cobrar") : ""}`);
      if (clubErr) setTimeout(() => toast(`No se sumó al Club: ${clubErr}. Probá desde “Hoy”.`), 2700);
      if (arcaOn() && c.factura_estado === "pendiente") c = await emitirFactura(c, true);
      if (S.print.auto) imprimir(c, S.print.cliente && c.pagado ? "ambos" : "comanda");
      if (club && c.sellos && club.tarjeta.sellos >= club.tarjeta.meta) premioSheet(club.tarjeta);
    } catch (e) { S.sending = false; redrawTicket(); if (C && $("#sheet:not([hidden])")) drawCobro(); toast(e.message); }
  }
  async function cobrarExistente(pago, con) {
    if (S.sending || !needMe()) return;
    const partes = C.div ? divPartes() : null, pcon = aCobrarEfe() > 0 && con != null ? con : null;
    S.sending = true; drawCobro();
    try {
      let c = fail(await sb.rpc(partes ? "local_cobrar_dividido" : "local_cobrar", { p_id: C.comanda.id, ...(partes ? { p_pagos: partes } : { p_pago: pago }), p_paga_con: pcon, p_quien: S.me }));
      if (arcaOn() && c.facturar != null && c.facturar !== C.facturar) { try { c = fail(await sb.rpc("local_facturar", { p_id: c.id, p_facturar: C.facturar })); } catch (_) {} }
      if (!partes) ls.set("setto-local-pago", pago); S.sending = false; closeSheet();
      S.comandas = S.comandas.map((x) => (x.id === c.id ? c : x)); render();
      toast(`#${c.numero} cobrada${c.paga_con && vueltoDe(c) > 0 ? ` · vuelto ${money(vueltoDe(c))}` : ""}${c.sellos ? ` · +${c.sellos} sello al Club` : ""}`);
      if (arcaOn() && c.factura_estado === "pendiente") c = await emitirFactura(c, true);
      if (S.print.auto && S.print.cliente) imprimir(c, "cliente");
    } catch (e) { S.sending = false; drawCobro(); toast(e.message); }
  }

  /* ---------- PEDIDOS: las comandas abiertas, para rechequear pedido, total y pago antes de entregar ---------- */
  // en la base siguen los estados de la 058: "barra" y "lista" = abierta, "entregada" = cerrada
  const abierta = (c) => c.estado === "barra" || c.estado === "lista";
  function cardPedido(c) {
    const m = mins(c.created_at), nueva = !S.vistas.has(c.id), ab = abierta(c);
    return `<article class="bc pd ${ab ? "" : "cerrada"}${ab && m >= 10 ? " tarde" : ""}${nueva && ab ? " nueva" : ""}">
      <div class="bhr"><button class="bh" data-com="${c.id}" title="Ver detalle"><b class="bn num">#${c.numero}</b><span class="bnom">${esc(c.nombre || "")}</span><span class="bt num" title="${hora(c.created_at)}">${ab ? (m < 1 ? "recién" : m + " min") : hora(c.entregada_at || c.created_at)}</span></button>${masBtn(c)}</div>
      <ul>${(c.items || []).map((i) => `<li><b class="num">${i.qty}×</b><div><b>${esc(i.nombre)}${i.size ? ` <small>${esc(i.size)}</small>` : ""}</b>${i.detalle ? `<span>${esc(i.detalle)}</span>` : ""}${i.nota ? `<em>“${esc(i.nota)}”</em>` : ""}</div><span class="ip num">${money(i.subtotal)}</span></li>`).join("")}</ul>
      ${c.nota ? `<p class="bnota">“${esc(c.nota)}”</p>` : ""}
      <div class="pdtot">${c.descuento ? `<span class="muted">Desc. −${money(c.descuento)}</span>` : ""}<span>Total</span><b class="num">${money(c.total)}</b></div>
      <div class="pdpago">${c.pagado ? `<span class="tag ok">✓ ${esc(pagoTxt(c) || "Cobrada")}</span>${c.paga_con ? `<span class="muted num">pagó ${money(c.paga_con)} · vuelto ${money(vueltoDe(c))}</span>` : ""}` : `<span class="tag sc">Sin cobrar</span>`}${c.phone ? `<span class="muted">Club ${ult4(c.phone)}${c.sellos ? " · +" + c.sellos + " sello" : ""}</span>` : ""}</div>
      <div class="bf">${ab
        ? `${c.pagado ? "" : `<button class="btn solid big" data-cobrarc="${c.id}">Cobrar ${money(c.total)}</button>`}<button class="btn ${c.pagado ? "solid big" : ""}" data-est="${c.id}:entregada">Entregado ✓</button>`
        : `<button class="linkbtn" data-est="${c.id}:barra">Reabrir</button>${c.pagado ? "" : `<button class="btn sm solid" data-cobrarc="${c.id}">Cobrar</button>`}`}
        <button class="icbtn" data-reimp="${c.id}" title="Imprimir comanda" aria-label="Imprimir comanda #${c.numero}">🖨</button></div>
    </article>`;
  }
  function vPedidos() {
    const ab = S.comandas.filter(abierta).sort((a, b) => a.numero - b.numero);
    const cerradas = S.comandas.filter((c) => c.estado === "entregada").sort((a, b) => b.numero - a.numero).slice(0, 8);
    const sinCob = ab.filter((c) => !c.pagado);
    $("#view").innerHTML = `<div class="barra pedidos">
      <div class="bhead"><h1 class="h1">Pedidos</h1><span class="muted">${ab.length ? `${ab.length} abierto${ab.length === 1 ? "" : "s"}${sinCob.length ? ` · ${sinCob.length} sin cobrar` : ""}` : "No hay pedidos abiertos"}</span><span class="sp"></span><button class="btn sm" data-go="tickear">＋ Nueva comanda</button><button class="btn sm" data-fs>Pantalla completa</button></div>
      <div class="bgrid">${ab.map(cardPedido).join("") || `<div class="bvacio"><img src="img/mochito-cup.png" alt=""><p>Cuando cobres o guardes una comanda, queda acá para rechequear el pedido, el total y cómo pagó.</p></div>`}</div>
      ${cerradas.length ? `<h2 class="h2">Entregados hace poco <small>${cerradas.length}</small></h2><div class="bgrid listas">${cerradas.map(cardPedido).join("")}</div>` : ""}
    </div>`;
    ab.forEach((c) => S.vistas.add(c.id));
    syncMenu();
  }

  /* ---------- menú ⋯ de cada comanda (Pedidos y Hoy): lo mismo que hay en el detalle, a la vista ---------- */
  // va suelto en el body y no adentro de la tarjeta: la lista se redibuja sola cada tanto y no tiene que cerrarse
  let menuId = null;
  const masBtn = (c) => `<button class="mas" data-mas="${c.id}" aria-haspopup="menu" aria-expanded="false" title="Más opciones" aria-label="Más opciones de la comanda #${c.numero}"><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2.2"/><circle cx="12" cy="12" r="2.2"/><circle cx="19" cy="12" r="2.2"/></svg></button>`;
  function menuHtml(c) {
    const it = (attr, t, cls = "") => `<button role="menuitem" class="${cls}" ${attr}>${t}</button>`;
    return [
      it(`data-com="${c.id}"`, "Ver detalle"),
      c.pagado ? it(`data-cambpago="${c.id}"`, "Cambiar forma de pago") : it(`data-cobrarc="${c.id}"`, "Cobrar"),
      arcaOn() && c.pagado && (c.factura_estado === "pendiente" || c.factura_estado === "error") ? it(`data-arcaemit="${c.id}"`, "Emitir factura") : "",
      !c.phone && !S.falta065 ? it(`data-comclub="${c.id}"`, "Sumar al Setto Club") : "",
      it(`data-reimp="${c.id}"`, "Imprimir comanda"),
      it(`data-reimpcli="${c.id}"`, "Ticket del cliente"),
      abierta(c) ? it(`data-est="${c.id}:entregada"`, "Marcar entregado") : it(`data-est="${c.id}:barra"`, "Reabrir"),
      it(`data-pedanular="${c.id}"`, "Anular comanda", "danger"),
    ].join("");
  }
  function closeMenu(foco) {
    if (!menuId) return;
    const b = $(`#view [data-mas="${menuId}"]`); menuId = null; $("#masMenu").hidden = true;
    if (b) { b.setAttribute("aria-expanded", "false"); if (foco) b.focus(); }
  }
  function openMenu(id) { menuId = id; syncMenu(); const f = $("#masMenu button"); if (menuId && f) f.focus({ preventScroll: true }); }
  // pone el menú al lado de su botón; si la comanda ya no está a la vista, lo cierra
  function syncMenu() {
    if (!menuId) return;
    const c = S.comandas.find((x) => x.id === menuId), b = $(`#view [data-mas="${menuId}"]`), m = $("#masMenu"), r = b && b.getBoundingClientRect();
    if (!c || !b || r.bottom < 0 || r.top > innerHeight) return closeMenu();
    const h = menuHtml(c); if (m._h !== h) { m.innerHTML = h; m._h = h; }
    m.setAttribute("aria-label", `Opciones de la comanda #${c.numero}`); m.hidden = false; b.setAttribute("aria-expanded", "true");
    const alto = m.offsetHeight, abajo = r.bottom + 6 + alto <= innerHeight - 8;
    m.style.left = Math.max(8, Math.min(r.right - m.offsetWidth, innerWidth - m.offsetWidth - 8)) + "px";
    m.style.top = Math.max(8, abajo ? r.bottom + 6 : Math.min(r.top - 6 - alto, innerHeight - alto - 8)) + "px";
  }
  function anularSheet(id) {
    const c = S.comandas.find((x) => x.id === id); if (!c) return;
    openSheet(`<div class="sh"><h3>Anular comanda #${c.numero}${c.nombre ? " · " + esc(c.nombre) : ""}</h3><button class="x" data-close aria-label="Cerrar">✕</button></div>
      <p class="muted">${money(c.total)} · ${c.pagado ? `cobrada con ${esc(pagoTxt(c))}. La venta se saca de la Caja y los productos vuelven al stock.` : "sin cobrar."}</p>
      <label class="f">¿Por qué se anula?<input class="inp" id="anMot" maxlength="140" placeholder="Ej. se cargó dos veces" autocomplete="off"></label>
      <button class="btn big wide anbtn" data-anular="${c.id}">Anular${c.pagado ? " y sacar de la caja" : ""}</button>`);
    $("#anMot").focus();
  }

  /* ---------- HOY ---------- */
  function vHoy() {
    loadGan(); // se refresca solo si pasó más de un minuto
    const act = S.comandas.filter((c) => c.estado !== "anulada");
    const cob = act.filter((c) => c.pagado), sin = act.filter((c) => !c.pagado);
    // la tarjeta no está en Mercado Pago hasta que Getnet la acredita: va en su propia tarjeta
    const pp = cob.flatMap(partesDe), por = (...ks) => pp.filter((x) => ks.includes(x.medio)).reduce((a, x) => a + x.monto, 0);
    const mp = ["qr", "transferencia"].map((k) => [medioTxt(k, true), por(k)]).filter((x) => x[1]);
    $("#view").innerHTML = `<div class="wrap hoy">
      <h1 class="h1">Hoy en el local</h1>
      <div class="kp hoyk"><div><span>Cobrado</span><b class="num">${money(cob.reduce((a, c) => a + c.total, 0))}</b><small>${cob.length} comanda${cob.length === 1 ? "" : "s"}</small></div>
        <div><span>Efectivo</span><b class="num">${money(por("efectivo"))}</b></div><div><span>Mercado Pago</span><b class="num">${money(por("qr", "transferencia", null))}</b>${mp.map(([l, v]) => `<small class="num">${l} ${money(v)}</small>`).join("")}</div>
        <div><span>Tarjeta</span><b class="num">${money(por("tarjeta"))}</b><small>Getnet la acredita después</small></div>
        <div class="${sin.length ? "warn" : ""}"><span>Sin cobrar</span><b class="num">${money(sin.reduce((a, c) => a + c.total, 0))}</b><small>${sin.length} comanda${sin.length === 1 ? "" : "s"}</small></div></div>
      ${gananciaHtml()}
      ${merma ? merma.hoyHtml() : ""}
      ${arcaTotHtml()}
      ${arcaPendHtml()}
      <ul class="hlist">${S.comandas.map((c) => `<li class="${c.estado === "anulada" ? "anul" : ""}"><button data-com="${c.id}">
          <b class="num">#${c.numero}</b><span class="hn">${esc(c.nombre || "Sin nombre")}<small>${hora(c.created_at)} · ${(c.items || []).reduce((a, i) => a + i.qty, 0)} prod. · ${esc(c.registro)}</small></span>
          <span class="he e-${c.estado}">${{ barra: "Abierto", lista: "Abierto", entregada: "Entregado", anulada: "Anulada" }[c.estado]}</span>
          <span class="hp"><b class="num">${money(c.total)}</b><small>${c.estado === "anulada" ? "" : c.pagado ? esc(dividida(c) ? "Pago dividido" : c.pago || "") + (c.factura_estado === "emitida" ? " · Factura C" : factPend(c) ? " · factura pendiente" : "") : "Sin cobrar"}</small></span></button>
          ${c.estado !== "anulada" && !c.pagado ? `<button class="btn sm solid" data-cobrarc="${c.id}">Cobrar</button>` : ""}${c.estado !== "anulada" ? masBtn(c) : ""}</li>`).join("") || `<li class="muted" style="padding:16px">Todavía no hay comandas hoy.</li>`}</ul>
      <p class="kpinote">Lo cobrado ya está en la Caja como “Venta en el local”. Si anulás una comanda cobrada, la entrada de la Caja se anula y los mochis vuelven al stock.</p>
    </div>`;
    syncMenu();
  }
  function arcaPendHtml() {
    if (!arcaOn()) return "";
    const p = S.comandas.filter(factPend);
    if (!p.length) return "";
    return `<div class="fct-need">${p.length} venta${p.length === 1 ? "" : "s"} con la factura (o nota de crédito) sin emitir · ${money(p.reduce((a, c) => a + c.total, 0))} <button class="btn sm solid" data-arcapend>Emitir pendientes</button></div>`;
  }
  function comandaSheet(id) {
    const c = S.comandas.find((x) => x.id === id); if (!c) return;
    openSheet(`<div class="sh"><h3>Comanda #${c.numero}${c.nombre ? " · " + esc(c.nombre) : ""}</h3><button class="x" data-close aria-label="Cerrar">✕</button></div>
      <p class="muted">${hora(c.created_at)} · cargó ${esc(c.registro)}${c.estado === "anulada" ? ` · anulada por ${esc(c.anulada_por || "")}: ${esc(c.anulada_motivo || "")}` : ""}</p>
      <ul class="tk-lines ro">${(c.items || []).map((i) => `<li><span class="tl-main"><b>${i.qty}× ${esc(i.nombre)}${i.size ? ` <small>${esc(i.size)}</small>` : ""}</b>${i.detalle ? `<span>${esc(i.detalle)}</span>` : ""}${i.nota ? `<em>“${esc(i.nota)}”</em>` : ""}</span><span class="tl-p num">${money(i.subtotal)}</span></li>`).join("")}
        ${c.codigo_monto ? `<li><span class="tl-main"><b>Código ${esc(c.codigo || "")}</b></span><span class="tl-p num">−${money(c.codigo_monto)}</span></li>` : ""}
        ${c.descuento - (c.codigo_monto || 0) > 0 ? `<li><span class="tl-main"><b>Descuento</b></span><span class="tl-p num">−${money(c.descuento - (c.codigo_monto || 0))}</span></li>` : ""}</ul>
      ${c.nota ? `<p class="bnota">“${esc(c.nota)}”</p>` : ""}
      <div class="tk-tot"><span>Total</span><b class="num">${money(c.total)}</b></div>
      ${clubComandaHtml(c)}
      ${factComandaHtml(c)}
      <p>${c.pagado ? `Cobrada · <b>${esc(pagoTxt(c))}</b>${c.paga_con ? ` · pagó con ${money(c.paga_con)}, vuelto ${money(vueltoDe(c))}` : ""}` : c.estado === "anulada" ? "" : "<b>Sin cobrar</b>"}</p>
      ${c.estado === "anulada" ? "" : `<div class="og"><div class="chips">
        ${c.pagado ? "" : `<button data-cobrarc="${c.id}">Cobrar</button>`}
        ${c.pagado ? `<button data-cambpago="${c.id}">Cambiar forma de pago</button>` : ""}
        <button data-reimp="${c.id}">Imprimir comanda</button>
        <button data-reimpcli="${c.id}">Ticket del cliente</button>
        ${c.estado !== "entregada" ? `<button data-est="${c.id}:entregada">Marcar entregado</button>` : `<button data-est="${c.id}:barra">Reabrir</button>`}
      </div></div>
      <details class="anul"><summary>Anular comanda</summary><input class="inp" id="anMot" maxlength="140" placeholder="¿Por qué? (ej. se cargó dos veces)"><button class="btn sm" data-anular="${c.id}">Anular${c.pagado ? " y sacar de la caja" : ""}</button></details>`}`);
  }
  /* ---------- ARCA: factura electrónica C (078 + Edge Function arca-factura) ---------- */
  const arcaOn = () => !!(S.arca && S.arca.activo);
  const arcaDef = () => !(S.arca && S.arca.por_defecto === false);
  const nroCbte = (pto, nro) => `${String(pto || 0).padStart(5, "0")}-${String(nro || 0).padStart(8, "0")}`;
  const factPend = (c) => c.factura_estado === "pendiente" || c.factura_estado === "error" || (c.factura_estado === "emitida" && (c.nc_estado === "pendiente" || c.nc_estado === "error"));
  function factComandaHtml(c) {
    if (c.factura_estado === "emitida" && (c.estado === "anulada" || !c.pagado)) {
      const nc = { emitida: `nota de crédito C ${nroCbte(c.factura_pto, c.nc_nro)} emitida`, pendiente: "falta la nota de crédito", error: "nota de crédito con error: " + (c.nc_error || "") }[c.nc_estado] || "";
      return `<p class="cl-line">Factura C ${nroCbte(c.factura_pto, c.factura_nro)} · ${esc(nc)}${arcaOn() && c.nc_estado && c.nc_estado !== "emitida" ? ` · <button class="linkbtn" data-arcaemit="${c.id}">Emitir nota de crédito</button>` : ""}</p>`;
    }
    if (!c.pagado || c.estado === "anulada") return "";
    if (c.factura_estado == null) return arcaOn() ? `<p class="cl-line">Se cobró con la facturación apagada · <button class="linkbtn" data-fact="${c.id}:1">Facturar esta venta</button></p>` : "";
    const txt = { emitida: `Factura C ${nroCbte(c.factura_pto, c.factura_nro)} · CAE ${c.factura_cae || ""}`, pendiente: "Para facturar (pendiente)", error: "Factura con error: " + (c.factura_error || ""), no: "Sin factura" }[c.factura_estado] || "";
    const emit = arcaOn() && (c.factura_estado === "pendiente" || c.factura_estado === "error") ? ` · <button class="linkbtn" data-arcaemit="${c.id}">${c.factura_estado === "error" ? "Reintentar" : "Emitir factura"}</button>` : "";
    const cambiar = c.factura_estado !== "emitida" ? ` · <button class="linkbtn" data-fact="${c.id}:${c.facturar ? 0 : 1}">${c.facturar ? "Pasar a sin factura" : "Pasar a facturar"}</button>` : "";
    return `<p class="cl-line">${esc(txt)}${emit}${cambiar}</p>`;
  }
  async function arcaFn(body) {
    const { data, error } = await sb.functions.invoke("arca-factura", { body });
    if (error) { let m = error.message; try { const j = await error.context.json(); m = j.error || m; } catch (_) {} throw new Error(m); }
    return data;
  }
  async function recargarComanda(id) {
    const r = await sb.from("comandas").select("*").eq("id", id).maybeSingle();
    if (r.error || !r.data) return null;
    S.comandas = S.comandas.some((x) => x.id === id) ? S.comandas.map((x) => (x.id === id ? r.data : x)) : S.comandas;
    return r.data;
  }
  // emite y devuelve la comanda actualizada; si ARCA no responde, la venta queda pendiente y se reintenta después
  async function emitirFactura(c, silencioso) {
    let err = "";
    try { await Promise.race([arcaFn({ accion: "emitir", id: c.id }), new Promise((_, no) => setTimeout(() => no(new Error("ARCA tardó demasiado")), 20000))]); }
    catch (e) { err = e.message; }
    const n = (await recargarComanda(c.id)) || c;
    const nc = n.factura_estado === "emitida" && n.nc_estado;
    if (err || (nc ? n.nc_estado !== "emitida" : n.factura_estado !== "emitida")) toast(`#${n.numero}: no salió ${nc ? "la nota de crédito" : "la factura"} (${err || n.factura_error || n.nc_error || "sin respuesta"}). Quedó pendiente.`);
    else if (!silencioso) toast(nc ? `#${n.numero}: nota de crédito ${nroCbte(n.factura_pto, n.nc_nro)}` : `#${n.numero}: factura C ${nroCbte(n.factura_pto, n.factura_nro)}`);
    await loadArcaTot().catch(() => {});
    if ($("#sheet").hidden) render();
    return n;
  }
  async function emitirPendientes(b) {
    if (b) { b.disabled = true; b.textContent = "Emitiendo…"; }
    try {
      const r = await arcaFn({ accion: "pendientes" });
      toast(r.total ? `Emitidas ${r.emitidas} de ${r.total}${r.errores.length ? ` · con error: ${r.errores.length} (${r.errores[0].error})` : ""}` : "No hay nada pendiente");
    } catch (e) { toast(e.message); }
    await loadComandas().catch(() => {}); render();
  }
  function clubComandaHtml(c) {
    if (c.phone) return `<p class="cl-line">Setto Club · <b class="num">${ult4(c.phone)}</b> · ${c.sellos ? `sumó ${c.sellos} sello${c.sellos === 1 ? "" : "s"}` : c.estado === "anulada" ? "sin sellos (anulada)" : c.pagado ? "no sumó sello (compra mínima o Club apagado)" : "suma el sello al cobrar"}${waTxt(c)}</p>`;
    if (c.estado === "anulada") return "";
    if (S.falta065) return falta065Html;
    return `<div class="og cl-add"><span class="eyebrow">Setto Club</span><div class="cl-row"><input class="inp" id="cTel" type="tel" inputmode="tel" placeholder="Celular del cliente" maxlength="20" autocomplete="off"><button class="btn sm solid" data-clubc="${c.id}">Sumar</button></div>
      <label class="tg sm"><input type="checkbox" id="cWa"> Me dijo que quiere novedades por WhatsApp</label></div>`;
  }
  function cambiarPagoSheet(id) {
    const c = S.comandas.find((x) => x.id === id); if (!c) return;
    openSheet(`<div class="sh"><h3>#${c.numero} · ¿Cómo pagó?</h3><button class="x" data-close aria-label="Cerrar">✕</button></div>
      <p class="muted">Ahora figura: ${esc(pagoTxt(c) || "—")}. El cambio también se corrige en la Caja.</p>
      <div class="pagos">${PAGOS.map(([k, l]) => `<button data-cpago="${c.id}:${k}" aria-pressed="${l === c.pago}">${l}</button>`).join("")}</div>
      ${c.total > 1 ? `<button class="linkbtn dvtog" data-cdividir="${c.id}">${dividida(c) ? "Cambiar cuánto pagó con cada uno" : "Dividir entre varios métodos"}</button>` : ""}`);
  }

  /* ---------- impresión (ticket interno de 58/80 mm, con el diálogo del navegador) ---------- */
  function ticketComandaHtml(c) {
    return `<div class="pt"><div class="pt-n">#${c.numero}</div>${c.nombre ? `<div class="pt-nom">${esc(c.nombre)}</div>` : ""}<div class="pt-m">${hora(c.created_at)} · ${esc(c.registro)}${c.pagado ? "" : " · SIN COBRAR"}</div>
      <hr>${(c.items || []).map((i) => `<div class="pt-i"><b>${i.qty}× ${esc(i.nombre)}${i.size ? " " + esc(i.size) : ""}</b>${i.detalle ? `<div>${esc(i.detalle)}</div>` : ""}${i.nota ? `<div>» ${esc(i.nota)}</div>` : ""}</div>`).join("")}
      ${c.nota ? `<hr><div class="pt-i">» ${esc(c.nota)}</div>` : ""}<hr></div>`;
  }
  function ticketClienteHtml(c) {
    return `<div class="pt"><div class="pt-logo">SETTO</div><div class="pt-m">${new Date(c.created_at).toLocaleDateString("es-AR", { timeZone: TZ })} ${hora(c.created_at)} · Comanda #${c.numero}</div><hr>
      ${(c.items || []).map((i) => `<div class="pt-r"><span>${i.qty}× ${esc(i.nombre)}${i.size ? " " + esc(i.size) : ""}</span><span>${money(i.subtotal)}</span></div>`).join("")}
      ${c.codigo_monto ? `<div class="pt-r"><span>Código ${esc(c.codigo || "")}</span><span>−${money(c.codigo_monto)}</span></div>` : ""}
      ${c.descuento - (c.codigo_monto || 0) > 0 ? `<div class="pt-r"><span>Descuento</span><span>−${money(c.descuento - (c.codigo_monto || 0))}</span></div>` : ""}<hr>
      <div class="pt-r pt-t"><span>TOTAL</span><span>${money(c.total)}</span></div>${c.pagado ? (dividida(c) ? partesDe(c).map((x) => `<div class="pt-r"><span>${medioTxt(x.medio)}</span><span>${money(x.monto)}</span></div>`).join("") : `<div class="pt-r"><span>${esc(c.pago || "")}</span><span></span></div>`) : ""}
      ${c.paga_con ? `<div class="pt-r"><span>Pagó con</span><span>${money(c.paga_con)}</span></div><div class="pt-r"><span>Vuelto</span><span>${money(vueltoDe(c))}</span></div>` : ""}
      ${c.sellos ? `<hr><div class="pt-m">Setto Club: sumaste ${c.sellos} sello${c.sellos === 1 ? "" : "s"} · ${ult4(c.phone)}</div>` : ""}
      ${fiscalHtml(c)}
      ${qrResenaHtml(c)}
      <hr><div class="pt-m">¡Gracias!</div></div>`;
  }
  // datos de la factura C (RG 4291/4892): emisor, número, CAE y QR de ARCA. Sin CAE el ticket no vale como factura.
  function fiscalHtml(c) {
    const A = S.arca || {};
    if (c.factura_estado !== "emitida" || !c.factura_cae || c.estado === "anulada") return `<hr><div class="pt-m">No válido como factura</div>`;
    const fecha = c.factura_fecha || hoy();
    const datos = { ver: 1, fecha, cuit: Number(A.cuit), ptoVta: c.factura_pto, tipoCmp: c.factura_tipo || 11, nroCmp: Number(c.factura_nro), importe: c.total, moneda: "PES", ctz: 1, tipoDocRec: 99, nroDocRec: 0, tipoCodAut: "E", codAut: Number(c.factura_cae) };
    let svg = "";
    try { const q = window.qrcode(0, "M"); q.addData("https://www.afip.gob.ar/fe/qr/?p=" + btoa(JSON.stringify(datos))); q.make(); svg = q.createSvgTag({ cellSize: 3, margin: 0, scalable: true }); } catch (_) {}
    const f = (iso) => (iso ? String(iso).split("-").reverse().join("/") : "");
    const cuit = String(A.cuit || "").replace(/^(\d{2})(\d{8})(\d)$/, "$1-$2-$3");
    return `<hr><div class="pt-fis"><b>FACTURA C</b> · Cód. 011<br>N° ${nroCbte(c.factura_pto, c.factura_nro)} · ${f(fecha)}<br>
      ${esc(A.razon_social || "")}<br>CUIT ${esc(cuit)} · ${esc(A.condicion || "Responsable Monotributo")}<br>
      ${A.iibb ? `IIBB ${esc(A.iibb)}<br>` : ""}${A.domicilio ? `${esc(A.domicilio)}<br>` : ""}${A.inicio_actividades ? `Inicio de actividades ${esc(f(A.inicio_actividades))}<br>` : ""}
      A consumidor final</div>
      <div class="pt-r"><span>CAE ${esc(c.factura_cae)}</span><span>Vto. ${f(c.factura_cae_vto)}</span></div>
      ${svg ? `<div class="pt-qr">${svg}</div><div class="pt-m">Comprobante autorizado por ARCA</div>` : ""}
      ${A.ambiente !== "prod" ? `<div class="pt-m"><b>PRUEBA (homologación) · sin validez</b></div>` : ""}`;
  }
  // QR para dejar la reseña de esta compra (066). Sin código (falta la migración) o sin cobrar, no va.
  function qrResenaHtml(c) {
    if (!c.resena_code || !c.pagado || c.estado === "anulada" || typeof window.qrcode !== "function") return "";
    const url = `${location.origin}/gracias?local=${encodeURIComponent(c.resena_code)}`;
    let svg = "";
    try { const q = window.qrcode(0, "M"); q.addData(url); q.make(); svg = q.createSvgTag({ cellSize: 3, margin: 0, scalable: true }); } catch (_) { return ""; }
    const regalo = S.club.activo !== false && S.club.sello_resena !== false;
    return `<hr><div class="pt-qr">${svg}</div><div class="pt-m pt-qrt">${regalo ? "¿Primera vez en Setto? Escaneá, dejá tu reseña con un comentario o una foto y te regalamos 1 sello del Club." : "Escaneá y contanos qué tal estuvo."}</div>`;
  }
  function imprimir(c, que) {
    const w = S.print.ancho === 58 ? 58 : 80;
    $("#printPage").textContent = `@page{size:${w}mm auto;margin:0}#print{width:${w}mm}`;
    $("#print").innerHTML = que === "cliente" ? ticketClienteHtml(c) : que === "ambos" ? ticketComandaHtml(c) + `<div class="pt-cut"></div>` + ticketClienteHtml(c) : ticketComandaHtml(c);
    setTimeout(() => { try { window.print(); } catch (_) {} }, 30);
  }
  function cfgSheet() {
    const P = S.print;
    openSheet(`<div class="sh"><h3>Impresión y factura</h3><button class="x" data-close aria-label="Cerrar">✕</button></div>
      <label class="tg"><input type="checkbox" data-pcfg="auto" ${P.auto ? "checked" : ""}> Imprimir la comanda al guardarla</label>
      <label class="tg"><input type="checkbox" data-pcfg="cliente" ${P.cliente ? "checked" : ""}> Imprimir también el ticket del cliente (con precios)</label>
      <div class="og"><span class="eyebrow">Ancho del papel</span><div class="chips">${[58, 80].map((w) => `<button data-pancho="${w}" aria-pressed="${P.ancho === w}">${w} mm</button>`).join("")}</div></div>
      <button class="btn" data-ptest>Imprimir una prueba</button>
      <p class="hintp">Usa la impresora que tenga configurada este dispositivo. Para que salga sin el cuadro de “Imprimir”, en una compu se abre Chrome con <code>--kiosk-printing</code> y la térmica como predeterminada.</p>
      ${arcaCfgHtml()}`);
  }
  function arcaCfgHtml() {
    if (S.falta078) return `<div class="og arcacfg"><span class="eyebrow">Factura electrónica ARCA</span><p class="muted">Para facturar con ARCA falta correr <b>supabase/migrations/078_arca_factura.sql</b> en el SQL Editor de Supabase.</p></div>`;
    const A = S.arca;
    return `<div class="og arcacfg"><span class="eyebrow">Factura electrónica ARCA (para todos los dispositivos)</span>
      <label class="tg"><input type="checkbox" id="aActivo" ${A.activo ? "checked" : ""}> Facturación activada</label>
      <p class="hintp">${A.activo ? "Al cobrar se elige “Facturar” o “Sin factura”, y la factura C sale sola." : "Apagada: se cobra igual que siempre y no se emite ninguna factura."}</p>
      ${A.activo ? `<div class="og"><span class="eyebrow">Al cobrar, por defecto</span><div class="chips">${[[1, "Facturar"], [0, "Sin factura"]].map(([v, l]) => `<button data-adef="${v}" aria-pressed="${!!v === arcaDef()}">${l}</button>`).join("")}</div></div>` : ""}
      <div class="og"><span class="eyebrow">Ambiente</span><div class="chips">${[["homo", "Prueba (homologación)"], ["prod", "Producción"]].map(([v, l]) => `<button data-aamb="${v}" aria-pressed="${(A.ambiente || "homo") === v}">${l}</button>`).join("")}</div></div>
      <label class="f">Punto de venta (web services)<input class="inp num" id="aPto" inputmode="numeric" value="${esc(A.pto_vta || "")}" placeholder="Ej. 3"></label>
      <label class="f">Domicilio comercial<input class="inp" id="aDom" value="${esc(A.domicilio || "")}" maxlength="120"></label>
      <label class="f">Inicio de actividades<input class="inp" id="aIni" type="date" value="${esc(A.inicio_actividades || "")}"></label>
      <label class="f">Ingresos Brutos<input class="inp" id="aIibb" value="${esc(A.iibb || "")}" maxlength="40" placeholder="N° o “Exento”"></label>
      <div class="chips"><button data-aguardar>Guardar datos</button><button data-aprobar>Probar conexión</button></div>
      <p class="hintp">${esc(A.razon_social || "")} · CUIT ${esc(A.cuit || "")} · ${esc(A.condicion || "")}. El certificado de ARCA va como secreto de Supabase, nunca acá.</p></div>`;
  }
  async function guardarArca(cambios) {
    const v = { ...S.arca, ...cambios };
    const r = await sb.from("settings").upsert({ key: "arca", value: v, updated_at: new Date().toISOString() });
    if (r.error) { toast(clean(r.error.message)); return false; }
    S.arca = v; if ("ambiente" in cambios) loadArcaTot().catch(() => {}); return true;
  }

  /* ---------- sumar a alguien al Setto Club a mano (sin compra) ----------
     La ficha se crea en customers (el equipo puede escribirla, schema.sql); los sellos con add_stamps
     y el permiso de WhatsApp/Meta con consentimiento_panel, igual que Panel → Club. Sin migración. */
  let N = null;
  function clubNuevoSheet() {
    N = { card: null, seq: 0 };
    openSheet(`<div class="sh"><h3>Sumar al Setto Club</h3><button class="x" data-close aria-label="Cerrar">✕</button></div>
      <p class="muted">Para anotar a alguien sin que compre ahora. Si compra, poné el celular en la comanda y el sello se suma solo.</p>
      <div class="og lpf"><label class="f">Celular<input id="nTel" type="tel" inputmode="tel" maxlength="20" placeholder="223 347-1277" autocomplete="off"></label>
        <label class="f">Sellos<input id="nSellos" class="num" type="number" min="0" max="20" value="0"></label></div>
      <label class="f">Nombre<input class="inp" id="nNom" maxlength="40" placeholder="Nombre y apellido" autocomplete="off"></label>
      <div id="nCard" class="cl-h"></div>
      <label class="tg sm"><input type="checkbox" id="nWa"> Me dijo que quiere novedades por WhatsApp</label>
      <label class="tg sm"><input type="checkbox" id="nAds"> Me dijo que acepta anuncios de Meta</label>
      <p class="hintp">Tildalo solo si el cliente te dijo que sí: así entra en las campañas.</p>
      <div class="oadd"><button class="btn solid big" data-clubok>Sumar al Club</button></div>`);
    $("#nTel").focus();
  }
  let nT;
  function clubNuevoBuscar() {
    clearTimeout(nT); if (!N) return; N.card = null;
    const tel = ($("#nTel") || {}).value || "", box = $("#nCard");
    if (!telOk(tel)) { if (box) box.textContent = telDig(tel) ? "Seguí escribiendo el número (con característica)." : ""; return; }
    const seq = ++N.seq;
    nT = setTimeout(async () => {
      const r = await sb.rpc("local_club_ver", { p_phone: tel });
      if (!N || seq !== N.seq) return;
      const bx = $("#nCard"); if (!bx) return;
      if (r.error) { bx.textContent = clean(r.error.message); return; }
      N.card = r.data;
      bx.innerHTML = r.data.existe ? `Ya está en el Club: <b>${esc(r.data.nombre || "sin nombre")}</b> · <span class="num">${r.data.sellos}/${r.data.meta || 8}</span> sellos${r.data.whatsapp ? " · recibe novedades ✓" : ""}. Si ponés sellos, se le suman.` : "No está en el Club todavía.";
      const n = $("#nNom"); if (n && !n.value && r.data.nombre) n.value = r.data.nombre;
    }, 300);
  }
  async function clubNuevoGuardar(b) {
    const tel = $("#nTel").value, nom = ($("#nNom").value || "").replace(/\s+/g, " ").trim().slice(0, 40), sellos = Math.max(0, Math.min(20, parseInt($("#nSellos").value, 10) || 0));
    if (!telOk(tel)) { toast("Poné el celular con característica"); return $("#nTel").focus(); }
    const canales = [$("#nWa").checked && "whatsapp", $("#nAds").checked && "meta_ads"].filter(Boolean);
    b.disabled = true; b.textContent = "Guardando…";
    try {
      const k = N && N.card ? N.card : fail(await sb.rpc("local_club_ver", { p_phone: tel }));
      const phone = k.phone; if (!phone) throw new Error("Número de celular inválido");
      if (sellos > 0) fail(await sb.rpc("add_stamps", { p_phone: phone, p_nombre: nom || null, p_delta: sellos, p_motivo: "Local · alta a mano" }));
      else if (!k.existe) fail(await sb.from("customers").insert({ phone, nombre: nom || null, sellos: 0 }));
      else if (nom && nom !== k.nombre) fail(await sb.from("customers").update({ nombre: nom, updated_at: new Date().toISOString() }).eq("phone", phone));
      let extra = "";
      if (canales.length) { const c = fail(await sb.rpc("consentimiento_panel", { p_phone: phone, p_canales: canales })); if ((c.dados_de_baja || []).length) extra = " · se había dado de baja: tiene que escribir ALTA al WhatsApp"; }
      closeSheet(); toast(`${nom || "Cliente"} ${k.existe ? "actualizado" : "sumado"} al Club${sellos ? ` · +${sellos} sello${sellos === 1 ? "" : "s"}` : ""}${extra}`);
    } catch (e) { b.disabled = false; b.textContent = "Sumar al Club"; toast(e.message); }
  }

  /* ---------- reponer: lo que trae el proveedor de facturas ---------- */
  const REPO_LUGAR = "Pelado SAO"; // solo si todavía no hay ningún precio cargado con su lugar
  const REPO_ITEMS = [
    { re: /medialuna/, nombre: "Medialunas", uno: "docena", varios: "docenas" },
    { re: /roll.*canela/, nombre: "Rolls de canela" },
    { re: /monoporcion/, nombre: "Monoporciones" },
  ];
  const sinTilde = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const merma = window.SettoMerma ? window.SettoMerma({ sb, esc, fail, toast, openSheet: (h) => { R = null; openSheet(h); }, closeSheet: () => closeSheet(), needMe: () => needMe(), me: () => S.me, hoy,
    proveedor: () => repoSheet(), hoyListo: () => { if (S.view === "hoy" && $("#sheet").hidden) vHoy(); } }) : null;
  const repoCab = () => `<div class="sh"><h3>Reponer stock</h3><button class="x" data-close aria-label="Cerrar">✕</button></div>${merma ? merma.tabs("prov") : ""}`;
  let R = null; // hoja abierta: { key, items, cuentas, pago, lugar, ult, sending }
  const repoMonto = (x) => Math.round((x.trajo * x.precio) / x.paquete);
  const repoTotal = () => R.items.reduce((a, x) => a + repoMonto(x), 0);
  const repoCambios = () => R.items.some((x) => x.trajo > 0 || x.quedan !== x.hay);
  async function repoSheet() {
    if (!needMe()) return;
    const yo = (R = { key: crypto.randomUUID(), mkey: crypto.randomUUID(), items: [], cargando: true });
    openSheet(`${repoCab()}<p class="muted">Buscando el stock…</p>`);
    try {
      const [ins, precios, stock, cuentas] = (await Promise.all([
        sb.from("costo_insumos").select("id, nombre, paquete").eq("activo", true).eq("unidad", "u").order("created_at"),
        sb.from("costo_precio_actual").select("insumo_id, precio, paquete, lugar"),
        sb.from("caja_stock_items").select("id, legacy_id").like("legacy_id", "insumo:%"),
        sb.from("caja_cuentas").select("id, nombre, activa, por_cobrar, orden").order("orden"),
      ])).map(fail);
      const items = REPO_ITEMS.map((d) => {
        const i = ins.find((x) => d.re.test(sinTilde(x.nombre))); if (!i) return null;
        const p = precios.find((x) => x.insumo_id === i.id) || {}, st = stock.find((x) => x.legacy_id === "insumo:" + i.id);
        return { ...d, insumo: i.id, item: st ? st.id : null, paquete: Number(p.paquete || i.paquete) || 1, precio: Math.round(Number(p.precio) || 0), lugar: p.lugar || "", hay: 0, trajo: 0 };
      }).filter(Boolean);
      const ids = items.map((x) => x.item).filter(Boolean);
      const [act, ult] = ids.length ? (await Promise.all([
        sb.from("caja_stock_actual").select("id, cafe, produ, actualizado").in("id", ids),
        sb.from("caja_stock_mov").select("item_id, delta, registro, created_at").in("item_id", ids).eq("estado", "activo").eq("motivo", "produccion").gt("delta", 0).gte("created_at", hoy() + "T00:00:00-03:00").order("created_at"),
      ])).map(fail) : [[], []];
      if (R !== yo) return; // cerró o abrió otra hoja mientras cargaba
      items.forEach((x) => { const a = act.find((y) => y.id === x.item); x.hay = a ? Number(a.cafe) + Number(a.produ) : 0; x.contado = !!(a && a.actualizado); x.quedan = x.hay; });
      const lugs = items.map((x) => x.lugar).filter(Boolean), veces = (l) => lugs.filter((y) => y === l).length;
      const cts = cuentas.filter((c) => c.activa && !c.por_cobrar), pagos = [...cts.map((c) => ["caja:" + c.id, "Caja · " + c.nombre]), ...S.socios.map((s) => ["socio:" + s.id, s.nombre + " (de su bolsillo)"]), ["sin", "Ya cargué el gasto"]];
      const guardado = ls.get("setto-local-repo-pago", "caja:efectivo");
      Object.assign(R, { cargando: false, items, pagos, pago: pagos.some(([k]) => k === guardado && k !== "sin") ? guardado : pagos[0][0], lugar: lugs.sort((a, b) => veces(b) - veces(a))[0] || REPO_LUGAR,
        ult: ult.map((m) => ({ ...m, nombre: (items.find((x) => x.item === m.item_id) || {}).nombre })) });
      drawRepo();
    } catch (e) { if (R === yo) { closeSheet(); toast(e.message); } }
  }
  function repoPie(x) {
    if (x.quedan < 0) return `<b class="sc">Figura en ${x.quedan}: poné cuántas hay de verdad</b>`;
    const doc = x.uno && x.trajo && (x.trajo * 2) % x.paquete === 0 ? `${String(Math.round((x.trajo / x.paquete) * 100) / 100).replace(".", ",")} ${x.trajo === x.paquete ? x.uno : x.varios} · ` : "";
    return x.trajo ? `${doc}<b>${money(repoMonto(x))}</b> · ahora hay <b class="num">${x.quedan + x.trajo}</b>` : x.quedan > x.hay ? `Se corrige el stock: había ${x.hay}, quedan <b class="num">${x.quedan}</b>` : x.contado || x.quedan < x.hay ? "" : "Todavía sin contar en el stock";
  }
  // figuraban más de los que quedan: ¿se tiraron o estaba mal contado?
  function repoFalta(x, i) {
    if (!merma || x.quedan < 0 || x.quedan >= x.hay) return "";
    const n = x.hay - x.quedan, p = x.precio / x.paquete;
    return `<span>${n === 1 ? "Falta 1" : `Faltan ${n}`} de ${x.hay}:</span><span class="wm-lug">${[[1, `${n === 1 ? "Se tiró" : "Se tiraron"}${p > 0 ? ` · ${money(n * p)}` : ""}`], [0, "Estaba mal contado"]].map(([v, l]) => `<button type="button" data-rtira="${i}:${v}" aria-pressed="${x.tiro === !!v}">${l}</button>`).join("")}</span>`;
  }
  const repoMal = () => R.sending || !repoCambios() || R.items.some((x) => x.quedan < 0) || (R.pago !== "sin" && R.items.some((x) => x.trajo > 0 && !(x.precio > 0))) || repoDuda();
  const repoDuda = () => !!merma && R.items.some((x) => x.quedan >= 0 && x.quedan < x.hay && x.tiro == null);
  function repoBoton() { const t = repoTotal(), hay = R.items.some((x) => x.trajo > 0); return R.sending ? "Guardando…" : repoDuda() ? "Elegí si se tiraron" : !hay && R.items.some((x) => x.tiro && x.quedan < x.hay) ? "Anotar merma" : !hay ? (repoCambios() ? "Guardar conteo" : "Anotá lo que trajo") : R.pago === "sin" ? "Guardar en el stock" : `Guardar · <span class="num">${money(t)}</span>`; }
  function repoRefresh() {
    R.items.forEach((x, i) => { const p = $(`#sheet [data-rpie="${i}"]`); if (p) p.innerHTML = repoPie(x); const f = $(`#sheet [data-rfalta="${i}"]`); if (f) f.innerHTML = repoFalta(x, i); });
    const b = $("#sheet [data-repook]"); if (b) { b.innerHTML = repoBoton(); b.disabled = repoMal(); }
  }
  function drawRepo() {
    openSheet(`${repoCab()}
      <p class="muted">Lo que trajo ${esc(R.lugar)}. Si tiraste o faltan, corregí “Quedaban”.</p>
      ${R.ult.length ? `<p class="rpya">Hoy ya se cargó: ${R.ult.map((m) => `${m.delta} ${esc(m.nombre.toLowerCase())} (${esc(m.registro)}, ${hora(m.created_at)})`).join(" · ")}</p>` : ""}
      ${R.items.length ? R.items.map((x, i) => `<div class="rp"><b class="rpn">${x.nombre}</b><div class="rpf">
        <label class="f">Quedaban<input class="inp num" data-rq="${i}" inputmode="numeric" value="${x.quedan}" autocomplete="off"></label>
        <div class="f"><span>Trajo</span><span class="stepper big"><button data-rn="${i}:-1" aria-label="${x.nombre}: sacar ${x.paquete}">−</button><input class="num" data-rt="${i}" inputmode="numeric" value="${x.trajo}" aria-label="Cuántas ${x.nombre.toLowerCase()} trajo" autocomplete="off"><button data-rn="${i}:1" aria-label="${x.nombre}: sumar ${x.paquete}">+</button></span></div>
        <label class="f">$ por ${x.uno || "unidad"}<input class="inp num" data-rp="${i}" inputmode="numeric" value="${x.precio || ""}" placeholder="$" autocomplete="off"></label></div>
        <p class="rpp" data-rpie="${i}">${repoPie(x)}</p><div class="rpt" data-rfalta="${i}">${repoFalta(x, i)}</div></div>`).join("") : `<p class="muted">No encontré medialunas, rolls ni monoporciones entre los insumos de la Caja.</p>`}
      <div class="og"><span class="eyebrow">¿Con qué se pagó?</span><div class="chips">${R.pagos.map(([k, l]) => `<button data-rpago="${esc(k)}" aria-pressed="${k === R.pago}">${esc(l)}</button>`).join("")}</div></div>
      <button class="btn solid big wide" data-repook ${repoMal() ? "disabled" : ""}>${repoBoton()}</button>
      <p class="hintp" id="rpHint">${repoHint()}</p>`);
  }
  const repoHint = () => (R.pago === "sin" ? "Suma al stock sin crear otro gasto en la Caja." : "Suma al stock y carga el gasto en la Caja. No lo cargues de nuevo allá.");
  async function repoGuardar() {
    if (!R || R.cargando || repoMal() || !needMe()) return;
    const yo = R; R.sending = true; repoRefresh();
    try {
      // lo que se tiró va a la merma (mkey: si se reintenta no se anota dos veces) y también sale del stock
      const tir = merma ? R.items.filter((x) => x.item && x.tiro && x.quedan >= 0 && x.quedan < x.hay) : [];
      if (tir.length) {
        fail(await sb.rpc("merma_cargar", { p_key: R.mkey, p_motivo: "vencido", p_nota: null, p_por: S.me, p_lineas: tir.map((x) => ({ tipo: "insumo", ref: x.insumo, cantidad: x.hay - x.quedan })) }));
        tir.forEach((x) => { x.hay = x.quedan; }); R.mkey = crypto.randomUUID(); merma.invalidar();
      }
      // después lo que quedaba (conteo) y por último lo que entró; si algo falla y se reintenta, el conteo no se repite y la compra tampoco (key)
      for (const x of R.items) if (x.item && x.quedan !== x.hay) { fail(await sb.rpc("caja_stock_contar", { p_item: x.item, p_lugar: "cafe", p_cant: x.quedan, p_registro: S.me })); x.hay = x.quedan; }
      const l = R.items.filter((x) => x.trajo > 0);
      if (l.length) {
        const datos = { key: R.key, fecha: hoy(), lugar: R.lugar, lineas: l.map((x) => ({ insumo: x.insumo, nombre: x.nombre, paquetes: Math.round((x.trajo / x.paquete) * 100) / 100, paquete: x.paquete, precio: x.precio || null })) };
        if (R.pago === "sin") datos.sin_gasto = true;
        else { const [t, id] = [R.pago.slice(0, R.pago.indexOf(":")), R.pago.slice(R.pago.indexOf(":") + 1)]; datos.total = repoTotal(); datos[t === "caja" ? "cuenta_id" : "socio_id"] = id; }
        fail(await sb.rpc("caja_compra_cargar", { p_datos: datos, p_por: S.me }));
        if (R === yo && R.pago !== "sin") ls.set("setto-local-repo-pago", R.pago);
        G.at = 0; // el costo de hoy puede haber cambiado
      }
      if (R === yo) closeSheet();
      toast(l.length ? `Stock: ${l.map((x) => `${x.nombre.toLowerCase()} ${x.quedan + x.trajo}`).join(" · ")}` : tir.length ? "Merma anotada" : "Conteo guardado", 4000);
    } catch (e) { yo.sending = false; if (R === yo) repoRefresh(); toast(e.message, 4000); }
  }

  /* ---------- MEMBRESÍAS (migración 080): alta cobrada, saldo y uso en el mostrador ----------
     Sin QR ni tarjeta: se busca al miembro por nombre o celular y se toca "Usar 1". La base valida saldo, fechas y cupo. */
  const M = { cfg: null, miembros: [], ocupados: 0, q: "", cargado: false, falta080: false, error: "", env: null, envDia: 0, falta081: false, cancelYo: new Set() };
  let MA = null; // hoja de alta
  const es080 = (m) => /membresia/i.test(m || "") && /does not exist|no existe|schema cache|Could not find/i.test(m || "");
  const fechaCorta = (d) => { if (!d) return ""; const [y, m, dd] = String(d).slice(0, 10).split("-").map(Number); return ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"][new Date(Date.UTC(y, m - 1, dd, 12)).getUTCDay()] + ` ${dd}/${m}`; };
  const linkMembresia = (m) => location.origin + "/membresia.html?m=" + encodeURIComponent(m.token);
  const planesM = () => ((M.cfg || {}).planes || []);
  /* Por renovar: la última membresía de cada celular, sin otra ya cargada para después, con 2 combos o menos,
     que vence en 2 días o menos, o que terminó hace una semana o menos. */
  const diasA = (d) => { const [y, m, dd] = String(d).slice(0, 10).split("-").map(Number), [a, b, c] = hoy().split("-").map(Number); return Math.round((Date.UTC(y, m - 1, dd) - Date.UTC(a, b - 1, c)) / 864e5); };
  function porRenovar() {
    const ult = new Map();
    const k = (m) => String(m.hasta) + "|" + String(m.created_at || "");
    for (const m of M.miembros) { const u = ult.get(m.phone); if (!u || k(m) > k(u)) ult.set(m.phone, m); }
    const out = [];
    for (const m of ult.values()) {
      if (m.por_empezar) continue; // ya renovó: la próxima está cargada
      const d = diasA(m.hasta);
      let por = "";
      if (m.vencida) { if (d >= -7) por = d === -1 ? "Venció ayer" : `Venció el ${fechaCorta(m.hasta)}`; }
      else if (m.saldo <= 0) por = "Se le terminaron los combos";
      else if (d <= 2) por = d === 0 ? `Vence hoy · le ${m.saldo === 1 ? "queda" : "quedan"} ${m.saldo}` : d === 1 ? `Vence mañana · le ${m.saldo === 1 ? "queda" : "quedan"} ${m.saldo}` : `Vence el ${fechaCorta(m.hasta)} · le quedan ${m.saldo}`;
      else if (m.saldo <= 2) por = `Le ${m.saldo === 1 ? "queda 1 combo" : "quedan 2 combos"}`;
      if (por) out.push({ m, por, urg: m.vencida || m.saldo <= 0 ? 0 : 1 });
    }
    return out.sort((a, b) => a.urg - b.urg || String(a.m.hasta).localeCompare(String(b.m.hasta)));
  }
  function renBadge() {
    const n = $('[data-n="mren"]'); if (!n) return;
    const k = porRenovar().length; n.textContent = "↻ " + k; n.hidden = !k; n.title = `${k} membresía${k === 1 ? "" : "s"} para renovar`;
  }
  function renovarHtml() {
    const r = porRenovar(); if (!r.length) return "";
    return `<section class="mren"><h2 class="h2">Para renovar <span class="n">${r.length}</span></h2>
      <p class="hintp">Ofreceles renovar cuando pasen o mandales un WhatsApp. Si renuevan antes de que venza, la nueva arranca al terminar la actual.</p>
      <ul class="mren-l">${r.map(({ m, por }) => {
        const nom = String(m.nombre || "").split(" ")[0] || "";
        const txt = m.vencida || m.saldo <= 0
          ? `Hola ${nom}! Se terminó tu membresía ${m.plan_nombre} de Setto. ¿Querés renovarla? Podés pasar por el local o contestarnos por acá.`
          : `Hola ${nom}! Tu membresía ${m.plan_nombre} de Setto está por terminar (${por.toLowerCase()}). ¿Querés renovarla? La nueva arranca cuando termine esta.`;
        return `<li><button class="linkbtn mren-nom" data-mdet="${m.id}">${esc(m.nombre || "Sin nombre")}</button><span class="mren-por">${esc(por)}</span>
          <span class="mren-acc"><a class="btn sm" href="https://wa.me/${esc(m.phone)}?text=${encodeURIComponent(txt)}" target="_blank" rel="noopener">WhatsApp</a><button class="btn sm solid" data-mrenov="${m.id}">Renovar</button></span></li>`;
      }).join("")}</ul></section>`;
  }
  const envCfg = () => ((M.cfg || {}).envios || {});
  function horasOpts(sel) {
    const e = envCfg(), [h1, m1] = String(e.desde || "09:00").split(":").map(Number), [h2, m2] = String(e.hasta || "18:00").split(":").map(Number), out = [];
    for (let t = h1 * 60 + m1; t + 15 <= h2 * 60 + m2; t += 15) out.push(`${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`);
    return `<option value="">Sin horario fijo</option>` + out.map((h) => `<option ${h === sel ? "selected" : ""}>${h}</option>`).join("");
  }
  async function loadMembresias() {
    const r = await sb.rpc("membresia_lista");
    if (r.error) { if (es080(r.error.message)) M.falta080 = true; else M.error = clean(r.error.message); }
    else { M.falta080 = false; M.error = ""; M.cfg = r.data.cfg || {}; M.miembros = r.data.miembros || []; M.ocupados = r.data.ocupados || 0; }
    await loadEnvios();
    M.cargado = true;
    renBadge();
    const k = porRenovar().length, dia = hoy();
    if (k && ls.get("setto-mren-dia", "") !== dia) { ls.set("setto-mren-dia", dia); setTimeout(() => toast(`↻ ${k} membresía${k === 1 ? "" : "s"} para renovar · mirá la pestaña Membresías`, 8000), 1500); }
  }
  const diaMas = (n) => { const [y, m, d] = hoy().split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n, 12)).toISOString().slice(0, 10); };
  async function loadEnvios() {
    if (M.falta080) return;
    const r = await sb.rpc("membresia_envios", { p_dia: diaMas(M.envDia) });
    if (r.error) { if (/membresia_envios/.test(r.error.message || "")) M.falta081 = true; M.env = null; return; }
    M.falta081 = false;
    const previo = M.env, antes = new Map(((previo || {}).pedidos || []).map((p) => [p.id, p.estado]));
    M.env = r.data;
    // avisos en el Local (en cualquier pestaña): pedido nuevo o cancelado por el cliente, del día que se está mirando
    if (previo && previo.dia === M.env.dia) {
      const cuando = M.envDia === 0 ? "" : " para mañana", quien = (p) => (p.nombre || "").split(" ")[0] || "Un miembro";
      const nuevos = M.env.pedidos.filter((p) => p.estado === "pendiente" && !antes.has(p.id));
      const cancel = M.env.pedidos.filter((p) => p.estado === "cancelado" && antes.get(p.id) === "pendiente" && !M.cancelYo.has(p.id));
      if (nuevos.length) { ding(); toast(nuevos.length === 1 ? `☕ ${quien(nuevos[0])} pidió ${nuevos[0].cantidad} combo${nuevos[0].cantidad === 1 ? "" : "s"}${cuando} a las ${nuevos[0].hora}` : `☕ ${nuevos.length} pedidos de membresía nuevos${cuando}`, 8000); }
      if (cancel.length) { ding(); setTimeout(ding, 250); toast(cancel.length === 1 ? `❌ ${quien(cancel[0])} canceló su pedido${cuando} de las ${cancel[0].hora}` : `❌ ${cancel.length} pedidos de membresía cancelados${cuando}`, 10000); }
    }
    const n = $('[data-n="membresias"]'), pend = M.envDia === 0 ? M.env.pedidos.filter((p) => p.estado === "pendiente").reduce((a, p) => a + p.cantidad, 0) : 0;
    if (n && M.envDia === 0) { n.textContent = pend; n.hidden = !pend; n.title = `${pend} combo${pend === 1 ? "" : "s"} para enviar hoy`; }
  }
  let envT;
  function envReload() { clearTimeout(envT); envT = setTimeout(async () => { await loadMembresias(); if (S.view === "membresias" && $("#sheet").hidden) vMembresias(); }, 300); }
  function enviosHtml() {
    if (M.falta081) return `<p class="muted">Para los pedidos con envío falta correr <b>supabase/migrations/081_membresia_envios.sql</b> en el SQL Editor de Supabase.</p>`;
    if (!M.env) return "";
    const ps = M.env.pedidos || [], vivos = ps.filter((p) => p.estado !== "cancelado");
    const horas = [...new Set(vivos.map((p) => p.hora))].sort();
    const pend = vivos.filter((p) => p.estado === "pendiente").reduce((a, p) => a + p.cantidad, 0);
    const ahora = new Date().toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
    return `<section class="mbe"><div class="mbe-top"><h2>Envíos</h2><div class="chips">${[0, 1].map((n) => `<button data-menvdia="${n}" aria-pressed="${M.envDia === n}">${n ? "Mañana" : "Hoy"}</button>`).join("")}</div>
        <span class="muted">${pend ? `${pend} combo${pend === 1 ? "" : "s"} por llevar` : vivos.length ? "Todo entregado ✓" : "Sin pedidos"}</span></div>
      ${horas.length ? horas.map((h) => { const fr = vivos.filter((p) => p.hora === h), tarde = M.envDia === 0 && h <= ahora && fr.some((p) => p.estado === "pendiente");
        return `<div class="mbe-fr${tarde ? " tarde" : ""}"><b class="mbe-h num">${esc(h)}</b><div class="mbe-list">${fr.map((p) => `<article class="mbe-p${p.estado === "entregado" ? " ok" : ""}">
          <div class="mbe-d"><b>${p.cantidad} × ${esc(p.bebida)}</b> <span>+ medialuna</span><br><span class="mbe-n">${esc(p.nombre || "")} · ${esc(p.direccion)}</span>${p.nota ? `<em>“${esc(p.nota)}”</em>` : ""}</div>
          <div class="mbe-b"><button class="btn sm ${p.estado === "entregado" ? "" : "solid"}" data-mentregar="${p.id}">${p.estado === "entregado" ? "Entregado ✓" : "Entregar"}</button>${p.estado === "pendiente" ? `<button class="linkbtn" data-mpcancel="${p.id}">Cancelar</button>` : ""}</div></article>`).join("")}</div></div>`; }).join("")
        : `<p class="muted">${M.envDia ? "Todavía no hay pedidos para mañana." : "Todavía no hay pedidos con envío para hoy."}</p>`}
    </section>`;
  }
  const mPone = (m) => { M.miembros = M.miembros.some((x) => x.id === m.id) ? M.miembros.map((x) => (x.id === m.id ? m : x)) : [...M.miembros, m]; };
  function mEstado(m) {
    if (m.por_empezar) return `<span class="tag">Arranca ${esc(fechaCorta(m.desde))}</span>`;
    if (m.vencida) return `<span class="tag sc">Venció ${esc(fechaCorta(m.hasta))}</span>`;
    return `<span class="muted">Vence ${esc(fechaCorta(m.hasta))}</span>`;
  }
  function mCard(m) {
    const puede = m.vigente && m.saldo > 0;
    return `<article class="bc mb${puede ? "" : " mb-off"}">
      <button class="bh" data-mdet="${m.id}" title="Ver detalle"><span class="bnom">${esc(m.nombre || "Sin nombre")}</span><span class="bt">${ult4(m.phone)}</span></button>
      <div class="mb-saldo"><b class="num">${m.saldo}</b><span>de ${m.combos} combos · ${esc(m.plan_nombre)}</span></div>
      ${puntos(m.saldo, m.combos).replace('class="cl-dots"', 'class="cl-dots mb-dots"')}
      <div class="mb-info">${mEstado(m)}${m.hoy ? `<span class="tag ok">Hoy usó ${m.hoy}</span>` : ""}</div>
      <div class="bf">${puede ? `<button class="btn solid big" data-musar="${m.id}:1">Usar 1</button>${m.saldo >= 2 ? `<button class="btn big" data-musar="${m.id}:2">Usar 2</button>` : ""}` : `<span class="muted">${m.vencida ? "Ya no se puede usar" : m.por_empezar ? "Todavía no arrancó" : "Sin saldo"}</span>`}</div>
    </article>`;
  }
  function vMembresias() {
    const v = $("#view");
    if (!M.cargado) { v.innerHTML = `<div class="wrap hoy"><p class="muted">Cargando membresías…</p></div>`; loadMembresias().then(() => { if (S.view === "membresias") vMembresias(); }); return; }
    if (M.falta080) { v.innerHTML = `<div class="wrap hoy"><h1 class="h1">Membresías</h1><p>Para usar las membresías falta correr <b>supabase/migrations/080_membresias.sql</b> en el SQL Editor de Supabase.</p></div>`; return; }
    const q = M.q.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""), qd = telDig(M.q);
    // una membresía sin combos que ya tiene su renovación cargada no se muestra (queda la nueva)
    const renovada = (m) => !m.vigente || m.saldo > 0 ? false : M.miembros.some((x) => x.phone === m.phone && x.id !== m.id && String(x.created_at || "") > String(m.created_at || ""));
    const lista = M.miembros.filter((m) => !renovada(m)).filter((m) => !q || String(m.nombre || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").includes(q) || (qd.length >= 3 && String(m.phone).includes(qd)));
    const orden = (m) => (m.vigente ? 0 : m.por_empezar ? 1 : 2);
    lista.sort((a, b) => orden(a) - orden(b) || String(a.nombre || "").localeCompare(String(b.nombre || "")));
    const cupo = Number((M.cfg || {}).cupo) || 0, hoyUsos = M.miembros.reduce((a, m) => a + (m.hoy || 0), 0);
    v.innerHTML = `<div class="wrap hoy mbs">
      <div class="mbs-top"><h1 class="h1">Membresías</h1><span class="sp"></span><button class="btn sm" data-mcfg>Planes y cupo</button><button class="btn solid" data-mnew ${M.cfg && M.cfg.activo === false ? "disabled" : ""}>＋ Nueva membresía</button></div>
      <div class="kp"><div><span>Miembros</span><b class="num">${M.ocupados}${cupo ? `<small> / ${cupo}</small>` : ""}</b><small>${cupo ? (M.ocupados >= cupo ? "cupo completo" : `${cupo - M.ocupados} lugares libres`) : "sin cupo"}</small></div>
        <div><span>Usados hoy en el local</span><b class="num">${hoyUsos}</b></div>
        ${planesM().map((p) => `<div><span>${esc(p.nombre)}</span><b class="num">${money(p.precio)}</b><small>${p.combos} combos · ${p.dias} días</small></div>`).join("")}</div>
      ${M.error ? `<p class="err">${esc(M.error)}</p>` : ""}
      ${M.cfg && M.cfg.activo === false ? `<p class="muted">Las membresías están apagadas en “Planes y cupo”: no se pueden dar de alta nuevas.</p>` : ""}
      ${enviosHtml()}
      ${renovarHtml()}
      <input class="inp mbs-q" id="mQ" type="search" placeholder="Buscar por nombre o celular" value="${esc(M.q)}" autocomplete="off">
      <div class="mbs-grid">${lista.map(mCard).join("") || `<p class="muted">${M.miembros.length ? "No encontré a nadie con eso." : "Todavía no hay miembros. Tocá “＋ Nueva membresía”."}</p>`}</div>
      <p class="kpinote">El alta entra a la Caja como “Venta en el local”. Cada combo usado queda anotado con quién lo descontó. Un uso cargado por error se deshace desde el detalle del miembro (solo el mismo día).</p>
    </div>`;
  }
  function mRedrawGrid() { const pos = ($("#mQ") || {}).selectionStart; vMembresias(); const i = $("#mQ"); if (i && document.activeElement !== i && pos != null) { i.focus(); try { i.setSelectionRange(pos, pos); } catch (_) {} } }
  async function mUsar(id, n, b) {
    if (!needMe()) return;
    b.disabled = true;
    try {
      const m = fail(await sb.rpc("membresia_usar", { p_id: id, p_cantidad: n, p_quien: S.me }));
      mPone(m); renBadge();
      const ofrecer = m.saldo <= 2 && !M.miembros.some((x) => x.phone === m.phone && x.id !== m.id && String(x.hasta) > String(m.hasta));
      toast(`${m.nombre || "Miembro"}: ${n} combo${n === 1 ? "" : "s"} · le ${m.saldo === 1 ? "queda" : "quedan"} ${m.saldo}${ofrecer ? " · ofrecele renovar" : ""}`, ofrecer ? 6000 : 2600);
    } catch (e) { toast(e.message); }
    if (S.view === "membresias") vMembresias();
    if (!$("#sheet").hidden && $("#sheet").dataset.mid === id) mDetalleSheet(id);
  }
  function mQr(url) {
    if (typeof window.qrcode !== "function") return "";
    try { const q = window.qrcode(0, "M"); q.addData(url); q.make(); return `<div class="mqr" role="img" aria-label="Código QR del link de su membresía">${q.createSvgTag({ cellSize: 4, margin: 2, scalable: true })}</div>`; } catch (_) { return ""; }
  }
  function mDetalleSheet(id) {
    const m = M.miembros.find((x) => x.id === id); if (!m) return;
    const usos = (m.usos || []).slice(0, 12), link = linkMembresia(m);
    const waTxt = `Hola ${String(m.nombre || "").split(" ")[0]}! Acá ves tu membresía ${m.plan_nombre} de Setto, con los combos que te quedan: ${link}`;
    openSheet(`<div class="sh"><h3>${esc(m.nombre || "Miembro")}</h3><button class="x" data-close aria-label="Cerrar">✕</button></div>
      <p><b>${esc(m.plan_nombre)}</b> · celular ${ult4(m.phone)} · le ${m.saldo === 1 ? "queda" : "quedan"} <b class="num">${m.saldo}</b> de ${m.combos}<br><span class="muted">Del ${esc(fechaCorta(m.desde))} al ${esc(fechaCorta(m.hasta))}${m.pausas ? " · ya usó la pausa" : ""}</span></p>
      ${m.vigente && m.saldo > 0 ? `<div class="oadd sz"><button class="btn solid" data-musar="${m.id}:1"><b>Usar 1</b></button><button class="btn" data-musar="${m.id}:2" ${m.saldo < 2 ? "disabled" : ""}><b>Usar 2</b></button></div>` : ""}
      <div class="og"><span class="eyebrow">Link de su membresía</span>
        ${mQr(link)}
        <div class="chips"><button data-mcopy="${esc(link)}">Copiar link</button><a class="btn" href="https://wa.me/${esc(m.phone)}?text=${encodeURIComponent(waTxt)}" target="_blank" rel="noopener">Mandárselo por WhatsApp</a></div>
        <p class="hintp">Que escanee el QR con la cámara: se abre su membresía y queda guardada en ese celu. Ahí ve su saldo, el vencimiento y cada combo que usó.</p></div>
      ${M.falta081 ? "" : `<div class="og"><span class="eyebrow">Envíos</span><div class="og lpf"><label class="f">Dirección<input class="inp" id="mdDir" maxlength="120" value="${esc(m.direccion || "")}" placeholder="Calle, número y local"></label>
        <label class="f">Horario habitual<select class="inp" id="mdHor">${horasOpts(m.horario || "")}</select></label></div><button class="btn sm" data-mdatos="${m.id}">Guardar dirección y horario</button></div>`}
      <div class="og"><span class="eyebrow">Usos</span>${usos.length ? `<ul class="mb-usos">${usos.map((u) => `<li class="${u.deshecho ? "anul" : ""}"><span class="num">${new Date(u.at).toLocaleString("es-AR", { timeZone: TZ, day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}</span><b class="num">${u.cantidad}</b><span>${u.canal === "envio" ? "Envío" : "Mostrador"} · ${esc(u.quien)}${u.deshecho ? " · deshecho" : ""}</span>${!u.deshecho && new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(u.at)) === hoy() ? `<button class="linkbtn" data-mdesh="${u.id}">Deshacer</button>` : ""}</li>`).join("")}</ul>` : `<p class="muted">Todavía no usó ningún combo.</p>`}</div>
      ${!m.pausas && !m.vencida ? `<div class="og"><span class="eyebrow">Pausa (una por membresía)</span><div class="chips">${[1, 2, 3, 5, 7].map((d) => `<button data-mpausa="${m.id}:${d}">${d} día${d === 1 ? "" : "s"}</button>`).join("")}</div><p class="hintp">Corre el vencimiento esos días (vacaciones, enfermedad).</p></div>` : ""}
      ${!m.usados ? `<div class="og"><span class="eyebrow">¿Se cargó por error?</span><input class="inp" id="mAnMot" maxlength="140" placeholder="Por qué se anula"><button class="linkbtn" data-manul="${m.id}">Anular membresía y su cobro</button></div>` : ""}`);
    $("#sheet").dataset.mid = id;
  }
  function mAltaSheet(de) {
    if (!needMe()) return;
    const pl = planesM(); if (!pl.length) return toast("No hay planes cargados");
    if (de) { MA = { tel: de.phone, nombre: de.nombre || "", dir: de.direccion || "", hor: de.horario || "", plan: pl.some((x) => x.id === de.plan) ? de.plan : pl[0].id, pago: ls.get("setto-local-pago", "efectivo"), card: null, seq: 0, sending: false }; drawMAlta(); mAltaBuscar(); return; }
    MA = { tel: "", nombre: "", dir: "", hor: "", plan: pl[0].id, pago: ls.get("setto-local-pago", "efectivo"), card: null, seq: 0, sending: false };
    drawMAlta(); const i = $("#maTel"); if (i) i.focus();
  }
  function drawMAlta() {
    const p = planesM().find((x) => x.id === MA.plan) || planesM()[0];
    const cupo = Number((M.cfg || {}).cupo) || 0, renueva = MA.card && MA.card.renueva;
    openSheet(`<div class="sh"><h3>Nueva membresía</h3><button class="x" data-close aria-label="Cerrar">✕</button></div>
      <label class="f">Celular<input class="inp" id="maTel" type="tel" inputmode="tel" maxlength="20" placeholder="223 347-1277" autocomplete="off" value="${esc(MA.tel)}"></label>
      <label class="f">Nombre<input class="inp" id="maNom" maxlength="40" placeholder="Nombre y apellido" autocomplete="off" value="${esc(MA.nombre)}"></label>
      <div class="og lpf"><label class="f">Dirección para envíos<input class="inp" id="maDir" maxlength="120" placeholder="Calle, número y local (opcional)" autocomplete="off" value="${esc(MA.dir)}"></label>
        <label class="f">Horario habitual<select class="inp" id="maHor">${horasOpts(MA.hor)}</select></label></div>
      <div id="maInfo" class="cl-h">${MA.card ? esc(MA.card.txt) : ""}</div>
      <div class="og"><span class="eyebrow">Plan</span><div class="chips">${planesM().map((x) => `<button data-mplan="${esc(x.id)}" aria-pressed="${x.id === p.id}">${esc(x.nombre)} · ${money(x.precio)}</button>`).join("")}</div>
        <p class="hintp">${p.combos} combos para usar en ${p.dias} días${p.detalle ? ` (${esc(p.detalle)})` : ""}. ${esc((M.cfg || {}).combo || "")}</p></div>
      <div class="og"><span class="eyebrow">¿Cómo paga?</span><div class="pagos">${PAGOS.map(([k, l]) => `<button data-mpago="${k}" aria-pressed="${k === MA.pago}">${l}</button>`).join("")}</div></div>
      ${!renueva && cupo && M.ocupados >= cupo ? `<p class="err">Cupo completo (${M.ocupados}/${cupo}). Solo se puede renovar a alguien que ya es miembro.</p>` : ""}
      <button class="btn solid big wide" data-maltaok ${MA.sending ? "disabled" : ""}>${MA.sending ? "Guardando…" : `Cobrar ${money(p.precio)} y activar`}</button>
      <p class="hintp">Se cobra como una venta del local (Caja${arcaOn() ? " y factura" : ""}). ${renueva ? "Como ya tiene una vigente, la nueva arranca cuando vence la actual." : "Arranca hoy."}</p>`);
  }
  let maT;
  function mAltaBuscar() {
    clearTimeout(maT); if (!MA) return; MA.card = null;
    const box = $("#maInfo"); if (box) box.textContent = "";
    if (!telOk(MA.tel)) return;
    const seq = ++MA.seq, tel = MA.tel;
    maT = setTimeout(async () => {
      const r = await sb.rpc("local_club_ver", { p_phone: tel });
      if (!MA || seq !== MA.seq || r.error) return;
      const act = M.miembros.find((m) => m.phone === r.data.phone && !m.vencida);
      MA.card = { renueva: !!act, txt: act ? `Ya es miembro: ${act.plan_nombre}, le quedan ${act.saldo} hasta el ${fechaCorta(act.hasta)}.` : r.data.existe ? `Está en el Club como ${r.data.nombre || "sin nombre"}.` : "" };
      if (!MA.nombre && (r.data.nombre || (act && act.nombre))) { MA.nombre = (act && act.nombre) || r.data.nombre; }
      const pos = ($("#maTel") || {}).selectionStart; drawMAlta(); const i = $("#maTel"); if (i) { i.focus(); try { i.setSelectionRange(pos, pos); } catch (_) {} }
    }, 350);
  }
  async function mAltaGuardar() {
    if (!MA || MA.sending || !needMe()) return;
    if (!telOk(MA.tel)) { toast("Poné el celular con característica"); const i = $("#maTel"); if (i) i.focus(); return; }
    if (!MA.nombre.trim()) { toast("Poné el nombre"); const i = $("#maNom"); if (i) i.focus(); return; }
    MA.sending = true; drawMAlta();
    try {
      const r = fail(await sb.rpc("membresia_alta", { p_phone: MA.tel, p_nombre: MA.nombre.trim(), p_plan: MA.plan, p_pago: MA.pago, p_quien: S.me }));
      if ((MA.dir.trim() || MA.hor) && !M.falta081) { try { fail(await sb.rpc("membresia_datos", { p_id: r.membresia.id, p_direccion: MA.dir, p_horario: MA.hor })); } catch (err) { setTimeout(() => toast("La dirección no se guardó: " + err.message), 2800); } }
      ls.set("setto-local-pago", MA.pago);
      let c = r.comanda; S.comandas = [c, ...S.comandas.filter((x) => x.id !== c.id)];
      MA = null; await loadMembresias(); closeSheet(); render();
      toast(`Membresía ${r.membresia.plan_nombre} activa para ${r.membresia.nombre} · cobrada (#${c.numero})`);
      mDetalleSheet(r.membresia.id);
      if (arcaOn() && c.factura_estado === "pendiente") c = await emitirFactura(c, true);
    } catch (e) { if (MA) { MA.sending = false; drawMAlta(); } toast(e.message); }
  }
  function mCfgSheet() {
    const c = M.cfg || {};
    openSheet(`<div class="sh"><h3>Planes y cupo</h3><button class="x" data-close aria-label="Cerrar">✕</button></div>
      <label class="tg"><input type="checkbox" id="mcAct" ${c.activo === false ? "" : "checked"}> Se pueden dar de alta membresías nuevas</label>
      <label class="f">Cupo de miembros (0 = sin cupo)<input class="inp num" id="mcCupo" inputmode="numeric" value="${esc(c.cupo ?? 20)}"></label>
      <label class="f">Qué incluye el combo<input class="inp" id="mcCombo" maxlength="120" value="${esc(c.combo || "")}"></label>
      ${planesM().map((p, i) => `<div class="og mc-plan"><span class="eyebrow">Plan ${esc(p.nombre)}</span><div class="mc-row">
        <label class="f">Nombre<input class="inp" data-mc="${i}:nombre" maxlength="20" value="${esc(p.nombre)}"></label>
        <label class="f">Precio<input class="inp num" data-mc="${i}:precio" inputmode="numeric" value="${esc(p.precio)}"></label>
        <label class="f">Combos<input class="inp num" data-mc="${i}:combos" inputmode="numeric" value="${esc(p.combos)}"></label>
        <label class="f">Días<input class="inp num" data-mc="${i}:dias" inputmode="numeric" value="${esc(p.dias)}"></label></div>
        <label class="f">Detalle<input class="inp" data-mc="${i}:detalle" maxlength="40" value="${esc(p.detalle || "")}"></label></div>`).join("")}
      ${M.falta081 ? "" : (() => { const e = envCfg(), dias = e.dias || [1, 2, 3, 4, 5]; return `<div class="og mc-plan"><span class="eyebrow">Envíos</span>
        <label class="tg"><input type="checkbox" id="meAct" ${e.activo === false ? "" : "checked"}> Se puede pedir con envío desde “Mi membresía”</label>
        <div class="mc-row"><label class="f">Desde<input class="inp" id="meDesde" type="time" step="900" value="${esc(e.desde || "09:00")}"></label><label class="f">Hasta<input class="inp" id="meHasta" type="time" step="900" value="${esc(e.hasta || "18:00")}"></label>
          <label class="f">Combos por franja<input class="inp num" id="meCupo" inputmode="numeric" value="${esc(e.cupo_franja ?? 6)}"></label><label class="f">Cancelar hasta (min)<input class="inp num" id="meCanc" inputmode="numeric" value="${esc(e.cancelar ?? 15)}"></label></div>
        <div class="chips">${["L", "M", "X", "J", "V", "S", "D"].map((l, i) => `<button data-media="${i + 1}" aria-pressed="${dias.includes(i + 1)}">${l}</button>`).join("")}</div>
        <label class="f">Zona (la ve el cliente)<input class="inp" id="meZona" maxlength="80" value="${esc(e.zona || "")}"></label>
        <p class="hintp">Franjas de 15 min. Se puede pedir hasta ${esc(e.anticipacion ?? 15)} min antes de cada franja.</p></div>`; })()}
      <button class="btn solid big wide" data-mcfgok>Guardar</button>
      <p class="hintp">Los cambios valen para las altas nuevas. Las membresías ya vendidas mantienen su precio, combos y fechas.</p>`);
  }
  async function mCfgGuardar(b) {
    const planes = planesM().map((p) => Object.assign({}, p));
    document.querySelectorAll("#sheet [data-mc]").forEach((i) => { const [k, f] = i.dataset.mc.split(":"); planes[+k][f] = ["precio", "combos", "dias"].includes(f) ? parseMoney(i.value) : i.value.trim(); });
    const value = { activo: $("#mcAct").checked, cupo: parseMoney($("#mcCupo").value) || 0, combo: $("#mcCombo").value.trim(), planes };
    if ($("#meAct")) value.envios = Object.assign({}, envCfg(), { activo: $("#meAct").checked, desde: $("#meDesde").value, hasta: $("#meHasta").value, cupo_franja: parseMoney($("#meCupo").value) || 0,
      cancelar: parseMoney($("#meCanc").value) || 0, zona: $("#meZona").value.trim(), dias: [...document.querySelectorAll("#sheet [data-media]")].filter((x) => x.getAttribute("aria-pressed") === "true").map((x) => +x.dataset.media) });
    b.disabled = true;
    try { M.cfg = fail(await sb.rpc("membresia_config", { p_value: value })); closeSheet(); toast("Planes guardados"); vMembresias(); }
    catch (e) { b.disabled = false; toast(e.message); }
  }

  /* ---------- hojas ---------- */
  const sinManejadores = (sh) => { sh.onclick = sh.oninput = sh.onsubmit = sh.onchange = sh.onkeydown = null; }; // los que ponen js/caja-compra.js y js/local-cargar.js
  function openSheet(html) { const sh = $("#sheet"); sinManejadores(sh); sh.innerHTML = `<div class="grab"></div>${html}`; sh.hidden = false; $("#sheetBg").hidden = false; document.body.classList.add("sheet-on"); }
  function closeSheet() { sinManejadores($("#sheet")); N = null; MA = null; delete $("#sheet").dataset.mid; $("#sheet").hidden = true; $("#sheetBg").hidden = true; $("#sheet").innerHTML = ""; delete $("#sheet").dataset.pk; document.body.classList.remove("sheet-on"); O = null; C = null; L = null; V = null; K = null; R = null; }
  function whoSheet(first) {
    openSheet(`<div class="sh"><h3>¿Quién atiende?</h3>${first ? "" : '<button class="x" data-close aria-label="Cerrar">✕</button>'}</div>
      <p class="muted">Queda guardado en este dispositivo (es el mismo de la Caja). Las comandas y los cobros figuran a tu nombre.</p>
      <div class="who-grid">${S.socios.map((s) => `<button data-iam="${esc(s.nombre)}" aria-pressed="${S.me === s.nombre}"><i>${esc(s.nombre[0])}</i>${esc(s.nombre)}</button>`).join("")}</div>`);
  }
  let actx;
  function ding() { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); const o = actx.createOscillator(), g = actx.createGain(); o.connect(g); g.connect(actx.destination); o.frequency.value = 880; g.gain.setValueAtTime(0.25, actx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + 0.5); o.start(); o.stop(actx.currentTime + 0.5); } catch (_) {} }

  /* ---------- eventos ---------- */
  async function rpc(nombre, args, ok) {
    try { const c = fail(await sb.rpc(nombre, args)); S.comandas = S.comandas.map((x) => (x.id === c.id ? c : x)); if (ok) toast(ok(c)); return c; }
    catch (e) { toast(e.message); return null; }
  }
  document.addEventListener("input", (e) => {
    const t = e.target;
    if (t.id === "tkNombre") S.nombre = t.value;
    else if (t.id === "tkNota") S.nota = t.value;
    else if (t.id === "tkCod" && S.cod) { S.cod.code = t.value.toUpperCase().replace(/[^A-Z0-9-]/g, ""); if (t.value !== S.cod.code) t.value = S.cod.code; }
    else if (t.id === "tkCodTel" && S.cod) S.cod.phone = t.value;
    else if (t.id === "tkTel") { const antes = telDig(S.tel); S.tel = t.value; if (telDig(S.tel) !== antes) { S.wa = false; buscarTarjeta(); } }
    else if (t.id === "tkDesc") { const v = parseMoney(t.value) || 0; if (S.descModo === "pct") { S.descPct = Math.min(100, v); if (v > 100) t.value = 100; } else S.desc = v; descRefresh(); }
    else if (t.dataset && t.dataset.kname != null && K) { const c = K.cats[+t.dataset.kname]; if (c) c.nombre = t.value; }
    else if (R && R.items.length && ["rq", "rt", "rp"].some((k) => t.dataset[k] != null)) { const k = ["rq", "rt", "rp"].find((y) => t.dataset[y] != null), x = R.items[+t.dataset[k]], v = parseMoney(t.value) || 0; x[{ rq: "quedan", rt: "trajo", rp: "precio" }[k]] = k === "rp" ? v : Math.min(v, 999); repoRefresh(); }
    else if (t.id === "nTel") clubNuevoBuscar();
    else if (t.id === "mQ") { M.q = t.value; mRedrawGrid(); }
    else if (t.id === "maTel" && MA) { const antes = telDig(MA.tel); MA.tel = t.value; if (telDig(MA.tel) !== antes) mAltaBuscar(); }
    else if (t.id === "maNom" && MA) MA.nombre = t.value;
    else if (t.id === "maDir" && MA) MA.dir = t.value;
    else if (t.id === "oNota" && O) O.nota = t.value;
    else if (L && ["lNom", "lPre", "lNota"].includes(t.id)) { L[{ lNom: "nombre", lPre: "precio", lNota: "nota" }[t.id]] = t.value; const tt = $("#lTot"); if (tt) tt.textContent = money((parseMoney(L.precio) || 0) * L.qty);
      if (V && V.ok) { const pie = $("#vPie"), op = $("#vOps"); if (pie && t.id !== "lNota") pie.innerHTML = vinPie(); if (op && t.id === "lNom" && !V.q) op.innerHTML = vinOps(); } }
    else if (V && V.ok && t.id === "vBus") { V.q = t.value; $("#vOps").innerHTML = vinOps(); }
    else if (V && V.ok && t.dataset && t.dataset.vq != null) { const l = V.L[+t.dataset.vq]; if (l) { l.q = vNum(t.value); $("#vPie").innerHTML = vinPie(); } }
    else if (t.dataset && t.dataset.dv && C && C.div) { const v = parseMoney(t.value); C.div[t.dataset.dv] = isNaN(v) ? 0 : v; if (t.dataset.dv === "efectivo") C.con = null; divRefresh(); }
    else if (t.id === "cCon" && C) { const v = parseMoney(t.value); C.con = isNaN(v) ? null : v; const pos = t.selectionStart; if (C.div) { divRefresh(); } else drawCobro(); const n = $("#cCon"); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (_) {} } }
  });
  document.addEventListener("focusin", (e) => { if (R && e.target.matches("#sheet .rp input")) e.target.select(); });
  document.addEventListener("change", (e) => {
    if (e.target.id === "tkWa") { S.wa = e.target.checked; return; }
    if (e.target.id === "maHor" && MA) { MA.hor = e.target.value; return; }
    if (e.target.id === "aActivo") { const v = e.target.checked; guardarArca({ activo: v }).then((ok) => { if (ok) toast(v ? "Facturación ARCA activada" : "Facturación ARCA apagada"); cfgSheet(); render(); }); return; }
    if (e.target.id === "lGuardar" && L) { L.guardar = e.target.checked; const bx = $("#lCatBox"); if (bx) bx.hidden = !L.guardar; const vb = $("#lVin"); if (vb) vb.hidden = !L.guardar; return; }
    const k = e.target.dataset && e.target.dataset.pcfg; if (!k) return;
    S.print[k] = e.target.checked; ls.set("setto-local-print", S.print);
  });
  document.addEventListener("toggle", (e) => { const k = e.target.dataset && e.target.dataset.gdet; if (k) { S.ganDet[k] = e.target.open; ls.set("setto-local-gan", S.ganDet); } }, true);
  addEventListener("scroll", syncMenu, { passive: true }); addEventListener("resize", syncMenu);
  document.addEventListener("keydown", (e) => {
    if (menuId) {
      if (e.key === "Escape") { e.preventDefault(); return closeMenu(true); }
      if (e.key === "Tab") return closeMenu(true);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const l = [...document.querySelectorAll("#masMenu button")], i = l.indexOf(document.activeElement); l[(i + (e.key === "ArrowDown" ? 1 : -1) + l.length) % l.length].focus(); return; }
    }
    if (e.key === "Escape" && !$("#sheet").hidden && $("#sheet [data-close]")) closeSheet();
    if (e.key === "Enter" && ["lNom", "lPre", "lNota"].includes(e.target.id)) { e.preventDefault(); const b = $("[data-lok]"); if (b && !b.disabled) b.click(); return; }
    if (e.key === "Enter" && ["tkCod", "tkCodTel"].includes(e.target.id)) { e.preventDefault(); const b = $("[data-codok]"); if (b && !b.disabled) b.click(); return; }
    if (e.key === "Enter" && e.target.id === "kNueva") { e.preventDefault(); const b = $("[data-kadd]"); if (b) b.click(); return; }
    if (e.key === "Enter" && e.target.id === "cTel") { e.preventDefault(); const b = $("[data-clubc]"); if (b && !b.disabled) b.click(); return; }
    if (e.key === "Enter" && (e.target.id === "cCon" || (e.target.dataset && e.target.dataset.dv))) { e.preventDefault(); const b = $("[data-cobok]"); if (b && !b.disabled) b.click(); }
  });
  document.addEventListener("click", async (e) => {
    // con el menú abierto, un toque afuera solo lo cierra (no dispara Cobrar ni Entregado sin querer)
    if (menuId) { const mas = e.target.closest("[data-mas]"), otro = mas && mas.dataset.mas !== menuId, adentro = e.target.closest("#masMenu"); if (adentro && !e.target.closest("button")) return; closeMenu(); if (!adentro && !otro) return; }
    if (e.target.id === "sheetBg") { if ($("#sheet [data-close]")) closeSheet(); return; }
    const b = e.target.closest("button"); if (!b || b.disabled) return;
    const d = b.dataset;
    if (d.close !== undefined) return closeSheet();
    if (d.go) return go(d.go);
    if (d.ganre !== undefined) { G.err = ""; loadGan(true); return vHoy(); }
    if (d.who !== undefined) return whoSheet();
    if (d.iam) { S.me = d.iam; localStorage.setItem("setto-caja-yo", S.me); closeSheet(); render(); toast(`Hola, ${S.me}`); return; }
    if (d.cfg !== undefined) return cfgSheet();
    if (d.arcaemit) { b.disabled = true; await emitirFactura({ id: d.arcaemit }); return comandaSheet(d.arcaemit); }
    if (d.arcapend !== undefined) return emitirPendientes(b);
    if (d.adef) { const v = d.adef === "1"; if (await guardarArca({ por_defecto: v })) toast(v ? "Por defecto: facturar" : "Por defecto: sin factura"); return cfgSheet(); }
    if (d.aamb) { if (await guardarArca({ ambiente: d.aamb })) toast(d.aamb === "prod" ? "ARCA: producción" : "ARCA: prueba"); return cfgSheet(); }
    if (d.aguardar !== undefined) {
      const ok = await guardarArca({ pto_vta: parseInt(($("#aPto") || {}).value, 10) || null, domicilio: $("#aDom").value.trim(), inicio_actividades: $("#aIni").value, iibb: $("#aIibb").value.trim() });
      if (ok) toast("Datos de ARCA guardados"); return cfgSheet();
    }
    if (d.aprobar !== undefined) {
      b.disabled = true; b.textContent = "Probando…";
      try { const r = await arcaFn({ accion: "estado" }); toast(`ARCA ${r.ambiente === "prod" ? "producción" : "prueba"} OK · pto ${r.pto_vta} · última factura ${r.ultima_factura}`); }
      catch (e) { toast(e.message); }
      b.disabled = false; b.textContent = "Probar conexión"; return;
    }
    if (d.fact) { const [id, v] = d.fact.split(":"); const c = await rpc("local_facturar", { p_id: id, p_facturar: v === "1" }, (x) => `#${x.numero}: ${x.facturar ? "para facturar" : "sin factura"}`); if (c) { if (arcaOn() && c.factura_estado === "pendiente") await emitirFactura(c); comandaSheet(id); } return; }
    if (d.pancho) { S.print.ancho = +d.pancho; ls.set("setto-local-print", S.print); return cfgSheet(); }
    if (d.ptest !== undefined) return imprimir({ numero: 0, nombre: "Prueba", created_at: new Date().toISOString(), registro: S.me || "Setto", pagado: true, pago: "Efectivo", total: 5000, descuento: 0, items: [{ qty: 1, nombre: "Caramel Vanilla Dirty", size: "16 oz", detalle: "Leche de avena · Sin hielo", nota: "poco dulce", subtotal: 5000 }] }, "ambos");
    if (d.fs !== undefined) { try { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(); } catch (_) {} return; }
    /* tickear */
    if (d.cscroll) { const el = $(".cats"); if (el) el.scrollBy({ left: +d.cscroll * Math.max(200, el.clientWidth * 0.7), behavior: "smooth" }); return; }
    if (d.cat) { S.cat = d.cat; ls.set("setto-local-cat", S.cat); return vTickear(); }
    if (d.p) {
      const p = find(d.p); if (!p || !vendible(p)) return;
      if (esBebida(p) || esPromo(p) || bebOpts(p).length) return abrirOpciones(p, null);
      return sumar({ id: p.id, qty: 1, size: "", leche: "", sin: [], bebida: "", mochis: [], nota: "" });
    }
    if (d.lp) {
      const x = findLp(d.lp); if (!x) return;
      if (S.editCats) return abrirLibre(null, x);
      return sumar({ id: "lp:" + x.id, tipo: "lp", lp: x.id, nombre: x.nombre, precio: x.precio, qty: 1, nota: "" });
    }
    if (d.otro !== undefined) return abrirLibre(null, null, S.editCats);
    /* ordenar categorías */
    if (d.catsedit !== undefined) { S.editCats = !S.editCats; K = null; return vTickear(); }
    if (d.catsman !== undefined) { K = null; return catsSheet(); }
    if (d.pedit) { const p = find(d.pedit); if (p) prodCatSheet(p); return; }
    if (d.pcat) { const k = $("#sheet").dataset.pk; if (!k) return; b.disabled = true; const ok = await moverA(k, d.pcat); if (ok) { closeSheet(); const c = catsCfg().cats.find((x) => x.id === d.pcat); toast(`Pasó a ${c ? c.nombre : "otra categoría"}`); vTickear(); } else b.disabled = false; return; }
    if (d.lcat && L) { L.cat = d.lcat; document.querySelectorAll("#sheet [data-lcat]").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.lcat === L.cat))); return; }
    if (K) {
      if (d.kmove) { const [i, n] = d.kmove.split(":").map(Number), j = i + n; if (j < 0 || j >= K.cats.length) return; [K.cats[i], K.cats[j]] = [K.cats[j], K.cats[i]]; return catsSheet(); }
      if (d.kdel) { if (!b.dataset.armed) { b.dataset.armed = "1"; b.textContent = "¿Seguro?"; return; } K.cats.splice(+d.kdel, 1); return catsSheet(); }
      if (d.kadd !== undefined) {
        const n = (($("#kNueva") || {}).value || "").replace(/\s+/g, " ").trim().slice(0, 30); if (!n) { toast("Escribí el nombre"); return $("#kNueva").focus(); }
        if (K.cats.some((c) => c.nombre.toLowerCase() === n.toLowerCase())) return toast("Ya hay una con ese nombre");
        let id = slug(n); while (K.cats.some((c) => c.id === id)) id += "-2";
        const iOtros = K.cats.findIndex((c) => c.id === "otros"); K.cats.splice(iOtros >= 0 ? iOtros : K.cats.length, 0, { id, nombre: n }); return catsSheet();
      }
      if (d.ksave !== undefined) {
        if (!K.cats.length) return toast("Dejá al menos una categoría");
        b.disabled = true; const cfg = catsCfg(); cfg.cats = K.cats;
        if (await guardarCats(cfg, "Categorías guardadas")) { K = null; closeSheet(); return vTickear(); }
        b.disabled = false; return;
      }
      if (d.kreset !== undefined) {
        if (!b.dataset.armed) { b.dataset.armed = "1"; b.textContent = "Se borran tus categorías y lo que moviste. ¿Seguro?"; return; }
        b.disabled = true; if (await guardarCats({ cats: CATS_BASE.map(([id, nombre]) => ({ id, nombre })), asign: {} }, "Categorías de siempre")) { S.lcats = null; K = null; closeSheet(); return vTickear(); } b.disabled = false; return;
      }
    }
    /* membresías */
    if (d.mnew !== undefined) return mAltaSheet();
    if (d.mrenov) { const m = M.miembros.find((x) => x.id === d.mrenov); if (m) mAltaSheet(m); return; }
    if (d.mplan && MA) { MA.plan = d.mplan; return drawMAlta(); }
    if (d.mpago && MA) { MA.pago = d.mpago; return drawMAlta(); }
    if (d.maltaok !== undefined) return mAltaGuardar();
    if (d.musar) { const [id, n] = d.musar.split(":"); return mUsar(id, +n, b); }
    if (d.mdet) return mDetalleSheet(d.mdet);
    if (d.mcopy) { try { await navigator.clipboard.writeText(d.mcopy); toast("Link copiado"); } catch (_) { toast(d.mcopy); } return; }
    if (d.mdesh) { if (!needMe()) return; b.disabled = true; try { const m = fail(await sb.rpc("membresia_deshacer", { p_uso: d.mdesh, p_quien: S.me })); mPone(m); toast(`Deshecho · le ${m.saldo === 1 ? "queda" : "quedan"} ${m.saldo}`); mDetalleSheet(m.id); } catch (err) { b.disabled = false; toast(err.message); } return; }
    if (d.mpausa) { const [id, n] = d.mpausa.split(":"); if (!b.dataset.armed) { b.dataset.armed = "1"; b.textContent = `¿Pausar ${n}? Tocá de nuevo`; return; } b.disabled = true; try { const m = fail(await sb.rpc("membresia_pausar", { p_id: id, p_dias: +n })); await loadMembresias(); toast(`Pausada ${n} día${+n === 1 ? "" : "s"} · ahora vence ${fechaCorta(m.hasta)}`); mDetalleSheet(id); } catch (err) { b.disabled = false; toast(err.message); } return; }
    if (d.manul) {
      if (!needMe()) return; const mot = ($("#mAnMot") || {}).value || ""; if (!mot.trim()) { toast("Contá por qué se anula"); const i = $("#mAnMot"); if (i) i.focus(); return; }
      if (!b.dataset.armed) { b.dataset.armed = "1"; b.textContent = "Se anula la membresía y su cobro en la Caja. ¿Seguro?"; return; }
      b.disabled = true;
      try { const r = fail(await sb.rpc("membresia_anular", { p_id: d.manul, p_motivo: mot.trim(), p_quien: S.me })); if (r.comanda) S.comandas = S.comandas.map((x) => (x.id === r.comanda.id ? r.comanda : x)); M.miembros = M.miembros.filter((x) => x.id !== d.manul); closeSheet(); await loadMembresias(); render(); toast("Membresía anulada"); if (r.comanda && arcaOn() && r.comanda.nc_estado === "pendiente") emitirFactura(r.comanda); }
      catch (err) { b.disabled = false; toast(err.message); }
      return;
    }
    if (d.menvdia) { M.envDia = +d.menvdia; await loadEnvios(); return vMembresias(); }
    if (d.mentregar) { b.disabled = true; try { fail(await sb.rpc("membresia_entregar", { p_id: d.mentregar, p_quien: S.me })); await loadEnvios(); } catch (err) { toast(err.message); } return vMembresias(); }
    if (d.mpcancel) { if (!b.dataset.armed) { b.dataset.armed = "1"; b.textContent = "¿Cancelar? El combo vuelve a su saldo"; return; } b.disabled = true; try { M.cancelYo.add(d.mpcancel); fail(await sb.rpc("membresia_pedido_cancelar", { p_id: d.mpcancel, p_quien: S.me })); toast("Pedido cancelado · el combo volvió al saldo"); await loadMembresias(); } catch (err) { toast(err.message); } return vMembresias(); }
    if (d.mdatos) { b.disabled = true; try { const m = fail(await sb.rpc("membresia_datos", { p_id: d.mdatos, p_direccion: $("#mdDir").value, p_horario: $("#mdHor").value })); mPone(m); toast("Dirección y horario guardados"); } catch (err) { toast(err.message); } b.disabled = false; return; }
    if (d.mcfg !== undefined) return mCfgSheet();
    if (d.mcfgok !== undefined) return mCfgGuardar(b);
    if (d.media) { b.setAttribute("aria-pressed", String(b.getAttribute("aria-pressed") !== "true")); return; }
    /* sumar a alguien al Club a mano */
    if (d.clubnew !== undefined) return clubNuevoSheet();
    /* reponer */
    if (d.repo !== undefined) return repoSheet();
    if (R && !R.cargando) {
      if (d.rn) { const [i, n] = d.rn.split(":").map(Number), x = R.items[i]; x.trajo = Math.max(0, Math.min(999, x.trajo + n * x.paquete)); $(`#sheet [data-rt="${i}"]`).value = x.trajo; return repoRefresh(); }
      if (d.rpago) { R.pago = d.rpago; document.querySelectorAll("#sheet [data-rpago]").forEach((y) => y.setAttribute("aria-pressed", String(y.dataset.rpago === R.pago))); $("#rpHint").textContent = repoHint(); return repoRefresh(); }
      if (d.rtira) { const [i, v] = d.rtira.split(":").map(Number); R.items[i].tiro = !!v; return repoRefresh(); }
      if (d.repook !== undefined) return repoGuardar();
    }
    if (d.clubok !== undefined) return clubNuevoGuardar(b);
    if (d.edit) { const l = S.ticket[+d.edit]; if (l && l.tipo) return abrirLibre(+d.edit, null); const p = l && find(l.id); if (p) abrirOpciones(p, +d.edit); return; }
    if (d.q) { const [i, n] = d.q.split(":").map(Number); const l = S.ticket[i]; if (!l) return; l.qty += n; if (l.qty <= 0) S.ticket.splice(i, 1); else l.qty = Math.min(50, l.qty); guardarTicket(); return redrawTicket(); }
    if (d.tkclear !== undefined) { if (!b.dataset.armed) { b.dataset.armed = "1"; b.textContent = "¿Vaciar? Tocá de nuevo"; return; } S.ticket = []; sinDescuento(); S.cod = null; S.nombre = ""; S.nota = ""; guardarTicket(); return redrawTicket(); }
    if (d.cod !== undefined) { S.cod = { code: "", phone: "", verTel: false }; redrawTicket(); const i = $("#tkCod"); if (i) i.focus(); return; }
    if (d.nocod !== undefined) { S.cod = null; return redrawTicket(); }
    if (d.codok !== undefined) { if (!S.cod || !S.cod.code) { const i = $("#tkCod"); if (i) i.focus(); return; } return verCodigo(); }
    if (d.desc !== undefined) { S.verDesc = true; redrawTicket(); const i = $("#tkDesc"); if (i) i.focus(); return; }
    if (d.nodesc !== undefined) { sinDescuento(); return redrawTicket(); }
    if (d.dmodo) { S.descModo = d.dmodo; redrawTicket(); const i = $("#tkDesc"); if (i) i.focus(); return; }
    if (d.dpct) { S.descPct = S.descPct === +d.dpct ? 0 : +d.dpct; return redrawTicket(); }
    if (d.tkopen !== undefined) { document.body.classList.add("tk-on"); return; }
    if (d.tkclose !== undefined) { document.body.classList.remove("tk-on"); return; }
    if ((d.cobrar !== undefined || d.sincobrar !== undefined) && S.cod && (!S.cod.ok || S.cod.error || S.cod.loading)) { toast(S.cod.loading ? "Esperá, estoy revisando el código" : "Aplicá o quitá el código antes de seguir"); return; }
    if (d.cobrar !== undefined) { if (!S.ticket.length || !needMe()) return; return cobrarSheet(null); }
    if (d.sincobrar !== undefined) return enviar(null, null);
    /* opciones */
    if (O) {
      if (d.oq) { O.qty = Math.max(1, Math.min(50, O.qty + +d.oq)); return drawOpciones(); }
      if (d.oleche !== undefined) { O.leche = d.oleche; return drawOpciones(); }
      if (d.osin !== undefined) { O.sin = O.sin.includes(d.osin) ? O.sin.filter((x) => x !== d.osin) : [...O.sin, d.osin]; return drawOpciones(); }
      if (d.obeb) { O.bebida = d.obeb; return drawOpciones(); }
      if (d.bx) { const [id, n] = d.bx.split(":"); if (+n > 0) { if (O.mochis.length < promoCant(O.p)) O.mochis.push(id); } else { const k = O.mochis.lastIndexOf(id); if (k >= 0) O.mochis.splice(k, 1); } return drawOpciones(); }
      if (d.oadd !== undefined) return confirmarOpciones(d.oadd);
      if (d.odel !== undefined) { S.ticket.splice(O.idx, 1); guardarTicket(); closeSheet(); return redrawTicket(); }
    }
    /* producto del local / suelto */
    if (L) {
      if (d.lq) { L.qty = Math.max(1, Math.min(50, L.qty + +d.lq)); const s = $("#sheet .stepper b"); if (s) s.textContent = L.qty; const tt = $("#lTot"); if (tt) tt.textContent = money((parseMoney(L.precio) || 0) * L.qty); return; }
      if (d.lok !== undefined) return confirmarLibre();
      if (V && V.ok && d.vadd) return vinSumar(d.vadd);
      if (V && V.ok && d.vdel) { V.L.splice(+d.vdel, 1); return vinRedraw(); }
      if (d.lreceta !== undefined) return confirmarLibre(true);
      if (d.ldel !== undefined) { S.ticket.splice(L.idx, 1); guardarTicket(); closeSheet(); return redrawTicket(); }
      if (d.lhide !== undefined) {
        if (!b.dataset.armed) { b.dataset.armed = "1"; b.textContent = "¿Ocultarlo? Tocá de nuevo"; return; }
        const x = findLp(L.lp); if (!x) return;
        try { fail(await sb.rpc("local_producto_guardar", { p_id: x.id, p_nombre: x.nombre, p_precio: x.precio, p_activo: false })); }
        catch (err) { return toast(err.message); }
        S.lprods = S.lprods.filter((y) => y.id !== x.id); S.ticket = S.ticket.filter((l) => l.lp !== x.id); guardarTicket();
        closeSheet(); toast(`${x.nombre} oculto`); if (!S.lprods.length) S.editLocal = false; return vTickear();
      }
    }
    /* cobro */
    if (C) {
      if (d.pago) { C.pago = d.pago; if (d.pago !== "efectivo") C.con = null; return drawCobro(); }
      if (d.dvtog !== undefined) { C.div = C.div ? null : {}; C.con = null; drawCobro(); const i = $("#dv-efectivo"); if (i) i.focus(); return; }
      if (d.dvresto) { const k = d.dvresto, v = divFalta() + (C.div[k] || 0); C.div[k] = Math.max(0, v); if (k === "efectivo") C.con = null; return drawCobro(); }
      if (d.con) { C.con = C.con === +d.con ? null : +d.con; return drawCobro(); }
      if (d.cfact !== undefined) { C.facturar = d.cfact === "1"; return drawCobro(); }
      if (d.cobok !== undefined) return C.cambiar ? dividirExistente() : C.comanda ? cobrarExistente(C.pago, C.con) : enviar(C.pago, C.con);
    }
    /* pedidos y hoy */
    if (d.est) { const [id, est] = d.est.split(":"); b.disabled = true; const c = await rpc("local_estado", { p_id: id, p_estado: est }, (x) => (est === "entregada" ? `#${x.numero} entregado ✓` : `#${x.numero} reabierto`)); if (c && !$("#sheet").hidden) closeSheet(); return render(); }
    if (d.reimp) { const c = S.comandas.find((x) => x.id === d.reimp); if (c) imprimir(c, "comanda"); return; }
    if (d.reimpcli) { const c = S.comandas.find((x) => x.id === d.reimpcli); if (c) imprimir(c, "cliente"); return; }
    if (d.mas) return openMenu(d.mas);
    if (d.pedanular) return anularSheet(d.pedanular);
    if (d.comclub) { comandaSheet(d.comclub); const i = $("#cTel"); if (i) i.focus(); return; }
    if (d.com) return comandaSheet(d.com);
    if (d.canje) return canjear(d.canje, b);
    if (d.clubc) {
      const tel = ($("#cTel") || {}).value || ""; if (!telOk(tel)) { toast("Poné el celular con característica"); const i = $("#cTel"); if (i) i.focus(); return; }
      b.disabled = true;
      try {
        const r = await anotarClub({ id: d.clubc }, tel, ($("#cWa") || {}).checked);
        const c = r.comanda, k = r.tarjeta; render();
        toast(c.sellos ? `+${c.sellos} sello · ${k.sellos}/${k.meta}` : c.pagado ? "Anotado, pero no suma sello (compra mínima o Club apagado)" : "Anotado: el sello se suma al cobrar");
        if (c.sellos && k.sellos >= k.meta) premioSheet(k); else comandaSheet(c.id);
      } catch (err) { b.disabled = false; toast(err.message); }
      return;
    }
    if (d.cobrarc) { const c = S.comandas.find((x) => x.id === d.cobrarc); if (c) cobrarSheet(c); return; }
    if (d.cdividir) {
      const c = S.comandas.find((x) => x.id === d.cdividir); if (!c) return;
      C = { comanda: c, total: c.total, pago: null, con: null, cambiar: true, div: dividida(c) ? Object.fromEntries(partesDe(c).filter((x) => x.medio).map((x) => [x.medio, x.monto])) : {} };
      drawCobro(); const i = $("#dv-efectivo"); if (i) i.focus(); return;
    }
    if (d.cambpago) return cambiarPagoSheet(d.cambpago);
    if (d.cpago) { if (!needMe()) return; const [id, k] = d.cpago.split(":"); const c = await rpc("local_cambiar_pago", { p_id: id, p_pago: k, p_quien: S.me }, (x) => `#${x.numero}: ${x.pago}`); if (c) { closeSheet(); render(); } return; }
    if (d.anular) {
      if (!needMe()) return;
      const mot = ($("#anMot") || {}).value || ""; if (!mot.trim()) { toast("Contá por qué se anula"); const i = $("#anMot"); if (i) i.focus(); return; }
      b.disabled = true; const c = await rpc("local_anular", { p_id: d.anular, p_motivo: mot.trim(), p_quien: S.me }, (x) => `#${x.numero} anulada`); if (c) { closeSheet(); render(); if (arcaOn() && c.nc_estado === "pendiente") emitirFactura(c); } else b.disabled = false; return;
    }
  });
  window.addEventListener("hashchange", () => { const v = vistaDe(location.hash.slice(1)); if (v === "agenda" && window.SettoAgenda) window.SettoAgenda.leerHash(); if (v && v !== S.view) go(v); else if (v === "agenda") render(); });

  window.SettoLocal = { go, sb, S, esc, toast, openSheet, closeSheet, fail, needMe, hoy, hora, badges: agendaBadge, merma, proveedor: () => repoSheet(), costos: () => { G.at = 0; if (S.view === "hoy") render(); } };
  start();
})();
