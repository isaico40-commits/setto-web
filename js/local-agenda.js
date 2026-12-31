/*
  Local · pestaña "Agenda": calendario (semana o mes) con lo que hay que hacer y quién va cada día (migración 094).
  - Tareas fijas (agenda_fijas): se repiten ciertos días de la semana. Tildarlas guarda quién y cuándo (agenda_hechas).
    Las que no son de todos los días y quedaron sin hacer aparecen hoy en "Quedó pendiente".
  - Tareas a mano: son las mismas de Caja → Tareas (caja_tareas), con fecha opcional en "vence".
  - Equipo (agenda_turnos): horario previsto y botón Entré / Salí. Se corrige libre; no suma horas ni reparte plata.
  - Compras (#agenda/compras): la lista de compras, en js/local-cargar.js.
  Usa lo que expone js/local.js en window.SettoLocal.
*/
(function () {
  const L = window.SettoLocal; if (!L) return;
  const { sb, S, esc, toast, openSheet, closeSheet, fail, needMe, hoy, hora } = L;
  const $ = (s, r = document) => r.querySelector(s);

  const GRUPOS = [["apertura", "Apertura"], ["produccion", "Producción"], ["stock", "Stock y compras"], ["cierre", "Cierre"]];
  const DIAS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
  // dónde se hace cada tarea: [texto del botón, atributo o link]
  const ACCION = {
    reponer: ["Reponer", "data-repo"], comandas: ["Ver comandas", 'data-go="hoy"'], membresias: ["Ver envíos", 'data-go="membresias"'],
    mochis: ["Cargar tanda", 'data-cargar="prod"'], stock: ["Stock", "caja.html#stock"], compras: ["Lista", 'data-agsub="compras"'], caja: ["Caja", "caja.html#inicio"], preps: ["Recetas", "caja.html#costos/preps"],
  };
  const LARGO = 16 * 3600e3; // adentro hace más de 16 h = se olvidó de marcar la salida

  const A = {
    ok: false, falta: false, err: "", dia: hoy(), hoy: hoy(), modo: (() => { try { return localStorage.getItem("setto-agenda-modo") === "mes" ? "mes" : "semana"; } catch (_) { return "semana"; } })(),
    fijas: [], hechas: [], turnos: [], tareas: [], mochis: [], compras: 0, busy: new Set(), nueva: { titulo: "", asignada: "Cualquiera" },
  };

  /* ---------- fechas: siempre "aaaa-mm-dd" en hora de Argentina (UTC−3, sin horario de verano) ---------- */
  const D = (k) => new Date(k + "T12:00:00Z");
  const mas = (k, n) => { const d = D(k); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const dow = (k) => D(k).getUTCDay() || 7; // 1 = lunes … 7 = domingo
  const lunes = (k) => mas(k, 1 - dow(k));
  const iso = (k, h) => new Date(`${k}T${h}:00-03:00`).toISOString();
  const diaDe = (ts) => new Date(new Date(ts).getTime() - 3 * 3600e3).toISOString().slice(0, 10);
  const fmt = (k, o) => D(k).toLocaleDateString("es-AR", Object.assign({ timeZone: "UTC" }, o));
  const corto = (k) => `${DIAS[dow(k) - 1].toLowerCase()} ${+k.slice(8)}/${+k.slice(5, 7)}`;
  const largo = (k) => { const t = fmt(k, { weekday: "long", day: "numeric", month: "long" }).replace(",", ""); return t[0].toUpperCase() + t.slice(1); };
  const h5 = (t) => String(t || "").slice(0, 5);
  const hCorta = (t) => h5(t).replace(/^0/, "").replace(/:00$/, "");
  const rango = () => {
    if (A.modo === "semana") { const l = lunes(A.dia); return [l, mas(l, 6)]; }
    const p = A.dia.slice(0, 8) + "01", fin = mas(mas(p, 31).slice(0, 8) + "01", -1);
    return [lunes(p), mas(lunes(fin), 6)];
  };

  /* ---------- carga ---------- */
  async function cargar() {
    A.hoy = hoy();
    const [d, h] = rango(), desde = [mas(A.hoy, -7), mas(d, -7)].sort()[0], hasta = [A.hoy, h].sort()[1]; // la semana de antes hace falta para "Quedó pendiente" y "Copiar"
    const r = await Promise.all([
      sb.from("agenda_fijas").select("*").order("orden").order("created_at"),
      sb.from("agenda_hechas").select("*").gte("dia", desde).lte("dia", hasta).limit(5000),
      sb.from("agenda_turnos").select("*").or(`and(dia.gte.${desde},dia.lte.${hasta}),and(entro.not.is.null,salio.is.null)`).order("dia").order("de").limit(2000),
      sb.from("caja_tareas").select("*").or(`estado.eq.pendiente,and(estado.eq.hecha,hecha_at.gte.${iso(desde, "00:00")})`).order("created_at").limit(1000),
      sb.from("caja_stock_items").select("id,nombre,product_id").eq("activo", true).not("product_id", "is", null),
      sb.from("caja_stock_actual").select("id,cafe,produ"),
      sb.from("caja_compras").select("id", { count: "exact", head: true }).eq("estado", "pendiente"),
    ]);
    if (r[0].error && /agenda_/.test(r[0].error.message || "")) { A.falta = true; A.ok = true; return; }
    [A.fijas, A.hechas, A.turnos, A.tareas] = r.slice(0, 4).map((x) => fail(x) || []);
    // las pistas de stock y compras son un extra: si fallan, la agenda sigue igual
    const hay = Object.fromEntries((r[5].data || []).map((x) => [x.id, x.cafe + x.produ]));
    A.mochis = (r[4].data || []).filter((i) => { const p = S.prods.find((x) => x.id === i.product_id); return ((p && (p.categoria === "mochi" || p.formato === "mochi")) || S.lprods.some((x) => (x.stock || []).some((s) => s.item === i.id))) && i.id in hay; }).map((i) => ({ n: i.nombre.replace(/^mochi\s+/i, ""), q: hay[i.id] })).sort((a, b) => a.q - b.q);
    A.compras = r[6].error ? 0 : r[6].count || 0;
    A.falta = false; A.ok = true; A.err = "";
  }
  let reT, seq = 0;
  async function refrescar() {
    const n = ++seq;
    try { await cargar(); } catch (e) { A.err = e.message; if (!A.ok) A.ok = true; else toast(e.message); }
    if (n === seq) pintar();
  }
  const recargar = () => { clearTimeout(reT); reT = setTimeout(refrescar, 250); };
  // no redibuja mientras hay una hoja abierta o se está escribiendo una tarea
  function pintar() { L.badges(); if (A.sub === "compras") return; if (S.view === "agenda" && $("#sheet").hidden && !(document.activeElement && document.activeElement.id === "agTit")) view(); }

  /* ---------- cuentas ---------- */
  const hecha = (f, k) => A.hechas.find((x) => x.fija_id === f.id && x.dia === k);
  const toca = (f, k) => f.activo && k >= f.desde && f.dias.includes(dow(k));
  const fijasDe = (k) => A.fijas.filter((f) => toca(f, k) || hecha(f, k));
  // la última vez que tocaba (dentro de la semana) y no se hizo; las de todos los días no se arrastran
  function atrasadas() {
    const out = [];
    A.fijas.forEach((f) => {
      if (f.dias.length > 4 || toca(f, A.hoy)) return;
      for (let i = 1; i < 7; i++) { const k = mas(A.hoy, -i); if (!toca(f, k)) continue; if (!hecha(f, k) && !A.hechas.some((x) => x.fija_id === f.id && x.dia > k)) out.push({ f, k }); break; }
    });
    return out;
  }
  const PRI = { alta: 0, media: 1, baja: 2 };
  function manualesDe(k) {
    return A.tareas.filter((t) => (t.estado === "hecha" ? t.hecha_at && diaDe(t.hecha_at) === k : k === A.hoy ? !t.vence || t.vence <= k : t.vence === k && k > A.hoy))
      .sort((a, b) => (a.estado === "hecha") - (b.estado === "hecha") || PRI[a.prioridad] - PRI[b.prioridad] || (a.created_at < b.created_at ? -1 : 1));
  }
  function cuentaDia(k) {
    const f = fijasDe(k), m = manualesDe(k);
    return { tot: f.length + m.length, ok: f.filter((x) => hecha(x, k)).length + m.filter((t) => t.estado === "hecha").length };
  }
  const socio = (id) => S.socios.find((s) => s.id === id) || { id, nombre: id };
  const adentro = (id) => A.turnos.find((t) => t.socio_id === id && t.entro && !t.salio);
  const turnosDe = (k) => A.turnos.filter((t) => t.dia === k);
  const planTxt = (t) => (t.de ? `${hCorta(t.de)}${t.a ? " a " + hCorta(t.a) : ""}` : "");
  const pendientes = () => { if (!A.ok || A.falta || A.err) return 0; const c = cuentaDia(A.hoy); return c.tot - c.ok + atrasadas().length; };

  /* ---------- vista ---------- */
  function celda(k) {
    const c = cuentaDia(k), ts = turnosDe(k), quien = [...new Set(ts.map((t) => t.socio_id))], fuera = A.modo === "mes" && k.slice(0, 7) !== A.dia.slice(0, 7);
    const puntual = [...fijasDe(k).filter((f) => f.dias.length <= 4).map((f) => ({ t: f.titulo, ok: !!hecha(f, k) })), ...manualesDe(k).filter((t) => t.vence || t.estado === "hecha").map((t) => ({ t: t.titulo, ok: t.estado === "hecha" }))];
    const max = A.modo === "semana" ? 5 : 2, pc = c.tot ? Math.round((c.ok / c.tot) * 100) : 0;
    const lbl = `${largo(k)}: ${quien.length ? "van " + quien.map((q) => socio(q).nombre).join(", ") : "sin turnos"}, ${c.ok} de ${c.tot} tareas hechas`;
    return `<button class="agd${k === A.hoy ? " hoyd" : ""}${fuera ? " fuera" : ""}" data-agdia="${k}" aria-pressed="${k === A.dia}" aria-label="${esc(lbl)}">
      <span class="agn"><small>${DIAS[dow(k) - 1]}</small><b class="num">${+k.slice(8)}</b></span>
      <span class="agq">${quien.map((q) => `<i>${esc(socio(q).nombre[0])}</i>`).join("")}</span>
      <span class="agx">${ts.map((t) => `<em>${esc(socio(t.socio_id).nombre)} ${esc(planTxt(t) || hora(t.entro))}</em>`).join("")}${puntual.slice(0, max).map((x) => `<span class="${x.ok ? "fin" : ""}">${esc(x.t)}</span>`).join("")}${puntual.length > max ? `<small>+${puntual.length - max} más</small>` : ""}</span>
      <span class="agb${c.tot && c.ok === c.tot ? " full" : ""}" aria-hidden="true"><i style="width:${k > A.hoy ? 0 : pc}%"></i></span></button>`;
  }
  function pista(f, k) {
    if (k !== A.hoy) return "";
    if (f.accion === "mochis" && A.mochis.length) return `Quedan: ${A.mochis.map((m) => `${m.n} ${Math.max(0, m.q)}`).join(" · ")}`;
    if (f.accion === "compras") return A.compras ? `${A.compras} cosa${A.compras === 1 ? "" : "s"} en la lista` : "La lista está vacía";
    if (f.accion === "comandas") { const n = S.comandas.filter((c) => c.estado !== "anulada" && !c.pagado).length; return n ? `${n} sin cobrar ahora` : "Todas cobradas por ahora"; }
    return "";
  }
  function filaFija(f, k, tarde) {
    const h = hecha(f, k), ac = ACCION[f.accion], p = h ? "" : pista(f, tarde ? A.hoy : k), fut = k > A.hoy;
    const meta = [h ? `Hecha por ${h.hecha_por} · ${diaDe(h.hecha_at) === k ? "" : corto(diaDe(h.hecha_at)) + " "}${hora(h.hecha_at)}` : "", tarde ? `Era del ${corto(k)}` : "", !h && f.asignada !== "Cualquiera" ? `Para ${f.asignada}` : ""].filter(Boolean).join(" · ");
    const btn = !ac || h || fut ? "" : /^data-/.test(ac[1]) ? `<button class="btn sm" ${ac[1]}>${ac[0]}</button>` : `<a class="btn sm" href="${ac[1]}">${ac[0]}</a>`;
    return `<li class="${h ? "fin" : ""}"><button class="agck" data-agck="${f.id}:${k}" role="checkbox" aria-checked="${!!h}" aria-label="${esc(f.titulo)}" ${fut || A.busy.has(f.id + k) ? "disabled" : ""}>${h ? "✓" : ""}</button>
      <button class="agt" data-agfija="${f.id}"><b>${esc(f.titulo)}</b>${meta ? `<span class="${tarde ? "tarde" : ""}">${esc(meta)}</span>` : ""}${!h && f.detalle ? `<span>${esc(f.detalle)}</span>` : ""}${p ? `<span class="pista">${esc(p)}</span>` : ""}</button>${btn}</li>`;
  }
  function filaManual(t) {
    const h = t.estado === "hecha", tarde = !h && t.vence && t.vence < A.hoy;
    const meta = [h ? `Hecha por ${t.hecha_por || "—"} · ${hora(t.hecha_at)}` : "", tarde ? `Era del ${corto(t.vence)}` : "", !h && !t.vence ? "Sin fecha" : "", !h && t.asignada !== "Cualquiera" ? `Para ${t.asignada}` : ""].filter(Boolean).join(" · ");
    return `<li class="${h ? "fin" : ""}"><button class="agck" data-agmck="${t.id}" role="checkbox" aria-checked="${h}" aria-label="${esc(t.titulo)}" ${A.busy.has(t.id) ? "disabled" : ""}>${h ? "✓" : ""}</button>
      <button class="agt" data-agman="${t.id}"><b>${esc(t.titulo)}</b>${meta ? `<span class="${tarde ? "tarde" : ""}">${esc(meta)}</span>` : ""}</button>${!h && t.prioridad === "alta" ? `<span class="agpri">Alta</span>` : ""}</li>`;
  }
  function filaSocio(s) {
    const k = A.dia, ts = turnosDe(k), mios = ts.filter((t) => t.socio_id === s.id), ab = adentro(s.id), viejo = ab && Date.now() - new Date(ab.entro) > LARGO;
    const linea = (t) => {
      const real = t.entro ? `Entró ${hora(t.entro)}${t.salio ? ` · Salió ${hora(t.salio)}` : t === ab ? " · sigue adentro" : ""}` : "";
      return `<button class="agtur" data-agtur="${t.id}">${t.de ? `<b class="num">${esc(planTxt(t))}</b>` : ""}<i aria-hidden="true">✎</i>${real ? `<span class="num">${real}</span>` : ""}</button>`;
    };
    let btn = "";
    if (k === A.hoy) btn = viejo ? `<button class="btn sm" data-agtur="${ab.id}">Falta la salida del ${corto(ab.dia)}</button>`
      : `<button class="btn sm${ab ? " solid" : ""}" data-agmarca="${esc(s.id)}" ${A.busy.has(s.id) ? "disabled" : ""}>${ab ? "Salí" : "Entré"}</button>`;
    return `<li class="${ab && k === A.hoy ? "in" : ""}"><i class="agav">${esc(s.nombre[0])}</i><div><b>${esc(s.nombre)}</b>${mios.map(linea).join("") || `<span class="muted">${k < A.hoy ? "Sin turno anotado" : "Sin turno"}</span>`}</div><button class="agplus" data-agturnew="${esc(s.id)}" aria-label="Agregar turno de ${esc(s.nombre)}">＋</button>${btn}</li>`;
  }
  /* dos secciones: el calendario y la lista de compras (js/local-cargar.js) */
  const tabs = () => { const n = window.SettoCargar ? window.SettoCargar.n() : 0; return `<div class="chips agmodo agsub" role="group" aria-label="Secciones de la agenda">${[["", "Calendario"], ["compras", "Compras"]].map(([k, l]) => `<button data-agsub="${k}" aria-pressed="${A.sub === k}">${l}${k && n ? ` <b class="num">${n}</b>` : ""}</button>`).join("")}</div>`; };
  const leerHash = () => { A.sub = /^#agenda\/compras/.test(location.hash) && window.SettoCargar ? "compras" : ""; };
  const sub = () => (A.sub ? "/" + A.sub : "");
  function ir(k) { A.sub = k; if (S.view !== "agenda") return L.go("agenda"); history.replaceState(null, "", "#agenda" + sub()); view(); window.scrollTo(0, 0); }
  function view() {
    const v = $("#view"); if (!v) return;
    if (A.sub === "compras") return window.SettoCargar.vista();
    if (!A.ok) { v.innerHTML = `<div class="loading">Cargando la agenda…</div>`; return; }
    if (A.falta) { v.innerHTML = `<div class="wrap agenda"><h1 class="h1">Agenda</h1><p class="muted">Para usarla falta correr <b>supabase/migrations/094_local_agenda.sql</b> en Supabase.</p></div>`; return; }
    if (A.err) { v.innerHTML = `<div class="wrap agenda"><h1 class="h1">Agenda</h1><p class="muted">No pude cargarla: ${esc(A.err)} <button class="linkbtn" data-agre>Reintentar</button></p></div>`; return; }
    const [d, h] = rango(), k = A.dia, dias = []; for (let x = d; x <= h; x = mas(x, 1)) dias.push(x);
    const tit = A.modo === "mes" ? fmt(k, { month: "long", year: "numeric" }) : `${+d.slice(8)} ${fmt(d, { month: "short" })} al ${+h.slice(8)} ${fmt(h, { month: "short" })}`;
    const c = cuentaDia(k), fs = fijasDe(k), ms = manualesDe(k), at = k === A.hoy ? atrasadas() : [];
    const lun = lunes(k), hayPlan = A.turnos.some((t) => t.dia >= lun && t.dia <= mas(lun, 6) && t.de), habia = A.turnos.some((t) => t.dia >= mas(lun, -7) && t.dia < lun && t.de);
    const y = window.scrollY;
    v.innerHTML = `<div class="wrap agenda">
      ${tabs()}
      <div class="agh"><h1 class="h1">Agenda</h1>
        <div class="chips agmodo">${[["semana", "Semana"], ["mes", "Mes"]].map(([m, l]) => `<button data-agmodo="${m}" aria-pressed="${A.modo === m}">${l}</button>`).join("")}</div>
        <div class="agnav"><button class="icbtn" data-agmov="-1" aria-label="${A.modo} anterior">‹</button><b>${esc(tit)}</b><button class="icbtn" data-agmov="1" aria-label="${A.modo} siguiente">›</button>${k !== A.hoy ? `<button class="btn sm" data-agdia="${A.hoy}">Hoy</button>` : ""}</div></div>
      <div class="agcal ${A.modo}">${dias.map(celda).join("")}</div>
      <div class="agdt"><h2>${esc(largo(k))}</h2><span class="muted num">${c.tot ? `${c.ok} de ${c.tot} tareas hechas` : "Sin tareas"}</span></div>
      <div class="agcols">
        <section class="ageq"><h3>Quién va</h3><ul>${S.socios.map(filaSocio).join("")}</ul>
          ${!hayPlan && habia ? `<button class="linkbtn" data-agcopiar="${lun}">Copiar los turnos de la semana anterior</button>` : ""}</section>
        <section class="agtar">
          ${at.length ? `<h3>Quedó pendiente</h3><ul class="agl">${at.map(({ f, k: x }) => filaFija(f, x, true)).join("")}</ul>` : ""}
          <h3>Tareas a mano</h3>
          <form class="agadd" id="agAdd"><input class="inp" id="agTit" maxlength="120" autocomplete="off" placeholder="${k > A.hoy ? `Agregar para el ${corto(k)}…` : "Agregar para hoy…"}" value="${esc(A.nueva.titulo)}" aria-label="Tarea nueva"><select class="inp" id="agPara" aria-label="Para quién">${["Cualquiera", ...S.socios.map((s) => s.nombre)].map((n) => `<option ${A.nueva.asignada === n ? "selected" : ""}>${esc(n)}</option>`).join("")}</select><button class="btn solid" type="submit">Agregar</button></form>
          ${ms.length ? `<ul class="agl">${ms.map(filaManual).join("")}</ul>` : `<p class="muted agvac">Nada anotado para este día.</p>`}
          <div class="agfh"><h3>Tareas fijas</h3><button class="btn sm" data-agfnew>＋ Tarea fija</button></div>
          ${GRUPOS.map(([g, l]) => { const xs = fs.filter((f) => f.grupo === g); return xs.length ? `<h4>${l} <small class="num">${xs.filter((f) => hecha(f, k)).length}/${xs.length}</small></h4><ul class="agl">${xs.map((f) => filaFija(f, k)).join("")}</ul>` : ""; }).join("") || `<p class="muted agvac">No hay tareas fijas este día.</p>`}
          <p class="kpinote">Tocá el nombre de una tarea para cambiarla. Las de “A mano” son las mismas de Caja → Tareas.</p>
        </section>
      </div></div>`;
    window.scrollTo(0, y);
  }

  /* ---------- hojas ---------- */
  let F = null; // lo que se está editando
  const chips = (campo, ops, val) => `<div class="chips">${ops.map(([k, l]) => `<button type="button" data-agset="${campo}:${esc(k)}" aria-pressed="${Array.isArray(val) ? val.includes(+k) : val === k}">${esc(l)}</button>`).join("")}</div>`;
  const paraOps = () => ["Cualquiera", ...S.socios.map((s) => s.nombre)].map((n) => [n, n]);
  const cab = (t) => `<div class="sh"><h3>${t}</h3><button class="x" data-close aria-label="Cerrar">✕</button></div>`;
  function fijaSheet(f) {
    F = { tipo: "fija", id: f ? f.id : null, titulo: f ? f.titulo : "", detalle: (f && f.detalle) || "", grupo: f ? f.grupo : "apertura", dias: f ? [...f.dias] : [dow(A.dia)], asignada: f ? f.asignada : "Cualquiera" };
    drawFija();
  }
  function drawFija() {
    openSheet(`${cab(F.id ? "Tarea fija" : "Tarea fija nueva")}
      <label class="og">Qué hay que hacer<input class="inp" id="agfT" maxlength="120" value="${esc(F.titulo)}" placeholder="Ej.: regar las plantas" autocomplete="off"></label>
      <label class="og">Detalle (opcional)<input class="inp" id="agfD" maxlength="300" value="${esc(F.detalle)}" autocomplete="off"></label>
      <div class="og"><span>Qué días</span>${chips("dias", DIAS.map((l, i) => [String(i + 1), l]), F.dias)}<button type="button" class="linkbtn" data-agset="todos:1">${F.dias.length === 7 ? "Sacar todos" : "Todos los días"}</button></div>
      <div class="og"><span>Momento</span>${chips("grupo", GRUPOS, F.grupo)}</div>
      <div class="og"><span>Para</span>${chips("asignada", paraOps(), F.asignada)}</div>
      <button class="btn solid big wide" data-agok>Guardar</button>
      ${F.id ? `<button class="linkbtn" data-agquitar>Sacar esta tarea de la lista</button>` : ""}`);
  }
  function manualSheet(t) {
    F = { tipo: "manual", id: t.id, titulo: t.titulo, asignada: t.asignada, prioridad: t.prioridad, vence: t.vence || "" };
    drawManual();
  }
  function drawManual() {
    openSheet(`${cab("Tarea")}
      <label class="og">Qué hay que hacer<input class="inp" id="agfT" maxlength="120" value="${esc(F.titulo)}" autocomplete="off"></label>
      <label class="og">Para qué día (vacío = sin fecha)<input class="inp" type="date" id="agfV" value="${esc(F.vence)}"></label>
      <div class="og"><span>Para</span>${chips("asignada", paraOps(), F.asignada)}</div>
      <div class="og"><span>Prioridad</span>${chips("prioridad", [["alta", "Alta"], ["media", "Media"], ["baja", "Baja"]], F.prioridad)}</div>
      <button class="btn solid big wide" data-agok>Guardar</button>
      <button class="linkbtn" data-agquitar>Archivar tarea</button>`);
  }
  function turnoSheet(t, sid) {
    F = { tipo: "turno", id: t ? t.id : null, socio: t ? t.socio_id : sid, dia: t ? t.dia : A.dia, de: t ? h5(t.de) : "", a: t ? h5(t.a) : "", entro: t && t.entro ? hora(t.entro) : "", salio: t && t.salio ? hora(t.salio) : "" };
    const inp = (id, l, v) => `<label>${l}<input class="inp num" type="time" id="${id}" value="${esc(v)}"></label>`;
    openSheet(`${cab(`${esc(socio(F.socio).nombre)} · ${esc(corto(F.dia))}`)}
      <div class="og"><span>Horario previsto</span><div class="aghs">${inp("agDe", "De", F.de)}${inp("agA", "A", F.a)}</div></div>
      ${F.dia <= A.hoy ? `<div class="og"><span>Lo que pasó</span><div class="aghs">${inp("agEn", "Entró", F.entro)}${inp("agSa", "Salió", F.salio)}</div></div>` : ""}
      <button class="btn solid big wide" data-agok>Guardar</button>
      ${F.id ? `<button class="linkbtn" data-agquitar>Borrar este turno</button>` : ""}`);
  }
  const val = (id) => ((($("#" + id) || {}).value) || "").trim();
  function leer() {
    if (!F) return;
    if (F.tipo === "turno") { F.de = val("agDe"); F.a = val("agA"); F.entro = val("agEn"); F.salio = val("agSa"); return; }
    F.titulo = val("agfT"); if (F.tipo === "fija") F.detalle = val("agfD"); else F.vence = val("agfV");
  }
  async function guardar(b) {
    leer();
    const ahora = new Date().toISOString(); let q;
    if (F.tipo === "turno") {
      const T = sb.from("agenda_turnos"), t = A.turnos.find((x) => x.id === F.id);
      if (!F.de && !F.entro) return toast("Poné al menos una hora");
      if (F.a && !F.de) return toast("Falta desde qué hora");
      if (F.salio && !F.entro) return toast("Falta la hora de entrada");
      // si no se tocó la hora, se respeta la original (con segundos); salir antes de lo que entró = pasó la medianoche
      const entro = !F.entro ? null : t && t.entro && hora(t.entro) === F.entro ? t.entro : iso(F.dia, F.entro);
      let salio = !F.salio ? null : t && t.salio && hora(t.salio) === F.salio ? t.salio : iso(F.dia, F.salio);
      if (salio && new Date(salio) <= new Date(entro)) salio = iso(mas(F.dia, 1), F.salio);
      if ((entro && new Date(entro) > Date.now() + 6e4) || (salio && new Date(salio) > Date.now() + 6e4)) return toast("Esa hora todavía no llegó");
      if (entro && !salio && F.dia < A.hoy) return toast("Poné también a qué hora salió");
      const fila = { de: F.de || null, a: F.a || null, entro, salio };
      q = F.id ? T.update(fila).eq("id", F.id) : T.insert(Object.assign({ socio_id: F.socio, dia: F.dia }, fila));
    } else {
      if (!F.titulo) { toast("Escribí qué hay que hacer"); const i = $("#agfT"); if (i) i.focus(); return; }
      if (F.tipo === "fija") {
        if (!F.dias.length) return toast("Elegí al menos un día");
        const fila = { titulo: F.titulo, detalle: F.detalle || null, grupo: F.grupo, dias: [...F.dias].sort(), asignada: F.asignada, updated_at: ahora };
        q = F.id ? sb.from("agenda_fijas").update(fila).eq("id", F.id) : sb.from("agenda_fijas").insert(Object.assign(fila, { creada_por: S.me || "Setto" }));
      } else q = sb.from("caja_tareas").update({ titulo: F.titulo, asignada: F.asignada, prioridad: F.prioridad, vence: F.vence || null, updated_at: ahora }).eq("id", F.id);
    }
    await hacer(b, q, "Guardado");
  }
  async function quitar(b) {
    if (!b.dataset.armed) { b.dataset.armed = "1"; b.textContent = F.tipo === "manual" ? "¿Archivarla? Tocá de nuevo" : F.tipo === "fija" ? "¿Sacarla? Tocá de nuevo" : "¿Borrarlo? Tocá de nuevo"; return; }
    const ahora = new Date().toISOString();
    await hacer(b, F.tipo === "turno" ? sb.from("agenda_turnos").delete().eq("id", F.id) : F.tipo === "fija" ? sb.from("agenda_fijas").update({ activo: false, updated_at: ahora }).eq("id", F.id) : sb.from("caja_tareas").update({ estado: "archivada", updated_at: ahora }).eq("id", F.id), "Listo");
  }
  const claro = (m) => (/agenda_turnos_adentro/.test(m) ? "Ya figura adentro en otro turno" : m);
  async function hacer(b, q, ok) {
    b.disabled = true;
    try { fail(await q); closeSheet(); F = null; toast(ok); await refrescar(); }
    catch (e) { toast(claro(e.message)); b.disabled = false; }
  }
  // para los botones de la lista: bloquea la fila, guarda y vuelve a cargar
  async function toque(clave, fn, ok) {
    if (!needMe() || A.busy.has(clave)) return;
    A.busy.add(clave); view();
    try { fail(await fn()); if (ok) toast(ok); } catch (e) { toast(claro(e.message)); }
    A.busy.delete(clave); await refrescar();
  }
  function marcar(sid) {
    const ab = adentro(sid), ahora = new Date().toISOString(), T = () => sb.from("agenda_turnos"), n = socio(sid).nombre;
    if (ab) return toque(sid, () => T().update({ salio: ahora }).eq("id", ab.id), `${n} salió ${hora(ahora)}`);
    const plan = turnosDe(A.hoy).find((t) => t.socio_id === sid && !t.entro);
    return toque(sid, () => (plan ? T().update({ entro: ahora }).eq("id", plan.id) : T().insert({ socio_id: sid, dia: A.hoy, entro: ahora })), `${n} entró ${hora(ahora)}`);
  }
  async function copiar(lun, b) {
    const filas = A.turnos.filter((t) => t.dia >= mas(lun, -7) && t.dia < lun && t.de).map((t) => ({ socio_id: t.socio_id, dia: mas(t.dia, 7), de: t.de, a: t.a }));
    if (filas.length) await hacer(b, sb.from("agenda_turnos").insert(filas), "Turnos copiados");
  }

  /* ---------- eventos ---------- */
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b || b.disabled) return;
    const d = b.dataset;
    if (d.agsub !== undefined) return ir(d.agsub);
    if (d.agre !== undefined) return refrescar();
    if (d.agdia) { const antes = rango().join(); A.dia = d.agdia; view(); if (rango().join() !== antes) refrescar(); return; }
    if (d.agmodo) { A.modo = d.agmodo; try { localStorage.setItem("setto-agenda-modo", A.modo); } catch (_) {} view(); return refrescar(); }
    if (d.agmov) {
      const n = +d.agmov;
      if (A.modo === "semana") A.dia = mas(A.dia, 7 * n);
      else { const p = A.dia.slice(0, 8) + "01"; A.dia = n > 0 ? mas(p, 31).slice(0, 8) + "01" : mas(p, -1).slice(0, 8) + "01"; }
      view(); return refrescar();
    }
    if (d.agck) {
      const i = d.agck.indexOf(":"), id = d.agck.slice(0, i), k = d.agck.slice(i + 1), h = A.hechas.find((x) => x.fija_id === id && x.dia === k);
      return toque(id + k, () => (h ? sb.from("agenda_hechas").delete().eq("fija_id", id).eq("dia", k) : sb.from("agenda_hechas").upsert({ fija_id: id, dia: k, hecha_por: S.me, hecha_at: new Date().toISOString() })));
    }
    if (d.agmck) {
      const t = A.tareas.find((x) => x.id === d.agmck); if (!t) return;
      const ahora = new Date().toISOString(), h = t.estado === "hecha";
      return toque(t.id, () => sb.from("caja_tareas").update({ estado: h ? "pendiente" : "hecha", hecha_por: h ? null : S.me, hecha_at: h ? null : ahora, updated_at: ahora }).eq("id", t.id));
    }
    if (d.agmarca) return marcar(d.agmarca);
    if (d.agfija) { const f = A.fijas.find((x) => x.id === d.agfija); return f && fijaSheet(f); }
    if (d.agfnew !== undefined) return fijaSheet(null);
    if (d.agman) { const t = A.tareas.find((x) => x.id === d.agman); return t && manualSheet(t); }
    if (d.agtur) { const t = A.turnos.find((x) => x.id === d.agtur); return t && turnoSheet(t); }
    if (d.agturnew) return turnoSheet(null, d.agturnew);
    if (d.agcopiar) return copiar(d.agcopiar, b);
    if (!F) return;
    if (d.agset) {
      leer(); const i = d.agset.indexOf(":"), c = d.agset.slice(0, i), v = d.agset.slice(i + 1);
      if (c === "todos") F.dias = F.dias.length === 7 ? [] : [1, 2, 3, 4, 5, 6, 7];
      else if (c === "dias") F.dias = F.dias.includes(+v) ? F.dias.filter((x) => x !== +v) : [...F.dias, +v];
      else F[c] = v;
      const y = $("#sheet").scrollTop; F.tipo === "fija" ? drawFija() : drawManual(); $("#sheet").scrollTop = y; return;
    }
    if (d.agok !== undefined) return guardar(b);
    if (d.agquitar !== undefined) return quitar(b);
  });
  document.addEventListener("input", (e) => { if (e.target.id === "agTit") A.nueva.titulo = e.target.value; });
  document.addEventListener("change", (e) => { if (e.target.id === "agPara") A.nueva.asignada = e.target.value; });
  document.addEventListener("submit", async (e) => {
    if (e.target.id !== "agAdd") return;
    e.preventDefault(); if (!needMe()) return;
    const titulo = A.nueva.titulo.trim(), b = e.target.querySelector("button"); if (!titulo) { $("#agTit").focus(); return; }
    b.disabled = true;
    try {
      fail(await sb.from("caja_tareas").insert({ titulo, asignada: A.nueva.asignada, vence: A.dia > A.hoy ? A.dia : A.hoy, creada_por: S.me }));
      A.nueva = { titulo: "", asignada: "Cualquiera" }; toast("Tarea agregada"); await cargar(); L.badges(); view(); $("#agTit").focus();
    } catch (err) { toast(err.message); b.disabled = false; }
  });

  leerHash();
  window.SettoAgenda = {
    view, pendientes, refrescar, tabs, sub, ir, leerHash,
    init() {
      if (window.SettoCargar) window.SettoCargar.init();
      if (/^#agenda\/compras\/voz/.test(location.hash)) { history.replaceState(null, "", "#agenda/compras"); setTimeout(window.SettoCargar.dictar, 0); } // atajo "Anotar compra" del ícono
      refrescar();
      const ch = sb.channel("local-agenda");
      ["agenda_fijas", "agenda_hechas", "agenda_turnos", "caja_tareas"].forEach((table) => ch.on("postgres_changes", { event: "*", schema: "public", table }, recargar));
      ch.subscribe();
      document.addEventListener("visibilitychange", () => { if (!document.hidden) recargar(); });
      // respaldo del tiempo real; al pasar la medianoche, si estaba parado en "hoy", pasa al día nuevo
      setInterval(() => { if (document.hidden) return; const n = hoy(); if (n !== A.hoy && A.dia === A.hoy) A.dia = n; if (S.view === "agenda" || n !== A.hoy) recargar(); }, 60000);
    },
  };
})();
