/*
  Local · botón "Cargar" y lista de compras (migración 098). Todo escribe en las mismas tablas que la Caja: no hay nada duplicado.
  - Cargar: un solo lugar para lo que entra y lo que se gasta. Compra de insumos (js/caja-compra.js, el mismo formulario de la Caja),
    otro gasto (con categorías que se pueden crear), mochis hechos, y lo que ya estaba en "Reponer" (proveedor, mostrador, merma).
  - Mochis hechos: suma la tanda al stock y muestra antes qué insumos baja la receta de cada mochi. El descuento lo hace la base (089).
  - Lista de compras (Agenda → Compras, #agenda/compras): cada cosa va atada a un insumo (caja_compras.insumo_id). Por eso muestra cuánto
    queda y cuándo se compró por última vez, y se tilda sola al cargar la compra. Lo que baja a "poco" se anota solo (090).
  Usa lo que expone js/local.js en window.SettoLocal.
*/
(function () {
  const L = window.SettoLocal; if (!L) return;
  const { sb, S, esc, toast, fail, needMe, hoy, hora } = L;
  const $ = (s, r = document) => r.querySelector(s);

  // T tiene los mismos nombres que el estado de la Caja porque lo usa js/caja-compra.js
  const T = { ok: false, err: "", cuentas: [], socios: [], cats: [], ins: [], insMap: {}, insUlt: {}, lug: [], compras: [], hay: {}, itemIns: {}, compro: {}, falta: false };
  const U = { q: "", sel: new Set(), ver: false };

  /* ---------- formatos (iguales a los de la Caja: acepta centavos) ---------- */
  const fmt = (n) => { const v = Math.abs(Number(n || 0)), d = Math.round(v) === v ? 0 : 2; return "$" + v.toLocaleString("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d }); };
  const parseMoney = (s) => {
    let t = String(s || "").replace(/[^\d.,-]/g, ""); if (!t) return NaN;
    if (t.includes(",")) t = t.replace(/\./g, "").replace(",", "."); else if (/\.\d{3}(\.|$)/.test(t)) t = t.replace(/\./g, "");
    return Math.round(parseFloat(t) * 100) / 100;
  };
  const nf = (n, d = 2) => Number(n || 0).toLocaleString("es-AR", { maximumFractionDigits: d });
  const qty = (n, u) => { const v = Number(n) || 0, a = Math.abs(v), s = v < 0 ? "−" : ""; return (u === "g" || u === "ml") && a >= 1000 ? s + nf(a / 1000) + (u === "g" ? " kg" : " l") : `${s}${nf(a)} ${u || "u"}`; };
  const norm = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
  const sinPar = (l) => String(l || "").replace(/\s*\(.*\)\s*$/, "").trim();
  const dia = (k) => { const h = hoy(); if (k === h) return "hoy"; const n = Math.round((Date.parse(h) - Date.parse(k)) / 864e5); return n === 1 ? "ayer" : `${+k.slice(8)}/${+k.slice(5, 7)}`; };
  const diaDe = (ts) => new Date(new Date(ts).getTime() - 3 * 3600e3).toISOString().slice(0, 10);
  const es098 = (m) => /insumo_id|caja_categoria_gasto|caja_produccion_/.test(m || "") && /does not exist|not find|schema cache|no existe/i.test(m || "");
  const claro = (m) => (es098(m) ? "Falta correr la migración 098 en Supabase." : m);

  /* ---------- datos ---------- */
  async function cargar() {
    const r = await Promise.all([
      sb.from("caja_cuentas").select("*").order("orden"),
      sb.from("caja_socios").select("*").order("orden"),
      sb.from("caja_categorias").select("*").eq("activa", true).eq("tipo", "gasto").order("orden").order("nombre"),
      sb.from("costo_insumos").select("id,nombre,tipo,unidad,paquete,activo").order("orden"),
      sb.from("costo_precio_actual").select("insumo_id,por_unidad,precio,paquete,fecha,lugar"),
      sb.from("costo_lugares").select("nombre").eq("activo", true).order("nombre"),
      sb.from("caja_compras").select("*").eq("estado", "pendiente").order("created_at").limit(500),
      sb.from("caja_compras").select("*").eq("estado", "comprado").order("comprada_at", { ascending: false }).limit(150),
      sb.from("caja_stock_items").select("id,legacy_id").like("legacy_id", "insumo:%"),
      sb.from("caja_stock_actual").select("id,cafe,produ,actualizado"),
      sb.from("caja_stock_mov").select("item_id,delta,created_at,registro").eq("motivo", "produccion").eq("nota", "Compra").eq("estado", "activo").order("created_at", { ascending: false }).limit(500),
    ]);
    const [cu, so, ca, ins, pre, lug, pend, comp, its, act, mov] = r.map(fail);
    Object.assign(T, { cuentas: cu, socios: so, cats: ca, ins, lug: lug.map((x) => x.nombre), compras: [...pend, ...comp] });
    T.falta = !!T.compras.length && !("insumo_id" in T.compras[0]);
    T.insMap = {}; ins.forEach((x) => (T.insMap[x.id] = x));
    T.insUlt = {}; pre.forEach((x) => (T.insUlt[x.insumo_id] = x));
    T.itemIns = {}; its.forEach((x) => (T.itemIns[x.id] = x.legacy_id.slice(7)));
    T.hay = {}; act.forEach((x) => { const i = T.itemIns[x.id]; if (i) T.hay[i] = x.actualizado ? x.cafe + x.produ : null; }); // null = nunca se contó
    T.compro = {}; mov.forEach((x) => { const i = T.itemIns[x.item_id]; if (i && !T.compro[i]) T.compro[i] = x; });
    T.ok = true; T.err = "";
  }
  let reT;
  async function refrescar() {
    try { await cargar(); } catch (e) { T.err = e.message; }
    pintar();
  }
  const recargar = () => { clearTimeout(reT); reT = setTimeout(refrescar, 300); };
  const enLista = () => S.view === "agenda" && window.SettoAgenda && window.SettoAgenda.sub() === "/compras";
  function pintar() { L.badges(); if (enLista() && $("#sheet").hidden) vista(); }
  const pend = () => T.compras.filter((c) => c.estado === "pendiente");
  const insDe = (c) => T.insMap[c.insumo_id] || null;

  /* ---------- hojas: cada una limpia los manejadores de la anterior ---------- */
  function openSheet(html, alAbrir) { L.openSheet(html); if (alAbrir) alAbrir($("#sheet")); }
  const closeSheet = () => L.closeSheet();
  const cab = (t, volver) => `<div class="sh">${volver ? `<button class="x" data-cargar aria-label="Volver">‹</button>` : ""}<h3>${t}</h3><button class="x" data-close aria-label="Cerrar">✕</button></div>`;
  async function conDatos(titulo, fn) {
    if (!needMe()) return;
    if (T.ok) { fn(); return refrescarCallado(); }
    openSheet(`${cab(titulo)}<p class="muted">Buscando los datos…</p>`);
    try { await cargar(); if (!$("#sheet").hidden) fn(); } catch (e) { closeSheet(); toast(e.message, 4000); }
  }
  const refrescarCallado = () => cargar().catch(() => {}); // la hoja abierta sigue con lo que tenía

  const lugKey = (s) => norm(s);
  function lugares() {
    const m = {};
    T.compras.forEach((c) => { const k = lugKey(c.donde); if (!k) return; const e = m[k] || (m[k] = { n: 0, l: c.donde.trim() }); e.n++; });
    return Object.values(m).sort((a, b) => b.n - a.n).map((e) => e.l);
  }
  const lugNombre = (s) => { const k = lugKey(s); return [...T.lug, ...lugares()].find((l) => lugKey(l) === k) || String(s || "").trim(); };
  const compra = window.CajaCompra ? window.CajaCompra({ sb, $, esc, fail, toast, openSheet, closeSheet, needMe, S: T, fmt, parseMoney, hoy, me: () => S.me, qty, norm, lugKey, lugares,
    stockDe: (item) => T.itemIns[item], listo: async () => { U.sel.clear(); L.costos(); await refrescar(); if (window.SettoAgenda) window.SettoAgenda.refrescar(); } }) : null;

  /* ---------- Cargar: qué querés cargar ---------- */
  const OPC = [["compra", "Compra de insumos", "Suma al stock, guarda el precio y carga el gasto"], ["gasto", "Otro gasto", "Comida, nafta, luz, lo que no va al stock"],
    ["prod", "Mochis hechos", "Suma la tanda y baja los insumos de la receta"], ["prov", "Proveedor de facturas", "Medialunas, rolls y monoporciones"],
    ["most", "Mochis al mostrador", "Cuántos hay a la vista y cuántos congelados"], ["merma", "Merma", "Lo que se tiró y la plata que se perdió"]];
  function menu() {
    if (!needMe()) return;
    const n = pend().length;
    openSheet(`${cab("¿Qué querés cargar?")}<div class="cgm">${OPC.map(([k, t, s]) => `<button type="button" data-cargar="${k}"><b>${t}</b><small>${s}</small></button>`).join("")}</div>
      <button type="button" class="linkbtn" data-cargar="lista">Ver la lista de compras${n ? ` (${n})` : ""}</button>`);
  }
  function abrir(k) {
    if (!k) return menu();
    if (k === "compra") return conDatos("Cargar compra", () => compra.abrir({}));
    if (k === "gasto") return conDatos("Otro gasto", () => gasto());
    if (k === "prod") return produccion();
    if (k === "prov") return L.proveedor();
    if (k === "most") return L.merma.mostrador();
    if (k === "merma") return L.merma.tirar();
    if (k === "lista") { closeSheet(); return window.SettoAgenda.ir("compras"); }
  }

  /* ---------- otro gasto ---------- */
  function gasto() {
    const guardado = (() => { try { return localStorage.getItem("setto-local-gasto-pago"); } catch (_) { return null; } })();
    const ctas = T.cuentas.filter((c) => c.activa && !c.por_cobrar), socs = T.socios.filter((s) => s.activo);
    const pagos = [...ctas.map((c) => ["caja:" + c.id, "Caja · " + c.nombre]), ...socs.map((s) => ["socio:" + s.id, s.nombre + " (de su bolsillo)"])];
    const D = { id: crypto.randomUUID(), monto: "", det: "", cat: "", fecha: hoy(), pago: pagos.some(([k]) => k === guardado) ? guardado : pagos[0][0], nueva: false, catN: "", hoy: [] };
    const sh = $("#sheet");
    // las comisiones las calcula la base sola con cada cobro
    const cats = () => T.cats.filter((c) => c.id !== "comisiones");
    const hoyHtml = () => (D.hoy.length ? `<p class="rpya">Hoy ya se cargó: ${D.hoy.slice(0, 6).map((m) => `${esc(m.detalle)} ${fmt(m.monto)} (${esc(m.registro)})`).join(" · ")}${D.hoy.length > 6 ? ` y ${D.hoy.length - 6} más` : ""}</p>` : "");
    function draw() {
      const y = sh.scrollTop;
      sh.innerHTML = `<div class="grab"></div>${cab("Otro gasto", true)}
        <form class="form" id="gf" autocomplete="off">
          <div id="gHoy">${hoyHtml()}</div>
          <label class="fl"><span>Cuánto</span><span class="vp cctot"><span>$</span><input id="gM" inputmode="decimal" value="${esc(D.monto)}" placeholder="0"></span></label>
          <label class="fl"><span>En qué</span><input id="gD" maxlength="140" value="${esc(D.det)}" placeholder="Ej.: almuerzo del equipo"></label>
          <div class="fl"><span>Categoría</span><div class="chips">${cats().map((c) => `<button type="button" class="chip" data-gcat="${esc(c.id)}" aria-pressed="${D.cat === c.id}">${esc(c.nombre)}</button>`).join("")}<button type="button" class="chip" data-gnueva aria-pressed="${D.nueva}">+ Nueva</button></div>
            ${D.nueva ? `<span class="cgnew"><input id="gN" maxlength="40" value="${esc(D.catN)}" placeholder="Nombre de la categoría" aria-label="Nombre de la categoría nueva"><button type="button" class="btn" data-gcrear>Crear</button></span>` : ""}</div>
          ${["insumos", "packaging"].includes(D.cat) ? `<div class="note ok"><span>¿Es algo que usás en las recetas? Cargalo como compra y se suman solos el stock y el precio.</span> <button type="button" class="btn sm" data-gcompra>Pasar a compra</button></div>` : ""}
          <div class="fl"><span>¿Quién pagó?</span><div class="chips">${pagos.map(([k, l]) => `<button type="button" class="chip" data-gpago="${esc(k)}" aria-pressed="${D.pago === k}">${esc(l)}</button>`).join("")}</div></div>
          <label class="fl"><span>Fecha</span><input type="date" id="gF" value="${esc(D.fecha)}" max="${hoy()}"></label>
          <p class="err" id="gE" hidden></p>
          <button class="btn solid big" type="submit">Guardar gasto</button>
        </form>`;
      sh.scrollTop = y;
    }
    openSheet("", draw);
    $("#gM").focus({ preventScroll: true });
    sb.from("caja_movimientos").select("detalle,monto,registro").eq("tipo", "gasto").eq("estado", "activo").eq("fecha", hoy()).order("created_at", { ascending: false }).limit(30).then((r) => { D.hoy = r.data || []; const h = $("#gHoy"); if (h) h.innerHTML = hoyHtml(); });
    const mal = (m) => { const e = $("#gE"); e.textContent = m; e.hidden = false; };
    async function crear(b) {
      const n = D.catN.trim(); if (n.length < 2) return $("#gN").focus();
      b.disabled = true;
      try { const c = fail(await sb.rpc("caja_categoria_gasto", { p_nombre: n })); if (!T.cats.some((x) => x.id === c.id)) T.cats.splice(Math.max(0, T.cats.findIndex((x) => x.orden > c.orden)), 0, c); D.cat = c.id; D.nueva = false; D.catN = ""; draw(); toast(`Categoría ${c.nombre} lista`); }
      catch (e) { b.disabled = false; mal(claro(e.message)); }
    }
    sh.oninput = (e) => { const k = { gM: "monto", gD: "det", gN: "catN", gF: "fecha" }[e.target.id]; if (k) D[k] = e.target.value; };
    sh.onkeydown = (e) => { if (e.key === "Enter" && e.target.id === "gN") { e.preventDefault(); crear($("[data-gcrear]")); } };
    sh.onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return; const d = b.dataset;
      if (d.gcat) { D.cat = d.gcat; D.nueva = false; return draw(); }
      if (d.gnueva !== undefined) { D.nueva = !D.nueva; draw(); if (D.nueva) $("#gN").focus(); return; }
      if (d.gcrear !== undefined) return crear(b);
      if (d.gpago) { D.pago = d.gpago; return draw(); }
      if (d.gcompra !== undefined) { const [t, id] = D.pago.split(":"); return compra.abrir({ total: D.monto, fecha: D.fecha, [t === "caja" ? "cuenta_id" : "socio_id"]: id }); }
    };
    sh.onsubmit = async (e) => {
      e.preventDefault(); if (!needMe()) return;
      const v = parseMoney(D.monto), det = D.det.trim(), b = sh.querySelector("[type=submit]");
      if (!(v > 0)) { mal("Poné cuánto fue"); return $("#gM").focus(); }
      if (!det) { mal("Escribí en qué se gastó"); return $("#gD").focus(); }
      if (!D.cat) return mal("Elegí una categoría, o creá una nueva");
      if (D.fecha > hoy()) return mal("La fecha no puede ser futura");
      b.disabled = true; b.textContent = "Guardando…";
      const [t, id] = D.pago.split(":");
      try {
        // el id va fijo: si se corta la señal y se reintenta, no queda dos veces
        const r = await sb.from("caja_movimientos").insert({ id: D.id, fecha: D.fecha || hoy(), tipo: "gasto", detalle: det, monto: v, categoria_id: D.cat, cuenta_id: t === "caja" ? id : null, socio_id: t === "socio" ? id : null, registro: S.me });
        if (r.error && r.error.code !== "23505") fail(r);
        try { localStorage.setItem("setto-local-gasto-pago", D.pago); } catch (_) {}
        closeSheet(); toast(`Gasto de ${fmt(v)} cargado en la Caja`); L.costos();
      } catch (err) { b.disabled = false; b.textContent = "Guardar gasto"; mal(claro(err.message)); }
    };
  }

  /* ---------- mochis hechos ---------- */
  async function produccion() {
    if (!needMe()) return;
    openSheet(`${cab("Mochis hechos", true)}<p class="muted" data-cgprod>Buscando las recetas…</p>`);
    let cat, ya;
    try {
      const r = await Promise.all([sb.rpc("caja_produccion_catalogo"), cargar(),
        sb.from("caja_stock_mov").select("id,item_id,delta,registro,created_at").eq("motivo", "produccion").eq("estado", "activo").gt("delta", 0).gte("created_at", hoy() + "T00:00:00-03:00").order("created_at")]);
      cat = fail(r[0]); ya = fail(r[2]);
    } catch (e) { if ($("[data-cgprod]")) closeSheet(); return toast(claro(e.message), 4000); }
    if (!$("[data-cgprod]")) return; // la cerró o abrió otra mientras cargaba
    const P = { key: crypto.randomUUID(), n: {}, busy: false }, sh = $("#sheet"), M = cat.mochis;
    ya = ya.filter((m) => M.some((x) => x.item === m.item_id));
    const corto = (x) => x.nombre.replace(/^mochi\s+/i, "");
    const hechos = () => M.filter((x) => P.n[x.item] > 0);
    const total = () => hechos().reduce((a, x) => a + P.n[x.item], 0);
    function usa() {
      const o = {}; hechos().forEach((x) => x.insumos.forEach((i) => (o[i.insumo] = (o[i.insumo] || 0) + i.qty * P.n[x.item])));
      return Object.entries(o).map(([id, q]) => { const i = T.insMap[id] || { nombre: "?", unidad: "u" }; return { i, q, hay: id in T.hay ? T.hay[id] : null }; }).filter((x) => x.q >= 0.05).sort((a, b) => a.i.nombre.localeCompare(b.i.nombre, "es"));
    }
    // la cantidad en paquetes ayuda a controlar a ojo ("1,3 paquetes de crema")
    const paqs = (i, q) => { const p = Number(i.paquete); return i.unidad !== "u" && p > 1 && q / p >= 0.1 ? ` · ${nf(q / p, 1)} paq.` : ""; };
    const cuanto = (i, q) => (i.unidad === "u" ? `${nf(q, 1)} u` : qty(Math.round(q), i.unidad));
    function pie() {
      const l = usa(), sin = hechos().filter((x) => !x.receta || !x.insumos.length), falta = l.filter((x) => x.hay != null && x.hay < x.q);
      return `${l.length && cat.descuenta ? `<div class="cgu"><b>Se descuenta del stock</b><ul>${l.map((x) => `<li class="${x.hay != null && x.hay < x.q ? "no" : ""}"><span>${esc(x.i.nombre)}</span><b class="num">${cuanto(x.i, x.q)}<small>${paqs(x.i, x.q)}</small></b><small>${x.hay == null ? "sin contar: no baja" : x.hay < x.q ? `figuran ${qty(x.hay, x.i.unidad)}` : `quedan ${qty(Math.round(x.hay - x.q), x.i.unidad)}`}</small></li>`).join("")}</ul>
          <p class="hintp">Sale de la receta de cada mochi. ¿No coincide con lo que usan? <a href="caja.html#costos/productos">Corregir la receta</a></p></div>` : ""}
        ${falta.length ? `<p class="hintp">Lo marcado no alcanza según el stock. Podés guardar igual y después contarlo.</p>` : ""}
        ${sin.length ? `<p class="hintp"><b>${sin.map((x) => esc(corto(x))).join(", ")}</b>: sin receta, no baja insumos. <a href="caja.html#costos/productos">Cargar la receta</a></p>` : ""}
        <div class="wm-pie"><button type="button" class="btn solid big wide" data-pok ${total() && !P.busy ? "" : "disabled"}>${P.busy ? "Guardando…" : total() ? `Sumar ${total()} mochi${total() === 1 ? "" : "s"}` : "Poné cuántos hiciste"}</button></div>`;
    }
    const yaHtml = () => (ya.length ? `<div class="rpya">Hoy ya se cargó: ${ya.map((m) => `<span class="cgya">${m.delta} ${esc(corto(M.find((x) => x.item === m.item_id)))} (${esc(m.registro)}, ${hora(m.created_at)}) <button type="button" class="linkbtn" data-pdes="${m.id}">Deshacer</button></span>`).join(" ")}</div>` : "");
    openSheet(`${cab("Mochis hechos", true)}<div id="cgYa">${yaHtml()}</div>
      <div class="wm-list">${M.map((x, k) => `<div class="wm-row"><span class="wm-t"><b>${esc(corto(x))}</b><small>hay ${x.hay}</small></span><span class="wm-step"><button type="button" data-pn="${k}:-1" aria-label="${esc(x.nombre)}: uno menos">−</button><input class="num" data-pin="${k}" inputmode="numeric" placeholder="0" aria-label="Cuántos ${esc(x.nombre)} hiciste" autocomplete="off"><button type="button" data-pn="${k}:1" aria-label="${esc(x.nombre)}: uno más">+</button></span></div>`).join("")}</div>
      <div id="cgPie">${pie()}</div>`);
    const poner = (k, n, inp) => { const x = M[k]; P.n[x.item] = Math.max(0, Math.min(999, Math.round(Number(n) || 0))); const i = sh.querySelector(`[data-pin="${k}"]`); if (!inp) i.value = P.n[x.item] || ""; i.closest(".wm-row").classList.toggle("on", P.n[x.item] > 0); $("#cgPie").innerHTML = pie(); };
    sh.oninput = (e) => { if (e.target.dataset.pin) poner(+e.target.dataset.pin, e.target.value.replace(/\D/g, ""), true); };
    sh.onclick = async (e) => {
      const b = e.target.closest("button"); if (!b || b.disabled) return; const d = b.dataset;
      if (d.pn) { const [k, n] = d.pn.split(":").map(Number); return poner(k, (P.n[M[k].item] || 0) + n); }
      if (d.pdes) {
        if (!b.dataset.si) { b.dataset.si = "1"; b.textContent = "¿Seguro?"; return; }
        b.disabled = true;
        try { fail(await sb.from("caja_stock_mov").update({ estado: "anulado", anulado_por: S.me }).eq("id", d.pdes)); toast("Deshecho: los insumos volvieron al stock"); recargar(); return produccion(); }
        catch (err) { b.disabled = false; return toast(err.message, 4000); }
      }
      if (d.pok !== undefined) {
        P.busy = true; $("#cgPie").innerHTML = pie();
        try {
          const n = total(), r = fail(await sb.rpc("caja_produccion_cargar", { p_key: P.key, p_por: S.me, p_lineas: hechos().map((x) => ({ item: x.item, cantidad: P.n[x.item] })) }));
          if ($("[data-pok]")) closeSheet();
          toast(`${n} mochi${n === 1 ? "" : "s"} al stock${r.insumos ? ` · bajaron ${r.insumos} insumos` : ""}`, 4000); recargar(); if (window.SettoAgenda) window.SettoAgenda.refrescar();
        } catch (err) { P.busy = false; const p = $("#cgPie"); if (p) p.innerHTML = pie(); toast(claro(err.message), 4000); }
      }
    };
  }

  /* ---------- lista de compras ---------- */
  const quedan = (id) => { const i = T.insMap[id], h = T.hay[id]; return h == null ? "sin contar" : h <= 0 ? "no queda" : `quedan ${qty(h, i.unidad)}`; };
  // última vez que entró al stock y, aparte, el último precio que se pagó
  function ultima(id) {
    const m = T.compro[id], p = T.insUlt[id], u = (T.insMap[id] || {}).unidad;
    if (!m && !p) return "";
    const f = m && (!p || diaDe(m.created_at) >= p.fecha) ? diaDe(m.created_at) : p.fecha;
    return `última compra ${dia(f)}${p ? `, ${fmt(p.precio)} por ${qty(p.paquete, u)}${p.lugar ? " en " + sinPar(p.lugar) : ""}` : ""}`;
  }
  const lugarDe = (id) => sinPar((T.insUlt[id] || {}).lugar);
  function fila(c) {
    const hecho = c.estado === "comprado", sel = U.sel.has(c.id), i = insDe(c);
    const sub = hecho ? [`comprado por ${c.comprada_por || "—"}`, c.comprada_at ? `${dia(diaDe(c.comprada_at))} ${hora(c.comprada_at)}` : "", c.movimiento_id ? "gasto cargado" : ""] : [c.cantidad ? `comprar ${c.cantidad}` : "", i ? quedan(i.id) : "", i ? ultima(i.id) : "", c.creada_por === "Stock" ? "" : `anotó ${c.creada_por}`];
    return `<li class="${hecho ? "fin" : ""}"><button class="agck" data-lck="${c.id}" role="checkbox" aria-checked="${hecho || sel}" aria-label="${esc(hecho ? "Volver a la lista: " + c.item : c.item)}"></button>
      <button class="agt" data-lop="${c.id}"><b>${esc(c.item)}</b><span>${esc(sub.filter(Boolean).join(" · "))}</span>${!hecho && !i ? `<span class="pista">Sin insumo: tocá para vincularlo</span>` : ""}</button>${c.urgente && !hecho ? `<span class="agpri">Urgente</span>` : ""}</li>`;
  }
  // "crema x2" → crema, 2
  const partir = (t) => { const m = t.trim().match(/^(.*?)\s+x\s*(\S+)$/i); return m ? [m[1], m[2]] : [t.trim(), null]; };
  function buscar(q, max = 8) {
    const ps = norm(q).split(" ").filter(Boolean); if (!ps.length) return [];
    return T.ins.filter((i) => i.activo && ps.every((p) => norm(i.nombre).includes(p))).sort((a, b) => norm(a.nombre).indexOf(ps[0]) - norm(b.nombre).indexOf(ps[0]) || a.nombre.length - b.nombre.length).slice(0, max);
  }
  function sugerencias() {
    const [t, n] = partir(U.q); if (!t) return "";
    const l = buscar(t), ya = new Set(pend().map((c) => c.insumo_id)), igual = l.some((i) => norm(i.nombre) === norm(t));
    return `<ul class="cgs">${l.map((i) => `<li><button type="button" data-ladd="${i.id}" ${ya.has(i.id) ? "disabled" : ""}><b>${esc(i.nombre)}${n ? ` x${esc(n)}` : ""}</b><small>${ya.has(i.id) ? "ya está en la lista" : esc([quedan(i.id), ultima(i.id)].filter(Boolean).join(" · "))}</small></button></li>`).join("")}
      ${igual ? "" : `<li><button type="button" data-lsuelto><b>Anotar “${esc(t)}”</b><small>${l.length ? "no es ninguno de esos" : "todavía no es un insumo: se crea al cargar la compra"}</small></button></li>`}</ul>`;
  }
  const Rec = window.SettoVoz && (window.SpeechRecognition || window.webkitSpeechRecognition);
  function vista() {
    const v = $("#view"); if (!v) return;
    const tabs = window.SettoAgenda.tabs();
    if (!T.ok) { v.innerHTML = `<div class="wrap agenda">${tabs}<p class="muted">${T.err ? `No pude cargar la lista: ${esc(T.err)} <button class="linkbtn" data-lre>Reintentar</button>` : "Cargando la lista…"}</p></div>`; return; }
    const ps = pend().sort((a, b) => b.urgente - a.urgente || (a.created_at < b.created_at ? -1 : 1)), hs = T.compras.filter((c) => c.estado === "comprado");
    U.sel = new Set([...U.sel].filter((id) => ps.some((c) => c.id === id)));
    const g = {}; ps.forEach((c) => { const k = lugKey(c.donde); (g[k] || (g[k] = [])).push(c); });
    const orden = Object.keys(g).sort((a, b) => !a - !b || g[b].length - g[a].length), n = U.sel.size, foco = document.activeElement && document.activeElement.id === "lcQ", y = window.scrollY;
    v.innerHTML = `<div class="wrap agenda cglista">${tabs}
      <div class="agh"><h1 class="h1">Lista de compras</h1><button class="btn solid" data-cargar="compra">Cargar compra</button></div>
      ${T.falta ? `<p class="note">Falta correr <b>supabase/migrations/098_local_cargar.sql</b>: hasta entonces la lista no se vincula a los insumos.</p>` : ""}
      <form class="agadd" id="lcF"><input class="inp" id="lcQ" maxlength="100" autocomplete="off" placeholder="¿Qué falta? Ej.: crema x2" value="${esc(U.q)}" aria-label="Qué falta comprar">${Rec ? `<button class="btn" type="button" data-lvoz aria-label="Dictar lo que falta">Dictar</button>` : ""}<button class="btn solid" type="submit">Agregar</button></form>
      <div id="lcS">${sugerencias()}</div>
      ${ps.length ? `<p class="muted agvac">Tildá lo que compraste y tocá “Cargar compra”: hace el gasto, suma al stock y guarda los precios.</p>
        ${orden.map((k) => `<div class="cgg"><h3>${esc(k ? lugNombre(g[k][0].donde) : "Sin lugar")} <small class="num">${g[k].length}</small></h3><button class="linkbtn" data-lgr="${esc(k)}">${g[k].every((c) => U.sel.has(c.id)) ? "Ninguno" : "Elegir todos"}</button></div><ul class="agl">${g[k].map(fila).join("")}</ul>`).join("")}` : `<p class="muted agvac">No falta nada. Lo que quede poco se anota solo.</p>`}
      ${hs.length ? `<button class="linkbtn cgver" data-lver>${U.ver ? "Ocultar" : "Ver"} lo comprado</button>${U.ver ? `<ul class="agl">${hs.slice(0, 40).map(fila).join("")}</ul>` : ""}` : ""}
      ${n ? `<div class="cgsel"><button class="x" data-lx aria-label="Soltar todo">✕</button><b>${n} elegido${n > 1 ? "s" : ""}</b><button class="btn" data-lsolo title="Los saca de la lista sin gasto ni stock">Solo tildar</button><button class="btn solid" data-lcomprar>Cargar compra</button></div>` : ""}</div>`;
    window.scrollTo(0, y);
    if (foco) { const i = $("#lcQ"); i.focus({ preventScroll: true }); i.setSelectionRange(U.q.length, U.q.length); }
  }
  async function hacer(q, ok) { try { fail(await q); if (ok) toast(ok); await refrescar(); return true; } catch (e) { toast(claro(e.message), 4000); return false; } }
  async function anotar(id) {
    if (!needMe()) return;
    const [t, n] = partir(U.q), i = T.insMap[id]; if (!i && !t) return $("#lcQ").focus();
    if (!i && pend().some((c) => norm(c.item) === norm(t))) return toast(`${t} ya está en la lista`);
    const q = U.q; U.q = "";
    const f = { item: i ? i.nombre : t, cantidad: n, donde: i ? lugarDe(i.id) || null : null, creada_por: S.me };
    if (i && !T.falta) f.insumo_id = i.id;
    if (!(await hacer(sb.from("caja_compras").insert(f), `${f.item} anotado`))) { U.q = q; vista(); }
    const el = $("#lcQ"); if (el) el.focus();
  }
  function alEnviar() {
    const [t] = partir(U.q), l = buscar(t), i = l.find((x) => norm(x.nombre) === norm(t)) || (l.length === 1 ? l[0] : null);
    if (i && pend().some((c) => c.insumo_id === i.id)) return toast(`${i.nombre} ya está en la lista`);
    if (!i && l.length) return toast("Elegí cuál es de los de abajo"); // hay varios parecidos: que elija
    return anotar(i ? i.id : null);
  }
  function editar(id) {
    const c = T.compras.find((x) => x.id === id); if (!c) return;
    const D = { ins: c.insumo_id || null, item: c.item, cant: c.cantidad || "", donde: c.donde || "", urg: c.urgente, q: "", busca: false }, sh = $("#sheet");
    const opc = () => buscar(D.q, 12).map((i) => `<button type="button" class="chip" data-eins="${i.id}">${esc(i.nombre)}</button>`).join("") || (D.q ? `<p class="hintp">Ningún insumo se llama así. Se puede crear al cargar la compra.</p>` : "");
    function draw() {
      const i = T.insMap[D.ins];
      sh.innerHTML = `<div class="grab"></div>${cab(esc(i ? i.nombre : c.item))}<form class="form" id="lef" autocomplete="off">
        ${i ? `<p class="rpya">${esc([quedan(i.id), ultima(i.id)].filter(Boolean).join(" · "))}</p>` : `<label class="fl"><span>Qué</span><input id="leI" maxlength="100" value="${esc(D.item)}"></label>`}
        ${T.falta ? "" : D.busca || !i ? `<div class="fl"><span>¿Qué insumo es?</span><input id="leQ" value="${esc(D.q)}" placeholder="Buscar: leche, vasos, oreo…" aria-label="Buscar el insumo"><div class="chips" id="leO">${opc()}</div></div>` : `<button type="button" class="linkbtn" data-ecamb>Es otro insumo</button>`}
        <label class="fl"><span>Cuántos</span><input id="leC" maxlength="30" value="${esc(D.cant)}" placeholder="Ej.: 2"></label>
        <label class="fl"><span>Dónde se compra</span><input id="leD" maxlength="40" list="leL" value="${esc(D.donde)}" placeholder="Ej.: Makro"><datalist id="leL">${[...new Set([...T.lug, ...lugares()])].map((l) => `<option value="${esc(l)}">`).join("")}</datalist></label>
        <label class="cgurg"><input type="checkbox" id="leU" ${D.urg ? "checked" : ""}> Urgente</label>
        <button class="btn solid big" type="submit">Guardar</button><button type="button" class="linkbtn" data-equit>Quitar de la lista</button></form>`;
    }
    openSheet("", draw);
    sh.oninput = (e) => { const k = { leI: "item", leC: "cant", leD: "donde", leQ: "q" }[e.target.id]; if (k) D[k] = e.target.value; if (k === "q") $("#leO").innerHTML = opc(); if (e.target.id === "leU") D.urg = e.target.checked; };
    sh.onclick = async (e) => {
      const b = e.target.closest("button"); if (!b) return; const d = b.dataset;
      if (d.ecamb !== undefined) { D.busca = true; draw(); return $("#leQ").focus(); }
      if (d.eins) { D.ins = d.eins; D.busca = false; D.q = ""; if (!D.donde) D.donde = lugarDe(D.ins); return draw(); }
      if (d.equit !== undefined && needMe()) { closeSheet(); return hacer(sb.from("caja_compras").update({ estado: "quitada" }).eq("id", id), "Quitado de la lista"); }
    };
    sh.onsubmit = async (e) => {
      e.preventDefault(); if (!needMe()) return;
      const i = T.insMap[D.ins], f = { item: i ? i.nombre : D.item.trim(), cantidad: D.cant.trim() || null, donde: D.donde.trim() ? lugNombre(D.donde) : null, urgente: D.urg };
      if (!f.item) return $("#leI").focus();
      if (i && c.estado === "pendiente" && pend().some((x) => x.id !== id && x.insumo_id === i.id)) return toast(`${i.nombre} ya está en la lista`);
      if (i && !T.falta) f.insumo_id = i.id;
      const b = sh.querySelector("[type=submit]"); b.disabled = true;
      try { fail(await sb.from("caja_compras").update(f).eq("id", id)); closeSheet(); toast("Guardado"); await refrescar(); } catch (err) { b.disabled = false; toast(claro(err.message), 4000); }
    };
  }

  /* por voz: el navegador dicta, SettoVoz (js/caja-voz.js) lo separa y se confirma antes de anotar */
  function dictar() {
    if (!Rec) return toast("Este navegador no dicta: usá el micrófono del teclado");
    if (!needMe()) return;
    const r = new Rec(); r.lang = "es-AR"; r.interimResults = true; r.maxAlternatives = 1; let fin = "";
    openSheet(`${cab("Te escucho…")}<p class="cgvoz" id="vozT">Decí lo que falta. Ej.: "crema por dos y azúcar en Makro, urgente"</p>`);
    r.onresult = (e) => { fin = [...e.results].map((x) => x[0].transcript).join(" "); const t = $("#vozT"); if (t) t.textContent = fin; };
    r.onerror = (e) => { if ($("#vozT")) { closeSheet(); toast(e.error === "not-allowed" ? "Dale permiso al micrófono para dictar" : e.error === "no-speech" ? "No escuché nada, probá de nuevo" : "No pude escuchar (" + e.error + ")"); } };
    r.onend = () => { if (!$("#vozT")) return; if (!fin.trim()) return closeSheet(); dictado(fin); };
    $("#sheet [data-close]").addEventListener("click", () => { try { r.abort(); } catch (_) {} });
    try { r.start(); } catch (_) { closeSheet(); toast("Tocá Dictar de nuevo"); }
  }
  async function dictado(texto) {
    if (!T.ok) { try { await cargar(); } catch (e) { closeSheet(); return toast(e.message); } }
    const l = window.SettoVoz.parse(texto, [...new Set([...T.lug, ...lugares()])]).map((x) => { const b = buscar(x.item), i = b.find((y) => norm(y.nombre) === norm(x.item)) || (b.length === 1 ? b[0] : null); return { ...x, ins: i ? i.id : "", ops: b, donde: x.donde || (i ? lugarDe(i.id) : "") }; });
    if (!l.length) { closeSheet(); return toast("No entendí qué falta, probá de nuevo"); }
    openSheet(`${cab("¿Lo anoto así?")}<p class="hintp">Escuché: "${esc(texto)}". Corregí lo que haga falta.</p><form class="form" id="vozf">${l.map((x, k) => `<div class="cgvz"><input class="inp" name="i${k}" value="${esc(x.item)}" maxlength="100" aria-label="Qué">
        <input class="inp" name="c${k}" value="${esc(x.cantidad || "")}" maxlength="30" placeholder="Cuántos" aria-label="Cuántos">
        ${x.ops.length ? `<select class="inp" name="s${k}" aria-label="Insumo"><option value="">Sin insumo</option>${x.ops.map((o) => `<option value="${o.id}"${o.id === x.ins ? " selected" : ""}>${esc(o.nombre)}</option>`).join("")}</select>` : ""}
        <input class="inp" name="d${k}" value="${esc(x.donde)}" maxlength="40" placeholder="Dónde" aria-label="Dónde"><label class="cgurg"><input type="checkbox" name="u${k}" ${x.urgente ? "checked" : ""}> Urgente</label></div>`).join("")}
      <button class="btn solid big" type="submit">Agregar a la lista</button><button type="button" class="linkbtn" data-lvoz>Dictar de nuevo</button></form>`, (sh) => {
      sh.onsubmit = async (e) => {
        e.preventDefault(); const f = e.target.elements, b = sh.querySelector("[type=submit]"), usados = new Set(pend().map((c) => c.insumo_id).filter(Boolean)); let rep = 0;
        const filas = l.map((_, k) => { const i = T.insMap[(f["s" + k] || {}).value], o = { item: i ? i.nombre : f["i" + k].value.trim(), cantidad: f["c" + k].value.trim() || null, donde: f["d" + k].value.trim() ? lugNombre(f["d" + k].value) : null, urgente: f["u" + k].checked, creada_por: S.me }; if (!T.falta) o.insumo_id = i ? i.id : null; return o; })
          .filter((x) => { if (!x.item) return false; if (x.insumo_id && usados.has(x.insumo_id)) { rep++; return false; } if (x.insumo_id) usados.add(x.insumo_id); return true; });
        const ya = rep ? ` · ${rep} ya estaba${rep > 1 ? "n" : ""}` : "";
        if (!filas.length) { closeSheet(); return rep && toast("Ya estaba en la lista"); }
        b.disabled = true;
        try { fail(await sb.from("caja_compras").insert(filas)); closeSheet(); toast((filas.length > 1 ? `Anoté ${filas.length} cosas` : "Anotado") + ya); await refrescar(); } catch (err) { b.disabled = false; toast(claro(err.message), 4000); }
      };
    });
  }

  /* ---------- eventos ---------- */
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b || b.disabled) return; const d = b.dataset;
    if (d.cargar !== undefined) return abrir(d.cargar);
    if (d.lvoz !== undefined) return dictar();
    if (!enLista() || b.closest("#sheet")) return;
    if (d.lre !== undefined) return refrescar();
    if (d.ladd) return anotar(d.ladd);
    if (d.lsuelto !== undefined) return anotar(null);
    if (d.lop) return editar(d.lop);
    if (d.lver !== undefined) { U.ver = !U.ver; return vista(); }
    if (d.lx !== undefined) { U.sel.clear(); return vista(); }
    if (d.lgr !== undefined) { const g = pend().filter((c) => lugKey(c.donde) === d.lgr), t = g.every((c) => U.sel.has(c.id)); g.forEach((c) => (t ? U.sel.delete(c.id) : U.sel.add(c.id))); return vista(); }
    if (d.lck) {
      const c = T.compras.find((x) => x.id === d.lck); if (!c) return;
      if (c.estado === "comprado") { b.disabled = true; return hacer(sb.from("caja_compras").update({ estado: "pendiente", comprada_por: null, comprada_at: null, movimiento_id: null }).eq("id", c.id), "Volvió a la lista"); }
      U.sel.has(c.id) ? U.sel.delete(c.id) : U.sel.add(c.id); return vista();
    }
    if (d.lcomprar !== undefined) return compra.abrir({ compras: pend().filter((c) => U.sel.has(c.id)) });
    if (d.lsolo !== undefined) {
      if (!needMe()) return; b.disabled = true;
      const n = U.sel.size; if (await hacer(sb.from("caja_compras").update({ estado: "comprado", comprada_por: S.me, comprada_at: new Date().toISOString() }).in("id", [...U.sel]), `${n} tildado${n > 1 ? "s" : ""}, sin gasto ni stock`)) U.sel.clear();
    }
  });
  document.addEventListener("input", (e) => { if (e.target.id === "lcQ") { U.q = e.target.value; $("#lcS").innerHTML = sugerencias(); } });
  document.addEventListener("submit", (e) => { if (e.target.id === "lcF") { e.preventDefault(); alEnviar(); } });

  window.SettoCargar = {
    vista, refrescar, dictar, n: () => pend().length,
    init() {
      refrescar();
      const ch = sb.channel("local-cargar");
      ["caja_compras", "caja_stock_mov"].forEach((table) => ch.on("postgres_changes", { event: "*", schema: "public", table }, () => { if (enLista()) recargar(); else if (table === "caja_compras") recargar(); }));
      ch.subscribe();
      document.addEventListener("visibilitychange", () => { if (!document.hidden && enLista()) recargar(); });
    },
  };
})();
