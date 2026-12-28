/* Panel del equipo de Setto: pedidos, Club, carta y ajustes */
(function () {
  const API = window.SettoAPI;
  const $ = (s, r = document) => r.querySelector(s);
  const app = $("#app");
  const money = (n) => (Number(n) < 0 ? "−$" : "$") + Math.abs(Number(n || 0)).toLocaleString("es-AR");
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  // Portada: a dónde puede llevar cada botón y los botones que tenían las slides antes de poder elegirlos (igual que en site.js)
  const HERO_LINKS = [["#sets", "Sets (armar pedido)"], ["#carta", "Carta"], ["#especial", "Edición especial"], ["#club", "Setto Club"], ["/gift-cards", "Gift cards"], ["#apps", "Pedir por apps"]];
  const heroBotones = (x) => Array.isArray(x.botones) ? x.botones.filter((b) => b && b.texto)
    : x.tipo === "media" ? (x.boton ? [{ texto: x.boton, link: x.link || "#sets", estilo: "principal" }] : [])
    : (x.img || x.titulo) ? [{ texto: "Armar mi pedido", link: "#sets", estilo: "principal" }, { texto: "Pedir por apps", link: "#apps", estilo: "secundario" }] : [];
  const pretty = API.prettyPhone;
  let toastT;
  const toast = (m) => { const t = $("#toast"); t.textContent = m; t.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), 2600); };
  const ago = (iso) => {
    const d = new Date(iso), m = Math.round((Date.now() - d) / 60000);
    const hh = d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false });
    if (m < 1) return "recién · " + hh; if (m < 60) return `hace ${m} min · ${hh}`;
    if (m < 1440) return `hace ${Math.round(m / 60)} h · ${hh}`;
    return d.toLocaleDateString("es-AR", { day: "numeric", month: "short" }) + " · " + hh;
  };

  const P = { falta: {}, user: null, view: "pedidos", sub: "pendiente", q: "", fil: {}, settings: {}, products: [], orders: [], pendCount: 0, drafts: {}, confirm: {}, client: null, cancelArm: null };

  /* =================== LOGIN =================== */
  function drawLogin(msg) {
    app.innerHTML = `<div class="loginwrap"><form class="loginbox" id="login">
      <img class="l" src="img/logo.svg" alt="Setto">
      <h1 class="ph1">Panel del equipo</h1>
      ${API.DEMO ? `<p class="note-demo">Modo demo: todavía no cargaste las claves de Supabase en <b>js/config.js</b>. Entrás sin usuario y los datos quedan en este navegador.</p>`
        : `<label class="f" for="lEmail">Email<input id="lEmail" type="email" autocomplete="username" required></label>
           <label class="f" for="lPass">Contraseña<input id="lPass" type="password" autocomplete="current-password" required></label>`}
      ${msg ? `<p class="err">${esc(msg)}</p>` : ""}
      <button class="btn solid big" type="submit">${API.DEMO ? "Entrar en modo demo" : "Entrar"}</button>
    </form></div>`;
    $("#login").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        P.user = await API.signIn(API.DEMO ? "" : $("#lEmail").value.trim(), API.DEMO ? "" : $("#lPass").value);
        await afterLogin();
      } catch (err) { drawLogin(err.message === "Invalid login credentials" ? "Email o contraseña incorrectos." : err.message); }
    });
  }
  async function afterLogin() {
    if (!(await API.isStaff())) {
      app.innerHTML = `<div class="loginwrap"><div class="loginbox"><h1 class="ph1">Usuario sin permiso</h1><p>Tu usuario existe pero no está habilitado como equipo de Setto. Pedile a Isa que lo agregue (ver README, paso 4).</p><button class="btn" id="logout">Salir</button></div></div>`;
      return;
    }
    leerHash();
    await loadBase(); drawShell(); go(P.view); avisosInit();
    window.addEventListener("hashchange", () => {
      const v = P.view, a = P.ajSec, sucio = v === "ajustes" && ajSucio();
      if (!leerHash()) return;
      if (sucio && !confirm("Tenés cambios sin guardar. ¿Salir igual y perderlos?")) { P.view = v; P.ajSec = a; marcarHash(); return; }
      go(P.view, true);
    });
    API.listReviews().then((l) => { P.reviews = l; contarResenas(); }).catch(() => {});
    API.listGiftcards().then((l) => { P.gifts = l; contarGift(); }).catch(() => {});
    API.onOrders(() => { refreshOrders(true); });
    setInterval(() => refreshOrders(false), 30000);
  }
  async function loadBase() { const { settings, products } = await API.loadAll(); P.settings = settings; P.products = products; }

  /* =================== ESTRUCTURA =================== */
  const VISTAS = ["pedidos", "dashboard", "club", "campanas", "carta", "resenas", "gift", "ajustes"]; // también sirven como #hash (lo usan los avisos push)
  // #vista, #ajustes/seccion o #pedidos/estado/codigo (lo usa la caja para abrir un pedido)
  function leerHash() {
    const [v, a, b] = location.hash.slice(1).split("/").map((x) => decodeURIComponent(x || ""));
    if (!VISTAS.includes(v)) return false;
    P.view = v;
    if (v === "ajustes") P.ajSec = AJ_SEC.some((x) => x.k === a) ? a : null;
    if (v === "pedidos" && ["pendiente", "reserva", "entregado", "cancelado"].includes(a)) { P.sub = a; P.q = b || ""; }
    return true;
  }
  function drawShell() {
    app.innerHTML = `<header class="pbar"><div class="wrap">
        <a class="logo" href="index.html" title="Ver el sitio"><img src="img/logo.svg" alt="Setto"></a>
        <nav class="appsw" aria-label="Cambiar de app"><a href="panel.html" aria-current="page">Pedidos</a><a href="caja.html">Caja</a><a href="local.html">Local</a></nav>
        <nav class="ptabs" role="tablist">
          ${[["pedidos", "Pedidos"], ["dashboard", "Horarios"], ["club", "Club"], ["campanas", "Campañas"], ["carta", "Carta"], ["resenas", "Reseñas"], ["gift", "Gift cards"], ["ajustes", "Ajustes"]].map(([k, l]) => `<button class="ptab" role="tab" data-view="${k}" aria-selected="false">${l}${k === "pedidos" ? ' <span class="n" id="pendN" hidden>0</span>' : k === "resenas" ? ' <span class="n" id="resN" hidden>0</span>' : k === "gift" ? ' <span class="n" id="gcN" hidden>0</span>' : ""}</button>`).join("")}
        </nav>
        <button class="avisos-btn" id="avisosBtn" aria-expanded="false" aria-controls="avisos" title="Avisos en este dispositivo"><span>🔔</span><i hidden></i></button>
        <span class="who">${esc(P.user && P.user.email || "")}<button id="logout">Salir</button></span>
      </div></header>
      <main class="pmain"><div class="wrap"><div class="avisos" id="avisos" hidden></div><div id="view"></div></div></main>`;
  }
  function marcarHash() { history.replaceState(null, "", "#" + P.view + (P.view === "ajustes" && P.ajSec ? "/" + P.ajSec : "")); }
  function go(v, sinCheck) {
    if (!sinCheck && P.view === "ajustes" && !ajSalir()) return;
    P.view = v; marcarHash();
    document.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.view === v)));
    ({ pedidos: viewPedidos, dashboard: viewDashboard, club: viewClub, campanas: viewCampanas, carta: viewCarta, resenas: viewResenas, gift: viewGift, ajustes: viewAjustes })[v]();
  }

  /* =================== PEDIDOS =================== */
  const linkSeguir = (o) => (o.track ? `${location.origin}/?seguir=${o.track}` : `${location.origin}/`);
  const M = window.SettoMSG, primerNombre = (o) => (o.nombre || "").split(" ")[0];
  const linkListo = (o) => `${location.origin}/${o.modo === "envio" ? "listo" : "gracias"}${o.track ? `?seguir=${o.track}` : ""}`; // retiro: sin el armado de la bebida
  const faltanTxt = (c) => (c.faltan || []).map((f) => `${f.qty} ${String(f.nombre).replace(/^Mochi /, "mochi ")}${f.size ? ` (${f.size})` : ""}`).join(" y ");
  const cambioTxt = (o) => M.render("pedir_cambio", { nombre: primerNombre(o), codigo: o.code, faltan: faltanTxt(o.cambio || {}), link: linkSeguir(o) }, P.settings);
  function cambioBox(o) {
    const c = o.cambio, F = P.falta[o.id];
    if (o.status === "pendiente" && F) {
      const prods = (o.items || []).map((i, idx) => ({ i, idx })).filter(({ i }) => !["envio", "premio", "gift", "maquinita", "codigo"].includes(i.id));
      return `<div class="faltabox"><b>¿Qué falta?</b><span class="hintp">Marcá lo que no tenés. Si te queda algo, bajá la cantidad que falta.</span>
        ${prods.map(({ i, idx }) => { const q = F.sel[idx]; return `<div class="frow"><label><input type="checkbox" data-fsel="${idx}" ${q ? "checked" : ""}> ${esc(i.nombre)}${i.size ? ` (${esc(i.size)})` : ""} <small>×${i.qty}</small></label>
          ${q && i.qty > 1 ? `<span class="stepper sm"><button data-fq="${idx}:-1" aria-label="Menos">−</button><span>faltan ${q}</span><button data-fq="${idx}:1" aria-label="Más">+</button></span>` : ""}</div>`; }).join("")}
        <input class="inp" data-fnota placeholder="Nota para el cliente (opcional)" maxlength="140" value="${esc(F.nota || "")}">
        <div class="acts"><button class="btn solid" data-fsend ${Object.keys(F.sel).length ? "" : "disabled"}>Pedir cambio al cliente</button><button class="linkbtn" data-fx>Cancelar</button></div></div>`;
    }
    if (!c) return ""; // el "¿Falta algo?" vive en la fila de acciones de abajo (Entregado · ¿Falta algo? · Cancelar)
    if (c.estado === "esperando") return `<div class="cambiobox wait"><b>⏳ Esperando que el cliente elija</b><span>Falta: ${esc(faltanTxt(c))}${c.nota ? ` · “${esc(c.nota)}”` : ""}</span>
        ${(o.avisos || {}).cambio && (o.avisos || {}).cambio === c.at ? `<span>✓ Le avisamos por WhatsApp</span>` : ""}
        <div class="acts"><a class="btn ${(o.avisos || {}).cambio === c.at ? "" : "solid"}" target="_blank" rel="noopener" href="https://wa.me/${esc(o.wa_phone || o.phone)}?text=${encodeURIComponent(cambioTxt(o))}">${(o.avisos || {}).cambio === c.at ? "Reenviar" : "Mandar el aviso por WhatsApp"}</a><button class="linkbtn" data-fquitar>Quitar aviso (lo arreglamos por chat)</button></div></div>`;
    if (c.resolucion === "cancelado") return `<div class="cambiobox bad"><b>El cliente canceló el pedido</b><span>Faltaba: ${esc(faltanTxt(c))}</span></div>`;
    return `<div class="cambiobox ok"><b>✓ El cliente eligió el cambio</b>${(c.cambios || []).map((x) => `<span>${x.qty}× ${esc(x.de)} → ${x.a ? `<b>${esc(x.a)}</b>` : "<b>lo sacó</b>"}</span>`).join("")}
        ${c.total_antes != null && c.total_antes !== o.total ? `<span>Total: <s>${money(c.total_antes)}</s> → <b>${money(o.total)}</b>${o.total > c.total_antes ? " (paga la diferencia)" : " (cobrás menos)"}</span>` : ""}</div>`;
  }
  function resenaTxt(o) {
    const s = Number(o.sellos) || 0;
    const club = P.settings.club || {}, regalo = o.primera_compra && club.activo !== false && club.sello_resena !== false;
    return M.render(o.modo === "envio" ? "pedir_resena" : "pedir_resena_retiro", { nombre: primerNombre(o), codigo: o.code, link: linkListo(o), sellos: s > 0 ? `Sumaste ${s === 1 ? "1 sello" : s + " sellos"} al Setto Club.` : "", sello_resena: regalo ? M.SELLO_RESENA : "" }, P.settings);
  }
  function avisoTxt(o) {
    const e = o.etapa || "recibido", key = e === "listo" ? (o.modo === "envio" ? "aviso_camino" : "aviso_listo") : e === "preparando" ? "aviso_preparando" : "aviso_recibido";
    const txt = M.render(key, { nombre: primerNombre(o), codigo: o.code, link: linkSeguir(o) }, P.settings);
    // pedido por transferencia: el "Recibido" lleva el alias (igual que el aviso automático)
    const t = M.transferencia(P.settings);
    if (key !== "aviso_recibido" || !/transfer/i.test(o.pago || "") || !t.alias) return txt;
    const extra = M.render("aviso_transferencia", { alias: t.alias, titular: t.titular, total: o.total != null ? "$" + Number(o.total).toLocaleString("es-AR") : "" }, P.settings);
    return extra ? `${txt}\n\n${extra}` : txt;
  }
  const avisoBase = (o) => avisoTxt(o).split("\n")[0];
  // qué aviso de WhatsApp ya se mandó por etapa: en la base (orders.avisos, lo ven todos) o, si falta la migración, en este navegador
  const AVK = "setto-avisos";
  const avisosLocal = () => { try { return JSON.parse(localStorage.getItem(AVK) || "{}"); } catch (_) { return {}; } };
  const avisadoEn = (o, e) => (o.avisos || {})[e] || avisosLocal()[o.id + ":" + e] || null;
  const faltaAvisar = (o) => o.status === "pendiente" && !avisadoEn(o, o.etapa || "recibido");
  const etapaCorta = (o, e) => (e === "listo" ? (o.modo === "envio" ? "En camino" : "Listo") : e === "preparando" ? "Preparando" : "Recibido"); // para el stepper
  const etapaNom = (o, e) => (e === "listo" ? (o.modo === "envio" ? "En camino" : "Listo para retirar") : e === "preparando" ? "En preparación" : "Recibido");
  // pagado: lo marca el equipo a mano cuando llega la transferencia. Solo en pendientes por transferencia:
  // el efectivo se cobra al retirar y lo entregado ya está en la Caja. El cliente no lo ve.
  const conPago = (o) => o.status === "pendiente" && /transfer/i.test(o.pago || "");
  const pagoTag = (o) => !conPago(o) ? "" : o.pagado_at ? `<span class="pago-tag si">✓ Pagado</span>` : `<span class="pago-tag">💸 Sin pagar</span>`;
  // forma de pago editable: las opciones de Ajustes + la que trajo el pedido si ya no está en la lista
  function pagoEdit(o) {
    if (o.status === "cancelado") return `Pago: <b>${esc(o.pago || "—")}</b>`;
    if (P.editPago !== o.id) return `<span class="pagoedit">Pago: <b>${esc(o.pago || "—")}</b> <button class="linkbtn" data-pagoedit>Cambiar</button></span>`;
    const ops = [...new Set([...(P.settings.pagos || []), o.pago].filter(Boolean))];
    return `<div class="pagopick"><b>¿Cómo pagó?</b><div class="chips">${ops.map((p) => `<button data-pagoset="${esc(p)}" aria-pressed="${p === o.pago}">${esc(p)}</button>`).join("")}</div>
      ${o.status === "entregado" ? `<span class="hintp">Ya está entregado: si cambia entre efectivo y transferencia/tarjeta, el cobro pasa a esa cuenta en la Caja.</span>` : ""}
      <button class="linkbtn" data-pagoedit>Listo</button></div>`;
  }
  function pagoBox(o) {
    if (!conPago(o)) return "";
    return o.pagado_at
      ? `<div class="pagobox si"><span><b>✓ Pagado</b><small>${ago(o.pagado_at)}</small></span><button class="linkbtn" data-pagado="0">Desmarcar</button></div>`
      : `<div class="pagobox"><span><b>Sin pagar</b><small>${esc(o.pago || "Forma de pago a confirmar")}</small></span><button class="btn solid" data-pagado="1">Marcar pagado</button></div>`;
  }
  function estadoBox(o) {
    const et = o.etapa || "recibido", orden = ["recibido", "preparando", "listo"], idx = orden.indexOf(et), av = avisadoEn(o, et);
    const wa = `https://wa.me/${esc(o.wa_phone || o.phone)}?text=${encodeURIComponent(avisoTxt(o))}`;
    return `<div class="estado">
      <b class="estado-l" title="Se actualiza solo en su celular y le llega por WhatsApp">Estado que ve el cliente</b>
      <div class="pasos">${orden.map((k, i) => `<button class="paso ${i < idx ? "done" : i === idx ? "now" : ""}" data-etapa="${k}" aria-pressed="${i === idx}" aria-label="${etapaNom(o, k)}"><i>${i < idx ? "✓" : i + 1}</i><span>${etapaCorta(o, k)}</span></button>`).join("")}</div>
      ${av ? `<div class="aviso ok"><span class="aviso-t"><b>✓ Avisado</b><small>${ago(av)}</small></span><a class="linkbtn" target="_blank" rel="noopener" data-aviso="${et}" href="${wa}">Reenviar</a></div>`
        : `<div class="aviso pend" title="Sale solo si te escribió en las últimas 24 h. Si no, mandalo vos."><span class="aviso-t"><b>💬 Falta avisarle</b></span><a class="btn solid wa" target="_blank" rel="noopener" data-aviso="${et}" href="${wa}">💬 Avisarle por WhatsApp</a></div>`}
    </div>`;
  }

  /* =================== GIFT CARDS =================== */
  const GDN = { cumple: "Cumpleaños", gracias: "Gracias", tequiero: "Te quiero", felicitaciones: "Felicitaciones", porquesi: "Porque sí", halloween: "Halloween" };
  // descripciones por defecto (las mismas que usa site.js si se deja vacío)
  const GDD = { cumple: "Regalá algo especial y único a esa persona especial y única en su cumple.", gracias: "Para agradecer con algo rico, sin vueltas.", tequiero: "Un mimo dulce para esa persona que te importa.", felicitaciones: "Para festejar sus logros como se merecen.", porquesi: "No hace falta una excusa para darse un gusto.", halloween: "Un susto dulce para regalar en Halloween." };
  const gItems = () => { const g = P.settings.giftcards || {}; return g.items && g.items.length ? g.items : (g.disenos || Object.keys(GDN)).map((id) => ({ id, nombre: GDN[id], activo: true })).concat(Object.keys(GDN).filter((id) => !(g.disenos || Object.keys(GDN)).includes(id)).map((id) => ({ id, nombre: GDN[id], activo: false }))); };
  const gName = (id) => (gItems().find((x) => x.id === id) || {}).nombre || GDN[id] || id;
  const FAQ_DEF = [
    { p: "¿Qué es un mochi?", r: "Un bocado de origen japonés: masa suave y elástica de harina de arroz glutinoso y leche, rellena de crema y un corazón de sabor (frutilla, chocolate, oreo y más)." },
    { p: "¿Cómo llega mi bebida?", r: "Llega por partes: el vaso con la bebida, el cold foam aparte y el hielo aparte. [Mirá cómo armarla](/armar)." },
    { p: "¿Cómo hago un pedido?", r: "Armalo acá en la web y se envía por WhatsApp con un código. Por ahí te confirmamos horario y pago." },
    { p: "¿Hacen envíos?", r: "Sí, en Mar del Plata. Con envío el pago es solo por transferencia y el costo te lo pasamos por WhatsApp." },
    { p: "¿Cómo funciona el Setto Club?", r: "Cada pedido desde la web suma un sello. Al completar la tarjeta elegís tu premio." },
    { p: "¿Cómo uso una gift card?", r: "Abrí el link que te mandaron y tocá “Usarla en un pedido”. Se descuenta del total y, si sobra, te queda para otro pedido. [Ver gift cards](/gift-cards)." },
  ];
  const linkRegalo = (g) => `${location.origin}/gift-cards?regalo=${g.token}`;
  const regaloTxt = (g) => M.render("gift_activa", { para: g.para, monto: money(g.monto), link: linkRegalo(g) }, P.settings);
  P.gsub = "pendiente";
  async function viewGift() {
    $("#view").innerHTML = `<h1 class="ph1">Gift cards</h1><p class="muted">Cuando te paguen, tocá <b>Pago recibido</b>: se activa, entra a la caja y el link le llega solo al comprador por WhatsApp. Si no le llega (pasaron más de 24 h desde que te escribió), mandáselo con el botón.</p>
      <div class="sub">${[["pendiente", "Por cobrar"], ["activa", "Activas"], ["usada", "Usadas"], ["anulada", "Anuladas"]].map(([k, l]) => `<button class="ptab" data-gsub="${k}" aria-selected="${P.gsub === k}">${l}</button>`).join("")}</div>
      <div class="pgrid" id="gcList" style="margin-top:14px"><p class="muted">Cargando…</p></div>`;
    try {
      const all = await API.listGiftcards(); P.gifts = all; contarGift();
      const l = all.filter((g) => g.estado === P.gsub);
      $("#gcList").innerHTML = l.length ? l.map((g) => `<article class="pcard" data-gid="${g.id}">
          <div class="ohead"><span class="ocode num">${esc(g.code)}</span><span class="ago">${ago(g.created_at)}</span><span class="st ${g.estado === "activa" ? "entregado" : g.estado === "anulada" ? "cancelado" : "pendiente"}">${g.estado}</span></div>
          <div class="meta"><span>Monto: <b>${money(g.monto)}</b></span>${g.estado !== "pendiente" ? `<span>Saldo: <b>${money(g.saldo)}</b></span>` : ""}<span>Diseño: <b>${esc(gName(g.diseno))}</b></span></div>
          <div class="meta"><span>Para: <b>${esc(g.para || "")}</b></span>${g.de ? `<span>De: <b>${esc(g.de)}</b></span>` : ""}</div>
          ${g.mensaje ? `<p class="hintp">“${esc(g.mensaje)}”</p>` : ""}
          <div class="who2"><span class="num">${esc(pretty(g.phone))}</span><a class="chat" href="https://wa.me/${esc(g.phone)}" target="_blank" rel="noopener">Abrir chat</a></div>
          ${g.estado === "pendiente" ? `<div class="acts"><select class="inp" data-gcta style="width:auto"><option value="mp">Transferencia / MP</option><option value="efectivo">Efectivo</option></select><button class="btn solid" data-gact>Pago recibido</button><button class="linkbtn warn" data-gann>Anular</button></div>`
            : g.estado === "activa" ? `${g.link_wa_at ? `<p class="hintp">✓ Link enviado solo por WhatsApp ${ago(g.link_wa_at)}</p>` : ""}<div class="acts"><a class="btn ${g.link_wa_at ? "" : "solid"}" target="_blank" rel="noopener" href="https://wa.me/${esc(g.phone)}?text=${encodeURIComponent(regaloTxt(g))}">${g.link_wa_at ? "Reenviar a mano" : "Mandar link al comprador"}</a><button class="linkbtn" data-gcopy="${esc(linkRegalo(g))}">Copiar link</button>${g.saldo === g.monto ? '<button class="linkbtn warn" data-gann>Anular</button>' : ""}</div>` : ""}
        </article>`).join("") : '<p class="muted">Nada por acá.</p>';
    } catch (e) { $("#gcList").innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
  }
  function contarGift() { const n = (P.gifts || []).filter((g) => g.estado === "pendiente").length, el = $("#gcN"); if (el) { el.textContent = n; el.hidden = !n; } }
  document.addEventListener("click", async (e) => {
    const s = e.target.closest("[data-gsub]"); if (s) { P.gsub = s.dataset.gsub; return viewGift(); }
    const c = e.target.closest("[data-gcopy]"); if (c) { try { await navigator.clipboard.writeText(c.dataset.gcopy); toast("Link copiado"); } catch (_) { toast(c.dataset.gcopy); } return; }
    const b = e.target.closest("[data-gact],[data-gann]"); if (!b) return;
    const card = b.closest("[data-gid]"), id = card.dataset.gid; b.disabled = true;
    try {
      if (b.dataset.gact !== undefined) { await API.activateGiftcard(id, card.querySelector("[data-gcta]").value); toast("Activada · le mandamos el link por WhatsApp"); P.gsub = "activa"; setTimeout(() => { if (P.view === "gift" && P.gsub === "activa") viewGift(); }, 5000); }
      else { if (!confirmar(b)) { b.disabled = false; return; } await API.annulGiftcard(id); toast("Anulada"); }
      viewGift();
    } catch (err) { toast(err.message); b.disabled = false; }
  });
  function confirmar(b) { if (b.dataset.armed) return true; b.dataset.armed = "1"; b.disabled = false; b.textContent = "¿Seguro? Tocá de nuevo"; return false; }

  /* =================== RESEÑAS =================== */
  async function viewResenas() {
    $("#view").innerHTML = `<h1 class="ph1">Reseñas</h1><p class="muted">Se publican solas apenas las deja quien recibió su pedido (en la lista de la web aparecen las que tienen texto o foto). Revisalas después: marcalas como revisadas u ocultá las que no correspondan. Acá las ves siempre de la más nueva a la más vieja.</p><p class="muted">Para elegir cuáles se ven primero en la web, poneles un número en <b>Orden</b> (1 = primera). Las que quedan vacías van después, por fecha. Ese número no cambia el orden de esta lista.</p><div id="rvList" class="pgrid" style="margin-top:18px"><p class="muted">Cargando…</p></div>`;
    try {
      const l = await API.listReviews(); P.reviews = l; contarResenas();
      $("#rvList").innerHTML = l.length ? l.map((r) => `<article class="pcard rvc ${r.estado}" data-rid="${r.id}">
          <div class="ohead"><span style="color:#f8a29a;letter-spacing:2px">${"★".repeat(r.rating)}${"☆".repeat(5 - r.rating)}</span><span class="ago">${ago(r.created_at)}</span><span class="st ${r.estado === "oculta" ? "cancelado" : r.revisada ? "entregado" : "pendiente"}">${r.estado === "oculta" ? "oculta" : r.revisada ? "publicada" : "sin revisar"}</span></div>
          ${r.foto ? `<a href="${esc(r.foto)}" target="_blank" rel="noopener"><img src="${esc(r.foto)}" alt="Foto de la reseña" style="width:100%;max-height:220px;object-fit:cover;border-radius:12px;margin-top:6px"></a>` : ""}
          <p style="margin:6px 0">${r.texto ? esc(r.texto) : '<i class="muted">Sin texto (solo puntaje)</i>'}</p>
          ${r.instagram ? `<a class="linkbtn" href="https://instagram.com/${encodeURIComponent(r.instagram)}" target="_blank" rel="noopener">@${esc(r.instagram)}</a>` : ""}
          <div class="who2"><b>${esc(r.nombre)}</b><span class="num">${esc(pretty(r.phone))}</span></div>
          ${r.compra ? `<div class="rvcompra"><small>${r.compra.donde === "web" ? "Compró en la web" : "Compró en el local"} · ${esc(r.compra.ref)}</small><div>${r.compra.productos.map((p) => `<span>${p.qty > 1 ? `${p.qty} × ` : ""}${esc(p.nombre)}</span>`).join("")}</div></div>` : ""}
          <div class="acts">${r.estado === "oculta" ? '<button class="btn" data-rv="aprobada">Volver a publicar</button>' : !r.revisada ? '<button class="btn solid" data-rv="aprobada">Revisada</button>' : ""}${r.estado !== "oculta" ? '<button class="linkbtn warn" data-rv="oculta">Ocultar</button>' : ""}<label class="rvord">Orden<input class="inp" type="number" inputmode="numeric" min="1" max="999" placeholder="—" value="${r.orden || ""}" data-rvord aria-label="Orden de la reseña de ${esc(r.nombre)}"></label></div></article>`).join("") : '<p class="muted">Todavía no hay reseñas.</p>';
    } catch (e) { $("#rvList").innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
  }
  function contarResenas() { const n = (P.reviews || []).filter((r) => !r.revisada).length, el = $("#resN"); if (el) { el.textContent = n; el.hidden = !n; } }
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-rv]"); if (!b) return;
    const id = b.closest("[data-rid]").dataset.rid; b.disabled = true;
    try { await API.setReviewEstado(id, b.dataset.rv); toast(b.dataset.rv === "oculta" ? "Oculta" : b.textContent === "Revisada" ? "Marcada como revisada" : "Publicada de nuevo"); viewResenas(); } catch (err) { toast(err.message); b.disabled = false; }
  });
  document.addEventListener("change", async (e) => {
    const inp = e.target.closest("[data-rvord]"); if (!inp) return;
    const id = inp.closest("[data-rid]").dataset.rid, v = Math.round(+inp.value || 0), orden = v >= 1 ? Math.min(999, v) : null;
    inp.disabled = true;
    try { await API.setReviewOrden(id, orden); toast(orden ? `En la web va en el lugar ${orden}` : "Sin orden: en la web va por fecha"); viewResenas(); } catch (err) { toast(err.message); inp.disabled = false; }
  });
  async function refreshOrders(notify) {
    try {
      const pend = await API.listOrders("pendiente");
      const prev = P.pendCount; P.pendCount = pend.length;
      // el contador cuenta lo de hoy: las reservas para otros días esperan en su pestaña
      const hoyN = pend.filter((o) => !enReservas(o)).length, n = $("#pendN"); if (n) { n.textContent = hoyN; n.hidden = !hoyN; }
      document.title = (hoyN ? `(${hoyN}) ` : "") + "Panel Setto";
      if (notify && pend.length > prev) toast("Entró un pedido nuevo");
      if (P.view === "pedidos") { P.pend = pend; P.orders = P.sub === "pendiente" || P.sub === "reserva" ? pend : await API.listOrders(P.sub); drawOrders(); cargarOcupados(); }
    } catch (e) { console.error(e); }
  }
  function viewPedidos() {
    $("#view").innerHTML = `<h1 class="ph1">Pedidos</h1>
      <div class="sub"><div class="subtabs">
        ${[["pendiente", "Pendientes"], ["reserva", "Reservas"], ["entregado", "Entregados (7 días)"], ["cancelado", "Cancelados"]].map(([k, l]) => `<button class="ptab" data-sub="${k}" aria-selected="${P.sub === k}">${l}${k === "pendiente" || k === "reserva" ? ` <span class="n" id="subN-${k}" hidden>0</span>` : ""}</button>`).join("")}</div>
        <input id="oq" type="search" placeholder="Buscar código, nombre, celular o producto" value="${esc(P.q)}">
      </div>
      <div class="ofil" id="ofil"></div>
      ${P.sub === "pendiente" ? `<section class="horcard" id="horCard"></section>` : ""}
      <div class="justdel" id="justDel" hidden></div>
      <div class="pgrid" id="olist"><p class="muted">Cargando…</p></div>`;
    drawHorarios();
    cargarOcupados();
    refreshOrders(false);
  }
  // cuántos pedidos hay en cada turno (para avisar cuáles están llenos)
  async function cargarOcupados() {
    if (!API.turnosOcupados) return;
    try { const l = await API.turnosOcupados(); if (l) { P.ocup = l; if (P.view === "pedidos") drawHorarios(); } } catch (_) {}
  }
  /* ---------- Horarios para pedir: cerrar una franja hoy o mañana sin tocar los horarios fijos, y ver o liberar los turnos en alta demanda ---------- */
  const fechaKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const diaMas = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
  const hoyKey = () => fechaKey(new Date());
  const cierresVigentes = (r) => (r.cierres || []).filter((c) => c.fecha >= hoyKey() && c.motivo === "cerrada"); // los de días pasados se limpian solos
  const liberadosVigentes = (r) => (r.liberados || []).filter((c) => c.fecha >= hoyKey());
  // lo que comparten las dos tarjetas: Horarios para pedir (pestaña Horarios) y Alta demanda por turno (Pedidos)
  function horDatos() {
    const r = P.settings.retiro || {}, dia = P.horDia || 0, day = diaMas(dia), k = fechaKey(day);
    const fr = (r.rangos || []).filter((x) => !(r.apagadas || []).includes(x.join("-"))).map(([a, b]) => ({ a, b,
      st: (r.cierres || []).some((x) => x.fecha === k && x.franja === a + "-" + b && x.motivo === "cerrada") ? "cerrada" : "abierta" }));
    return { r, dia, k, fr, cupo: Math.max(0, Math.round(+(r.cupoTurno ?? 3))), atiende: (r.dias || []).includes(day.getDay()),
      nom: day.toLocaleDateString("es-AR", { weekday: "long", day: "numeric" }) };
  }
  const horHead = (tit, H) => `<div class="hhead"><div><b>${tit}</b><span class="hintp">${H.dia ? "Mañana" : "Hoy"}, ${esc(H.nom)}</span></div>
      <div class="hdia" role="tablist">${["Hoy", "Mañana"].map((l, i) => `<button type="button" role="tab" aria-selected="${H.dia === i}" data-hdia="${i}">${l}</button>`).join("")}</div></div>`;
  const horSin = (H) => !H.atiende ? `<p class="hintp">Ese día no atienden. Cambialo en <a href="#ajustes/retiro">Ajustes → Horarios de retiro</a>.</p>`
    : !H.fr.length ? `<p class="hintp">No hay franjas activas. Prendelas en <a href="#ajustes/retiro">Ajustes → Horarios de retiro</a>.</p>` : "";
  function drawHorarios() { drawFranjas(); drawAltaDemanda(); }
  // Horarios → Horarios para pedir: cerrar una franja hoy o mañana sin tocar los horarios fijos
  function drawFranjas() {
    const el = $("#franjaCard"); if (!el) return;
    const H = horDatos(), fr = H.fr;
    const seg = (franja, st) => `<div class="hseg" role="radiogroup" aria-label="${franja ? "Franja " + franja.replace("-", " a ") : "Todo el día"}">${[["abierta", "Abierta"], ["cerrada", "Cerrada"]].map(([v, l]) => `<button type="button" role="radio" class="h-${v}" aria-checked="${st === v}" data-hor="${v}" data-hfr="${franja}">${l}</button>`).join("")}</div>`;
    const todos = fr.length && fr.every((x) => x.st === fr[0].st) ? fr[0].st : "";
    const cerradas = fr.filter((x) => x.st === "cerrada").length;
    el.innerHTML = horHead("Horarios para pedir", H) + (horSin(H)
      || `${fr.map((x) => `<div class="hrow ${x.st}"><span class="hfr num">${x.a} a ${x.b}</span>${seg(x.a + "-" + x.b, x.st)}</div>`).join("")}
          ${fr.length > 1 ? `<div class="hrow todo"><span class="hfr">Todo el día</span>${seg("", todos)}</div>` : ""}
          ${cerradas ? `<p class="hintp">${cerradas === fr.length ? "Ese día no se puede pedir." : "Pueden pedir para las franjas abiertas."} Vuelve sola a abierta al día siguiente.</p>` : ""}
          <p class="hintp">Los turnos en alta demanda se ven y se liberan en <a href="#pedidos">Pedidos</a>.</p>`);
  }
  // Pedidos → Alta demanda por turno: ver o liberar los turnos llenos
  function drawAltaDemanda() {
    const el = $("#horCard"); if (!el) return;
    const H = horDatos(), { r, k, cupo } = H;
    // turnos de ese día con pedidos en curso (los listos y entregados ya liberaron su lugar) o liberados a mano
    const lib = (h) => (r.liberados || []).some((x) => x.fecha === k && x.hora === h);
    const turnos = [...new Set([...(P.ocup || []).filter((o) => o.f === k).map((o) => o.h), ...(r.liberados || []).filter((x) => x.fecha === k).map((x) => x.hora)])].sort()
      .map((h) => ({ h, n: ((P.ocup || []).find((o) => o.f === k && o.h === h) || {}).n || 0, lib: lib(h) }));
    const turnoRow = (t) => { const full = cupo > 0 && t.n >= cupo;
      return `<div class="tturno ${full && !t.lib ? "lleno" : ""}"><span class="num"><b>${esc(t.h)}</b> · ${t.n}${cupo ? ` de ${cupo}` : ""} ${t.n === 1 && !cupo ? "pedido" : "pedidos"}</span>
        ${t.lib ? `<span class="ttag lib">Liberado a mano</span><button type="button" class="linkbtn" data-tlib="${esc(t.h)}" data-on="0">Volver al tope</button>`
          : full ? `<span class="ttag alta">Alta demanda</span><button type="button" class="btn solid sm" data-tlib="${esc(t.h)}" data-on="1">Liberar turno</button>`
          : `<span class="ttag ok">Con lugar</span>`}</div>`; };
    const cerradas = H.fr.filter((x) => x.st === "cerrada");
    el.innerHTML = horHead("Alta demanda por turno", H) + (horSin(H)
      || `${cupo ? `<span class="hintp">Cada turno de ${r.cadaMin || 30} minutos acepta hasta ${cupo} pedidos en curso. Al marcar uno como <b>Listo</b> o <b>Entregado</b>, libera su lugar solo.</span>` : `<span class="hintp">El tope está apagado en <a href="#ajustes/retiro">Ajustes</a>: los turnos aceptan pedidos sin límite.</span>`}
          ${turnos.length ? turnos.map(turnoRow).join("") : `<span class="hintp">Ningún turno con pedidos en curso.</span>`}
          ${cerradas.length ? `<p class="hintp">${cerradas.length === H.fr.length ? "Ese día está cerrado para pedir" : `Cerrada: ${cerradas.map((x) => `${x.a} a ${x.b}`).join(", ")}`}. Abrila en <a href="#dashboard">Horarios → Horarios para pedir</a>.</p>` : ""}`);
  }
  async function guardarRetiro(cambios, msg) {
    document.querySelectorAll(".horcard button").forEach((x) => (x.disabled = true));
    try { await API.saveSetting("retiro", { ...(P.settings.retiro || {}), ...cambios }); await loadBase(); drawHorarios(); toast(msg); }
    catch (err) { toast(err.message); drawHorarios(); }
  }
  document.addEventListener("click", async (e) => {
    const d = e.target.closest("[data-hdia]"); if (d) { P.horDia = +d.dataset.hdia; drawHorarios(); return; }
    const r = P.settings.retiro || {}, k = fechaKey(diaMas(P.horDia || 0)), cuando = P.horDia ? "mañana" : "hoy";
    const t = e.target.closest("#horCard [data-tlib]");
    if (t) { // liberar un turno lleno a mano (o devolverle el tope)
      const h = t.dataset.tlib, otros = liberadosVigentes(r).filter((x) => !(x.fecha === k && x.hora === h));
      return guardarRetiro({ liberados: t.dataset.on === "1" ? otros.concat([{ fecha: k, hora: h }]) : otros },
        t.dataset.on === "1" ? `Turno de ${h} liberado ${cuando}: acepta pedidos aunque esté lleno` : `Turno de ${h}: vuelve el tope de pedidos`);
    }
    const b = e.target.closest("#franjaCard [data-hor]"); if (!b || b.disabled) return;
    const fr = b.dataset.hfr ? [b.dataset.hfr] : (r.rangos || []).map((x) => x.join("-")).filter((x) => !(r.apagadas || []).includes(x));
    const cierres = cierresVigentes(r).filter((c) => !(c.fecha === k && fr.includes(c.franja))).concat(b.dataset.hor === "cerrada" ? fr.map((franja) => ({ fecha: k, franja, motivo: "cerrada" })) : []);
    guardarRetiro({ cierres }, `${b.dataset.hfr ? b.dataset.hfr.replace("-", " a ") : "Todo el día"}: ${b.dataset.hor} ${cuando}`);
  });
  /* =================== HORARIOS (antes Dashboard) =================== */
  // El dashboard de ventas, costos y márgenes se mudó a la Caja (caja.html#dash, js/caja-dash.js). Acá quedan los horarios para pedir.
  const corto = (n) => { n = Math.round(n || 0); return n >= 1e6 ? "$" + (n / 1e6).toLocaleString("es-AR", { maximumFractionDigits: 1 }) + "M" : n >= 1000 ? "$" + Math.round(n / 1000) + "k" : "$" + n; };
  function viewDashboard() {
    $("#view").innerHTML = `<h1 class="ph1">Horarios</h1>
      <a class="pcard dashmove" href="caja.html#dash"><b>📊 El dashboard ahora está en la Caja</b><span class="hintp">Ventas de todos los canales, ganancia por día y por turno, márgenes de la carta y subas de insumos. Pestaña <b>Dashboard</b> en la barra de abajo.</span></a>
      <section class="horcard" id="franjaCard"></section>`;
    drawFranjas();
  }
  function drawJust() {
    const el = $("#justDel"); if (!el) return; const o = P.justDelivered;
    el.hidden = !o; if (!o) return;
    el.innerHTML = `<div><b>Entregado ${esc(o.code)} · ${esc((o.nombre || "").split(" ")[0])}</b><span>Mandale el link para que deje su reseña y vea sus sellos. El cobro y los mochis ya se cargaron en la <a class="tocaja" href="caja.html#movs">Caja</a>.</span></div>
      ${((P.orders.find((x) => x.id === o.id) || o).avisos || {}).resena ? `<span class="hintp">✓ Le mandamos el link por WhatsApp</span><button class="linkbtn" data-justx>Listo</button>` : `<a class="btn solid" target="_blank" rel="noopener" data-justgo href="https://wa.me/${esc(o.wa_phone || o.phone)}?text=${encodeURIComponent(resenaTxt(o))}">Pedir reseña por WhatsApp</a><button class="linkbtn" data-justx>Ahora no</button>`}`;
  }
  // fecha de retiro o entrega a partir del texto ("Hoy · 15:00 hs", "Mañana · …", "sábado 31 · …") y del día en que se hizo el pedido.
  // Mismo cálculo que turnos_ocupados. Devuelve { k: "2026-10-31", h: "15:00" } o null si no se puede leer.
  function fechaRetiro(o) {
    const m = (o.retiro || "").match(/^(.+?) · (\d{1,2}:\d{2}) hs$/); if (!m) return null;
    const base = new Date(o.created_at); let f = null;
    if (m[1] === "Hoy") f = base; else if (m[1] === "Mañana") { f = new Date(base); f.setDate(f.getDate() + 1); }
    else { const n = +(m[1].match(/(\d+)$/) || [])[1]; for (let i = 0; i < 8 && n; i++) { const g = new Date(base); g.setDate(g.getDate() + i); if (g.getDate() === n) { f = g; break; } } }
    return f ? { k: fechaKey(f), h: m[2].padStart(5, "0") } : null;
  }
  // reserva = pedido para otro día que no es el día en que se hizo (Mañana incluido, pedido de Isa)
  const esReserva = (o) => { const f = fechaRetiro(o); return !!f && f.k > fechaKey(new Date(o.created_at)); };
  // va a Reservas mientras falte para su día; el día del retiro o envío pasa sola a Pendientes
  const enReservas = (o) => { const f = fechaRetiro(o); return !!f && f.k > hoyKey(); };
  const diaChip = (k) => { const h = hoyKey(); if (k === h) return "Hoy"; if (k === fechaKey(diaMas(1))) return "Mañana"; if (k === fechaKey(diaMas(-1))) return "Ayer";
    return new Date(k + "T12:00").toLocaleDateString("es-AR", { weekday: "short", day: "numeric" }).replace(".", ""); };
  // día que importa en cada pestaña: el del retiro en pendientes y reservas, el del cierre en entregados y cancelados
  const diaDe = (o) => { if (o.status === "pendiente") { const f = fechaRetiro(o); return f ? (f.k < hoyKey() ? "atras" : f.k) : "sin"; } return fechaKey(new Date(o.closed_at || o.created_at)); };
  const pagoDe = (o) => /transfer/i.test(o.pago || "") ? "transfer" : /efectivo/i.test(o.pago || "") ? "efectivo" : /tarjeta|cr[eé]dito|d[eé]bito/i.test(o.pago || "") ? "tarjeta" : "otro";
  // filtros: cada grupo elige una opción; "" = todos. Se arman con lo que hay en la pestaña y muestran cuántos hay de cada uno.
  const FIL = [
    { k: "etapa", t: "Estado", subs: ["pendiente", "reserva"], de: (o) => o.etapa || "recibido", ops: [["recibido", "Recibido"], ["preparando", "En preparación"], ["listo", "Listo / en camino"]] },
    { k: "aviso", t: "Aviso", subs: ["pendiente", "reserva"], de: (o) => faltaAvisar(o) ? "falta" : "ok", ops: [["falta", "💬 Falta avisar"], ["ok", "Ya avisado"]] },
    { k: "pagado", t: "Cobro", subs: ["pendiente", "reserva"], de: (o) => !conPago(o) ? "" : o.pagado_at ? "si" : "no", ops: [["no", "💸 Sin pagar"], ["si", "✓ Pagado"]] },
    { k: "pago", t: "Pago", de: pagoDe, ops: [["transfer", "Transferencia"], ["efectivo", "Efectivo"], ["tarjeta", "Tarjeta"], ["otro", "Otro"]] },
    { k: "modo", t: "Entrega", de: (o) => o.modo === "envio" ? "envio" : "retiro", ops: [["retiro", "Retiro"], ["envio", "Envío"]] },
    { k: "dia", t: "Día", de: diaDe, ops: null },
  ];
  const filtrosSub = () => FIL.filter((g) => !g.subs || g.subs.includes(P.sub));
  const pasa = (o, salvo) => filtrosSub().every((g) => g.k === salvo || !P.fil[g.k] || g.de(o) === P.fil[g.k]);
  const buscar = (o, q) => { if (!q) return true; const t = (o.code + o.nombre + o.phone + (o.items || []).map((i) => i.nombre).join("")).toLowerCase().replace(/\s/g, ""); return t.includes(q.replace(/^stt-?/, "")) || o.code.toLowerCase().includes(q); };
  function drawFiltros(base) {
    const el = $("#ofil"); if (!el) return;
    const grupos = filtrosSub().map((g) => {
      let ops = g.ops;
      if (!ops) { // días: los que aparecen en la pestaña, en orden
        const pos = (k) => (k === "atras" ? "0" : k === "sin" ? "z" : k), desc = P.sub === "entregado" || P.sub === "cancelado"; // lo cerrado: lo último primero
        const ks = [...new Set(base.map(g.de))].sort((a, b) => pos(a).localeCompare(pos(b)) * (desc ? -1 : 1));
        ops = ks.map((k) => [k, k === "atras" ? "Atrasados" : k === "sin" ? "Sin horario" : diaChip(k)]);
      }
      const cnt = (v) => base.filter((o) => pasa(o, g.k) && g.de(o) === v).length;
      ops = ops.map(([v, l]) => [v, l, cnt(v)]).filter(([v, , n]) => n || P.fil[g.k] === v);
      if (ops.length < 2 && !P.fil[g.k]) return ""; // si todos son iguales no hace falta filtrar
      return `<div class="ofg"><small>${g.t}</small><div class="ochips">${ops.map(([v, l, n]) => `<button data-fil="${g.k}" data-fv="${esc(v)}" aria-pressed="${P.fil[g.k] === v}">${esc(l)} <i>${n}</i></button>`).join("")}</div></div>`;
    }).join("");
    const activos = filtrosSub().filter((g) => P.fil[g.k]).length;
    if (P.filOpen == null) P.filOpen = matchMedia("(min-width:701px)").matches; // en celu arrancan cerrados para no tapar los pedidos
    el.innerHTML = `<button class="ofbtn" data-filt aria-expanded="${P.filOpen}">Filtros${activos ? ` <i>${activos}</i>` : ""}<span>${P.filOpen ? "▴" : "▾"}</span></button>
      ${activos ? `<button class="linkbtn ofx" data-filx>Limpiar filtros</button>` : ""}
      <div class="ofgs" ${P.filOpen ? "" : "hidden"}>${grupos}</div>`;
    el.hidden = !grupos && !activos;
  }
  function drawOrders() {
    drawJust();
    const box = $("#olist"); if (!box) return;
    const q = P.q.trim().toLowerCase().replace(/\s/g, "");
    if (P.pend) {
      const res = P.pend.filter(enReservas), hoy = P.pend.filter((o) => !enReservas(o));
      [["pendiente", hoy], ["reserva", res]].forEach(([k, l]) => { const n = $("#subN-" + k); if (n) { n.textContent = l.length; n.hidden = !l.length; } });
    }
    // pendientes: primero el que hay que entregar antes; reservas: por día; entregados y cancelados: lo último arriba
    const ordenRet = (o) => { const f = fechaRetiro(o); return (f ? f.k + " " + f.h : "0000") + o.created_at; };
    const base = P.sub === "pendiente" ? P.orders.filter((o) => !enReservas(o)).sort((a, b) => ordenRet(a).localeCompare(ordenRet(b)))
      : P.sub === "reserva" ? P.orders.filter(enReservas).sort((a, b) => ordenRet(a).localeCompare(ordenRet(b))) : P.orders;
    drawFiltros(base);
    const list = base.filter((o) => pasa(o) && buscar(o, q));
    if (!list.length) {
      // si buscó un código que está en la otra pestaña de pendientes, se lo decimos
      const otra = q && (P.sub === "pendiente" || P.sub === "reserva") ? P.orders.filter((o) => enReservas(o) === (P.sub === "pendiente") && buscar(o, q)).length : 0;
      const filtrado = base.length && !otra;
      box.innerHTML = `<div class="empty-p" style="grid-column:1/-1"><img src="img/mochito-lie.png" alt=""><b>${otra ? `Está en ${P.sub === "pendiente" ? "Reservas" : "Pendientes"}` : filtrado ? "Ningún pedido con esos filtros" : P.sub === "pendiente" ? "No hay pedidos pendientes" : P.sub === "reserva" ? "No hay reservas para otros días" : "Nada por acá"}</b><span>${otra ? `<button class="btn" data-sub="${P.sub === "pendiente" ? "reserva" : "pendiente"}">Ver ${otra === 1 ? "el pedido" : "los pedidos"}</button>` : filtrado ? `<button class="linkbtn" data-filx>Limpiar filtros</button>` : P.sub === "pendiente" ? "Cuando alguien pida desde la web, aparece acá al instante." : P.sub === "reserva" ? "Los pedidos reservados para otro día esperan acá y el día del retiro pasan solos a Pendientes." : ""}</span></div>`;
      return;
    }
    const club = P.settings.club || {};
    box.innerHTML = list.map((o) => {
      const prodTotal = (o.items || []).filter((i) => i.id !== "envio").reduce((a, i) => a + (i.subtotal || 0), 0);
      // cada pedido suma 1 sello (0 si el Club está apagado o no llega al mínimo)
      const c = P.confirm[o.id] || (P.confirm[o.id] = { phone: pretty(o.phone) });
      c.n = club.activo === false || prodTotal < (Number(club.minimo) || 0) ? 0 : 1;
      const env = o.modo === "envio";
      return `<article class="pcard" data-oid="${o.id}">
        <div class="ohead"><span class="ocode num">${esc(o.code)}</span><span class="ago">${ago(o.created_at)}</span><span class="st ${o.status}">${o.status}</span></div>
        <div class="who2"><b>${esc(o.nombre)}</b><span class="num">${esc(pretty(o.phone))}</span><a class="chat" href="https://wa.me/${esc(o.wa_phone || o.phone)}" target="_blank" rel="noopener">Abrir chat</a></div>
        ${o.wa_phone && o.status === "pendiente" ? `<div class="aviso pend"><span class="aviso-t"><b>📱 Escribió desde otro número</b><small>Cargó ${esc(pretty(o.phone))} en la web pero mandó el pedido desde ${esc(pretty(o.wa_phone))}. Los avisos van a ese.</small></span><button class="btn solid" data-usarwa>Usar ese número</button></div>` : ""}
        <div class="acts"><span class="modo-tag ${env ? "env" : ""}">${env ? "Envío a domicilio" : "Retiro"}</span>${esReserva(o) ? `<span class="res-tag">📅 Reservado</span>` : ""}${o.premio && o.status === "pendiente" ? `<span class="premio-tag">🎁 Completa la tarjeta</span>` : ""}${faltaAvisar(o) ? `<span class="falta-tag">💬 Falta avisar</span>` : ""}${pagoTag(o)}</div>
        ${env ? `<div class="dirbox"><b>${esc(o.direccion || "")}</b><a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent((o.direccion || "") + ", Mar del Plata")}" target="_blank" rel="noopener">Ver en Maps</a></div>` : ""}
        ${o.premio && o.status === "pendiente" ? `<div class="premiobox">Este pedido completa la tarjeta del Club. Premio elegido: <b>${esc(o.premio_txt || "a confirmar con el cliente")}</b>${/off/.test(o.premio_txt || "") ? " (ya descontado del total)" : ""}. Al tocar Entregado se canjea solo.</div>` : ""}
        <div class="meta"><span>${env ? "Entrega" : "Retiro"}: <b>${esc(o.retiro || "—")}</b></span><span>${pagoEdit(o)}</span>${o.nota ? `<span>Nota: <b>${esc(o.nota)}</b></span>` : ""}${o.last_touch_source ? `<span>Llegó por: <b>${esc(origenTxt(o.last_touch_source, o.last_touch_campaign))}</b></span>` : ""}</div>
        <div class="olines">${(o.items || []).map((i) => `<div><span>${i.qty}× ${esc(i.nombre)}${i.size ? ` (${esc(i.size)})` : ""}${i.detalle ? `<small class="det">${esc(i.detalle)}</small>` : ""}</span><span class="num">${money(i.subtotal)}</span></div>`).join("")}</div>
        <div class="otot"><span>Total</span><span class="num">${money(o.total)}</span></div>
        ${pagoBox(o)}
        ${cambioBox(o)}
        ${o.status === "pendiente" ? estadoBox(o) : ""}
        ${o.status === "pendiente" ? `<div class="confirm">
            ${P.cphEdit === o.id ? `<label>Número del chat de WhatsApp<input class="inp" data-cphone value="${esc(c.phone)}" inputmode="tel"></label>`
              : `<div class="cphone"><span>${c.n ? "Sello para" : club.activo === false ? "Club apagado, no suma sello ·" : "No llega al mínimo, no suma sello ·"} <b class="num">${esc(c.phone)}</b></span><button class="linkbtn" data-cphedit>Cambiar</button></div>`}
            <div class="acts"><button class="btn solid" data-deliver>Entregado ✓</button>${o.cambio || P.falta[o.id] ? "" : `<button class="linkbtn" data-falta>¿Falta algo?</button>`}<button class="linkbtn warn" data-cancel>${P.cancelArm === o.id ? "¿Seguro? Tocá de nuevo" : "Cancelar"}</button></div>
          </div>` : o.status === "entregado" ? `<p class="hintp">Entregado ${o.closed_at ? ago(o.closed_at) : ""} · ${o.sellos || 0} sello(s) sumado(s) a ${esc(pretty(o.phone))} · <a class="tocaja" href="caja.html#movs">Cobro en la Caja →</a></p>
            ${(o.avisos || {}).resena ? `<p class="hintp">✓ Le pedimos la reseña por WhatsApp ${ago(o.avisos.resena)}</p>` : `<a class="btn solid" style="margin-top:8px" target="_blank" rel="noopener" href="https://wa.me/${esc(o.wa_phone || o.phone)}?text=${encodeURIComponent(resenaTxt(o))}">Pedir reseña por WhatsApp</a>`}` : ""}
      </article>`;
    }).join("");
  }

  /* =================== CLUB =================== */
  function viewClub() {
    const club = P.settings.club || {};
    $("#view").innerHTML = `<h1 class="ph1">Setto Club</h1>
      <p class="muted">Tarjeta de ${club.meta || 8} sellos · Premio: <b>${esc(club.premio || "a definir")}</b> · <a class="tocaja" href="#ajustes/club">Cambialo en Ajustes</a>.</p>
      <div class="pgrid" style="margin-top:18px">
        <form class="pcard" id="cSearch"><b>Buscar cliente</b>
          <label>Celular<input class="inp" id="csPhone" inputmode="tel" placeholder="223 347-1277"></label>
          <button class="btn solid" type="submit">Buscar</button></form>
        <form class="pcard" id="cManual"><b>Sumar sellos a mano</b>
          <span class="hintp">Para pedidos por WhatsApp directo o por apps, o para corregir.</span>
          <div class="row2"><label>Celular<input class="inp" id="cmPhone" inputmode="tel" required></label><label>Nombre (opcional)<input class="inp" id="cmName"></label></div>
          <div class="row2"><label>Sellos (usá − para restar)<input class="inp" id="cmN" type="number" value="1" min="-20" max="20"></label>
          <label>Motivo<select class="inp" id="cmWhy"><option>WhatsApp directo</option><option>PedidosYa</option><option>Rappi</option><option>Uber Eats</option><option>Corrección</option><option>Otro</option></select></label></div>
          <div class="checks"><label><input type="checkbox" id="cmWa"> Aceptó recibir novedades por WhatsApp</label><label><input type="checkbox" id="cmAds"> Aceptó anuncios de Meta</label></div>
          <span class="hintp">Tildalo solo si el cliente te dijo que sí: así entra en las campañas. Si se había dado de baja, tiene que escribir ALTA al WhatsApp.</span>
          <button class="btn" type="submit">Sumar</button></form>
      </div>
      <div id="cResult"></div>
      <section class="sec" id="topSec"><div class="tophead"><h2>Top clientes</h2>
        <div class="topctl"><div class="chips" role="group" aria-label="Período">${TOP_PER.map(([k, l]) => `<button type="button" data-top-per="${k}" aria-pressed="${(P.topPer || "mes") === k}">${l}</button>`).join("")}</div>
        <label class="topshow"><input type="checkbox" id="topShow" ${P.topShow ? "checked" : ""}> Vista para mostrar</label></div></div>
        <div class="pcard topweb"><div class="topwebrow"><label class="topshow"><input type="checkbox" id="topWeb" ${(P.settings.top_club || {}).activo ? "checked" : ""}> Mostrar el Top del mes en la web</label>
          <label class="topshow">Puestos <select class="inp" id="topCuantos" style="width:auto">${[3, 5, 10].map((n) => `<option ${((P.settings.top_club || {}).cuantos || 5) === n ? "selected" : ""}>${n}</option>`).join("")}</select></label></div>
          <div class="row3 toppremios">${[1, 2, 3].map((n) => `<label>Premio del ${n}°<input class="inp" id="topP${n}" maxlength="40" placeholder="${["Ej: Una bebida de regalo", "Ej: Un mochi de regalo", "Ej: 10% off"][n - 1]}" value="${esc(((P.settings.top_club || {}).premios || [])[n - 1] || "")}"></label>`).join("")}</div>
          <span class="hintp">El premio se ve en la web debajo de cada puesto del podio. Si lo dejás vacío, sale el de siempre (bebida, mochi, 10% off). Cambiar este texto no cambia el código que llega por WhatsApp: eso se toca en Campañas.</span>
          <span class="hintp">En la web sale el nombre y la inicial del apellido, las compras y los sellos del mes. Al podio se le suma lo gastado redondeado (ej. "$171 mil"). Nunca el celular. Los clientes sin nombre no aparecen. Si alguien no quiere salir, abrí su ficha y tocá "Sacar del Top de la web".</span></div>
        <div id="topBox"><p class="muted">Cargando…</p></div>
        <p class="hintp" style="margin-top:10px">Suma los pedidos web entregados y las compras del local cobradas con celular. Lo cargado a mano en la Caja sin celular no entra. "Vista para mostrar" esconde celulares y redondea la plata del podio, como en la web (que muestra solo el Top del mes).</p></section>
      <section class="sec"><h2>Últimos clientes</h2><div class="clist" id="cList"><p class="muted">Cargando…</p></div></section>`;
    $("#cSearch").addEventListener("submit", (e) => { e.preventDefault(); openClient($("#csPhone").value); });
    $("#cManual").addEventListener("submit", async (e) => {
      e.preventDefault();
      const canales = [$("#cmWa").checked && "whatsapp", $("#cmAds").checked && "meta_ads"].filter(Boolean);
      try {
        const r = await API.addStamps($("#cmPhone").value, $("#cmName").value, parseInt($("#cmN").value, 10), $("#cmWhy").value);
        let extra = "";
        if (canales.length) {
          try { extra = permisoTxt(await API.consentimientoPanel(r.phone, canales)); }
          catch (_) { extra = " · No se pudo anotar el permiso (falta la migración 050)"; }
        }
        toast(`Listo: ahora tiene ${r.sellos} sello(s)${extra}`); openClient(r.phone); listClients(); e.target.reset();
      }
      catch (err) { toast(err.message); }
    });
    $("#topSec").addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.topPer) { P.topPer = b.dataset.topPer; document.querySelectorAll("#topSec [data-top-per]").forEach((x) => x.setAttribute("aria-pressed", x === b)); P.topMas = false; renderTop(); }
      else if (b.dataset.topMas !== undefined) { P.topMas = true; renderTop(); }
      else if (b.dataset.topClient && !P.topShow) { openClient(b.dataset.topClient); $("#cResult").scrollIntoView({ behavior: "smooth", block: "start" }); }
    });
    $("#topShow").addEventListener("change", (e) => { P.topShow = e.target.checked; renderTop(); });
    const guardarTopWeb = async () => {
      const v = { activo: $("#topWeb").checked, cuantos: +$("#topCuantos").value || 5, premios: [1, 2, 3].map((n) => $("#topP" + n).value.trim()) };
      try { await API.saveSetting("top_club", v); P.settings.top_club = v; toast(v.activo ? "Listo: el Top del mes ya se ve en la web" : "Listo: el Top ya no se ve en la web"); }
      catch (err) { toast(err.message); }
    };
    $("#topWeb").addEventListener("change", guardarTopWeb); $("#topCuantos").addEventListener("change", guardarTopWeb);
    [1, 2, 3].forEach((n) => $("#topP" + n).addEventListener("change", guardarTopWeb));
    listClients(); renderTop();
    if (P.client) openClient(P.client);
  }

  /* ---- Top clientes (leaderboard): quién más gastó en el período ---- */
  const TOP_PER = [["mes", "Este mes"], ["90", "Últimos 90 días"], ["todo", "Desde siempre"]];
  const topDesde = (k) => { const d = new Date(); if (k === "mes") return new Date(d.getFullYear(), d.getMonth(), 1).toISOString(); if (k === "90") return new Date(d.getTime() - 90 * 864e5).toISOString(); return null; };
  // "Lucía Martínez" → "Lucía M.": en la vista para mostrar nunca va el apellido entero ni el celular
  const nombreCorto = (n) => { const p = String(n || "").trim().split(/\s+/).filter(Boolean); if (!p.length) return "Cliente Setto"; const a = p[0][0].toUpperCase() + p[0].slice(1).toLowerCase(); return p[1] ? `${a} ${p[1][0].toUpperCase()}.` : a; };
  const milTxt = (n) => `$${Math.round((Number(n) || 0) / 1000).toLocaleString("es-AR")} mil`; // como sale en la web (solo el podio)
  async function renderTop() {
    const box = $("#topBox"); if (!box) return;
    const per = P.topPer || "mes", show = !!P.topShow, meta = (P.settings.club || {}).meta || 8;
    let l;
    try { l = await API.leaderboard(topDesde(per)); } catch (e) { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    if ($("#topBox") !== box || (P.topPer || "mes") !== per) return; // cambiaron de período mientras cargaba
    if (!l.length) { box.innerHTML = `<p class="muted">${per === "mes" ? "Este mes todavía no hay compras con celular." : "Todavía no hay compras con celular en este período."}</p>`; return; }
    const nom = (r) => esc(show ? nombreCorto(r.nombre) : r.nombre || "Sin nombre");
    const comp = (r) => `${r.compras} compra${r.compras === 1 ? "" : "s"}`;
    const det = (r) => show ? comp(r) : `${comp(r)}${r.web && r.local ? ` · ${r.web} web, ${r.local} local` : r.local ? " · local" : " · web"}`;
    const tag = show ? "div" : "button", attrs = (r) => show ? "" : `type="button" data-top-client="${esc(r.phone)}"`;
    const podio = l.slice(0, 3).map((r, i) => `<${tag} class="topcard p${i + 1}" ${attrs(r)}>
        ${i === 0 ? '<img class="topmochi" src="img/mochito-campeon.png" alt="">' : ""}<span class="toprank">${i + 1}</span>
        <b class="topname">${nom(r)}</b>
        <span class="topmoney num">${show ? milTxt(r.gastado) : money(r.gastado)}</span>
        <span class="topdet">${det(r)}</span><span class="topsel">${r.sellos}/${meta} sellos</span>${r.top_oculto ? '<span class="topoc">No sale en la web</span>' : ""}</${tag}>`).join("");
    const resto = l.slice(3, P.topMas ? 25 : 10);
    const lista = resto.map((r, i) => `<${tag} class="citem toprow" ${attrs(r)}>
        <span class="toprk num">${i + 4}</span><span class="topmid"><b>${nom(r)}</b> <span class="muted">${det(r)}</span>${r.top_oculto ? ' <span class="topoc">No sale en la web</span>' : ""}</span>
        <span class="num">${show ? `${r.sellos}/${meta} sellos` : `<b>${money(r.gastado)}</b>`}</span></${tag}>`).join("");
    box.innerHTML = `<div class="toppodio">${podio}</div>${lista ? `<div class="clist" style="margin-top:12px">${lista}</div>` : ""}
      ${!P.topMas && l.length > 10 ? `<button class="linkbtn" type="button" data-top-mas style="margin-top:10px">Ver hasta el puesto 25</button>` : ""}`;
  }
  async function listClients() {
    try {
      const l = await API.listCustomers();
      $("#cList").innerHTML = l.length ? l.map((c) => `<button class="citem" data-client="${esc(c.phone)}"><span><b>${esc(c.nombre || "Sin nombre")}</b> <span class="muted num">${esc(pretty(c.phone))}</span></span><span class="num"><b>${c.sellos}</b> sello${c.sellos === 1 ? "" : "s"}${c.canjes ? ` · ${c.canjes} canje${c.canjes === 1 ? "" : "s"}` : ""}</span></button>`).join("")
        : `<p class="muted">Todavía no hay clientes con sellos.</p>`;
    } catch (e) { $("#cList").innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  }
  async function openClient(phone) {
    const box = $("#cResult"); if (!box) return;
    try {
      const r = await API.findCustomer(phone); P.client = r.phone;
      let crm = null; try { crm = API.crmCliente ? await API.crmCliente(r.phone) : null; } catch (_) { crm = null; } // sin migración 031: no se muestra
      let cons = null; try { cons = API.consentimientos ? await API.consentimientos(r.phone) : null; } catch (_) { cons = null; } // sin migración 030: no se muestra
      const meta = (P.settings.club || {}).meta || 8, c = r.customer || { sellos: 0, canjes: 0 };
      const stamps = Array.from({ length: meta }, (_, i) => `<div class="stamp ${i < c.sellos ? "on" : ""} ${i === meta - 1 ? "gift" : ""}">${i < c.sellos ? '<img src="img/mochito-run.png" alt="">' : i === meta - 1 ? "★" : i + 1}</div>`).join("");
      box.innerHTML = `<section class="sec"><div class="pcard">
        <div class="who2"><b>${esc(c.nombre || "Sin nombre")}</b><span class="num">${esc(pretty(r.phone))}</span><a class="chat" href="https://wa.me/${esc(r.phone)}" target="_blank" rel="noopener">Abrir chat</a></div>
        ${r.customer ? "" : `<p class="hintp">Todavía no tiene sellos. Sumale uno a mano para crearlo.</p>`}
        <div class="stamps sm" style="grid-template-columns:repeat(${Math.min(meta, 10)},1fr)">${stamps}</div>
        <p><b class="num">${c.sellos}</b> de ${meta} sellos · ${c.canjes} canje(s)</p>
        <div class="acts"><button class="btn" data-cadd="1">+1 sello</button><button class="btn" data-cadd="-1">−1</button>
          <button class="btn solid" data-redeem ${c.sellos >= meta ? "" : "disabled style='opacity:.5'"}>Canjear premio</button></div>
        ${r.customer ? `<div class="acts"><button class="linkbtn" data-top-oc="${c.top_oculto ? "0" : "1"}">${c.top_oculto ? "Volver a mostrar en el Top de la web" : "Sacar del Top de la web"}</button></div>` : ""}
        ${crm ? crmHtml(crm) : ""}
        ${cons ? consentHtml(cons) : ""}
        <b style="margin-top:6px">Historial</b>
        <div class="hist">${(r.events || []).map((e) => `<div><span>${esc(e.motivo || "")} <span class="muted">${ago(e.created_at)}</span></span><span class="${e.delta > 0 ? "pos" : "neg"} num">${e.delta > 0 ? "+" : ""}${e.delta}</span></div>`).join("") || '<span class="muted">Sin movimientos.</span>'}</div>
        ${(r.orders || []).length ? `<b>Pedidos</b><div class="hist">${r.orders.map((o) => `<div><span>${esc(o.code)} · ${esc(o.status)}${o.status === "pendiente" && o.pagado_at ? " · pagado" : ""} <span class="muted">${ago(o.created_at)}</span></span><span class="num">${money(o.total)}</span></div>`).join("")}</div>` : ""}
      </div></section>`;
    } catch (e) { box.innerHTML = `<p class="err" style="margin-top:14px">${esc(e.message)}</p>`; }
  }

  const origenTxt = (src, camp) => [src, camp].filter(Boolean).join(" · ");
  function crmHtml(c) {
    const fecha = (d) => (d ? new Date(d).toLocaleDateString("es-AR", { day: "numeric", month: "short" }) : "—");
    return `<b style="margin-top:6px">Resumen</b><div class="hist">
      <div><span>Compras entregadas</span><span class="num">${c.compras || 0} · ${money(c.total_gastado || 0)}</span></div>
      <div><span>Primera / última compra</span><span class="num">${fecha(c.primera_compra)} / ${fecha(c.ultima_compra)}</span></div>
      ${(c.favoritos || []).length ? `<div><span>Lo que más pide</span><span>${c.favoritos.map((f) => `${esc(f.nombre || f.id)} ×${f.qty}`).join(", ")}</span></div>` : ""}
      <div><span>Llegó por primera vez</span><span>${esc(origenTxt(c.first_touch_source, c.first_touch_campaign) || "sin dato")}</span></div>
      ${c.last_touch_source ? `<div><span>Último origen</span><span>${esc(origenTxt(c.last_touch_source, c.last_touch_campaign))}</span></div>` : ""}
    </div>`;
  }
  // permisos de marketing: vale el último registro de cada canal. El equipo puede dar de baja y anotar un sí que dijo el cliente,
  // pero no volver a dar de alta a quien se dio de baja (eso solo con ALTA por WhatsApp).
  const CANALES = [["whatsapp", "Novedades por WhatsApp"], ["meta_ads", "Anuncios de Meta"]];
  const ORIGEN = { checkout_web: "al pedir en la web", preferencias_web: "desde la web", panel: "desde el panel", whatsapp: "por WhatsApp", maquinita: "desde la maquinita" };
  const permisoTxt = (r) => (r.otorgados || []).length ? " · Ya entra en las campañas" : (r.dados_de_baja || []).length ? " · Se había dado de baja: tiene que escribir ALTA al WhatsApp" : "";
  function consentHtml(l) {
    return `<b style="margin-top:6px">Permisos de marketing</b><div class="hist">${CANALES.map(([k, nom]) => {
      const u = l.find((x) => x.canal === k), si = u && u.estado === "otorgado";
      return `<div><span>${nom} · ${si ? "<b>Sí</b>" : u ? "Se dio de baja" : "No"} <span class="muted">${u ? `${ORIGEN[u.origen] || u.origen} · ${ago(u.created_at)}` : "nunca lo aceptó"}</span></span>${si ? `<button class="linkbtn" data-baja="${k}">Dar de baja</button>` : u ? "" : `<button class="linkbtn" data-alta="${k}">Anotar que aceptó</button>`}</div>`;
    }).join("")}</div>`;
  }

  /* =================== CAMPAÑAS (WhatsApp y públicos de Meta) =================== */
  const SEGS = [["nuevos", "Clientes nuevos", "1 compra: incentivo para la segunda"], ["recurrentes", "Recurrentes", "3 compras o más: acceso anticipado a sets"],
    ["fans_mochis", "Fans de los mochis", "3+ mochis y más mochis que bebidas: lanzamientos de sabores"], ["bebidas", "Compran bebidas", "Novedades de matcha y lattes"],
    ["inactivos", "Inactivos", "Sin compras hace más de 45 días: campaña de regreso"],
    ["cerca_premio", "Cerca del premio del Club", "Les faltan 1 o 2 sellos: un empujón para completar la tarjeta"], ["premio_listo", "Premio del Club sin canjear", "Completaron la tarjeta y todavía no usaron el premio"],
    ["todos", "Todos", "Cualquiera con permiso"]];
  const segNom = (k) => (SEGS.find((x) => x[0] === k) || [k, k])[1];
  const EST_C = { borrador: "pendiente", enviando: "pendiente", enviada: "entregado", error: "cancelado" };
  // Machete fijo al pie de Campañas: qué hace cada herramienta, qué estrategia conviene y qué mirar cuando haya datos
  const MACHETE = `<section class="sec machete"><h2>Machete de campañas</h2>
    <p class="muted">Para tener a mano. Los números marcados con ≈ son referencias para arrancar: ajustalos con tus propios datos.</p>
    <details class="pcard" open><summary>Cómo encaja todo</summary>
      <ol>
        <li>El cliente arma el pedido en la web y lo manda por WhatsApp. Si dejó las casillas tildadas, queda con permiso para <b>novedades por WhatsApp</b> y/o <b>anuncios de Meta</b>. Si lo sumás al Club a mano, tildá "Aceptó…" solo si el cliente te dijo que sí.</li>
        <li>Al tocar <b>Entregado</b>, la compra viaja a Meta (aparece como "Compra STT-…" en Envíos a Meta). Así Meta aprende quién compra de verdad.</li>
        <li>Con cada compra entregada el cliente cae en un <b>segmento</b> (nuevos, recurrentes, fans de los mochis…). Los números de la tabla de arriba son "con permiso de WhatsApp · con permiso de anuncios".</li>
        <li>Con esos segmentos hacés dos cosas: <b>campañas de WhatsApp</b> (le escribís directo) y <b>públicos de Meta</b> (para anuncios en Instagram/Facebook).</li>
      </ol>
    </details>
    <details class="pcard"><summary>Qué hace cada herramienta</summary>
      <p><b>Campaña de WhatsApp.</b> Manda una plantilla aprobada por Meta a todo un segmento. Cada mensaje de marketing se paga (≈ US$0,06 por persona en Argentina; el valor exacto está en WhatsApp Manager → Facturación). Siempre lleva el botón "No quiero más novedades" y quien lo toca sale solo.</p>
      <p><b>Avisos del pedido.</b> "Recibido", "En preparación", "Listo" y la reseña salen solos y gratis porque el cliente te escribió hace menos de 24 h. No son campañas: no hace falta permiso de novedades.</p>
      <p><b>Público de Meta ("Setto · segmento").</b> Una lista de celulares cifrados que Meta cruza con sus cuentas. Sirve para tres cosas: mostrarle anuncios solo a ese grupo, <b>excluirlo</b> (no pagar por mostrarle "conocé Setto" a quien ya compra) o crear un <b>público similar</b> (gente parecida a tus clientes). Meta pide ≈100 personas reconocidas para usarlo: antes de eso, solo juntá.</p>
      <p><b>Envíos a Meta.</b> El registro de lo que viajó: compras y públicos. Si ves <b>error</b>, el detalle dice qué falta (permisos, condiciones, token).</p>
    </details>
    <details class="pcard"><summary>Estrategia por segmento</summary>
      <div class="hist mach-tab">
        <div><span><b>Clientes nuevos</b> · que vuelva una segunda vez</span><span>3 a 7 días después de la 1ª compra · <code>segunda_compra_v2</code> con un motivo concreto (sello doble, mochi de regalo en el próximo set)</span></div>
        <div><span><b>Recurrentes</b> · que se sientan parte</span><span>Acceso 24 h antes a cada drop o set nuevo · <code>lanzamiento_sabor_v2</code></span></div>
        <div><span><b>Fans de los mochis</b> · sabores nuevos</span><span>El día que sale un mochi nuevo · <code>lanzamiento_sabor_v2</code> con el sabor</span></div>
        <div><span><b>Compran bebidas</b> · lattes y matcha</span><span>Cuando sale un dirty nuevo o arranca el calor · <code>lanzamiento_sabor_v2</code></span></div>
        <div><span><b>Inactivos</b> · que vuelvan</span><span>A los 45 días sin comprar, una sola vez · <code>te_extranamos_v2</code> con una razón para volver (algo nuevo, no solo descuento)</span></div>
        <div><span><b>Todos</b> · lo grande</span><span>Solo para lo que le importa a cualquiera: apertura del local, drop especial. Máximo 1 por mes</span></div>
      </div>
      <p class="hintp">El aviso de drops ("Avisame por WhatsApp" de la edición especial) es aparte: le llega a los anotados y no cuenta como campaña.</p>
    </details>
    <details class="pcard"><summary>Anuncios de Meta: qué hacer según cuántos haya</summary>
      <p><b>Menos de 100 en "Todos".</b> Los públicos todavía no sirven. Anunciá por ubicación (Mar del Plata, radio chico) e intereses (café, postres, cultura japonesa), con destino a la web para que el pixel aprenda. Tocá "Actualizar públicos" una vez por semana para que se vayan llenando.</p>
      <p><b>Más de 100.</b> Creá en el Administrador de anuncios un <b>público similar al 1%</b> de "Setto · todos" y combinalo con ubicación Mar del Plata. En las campañas para conseguir clientes nuevos, <b>excluí</b> "Setto · todos".</p>
      <p><b>Recuperar carritos.</b> Público del pixel: gente que agregó al carrito en los últimos 7 días y no compró. Anuncio con el producto y un empujón ("el set te espera").</p>
    </details>
    <details class="pcard"><summary>Reglas para no quemar el número</summary>
      <ul>
        <li>Máximo <b>1 campaña por semana</b> a la misma persona (2 a 4 por mes en total).</li>
        <li>Siempre <b>Mandar prueba</b> a tu número antes de mandar al segmento.</li>
        <li>Mandá en horario de antojo: ≈ 11–12 h o 16–18 h, nunca de noche.</li>
        <li>Las casillas de permiso vienen tildadas: si las bajas suben, frená y espaciá. Mirá la <b>calidad del número</b> en WhatsApp Manager (verde = bien, amarillo = bajar el ritmo, rojo = parar).</li>
        <li>Plantillas nuevas: Meta las revisa (puede tardar de minutos a 1 día). No pongas variables al principio ni al final del texto.</li>
      </ul>
    </details>
    <details class="pcard"><summary>Cuando haya datos: qué mirar y qué hacer</summary>
      <div class="hist mach-tab">
        <div><span><b>Bajas por campaña</b> (bajas ÷ enviados, en "Respuestas y bajas")</span><span>Menos de 1%: bien · más de 2%: ese mensaje o ese segmento no va, cambiá el texto o mandá menos seguido</span></div>
        <div><span><b>Pedidos en las 48 h siguientes</b> (Pedidos y Clientes, origen whatsapp)</span><span>Compará campañas entre sí: repetí el tipo de mensaje que más pedidos trajo, dejá de mandar el que no trae</span></div>
        <div><span><b>Segunda compra</b> (de "Clientes nuevos" cuántos pasan a 2 compras en 30 días)</span><span>Menos de ≈20%: el incentivo de la 2ª compra es flojo, probá uno más tentador</span></div>
        <div><span><b>Con error</b> en una campaña</span><span>Unos pocos es normal (números sin WhatsApp o que Meta frenó por saturación). Si son muchos, revisá la plantilla</span></div>
        <div><span><b>Costo por compra</b> en Meta (Administrador de anuncios)</span><span>Si pasa ≈30% del ticket promedio, pausá ese anuncio y probá otra foto o video</span></div>
        <div><span><b>Inactivos que vuelven</b> después de <code>te_extranamos_v2</code></span><span>Si casi nadie vuelve, el problema no es el mensaje: preguntales por WhatsApp qué pasó</span></div>
      </div>
    </details>
    <details class="pcard"><summary>Glosario rápido</summary>
      <ul>
        <li><b>Plantilla:</b> texto aprobado por Meta. Es lo único que se puede mandar a alguien que no te escribió en las últimas 24 h.</li>
        <li><b>Ventana de 24 h:</b> desde el último mensaje del cliente podés escribirle libre y gratis.</li>
        <li><b>Compra a Meta (CAPI):</b> el aviso de que un pedido se entregó, con el mismo código que el pixel, para que Meta no la cuente doble.</li>
        <li><b>Público personalizado:</b> tu lista de clientes adentro de Meta. <b>Similar:</b> gente que se parece a esa lista.</li>
        <li><b>UTM:</b> la etiqueta en los links (por ejemplo utm_source=whatsapp) que te dice de dónde llegó cada pedido.</li>
      </ul>
    </details>
  </section>`;
  /* ---- Plantillas de WhatsApp: se arman acá, se ven como llegan y se mandan a Meta para aprobar ---- */
  const TP = window.SettoPlantillas;
  const MOTIVO = { INVALID_FORMAT: "formato inválido (revisá variables y botones)", TAG_CONTENT_MISMATCH: "el texto no coincide con la categoría", PROMOTIONAL: "contenido promocional no permitido",
    ABUSIVE_CONTENT: "contenido no permitido", INCORRECT_CATEGORY: "categoría incorrecta", SCAM: "parece engañoso" };
  const tplDe = (nombre) => (P.tpls || []).find((t) => t.nombre === nombre);
  function tplEditorHTML() {
    return `<form class="pcard wide tpled" id="tplForm" novalidate><div class="tplgrid"><div class="tplcampos">
      <div class="row2"><label>Nombre para Meta<input class="inp" name="nombre" required placeholder="lanzamiento_lemon_pie" autocomplete="off" spellcheck="false"></label>
        <label>Título (opcional)<input class="inp" name="encabezado" maxlength="60" placeholder="Sabor nuevo 🍋" autocomplete="off"></label></div>
      <span class="hintp">Minúsculas y guion bajo. Un nombre que ya borraste en Meta no se puede volver a usar.</span>
      <label>Mensaje<textarea class="inp" name="cuerpo" rows="6" maxlength="1024" placeholder="Hola {{1}}, ya salió el mochi de Lemon pie: crema de limón y merengue. Lo pedís en la web desde hoy."></textarea></label>
      <div class="acts tplins"><button class="btn" type="button" data-tpl-ins="nombre">+ Nombre del cliente</button><button class="btn" type="button" data-tpl-ins="var">+ Otra variable</button><button class="btn" type="button" data-tpl-ins="b">*Negrita*</button></div>
      <div id="tplVars" class="tplvars"></div>
      <label>Pie (opcional, letra chica gris)<input class="inp" name="pie" maxlength="60" placeholder="Setto · Mar del Plata" autocomplete="off"></label>
      <fieldset class="tplbtns"><legend>Botones</legend>
        <p class="hintp"><b>${esc(TP.BAJA)}</b> va siempre: quien lo toca sale de las campañas solo.</p>
        <label>Respuesta rápida (opcional)<input class="inp" name="respuesta" maxlength="25" placeholder="Info"></label>
        <span class="hintp">Si lo tocan, te llega como mensaje y tenés 24 h para responderle gratis desde WhatsApp.</span>
        <label class="chk"><input type="checkbox" name="conlink"> Botón a la web</label>
        <div class="row2" id="tplLink" hidden><label>Texto del botón<input class="inp" name="linktexto" maxlength="25" value="Ver la carta"></label>
          <label>Lleva a<select class="inp" name="destino"><option value="inicio">La carta (inicio)</option><option value="especial">Edición especial</option></select></label></div>
      </fieldset>
      <p class="hintp">Categoría <b>marketing</b> · español (Argentina). Meta la revisa: de minutos a 1 día.</p>
      <ul class="err tplerr" id="tplErr"></ul>
      <div class="acts"><button class="btn solid" type="submit" id="tplMandar">Mandar a Meta para aprobar</button><button class="btn" type="button" id="tplCancelar">Cancelar</button></div>
    </div><div class="tplprev"><span class="eyebrow">Así le llega</span><div id="tplPrev"></div><span class="hintp">Los valores resaltados cambian en cada campaña.</span></div></div></form>`;
  }
  function tplLeer() {
    const f = $("#tplForm"), v = (k) => f.elements[k].value;
    return { nombre: v("nombre").trim(), idioma: "es_AR", encabezado: v("encabezado").trim(), cuerpo: v("cuerpo"), ejemplos: P.tplEj.slice(0, TP.cantidad(v("cuerpo"))),
      pie: v("pie").trim(), respuesta: v("respuesta").trim(), link: f.elements.conlink.checked ? { texto: v("linktexto").trim(), destino: v("destino") } : null };
  }
  function tplPintar() {
    const p = tplLeer(), n = TP.cantidad(p.cuerpo), box = $("#tplVars");
    if (box.children.length !== n) box.innerHTML = Array.from({ length: n }, (_, i) => `<label>{{${i + 1}}} · ejemplo para Meta<input class="inp" data-tpl-ej="${i}" value="${esc(P.tplEj[i] || "")}" placeholder="${i === 0 ? "Isa" : "Lemon pie"}"></label>`).join("");
    $("#tplLink").hidden = !p.link;
    $("#tplPrev").innerHTML = TP.burbuja(TP.desdeEditor(p));
    const errs = TP.validar(p); P.tplErrs = errs;
    $("#tplErr").innerHTML = P.tplTocado ? errs.map((e) => `<li>${esc(e)}</li>`).join("") : "";
  }
  function tplAbrir() {
    const ed = $("#tplEditor"); P.tplEj = []; P.tplTocado = false;
    ed.innerHTML = tplEditorHTML(); ed.hidden = false; $("#tplNueva").hidden = true;
    const f = $("#tplForm");
    f.addEventListener("input", (e) => {
      if (e.target.dataset.tplEj !== undefined) P.tplEj[+e.target.dataset.tplEj] = e.target.value;
      if (e.target.name === "encabezado" && !f.elements.nombre.dataset.propio && !f.elements.nombre.value) f.elements.nombre.placeholder = TP.slug(e.target.value) || "lanzamiento_lemon_pie";
      if (e.target.name === "nombre") { f.elements.nombre.dataset.propio = "1"; const s = TP.slug(e.target.value); if (s !== e.target.value && /[A-ZÁÉÍÓÚÑ ]/.test(e.target.value)) e.target.value = s; }
      tplPintar();
    });
    f.addEventListener("click", (e) => {
      const b = e.target.closest("[data-tpl-ins]"); if (!b) return;
      const ta = f.elements.cuerpo, a = ta.selectionStart ?? ta.value.length, z = ta.selectionEnd ?? a;
      let ins;
      if (b.dataset.tplIns === "b") ins = "*" + (ta.value.slice(a, z) || "texto") + "*";
      else { const k = Math.max(0, ...TP.variables(ta.value)) + 1; ins = `{{${k}}}`; if (b.dataset.tplIns === "nombre") P.tplEj[k - 1] = P.tplEj[k - 1] || "Isa"; }
      ta.value = ta.value.slice(0, a) + ins + ta.value.slice(z); ta.focus(); ta.selectionStart = ta.selectionEnd = a + ins.length;
      tplPintar();
    });
    $("#tplCancelar").addEventListener("click", () => { ed.hidden = true; ed.innerHTML = ""; $("#tplNueva").hidden = false; });
    f.addEventListener("submit", async (e) => {
      e.preventDefault(); P.tplTocado = true;
      const p = tplLeer(); if (!p.nombre) p.nombre = f.elements.nombre.placeholder !== "lanzamiento_lemon_pie" ? f.elements.nombre.placeholder : "";
      f.elements.nombre.value = p.nombre; tplPintar();
      if (P.tplErrs.length) { toast("Revisá lo marcado en rojo"); return; }
      if (!confirm(`¿Mandar "${p.nombre}" a Meta para aprobar? Después no se puede editar: para cambiarla hay que hacer otra con otro nombre.`)) return;
      const b = $("#tplMandar"); b.disabled = true;
      try { await API.createTemplate(p); toast("Listo: Meta la está revisando"); ed.hidden = true; ed.innerHTML = ""; $("#tplNueva").hidden = false; cargarPlantillas(); }
      catch (err) { toast(err.message); b.disabled = false; }
    });
    tplPintar(); f.elements.encabezado.focus();
  }
  async function cargarPlantillas() {
    try {
      P.tpls = await API.listTemplates();
      $("#tplList").innerHTML = P.tpls.length ? P.tpls.map((t) => { const [lbl, cls] = TP.estado(t.estado); return `<article class="pcard tplcard">
        <div class="ohead"><b>${esc(t.nombre)}</b><span class="st ${cls}">${lbl}</span></div>
        ${t.motivo ? `<p class="err">Motivo: ${esc(MOTIVO[t.motivo] || t.motivo)}</p>` : ""}
        ${TP.burbuja(t)}
        ${t.estado === "APPROVED" ? `<div class="acts"><button class="btn" data-tpl-usar="${esc(t.nombre)}">Usar en campaña</button></div>` : t.estado === "PENDING" ? '<span class="hintp">Meta la está revisando. Tocá "Actualizar estado" en un rato.</span>' : ""}
      </article>`; }).join("") : '<p class="muted">Todavía no hay plantillas. Armá la primera con "+ Nueva plantilla".</p>';
    } catch (e) { P.tpls = null; $("#tplList").innerHTML = `<p class="err">${esc(e.message)}</p>`; }
    campPlantillaCampo(); campResumen($("#campForm")); campResumen($("#autoForm")); pintarInicio();
  }
  // campo "Plantilla" de una campaña o automática: lista de aprobadas si se pudieron leer de Meta; si no, nombre a mano como antes
  const FORMS_TPL = ["#campForm", "#autoForm"];
  function campPlantillaCampo(f) {
    if (!f) { FORMS_TPL.forEach((q) => $(q) && campPlantillaCampo($(q))); return; }
    const box = f.querySelector("[data-tplbox]");
    const elegida = (box.querySelector("[name=plantilla]") || {}).value || "";
    if (P.tpls) {
      const ok = P.tpls.filter((t) => t.estado === "APPROVED");
      const fuera = elegida && !ok.some((t) => t.nombre === elegida); // borrador que se edita con una plantilla que Meta todavía no aprobó
      box.innerHTML = `<label>Plantilla aprobada<select class="inp" name="plantilla" required><option value="">${ok.length ? "Elegí una…" : "Todavía no hay aprobadas"}</option>${ok.map((t) => `<option value="${esc(t.nombre)}"${t.nombre === elegida ? " selected" : ""}>${esc(t.nombre)}</option>`).join("")}${fuera ? `<option value="${esc(elegida)}" selected>${esc(elegida)} · todavía no aprobada</option>` : ""}</select></label>`;
    } else {
      box.innerHTML = `<div class="row2"><label>Plantilla aprobada (nombre exacto)<input class="inp" name="plantilla" required placeholder="lanzamiento_sabor" value="${esc(elegida)}"></label>
        <label>Idioma de la plantilla<input class="inp" name="idioma" value="es_AR"></label></div>
        <label>Variables del texto, una por línea, en orden ({nombre} = nombre del cliente)<textarea class="inp" name="variables" rows="3" placeholder="{nombre}&#10;Lemon pie"></textarea></label>`;
    }
    campVars(f);
  }
  // botón de respuesta rápida de la plantilla (no el de baja): en las campañas se le puede poner una respuesta automática (migración 076)
  const botonResp = (t) => ((t && t.botones) || []).find((b) => b.tipo === "QUICK_REPLY" && !/^no quiero m[aá]s/i.test(b.texto || ""));
  function campResp(f) {
    const box = f.querySelector("[data-respbox]"); if (!box) return;
    const b = botonResp(P.tpls && tplDe((f.elements.plantilla || {}).value));
    box.hidden = !b && !f.elements.respuesta_auto.value; if (b) box.querySelector("[data-resplbl]").textContent = `Respuesta automática cuando tocan "${b.texto}" (opcional)`;
  }
  function campVars(f) {
    campResp(f);
    const t = P.tpls && tplDe((f.elements.plantilla || {}).value), box = f.querySelector("[data-varsbox]");
    if (!t && P.tpls && f.dataset.edit) { // la plantilla no está en Meta (todavía): las variables se editan a mano
      box.innerHTML = `<label>Variables del texto, una por línea, en orden ({nombre} = nombre del cliente)<textarea class="inp" name="variables" rows="3">${esc((f._vars || []).join("\n"))}</textarea></label>`; return; }
    if (!t) { box.innerHTML = ""; return; }
    const n = TP.cantidad(t.cuerpo), prev = [...box.querySelectorAll("[data-cvar]")].map((x) => x.value);
    box.innerHTML = `${n ? `<div class="tplvars">${Array.from({ length: n }, (_, i) => `<label>Qué va en {{${i + 1}}}<input class="inp" data-cvar="${i}" required value="${esc(prev[i] ?? (i === 0 && /^hola\b/i.test(t.cuerpo) ? "{nombre}" : ""))}" placeholder="${esc(t.ejemplos[i] || "")}"></label>`).join("")}</div>
      <span class="hintp">Escribí <b>{nombre}</b> para poner el primer nombre de cada cliente.${esProducto(f) ? " <b>{producto}</b> pone el nombre del producto en promo." : ""}${esTop(f) ? " Del Top: <b>{puesto}</b> (1, 2…), <b>{mes}</b> (ej. noviembre) y <b>{premio}</b> (lo que ve el cliente del código, ej. Bebida de regalo)." : ""}${esPremio(f) ? " Para el premio: <b>{premio}</b> (ej. 10% off), <b>{codigo}</b> (MAQ-…) y <b>{vence}</b> (ej. el jueves 30/10 a las 18:40)." : " Con <b>{codigo}</b> le mandás un código de descuento personal (lo elegís abajo)."} <b>{favorito}</b> pone lo que más pidió cada uno y <b>{ultimo}</b>, lo último (si nunca pidió por la web, lo más vendido). Del Club: <b>{sellos}</b> (cuántos tiene), <b>{faltan}</b> (cuántos le faltan) y <b>{meta}</b> (de cuántos es la tarjeta).</span>` : ""}
      <div class="tplprev"><span class="eyebrow">Así le llega</span><div data-prev></div></div>`;
    campPrev(f);
  }
  const esPremio = (f) => f.id === "autoForm" && (f.elements.disparador || {}).value === "premio";
  const esProducto = (f) => f.id === "autoForm" && (f.elements.disparador || {}).value === "producto";
  const esTop = (f) => f.id === "autoForm" && (f.elements.disparador || {}).value === "top";
  function campPrev(f) {
    const t = P.tpls && tplDe((f.elements.plantilla || {}).value), el = f.querySelector("[data-prev]"); if (!t || !el) return;
    el.innerHTML = TP.burbuja(t, [...f.querySelectorAll("[data-cvar]")].map((x) => x.value));
  }
  // plantilla + variables del formulario (con o sin la lista de Meta); null si falta algo
  function leerTplForm(f) {
    const d = Object.fromEntries(new FormData(f)), t = P.tpls && tplDe(d.plantilla);
    const variables = t ? [...f.querySelectorAll("[data-cvar]")].map((x) => x.value.trim()) : (d.variables || "").split("\n").map((x) => x.trim()).filter(Boolean);
    if (t && variables.some((v) => !v)) { toast("Completá qué va en cada variable"); return null; }
    return { d, plantilla: (d.plantilla || "").trim(), idioma: t ? t.idioma || "es_AR" : (d.idioma || "es_AR").trim(), variables };
  }
  // formularios de campaña y automática: elegir plantilla, variables y vista previa
  function enganchar(f, guardar) {
    f.addEventListener("change", (e) => { if (e.target.name === "plantilla" || e.target.name === "disparador") campVars(f); });
    f.addEventListener("input", (e) => { if (e.target.dataset.cvar !== undefined) campPrev(f); });
    f.addEventListener("submit", async (e) => {
      e.preventDefault(); const v = leerTplForm(f); if (!v) return;
      const premio = esPremio(f); // en las de premio, {codigo} y {vence} son los del premio de la maquinita
      const pe = premio ? null : promoChequeo(v); if (pe) { toast(pe); return; }
      v.promo = v.d.promo_id && !premio ? { promo_id: v.d.promo_id } : {}; // solo si eligió uno (sin la migración 053 la columna no existe)
      try { await guardar(v); f.reset(); campVars(f); } catch (err) { toast(err.message); }
    });
  }

  /* ---- Gasto de WhatsApp: lo que cobra Meta, leído de su reporte (pricing analytics) ---- */
  const CAT_WA = { MARKETING: "Marketing (campañas y automáticas)", UTILITY: "Utilidad (avisos del pedido)", SERVICE: "Servicio (respuestas a clientes)", AUTHENTICATION: "Autenticación", MARKETING_LITE: "Marketing liviano" };
  async function cargarGasto() {
    const box = $("#gastoBox"); if (!box) return;
    const atras = P.gastoAtras || 0;
    try {
      const g = await API.waGasto(atras);
      const plata = (n) => `${g.moneda === "USD" ? "US$" : g.moneda + " "}${Number(n || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      const cats = Object.entries(g.categorias || {}).sort((a, b) => b[1].costo - a[1].costo || b[1].volumen - a[1].volumen);
      const max = Math.max(0.01, ...(g.dias || []).map((d) => d.costo));
      box.innerHTML = `<div class="sub" style="margin:0">${[[0, "Este mes"], [1, "Mes pasado"]].map(([k, l]) => `<button class="ptab" data-gmes="${k}" aria-selected="${atras === k}">${l}</button>`).join("")}</div>
        <div class="gasto"><b class="num">${plata(g.total)}</b><span class="hintp">${g.volumen} ${g.volumen === 1 ? "mensaje" : "mensajes"} · ${g.gratis} gratis${g.demo ? " · datos de ejemplo (modo demo)" : ""}</span></div>
        ${cats.length ? `<div class="hist">${cats.map(([k, x]) => `<div><span>${esc(CAT_WA[k] || k)} <span class="muted">${x.volumen} ${x.volumen === 1 ? "mensaje" : "mensajes"}</span></span><span class="num">${x.costo ? plata(x.costo) : "gratis"}</span></div>`).join("")}</div>` : '<p class="muted">Sin mensajes en este período.</p>'}
        ${(g.dias || []).some((d) => d.costo) ? `<div class="gbar" aria-label="Gasto por día">${g.dias.map((d) => `<i style="height:${Math.max(4, Math.round((d.costo / max) * 100))}%" title="${d.fecha.slice(8)}/${d.fecha.slice(5, 7)}: ${plata(d.costo)} · ${d.volumen} mensajes"></i>`).join("")}</div>` : ""}
        <span class="hintp">Lo que cobra Meta, según su propio reporte (puede tardar unas horas en actualizarse). Marketing se paga siempre; las respuestas a quien te escribió en las últimas 24 h son gratis. Ya no hay un cupo de mensajes gratis por mes: lo gratis depende del tipo de mensaje.</span>`;
    } catch (e) { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  }

  /* ---- Campañas automáticas: después de la última compra, premio de la maquinita por vencer o promo de un producto ---- */
  const AUD = { ultimos: "lo pidieron últimamente", favorito: "lo tienen de favorito", ambos: "lo pidieron últimamente o lo tienen de favorito" };
  const personas = (n) => `${n || 0} ${n === 1 ? "persona" : "personas"}`;
  function autoRegla(a) {
    if (a.disparador === "premio") return `Premio de la maquinita sin usar · ${a.horas} h antes de que venza`;
    if (a.disparador === "producto") return `Promo de <b>${esc(a.producto ? prodNom(a.producto) : "un producto borrado")}</b> · a quienes ${AUD[a.audiencia] || ""}${a.audiencia !== "favorito" ? ` (últimos ${a.dias} días)` : ""}`;
    if (a.disparador === "top") return `El 1 de cada mes · ${puestosTxt(a)} del Top del mes que terminó`;
    return `${a.dias} ${a.dias === 1 ? "día" : "días"} después de la última compra · ${esc(segNom(a.segmento))}`;
  }
  const puestosTxt = (a) => (a.top_desde === a.top_hasta ? `puesto ${a.top_desde}` : `puestos ${a.top_desde} a ${a.top_hasta}`);
  const proximoUno = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + 1, 1).toLocaleDateString("es-AR", { day: "numeric", month: "long" }); };
  function autoProximo(a, x) {
    if (a.disparador === "top") return a.activa ? `próximo envío: el ${proximoUno()} desde las 10 h` : `si la prendés, sale el ${proximoUno()}`;
    if (a.disparador === "premio") return `${a.activa ? "ahora le toca a" : "si la prendés, le toca a"} ${personas(x.hoy)}`;
    if (a.disparador === "producto") {
      const p = (P.promos || []).find((y) => y.id === a.promo_id);
      if (P.promos && (!p || !promoVigente(p))) return "el código no está activo: no sale nada";
      if (p && p.desde_at && new Date(p.desde_at) > new Date()) return `arranca cuando empiece el código (${horaCorta(p.desde_at)} hs)`;
      const det = x.hoy ? ` (${[x.ultimos && `${x.ultimos} lo pidieron`, x.favorito && `${x.favorito} de favorito`].filter(Boolean).join(", ")})` : "";
      return `${a.activa ? "en la próxima hora le toca a" : "si la prendés, le toca a"} ${personas(x.hoy)}${det}`;
    }
    return a.activa ? `próximo envío (11 h): ${personas(x.hoy)}` : "si la prendés, arranca con quienes cumplan desde ese día";
  }
  async function cargarAutomaticas() {
    const box = $("#autoList"); if (!box) return;
    try {
      const [l, r] = await Promise.all([API.listAutomations(), API.automationsResumen().catch(() => ({}))]); P.autos = l;
      box.innerHTML = l.length ? l.map((a) => { const x = r[a.id] || {}, t = tplDe(a.plantilla); return `<article class="pcard" data-auto="${esc(a.id)}">
        <div class="ohead"><b>${esc(a.nombre)}</b><span class="st ${a.activa ? "entregado" : "pendiente"}">${a.activa ? "Prendida" : "Pausada"}</span></div>
        <p class="cdest">📱 ${destinoTxt(a, "auto")}<br>🕒 ${a.disparador === "compra" || !a.disparador ? `${a.dias} ${a.dias === 1 ? "día" : "días"} después de la última compra` : autoRegla(a)}<br>✉️ <b>${esc(a.plantilla)}</b>${(a.variables || []).length ? ` <span class="muted">· ${a.variables.map(esc).join(" / ")}</span>` : ""}</p>
        ${(() => { const [, cls, det] = estadoDe(a, "auto"); return det ? `<p class="cfalta${cls === "cancelado" ? " mal" : ""}">${det}</p>` : ""; })()}
        ${a.promo_id && a.disparador !== "premio" ? `<p class="hintp">🏷️ Código: <b>${esc(promoNom(a.promo_id))}</b> · ${promoNums(((P.presu || {}).automatica || {})[a.id])}</p>` : ""}
        <p class="num">${x.enviados || 0} enviados${x.gratis ? ` (${x.gratis} gratis)` : ""} · ${x.semana || 0} esta semana${x.fallidos ? ` · ${x.fallidos} con error` : ""} · ${autoProximo(a, x)}</p>
        ${t ? `<details class="tplver"><summary>Así le llega</summary>${TP.burbuja(t, a.variables)}</details>` : ""}
        <div class="row2"><label>Probar con un número<input class="inp" data-prueba inputmode="tel" placeholder="223 347-1277"></label></div>
        <div class="acts"><button class="btn" data-aprobar>Mandar prueba</button><button class="btn ${a.activa ? "" : "solid"}" data-aonoff>${a.activa ? "Pausar" : "Prender"}</button><button class="btn" data-aeditar>Editar</button><button class="linkbtn warn" data-aborrar>Borrar</button></div>
      </article>`; }).join("") : '<p class="muted">Todavía no hay automáticas.</p>';
    } catch (e) { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; P.autos = P.autos || []; }
    pintarInicio();
  }
  /* ---- Códigos de descuento (migración 053): uno para todos que escribís vos, o uno personal por persona (a mano o en campañas con {codigo}) ---- */
  const TIPOS_P = [["porcentaje", "% de descuento"], ["monto", "$ de descuento"], ["regalo:mochi", "Mochi de regalo"], ["regalo:bebida", "Bebida de regalo"], ["envio", "Envío gratis"]];
  const diaCorto = (iso) => new Date(iso).toLocaleDateString("es-AR", { day: "numeric", month: "numeric" });
  const tipoDe = (p) => (p.tipo === "regalo" ? "regalo:" + p.regalo : p.tipo);
  const tituloDe = (t, v, x) => (t.startsWith("regalo:") && x > 0 ? `${t === "regalo:bebida" ? "Bebida" : "Mochi"} de regalo + ${x}% off` : t === "porcentaje" ? `${v || 0}% off` : t === "monto" ? `${money(v || 0)} off` : (TIPOS_P.find((x) => x[0] === t) || [, ""])[1]);
  const desdePrecio = (f, k) => { const l = P.products.filter((p) => p.activo !== false && f(p)).map((p) => p[k]).filter((n) => n > 0); return l.length ? Math.min(...l) : 0; };
  // cuánto le cuesta a Setto cada uso, con los precios de la carta de hoy
  function costoTxt(p) {
    const t = tipoDe(p), max = p.usos_max ? ` Como máximo ${p.usos_max} ${p.usos_max === 1 ? "pedido" : "pedidos"}` : "";
    if (t === "porcentaje") { const ej = Math.round((10000 * p.valor) / 100 / 10) * 10, d = p.tope > 0 ? Math.min(ej, p.tope) : ej;
      return `Cada uso cuesta el ${p.valor}% de los productos del pedido${p.tope > 0 ? `, hasta ${money(p.tope)}` : ""}. Ej.: en un pedido de $10.000 descuenta ${money(d)}.${max ? max + "." : ""}`; }
    const uno = t === "monto" ? p.valor : t === "regalo:mochi" ? desdePrecio((x) => x.categoria === "mochi", "precio") : t === "regalo:bebida" ? desdePrecio((x) => x.categoria === "dirty", "precio_12") : Math.max(0, Number((P.settings.envio || {}).costo) || 0);
    const que = t === "monto" ? `${money(p.valor)} (si el pedido es menor, hasta el total)` : t === "regalo:mochi" ? `el mochi más barato del pedido${uno ? ` (hoy desde ${money(uno)})` : ""}`
      : t === "regalo:bebida" ? `la bebida más barata del pedido${uno ? ` (hoy desde ${money(uno)} en 12 oz)` : ""}` : uno ? `el envío (${money(uno)})` : "el envío (hoy el costo se coordina por WhatsApp)";
    return `Cada uso cuesta ${que}${p.extra_pct > 0 ? ` + el ${p.extra_pct}% del resto del pedido` : ""}.${max && uno ? `${max}: hasta ${money(uno * p.usos_max)} en total.` : max ? max + "." : ""}`;
  }
  /* ---------- Piso de margen: con los costos de la Caja (js/costos-calc.js), avisa si un descuento o premio deja productos a pérdida ---------- */
  // Margen = (lo que se cobra − costo de materia prima y packaging) / lo que se cobra. El piso se elige en Caja → Dashboard → Subas de insumos.
  function cargarCostos() {
    if (P.costosP) return P.costosP;
    return (P.costosP = (async () => { try { const d = await API.costosDatos(); P.costosK = d && window.CostosCalc ? CostosCalc.crear(d) : null; } catch (_) { P.costosK = null; }
      document.querySelectorAll("#promoForm").forEach(promoPintar); const mf = $('form[data-set="maquinita"]'); if (mf) margenMaq(mf); })());
  }
  const pisoM = () => (Number((P.settings.costos_alertas || {}).piso) || 50) / 100;
  const pctM = (m) => (m === -Infinity ? "a pérdida" : Math.round(m * 100) + "%");
  const nomF = (f) => String(f.p.nombre).trim() + (f.t ? " " + f.t : "");
  // d = { tipo: porcentaje | monto | regalo:mochi | regalo:bebida | envio, valor, tope, minimo, minimo_aparte, extra_pct }
  // devuelve { nivel: ok | piso | perdida, txt } o null si no se puede calcular
  function margenDe(d) {
    const K = P.costosK; if (!K || d.tipo === "envio") return null;
    const fs = K.carta().filter((f) => f.ok && f.pr > 0); if (!fs.length) return null;
    const piso = pisoM(), mAvg = fs.reduce((a, f) => a + f.m, 0) / fs.length, M = Math.max(0, +d.minimo || 0);
    const P0 = (n) => `${Math.round(piso * 100)}%`;
    if (d.tipo === "porcentaje") {
      const v = Math.max(0, Math.min(100, +d.valor || 0)) / 100, T = +d.tope || 0;
      const r = fs.map((f) => { const cobra = f.pr - (T > 0 ? Math.min(f.pr * v, T) : f.pr * v); return { f, m: cobra > 0 ? (cobra - f.cost) / cobra : -Infinity }; }).sort((a, b) => a.m - b.m);
      const perd = r.filter((x) => x.m < 0), bajo = r.filter((x) => x.m >= 0 && x.m < piso), lista = (xs) => xs.slice(0, 3).map((x) => `${nomF(x.f)} (${pctM(x.m)})`).join(", ") + (xs.length > 3 ? ` y ${xs.length - 3} más` : "");
      if (perd.length) return { nivel: "perdida", txt: `A pérdida con este descuento: ${lista(perd)}.` };
      if (bajo.length) return { nivel: "piso", txt: `Quedan bajo el piso de ${P0()}: ${lista(bajo)}.` };
      return { nivel: "ok", txt: `Todos los productos quedan arriba del piso de ${P0()}. El más justo: ${nomF(r[0].f)} (${pctM(r[0].m)}).` };
    }
    const minPr = Math.min(...fs.map((f) => f.pr)), sugMin = (V) => (isFinite(V) && V > Math.max(M, minPr) ? ` Para no bajar del ${P0()}, poné una compra mínima de ${money(Math.ceil(V / 500) * 500)}.` : "");
    if (d.tipo === "monto") {
      const X = Math.max(0, +d.valor || 0); if (!X) return null;
      // peor caso: el pedido más chico que llega a la compra mínima, de un solo producto
      const r = fs.map((f) => { const q = Math.max(1, Math.ceil(M / f.pr)), cobra = q * f.pr - X; return { f, q, m: cobra > 0 ? (cobra - q * f.cost) / cobra : -Infinity }; }).sort((a, b) => a.m - b.m)[0];
      const V = mAvg > piso ? (X * (1 - piso)) / (mAvg - piso) : Infinity;
      const caso = `En un pedido de ${r.q > 1 ? r.q + " × " : ""}${nomF(r.f)} (${money(r.q * r.f.pr)}) te queda ${pctM(r.m)}.`;
      return { nivel: r.m < 0 ? "perdida" : r.m < piso ? "piso" : "ok", txt: caso + (r.m < piso ? sugMin(V) : "") };
    }
    if (d.tipo === "regalo:mochi" || d.tipo === "regalo:bebida") {
      // regalo = el más barato de la carta (así lo aplica la web); lo que se cobra del resto tiene el margen promedio de la carta
      const bebida = d.tipo === "regalo:bebida", g = fs.filter((f) => (bebida ? CostosCalc.esBebida(f.p) && f.t === "12 oz" : f.p.categoria === "mochi")).sort((a, b) => a.pr - b.pr)[0];
      if (!g) return null;
      const e = Math.max(0, Math.min(100, +d.extra_pct || 0)) / 100, paga = d.minimo_aparte ? M : Math.max(0, M - g.pr), cobra = paga * (1 - e);
      const den = (1 - e) * (1 - piso) - (1 - mAvg), V = den > 0 ? g.cost / den : Infinity;
      const cuesta = `Cada regalo cuesta ${money(Math.round(g.cost))} (${nomF(g)}).`;
      if (!(cobra > 0)) return { nivel: "perdida", txt: `${cuesta} Sin compra mínima, si piden solo el regalo perdés eso.${isFinite(V) ? ` Para no bajar del ${P0()}, poné compra mínima de ${money(Math.ceil(V / 500) * 500)} sin contar el regalo.` : ""}` };
      const m = (cobra - paga * (1 - mAvg) - g.cost) / cobra;
      return { nivel: m < 0 ? "perdida" : m < piso ? "piso" : "ok", txt: `${cuesta} En un pedido justo de la compra mínima te queda ${pctM(m)}, con el margen promedio de la carta (${pctM(mAvg)}).${m < piso && isFinite(V) ? ` Para el ${P0()}: compra mínima de ${money(Math.ceil(V / 500) * 500)}${d.minimo_aparte ? "" : " sin contar el regalo"}.` : ""}` };
    }
    return null;
  }
  // premios de la maquinita: no tienen compra mínima, así que se cuenta qué pedido hace falta para no perder margen
  function margenMaqDe(tp, v) {
    if (tp === "porcentaje") return margenDe({ tipo: "porcentaje", valor: v });
    const K = P.costosK; if (!K) return null;
    const fs = K.carta().filter((f) => f.ok && f.pr > 0); if (!fs.length) return null;
    const piso = pisoM(), mAvg = fs.reduce((a, f) => a + f.m, 0) / fs.length, pi = Math.round(piso * 100) + "%";
    if (tp === "monto") {
      if (!(v > 0)) return null;
      const V = mAvg > piso ? (v * (1 - piso)) / (mAvg - piso) : Infinity, V0 = mAvg > 0 ? v / mAvg : Infinity;
      return { nivel: "piso", txt: `Si lo usa entero en un pedido, recién no perdés plata en pedidos de ${money(Math.ceil(V0 / 100) * 100)} o más, y llegás al ${pi} desde ${isFinite(V) ? money(Math.ceil(V / 100) * 100) : "—"} (con el margen promedio de la carta, ${pctM(mAvg)}). Si el pedido es menor, le queda saldo.` };
    }
    const g = fs.filter((f) => f.p.categoria === "mochi").sort((a, b) => a.pr - b.pr)[0]; if (!g) return null;
    const den = (1 - piso) - (1 - mAvg), V = den > 0 ? g.cost / den : Infinity;
    return { nivel: "piso", txt: `Cada premio cuesta ${money(Math.round(g.cost))} (${nomF(g)}). Si el pedido es solo ese mochi, es pérdida; con otros ${money(Math.ceil(V / 100) * 100)} en el pedido mantenés el ${pi}.` };
  }
  const margenHTML = (r) => (r ? `<span class="pm-${r.nivel}">${r.nivel === "perdida" ? "⛔" : r.nivel === "piso" ? "⚠️" : "✓"} Margen: ${esc(r.txt)}</span>` : "");
  // Ajustes → Maquinita: un aviso debajo de cada premio
  function margenMaq(form) {
    if (P.costosK === undefined) { cargarCostos(); return; }
    MQ_PREM.forEach(([id]) => {
      const el = form.querySelector(`[data-mqm="${id}"]`); if (!el) return;
      const on = form.elements["pa_" + id] && form.elements["pa_" + id].checked, tp = (form.elements["pk_" + id] || {}).value, v = +((form.elements["pv_" + id] || {}).value) || 0;
      const r = on ? margenMaqDe(tp, v) : null;
      el.innerHTML = r ? margenHTML(r) : ""; el.hidden = !r;
    });
  }
  const prodNom = (id) => String((P.products.find((x) => x.id === id) || {}).nombre || "un producto borrado").trim();
  const horaCorta = (iso) => new Date(iso).toLocaleString("es-AR", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
  const condTxt = (p) => [p.requiere && `solo con ${prodNom(p.requiere)} en el pedido`, p.desde_at && `vale desde el ${horaCorta(p.desde_at)} hs`, p.extra_pct > 0 && `+ ${p.extra_pct}% off en el resto`, p.minimo > 0 && `compra mínima ${money(p.minimo)}${p.minimo_aparte ? " sin contar el regalo" : ""}`, p.vence_at && `vale hasta el ${diaCorto(p.vence_at)}`, p.dias && `los personales duran ${p.dias} ${p.dias === 1 ? "día" : "días"}`,
    `${p.por_cliente || 1} ${(p.por_cliente || 1) === 1 ? "vez" : "veces"} por persona`, p.usos_max && `${p.usos_max} en total`, p.acumula ? "se suma al Club y la maquinita" : "no se suma al Club ni a la maquinita"].filter(Boolean).join(" · ");
  const promoEstado = (p) => (p.activa === false ? ["Pausado", "pendiente"] : p.vence_at && new Date(p.vence_at) <= new Date() ? ["Vencido", "cancelado"] : ["Activo", "entregado"]);
  const promoVigente = (p) => promoEstado(p)[0] === "Activo";
  // texto para mandarle un código a mano por WhatsApp: con el link que lo deja aplicado en la web
  const msgCodigo = (p, c) => `¡Hola! Te dejo tu código de Setto: *${c.code}* (${p.titulo}).${c.vence_at ? ` Vale hasta el ${diaCorto(c.vence_at)}.` : ""} Pedí en la web y ya te queda aplicado: ${location.origin}/?codigo=${encodeURIComponent(c.code)}`;
  function promoFormHTML() {
    return `<form class="pcard" id="promoForm" novalidate>
      <div class="row2"><label>Nombre (para vos)<input class="inp" name="nombre" required maxlength="60" placeholder="Ej: Vuelta de los inactivos"></label>
        <label>Qué da<select class="inp" name="tipo">${TIPOS_P.map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></label></div>
      <div class="row2" data-pval><label data-pvalor>Cuánto (%)<input class="inp" name="valor" type="number" min="1" inputmode="numeric" value="10"></label>
        <label data-ptope>Tope en $ (opcional)<input class="inp" name="tope" type="number" min="0" inputmode="numeric" placeholder="Sin tope"></label></div>
      <label>Lo que ve el cliente<input class="inp" name="titulo" maxlength="40" placeholder="10% off"></label>
      <div class="row2"><label>Código para todos (opcional)<input class="inp" name="code" maxlength="20" placeholder="Ej: LEMON10" autocapitalize="characters" spellcheck="false" autocomplete="off"></label>
        <label>Inicio de los personales<input class="inp" name="prefijo" maxlength="10" value="SETTO" autocapitalize="characters" spellcheck="false" autocomplete="off"></label></div>
      <span class="hintp">El código para todos lo podés compartir en una historia o un posteo. Los personales (ej. SETTO-7KQ2) son uno por persona y solo sirven con su celular: salen solos en las campañas con <b>{codigo}</b> o los generás a mano desde la tarjeta.</span>
      <div class="row3"><label>Vale hasta (opcional)<input class="inp" name="vence" type="date"></label>
        <label>Los personales duran (días)<input class="inp" name="dias" type="number" min="1" max="365" inputmode="numeric" value="7"></label>
        <label>Compra mínima en $<input class="inp" name="minimo" type="number" min="0" inputmode="numeric" value="0"></label></div>
      <div class="row2" data-pregalo hidden><label>Además, % off en el resto (opcional)<input class="inp" name="extra_pct" type="number" min="0" max="100" inputmode="numeric" placeholder="0"></label>
        <label class="chk" style="align-self:end"><input type="checkbox" name="minimo_aparte"> La compra mínima no cuenta el regalo</label></div>
      <span class="hintp" data-pregalo hidden>Ej. Top 1: bebida de regalo con compra mínima $5.500 sin contar el regalo (tiene que sumar algo más). Si querés, el regalo puede sumar además un % off en lo demás.</span>
      <div class="row2"><label>Solo con la compra de (opcional)<select class="inp" name="requiere"><option value="">Cualquier pedido</option>${P.products.filter((x) => x.activo !== false).map((x) => `<option value="${esc(x.id)}">${esc(String(x.nombre).trim())}</option>`).join("")}</select></label>
        <label>Vale desde (opcional)<input class="inp" name="desde" type="datetime-local"></label></div>
      <span class="hintp">"Solo con la compra de": el código entra únicamente si el pedido lleva ese producto (ej. mochi de regalo con un Spooky Set). Ese producto no cuenta como el regalo. "Vale desde": antes de esa hora el código no se puede usar.</span>
      <div class="row3"><label>Usos en total (opcional)<input class="inp" name="usos_max" type="number" min="1" inputmode="numeric" placeholder="Sin límite"></label>
        <label>Usos por persona<input class="inp" name="por_cliente" type="number" min="1" max="50" inputmode="numeric" value="1"></label></div>
      <label class="chk"><input type="checkbox" name="acumula"> Se suma al premio del Setto Club y al de la maquinita</label>
      <p class="pcosto" data-pcosto></p>
      <p class="pmargen" data-pmargen hidden></p>
      <div class="acts"><button class="btn solid" type="submit">Crear código</button></div></form>`;
  }
  const leerPromo = (f) => {
    const d = Object.fromEntries(new FormData(f)), t = d.tipo, num = (k) => (String(d[k] ?? "").trim() === "" ? null : Math.max(0, Math.round(+d[k] || 0)));
    return { nombre: (d.nombre || "").trim(), tipo: t.startsWith("regalo") ? "regalo" : t, regalo: t.startsWith("regalo:") ? t.slice(7) : null,
      valor: ["porcentaje", "monto"].includes(t) ? num("valor") || 0 : 0, tope: t === "porcentaje" ? num("tope") || 0 : 0,
      titulo: (d.titulo || "").trim() || tituloDe(t, num("valor"), t.startsWith("regalo:") ? num("extra_pct") : 0), minimo: num("minimo") || 0, usos_max: num("usos_max") || null, por_cliente: Math.min(50, Math.max(1, num("por_cliente") || 1)),
      dias: num("dias") ? Math.min(365, num("dias")) : null, vence_at: d.vence ? `${d.vence}T23:59:59-03:00` : null, acumula: !!d.acumula,
      ...(t.startsWith("regalo:") && num("extra_pct") ? { extra_pct: Math.min(100, num("extra_pct")) } : {}), ...(t.startsWith("regalo:") && d.minimo_aparte ? { minimo_aparte: true } : {}), // sin la 068 el resto sigue andando
      ...(d.requiere ? { requiere: d.requiere } : {}), ...(d.desde ? { desde_at: `${d.desde}:00-03:00` } : {}), // solo si se usan: sin la migración 054 el resto sigue andando
      prefijo: (d.prefijo || "SETTO").trim().toUpperCase() || "SETTO", code: (d.code || "").trim().toUpperCase() };
  };
  function promoPintar(f) {
    const t = f.elements.tipo.value, conValor = ["porcentaje", "monto"].includes(t);
    f.querySelector("[data-pval]").hidden = !conValor; f.querySelector("[data-ptope]").hidden = t !== "porcentaje";
    f.querySelectorAll("[data-pregalo]").forEach((el) => { el.hidden = !t.startsWith("regalo:"); });
    f.querySelector("[data-pvalor]").firstChild.textContent = t === "monto" ? "Cuánto ($)" : "Cuánto (%)";
    f.elements.titulo.placeholder = tituloDe(t, +f.elements.valor.value || 0, t.startsWith("regalo:") ? +f.elements.extra_pct.value || 0 : 0);
    f.querySelector("[data-pcosto]").textContent = "💸 " + costoTxt(leerPromo(f));
    const pm = f.querySelector("[data-pmargen]"); if (P.costosK === undefined) { cargarCostos(); return; }
    const r = margenDe(promoMargenIn(leerPromo(f))); pm.innerHTML = margenHTML(r); pm.hidden = !r;
  }
  const promoMargenIn = (p) => ({ tipo: tipoDe(p), valor: p.valor, tope: p.tope, minimo: p.minimo, minimo_aparte: p.minimo_aparte, extra_pct: p.extra_pct });
  function promoValidar(p) {
    if (!p.nombre) return "Poné un nombre para reconocerlo";
    if (p.tipo === "porcentaje" && !(p.valor >= 1 && p.valor <= 100)) return "El porcentaje va de 1 a 100";
    if (p.tipo === "monto" && !(p.valor > 0)) return "Poné cuánto descuenta";
    if (p.code && (!/^[A-Z0-9][A-Z0-9-]{2,19}$/.test(p.code) || /^(GIFT|MAQ|STT)-/.test(p.code))) return "El código va con letras y números (3 a 20, sin espacios) y no puede empezar con GIFT-, MAQ- ni STT-";
    if (!/^[A-Z0-9]{2,10}$/.test(p.prefijo) || ["GIFT", "MAQ", "STT"].includes(p.prefijo)) return "El inicio de los personales va con 2 a 10 letras o números (no GIFT, MAQ ni STT)";
    if (p.vence_at && new Date(p.vence_at) <= new Date()) return "La fecha de vencimiento ya pasó";
    if (p.desde_at && p.vence_at && new Date(p.desde_at) >= new Date(p.vence_at)) return "El \"vale desde\" tiene que ser antes del vencimiento";
    return null;
  }
  async function cargarPromos() {
    const box = $("#promoList"); if (!box) return;
    try {
      const [l, r] = await Promise.all([API.listPromos(), API.promosResumen().catch(() => ({})), cargarCostos()]);
      P.promos = l.promos; P.pcods = l.codigos; P.presu = r || {};
      box.innerHTML = l.promos.length ? l.promos.map((p) => { const [lbl, cls] = promoEstado(p), x = (P.presu.promo || {})[p.id] || {}, cods = l.codigos.filter((c) => c.promo_id === p.id), gen = cods.filter((c) => !c.phone), pers = cods.filter((c) => c.phone);
        return `<article class="pcard" data-promo="${esc(p.id)}">
        <div class="ohead"><b>${esc(p.nombre)}</b><span class="st ${cls}">${lbl}</span></div>
        <p><b>${esc(p.titulo)}</b> <span class="hintp">${esc(condTxt(p))}</span></p>
        ${gen.length ? `<div class="pcods">${gen.map((c) => `<button class="pcode num" data-pcopy="${esc(c.code)}" title="Copiar">${esc(c.code)}</button>`).join("")}<span class="hintp">código para todos · tocalo para copiar</span></div>` : ""}
        <p class="pstat">${x.codigos || 0} ${x.codigos === 1 ? "código" : "códigos"} · ${x.usados || 0} ${x.usados === 1 ? "usado" : "usados"} · ${money(x.descontado || 0)} descontado · ${money(x.vendido || 0)} vendido (${x.entregados || 0} entregados)</p>
        <p class="hintp">💸 ${esc(costoTxt(p))}</p>
        ${margenDe(promoMargenIn(p)) ? `<p class="pmargen">${margenHTML(margenDe(promoMargenIn(p)))}</p>` : ""}
        ${promoVigente(p) ? `<div class="row2"><label>Código personal para un número<input class="inp" data-pphone inputmode="tel" placeholder="223 347-1277"></label></div><div data-pout></div>` : ""}
        <div class="acts">${promoVigente(p) ? '<button class="btn" data-pgen>Generar código</button>' : ""}<button class="btn" data-ponoff>${p.activa === false ? "Activar" : "Pausar"}</button>${x.usados ? "" : '<button class="linkbtn warn" data-pborrar>Borrar</button>'}</div>
        ${pers.length ? `<details><summary class="hintp">Personales hechos a mano (${pers.length})</summary><div class="hist">${pers.map((c) => `<div><span><b class="num">${esc(c.code)}</b> · ${esc(pretty(c.phone))}${c.vence_at ? ` <span class="muted">hasta el ${diaCorto(c.vence_at)}</span>` : ""}</span><span>${c.usos ? "usado" : "sin usar"}</span></div>`).join("")}</div></details>` : ""}
      </article>`; }).join("") : '<p class="muted">Todavía no hay códigos. Armá el primero arriba.</p>';
    } catch (e) { P.promos = null; box.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
    FORMS_TPL.forEach((q) => $(q) && promoCampo($(q)));
    if (P.camps) pintarCampanas(); if (P.autos) cargarAutomaticas();
    campResumen($("#campForm")); campResumen($("#autoForm"));
  }
  // campo "Código de descuento" de una campaña o automática
  function promoCampo(f) {
    const box = f.querySelector("[data-promobox]"); if (!box) return;
    if (!P.promos) { box.innerHTML = ""; return; }
    const elegida = (f.elements.promo_id || {}).value || "", ok = P.promos.filter(promoVigente);
    box.innerHTML = `<label>Código de descuento${esProducto(f) ? " (la automática sale mientras esté activo)" : " (opcional)"}<select class="inp" name="promo_id"><option value="">Sin código</option>${ok.map((p) => `<option value="${esc(p.id)}"${p.id === elegida ? " selected" : ""}>${esc(p.nombre)} · ${esc(p.titulo)}</option>`).join("")}</select></label>
      <span class="hintp">Si elegís uno, escribí <b>{codigo}</b> en una variable: cada persona recibe un código distinto que solo sirve con su celular. <b>{vence}</b> pone hasta qué día vale.</span>`;
  }
  // {codigo} sin promo, promo sin {codigo} o {vence} con un código que no vence: se avisa antes de guardar
  function promoChequeo(v) {
    const pid = v.d.promo_id || "", usa = (k) => v.variables.some((x) => x.includes(k)), p = pid && (P.promos || []).find((x) => x.id === pid);
    if ((usa("{codigo}") || usa("{vence}")) && !pid) return "Elegí qué código de descuento va en {codigo}";
    // en la de promo de un producto el código es lo que la dispara: puede ir {codigo} (personal) o el código para todos escrito en el mensaje
    if (pid && !usa("{codigo}") && v.d.disparador !== "producto") return "Elegiste un código: escribí {codigo} en alguna variable para que le llegue";
    if (p && usa("{vence}") && !p.dias && !p.vence_at) return "Ese código no vence: sacá {vence} del mensaje";
    return null;
  }
  const promoNom = (id) => { if (!P.promos) return "…"; const p = (P.promos || []).find((x) => x.id === id); return p ? `${p.nombre} (${p.titulo})` : "código borrado"; };
  const promoNums = (x) => (x ? `${x.codigos || 0} códigos · ${x.usados || 0} usados · ${money(x.descontado || 0)} descontado · ${money(x.vendido || 0)} vendido` : "0 usados todavía");
  function engancharPromos() {
    const f = $("#promoForm");
    f.addEventListener("input", () => promoPintar(f)); f.addEventListener("change", () => promoPintar(f)); promoPintar(f);
    f.addEventListener("submit", async (e) => {
      e.preventDefault(); const p = leerPromo(f), err = promoValidar(p); if (err) { toast(err); return; }
      const mg = margenDe(promoMargenIn(p));
      if (mg && mg.nivel === "perdida" && !confirm(`Ojo: este descuento deja productos a pérdida.\n\n${mg.txt}\n\n¿Crearlo igual?`)) return;
      const { code, ...promo } = p; const b = f.querySelector("[type=submit]"); b.disabled = true;
      try { await API.createPromo(promo, code || null); toast(code ? `Listo: ${code} ya se puede usar` : "Listo: generá códigos personales desde la tarjeta o usalo en una campaña"); f.reset(); promoPintar(f); cargarPromos(); }
      catch (err2) { toast(err2.message); } b.disabled = false;
    });
    $("#promoList").addEventListener("click", async (e) => {
      const b = e.target.closest("button"); if (!b) return;
      const card = b.closest("[data-promo]"), p = card && (P.promos || []).find((x) => x.id === card.dataset.promo);
      if (b.dataset.pcopy) { try { await navigator.clipboard.writeText(b.dataset.pcopy); toast("Código copiado"); } catch (_) { toast(b.dataset.pcopy); } return; }
      if (b.dataset.pmsg) { try { await navigator.clipboard.writeText(b.dataset.pmsg); toast("Mensaje copiado"); } catch (_) { toast("No se pudo copiar"); } return; }
      if (!p) return;
      if (b.dataset.pgen !== undefined) {
        const ph = card.querySelector("[data-pphone]").value.trim(); if (!API.normPhone(ph)) { toast("Revisá el celular: código de área + número"); return; }
        b.disabled = true;
        try { const c = await API.promoCodigoNuevo(p.id, ph), m = msgCodigo(p, c), n = API.normPhone(ph);
          card.querySelector("[data-pout]").innerHTML = `<div class="pnuevo"><span class="hintp">${c.nuevo ? "Código nuevo" : "Ya tenía este código sin usar"} para ${esc(pretty(n))}</span><b class="ocode num">${esc(c.code)}</b>
            <div class="acts"><a class="btn solid wa" href="https://wa.me/${n}?text=${encodeURIComponent(m)}" target="_blank" rel="noopener">Mandar por WhatsApp</a><button class="btn" data-pmsg="${esc(m)}">Copiar mensaje</button></div></div>`;
          cargarPromosSuave(p.id);
        } catch (err) { toast(err.message); } b.disabled = false; return;
      }
      if (b.dataset.pborrar !== undefined && !confirm(`¿Borrar "${p.nombre}"? Sus códigos dejan de funcionar.`)) return;
      b.disabled = true;
      try { if (b.dataset.pborrar !== undefined) await API.deletePromo(p.id); else await API.updatePromo(p.id, { activa: p.activa === false });
        toast(b.dataset.pborrar !== undefined ? "Borrado" : p.activa === false ? "Activado" : "Pausado: sus códigos dejan de funcionar hasta que lo actives"); cargarPromos(); } catch (err) { toast(err.message); b.disabled = false; }
    });
  }
  // después de generar un código: actualiza los números sin borrar el código recién generado de la pantalla
  async function cargarPromosSuave(id) {
    const card = $(`[data-promo="${id}"]`), out = card && card.querySelector("[data-pout]").innerHTML;
    await cargarPromos(); const c2 = $(`[data-promo="${id}"]`); if (c2 && out) c2.querySelector("[data-pout]").innerHTML = out;
  }

  async function viewCampanas() {
    $("#view").innerHTML = `<h1 class="ph1">Campañas</h1>
      <p class="muted">Todo sale por <b>WhatsApp</b>, desde el número de Setto, y solo a quienes aceptaron novedades. Quien toca "No quiero más novedades" (o escribe BAJA) sale solo.</p>
      <div class="sub subtabs ctabs" role="tablist">${CTABS.map(([k, l]) => `<button class="ptab" role="tab" data-ctab-go="${k}" aria-selected="false">${l}</button>`).join("")}</div>

      <div data-ctab="inicio">
        <section class="sec cflujo"><h2>Cómo sale una campaña</h2>
          <ol class="cpasos">
            <li><b>El mensaje</b><span>Lo armás en <i>Plantillas</i> y Meta lo aprueba (de minutos a 1 día). Sin mensaje aprobado no sale nada.</span></li>
            <li><b>A quién</b><span>Elegís un grupo de clientes (nuevos, recurrentes, fans de los mochis…). Solo cuentan los que aceptaron WhatsApp.</span></li>
            <li><b>Cuándo</b><span><b>Mensaje a un grupo:</b> lo mandás vos una vez, cuando quieras. <b>Automática:</b> sale sola cada vez que pasa algo (ej. 7 días después de una compra).</span></li>
          </ol>
        </section>
        <section class="sec"><h2>¿Qué querés hacer?</h2>
          <div class="cquiero">
            <button class="pcard" data-ctab-go="unico"><b>📣 Mandar un mensaje ahora</b><span>Un aviso a un grupo, una sola vez: sabor nuevo, drop, apertura.</span></button>
            <button class="pcard" data-ctab-go="autos"><b>🔁 Que salga solo</b><span>Después de una compra, premio por vencer o promo de un producto.</span></button>
            <button class="pcard" data-ctab-go="tpls"><b>✍️ Armar un mensaje nuevo</b><span>Escribís el texto, ves cómo llega y lo mandás a Meta para aprobar.</span></button>
            <button class="pcard" data-ctab-go="codigos"><b>🏷️ Crear un código de descuento</b><span>Para sumarle a un mensaje o darlo a mano.</span></button>
          </div>
        </section>
        <section class="sec"><h2>Lo que tenés armado</h2><p class="hintp" style="margin-bottom:10px">Qué está saliendo, qué está en pausa y qué le falta a cada una para salir.</p><div class="clista" id="campInicio"><p class="muted">Cargando…</p></div></section>
      </div>

      <div data-ctab="unico" hidden>
        <section class="sec"><h2>Nuevo mensaje a un grupo</h2>
          <p class="hintp" style="margin-bottom:12px">Se manda <b>una sola vez</b>, cuando vos tocás "Mandar". Primero se guarda como borrador para que te mandes una prueba.</p>
          <form class="pcard cform" id="campForm">
            <fieldset class="cpaso"><legend><i>1</i> ¿A quién le llega?</legend>
              <label>Grupo de clientes<select class="inp" name="segmento">${SEGS.map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select></label>
              <p class="cdato" data-cquien></p></fieldset>
            <fieldset class="cpaso"><legend><i>2</i> ¿Qué mensaje?</legend>
              <div data-tplbox><span class="muted">Cargando plantillas…</span></div>
              <div data-varsbox class="varsbox"></div>
              <label data-respbox hidden><span data-resplbl>Respuesta automática</span><textarea class="inp" name="respuesta_auto" rows="2" maxlength="1000" placeholder="¡Listo, te anotamos! Nos vemos el domingo 13 a las 17 hs 🤍"></textarea>
                <span class="hintp">Le llega una sola vez a quien toca el botón, y es gratis. Si lo dejás vacío, no le contesta nada (igual se cuenta).</span></label></fieldset>
            <fieldset class="cpaso"><legend><i>3</i> ¿Le sumás un descuento? <small>opcional</small></legend>
              <div data-promobox class="varsbox"></div></fieldset>
            <fieldset class="cpaso"><legend><i>4</i> Revisá y guardá</legend>
              <label>Nombre (para vos)<input class="inp" name="nombre" required placeholder="Ej: Lanzamiento Lemon pie"></label>
              <div class="cres" data-cres></div>
              <div class="acts"><button class="btn solid" type="submit">Guardar borrador</button><button class="btn" type="reset" data-cancelar hidden>Cancelar edición</button></div></fieldset>
          </form></section>
        <section class="sec"><h2>Tus mensajes a grupos</h2><div class="pgrid" id="campList"><p class="muted">Cargando…</p></div></section>
      </div>

      <div data-ctab="autos" hidden>
        <section class="sec"><h2>Nueva automática</h2>
          <p class="hintp" style="margin-bottom:12px">Sale <b>sola</b> cada vez que se cumple la condición. Se guarda <b>pausada</b>: la revisás, te mandás una prueba y recién ahí la prendés.</p>
          <form class="pcard cform" id="autoForm">
            <fieldset class="cpaso"><legend><i>1</i> ¿Cuándo sale?</legend>
              <label>Sale cuando…<select class="inp" name="disparador"><option value="compra">Pasan X días desde la última compra</option><option value="premio">Un premio de la maquinita está por vencer</option><option value="producto">Un producto está en promo</option><option value="top">Premio del Top del mes (el 1 de cada mes)</option></select></label>
              <p class="cdato" data-ccuando></p>
              <label data-solo="compra">Días después de la última compra<input class="inp" name="dias" type="number" min="1" max="365" value="7"></label>
              <label data-solo="premio" hidden>Horas antes de que venza<input class="inp" name="horas" type="number" min="3" max="46" value="24"></label>
              <div class="row2" data-solo="top" hidden><label>Desde el puesto<input class="inp" name="top_desde" type="number" min="1" max="10" value="1"></label>
                <label>Hasta el puesto<input class="inp" name="top_hasta" type="number" min="1" max="10" value="1"></label></div>
              <label data-solo="producto" hidden>Producto en promo<select class="inp" name="producto"><option value="">Elegí un producto</option>${P.products.filter((x) => x.activo !== false).map((x) => `<option value="${esc(x.id)}">${esc(String(x.nombre).trim())}</option>`).join("")}</select></label></fieldset>
            <fieldset class="cpaso"><legend><i>2</i> ¿A quién le llega?</legend>
              <label data-solo="compra">Grupo de clientes<select class="inp" name="segmento">${SEGS.map(([k, n]) => `<option value="${k}"${k === "todos" ? " selected" : ""}>${n}</option>`).join("")}</select></label>
              <label data-solo="producto" hidden>A quién<select class="inp" name="audiencia"><option value="ambos">Lo pidieron últimamente o es su favorito</option><option value="ultimos">Lo pidieron últimamente</option><option value="favorito">Es su favorito</option></select></label>
              <label data-solo="producto" data-ultimos hidden>"Últimamente" = en los últimos (días)<input class="inp" name="dias_prod" type="number" min="1" max="365" value="60"></label>
              <p class="cdato" data-cquien></p></fieldset>
            <fieldset class="cpaso"><legend><i>3</i> ¿Qué mensaje?</legend>
              <div data-tplbox><span class="muted">Cargando plantillas…</span></div>
              <div data-varsbox class="varsbox"></div></fieldset>
            <fieldset class="cpaso" data-solo="compra producto top"><legend><i>4</i> <span data-ldesc>¿Le sumás un descuento? <small>opcional</small></span></legend>
              <div data-promobox class="varsbox"></div></fieldset>
            <fieldset class="cpaso"><legend><i data-nres>5</i> Revisá y guardá</legend>
              <label>Nombre (para vos)<input class="inp" name="nombre" required placeholder="Ej: Segunda compra a los 7 días"></label>
              <div class="cres" data-cres></div>
              <div class="acts"><button class="btn solid" type="submit">Guardar (queda pausada)</button><button class="btn" type="reset" data-cancelar hidden>Cancelar edición</button></div></fieldset>
          </form></section>
        <section class="sec"><h2>Tus automáticas</h2><div class="pgrid" id="autoList"><p class="muted">Cargando…</p></div>
          <details class="pcard creglas" style="margin-top:16px"><summary>Reglas de las automáticas (para no spamear)</summary>
            <ul>
              <li><b>Después de una compra:</b> salen todos los días a las 11 h a quien cumple los días desde su última compra entregada. Una sola vez por compra (si vuelve a comprar, el reloj arranca de nuevo). Al prenderla arranca con quienes cumplan desde ese día: no le escribe a compras viejas.</li>
              <li><b>Premio de la maquinita:</b> revisa cada hora de 10 a 20 h quién ganó, guardó el premio con su celular y no lo usó. Un solo aviso por premio, con el código y el vencimiento reales, nunca con menos de 2 h por delante. Si esa persona te escribió en las últimas 24 h va gratis; si no, se paga.</li>
              <li><b>Promo de un producto:</b> revisa cada hora de 10 a 20 h mientras el código elegido esté activo. Le escribe a quien pidió ese producto últimamente y/o lo tiene de favorito, una sola vez por persona y por promo, y nunca a quien ya lo volvió a pedir.</li>
              <li><b>Premio del Top del mes:</b> el día 1 (desde las 10 h) le escribe a quien terminó el mes anterior en los puestos elegidos, con su código personal. Una sola vez por persona y mes. Al ser un premio, no espera los 7 días.</li>
              <li><b>En todas:</b> solo a quienes aceptaron novedades por WhatsApp, y nadie recibe dos mensajes de campaña en 7 días.</li>
            </ul></details></section>
      </div>

      <div data-ctab="tpls" hidden>
        <section class="sec"><h2>Plantillas (los mensajes)</h2>
          <p class="hintp" style="margin-bottom:12px">Es el texto que manda WhatsApp. Lo armás acá, ves cómo llega y lo mandás a Meta para aprobar. <b>Solo las aprobadas</b> se pueden elegir en un mensaje a un grupo o en una automática.</p>
          <div class="acts" style="margin-bottom:14px"><button class="btn solid" id="tplNueva">+ Nueva plantilla</button><button class="btn" id="tplRefresh">Actualizar estado</button></div>
          <div id="tplEditor" hidden></div>
          <div class="pgrid" id="tplList"><p class="muted">Cargando…</p></div></section>
      </div>

      <div data-ctab="codigos" hidden>
        <section class="sec"><h2>Códigos de descuento</h2>
          <p class="hintp" style="margin-bottom:12px">Un incentivo para tus mensajes o para dar a mano: % off, monto, mochi o bebida de regalo, o envío gratis. El cliente lo escribe en el carrito y ve el descuento antes de mandar el pedido. Si el pedido se cancela, el código vuelve a quedar disponible.</p>
          ${promoFormHTML()}
          <div class="pgrid" id="promoList" style="margin-top:16px"><p class="muted">Cargando…</p></div></section>
      </div>

      <div data-ctab="numeros" hidden>
        <section class="sec"><h2>Gasto de WhatsApp</h2><div class="pcard" id="gastoBox"><span class="muted">Cargando…</span></div></section>
        <section class="sec"><h2>Grupos de clientes</h2><div class="pcard"><div class="hist" id="segList"><span class="muted">Cargando…</span></div>
          <div class="acts"><button class="btn" id="syncAud">Actualizar públicos de Meta</button></div><span class="hintp">Esto es para <b>anuncios</b> de Instagram/Facebook, no para WhatsApp: crea o actualiza un público "Setto · grupo" por cada uno, solo con quienes aceptaron anuncios.</span></div></section>
        <section class="sec"><h2>Respuestas y bajas por WhatsApp</h2><div class="pcard"><div class="hist" id="msgList"><span class="muted">Cargando…</span></div></div></section>
        <section class="sec"><h2>Envíos a Meta</h2><div class="pcard"><div class="hist" id="syncList"><span class="muted">Cargando…</span></div></div></section>${MACHETE}
      </div>`;
    $("#view").querySelectorAll("[data-ctab-go]").forEach((b) => b.addEventListener("click", () => campTab(b.dataset.ctabGo)));
    campTab(P.campTab || "inicio", true);
    $("#tplNueva").addEventListener("click", tplAbrir);
    $("#tplRefresh").addEventListener("click", async (e) => { e.target.disabled = true; await cargarPlantillas(); e.target.disabled = false; toast("Estado actualizado"); });
    $("#tplList").addEventListener("click", (e) => {
      const b = e.target.closest("[data-tpl-usar]"); if (!b) return;
      const f = $("#campForm"); campTab("unico"); f.elements.plantilla.value = b.dataset.tplUsar; campVars(f); campResumen(f);
      f.scrollIntoView({ behavior: "smooth", block: "start" }); f.elements.nombre.focus({ preventScroll: true });
    });
    const cf = $("#campForm");
    enganchar(cf, async (v) => { const datos = { nombre: v.d.nombre.trim(), segmento: v.d.segmento, plantilla: v.plantilla, idioma: v.idioma, variables: v.variables, ...v.promo };
      const resp = (v.d.respuesta_auto || "").trim(); // sin la migración 076 la columna no existe: solo se manda si se usa
      if (resp || cf.dataset.resp) datos.respuesta_auto = resp || null;
      if (cf.dataset.edit) { await API.updateCampaign(cf.dataset.edit, { promo_id: null, ...datos }); toast("Cambios guardados"); }
      else { await API.createCampaign(datos); toast("Borrador guardado"); }
      cargarCampanas(); });
    cf.addEventListener("reset", () => setTimeout(() => campEditarFin(cf)));
    const af = $("#autoForm"), autoTipo = () => { const d = af.elements.disparador.value;
      af.querySelectorAll("[data-solo]").forEach((el) => { el.hidden = !el.dataset.solo.split(" ").includes(d); });
      const ul = af.querySelector("[data-ultimos]"); ul.hidden = ul.hidden || af.elements.audiencia.value === "favorito";
      af.querySelector("[data-nres]").textContent = d === "premio" ? "4" : "5";
      af.querySelector("[data-ldesc]").innerHTML = d === "producto" ? "¿Con qué código? <small>obligatorio: la automática sale mientras esté activo</small>" : d === "top" ? "¿Qué premio? <small>el código personal que le llega (dura lo que diga el código)</small>" : "¿Le sumás un descuento? <small>opcional</small>";
      promoCampo(af); campResumen(af); };
    af.addEventListener("change", (e) => {
      if (e.target.name === "disparador" || e.target.name === "audiencia") autoTipo();
      // al elegir un código "solo con la compra de", el producto se completa solo
      if (e.target.name === "promo_id" && af.elements.disparador.value === "producto" && !af.elements.producto.value) {
        const p = (P.promos || []).find((x) => x.id === e.target.value); if (p && p.requiere) af.elements.producto.value = p.requiere;
      }
    });
    af.addEventListener("reset", () => setTimeout(() => { autoEditarFin(af); autoTipo(); }));
    autoTipo();
    // el resumen ("le llega a… por WhatsApp… falta…") se actualiza con cada cambio
    [cf, af].forEach((f) => { f.addEventListener("input", () => campResumen(f)); f.addEventListener("change", () => setTimeout(() => campResumen(f))); });
    enganchar(af, async (v) => { const premio = v.d.disparador === "premio", prod = v.d.disparador === "producto", top = v.d.disparador === "top";
      if (prod && !v.d.producto) throw new Error("Elegí el producto en promo");
      if (top && !v.d.promo_id) throw new Error("Elegí el código del premio (paso 4)");
      const td = Math.max(1, Math.min(10, +v.d.top_desde || 1)), th = Math.max(td, Math.min(10, +v.d.top_hasta || td));
      if (prod && !v.d.promo_id) throw new Error("Elegí el código de descuento: la automática sale mientras ese código esté activo");
      const datos = { nombre: v.d.nombre.trim(), disparador: v.d.disparador, segmento: premio || prod || top ? "todos" : v.d.segmento,
        dias: premio || top ? null : prod ? (v.d.audiencia === "favorito" ? null : Math.max(1, Math.min(365, +v.d.dias_prod || 60))) : Math.max(1, Math.min(365, +v.d.dias || 7)),
        horas: premio ? Math.max(3, Math.min(46, +v.d.horas || 24)) : null, plantilla: v.plantilla, idioma: v.idioma, variables: v.variables,
        ...(prod ? { producto: v.d.producto, audiencia: v.d.audiencia } : {}), ...(top ? { top_desde: td, top_hasta: th } : {}), ...(premio ? {} : v.promo) };
      // al editar se guarda encima (si estaba prendida, sigue prendida con los cambios); sin código elegido, se le saca el que tenía
      if (af.dataset.edit) { await API.updateAutomation(af.dataset.edit, { promo_id: null, ...datos }); toast("Cambios guardados"); }
      else { await API.createAutomation(datos); toast("Guardada. Revisala y tocá Prender"); }
      cargarAutomaticas(); });
    $("#gastoBox").addEventListener("click", (e) => { const b = e.target.closest("[data-gmes]"); if (b) { P.gastoAtras = +b.dataset.gmes; cargarGasto(); } });
    cargarGasto(); engancharPromos();
    cargarPlantillas().then(() => { cargarCampanas(); cargarAutomaticas(); cargarPromos(); });
  }
  /* ---- Campañas guiadas: pestañas, resumen en vivo de cada formulario y "qué le falta" a cada una ---- */
  const CTABS = [["inicio", "Inicio"], ["unico", "Mensaje a un grupo"], ["autos", "Automáticas"], ["tpls", "Plantillas"], ["codigos", "Códigos"], ["numeros", "Números y ayuda"]];
  function campTab(k, sinScroll) {
    if (!CTABS.some((x) => x[0] === k)) k = "inicio";
    P.campTab = k;
    $("#view").querySelectorAll("[data-ctab]").forEach((el) => { el.hidden = el.dataset.ctab !== k; });
    $("#view").querySelectorAll(".ctabs [data-ctab-go]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.ctabGo === k)));
    if (!sinScroll) { const t = $(".ctabs"); if (t && t.getBoundingClientRect().top < 0) t.scrollIntoView({ block: "start" }); }
  }
  const conPermiso = (seg) => (P.segs ? ((P.segs[seg] || {}).whatsapp || 0) : null);
  const COSTO_WA = 0.06; // ≈ US$ por mensaje de marketing en Argentina (referencia del machete)
  const usd = (n) => `US$${n.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  // qué le falta a una campaña o automática para salir (lista vacía = está lista)
  function faltaPara(x, tipo) {
    const out = [];
    if (!x.plantilla) out.push("elegir el mensaje (plantilla)");
    else if (P.tpls) {
      const t = tplDe(x.plantilla);
      if (!t) out.push(`crear la plantilla <b>${esc(x.plantilla)}</b> en Plantillas`);
      else if (t.estado === "PENDING") out.push(`que Meta apruebe <b>${esc(x.plantilla)}</b> (tocá "Actualizar estado" en Plantillas)`);
      else if (t.estado !== "APPROVED") out.push(`<b>${esc(x.plantilla)}</b> no está aprobada: armá otra en Plantillas`);
    }
    if (x.promo_id && P.promos && x.disparador !== "premio") {
      const p = P.promos.find((y) => y.id === x.promo_id);
      if (!p) out.push("el código de descuento fue borrado: elegí otro");
      else if (!promoVigente(p)) out.push(`activar el código <b>${esc(p.nombre)}</b> (está ${promoEstado(p)[0].toLowerCase()})`);
    }
    if (tipo === "camp" && x.segmento && conPermiso(x.segmento) === 0) out.push(`que haya clientes con permiso en <b>${esc(segNom(x.segmento))}</b> (hoy son 0)`);
    return out;
  }
  // a quién y por dónde: una frase corta para tarjetas y resumen
  function destinoTxt(x, tipo) {
    if (tipo === "camp") { const n = conPermiso(x.segmento); return `WhatsApp → ${esc(segNom(x.segmento))}${n === null ? "" : ` · ${personas(n)} con permiso`}`; }
    if (x.disparador === "premio") return "WhatsApp → quien ganó un premio en la maquinita y no lo usó";
    if (x.disparador === "producto") return `WhatsApp → quienes ${AUD[x.audiencia] || "pidieron el producto"}`;
    if (x.disparador === "top") return `WhatsApp → ${x.top_desde ? puestosTxt(x) : "los puestos elegidos"} del Top del mes`;
    const n = conPermiso(x.segmento); return `WhatsApp → ${esc(segNom(x.segmento))}${n === null ? "" : ` (hoy ${personas(n)} con permiso)`}`;
  }
  function estadoDe(x, tipo) {
    const f = faltaPara(x, tipo);
    if (tipo === "camp") {
      if (x.estado === "enviada") return ["Ya salió", "entregado", `${x.enviados || 0} enviados${x.fallidos ? ` · ${x.fallidos} con error` : ""}`];
      if (x.estado === "enviando") return ["Saliendo", "pendiente", "Se está mandando ahora"];
      if (x.estado === "error") return ["Con error", "cancelado", "Revisá la plantilla y probá de nuevo"];
      return f.length ? ["Le falta algo", "cancelado", "Falta: " + f.join(" · ")] : ["Lista para mandar", "pendiente", "Mandate una prueba y después tocá Mandar"];
    }
    if (f.length) return [x.activa ? "Prendida, pero frenada" : "Le falta algo", "cancelado", "Falta: " + f.join(" · ")];
    return x.activa ? ["Saliendo sola", "entregado", ""] : ["Lista para prender", "pendiente", "Mandate una prueba y después tocá Prender"];
  }
  function pintarInicio() {
    const box = $("#campInicio"); if (!box) return;
    if (!P.camps || !P.autos) return;
    const fila = (x, tipo) => { const [lbl, cls, det] = estadoDe(x, tipo);
      return `<div class="cfila"><div class="ohead"><b>${esc(x.nombre)}</b><span class="ctipo">${tipo === "camp" ? "Mensaje a un grupo" : "Automática"}</span><span class="st ${cls}">${lbl}</span></div>
        <p class="hintp">📱 ${destinoTxt(x, tipo)}${tipo === "auto" ? ` · ${x.disparador === "compra" || !x.disparador ? `${x.dias} ${x.dias === 1 ? "día" : "días"} después de la última compra` : autoRegla(x)}` : ""}</p>${det ? `<p class="cfalta${cls === "cancelado" ? " mal" : ""}">${det}</p>` : ""}
        <button class="linkbtn" data-ctab-go="${tipo === "camp" ? "unico" : "autos"}" data-cver="${esc(x.id)}">Ver</button></div>`; };
    const autos = P.autos.map((a) => fila(a, "auto")), camps = P.camps.filter((c) => c.estado !== "enviada").map((c) => fila(c, "camp")), idas = P.camps.filter((c) => c.estado === "enviada").slice(0, 3).map((c) => fila(c, "camp"));
    box.innerHTML = autos.length + camps.length + idas.length ? `<div class="pcard">${[...autos, ...camps, ...idas].join("")}</div>`
      : '<p class="muted">Todavía no armaste ninguna. Empezá por "Armar un mensaje nuevo" y, cuando Meta lo apruebe, usalo en un mensaje a un grupo o en una automática.</p>';
    box.querySelectorAll("[data-ctab-go]").forEach((b) => b.addEventListener("click", () => { campTab(b.dataset.ctabGo); const el = $(`[data-camp="${b.dataset.cver}"],[data-auto="${b.dataset.cver}"]`); if (el) { el.scrollIntoView({ behavior: "smooth", block: "center" }); el.classList.add("cflash"); setTimeout(() => el.classList.remove("cflash"), 1600); } }));
  }
  // resumen en vivo al pie de cada formulario: a quién, por dónde, cuánto cuesta y qué falta
  function campResumen(f) {
    if (!f) return;
    const box = f.querySelector("[data-cres]"); if (!box) return;
    const d = Object.fromEntries(new FormData(f)), auto = f.id === "autoForm", disp = d.disparador || "compra";
    const vars = [...f.querySelectorAll("[data-cvar]")];
    const x = auto ? { disparador: disp, segmento: disp === "compra" ? d.segmento : "todos", audiencia: d.audiencia, plantilla: d.plantilla, promo_id: d.promo_id, top_desde: +d.top_desde || 1, top_hasta: Math.max(+d.top_desde || 1, +d.top_hasta || 1) } : { segmento: d.segmento, plantilla: d.plantilla, promo_id: d.promo_id };
    const n = disp === "compra" || !auto ? conPermiso(x.segmento) : null;
    // paso "a quién": cuántos hay hoy
    const q = f.querySelector("[data-cquien]");
    if (q) q.innerHTML = auto && disp === "top" ? "Le llega a quien terminó el mes en esos puestos (lo gastado en la web y en el local con su celular), si aceptó novedades por WhatsApp. Si alguien del podio no aceptó, no se corre la lista: ese premio no sale."
      : auto && disp !== "compra" ? (disp === "premio" ? "Le llega a quien ganó un premio en la maquinita, guardó su celular y todavía no lo usó." : "Le llega a quienes eligieron arriba, siempre que hayan aceptado novedades.")
      : n === null ? "" : n ? `Hoy hay <b>${personas(n)}</b> en este grupo que aceptaron WhatsApp.` : "Hoy no hay nadie con permiso en este grupo: no le llegaría a nadie.";
    const c = f.querySelector("[data-ccuando]");
    if (c) c.innerHTML = disp === "top" ? "Sale el día 1 de cada mes (desde las 10 h) con el ranking del mes que terminó. Una sola vez por persona y mes." : disp === "premio" ? "Revisa cada hora de 10 a 20 h y avisa una sola vez por premio." : disp === "producto" ? "Revisa cada hora de 10 a 20 h mientras el código del paso 4 esté activo." : "Sale todos los días a las 11 h a quien cumple los días desde su última compra entregada. Una vez por compra.";
    const falta = [];
    if (!d.plantilla) falta.push(P.tpls && !P.tpls.some((y) => y.estado === "APPROVED") ? 'un mensaje aprobado: armalo en <button type="button" class="linkbtn" data-ctab-go="tpls">Plantillas</button>' : "elegir el mensaje (paso " + (auto ? 3 : 2) + ")");
    else if (vars.some((v) => !v.value.trim())) falta.push("completar qué va en cada variable del mensaje");
    if (auto && disp === "producto" && !d.producto) falta.push("elegir el producto en promo (paso 1)");
    if (auto && disp === "producto" && !d.promo_id) falta.push("elegir el código (paso 4)");
    if (auto && disp === "top" && !d.promo_id) falta.push("elegir el código del premio (paso 4)");
    if (!auto && n === 0) falta.push("que haya alguien con permiso en este grupo (hoy son 0): elegí otro grupo");
    if (!(d.nombre || "").trim()) falta.push("ponerle un nombre");
    const quien = auto ? destinoTxt(x, "auto") : destinoTxt(x, "camp");
    const cuando = auto ? `Sale sola · ${disp === "top" ? `el 1 de cada mes, ${puestosTxt(x)}` : disp === "premio" ? `${d.horas || 24} h antes de que venza el premio` : disp === "producto" ? "mientras el código esté activo" : `${d.dias || 7} ${+d.dias === 1 ? "día" : "días"} después de la última compra`}` : "Sale una sola vez, cuando toques Mandar";
    const costo = !auto && n ? `Cuesta ≈ ${usd(n * COSTO_WA)} (≈ US$0,06 por persona, lo cobra Meta).` : auto ? "Cada mensaje cuesta ≈ US$0,06 (gratis si esa persona te escribió en las últimas 24 h)." : "";
    const promo = d.promo_id && P.promos && P.promos.find((y) => y.id === d.promo_id);
    box.innerHTML = `<div class="cresgrid"><div><span class="eyebrow">Resumen</span>
        <ul class="cresl"><li>📱 ${quien}</li><li>🕒 ${cuando}</li><li>✉️ Mensaje: ${d.plantilla ? `<b>${esc(d.plantilla)}</b>` : "<i>sin elegir</i>"}${promo ? ` · 🏷️ ${esc(promo.titulo)}` : ""}</li>${costo ? `<li>💸 ${costo}</li>` : ""}</ul>
        ${falta.length ? `<p class="cfalta mal">Falta: ${falta.join(" · ")}</p>` : `<p class="cfalta">Todo listo. ${auto ? "Se guarda pausada: después te mandás una prueba y la prendés." : "Se guarda como borrador: después te mandás una prueba y la mandás al grupo."}</p>`}</div>
</div>`;
    box.querySelectorAll("[data-ctab-go]").forEach((b) => b.addEventListener("click", () => campTab(b.dataset.ctabGo)));
  }
  // editar una automática: se carga en su formulario y se guarda encima
  function autoEditar(a) {
    campTab("autos"); const f = $("#autoForm"); f.dataset.edit = a.id; f._vars = a.variables || [];
    const E = f.elements, val = (k, v) => { if (E[k] && v !== null && v !== undefined) E[k].value = v; };
    val("nombre", a.nombre); val("disparador", a.disparador || "compra"); val("segmento", a.segmento);
    if (a.disparador === "producto") { val("producto", a.producto || ""); val("audiencia", a.audiencia || "ambos"); val("dias_prod", a.dias || 60); }
    else if (a.disparador === "premio") val("horas", a.horas); else if (a.disparador === "top") { val("top_desde", a.top_desde); val("top_hasta", a.top_hasta); } else val("dias", a.dias);
    E.disparador.dispatchEvent(new Event("change", { bubbles: true })); // muestra los campos del tipo y arma el código
    if (E.promo_id) E.promo_id.value = a.promo_id || "";
    const pl = f.querySelector("[name=plantilla]"); if (pl) { if (pl.tagName === "SELECT") pl.innerHTML = `<option value="${esc(a.plantilla)}" selected></option>`; pl.value = a.plantilla; }
    campPlantillaCampo(f);
    if (E.idioma) E.idioma.value = a.idioma || "es_AR";
    if (E.variables) E.variables.value = (a.variables || []).join("\n");
    f.querySelectorAll("[data-cvar]").forEach((x) => { x.value = (a.variables || [])[+x.dataset.cvar] ?? ""; }); campPrev(f);
    if (E.promo_id) E.promo_id.value = a.promo_id || "";
    f.closest(".sec").querySelector("h2").textContent = `Editar automática: ${a.nombre}`;
    f.querySelector("[type=submit]").textContent = a.activa ? "Guardar cambios (sigue prendida)" : "Guardar cambios";
    f.querySelector("[data-cancelar]").hidden = false;
    campResumen(f); f.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function autoEditarFin(f) {
    if (!f.dataset.edit) return;
    delete f.dataset.edit; f._vars = null;
    f.closest(".sec").querySelector("h2").textContent = "Nueva automática";
    f.querySelector("[type=submit]").textContent = "Guardar (queda pausada)"; f.querySelector("[data-cancelar]").hidden = true;
    campPlantillaCampo(f); promoCampo(f);
  }
  // editar un borrador: se carga en el formulario de "Nueva campaña" y se guarda encima
  function campEditar(c) {
    campTab("unico"); const f = $("#campForm"); f.dataset.edit = c.id; f._vars = c.variables || [];
    f.elements.nombre.value = c.nombre; f.elements.segmento.value = c.segmento;
    const pl = f.querySelector("[name=plantilla]"); if (pl) { if (pl.tagName === "SELECT") pl.innerHTML = `<option value="${esc(c.plantilla)}" selected></option>`; pl.value = c.plantilla; }
    campPlantillaCampo(f);
    if (f.elements.idioma) f.elements.idioma.value = c.idioma || "es_AR";
    if (f.elements.variables) f.elements.variables.value = (c.variables || []).join("\n");
    f.querySelectorAll("[data-cvar]").forEach((x) => { x.value = (c.variables || [])[+x.dataset.cvar] ?? ""; }); campPrev(f);
    if (f.elements.promo_id) f.elements.promo_id.value = c.promo_id || "";
    f.elements.respuesta_auto.value = c.respuesta_auto || ""; if (c.respuesta_auto) f.dataset.resp = "1"; else delete f.dataset.resp; campResp(f);
    f.closest(".sec").querySelector("h2").textContent = `Editar mensaje: ${c.nombre}`;
    f.querySelector("[type=submit]").textContent = "Guardar cambios"; f.querySelector("[data-cancelar]").hidden = false;
    campResumen(f); f.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function campEditarFin(f) {
    if (!f.dataset.edit) return;
    delete f.dataset.edit; delete f.dataset.resp; f._vars = null;
    f.closest(".sec").querySelector("h2").textContent = "Nuevo mensaje a un grupo";
    f.querySelector("[type=submit]").textContent = "Guardar borrador"; f.querySelector("[data-cancelar]").hidden = true;
    campPlantillaCampo(f); promoCampo(f);
  }
  // cuántas personas tocaron cada botón de respuesta de la campaña (sin contar bajas)
  function campToques(c) {
    const r = ((P.campResp || {})[c.id]) || {}, k = Object.keys(r); if (!k.length) return "";
    return `<p class="num">✅ ${k.map((x) => `${r[x].size} ${r[x].size === 1 ? "tocó" : "tocaron"} "${esc(x)}"`).join(" · ")}</p>`;
  }
  function pintarCampanas() {
    const l = P.camps || [];
    $("#campList").innerHTML = l.length ? l.map((c) => `<article class="pcard" data-camp="${esc(c.id)}">
        <div class="ohead"><b>${esc(c.nombre)}</b><span class="ago">${ago(c.created_at)}</span><span class="st ${EST_C[c.estado] || "pendiente"}">${c.estado === "borrador" ? "Borrador" : c.estado}</span></div>
        <p class="cdest">📱 ${destinoTxt(c, "camp")}<br>✉️ <b>${esc(c.plantilla)}</b>${(c.variables || []).length ? ` <span class="muted">· ${c.variables.map(esc).join(" / ")}</span>` : ""}</p>
        ${c.estado === "borrador" ? (() => { const [, cls, det] = estadoDe(c, "camp"); return `<p class="cfalta${cls === "cancelado" ? " mal" : ""}">${det}</p>`; })() : ""}
        ${c.promo_id ? `<p class="hintp">🏷️ Código: <b>${esc(promoNom(c.promo_id))}</b> · ${promoNums(((P.presu || {}).campana || {})[c.id])}</p>` : ""}
        ${c.respuesta_auto ? `<p class="hintp">💬 Si tocan "${esc((botonResp(tplDe(c.plantilla)) || {}).texto || "el botón")}": ${esc(c.respuesta_auto)}</p>` : ""}
        ${campToques(c)}
        ${tplDe(c.plantilla) ? `<details class="tplver"><summary>Así le llega</summary>${TP.burbuja(tplDe(c.plantilla), c.variables)}</details>` : ""}
        ${c.estado === "borrador" ? `<div class="row2"><label>Probar con un número<input class="inp" data-prueba inputmode="tel" placeholder="223 347-1277"></label></div>
          <div class="acts"><button class="btn" data-cprobar>Mandar prueba</button><button class="btn solid wa" data-cenviar>Mandar a ${(P.segs && P.segs[c.segmento] || {}).whatsapp || 0}</button><button class="btn" data-ceditar>Editar</button><button class="linkbtn warn" data-cborrar>Borrar</button></div>`
          : `<p class="num">${c.enviados} enviados · ${c.fallidos} con error${c.enviada_at ? " · " + ago(c.enviada_at) : ""}</p>`}
      </article>`).join("") : '<p class="muted">Todavía no mandaste mensajes a grupos.</p>';
    pintarInicio();
  }
  async function cargarCampanas() {
    try {
      const r = await API.segmentosResumen(); P.segs = r;
      $("#segList").innerHTML = `<div><span class="muted">Segmento</span><span class="muted">WhatsApp · Anuncios</span></div>` + SEGS.map(([k, n, d]) => `<div><span><b>${n}</b> <span class="muted">${d}</span></span><span class="num">${(r[k] || {}).whatsapp || 0} · ${(r[k] || {}).meta_ads || 0}</span></div>`).join("");
    } catch (e) { $("#segList").innerHTML = `<p class="err">${esc(e.message)}</p>`; }
    campResumen($("#campForm")); campResumen($("#autoForm"));
    try {
      P.camps = await API.listCampaigns();
      try { // toques de botones (migración 076); si falla, la lista sale igual
        const ids = P.camps.filter((c) => c.estado !== "borrador").map((c) => c.id), r = {};
        (await API.respuestasCampanas(ids)).filter((m) => m.estado === "recibido").forEach((m) => { ((r[m.campaign_id] ||= {})[m.texto] ||= new Set()).add(m.phone); });
        P.campResp = r;
      } catch { P.campResp = {}; }
      pintarCampanas();
    } catch (e) { $("#campList").innerHTML = `<p class="err">${esc(e.message)}</p>`; P.camps = P.camps || []; pintarInicio(); }
    try {
      const a = await API.crmActividad();
      $("#msgList").innerHTML = a.mensajes.map((m) => `<div><span>${esc(pretty(m.phone))} · ${m.estado === "baja" ? "<b>Se dio de baja</b>" : m.estado === "alta" ? "<b>Se suscribió</b>" : esc(m.texto || "")} <span class="muted">${ago(m.created_at)}</span></span><button class="linkbtn" data-client-go="${esc(m.phone)}">Ver</button></div>`).join("") || '<span class="muted">Sin mensajes todavía.</span>';
      $("#syncList").innerHTML = a.sync.map((x) => `<div><span>${x.tipo === "capi" ? "Compra " + esc(x.ref) : "Público " + esc(segNom(x.ref))} · ${x.estado === "ok" ? "ok" : x.estado === "omitido" ? "no se mandó" : "<b>error</b>"} <span class="muted">${esc(x.detalle || "")} · ${ago(x.created_at)}</span></span><span class="num">${x.registros || ""}</span></div>`).join("") || '<span class="muted">Sin envíos todavía.</span>';
    } catch (e) { $("#msgList").innerHTML = $("#syncList").innerHTML = `<span class="muted">${esc(e.message)}</span>`; }
  }

  /* =================== CARTA =================== */
  const CATS = [["especial", "Sección destacada (promos del día o drops)"], ["set", "Sets"], ["promo", "Promos"], ["dirty", "Dirty lattes"], ["mochi", "Mochis"]];
  const byCat = (c) => P.products.filter((p) => p.categoria === c).sort((a, b) => (a.orden || 0) - (b.orden || 0));
  const draftOf = (p) => P.drafts[p.id] || uiOf(p);
  function viewCarta() {
    const E = P.settings.especial || {};
    $("#view").innerHTML = `<h1 class="ph1">Carta</h1>
      <p class="muted">Cada tarjeta se guarda por separado con su botón <b>Guardar</b>. Los cambios se ven en la web al instante. Las tarjetas con borde rosa tienen cambios sin guardar.</p>
      ${CATS.map(([c, l]) => `<section class="sec"><h2>${l}</h2>
        ${c === "especial" ? espCfgHtml(E) : ""}
        ${c === "set" ? findeCfgHtml(P.settings.finde || {}) : ""}
        ${c === "promo" ? `<p class="hintp" style="margin-bottom:12px">Una box de mochis a precio fijo: el cliente elige los sabores entre los mochis visibles de la carta. El cartel de ahorro se calcula solo con el precio del mochi suelto.</p>` : ""}
        <div class="pgrid">${byCat(c).map(cardP).join("")}</div>
        <button class="btn" data-addp="${c}" style="margin-top:14px">+ Agregar ${l === "Sets" ? "set" : l === "Promos" ? "promo" : l === "Mochis" ? "mochi" : l === "Dirty lattes" ? "dirty" : "producto en promo"}</button>
      </section>`).join("")}`;
    loadDropInfo();
  }
  /* ---------- Drop de la edición especial: todo lo que se ve antes, durante y después del lanzamiento ---------- */
  const aLocal = (iso) => { const d = new Date(iso || ""); if (isNaN(d)) return ""; const z = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`; };
  const fechaTxt = (iso) => new Date(iso).toLocaleString("es-AR", { weekday: "long", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) + " hs";
  const faltaTxt = (ms) => { const d = Math.floor(ms / 864e5), h = Math.floor(ms / 36e5) % 24, m = Math.floor(ms / 6e4) % 60; return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`; };
  function dropStateTxt(E) {
    const f = API.dropEstado(E), visibles = byCat("especial").filter((x) => x.activo !== false).length;
    const sinProd = visibles ? "" : " · <b>Ojo:</b> no hay productos marcados como Visible abajo, la sección no se ve";
    if (f === "apagado") return "⚫ Apagada: la sección no se ve en la web y no se puede pedir nada de acá";
    if (E.tipo === "promo") {
      if (f === "antes") return `⏳ Arranca el ${fechaTxt(E.lanzamiento)} (faltan ${faltaTxt(Date.parse(E.lanzamiento) - Date.now())})` + sinProd;
      if (f === "abierto") return `🟢 Promo activa: se puede pedir${E.fin ? ` hasta el ${fechaTxt(E.fin)}` : " (sin fin: apagala a mano cuando termine)"}` + sinProd;
      return `⏹ Terminó el ${fechaTxt(E.fin)}: la sección está oculta`;
    }
    if (E.modo !== "programado") return (f === "abierto" ? "🟢 Abierta a mano: se puede pedir" : "⏸ Próximamente (a mano): no se puede pedir") + sinProd;
    if (!E.lanzamiento) return "⚠️ Falta la fecha de lanzamiento" + sinProd;
    const ini = Date.parse(E.lanzamiento);
    if (f === "antes") return `⏳ Programado: sale el ${fechaTxt(E.lanzamiento)} (faltan ${faltaTxt(ini - Date.now())})` + sinProd;
    if (f === "abierto") return `🟢 Salió el ${fechaTxt(E.lanzamiento)}: se puede pedir${E.fin ? ` hasta el ${fechaTxt(E.fin)}` : ""}` + sinProd;
    return `⏹ Terminó el ${fechaTxt(E.fin)}: ${E.al_terminar === "mostrar" ? "se muestra como terminado" : "la sección está oculta"}`;
  }
  function espCfgHtml(E) {
    const prog = E.modo === "programado", modo = prog ? "programado" : E.estado === "disponible" ? "disponible" : "proximamente", promo = E.tipo === "promo";
    const t = (k, label, ph = "", max = 80) => `<label>${label}<input data-esp="${k}" value="${esc(E[k] || "")}" placeholder="${esc(ph)}" maxlength="${max}"></label>`;
    const si = (k, label, def = true) => `<label><input type="checkbox" data-esp="${k}" ${(def ? E[k] !== false : !!E[k]) ? "checked" : ""}> ${label}</label>`;
    return `<div class="pcard" id="espCfg" data-tipo="${promo ? "promo" : "drop"}" style="margin-bottom:16px">
      <b>Sección destacada (arriba de los Sets)</b>
      <p class="dropst" id="dropState">${dropStateTxt(E)}</p>
      <div class="row2"><label class="espsw"><input type="checkbox" data-esp="visible" ${E.visible !== false ? "checked" : ""}> <span>Mostrar la sección en la web</span></label>
        <label>¿Para qué la usás?<select data-esp="tipo">
          <option value="promo" ${promo ? "selected" : ""}>Promo del día: productos con descuento</option>
          <option value="drop" ${promo ? "" : "selected"}>Drop: edición especial con lanzamiento</option></select></label></div>
      ${t("titulo", "Título de la sección", "Ej: Promo del día")}
      <div class="esp-promo">
        <div class="row2"><label>Desde (vacío = ahora)<input type="datetime-local" data-esp="p_desde" value="${promo ? aLocal(E.lanzamiento) : ""}"></label>
          <label>Hasta (opcional)<input type="datetime-local" data-esp="p_hasta" value="${promo ? aLocal(E.fin) : ""}"></label></div>
        <span class="hintp"><button class="linkbtn" data-esphoy>Hasta hoy a las 23:59</button> · Al llegar el "Hasta" la sección se oculta sola. Sin fecha, queda prendida hasta que la apagues.</span>
      </div>
      <div class="esp-drop">
        <label>¿Cómo se abre la venta?<select data-esp="modo">
          <option value="programado" ${modo === "programado" ? "selected" : ""}>Drop programado: se abre sola en la fecha</option>
          <option value="proximamente" ${modo === "proximamente" ? "selected" : ""}>A mano: próximamente (no se puede pedir)</option>
          <option value="disponible" ${modo === "disponible" ? "selected" : ""}>A mano: disponible ahora</option></select></label>
      <div class="dropprog" ${prog ? "" : "hidden"}>
        <div class="row2"><label>Sale el (día y hora de Argentina)<input type="datetime-local" data-esp="lanzamiento" value="${aLocal(E.lanzamiento)}"></label>
          <label>Termina el (opcional)<input type="datetime-local" data-esp="fin" value="${aLocal(E.fin)}"></label></div>
        <label>Cuando termina<select data-esp="al_terminar"><option value="ocultar" ${E.al_terminar !== "mostrar" ? "selected" : ""}>Ocultar la sección</option><option value="mostrar" ${E.al_terminar === "mostrar" ? "selected" : ""}>Mostrarla como "terminó" (sin poder pedir) para invitar al próximo</option></select></label>
        <b class="dsub">Antes del lanzamiento</b>
        <div class="checks">${si("cuenta", "Cuenta regresiva")}${si("esmerilar", "Esmerilar todas las fotos")}${si("ocultar_nombres", "Ocultar nombres (\"Sabor sorpresa\")", false)}${si("ocultar_precios", "Ocultar precios", false)}${si("tarjetas_antes", "Mostrar las tarjetas de los productos", false)}${si("barra", "Barra con cuenta regresiva arriba de toda la web")}${si("calendario", "Botón Agendar en el calendario")}${si("avisame", "Botón Avisame por WhatsApp")}</div>
        <span class="hintp">Con las tarjetas apagadas, la web muestra solo título, cuenta regresiva y Avisame. <a href="/?ver-especial#especial" target="_blank" rel="noopener">Ver cómo quedan las tarjetas ↗</a> (vista previa, solo con este link).</span>
        <span class="hintp">Al llegar la hora, la web destapa las fotos y habilita los pedidos sola, sin tocar nada. La barra de arriba muestra "¡Ya salió!" durante 48 hs.</span>
        <b class="dsub">Aviso de lanzamiento por WhatsApp</b>
        ${t("wa_nombre", "Nombre del drop en el mensaje", "Ej: la edición Halloween", 60)}
        <span class="hintp">El mensaje dice: "Hola Isa, ya salió <b>${esc(waNombreDrop(E))}</b> de Setto, como te avisamos. Pedila en la web mientras dure el stock." Con botones "Ver la edición" y "No quiero más avisos".</span>
        <details class="dsub-mas"><summary>Notificación para los anotados viejos (push)</summary>
        <div class="row2">${t("push_titulo", "Título", "¡Salió " + (E.titulo || "la edición especial") + "!", 60)}${t("push_texto", "Texto", "Ya se puede pedir. Entrá antes de que se agote.", 140)}</div></details>
        <div class="checks">${si("avisar_auto", "Mandar el aviso solo a la hora del lanzamiento")}</div>
        <div class="dropinfo" id="dropInfo"><span class="muted">Cargando avisos…</span></div>
      </div></div>
      <div class="row2">${t("chip", "Etiqueta de arriba", "Ej: Solo hoy · hasta agotar stock")}<span class="esp-drop">${t("chip_post", "Etiqueta de arriba (cuando sale el drop)", "Ej: ¡Ya salió! Hasta agotar stock")}</span></div>
      <label>Texto debajo del título<textarea data-esp="intro" placeholder="Ej: Strawberry Matcha + mochi de frutilla a precio de set, solo por hoy.">${esc(E.intro || "")}</textarea></label>
      <label class="esp-drop">Texto debajo del título (cuando sale, opcional)<textarea data-esp="intro_post" placeholder="Si lo dejás vacío se usa el de arriba">${esc(E.intro_post || "")}</textarea></label>
      <div class="savebar"><button class="linkbtn warn" data-espocultar>Ocultar todos los productos</button><button class="btn solid" data-saveesp>Guardar sección</button></div>
      <span class="hintp">Los productos de la sección son los de abajo marcados como Visible. Para una promo, tocá "+ Agregar producto en promo" y elegí de qué producto de la carta es.</span></div>`;
  }
  /* ---------- Setto Weekend: sección propia arriba de Sets, con fechas; al llegar el "Hasta" se oculta sola ---------- */
  function findeStateTxt(F) {
    const f = API.findeEstado(F), n = (F.sets || []).filter((id) => { const x = P.products.find((p) => p.id === id); return x && x.activo !== false; }).length;
    const sin = F.visible !== false && !n ? " · <b>Ojo:</b> no elegiste ningún set visible" : "";
    if (f === "apagado") return "⚫ Apagada: no se ve, y los sets siguen en Sets con su precio normal" + sin;
    if (f === "antes") return `⏳ Arranca el ${fechaTxt(F.desde)} (faltan ${faltaTxt(Date.parse(F.desde) - Date.now())}).${F.previa ? " Ya se ve como \"Arranca el…\" con los precios de finde, pero no se puede pedir." : ""} Hasta entonces los sets se piden en Sets con su precio normal`;
    if (f === "abierto") return `🟢 Activa: los sets tildados se ven acá con su precio de finde${F.hasta ? ` hasta el ${fechaTxt(F.hasta)}` : " (sin fin: apagala a mano)"}`;
    return `⏹ Terminó el ${fechaTxt(F.hasta)}: la sección no se ve y los sets volvieron a Sets con su precio normal`;
  }
  function findeCfgHtml(F) {
    const sets = byCat("set"), sel = F.sets || [];
    const t = (k, label, ph = "", max = 80) => `<label>${label}<input data-fin="${k}" value="${esc(F[k] || "")}" placeholder="${esc(ph)}" maxlength="${max}"></label>`;
    return `<div class="pcard" id="findeCfg" style="margin-bottom:16px">
      <b>Setto Weekend (sección propia, arriba de Sets)</b>
      <p class="dropst" id="findeState">${findeStateTxt(F)}</p>
      <label class="espsw"><input type="checkbox" data-fin="visible" ${F.visible !== false && sel.length ? "checked" : ""}> <span>Mostrar la sección en la web</span></label>
      <label class="espsw"><input type="checkbox" data-fin="previa" ${F.previa ? "checked" : ""}> <span>Mostrarla desde ya como "Arranca el…" (se ven los precios, pero no se puede pedir hasta el "Desde")</span></label>
      ${t("titulo", "Título de la sección", "Setto Weekend")}
      <div class="row2"><label>Desde (día y hora de Argentina)<input type="datetime-local" data-fin="desde" value="${aLocal(F.desde)}"></label>
        <label>Hasta<input type="datetime-local" data-fin="hasta" value="${aLocal(F.hasta)}"></label></div>
      <span class="hintp"><button class="linkbtn" data-findefinde>Este finde: viernes 00:00 a domingo 23:59</button> · Al llegar el "Hasta" la sección se oculta sola y los sets vuelven a Sets con su precio normal.</span>
      <div class="row2">${t("chip", "Etiqueta de arriba (opcional)", "Si la dejás vacía dice \"Hasta el domingo…\"")}</div>
      <label>Texto debajo del título<textarea data-fin="intro" placeholder="Ej: Bebida + mochi a precio de finde, de viernes a domingo o hasta que se terminen los mochis.">${esc(F.intro || "")}</textarea></label>
      <b class="dsub">Sets de la sección</b>
      <div class="finsets">${sets.map((x) => { const pr = (F.precios || {})[x.id] || {}, n = (k, v) => `<label>${k === "p12" ? "12 oz" : "16 oz"} de finde<input type="number" min="0" step="100" inputmode="numeric" data-finp="${k}" value="${pr[k] > 0 ? pr[k] : ""}" placeholder="${v > 0 ? "Normal " + money(v) : "—"}"></label>`;
        return `<div class="finset" data-finrow="${esc(x.id)}"><label class="finchk"><input type="checkbox" data-finset="${esc(x.id)}" ${sel.includes(x.id) ? "checked" : ""}> <b>${esc(x.nombre)}</b>${x.activo === false ? " (oculto)" : ""} <span class="muted">· normal ${money(x.precio_12)} / ${money(x.precio_16)}</span></label>
          <div class="row2">${n("p12", x.precio_12)}${n("p16", x.precio_16)}</div></div>`; }).join("") || '<span class="muted">Primero creá el set abajo con "+ Agregar set".</span>'}</div>
      <span class="hintp">Tildá los sets que entran y ponele el precio de finde. Mientras la sección está activa salen de Sets, se ven acá y se cobran a ese precio (web y local). Si dejás el precio vacío, se cobra el normal. El cartel dice "Ahorrás $X" contra bebida + mochi por separado.</span>
      <div class="savebar"><button class="btn solid" data-savefinde>Guardar sección</button></div></div>`;
  }
  // mismo criterio que nombreDrop() en supabase/functions/_shared/crm.ts
  function waNombreDrop(E) {
    const propio = String(E.wa_nombre || "").trim(); if (propio) return propio.slice(0, 60);
    const t = String(E.titulo || "").replace(/[¡!]+/g, "").trim(); if (!t) return "la edición especial";
    return (/^(la |el |los |las )/i.test(t) ? t : /^edici[oó]n /i.test(t) ? t.replace(/^edici[oó]n /i, "la edición ") : "la edición " + t).slice(0, 60);
  }
  async function loadDropInfo() {
    const box = $("#dropInfo"); if (!box) return;
    try {
      const r = await API.dropAvisos();
      const det = r.whatsapp != null ? ` (${r.whatsapp} por WhatsApp${r.push ? `, ${r.push} por notificación` : ""})` : "";
      box.innerHTML = `<span>📲 <b>${r.suscriptos}</b> ${r.suscriptos === 1 ? "persona anotada" : "personas anotadas"} para los avisos${det}${r.avisado ? ` · ya se avisó este lanzamiento (${new Date(r.avisado).toLocaleString("es-AR", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })})` : ""}</span>
        <button class="btn" data-dropavisar ${r.suscriptos ? "" : "disabled"}>Mandar aviso ahora</button>`;
    } catch (_) { box.innerHTML = `<span class="muted">Los avisos todavía no están activos en la base.</span>`; }
  }
  function setCalc(p) {
    const b = P.products.find((x) => x.id === p.set_bebida), m = P.products.find((x) => x.id === p.set_mochi);
    const rows = [["12 oz", "precio_12"], ["16 oz", "precio_16"]].map(([oz, f]) => {
      const sv = (b ? Number(b[f]) || 0 : 0) + (m ? Number(m.precio) || 0 : 0), pr = Number(p[f]) || 0, a = sv - pr;
      return { txt: `${oz.toUpperCase()}: por separado ${money(sv)} → set ${money(pr)} · ${a > 0 ? `ahorro ${money(a)} (${Math.round((a / sv) * 100)}%)` : "sin ahorro"}`, bad: a <= 0 };
    });
    return `<div class="calc ${rows.some((r) => r.bad) ? "bad" : ""}" data-calc>${rows.map((r) => r.txt).join("<br>")}</div>`;
  }
  // producto de la sección destacada: precio normal (el de la carta, o bebida + mochi en un set) contra el de la promo
  function espNormal(p) {
    const F = p.formato || "mochi", b = p.oferta_de && P.products.find((x) => x.id === p.oferta_de);
    if (b) return F === "mochi" ? { u: Number(b.antes || b.precio) || 0 } : { "12": Number(b.antes_12 || b.precio_12) || 0, "16": Number(b.antes_16 || b.precio_16) || 0 };
    if (F !== "set") return null;
    const be = P.products.find((x) => x.id === p.set_bebida), m = P.products.find((x) => x.id === p.set_mochi), mp = m ? Number(m.precio) || 0 : 0;
    if (!be || !m) return null;
    return { "12": (Number(be.precio_12) || 0) + mp, "16": (Number(be.precio_16) || 0) + mp };
  }
  // tamaños de un producto de la sección: [etiqueta, campo, clave en espNormal]
  const espTams = (p) => ((p.formato || "mochi") === "mochi" ? [["Unidad", "precio", "u"]] : [["12 oz", "precio_12", "12"], ["16 oz", "precio_16", "16"]]);
  const espBase = (p) => (p.oferta_de && P.products.find((x) => x.id === p.oferta_de)) || null;
  // ¿lleva precio de promo? lo que tildó Isa, o si algún precio guardado es distinto al de la carta
  function espPromoOn(p) {
    if (p._promo !== undefined) return !!p._promo;
    const n = espNormal(p); if (!n) return true;
    return espTams(p).some(([, f, k]) => { const v = parseInt(p[f], 10) || 0; return v > 0 && v !== n[k]; });
  }
  // tamaños donde la promo quedó igual o más cara que la carta
  const espMalos = (p) => { const n = espNormal(p); if (!n || !espPromoOn(p)) return []; return espTams(p).filter(([, f, k]) => { const v = parseInt(p[f], 10) || 0; return n[k] > 0 && v > 0 && v >= n[k]; }); };
  // bloque de precios de un producto que es promo de uno de la carta: precio de carta fijo, promo opcional y lo que ve el cliente
  function espPrecios(p) {
    const b = espBase(p), n = espNormal(p), on = espPromoOn(p), T = espTams(p), m3 = 'min="0" step="100" inputmode="numeric"';
    const cat = { set: "Sets", dirty: "Dirty lattes", mochi: "Mochis" }[b.categoria] || "la carta";
    return `<div class="precbox">
      <div class="pb-row"><span class="pb-lab">Precio de carta</span><span class="pb-val">${T.map(([l, , k]) => `${T.length > 1 ? l + " " : ""}<b>${money(n[k])}</b>`).join(" · ")}</span></div>
      <span class="hintp">Es el de <b>${esc(String(b.nombre).trim())}</b> en ${cat}. <button class="linkbtn" data-gobase>Cambiarlo ahí ↓</button></span>
      <label class="pb-sw"><input type="checkbox" data-promoon ${on ? "checked" : ""}> <span><b>Ponerle precio de promo</b><small>Opcional. Si no lo tildás, se cobra el precio de carta.</small></span></label>
      ${on ? `<div class="${T.length > 1 ? "row2" : ""} pb-promo">${T.map(([l, f]) => `<label>Promo ${T.length > 1 ? l : "por unidad"}<input data-f="${f}" type="number" value="${esc(p[f] ?? "")}" ${m3}></label>`).join("")}</div>
        <span class="pctrow">o aplicá <input type="number" min="1" max="90" step="1" inputmode="numeric" data-pctv placeholder="%"> % off <button class="linkbtn" data-pctgo>Calcular</button></span>` : ""}
      ${espCalc(p)}
    </div>`;
  }
  /* promo opcional de un producto de la carta (dirty y mochis). En la base: precio_x = lo que se cobra, antes_x = precio de carta mientras hay promo.
     En el panel la tarjeta edita precio_x = precio de carta y promo_x = precio de promo; se convierte al abrir y al guardar. */
  const conPromoCarta = (c) => c === "dirty" || c === "mochi";
  const cartaTams = (p) => (p.categoria === "mochi" ? [["Unidad", "precio", "antes", "promo"]] : [["12 oz", "precio_12", "antes_12", "promo_12"], ["16 oz", "precio_16", "antes_16", "promo_16"]]);
  function uiOf(row) {
    if (!row || !conPromoCarta(row.categoria)) return row;
    const T = cartaTams(row), on = T.some(([, f, a]) => Number(row[a]) > 0);
    const d = { ...row, _promo: on };
    T.forEach(([, f, a, pr]) => { d[pr] = on ? row[f] : ""; if (on && Number(row[a]) > 0) d[f] = row[a]; });
    return d;
  }
  const cartaMalos = (p) => (p._promo ? cartaTams(p).filter(([, f, , pr]) => { const n = parseInt(p[f], 10) || 0, v = parseInt(p[pr], 10) || 0; return !(v > 0 && v < n); }) : []);
  function cartaPrecios(p) {
    const T = cartaTams(p), on = !!p._promo, m3 = 'min="0" step="100" inputmode="numeric"', inp = (f, l) => `<label>${l}<input data-f="${f}" type="number" value="${esc(p[f] ?? "")}" ${m3}></label>`;
    return `<div class="precbox">
      <div class="row3 pb-promo">${T.map(([l, f]) => inp(f, T.length > 1 ? `Precio de carta ${l}` : "Precio de carta")).join("")}<label>Orden<input data-f="orden" type="number" value="${esc(p.orden ?? "")}"></label></div>
      <label class="pb-sw"><input type="checkbox" data-promoon ${on ? "checked" : ""}> <span><b>Ponerle precio de promo</b><small>Opcional. La web muestra el de carta tachado y el de promo. Destildalo para terminar la promo.</small></span></label>
      ${on ? `<div class="${T.length > 1 ? "row2" : ""} pb-promo">${T.map(([l, , , pr]) => inp(pr, T.length > 1 ? `Promo ${l}` : "Promo por unidad")).join("")}</div>
        <span class="pctrow">o aplicá <input type="number" min="1" max="90" step="1" inputmode="numeric" data-pctv placeholder="%"> % off <button class="linkbtn" data-pctgo>Calcular</button></span>` : ""}
      ${cartaCli(p)}
    </div>`;
  }
  function cartaCli(p) {
    const T = cartaTams(p), on = !!p._promo, malos = cartaMalos(p).map(([, f]) => f);
    const fila = ([l, f, , pr]) => { const sv = parseInt(p[f], 10) || 0, v = on ? parseInt(p[pr], 10) || 0 : sv, lab = T.length > 1 ? `<span>${l}</span>` : "";
      if (malos.includes(f)) return `<div class="pb-f">${lab}<b>${v ? money(v) : "—"}</b><em class="pb-x">${v ? (v === sv ? "igual que la carta" : `más caro que la carta (${money(sv)})`) : "falta el precio de promo"}</em></div>`;
      if (on && v < sv) return `<div class="pb-f">${lab}<s>${money(sv)}</s> <b>${money(v)}</b><em class="pb-pct">−${Math.round(((sv - v) / sv) * 100)}%</em></div>`;
      return `<div class="pb-f">${lab}<b>${money(sv)}</b></div>`; };
    return `<div class="pb-cli ${malos.length ? "bad" : ""}" data-calc><small>Lo que ve el cliente</small>${T.map(fila).join("")}
      ${malos.length ? `<span class="pb-warn">La promo tiene que ser más barata que el precio de carta.</span>` : ""}</div>`;
  }
  function espCalc(p) {
    const n = espNormal(p); if (!n) return `<div data-calc></div>`;
    if (espBase(p)) { // lo que ve el cliente en la web
      const on = espPromoOn(p), malos = espMalos(p).map(([, f]) => f), T = espTams(p);
      const fila = ([l, f, k]) => { const sv = n[k], pr = on ? parseInt(p[f], 10) || 0 : sv, lab = T.length > 1 ? `<span>${l}</span>` : "";
        if (malos.includes(f)) return `<div class="pb-f">${lab}<b>${money(pr)}</b><em class="pb-x">${pr === sv ? "igual que la carta" : `más caro que la carta (${money(sv)})`}</em></div>`;
        if (pr > 0 && pr < sv) return `<div class="pb-f">${lab}<s>${money(sv)}</s> <b>${money(pr)}</b><em class="pb-pct">−${Math.round(((sv - pr) / sv) * 100)}%</em></div>`;
        return `<div class="pb-f">${lab}<b>${money(pr > 0 ? pr : sv)}</b></div>`; };
      return `<div class="pb-cli ${malos.length ? "bad" : ""}" data-calc><small>Lo que ve el cliente</small>${T.map(fila).join("")}
        ${malos.length ? `<span class="pb-warn">Así no se muestra descuento. Bajá la promo o destildala. Si querés subir el precio, cambialo en la carta.</span>` : ""}</div>`;
    }
    const fila = (lab, sv, pr) => { const a = sv - pr; return `${lab}por separado ${money(sv)} → acá ${money(pr)} · ${pr > 0 && a > 0 ? `${Math.round((a / sv) * 100)}% off (la web lo muestra tachado)` : "sin descuento"}`; };
    const rows = n.u !== undefined ? [fila("", n.u, parseInt(p.precio, 10) || 0)] : [fila("12 OZ: ", n["12"], parseInt(p.precio_12, 10) || 0), fila("16 OZ: ", n["16"], parseInt(p.precio_16, 10) || 0)];
    return `<div class="calc" data-calc>${rows.join("<br>")}
      <span class="pctrow">Aplicar <input type="number" min="1" max="90" step="1" inputmode="numeric" data-pctv placeholder="%"> % off <button class="linkbtn" data-pctgo>Calcular precios</button></span></div>`;
  }
  // promo: N mochis sueltos (al precio del más barato visible) contra el precio de la box
  function promoCalc(p) {
    const ms = P.products.filter((x) => x.categoria === "mochi" && x.activo !== false && Number(x.precio) > 0).map((x) => Number(x.precio));
    const ref = ms.length ? Math.min(...ms) : 0, n = parseInt(p.promo_cant, 10) || 0, sv = ref * n, pr = parseInt(p.precio, 10) || 0, a = sv - pr;
    const txt = !ref ? "No hay mochis visibles en la carta para armar la box." : `${n} mochis sueltos ${money(sv)} → promo ${money(pr)} · ${a > 0 ? `en la web: "Ahorrás ${money(a)}" (${Math.round((a / sv) * 100)}%)` : "sin ahorro: no se muestra cartel"}`;
    return `<div class="calc ${!ref || a <= 0 ? "bad" : ""}" data-calc>${txt}</div>`;
  }
  const pvPanel = (id) => { const v = (P.settings.preventa || {})[id]; return typeof v === "string" ? { desde: v } : v && typeof v === "object" ? v : {}; };
  function cardP(p0) {
    const p = draftOf(p0), c = p.categoria, dirty = !!P.drafts[p.id] || p._new, F = c === "especial" ? p.formato || "mochi" : c;
    const inp = (f, label, type = "text", extra = "") => `<label>${label}<input data-f="${f}" type="${type}" value="${esc(p[f] ?? "")}" ${extra}></label>`;
    const chk = (f, label) => `<label><input type="checkbox" data-f="${f}" ${p[f] ? "checked" : ""}> ${label}</label>`;
    const money3 = 'min="0" step="100" inputmode="numeric"';
    const opts = (cat, sel) => P.products.filter((x) => x.categoria === cat).map((x) => `<option value="${esc(x.id)}" ${x.id === sel ? "selected" : ""}>${esc(x.nombre)}</option>`).join("");
    return `<article class="pcard ${dirty ? "dirty" : ""} ${p.activo === false ? "oculto" : ""}" data-pid="${esc(p.id)}">
      <div class="ptop"><img src="${esc(p.img || "img/mochito-lie.png")}" alt=""><div><b>${esc(p.nombre)}</b><br>
        <label class="up">${p.img ? "Cambiar foto" : "Subir foto"}<input type="file" accept="image/*" data-photo></label>
        ${p.img && c === "especial" ? `<button class="linkbtn" data-nophoto>Quitar foto</button>` : ""}
        ${p._new ? "" : `<br><button class="linkbtn" data-copylink title="Link que abre la ficha de este producto en la web">🔗 Copiar link</button>`}</div>
        ${p.img ? `<div class="p2">${p.img2 ? `<img src="${esc(p.img2)}" alt="">` : ""}<label class="up">${p.img2 ? "Cambiar 2ª foto" : "+ 2ª foto (opcional)"}<input type="file" accept="image/*" data-photo2></label>${p.img2 ? `<button class="linkbtn" data-nophoto2>Quitar</button>` : ""}</div>` : ""}</div>
      ${c === "especial" ? `<label>Es promo de (opcional)<select data-f="oferta_de"><option value="">— Producto propio de la sección —</option>${[["set", "Sets"], ["dirty", "Dirty lattes"], ["mochi", "Mochis"]].map(([k, l]) => `<optgroup label="${l}">${opts(k, p.oferta_de)}</optgroup>`).join("")}</select></label>
        <span class="hintp">Elegí un producto de la carta y se copian nombre, foto, descripción, tipo y precio. Si va con descuento, tildá "Ponerle precio de promo": la web muestra el de carta tachado. Los mochis descuentan del stock del mochi de la carta.</span>` : ""}
      ${inp("nombre", "Nombre")}
      ${c === "especial" ? `<label>Tipo<select data-f="formato">${[["mochi", "Mochi (precio por unidad)"], ["dirty", "Dirty / latte (12 y 16 oz, leche y extras)"], ["set", "Set (bebida + mochi, 12 y 16 oz)"]].map(([v, l]) => `<option value="${v}" ${F === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>` : ""}
      ${c === "especial" && F === "set" ? `<label>Mochi que incluye (para el stock)<select data-f="set_mochi"><option value="">—</option>${opts("mochi", p.set_mochi)}${P.products.filter((x) => x.categoria === "especial" && (x.formato || "mochi") === "mochi").map((x) => `<option value="${esc(x.id)}" ${x.id === p.set_mochi ? "selected" : ""}>${esc(x.nombre)} (especial)</option>`).join("")}</select></label>
        <label>Bebida<select data-f="set_bebida"><option value="">La elige el cliente (dirty visibles de esta sección)</option>${opts("dirty", p.set_bebida)}</select></label>` : ""}
      ${c === "set" ? `<div class="row2">${inp("codigo", "Código (ej: Set 04)")}${inp("tema", "Tema (ej: Matcha & cereza)")}</div>
        <div class="row2"><label>Bebida<select data-f="set_bebida">${opts("dirty", p.set_bebida)}</select></label><label>Mochi<select data-f="set_mochi">${opts("mochi", p.set_mochi)}</select></label></div>`
        : `<label>Descripción<textarea data-f="descripcion">${esc(p.descripcion || "")}</textarea></label>`}
      ${c === "especial" && espBase(p) ? `${espPrecios(p)}<div class="row2">${inp("orden", "Orden", "number")}</div>`
        : conPromoCarta(c) ? cartaPrecios(p)
        : c === "promo" ? `<div class="row3">${inp("precio", "Precio de la promo", "number", money3)}${inp("promo_cant", "Mochis que trae", "number", 'min="2" max="20" step="1" inputmode="numeric"')}${inp("orden", "Orden", "number")}</div>`
        : c === "set" || c === "dirty" || (c === "especial" && F !== "mochi") ? `<div class="row3">${inp("precio_12", "Precio 12 oz", "number", money3)}${inp("precio_16", "Precio 16 oz", "number", money3)}${inp("orden", "Orden", "number")}</div>`
        : `<div class="row2">${inp("precio", c === "especial" ? "Precio (0 = a confirmar)" : "Precio por unidad", "number", money3)}${inp("orden", "Orden", "number")}</div>`}
      ${c === "set" ? setCalc(p) : c === "promo" ? promoCalc(p) : c === "especial" && !espBase(p) ? espCalc(p) : ""}
      ${c === "mochi" ? `<div class="row2"><label>Preventa: se entrega desde (opcional)<input data-f="_preventa" type="date" value="${esc(p._preventa ?? pvPanel(p.id).desde ?? "")}"></label>
        <label>Unidades de la preventa<input data-f="_pvcupo" type="number" min="0" step="1" inputmode="numeric" placeholder="Sin tope" value="${esc(p._pvcupo ?? pvPanel(p.id).cupo ?? "")}"></label></div>
        <span class="hintp">Hasta ese día la web lo deja pedir aunque no haya stock, muestra cuántas quedan y en el pedido solo ofrece horarios desde esa fecha. Ese día vuelve a ser un mochi normal. Fecha vacía = sin preventa.</span>` : ""}
      <div class="checks">${chk("activo", "Visible en la web")}${chk("agotado", "Agotado")}${c === "mochi" ? chk("rotativo", "Rotativo") : ""}${c === "especial" ? chk("esmerilado", "Esmerilado (tapa la foto)") : ""}</div>
      <div class="savebar"><button class="linkbtn warn" data-delp>${P.cancelArm === "del-" + p.id ? "¿Seguro? Tocá de nuevo" : "Eliminar"}</button>
        <span>${dirty ? `<button class="linkbtn" data-undo>Descartar</button> ` : ""}<button class="btn solid" data-savep>Guardar</button></span></div>
    </article>`;
  }
  function redrawCard(id) {
    const el = document.querySelector(`[data-pid="${CSS.escape(id)}"]`); if (!el) return;
    const p = P.drafts[id] || P.products.find((x) => x.id === id); if (!p) { el.remove(); return; }
    const y = window.scrollY; el.outerHTML = cardP(p); window.scrollTo(0, y);
  }
  async function fitBlob(file, max = 1600, q = 0.84) { // achica sin recortar
    let src; try { src = await createImageBitmap(file); } catch (_) { src = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = URL.createObjectURL(file); }); }
    const k = Math.min(1, max / Math.max(src.width, src.height)), cv = document.createElement("canvas");
    cv.width = Math.round(src.width * k); cv.height = Math.round(src.height * k); cv.getContext("2d").drawImage(src, 0, 0, cv.width, cv.height);
    const as = (t, q) => new Promise((r) => cv.toBlob(r, t, q)); let b = await as("image/webp", q); if (!b || b.type !== "image/webp") b = await as("image/jpeg", q + 0.02); return b;
  }
  async function squareBlob(file, size = 900) {
    let src;
    try { src = await createImageBitmap(file); }
    catch (_) { src = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = URL.createObjectURL(file); }); }
    const w = src.width, h = src.height, side = Math.min(w, h), out = Math.min(size, side);
    const cv = document.createElement("canvas"); cv.width = cv.height = out;
    cv.getContext("2d").drawImage(src, (w - side) / 2, (h - side) / 2, side, side, 0, 0, out, out);
    const tryType = (t, q) => new Promise((r) => cv.toBlob((b) => r(b), t, q));
    let b = await tryType("image/webp", 0.82);
    if (!b || b.type !== "image/webp") b = await tryType("image/jpeg", 0.85);
    return b;
  }

  /* =================== AJUSTES =================== */
  const frRow = (i, a = "", b = "", on = true) => `<div class="frrow"><label class="frsw" title="Ofrecer esta franja"><input type="checkbox" name="fon${i}" ${on ? "checked" : ""}><span>${on ? "Activa" : "Apagada"}</span></label>
    <input class="inp" type="time" name="fa${i}" value="${esc(a)}" aria-label="Desde"><span>a</span><input class="inp" type="time" name="fb${i}" value="${esc(b)}" aria-label="Hasta">
    <button type="button" class="linkbtn warn" data-frx aria-label="Borrar franja">✕</button></div>`;
  /* ingredientes de la ficha: una lista con foto por ingrediente y, por producto, cuáles lleva y qué contiene */
  const ingRow = (k, x = {}) => `<div class="ingrow"><span class="upprev ingprev" data-prevfor="ii${k}">${x.img ? `<img src="${esc(x.img)}" alt="">` : "Sin foto"}</span>
    <input type="hidden" name="ii${k}" value="${esc(x.img || "")}"><input type="hidden" name="iid${k}" value="${esc(x.id || "i" + Date.now().toString(36) + k)}">
    <input class="inp" name="in${k}" maxlength="30" value="${esc(x.nombre || "")}" placeholder="Ej: Matcha" aria-label="Nombre del ingrediente">
    <span class="acts" style="gap:6px"><label class="linkbtn">${x.img ? "Cambiar foto" : "Subir foto"}<input type="file" accept="image/*" data-upimg="ii${k}" data-upmax="600" hidden></label>${x.img ? `<button type="button" class="linkbtn warn" data-upx="ii${k}">Quitar foto</button>` : ""}<button type="button" class="linkbtn warn" data-ingx aria-label="Borrar ingrediente">✕</button></span></div>`;
  const ingLeerLista = (form) => [...form.querySelectorAll(".ingrow")].map((r) => ({ id: r.querySelector("[name^=iid]").value, nombre: r.querySelector("[name^=in]").value.trim(), img: r.querySelector("[name^=ii]").value.trim() }));
  const ingProds = () => P.products.filter((p) => !["set", "promo"].includes(p.categoria)).sort((a, b) => (a.activo === false) - (b.activo === false) || CATS.findIndex(([c]) => c === a.categoria) - CATS.findIndex(([c]) => c === b.categoria) || (a.orden || 0) - (b.orden || 0));
  const ingChipsHtml = (pid, lista, sel) => lista.filter((x) => x.nombre).map((x) => `<label class="ingchip"><input type="checkbox" name="ip_${esc(pid)}" value="${esc(x.id)}" ${sel.includes(x.id) ? "checked" : ""}><span>${esc(x.nombre)}</span></label>`).join("") || `<span class="hintp">Primero cargá ingredientes arriba.</span>`;
  function ingRepintar(form) { // al agregar, borrar o renombrar un ingrediente, los chips de cada producto se rearman sin perder lo tildado
    const lista = ingLeerLista(form);
    form.querySelectorAll("[data-ingchips]").forEach((el) => { const pid = el.dataset.ingchips, sel = [...el.querySelectorAll("input:checked")].map((i) => i.value); el.innerHTML = ingChipsHtml(pid, lista, sel); });
  }
  // completa solo los productos sin nada tildado, con la primera oración de la descripción cuando es una lista con comas (los dirtys)
  function ingAuto(form) {
    const norm = (t) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
    let nuevos = 0, prods = 0;
    ingProds().forEach((p) => {
      const box = form.querySelector(`[data-ingchips="${CSS.escape(p.id)}"]`); if (!box || box.querySelector("input:checked")) return;
      const partes = String(p.descripcion || "").split(".")[0].split(/,|\sy\s/).map((t) => t.trim()).filter(Boolean);
      if (partes.length < 3 || partes.some((t) => t.split(/\s+/).length > 5)) return; // no es una lista de ingredientes: se carga a mano
      const ids = partes.map((t) => {
        const nom = t.charAt(0).toUpperCase() + t.slice(1), ya = ingLeerLista(form).find((x) => norm(x.nombre) === norm(nom));
        if (ya) return ya.id;
        const k = Date.now().toString(36) + (nuevos++); form.querySelector(".inglist").insertAdjacentHTML("beforeend", ingRow(k, { nombre: nom }));
        return form.querySelector(`[name="iid${k}"]`).value;
      });
      ingRepintar(form); box.querySelectorAll("input").forEach((i) => (i.checked = ids.includes(i.value))); prods++;
    });
    toast(prods ? `Listo: ${prods} producto${prods > 1 ? "s" : ""} completado${prods > 1 ? "s" : ""}${nuevos ? ` y ${nuevos} ingrediente${nuevos > 1 ? "s" : ""} nuevo${nuevos > 1 ? "s" : ""}` : ""}. Revisalo y tocá Guardar` : "No había descripciones con lista de ingredientes para usar");
  }
  function ajustesHTML() {
    const S = P.settings, r = S.retiro || { dias: [], rangos: [] }, club = S.club || {};
    const dias = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
    return `<div>
        <form class="pcard" data-set="contacto"><b>Contacto</b>
          <label>WhatsApp de Setto (recibe los pedidos)<input class="inp" name="whatsapp" value="${esc(pretty(S.whatsapp))}" inputmode="tel"></label>
          <label>Instagram (sin @)<input class="inp" name="instagram" value="${esc(S.instagram || "")}"></label>
          <label>Link de todos los links<input class="inp" name="links" value="${esc(S.links || "")}"></label>
          <button class="btn solid">Guardar</button></form>
        <form class="pcard" data-set="retiro"><b>Horarios de retiro</b>
          <div class="checks">${dias.map((d, i) => `<label><input type="checkbox" name="d${i}" ${r.dias.includes(i) ? "checked" : ""}> ${d}</label>`).join("")}</div>
          <div class="frlist"><small>Franjas</small>${r.rangos.map(([a, b], i) => frRow(i, a, b, !(r.apagadas || []).includes(a + "-" + b))).join("")}</div>
          <button type="button" class="linkbtn" data-fradd>+ Agregar franja</button>
          <span class="hintp">Apagá una franja para dejar de ofrecerla sin borrar el horario. Para cerrarla solo hoy o mañana (o marcar alta demanda), usá <b>Horarios para pedir</b> en la pestaña Horarios. El tope de pedidos se ve en <b>Alta demanda por turno</b>, arriba de Pedidos.</span>
          <div class="row2"><label>Turnos cada (min)<input class="inp" name="cada" type="number" value="${r.cadaMin || 30}"></label><label>Anticipación mínima (min)<input class="inp" name="antic" type="number" value="${r.anticipacionMin || 40}"></label></div>
          <label>Pedidos por turno antes de marcar alta demanda (0 = sin tope)<input class="inp" name="cupo" type="number" min="0" max="20" value="${r.cupoTurno ?? 3}"></label>
          <span class="hintp">Al llegar a ese número, la web deja de ofrecer ese turno, avisa que hay muchos pedidos y recomienda el siguiente libre.</span>
          <button class="btn solid">Guardar</button></form>
        <form class="pcard" data-set="club"><b>Setto Club</b>
          <div class="checks"><label><input type="checkbox" name="activo" ${club.activo !== false ? "checked" : ""}> Mostrar el Club en la web</label></div>
          <div class="row2"><label>Sellos para el premio<input class="inp" name="meta" type="number" min="2" max="20" value="${club.meta || 8}"></label><span class="hintp" style="align-self:end">Cada pedido entregado suma 1 sello.</span></div>
          <label>Texto del premio (solo se usa si no ofrecés set ni descuento)<input class="inp" name="premio" value="${esc(club.premio || "")}" placeholder="Ej: un set de regalo o 35% off en ese pedido"></label>
          <div class="checks"><label><input type="checkbox" name="pset" ${club.premio_set !== false ? "checked" : ""}> Opción: un set de regalo (12 oz)</label></div>
          <div class="row2"><label>Opción: % de descuento (0 = no ofrecer)<input class="inp" name="pdesc" type="number" min="0" max="100" value="${club.premio_descuento ?? 35}"></label>
          <label>Tope del descuento en $ (0 = sin tope)<input class="inp" name="ptope" type="number" min="0" step="500" value="${club.premio_tope || 0}"></label></div>
          <label>Pedido mínimo para sumar sello (0 = sin mínimo)<input class="inp" name="minimo" type="number" min="0" step="500" value="${club.minimo || 0}"></label>
          <div class="checks"><label><input type="checkbox" name="regalo" ${club.regalo !== false && club.regalo !== "" ? "checked" : ""}> Avisar que cada pedido trae un regalo (en el Club y en el carrito)</label></div>
          <div class="checks"><label><input type="checkbox" name="sres" ${club.sello_resena !== false ? "checked" : ""}> Regalar 1 sello por la reseña de la primera compra (con comentario o foto, una vez por celular)</label></div>
          <span class="hintp">El premio se entrega en el mismo pedido que completa la tarjeta.</span>
          <b class="subt">WhatsApp en el local</b>
          <div class="checks"><label><input type="checkbox" name="wa_on" ${(S.club_wa || {}).activo === true ? "checked" : ""}> Avisar por WhatsApp el sello sumado en el local y, si responde, pedirle la reseña de esa compra</label></div>
          <label>Pedir la reseña a los (minutos después del sello)<input class="inp" name="wa_demora" type="number" min="15" max="600" step="15" value="${(S.club_wa || {}).demora_min || 45}"></label>
          <span class="hintp">Solo a quien dejó el celular y dijo que quiere recibir WhatsApp. El aviso del sello es la plantilla de utilidad <b>${esc((S.club_wa || {}).plantilla || "sello_local_v1")}</b> con el botón “Ver mi tarjeta” (se paga como utilidad). Si toca el botón o contesta, la reseña sale gratis entre las 9 y las 22 h. Si no toca nada, no se le manda nada más.</span>
          <div class="selloTpl" id="selloTpl"><span class="hintp">Estado de la plantilla: <button type="button" class="linkbtn" data-sellotpl="ver">consultar</button></span></div>
          <button class="btn solid">Guardar</button></form>
        <form class="pcard" data-set="personalizacion"><b>Personalización de bebidas</b>
          <div class="checks"><label><input type="checkbox" name="activo" ${(S.personalizacion || {}).activo !== false ? "checked" : ""}> Dejar personalizar dirty y sets</label></div>
          <label>Leches: una por línea, nombre | recargo (la primera es la de base)<textarea class="inp" name="leches" rows="5">${esc(((S.personalizacion || {}).leches || []).map((l) => l.nombre + " | " + (l.precio || 0)).join("\n"))}</textarea></label>
          <label>Opciones para sacar (una por línea)<textarea class="inp" name="sin" rows="3">${esc(((S.personalizacion || {}).sin || []).join("\n"))}</textarea></label>
          <span class="hintp">El recargo se suma al precio de la bebida o del set.</span>
          <button class="btn solid">Guardar</button></form>
        <form class="pcard wide" data-set="hero"><b>Portada (slides del inicio)</b>
          <span class="hintp">Dos tipos de slide. <b>Foto + texto de la web</b>: subís la foto y escribís título y texto acá (el texto va siempre abajo). <b>Diseño propio</b>: imagen o video con el texto ya diseñado adentro. Medidas: <b>compu 2000 × 1000</b> (2:1) y <b>celular 1080 × 1350</b> (4:5); si no subís la de celular, se usa la de compu recortada. Video: corto (5–15 s), sin sonido, MP4, hasta 25 MB.</span>
          <span class="hintp">En la web se ve solo el primer botón de cada slide, chico y dentro de la foto. Dejá el texto vacío para no mostrarlo. El título y el texto son opcionales: sin ellos la foto ocupa toda la slide.</span>
          <span class="hintp"><b>Orden</b>: el número dice en qué lugar sale cada slide (1 = la primera). Para cambiar el orden, cambiá los números y tocá Guardar; no hace falta volver a subir nada.</span>
          ${[0, 1, 2, 3, 4, 5].map((i) => { const x = ((S.hero || {}).slides || [])[i] || {}, tp = x.tipo === "media" ? "media" : "texto", bs = heroBotones(x);
            const prev = (n, v, vid) => `<span class="upprev ${vid ? "vid" : ""}" data-prevfor="${n}${i}">${v ? (vid ? `<video src="${esc(v)}" muted playsinline></video>` : `<img src="${esc(v)}" alt="">`) : "—"}</span>`;
            const up = (n, label, vid, max, cls = "") => `<div class="upbox ${cls}"><small>${label}</small>${prev(n, x[{ si: "img", sm: "img_m", sv: "video", sw: "video_m" }[n]], vid)}<input type="hidden" name="${n}${i}" value="${esc(x[{ si: "img", sm: "img_m", sv: "video", sw: "video_m" }[n]] || "")}">
              <span class="acts" style="gap:4px"><label class="linkbtn">${vid ? "Subir video" : "Subir"}<input type="file" accept="${vid ? "video/mp4,video/webm,video/quicktime" : "image/*"}" ${vid ? `data-upvid="${n}${i}"` : `data-upimg="${n}${i}" data-upmax="${max}"`} hidden></label><button type="button" class="linkbtn warn" data-upx="${n}${i}">✕</button></span></div>`;
            const opt = (list, cur) => list.map(([v, l]) => `<option value="${v}" ${cur === v ? "selected" : ""}>${l}</option>`).join("");
            return `<div class="slrow2" data-tipo="${tp}"><div class="slhead"><b class="sln">Slide ${i + 1}</b>
              <select class="inp" name="sk${i}" data-sltipo aria-label="Tipo de slide ${i + 1}">${opt([["texto", "Foto + texto de la web"], ["media", "Diseño propio (imagen o video)"]], tp)}</select>
              <label class="slord">Orden<input class="inp" name="so${i}" type="number" inputmode="numeric" min="1" max="6" value="${i + 1}" aria-label="Orden de la slide ${i + 1}"></label></div>
              <div class="upgrid">${up("si", "Imagen compu", false, 2000, "fmt-pc")}${up("sm", "Imagen celu", false, 1350, "fmt-cel")}${up("sv", "Video compu", true, 0, "only-media fmt-pc")}${up("sw", "Video celu", true, 0, "only-media fmt-cel")}</div>
              <div class="slf3 only-texto"><label>Título<input class="inp" name="sti${i}" maxlength="40" value="${esc(x.titulo || "")}" placeholder="Ej: Mochis rellenos"></label>
                <label>Texto<input class="inp" name="stx${i}" maxlength="90" value="${esc(x.texto || "")}" placeholder="Ej: Masa suave por fuera, crema por dentro."></label>
                <label>La foto es<select class="inp" name="sa${i}">${opt([["foto", "Foto de fondo completo"], ["recorte", "Producto recortado sin fondo"]], x.ajuste === "recorte" ? "recorte" : "foto")}</select></label>
                <label>Encuadre<select class="inp" name="sp${i}">${opt([["arriba", "Arriba"], ["centro", "Centro"], ["abajo", "Abajo"]], x.pos || "centro")}</select></label></div>
              <label class="only-media">Descripción (no se muestra, ayuda a Google)<input class="inp" name="st${i}" maxlength="80" value="${esc(x.alt || x.titulo || "")}" placeholder="Ej: Set Sakura: strawberry matcha + mochi sakura"></label>
              <div class="slbtns">${[0, 1, 2].map((j) => { const b = bs[j] || {}; return `<div class="slbtn"><small>Botón ${j + 1}</small>
                <input class="inp" name="bt${i}_${j}" maxlength="24" value="${esc(b.texto || "")}" placeholder="${["Ej: Armar mi pedido", "Ej: Pedir por apps", "Sin botón"][j]}" aria-label="Texto del botón ${j + 1}">
                <select class="inp" name="bl${i}_${j}" aria-label="A dónde lleva el botón ${j + 1}">${opt(HERO_LINKS, b.link || "#sets")}</select>
                <select class="inp" name="be${i}_${j}" aria-label="Estilo del botón ${j + 1}">${opt([["principal", "Principal (lleno)"], ["secundario", "Secundario (borde)"]], b.estilo === "secundario" ? "secundario" : (j ? "secundario" : "principal"))}</select></div>`; }).join("")}</div></div>`; }).join("")}
          <label>Cambia cada (segundos)<input class="inp" name="intervalo" type="number" min="3" max="15" value="${(S.hero || {}).intervalo || 5}" style="width:120px"></label>
          <button class="btn solid">Guardar portada</button></form>
        <form class="pcard" data-set="maquinita"><b>Maquinita</b>
          ${(() => { const m = S.maquinita || {};
            const sim = MQ_SIM.map(([n, img], i) => { const c = (m.simbolos || [])[i] || {}, v = c.img || "", ver = v || img; return `<div class="slrow"><span class="upprev" data-prevfor="mi${i}">${ver ? `<img src="${esc(ver)}" alt="" style="object-fit:contain">` : "Estrella<br>(dibujada)"}</span><div class="slf"><input type="hidden" name="mi${i}" value="${esc(v)}">
              <label>${i ? `Símbolo ${i + 1}` : "Símbolo especial (5 iguales = premio mayor)"}<input class="inp" name="mn${i}" maxlength="30" value="${esc(c.nombre || n)}"></label>
              <span class="acts" style="gap:6px"><label class="btn">Subir imagen<input type="file" accept="image/*" data-upimg="mi${i}" data-upmax="400" hidden></label>${v ? `<button type="button" class="linkbtn warn" data-upx="mi${i}">Volver a la original</button>` : ""}</span></div></div>`; }).join("");
            const prem = MQ_PREM.map(([id, cuando, t, ch, tipo, valor]) => { const c = (m.premios || []).find((x) => x.id === id), tp = (c && c.tipo) || tipo, vl = c && c.valor != null ? +c.valor || 0 : valor, on = c ? c.activo !== false : !!t;
              return `<label class="chk" style="margin-top:6px"><input type="checkbox" name="pa_${id}" ${on ? "checked" : ""}> Activo: ${cuando}</label>
              <div class="row2"><label>${cuando}: premio (vacío = sin premio)<input class="inp" name="pt_${id}" maxlength="40" value="${esc(c ? c.titulo || "" : t)}"></label><label>Probabilidad (%)<input class="inp" name="pc_${id}" type="number" min="0" max="100" step="0.1" value="${c ? +c.chance || 0 : ch}"></label></div>
              <div class="row2"><label>Qué se descuenta<select class="inp" name="pk_${id}">${MQ_TIPO.map(([v, l]) => `<option value="${v}" ${tp === v ? "selected" : ""}>${l}</option>`).join("")}</select></label><label>Valor ($ o %, no aplica al mochi)<input class="inp" name="pv_${id}" type="number" min="0" step="1" value="${vl}"></label></div>
              <p class="pmargen" data-mqm="${id}" hidden></p>`; }).join("");
            return `<label class="chk"><input type="checkbox" name="activo" ${m.activo !== false ? "checked" : ""}> Mostrar la maquinita en la web (sección entre Sets y Carta y botón del carrito)</label>
          <div class="row2"><label>Tiradas gratis por día<input class="inp" name="fichas" type="number" min="1" max="5" value="${Math.max(1, +m.fichas_dia || 1)}"></label>
          <label>Fichas por cada compra<input class="inp" name="fcompra" type="number" min="0" max="50" value="${m.fichas_compra ?? 5}"></label></div>
          <span class="hintp">Las fichas de compra se cargan solas al celular del pedido cuando lo marcás entregado. Si lo cancelás, el premio usado vuelve al cliente.</span>
          <b style="margin-top:6px">Premios</b>
          <span class="hintp">La probabilidad es por tirada: 2 = sale 2 de cada 100 tiradas. Son reales: el cliente recibe un código MAQ- atado a su celular y se descuenta solo en su próximo pedido web. El mochi gratis descuenta el mochi más barato del pedido. Si el descuento en $ no se usa entero, le queda el saldo.</span>
          ${prem}
          <b style="margin-top:6px">Símbolos de los rodillos</b>
          <span class="hintp">Imágenes cuadradas con fondo transparente (PNG o WebP). Los primeros 3 también se ven en la tarjeta de la landing.</span>
          ${sim}`; })()}
          <button class="btn solid">Guardar maquinita</button></form>
        <form class="pcard" data-set="stickers"><b>Stickers de WhatsApp</b>
          <span class="hintp">Subí el pack a Sticker.ly desde el celu, tocá Compartir y pegá acá el link. Sin link la sección no se muestra.</span>
          <label class="chk"><input type="checkbox" name="activo" ${(S.stickers || {}).activo ? "checked" : ""}> Mostrar los stickers en la web</label>
          <label>Link del pack en Sticker.ly<input class="inp" name="link" type="url" maxlength="200" value="${esc((S.stickers || {}).link || "")}" placeholder="https://sticker.ly/s/…"></label>
          <label>Título<input class="inp" name="titulo" maxlength="40" value="${esc((S.stickers || {}).titulo || "Stickers de Mochito")}"></label>
          <label>Texto<input class="inp" name="texto" maxlength="140" value="${esc((S.stickers || {}).texto || "Llevate a Mochito a tus chats. Son gratis.")}"></label>
          <button class="btn solid">Guardar stickers</button></form>
        <form class="pcard" data-set="ubicacion"><b>Ubicación (mapa en la web)</b>
          <span class="hintp">El mapa es público. Si retiran en tu casa, poné solo una esquina o la zona (ej: “Güemes y Alberti, Mar del Plata”) y pasá la dirección exacta por WhatsApp.</span>
          <label class="chk"><input type="checkbox" name="activo" ${(S.ubicacion || {}).activo ? "checked" : ""}> Mostrar el mapa</label>
          <label>Qué buscar en el mapa<input class="inp" name="mapa" maxlength="140" value="${esc((S.ubicacion || {}).mapa || "")}" placeholder="Ej: San Luis 1834, Mar del Plata"></label>
          <label>Título<input class="inp" name="titulo" maxlength="40" value="${esc((S.ubicacion || {}).titulo || "Nuestro local")}"></label>
          <label>Texto (opcional)<input class="inp" name="texto" maxlength="160" value="${esc((S.ubicacion || {}).texto || "")}" placeholder="Ej: Nuestro local está en San Luis 1834. Pasá o retirá tu pedido acá."></label>
          <label>Zoom<select class="inp" name="zoom" style="width:auto">${[[13, "Barrio"], [15, "Cuadras"], [17, "Calle"]].map(([v, l]) => `<option value="${v}" ${(+(S.ubicacion || {}).zoom || 15) === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
          ${(() => { const c = (S.ubicacion || {}).captura || ""; return `<div class="slrow"><span class="upprev" data-prevfor="captura">${c ? `<img src="${esc(c)}" alt="">` : "Sin captura"}</span><div class="slf"><input type="hidden" name="captura" value="${esc(c)}">
            <b style="font-size:.9rem">Captura del mapa (opcional)</b><span class="hintp">Solo si el mapa se ve mal: subí una captura de Google Maps con el punto de retiro al centro (horizontal, 1600×1000) y se muestra en lugar del mapa. Al tocarla abre Google Maps.</span>
            <span class="acts" style="gap:6px"><label class="btn">Subir captura<input type="file" accept="image/*" data-upimg="captura" data-upmax="1600" hidden></label>${c ? `<button type="button" class="linkbtn warn" data-upx="captura">Quitar</button>` : ""}</span></div></div>`; })()}
          <button class="btn solid">Guardar ubicación</button></form>
        <form class="pcard wide" data-set="mensajes"><b>Mensajes de WhatsApp</b>
          <span class="hintp">Lo que va entre llaves se completa solo. Si borrás un mensaje entero, vuelve al original.</span>
          ${["Lo que manda el cliente", "Lo que mandan ustedes"].map((gr) => `<h3 class="msg-gr">${gr}</h3>` + Object.entries(M.MSG).filter(([, d]) => d.grupo === gr).map(([k, d]) => `<label class="msg-row">${esc(d.titulo)}
            <textarea class="inp" name="m_${k}" rows="${Math.min(7, d.texto.split("\n").length + 1)}">${esc(M.texto(k, S))}</textarea>
            <span class="msg-vars">${d.vars.map((v) => `<code title="${esc(M.VARS[v] || "")}">{${v}}</code>`).join(" ")}${d.vars.length ? "" : "Sin variables"} <button type="button" class="linkbtn" data-msgreset="${k}">Volver al original</button></span></label>`).join("")).join("")}
          <details class="hintp"><summary>¿Qué es cada variable?</summary>${Object.entries(M.VARS).map(([v, t]) => `<div><code>{${v}}</code> ${esc(t)}</div>`).join("")}</details>
          <button class="btn solid">Guardar mensajes</button></form>
        <form class="pcard" data-set="giftcards"><b>Gift cards</b>
          <div class="checks"><label><input type="checkbox" name="activo" ${(S.giftcards || {}).activo !== false ? "checked" : ""}> Vender gift cards en la web</label></div>
          <label>Montos sugeridos (separados por coma)<input class="inp" name="montos" value="${esc(((S.giftcards || {}).montos || [10000, 15000, 20000, 30000]).join(", "))}"></label>
          <div class="row2"><label>Mínimo (otro monto)<input class="inp" name="minimo" type="number" step="500" value="${(S.giftcards || {}).minimo || 5000}"></label><label>Máximo<input class="inp" name="maximo" type="number" step="1000" value="${(S.giftcards || {}).maximo || 100000}"></label></div>
          <b style="margin-top:6px">Diseños</b>
          <span class="hintp">Subí una imagen horizontal (proporción 1,6:1, ej. 1600×1000) para usar tu propio diseño. Sin imagen, se usa el diseño dibujado. Los vacíos de abajo sirven para sumar diseños nuevos.</span>
          ${(() => { const its = gItems(); while (its.length < 10) its.push({ id: "", nombre: "", activo: true }); return its.slice(0, 10).map((x, i) => `<div class="slrow"><span class="upprev">${x.img ? `<img src="${esc(x.img)}" alt="">` : GDN[x.id] ? `${esc(GDN[x.id])}<br>(dibujado)` : "Nuevo"}</span>
            <div class="slf"><input type="hidden" name="gi${i}" value="${esc(x.img || "")}"><input type="hidden" name="gid${i}" value="${esc(x.id || "")}">
              <div class="row2"><label>Nombre<input class="inp" name="gn${i}" maxlength="30" value="${esc(x.nombre || "")}" placeholder="${GDN[x.id] ? "" : "Ej: Día de la madre"}"></label><label class="checks" style="align-self:end"><span><input type="checkbox" name="ga${i}" ${x.activo !== false ? "checked" : ""}> Visible</span></label></div>
              <label>Descripción (debajo de la tarjeta)<input class="inp" name="gdsc${i}" maxlength="120" value="${esc(x.desc || "")}" placeholder="${GDD[x.id] ? esc(GDD[x.id]) : "Ej: Para esa mamá que se merece todo."}"></label>
              <div class="acts"><label class="btn">Subir imagen<input type="file" accept="image/*" data-upimg="gi${i}" data-upmax="1600" hidden></label>${x.img ? `<button type="button" class="linkbtn warn" data-gix="${i}">Quitar imagen</button>` : ""}</div></div></div>`).join(""); })()}
          <button class="btn solid">Guardar</button></form>
        <form class="pcard wide" data-set="votacion"><b>Votación</b>
          <div class="checks"><label><input type="checkbox" name="activo" ${(S.votacion || {}).activo ? "checked" : ""}> Mostrar la votación en la web</label><label><input type="checkbox" name="solo" ${(S.votacion || {}).solo_clientes ? "checked" : ""}> Solo clientes (votan números con un pedido entregado)</label></div>
          <label>Pregunta<input class="inp" name="pregunta" maxlength="70" value="${esc((S.votacion || {}).pregunta || "¿Qué sabor querés en la próxima edición?")}"></label>
          ${[0, 1, 2, 3, 4, 5].map((i) => { const o = ((S.votacion || {}).opciones || [])[i] || {}; return `<div class="slrow"><span class="upprev">${o.img ? `<img src="${esc(o.img)}" alt="">` : `Opción ${i + 1}`}</span><div class="slf"><input type="hidden" name="oi${i}" value="${esc(o.img || "")}"><input type="hidden" name="oid${i}" value="${esc(o.id || "")}">
            <label>Nombre<input class="inp" name="on${i}" maxlength="40" value="${esc(o.nombre || "")}" placeholder="${i < 2 ? "Ej: Mochi de calabaza" : "(opcional)"}"></label>
            <div class="acts"><label class="btn">Subir foto<input type="file" accept="image/*" data-upimg="oi${i}" data-upmax="900" hidden></label></div></div></div>`; }).join("")}
          <label>Cierra el (opcional)<input class="inp" name="cierre" type="datetime-local" value="${esc(((S.votacion || {}).cierre || "").slice(0, 16))}" style="width:auto"></label>
          <div id="votRes" class="hintp"></div>
          <div class="acts"><button class="btn solid">Guardar</button><button type="button" class="linkbtn warn" data-votnew>Empezar una votación nueva (borra los resultados de la web)</button></div></form>
        <form class="pcard" data-set="tema"><b>Decoración de temporada</b>
          <label>Tema<select class="inp" name="nombre"><option value="">Ninguno</option><option value="halloween" ${(S.tema || {}).nombre === "halloween" ? "selected" : ""}>Halloween 🎃</option></select></label>
          <span class="hintp">Cambia colores y suma detalles de la temporada. Se saca eligiendo "Ninguno".</span>
          <button class="btn solid">Guardar</button></form>
        <form class="pcard wide" data-set="faq"><b>Preguntas frecuentes</b>
          <span class="hintp">Aparecen al final de la web. Para un link escribí [texto](/armar) o [texto](https://…). Dejá vacía una pregunta para sacarla.</span>
          ${Array.from({ length: 10 }, (_, i) => { const x = (((S.faq || {}).items) || FAQ_DEF)[i] || {}; return `<div class="row2" style="align-items:start"><label>Pregunta ${i + 1}<input class="inp" name="fp${i}" maxlength="90" value="${esc(x.p || "")}"></label><label>Respuesta<textarea class="inp" name="fr${i}" rows="2" maxlength="500">${esc(x.r || "")}</textarea></label></div>`; }).join("")}
          <button class="btn solid">Guardar preguntas</button></form>
        <form class="pcard" data-set="ingredientes"><b>Ingredientes de la ficha</b>
          ${(() => { const c = S.ingredientes || {}, lista = c.lista || [], por = c.productos || {};
            return `<div class="checks"><label><input type="checkbox" name="activo" ${c.activo !== false ? "checked" : ""}> Mostrar los ingredientes en la ficha de cada producto</label></div>
          <div class="row2"><label>Título<input class="inp" name="titulo" maxlength="40" value="${esc(c.titulo || "Lo que lleva")}"></label><label>Texto debajo del título (opcional)<input class="inp" name="texto" maxlength="140" value="${esc(c.texto || "")}" placeholder="Vacío = no se muestra"></label></div>
          <label>Aviso al final del desplegable (opcional)<textarea class="inp" name="aviso" rows="2" maxlength="300" placeholder="Vacío = no se muestra">${esc(c.aviso || "")}</textarea></label>
          <span class="hintp">El aviso sirve, por ejemplo, para contar si todo se prepara en la misma cocina. Escribilo solo si lo tienen confirmado.</span>
          <h3 class="ingh">Ingredientes</h3>
          <span class="hintp">Foto cuadrada de la textura, bien de cerca (ej: el polvo del matcha, la espuma del cold foam). Con 600 × 600 alcanza. Sin foto, en la web se ve un círculo crema con el nombre.</span>
          <div class="inglist">${lista.map((x, i) => ingRow(i, x)).join("")}</div>
          <button type="button" class="linkbtn" data-ingadd>+ Agregar ingrediente</button>
          <h3 class="ingh">Qué lleva cada producto</h3>
          <span class="hintp">Tildá los ingredientes de cada uno. Los sets muestran solos los de su bebida y su mochi. <b>Contiene</b> es opcional: completalo solo con datos confirmados (por ejemplo, leche, gluten o frutos secos); vacío no se muestra.</span>
          <button type="button" class="btn" data-ingauto style="justify-self:start;white-space:normal;text-align:center">Completar con las descripciones de la carta</button>
          <div class="ingprods">${ingProds().map((p) => { const x = por[p.id] || {}; return `<div class="ingprod${p.activo === false ? " oculto" : ""}"><b>${esc(p.nombre)}${p.activo === false ? ' <small class="hintp">(oculto)</small>' : ""}</b>
            <div class="ingchips" data-ingchips="${esc(p.id)}">${ingChipsHtml(p.id, lista, x.ids || [])}</div>
            <label>Contiene (opcional)<input class="inp" name="ic_${esc(p.id)}" maxlength="160" value="${esc(x.contiene || "")}" placeholder="Ej: leche"></label></div>`; }).join("")}</div>`; })()}
          <button class="btn solid">Guardar</button></form>
        <form class="pcard" data-set="ventajas"><b>Pedir acá te conviene</b>
          <div class="checks"><label><input type="checkbox" name="activo" ${(S.ventajas || {}).activo !== false ? "checked" : ""}> Mostrar en "Cómo pedir"</label></div>
          <label>Título<input class="inp" name="titulo" value="${esc((S.ventajas || {}).titulo || "Pedir acá te conviene")}"></label>
          <label>Motivos: uno por línea, título | detalle<textarea class="inp" name="items" rows="5">${esc(((S.ventajas || {}).items || []).map((x) => x.titulo + (x.detalle ? " | " + x.detalle : "")).join("\n"))}</textarea></label>
          <button class="btn solid">Guardar</button></form>
        <form class="pcard" data-set="envio"><b>Envío a domicilio</b>
          <div class="checks"><label><input type="checkbox" name="activo" ${(S.envio || {}).activo ? "checked" : ""}> Ofrecer envío en la web</label></div>
          <label>Costo fijo del envío (0 = a coordinar por WhatsApp)<input class="inp" name="costo" type="number" min="0" step="100" value="${(S.envio || {}).costo || 0}"></label>
          <label>Única forma de pago con envío<select class="inp" name="pago">${(S.pagos || []).map((p) => `<option ${p === ((S.envio || {}).pago || "Transferencia / Mercado Pago") ? "selected" : ""}>${esc(p)}</option>`).join("")}</select></label>
          <label>Aviso para el cliente<textarea class="inp" name="aviso">${esc((S.envio || {}).aviso || "")}</textarea></label>
          <button class="btn solid">Guardar</button></form>
        <form class="pcard" data-set="stock_web"><b>Stock en la web</b>
          <div class="checks"><label><input type="checkbox" name="activo" ${(S.stock_web || {}).activo !== false ? "checked" : ""}> Mostrar cuántos mochis quedan</label></div>
          <label>Mostrar "¡Últimos!" cuando queden (o menos)<input class="inp" name="umbral" type="number" min="1" max="50" value="${(S.stock_web || {}).umbral || 3}"></label>
          <div class="checks"><label><input type="checkbox" name="bloquear" ${(S.stock_web || {}).bloquear !== false ? "checked" : ""}> No dejar pedir más de lo que hay</label></div>
          <span class="hintp">Se toma el stock del Café, el que cargan en la Caja, menos lo que ya está pedido y pendiente. Los pedidos entregados lo descuentan solos.</span>
          <a class="btn" href="caja.html#stock">Cargar stock en la Caja →</a>
          <button class="btn solid">Guardar</button></form>
        <form class="pcard" data-set="pagos"><b>Formas de pago</b>
          <label>Una por línea<textarea class="inp" name="pagos">${esc((S.pagos || []).join("\n"))}</textarea></label>
          <label>Alias para transferencias<input class="inp" name="alias" maxlength="60" value="${esc(window.SettoMSG.transferencia(S).alias)}" placeholder="ej: setto.mdp"></label>
          <label>Titular de la cuenta (opcional)<input class="inp" name="titular" maxlength="80" value="${esc(window.SettoMSG.transferencia(S).titular)}"></label>
          <span class="hintp">Solo si el cliente elige una forma de pago con "transferencia": le mostramos alias, titular y total, y van en su primer mensaje de WhatsApp. Efectivo y tarjeta no cambian. Si borrás el alias, no se muestra nada.</span>
          <button class="btn solid">Guardar</button></form>
        <form class="pcard" data-set="apps"><b>Apps de delivery</b>
          ${[0, 1, 2, 3].map((i) => { const a = (S.apps || [])[i] || {}; return `<div class="row2"><label>Nombre<input class="inp" name="an${i}" value="${esc(a.nombre || "")}"></label><label>Link<input class="inp" name="au${i}" value="${esc(a.url || "")}"></label></div>
            <div class="applogo"><span class="lprev">${a.logo ? `<img src="${esc(a.logo)}" alt="">` : "Sin logo"}</span><input type="hidden" name="al${i}" value="${esc(a.logo || "")}"><label class="btn">Subir logo<input type="file" accept="image/*" data-applogo="${i}" hidden></label>${a.logo ? `<button type="button" class="linkbtn" data-applogo-x="${i}">Quitar</button>` : ""}</div>`; }).join("")}
          <span class="hintp">Logo: usá el ícono oficial de cada app (cuadrado). Después tocá Guardar.</span>
          <span class="hintp">Dejá vacío el nombre para ocultar una fila.</span>
          <button class="btn solid">Guardar</button></form>
      </div>`;
  }
  /* Ajustes por secciones: una lista a la izquierda (en el celu, una pantalla con la lista) y la sección abierta
     a la derecha, con una sola barra de Guardar que avisa cuando hay cambios sin guardar. */
  /* maquinita: símbolos y premios por defecto (los mismos que usa maquinita.html si no hay ajustes) */
  const MQ_SIM = [["Mochito", "img/mochito-cup.png"], ["Mochi frutilla", "img/mochi-frutilla.webp"], ["Mochi oreo", "img/mochi-oreo.webp"], ["Dirty caramel", "img/dirty-caramel.webp"], ["Strawberry matcha", "img/dirty-strawberry.webp"], ["Estrella", ""]];
  const MQ_PREM = [["gift", "5 especiales", "Gift card $10.000", 0.1, "monto", 10000], ["mochi", "5 iguales", "Mochi gratis", 0.5, "mochi", 0], ["off", "4 iguales", "10% off", 2, "porcentaje", 10], ["extra", "3 iguales", "", 0, "porcentaje", 0]];
  const MQ_TIPO = [["monto", "Descuento en $"], ["porcentaje", "Descuento en %"], ["mochi", "Un mochi gratis"]];
  const AJ_SEC = [
    { k: "contacto", g: "Pedidos", t: "Contacto", d: "El WhatsApp que recibe los pedidos, Instagram y tu link de links.", s: (S) => pretty(S.whatsapp) || "Sin WhatsApp" },
    { k: "retiro", g: "Pedidos", t: "Horarios de retiro", d: "Qué días y en qué franjas pueden elegir retirar.", s: (S) => { const r = S.retiro || {}, off = r.apagadas || []; return (r.dias || []).length ? `${r.dias.length} días · ${(r.rangos || []).filter((x) => !off.includes(x.join("-"))).map((x) => x.join("–")).join(", ") || "sin franjas activas"}${off.length ? ` · ${off.length} apagada${off.length > 1 ? "s" : ""}` : ""}${(r.cupoTurno ?? 3) > 0 ? ` · tope ${r.cupoTurno ?? 3} por turno` : ""}` : "Sin días"; } },
    { k: "envio", g: "Pedidos", t: "Envío a domicilio", d: "Si ofrecés envío, cuánto cuesta y cómo se paga.", s: (S) => ((S.envio || {}).activo ? ((S.envio || {}).costo ? "Activo · " + money((S.envio || {}).costo) : "Activo · a coordinar") : "Apagado") },
    { k: "pagos", g: "Pedidos", t: "Formas de pago", d: "Las opciones que ve el cliente al pedir.", s: (S) => `${(S.pagos || []).length} formas · ${window.SettoMSG.transferencia(S).alias ? "alias " + window.SettoMSG.transferencia(S).alias : "sin alias"}` },
    { k: "personalizacion", g: "Pedidos", t: "Personalizar bebidas", d: "Leches con recargo y lo que se puede sacar.", s: (S) => ((S.personalizacion || {}).activo !== false ? `Activo · ${((S.personalizacion || {}).leches || []).length} leches` : "Apagado") },
    { k: "stock_web", g: "Pedidos", t: "Stock en la web", d: "Cuántos mochis se ven disponibles y si se frena al llegar a 0.", s: (S) => ((S.stock_web || {}).activo !== false ? ((S.stock_web || {}).bloquear !== false ? "Visible · frena en 0" : "Visible · no frena") : "Oculto") },
    { k: "mensajes", g: "Pedidos", t: "Mensajes de WhatsApp", d: "Los textos que se arman solos para el cliente y para ustedes.", s: (S) => { const n = Object.keys(S.mensajes || {}).length; return n ? `${n} cambiados` : "Los originales"; } },
    { k: "club", g: "Clientes", t: "Setto Club", d: "Sellos, premio, pedido mínimo, regalo de cada pedido y WhatsApp del local.", s: (S) => ((S.club || {}).activo !== false ? `${(S.club || {}).meta || 8} sellos` : "Apagado") },
    { k: "giftcards", g: "Clientes", t: "Gift cards", d: "Montos y diseños de las tarjetas de regalo.", s: (S) => ((S.giftcards || {}).activo !== false ? "A la venta" : "Apagado") },
    { k: "maquinita", g: "Clientes", t: "Maquinita", d: "Premios, tiradas por día, imágenes de los rodillos y si se muestra en la web.", s: (S) => { const m = S.maquinita || {}, n = Math.max(1, +m.fichas_dia || 1); return (m.activo !== false ? "Visible" : "Oculta") + ` · ${n} ${n === 1 ? "tirada" : "tiradas"} por día`; } },
    { k: "votacion", g: "Clientes", t: "Votación", d: "Una pregunta con opciones para que voten en la web.", s: (S) => ((S.votacion || {}).activo ? "Abierta" : "Apagada") },
    { k: "hero", g: "Web", t: "Portada", d: "Las slides del inicio y sus botones.", s: (S) => `${((S.hero || {}).slides || []).length} slides` },
    { k: "ingredientes", g: "Web", t: "Ingredientes de la ficha", d: "Los ingredientes que se ven en cada producto, con la foto de su textura y lo que contiene.", s: (S) => { const c = S.ingredientes || {}, n = (c.lista || []).length, f = (c.lista || []).filter((x) => x.img).length; return c.activo === false ? "Oculto" : n ? `${n} ingredientes · ${f} con foto` : "Sin cargar"; } },
    { k: "ventajas", g: "Web", t: "Pedir acá te conviene", d: "Los motivos para pedir por la web.", s: (S) => ((S.ventajas || {}).activo !== false ? `${((S.ventajas || {}).items || []).length} motivos` : "Oculto") },
    { k: "faq", g: "Web", t: "Preguntas frecuentes", d: "Las preguntas del final de la web.", s: (S) => `${(((S.faq || {}).items) || FAQ_DEF).length} preguntas` },
    { k: "apps", g: "Web", t: "Apps de delivery", d: "Links y logos de PedidosYa, Rappi y Uber Eats.", s: (S) => `${(S.apps || []).length} apps` },
    { k: "ubicacion", g: "Web", t: "Ubicación", d: "El mapa público de la web.", s: (S) => ((S.ubicacion || {}).activo ? "Visible" : "Oculto") },
    { k: "stickers", g: "Web", t: "Stickers de WhatsApp", d: "El link al pack de Mochito.", s: (S) => ((S.stickers || {}).activo ? "Visibles" : "Ocultos") },
    { k: "tema", g: "Web", t: "Decoración de temporada", d: "Colores y detalles de temporada, por ejemplo Halloween.", s: (S) => ((S.tema || {}).nombre ? (S.tema || {}).nombre : "Ninguna") },
  ];
  const ajKey = (form) => JSON.stringify([...new FormData(form).entries()].filter(([, v]) => typeof v === "string")) + (form.dataset.newid || "");
  const ajForm = () => $(".ajbody form[data-set]");
  const ajSucio = () => { const f = ajForm(); return !!f && f.dataset.orig !== ajKey(f); };
  function ajSalir() { return !ajSucio() || confirm("Tenés cambios sin guardar. ¿Salir igual y perderlos?"); }
  function ajCheck() {
    const f = ajForm(); if (!f) return;
    const sucio = ajSucio(), bar = f.querySelector(".ajbar");
    if (!bar || bar.classList.contains("dirty") === sucio) return;
    bar.classList.toggle("dirty", sucio);
    bar.querySelector(".ajst").textContent = sucio ? "Tenés cambios sin guardar" : "Todo guardado";
    bar.querySelector("[data-ajundo]").hidden = !sucio;
  }
  function viewAjustes() {
    const S = P.settings, sec = AJ_SEC.find((x) => x.k === P.ajSec), desk = matchMedia("(min-width:861px)").matches;
    const cur = sec || (desk ? AJ_SEC[0] : null);
    const grupos = [...new Set(AJ_SEC.map((x) => x.g))];
    $("#view").innerHTML = `<div class="aj ${cur && sec ? "abierta" : ""}">
      <aside class="ajnav">
        <h1 class="ph1">Ajustes</h1>
        <input class="inp ajq" type="search" placeholder="Buscar ajuste…" aria-label="Buscar ajuste">
        ${grupos.map((g) => `<div class="ajg"><small>${g}</small>${AJ_SEC.filter((x) => x.g === g).map((x) => `<a href="#ajustes/${x.k}" class="ajit" data-q="${esc((x.t + " " + x.d).toLowerCase())}" ${cur && cur.k === x.k ? 'aria-current="page"' : ""}><b>${esc(x.t)}</b><span>${esc(x.s(S))}</span></a>`).join("")}</div>`).join("")}
        ${API.DEMO ? `<div class="ajg"><small>Demo</small><button class="btn" id="resetDemo">Reiniciar demo</button></div>` : ""}
      </aside>
      <section class="ajbody">${cur ? "" : ""}</section></div>`;
    if (!cur) return;
    const tpl = document.createElement("template"); tpl.innerHTML = ajustesHTML();
    const form = tpl.content.querySelector(`form[data-set="${cur.k}"]`);
    form.className = "pcard ajform";
    form.querySelector(":scope > b").remove();
    [...form.querySelectorAll(":scope button.btn.solid:not([type=button])")].forEach((b) => b.remove());
    const acts = form.querySelector(":scope > .acts"); if (acts && !acts.children.length) acts.remove();
    form.insertAdjacentHTML("afterbegin", `<header class="ajhead"><a href="#ajustes" class="ajback">← Ajustes</a><h2>${esc(cur.t)}</h2><p class="hintp">${esc(cur.d)}</p></header>`);
    form.insertAdjacentHTML("beforeend", `<div class="ajbar"><span class="ajst">Todo guardado</span><button type="button" class="linkbtn" data-ajundo hidden>Descartar</button><button class="btn solid">Guardar</button></div>`);
    $(".ajbody").append(form);
    form.dataset.orig = ajKey(form);
    if (cur.k === "votacion") setTimeout(votResultados, 0);
    if (cur.k === "maquinita") margenMaq(form);
    if (cur.k === "club") selloTpl("ver");
  }
  // plantilla de utilidad del aviso de sello del Local (084): estado en Meta y botón para crearla tal cual la espera el código
  async function selloTpl(accion) {
    const el = $("#selloTpl"); if (!el) return;
    const nombre = (P.settings.club_wa || {}).plantilla || "sello_local_v1";
    const ESTADO = { APPROVED: "aprobada ✓", PENDING: "en revisión de Meta", REJECTED: "rechazada", PAUSED: "pausada", DISABLED: "deshabilitada" };
    el.innerHTML = `<span class="hintp">${accion === "crear" ? "Mandándola a Meta…" : "Consultando la plantilla…"}</span>`;
    try {
      if (accion === "crear") await API.createSelloTemplate();
      const t = (await API.listTemplates()).find((x) => x.nombre === nombre);
      if (!t) { el.innerHTML = `<span class="hintp">La plantilla <b>${esc(nombre)}</b> todavía no existe.</span> <button type="button" class="btn" data-sellotpl="crear">Crear plantilla en Meta</button>`; return; }
      const cat = t.categoria && t.categoria !== "UTILITY" ? ` <b>Ojo:</b> Meta la pasó a ${esc(t.categoria)} (se cobra como marketing).` : "";
      el.innerHTML = `<span class="hintp">Plantilla <b>${esc(nombre)}</b>: ${esc(ESTADO[t.estado] || t.estado)}${t.motivo ? ` (${esc(t.motivo)})` : ""}.${cat}${t.estado === "APPROVED" ? "" : " Prendé el aviso recién cuando esté aprobada."}</span>`;
    } catch (err) { el.innerHTML = `<span class="hintp err">${esc(err.message || "No pude consultar Meta")}</span> <button type="button" class="linkbtn" data-sellotpl="ver">Reintentar</button>`; }
  }
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-sellotpl]"); if (b) selloTpl(b.dataset.sellotpl); });
  async function votResultados() {
    const v = P.settings.votacion || {}, el = $("#votRes"); if (!el || !v.id) return;
    try { const r = await API.pollResults(v.id), ops = v.opciones || [];
      el.innerHTML = r.total ? `<b>Resultados (${r.total} votos):</b> ` + ops.map((o) => `${esc(o.nombre)} ${Math.round(((r.conteo[o.id] || 0) / r.total) * 100)}% (${r.conteo[o.id] || 0})`).join(" · ") : "Todavía no hay votos.";
    } catch (_) {}
  }
  async function saveAjuste(form) {
    const f = Object.fromEntries(new FormData(form).entries()), k = form.dataset.set;
    try {
      if (k === "contacto") {
        const ph = API.normPhone(f.whatsapp); if (!ph) throw new Error("El WhatsApp no parece válido");
        await API.saveSetting("whatsapp", ph); await API.saveSetting("whatsapp_visible", pretty(ph));
        await API.saveSetting("instagram", (f.instagram || "").replace(/^@/, "").trim()); await API.saveSetting("links", (f.links || "").trim());
      }
      if (k === "retiro") {
        const fr = [...form.querySelectorAll(".frrow")].map((row) => { const v = (n) => (row.querySelector(`[name^=${n}]`).value || "").trim();
          return [v("fa").padStart(5, "0"), v("fb").padStart(5, "0"), row.querySelector("[name^=fon]").checked, v("fa") || v("fb")]; }).filter((x) => x[3]);
        if (!fr.length) throw new Error("Agregá al menos una franja");
        if (fr.some(([a, b]) => !/^\d{2}:\d{2}$/.test(a) || !/^\d{2}:\d{2}$/.test(b) || a >= b)) throw new Error("Revisá las franjas: cada una necesita desde y hasta, y el hasta va después");
        const dias = [0, 1, 2, 3, 4, 5, 6].filter((i) => f["d" + i]), prev = P.settings.retiro || {};
        await API.saveSetting("retiro", { dias, rangos: fr.map(([a, b]) => [a, b]), apagadas: fr.filter((x) => !x[2]).map(([a, b]) => a + "-" + b),
          cierres: cierresVigentes(prev), liberados: liberadosVigentes(prev), cadaMin: Math.max(5, +f.cada || 30), anticipacionMin: Math.max(0, +f.antic || 0),
          cupoTurno: Math.max(0, Math.min(20, Math.round(+f.cupo || 0))) });
      }
      if (k === "club") await API.saveSetting("club", { activo: !!f.activo, meta: Math.max(2, Math.min(20, +f.meta || 8)), sellos_por_pedido: 1, premio: (f.premio || "").trim(), minimo: Math.max(0, +f.minimo || 0),
        premio_set: !!f.pset, premio_descuento: Math.max(0, Math.min(100, +f.pdesc || 0)), premio_tope: Math.max(0, +f.ptope || 0), regalo: !!f.regalo, sello_resena: !!f.sres });
      if (k === "club" && "wa_demora" in f) await API.saveSetting("club_wa", { plantilla: "sello_local_v1", idioma: "es_AR", ...(P.settings.club_wa || {}), activo: !!f.wa_on, demora_min: Math.max(15, Math.min(600, Math.round(+f.wa_demora || 45))) });
      if (k === "maquinita") {
        const premios = MQ_PREM.map(([id, , , , tipo]) => { const tp = MQ_TIPO.some(([k]) => k === f["pk_" + id]) ? f["pk_" + id] : tipo;
          return { id, activo: !!f["pa_" + id], titulo: (f["pt_" + id] || "").trim(), chance: Math.max(0, Math.min(100, +String(f["pc_" + id] || "0").replace(",", ".") || 0)), tipo: tp, valor: tp === "mochi" ? 0 : Math.max(0, Math.round(+f["pv_" + id] || 0)) }; });
        const sinNombre = premios.find((p) => p.activo && !p.titulo);
        if (sinNombre) throw new Error(`Ponele nombre al premio de ${MQ_PREM.find(([id]) => id === sinNombre.id)[1]} o destildá Activo`);
        if (premios.reduce((a, p) => a + (p.activo && p.titulo ? p.chance : 0), 0) > 100) throw new Error("Las probabilidades suman más de 100%");
        const malo = premios.find((p) => p.activo && p.titulo && p.tipo !== "mochi" && (!p.valor || (p.tipo === "porcentaje" && p.valor > 100)));
        if (malo) throw new Error(`Revisá el valor de “${malo.titulo}”`);
        await API.saveSetting("maquinita", { activo: !!f.activo, fichas_dia: Math.max(1, Math.min(5, Math.round(+f.fichas || 1))), fichas_compra: Math.max(0, Math.min(50, Math.round(+f.fcompra || 0))), premios,
          simbolos: MQ_SIM.map(([n], i) => ({ nombre: (f["mn" + i] || "").trim() || n, img: (f["mi" + i] || "").trim() })) });
      }
      if (k === "personalizacion") {
        const leches = (f.leches || "").split("\n").map((s) => s.trim()).filter(Boolean).map((s) => { const [n, pr] = s.split("|").map((x) => x.trim()); return { nombre: n, precio: Math.max(0, Math.round(+String(pr || "0").replace(/[^0-9.,]/g, "").replace(/\.(?=\d{3})/g, "").replace(",", ".")) || 0) }; }).filter((l) => l.nombre);
        await API.saveSetting("personalizacion", { activo: !!f.activo, leches, sin: (f.sin || "").split("\n").map((s) => s.trim()).filter(Boolean) });
      }
      if (k === "ingredientes") {
        const lista = ingLeerLista(form).filter((x) => x.nombre);
        if (new Set(lista.map((x) => x.nombre.toLowerCase())).size < lista.length) throw new Error("Hay dos ingredientes con el mismo nombre");
        const productos = {};
        ingProds().forEach((p) => { const ids = [...form.querySelectorAll(`[name="ip_${CSS.escape(p.id)}"]:checked`)].map((i) => i.value).filter((id) => lista.some((x) => x.id === id)), contiene = (f["ic_" + p.id] || "").trim();
          if (ids.length || contiene) productos[p.id] = { ids, contiene }; });
        await API.saveSetting("ingredientes", { activo: !!f.activo, titulo: (f.titulo || "").trim() || "Lo que lleva", texto: (f.texto || "").trim(), aviso: (f.aviso || "").trim(), lista, productos });
      }
      if (k === "hero") {
        const slides = [0, 1, 2, 3, 4, 5].map((i) => {
          const tipo = f["sk" + i] === "media" ? "media" : "texto", g = (n) => (f[n + i] || "").trim();
          const botones = [0, 1, 2].map((j) => ({ texto: (f[`bt${i}_${j}`] || "").trim(), link: f[`bl${i}_${j}`] || "#sets", estilo: f[`be${i}_${j}`] === "secundario" ? "secundario" : "principal" })).filter((b) => b.texto);
          const x = { tipo, img: g("si"), img_m: g("sm"), botones };
          if (tipo === "media") Object.assign(x, { video: g("sv"), video_m: g("sw"), alt: g("st") });
          else Object.assign(x, { titulo: g("sti"), texto: g("stx"), ajuste: f["sa" + i] === "recorte" ? "recorte" : "foto", pos: f["sp" + i] || "centro", alt: g("sti") });
          return { x, o: Math.round(+f["so" + i]) || i + 1, i };
        }).filter(({ x }) => x.img || x.img_m || x.video || x.video_m)
          // el número de "Orden" decide el lugar; si dos tienen el mismo número, queda primero la que estaba más arriba
          .sort((a, b) => a.o - b.o || a.i - b.i).map(({ x }) => x);
        if (!slides.length) throw new Error("Subí al menos una imagen o video");
        await API.saveSetting("hero", { slides, intervalo: Math.max(3, Math.min(15, +f.intervalo || 5)) });
      }
      if (k === "mensajes") { const out = {}; Object.keys(M.MSG).forEach((key) => { const v = (f["m_" + key] || "").replace(/\r/g, "").trim(); if (v && v !== M.MSG[key].texto) out[key] = v; }); await API.saveSetting("mensajes", out); }
      if (k === "giftcards") await API.saveSetting("giftcards", { activo: !!f.activo, montos: (f.montos || "").split(",").map((x) => Math.round(+x.replace(/[^\d]/g, ""))).filter((x) => x > 0).slice(0, 6),
        minimo: Math.max(1000, +f.minimo || 5000), maximo: Math.max(+f.minimo || 5000, +f.maximo || 100000),
        items: Array.from({ length: 10 }, (_, i) => ({ id: (f["gid" + i] || "").trim() || ((f["gn" + i] || "").trim() || f["gi" + i] ? "d" + Date.now().toString(36) + i : ""), nombre: (f["gn" + i] || "").trim(), desc: (f["gdsc" + i] || "").trim(), img: (f["gi" + i] || "").trim(), activo: !!f["ga" + i] }))
          .filter((x) => x.id && (x.img || GDN[x.id]) && (x.nombre || GDN[x.id])).map((x) => ({ ...x, nombre: x.nombre || GDN[x.id] })),
        disenos: Object.keys(GDN) });
      if (k === "votacion") {
        const ops = [0, 1, 2, 3, 4, 5].map((i) => ({ id: (f["oid" + i] || "").trim() || "o" + Date.now().toString(36) + i, nombre: (f["on" + i] || "").trim(), img: (f["oi" + i] || "").trim() })).filter((o) => o.nombre);
        if (f.activo && ops.length < 2) throw new Error("Cargá al menos 2 opciones");
        const prev = P.settings.votacion || {};
        await API.saveSetting("votacion", { activo: !!f.activo, id: form.dataset.newid || prev.id || "v1", pregunta: (f.pregunta || "").trim(), opciones: ops, solo_clientes: !!f.solo, cierre: f.cierre ? new Date(f.cierre).toISOString() : "" });
      }
      if (k === "stickers") {
        const link = (f.link || "").trim();
        if (link && !/^https:\/\/([a-z0-9-]+\.)*sticker\.ly\//i.test(link)) throw new Error("Pegá el link que te da Sticker.ly (empieza con https://sticker.ly/)");
        if (f.activo && !link) throw new Error("Para mostrar los stickers falta el link del pack");
        await API.saveSetting("stickers", { activo: !!f.activo, link, titulo: (f.titulo || "").trim() || "Stickers de Mochito", texto: (f.texto || "").trim() });
      }
      if (k === "ubicacion") await API.saveSetting("ubicacion", { activo: !!f.activo, mapa: (f.mapa || "").trim(), titulo: (f.titulo || "").trim() || "Nuestro local", texto: (f.texto || "").trim(), zoom: +f.zoom || 15, captura: (f.captura || "").trim() });
      if (k === "tema") await API.saveSetting("tema", { nombre: f.nombre || "" });
      if (k === "faq") await API.saveSetting("faq", { items: Array.from({ length: 10 }, (_, i) => ({ p: (f["fp" + i] || "").trim(), r: (f["fr" + i] || "").trim() })).filter((x) => x.p && x.r) });
      if (false) await API.saveSetting("mochi_info", { activo: !!f.activo, titulo: (f.titulo || "").trim() || "¿Qué es un mochi?", texto: (f.texto || "").trim(),
        puntos: (f.puntos || "").split("\n").map((s) => s.trim()).filter(Boolean), img: (f.img || "").trim(), ajuste: f.ajuste === "foto" ? "foto" : "recorte" });
      if (k === "ventajas") await API.saveSetting("ventajas", { activo: !!f.activo, titulo: (f.titulo || "").trim() || "Pedir acá te conviene",
        items: (f.items || "").split("\n").map((s) => s.trim()).filter(Boolean).map((s) => { const [t, ...d] = s.split("|"); return { titulo: t.trim(), detalle: d.join("|").trim() }; }) });
      if (k === "envio") await API.saveSetting("envio", { activo: !!f.activo, costo: Math.max(0, +f.costo || 0), aviso: (f.aviso || "").trim(), pago: f.pago || "Transferencia / Mercado Pago" });
      if (k === "stock_web") await API.saveSetting("stock_web", { activo: !!f.activo, bloquear: !!f.bloquear, umbral: Math.max(1, Math.min(50, +f.umbral || 3)) });
      if (k === "pagos") { await API.saveSetting("pagos", (f.pagos || "").split("\n").map((s) => s.trim()).filter(Boolean)); await API.saveSetting("transferencia", { alias: (f.alias || "").trim(), titular: (f.titular || "").trim() }); }
      if (k === "apps") await API.saveSetting("apps", [0, 1, 2, 3].map((i) => ({ nombre: (f["an" + i] || "").trim(), url: (f["au" + i] || "").trim(), logo: (f["al" + i] || "").trim() })).filter((a) => a.nombre));
      await loadBase(); toast("Guardado"); viewAjustes();
      const ok = $(".ajbar .ajst"); if (ok) { ok.textContent = "✓ Guardado"; }
    } catch (e) { toast(e.message); }
  }

  /* =================== AVISOS PUSH AL EQUIPO =================== */
  // Este dispositivo recibe una notificación cuando entra un pedido, una gift card, un cambio resuelto, una reseña (migración 027)
  // o una tarea nueva en la caja (050). Cada dispositivo dice de quién es, así no le llegan las tareas que cargó esa misma persona.
  const AV = { open: false, estado: "cargando", busy: false, quien: "", socios: [] };
  const AVYO = "setto-caja-yo"; // el mismo "¿Quién sos?" de la caja
  const avYo = () => { try { return localStorage.getItem(AVYO) || ""; } catch (_) { return ""; } };
  const AVX = "setto-avisos-equipo-visto";
  const vapidKey = (window.SETTO_CONFIG || {}).vapidPublicKey;
  const avSoporte = () => !!vapidKey && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const esIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const instalada = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const claveVapid = (k) => { const b = atob((k + "=".repeat((4 - (k.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
  const avSub = async () => { const reg = await navigator.serviceWorker.getRegistration("/sw.js"); return reg ? reg.pushManager.getSubscription() : null; };
  async function avEstado() {
    if (API.DEMO) return "demo";
    if (!avSoporte()) return esIOS && !instalada ? "ios" : "nosoporta";
    if (Notification.permission === "denied") return "bloqueado";
    if (Notification.permission !== "granted") return "apagado";
    try {
      const sub = await avSub(); const q = sub ? await API.equipoPushQuien(sub.endpoint) : null;
      if (q == null) return "apagado";
      AV.quien = q; return "activo";
    } catch (_) { return "apagado"; }
  }
  async function avisosInit() {
    try { AV.socios = await API.equipoSocios(); } catch (_) {}
    AV.estado = await avEstado();
    let visto = false; try { visto = !!localStorage.getItem(AVX); } catch (_) {}
    if (AV.estado === "apagado" && !visto) AV.open = true; // la primera vez se muestra solo, después queda en la campanita
    drawAvisos();
  }
  function drawAvisos() {
    const box = $("#avisos"), btn = $("#avisosBtn"); if (!box || !btn) return;
    btn.setAttribute("aria-expanded", String(AV.open)); btn.classList.toggle("on", AV.estado === "activo");
    btn.querySelector("i").hidden = !["apagado", "ios"].includes(AV.estado);
    box.hidden = !AV.open; if (!AV.open) return;
    const qué = "pedido nuevo, gift card, cliente que responde un cambio, reseña para aprobar y tarea nueva en la caja";
    const x = `<button class="linkbtn" data-avx>Cerrar</button>`;
    const elegido = AV.estado === "activo" ? AV.quien : AV.quien || avYo();
    const quien = AV.socios.length ? `<div class="avquien"><span class="hintp">¿De quién es este dispositivo? Así no te avisa las tareas que cargás vos.</span>
      <div class="chips">${AV.socios.map((n) => `<button class="chip${n === elegido ? " on" : ""}" data-avquien="${esc(n)}" aria-pressed="${n === elegido}" ${AV.busy ? "disabled" : ""}>${esc(n)}</button>`).join("")}</div></div>` : "";
    const body = {
      cargando: `<p>Revisando los avisos…</p>`,
      demo: `<p>En modo demo no hay avisos.</p>${x}`,
      nosoporta: `<p><b>Este navegador no recibe notificaciones.</b> Probá desde Chrome en Android o en la compu.</p>${x}`,
      ios: `<p><b>En iPhone los avisos llegan solo con el panel en tu pantalla de inicio</b> (iOS 16.4 o más).</p>
        <ol><li>Tocá <b>Compartir</b> en Safari.</li><li>Elegí <b>Agregar a inicio</b>.</li><li>Abrí el panel desde ese ícono y activá los avisos acá.</li></ol>${x}`,
      bloqueado: `<p><b>Las notificaciones del panel están bloqueadas</b> en este navegador. Si las querés, activalas en los ajustes del sitio y volvé a entrar.</p>${x}`,
      apagado: `<p><b>Avisos en este dispositivo</b><br>Te llega una notificación con cada ${qué}, aunque tengas el panel cerrado.</p>
        ${esIOS ? `<span class="hintp">En iPhone funciona solo con el panel agregado a inicio (iOS 16.4 o más).</span>` : ""}
        ${quien}
        <div class="acts"><button class="btn solid" data-avon ${AV.busy ? "disabled" : ""}>${AV.busy ? "Activando…" : "Activar avisos"}</button>${x}</div>`,
      activo: `<p><b>✓ Este dispositivo recibe avisos${AV.quien ? ` · ${esc(AV.quien)}` : ""}</b><br>Con cada ${qué}.</p>
        ${quien}
        <div class="acts"><button class="btn" data-avtest>Probar</button><button class="linkbtn" data-avoff ${AV.busy ? "disabled" : ""}>Apagar en este dispositivo</button>${x}</div>`,
    }[AV.estado];
    box.innerHTML = body;
  }
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("#avisosBtn,[data-avx],[data-avon],[data-avoff],[data-avtest],[data-avquien]"); if (!b) return;
    if (b.dataset.avquien !== undefined) {
      AV.quien = b.dataset.avquien; try { localStorage.setItem(AVYO, AV.quien); } catch (_) {}
      if (AV.estado !== "activo") return drawAvisos();
      AV.busy = true; drawAvisos();
      try { const sub = await avSub(); if (sub) await API.equipoPushSuscribir(sub, AV.quien); toast(`Listo: este dispositivo es de ${AV.quien}`); }
      catch (err) { toast(err.message || "No se pudo guardar"); }
      finally { AV.busy = false; drawAvisos(); }
      return;
    }
    if (b.id === "avisosBtn" || b.dataset.avx !== undefined) {
      AV.open = b.id === "avisosBtn" ? !AV.open : false;
      if (!AV.open) { try { localStorage.setItem(AVX, "1"); } catch (_) {} }
      if (AV.open && AV.estado !== "activo") AV.estado = await avEstado();
      return drawAvisos();
    }
    if (b.dataset.avtest !== undefined) {
      try { const reg = await navigator.serviceWorker.ready; await reg.showNotification("🛎️ Prueba de Setto", { body: "Así te van a llegar los avisos del panel.", icon: "/img/icon-192.png", badge: "/img/icon-192.png", tag: "setto-prueba", data: { url: "/panel" } }); }
      catch (err) { toast("No se pudo mostrar la prueba"); }
      return;
    }
    AV.busy = true; drawAvisos();
    try {
      if (b.dataset.avon !== undefined) {
        const perm = await Notification.requestPermission();
        if (perm !== "granted") { AV.estado = perm === "denied" ? "bloqueado" : "apagado"; return; }
        const reg = await navigator.serviceWorker.register("/sw.js"); await navigator.serviceWorker.ready;
        const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: claveVapid(vapidKey) }));
        AV.quien = AV.quien || avYo();
        await API.equipoPushSuscribir(sub, AV.quien);
        AV.estado = "activo"; toast("Listo: este dispositivo recibe avisos");
      } else {
        const sub = await avSub();
        if (sub) await API.equipoPushDesuscribir(sub.endpoint); // la suscripción del navegador queda: la puede usar el seguimiento o los drops
        AV.estado = "apagado"; AV.quien = ""; toast("Avisos apagados en este dispositivo");
      }
    } catch (err) { toast(err.message || "No se pudieron cambiar los avisos"); }
    finally { AV.busy = false; drawAvisos(); }
  });

  /* =================== EVENTOS =================== */
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("button, a"); if (!b) return;
    if (b.id === "logout") { await API.signOut(); location.reload(); return; }
    if (b.dataset.view) go(b.dataset.view);
    if (b.dataset.sub) { P.sub = b.dataset.sub; P.fil = {}; viewPedidos(); }
    if (b.dataset.fil) { P.fil[b.dataset.fil] = P.fil[b.dataset.fil] === b.dataset.fv ? "" : b.dataset.fv; drawOrders(); return; }
    if (b.hasAttribute("data-filt")) { P.filOpen = !P.filOpen; drawOrders(); return; }
    if (b.hasAttribute("data-filx")) { P.fil = {}; drawOrders(); return; }
    if (b.id === "resetDemo") { API.resetDemo(); location.reload(); }
    if (b.dataset.client) openClient(b.dataset.client);

    const oc = b.closest("[data-oid]");
    if (oc) {
      const id = oc.dataset.oid, c = P.confirm[id];
      if (b.dataset.etapa) {
        const o = P.orders.find((x) => x.id === id); b.disabled = true;
        if (o && (o.etapa || "recibido") === b.dataset.etapa) return;
        try { await API.setEtapa(id, b.dataset.etapa); if (o) o.etapa = b.dataset.etapa; drawOrders(); cargarOcupados(); toast("Estado actualizado · el WhatsApp le sale solo"); }
        catch (err) { toast(err.message); b.disabled = false; }
      }
      if (b.dataset.pagado) {
        const o = P.orders.find((x) => x.id === id), si = b.dataset.pagado === "1"; b.disabled = true;
        try { const at = await API.marcarPagado(id, si); if (o) o.pagado_at = si ? at || new Date().toISOString() : null; drawOrders(); toast(si ? `${o ? o.code : "Pedido"} marcado como pagado` : "Marcado como sin pagar"); }
        catch (err) { toast(err.message); b.disabled = false; }
        return;
      }
      if (b.dataset.cphedit !== undefined) { P.cphEdit = id; drawOrders(); const i = document.querySelector(`[data-oid="${id}"] [data-cphone]`); if (i) i.focus(); return; }
      if (b.dataset.pagoedit !== undefined) { P.editPago = P.editPago === id ? null : id; drawOrders(); return; }
      if (b.dataset.pagoset !== undefined) {
        const o = P.orders.find((x) => x.id === id), nuevo = b.dataset.pagoset;
        if (!o || nuevo === o.pago) { P.editPago = null; drawOrders(); return; }
        b.disabled = true;
        try { const r = await API.setPago(id, nuevo); o.pago = r.pago; P.editPago = null; drawOrders(); toast(`Pago: ${r.pago}${r.caja ? ` · en la Caja pasó a ${{ efectivo: "Efectivo", getnet: "Getnet (a acreditar)" }[r.cuenta] || "MP"}` : ""}`); }
        catch (err) { toast(err.message); b.disabled = false; }
        return;
      }
      if (b.dataset.usarwa !== undefined) { // tipeó mal su número: pasamos el pedido (y los sellos) al número desde el que escribió
        b.disabled = true;
        try { const ph = await API.usarNumeroWa(id), o = P.orders.find((x) => x.id === id); if (o) { o.phone = ph; o.wa_phone = null; } delete P.confirm[id]; drawOrders(); toast(`Listo · el pedido y los sellos van a ${pretty(ph)}`); }
        catch (err) { toast(err.message); b.disabled = false; }
      }
      if (b.dataset.aviso) { // el link abre WhatsApp; acá solo lo marcamos como avisado
        const o = P.orders.find((x) => x.id === id), et = b.dataset.aviso, at = new Date().toISOString();
        if (o) o.avisos = { ...(o.avisos || {}), [et]: at };
        API.marcarAviso(id, et).catch(() => { try { localStorage.setItem(AVK, JSON.stringify({ ...avisosLocal(), [id + ":" + et]: at })); } catch (_) {} });
        setTimeout(drawOrders, 400); return;
      }
      if (b.dataset.falta !== undefined) { P.falta[id] = { sel: {}, nota: "" }; drawOrders(); return; }
      if (b.dataset.fx !== undefined) { delete P.falta[id]; drawOrders(); return; }
      if (b.dataset.fq) { const [ix, d] = b.dataset.fq.split(":").map(Number), o = P.orders.find((x) => x.id === id), F = P.falta[id]; F.sel[ix] = Math.max(1, Math.min(o.items[ix].qty, (F.sel[ix] || 1) + d)); drawOrders(); return; }
      if (b.dataset.fsend !== undefined) {
        const F = P.falta[id]; b.disabled = true;
        try { const cam = await API.pedirCambio(id, Object.entries(F.sel).map(([idx, qty]) => ({ idx: +idx, qty })), F.nota); const o = P.orders.find((x) => x.id === id); if (o) o.cambio = cam; delete P.falta[id]; drawOrders(); toast("Listo · mandale el aviso por WhatsApp"); }
        catch (err) { toast(err.message); b.disabled = false; }
        return;
      }
      if (b.dataset.fquitar !== undefined) { try { await API.quitarCambio(id); const o = P.orders.find((x) => x.id === id); if (o) o.cambio = null; drawOrders(); toast("Aviso quitado"); } catch (err) { toast(err.message); } return; }
      if (b.dataset.deliver !== undefined) {
        b.disabled = true;
        const od = P.orders.find((x) => x.id === id);
        try { const r = await API.confirmOrder(id, c.phone, c.n); if (od) P.justDelivered = { ...od, phone: r.phone || od.phone, sellos: c.n }; toast((r.canje ? `Entregado · premio canjeado · la tarjeta vuelve a ${r.sellos}` : c.n ? `Entregado · ${pretty(r.phone)} tiene ${r.sellos} sello(s)` : "Entregado") + " · cargado en la caja"); delete P.confirm[id]; refreshOrders(false); }
        catch (err) { toast(err.message); b.disabled = false; }
      }
      if (b.dataset.cancel !== undefined) {
        if (P.cancelArm !== id) { P.cancelArm = id; drawOrders(); return; }
        try { await API.cancelOrder(id); P.cancelArm = null; toast("Pedido cancelado"); refreshOrders(false); } catch (err) { toast(err.message); }
      }
    }
    if (b.dataset.cadd) { try { const r = await API.addStamps(P.client, "", +b.dataset.cadd, b.dataset.cadd > 0 ? "Manual" : "Corrección"); toast(`Ahora tiene ${r.sellos} sello(s)`); openClient(P.client); listClients(); } catch (err) { toast(err.message); } }
    if (b.id === "syncAud") { b.disabled = true; toast("Actualizando públicos…"); try { const r = await API.syncAudiencias(); const t = Object.entries(r.segmentos || {}).map(([k, v]) => v.error ? `${segNom(k)}: error` : `${segNom(k)} +${v.sumados} −${v.sacados}`).join(" · "); toast(t || "Listo"); cargarCampanas(); } catch (err) { toast(err.message); } b.disabled = false; }
    if (b.dataset.ceditar !== undefined) { const c = (P.camps || []).find((x) => x.id === b.closest("[data-camp]").dataset.camp); if (c) campEditar(c); return; }
    if (b.dataset.cborrar !== undefined) {
      const c = (P.camps || []).find((x) => x.id === b.closest("[data-camp]").dataset.camp); if (!c || !confirmar(b)) return;
      try { await API.deleteCampaign(c.id); if ($("#campForm").dataset.edit === c.id) $("#campForm").reset(); toast("Borrador borrado"); cargarCampanas(); } catch (err) { toast(err.message); b.disabled = false; }
      return;
    }
    if (b.dataset.cprobar !== undefined || b.dataset.cenviar !== undefined) {
      const card = b.closest("[data-camp]"), id = card.dataset.camp, c = (P.camps || []).find((x) => x.id === id);
      const prueba = b.dataset.cprobar !== undefined ? card.querySelector("[data-prueba]").value.trim() : null;
      if (prueba === "") { toast("Poné el número para la prueba"); return; }
      if (!prueba && !confirm(`¿Mandar "${c.nombre}" a ${(P.segs && P.segs[c.segmento] || {}).whatsapp || 0} cliente(s) con permiso? No se puede deshacer.`)) return;
      b.disabled = true;
      try { const r = await API.sendCampaign(id, prueba); toast(prueba ? "Prueba enviada" : `Listo: ${r.enviados} enviados, ${r.fallidos} con error`); cargarCampanas(); } catch (err) { toast(err.message); b.disabled = false; }
    }
    if (b.dataset.aprobar !== undefined || b.dataset.aonoff !== undefined || b.dataset.aborrar !== undefined || b.dataset.aeditar !== undefined) {
      const card = b.closest("[data-auto]"), id = card.dataset.auto, a = (P.autos || []).find((x) => x.id === id); if (!a) return;
      if (b.dataset.aeditar !== undefined) { autoEditar(a); return; }
      if (b.dataset.aprobar !== undefined) {
        const ph = card.querySelector("[data-prueba]").value.trim(); if (!ph) { toast("Poné el número para la prueba"); return; }
        b.disabled = true; try { await API.testAutomation(id, ph); toast("Prueba enviada"); } catch (err) { toast(err.message); } b.disabled = false; return;
      }
      if (b.dataset.aborrar !== undefined && !confirm(`¿Borrar "${a.nombre}"? Deja de mandarse; lo que ya salió queda registrado.`)) return;
      const cuando = a.disparador === "top" ? `El ${proximoUno()} desde las 10 h le llega a ${puestosTxt(a)} del Top de este mes, si aceptó novedades.` : a.disparador === "premio" ? "Revisa cada hora de 10 a 20 h quién tiene un premio de la maquinita por vencer."
        : a.disparador === "producto" ? "Revisa cada hora de 10 a 20 h, mientras el código esté activo, quién pidió el producto o lo tiene de favorito."
        : `Desde mañana a las 11 le llega sola a quien cumpla ${a.dias} ${a.dias === 1 ? "día" : "días"} desde su última compra.`;
      if (b.dataset.aonoff !== undefined && !a.activa && !confirm(`¿Prender "${a.nombre}"? ${cuando}`)) return;
      b.disabled = true;
      try { if (b.dataset.aborrar !== undefined) await API.deleteAutomation(id); else await API.updateAutomation(id, { activa: !a.activa });
        toast(b.dataset.aborrar !== undefined ? "Borrada" : a.activa ? "Pausada" : "Prendida"); cargarAutomaticas(); } catch (err) { toast(err.message); b.disabled = false; }
    }
    if (b.dataset.clientGo) { P.client = b.dataset.clientGo; go("club"); }
    if (b.dataset.alta) { if (!confirm("¿El cliente te dijo que acepta? Anotalo solo si te lo pidió: desde ahora entra en las campañas.")) return; try { const r = await API.consentimientoPanel(P.client, [b.dataset.alta]); toast(permisoTxt(r).replace(" · ", "") || "Listo"); openClient(P.client); } catch (err) { toast(err.message); } }
    if (b.dataset.baja) { if (!confirm("¿Dar de baja este permiso? Las automatizaciones dejan de usar este número para eso.")) return; try { await API.bajaMarketing(P.client, b.dataset.baja); toast("Listo, quedó dado de baja"); openClient(P.client); } catch (err) { toast(err.message); } }
    if (b.dataset.topOc) { try { await API.topOcultar(P.client, b.dataset.topOc === "1"); toast(b.dataset.topOc === "1" ? "Listo: no sale más en el Top de la web" : "Listo: vuelve a salir en el Top de la web"); openClient(P.client); renderTop(); } catch (err) { toast(/top_club_ocultar/.test(err.message) ? "Falta correr la migración 067" : err.message); } }
    if (b.dataset.redeem !== undefined) { try { await API.redeem(P.client); toast("Premio canjeado"); openClient(P.client); listClients(); } catch (err) { toast(err.message); } }

    /* carta */
    if (b.dataset.saveesp !== undefined) {
      const box = $("#espCfg"), el = (k) => box.querySelector(`[data-esp="${k}"]`), v = (k) => el(k).value.trim(), on = (k) => el(k).checked;
      const modo = v("modo"), prog = modo === "programado", iso = (k) => (v(k) ? new Date(v(k)).toISOString() : "");
      if (v("tipo") === "promo") {
        // promo del día: un "drop" que arranca ya (o a la hora elegida), sin cuenta regresiva, avisos ni fotos tapadas; al terminar se oculta
        const desde = iso("p_desde") || new Date().toISOString(), hasta = iso("p_hasta");
        if (hasta && hasta <= desde) return toast('El "Hasta" tiene que ser después del "Desde"');
        const E0 = P.settings.especial || {};
        const E = { ...E0, tipo: "promo", visible: on("visible"), titulo: v("titulo"), chip: v("chip"), intro: v("intro"), intro_post: "", chip_post: "",
          modo: "programado", lanzamiento: desde, fin: hasta, al_terminar: "ocultar",
          cuenta: false, esmerilar: false, ocultar_nombres: false, ocultar_precios: false, tarjetas_antes: true, barra: false, calendario: false, avisame: false, avisar_auto: false };
        try { await API.saveSetting("especial", E); await loadBase(); toast(E.visible ? "Promo guardada" : "Guardada: la sección quedó apagada"); viewCarta(); } catch (err) { toast(err.message); }
        return;
      }
      const lan = iso("lanzamiento"), fin = iso("fin");
      if (prog && !lan) return toast("Poné el día y la hora del lanzamiento");
      if (prog && fin && fin <= lan) return toast("La fecha de fin tiene que ser después del lanzamiento");
      const E = { tipo: "drop", visible: on("visible"), titulo: v("titulo"), modo: prog ? "programado" : "manual", estado: modo === "disponible" ? "disponible" : "proximamente",
        lanzamiento: lan, fin, al_terminar: v("al_terminar"),
        cuenta: on("cuenta"), esmerilar: on("esmerilar"), ocultar_nombres: on("ocultar_nombres"), ocultar_precios: on("ocultar_precios"), tarjetas_antes: on("tarjetas_antes"), barra: on("barra"), calendario: on("calendario"), avisame: on("avisame"),
        avisar_auto: on("avisar_auto"), push_titulo: v("push_titulo"), push_texto: v("push_texto"), wa_nombre: v("wa_nombre"),
        chip: v("chip"), chip_post: v("chip_post"), intro: v("intro"), intro_post: v("intro_post") };
      try { await API.saveSetting("especial", E); await loadBase(); toast(!E.visible ? "Guardada: la sección quedó apagada" : prog && API.dropEstado(E) === "antes" ? "Drop programado" : "Guardado"); $("#dropState").innerHTML = dropStateTxt(E); } catch (err) { toast(err.message); }
    }
    if (b.dataset.savefinde !== undefined) {
      const box = $("#findeCfg"), el = (k) => box.querySelector(`[data-fin="${k}"]`), v = (k) => el(k).value.trim(), iso = (k) => (v(k) ? new Date(v(k)).toISOString() : "");
      const sets = [...box.querySelectorAll("[data-finset]:checked")].map((i) => i.dataset.finset), desde = iso("desde"), hasta = iso("hasta");
      if (el("visible").checked && !sets.length) return toast("Elegí al menos un set");
      if (desde && hasta && hasta <= desde) return toast('El "Hasta" tiene que ser después del "Desde"');
      const precios = {};
      for (const id of sets) {
        const row = box.querySelector(`[data-finrow="${CSS.escape(id)}"]`), x = P.products.find((p) => p.id === id) || {}, q = (k) => Math.round(Number(row.querySelector(`[data-finp="${k}"]`).value) || 0);
        const p12 = q("p12"), p16 = q("p16");
        if ((p12 && p12 >= Number(x.precio_12)) || (p16 && p16 >= Number(x.precio_16))) return toast(`${x.nombre || "El set"}: el precio de finde tiene que ser menor al normal`);
        if (p12 || p16) precios[id] = { p12: p12 || null, p16: p16 || null };
      }
      const F = { visible: el("visible").checked, previa: el("previa").checked, titulo: v("titulo"), chip: v("chip"), intro: v("intro"), desde, hasta, sets, precios };
      try { await API.saveSetting("finde", F); await loadBase(); toast(!F.visible ? "Guardada: la sección quedó apagada" : API.findeEstado(F) === "antes" ? "Programada" : "Guardada"); viewCarta(); } catch (err) { toast(err.message); }
      return;
    }
    if (b.dataset.findefinde !== undefined) {
      const d = new Date(), dow = d.getDay(), vie = new Date(d); vie.setDate(d.getDate() + (dow === 0 ? -2 : dow === 6 ? -1 : 5 - dow)); vie.setHours(0, 0, 0, 0);
      const dom = new Date(vie); dom.setDate(vie.getDate() + 2); dom.setHours(23, 59, 0, 0);
      $('#findeCfg [data-fin="desde"]').value = aLocal(vie.toISOString()); $('#findeCfg [data-fin="hasta"]').value = aLocal(dom.toISOString()); return;
    }
    if (b.dataset.esphoy !== undefined) {
      const d = new Date(); d.setHours(23, 59, 0, 0); const i = $('#espCfg [data-esp="p_hasta"]'); if (i) i.value = aLocal(d.toISOString()); return;
    }
    if (b.dataset.espocultar !== undefined) {
      const vis = byCat("especial").filter((x) => x.activo !== false);
      if (!vis.length) return toast("No hay productos visibles en la sección");
      if (!confirm(`¿Ocultar ${vis.length === 1 ? "el producto visible" : `los ${vis.length} productos visibles`} de la sección? No se borran: los volvés a prender con "Visible en la web".`)) return;
      b.disabled = true;
      try { for (const x of vis) await API.saveProduct({ ...x, activo: false }); vis.forEach((x) => delete P.drafts[x.id]); await loadBase(); viewCarta(); toast("Listo, quedaron ocultos"); } catch (err) { toast(err.message); b.disabled = false; }
      return;
    }
    if (b.dataset.dropavisar !== undefined) {
      if (!confirmar(b)) return;
      b.disabled = true;
      try { const n = await API.dropAvisar(); toast(`Aviso enviado a ${n} ${n === 1 ? "persona" : "personas"}`); } catch (err) { toast(err.message); }
      loadDropInfo();
    }
    if (b.dataset.addp) {
      const c = b.dataset.addp, base = { especial: "esp", set: "set", promo: "promo", dirty: "dirty", mochi: "mochi" }[c];
      const id = base + "-" + Date.now().toString(36);
      const first = (cat) => (P.products.find((x) => x.categoria === cat) || {}).id || null;
      const p = { id, categoria: c, nombre: c === "set" ? "Nuevo set" : c === "promo" ? "Nueva promo" : "Nuevo sabor", ...(c === "promo" ? { promo_cant: 5 } : {}), descripcion: "", img: "", precio: c === "mochi" ? 5000 : 0, precio_12: c === "set" || c === "dirty" ? 0 : null, precio_16: c === "set" || c === "dirty" ? 0 : null,
        codigo: c === "set" ? "Set 0" + (byCat("set").length + 1) : null, tema: c === "set" ? "" : null, set_bebida: c === "set" ? first("dirty") : null, set_mochi: c === "set" ? first("mochi") : null,
        rotativo: false, agotado: false, activo: false, orden: byCat(c).length + 1, _new: true };
      P.products.push(p); P.drafts[id] = { ...p }; viewCarta();
      toast("Creado oculto: completalo, marcá Visible y guardá");
      document.querySelector(`[data-pid="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    const pc = b.closest("[data-pid]");
    if (pc) {
      const id = pc.dataset.pid, base = P.products.find((x) => x.id === id);
      if (b.dataset.savep !== undefined) {
        const d = { ...(P.drafts[id] || uiOf(base)) }; delete d._new;
        if (!String(d.nombre || "").trim()) return toast("Falta el nombre");
        if (d.set_mochi === "") d.set_mochi = null;
        if (d.set_bebida === "") d.set_bebida = null;
        if (d.oferta_de === "" || d.categoria !== "especial") delete d.oferta_de;
        if (d.categoria === "especial" && !("oferta_de" in d) && base && base.oferta_de) d.oferta_de = null;
        if (d.categoria === "especial" && espBase(d)) {
          const n = espNormal(d), malos = espMalos(d);
          if (malos.length) return toast(`La promo de ${malos.map(([l]) => l).join(" y ")} no es más barata que la carta. Bajala o destildá "Ponerle precio de promo"`);
          if (n && !espPromoOn(d)) espTams(d).forEach(([, f, k]) => (d[f] = n[k])); // sin promo: se cobra el de carta
        }
        if (conPromoCarta(d.categoria)) {
          const malos = d._promo ? cartaMalos(d) : [];
          if (malos.length) return toast(`La promo de ${malos.map(([l]) => l).join(" y ")} tiene que ser más barata que el precio de carta. Corregila o destildá "Ponerle precio de promo"`);
          cartaTams(d).forEach(([, f, a, pr]) => { if (d._promo) { d[a] = parseInt(d[f], 10) || 0; d[f] = parseInt(d[pr], 10) || 0; } else if (a in d) d[a] = null; delete d[pr]; });
        }
        delete d._promo;
        const pvToca = "_preventa" in d || "_pvcupo" in d, pvViejo = pvPanel(d.id);
        const pvNuevo = pvToca ? String(("_preventa" in d ? d._preventa : pvViejo.desde) || "") : null, pvCupo = Math.max(0, parseInt("_pvcupo" in d ? d._pvcupo : pvViejo.cupo, 10) || 0);
        delete d._preventa; delete d._pvcupo;
        if (d.categoria === "promo" && !((parseInt(d.promo_cant, 10) || 0) >= 2 && parseInt(d.promo_cant, 10) <= 20)) return toast("Los mochis de la promo van de 2 a 20");
        ["precio", "precio_12", "precio_16", "orden", "promo_cant"].forEach((k) => { if (d[k] !== null && d[k] !== undefined && d[k] !== "") d[k] = parseInt(d[k], 10) || 0; });
        b.disabled = true;
        try {
          await API.saveProduct(d);
          if (pvNuevo !== null) {
            const pv = { ...(P.settings.preventa || {}) };
            // "abre" marca desde cuándo se cuentan los pedidos para el cupo: se mantiene si la preventa sigue siendo la misma fecha
            if (pvNuevo) pv[d.id] = { desde: pvNuevo, ...(pvCupo ? { cupo: pvCupo } : {}), abre: pvViejo.desde === pvNuevo && pvViejo.abre ? pvViejo.abre : new Date().toISOString() };
            else delete pv[d.id];
            await API.saveSetting("preventa", pv);
          }
          delete P.drafts[id]; await loadBase(); toast("Guardado"); redrawCard(id);
        }
        catch (err) { toast(err.message); b.disabled = false; }
      }
      if (b.dataset.undo !== undefined) {
        delete P.drafts[id];
        if (base && base._new) { P.products = P.products.filter((x) => x.id !== id); viewCarta(); } else redrawCard(id);
      }
      if (b.dataset.copylink !== undefined) {
        const url = `${location.origin}/?producto=${encodeURIComponent(id)}`, p = P.drafts[id] || base;
        const aviso = p.activo === false ? " · Ojo: está oculto, el link abre la web sin la ficha" : p.categoria === "especial" && API.dropEstado(P.settings.especial || {}) !== "abierto" ? " · Ojo: la sección no está abierta ahora" : "";
        try { await navigator.clipboard.writeText(url); toast("Link copiado" + aviso); } catch (_) { prompt("Copiá el link:", url); }
        return;
      }
      if (b.dataset.pctgo !== undefined) {
        const pct = parseInt(pc.querySelector("[data-pctv]").value, 10), d = P.drafts[id] || (P.drafts[id] = uiOf(base));
        if (conPromoCarta(d.categoria)) {
          if (!(pct > 0 && pct < 91)) return toast("Poné un % entre 1 y 90");
          cartaTams(d).forEach(([, f, , pr]) => { d[pr] = Math.round(((parseInt(d[f], 10) || 0) * (100 - pct)) / 100 / 100) * 100; });
          d._promo = true; redrawCard(id); return;
        }
        const n = espNormal(d);
        if (!(pct > 0 && pct < 91) || !n) return toast("Poné un % entre 1 y 90");
        const r = (x) => Math.round((x * (100 - pct)) / 100 / 100) * 100; // redondeado a $100
        if (n.u !== undefined) d.precio = r(n.u); else { d.precio_12 = r(n["12"]); d.precio_16 = r(n["16"]); }
        if (espBase(d)) d._promo = true;
        redrawCard(id); return;
      }
      if (b.dataset.gobase !== undefined) {
        const d = P.drafts[id] || base, el = document.querySelector(`[data-pid="${CSS.escape(d.oferta_de || "")}"]`);
        if (el) { el.scrollIntoView({ behavior: "smooth", block: "center" }); el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1600); }
        return;
      }
      if (b.dataset.nophoto !== undefined) { P.drafts[id] = { ...(P.drafts[id] || uiOf(base)), img: "" }; redrawCard(id); }
      if (b.dataset.nophoto2 !== undefined) { P.drafts[id] = { ...(P.drafts[id] || uiOf(base)), img2: null }; redrawCard(id); }
      if (b.dataset.delp !== undefined) {
        const used = P.products.find((x) => x.categoria === "set" && (x.set_bebida === id || x.set_mochi === id));
        if (used) return toast(`No se puede: lo usa ${used.nombre}. Ocultalo con "Visible en la web".`);
        if (P.cancelArm !== "del-" + id) { P.cancelArm = "del-" + id; redrawCard(id); return; }
        try { if (!(base && base._new)) await API.deleteProduct(id); delete P.drafts[id]; P.cancelArm = null; await loadBase(); viewCarta(); toast("Eliminado"); } catch (err) { toast(err.message); }
      }
    }
  });
  document.addEventListener("input", (e) => {
    const t = e.target;
    if (t.id === "oq") { P.q = t.value; drawOrders(); return; }
    if (t.matches("[data-cphone]")) { P.confirm[t.closest("[data-oid]").dataset.oid].phone = t.value; return; }
    if (t.matches("[data-fnota]")) { const F = P.falta[t.closest("[data-oid]").dataset.oid]; if (F) F.nota = t.value; return; }
    const pc = t.closest("[data-pid]");
    if (pc && t.matches("[data-promoon]")) { // promo opcional: al destildar vuelve al precio de carta
      const id = pc.dataset.pid, d = P.drafts[id] || (P.drafts[id] = uiOf(P.products.find((x) => x.id === id)));
      d._promo = t.checked;
      if (conPromoCarta(d.categoria)) { if (t.checked && cartaTams(d).every(([, , , pr]) => !d[pr])) cartaTams(d).forEach(([, f, , pr]) => (d[pr] = d[f])); }
      else { const n = espNormal(d); if (!t.checked && n) espTams(d).forEach(([, f, k]) => (d[f] = n[k])); }
      redrawCard(id); return;
    }
    if (!pc || !t.dataset.f) return;
    const id = pc.dataset.pid, base = P.products.find((x) => x.id === id);
    const d = P.drafts[id] || (P.drafts[id] = uiOf(base));
    d[t.dataset.f] = t.type === "checkbox" ? t.checked : t.value;
    pc.classList.add("dirty");
    if (!pc.querySelector("[data-undo]")) { const sp = pc.querySelector("[data-savep]").parentElement; sp.insertAdjacentHTML("afterbegin", '<button class="linkbtn" data-undo>Descartar</button> '); }
    if (t.dataset.f === "oferta_de" && t.value) {
      const b = P.products.find((x) => x.id === t.value);
      if (b) {
        d.formato = b.categoria === "set" ? "set" : b.categoria === "dirty" ? "dirty" : "mochi";
        Object.assign(d, { nombre: b.categoria === "set" ? b.nombre : b.nombre.trim(), descripcion: b.descripcion || d.descripcion || "", img: b.img || d.img || "", img2: b.img2 || null,
          set_bebida: b.categoria === "set" ? b.set_bebida : null, set_mochi: b.categoria === "set" ? b.set_mochi : null,
          precio: d.formato === "mochi" ? b.precio : 0, precio_12: d.formato === "mochi" ? null : b.precio_12, precio_16: d.formato === "mochi" ? null : b.precio_16 });
        d._promo = false; redrawCard(id); toast("Copiado de la carta con su precio. Si va con descuento, tildá Ponerle precio de promo"); return;
      }
    }
    if (["set", "promo", "especial", "dirty", "mochi"].includes(d.categoria)) { const c = pc.querySelector("[data-calc]"); if (c) c.outerHTML = d.categoria === "set" ? setCalc(d) : d.categoria === "promo" ? promoCalc(d) : d.categoria === "especial" ? espCalc(d) : cartaCli(d); }
    if (t.dataset.f === "activo") pc.classList.toggle("oculto", !t.checked);
    if (t.dataset.f === "formato" || (t.dataset.f === "set_bebida" && d.categoria === "especial") || (t.dataset.f === "set_mochi" && d.categoria === "especial")) redrawCard(id);
  });
  document.addEventListener("change", async (e) => {
    const t = e.target;
    if (t.matches("[data-sltipo]")) { t.closest(".slrow2").dataset.tipo = t.value; return; }
    if (t.matches('[data-esp="tipo"]')) { t.closest("#espCfg").dataset.tipo = t.value; return; }
    if (t.matches('[data-esp="modo"]')) { t.closest("#espCfg").querySelector(".dropprog").hidden = t.value !== "programado"; return; }
    if (t.matches("[data-fsel]")) { const id = t.closest("[data-oid]").dataset.oid, F = P.falta[id], ix = +t.dataset.fsel, o = P.orders.find((x) => x.id === id);
      if (t.checked) F.sel[ix] = o.items[ix].qty; else delete F.sel[ix]; drawOrders(); return; }
    if (t.matches("[data-upimg]") && t.files && t.files[0]) {
      const form = t.closest("form"), name = t.dataset.upimg, max = +t.dataset.upmax || 1600; toast("Subiendo foto…");
      try { const blob = await fitBlob(t.files[0], max, /^s[im]\d/.test(name) ? 0.74 : 0.84); /* portada: más liviana, es lo primero que se descarga */ const url = await API.uploadPhoto(blob, "web-" + name); form.querySelector(`[name="${name}"]`).value = url;
        const prev = form.querySelector(`[data-prevfor="${name}"]`) || (t.closest(".slrow, .acts") || t.parentElement).querySelector(".upprev") || (t.closest(".slrow") || form).querySelector(".upprev"); if (prev) prev.innerHTML = `<img src="${url}" alt="">`; toast("Foto lista · tocá Guardar"); }
      catch (err) { toast(err.message || "No se pudo subir la foto"); }
      return;
    }
    if (t.matches("[data-upvid]") && t.files && t.files[0]) {
      const form = t.closest("form"), name = t.dataset.upvid, file = t.files[0];
      if (!/^video\//.test(file.type)) { toast("Elegí un video (MP4)"); return; }
      if (file.size > 25 * 1024 * 1024) { toast("El video pesa más de 25 MB. Acortalo o comprimilo."); return; }
      toast("Subiendo video… (puede tardar)");
      try { const url = await API.uploadMedia(file, "web-" + name); form.querySelector(`[name="${name}"]`).value = url; const pv = form.querySelector(`[data-prevfor="${name}"]`); if (pv) pv.innerHTML = `<video src="${url}" muted playsinline></video>`; toast("Video listo · tocá Guardar"); }
      catch (err) { toast(err.message || "No se pudo subir el video"); }
      return;
    }
    if (t.matches("[data-applogo]") && t.files && t.files[0]) {
      const i = t.dataset.applogo, row = t.closest(".applogo"); toast("Subiendo logo…");
      try { const blob = await squareBlob(t.files[0], 256); const url = await API.uploadPhoto(blob, "app-logo-" + i); row.querySelector(`[name=al${i}]`).value = url; row.querySelector(".lprev").innerHTML = `<img src="${url}" alt="">`; toast("Logo listo · tocá Guardar"); }
      catch (err) { toast(err.message || "No se pudo subir el logo"); }
      return;
    }
    if (t.matches("[data-photo2]") && t.files && t.files[0]) {
      const id = t.closest("[data-pid]").dataset.pid, base = P.products.find((x) => x.id === id);
      toast("Subiendo foto…");
      try { const blob = await squareBlob(t.files[0]); const url = await API.uploadPhoto(blob, id + "-2"); P.drafts[id] = { ...(P.drafts[id] || uiOf(base)), img2: url }; redrawCard(id); toast("2ª foto lista · tocá Guardar para publicarla"); }
      catch (err) { toast(err.message || "No se pudo subir la foto"); }
    }
    if (t.matches("[data-photo]") && t.files && t.files[0]) {
      const id = t.closest("[data-pid]").dataset.pid, base = P.products.find((x) => x.id === id);
      toast("Subiendo foto…");
      try { const blob = await squareBlob(t.files[0]); const url = await API.uploadPhoto(blob, id); P.drafts[id] = { ...(P.drafts[id] || uiOf(base)), img: url }; redrawCard(id); toast("Foto lista · tocá Guardar para publicarla"); }
      catch (err) { toast(err.message || "No se pudo subir la foto"); }
    }
  });
  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-fradd]")) { const l = e.target.closest("form").querySelector(".frlist"); l.insertAdjacentHTML("beforeend", frRow(Date.now().toString(36))); l.lastElementChild.querySelector("[name^=fa]").focus(); return; }
    const x = e.target.closest("[data-frx]"); if (x) x.closest(".frrow").remove();
  });
  document.addEventListener("click", (e) => {
    const form = e.target.closest('form[data-set="ingredientes"]'); if (!form) return;
    if (e.target.closest("[data-ingadd]")) { const k = Date.now().toString(36); form.querySelector(".inglist").insertAdjacentHTML("beforeend", ingRow(k)); form.querySelector(`[name="in${k}"]`).focus(); return; }
    if (e.target.closest("[data-ingx]")) { e.target.closest(".ingrow").remove(); ingRepintar(form); return; }
    if (e.target.closest("[data-ingauto]")) ingAuto(form);
  });
  document.addEventListener("change", (e) => { if (e.target.matches('form[data-set="ingredientes"] .ingrow [name^=in]')) ingRepintar(e.target.closest("form")); });
  document.addEventListener("change", (e) => { if (e.target.matches(".frsw input")) e.target.nextElementSibling.textContent = e.target.checked ? "Activa" : "Apagada"; });
  document.addEventListener("click", (e) => { const x = e.target.closest("[data-upx]"); if (!x) return; const n = x.dataset.upx, form = x.closest("form"); form.querySelector(`[name="${n}"]`).value = ""; const pv = form.querySelector(`[data-prevfor="${n}"]`); if (pv) pv.textContent = "—"; });
  document.addEventListener("click", (e) => { const x = e.target.closest("[data-slx]"); if (!x) return; const r = x.closest(".slrow"), i = x.dataset.slx; ["si", "st", "sx"].forEach((p) => (r.querySelector(`[name=${p}${i}]`).value = "")); r.querySelector(".upprev").textContent = "Vacío · tocá Guardar"; x.remove(); });
  document.addEventListener("click", (e) => { const x = e.target.closest("[data-applogo-x]"); if (!x) return; const row = x.closest(".applogo"); row.querySelector(`[name=al${x.dataset.applogoX}]`).value = ""; row.querySelector(".lprev").textContent = "Sin logo"; x.remove(); });
  document.addEventListener("click", (e) => { if (e.target.closest("[data-justx],[data-justgo]")) { setTimeout(() => { P.justDelivered = null; drawJust(); }, 300); } });
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-votnew]"); if (!b) return; if (!b.dataset.armed) { b.dataset.armed = 1; b.textContent = "¿Seguro? Tocá de nuevo y después Guardar"; return; } const f = b.closest("form"); f.dataset.newid = "v" + Date.now().toString(36); [0, 1, 2, 3, 4, 5].forEach((i) => (f.querySelector(`[name=oid${i}]`).value = "")); b.textContent = "Lista: tocá Guardar"; });
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-msgreset]"); if (!b) return; const ta = b.closest("form").querySelector(`[name=m_${b.dataset.msgreset}]`); ta.value = window.SettoMSG.MSG[b.dataset.msgreset].texto; toast("Restaurado · tocá Guardar mensajes"); });
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-gix]"); if (!b) return; const r = b.closest(".slrow"); r.querySelector(`[name=gi${b.dataset.gix}]`).value = ""; r.querySelector(".upprev").textContent = "Sin imagen · tocá Guardar"; b.remove(); });
  ["input", "change"].forEach((t) => document.addEventListener(t, (e) => { const f = e.target.closest && e.target.closest('form[data-set="maquinita"]'); if (f) margenMaq(f); }));
  document.addEventListener("submit", (e) => { if (e.target.matches("form[data-set]")) { e.preventDefault(); const b = e.target.querySelector(".ajbar .btn"); if (b) { b.disabled = true; b.textContent = "Guardando…"; } saveAjuste(e.target).finally(() => { const b2 = e.target.querySelector(".ajbar .btn"); if (b2) { b2.disabled = false; b2.textContent = "Guardar"; } }); } });
  // cambios sin guardar en Ajustes: se revisan al tocar algo y cada tanto (las fotos subidas cambian campos ocultos)
  ["input", "change", "click"].forEach((ev) => document.addEventListener(ev, () => setTimeout(ajCheck, 0)));
  setInterval(ajCheck, 1000);
  document.addEventListener("click", (e) => { if (e.target.closest("[data-ajundo]")) viewAjustes(); });
  // links a una sección de Ajustes (lista, volver, "Cambialo en Ajustes")
  document.addEventListener("click", (e) => {
    const a = e.target.closest('a[href^="#ajustes"]'); if (!a) return;
    e.preventDefault();
    const k = a.getAttribute("href").split("/")[1] || null;
    if (P.view === "ajustes" && P.ajSec === k) return;
    if (!ajSalir()) return;
    P.ajSec = k; go("ajustes", true); window.scrollTo(0, 0);
  });
  document.addEventListener("input", (e) => {
    if (!e.target.matches(".ajq")) return;
    const q = e.target.value.trim().toLowerCase();
    document.querySelectorAll(".ajit").forEach((a) => (a.hidden = !!q && !a.dataset.q.includes(q)));
    document.querySelectorAll(".ajg").forEach((g) => (g.hidden = !!q && !g.querySelector(".ajit:not([hidden])")));
  });
  window.addEventListener("beforeunload", (e) => { if (P.view === "ajustes" && ajSucio()) { e.preventDefault(); e.returnValue = ""; } });

  /* =================== ARRANQUE =================== */
  (async () => {
    $("#demoBar").hidden = !API.DEMO;
    try { P.user = await API.session(); } catch (_) { P.user = null; }
    if (P.user) await afterLogin(); else drawLogin();
  })();
})();
