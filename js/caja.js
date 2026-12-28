/*
  Caja del equipo de Setto.
  Regla de oro: acá solo se CARGAN movimientos. Saldos, deudas, stock y
  resúmenes los calcula la base (vistas caja_*), así nunca quedan desfasados.
*/
(function () {
  const cfg = window.SETTO_CONFIG || {};
  const $ = (s, r = document) => r.querySelector(s);
  const app = $("#app");
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const TZ = "America/Argentina/Buenos_Aires";

  if (!cfg.supabaseUrl || !window.supabase) {
    app.innerHTML = `<div class="loginwrap"><div class="loginbox"><h1 class="ph1">Caja</h1><p>La caja necesita la base de Supabase configurada en <b>js/config.js</b>. No funciona en modo demo.</p></div></div>`;
    return;
  }
  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { lock: window.settoCandado } });

  /* ---------- formatos ---------- */
  const fmt = (n, dec) => {
    const v = Math.abs(Number(n || 0));
    const d = dec ?? (Math.round(v) === v ? 0 : 2);
    return "$" + v.toLocaleString("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d });
  };
  const money = (n) => (Number(n) < 0 ? "−" : "") + fmt(n);
  const signed = (n) => (Number(n) > 0 ? "+" : Number(n) < 0 ? "−" : "") + fmt(n);
  const parseMoney = (s) => {
    let t = String(s || "").replace(/[^\d.,-]/g, "");
    if (!t) return NaN;
    if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
    else if (/\.\d{3}(\.|$)/.test(t)) t = t.replace(/\./g, "");
    return Math.round(parseFloat(t) * 100) / 100;
  };
  const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
  const mesDe = (d) => d.slice(0, 7);
  const mesNombre = (m) => { const [y, mm] = m.split("-").map(Number); const t = new Date(y, mm - 1, 15).toLocaleDateString("es-AR", { month: "long", year: "numeric" }).replace(" de ", " "); return t[0].toUpperCase() + t.slice(1); };
  const mesMov = (m, k) => { const [y, mm] = m.split("-").map(Number); const d = new Date(y, mm - 1 + k, 15); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"); };
  const diaNombre = (d) => {
    if (d === hoy()) return "Hoy";
    const ay = new Date(Date.now() - 864e5); if (d === new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(ay)) return "Ayer";
    const [y, m, dd] = d.split("-").map(Number); return new Date(y, m - 1, dd).toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "short" });
  };
  const hora = (iso) => new Date(iso).toLocaleTimeString("es-AR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
  const cuando = (iso) => new Date(iso).toLocaleString("es-AR", { timeZone: TZ, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
  const clean = (m) => String(m || "").replace(/^.*?ERROR:\s*/, "").replace(/\s*CONTEXT:.*$/s, "");
  const fail = (r) => { if (r.error) throw new Error(clean(r.error.message)); return r.data; };
  let toastT;
  const toast = (m) => { const t = $("#toast"); t.textContent = m; t.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), 2800); };

  const TIPOS = {
    entrada: { l: "Entrada", ic: "↓", cls: "entrada" },
    gasto: { l: "Gasto", ic: "↑", cls: "gasto" },
    inversion: { l: "Inversión", ic: "◆", cls: "inversion" },
    aporte: { l: "Aporte", ic: "+", cls: "socio" },
    devolucion: { l: "Devolución", ic: "↩", cls: "socio" },
    retiro: { l: "Retiro de ganancias", ic: "★", cls: "socio" },
    transferencia: { l: "Transferencia", ic: "⇄", cls: "transferencia" },
    ajuste: { l: "Ajuste por conteo", ic: "≈", cls: "ajuste" },
  };

  /* ---------- estado ---------- */
  const S = {
    me: localStorage.getItem("setto-caja-yo") || "",
    view: (location.hash.slice(1).split("/")[0] || "inicio"),
    mes: mesDe(hoy()),
    cuentas: [], socios: [], cats: [], saldos: [], deudas: [], movs: [], stock: [], tareas: [], compras: [],
    f: { tipo: "todos", cuenta: "todas", medio: "todos", q: "", anul: false },
    verHechas: false,
    csel: new Set(), clug: localStorage.getItem("setto-caja-lugar") || "", cnuevo: false, cdraft: "",
    r: { modo: "semana", socio: "todos", ref: hoy(), antes: false },
  };
  const cuentaN = (id) => (S.cuentas.find((c) => c.id === id) || {}).nombre || id || "—";
  /* cómo pagó el cliente: los mismos medios que el Local (migración 086). [id, nombre, corto, cuenta a la que entra] */
  const MEDIOS = [["efectivo", "Efectivo", "Efectivo", "efectivo"], ["qr", "QR Mercado Pago", "QR", "mp"], ["transferencia", "Transferencia", "Transferencia", "mp"], ["tarjeta", "Tarjeta", "Tarjeta", "getnet"]];
  /* cuentas "por cobrar" (Getnet): plata nuestra que todavía no llegó. No suma en el total ni se elige para pagar */
  const porCobrar = (id) => !!(S.cuentas.find((c) => c.id === id) || {}).por_cobrar;
  const comDe = (m) => (m.tipo === "entrada" ? Number(m.comision) || 0 : 0);
  const pctTxt = (n) => (Math.round(Number(n || 0) * 100) / 100).toLocaleString("es-AR") + "%";
  const pctDe = (id) => Number(((S.medios || []).find((x) => x.id === id) || {}).comision_pct || 0);
  /* ventas con tarjeta que Getnet todavía no acreditó, y lo que no es de ninguna venta (lo cargado al arrancar) */
  function getnet() {
    const s = S.saldos.find((x) => porCobrar(x.id)); if (!s) return null;
    const pend = (S.pendG || []).filter((m) => m.estado === "activo" && m.cuenta_id === s.id && !m.acreditado_id);
    const neto = pend.reduce((a, m) => a + Number(m.monto) - comDe(m), 0);
    return { id: s.id, saldo: Number(s.saldo), pend, neto, anterior: Math.round((Number(s.saldo) - neto) * 100) / 100, conteo: s.ultimo_conteo };
  }
  const SINMEDIO = "Mercado Pago sin detallar";
  const medioN = (id) => (MEDIOS.find((x) => x[0] === id) || [])[1] || SINMEDIO;
  const medioCorto = (m) => (m.tipo === "entrada" && (MEDIOS.find((x) => x[0] === m.medio) || [])[2]) || cuentaN(m.cuenta_id);
  const socioN = (id) => (S.socios.find((c) => c.id === id) || {}).nombre || id || "—";
  const movPorId = (id) => S.movs.find((x) => x.id === id) || (S.retiros || []).find((x) => x.id === id) || (S.inv || []).find((x) => x.id === id);
  const catN = (id) => (S.cats.find((c) => c.id === id) || {}).nombre || "Sin categoría";
  /* quién puso la plata: un socio o, desde la migración 075, otra persona con nombre libre */
  const quienN = (m) => m.persona || (m.socio_id ? socioN(m.socio_id) : null);
  const persKey = (n) => String(n || "").trim().replace(/\s+/g, " ").toLowerCase();
  const socioPorNombre = (n) => S.socios.find((s) => s.activo && persKey(s.nombre) === persKey(n));
  /* lo que Setto le debe a cada persona que no es socia: puso (aportes + compras que pagó) − devoluciones */
  function personas() {
    const o = {};
    (S.inv || []).filter((m) => m.estado === "activo" && m.persona).forEach((m) => {
      const k = persKey(m.persona), x = o[k] || (o[k] = { nombre: m.persona.trim(), puso: 0, devuelto: 0, n: 0, ult: "" });
      if (m.tipo === "devolucion") x.devuelto += Number(m.monto); else x.puso += Number(m.monto);
      x.n++; if (m.fecha > x.ult) x.ult = m.fecha;
    });
    return Object.values(o).map((x) => Object.assign(x, { debe: Math.round((x.puso - x.devuelto) * 100) / 100 })).sort((a, b) => b.debe - a.debe || (a.ult < b.ult ? 1 : -1));
  }
  const tienePersona = () => (S.movs[0] && "persona" in S.movs[0]) || ((S.inv || [])[0] && "persona" in S.inv[0]);

  /* tipos que llevan categoría y "¿quién pagó?" (caja o un socio de su bolsillo) */
  const CONCAT = ["entrada", "gasto", "inversion"], DEPAGO = ["gasto", "inversion"];

  /* efecto de un movimiento (igual que la vista caja_efectos; solo para mostrar) */
  function efectos(m) {
    const e = { cuentas: {}, socio: null, deuda: 0 };
    const add = (c, v) => { if (c) e.cuentas[c] = (e.cuentas[c] || 0) + v; };
    const v = Number(m.monto) || 0;
    if (["entrada", "aporte", "ajuste"].includes(m.tipo)) add(m.cuenta_id, v - comDe(m));
    if (["gasto", "inversion", "devolucion", "retiro"].includes(m.tipo)) add(m.cuenta_id, -v);
    if (m.tipo === "transferencia") { add(m.cuenta_id, -v); add(m.cuenta_destino_id, v); }
    if (m.socio_id && ["gasto", "inversion", "aporte"].includes(m.tipo)) { e.socio = m.socio_id; e.deuda = v; }
    if (m.socio_id && m.tipo === "devolucion") { e.socio = m.socio_id; e.deuda = -v; }
    return e;
  }
  function impacto(m) {
    if (m.tipo === "transferencia") return { txt: fmt(m.monto), cls: "", sub: `${cuentaN(m.cuenta_id)} → ${cuentaN(m.cuenta_destino_id)}` };
    if (DEPAGO.includes(m.tipo) && !m.cuenta_id) return { txt: "−" + fmt(m.monto), cls: "neg", sub: `pagó ${quienN(m)}` };
    if (m.tipo === "entrada") return { txt: signed(m.monto), cls: "pos", sub: medioCorto(m) + (comDe(m) ? ` · com. ${fmt(comDe(m))}` : "") };
    const d = efectos(m).cuentas[m.cuenta_id] || 0;
    return { txt: signed(d), cls: d > 0 ? "pos" : d < 0 ? "neg" : "", sub: medioCorto(m) };
  }

  /* ---------- datos ---------- */
  async function loadAll() {
    const r = await Promise.all([
      sb.from("caja_cuentas").select("*").order("orden"),
      sb.from("caja_socios").select("*").order("orden"),
      sb.from("caja_categorias").select("*").eq("activa", true).order("orden"),
      sb.from("caja_saldos").select("*").order("orden"),
      sb.from("caja_deudas").select("*").order("orden"),
      sb.from("caja_movimientos").select("*").order("fecha", { ascending: false }).order("created_at", { ascending: false }).limit(3000),
      sb.from("caja_stock_actual").select("*").order("orden"),
      sb.from("caja_tareas").select("*").order("created_at", { ascending: false }).limit(300),
      sb.from("caja_compras").select("*").order("created_at", { ascending: false }).limit(300),
      /* los retiros van aparte para que el historial no dependa del límite de movimientos */
      sb.from("caja_movimientos").select("*").eq("tipo", "retiro").order("fecha", { ascending: false }).order("created_at", { ascending: false }).limit(10000),
      /* inversión y plata de los socios, desde siempre (pestaña Inversión) */
      sb.from("caja_movimientos").select("*").or("tipo.in.(aporte,devolucion,inversion),and(tipo.eq.gasto,socio_id.not.is.null)").order("fecha", { ascending: false }).order("created_at", { ascending: false }).limit(10000),
      /* ventas con tarjeta sin acreditar (migración 086) */
      sb.from("caja_medios").select("*"),
      sb.from("caja_movimientos").select("*").eq("cuenta_id", "getnet").eq("tipo", "entrada").eq("estado", "activo").is("acreditado_id", null).order("fecha").order("created_at").limit(2000),
    ]);
    [S.cuentas, S.socios, S.cats, S.saldos, S.deudas, S.movs, S.stock, S.tareas, S.compras, S.retiros, S.inv, S.medios, S.pendG] = r.map(fail);
    // reservado en pedidos web pendientes y disponible en la web (si falla, la pestaña sigue igual)
    try { const { data } = await sb.rpc("caja_stock_reservas"); S.reservas = {}; (data || []).forEach((x) => (S.reservas[x.item_id] = x)); } catch (_) { S.reservas = {}; }
    // cuántos de cada mochi están en el mostrador (migración 095; sin ella no se muestra)
    try { S.mostr = {}; fail(await sb.from("caja_mostrador_actual").select("item_id,mostrador")).forEach((x) => (S.mostr[x.item_id] = x.mostrador)); } catch (_) { S.mostr = null; }
    stockApplyLocal();
    // qué ítem de stock es qué insumo de Costos (descartables y materias primas) y el último precio de cada uno
    try {
      const [rows, ins, pre, lug] = await Promise.all([
        sb.from("caja_stock_items").select("id,legacy_id,activo"),
        sb.from("costo_insumos").select("id,nombre,tipo,unidad,paquete,activo").order("orden"),
        sb.from("costo_precio_actual").select("insumo_id,por_unidad,precio,paquete,fecha,lugar"),
        sb.from("costo_lugares").select("nombre").eq("activo", true).order("nombre"),
      ]);
      S.stockRows = fail(rows); S.stockLid = {}; S.stockRows.forEach((x) => (S.stockLid[x.id] = x.legacy_id));
      S.ins = fail(ins); S.insMap = {}; S.ins.forEach((x) => (S.insMap[x.id] = x));
      S.insPre = {}; S.insUlt = {}; (pre.data || []).forEach((x) => { S.insPre[x.insumo_id] = Number(x.por_unidad); S.insUlt[x.insumo_id] = x; });
      S.lug = (lug.data || []).map((x) => x.nombre);
      S.insErr = "";
      const sc = await sb.from("settings").select("value").eq("key", "stock_cats").maybeSingle(); // categorías cambiadas a mano; si falla quedan las automáticas
      if (!sc.error) S.stCats = (sc.data && sc.data.value) || {};
    } catch (e) { S.stockRows = S.stockRows || []; S.stockLid = S.stockLid || {}; S.ins = S.ins || []; S.insMap = S.insMap || {}; S.insPre = S.insPre || {}; S.insErr = "No pude leer los insumos de Costos: " + e.message; }
    // carta (para elegir qué se vendió) y qué producto de stock es cada mochi; si falla, la entrada se carga como antes
    try {
      const [p, l, rc, lp] = await Promise.all([
        sb.from("products").select("id,categoria,nombre,formato,precio,precio_12,precio_16,set_mochi,promo_cant,activo,orden,antes").order("orden"),
        sb.from("caja_stock_items").select("id,product_id").not("product_id", "is", null).eq("activo", true),
        sb.from("costo_recetas").select("product_id").eq("tipo", "producto").eq("activo", true),
        sb.from("local_productos").select("id,precio,stock,receta_id,created_at").eq("activo", true).order("created_at"),
      ]);
      S.conRec = rc.error ? null : new Set(rc.data.map((x) => x.product_id)); // qué mochis tienen receta
      S.boton = {}; (lp.data || []).forEach((x) => { const s = x.stock || []; if (!x.receta_id && s.length === 1 && Number(s[0].qty) === 1 && !S.boton[s[0].item]) S.boton[s[0].item] = x; }); // botón propio en el Local
      S.prods = fail(p); S.stockDe = {}; fail(l).forEach((x) => (S.stockDe[x.product_id] = x.id));
    } catch (_) { S.prods = S.prods || []; S.stockDe = S.stockDe || {}; }
    try { const { count } = await sb.from("orders").select("id", { count: "exact", head: true }).eq("status", "pendiente"); S.pend = count || 0; } catch (_) { S.pend = 0; }
  }
  let reloadT;
  function softReload() {
    clearTimeout(reloadT);
    reloadT = setTimeout(async () => {
      if (stockBusy()) return softReload(); // con toques de stock sin guardar, esperar a que se guarden
      try { await loadAll(); if (dash) dash.invalidar(); if (merma) merma.invalidar(); render(); } catch (e) { console.error(e); }
    }, 250);
  }

  /* ---------- login ---------- */
  function drawLogin(msg) {
    app.innerHTML = `<div class="loginwrap"><form class="loginbox" id="login">
      <img class="l" src="img/logo.svg" alt="Setto"><h1 class="ph1">Caja del equipo</h1>
      <label class="f">Email<input id="lEmail" type="email" autocomplete="username" required></label>
      <label class="f">Contraseña<input id="lPass" type="password" autocomplete="current-password" required></label>
      ${msg ? `<p class="err">${esc(msg)}</p>` : ""}
      <button class="btn solid big" type="submit">Entrar</button>
      <p class="hintp">Es el mismo usuario del panel de pedidos.</p></form></div>`;
    $("#login").addEventListener("submit", async (e) => {
      e.preventDefault();
      const r = await sb.auth.signInWithPassword({ email: $("#lEmail").value.trim(), password: $("#lPass").value });
      if (r.error) return drawLogin(r.error.message === "Invalid login credentials" ? "Email o contraseña incorrectos." : r.error.message);
      start();
    });
  }
  async function start() {
    app.innerHTML = `<div class="loading">Cargando la caja…</div>`;
    const u = (await sb.auth.getSession()).data.session;
    if (!u) return drawLogin();
    const st = await sb.from("staff").select("user_id").eq("user_id", u.user.id).maybeSingle();
    if (st.error || !st.data) { app.innerHTML = `<div class="loginwrap"><div class="loginbox"><h1 class="ph1">Usuario sin permiso</h1><p>Este usuario no está habilitado como equipo de Setto.</p></div></div>`; return; }
    try { await loadAll(); }
    catch (e) {
      app.innerHTML = `<div class="loginwrap"><div class="loginbox"><h1 class="ph1">Falta instalar la caja</h1><p>La base todavía no tiene las tablas de la caja. Corré <b>supabase/migrations/006_caja.sql</b> en el SQL Editor de Supabase.</p><p class="err">${esc(e.message)}</p></div></div>`;
      return;
    }
    drawShell(); render();
    if (dash) dash.cargar(); // en segundo plano: márgenes y subas de insumos (aviso en Inicio y en la barra)
    if (!S.socios.some((s) => s.nombre === S.me)) whoSheet(true);
    else if (location.hash === "#compras/voz") { history.replaceState(null, "", "#compras"); escuchar(); } // atajo "Anotar compra" del ícono
    sb.channel("caja-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "caja_movimientos" }, softReload)
      .on("postgres_changes", { event: "*", schema: "public", table: "caja_stock_mov" }, softReload)
      .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, softReload)
      .on("postgres_changes", { event: "*", schema: "public", table: "caja_tareas" }, softReload)
      .on("postgres_changes", { event: "*", schema: "public", table: "caja_compras" }, softReload)
      .subscribe();
    document.addEventListener("visibilitychange", () => { if (!document.hidden) softReload(); });
  }

  /* ---------- estructura ---------- */
  const ICONS = {
    inicio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/></svg>',
    plata: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="12" rx="3"/><circle cx="12" cy="12" r="2.6"/><path d="M6.5 12h.01M17.5 12h.01"/></svg>',
    stock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/></svg>',
    recetas: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8h12l-1.4 12H7.4z"/><path d="M5 8h14M9 8l.6-4h4.8L15 8M7 14h10"/></svg>',
    numeros: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
  };
  /* Cinco secciones; adentro de cada una, sus pantallas. La clave es la vista (y la pestaña de Costos, si es de ahí). */
  const SECC = [
    ["inicio", "Inicio", [["inicio", "Resumen"], ["tareas", "Tareas"]]],
    ["plata", "Plata", [["movs", "Movimientos"], ["retiros", "Retiros"], ["inversion", "Inversión"]]],
    ["stock", "Stock", [["stock", "Lo que hay"], ["merma", "Merma"], ["compras", "Comprar"], ["costos/insumos", "Precios"]]],
    ["recetas", "Recetas", [["costos/productos", "Productos"], ["costos/preps", "Preparaciones"]]],
    ["numeros", "Números", [["dash", "Dashboard"], ["costos/graficos", "Gráficos"], ["costos/fijos", "Costos fijos"]]],
  ];
  const pantalla = () => (S.view === "costos" && costos ? "costos/" + costos.cual() : S.view);
  function drawNav() {
    const p = pantalla(), sec = SECC.find(([, , xs]) => xs.some(([k]) => k === p)) || SECC[0];
    const n = { tareas: S.tareas.filter((t) => t.estado === "pendiente").length, compras: S.compras.filter((c) => c.estado === "pendiente").length };
    document.querySelectorAll(".bnav [data-sec]").forEach((b) => { if (b.dataset.sec === sec[0]) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
    const dot = (k, v, t) => { const d = $(`[data-dot="${k}"]`); if (d) { d.textContent = v; d.hidden = !v; d.title = t; } };
    dot("inicio", n.tareas, `${n.tareas} tareas pendientes`); dot("stock", n.compras, `${n.compras} para comprar`);
    $("#subnav").innerHTML = sec[2].map(([k, l]) => `<button data-go="${k}"${k === p ? ' aria-current="page"' : ""}>${l}${n[k] ? ` <span>${n[k]}</span>` : ""}</button>`).join("");
  }
  function drawShell() {
    app.innerHTML = `<header class="cbar"><div class="wrap">
        <a class="logo" href="index.html" title="Ver el sitio"><img src="img/logo.svg" alt="Setto"></a>
        <nav class="appsw" aria-label="Cambiar de app"><a href="panel.html">Pedidos<span class="n" data-pend hidden></span></a><a href="caja.html" aria-current="page">Caja</a><a href="local.html">Local</a></nav>
        <span class="sp"></span>
        <button class="mebtn" data-who><i>${esc((S.me || "?")[0])}</i>${esc(S.me || "¿Quién sos?")}</button>
      </div></header>
      <main class="cmain"><div class="wrap"><nav class="subnav" id="subnav" aria-label="Pantallas de la sección"></nav><div id="view"></div></div></main>
      <button class="fab" data-new aria-label="Cargar movimiento">+</button>
      <nav class="bnav"><div class="wrap">
        ${SECC.map(([k, l, xs]) => `<button data-sec="${k}" data-go="${xs[0][0]}">${ICONS[k]}${l}<span class="dot" data-dot="${k}" hidden></span></button>`).join("")}
      </div></nav>`;
  }
  function render() {
    if (!$("#view")) return;
    drawNav();
    const dp = $("[data-pend]"); if (dp) { dp.textContent = S.pend || ""; dp.hidden = !S.pend; dp.title = `${S.pend} pedido(s) pendiente(s)`; }
    const mb = $("[data-who]"); if (mb) mb.innerHTML = `<i>${esc((S.me || "?")[0])}</i>${esc(S.me || "¿Quién sos?")}`;
    $(".fab").hidden = !["movs", "retiros", "inversion"].includes(S.view);
    document.body.classList.remove("consel");
    const y = window.scrollY;
    ({ inicio: vInicio, movs: vMovs, retiros: vRetiros, inversion: vInversion, costos: costos ? costos.view : vInicio, dash: dash ? dash.view : vInicio, stock: vStock, merma: merma ? merma.view : vStock, tareas: vTareas, compras: vCompras }[S.view] || vInicio)();
    window.scrollTo(0, y);
  }
  // v: una vista ("stock") o una pestaña de Costos ("costos/insumos")
  function go(v) {
    const [a, t] = v.split("/");
    if (!$("#sheet").hidden) closeSheet();
    if (a === "costos" && costos) costos.tab(t || "productos");
    if (a === "dash" && S.view === "costos" && dash) dash.invalidar();
    S.view = a; history.replaceState(null, "", "#" + v.replace("/productos", "")); render(); window.scrollTo(0, 0);
  }

  /* ---------- INICIO ---------- */
  function mesStats(mes) {
    const ms = S.movs.filter((m) => m.estado === "activo" && mesDe(m.fecha) === mes);
    const sum = (t) => ms.filter((m) => m.tipo === t).reduce((a, m) => a + Number(m.monto), 0);
    const com = ms.reduce((a, m) => a + comDe(m), 0); // comisiones de tarjeta y QR: cuentan como gasto
    const porCat = (t) => {
      const o = {}; ms.filter((m) => m.tipo === t).forEach((m) => { const k = m.categoria_id || "_"; o[k] = (o[k] || 0) + Number(m.monto); });
      if (t === "gasto" && com) o.comisiones = (o.comisiones || 0) + com;
      return Object.entries(o).sort((a, b) => b[1] - a[1]);
    };
    return { ent: sum("entrada"), gas: sum("gasto") + com, com, inv: sum("inversion"), ret: sum("retiro"), aju: sum("ajuste"), n: ms.length, gc: porCat("gasto"), ec: porCat("entrada"), em: porMedio(ms), vend: vendidos(ms.filter((m) => m.tipo === "entrada")) };
  }
  /* entradas por medio de pago: [[medio, monto, cantidad]], en el orden del Local y "sin detallar" al final */
  function porMedio(ms) {
    const es = ms.filter((m) => m.tipo === "entrada" && m.estado === "activo");
    return MEDIOS.map((x) => x[0]).concat("_").map((k) => { const l = es.filter((m) => (m.medio || "_") === k); return [k, l.reduce((a, m) => a + Number(m.monto), 0), l.length]; }).filter((x) => x[2]);
  }
  function vInicio() {
    const enCaja = S.saldos.filter((s) => !porCobrar(s.id)), G = getnet();
    const total = enCaja.reduce((a, s) => a + Number(s.saldo), 0);
    const st = mesStats(S.mes), res = st.ent - st.gas;
    const deben = S.deudas.filter((d) => Math.abs(d.le_debemos) >= 1);
    const ult = S.movs.filter((m) => m.estado === "activo").slice(0, 6);
    const bars = (rows, cls) => { const mx = Math.max(1, ...rows.map((r) => r[1])); return rows.map(([k, v]) => `<div class="bar ${cls}"><span>${esc(k === "_" ? "Sin categoría" : catN(k))}</span><span class="tr"><i style="width:${Math.max(2, (v / mx) * 100)}%"></i></span><span>${fmt(v)}</span></div>`).join(""); };
    $("#view").innerHTML = `
      <h1 class="h1">Hola${S.me ? ", " + esc(S.me) : ""}</h1>
      <div class="acciones"><button class="btn solid" data-compra>Cargar compra</button><button class="btn" data-inew="gasto">Otro gasto</button><button class="btn" data-inew="entrada">Entrada</button></div>
      <div class="saldos">
        ${enCaja.map((s) => `<div class="saldo"><span class="k">${esc(s.nombre)}</span><span class="v num">${money(s.saldo)}</span>
          <span class="c">${s.ultimo_conteo ? "Contado " + cuando(s.ultimo_conteo) : "Sin conteos todavía"}</span>
          <button data-contar="${esc(s.id)}">Contar</button></div>`).join("")}
        <div class="saldo total"><span class="k">Total en caja</span><span class="v num">${money(total)}</span></div>
        ${G ? `<div class="saldo getnet"><span class="k">Getnet · a acreditar <small>no suma en el total</small></span><span class="v num">${money(G.saldo)}</span>
          <span class="c">${G.pend.length ? `${G.pend.length} venta${G.pend.length === 1 ? "" : "s"} con tarjeta, comisión ya descontada${Math.abs(G.anterior) >= 1 ? ` · ${money(G.anterior)} de antes` : ""}` : Math.abs(G.anterior) >= 1 ? "Saldo de antes, sin ventas detalladas" : "No hay nada pendiente"}</span>
          <span class="gb">${G.saldo > 0 || G.pend.length ? `<button class="on" data-acred>Getnet acreditó</button>` : ""}<button data-contar="${esc(G.id)}">Contar</button><button data-comis>Comisiones</button></span></div>` : ""}
      </div>

      ${avisoStock()}
      <h2 class="h2">Socios <small>${deben.length ? "Setto les debe" : "Nadie tiene plata puesta"}</small><span class="mores"><button class="more" data-go="inversion">Inversión</button><button class="more" data-go="retiros">Retiros</button></span></h2>
      <div class="deudas">${S.deudas.map((d) => `<div class="deuda"><span class="av">${esc(d.nombre[0])}</span>
          <span class="t"><b>${esc(d.nombre)}</b>${(() => { const r = (S.retiros || []).filter((m) => m.socio_id === d.id && retVale(m)).reduce((a, m) => a + Number(m.monto), 0); return r ? `Retiró ${fmt(r)} desde el ${CORTE_TXT}` : `Sin retiros desde el ${CORTE_TXT}`; })()}</span>
          <span class="m num ${d.le_debemos >= 1 ? "pend" : ""}">${d.le_debemos >= 1 ? fmt(d.le_debemos) : d.le_debemos <= -1 ? "debe " + fmt(d.le_debemos) : "al día"}</span>
          ${d.le_debemos >= 1 ? `<button data-devolver="${esc(d.id)}">Devolver</button>` : ""}</div>`).join("")}</div>
      ${dash ? dash.avisoHTML() : ""}

      <h2 class="h2"><span class="mesnav"><button data-mes="-1" aria-label="Mes anterior">‹</button><b>${esc(mesNombre(S.mes))}</b><button data-mes="1" aria-label="Mes siguiente">›</button></span></h2>
      <div class="kpis">
        <div class="kpi"><div class="k">Entró</div><div class="v num">${fmt(st.ent)}</div></div>
        <div class="kpi"><div class="k">Gastamos</div><div class="v num">${fmt(st.gas)}</div></div>
        <div class="kpi res ${res < 0 ? "neg" : ""}"><div class="k">Resultado</div><div class="v num">${money(res)}</div></div>
      </div>
      <p class="kpinote">Los gastos incluyen lo que pagaron los socios de su bolsillo${st.com ? ` y ${fmt(st.com)} de comisiones de tarjeta y QR` : ""}.${st.inv ? ` Inversión: ${fmt(st.inv)} (va aparte, no es gasto).` : ""}${st.ret ? ` Retiros de ganancias: ${fmt(st.ret)}.` : ""}${st.aju ? ` Diferencias por conteo: ${signed(st.aju)}.` : ""}</p>
      ${st.em.length || st.gc.length || st.ec.length || st.vend.length ? `<button class="ghost foldbtn" data-detmes>${S.detMes ? "Ocultar" : "Ver"} el detalle del mes</button>` : ""}
      ${S.detMes ? `<div>${st.em.length ? (() => { const mx = Math.max(1, ...st.em.map((x) => x[1])); return `<div class="bars medios"><b style="font-size:.85rem">¿Cómo pagaron?</b>${st.em.map(([k, v, n]) => `<button class="bar in" data-vermedio="${k}"><span>${esc(k === "_" ? SINMEDIO : medioN(k))}<small>${n} ${n === 1 ? "cobro" : "cobros"} · ${Math.round((v / (st.ent || 1)) * 100)}%</small></span><span class="tr"><i style="width:${Math.max(2, (v / mx) * 100)}%"></i></span><span>${fmt(v)}</span></button>`).join("")}<span class="kpinote" style="margin:0">Es lo que pagó el cliente, antes de comisiones. Tocá uno para ver sus cobros.</span></div>`; })() : ""}
      ${st.gc.length ? `<div class="bars"><b style="font-size:.85rem">¿En qué se fue?</b>${bars(st.gc, "")}</div>` : ""}
      ${st.ec.length ? `<div class="bars"><b style="font-size:.85rem">¿De dónde entró?</b>${bars(st.ec, "in")}</div>` : ""}
      ${st.vend.length ? (() => { const mx = Math.max(1, ...st.vend.map((x) => x[1].q)); return `<div class="bars"><b style="font-size:.85rem">¿Qué se vendió?</b>${st.vend.slice(0, 8).map(([n, x]) => `<div class="bar in"><span>${esc(n)}</span><span class="tr"><i style="width:${Math.max(2, (x.q / mx) * 100)}%"></i></span><span>${x.q} u.</span></div>`).join("")}<span class="kpinote" style="margin:0">Solo las entradas cargadas con productos. Los pedidos web están en Números → Dashboard.</span></div>`; })() : ""}</div>` : ""}

      <h2 class="h2">Últimos movimientos <button class="more" data-go="movs">Ver todos</button></h2>
      ${ult.length ? `<div class="movs">${ult.map(movRow).join("")}</div>` : `<div class="emptyc"><img src="img/mochito-lie.png" alt=""><span>Todavía no hay movimientos. Cargá el primero con los botones de arriba.</span></div>`}`;
  }
  function movRow(m) {
    const t = TIPOS[m.tipo], im = impacto(m), an = m.estado === "anulado";
    const sub = [CONCAT.includes(m.tipo) ? (m.tipo === "inversion" ? "Inversión · " : "") + catN(m.categoria_id) : t.l, !DEPAGO.includes(m.tipo) ? quienN(m) : null, m.registro].filter(Boolean).join(" · ");
    return `<button class="mov ${an ? "anul" : ""}" data-mov="${m.id}">
      <span class="ic ${t.cls}">${t.ic}</span>
      <span class="t"><b>${esc(m.detalle || t.l)}</b><span>${esc(sub)}${an ? '<span class="tagx warn">anulado</span>' : ""}</span></span>
      <span class="a ${im.cls}">${im.txt}<small>${esc(im.sub)}</small></span></button>`;
  }

  /* ---------- MOVIMIENTOS ---------- */
  function vMovs() {
    const f = S.f, q = f.q.trim().toLowerCase();
    let list = S.movs.filter((m) => mesDe(m.fecha) === S.mes);
    if (!f.anul) list = list.filter((m) => m.estado === "activo");
    if (f.tipo === "sincat") list = list.filter((m) => ["entrada", "gasto"].includes(m.tipo) && !m.categoria_id);
    else if (f.tipo === "socios") list = list.filter((m) => ["aporte", "devolucion", "retiro"].includes(m.tipo) || (DEPAGO.includes(m.tipo) && (m.socio_id || m.persona)));
    else if (f.tipo !== "todos") list = list.filter((m) => m.tipo === f.tipo);
    if (f.cuenta !== "todas") list = list.filter((m) => m.cuenta_id === f.cuenta || m.cuenta_destino_id === f.cuenta);
    if (f.medio !== "todos") list = list.filter((m) => m.tipo === "entrada" && (m.medio || "_") === f.medio);
    const hayMedio = porMedio(S.movs.filter((m) => mesDe(m.fecha) === S.mes)).map((x) => x[0]);
    if (q) list = list.filter((m) => ((m.tipo === "entrada" ? medioN(m.medio) + " " : "") + m.detalle + " " + catN(m.categoria_id) + " " + m.registro + " " + (quienN(m) || "") + " " + m.monto).toLowerCase().includes(q));
    const days = {}; list.forEach((m) => (days[m.fecha] = days[m.fecha] || []).push(m));
    const sinCat = S.movs.filter((m) => m.estado === "activo" && ["entrada", "gasto"].includes(m.tipo) && !m.categoria_id && mesDe(m.fecha) === S.mes).length;
    const chip = (k, v, l) => `<button class="chip" data-f="${k}" data-v="${v}" aria-pressed="${S.f[k] === v}">${l}</button>`;
    $("#view").innerHTML = `
      <h1 class="h1" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">Movimientos <span class="mesnav" style="margin-left:auto;font-family:var(--texto);font-size:1rem"><button data-mes="-1" aria-label="Mes anterior">‹</button><b>${esc(mesNombre(S.mes))}</b><button data-mes="1" aria-label="Mes siguiente">›</button></span></h1>
      <input class="search" id="mq" placeholder="Buscar detalle, monto, categoría, pago o persona" value="${esc(f.q)}">
      <div class="filters">${chip("tipo", "todos", "Todos")}${chip("tipo", "entrada", "Entradas")}${chip("tipo", "gasto", "Gastos")}${chip("tipo", "inversion", "Inversión")}${chip("tipo", "socios", "Socios")}${chip("tipo", "transferencia", "Transferencias")}${chip("tipo", "ajuste", "Conteos")}${sinCat ? chip("tipo", "sincat", `Sin categoría (${sinCat})`) : ""}</div>
      <div class="filters">${chip("cuenta", "todas", "Todas las cuentas")}${S.cuentas.map((c) => chip("cuenta", c.id, esc(c.nombre))).join("")}<button class="chip" data-anul aria-pressed="${f.anul}">Ver anulados</button></div>
      ${hayMedio.length || f.medio !== "todos" ? `<div class="filters" role="group" aria-label="Cómo pagaron"><span class="flab">Cómo pagaron</span>${chip("medio", "todos", "Todos")}${MEDIOS.map(([k, , c]) => chip("medio", k, c)).join("")}${hayMedio.includes("_") || f.medio === "_" ? chip("medio", "_", "Sin detallar") : ""}</div>` : ""}
      ${f.medio !== "todos" && list.length ? (() => { const v = list.filter((m) => m.estado === "activo"); return `<p class="medtot">${esc(f.medio === "_" ? SINMEDIO : medioN(f.medio))}: <b class="num">${fmt(v.reduce((a, m) => a + Number(m.monto), 0))}</b> en ${v.length} ${v.length === 1 ? "cobro" : "cobros"}</p>`; })() : ""}
      ${Object.keys(days).length ? Object.entries(days).map(([d, ms]) => {
        const net = ms.filter((m) => m.estado === "activo").reduce((a, m) => a + Object.values(efectos(m).cuentas).reduce((x, y) => x + y, 0), 0);
        return `<div class="day"><div class="dayh"><span>${esc(diaNombre(d))}</span><span class="num">${net ? signed(net) : ""}</span></div><div class="movs">${ms.map(movRow).join("")}</div></div>`;
      }).join("") : `<div class="emptyc"><img src="img/mochito-lie.png" alt=""><span>No hay movimientos con esos filtros.</span></div>`}
      <div class="toolsrow"><button class="ghost" data-csv>Descargar ${esc(mesNombre(S.mes))} (CSV)</button></div>`;
  }
  function csvMes() {
    const rows = S.movs.filter((m) => mesDe(m.fecha) === S.mes).slice().reverse();
    const head = ["Fecha", "Tipo", "Detalle", "Categoría", "Monto", "Cómo pagó", "Comisión", "Cuenta", "Cuenta destino", "Socio", "Efecto en caja", "Cargó", "Estado", "Motivo anulación", "Productos"];
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [head.map(q).join(";")].concat(rows.map((m) => {
      const ef = Object.values(efectos(m).cuentas).reduce((a, b) => a + b, 0);
      return [m.fecha, TIPOS[m.tipo].l, m.detalle, CONCAT.includes(m.tipo) ? catN(m.categoria_id) : "", String(m.monto).replace(".", ","), m.tipo === "entrada" ? medioN(m.medio) : "", comDe(m) ? String(comDe(m)).replace(".", ",") : "", m.cuenta_id ? cuentaN(m.cuenta_id) : "", m.cuenta_destino_id ? cuentaN(m.cuenta_destino_id) : "", m.socio_id ? socioN(m.socio_id) : "", String(ef).replace(".", ","), m.registro, m.estado, m.anulado_motivo || "", (m.items || []).map(lineaTxt).join(" + ")].map(q).join(";");
    }));
    const blob = new Blob(["﻿" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `setto-caja-${S.mes}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* ---------- RETIROS (por semana o mes, por socio) ---------- */
  /* Inauguración del local: los retiros de socios arrancan de cero desde este día (los anteriores siguen guardados y se ven con "Ver antes"). */
  const CORTE_RET = "2026-12-16", CORTE_TXT = "16/12";
  const retVale = (m) => m.estado === "activo" && m.fecha >= CORTE_RET;
  const fd = (d) => { const [y, m, dd] = d.split("-").map(Number); return new Date(y, m - 1, dd); };
  const iso = (dt) => dt.getFullYear() + "-" + String(dt.getMonth() + 1).padStart(2, "0") + "-" + String(dt.getDate()).padStart(2, "0");
  const lunes = (d) => { const t = fd(d); t.setDate(t.getDate() - ((t.getDay() + 6) % 7)); return iso(t); };
  const masDias = (d, n) => { const t = fd(d); t.setDate(t.getDate() + n); return iso(t); };
  /* clave del período: lunes de la semana (yyyy-mm-dd) o mes (yyyy-mm) */
  const perDe = (d, modo) => (modo === "mes" ? mesDe(d) : lunes(d));
  const perMov = (k, modo, n) => (modo === "mes" ? mesMov(k, n) : masDias(k, 7 * n));
  const perNombre = (k, modo) => {
    if (modo === "mes") return mesNombre(k);
    const a = fd(k), b = fd(masDias(k, 6)), mes = (x) => x.toLocaleDateString("es-AR", { month: "short" }).replace(".", "");
    return a.getMonth() === b.getMonth() ? `${a.getDate()} al ${b.getDate()} ${mes(b)}` : `${a.getDate()} ${mes(a)} al ${b.getDate()} ${mes(b)}`;
  };
  const diaCorto = (d) => { const t = fd(d).toLocaleDateString("es-AR", { weekday: "short", day: "numeric", month: "short" }).replace(/\./g, ""); return t[0].toUpperCase() + t.slice(1); };
  function vRetiros() {
    const R = S.r, act = perDe(hoy(), R.modo), cur = perDe(R.ref, R.modo);
    const socs = S.socios.filter((s) => s.activo || S.retiros.some((m) => m.socio_id === s.id));
    const verSocs = R.socio === "todos" ? socs : socs.filter((s) => s.id === R.socio);
    const todos = S.retiros.filter((m) => (R.antes ? m.estado === "activo" : retVale(m)) && (R.socio === "todos" || m.socio_id === R.socio));
    const nAntes = S.retiros.filter((m) => m.estado === "activo" && m.fecha < CORTE_RET).length, tope = !R.antes && cur <= perDe(CORTE_RET, R.modo);
    const enPer = todos.filter((m) => perDe(m.fecha, R.modo) === cur).sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : a.created_at < b.created_at ? 1 : -1));
    const suma = (ms, sid) => ms.filter((m) => !sid || m.socio_id === sid).reduce((a, m) => a + Number(m.monto), 0);
    const tot = suma(enPer), mx = Math.max(1, ...verSocs.map((s) => suma(enPer, s.id)));
    /* historial: desde el primer retiro hasta el período actual (máx. 12 filas) */
    const prim = todos.length ? todos.reduce((a, m) => (m.fecha < a ? m.fecha : a), hoy()) : hoy();
    const hist = []; for (let k = act, i = 0; k >= perDe(prim, R.modo) && i < 12; k = perMov(k, R.modo, -1), i++) hist.push(k);
    const histRow = (k) => { const ms = todos.filter((m) => perDe(m.fecha, R.modo) === k); return { k, ms, t: suma(ms), dias: new Set(ms.map((m) => m.fecha)).size }; };
    const rows = hist.map(histRow), conRet = rows.filter((r) => r.t > 0);
    const prom = rows.length ? rows.reduce((a, r) => a + r.t, 0) / rows.length : 0;
    const chip = (k, v, l) => `<button class="chip" data-rf="${k}" data-v="${esc(v)}" aria-pressed="${R[k] === v}">${esc(l)}</button>`;
    const days = {}; enPer.forEach((m) => (days[m.fecha] = days[m.fecha] || []).push(m));
    const unidad = R.modo === "mes" ? "mes" : "semana";
    $("#view").innerHTML = `
      <h1 class="h1">Retiros de socios</h1>
      <div class="filters">${chip("modo", "semana", "Por semana")}${chip("modo", "mes", "Por mes")}</div>
      <div class="filters">${chip("socio", "todos", "Todos")}${socs.map((s) => chip("socio", s.id, s.nombre)).join("")}</div>
      <div class="rhead"><span class="mesnav"><button data-rper="-1" aria-label="Período anterior" ${tope ? "disabled" : ""}>‹</button><b>${esc(R.modo === "semana" && cur === act ? "Esta semana" : perNombre(cur, R.modo))}</b><button data-rper="1" aria-label="Período siguiente" ${cur >= act ? "disabled" : ""}>›</button></span>
        ${cur !== act ? `<button class="more" data-rhoy>Volver a hoy</button>` : ""}</div>
      <p class="kpinote rcorte">${R.antes ? `Mostrando también los retiros de antes de la inauguración.` : `Desde la inauguración (${CORTE_TXT}) los retiros arrancan de cero.`}${nAntes ? ` <button class="more" data-rantes>${R.antes ? "Ver solo desde el " + CORTE_TXT : `Ver los ${nAntes} de antes`}</button>` : ""}</p>
      ${R.modo === "semana" ? `<p class="kpinote" style="margin-top:0">Lunes a domingo · ${esc(perNombre(cur, "semana"))}</p>` : ""}
      <div class="rsoc">${verSocs.map((s) => { const v = suma(enPer, s.id), n = enPer.filter((m) => m.socio_id === s.id).length;
        return `<div class="rs"><span class="av">${esc(s.nombre[0])}</span><span class="t"><b>${esc(s.nombre)}</b><span>${n ? `${n} retiro${n > 1 ? "s" : ""}` : "Sin retiros"}</span></span>
          <span class="tr"><i style="width:${v ? Math.max(3, (v / mx) * 100) : 0}%"></i></span><span class="m num">${fmt(v)}</span></div>`; }).join("")}
        ${verSocs.length > 1 ? `<div class="rs tot"><span class="t"><b>Total del ${unidad}</b></span><span class="m num">${fmt(tot)}</span></div>` : ""}</div>

      <h2 class="h2">Días de retiro <small>${enPer.length ? `${Object.keys(days).length} día${Object.keys(days).length > 1 ? "s" : ""}` : ""}</small><button class="more" data-rnew>+ Cargar retiro</button></h2>
      ${enPer.length ? Object.entries(days).map(([d, ms]) => `<div class="day"><div class="dayh"><span>${esc(diaNombre(d))}</span><span class="num">${fmt(suma(ms))}</span></div><div class="movs">${ms.map(movRow).join("")}</div></div>`).join("")
        : `<div class="emptyc"><img src="img/mochito-lie.png" alt=""><span>Nadie retiró ${R.socio === "todos" ? "" : "acá "}en ${R.modo === "mes" ? "este mes" : "esta semana"}.</span></div>`}

      <h2 class="h2">Historial por ${unidad} <small>${conRet.length ? `promedio ${fmt(Math.round(prom))} por ${unidad}` : ""}</small></h2>
      ${rows.length ? `<div class="rhist">${rows.map((r) => { const dias = r.ms.map((m) => m.fecha).filter((x, i, a) => a.indexOf(x) === i).sort();
        return `<button class="rh ${r.k === cur ? "on" : ""} ${r.t ? "" : "cero"}" data-rir="${r.k}"><span class="rt"><b>${esc(perNombre(r.k, R.modo))}</b><b class="num">${r.t ? fmt(r.t) : "$0"}</b></span>
          ${verSocs.length > 1 ? `<span class="rp">${verSocs.map((s) => `<span class="${suma(r.ms, s.id) ? "" : "z"}">${esc(s.nombre)} <b class="num">${fmt(suma(r.ms, s.id))}</b></span>`).join("")}</span>` : ""}
          <span class="rd">${dias.length ? `${dias.length} día${dias.length > 1 ? "s" : ""}: ${dias.map(diaCorto).join(" · ")}` : "Sin retiros"}</span></button>`; }).join("")}</div>` : ""}
      <p class="kpinote">Se cuenta por la fecha del retiro, no por cuándo se cargó. Los anulados no suman.</p>
      <div class="toolsrow"><button class="ghost" data-rcsv>Descargar retiros (CSV)</button></div>`;
  }
  function csvRetiros() {
    const R = S.r, rows = S.retiros.filter((m) => (R.antes ? m.estado === "activo" : retVale(m)) && (R.socio === "todos" || m.socio_id === R.socio)).slice().sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [["Fecha", "Semana (lunes)", "Mes", "Socio", "Monto", "Cuenta", "Detalle", "Cargó"].map(q).join(";")].concat(rows.map((m) =>
      [m.fecha, lunes(m.fecha), mesDe(m.fecha), socioN(m.socio_id), String(m.monto).replace(".", ","), cuentaN(m.cuenta_id), m.detalle, m.registro].map(q).join(";")));
    const blob = new Blob(["\ufeff" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `setto-retiros-${hoy()}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* ---------- INVERSIÓN (aportes, compras para el local y devoluciones) ----------
     La deuda con los socios es de todos: se reparte en partes iguales entre los socios activos.
     "A favor" = lo que Setto le debe a ese socio menos su parte de la deuda total. */
  function invStats() {
    const socs = S.socios.filter((s) => s.activo), n = Math.max(1, socs.length);
    const ms = (S.inv || []).filter((m) => m.estado === "activo");
    const sum = (f) => ms.filter(f).reduce((a, m) => a + Number(m.monto), 0);
    const deuda = (id) => Number((S.deudas.find((d) => d.id === id) || {}).le_debemos || 0);
    const pers = personas(), aPers = pers.reduce((a, x) => a + Math.max(0, x.debe), 0);
    const aSocios = socs.reduce((a, s) => a + deuda(s.id), 0), total = aSocios + aPers, parte = total / n;
    const porSocio = socs.map((s) => ({
      s,
      puso: sum((m) => m.socio_id === s.id && ["aporte", "inversion"].includes(m.tipo)),
      bolsillo: sum((m) => m.socio_id === s.id && m.tipo === "gasto"),
      devuelto: sum((m) => m.socio_id === s.id && m.tipo === "devolucion"),
      debe: deuda(s.id),
      neto: Math.round((deuda(s.id) - parte) * 100) / 100,
    }));
    const invs = ms.filter((m) => m.tipo === "inversion");
    const cats = {}; invs.forEach((m) => { const k = m.categoria_id || "_"; cats[k] = (cats[k] || 0) + Number(m.monto); });
    return {
      socs, n, total, aSocios, aPers, pers, parte, porSocio, invs,
      invertido: sum((m) => m.tipo === "inversion"), deCaja: sum((m) => m.tipo === "inversion" && m.cuenta_id),
      aportado: sum((m) => m.tipo === "aporte" && m.socio_id), devuelto: sum((m) => m.tipo === "devolucion" && m.socio_id),
      cats: Object.entries(cats).sort((a, b) => b[1] - a[1]),
    };
  }
  function vInversion() {
    const I = invStats(), mx = Math.max(1, ...I.cats.map((c) => c[1]));
    const lista = (S.inv || []).filter((m) => m.estado === "activo" && m.tipo !== "gasto");
    const months = {}; lista.forEach((m) => (months[mesDe(m.fecha)] = months[mesDe(m.fecha)] || []).push(m));
    const sinMig = !S.cats.some((c) => c.tipo === "inversion"), sinPers = !sinMig && !tienePersona();
    $("#view").innerHTML = `
      <h1 class="h1">Inversión</h1>
      <p class="muted" style="font-size:.88rem;margin-bottom:12px">Lo que ponemos para armar el local. No cuenta como gasto del mes ni como retiro de ganancias.</p>
      ${sinMig ? `<p class="note">Falta instalar la inversión en la base: corré <b>supabase/migrations/069_caja_inversion.sql</b> en el SQL Editor de Supabase.</p>` : ""}
      <div class="saldos">
        <div class="saldo"><span class="k">Invertido en el local</span><span class="v num">${fmt(I.invertido)}</span><span class="c">${I.invertido ? `${fmt(I.deCaja)} salió de la caja` : "Todavía nada"}</span></div>
        <div class="saldo"><span class="k">Aportes de socios</span><span class="v num">${fmt(I.aportado)}</span><span class="c">${I.devuelto ? `Ya se devolvió ${fmt(I.devuelto)}` : "Sin devoluciones"}</span></div>
        ${I.pers.length ? `<div class="saldo"><span class="k">Otras personas</span><span class="v num">${fmt(I.aPers)}</span><span class="c">Se les debe · ${I.pers.length} ${I.pers.length > 1 ? "personas" : "persona"}</span></div>` : ""}
        <div class="saldo total itot${I.aPers ? " conp" : ""}"><span class="k">${I.aPers ? "Setto debe en total" : "Setto les debe a los socios"}</span><span class="v num">${money(I.total)}</span>${I.aPers ? `<span class="c">${fmt(I.aSocios)} a socios · ${fmt(I.aPers)} a otras personas</span>` : ""}</div>
      </div>
      ${sinPers ? `<p class="note">Para anotar a otras personas (no socios) falta correr <b>supabase/migrations/075_caja_inversion_personas.sql</b> en el SQL Editor de Supabase.</p>` : ""}
      <div class="btnrow invbtns"><button class="btn" data-inew="aporte">+ Aporte</button><button class="btn" data-inew="inversion">+ Compra</button><button class="btn" data-inew="devolucion">+ Devolución</button></div>

      <h2 class="h2">Cada socio</h2>
      <div class="invsoc">${I.porSocio.map((x) => `<div class="isoc"><span class="iav">${esc(x.s.nombre[0])}</span>
          <div class="inm"><b>${esc(x.s.nombre)}</b><small>Puso ${fmt(x.puso)}${x.bolsillo ? ` · gastos de su bolsillo ${fmt(x.bolsillo)}` : ""} · le devolvieron ${fmt(x.devuelto)}</small></div>
          <div class="ival num ${x.debe >= 1 ? "pend" : ""}">${x.debe >= 1 ? fmt(x.debe) : x.debe <= -1 ? "debe " + fmt(x.debe) : "al día"}${x.debe >= 1 ? "<small>le debemos</small>" : ""}</div>
          ${x.debe >= 1 ? `<button class="idev" data-devolver="${esc(x.s.id)}">Devolver</button>` : ""}</div>`).join("")}</div>

      ${I.pers.length ? `<h2 class="h2">Otras personas <small>no son socios</small></h2>
      <div class="invsoc">${I.pers.map((x) => `<div class="isoc iper"><span class="iav">${esc(x.nombre[0].toUpperCase())}</span>
          <div class="inm"><b>${esc(x.nombre)}</b><small>Puso ${fmt(x.puso)} · le devolvieron ${fmt(x.devuelto)}</small></div>
          <div class="ival num ${x.debe >= 1 ? "pend" : ""}">${x.debe >= 1 ? fmt(x.debe) : x.debe <= -1 ? "devolvimos de más " + fmt(-x.debe) : "al día"}${x.debe >= 1 ? "<small>le debemos</small>" : ""}</div>
          ${x.debe >= 1 ? `<button class="idev" data-pdev="${esc(x.nombre)}">Devolver</button>` : ""}</div>`).join("")}</div>` : ""}

      <h2 class="h2">En partes iguales <small>${I.n} socios</small></h2>
      ${I.total >= 1 ? `<div class="rsoc">
          <p class="kpinote" style="margin:0">La deuda es de los ${I.n}${I.aPers ? " (también la que tenemos con otras personas)" : ""}: a cada uno le toca <b>${fmt(I.parte)}</b>.</p>
          ${I.porSocio.map((x) => `<div class="rs ireparto"><span class="av">${esc(x.s.nombre[0])}</span><span class="t"><b>${esc(x.s.nombre)}</b></span>
            <span class="m num ${x.neto >= 1 ? "pos" : x.neto <= -1 ? "neg" : ""}">${x.neto >= 1 ? `+${fmt(x.neto)} a favor` : x.neto <= -1 ? `le toca cubrir ${fmt(x.neto)}` : "parejo"}</span></div>`).join("")}
        </div>
        <p class="kpinote">"A favor" es lo que puso de más que los demás. Cada devolución de la caja baja la deuda y la parte de cada uno por igual.</p>`
        : `<div class="emptyc"><img src="img/mochito-lie.png" alt=""><span>Setto no le debe nada a ningún socio. Están parejos.</span></div>`}

      ${I.cats.length ? `<div class="bars"><b style="font-size:.85rem">¿En qué se invirtió?</b>${I.cats.map(([k, v]) => `<div class="bar"><span>${esc(k === "_" ? "Sin categoría" : catN(k))}</span><span class="tr"><i style="width:${Math.max(2, (v / mx) * 100)}%"></i></span><span>${fmt(v)}</span></div>`).join("")}</div>` : ""}

      <h2 class="h2">Movimientos de inversión</h2>
      ${lista.length ? Object.entries(months).map(([k, ms]) => `<div class="day"><div class="dayh"><span>${esc(mesNombre(k))}</span></div><div class="movs">${ms.map(movRow).join("")}</div></div>`).join("")
        : `<div class="emptyc"><img src="img/mochito-lie.png" alt=""><span>Todavía no hay aportes ni compras de inversión.</span></div>`}
      <div class="toolsrow"><button class="ghost" data-icsv>Descargar inversión (CSV)</button></div>`;
  }
  function csvInversion() {
    const rows = (S.inv || []).filter((m) => m.estado === "activo").slice().sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [["Fecha", "Tipo", "Detalle", "Categoría", "Monto", "Cuenta", "Quién", "Socio o no", "Cargó"].map(q).join(";")].concat(rows.map((m) =>
      [m.fecha, TIPOS[m.tipo].l, m.detalle, CONCAT.includes(m.tipo) ? catN(m.categoria_id) : "", String(m.monto).replace(".", ","), m.cuenta_id ? cuentaN(m.cuenta_id) : "", quienN(m) || "", m.persona ? "Otra persona" : m.socio_id ? "Socio" : "", m.registro].map(q).join(";")));
    const blob = new Blob(["﻿" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `setto-inversion-${hoy()}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* ---------- hoja (bottom sheet) ---------- */
  function openSheet(html, onMount) {
    const sh = $("#sheet"); sh.onclick = sh.oninput = sh.onsubmit = sh.onchange = sh.onpointerdown = null; // que no queden manejadores de la hoja anterior
    sh.innerHTML = `<div class="grab"></div>${html}`; sh.hidden = false; $("#sheetBg").hidden = false;
    document.body.style.overflow = "hidden"; if (onMount) onMount(sh);
  }
  function closeSheet() { $("#sheet").hidden = true; $("#sheetBg").hidden = true; $("#sheet").innerHTML = ""; document.body.style.overflow = ""; }
  const needMe = () => { if (!S.me) { whoSheet(); toast("Primero elegí quién sos"); return false; } return true; };
  /* Recetas, precios y costos (js/caja-costos.js): sus pestañas se reparten en las secciones del menú */
  const costos = window.CajaCostos ? window.CajaCostos({ sb, $, esc, fail, toast, openSheet, closeSheet, needMe, me: () => S.me, view: () => S.view,
    nav: () => drawNav(), compra: true, mochi: (pid) => mochiSheet(pid ? (S.stockDe || {})[pid] : null), esMochi: (pid) => !!(S.stockDe || {})[pid], cambio: () => { if (S.view !== "costos") softReload(); }, stockHTML: (id) => stockDeHTML(id) }) : null;
  /* Cargar compra (js/caja-compra.js): gasto + precio + stock + lista, todo en una */
  const compra = window.CajaCompra ? window.CajaCompra({ sb, $, esc, fail, toast, openSheet, closeSheet, needMe, S, fmt, parseMoney, hoy, me: () => S.me,
    qty: (n, u) => qty(n, u), norm: (t) => stNorm(t), lugKey: (t) => lugKey(t), lugares: () => lugares(), stockDe: (item) => insId({ id: item }),
    listo: async () => { S.csel.clear(); if (costos) costos.invalidar(); if (dash) dash.invalidar(); await loadAll(); render(); } }) : null;
  /* Merma y mochis en el mostrador (js/merma.js, migración 095) */
  const merma = window.SettoMerma ? window.SettoMerma({ sb, esc, fail, toast, openSheet: (h) => openSheet(h), closeSheet: () => closeSheet(), needMe: () => needMe(), me: () => S.me, hoy, vista: () => S.view, listo: () => softReload() }) : null;
  /* Dashboard (js/caja-dash.js): ventas, costo de lo vendido, ganancia por día y turno, márgenes y subas de insumos */
  const dash = window.CajaDash && window.CostosCalc ? window.CajaDash({ sb, $, esc, fail, toast, needMe, me: () => S.me, view: () => S.view,
    setDot: (k) => { const el = $('[data-dot="numeros"]'); if (el) { el.textContent = k ? "!" : ""; el.hidden = !k; el.title = k ? `${k} suba(s) de insumos para revisar` : ""; } },
    refrescar: () => { if (S.view === "inicio") render(); } }) : null;

  function whoSheet(first) {
    openSheet(`<div class="sh"><h3>¿Quién está usando la caja?</h3>${first ? "" : '<button class="x" data-close aria-label="Cerrar">×</button>'}</div>
      <p class="muted" style="margin-bottom:14px;font-size:.9rem">Queda guardado en este celular. Todo lo que cargues va a figurar a tu nombre.</p>
      <div class="who-grid">${S.socios.filter((s) => s.activo).map((s) => `<button data-iam="${esc(s.nombre)}" aria-pressed="${S.me === s.nombre}"><i>${esc(s.nombre[0])}</i>${esc(s.nombre)}</button>`).join("")}</div>`);
  }

  /* --- qué se vendió: productos de la carta en una entrada ---
     Cada línea es { id, nombre, size, qty, precio (unitario), mochis? } con el mismo formato que los pedidos web,
     así la base descuenta los mochis igual que con un pedido (migración 048). El monto sigue siendo editable. */
  const prodPor = (id) => (S.prods || []).find((p) => p.id === id);
  const formatoDe = (p) => (p.categoria === "especial" ? p.formato || "mochi" : p.categoria);
  const conTam = (p) => ["set", "dirty"].includes(formatoDe(p));
  const precioDe = (p, size) => Number((conTam(p) ? (size === "16 oz" ? p.precio_16 : p.precio_12) : p.precio) || 0);
  const nombreDe = (p) => (formatoDe(p) === "mochi" ? "Mochi " : "") + String(p.nombre || "").trim();
  const GRUPOS = [["set", "Sets"], ["dirty", "Bebidas"], ["mochi", "Mochis"], ["promo", "Promos"]];
  const lineaNueva = (p) => ({ id: p.id, nombre: nombreDe(p), size: conTam(p) ? "12 oz" : null, qty: 1, precio: precioDe(p, "12 oz"), ...(p.categoria === "promo" ? { mochis: [] } : {}) });
  const lineaTxt = (l) => `${l.qty > 1 ? l.qty + " " : ""}${l.nombre}${l.size ? " " + l.size : ""}`;
  const itemsTotal = (its) => (its || []).reduce((a, l) => a + (Number(l.qty) || 0) * (Number(l.precio) || 0), 0);
  function itemsDetalle(its) {
    let t = (its || []).map(lineaTxt).join(" + ");
    if (t.length > 140) t = t.slice(0, 137).replace(/\s*\+?\s*\S*$/, "") + "…";
    return t;
  }
  /* mochis que salen del stock (igual que caja_mochis_de_items en la base) */
  function mochisDe(its) {
    const o = {};
    (its || []).forEach((l) => {
      const p = prodPor(l.id), q = Math.max(1, Number(l.qty) || 1); if (!p) return;
      const f = formatoDe(p), m = f === "set" ? p.set_mochi : f === "mochi" ? p.id : null;
      if (m) o[m] = (o[m] || 0) + q;
      if (p.categoria === "promo") (l.mochis || []).forEach((x) => (o[x] = (o[x] || 0) + q));
    });
    return o;
  }
  const stockItem = (pid) => S.stock.find((i) => i.id === (S.stockDe || {})[pid]);
  /* lo vendido en un conjunto de movimientos: { nombre: {q, m} } */
  function vendidos(ms) {
    const o = {};
    ms.forEach((m) => (m.items || []).forEach((l) => { const x = o[l.nombre] || (o[l.nombre] = { q: 0, m: 0 }); x.q += Number(l.qty) || 0; x.m += (Number(l.qty) || 0) * (Number(l.precio) || 0); }));
    return Object.entries(o).sort((a, b) => b[1].q - a[1].q);
  }

  /* --- cargar / editar movimiento --- */
  function movForm(pre = {}, editId = null, onSaved = null) {
    if (!needMe()) return;
    const D = Object.assign({ tipo: "entrada", monto: "", detalle: "", cuenta_id: S.cuentas[0] && S.cuentas[0].id, cuenta_destino_id: null, medio: null, socio_id: null, categoria_id: null, fecha: hoy(), pagador: "caja", persona: "", esPersona: false, pnueva: false }, pre);
    if (DEPAGO.includes(D.tipo) && D.socio_id && !D.cuenta_id) D.pagador = D.socio_id;
    if (D.persona) { D.esPersona = true; if (D.tipo === "inversion") D.pagador = "persona"; if (!personas().some((x) => persKey(x.nombre) === persKey(D.persona))) D.pnueva = true; }
    /* otra persona (no socio): solo en compras de inversión, aportes y devoluciones */
    const PERS = ["inversion", "aporte", "devolucion"];
    const usaPers = () => D.esPersona && PERS.includes(D.tipo);
    const nomPers = () => String(D.persona || "").trim().replace(/\s+/g, " ");
    if (D.tipo !== "entrada" && porCobrar(D.cuenta_id)) D.cuenta_id = "mp";
    if (D.tipo === "transferencia" && !D.cuenta_destino_id) D.cuenta_destino_id = (S.cuentas.find((c) => c.id !== D.cuenta_id) || {}).id;
    /* productos vendidos: el monto y el detalle se completan solos mientras no los toquen a mano */
    D.items = (pre.items || []).map((l) => Object.assign({}, l, l.mochis ? { mochis: l.mochis.slice() } : {}));
    D.montoAuto = !String(D.monto).trim() || (D.items.length > 0 && parseMoney(D.monto) === itemsTotal(D.items));
    D.detAuto = !String(D.detalle).trim() || (D.items.length > 0 && D.detalle === itemsDetalle(D.items));
    const montoTxt = (n) => Number(n).toLocaleString("es-AR", { maximumFractionDigits: 2 });
    const sumaHtml = () => {
      const tot = itemsTotal(D.items), v = parseMoney(D.monto);
      if (!D.items.length) return "";
      return `Suma de la carta: <b class="num">${fmt(tot)}</b>${!D.montoAuto && v !== tot ? ` · cobraste ${v > 0 ? fmt(v) : "otro monto"} <button type="button" class="linkbtn" data-set="usarSuma">Usar ${fmt(tot)}</button>` : ""}`;
    };
    const vendHtml = () => {
      if (D.tipo !== "entrada" || !(S.prods || []).length) return "";
      if (!D.items.length && D.categoria_id !== "venta_directa" && !D.verItems) return `<button type="button" class="ghost vbtn" data-set="verItems" data-v="1">+ Elegir lo que se vendió <small>(descuenta stock)</small></button>`;
      const visibles = S.prods.filter((p) => p.activo !== false);
      const mochisCarta = visibles.filter((p) => p.categoria === "mochi");
      const lineas = D.items.map((l, i) => {
        const p = prodPor(l.id) || {}, cant = p.promo_cant || 5, n = (l.mochis || []).length;
        return `<div class="vl"><div class="vlt"><b>${esc(l.nombre)}</b>
            ${l.size ? `<span class="vsz">${["12 oz", "16 oz"].map((s) => `<button type="button" data-set="vsize" data-v="${i}|${s}" aria-pressed="${l.size === s}">${s.replace(" oz", "")}</button>`).join("")}</span>` : ""}</div>
          <div class="vlr"><span class="vq"><button type="button" data-set="vq" data-v="${i}|-1" aria-label="${l.qty > 1 ? "Uno menos" : "Quitar"}">${l.qty > 1 ? "−" : "×"}</button><b class="num">${l.qty}</b><button type="button" data-set="vq" data-v="${i}|1" aria-label="Uno más">+</button></span>
            <label class="vp"><span>$</span><input data-vp="${i}" inputmode="decimal" value="${esc(montoTxt(l.precio))}" aria-label="Precio de cada ${esc(l.nombre)}"></label></div>
          ${l.mochis ? `<div class="vbox"><small>Sabores: ${n} de ${cant}${n === cant ? " ✓" : ""}${n ? ` · <button type="button" class="linkbtn" data-set="vmclr" data-v="${i}">Borrar</button>` : ""}</small>
            <div class="chips">${mochisCarta.map((m) => { const c = l.mochis.filter((x) => x === m.id).length; return `<button type="button" class="chip" data-set="vmochi" data-v="${i}|${m.id}" aria-pressed="${c > 0}" ${n >= cant && !c ? "disabled" : ""}>${esc(String(m.nombre).trim())}${c > 1 ? " ×" + c : ""}</button>`; }).join("")}</div></div>` : ""}</div>`;
      }).join("");
      const grupos = GRUPOS.map(([g, lbl]) => { const ps = visibles.filter((p) => (p.categoria === "promo" ? "promo" : formatoDe(p)) === g); return ps.length ? `<div class="vg"><small>${lbl}</small><div class="chips">${ps.map((p) => `<button type="button" class="chip" data-set="vadd" data-v="${esc(p.id)}">+ ${esc(String(p.nombre).trim())}</button>`).join("")}</div></div>` : ""; }).join("");
      const mo = mochisDe(D.items), mids = Object.keys(mo);
      /* los mochis vendidos salen siempre del Café */
      const stk = mids.length ? `<div class="preview">${mids.map((pid) => { const it = stockItem(pid), p = prodPor(pid); if (!it) return `<div>${esc(p ? nombreDe(p) : pid)}: <span class="muted">sin stock vinculado, no se descuenta</span></div>`;
          const a = it.cafe, b = editId ? null : a - mo[pid]; return `<div>${esc(it.nombre)} en stock: <b>${a}</b>${b === null ? ` <span class="muted">(se rehace al guardar: −${mo[pid]})</span>` : ` → <b class="${b < 0 ? "neg" : ""}">${b}</b>${b < 0 ? ' <span class="muted">queda en negativo: revisá el stock</span>' : ""}`}</div>`; }).join("")}</div>` : "";
      return `<div class="fl vend"><span>¿Qué se vendió?</span>
        ${lineas ? `<div class="vls">${lineas}</div>` : `<p class="hintp">Tocá los productos. El precio sale de la carta y lo podés cambiar.</p>`}
        <div class="vpick">${grupos}</div>
        <p class="hintp vsuma" id="vSuma">${sumaHtml()}</p>
        ${stk}</div>`;
    };
    const syncAuto = (sh) => {
      if (D.montoAuto) D.monto = D.items.length ? montoTxt(itemsTotal(D.items)) : (D.items._had ? "" : D.monto);
      if (D.detAuto) D.detalle = itemsDetalle(D.items);
      if (sh) {
        const mi = sh.querySelector("#fMonto"), di = sh.querySelector("#fDet"), sv = sh.querySelector("#vSuma");
        if (mi && D.montoAuto) mi.value = D.monto; if (di && D.detAuto) di.value = D.detalle; if (sv) sv.innerHTML = sumaHtml();
      }
    };
    const draw = (sh) => {
      const t = D.tipo, otros = ["inversion", "aporte", "devolucion", "retiro", "transferencia"];
      const cats = S.cats.filter((c) => c.tipo === t);
      const cChips = (k, sel, list) => `<div class="chips">${list.map(([v, l]) => `<button type="button" class="chip" data-set="${k}" data-v="${esc(v)}" aria-pressed="${sel === v}">${esc(l)}</button>`).join("")}</div>`;
      const ctas = S.cuentas.filter((c) => c.activa && !c.por_cobrar).map((c) => [c.id, c.nombre]);
      const socs = S.socios.filter((s) => s.activo).map((s) => [s.id, s.nombre]);
      let campos = "";
      if (t === "entrada") campos = `<div class="fl"><span>¿Cómo pagó?</span>${cChips("medio", D.medio, MEDIOS)}${editId && !D.medio ? `<p class="hintp">Está en Mercado Pago sin detallar. Elegí cómo pagó para identificarlo.</p>` : ""}</div>`;
      /* chips de otras personas ya anotadas + "Otra persona" (escribe el nombre) */
      const pOn = usaPers(), known = personas().map((x) => x.nombre);
      const persChips = () => known.map((n) => `<button type="button" class="chip pchip" data-set="quien" data-v="p:${esc(n)}" aria-pressed="${pOn && !D.pnueva && persKey(D.persona) === persKey(n)}">${esc(n)}</button>`).join("")
        + `<button type="button" class="chip pchip" data-set="quien" data-v="p:" aria-pressed="${pOn && D.pnueva}">+ Otra persona</button>`;
      const persInput = () => pOn && D.pnueva ? `<label class="fl"><span>Nombre de quien ${t === "devolucion" ? "recibe la plata" : "puso la plata"}</span><input id="fPers" value="${esc(D.persona)}" placeholder="Ej: Papá de Lucas" maxlength="60" autocapitalize="words"></label>` : "";
      const chipsCon = (k, sel, list, extra) => `<div class="chips">${list.map(([v, l]) => `<button type="button" class="chip" data-set="${k}" data-v="${esc(v)}" aria-pressed="${!pOn && sel === v}">${esc(l)}</button>`).join("")}${extra}</div>`;
      if (t === "gasto") campos = `<div class="fl"><span>¿Quién pagó?</span>${cChips("pagador", D.pagador === "caja" ? "caja:" + D.cuenta_id : D.pagador, ctas.map(([v, l]) => ["caja:" + v, "Caja · " + l]).concat(socs.map(([v, l]) => [v, l + " (de su bolsillo)"])))}</div>`;
      if (t === "inversion") campos = `<div class="fl"><span>¿Quién pagó?</span>${chipsCon("pagador", D.pagador === "caja" ? "caja:" + D.cuenta_id : D.pagador, ctas.map(([v, l]) => ["caja:" + v, "Caja · " + l]).concat(socs.map(([v, l]) => [v, l + " (de su bolsillo)"])), persChips())}</div>${persInput()}`;
      if (t === "retiro") campos = `<div class="fl"><span>Socio</span>${cChips("socio_id", D.socio_id, socs)}</div>
        <div class="fl"><span>¿De qué cuenta sale?</span>${cChips("cuenta_id", D.cuenta_id, ctas)}</div>`;
      if (t === "aporte" || t === "devolucion") campos = `<div class="fl"><span>${t === "aporte" ? "¿Quién puso la plata?" : "¿A quién se le devuelve?"}</span>${chipsCon("socio_id", D.socio_id, socs, persChips())}</div>${persInput()}
        <div class="fl"><span>${t === "aporte" ? "¿A qué cuenta entra?" : "¿De qué cuenta sale?"}</span>${cChips("cuenta_id", D.cuenta_id, ctas)}</div>`;
      if (t === "transferencia") campos = `<div class="fl"><span>Sale de</span>${cChips("cuenta_id", D.cuenta_id, ctas)}</div><div class="fl"><span>Entra a</span>${cChips("cuenta_destino_id", D.cuenta_destino_id, ctas)}</div>`;
      const ayuda = { inversion: "Compras para armar el local: heladeras, máquinas, obra, muebles. No cuenta como gasto del mes. Si la paga un socio u otra persona de su bolsillo, Setto le queda debiendo.", aporte: "Alguien pone plata en la caja para invertir: un socio u otra persona (anotá su nombre). Setto le queda debiendo ese monto.", devolucion: "Setto le devuelve a alguien lo que puso o pagó de su bolsillo.", retiro: "Un socio se lleva ganancias. No es deuda: es reparto.", transferencia: "Mover plata entre cuentas, por ejemplo depositar efectivo en Mercado Pago. No cambia el total." }[t];
      sh.innerHTML = `<div class="grab"></div><div class="sh"><h3>${editId ? "Editar movimiento" : "Cargar movimiento"}</h3><button class="x" data-close aria-label="Cerrar">×</button></div>
        <form class="form" id="mf" autocomplete="off">
          <div class="seg">${["entrada", "gasto"].map((k) => `<button type="button" data-set="tipo" data-v="${k}" aria-pressed="${t === k}">${k === "entrada" ? "Entrada" : "Gasto"}</button>`).join("")}
            <button type="button" data-set="tipo" data-v="${otros.includes(t) ? t : "transferencia"}" aria-pressed="${otros.includes(t)}">Más</button></div>
          ${otros.includes(t) ? `<div class="chips">${otros.map((k) => `<button type="button" class="chip" data-set="tipo" data-v="${k}" aria-pressed="${t === k}">${TIPOS[k].l}</button>`).join("")}</div><p class="hintp">${ayuda}</p>` : ""}
          <label class="fl monto"><input id="fMonto" inputmode="decimal" placeholder="0" value="${esc(D.monto)}" aria-label="Monto"></label>
          <label class="fl"><span>Detalle</span><input id="fDet" value="${esc(D.detalle)}" placeholder="${t === "entrada" ? "Ej: 3 mochis + 1 Strawberry Matcha" : t === "gasto" ? "Ej: 2 cremas en Makro" : t === "inversion" ? "Ej: Seña heladera" : t === "aporte" ? "Ej: Plata de la venta del auto" : "Opcional"}" maxlength="140"></label>
          ${t === "inversion" && !cats.length ? `<p class="err">Falta instalar la inversión en la base: corré la migración 069 en el SQL Editor.</p>` : ""}
          ${cats.length ? `<div class="fl"><span>Categoría</span>${cChips("categoria_id", D.categoria_id, cats.map((c) => [c.id, c.nombre]))}</div>` : ""}
          ${t === "gasto" && !editId && compra && ["insumos", "packaging"].includes(D.categoria_id) ? `<div class="note ok ircompra"><span>¿Compraste insumos? Cargalo como compra y se suman solos el stock y los precios.</span><button type="button" class="btn sm" data-set="acompra">Pasar a compra</button></div>` : ""}
          ${vendHtml()}
          ${campos}
          <label class="fl"><span>Fecha</span><input id="fFecha" type="date" value="${esc(D.fecha)}" max="${hoy()}"></label>
          <div id="fPrev"></div>
          <p class="err" id="ferr" hidden></p>
          <button class="btn solid big" type="submit">${editId ? "Guardar cambios" : "Guardar"}</button>
          <p class="hintp" style="text-align:center">${editId ? "Edita" : "Carga"}: <b>${esc(S.me)}</b></p>
        </form>`;
      preview(sh);
      const mi = sh.querySelector("#fMonto"); if (!editId && !D._touched) mi.focus({ preventScroll: true });
      const pi = sh.querySelector("#fPers"); if (pi && D._focoPers) { D._focoPers = false; pi.focus({ preventScroll: true }); }
    };
    /* solo actualiza la vista previa (no redibuja el formulario: no se cierra el teclado) */
    const preview = (sh) => {
      const t = D.tipo, v = parseMoney(D.monto), ok = v > 0, box = sh.querySelector("#fPrev");
      sh.querySelector('button[type="submit"]').disabled = !ok;
      if (!ok) { box.innerHTML = ""; return; }
      const m = Object.assign({}, D, { monto: v });
      if (DEPAGO.includes(t)) { if (D.pagador === "caja") m.socio_id = null; else { m.cuenta_id = null; m.socio_id = D.pagador; } }
      if (t === "entrada" || t === "ajuste") m.socio_id = null;
      if (t === "entrada" && !D.medio && !editId) m.cuenta_id = null;
      let pl = null;
      if (usaPers()) {
        const nom = nomPers(), so = nom && socioPorNombre(nom);
        m.socio_id = so ? so.id : null; if (t === "inversion") m.cuenta_id = null;
        if (nom && !so) { const x = personas().find((y) => persKey(y.nombre) === persKey(nom)), dd = x ? x.debe : 0, dl = t === "devolucion" ? -v : v; pl = `Setto le debe a ${esc(nom)}: <b>${money(dd)}</b> → <b>${money(dd + dl)}</b>`; }
      }
      /* la comisión la calcula la base al guardar; acá se muestra la misma cuenta */
      const viejo = editId && movPorId(editId), kMed = t === "entrada" && D.medio && (S.medios || []).find((x) => x.id === D.medio);
      if (kMed) {
        const rige = !viejo || viejo.created_at >= kMed.desde, igual = viejo && viejo.medio === D.medio && Number(viejo.monto) === v;
        m.cuenta_id = rige ? kMed.cuenta_id : D.medio === "efectivo" ? "efectivo" : "mp";
        m.comision = igual ? viejo.comision : rige ? Math.round(v * Number(kMed.comision_pct)) / 100 : 0;
      }
      const e = efectos(m), lines = [];
      if (comDe(m)) lines.push(`Comisión ${medioN(D.medio).toLowerCase()}: <b>−${fmt(comDe(m))}</b>${porCobrar(m.cuenta_id) ? " · queda en Getnet hasta que la acrediten" : ""}`);
      if (pl) lines.push(pl);
      Object.entries(e.cuentas).forEach(([c, d]) => { const s = Number((S.saldos.find((x) => x.id === c) || {}).saldo || 0); lines.push(`${esc(cuentaN(c))}: <b>${money(s)}</b> → <b>${money(s + d)}</b>`); });
      if (e.socio) { const dd = Number((S.deudas.find((x) => x.id === e.socio) || {}).le_debemos || 0); lines.push(`Setto le debe a ${esc(socioN(e.socio))}: <b>${money(dd)}</b> → <b>${money(dd + e.deuda)}</b>`); }
      if (t === "retiro") lines.push(`${esc(socioN(D.socio_id))} se lleva ${fmt(v)} de ganancias`);
      if (editId) lines.unshift('<span class="muted">Vista previa sin descontar el valor original:</span>');
      box.innerHTML = lines.length ? `<div class="preview">${lines.map((l) => `<div>${l}</div>`).join("")}</div>` : "";
    };
    /* toques sobre los productos vendidos */
    const vendOp = (k, v) => {
      if (k === "verItems") { D.verItems = true; return; }
      if (k === "usarSuma") { D.montoAuto = true; return syncAuto(); }
      if (k === "vadd") {
        const p = prodPor(v); if (!p) return;
        const l = D.items.find((x) => x.id === p.id && !x.mochis);
        if (l) l.qty++; else D.items.push(lineaNueva(p));
        if (!D.categoria_id && S.cats.some((c) => c.id === "venta_directa")) D.categoria_id = "venta_directa";
      } else {
        const [i, a] = v.split("|"), l = D.items[+i]; if (!l) return;
        if (k === "vq") { l.qty += +a; if (l.qty < 1) D.items.splice(+i, 1); }
        if (k === "vsize") { const p = prodPor(l.id); if (p && precioDe(p, l.size) === Number(l.precio)) l.precio = precioDe(p, a); l.size = a; }
        if (k === "vmochi") { const j = l.mochis.indexOf(a), cant = (prodPor(l.id) || {}).promo_cant || 5; if (l.mochis.length < cant) l.mochis.push(a); else if (j >= 0) l.mochis.splice(j, 1); }
        if (k === "vmclr") l.mochis = [];
      }
      D.items._had = true;
      syncAuto();
    };
    openSheet("", draw);
    const sh = $("#sheet");
    sh.onclick = (e) => {
      const b = e.target.closest("[data-set]"); if (!b) return;
      D._touched = true;
      const k = b.dataset.set, v = b.dataset.v;
      D.monto = sh.querySelector("#fMonto").value; D.detalle = sh.querySelector("#fDet").value; D.fecha = sh.querySelector("#fFecha").value;
      const pin = sh.querySelector("#fPers"); if (pin) D.persona = pin.value;
      if (k === "acompra") return compra.abrir({ total: D.monto, fecha: D.fecha, cuenta_id: D.pagador === "caja" ? D.cuenta_id : null, socio_id: D.pagador === "caja" ? null : D.pagador });
      if (k === "quien") { D.esPersona = true; if (D.tipo === "inversion") D.pagador = "persona"; D.pnueva = v === "p:"; D.persona = D.pnueva ? "" : v.slice(2); D._focoPers = D.pnueva; }
      else if (k === "tipo") { if (v !== D.tipo) D.categoria_id = null; D.tipo = v; if (v !== "entrada" && porCobrar(D.cuenta_id)) D.cuenta_id = "mp"; if (D.pagador === "persona" && v !== "inversion") D.pagador = "caja"; if (v === "transferencia" && (!D.cuenta_destino_id || D.cuenta_destino_id === D.cuenta_id)) D.cuenta_destino_id = (S.cuentas.find((c) => c.id !== D.cuenta_id) || {}).id; }
      else if (k === "pagador") { D.esPersona = false; if (v.startsWith("caja:")) { D.pagador = "caja"; D.cuenta_id = v.slice(5); } else D.pagador = v; }
      else if (["verItems", "usarSuma", "vadd", "vq", "vsize", "vmochi", "vmclr"].includes(k)) vendOp(k, v);
      else if (k === "medio") { D.medio = v; D.cuenta_id = MEDIOS.find((x) => x[0] === v)[3]; }
      else { D[k] = D[k] === v && k === "categoria_id" ? null : v; if (k === "socio_id") D.esPersona = false; }
      draw(sh);
    };
    sh.oninput = (e) => {
      if (e.target.id === "fMonto") { D.monto = e.target.value; D._touched = true; D.montoAuto = !e.target.value.trim(); const sv = sh.querySelector("#vSuma"); if (sv) sv.innerHTML = sumaHtml(); preview(sh); }
      if (e.target.id === "fDet") { D.detalle = e.target.value; D.detAuto = !e.target.value.trim(); }
      if (e.target.id === "fPers") { D.persona = e.target.value; preview(sh); }
      if (e.target.id === "fFecha") D.fecha = e.target.value;
      if (e.target.dataset.vp !== undefined) { const l = D.items[+e.target.dataset.vp]; if (l) { l.precio = parseMoney(e.target.value) || 0; syncAuto(sh); preview(sh); } }
    };
    sh.onsubmit = async (e) => {
      e.preventDefault();
      const btn = sh.querySelector('button[type="submit"]'), er = sh.querySelector("#ferr");
      const v = parseMoney(D.monto);
      const row = { fecha: D.fecha || hoy(), tipo: D.tipo, detalle: (D.detalle || "").trim(), monto: v, categoria_id: CONCAT.includes(D.tipo) ? D.categoria_id : null, cuenta_id: null, cuenta_destino_id: null, socio_id: null };
      if (D.tipo === "entrada") { row.medio = D.medio; row.cuenta_id = D.medio ? MEDIOS.find((x) => x[0] === D.medio)[3] : D.cuenta_id; }
      if (DEPAGO.includes(D.tipo)) { if (D.pagador === "caja") row.cuenta_id = D.cuenta_id; else if (!usaPers()) row.socio_id = D.pagador; }
      if (["aporte", "devolucion", "retiro"].includes(D.tipo)) { row.cuenta_id = D.cuenta_id; row.socio_id = usaPers() ? null : D.socio_id; }
      /* otra persona: si escribieron el nombre de un socio, va como socio */
      const nom = usaPers() ? nomPers() : "";
      if (nom) { const so = socioPorNombre(nom); if (so) row.socio_id = so.id; else row.persona = nom; }
      if (!row.persona && pre.persona) row.persona = null;
      if (D.tipo === "transferencia") { row.cuenta_id = D.cuenta_id; row.cuenta_destino_id = D.cuenta_destino_id; }
      /* productos: solo se mandan si hay (o había), así las cargas de siempre no cambian */
      const its = D.tipo === "entrada" && D.items.length ? D.items.map((l) => Object.assign({ id: l.id, nombre: l.nombre, size: l.size || null, qty: l.qty, precio: Number(l.precio) || 0 }, l.mochis ? { mochis: l.mochis.slice() } : {})) : null;
      if (its || (pre.items && pre.items.length)) row.items = its;
      const box = (its || []).find((l) => l.mochis && l.mochis.length !== ((prodPor(l.id) || {}).promo_cant || 5));
      const msg = !(v > 0) ? "Poné un monto" : usaPers() && !nom ? "Escribí el nombre de quién puso la plata" : ["aporte", "devolucion", "retiro"].includes(D.tipo) && !row.socio_id && !row.persona ? (D.tipo === "retiro" ? "Elegí el socio" : "Elegí quién") : D.tipo === "transferencia" && row.cuenta_id === row.cuenta_destino_id ? "Elegí cuentas distintas" : CONCAT.includes(D.tipo) && !row.detalle ? "Escribí un detalle corto" : D.tipo === "entrada" && !D.medio && !editId ? "Elegí cómo pagó" : D.tipo === "inversion" && !row.categoria_id ? "Elegí en qué se invirtió" : box ? `Elegí los ${(prodPor(box.id) || {}).promo_cant || 5} sabores de ${box.nombre}` : null;
      if (msg) { er.textContent = msg; er.hidden = false; return; }
      btn.disabled = true;
      try {
        if (editId) fail(await sb.from("caja_movimientos").update(Object.assign(row, { editado_por: S.me })).eq("id", editId));
        else {
          const ins = fail(await sb.from("caja_movimientos").insert(Object.assign(row, { registro: S.me })).select("id").single());
          if (onSaved) { try { await onSaved(ins.id); } catch (e2) { toast(e2.message); } }
        }
        const nm = its ? Object.values(mochisDe(its)).reduce((a, b) => a + b, 0) : 0;
        closeSheet(); toast(editId ? "Cambios guardados" : `Guardado: ${TIPOS[row.tipo].l.toLowerCase()} de ${fmt(v)}${nm ? ` · ${nm} mochi${nm > 1 ? "s" : ""} menos en el Café` : ""}`);
        if (mesDe(row.fecha) !== S.mes && !editId) S.mes = mesDe(row.fecha);
        if (S.view === "retiros" && row.tipo === "retiro") S.r.ref = row.fecha;
        await loadAll(); render();
      } catch (err) { er.textContent = /'medio'|\.medio/.test(err.message) ? "Falta correr la migración 086 en el SQL Editor de Supabase." : /persona/.test(err.message) ? "Para anotar a otras personas falta correr la migración 075 en el SQL Editor de Supabase." : /items/.test(err.message) ? "Falta instalar en la base la carga por productos (migración 048)." : /tipo_check|caja_mov_forma/.test(err.message) && D.tipo === "inversion" ? "Falta instalar la inversión en la base (migración 069)." : err.message; er.hidden = false; btn.disabled = false; }
    };
  }

  // comanda del Local cobrada con varios métodos (migración 092): todas las entradas que la forman
  const partesMov = (m) => { const l = m.legacy_id || "", k = /^comanda-parte:/.test(l) ? l.split(":")[1] : /^comanda:/.test(l) ? m.id : null; if (!k) return []; const p = S.movs.filter((x) => x.estado === m.estado && (x.id === k || (x.legacy_id || "").startsWith("comanda-parte:" + k + ":"))); return p.length > 1 ? p : []; };
  const partesTxt = (ps) => ps.map((x) => `${medioCorto(x)} ${fmt(x.monto)}`).join(" + ");
  /* --- detalle de un movimiento --- */
  async function movDetail(id) {
    const m = movPorId(id); if (!m) return;
    const t = TIPOS[m.tipo], an = m.estado === "anulado", im = impacto(m);
    const acr = /^acredita:/.test(m.legacy_id || ""), esCompra = /^compra:/.test(m.legacy_id || "");
    const rows = [["Tipo", t.l], ["Fecha", diaNombre(m.fecha) + (m.fecha !== hoy() ? "" : "")], m.tipo === "entrada" ? ["Cómo pagó", medioN(m.medio)] : null, comDe(m) ? ["Comisión", `${fmt(comDe(m))} (${pctTxt((comDe(m) / Number(m.monto)) * 100)}) · quedan ${fmt(Number(m.monto) - comDe(m))}`] : null,
      m.tipo === "entrada" && porCobrar(m.cuenta_id) ? ["Getnet", m.acreditado_id ? "Acreditada" + ((movPorId(m.acreditado_id) || {}).fecha ? " · " + diaNombre(movPorId(m.acreditado_id).fecha) : "") : "Todavía sin acreditar"] : null, m.cuenta_id ? ["Cuenta", cuentaN(m.cuenta_id) + (m.cuenta_destino_id ? " → " + cuentaN(m.cuenta_destino_id) : "")] : null,
      quienN(m) ? [DEPAGO.includes(m.tipo) ? "Pagó" : m.tipo === "aporte" ? "Puso la plata" : m.tipo === "devolucion" ? "Se le devolvió a" : "Socio", quienN(m) + (m.persona ? " (no es socio)" : "")] : null, CONCAT.includes(m.tipo) ? ["Categoría", catN(m.categoria_id)] : null,
      ["Cargó", `${m.registro} · ${cuando(m.created_at)}`], an ? ["Anulado", `${m.anulado_por || ""}${m.anulado_at ? " · " + cuando(m.anulado_at) : ""}${m.anulado_motivo ? " · " + m.anulado_motivo : ""}`] : null].filter(Boolean);
    openSheet(`<div class="sh"><h3>${esc(m.detalle || t.l)}</h3><button class="x" data-close aria-label="Cerrar">×</button></div>
      <div style="display:flex;align-items:baseline;gap:10px;margin-bottom:12px"><span class="bigamt num ${an ? "" : ""}" style="${an ? "text-decoration:line-through;color:var(--tachado)" : ""}">${im.txt}</span><span class="muted">${esc(im.sub)}</span></div>
      <dl class="dl">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>
      ${(m.items || []).length ? `<div class="vdet"><b>Qué se vendió</b>${m.items.map((l) => `<div><span>${esc(lineaTxt(l))}</span><span class="num">${fmt((Number(l.qty) || 0) * (Number(l.precio) || 0))}</span></div>`).join("")}
        ${(() => { const nm = Object.values(mochisDe(m.items)).reduce((a, b) => a + b, 0); return nm ? `<p class="hintp">${an ? "Los mochis volvieron al stock al anularla." : `Descontó ${nm} mochi${nm > 1 ? "s" : ""} del stock.`}</p>` : ""; })()}</div>` : ""}
      ${/^pedido:/.test(m.legacy_id || "") && /STT-\w+/.test(m.detalle || "") ? `<a class="btn" style="margin-top:12px" href="panel.html#pedidos/${an ? "cancelado" : "entregado"}/${encodeURIComponent((m.detalle.match(/STT-\w+/) || [""])[0])}">Ver el pedido en el panel →</a>` : ""}
      <div id="mlog" style="margin-top:14px"></div>
      ${partesMov(m).length ? `<p class="hintp" style="margin-top:12px">Pago dividido: ${esc(partesTxt(partesMov(m)))}. ${an ? "" : "Para cambiarlo, andá al Local. Si anulás esta parte, se anula toda la venta."}</p>` : ""}
      ${acr && !an ? `<p class="hintp" style="margin-top:12px">Si está mal, anulala: sus ventas vuelven a quedar pendientes en Getnet.</p>` : ""}
      ${esCompra ? `<p class="hintp" style="margin-top:12px">${an ? "Al anularla se sacó del stock lo comprado y volvieron los precios anteriores." : "Es una compra: sumó al stock y guardó los precios. Si la anulás, vuelve todo atrás."}</p>` : ""}
      ${an ? "" : `<div class="btnrow" style="margin-top:16px">${acr ? "" : `<button class="btn" data-edit="${m.id}">Editar</button>`}${m.tipo !== "ajuste" && !acr && !esCompra ? `<button class="btn" data-dup="${m.id}">Repetir</button>` : ""}<button class="btn danger" data-anular="${m.id}">Anular</button></div>`}`);
    try {
      const lg = fail(await sb.from("caja_log").select("*").eq("tabla", "movimientos").eq("fila_id", id).order("at", { ascending: false }).limit(20));
      const box = $("#mlog"); if (!box || !lg.length) return;
      box.innerHTML = `<b style="font-size:.85rem">Historial</b><div class="logl" style="margin-top:6px">${lg.map((l) => {
        const a = l.antes || {}, d = l.despues || {}, cambios = [];
        if (l.accion === "editado") {
          if (a.monto !== d.monto) cambios.push(`monto ${fmt(a.monto)} → ${fmt(d.monto)}`);
          if (a.detalle !== d.detalle) cambios.push(`detalle "${esc(a.detalle)}" → "${esc(d.detalle)}"`);
          if (a.fecha !== d.fecha) cambios.push(`fecha ${a.fecha} → ${d.fecha}`);
          if (a.cuenta_id !== d.cuenta_id || a.socio_id !== d.socio_id || a.cuenta_destino_id !== d.cuenta_destino_id) cambios.push("cuenta o socio");
          if ((a.medio || null) !== (d.medio || null) && d.tipo === "entrada") cambios.push(`pago ${esc(medioN(a.medio))} → ${esc(medioN(d.medio))}`);
          if ((a.persona || null) !== (d.persona || null)) cambios.push(`quién puso → ${esc(d.persona || socioN(d.socio_id))}`);
          if (Number(a.comision || 0) !== Number(d.comision || 0)) cambios.push(`comisión ${fmt(a.comision)} → ${fmt(d.comision)}`);
          if ((a.acreditado_id || null) !== (d.acreditado_id || null)) cambios.push(d.acreditado_id ? "acreditada por Getnet" : "volvió a pendiente en Getnet");
          if (a.categoria_id !== d.categoria_id) cambios.push(`categoría → ${esc(catN(d.categoria_id))}`);
          if (a.tipo !== d.tipo) cambios.push(`tipo → ${TIPOS[d.tipo].l}`);
        }
        return `<div><b>${esc(l.por || "")}</b> ${l.accion === "anulado" ? "lo anuló" : "lo editó"} · ${cuando(l.at)}${cambios.length ? "<br>" + cambios.join(" · ") : ""}</div>`;
      }).join("")}</div>`;
    } catch (_) {}
  }
  function anularSheet(id) {
    if (!needMe()) return;
    const m = movPorId(id);
    openSheet(`<div class="sh"><h3>Anular movimiento</h3><button class="x" data-close aria-label="Cerrar">×</button></div>
      <form class="form" id="af"><p class="note">Se deja de contar en saldos y resúmenes, pero queda visible tachado con tu nombre y el motivo. <b>${esc(m.detalle || TIPOS[m.tipo].l)} · ${fmt(m.monto)}</b></p>${partesMov(m).length ? `<p class="note">Esta venta se pagó con ${esc(partesTxt(partesMov(m)))}. Se anulan todas las partes y la comanda vuelve a quedar sin cobrar.</p>` : ""}
      <label class="fl"><span>¿Por qué se anula?</span><input id="aMot" required maxlength="120" placeholder="Ej: cargado dos veces"></label>
      <div class="chips">${["Cargado dos veces", "Monto equivocado", "Era de prueba", "No se hizo"].map((x) => `<button type="button" class="chip" data-mot="${x}">${x}</button>`).join("")}</div>
      <p class="err" id="aerr" hidden></p>
      <button class="btn danger big" type="submit">Anular</button></form>`, (sh) => {
      sh.onclick = (e) => { const b = e.target.closest("[data-mot]"); if (b) sh.querySelector("#aMot").value = b.dataset.mot; };
      sh.onsubmit = async (e) => {
        e.preventDefault();
        try { fail(await sb.from("caja_movimientos").update({ estado: "anulado", anulado_por: S.me, anulado_motivo: sh.querySelector("#aMot").value.trim() }).eq("id", id)); closeSheet(); toast("Movimiento anulado"); await loadAll(); render(); }
        catch (err) { const r = sh.querySelector("#aerr"); r.textContent = err.message; r.hidden = false; }
      };
    });
  }
  function contarSheet(cuenta) {
    if (!needMe()) return;
    const s = S.saldos.find((x) => x.id === cuenta), G = getnet();
    const draw = (sh, val) => {
      const v = parseMoney(val), d = v >= 0 ? Math.round((v - Number(s.saldo)) * 100) / 100 : NaN;
      sh.querySelector("#cprev").innerHTML = isNaN(d) ? "" : d === 0 ? `<p class="note ok">Coincide justo. No hace falta ajustar.</p>` : `<p class="note">Diferencia: <b>${signed(d)}</b>. Se carga un ajuste para que el saldo quede en ${fmt(v)}.</p>`;
    };
    openSheet(`<div class="sh"><h3>Contar ${esc(s.nombre)}</h3><button class="x" data-close aria-label="Cerrar">×</button></div>
      <form class="form" id="cf"><p class="muted" style="font-size:.9rem">Según los movimientos debería haber <b>${money(s.saldo)}</b>. ${porCobrar(cuenta) ? "Mirá en Getnet cuánto falta que te acrediten, con la comisión descontada," : cuenta === "mp" ? "Mirá el saldo en la app de Mercado Pago" : "Contá la plata"} y poné lo que hay de verdad.</p>
      ${cuenta === "mp" && G && G.saldo > 0 ? `<p class="note">No incluye <b>${money(G.saldo)}</b> de tarjetas que Getnet todavía no acreditó. Si ya llegó algo, marcalo antes de contar. <button type="button" class="linkbtn" data-acred>Getnet acreditó</button></p>` : ""}
      <label class="fl monto"><input id="cVal" inputmode="decimal" placeholder="0" aria-label="Lo que hay"></label>
      <div id="cprev"></div>
      <label class="fl"><span>Nota (opcional)</span><input id="cNota" maxlength="100" placeholder="Ej: faltaba cargar un vuelto"></label>
      <p class="err" id="cerr" hidden></p>
      <button class="btn solid big" type="submit">Guardar conteo</button></form>`, (sh) => {
      sh.querySelector("#cVal").focus();
      sh.oninput = (e) => { if (e.target.id === "cVal") draw(sh, e.target.value); };
      sh.onsubmit = async (e) => {
        e.preventDefault();
        const v = parseMoney(sh.querySelector("#cVal").value), er = sh.querySelector("#cerr");
        if (!(v >= 0)) { er.textContent = "Poné el monto que contaste"; er.hidden = false; return; }
        try {
          const r = fail(await sb.rpc("caja_contar", { p_cuenta: cuenta, p_contado: v, p_registro: S.me, p_nota: sh.querySelector("#cNota").value || null }));
          closeSheet(); toast(Number(r.delta) ? `Ajuste de ${signed(r.delta)} cargado` : "Coincide: no hizo falta ajustar"); await loadAll(); render();
        } catch (err) { er.textContent = err.message; er.hidden = false; }
      };
    });
  }

  /* ---------- GETNET ---------- */
  /* se eligen las ventas que entraron y se pone lo que llegó de verdad: la diferencia corrige la comisión */
  function acreditarSheet() {
    if (!needMe()) return;
    const G = getnet(); if (!G) return;
    const dias = {}; G.pend.forEach((m) => (dias[m.fecha] = dias[m.fecha] || []).push(m));
    const hayAnt = G.anterior >= 1;
    const sel = new Set(G.pend.filter((m) => m.fecha < hoy()).map((m) => m.id)); let ant = hayAnt, auto = true, val = "", fecha = hoy();
    const calc = () => {
      const l = G.pend.filter((m) => sel.has(m.id)), bruto = l.reduce((a, m) => a + Number(m.monto), 0), com = l.reduce((a, m) => a + comDe(m), 0);
      const esp = Math.round((bruto - com + (ant ? G.anterior : 0)) * 100) / 100, v = parseMoney(val);
      return { n: l.length, bruto, com, esp, v, real: Math.round((bruto + (ant ? G.anterior : 0) - v) * 100) / 100 };
    };
    const txt = (n) => Number(n).toLocaleString("es-AR", { maximumFractionDigits: 2 });
    const prev = (sh) => {
      const c = calc(), b = sh.querySelector("#gPrev");
      sh.querySelector("[type=submit]").disabled = !(c.v > 0) || !(c.n || ant);
      b.innerHTML = !(c.n || ant) ? `<p class="note">Elegí qué ventas entraron.</p>` : !(c.v > 0) ? "" : `<div class="preview"><div>Esperábamos <b>${fmt(c.esp)}</b>${c.v === c.esp ? " · coincide justo" : ` · ${c.v < c.esp ? "llegó " + fmt(c.esp - c.v) + " menos" : "llegó " + fmt(c.v - c.esp) + " más"}`}</div>${c.n ? `<div>Comisión de Getnet: <b>${money(c.real)}</b>${c.bruto > 0 ? ` (${pctTxt((c.real / c.bruto) * 100)})` : ""}</div>` : ""}<div>Mercado Pago suma <b>${fmt(c.v)}</b></div></div>`;
    };
    const draw = (sh) => {
      if (auto) { const e = calc().esp; val = e > 0 ? txt(e) : ""; }
      sh.innerHTML = `<div class="grab"></div><div class="sh"><h3>Getnet acreditó</h3><button class="x" data-close aria-label="Cerrar">×</button></div>
        <form class="form" id="gf"><p class="muted" style="font-size:.9rem">Marcá los días que entraron y poné lo que llegó de verdad.</p>
        <div class="gdias">${Object.entries(dias).map(([d, l]) => { const on = l.filter((m) => sel.has(m.id)).length; return `<div class="gdia"><label><input type="checkbox" data-gd="${d}" ${on === l.length ? "checked" : ""}> <b>${esc(diaNombre(d))}</b><span class="num">${fmt(l.reduce((a, m) => a + Number(m.monto) - comDe(m), 0))}</span></label>
          ${l.length > 1 ? `<details ${on && on < l.length ? "open" : ""}><summary>${l.length} ventas</summary>${l.map((m) => `<label><input type="checkbox" data-gv="${m.id}" ${sel.has(m.id) ? "checked" : ""}> <span class="gt">${esc(m.detalle)}</span><span class="num">${fmt(m.monto)}</span></label>`).join("")}</details>` : `<small>${esc(l[0].detalle)} · ${fmt(l[0].monto)}</small>`}</div>`; }).join("")}
        ${hayAnt ? `<div class="gdia"><label><input type="checkbox" data-gant ${ant ? "checked" : ""}> <b>Saldo de antes</b><span class="num">${fmt(G.anterior)}</span></label></div>` : ""}</div>
        <label class="fl"><span>¿Cuánto llegó a Mercado Pago?</span></label><label class="fl monto"><input id="gVal" inputmode="decimal" placeholder="0" value="${esc(val)}" aria-label="Lo que acreditó Getnet"></label>
        <label class="fl"><span>¿Qué día entró?</span><input id="gFecha" type="date" value="${fecha}" max="${hoy()}"></label>
        <div id="gPrev"></div><p class="err" id="gErr" hidden></p>
        <button class="btn solid big" type="submit">Pasar a Mercado Pago</button></form>`;
      prev(sh);
    };
    openSheet("", draw);
    const sh = $("#sheet"); sh.onclick = null;
    sh.oninput = (e) => { if (e.target.id === "gVal") { val = e.target.value; auto = !val.trim(); prev(sh); } if (e.target.id === "gFecha") fecha = e.target.value; };
    sh.onchange = (e) => {
      const d = e.target.dataset; const on = e.target.checked;
      if (d.gd) dias[d.gd].forEach((m) => (on ? sel.add(m.id) : sel.delete(m.id)));
      else if (d.gv) { if (on) sel.add(d.gv); else sel.delete(d.gv); }
      else if (d.gant !== undefined) ant = on;
      else return;
      draw(sh);
    };
    sh.onsubmit = async (e) => {
      e.preventDefault(); const er = sh.querySelector("#gErr"), b = sh.querySelector("[type=submit]"), c = calc();
      b.disabled = true;
      try {
        const r = fail(await sb.rpc("caja_acreditar", { p_ids: G.pend.filter((m) => sel.has(m.id)).map((m) => m.id), p_cobrado: c.v, p_registro: S.me, p_anterior: ant ? G.anterior : 0, p_fecha: fecha || hoy() }));
        closeSheet(); toast(`${fmt(c.v)} pasaron a Mercado Pago${r && r.ventas ? ` · ${r.ventas} venta${r.ventas === 1 ? "" : "s"}` : ""}`); await loadAll(); if (dash) dash.invalidar(); render();
      } catch (err) { er.textContent = err.message; er.hidden = false; b.disabled = false; }
    };
  }
  function comisionesSheet() {
    openSheet(`<div class="sh"><h3>Comisiones de cobro</h3><button class="x" data-close aria-label="Cerrar">×</button></div>
      <form class="form" id="kf"><p class="muted" style="font-size:.9rem">Se descuentan solas en cada venta nueva. Las ya cargadas no cambian.</p>
      ${[["tarjeta", "Se corrige sola con lo que Getnet acredita de verdad."], ["qr", "Se descuenta en el momento."], ["transferencia", ""]].map(([k, h]) => `<label class="fl"><span>${esc(medioN(k))} (%)</span><input name="${k}" inputmode="decimal" value="${String(pctDe(k)).replace(".", ",")}">${h ? `<small class="hintp">${h}</small>` : ""}</label>`).join("")}
      <p class="err" id="kErr" hidden></p><button class="btn solid big" type="submit">Guardar</button></form>`, (sh) => {
      sh.onsubmit = async (e) => {
        e.preventDefault(); const f = e.target, er = sh.querySelector("#kErr");
        try {
          const cambios = ["tarjeta", "qr", "transferencia"].map((k) => [k, Number(f[k].value.trim().replace(",", ".") || 0)]);
          if (cambios.some(([, n]) => !(n >= 0 && n <= 30))) throw new Error("El porcentaje va de 0 a 30");
          for (const [k, n] of cambios) if (n !== pctDe(k)) fail(await sb.from("caja_medios").update({ comision_pct: n, updated_at: new Date().toISOString() }).eq("id", k));
          closeSheet(); toast("Comisiones guardadas"); await loadAll(); render();
        } catch (err) { er.textContent = err.message; er.hidden = false; }
      };
    });
  }

  /* ---------- STOCK ---------- */
  /* Pestañas: Mochis (lo de siempre), Descartables y Materias primas.
     Descartables y materias primas son los insumos de Costos: cada ítem de
     stock queda atado a su insumo con legacy_id "insumo:<id>" (sin migración:
     el tipo del insumo, packaging o materia, decide la pestaña). Se cuentan en
     la unidad del insumo (g, ml o u) y se muestran en kg / l cuando conviene. */
  const STABS = [["mochi", "Mochis"], ["desc", "Descartables"], ["mat", "Materias primas"]];
  const INS_RE = /^insumo:([0-9a-f-]{36})$/i;
  const nfmt = (n) => Number(n || 0).toLocaleString("es-AR", { maximumFractionDigits: 2 });
  const qty = (n, u) => {
    const v = Number(n) || 0, a = Math.abs(v), s = v < 0 ? "−" : "";
    if ((u === "g" || u === "ml") && a >= 1000) return s + nfmt(a / 1000) + (u === "g" ? " kg" : " l");
    return s + nfmt(a) + " " + (u === "u" ? "u" : u);
  };
  const insId = (it) => { const m = INS_RE.exec((S.stockLid || {})[it.id] || ""); return m ? m[1] : null; };
  const insDe = (it) => { const id = insId(it); return id ? (S.insMap || {})[id] || { id, nombre: it.nombre, tipo: "materia", unidad: ["g", "ml", "u"].includes(it.unidad) ? it.unidad : "u", paquete: null, activo: true } : null; };
  const catDe = (it) => { const i = insDe(it); return i ? (i.tipo === "packaging" ? "desc" : "mat") : "mochi"; };
  const uDe = (it) => (insDe(it) || {}).unidad || "u";
  const nomDe = (it) => { const i = insDe(it); return i && S.insMap && S.insMap[i.id] ? i.nombre : it.nombre; };
  // de a cuánto suman/restan los botones rápidos: 1 en unidades, 1 paquete en g/ml
  const pasoDe = (it) => { const i = insDe(it); if (!i) return 1; if (i.unidad === "u") return 1; return Math.max(1, Math.round(Number(i.paquete) || (i.unidad === "g" ? 1000 : 1000))); };
  const sfmt = (it, n) => (insDe(it) ? qty(n, uDe(it)) : String(n));
  if (!S.stab) { const t = location.hash.slice(1).split("/"); S.stab = t[0] === "stock" && STABS.some(([k]) => k === t[1]) ? t[1] : "mochi"; }
  // insumos de Costos de esta pestaña que todavía no están en el stock
  const pendientesDe = (cat) => {
    const ya = new Set((S.stockRows || []).map((r) => (INS_RE.exec(r.legacy_id || "") || [])[1]).filter(Boolean)); // los ocultados a mano no vuelven a aparecer acá
    return (S.ins || []).filter((i) => i.activo && (cat === "desc" ? i.tipo === "packaging" : i.tipo !== "packaging") && !ya.has(i.id));
  };
  const valorDe = (it) => { const i = insDe(it), p = i && (S.insPre || {})[i.id]; return p == null ? null : (it.cafe + it.produ) * p; };

  /* Categorías dentro de Descartables y Materias primas. Cada insumo cae solo en
     una según su nombre (gana la primera regla que coincide); si en Editar se
     elige otra, queda en settings.stock_cats como { insumo_id: categoría }. */
  const SCATS = {
    desc: [
      ["Sorbetes y cubiertos", /sorbete|cuchar|tenedor|removedor|palito|portavaso/],
      ["Potes", /pote|compotera|blister/],
      ["Vasos calientes", /polipapel|caliente/],
      ["Vasos fríos", /vaso|tapa|darnel/],
      ["Bolsas y cajas", /bolsa|caja/],
      ["Stickers y papel", /sticker|etiqueta|blonda|servilleta|papel/],
    ],
    mat: [
      ["Panadería", /medialuna|\broll|tostado|monoporcion|jamon|\bpan\b|budin|cookie/],
      ["Bebidas y frío", /hielo|helado|gaseosa|\bagua|\bsoda|\bjugo/],
      ["Café y matcha", /\bcafe|matcha|\bte\b|hojicha/],
      ["Dulces y rellenos", /chocolate|cacao|dulce de leche|bon o bon|bonobon|oreo|vainillas|galletita|boba|topping/],
      ["Leches y cremas", /leche|crema|manteca|queso|yogur/],
      ["Frutas", /anana|banana|durazno|frutilla|fruto|guinda|limon|mango|maracuya|pulpa|naranja|arandano|frambuesa|\buva|\bkiwi|palta|manzana|pera\b/],
      ["Azúcar y harinas", /azucar|harina|maicena|almidon|coco\b|\bmiel|lavanda|esencia|gelatina|colorante|sirope|syrup|\bsal\b|polvo/],
    ],
  };
  const OTROS = "Otros";
  // orden en que se muestran (el de arriba es el orden en que se prueban las reglas)
  const SORD = {
    desc: ["Vasos fríos", "Vasos calientes", "Potes", "Bolsas y cajas", "Stickers y papel", "Sorbetes y cubiertos"],
    mat: ["Café y matcha", "Leches y cremas", "Frutas", "Dulces y rellenos", "Azúcar y harinas", "Panadería", "Bebidas y frío"],
  };
  const stNorm = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
  const scatAuto = (cat, nombre) => { const n = stNorm(nombre), x = (SCATS[cat] || []).find(([, re]) => re.test(n)); return x ? x[0] : OTROS; };
  const scatDe = (it) => { const c = catDe(it); return c === "mochi" ? "" : (S.stCats || {})[insId(it)] || scatAuto(c, nomDe(it)); };
  // todas las categorías de una pestaña: las fijas, las creadas a mano que estén en uso y Otros
  const scatsDe = (cat) => {
    const own = [...new Set(S.stock.filter((i) => i.activo && catDe(i) === cat).map(scatDe))].filter((c) => c !== OTROS && !SORD[cat].includes(c)).sort((a, b) => a.localeCompare(b, "es"));
    return [...SORD[cat], ...own, OTROS];
  };
  async function scatGuardar(id, nombre, cat, elegida) {
    const quiere = elegida && elegida !== scatAuto(cat, nombre) ? elegida : null;
    if (((S.stCats || {})[id] || null) === quiere) return;
    const d = fail(await sb.from("settings").select("value").eq("key", "stock_cats").maybeSingle()), v = Object.assign({}, d && d.value); // releer: otro pudo cambiar otra
    if (quiere) v[id] = quiere; else delete v[id];
    fail(await sb.from("settings").upsert({ key: "stock_cats", value: v, updated_at: new Date().toISOString() }));
    S.stCats = v;
  }
  // cada palabra buscada tiene que estar en el nombre o en la categoría
  const stBusca = (q) => { const ps = stNorm(q).split(" ").filter(Boolean); return (it) => { const t = stNorm(nomDe(it) + " " + scatDe(it)); return ps.every((p) => t.includes(p)); }; };

  /* Un solo stock (Isa, 19/12): lo que quedó en Produ pasa al Café, que es el que mira la web y del que salen las ventas */
  async function stockUnificar() {
    const xs = S.stock.filter((i) => i.produ !== 0);
    if (!xs.length || !S.me || S.unif) return;
    S.unif = true;
    try {
      for (const i of xs) await sb.rpc("caja_stock_traslado", i.produ > 0
        ? { p_item: i.id, p_desde: "produ", p_hacia: "cafe", p_cant: i.produ, p_registro: S.me }
        : { p_item: i.id, p_desde: "cafe", p_hacia: "produ", p_cant: -i.produ, p_registro: S.me }).then(fail);
      await loadAll(); if (S.view === "stock") vStock();
    } catch (_) { S.unif = false; }
  }
  /* Con cuánto es "poco": lo que se puso a mano o, si no, 20 descartables / 2 mochis de la carta / un cuarto
     del paquete en g o ml (mismos números que caja_stock_poco en la migración 090). Lo que nunca se cargó no avisa. */
  const POCO = { desc: 20, mochi: 2, mat: 0 };
  const enCarta = (i) => (S.prods || []).some((p) => p.activo && (S.stockDe || {})[p.id] === i.id);
  const pocoMat = (ins) => (ins && ins.unidad !== "u" ? Math.round((Number(ins.paquete) || 0) * 0.25) : POCO.mat);
  const pocoDe = (i) => { const c = catDe(i); return i.minimo > 0 ? i.minimo : c === "mochi" && !enCarta(i) ? 0 : c === "mat" ? pocoMat(insDe(i)) : POCO[c]; };
  const poco = (i) => (i.minimo > 0 || (i.actualizado && (catDe(i) !== "mochi" || enCarta(i)))) && i.cafe + i.produ <= pocoDe(i);
  const priDe = (i) => (poco(i) ? `<span class="pri urg">${i.cafe + i.produ <= 0 ? "falta" : "poco"}</span>` : "");
  const faltantes = () => S.stock.filter((i) => i.activo && poco(i)).sort((a, b) => (a.cafe + a.produ > 0) - (b.cafe + b.produ > 0) || porNombre(a, b));
  // aviso en Inicio: primero lo que se terminó, después lo que queda poco
  const avisoStock = () => {
    const l = faltantes(); if (!l.length) return "";
    return `<div class="stfalta"><b>Para reponer</b><div class="chips">${l.map((i) => { const h = i.cafe + i.produ; return `<button type="button" class="chip${h <= 0 ? " no" : ""}" data-sver="${i.id}">${esc(nomDe(i))} <small>${h <= 0 ? "no queda" : sfmt(i, h)}</small></button>`; }).join("")}</div></div>`;
  };
  const prodDeStock = (id) => (S.prods || []).find((p) => (S.stockDe || {})[p.id] === id);
  // dónde se vende y si le falta la receta: es el mismo mochi en Recetas, el Local y la web
  function mochiLinea(i) {
    const p = prodDeStock(i.id); if (!p) return "";
    const donde = p.activo ? "Web y Local" : S.boton[i.id] ? "Solo en el Local" : "No está a la venta";
    return `<span class="mchl"><span>${donde}${(p.activo || S.boton[i.id]) && p.precio > 0 ? ` · ${fmt(p.precio)}` : ""}</span>${S.conRec && costos ? (S.conRec.has(p.id) ? `<button class="linkbtn" data-mreceta="${esc(p.id)}">Receta</button>` : `<button class="linkbtn warn" data-mreceta="${esc(p.id)}">Falta la receta</button>`) : ""}</span>`;
  }
  function cardMochi(i) {
    const low = poco(i), rv = (S.reservas || {})[i.id];
    return `<div class="sitem ${low ? "low" : ""}" data-item="${i.id}"><div class="top"><b>${esc(i.nombre)}</b>${priDe(i)}<button data-smas="${i.id}">Más</button></div>
      <div class="places uno"><div class="place"><span class="n"><span>Hay</span><b class="num">${i.cafe + i.produ}</b></span>
        <span class="stp"><button data-sq="${i.id}|cafe|-1" aria-label="Restar uno">−</button><button class="p" data-sq="${i.id}|cafe|1" aria-label="Sumar uno">+</button></span></div></div>
      ${mochiLinea(i)}
      ${merma && S.mostr && i.cafe + i.produ > 0 ? (() => { const t = i.cafe + i.produ, m = Math.min(t, S.mostr[i.id] || 0); return `<span class="wm-stk"><span><b>${m}</b> en mostrador · <b>${t - m}</b> congelado${t - m === 1 ? "" : "s"}</span><button class="linkbtn" data-wm="tab" data-v="most">Mover</button></span>`; })() : ""}
      ${rv && enCarta(i) ? `<span class="hintp reserva">${rv.reservado > 0 ? `<b>${rv.reservado}</b> reservado${rv.reservado > 1 ? "s" : ""} en pedidos web pendientes · ` : ""}En la web: <b>${Math.max(0, rv.disponible)}</b></span>` : ""}
      ${i.actualizado ? `<span class="hintp">Último cambio ${cuando(i.actualizado)}</span>` : ""}</div>`;
  }
  function cardInsumo(i) {
    const low = poco(i), u = uDe(i), paq = Number((insDe(i) || {}).paquete), paso = pasoDe(i), v = valorDe(i), hay = i.cafe + i.produ;
    const pl = paso === 1 ? "1" : qty(paso, u);
    const h = [paq > 1 && hay >= paq ? `≈ ${nfmt(hay / paq)} paq. de ${qty(paq, u)}` : "", pocoDe(i) > 0 ? `avisa con ${qty(pocoDe(i), u)}` : "", v != null && v > 0 ? `vale ${fmt(Math.round(v))}` : "", i.actualizado ? cuando(i.actualizado) : ""].filter(Boolean).join(" · ");
    return `<div class="sitem ins ${low ? "low" : ""}" data-item="${i.id}"><div class="top"><b>${esc(nomDe(i))}</b>${priDe(i)}<button data-smas="${i.id}">Más</button></div>
      <div class="places uno"><div class="place"><span class="n"><span>Hay</span><b class="num">${qty(hay, u)}</b></span>
        <span class="stp wide"><button data-sq="${i.id}|cafe|-${paso}" aria-label="Restar ${pl}">−${pl}</button>${compra ? `<button class="p" data-compra="${insId(i)}">Compré</button>` : `<button class="p" data-sq="${i.id}|cafe|${paso}" aria-label="Sumar ${pl}">+${pl}</button>`}</span></div></div>
      ${h ? `<span class="hintp">${h}</span>` : ""}</div>`;
  }
  // resumen del stock para la ficha del insumo (Precios): cuánto hay, cuándo avisa y si está en la lista
  function stockDeHTML(id) {
    const it = S.stock.find((x) => x.activo && insId(x) === id);
    if (!it) return `<p class="hintp">Todavía no está en el stock: se suma solo con la primera compra.</p>`;
    const u = uDe(it), en = S.compras.some((c) => c.estado === "pendiente" && ((c.legacy_id || "").startsWith("stock:" + it.id + ":") || stNorm(c.item) === stNorm(nomDe(it))));
    return `<div class="kstk1"><span>En stock <b class="${poco(it) ? "neg" : ""}">${it.actualizado ? qty(it.cafe + it.produ, u) : "sin contar"}</b></span>${pocoDe(it) > 0 ? `<span>Avisa con <b>${qty(pocoDe(it), u)}</b></span>` : ""}${en ? `<span class="pri">en la lista de compras</span>` : ""}<button type="button" class="linkbtn" data-smas="${it.id}">Contar o sacar</button></div>`;
  }
  const stVacio = (t) => `<div class="emptyc"><img src="img/mochito-lie.png" alt=""><span>${t}</span></div>`;
  const porNombre = (a, b) => nomDe(a).localeCompare(nomDe(b), "es");
  // lista separada con un título por categoría
  const stGrupos = (items, cats) => cats.map((c) => [c, items.filter((i) => scatDe(i) === c).sort(porNombre)]).filter(([, l]) => l.length)
    .map(([c, l]) => `<section class="stgrp"><h2>${esc(c)} <span>${l.length}</span></h2><div class="stk">${l.map(cardInsumo).join("")}</div></section>`).join("");

  function vStock() {
    stockUnificar();
    // el buscador queda fijo y solo se redibuja lo de abajo, así no se pierde el foco al escribir ni cuando se recarga la base
    if (!$("#stQ")) {
      $("#view").innerHTML = `<div class="h1row"><h1 class="h1">Stock</h1><button class="btn solid" data-compra>Cargar compra</button></div>
        <label class="stq"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M16.5 16.5L21 21"/></svg><input id="stQ" type="search" placeholder="Buscar en todo el stock" aria-label="Buscar en todo el stock" autocomplete="off" enterkeyhint="search"></label>
        <div id="stBody"></div>`;
      $("#stQ").value = S.stq || "";
      $("#stQ").addEventListener("input", (e) => { S.stq = e.target.value; stockBody(); });
    }
    stockBody();
  }
  function stockBody() {
    const all = S.stock.filter((i) => i.activo), cat = S.stab, q = (S.stq || "").trim();
    const items = all.filter((i) => catDe(i) === cat);
    const lowN = (c) => all.filter((i) => catDe(i) === c && poco(i)).length;
    const tabs = `<div class="seg stabs">${STABS.map(([k, l]) => { const n = lowN(k); return `<button type="button" data-stab="${k}" aria-pressed="${!q && cat === k}">${l}${n ? ` <span class="stlow">${n}</span>` : ""}</button>`; }).join("")}</div>`;
    if (q) {
      const hay = all.filter(stBusca(q)), mo = hay.filter((i) => catDe(i) === "mochi");
      $("#stBody").innerHTML = tabs + (hay.length
        ? (mo.length ? `<section class="stgrp"><h2>Mochis <span>${mo.length}</span></h2><div class="stk">${mo.map(cardMochi).join("")}</div></section>` : "") + ["desc", "mat"].map((c) => stGrupos(hay.filter((i) => catDe(i) === c), scatsDe(c))).join("")
        : stVacio(`No encontré “${esc(q)}” en el stock.`));
      return;
    }
    if (cat === "mochi") {
      $("#stBody").innerHTML = `${tabs}
      <p class="muted" style="font-size:.88rem;margin-bottom:12px"><b>+</b> suma producción y <b>−</b> descuenta una venta. Podés tocar varias veces seguidas: se guarda todo junto cuando parás. Para cantidades grandes o corregir, tocá <b>Más</b>.</p>
      <div class="stk">${items.map(cardMochi).join("") || stVacio("No hay productos en el stock.")}</div>
      <div class="toolsrow">${merma ? `<button class="ghost" data-wm="nueva">Anotar merma</button>` : ""}<button class="ghost" data-snew>+ Nuevo mochi</button><button class="ghost" data-shist>Ver últimos cambios</button><a class="ghost" href="panel.html#ajustes/stock_web">Cómo se ve en la web →</a></div>`;
      return;
    }
    const pend = pendientesDe(cat), nom = cat === "desc" ? "descartable" : "materia prima", noms = cat === "desc" ? "descartables" : "materias primas";
    const cats = scatsDe(cat).map((c) => [c, items.filter((i) => scatDe(i) === c)]).filter(([, l]) => l.length);
    const sel = cats.some(([c]) => c === S.scat) ? S.scat : "";
    const val = items.map(valorDe), conV = val.filter((v) => v != null), lowC = lowN(cat);
    const chip = (c, l, n, low) => `<button type="button" class="chip" data-scat="${esc(c)}" aria-pressed="${sel === c}">${esc(l)} <small>${n}</small>${low ? `<i title="${low} para reponer"></i>` : ""}</button>`;
    $("#stBody").innerHTML = `${tabs}
      ${cats.length > 1 ? `<div class="chips stcats" role="group" aria-label="Categorías">${chip("", "Todas", items.length, 0)}${cats.map(([c, l]) => chip(c, c, l.length, l.filter(poco).length)).join("")}</div>` : ""}
      <p class="muted" style="font-size:.88rem;margin-bottom:12px">Las ventas descuentan solas según la receta y las compras suman. Una vez por semana tocá <b>Más → Contar</b> para corregir con lo que hay de verdad.</p>
      ${S.insErr ? `<p class="note">${esc(S.insErr)}</p>` : ""}
      ${items.length ? `<div class="stsum"><span><b>${items.length}</b> ${noms}</span>${lowC ? `<span class="neg"><b>${lowC}</b> para reponer</span>` : `<span>Nada para reponer</span>`}${conV.length ? `<span>Vale aprox. <b>${fmt(Math.round(conV.reduce((a, b) => a + b, 0)))}</b>${conV.length < items.length ? ` <small>(${conV.length} con precio)</small>` : ""}</span>` : ""}</div>` : ""}
      ${pend.length ? `<div class="stpend"><b>${pend.length === 1 ? "1 insumo de Costos todavía no está" : pend.length + " insumos de Costos todavía no están"} en el stock</b>
        <div class="chips">${pend.map((i) => `<button type="button" class="chip" data-straer="${i.id}">+ ${esc(i.nombre)}</button>`).join("")}</div>
        <button class="btn solid" data-straer="todos">Traer ${pend.length === 1 ? "ese" : `los ${pend.length}`} al stock</button>
        <p class="hintp">Arrancan en 0. Después contá lo que hay con <b>Más → Contar</b>.</p></div>` : ""}
      ${stGrupos(items, sel ? [sel] : cats.map(([c]) => c)) || (pend.length ? "" : stVacio(`No hay ${noms} en el stock.`))}
      <div class="toolsrow">${merma ? `<button class="ghost" data-wm="nueva">Anotar merma</button>` : ""}<button class="ghost" data-snew>+ Agregar ${nom}</button><button class="ghost" data-shist>Ver últimos cambios</button></div>`;
  }
  function stockTab(t) { S.stab = t; S.scat = ""; S.stq = ""; if ($("#stQ")) $("#stQ").value = ""; history.replaceState(null, "", "#stock" + (t === "mochi" ? "" : "/" + t)); vStock(); window.scrollTo(0, 0); }

  /* Los + y − se juntan: cada toque cambia el número al instante y recién
     cuando paran de tocar (STOCK_WAIT ms) se guarda un solo movimiento con el
     total. Así varios toques seguidos no se pisan ni hacen una llamada cada uno. */
  const STOCK_WAIT = 800;
  const stockPend = {};   // "item|lugar" → { delta, t } todavía sin enviar
  const stockFly = {};    // "item|lugar" → delta enviándose ahora
  const sgn = (n) => (n > 0 ? "+" : "−") + Math.abs(n);
  const stockBusy = () => Object.keys(stockPend).length > 0 || Object.keys(stockFly).length > 0;
  function stockApplyLocal() {
    // al recargar de la base, volver a sumar lo que todavía no llegó
    [stockPend, stockFly].forEach((m) => Object.keys(m).forEach((k) => {
      const [item, lugar] = k.split("|"), it = S.stock.find((x) => x.id === item);
      if (it) it[lugar] += m === stockPend ? m[k].delta : m[k];
    }));
  }
  // motivo con que se guarda un movimiento. Los insumos nunca van como "venta" (el Dashboard cuenta esas como mochis vendidos)
  const movDe = (it, d, motivo) => {
    if (!insDe(it)) return { motivo: motivo || (d > 0 ? "produccion" : "venta") };
    if (d > 0) return { motivo: "produccion", nota: "Compra" };
    if (motivo === "merma") return { motivo: "merma" };
    if (motivo === "otro") return { motivo: "otro" };
    return { motivo: "otro", nota: "Uso" };
  };
  function stockQuick(item, lugar, d) {
    if (!needMe()) return;
    const it = S.stock.find((x) => x.id === item);
    if (!it) return;
    const tot = it.cafe + it.produ;
    if (d < 0 && tot + d < 0) {
      if (!insDe(it) || tot <= 0) return toast(`No hay stock. Usá Más → Contar si el número está mal.`);
      d = -tot; // insumos: si queda menos que un paquete, saca lo que queda
    }
    const k = `${item}|${lugar}`, p = stockPend[k] || (stockPend[k] = { delta: 0, t: 0 });
    p.delta += d; it[lugar] += d;
    if (S.view === "stock") vStock();
    clearTimeout(p.t);
    p.t = setTimeout(() => stockFlush(k), STOCK_WAIT);
  }
  async function stockFlush(k) {
    const p = stockPend[k];
    if (!p) return;
    clearTimeout(p.t); delete stockPend[k];
    if (!p.delta) return softReload();
    while (stockFly[k] !== undefined) await new Promise((r) => setTimeout(r, 100)); // uno por vez por producto
    const [item, lugar] = k.split("|"), d = p.delta, it = S.stock.find((x) => x.id === item);
    stockFly[k] = d;
    try {
      fail(await sb.from("caja_stock_mov").insert(Object.assign({ item_id: item, lugar, delta: d, registro: S.me }, movDe(it || {}, d))));
      toast(`${it ? nomDe(it) : "Stock"}: ${it && insDe(it) ? (d > 0 ? "+" : "−") + qty(Math.abs(d), uDe(it)) : sgn(d)}`);
    } catch (e) {
      if (it) it[lugar] -= d;
      if (S.view === "stock") vStock();
      toast(`No se guardó ${sgn(d)} de ${it ? nomDe(it) : "stock"}: ${e.message}`);
    } finally { delete stockFly[k]; softReload(); }
  }
  // si cierran o minimizan la app, guardar ya lo pendiente
  const stockFlushAll = () => Object.keys(stockPend).forEach(stockFlush);
  document.addEventListener("visibilitychange", () => { if (document.hidden) stockFlushAll(); });
  window.addEventListener("pagehide", stockFlushAll);

  /* unidades para escribir cantidades de insumos: paquetes, kg / l, o la unidad base */
  const uOpts = (ins) => {
    const u = ins.unidad, pk = Number(ins.paquete) || 0, o = [];
    if (u === "g") o.push(["kg", "kg", 1000], ["g", "g", 1]);
    else if (u === "ml") o.push(["l", "litros", 1000], ["ml", "ml", 1]);
    else o.push(["u", "unidades", 1]);
    if (pk > 1) o.push(["paq", `paquetes de ${qty(pk, u)}`, pk]);
    return o;
  };
  const uSeg = (ins, cur) => `<div class="seg useg">${uOpts(ins).map(([k, l]) => `<button type="button" data-a="u" data-v="${k}" aria-pressed="${cur === k}">${l}</button>`).join("")}</div>`;
  const aBase = (ins, uk, v) => { const o = uOpts(ins).find((x) => x[0] === uk) || uOpts(ins)[0]; return Math.round(parseFloat(String(v).replace(",", ".")) * o[2]); };
  const uIni = (ins) => (ins.unidad === "u" ? "u" : ins.unidad === "g" ? "kg" : "l");

  function stockMas(item) {
    if (!needMe()) return;
    const it = S.stock.find((x) => x.id === item);
    const ins = insDe(it), f = (n) => sfmt(it, n), nm = nomDe(it), tot = it.cafe + it.produ;
    const A = { acc: ins && compra ? "contar" : "sumar", motivo: ins ? "uso" : "venta", u: ins ? uIni(ins) : null };
    const draw = (sh) => {
      const f2 = {
        sumar: "",
        sacar: `<div class="fl"><span>Motivo</span><div class="chips">${(ins ? [["uso", "Se usó"], ["merma", "Merma / se rompió / venció"], ["otro", "Otro"]] : [["venta", "Venta"], ["merma", "Merma / se rompió"], ["otro", "Otro"]]).map(([v, l]) => `<button type="button" class="chip" data-a="motivo" data-v="${v}" aria-pressed="${A.motivo === v}">${l}</button>`).join("")}</div></div>`,
        contar: `<p class="hintp">Ahora figura <b>${f(tot)}</b>. Poné cuánto hay de verdad y se corrige la diferencia.</p>`,
      }[A.acc];
      const accs = ins ? [...(compra ? [] : [["sumar", "Compré"]]), ["contar", "Contar"], ["sacar", "Sacar"]] : [["sumar", "Sumar"], ["sacar", "Sacar"], ["contar", "Contar"]];
      sh.innerHTML = `<div class="grab"></div><div class="sh"><h3>${esc(nm)}</h3><button class="x" data-close aria-label="Cerrar">×</button></div>
        <form class="form" id="sf"><div class="seg">${accs.map(([k, l]) => `<button type="button" data-a="acc" data-v="${k}" aria-pressed="${A.acc === k}">${l}</button>`).join("")}</div>
        ${f2}<label class="fl"><span>${A.acc === "contar" ? "Hay" : "Cantidad"}</span><input id="sCant" type="number" inputmode="decimal" min="0" step="${ins ? "any" : "1"}" value="${A.cant ?? ""}" placeholder="0"></label>
        ${ins ? uSeg(ins, A.u) : ""}
        <p class="err" id="serr" hidden></p><button class="btn solid big" type="submit">Guardar</button>
        <div class="toolsrow">${ins && compra ? `<button type="button" class="ghost" data-compra="${ins.id}">Cargar compra</button><button type="button" class="ghost" data-verins="${ins.id}">Precio e historial</button>` : ""}<button type="button" class="ghost" data-sedit="${it.id}">${ins ? "Nombre, paquete y aviso de reponer" : "Nombre, precio y dónde se vende"}</button></div></form>`;
    };
    openSheet("", draw);
    const sh = $("#sheet");
    sh.onclick = (e) => { const b = e.target.closest("[data-a]"); if (!b) return;
      if (merma && b.dataset.v === "merma") return merma.tirar([ins ? { tipo: "insumo", ref: ins.id } : { tipo: "mochi", ref: it.id }]); // pide el motivo y guarda la plata perdida
      A.cant = sh.querySelector("#sCant").value; A[b.dataset.a] = b.dataset.v; if (b.dataset.a === "acc" && b.dataset.v === "sacar") A.motivo = ins ? "uso" : "venta"; draw(sh); };
    sh.onsubmit = async (e) => {
      e.preventDefault();
      const raw = sh.querySelector("#sCant").value, er = sh.querySelector("#serr");
      const n = ins ? aBase(ins, A.u, raw) : parseInt(raw, 10);
      if (!(n >= 0) || (A.acc !== "contar" && n === 0)) { er.textContent = "Poné una cantidad"; er.hidden = false; return; }
      try {
        // un solo stock: todo se mueve en "cafe" (el que mira la web); lo que quedara en produ se suma al contar
        if (A.acc === "sumar") fail(await sb.from("caja_stock_mov").insert(Object.assign({ item_id: it.id, lugar: "cafe", delta: n, registro: S.me }, movDe(it, n))));
        if (A.acc === "sacar") { if (n > tot) throw new Error(`Hay ${f(tot)}`); fail(await sb.from("caja_stock_mov").insert(Object.assign({ item_id: it.id, lugar: "cafe", delta: -n, registro: S.me }, movDe(it, -n, A.motivo)))); }
        if (A.acc === "contar") fail(await sb.rpc("caja_stock_contar", { p_item: it.id, p_lugar: "cafe", p_cant: Math.max(0, n - it.produ), p_registro: S.me }));
        closeSheet(); toast("Stock actualizado"); await loadAll(); render();
      } catch (err) { er.textContent = err.message; er.hidden = false; }
    };
  }

  /* Ítem de stock atado a un insumo de Costos: lo crea, o reactiva el que estaba oculto */
  async function stockDeInsumo(ins) {
    const lid = "insumo:" + ins.id, prev = (S.stockRows || []).find((r) => r.legacy_id === lid);
    if (prev) { if (!prev.activo) fail(await sb.from("caja_stock_items").update({ activo: true }).eq("id", prev.id)); return prev.id; }
    const row = { nombre: ins.nombre, unidad: ins.unidad, legacy_id: lid, orden: 500 + (S.stockRows || []).length };
    let r = await sb.from("caja_stock_items").insert(row).select("id").single();
    if (r.error && /duplicate|unique/i.test(r.error.message)) r = await sb.from("caja_stock_items").insert(Object.assign(row, { nombre: `${ins.nombre} (${ins.tipo === "packaging" ? "descartable" : "insumo"})` })).select("id").single();
    const d = fail(r); (S.stockRows = S.stockRows || []).push({ id: d.id, legacy_id: lid, activo: true });
    return d.id;
  }
  async function stockTraer(which) {
    if (!needMe()) return;
    const pend = pendientesDe(S.stab), lista = which === "todos" ? pend : pend.filter((i) => i.id === which);
    if (!lista.length) return;
    let ok = 0;
    try { for (const i of lista) { await stockDeInsumo(i); ok++; } toast(ok === 1 ? `${lista[0].nombre} ya está en el stock` : `${ok} insumos sumados al stock`); }
    catch (err) { toast(`Se sumaron ${ok}. Error: ${err.message}`); }
    await loadAll(); render();
  }
  const IDEAS = {
    desc: ["Vaso caliente 8 oz", "Tapa vaso caliente 8 oz", "Vaso caliente 12 oz", "Tapa vaso caliente 12 oz", "Tapa vaso Darnel 16 oz", "Bolsa", "Sorbetes", "Servilletas", "Cucharitas", "Portavasos para llevar", "Papel para ticket"],
    mat: [],
  };
  async function insumoStockSheet(id) {
    const it = id ? S.stock.find((x) => x.id === id) : null, ins = it ? insDe(it) : null, cat = it ? catDe(it) : S.stab;
    const tipo = cat === "desc" ? "packaging" : "materia";
    const F = { nombre: ins ? ins.nombre : "", unidad: ins ? ins.unidad : cat === "desc" ? "u" : "g", paquete: ins && ins.paquete ? String(ins.paquete) : "", minimo: "", mu: null, cat: it ? scatDe(it) : S.scat || "", catN: "" };
    const conPrecio = ins && (S.insPre || {})[ins.id] != null;
    const usadas = new Set([...(S.ins || []).filter((i) => i.activo).map((i) => i.nombre.toLowerCase().trim())]);
    const draw = (sh) => {
      const tmp = { unidad: F.unidad, paquete: parseFloat(String(F.paquete).replace(",", ".")) || null };
      if (!F.mu) F.mu = uIni(tmp);
      if (it && F.minimo === "" && it.minimo > 0) { const o = uOpts(tmp).find((x) => x[0] === F.mu) || uOpts(tmp)[0]; F.minimo = String(+(it.minimo / o[2]).toFixed(2)); }
      const ideas = (IDEAS[cat] || []).filter((n) => !usadas.has(n.toLowerCase()));
      const ocultos = it ? [] : (S.stockRows || []).filter((r) => !r.activo).map((r) => (S.insMap || {})[(INS_RE.exec(r.legacy_id || "") || [])[1]]).filter((i) => i && i.activo && (i.tipo === "packaging") === (cat === "desc"));
      sh.innerHTML = `<div class="grab"></div><div class="sh"><h3>${it ? "Editar" : cat === "desc" ? "Nuevo descartable" : "Nueva materia prima"}</h3><button class="x" data-close aria-label="Cerrar">×</button></div>
        <form class="form" id="isf"><label class="fl"><span>Nombre</span><input id="isN" value="${esc(F.nombre)}" maxlength="60" required placeholder="${cat === "desc" ? "Ej: Vaso caliente 8 oz" : "Ej: Leche de almendras"}"></label>
        ${!it && ideas.length ? `<div class="fl"><span>Ideas</span><div class="chips">${ideas.map((n) => `<button type="button" class="chip" data-idea="${esc(n)}">${esc(n)}</button>`).join("")}</div></div>` : ""}
        ${ocultos.length ? `<div class="fl"><span>Ocultos (tocá para volver a mostrar)</span><div class="chips">${ocultos.map((i) => `<button type="button" class="chip" data-reac="${i.id}">${esc(i.nombre)}</button>`).join("")}</div></div>` : ""}
        <label class="fl"><span>Categoría</span><select id="isC">${it ? "" : `<option value="">Automática, según el nombre</option>`}${scatsDe(cat).map((c) => `<option ${F.cat === c ? "selected" : ""}>${esc(c)}</option>`).join("")}<option value="+" ${F.cat === "+" ? "selected" : ""}>+ Nueva categoría…</option></select></label>
        <label class="fl" id="isCNw" ${F.cat === "+" ? "" : "hidden"}><span>Nombre de la categoría nueva</span><input id="isCN" value="${esc(F.catN)}" maxlength="40" placeholder="Ej: Limpieza"></label>
        <div class="fl"><span>Se cuenta en</span><div class="seg">${[["g", "gramos"], ["ml", "ml"], ["u", "unidades"]].map(([u, l]) => `<button type="button" data-iu="${u}" aria-pressed="${F.unidad === u}" ${conPrecio && u !== ins.unidad ? "disabled" : ""}>${l}</button>`).join("")}</div></div>
        <label class="fl"><span>Viene en paquete de (${F.unidad === "u" ? "unidades" : F.unidad})</span><input id="isP" type="number" inputmode="decimal" min="0" step="any" value="${esc(F.paquete)}" placeholder="${F.unidad === "u" ? "Ej: 50" : "Ej: 1000"}"></label>
        <label class="fl"><span>Avisar para reponer cuando queden</span><input id="isM" type="number" inputmode="decimal" min="0" step="any" value="${esc(F.minimo)}" placeholder="${cat === "desc" ? `Vacío = ${POCO.desc}` : F.unidad === "u" ? "Vacío = avisa cuando se termina" : "Vacío = un cuarto del paquete"}"></label>
        ${uSeg(tmp, F.mu).replace(/data-a="u"/g, 'data-imu="1"')}
        <p class="hintp">${it ? "El nombre y el paquete son los mismos en Precios y en las recetas." : "Queda disponible para las recetas. El precio se carga con la primera compra."}</p>
        <p class="err" id="iserr" hidden></p><button class="btn solid big" type="submit">Guardar</button>
        ${it ? `<button type="button" class="btn danger" data-sarch="${it.id}">Ocultar del stock</button>` : ""}</form>`;
    };
    openSheet("", draw);
    const sh = $("#sheet");
    // el paquete habilita "paquetes de …" en el aviso: se redibuja solo esa fila para no perder el foco
    sh.oninput = (e) => { if (e.target.id !== "isP") return; F.paquete = e.target.value; const tmp = { unidad: F.unidad, paquete: parseFloat(String(F.paquete).replace(",", ".")) || null }; if (!uOpts(tmp).some((x) => x[0] === F.mu)) F.mu = uIni(tmp); const g = sh.querySelector(".useg"); if (g) g.outerHTML = uSeg(tmp, F.mu).replace(/data-a="u"/g, 'data-imu="1"'); };
    const keep = () => { F.nombre = sh.querySelector("#isN").value; F.paquete = sh.querySelector("#isP").value; F.minimo = sh.querySelector("#isM").value; F.cat = sh.querySelector("#isC").value; F.catN = sh.querySelector("#isCN").value; };
    sh.onchange = (e) => { if (e.target.id !== "isC") return; const n = e.target.value === "+"; sh.querySelector("#isCNw").hidden = !n; if (n) sh.querySelector("#isCN").focus(); };
    sh.onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.reac) { (async () => { try { await stockDeInsumo(S.insMap[b.dataset.reac]); closeSheet(); toast("De vuelta en el stock"); await loadAll(); render(); } catch (err) { toast(err.message); } })(); return; }
      if (b.dataset.idea) { keep(); F.nombre = b.dataset.idea; F.unidad = "u"; draw(sh); return; }
      if (b.dataset.iu) { keep(); F.unidad = b.dataset.iu; F.mu = null; F.minimo = ""; draw(sh); return; }
      if (b.dataset.imu) { keep(); F.mu = b.dataset.v; draw(sh); } // el número queda igual: cambia en qué se mide
    };
    sh.onsubmit = async (e) => {
      e.preventDefault(); if (!needMe()) return; keep();
      const er = sh.querySelector("#iserr"); er.hidden = true;
      const pk = parseFloat(String(F.paquete).replace(",", ".")) || null;
      const tmp = { unidad: F.unidad, paquete: pk }, mi = F.minimo === "" ? 0 : Math.max(0, aBase(tmp, F.mu, F.minimo) || 0);
      const catN = F.catN.trim().replace(/\s+/g, " "), catE = F.cat !== "+" ? F.cat : scatsDe(cat).find((c) => stNorm(c) === stNorm(catN)) || catN;
      if (F.cat === "+" && !catN) { er.textContent = "Poné el nombre de la categoría nueva"; er.hidden = false; return; }
      try {
        const iid = fail(await sb.rpc("costo_insumo_guardar", { p_id: ins ? ins.id : null, p_nombre: F.nombre, p_tipo: ins ? ins.tipo : tipo, p_unidad: F.unidad, p_paquete: pk, p_activo: true, p_por: S.me }));
        if (costos) costos.invalidar();
        const nom = F.nombre.trim().replace(/\s+/g, " ").slice(0, 60);
        if (it) { const r = await sb.from("caja_stock_items").update({ unidad: F.unidad, minimo: mi, nombre: nom }).eq("id", it.id); if (r.error && /duplicate|unique/i.test(r.error.message)) fail(await sb.from("caja_stock_items").update({ unidad: F.unidad, minimo: mi }).eq("id", it.id)); else fail(r); }
        else { const sid = await stockDeInsumo({ id: iid, nombre: nom, unidad: F.unidad, tipo }); if (mi) fail(await sb.from("caja_stock_items").update({ minimo: mi }).eq("id", sid)); }
        await scatGuardar(iid, nom, cat, catE);
        closeSheet(); toast("Guardado"); await loadAll(); render();
      } catch (err) { er.textContent = err.message; er.hidden = false; }
    };
  }
  function stockItemSheet(id) {
    if (id ? insDe(S.stock.find((x) => x.id === id) || {}) : S.stab !== "mochi") return insumoStockSheet(id);
    return mochiSheet(id);
  }
  /* Ficha única del mochi (migración 096): el nombre y el precio son los mismos en Stock, Recetas, el Local y la web */
  function mochiSheet(id) {
    if (!needMe()) return;
    const it = id ? S.stock.find((x) => x.id === id) : null; if (id && !it) return toast("Ese mochi no está en el stock");
    const p = it ? prodDeStock(id) : null, mochi = !it || (p && p.categoria === "mochi"), web = !!(p && p.activo), promo = !!(p && p.antes != null);
    const base = p ? p.precio : ((S.prods || []).find((x) => x.categoria === "mochi" && x.activo && x.precio > 0) || {}).precio || "";
    const rec = p && S.conRec ? S.conRec.has(p.id) : null;
    openSheet(`<div class="sh"><h3>${it ? esc(it.nombre) : "Nuevo mochi"}</h3><button class="x" data-close aria-label="Cerrar">×</button></div>
      <form class="form" id="sif">
      <label class="fl"><span>${mochi ? "Sabor" : "Nombre"}</span><input id="siN" value="${esc(it ? (mochi ? it.nombre.replace(/^mochi\s+/i, "") : it.nombre) : "")}" required maxlength="50" autocomplete="off" placeholder="Ej: Lemon pie"></label>
      ${mochi ? `<label class="fl"><span>Precio</span><input id="siPr" inputmode="numeric" autocomplete="off" value="${base}" placeholder="$" ${promo ? "readonly" : ""}></label>
      ${promo ? `<p class="hintp">Está en promo en la web. El precio se cambia en <a href="panel.html#carta">Panel → Carta</a>.</p>` : ""}` : ""}
      <label class="fl"><span>Avisar cuando queden</span><input id="siM" type="number" inputmode="numeric" min="0" value="${it && it.minimo ? it.minimo : ""}" placeholder="${web ? "Vacío = 2" : "Vacío = sin aviso"}"></label>
      ${mochi ? `<div class="mchf">
        <div><span><b>Local</b><small>${web ? "Se vende: está publicado en la web" : "Aparece para tocar en las comandas"}</small></span>${web ? `<em>Sí</em>` : `<label class="mchk"><input type="checkbox" id="siL" ${it && S.boton[id] || !it ? "checked" : ""}><span>Se vende</span></label>`}</div>
        <div><span><b>Web</b><small>${web ? "Publicado" : "Oculto. Se publica con foto desde el Panel"}</small></span>${it ? `<a class="linkbtn" href="panel.html#carta">Ir a la carta</a>` : ""}</div>
        <div><span><b>Receta</b><small>${!it ? "Se carga después de guardar" : rec ? "Cargada: da el costo y descuenta los ingredientes" : "Falta: sin ella no hay costo ni bajan los ingredientes"}</small></span>${it && p && costos ? `<button type="button" class="linkbtn" data-mreceta="${esc(p.id)}">${rec ? "Ver" : "Cargar"}</button>` : ""}</div>
      </div>
      ${it ? `<p class="hintp">El nombre y el precio cambian también en Recetas, el Local y la web.</p>` : ""}` : ""}
      <p class="err" id="sierr" hidden></p>
      <button class="btn solid big" type="submit">Guardar</button>
      ${it ? `<button type="button" class="btn danger" data-sarch="${id}">Ocultar del stock</button>` : ""}</form>`, (sh) => {
      sh.onsubmit = async (e) => {
        e.preventDefault();
        const er = sh.querySelector("#sierr"), b = sh.querySelector("[type=submit]"), pr = sh.querySelector("#siPr"), lo = sh.querySelector("#siL"); er.hidden = true;
        const d = { nombre: sh.querySelector("#siN").value, minimo: Math.max(0, parseInt(sh.querySelector("#siM").value, 10) || 0) };
        if (pr && !promo) { d.precio = Math.round(parseMoney(pr.value)); if (!(d.precio >= 1)) { er.textContent = "Poné el precio"; er.hidden = false; return pr.focus(); } }
        if (lo) d.local = lo.checked;
        b.disabled = true;
        try {
          const r = fail(await sb.rpc("mochi_guardar", { p_item: id || null, p_datos: d, p_por: S.me }));
          if (costos) costos.invalidar(); if (dash) dash.invalidar();
          closeSheet(); toast(it ? "Guardado" : `${r.nombre} ya está en Stock y en Recetas`); await loadAll(); render();
        } catch (err) { er.textContent = /duplicate/.test(err.message) ? "Ya existe un mochi con ese nombre" : err.message; er.hidden = false; b.disabled = false; }
      };
    });
  }
  async function stockHist() {
    const cat = S.stab, ids = new Set(S.stock.filter((i) => catDe(i) === cat).map((i) => i.id));
    let q = sb.from("caja_stock_mov").select("*").order("created_at", { ascending: false }).limit(60);
    if (ids.size && ids.size < 150) q = q.in("item_id", [...ids]);
    const r = fail(await q).filter((m) => m.motivo !== "traslado").filter((m) => ids.has(m.item_id) || !S.stock.some((i) => i.id === m.item_id) && cat === "mochi");
    const itm = (id) => S.stock.find((x) => x.id === id) || { id, nombre: "", cafe: 0, produ: 0 };
    const MOT = { produccion: "Producción", venta: "Venta", merma: "Merma", traslado: "Traslado", conteo: "Conteo", otro: "Otro" };
    const mot = (m, it) => (insDe(it) && m.motivo === "produccion" ? "Compra" : m.nota && ["otro", "merma"].includes(m.motivo) ? m.nota : MOT[m.motivo]);
    openSheet(`<div class="sh"><h3>Últimos cambios · ${STABS.find((t) => t[0] === cat)[1]}</h3><button class="x" data-close aria-label="Cerrar">×</button></div>
      <div class="items">${r.map((m) => { const it = itm(m.item_id); return `<div class="it ${m.estado === "anulado" ? "done" : ""}"><span class="t"><b>${esc(nomDe(it))}</b><span>${esc(mot(m, it))} · ${esc(m.registro)} · ${cuando(m.created_at)}</span></span>
        <span class="a ${m.delta > 0 ? "pos" : "neg"}" style="font-weight:700">${m.delta > 0 ? "+" : "−"}${insDe(it) ? qty(Math.abs(m.delta), uDe(it)) : Math.abs(m.delta)}</span>
        ${m.estado === "activo" && /^merma:/.test(m.legacy_id || "") ? `<button class="linkbtn warn" data-go="merma">Ver merma</button>` : m.estado === "activo" && !m.lote ? `<button class="linkbtn warn" data-sanul="${m.id}">Anular</button>` : ""}</div>`; }).join("") || `<p class="muted">Todavía no hay cambios.</p>`}</div>`);
  }

  /* ---------- TAREAS ---------- */
  const PRI = { alta: "Alta", media: "Media", baja: "Baja" };
  const NT = { asignada: "Cualquiera", prioridad: "media" };
  function vTareas() {
    const pend = S.tareas.filter((t) => t.estado === "pendiente").sort((a, b) => ["alta", "media", "baja"].indexOf(a.prioridad) - ["alta", "media", "baja"].indexOf(b.prioridad) || (a.created_at < b.created_at ? -1 : 1));
    const hechas = S.tareas.filter((t) => t.estado === "hecha").sort((a, b) => (b.hecha_at || "").localeCompare(a.hecha_at || ""));
    const mias = S.me ? pend.filter((t) => t.asignada === S.me).length : 0;
    $("#view").innerHTML = `<h1 class="h1">Tareas</h1>
      <form class="addrow" id="tadd"><input id="tTit" placeholder="Nueva tarea…" maxlength="120"><button class="btn solid" type="submit">Agregar</button></form>
      <div class="filters"><span class="hintp" style="align-self:center;flex:none">Para:</span>${["Cualquiera", ...S.socios.filter((s) => s.activo).map((s) => s.nombre)].map((n) => `<button class="chip" data-nt="asignada" data-v="${esc(n)}" aria-pressed="${NT.asignada === n}">${esc(n)}</button>`).join("")}
        <span class="hintp" style="align-self:center;flex:none;margin-left:6px">Prioridad:</span>${Object.entries(PRI).map(([k, l]) => `<button class="chip" data-nt="prioridad" data-v="${k}" aria-pressed="${NT.prioridad === k}">${l}</button>`).join("")}</div>
      <h2 class="h2">Pendientes <small>${pend.length}${mias ? ` · ${mias} para vos` : ""}</small></h2>
      ${pend.length ? `<div class="items">${pend.map(tRow).join("")}</div>` : `<div class="emptyc"><img src="img/mochito-run.png" alt=""><span>No hay nada pendiente.</span></div>`}
      ${hechas.length ? `<button class="ghost foldbtn" data-verhechas>${S.verHechas ? "Ocultar" : "Ver"} hechas (${hechas.length})</button>${S.verHechas ? `<div class="items" style="margin-top:10px">${hechas.slice(0, 40).map(tRow).join("")}</div>` : ""}` : ""}`;
  }
  function tRow(t) {
    const done = t.estado === "hecha";
    return `<div class="it ${done ? "done" : ""}"><button class="ck ${done ? "on" : ""}" data-tck="${t.id}" aria-label="${done ? "Reabrir" : "Marcar hecha"}">${done ? "✓" : ""}</button>
      <button class="t" data-topen="${t.id}"><b>${esc(t.titulo)}</b><span>${esc(t.asignada === "Cualquiera" ? "Cualquiera" : "Para " + t.asignada)}${done ? ` · hecha por ${esc(t.hecha_por || "")} ${t.hecha_at ? cuando(t.hecha_at) : ""}` : `${t.vence ? ` · para el ${+t.vence.slice(8)}/${+t.vence.slice(5, 7)}` : ""} · ${esc(t.creada_por)}`}</span></button>
      ${!done && t.prioridad !== "media" ? `<span class="pri ${t.prioridad}">${PRI[t.prioridad]}</span>` : ""}</div>`;
  }
  function tareaSheet(id) {
    const t = S.tareas.find((x) => x.id === id); const D = { asignada: t.asignada, prioridad: t.prioridad };
    const draw = (sh) => {
      sh.innerHTML = `<div class="grab"></div><div class="sh"><h3>Tarea</h3><button class="x" data-close aria-label="Cerrar">×</button></div>
      <form class="form" id="tf"><label class="fl"><span>Qué hay que hacer</span><input id="tfT" value="${esc(t.titulo)}" maxlength="120"></label>
      <div class="fl"><span>Para</span><div class="chips">${["Cualquiera", ...S.socios.map((s) => s.nombre)].map((n) => `<button type="button" class="chip" data-d="asignada" data-v="${esc(n)}" aria-pressed="${D.asignada === n}">${esc(n)}</button>`).join("")}</div></div>
      <div class="fl"><span>Prioridad</span><div class="seg">${Object.entries(PRI).map(([k, l]) => `<button type="button" data-d="prioridad" data-v="${k}" aria-pressed="${D.prioridad === k}">${l}</button>`).join("")}</div></div>
      <p class="hintp">Creada por ${esc(t.creada_por)} · ${cuando(t.created_at)}</p>
      <button class="btn solid big" type="submit">Guardar</button>
      <button type="button" class="btn danger" data-tarch="${t.id}">Archivar</button></form>`;
    };
    openSheet("", draw);
    const sh = $("#sheet");
    sh.onclick = (e) => { const b = e.target.closest("[data-d]"); if (!b) return; t._tit = sh.querySelector("#tfT").value; D[b.dataset.d] = b.dataset.v; draw(sh); sh.querySelector("#tfT").value = t._tit; };
    sh.onsubmit = async (e) => { e.preventDefault(); try { fail(await sb.from("caja_tareas").update({ titulo: sh.querySelector("#tfT").value.trim(), asignada: D.asignada, prioridad: D.prioridad, updated_at: new Date().toISOString() }).eq("id", id)); closeSheet(); await loadAll(); render(); } catch (err) { toast(err.message); } };
  }

  /* ---------- COMPRAS ---------- */
  /* Lugares: salen de lo que ya se cargó. "makro" y "Makro" son el mismo lugar (se muestra la forma más usada). */
  const lugKey = (s) => String(s || "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  function lugares() {
    const m = {};
    S.compras.forEach((c) => { const k = lugKey(c.donde); if (!k) return; const e = m[k] || (m[k] = { n: 0, f: {} }); e.n++; e.f[c.donde.trim()] = (e.f[c.donde.trim()] || 0) + 1; });
    return Object.values(m).sort((a, b) => b.n - a.n).map((e) => Object.keys(e.f).sort((a, b) => e.f[b] - e.f[a])[0]);
  }
  const lugNombre = (s) => { const k = lugKey(s); return lugares().find((l) => lugKey(l) === k) || String(s || "").trim(); };
  /* chips para elegir lugar: los existentes + "Otro lugar" que abre un campo */
  function lugChips(sel, nuevo, idNuevo) {
    const ls = lugares(), k = lugKey(sel);
    return `<div class="chips lugs"><button type="button" class="chip" data-clug="" aria-pressed="${!k && !nuevo}">Sin lugar</button>
      ${ls.map((l) => `<button type="button" class="chip" data-clug="${esc(l)}" aria-pressed="${!nuevo && lugKey(l) === k}">${esc(l)}</button>`).join("")}
      <button type="button" class="chip" data-clugnew aria-pressed="${!!nuevo}">+ Otro lugar</button></div>
      ${nuevo ? `<input id="${idNuevo}" class="lugin" placeholder="Nombre del lugar. Ej: Makro" maxlength="40" value="${esc(nuevo === true ? "" : nuevo)}">` : ""}`;
  }
  function vCompras() {
    const pend = S.compras.filter((c) => c.estado === "pendiente").sort((a, b) => (b.urgente - a.urgente) || (a.created_at < b.created_at ? -1 : 1));
    const comp = S.compras.filter((c) => c.estado === "comprado").sort((a, b) => (b.comprada_at || "").localeCompare(a.comprada_at || ""));
    S.csel = new Set([...S.csel].filter((id) => pend.some((c) => c.id === id)));
    /* agrupado por lugar; lo que no tiene lugar va al final */
    const grupos = {};
    pend.forEach((c) => { const k = lugKey(c.donde); (grupos[k] || (grupos[k] = [])).push(c); });
    const orden = Object.keys(grupos).sort((a, b) => (!a) - (!b) || grupos[b].length - grupos[a].length);
    const nsel = S.csel.size;
    $("#view").innerHTML = `<div class="h1row"><h1 class="h1">Lista de compras</h1><button class="btn solid" data-compra>Cargar compra</button></div>
      <form class="addrow" id="cadd"><input id="cIt" placeholder="¿Qué falta? Ej: crema x2" maxlength="100" value="${esc(S.cdraft || "")}">${Rec ? `<button class="btn mic" type="button" data-cvoz aria-label="Dictar lo que falta"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>` : ""}<button class="btn solid" type="submit">Agregar</button></form>
      <div class="fl cluga"><span>Dónde se compra</span>${lugChips(S.clug, S.cnuevo, "cLugN")}</div>
      <h2 class="h2">Falta comprar <small>${pend.length}</small></h2>
      ${pend.length ? `<p class="hintp" style="margin:-4px 0 10px">Tocá el círculo de lo que compraste y cargá todo junto: hace el gasto, suma al stock y guarda los precios.</p>
        ${orden.map((k) => { const g = grupos[k], todos = g.every((c) => S.csel.has(c.id)); return `<div class="cgrp"><div class="cgh"><b>${esc(k ? lugNombre(g[0].donde) : "Sin lugar")}</b><small>${g.length}</small>
          <button class="more" data-cgsel="${esc(k)}">${todos ? "Ninguno" : "Elegir todos"}</button></div><div class="items">${g.map(cRow).join("")}</div></div>`; }).join("")}`
        : `<div class="emptyc"><img src="img/mochito-run.png" alt=""><span>No falta nada.</span></div>`}
      ${comp.length ? `<button class="ghost foldbtn" data-vercomp>${S.verComp ? "Ocultar" : "Ver"} comprados (${comp.length})</button>${S.verComp ? `<div class="items" style="margin-top:10px">${comp.slice(0, 40).map(cRow).join("")}</div>` : ""}` : ""}
      ${nsel ? `<div class="cselbar"><div class="wrap"><div class="in"><button class="x" data-cselx aria-label="Soltar todo">×</button><b>${nsel} elegido${nsel > 1 ? "s" : ""}</b>
        <button class="btn" data-csolo>Solo tildar</button><button class="btn solid" data-cgasto>Cargar compra</button></div></div></div>` : ""}`;
    document.body.classList.toggle("consel", !!nsel);
  }
  // lo que anotó solo el stock (migración 090): cuánto hay ahora, no cuando se anotó
  const cStock = (c) => {
    const m = /^stock:([0-9a-f-]{36}):/i.exec(c.legacy_id || ""), i = m && S.stock.find((x) => x.id === m[1]);
    if (!i) return c.creada_por;
    const h = i.cafe + i.produ, n = nomDe(i), de = lugKey(n) === lugKey(c.item) ? "" : " de " + n;
    return h <= 0 ? `no queda${de}` : poco(i) ? `quedan ${sfmt(i, h)}${de}` : `ya hay ${sfmt(i, h)}${de}`;
  };
  function cRow(c) {
    const done = c.estado === "comprado", sel = !done && S.csel.has(c.id);
    const sub = [c.cantidad, done ? c.donde : null, done ? `comprado por ${c.comprada_por || ""}${c.comprada_at ? " " + cuando(c.comprada_at) : ""}` : cStock(c), done && c.movimiento_id ? "gasto cargado" : null].filter(Boolean).join(" · ");
    return `<div class="it ${done ? "done" : ""} ${sel ? "sel" : ""}"><button class="ck ${done || sel ? "on" : ""}" data-cck="${c.id}" aria-pressed="${sel}" aria-label="${done ? "Volver a la lista" : sel ? "Soltar" : "Elegir"}">${done || sel ? "✓" : ""}</button>
      <button class="t" data-copen="${c.id}"><b>${esc(c.item)}</b><span>${esc(sub)}</span></button>${c.urgente && !done ? '<span class="pri urg">Urgente</span>' : ""}</div>`;
  }
  function compraSheet(id) {
    const c = S.compras.find((x) => x.id === id);
    const L = { sel: c.donde || "", nuevo: false };
    const keep = (sh) => ({ i: sh.querySelector("#ceI").value, c: sh.querySelector("#ceC").value, u: sh.querySelector("#ceU").checked, n: (sh.querySelector("#ceLN") || {}).value });
    const draw = (sh, v) => {
      sh.innerHTML = `<div class="grab"></div><div class="sh"><h3>Editar</h3><button class="x" data-close aria-label="Cerrar">×</button></div>
      <form class="form" id="cef"><label class="fl"><span>Qué</span><input id="ceI" value="${esc(v.i)}" maxlength="100"></label>
      <label class="fl"><span>Cantidad</span><input id="ceC" value="${esc(v.c)}" maxlength="30"></label>
      <div class="fl"><span>Dónde</span>${lugChips(L.sel, L.nuevo ? (v.n || true) : false, "ceLN")}</div>
      <label class="checks" style="font-weight:600"><input type="checkbox" id="ceU" ${v.u ? "checked" : ""} style="width:auto"> Urgente</label>
      <button class="btn solid big" type="submit">Guardar</button><button type="button" class="btn danger" data-cquit="${c.id}">Quitar de la lista</button></form>`;
    };
    openSheet("", (sh) => {
      draw(sh, { i: c.item, c: c.cantidad || "", u: c.urgente });
      sh.onclick = (e) => {
        const b = e.target.closest("[data-clug],[data-clugnew]"); if (!b) return;
        const v = keep(sh);
        if (b.dataset.clugnew !== undefined) { L.nuevo = true; draw(sh, v); sh.querySelector("#ceLN").focus(); return; }
        L.nuevo = false; L.sel = b.dataset.clug; draw(sh, v);
      };
      sh.onsubmit = async (e) => {
        e.preventDefault();
        const donde = L.nuevo ? lugNombre(sh.querySelector("#ceLN").value) : L.sel;
        try { fail(await sb.from("caja_compras").update({ item: sh.querySelector("#ceI").value.trim(), cantidad: sh.querySelector("#ceC").value.trim() || null, donde: donde.trim() || null, urgente: sh.querySelector("#ceU").checked }).eq("id", id)); closeSheet(); await loadAll(); render(); } catch (err) { toast(err.message); }
      };
    });
  }
  /* por voz: el micrófono del navegador (Chrome de Android) dicta, SettoVoz lo separa en ítems y se confirman antes de cargar */
  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  function escuchar() {
    if (!Rec) return toast("Este navegador no dicta: usá el micrófono del teclado");
    if (!needMe()) return;
    const r = new Rec(); r.lang = "es-AR"; r.interimResults = true; r.maxAlternatives = 1;
    let fin = "";
    openSheet(`<div class="sh"><h3>Te escucho…</h3><button class="x" data-close aria-label="Cerrar">×</button></div>
      <p class="vozlive" id="vozT">Decí lo que falta. Ej: "crema por dos y azúcar en Makro, urgente"</p>`);
    r.onresult = (e) => { fin = [...e.results].map((x) => x[0].transcript).join(" "); const t = $("#vozT"); if (t) t.textContent = fin; };
    r.onerror = (e) => { if ($("#vozT")) { closeSheet(); toast(e.error === "not-allowed" ? "Dale permiso al micrófono para dictar" : e.error === "no-speech" ? "No escuché nada, probá de nuevo" : "No pude escuchar (" + e.error + ")"); } };
    r.onend = () => { if (!$("#vozT")) return; if (!fin.trim()) return closeSheet(); vozSheet(fin); };
    $("#sheet").querySelector("[data-close]").addEventListener("click", () => { try { r.abort(); } catch (_) {} });
    try { r.start(); } catch (_) { closeSheet(); toast("Tocá el micrófono para dictar"); }
  }
  function vozSheet(texto) {
    const its = SettoVoz.parse(texto, lugares()).map((x) => ({ ...x, donde: x.donde || S.clug }));
    if (!its.length) { closeSheet(); return toast("No entendí qué falta, probá de nuevo"); }
    openSheet(`<div class="sh"><h3>¿Lo anoto así?</h3><button class="x" data-close aria-label="Cerrar">×</button></div>
      <p class="hintp" style="margin:0 0 10px">Escuché: "${esc(texto)}". Corregí lo que haga falta.</p>
      <form class="form" id="vozf">${its.map((x, i) => `<div class="vozit"><input name="i${i}" value="${esc(x.item)}" maxlength="100" aria-label="Qué">
        <input name="c${i}" value="${esc(x.cantidad || "")}" maxlength="30" placeholder="Cant." aria-label="Cantidad">
        <input name="d${i}" value="${esc(x.donde)}" maxlength="40" placeholder="Dónde" aria-label="Dónde">
        <label class="checks"><input type="checkbox" name="u${i}" ${x.urgente ? "checked" : ""} style="width:auto"> Urgente</label></div>`).join("")}
      <button class="btn solid big" type="submit">Agregar ${its.length > 1 ? its.length + " cosas" : "a la lista"}</button><button type="button" class="btn" data-cvoz>Dictar de nuevo</button></form>`, (sh) => {
      sh.onsubmit = async (e) => {
        e.preventDefault(); const f = e.target;
        const rows = its.map((_, i) => ({ item: f["i" + i].value.trim(), cantidad: f["c" + i].value.trim() || null, donde: f["d" + i].value.trim() ? lugNombre(f["d" + i].value) : null, urgente: f["u" + i].checked, creada_por: S.me })).filter((x) => x.item);
        if (!rows.length) return closeSheet();
        try { fail(await sb.from("caja_compras").insert(rows)); closeSheet(); await loadAll(); render(); toast(rows.length > 1 ? `Anoté ${rows.length} cosas` : "Anotado"); } catch (err) { toast(err.message); }
      };
    });
  }
  /* varios elegidos → un solo gasto (o solo tildarlos) */
  async function marcarComprados(ids, movId) {
    fail(await sb.from("caja_compras").update({ estado: "comprado", comprada_por: S.me, comprada_at: new Date().toISOString(), movimiento_id: movId || null }).in("id", ids));
    S.csel.clear();
  }
  function gastoElegidos() {
    if (!needMe()) return;
    const ids = [...S.csel], cs = S.compras.filter((c) => ids.includes(c.id));
    if (!cs.length) return;
    if (compra) return compra.abrir({ compras: cs });
    const ls = [...new Set(cs.map((c) => lugKey(c.donde)).filter(Boolean))];
    const items = cs.map((c) => c.item + (c.cantidad ? " x" + c.cantidad : "")).join(", ");
    let detalle = (ls.length === 1 ? lugNombre(cs.find((c) => c.donde).donde) + ": " : "") + items;
    if (detalle.length > 140) detalle = detalle.slice(0, 137).replace(/,?\s*\S*$/, "") + "…";
    movForm({ tipo: "gasto", detalle }, null, (movId) => marcarComprados(ids, movId));
  }

  /* ---------- eventos ---------- */
  document.addEventListener("click", async (e) => {
    if (e.target.id === "sheetBg") { if ($("#sheet").querySelector("[data-close]")) closeSheet(); return; }
    const b = e.target.closest("button"); if (!b) return;
    const d = b.dataset;
    if (d.close !== undefined) { closeSheet(); return; }
    if (d.go) return go(d.go === "costos" && d.ktab ? "costos/" + d.ktab : d.go);
    if (d.compra !== undefined && compra) return compra.abrir(d.compra ? { insumos: [d.compra] } : {});
    if (d.verins && costos) return costos.insumo(d.verins);
    if (d.detmes !== undefined) { S.detMes = !S.detMes; return render(); }
    if (d.who !== undefined) return whoSheet();
    if (d.iam) { S.me = d.iam; localStorage.setItem("setto-caja-yo", S.me); closeSheet(); render(); toast(`Hola, ${S.me}`); return; }
    if (d.new !== undefined) return movForm(S.view === "retiros" ? { tipo: "retiro", socio_id: S.r.socio === "todos" ? null : S.r.socio } : S.view === "inversion" ? { tipo: "inversion" } : {});
    if (d.inew) return movForm({ tipo: d.inew });
    if (d.mes) { S.mes = mesMov(S.mes, +d.mes); return render(); }
    if (d.contar) return contarSheet(d.contar);
    if (d.acred !== undefined) return acreditarSheet();
    if (d.comis !== undefined) return comisionesSheet();
    if (d.devolver) { const dd = S.deudas.find((x) => x.id === d.devolver); return movForm({ tipo: "devolucion", socio_id: d.devolver, monto: String(Number(dd.le_debemos)).replace(".", ","), detalle: "Devolución a " + dd.nombre }); }
    if (d.pdev) { const x = personas().find((y) => y.nombre === d.pdev); return movForm({ tipo: "devolucion", persona: d.pdev, monto: x ? String(x.debe).replace(".", ",") : "", detalle: "Devolución a " + d.pdev }); }
    if (d.mov) return movDetail(d.mov);
    if (d.edit) { const m = movPorId(d.edit); closeSheet(); return movForm({ tipo: m.tipo, monto: String(Number(m.monto)).replace(".", ","), detalle: m.detalle, cuenta_id: m.cuenta_id || (S.cuentas[0] || {}).id, cuenta_destino_id: m.cuenta_destino_id, medio: m.medio, socio_id: m.socio_id, persona: m.persona || "", categoria_id: m.categoria_id, fecha: m.fecha, pagador: DEPAGO.includes(m.tipo) && m.socio_id ? m.socio_id : "caja", items: m.items, _touched: true }, m.id); }
    if (d.dup) { const m = movPorId(d.dup); closeSheet(); return movForm({ tipo: m.tipo, monto: String(Number(m.monto)).replace(".", ","), detalle: m.detalle, cuenta_id: m.cuenta_id || (S.cuentas[0] || {}).id, cuenta_destino_id: m.cuenta_destino_id, medio: m.medio, socio_id: m.socio_id, persona: m.persona || "", categoria_id: m.categoria_id, pagador: DEPAGO.includes(m.tipo) && m.socio_id ? m.socio_id : "caja", items: m.items }); }
    if (d.anular) { closeSheet(); return anularSheet(d.anular); }
    if (d.f) { S.f[d.f] = d.v; if (d.f === "medio" && d.v !== "todos") { S.f.cuenta = "todas"; S.f.tipo = "todos"; } if (["cuenta", "tipo"].includes(d.f)) S.f.medio = "todos"; return render(); }
    if (d.vermedio) { Object.assign(S.f, { medio: d.vermedio, tipo: "todos", cuenta: "todas", q: "" }); return go("movs"); }
    if (d.rf) { S.r[d.rf] = d.v; return render(); }
    if (d.rper) { const k = perMov(perDe(S.r.ref, S.r.modo), S.r.modo, +d.rper); S.r.ref = S.r.modo === "mes" ? k + "-01" : k; return render(); }
    if (d.rir) { S.r.ref = S.r.modo === "mes" ? d.rir + "-01" : d.rir; render(); window.scrollTo({ top: 0, behavior: "smooth" }); return; }
    if (d.rhoy !== undefined) { S.r.ref = hoy(); return render(); }
    if (d.rantes !== undefined) { S.r.antes = !S.r.antes; if (!S.r.antes && S.r.ref < CORTE_RET) S.r.ref = hoy(); return render(); }
    if (d.rnew !== undefined) return movForm({ tipo: "retiro", socio_id: S.r.socio === "todos" ? null : S.r.socio });
    if (d.rcsv !== undefined) return csvRetiros();
    if (d.icsv !== undefined) return csvInversion();
    if (d.anul !== undefined) { S.f.anul = !S.f.anul; return render(); }
    if (d.csv !== undefined) return csvMes();
    /* stock */
    if (d.stab) return stockTab(d.stab);
    if (d.sver) { const i = S.stock.find((x) => x.id === d.sver); if (!i) return; S.stab = catDe(i); S.scat = ""; S.stq = nomDe(i); return go("stock"); }
    if (d.scat !== undefined) { S.scat = d.scat; return stockBody(); }
    if (d.straer) return stockTraer(d.straer);
    if (d.sq) { const [i, l, n] = d.sq.split("|"); return stockQuick(i, l, +n); }
    if (d.smas) return stockMas(d.smas);
    if (d.snew !== undefined) return stockItemSheet(null);
    if (d.mreceta) { closeSheet(); costos.abrirReceta(d.mreceta); return go("costos"); }
    if (d.sedit) { closeSheet(); return stockItemSheet(d.sedit); }
    if (d.sarch) { try { fail(await sb.from("caja_stock_items").update({ activo: false }).eq("id", d.sarch)); if (costos) costos.invalidar(); closeSheet(); await loadAll(); render(); toast("Oculto del stock"); } catch (err) { toast(err.message); } return; }
    if (d.shist !== undefined) { try { await stockHist(); } catch (err) { toast(err.message); } return; }
    if (d.sanul) { if (!needMe()) return; try { fail(await sb.from("caja_stock_mov").update({ estado: "anulado", anulado_por: S.me }).eq("id", d.sanul)); toast("Anulado"); await loadAll(); render(); await stockHist(); } catch (err) { toast(err.message); } return; }
    /* tareas */
    if (d.nt) { NT[d.nt] = d.v; return render(); }
    if (d.tck) {
      if (!needMe()) return;
      const t = S.tareas.find((x) => x.id === d.tck), done = t.estado === "hecha";
      try { fail(await sb.from("caja_tareas").update(done ? { estado: "pendiente", hecha_por: null, hecha_at: null, updated_at: new Date().toISOString() } : { estado: "hecha", hecha_por: S.me, hecha_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", t.id)); toast(done ? "Volvió a pendientes" : "¡Hecha!"); await loadAll(); render(); } catch (err) { toast(err.message); }
      return;
    }
    if (d.topen) return tareaSheet(d.topen);
    if (d.tarch) { try { fail(await sb.from("caja_tareas").update({ estado: "archivada", updated_at: new Date().toISOString() }).eq("id", d.tarch)); closeSheet(); await loadAll(); render(); toast("Archivada"); } catch (err) { toast(err.message); } return; }
    if (d.verhechas !== undefined) { S.verHechas = !S.verHechas; return render(); }
    /* compras */
    if (d.cck) {
      const c = S.compras.find((x) => x.id === d.cck);
      if (c.estado === "comprado") { try { fail(await sb.from("caja_compras").update({ estado: "pendiente", comprada_por: null, comprada_at: null, movimiento_id: null }).eq("id", c.id)); await loadAll(); render(); } catch (err) { toast(err.message); } return; }
      if (S.csel.has(c.id)) S.csel.delete(c.id); else S.csel.add(c.id);
      return render();
    }
    if (d.cgsel !== undefined) {
      const g = S.compras.filter((c) => c.estado === "pendiente" && lugKey(c.donde) === d.cgsel), todos = g.every((c) => S.csel.has(c.id));
      g.forEach((c) => (todos ? S.csel.delete(c.id) : S.csel.add(c.id)));
      return render();
    }
    if (d.cselx !== undefined) { S.csel.clear(); return render(); }
    if (d.cgasto !== undefined) return gastoElegidos();
    if (d.csolo !== undefined) {
      if (!needMe()) return;
      const n = S.csel.size;
      try { await marcarComprados([...S.csel], null); toast(n > 1 ? `${n} tildados` : "Tildado"); await loadAll(); render(); } catch (err) { toast(err.message); }
      return;
    }
    if (S.view === "compras" && !b.closest("#sheet") && (d.clug !== undefined || d.clugnew !== undefined)) {
      S.cdraft = $("#cIt").value;
      if (d.clugnew !== undefined) { S.cnuevo = true; render(); $("#cLugN").focus(); return; }
      S.cnuevo = false; S.clug = d.clug; try { localStorage.setItem("setto-caja-lugar", S.clug); } catch (_) {}
      render(); return;
    }
    if (d.copen) return compraSheet(d.copen);
    if (d.cquit) { try { fail(await sb.from("caja_compras").update({ estado: "quitada" }).eq("id", d.cquit)); closeSheet(); await loadAll(); render(); toast("Quitado de la lista"); } catch (err) { toast(err.message); } return; }
    if (d.vercomp !== undefined) { S.verComp = !S.verComp; return render(); }
    if (d.cvoz !== undefined) return escuchar();
  });
  document.addEventListener("input", (e) => { if (e.target.id === "mq") { S.f.q = e.target.value; const p = e.target.selectionStart; render(); const i = $("#mq"); i.focus(); i.setSelectionRange(p, p); } });
  document.addEventListener("submit", async (e) => {
    if (e.target.id === "tadd") {
      e.preventDefault(); if (!needMe()) return;
      const v = $("#tTit").value.trim(); if (!v) return;
      try { fail(await sb.from("caja_tareas").insert({ titulo: v, asignada: NT.asignada, prioridad: NT.prioridad, creada_por: S.me })); await loadAll(); render(); $("#tTit").focus(); } catch (err) { toast(err.message); }
    }
    if (e.target.id === "cadd") {
      e.preventDefault(); if (!needMe()) return;
      const raw = $("#cIt").value.trim(); if (!raw) return;
      /* lugar: el chip elegido (o el nuevo escrito). Sigue andando el viejo "crema · Makro" */
      let [item, donde] = raw.split(/\s*[·•@]\s*/).map((s) => s.trim());
      if (!donde && S.cnuevo) donde = ($("#cLugN") || {}).value || "";
      if (!donde && !S.cnuevo) donde = S.clug;
      donde = donde ? lugNombre(donde) : "";
      let cantidad = null; const m = item.match(/^(.*?)\s+x\s*(\S+)$/i); if (m) { item = m[1]; cantidad = m[2]; }
      try {
        fail(await sb.from("caja_compras").insert({ item, cantidad, donde: donde || null, creada_por: S.me }));
        S.cdraft = ""; if (donde) { S.clug = donde; S.cnuevo = false; try { localStorage.setItem("setto-caja-lugar", donde); } catch (_) {} }
        await loadAll(); render(); $("#cIt").focus();
      } catch (err) { toast(err.message); }
    }
  });
  document.addEventListener("keydown", (e) => {
    /* Enter en "Otro lugar": queda elegido; si ya hay algo escrito arriba, lo agrega */
    if (e.key === "Enter" && e.target.id === "cLugN") {
      e.preventDefault(); const v = e.target.value.trim(); if (!v) return;
      if ($("#cIt").value.trim()) return $("#cadd").requestSubmit();
      S.clug = lugNombre(v); S.cnuevo = false; S.cdraft = ""; try { localStorage.setItem("setto-caja-lugar", S.clug); } catch (_) {}
      render(); $("#cIt").focus(); return;
    }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#sheet").hidden && $("#sheet").querySelector("[data-close]")) { closeSheet(); } });

  window.addEventListener("hashchange", () => { const v = location.hash.slice(1).split("/")[0]; if (v && v !== S.view) { S.view = v; render(); } });
  start();
})();
