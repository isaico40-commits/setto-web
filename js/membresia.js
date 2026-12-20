/* Mi membresía: el cliente ve su saldo con el link que le pasa el equipo (membresia.html?m=<token>).
   Lee la función pública membresia_ver (migración 080): solo devuelve esa membresía, sin el celular completo. */
(function () {
  const cfg = window.SETTO_CONFIG || {};
  const box = document.getElementById("mm");
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const TZ = "America/Argentina/Buenos_Aires";
  const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"], MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
  const fecha = (d, largo) => { const [y, m, dd] = String(d).slice(0, 10).split("-").map(Number); const w = DIAS[new Date(Date.UTC(y, m - 1, dd, 12)).getUTCDay()]; return largo ? `${w} ${dd} de ${MESES[m - 1]}` : `${w} ${dd}/${m}`; };
  const cuando = (iso) => new Date(iso).toLocaleString("es-AR", { timeZone: TZ, weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  const head = `<div class="mm-top"><a href="/" aria-label="Ir a Setto"><img src="img/logo.svg" alt="Setto"></a><span class="eyebrow">Mi membresía</span></div>`;
  const nada = (t) => { box.innerHTML = `${head}<div class="mm-card"><h1>${t}</h1><p class="muted">Si te pasaron un link, abrilo de nuevo desde el mensaje. Si sigue sin andar, preguntanos en el local.</p></div>`; };
  const token = new URLSearchParams(location.search).get("m") || "";
  if (!token) return nada("No encontramos tu membresía");
  if (!cfg.supabaseUrl || !window.supabase) return nada("La membresía no está disponible en este momento");
  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);

  async function cargar() {
    const r = await sb.rpc("membresia_ver", { p_token: token });
    if (r.error) return nada("No pudimos cargar tu membresía");
    const m = r.data; if (!m) return nada("No encontramos tu membresía");
    const anulada = m.estado !== "activa", antes = m.hoy < m.desde, vencida = m.hoy > m.hasta;
    const est = anulada ? ["Anulada", true] : vencida ? ["Venció el " + fecha(m.hasta), true] : antes ? ["Arranca el " + fecha(m.desde), false] : ["Activa hasta el " + fecha(m.hasta), false];
    const usos = m.usos || [];
    box.innerHTML = `${head}
      <div class="mm-card">
        <h1>Hola${m.nombre ? " " + esc(m.nombre) : ""}</h1>
        <p class="muted">Membresía <b>${esc(m.plan)}</b> · celular terminado en ${esc(m.tel)}</p>
        <div class="mm-saldo"><b class="num">${m.saldo}</b><span>${m.saldo === 1 ? "combo disponible" : "combos disponibles"}<br>de ${m.combos}</span></div>
        <div class="mm-dots" aria-hidden="true">${Array.from({ length: m.combos }, (_, i) => `<i class="${i < m.saldo ? "on" : ""}"></i>`).join("")}</div>
        <span class="mm-est${est[1] ? " off" : ""}">${esc(est[0])}</span>
      </div>
      ${m.combo ? `<div class="mm-box"><b>Cada combo</b><span>${esc(m.combo)}</span></div>` : ""}
      ${!anulada && !vencida ? `<div class="mm-box"><b>Cómo usarla</b><span>En el local, decinos tu nombre o tu celular y te lo descontamos. Podés usar más de un combo el mismo día.</span>
        <span class="hint">Los combos que no uses antes del ${esc(fecha(m.hasta, true))} vencen.</span></div>` : ""}
      ${m.siguiente ? `<div class="mm-box"><b>Ya renovaste</b><span>Tu próxima membresía ${esc(m.siguiente.plan)} (${m.siguiente.combos} combos) arranca el ${esc(fecha(m.siguiente.desde, true))}.</span><a class="btnl" href="membresia.html?m=${encodeURIComponent(m.siguiente.token)}">Ver la próxima</a></div>` : ""}
      <div class="mm-card"><h2 style="font-size:1.3rem">Lo que usaste</h2>
        ${usos.length ? `<ul>${usos.map((u) => `<li><span>${esc(cuando(u.at))}</span><b>${u.cantidad} combo${u.cantidad === 1 ? "" : "s"}${u.canal === "envio" ? " · envío" : ""}</b></li>`).join("")}</ul>` : `<p class="muted">Todavía no usaste ningún combo.</p>`}</div>
      <p class="hint">Guardá esta página: en el celu, desde el menú del navegador, “Agregar a pantalla de inicio”.</p>`;
  }
  cargar();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) cargar(); });
})();
