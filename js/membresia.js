/* Mi membresía: el cliente ve su saldo y pide sus combos con envío, con el link que le pasa el equipo (membresia.html?m=<token>).
   Usa las funciones públicas de las migraciones 080 y 081 (membresia_ver, membresia_mis_datos, membresia_pedir, membresia_cancelar):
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
  const token = new URLSearchParams(location.search).get("m") || "";
  if (!token) return nada("No encontramos tu membresía");
  if (!cfg.supabaseUrl || !window.supabase) return nada("La membresía no está disponible en este momento");
  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
  const clean = (m) => String(m || "").replace(/^.*?ERROR:\s*/, "").replace(/\s*CONTEXT:.*$/s, "");

  let M = null; // lo que devuelve membresia_ver
  const P = { dia: null, hora: null, cant: 1, bebida: "", nota: "", editDir: false, sending: false };
  let toastT;
  function toast(t) { let el = document.getElementById("mmToast"); if (!el) { el = document.createElement("div"); el.id = "mmToast"; el.className = "mm-toast"; el.setAttribute("role", "status"); document.body.appendChild(el); } el.textContent = t; el.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove("on"), 3200); }

  async function cargar() {
    const r = await sb.rpc("membresia_ver", { p_token: token });
    if (r.error) return nada("No pudimos cargar tu membresía");
    if (!r.data) return nada("No encontramos tu membresía");
    M = r.data; dibujar();
  }
  async function llamar(fn, args, ok) {
    P.sending = true; dibujar();
    const r = await sb.rpc(fn, Object.assign({ p_token: token }, args));
    P.sending = false;
    if (r.error) { toast(clean(r.error.message)); dibujar(); return false; }
    M = r.data; if (ok) toast(ok); dibujar(); return true;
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
    return `<div class="mm-card mm-ped"><h2>${M.direccion ? "Cambiar dirección" : "¿A dónde te lo llevamos?"}</h2>
      <label class="mm-f">Dirección<input id="mmDir" maxlength="120" autocomplete="street-address" placeholder="Calle, número y local u oficina" value="${esc(M.direccion || "")}"></label>
      ${e.zona ? `<p class="hint">Envíos: ${esc(e.zona)}.</p>` : ""}
      <label class="mm-f">Tu horario habitual (opcional)<select id="mmHor">${horariosOpts(M.horario || "")}</select></label>
      <p class="hint">Con tu horario habitual te dejamos ese turno elegido cada vez que pidas.</p>
      <div class="mm-acts"><button class="mm-btn" data-guardar ${P.sending ? "disabled" : ""}>Guardar</button>${M.direccion ? `<button class="mm-link" data-nodir>Cancelar</button>` : ""}</div></div>`;
  }
  function pedirHtml() {
    const dias = M.dias || [];
    if (!dias.length) return `<div class="mm-box"><b>Pedir con envío</b><span>No hay horarios disponibles por ahora${M.envios && M.envios.desde ? ` (los envíos son de ${esc(M.envios.desde)} a ${esc(M.envios.hasta)})` : ""}. Podés usar tu combo en el local.</span></div>`;
    const abiertas = horasDelDia().filter((f) => f.abierta); // solo turnos que todavía no pasaron
    const listo = P.dia && P.hora && P.bebida && P.cant <= M.saldo;
    return `<div class="mm-card mm-ped"><h2>Pedí con envío</h2>
      <p class="mm-dir">Te lo llevamos a <b>${esc(M.direccion)}</b> <button class="mm-link" data-editdir>Cambiar</button></p>
      <div class="mm-g"><span class="eyebrow">Día</span><div class="mm-chips">${hoyChip()}${dias.map((d) => `<button data-dia="${d.dia}" aria-pressed="${d.dia === P.dia}">${esc(diaCorto(d.dia))}</button>`).join("")}</div></div>
      <label class="mm-f mm-hora"><span class="eyebrow">Horario</span>${abiertas.length ? `<select id="mmHora">${abiertas.map((f) => { const ok = f.libre >= P.cant; return `<option value="${f.hora}" ${f.hora === P.hora ? "selected" : ""} ${ok ? "" : "disabled"}>${f.hora} a ${masQuince(f.hora)}${ok ? "" : " · lleno"}${f.hora === M.horario ? " · tu horario" : ""}</option>`; }).join("")}</select>` : `<p class="muted">No quedan horarios para este día.</p>`}</label>
      <div class="mm-g"><span class="eyebrow">Bebida</span><div class="mm-chips">${(M.bebidas || []).map((b) => `<button data-beb="${esc(b)}" aria-pressed="${b === P.bebida}">${esc(b)}</button>`).join("")}</div></div>
      <div class="mm-g mm-row"><span class="eyebrow">Cantidad</span><div class="mm-step"><button data-cant="-1" ${P.cant <= 1 ? "disabled" : ""} aria-label="Uno menos">−</button><b class="num">${P.cant}</b><button data-cant="1" ${P.cant >= M.saldo ? "disabled" : ""} aria-label="Uno más">+</button></div></div>
      <label class="mm-f">Nota (opcional)<input id="mmNota" maxlength="140" placeholder="Ej.: sin azúcar, tocar timbre 2B" value="${esc(P.nota)}"></label>
      <button class="mm-btn big" data-pedir ${listo && !P.sending ? "" : "disabled"}>${P.sending ? "Pidiendo…" : !P.bebida ? "Elegí la bebida" : `Pedir ${P.cant} combo${P.cant === 1 ? "" : "s"}${P.hora ? " · " + diaTxt(P.dia, M.hoy).toLowerCase() + " " + P.hora : ""}`}</button>
      <p class="hint">Se descuenta${P.cant === 1 ? "" : "n"} de tu saldo al pedir. Podés cancelar hasta ${M.envios.cancelar} min antes del horario y ${P.cant === 1 ? "vuelve" : "vuelven"} a tu saldo.</p></div>`;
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
      ${puedeEnvio ? (!m.direccion || P.editDir ? datosHtml() : pedirHtml()) : ""}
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
    if (d.editdir !== undefined) { P.editDir = true; return dibujar(); }
    if (d.nodir !== undefined) { P.editDir = false; return dibujar(); }
    if (d.guardar !== undefined) {
      const dir = (document.getElementById("mmDir") || {}).value || "", hor = (document.getElementById("mmHor") || {}).value || "";
      if (dir.trim().length < 5) { toast("Escribí la dirección completa (calle y número)"); return document.getElementById("mmDir").focus(); }
      if (await llamar("membresia_mis_datos", { p_direccion: dir, p_horario: hor || null }, "Dirección guardada")) { P.editDir = false; P.hora = null; dibujar(); }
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

  cargar();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) cargar(); });
  setInterval(() => { if (!document.hidden && !P.sending) cargar(); }, 60000); // franjas que cierran y pedidos entregados
})();
