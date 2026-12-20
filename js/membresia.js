/* Mi membresía: el cliente ve su saldo y pide sus combos con envío, con el link que le pasa el equipo (membresia.html?m=<token>).
   Usa las funciones públicas de las migraciones 080, 081 y 082 (membresia_ver, membresia_mis_datos, membresia_pedir, membresia_cancelar,
   membresia_responder, membresia_push_suscribir/desuscribir):
   solo tocan esa membresía, sin el celular completo ni datos de otros. */
(function () {
  const cfg = window.SETTO_CONFIG || {};
  const box = document.getElementById("mm");
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const TZ = "America/Argentina/Buenos_Aires";
  const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"], MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
  const ymd = (d) => String(d).slice(0, 10).split("-").map(Number);
  const fecha = (d, largo) => { const [y, m, dd] = ymd(d); const w = DIAS[new Date(Date.UTC(y, m - 1, dd, 12)).getUTCDay()]; return largo ? `${w} ${dd} de ${MESES[m - 1]}` : `${w} ${dd}/${m}`; };
  const cuando = (iso) => new Date(iso).toLocaleString("es-AR", { timeZone: TZ, weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  const diaTxt = (d, hoy) => { const dif = Math.round((Date.UTC(...ymd(d).map((v, i) => (i === 1 ? v - 1 : v))) - Date.UTC(...ymd(hoy).map((v, i) => (i === 1 ? v - 1 : v)))) / 864e5); return dif === 0 ? "Hoy" : dif === 1 ? "Mañana" : fecha(d); };
  const head = `<div class="mm-top"><a href="/" aria-label="Ir a Setto"><img src="img/logo.svg" alt="Setto"></a><span class="eyebrow">Mi membresía</span></div>`;
  const nada = (t) => { box.innerHTML = `${head}<div class="mm-card"><h1>${t}</h1><p class="muted">Si te pasaron un link, abrilo de nuevo desde el mensaje. Si sigue sin andar, preguntanos en el local.</p></div>`; };
  const qs = new URLSearchParams(location.search);
  let token = qs.get("m") || "";
  // el ícono de inicio puede abrir la página sin el link: usamos el último guardado en este celu
  try { if (token) localStorage.setItem("setto-mm", token); else token = localStorage.getItem("setto-mm") || ""; } catch (_) {}
  const diaAviso = qs.get("dia"); // vino desde el aviso del día
  if (!token) return nada("No encontramos tu membresía");
  if (!cfg.supabaseUrl || !window.supabase) return nada("La membresía no está disponible en este momento");
  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
  const clean = (m) => String(m || "").replace(/^.*?ERROR:\s*/, "").replace(/\s*CONTEXT:.*$/s, "");

  let M = null; // lo que devuelve membresia_ver
  let WA = ""; // WhatsApp de Setto (settings.whatsapp), para pedir la renovación
  const P = { dia: null, hora: null, cant: 1, bebida: "", nota: "", editDir: false, sending: false, qBeb: "", qOtra: false, iosAyuda: false };
  let toastT;
  function toast(t) { let el = document.getElementById("mmToast"); if (!el) { el = document.createElement("div"); el.id = "mmToast"; el.className = "mm-toast"; el.setAttribute("role", "status"); document.body.appendChild(el); } el.textContent = t; el.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove("on"), 3200); }

  async function cargar() {
    const r = await sb.rpc("membresia_ver", { p_token: token });
    if (r.error) return nada("No pudimos cargar tu membresía");
    if (!r.data) return nada("No encontramos tu membresía");
    M = r.data;
    // link viejo sin combos (o vencido) y la renovación ya arrancó: pasamos a la nueva y la dejamos guardada
    const sg = M.siguiente;
    if (sg && sg.token && sg.desde <= M.hoy && (M.saldo <= 0 || M.hoy > M.hasta) && sg.token !== token) {
      token = sg.token; try { localStorage.setItem("setto-mm", token); } catch (_) {}
      if (qs.get("m")) history.replaceState(null, "", "membresia.html?m=" + encodeURIComponent(token));
      return cargar();
    }
    if (!WA) { try { const w = await sb.from("settings").select("value").eq("key", "whatsapp").maybeSingle(); WA = String((w.data && w.data.value) || "").replace(/\D/g, ""); } catch (_) {} }
    dibujar();
  }
  // Por renovar: le quedan 2 o menos, vence en 2 días o menos, o ya terminó (y no tiene otra cargada)
  function renovarHtml(m, anulada, vencida) {
    if (anulada || m.siguiente) return "";
    const dias = Math.round((Date.parse(m.hasta + "T12:00:00Z") - Date.parse(m.hoy + "T12:00:00Z")) / 864e5);
    const fin = vencida || m.saldo <= 0;
    if (!fin && m.saldo > 2 && dias > 2) return "";
    const tit = fin ? "Se terminó tu membresía" : m.saldo <= 2 ? `Te ${m.saldo === 1 ? "queda 1 combo" : "quedan 2 combos"}` : dias === 0 ? "Tu membresía vence hoy" : dias === 1 ? "Tu membresía vence mañana" : `Tu membresía vence el ${fecha(m.hasta)}`;
    const txt = fin ? "¿Seguimos? Escribinos y te la renovamos." : "Escribinos y te la renovamos. La nueva arranca cuando termine esta, así no perdés ningún combo.";
    const msg = `Hola! Soy ${m.nombre || ""}, quiero renovar mi membresía ${m.plan} de Setto (celular terminado en ${m.tel}).`.replace(/\s+/g, " ");
    return `<div class="mm-card mm-ren"><h2>${esc(tit)}</h2><p>${esc(txt)}</p>
      ${WA ? `<a class="mm-btn" href="https://wa.me/${WA}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">Renovar por WhatsApp</a>` : ""}
      <p class="muted">${WA ? "O pedila cuando pases por el local." : "Pedila cuando pases por el local."}</p></div>`;
  }
  async function llamar(fn, args, ok) {
    P.sending = true; dibujar();
    const r = await sb.rpc(fn, Object.assign({ p_token: token }, args));
    P.sending = false;
    if (r.error) { toast(clean(r.error.message)); dibujar(); return false; }
    M = r.data; if (ok || M.mensaje) toast(M.mensaje || ok); dibujar(); return true;
  }

  // ---------- pedir con envío ----------
  function horasDelDia() { const d = (M.dias || []).find((x) => x.dia === P.dia); return d ? d.franjas : []; }
  function elegirPorDefecto() {
    const dias = M.dias || [];
    if (!dias.some((d) => d.dia === P.dia)) P.dia = dias.length ? dias[0].dia : null;
    const fr = horasDelDia(), ok = (f) => f.abierta && f.libre >= P.cant;
    if (!fr.some((f) => f.hora === P.hora && ok(f))) {
      const hab = M.horario && fr.find((f) => f.hora === M.horario && ok(f));
      P.hora = hab ? hab.hora : (fr.find(ok) || {}).hora || null;
    }
    P.cant = Math.max(1, Math.min(P.cant, M.saldo || 1));
    if (!P.bebida) { try { P.bebida = localStorage.getItem("setto-mm-bebida") || ""; } catch (_) {} }
  }
  const masQuince = (h) => { const [a, b] = h.split(":").map(Number), t = a * 60 + b + 15; return `${String(Math.floor(t / 60) % 24).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`; };
  const DSEM = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
  function diaCorto(d) { const t = diaTxt(d, M.hoy); if (t === "Hoy" || t === "Mañana") return t; const [y, m, dd] = ymd(d); return `${DSEM[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()]} ${dd}/${m}`; }
  // "Hoy" siempre visible: si hoy no se puede pedir, aparece apagado con el motivo
  function hoyChip() {
    if ((M.dias || []).some((d) => d.dia === M.hoy)) return "";
    const [y, m, dd] = ymd(M.hoy), iso = new Date(Date.UTC(y, m - 1, dd)).getUTCDay() || 7;
    const sinEnvios = !((M.envios && M.envios.dias_semana) || [1, 2, 3, 4, 5]).map(Number).includes(iso);
    return `<button disabled title="${sinEnvios ? "Hoy no hay envíos" : "Ya no quedan horarios hoy"}">Hoy<small>${sinEnvios ? "sin envíos" : "cerrado"}</small></button>`;
  }
  function horariosOpts(sel) {
    const e = M.envios || {}, [h1, m1] = String(e.desde || "09:00").split(":").map(Number), [h2, m2] = String(e.hasta || "18:00").split(":").map(Number);
    const out = []; for (let t = h1 * 60 + m1; t + 15 <= h2 * 60 + m2; t += 15) out.push(`${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`);
    return `<option value="">Sin horario fijo</option>` + out.map((h) => `<option ${h === sel ? "selected" : ""}>${h}</option>`).join("");
  }
  function datosHtml() {
    const e = M.envios || {};
    return `<div class="mm-card mm-ped"><h2>${M.direccion ? "Cambiar pedido habitual" : "¿A dónde te lo llevamos?"}</h2>
      <label class="mm-f">Dirección<input id="mmDir" maxlength="120" autocomplete="street-address" placeholder="Calle, número y local u oficina" value="${esc(M.direccion || "")}"></label>
      ${e.zona ? `<p class="hint">Envíos: ${esc(e.zona)}.</p>` : ""}
      <label class="mm-f">Tu horario habitual (opcional)<select id="mmHor">${horariosOpts(M.horario || "")}</select></label>
      <p class="hint">Con tu horario habitual te avisamos 30 min antes para confirmar tu café, y te dejamos ese turno elegido cada vez que pidas.</p>
      <label class="mm-f">Tu bebida de siempre<select id="mmBeb">${(M.bebidas || []).map((b) => `<option ${b === M.bebida ? "selected" : ""}>${esc(b)}</option>`).join("")}</select></label>
      <div class="mm-acts"><button class="mm-btn" data-guardar ${P.sending ? "disabled" : ""}>Guardar</button>${M.direccion ? `<button class="mm-link" data-nodir>Cancelar</button>` : ""}</div></div>`;
  }
  function pedirHtml() {
    const dias = M.dias || [];
    if (!dias.length) return `<div class="mm-box"><b>Usá un combo para pedir</b><span>No hay horarios disponibles por ahora${M.envios && M.envios.desde ? ` (los envíos son de ${esc(M.envios.desde)} a ${esc(M.envios.hasta)})` : ""}. Podés usar tu combo en el local.</span></div>`;
    const abiertas = horasDelDia().filter((f) => f.abierta); // solo turnos que todavía no pasaron
    const listo = P.dia && P.hora && P.bebida && P.cant <= M.saldo;
    return `<div class="mm-card mm-ped"><h2>Usá un combo para pedir</h2>
      <p class="mm-dir">Un pedido aparte de tu habitual, para el día y horario que quieras. Te lo llevamos a <b>${esc(M.direccion)}</b>.</p>
      <div class="mm-g"><span class="eyebrow">Día</span><div class="mm-chips">${hoyChip()}${dias.map((d) => `<button data-dia="${d.dia}" aria-pressed="${d.dia === P.dia}">${esc(diaCorto(d.dia))}</button>`).join("")}</div></div>
      <label class="mm-f mm-hora"><span class="eyebrow">Horario</span>${abiertas.length ? `<select id="mmHora">${abiertas.map((f) => { const ok = f.libre >= P.cant; return `<option value="${f.hora}" ${f.hora === P.hora ? "selected" : ""} ${ok ? "" : "disabled"}>${f.hora} a ${masQuince(f.hora)}${ok ? "" : " · lleno"}${f.hora === M.horario ? " · tu horario" : ""}</option>`; }).join("")}</select>` : `<p class="muted">No quedan horarios para este día.</p>`}</label>
      <div class="mm-g"><span class="eyebrow">Bebida</span><div class="mm-chips">${(M.bebidas || []).map((b) => `<button data-beb="${esc(b)}" aria-pressed="${b === P.bebida}">${esc(b)}</button>`).join("")}</div></div>
      <div class="mm-g mm-row"><span class="eyebrow">Cantidad</span><div class="mm-step"><button data-cant="-1" ${P.cant <= 1 ? "disabled" : ""} aria-label="Uno menos">−</button><b class="num">${P.cant}</b><button data-cant="1" ${P.cant >= M.saldo ? "disabled" : ""} aria-label="Uno más">+</button></div></div>
      <label class="mm-f">Nota (opcional)<input id="mmNota" maxlength="140" placeholder="Ej.: sin azúcar, tocar timbre 2B" value="${esc(P.nota)}"></label>
      <button class="mm-btn big" data-pedir ${listo && !P.sending ? "" : "disabled"}>${P.sending ? "Pidiendo…" : !P.bebida ? "Elegí la bebida" : `Pedir ${P.cant} combo${P.cant === 1 ? "" : "s"}${P.hora ? " · " + diaTxt(P.dia, M.hoy).toLowerCase() + " " + P.hora : ""}`}</button>
      <p class="hint">Se descuenta${P.cant === 1 ? "" : "n"} de tu saldo al pedir. Podés cancelar hasta ${M.envios.cancelar} min antes del horario y ${P.cant === 1 ? "vuelve" : "vuelven"} a tu saldo.</p></div>`;
  }
  // la pregunta del día: lo mismo que el aviso, para responder desde la página
  function preguntaHtml() {
    const q = M.pregunta; if (!q) return "";
    const beb = P.qBeb || q.bebida;
    return `<div class="mm-card mm-q" id="mmQ"><h2>¿Querés tu café de hoy?</h2>
      <p>Te llevamos un <b>${esc(beb)} + medialuna</b> a las <b>${esc(q.hora)}</b> a ${esc(M.direccion || "tu dirección")}.
        ${P.qOtra ? "" : `<button class="mm-link" data-qotra>Otra bebida</button>`}</p>
      ${P.qOtra ? `<div class="mm-chips">${(M.bebidas || []).map((b) => `<button data-qbeb="${esc(b)}" aria-pressed="${b === beb}">${esc(b)}</button>`).join("")}</div>` : ""}
      <div class="mm-acts"><button class="mm-btn" data-resp="si" ${P.sending ? "disabled" : ""}>Sí, traelo</button><button class="mm-btn ghost" data-resp="no" ${P.sending ? "disabled" : ""}>Hoy no</button></div>
      <p class="hint">Se descuenta 1 combo. Podés cancelarlo hasta ${M.envios.cancelar} min antes.</p></div>`;
  }
  // avisos push en este dispositivo
  const esIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const instalada = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const pushOk = () => !!cfg.vapidPublicKey && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const claveVapid = (k) => { const b = atob((k + "=".repeat((4 - (k.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
  let pushSub = null; // suscripción de este navegador, si hay
  async function leerPush() {
    if (!pushOk() || Notification.permission !== "granted") return;
    try { const reg = await navigator.serviceWorker.getRegistration("/sw.js"); pushSub = reg ? await reg.pushManager.getSubscription() : null; } catch (_) { pushSub = null; }
    try { pushSub = pushSub && localStorage.getItem("setto-mm-push") === pushSub.endpoint ? pushSub : null; } catch (_) {}
    dibujar();
  }
  // aviso diario: va dentro de "Tu pedido habitual"
  function avisosHtml() {
    const fila = (t, extra = "") => `<div class="mm-av">${t}${extra}</div>`;
    if (!M.horario) return fila(`<span>Elegí un horario habitual y te avisamos 30 min antes para confirmar tu café.</span>`);
    if (!pushOk()) {
      if (!esIOS || instalada) return "";
      return fila(P.iosAyuda ? `<span>En iPhone: tocá <b>Compartir</b> en Safari, elegí <b>Agregar a inicio</b> y abrí Setto desde ese ícono. Ahí activás el aviso (iOS 16.4 o más nuevo).</span>` : `<span>Para recibir el aviso en iPhone necesitás agregar esta página a tu inicio.</span>`, P.iosAyuda ? "" : `<button class="mm-link" data-iosayuda>Cómo hacerlo</button>`);
    }
    if (Notification.permission === "denied") return fila(`<span>🔕 Bloqueaste las notificaciones de Setto. Activalas en los ajustes del navegador para recibir el aviso.</span>`);
    if (pushSub) return fila(`<span>🔔 Aviso a las <b>${esc(menosMedia(M.horario))}</b> para confirmar con un toque.</span>`, `<button class="mm-link" data-pushoff>Desactivar</button>`);
    return fila(`<span>Te avisamos a las <b>${esc(menosMedia(M.horario))}</b> y confirmás con un toque. Sin respuesta, no se prepara nada.</span>`, `<button class="mm-btn" data-pushon ${P.sending ? "disabled" : ""}>🔔 Activar aviso</button>`);
  }
  function habitualHtml() {
    return `<div class="mm-card mm-hab"><h2>Tu pedido habitual</h2>
      <dl class="mm-dl">
        <div><dt>Dirección</dt><dd>${esc(M.direccion)}</dd></div>
        <div><dt>Horario</dt><dd>${M.horario ? `${esc(M.horario)} a ${esc(masQuince(M.horario))}` : `<span class="muted">Sin horario fijo</span>`}</dd></div>
        <div><dt>Bebida</dt><dd>${esc(M.bebida || "Cortado")} + medialuna</dd></div>
      </dl>
      ${avisosHtml()}
      <button class="mm-btn ghost" data-editdir>Cambiar pedido habitual</button></div>`;
  }
  const menosMedia = (h) => { const [a, b] = String(h).split(":").map(Number), t = (a * 60 + b - 30 + 1440) % 1440; return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`; };
  async function activarPush() {
    P.sending = true; dibujar();
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") throw new Error(perm === "denied" ? "Bloqueaste las notificaciones" : "Sin permiso no podemos avisarte");
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: claveVapid(cfg.vapidPublicKey) }));
      const j = sub.toJSON();
      const r = await sb.rpc("membresia_push_suscribir", { p_token: token, p_endpoint: sub.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
      if (r.error) throw new Error(clean(r.error.message));
      try { localStorage.setItem("setto-mm-push", sub.endpoint); } catch (_) {}
      pushSub = sub; toast("Listo: te avisamos antes de tu horario");
    } catch (ex) { toast(ex.message || "No pudimos activar los avisos"); }
    P.sending = false; dibujar();
  }
  async function desactivarPush() {
    if (!pushSub) return;
    await sb.rpc("membresia_push_desuscribir", { p_token: token, p_endpoint: pushSub.endpoint });
    try { localStorage.removeItem("setto-mm-push"); } catch (_) {}
    pushSub = null; toast("Avisos desactivados en este celu"); dibujar();
  }
  function pedidosHtml() {
    const ps = M.pedidos || []; if (!ps.length) return "";
    const est = { pendiente: "En camino a la hora", entregado: "Entregado ✓", cancelado: "Cancelado" };
    return `<div class="mm-card"><h2>Tus pedidos</h2><ul class="mm-peds">${ps.map((p) => `<li class="e-${p.estado}">
        <div><b>${esc(diaTxt(p.dia, M.hoy))} · ${esc(p.hora)}</b><span>${p.cantidad} × ${esc(p.bebida)} + medialuna${p.nota ? ` · “${esc(p.nota)}”` : ""}</span></div>
        <div class="mm-pe"><span>${p.estado === "pendiente" ? "Pedido" : est[p.estado]}</span>${p.cancelable ? `<button class="mm-link" data-cancel="${p.id}">Cancelar</button>` : ""}</div></li>`).join("")}</ul></div>`;
  }

  function dibujar() {
    const m = M; if (!m) return;
    const anulada = m.estado !== "activa", antes = m.hoy < m.desde, vencida = m.hoy > m.hasta;
    const est = anulada ? ["Anulada", true] : vencida ? ["Venció el " + fecha(m.hasta), true] : antes ? ["Arranca el " + fecha(m.desde), false] : ["Activa hasta el " + fecha(m.hasta), false];
    const usos = m.usos || [], puedeEnvio = !anulada && !vencida && m.saldo > 0 && m.envios && m.envios.activo;
    if (puedeEnvio) elegirPorDefecto();
    const foco = document.activeElement && document.activeElement.id, pos = foco && document.activeElement.selectionStart;
    box.innerHTML = `${head}
      <div class="mm-card">
        <h1>Hola${m.nombre ? " " + esc(m.nombre) : ""}</h1>
        <p class="muted">Membresía <b>${esc(m.plan)}</b> · celular terminado en ${esc(m.tel)}</p>
        <div class="mm-saldo"><b class="num">${m.saldo}</b><span>${m.saldo === 1 ? "combo disponible" : "combos disponibles"}<br>de ${m.combos}</span></div>
        <div class="mm-dots" aria-hidden="true">${Array.from({ length: m.combos }, (_, i) => `<i class="${i < m.saldo ? "on" : ""}"></i>`).join("")}</div>
        <span class="mm-est${est[1] ? " off" : ""}">${esc(est[0])}</span>
      </div>
      ${renovarHtml(m, anulada, vencida)}
      ${puedeEnvio ? (!m.direccion || P.editDir ? datosHtml() : habitualHtml() + preguntaHtml() + pedirHtml()) : ""}
      ${pedidosHtml()}
      ${m.combo ? `<div class="mm-box"><b>Cada combo</b><span>${esc(m.combo)}</span></div>` : ""}
      ${!anulada && !vencida ? `<div class="mm-box"><span>Podés pasar por el local a retirar tu promo.</span></div>` : ""}
      ${m.siguiente ? `<div class="mm-box"><b>Ya renovaste</b><span>Tu próxima membresía ${esc(m.siguiente.plan)} (${m.siguiente.combos} combos) arranca el ${esc(fecha(m.siguiente.desde, true))}.</span><a class="btnl" href="membresia.html?m=${encodeURIComponent(m.siguiente.token)}">Ver la próxima</a></div>` : ""}
      <div class="mm-card"><h2>Lo que usaste</h2>
        ${usos.length ? `<ul>${usos.map((u) => `<li><span>${esc(cuando(u.at))}</span><b>${u.cantidad} combo${u.cantidad === 1 ? "" : "s"}${u.canal === "envio" ? " · envío" : ""}</b></li>`).join("")}</ul>` : `<p class="muted">Todavía no usaste ningún combo.</p>`}</div>
      <p class="hint">Guardá esta página: en el celu, desde el menú del navegador, “Agregar a pantalla de inicio”.</p>`;
    if (foco) { const el = document.getElementById(foco); if (el) { el.focus(); try { if (pos != null) el.setSelectionRange(pos, pos); } catch (_) {} } }
  }

  document.addEventListener("input", (e) => { if (e.target.id === "mmNota") P.nota = e.target.value; });
  document.addEventListener("change", (e) => { if (e.target.id === "mmHora") { P.hora = e.target.value; dibujar(); } });
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b || b.disabled || !M) return;
    const d = b.dataset;
    if (d.dia) { P.dia = d.dia; P.hora = null; return dibujar(); }
    if (d.hora) { P.hora = d.hora; return dibujar(); }
    if (d.beb) { P.bebida = d.beb; try { localStorage.setItem("setto-mm-bebida", d.beb); } catch (_) {} return dibujar(); }
    if (d.cant) { P.cant = Math.max(1, Math.min(M.saldo, P.cant + +d.cant)); return dibujar(); }
    if (d.editdir !== undefined) { P.editDir = true; dibujar(); return window.scrollTo({ top: 0, behavior: "smooth" }); }
    if (d.qotra !== undefined) { P.qOtra = true; return dibujar(); }
    if (d.qbeb) { P.qBeb = d.qbeb; return dibujar(); }
    if (d.resp) { if (await llamar("membresia_responder", { p_dia: M.pregunta.dia, p_respuesta: d.resp, p_bebida: d.resp === "si" ? P.qBeb || null : null })) { P.qOtra = false; P.qBeb = ""; } return; }
    if (d.pushon !== undefined) return activarPush();
    if (d.pushoff !== undefined) return desactivarPush();
    if (d.iosayuda !== undefined) { P.iosAyuda = true; return dibujar(); }
    if (d.nodir !== undefined) { P.editDir = false; return dibujar(); }
    if (d.guardar !== undefined) {
      const dir = (document.getElementById("mmDir") || {}).value || "", hor = (document.getElementById("mmHor") || {}).value || "", beb = (document.getElementById("mmBeb") || {}).value || "";
      if (dir.trim().length < 5) { toast("Escribí la dirección completa (calle y número)"); return document.getElementById("mmDir").focus(); }
      if (await llamar("membresia_mis_datos", { p_direccion: dir, p_horario: hor || null, p_bebida: beb || null }, "Datos guardados")) { P.editDir = false; P.hora = null; dibujar(); }
      return;
    }
    if (d.pedir !== undefined) {
      const txt = `${P.cant} combo${P.cant === 1 ? "" : "s"} ${diaTxt(P.dia, M.hoy).toLowerCase()} a las ${P.hora}`;
      if (await llamar("membresia_pedir", { p_dia: P.dia, p_hora: P.hora, p_cantidad: P.cant, p_bebida: P.bebida, p_nota: P.nota || null }, `Listo: ${txt}. Te lo llevamos.`)) { P.nota = ""; P.cant = 1; dibujar(); }
      return;
    }
    if (d.cancel) {
      if (!b.dataset.armed) { b.dataset.armed = "1"; b.textContent = "¿Cancelar? Tocá de nuevo"; return; }
      await llamar("membresia_cancelar", { p_pedido: d.cancel }, "Pedido cancelado: el combo volvió a tu saldo");
    }
  });

  cargar().then(() => { leerPush(); const q = document.getElementById("mmQ"); if (diaAviso && q) q.scrollIntoView({ block: "center" }); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) cargar(); });
  setInterval(() => { if (!document.hidden && !P.sending) cargar(); }, 60000); // franjas que cierran y pedidos entregados
})();
