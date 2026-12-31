/*
  Merma y mostrador (migración 095). Lo usan el Local (Reponer) y la Caja (Stock).
  - Merma: se elige qué se tiró, cuánto y por qué. La base (merma_cargar) lo descuenta del stock y guarda cuánta plata se perdió
    con el costo de ese momento. No crea un gasto: esa plata ya salió al comprar o producir.
  - Mostrador: de cada mochi, cuántos están a la vista. El resto son congelados. El total no cambia al pasarlos.
  Uso: const m = SettoMerma({ sb, esc, fail, toast, openSheet, closeSheet, needMe, me, hoy, listo, proveedor })
    m.tirar([{ tipo, ref }]) · m.mostrador() · m.view() (pantalla de la Caja) · m.hoyHtml() (tarjeta del Local)
    listo(): algo cambió en el stock · proveedor(): abre lo que trajo el proveedor (solo el Local)
*/
window.SettoMerma = function (X) {
  const { sb, esc, fail, toast, openSheet, closeSheet, needMe, me, hoy } = X;
  const $ = (s, r = document) => r.querySelector(s);
  const MOTIVOS = [["vencido", "En mal estado"], ["sobro", "Sobró del día"], ["roto", "Se cayó o rompió"], ["mal", "Salió mal"], ["regalo", "Consumo o regalo"]];
  const GRUPOS = [["mochi", "Mochis"], ["comida", "Medialunas y más"], ["bebida", "Preparados"], ["insumo", "Insumos"]];
  const nx = (x, n) => (x.unidad === "u" ? `${nf(n)} × ${esc(x.nombre)}` : `${cant(n, x.unidad)} de ${esc(x.nombre)}`);
  const motN = (k) => (MOTIVOS.find((m) => m[0] === k) || [k, k])[1];
  const money = (n) => (Number(n) < 0 ? "−$" : "$") + Math.abs(Math.round(Number(n) || 0)).toLocaleString("es-AR");
  const nf = (n) => Number(n || 0).toLocaleString("es-AR", { maximumFractionDigits: 2 });
  const cant = (n, u) => (u === "u" ? nf(n) : n >= 1000 ? `${nf(n / 1000)} ${u === "g" ? "kg" : "l"}` : `${nf(n)} ${u}`);
  const norm = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const falta = (e) => /merma|mostrador/.test(e.message || "") && /does not exist|not find|schema cache/i.test(e.message || "");
  const err = (e) => (falta(e) ? "Falta correr la migración 095 en Supabase" : e.message);
  const cab = (tab) => `<div class="sh"><h3>${X.proveedor ? "Reponer stock" : tab === "merma" ? "Anotar merma" : "Mochis en el mostrador"}</h3><button class="x" data-close aria-label="Cerrar">✕</button></div>${tabs(tab)}`;
  const tabs = (tab) => `<div class="wm-tabs">${[...(X.proveedor ? [["prov", "Proveedor"]] : []), ["most", "Mostrador"], ["merma", "Merma"]].map(([k, l]) => `<button type="button" data-wm="tab" data-v="${k}" aria-pressed="${k === tab}">${l}</button>`).join("")}</div>`;
  const vacio = () => ({ key: crypto.randomUUID(), sel: {}, motivo: "", nota: "", grupo: "mochi", q: "", sending: false });

  let W = null; // merma que se está cargando
  let P = null; // mochis que se están pasando
  let abierto = 0; // cambia con cada hoja: lo que llega tarde no pisa a la nueva
  const kDe = (x) => [x.tipo, x.ref, x.tam || ""].join("|");
  const grupoDe = (x) => (["materia", "descartable"].includes(x.grupo) ? "insumo" : x.grupo);
  const catalogo = async () => fail(await sb.rpc("merma_catalogo")).map((x) => ({ ...x, k: kDe(x), g: grupoDe(x), hay: x.hay == null ? null : Number(x.hay), costo: x.costo == null ? null : Number(x.costo) }));
  const viva = (t) => t === abierto && !$("#sheet").hidden && !!$("#sheet .wm-tabs");

  /* ---------- anotar merma ---------- */
  // pre: [{ tipo, ref }] ya elegidos
  async function tirar(pre) {
    if (!needMe()) return;
    const t = ++abierto; P = null; W = vacio();
    openSheet(`${cab("merma")}<p class="muted">Buscando los productos…</p>`);
    try {
      const cat = await catalogo(); if (!viva(t)) return;
      W.cat = cat;
      (pre || []).forEach((p) => { const x = cat.find((y) => y.tipo === p.tipo && y.ref === p.ref); if (x) { W.sel[x.k] = { n: x.unidad === "u" ? 1 : 0, lugar: x.mostrador > 0 ? "mostrador" : "congelado" }; W.grupo = x.g; if (x.g === "insumo") W.q = x.nombre; } });
      dibTirar();
    } catch (e) { if (viva(t)) { closeSheet(); toast(err(e), 4000); } }
  }
  const elegidos = () => W.cat.filter((x) => W.sel[x.k] && W.sel[x.k].n > 0);
  const listaTirar = () => {
    const q = norm(W.q).trim(), l = W.cat.filter((x) => (q ? norm(x.nombre).includes(q) : x.g === W.grupo));
    return q ? l : l.sort((a, b) => (b.hay > 0) - (a.hay > 0));
  };
  function filaTirar(x) {
    const s = W.sel[x.k] || { n: 0 }, i = W.cat.indexOf(x), dos = x.tipo === "mochi" && x.mostrador > 0 && x.hay - x.mostrador > 0;
    const sub = [x.tipo === "mochi" ? x.hay <= 0 ? "sin stock" : `${x.mostrador} en mostrador · ${x.hay - x.mostrador} congelados` : x.hay != null ? `hay ${cant(x.hay, x.unidad)}` : "",
      x.costo == null ? "sin costo cargado" : x.unidad === "u" ? `${x.estimado ? "≈ " : ""}${money(x.costo)} c/u` : `${money(x.costo * 1000)} el ${x.unidad === "g" ? "kg" : "litro"}`].filter(Boolean).join(" · ");
    return `<div class="wm-row${s.n ? " on" : ""}" data-wmrow="${i}"><span class="wm-t"><b>${esc(x.nombre)}</b><small>${sub}</small></span>
      ${x.unidad === "u" ? `<span class="wm-step"><button type="button" data-wm="n" data-v="${i}:-1" aria-label="${esc(x.nombre)}: uno menos">−</button><input class="num" data-wmin="${i}" inputmode="decimal" value="${s.n ? nf(s.n) : ""}" placeholder="0" aria-label="Cuántos se tiraron: ${esc(x.nombre)}" autocomplete="off"><button type="button" data-wm="n" data-v="${i}:1" aria-label="${esc(x.nombre)}: uno más">+</button></span>`
        : `<span class="wm-step g"><input class="num" data-wmin="${i}" inputmode="numeric" value="${s.n || ""}" placeholder="0" aria-label="Cuánto se tiró: ${esc(x.nombre)}" autocomplete="off"><i>${x.unidad}</i></span>`}
      ${dos ? `<span class="wm-lug">${[["mostrador", "Del mostrador"], ["congelado", "Congelado"]].map(([k, l]) => `<button type="button" data-wm="lug" data-v="${i}:${k}" aria-pressed="${(s.lugar || "mostrador") === k}">${l}</button>`).join("")}</span>` : ""}</div>`;
  }
  const filasTirar = () => listaTirar().map(filaTirar).join("") || `<p class="muted">No encontré “${esc(W.q)}”.</p>`;
  function pieTirar() {
    const l = elegidos(), sin = l.filter((x) => x.costo == null), tot = l.reduce((a, x) => a + (x.costo || 0) * W.sel[x.k].n, 0);
    const listo = l.length; // sin motivo, el botón lleva a elegirlo
    return `${l.length ? `<p class="wm-res">${l.map((x) => nx(x, W.sel[x.k].n)).join(" · ")}</p>` : ""}
      ${sin.length ? `<p class="wm-nota">Sin costo cargado: ${sin.map((x) => esc(x.nombre)).join(", ")}. Se anota igual, sin plata.</p>` : ""}
      <button type="button" class="btn solid big wide" data-wm="guardar" ${listo && !W.sending ? "" : "disabled"}>${W.sending ? "Guardando…" : !l.length ? "Elegí qué se tiró" : !W.motivo ? "Elegí por qué" : `Anotar · se pierden <span class="num">${money(tot)}</span>`}</button>`;
  }
  function dibTirar() {
    openSheet(`${cab("merma")}
      <p class="muted">Lo que tirás se descuenta del stock y queda la plata que se perdió. No suma otro gasto en la Caja.</p>
      <input class="inp wm-q" id="wmQ" type="search" placeholder="Buscar" aria-label="Buscar un producto" autocomplete="off" value="${esc(W.q)}">
      <div class="wm-gr" id="wmGr">${gruposHtml()}</div>
      <div class="wm-list" id="wmList">${filasTirar()}</div>
      <div class="wm-mot"><b>¿Por qué?</b><div class="wm-gr">${MOTIVOS.map(([k, l]) => `<button type="button" data-wm="mot" data-v="${k}" aria-pressed="${W.motivo === k}">${l}</button>`).join("")}</div>
        <input class="inp" id="wmNota" maxlength="140" placeholder="Nota (opcional)" aria-label="Nota" autocomplete="off" value="${esc(W.nota)}"></div>
      <div class="wm-pie" id="wmPie">${pieTirar()}</div>`);
  }
  const gruposHtml = () => GRUPOS.map(([k, l]) => { const n = elegidos().filter((x) => x.g === k).length; return `<button type="button" data-wm="grupo" data-v="${k}" aria-pressed="${!W.q && W.grupo === k}">${l}${n ? ` <i>${n}</i>` : ""}</button>`; }).join("");
  const pintar = (lista) => { if (lista) $("#wmList").innerHTML = filasTirar(); $("#wmGr").innerHTML = gruposHtml(); $("#wmPie").innerHTML = pieTirar(); };
  function poner(i, n, desdeInput) {
    const x = W.cat[i], antes = W.sel[x.k] || { lugar: x.mostrador > 0 ? "mostrador" : "congelado", n: 0 };
    n = Math.max(0, Math.min(x.unidad === "u" ? 999 : 100000, Number(n) || 0));
    if (x.tipo !== "insumo" || x.unidad !== "u") n = Math.round(n);
    W.sel[x.k] = { ...antes, n };
    const row = $(`[data-wmrow="${i}"]`);
    if (row && !desdeInput) row.outerHTML = filaTirar(x);
    else if (row) row.classList.toggle("on", n > 0);
    pintar();
  }
  async function guardarTirar() {
    if (!W || W.sending || !W.motivo || !elegidos().length || !needMe()) return;
    const yo = W, t = abierto; W.sending = true; pintar();
    try {
      const r = fail(await sb.rpc("merma_cargar", { p_key: W.key, p_motivo: W.motivo, p_nota: W.nota || null, p_por: me(),
        p_lineas: elegidos().map((x) => ({ tipo: x.tipo, ref: x.ref, tam: x.tam, cantidad: yo.sel[x.k].n, lugar: x.tipo === "mochi" ? yo.sel[x.k].lugar : null })) }));
      if (viva(t)) closeSheet();
      toast(`Merma anotada${r.costo ? ` · ${money(r.costo)}` : ""}`, 3500); cambio();
    } catch (e) { yo.sending = false; if (viva(t) && W === yo) pintar(); toast(err(e), 4000); }
  }

  /* ---------- mochis en el mostrador ---------- */
  async function mostrador() {
    if (!needMe()) return;
    const t = ++abierto; W = null; P = null;
    openSheet(`${cab("most")}<p class="muted">Buscando los mochis…</p>`);
    try {
      const [its, act, mos] = (await Promise.all([
        sb.from("caja_stock_items").select("id, nombre, legacy_id").eq("activo", true).order("orden"),
        sb.from("caja_stock_actual").select("id, cafe, produ"),
        sb.from("caja_mostrador_actual").select("*"),
      ])).map(fail);
      if (!viva(t)) return;
      P = { sending: false, l: its.filter((i) => !/^insumo:/.test(i.legacy_id || "")).map((i) => {
        const a = act.find((x) => x.id === i.id) || {}, m = mos.find((x) => x.item_id === i.id) || {}, tot = Math.max(0, (a.cafe || 0) + (a.produ || 0));
        return { id: i.id, nombre: i.nombre, tot, antes: m.mostrador || 0, n: m.mostrador || 0, desde: m.desde };
      }) };
      dibMost();
    } catch (e) { if (viva(t)) { closeSheet(); toast(err(e), 4000); } }
  }
  const diaAr = (iso) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  const desdeTxt = (iso) => {
    const d = Math.round((Date.parse(hoy()) - Date.parse(diaAr(iso))) / 864e5);
    return d <= 0 ? "puestos hoy" : d === 1 ? "el más viejo, desde ayer" : `el más viejo, hace ${d} días`;
  };
  const filaMost = (x, i) => `<div class="wm-row${x.n !== x.antes ? " on" : ""}" data-pmrow="${i}"><span class="wm-t"><b>${esc(x.nombre)}</b><small><b class="num">${x.tot - x.n}</b> congelado${x.tot - x.n === 1 ? "" : "s"} · ${x.tot} en total${x.antes && x.desde ? ` · ${desdeTxt(x.desde)}` : ""}</small></span>
    <span class="wm-step"><button type="button" data-wm="m" data-v="${i}:-1" ${x.n <= 0 ? "disabled" : ""} aria-label="${esc(x.nombre)}: volver uno a congelados">−</button><output class="num" aria-label="En el mostrador">${x.n}</output><button type="button" data-wm="m" data-v="${i}:1" ${x.n >= x.tot ? "disabled" : ""} aria-label="${esc(x.nombre)}: pasar uno al mostrador">+</button></span></div>`;
  function pieMost() {
    const s = P.l.reduce((a, x) => a + Math.max(0, x.n - x.antes), 0), b = P.l.reduce((a, x) => a + Math.max(0, x.antes - x.n), 0);
    const txt = [s ? `${s} al mostrador` : "", b ? `${b} a congelados` : ""].filter(Boolean).join(" · ");
    return `<button type="button" class="btn solid big wide" data-wm="pasar" ${txt && !P.sending ? "" : "disabled"}>${P.sending ? "Guardando…" : txt ? `Guardar · ${txt}` : "Tocá + para pasar al mostrador"}</button>`;
  }
  function dibMost() {
    const con = P.l.filter((x) => x.tot > 0), sin = P.l.filter((x) => x.tot <= 0), en = P.l.reduce((a, x) => a + x.antes, 0);
    openSheet(`${cab("most")}
      <p class="muted">Poné cuántos hay a la vista de cada uno. El resto queda como congelado. Cada venta los baja primero del mostrador.</p>
      <div class="wm-most"><span><b class="num">${en}</b> en mostrador</span><span><b class="num">${P.l.reduce((a, x) => a + x.tot, 0) - en}</b> congelados</span></div>
      <div class="wm-list">${con.map((x) => filaMost(x, P.l.indexOf(x))).join("") || `<p class="muted">No hay mochis en el stock.</p>`}</div>
      ${sin.length ? `<p class="wm-nota">Sin stock: ${sin.map((x) => esc(x.nombre.replace(/^mochi\s+/i, ""))).join(", ")}. ${X.proveedor ? `Si hiciste una tanda, <button type="button" class="linkbtn" data-cargar="prod">cargala acá</button>.` : `La producción se suma en <a href="caja.html#stock">Caja → Stock</a>.`}</p>` : ""}
      <div class="wm-pie" id="wmPie">${pieMost()}</div>`);
  }
  async function guardarMost() {
    if (!P || P.sending || !needMe()) return;
    const l = P.l.filter((x) => x.n !== x.antes); if (!l.length) return;
    const yo = P, t = abierto; P.sending = true; $("#wmPie").innerHTML = pieMost();
    try {
      fail(await sb.rpc("caja_mostrador_pasar", { p_lineas: l.map((x) => ({ item: x.id, delta: x.n - x.antes })), p_por: me() }));
      if (viva(t)) closeSheet(); toast("Mostrador actualizado"); if (X.listo) X.listo();
    } catch (e) { yo.sending = false; toast(err(e), 4000); if (viva(t)) mostrador(); } // cambió mientras tanto (una venta): se vuelve a leer
  }

  /* ---------- lo de hoy (Local) y la pantalla de la Caja ---------- */
  const H = { l: null, dia: "", at: 0, busy: false, err: "" };
  function cargarHoy() {
    if (H.busy || (H.dia === hoy() && Date.now() - H.at < 60000)) return;
    H.busy = true; const d = hoy();
    sb.from("mermas").select("*").eq("fecha", d).eq("estado", "activo").order("created_at", { ascending: false }).then((r) => { H.l = r.error ? null : r.data; H.dia = d; H.at = Date.now(); H.busy = false; if (X.hoyListo) X.hoyListo(); });
  }
  const suma = (l, k = "costo") => l.reduce((a, x) => a + (Number(x[k]) || 0), 0);
  const unid = (l) => l.filter((x) => x.unidad === "u").reduce((a, x) => a + Number(x.cantidad), 0);
  function hoyHtml() {
    cargarHoy(); if (!H.l || H.dia !== hoy()) return "";
    const n = H.l.length;
    return `<div class="wm-hoy"><span><b>Merma de hoy</b><small>${n ? `${H.l.slice(0, 4).map((x) => nx(x, x.cantidad)).join(" · ")}${n > 4 ? ` y ${n - 4} más` : ""}. No está restada de la ganancia.` : "Nada anotado."}</small></span>${n ? `<b class="num">${money(suma(H.l))}</b>` : ""}
      <button type="button" class="btn sm" data-wm="nueva">Anotar</button>${n ? `<button type="button" class="linkbtn" data-wm="verhoy">Ver</button>` : ""}</div>`;
  }
  const horaDe = (iso) => new Date(iso).toLocaleTimeString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hour12: false });
  const diaTxt = (k) => new Date(k + "T12:00:00").toLocaleDateString("es-AR", { weekday: "short", day: "numeric", month: "numeric" });
  const filaVer = (x, conDia) => `<div class="wm-row ver"><span class="wm-t"><b>${nx(x, x.cantidad)}</b><small>${motN(x.motivo)}${x.lugar ? ` · ${x.lugar === "mostrador" ? "del mostrador" : "congelado"}` : ""} · ${esc(x.registro)} · ${conDia ? diaTxt(x.fecha) + " " : ""}${horaDe(x.created_at)}${x.nota ? ` · “${esc(x.nota)}”` : ""}</small></span><b class="num">${x.costo == null ? "sin costo" : (x.estimado ? "≈ " : "") + money(x.costo)}</b><button type="button" class="linkbtn" data-wm="anular" data-v="${x.id}">Anular</button></div>`;
  function verHoy() { openSheet(`<div class="sh"><h3>Merma de hoy</h3><button class="x" data-close aria-label="Cerrar">✕</button></div><div class="wm-list">${(H.l || []).map((x) => filaVer(x)).join("")}</div><p class="wm-nota">Anular devuelve todo al stock. Las semanas y los meses están en <a href="caja.html#merma">Caja → Stock → Merma</a>.</p>`); }

  const V = { per: "semana", off: 0, l: null, ventas: [], at: 0, busy: null, err: "" };
  const mas = (k, n) => { const d = new Date(k + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  // [desde, hasta] del período y del anterior; si está en curso, el anterior se corta en la misma cantidad de días
  function periodo(off = V.off) {
    const h = hoy(); let a, b;
    if (V.per === "semana") { const dow = (new Date(h + "T12:00:00Z").getUTCDay() + 6) % 7; a = mas(h, -dow - 7 * off); b = mas(a, 6); }
    else { const d = new Date(h.slice(0, 8) + "15T12:00:00Z"); d.setUTCMonth(d.getUTCMonth() - off); a = d.toISOString().slice(0, 8) + "01"; b = mas(mas(a, 31).slice(0, 8) + "01", -1); }
    return [a, b < h ? b : h];
  }
  function previo() { const [a, b] = periodo(), [pa] = periodo(V.off + 1), n = Math.round((Date.parse(b) - Date.parse(a)) / 864e5), fin = mas(pa, n), tope = mas(a, -1); return [pa, fin < tope ? fin : tope]; }
  function cargarV() {
    if (V.busy) return;
    const [a, b] = periodo(), [pa, pb] = previo(), k = V.per + V.off;
    V.busy = Promise.all([
      sb.from("mermas").select("*").eq("estado", "activo").gte("fecha", pa).lte("fecha", b).order("created_at", { ascending: false }).limit(1000),
      sb.from("caja_stock_mov").select("delta").eq("motivo", "venta").eq("estado", "activo").gte("created_at", a + "T00:00:00-03:00").lt("created_at", mas(b, 1) + "T00:00:00-03:00").limit(1000),
    ]).then(([m, v]) => { fail(m); V.l = m.data.filter((x) => x.fecha >= a); V.prev = m.data.filter((x) => x.fecha <= pb); V.vend = v.error ? null : -v.data.reduce((s, x) => s + x.delta, 0); V.err = ""; V.k = k; })
      .catch((e) => { V.err = err(e); V.l = V.l || []; V.k = k; }).finally(() => { V.busy = null; V.at = Date.now(); if (X.vista && X.vista() === "merma") view(); });
  }
  const barras = (rows) => { const mx = Math.max(1, ...rows.map((r) => r[1])); return rows.map(([l, v, s]) => `<div class="wm-bar"><span>${esc(l)}<small>${s}</small></span><i><u style="width:${Math.max(2, (v / mx) * 100)}%"></u></i><b class="num">${money(v)}</b></div>`).join(""); };
  const juntar = (l, f) => { const o = {}; l.forEach((x) => { const k = f(x), y = o[k] || (o[k] = { v: 0, n: 0, u: x.unidad, veces: 0 }); y.v += Number(x.costo) || 0; y.n += Number(x.cantidad); y.veces++; }); return Object.entries(o).sort((a, b) => b[1].v - a[1].v); };
  function view() {
    const el = $("#view"); if (!el) return;
    if (V.k !== V.per + V.off || Date.now() - V.at > 60000) cargarV();
    const [a, b] = periodo(), listo = V.l && V.k === V.per + V.off, l = listo ? V.l : [], tot = suma(l), ant = listo ? suma(V.prev || []) : 0, sin = l.filter((x) => x.costo == null).length;
    const mo = l.filter((x) => x.tipo === "mochi").reduce((s, x) => s + Number(x.cantidad), 0), tasa = V.vend != null && mo + V.vend > 0 ? (mo / (mo + V.vend)) * 100 : null, d = ant > 0 ? Math.round((tot / ant - 1) * 100) : null;
    const lbl = V.per === "semana" ? (V.off === 0 ? "Esta semana" : V.off === 1 ? "Semana pasada" : `${diaTxt(a)} al ${diaTxt(b)}`) : new Date(a + "T12:00:00").toLocaleDateString("es-AR", { month: "long", year: "numeric" });
    el.innerHTML = `<div class="h1row"><h1 class="h1">Merma</h1><button class="btn solid" data-wm="nueva">Anotar merma</button></div>
      <div class="wm-per"><div class="wm-tabs">${[["semana", "Semana"], ["mes", "Mes"]].map(([k, t]) => `<button type="button" data-wm="per" data-v="${k}" aria-pressed="${V.per === k}">${t}</button>`).join("")}</div>
        <span class="wm-nav"><button type="button" data-wm="off" data-v="1" aria-label="Anterior">‹</button><b>${esc(lbl)}</b><button type="button" data-wm="off" data-v="-1" ${V.off ? "" : "disabled"} aria-label="Siguiente">›</button></span></div>
      ${V.err ? `<p class="note">${esc(V.err)}</p>` : ""}
      ${!listo ? `<p class="muted">Sumando la merma…</p>` : `<div class="wm-kpis"><div class="gr"><span>Plata perdida</span><b class="num">${money(tot)}</b><small>${d == null ? "al costo" : `${d > 0 ? "▲ +" : d < 0 ? "▼ " : "= "}${d}% contra ${V.per === "semana" ? "la semana" : "el mes"} anterior`}</small></div>
          <div><span>Unidades tiradas</span><b class="num">${nf(unid(l))}</b><small>${nf(mo)} mochi${mo === 1 ? "" : "s"}</small></div>
          <div><span>Mochis perdidos</span><b class="num">${tasa == null ? "—" : nf(Math.round(tasa * 10) / 10) + "%"}</b><small>de los vendidos y tirados</small></div>
          <div><span>Se hubiera vendido a</span><b class="num">${money(suma(l, "venta"))}</b><small>precio de carta</small></div></div>
        ${l.length ? `<div class="wm-cols"><div class="wm-card"><b>Qué se tiró más</b>${barras(juntar(l, (x) => x.nombre).slice(0, 8).map(([k, y]) => [k, y.v, cant(y.n, y.u) + (y.u === "u" ? " u." : "")]))}</div>
          <div class="wm-card"><b>Por qué</b>${barras(juntar(l, (x) => motN(x.motivo)).map(([k, y]) => [k, y.v, y.veces === 1 ? "1 vez" : y.veces + " veces"]))}</div></div>
          <div class="wm-card"><b>Todo lo anotado</b>${l.map((x) => filaVer(x, true)).join("")}</div>` : `<div class="emptyc"><img src="img/mochito-lie.png" alt=""><span>No hay merma anotada en este período.</span></div>`}
        ${sin ? `<p class="kpinote">${sin === 1 ? "1 no tiene" : sin + " no tienen"} costo cargado: ${sin === 1 ? "cuenta" : "cuentan"} como $0.</p>` : ""}
        <p class="kpinote">Es lo que costó hacer o comprar lo que se tiró, con los precios de ese día. No es un gasto aparte: esa plata ya está en las compras. “≈” es estimado porque le falta la receta o algún precio.</p>`}`;
  }

  function invalidar() { V.at = 0; H.at = 0; }
  function cambio() { invalidar(); if (X.listo) X.listo(); if (X.vista && X.vista() === "merma") view(); if (X.hoyListo) cargarHoy(); }
  async function anular(id, b) {
    if (!needMe()) return; if (b) b.disabled = true;
    try { fail(await sb.rpc("merma_anular", { p_id: id, p_por: me() })); if (H.l) H.l = H.l.filter((x) => x.id !== id); if (V.l) V.l = V.l.filter((x) => x.id !== id); closeSheet(); toast("Anulada: volvió al stock"); cambio(); }
    catch (e) { if (b) b.disabled = false; toast(err(e), 4000); }
  }

  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-wm]"); if (!b || b.disabled) return;
    const a = b.dataset.wm, v = b.dataset.v;
    if (a === "tab") return v === "prov" ? (abierto++, (W = P = null), X.proveedor()) : v === "most" ? mostrador() : tirar();
    if (a === "nueva") return tirar();
    if (a === "verhoy") return verHoy();
    if (a === "anular") { if (b.dataset.si) return anular(v, b); b.dataset.si = "1"; b.textContent = "¿Anular?"; return; }
    if (a === "per") { V.per = v; V.off = 0; return view(); }
    if (a === "off") { V.off = Math.max(0, V.off + Number(v)); return view(); }
    if (P && !P.sending) {
      if (a === "m") { const [i, n] = v.split(":").map(Number), x = P.l[i]; x.n = Math.max(0, Math.min(x.tot, x.n + n)); $(`[data-pmrow="${i}"]`).outerHTML = filaMost(x, i); const f = $(`[data-pmrow="${i}"] [data-v="${v}"]`); if (f) f.focus(); $("#wmPie").innerHTML = pieMost(); return; }
      if (a === "pasar") return guardarMost();
    }
    if (W && W.cat && !W.sending) {
      if (a === "n") { const [i, n] = v.split(":").map(Number); poner(i, ((W.sel[W.cat[i].k] || {}).n || 0) + n); const f = $(`[data-wmrow="${i}"] [data-v="${v}"]`); if (f) f.focus(); return; }
      if (a === "lug") { const [i, k] = v.split(":"), x = W.cat[+i]; W.sel[x.k].lugar = k; $(`[data-wmrow="${i}"]`).outerHTML = filaTirar(x); return; }
      if (a === "grupo") { W.grupo = v; W.q = ""; $("#wmQ").value = ""; return pintar(true); }
      if (a === "mot") { W.motivo = v; document.querySelectorAll('#sheet [data-wm="mot"]').forEach((y) => y.setAttribute("aria-pressed", String(y.dataset.v === v))); return pintar(); }
      if (a === "guardar") { if (W.motivo) return guardarTirar(); $("#sheet .wm-mot").scrollIntoView({ block: "center", behavior: "smooth" }); return toast("Elegí por qué se tiró"); }
    }
  });
  document.addEventListener("input", (e) => {
    const t = e.target; if (!W || !W.cat) return;
    if (t.id === "wmQ") { W.q = t.value; pintar(true); }
    else if (t.id === "wmNota") W.nota = t.value;
    else if (t.dataset.wmin != null) poner(+t.dataset.wmin, parseFloat(t.value.replace(",", ".")), true);
  });

  return { tirar, mostrador, anular, view, hoyHtml, invalidar, tabs };
};
