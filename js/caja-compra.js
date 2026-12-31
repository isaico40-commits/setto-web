/*
  Caja · Cargar compra. Una compra se carga una sola vez y la base (caja_compra_cargar, migración 091) hace todo junto:
  el gasto, el precio en cada insumo, la suma al stock y tildar la lista de compras.
  - Cada línea es un insumo (cuántos paquetes, qué trae cada uno y lo que salió cada uno) o algo suelto que solo va al gasto.
  - El total se suma solo; se puede corregir a mano (descuentos, redondeos).
  - "Ya cargué el gasto": actualiza precio, stock y lista sin crear otro gasto.
*/
window.CajaCompra = function (K) {
  const { sb, $, esc, fail, toast, openSheet, closeSheet, needMe, S, fmt, parseMoney, hoy, qty, norm, lugKey, lugares, stockDe } = K;
  const NUEVO = "__nuevo";
  const num = (s) => { const v = parseFloat(String(s ?? "").trim().replace(/\./g, (m, i, t) => (/^\d{1,3}(\.\d{3})+(,\d*)?$/.test(t) ? "" : m)).replace(",", ".")); return isNaN(v) ? 0 : v; };
  const txt = (n) => String(Math.round(Number(n) * 1000) / 1000).replace(".", ",");
  const plata = (n) => Number(n).toLocaleString("es-AR", { maximumFractionDigits: 2 });
  const UN = { g: [["kg", 1000], ["g", 1]], ml: [["l", 1000], ["ml", 1]], u: [["u", 1]] };
  // insumo nuevo: un solo desplegable con todas las unidades; la que se elige define en qué se mide el insumo
  const UKS = [["kg", "g"], ["g", "g"], ["l", "ml"], ["ml", "ml"], ["u", "u"]], ukTxt = (k) => (k === "u" ? "unidades" : k);
  // palabras del nombre sin plural ni palabras cortas, para avisar de nombres parecidos
  const raices = (t) => norm(t).split(/[^a-z0-9]+/).filter((w) => w.length > 3).map((w) => w.replace(/(es|s)$/, ""));
  const parecidos = (t) => { const r = raices(t); return r.length ? activos().filter((i) => raices(i.nombre).some((w) => r.includes(w))).slice(0, 6) : []; };
  const activos = () => (S.ins || []).filter((i) => i.activo);
  const insPor = (id) => (S.insMap || {})[id];

  // a qué insumo corresponde algo anotado en la lista: por el ítem de stock que lo anotó o porque se llama igual
  function insumoDe(c) {
    const m = /^stock:([0-9a-f-]{36}):/i.exec(c.legacy_id || ""), id = m && stockDe(m[1]);
    if (id && insPor(id) && norm(insPor(id).nombre) === norm(c.item)) return insPor(id);
    const n = norm(c.item), sin = n.replace(/(es|s)$/, "");
    return activos().find((i) => norm(i.nombre) === n) || activos().find((i) => norm(i.nombre).replace(/(es|s)$/, "") === sin) || null;
  }
  function linea({ ins, nuevo, nombre, compra, paquetes }) {
    const u = (ins || nuevo || {}).unidad, ult = ins && (S.insUlt || {})[ins.id];
    const pk = Number((ult && ult.paquete) || (ins && ins.paquete)) || (u === "u" || !u ? 1 : 1000);
    const uk = u ? (UN[u].find(([, f]) => pk >= f) || UN[u][UN[u].length - 1])[0] : null;
    return { insumo: ins ? ins.id : null, nuevo: nuevo || null, nombre: ins ? ins.nombre : nombre, compra: compra || null, n: paquetes || 1, trae: u ? txt(pk / UN[u].find(([k]) => k === uk)[1]) : "", uk, precio: "", ult };
  }
  const uDe = (l) => (l.insumo ? (insPor(l.insumo) || {}).unidad : (l.nuevo || {}).unidad) || null;
  const baseDe = (l) => { const u = uDe(l); return u ? num(l.trae) * (UN[u].find(([k]) => k === l.uk) || UN[u][0])[1] : 0; };

  /* pre: { compras: [filas de caja_compras], insumos: [ids], total, cuenta_id, socio_id, fecha } */
  function abrir(pre = {}) {
    if (!needMe()) return;
    const D = { key: crypto.randomUUID(), L: [], lugar: "", lugN: "", fecha: pre.fecha || hoy(), pago: pre.socio_id || "caja:" + (pre.cuenta_id || (S.cuentas.find((c) => c.activa && !c.por_cobrar) || {}).id), total: pre.total || "", auto: !pre.total, q: "", busca: false, tocado: false };
    const ls = [...lugares(), ...(S.lug || [])].filter((l, i, a) => a.findIndex((x) => lugKey(x) === lugKey(l)) === i).sort((a, b) => a.localeCompare(b, "es"));
    (pre.compras || []).forEach((c) => { const cant = /^\d+([.,]\d+)?$/.test(String(c.cantidad || "").trim()) ? num(c.cantidad) : 1; D.L.push(linea({ ins: insumoDe(c), nombre: c.item, compra: c.id, paquetes: cant })); });
    (pre.insumos || []).forEach((id) => insPor(id) && D.L.push(linea({ ins: insPor(id) })));
    const donde = (pre.compras || []).map((c) => c.donde).filter(Boolean);
    if (donde.length && new Set(donde.map(lugKey)).size === 1) D.lugar = ls.find((l) => lugKey(l) === lugKey(donde[0])) || donde[0];
    else if (D.L.length === 1 && D.L[0].ult && D.L[0].ult.lugar) D.lugar = ls.find((l) => lugKey(l) === lugKey(D.L[0].ult.lugar)) || "";
    if (!D.L.length) D.busca = true;

    const sh = () => $("#sheet");
    const suma = () => D.L.reduce((a, l) => a + (Number(l.n) || 0) * (parseMoney(l.precio) || 0), 0);
    const pie = (l) => {
      const u = uDe(l), p = parseMoney(l.precio) || 0, n = Number(l.n) || 0, o = [];
      if (u) o.push(baseDe(l) > 0 && n > 0 ? `Suma <b>${qty(Math.round(baseDe(l) * n), u)}</b> al stock` : "Poné cuánto trae cada uno");
      else o.push("Va solo al gasto, no es un insumo");
      if (p && n !== 1) o.push(`${fmt(p * n)} en total`);
      if (u && l.ult) {
        const antes = Number(l.ult.precio) / Number(l.ult.paquete), ahora = p && baseDe(l) ? p / baseDe(l) : null;
        if (ahora == null) o.push(`la última vez ${fmt(Number(l.ult.precio))} por ${qty(l.ult.paquete, u)} <button type="button" class="linkbtn" data-cl="igual">Salió lo mismo</button>`);
        else { const d = Math.round((ahora / antes - 1) * 100); if (d) o.push(`<span class="${d > 0 ? "sube" : "baja"}">${d > 0 ? "subió" : "bajó"} ${Math.abs(d)}%</span>`); }
      }
      return o.join(" · ");
    };
    const lineaHTML = (l, i) => {
      const u = uDe(l), nv = l.nuevo;
      return `<div class="cl" data-i="${i}"><div class="clt"><b>${esc(l.nombre)}</b>${nv ? `<span class="pri">nuevo</span>` : ""}<button type="button" class="x" data-cl="sacar" aria-label="Sacar ${esc(l.nombre)}">×</button></div>
        ${nv ? `<div class="clnv"><div class="seg">${[["materia", "Ingrediente"], ["packaging", "Descartable"]].map(([k, t]) => `<button type="button" data-cl="tipo" data-v="${k}" aria-pressed="${nv.tipo === k}">${t}</button>`).join("")}</div></div>` : ""}
        <div class="clf${u ? "" : " suelto"}"><div class="fl"><span>Cuántos</span><span class="vq"><button type="button" data-cl="n" data-v="-1" aria-label="Uno menos">−</button><input data-c="n" inputmode="decimal" value="${txt(l.n)}" aria-label="Cuántos ${esc(l.nombre)}"><button type="button" data-cl="n" data-v="1" aria-label="Uno más">+</button></span></div>
          ${u ? `<label class="fl"><span>Cada uno trae</span><span class="cltr"><input data-c="trae" inputmode="decimal" value="${esc(l.trae)}" aria-label="Cuánto trae cada ${esc(l.nombre)}">${nv || UN[u].length > 1 ? `<select data-c="uk" aria-label="Unidad de ${esc(l.nombre)}">${(nv ? UKS : UN[u]).map(([k]) => `<option value="${k}"${k === l.uk ? " selected" : ""}>${ukTxt(k)}</option>`).join("")}</select>` : `<i>unidades</i>`}</span></label>` : ""}
          <label class="fl"><span>Precio de cada uno</span><span class="vp"><span>$</span><input data-c="precio" inputmode="decimal" value="${esc(l.precio)}" placeholder="0" aria-label="Precio de cada ${esc(l.nombre)}"></span></label></div>
        <p class="hintp" data-pie>${pie(l)}</p></div>`;
    };
    const buscaHTML = () => {
      const q = D.q.trim(), ya = new Set(D.L.map((l) => l.insumo).filter(Boolean)), yaC = new Set(D.L.map((l) => l.compra).filter(Boolean));
      const chip = (i) => `<button type="button" class="chip" data-cadd="${i.id}">${esc(i.nombre)}</button>`;
      if (!q) {
        const lista = S.compras.filter((c) => c.estado === "pendiente" && !yaC.has(c.id) && !ya.has((insumoDe(c) || {}).id));
        return lista.length ? `<small class="clh">De la lista de compras</small><div class="chips">${lista.slice(0, 24).map((c) => `<button type="button" class="chip" data-clista="${c.id}">${esc(c.item)}</button>`).join("")}</div>` : `<p class="hintp">Escribí qué compraste: leche, vasos, bananas…</p>`;
      }
      const ps = norm(q).split(" ").filter(Boolean), hay = activos().filter((i) => !ya.has(i.id) && ps.every((p) => norm(i.nombre).includes(p))).sort((a, b) => norm(a.nombre).indexOf(ps[0]) - norm(b.nombre).indexOf(ps[0])).slice(0, 14);
      const igual = activos().some((i) => norm(i.nombre) === norm(q)), par = hay.length ? [] : parecidos(q).filter((i) => !ya.has(i.id));
      return `${hay.length ? `<div class="chips">${hay.map(chip).join("")}</div>` : ""}${par.length ? `<small class="clh">¿No será alguno de estos?</small><div class="chips">${par.map(chip).join("")}</div>` : ""}
        ${igual ? "" : `<div class="clnew"><button type="button" class="ghost" data-cnuevo>+ Insumo nuevo: ${esc(q)}</button><button type="button" class="ghost" data-csuelto>Solo sumarlo al gasto</button></div>`}`;
    };
    const totalHTML = () => { const s = suma(), v = parseMoney(D.total) || 0; return !D.auto && s && Math.abs(v - s) >= 1 ? `Los precios suman ${fmt(s)}. <button type="button" class="linkbtn" data-cauto>Usar esa suma</button>` : D.auto && s ? "Se suma solo. Si pagaste otra cosa, corregilo." : ""; };
    const boton = () => { const b = sh().querySelector("[type=submit]"); if (b) b.disabled = !D.L.length || (D.pago !== "sin" && !(parseMoney(D.total) > 0)); };
    function draw() {
      const sin = D.pago === "sin", ctas = S.cuentas.filter((c) => c.activa && !c.por_cobrar), socs = S.socios.filter((s) => s.activo);
      const pago = (v, l) => `<button type="button" class="chip" data-ccpago="${esc(v)}" aria-pressed="${D.pago === v}">${esc(l)}</button>`;
      if (D.auto) D.total = suma() ? plata(suma()) : "";
      const y = sh().scrollTop;
      sh().innerHTML = `<div class="grab"></div><div class="sh"><h3>Cargar compra</h3><button class="x" ${D.tocado ? "data-csalir" : "data-close"} aria-label="Cerrar">×</button></div>
        <form class="form" id="ccf" autocomplete="off">
          ${D.L.length ? `<div class="cls">${D.L.map(lineaHTML).join("")}</div>` : ""}
          ${D.busca ? `<div class="clb"><input class="search" id="ccq" placeholder="¿Qué compraste?" value="${esc(D.q)}" enterkeyhint="search"><div id="ccr">${buscaHTML()}</div></div>` : `<button type="button" class="ghost" data-cbusca>+ Agregar otra cosa</button>`}
          <div class="krow"><label class="fl"><span>Dónde</span><select id="ccl"><option value="">Elegí…</option>${ls.concat(D.lugar && D.lugar !== NUEVO && !ls.includes(D.lugar) ? [D.lugar] : []).map((l) => `<option${l === D.lugar ? " selected" : ""}>${esc(l)}</option>`).join("")}<option value="${NUEVO}"${D.lugar === NUEVO ? " selected" : ""}>+ Lugar nuevo…</option></select></label>
            <label class="fl"><span>Fecha</span><input type="date" id="ccd" value="${esc(D.fecha)}" max="${hoy()}"></label></div>
          ${D.lugar === NUEVO ? `<label class="fl"><span>Nombre del lugar</span><input id="ccln" maxlength="40" value="${esc(D.lugN)}" placeholder="Ej: Makro"></label>` : ""}
          <div class="fl"><span>¿Quién pagó?</span><div class="chips">${ctas.map((c) => pago("caja:" + c.id, "Caja · " + c.nombre)).join("")}${socs.map((s) => pago(s.id, s.nombre + " (de su bolsillo)")).join("")}${pago("sin", "Ya cargué el gasto")}</div></div>
          ${sin ? `<p class="hintp">No se crea otro gasto: solo se actualizan el stock, los precios y la lista.</p>` : `<label class="fl"><span>Total pagado</span><span class="vp cctot"><span>$</span><input id="cct" inputmode="decimal" value="${esc(D.total)}" placeholder="0"></span></label><p class="hintp" id="ccs">${totalHTML()}</p>`}
          <p class="err" id="cce" hidden></p>
          <button class="btn solid big" type="submit">Guardar compra</button>
          <p class="hintp" style="text-align:center">${sin ? "Actualiza stock y precios" : "Carga el gasto, suma el stock, guarda los precios"} y tilda la lista. Carga: <b>${esc(K.me())}</b></p>
        </form>`;
      sh().scrollTop = y; boton();
    }
    const refrescar = (i) => {
      const p = sh().querySelector(`.cl[data-i="${i}"] [data-pie]`); if (p) p.innerHTML = pie(D.L[i]);
      if (D.auto) { D.total = suma() ? plata(suma()) : ""; const t = sh().querySelector("#cct"); if (t) t.value = D.total; }
      const s = sh().querySelector("#ccs"); if (s) s.innerHTML = totalHTML(); boton();
    };
    const toca = () => { if (D.tocado) return; D.tocado = true; const x = sh().querySelector(".sh .x"); if (x) { x.removeAttribute("data-close"); x.dataset.csalir = ""; } };
    const suma1 = (l) => { D.L.push(l); D.q = ""; D.busca = false; D.tocado = true; if (!D.lugar && l.ult && l.ult.lugar) D.lugar = ls.find((x) => lugKey(x) === lugKey(l.ult.lugar)) || ""; draw(); const el = sh().querySelector(`.cl[data-i="${D.L.length - 1}"] [data-c="precio"]`); if (el) el.focus(); };
    openSheet("", draw);
    sh().oninput = (e) => {
      const t = e.target, c = t.closest(".cl");
      if (t.id === "ccq") { D.q = t.value; $("#ccr").innerHTML = buscaHTML(); return; }
      toca();
      if (c && t.dataset.c) { const l = D.L[+c.dataset.i]; l[t.dataset.c] = t.dataset.c === "n" ? num(t.value) : t.value; if (t.dataset.c === "uk" && l.nuevo) l.nuevo.unidad = UKS.find(([k]) => k === l.uk)[1]; return refrescar(+c.dataset.i); }
      if (t.id === "cct") { D.total = t.value; D.auto = !t.value.trim(); $("#ccs").innerHTML = totalHTML(); boton(); }
      if (t.id === "ccln") D.lugN = t.value;
      if (t.id === "ccd") D.fecha = t.value;
    };
    sh().onchange = (e) => { if (e.target.id === "ccl") { D.lugar = e.target.value; draw(); if (D.lugar === NUEVO) sh().querySelector("#ccln").focus(); } };
    sh().onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return; const d = b.dataset;
      if (d.csalir !== undefined) { if (D.salir) return closeSheet(); D.salir = true; return toast("La compra no está guardada. Tocá × de nuevo para descartarla."); }
      if (d.cbusca !== undefined) { D.busca = true; draw(); return sh().querySelector("#ccq").focus(); }
      if (d.cadd) return suma1(linea({ ins: insPor(d.cadd) }));
      if (d.clista) { const c = S.compras.find((x) => x.id === d.clista); return suma1(linea({ ins: insumoDe(c), nombre: c.item, compra: c.id })); }
      if (d.cnuevo !== undefined) { const n = D.q.trim().replace(/\s+/g, " ").slice(0, 60); return suma1(linea({ nuevo: { nombre: n[0].toUpperCase() + n.slice(1), tipo: "materia", unidad: "g" }, nombre: n[0].toUpperCase() + n.slice(1) })); }
      if (d.csuelto !== undefined) return suma1(linea({ nombre: D.q.trim().slice(0, 60) }));
      if (d.ccpago) { D.pago = d.ccpago; toca(); return draw(); }
      if (d.cauto !== undefined) { D.auto = true; return draw(); }
      if (d.cl) {
        const i = +b.closest(".cl").dataset.i, l = D.L[i]; D.tocado = true;
        if (d.cl === "sacar") { D.L.splice(i, 1); if (!D.L.length) D.busca = true; }
        if (d.cl === "n") l.n = Math.max(1, Math.round((Number(l.n) || 0) + +d.v));
        if (d.cl === "igual") { l.precio = plata(l.ult.precio); const u = uDe(l), k = UN[u].find(([, f]) => l.ult.paquete >= f) || UN[u][UN[u].length - 1]; l.uk = k[0]; l.trae = txt(l.ult.paquete / k[1]); }
        if (d.cl === "tipo") l.nuevo.tipo = d.v;
        return draw();
      }
    };
    sh().onsubmit = async (e) => {
      e.preventDefault();
      const er = sh().querySelector("#cce"), b = sh().querySelector("[type=submit]"), lugar = (D.lugar === NUEVO ? D.lugN : D.lugar).trim();
      const mala = D.L.find((l) => !(l.n > 0) || (uDe(l) && !(baseDe(l) > 0)));
      const msg = mala ? `Revisá la cantidad de ${mala.nombre}` : !lugar && D.L.some((l) => parseMoney(l.precio) > 0) ? "Elegí dónde lo compraste" : "";
      if (msg) { er.textContent = msg; er.hidden = false; return; }
      b.disabled = true; b.textContent = "Guardando…"; er.hidden = true;
      const datos = { key: D.key, fecha: D.fecha || null, lugar, lineas: D.L.map((l) => ({ compra: l.compra, insumo: l.insumo, nuevo: l.nuevo, nombre: l.nombre, paquetes: l.n, paquete: uDe(l) ? baseDe(l) : null, precio: parseMoney(l.precio) || null })) };
      if (D.pago === "sin") datos.sin_gasto = true;
      else { datos.total = parseMoney(D.total); if (D.pago.startsWith("caja:")) datos.cuenta_id = D.pago.slice(5); else datos.socio_id = D.pago; }
      try {
        const r = fail(await sb.rpc("caja_compra_cargar", { p_datos: datos, p_por: K.me() })), ni = D.L.filter(uDe).length;
        closeSheet(); toast(`${r && r.total ? `Gasto de ${fmt(r.total)} cargado` : "Compra cargada"}${ni ? ` · ${ni} insumo${ni > 1 ? "s" : ""} al stock` : ""}`);
        await K.listo();
      } catch (err) {
        er.textContent = /caja_compra_cargar/.test(err.message) ? "Falta correr la migración 091 en Supabase." : err.message; er.hidden = false; b.disabled = false; b.textContent = "Guardar compra";
      }
    };
    if (D.busca) sh().querySelector("#ccq").focus({ preventScroll: true });
  }
  return { abrir };
};
