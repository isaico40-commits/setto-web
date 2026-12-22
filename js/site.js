/* Sitio público de Setto: carta, pedido a WhatsApp con código y tarjeta del Club */
(function () {
  const API = window.SettoAPI;
  const $ = (s) => document.querySelector(s);
  const money = (n) => (Number(n) < 0 ? "−$" : "$") + Math.abs(Number(n || 0)).toLocaleString("es-AR");
  const lcFirst = (t) => (t ? t.charAt(0).toLowerCase() + t.slice(1) : t);
  const PAGE0 = (() => { const q = new URLSearchParams(location.search).get("p"); const p = (q || location.pathname.replace(/\/+$/, "").split("/").pop() || "").replace(/\.html$/, ""); return ["gift-cards", "armar", "listo", "gracias"].includes(p) ? p : "home"; })();
  // /gracias = /listo sin el armado de la bebida (retiro en el local y compras en el mostrador): sellos, membresía y reseña.
  // /listo?local=<código> (QR del ticket) también va sin armado. Por dentro es la misma página "listo".
  const GRACIAS = PAGE0 === "gracias" || (PAGE0 === "listo" && new URLSearchParams(location.search).has("local"));
  const PAGE = PAGE0 === "gracias" ? "listo" : PAGE0, PURL = GRACIAS ? "gracias" : PAGE;
  if (GRACIAS) document.body.dataset.sinarmar = "1";
  document.body.dataset.page = PAGE;
  if (PAGE === "gift-cards") document.title = "Gift cards · Setto"; if (PAGE === "armar") document.title = "Cómo armar tu bebida · Setto"; if (PAGE === "listo") document.title = GRACIAS ? "¡Gracias por tu pedido! · Setto" : "¡Llegó tu Setto! · Setto";
  const irA = (hash) => { if (hash === "#sets" && findeTapa()) hash = "#finde"; if (PAGE === "home") location.hash = hash; else location.href = "/" + hash; };
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  let S = {}; // ajustes
  let SETS = [], DIRTY = [], MOCHIS = [], ESP = [], PROMOS = [];
  // Setto Weekend (settings.finde): entre "desde" y "hasta" los sets tildados pasan de Sets a esta sección, con su precio de finde
  // (settings.finde.precios[id] = {p12, p16}; lo mismo cobra la base con finde_precio()). Fuera de esas fechas vuelven a Sets con su precio normal.
  const FINDE = () => S.finde || {};
  const findeIds = () => (Array.isArray(FINDE().sets) ? FINDE().sets : []);
  const esFinde = (p) => !!p && findeIds().includes(p.id);
  const findeFase = () => (window.SettoAPI && window.SettoAPI.findeEstado ? window.SettoAPI.findeEstado(FINDE(), ahora()) : "apagado");
  const enFinde = (p) => esFinde(p) && findeFase() === "abierto";
  // mientras el Setto Weekend está abierto, Sets se oculta entera y los links a #sets van a #finde
  const findeTapa = () => findeFase() === "abierto" && SETS.some((x) => x.activo !== false && esFinde(x));
  const findePrecio = (id, sz) => { const x = (FINDE().precios || {})[id] || {}, v = Number(sz === "16 oz" ? x.p16 : x.p12); return v > 0 ? Math.round(v) : 0; };
  let findeUlt = null; // fase con la que se dibujó la sección
  const on = (list) => list.filter((x) => x.activo !== false);

  /* filas de la base → forma que usa la página */
  function adapt(rows) {
    const map = (r) => {
      const o = { ...r, desc: r.descripcion || "",
        lista: { "12 oz": r.antes_12, "16 oz": r.antes_16 }, listaU: r.antes,
        bebida: r.set_bebida, mochi: r.set_mochi,
        foto: !!r.img && !String(r.img).startsWith("img/") };
      const base = { "12 oz": r.precio_12, "16 oz": r.precio_16 };
      // mientras el Setto Weekend está abierto, sus sets valen el precio de finde (si se cargó)
      Object.defineProperty(o, "precios", { enumerable: true, get: () => (r.categoria === "set" && enFinde(o) ? { "12 oz": findePrecio(o.id, "12 oz") || base["12 oz"], "16 oz": findePrecio(o.id, "16 oz") || base["16 oz"] } : base) });
      return o;
    };
    const by = (c) => rows.filter((r) => r.categoria === c).sort((a, b) => (a.orden || 0) - (b.orden || 0)).map(map);
    SETS = by("set"); DIRTY = by("dirty"); MOCHIS = by("mochi"); ESP = by("especial"); PROMOS = by("promo");
  }

  /* ---------- estrellas por producto (reseñas publicadas) ---------- */
  let RATINGS = {};
  // 5 estrellas rellenas según el promedio (4,5 → cuatro y media), como en Crumbl
  const rateTag = (p) => { const r = RATINGS[p.id]; if (!r || !r.cantidad) return ""; const w = Math.max(0, Math.min(100, (r.promedio / 5) * 100)); return `<span class="rate" role="img" aria-label="${r.promedio} de 5, ${r.cantidad} reseña${r.cantidad > 1 ? "s" : ""}"><span class="stars5" aria-hidden="true"><span>★★★★★</span><span style="width:${w}%">★★★★★</span></span><b>${String(r.promedio).replace(".", ",")}</b><small>(${r.cantidad})</small></span>`; };

  /* ---------- hasta 2 fotos por tarjeta: con 2 aparece una flecha para pasar a la otra ---------- */
  const IMG = (u, w) => (window.settoImg ? window.settoImg(u, w) : u); // foto achicada al ancho en pantalla (index.html)
  const picsHtml = (p, alt, fb, w = 250) => {
    const l = [p.img || fb, p.img && p.img2].filter(Boolean);
    if (l.length < 2) return `<img src="${esc(IMG(l[0] || "", w))}" alt="${esc(alt)}" loading="lazy">`;
    return `<span class="duo">${l.map((u, i) => `<span><img src="${esc(IMG(u, w))}" alt="${esc(alt + (i ? " (otra foto)" : ""))}" loading="lazy"></span>`).join("")}</span><span class="ph-arr" data-phnext role="button" aria-label="Ver la otra foto"></span>`;
  };

  /* ---------- stock visible (sale de la caja del equipo) ---------- */
  let STOCK = null;
  const umbral = () => Math.max(1, Number((S.stock_web || {}).umbral) || 3);
  const stockDe = (p) => {
    if (!STOCK || !p) return null;
    const id = mochiDe(p);
    if (pvDe(id) && !pvCupo(id)) return null; // en preventa no se mira el stock de hoy (con cupo, la base manda lo que queda de la preventa)
    return Object.prototype.hasOwnProperty.call(STOCK, id) ? Number(STOCK[id]) : null;
  };
  // lo que ve el cliente = stock − lo que ya tiene en su carrito (contador en vivo)
  const libreDe = (p) => { const n = stockDe(p); if (n === null) return null; return n - enCarrito(mochiDe(p)); };
  const badgeInner = (p) => { if (!p.agotado && pvDe(mochiDe(p))) { const q = stockDe(p); return q !== null && q <= 0 ? '<span class="badge">Preventa agotada</span>' : '<span class="badge">Preventa</span>'; } const n = stockDe(p), l = libreDe(p); if (n === null || p.agotado) return ""; return n <= 0 ? '<span class="badge">Sin stock hoy</span>' : l <= 0 ? '<span class="badge low">En tu pedido</span>' : l <= umbral() ? '<span class="badge low">¡Últimos!</span>' : ""; };
  const lineInner = (p) => {
    const pv = !p.agotado && pvDe(mochiDe(p));
    if (pv) { const q = stockDe(p), l = libreDe(p); if (q !== null && q <= 0) return '<p class="stk out">Se terminó la preventa</p>';
      return `<p class="stk ${q !== null && l <= umbral() ? "low" : ""}">Preventa: pedilo hoy y lo tenés desde el ${esc(pvTxt(pv))}${q !== null ? (l <= 0 ? " · ya tenés los que quedan en tu pedido" : ` · ${l === 1 ? "queda" : "quedan"} <b class="num stkn">${l}</b>`) : ""}</p>`; }
    const n = stockDe(p), l = libreDe(p); if (n === null || p.agotado) return "";
    if (n <= 0) return '<p class="stk out">No hay stock disponible</p>';
    if (l <= 0) return `<p class="stk low">Ya tenés ${n === 1 ? "el último" : `los ${n} que quedan`} en tu pedido</p>`;
    const num = `<b class="num stkn">${l}</b>`;
    if (fmt(p) === "set") return `<p class="stk ${l <= umbral() ? "low" : ""}">${l === 1 ? "Queda" : "Quedan"} ${num} para este set</p>`;
    return l <= umbral() ? `<p class="stk low">${l === 1 ? "Queda" : "Quedan"} ${num} · ¡últimos!</p>` : `<p class="stk">${num} disponibles hoy</p>`;
  };
  const stockBadge = (p) => `<span class="stkw" data-stkb="${esc(p.id)}">${badgeInner(p)}</span>`;
  const stockLine = (p) => `<div class="stkw" data-stkl="${esc(p.id)}">${lineInner(p)}</div>`;
  function refreshStockUI() {
    document.querySelectorAll("[data-stkb]").forEach((el) => { const p = find(el.dataset.stkb); if (p) el.innerHTML = badgeInner(p); });
    document.querySelectorAll("[data-stkl]").forEach((el) => { const p = find(el.dataset.stkl); if (!p) return; const prev = el.textContent; el.innerHTML = lineInner(p); if (prev && prev !== el.textContent) { el.classList.remove("bump"); void el.offsetWidth; el.classList.add("bump"); } });
  }

  document.addEventListener("click", (e) => { const a = e.target.closest("[data-phnext]"); if (!a) return; e.preventDefault(); e.stopPropagation(); a.closest(".ph").classList.toggle("alt"); }, true);

  /* el stock frena: no se puede pedir más de lo que hay (la base también lo controla) */
  // un mochi en promo (Panel → Especial, "Es promo de") usa el stock del mochi de la carta
  const mochiDe = (p) => (!p ? null : fmt(p) === "set" ? p.set_mochi : fmt(p) === "mochi" ? p.oferta_de || p.id : null);
  /* preventa (settings.preventa = { "mochi-tiramisu": "2026-12-22" }): hasta esa fecha se pide sin mirar el stock
     y el pedido solo ofrece horarios desde ese día. Pasada la fecha vuelve a ser un producto normal. */
  // acepta { id: "2026-12-22" } o { id: { desde, cupo, abre } }
  const pvCfg = (id) => { const v = id && (S.preventa || {})[id]; return typeof v === "string" ? { desde: v } : v && typeof v === "object" ? v : null; };
  const pvCupo = (id) => (Number((pvCfg(id) || {}).cupo) || 0) > 0;
  const pvDe = (id) => { const d = (pvCfg(id) || {}).desde; return typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && d > fechaKey(new Date()) ? d : null; };
  // el primer día que se atiende desde esa fecha ("martes 23")
  const pvTxt = (d) => { const day = new Date(d + "T12:00:00"); for (let i = 0; i < 7 && !franjasDia(day).length; i++) day.setDate(day.getDate() + 1); return day.toLocaleDateString("es-AR", { weekday: "long", day: "numeric" }); };
  // la fecha más lejana de preventa entre lo que hay en el carrito (null = nada en preventa)
  const pvCarrito = () => cart.reduce((a, c) => { const p = find(c.id); for (const id of [mochiDe(p), ...(c.mochis || [])]) { const d = pvDe(id); if (d && (!a || d > a)) a = d; } return a; }, null);
  const pvNombres = () => [...new Set(cart.flatMap((c) => { const p = find(c.id); return [mochiDe(p), ...(c.mochis || [])].filter((id) => pvDe(id)).map((id) => (find(id) || {}).nombre || "mochi"); }))];
  const sinStock = (p) => { const n = stockDe(p); return n !== null && n <= 0; };
  const enCarrito = (mid) => cart.reduce((a, c) => a + (mochiDe(find(c.id)) === mid ? c.qty : 0) + (c.mochis || []).filter((x) => x === mid).length * c.qty, 0);
  function frenoStock(p, extra) {
    const mid = mochiDe(p), n = stockDe(p); if (!mid || n === null) return null;
    const ya = enCarrito(mid); if (ya + extra <= n) return null;
    const m = find(mid), nom = m ? "mochi " + m.nombre : "ese mochi";
    return n <= 0 ? `No nos quedan ${nom} por hoy` : `De ${nom} nos quedan ${n}${ya ? ` y ya tenés ${ya} en el pedido` : ""}`;
  }
  // box de una promo: cada sabor elegido cuenta para el stock de ese mochi
  function frenoBox(mochis, boxes) {
    for (const mid of new Set(mochis || [])) { const fr = frenoStock(find(mid), (mochis || []).filter((x) => x === mid).length * boxes); if (fr) return fr; }
    return null;
  }

  const find = (id) => [...SETS, ...DIRTY, ...MOCHIS, ...ESP, ...PROMOS].find((x) => x.id === id);
  const kind = (p) => p.categoria === "especial" ? "premium" : p.categoria;
  const fmt = (p) => (p.categoria === "especial" ? p.formato || "mochi" : p.categoria);   // especial puede ser mochi, dirty o set
  const bebida = (p) => ["set", "dirty"].includes(fmt(p));
  const unit = (p) => !bebida(p);
  const priceOf = (p, sz) => (unit(p) ? p.precio : p.precios[sz]);
  const nameOf = (p) => (unit(p) && !esPromo(p) ? "Mochi " + p.nombre : p.nombre);
  /* ---------- Promos (Box 5x4): precio fijo por N mochis que elige el cliente entre los de la carta ---------- */
  const esPromo = (p) => !!p && p.categoria === "promo";
  const promoCant = (p) => Math.max(2, Math.min(20, Math.round(Number(p.promo_cant) || 5)));
  const promoSabores = () => on(MOCHIS).filter((m) => !m.agotado && Number(m.precio) > 0);
  // el ahorro se calcula contra el mochi suelto más barato: nunca se muestra más de lo que realmente ahorra
  const mochiRef = () => { const l = on(MOCHIS).map((m) => Number(m.precio)).filter((x) => x > 0); return l.length ? Math.min(...l) : 0; };
  const promoAntes = (p) => promoCant(p) * mochiRef();
  const promoAhorro = (p) => Math.max(0, promoAntes(p) - Number(p.precio || 0));
  // sabores que entran hoy en una box (con stock en la web prendido, lo que queda libre de cada uno)
  const promoLibres = () => promoSabores().reduce((a, m) => { const l = libreDe(m); return a + (l === null ? 99 : Math.max(0, l)); }, 0);
  const promoSinStock = (p) => !!STOCK && promoLibres() < promoCant(p);
  // "Oreo ×2 · Frutilla · Sakura", igual que el detalle que guarda create_order_v6
  const promoDet = (mochis) => { const c = new Map(); (mochis || []).forEach((id) => c.set(id, (c.get(id) || 0) + 1)); return [...c].map(([id, n]) => ((find(id) || {}).nombre || "Mochi").trim() + (n > 1 ? " ×" + n : "")).join(" · "); };
  /* ---------- Drop de la edición especial (se abre sola en la fecha programada) ---------- */
  let SKEW = 0; // diferencia con la hora del servidor: la cuenta regresiva no depende del reloj del celular
  const ahora = () => Date.now() + SKEW;
  const ESPC = () => S.especial || {};
  const prog = () => ESPC().modo === "programado";
  const dropFase = () => API.dropEstado(ESPC(), ahora()); // "antes" | "abierto" | "terminado"
  const espOpen = () => dropFase() === "abierto";
  const esPromoDia = () => ESPC().tipo === "promo";
  // precio normal de un producto en promo: el de la carta (mismo tamaño); un set del Especial sin promo compara contra bebida + mochi
  const baseDe = (p) => (p && p.categoria === "especial" && p.oferta_de ? [...SETS, ...DIRTY, ...MOCHIS].find((x) => x.id === p.oferta_de) || null : null);
  // precio de carta tachado de un dirty o mochi con promo propia (Panel → Carta → "Ponerle precio de promo"); 0 = sin promo
  const cartaAntes = (p, sz = "12 oz") => { if (!p || !["dirty", "mochi"].includes(p.categoria)) return 0; const a = Number(unit(p) ? p.listaU : (p.lista || {})[sz]) || 0, v = Number(priceOf(p, sz)) || 0; return a > v && v > 0 ? a : 0; };
  const antesDe = (p, sz = "12 oz") => { const b = baseDe(p); if (b) return cartaAntes(b, sz) || Number(bebida(b) ? b.precios[sz] : b.precio) || 0; return fmt(p) === "set" ? suelto(p, sz) : 0; };
  const antesProg = () => prog() && dropFase() === "antes";
  // la foto va esmerilada (solo en la edición especial): en un drop programado, hasta el lanzamiento; en modo manual, según cada producto
  const VER_ESP = new URLSearchParams(location.search).has("ver-especial"); // vista previa desde el panel: tarjetas destapadas
  const tapado = (p) => !VER_ESP && kind(p) === "premium" && (prog() ? antesProg() && (ESPC().esmerilar !== false || !!p.esmerilado) : !!p.esmerilado);
  const fechaDrop = (iso) => { const d = new Date(iso); if (isNaN(d)) return ""; const o = { timeZone: "America/Argentina/Buenos_Aires" };
    return d.toLocaleDateString("es-AR", { ...o, weekday: "long", day: "numeric", month: "numeric" }) + " a las " + d.toLocaleTimeString("es-AR", { ...o, hour: "2-digit", minute: "2-digit", hour12: false }) + " hs"; };
  // en un set del Especial la bebida y el mochi pueden ser del Especial; sin bebida fija (se elige), se compara con la más barata del drop
  const setParts = (s) => {
    const espDirty = s.categoria === "especial" ? on(ESP).filter((x) => fmt(x) === "dirty" && Number(x.precios["12 oz"]) > 0) : [];
    const b = [...DIRTY, ...espDirty].find((x) => x.id === s.bebida) || (s.bebida ? null : espDirty.sort((x, y) => x.precios["12 oz"] - y.precios["12 oz"])[0]);
    return { b, m: [...MOCHIS, ...ESP].find((x) => x.id === s.mochi) };
  };
  const suelto = (s, sz) => { const { b, m } = setParts(s); return (b ? Number(b.precios[sz]) : 0) + (m ? Number(m.precio) : 0); };
  const descOf = (p) => { if (p.categoria !== "set" && !(p.categoria === "especial" && fmt(p) === "set" && p.bebida && !p.desc)) return p.desc; const { b, m } = setParts(p); return (b ? b.nombre : "Bebida") + " + mochi " + (m ? m.nombre.toLowerCase() : ""); };

  /* ---------- Setto Club: helpers ---------- */
  const club = () => S.club || {};
  const clubOn = () => club().activo !== false && (club().sellos_por_pedido ?? 1) > 0;
  const spp = () => club().sellos_por_pedido ?? 1;
  const sellosTxt = (n) => n + (n === 1 ? " sello" : " sellos");
  /* regalo de cada pedido (Panel → Setto Club) y maquinita (Panel → Maquinita) */
  const regaloOn = () => club().regalo !== false && club().regalo !== "";
  const maqOn = () => (S.maquinita || {}).activo !== false;
  let cardCache = null; // {tel, data}
  async function loadCard(force) {
    const tel = API.normPhone(form.tel); if (!tel || !clubOn()) return null;
    if (!force && cardCache && cardCache.tel === tel) return cardCache.data;
    try { const d = await API.getCard(tel); cardCache = { tel, data: d }; return d; } catch (_) { return null; }
  }
  function premioTxt() {
    const c = club(), sets = c.premio_set === false ? [] : on(SETS).map((s) => s.nombre.replace(/ Set$/, ""));
    const d = c.premio_descuento ?? 35, tope = Number(c.premio_tope) || 0, op = [];
    if (sets.length) op.push(`un set de regalo (${sets.length > 1 ? sets.slice(0, -1).join(", ") + " o " + sets.slice(-1) : sets[0]}, en 12 oz)`);
    if (d > 0) op.push(`${d}% off en ese pedido${tope > 0 ? ` (hasta ${money(tope)})` : ""}`);
    if (op.length) return op.join(" o ");
    return c.premio && c.premio !== "Premio a definir" ? lcFirst(c.premio) : "tu premio";
  }
  function completes() {
    if (!clubOn()) return false;
    const c = cardCache && cardCache.tel === API.normPhone(form.tel) ? cardCache.data : null;
    return !!c && c.sellos + spp() >= (club().meta || 8) && total() >= (Number(club().minimo) || 0);
  }
  const premioDesc = () => club().premio_descuento ?? 35;
  function premioOff() {
    if (form.premio !== "descuento") return 0;
    let off = Math.round((total() * premioDesc()) / 100 / 10) * 10; const tope = Number(club().premio_tope) || 0;
    return tope > 0 ? Math.min(off, tope) : off;
  }
  function premioPicker() {
    if (!completes()) return "";
    const sets = club().premio_set === false ? [] : on(SETS).filter((s) => !s.agotado && !sinStock(s));
    const opts = sets.map((s) => `<button data-premio="set:${esc(s.id)}" aria-pressed="${form.premio === "set:" + s.id}">${esc(s.nombre)} de regalo</button>`);
    if (premioDesc() > 0) opts.push(`<button data-premio="descuento" aria-pressed="${form.premio === "descuento"}">${premioDesc()}% off en este pedido${Number(club().premio_tope) > 0 ? ` (hasta ${money(club().premio_tope)})` : ""}</button>`);
    return `<div class="f premio-pick"><span>🎁 ¡Este pedido completa tu tarjeta! Elegí tu premio</span><div class="chips">${opts.join("")}</div>${sets.length ? '<span class="hintf">El set de regalo va en 12 oz.</span>' : ""}</div>`;
  }
  // fichas de la maquinita que suma este pedido (Panel → Maquinita → Fichas por cada compra)
  const fichasCompra = () => (maqOn() ? Math.max(0, Math.min(50, Math.round((S.maquinita || {}).fichas_compra ?? 5))) : 0);
  function clubLine(corto) { // corto: en Entrega va en una línea para dejarle lugar al formulario
    const fc = fichasCompra(), fTxt = fc ? (corto ? ` · <b>+${fc} fichas</b> maquinita` : ` Y suma <b>${fc} fichas</b> para la maquinita.`) : "";
    if (!clubOn()) return fc ? `<div class="clubline"><img src="img/sm/mochito-run.webp" alt=""><div>Este pedido suma <b>${fc} fichas</b> para la maquinita.</div></div>` : "";
    const min = Number(club().minimo) || 0;
    if (min > 0 && total() < min) return `<div class="clubline"><img src="img/sm/mochito-run.webp" alt=""><div>Sumá <b>${money(min - total())}</b> más y sumás ${sellosTxt(spp())} del Club.${fTxt}</div></div>`;
    const n = spp(), meta = club().meta || 8;
    const c = cardCache && cardCache.tel === API.normPhone(form.tel) ? cardCache.data : null;
    let txt, pct = null;
    if (c && c.existe) {
      const after = c.sellos + n;
      pct = Math.min(100, Math.round((after / meta) * 100));
      txt = after >= meta ? (form.premio ? `<b>¡Completás tu tarjeta!</b> Premio: ${esc(form.premio === "descuento" ? premioDesc() + "% off" : ((SETS.find((x) => "set:" + x.id === form.premio) || {}).nombre || "set") + " de regalo")}.` : `<b>¡Completás tu tarjeta!</b> Elegí tu premio al seguir.`)
        : `Con este pedido llegás a <b>${after} de ${meta}</b> sellos. Te ${meta - after === 1 ? "falta 1" : "faltan " + (meta - after)} para tu premio.`;
    } else {
      txt = corto ? `Suma <b>+${sellosTxt(n)}</b> Setto Club` : `Este pedido tiene beneficios: suma <b>${sellosTxt(n)}</b> del Setto Club. Con ${meta} sellos tenés premio.`;
    }
    txt += fTxt;
    return `<div class="clubline${corto ? " corta" : ""}"><img src="img/sm/mochito-run.webp" alt=""><div style="flex:1">${txt}${pct !== null ? `<div class="clubbar"><i style="width:${pct}%"></i></div>` : ""}</div></div>`;
  }

  /* ---------- carrito ---------- */
  let cart = [];
  try { cart = JSON.parse(localStorage.getItem("setto-cart") || "[]"); } catch (e) { cart = []; }
  const save = () => { try { localStorage.setItem("setto-cart", JSON.stringify(cart)); } catch (e) {} };
  const total = () => cart.reduce((s, c) => s + c.precio * c.qty, 0);
  const units = () => cart.reduce((s, c) => s + c.qty, 0);
  const pers = () => S.personalizacion || {};
  const leches = () => (pers().activo === false ? [] : pers().leches || []);
  const sinOpts = () => (pers().activo === false ? [] : pers().sin || []);
  const persOn = (p) => bebida(p) && (leches().length > 0 || sinOpts().length > 0);
  const lechePrecio = (n) => { const l = leches().find((x) => x.nombre === n); return l ? Number(l.precio) || 0 : 0; };
  const detalleOf = (leche, sin, beb = "") => [beb && find(beb) ? "Bebida: " + find(beb).nombre.trim() : "", leche && (lechePrecio(leche) > 0 || leche !== (leches()[0] || {}).nombre) ? leche : "", ...(sin || [])].filter(Boolean).join(" · ");
  // set del Especial sin bebida fija: el cliente elige una de las dirty del drop
  const bebOpts = (p) => (p && p.categoria === "especial" && fmt(p) === "set" && !p.bebida ? on(ESP).filter((x) => fmt(x) === "dirty" && !x.agotado && Number(x.precios["12 oz"]) > 0) : []);
  const eligeBeb = (p) => bebOpts(p).length > 0;
  function syncCart() { // si cambió la carta, actualiza precios y saca lo que ya no existe
    cart = cart.filter((c) => {
      const p = find(c.id); if (!p || p.activo === false || (p.categoria === "especial" && !espOpen())) return false; const pr = priceOf(p, c.size); if (!(pr > 0)) return false;
      if (persOn(p)) {
        if (c.leche && !leches().some((l) => l.nombre === c.leche)) c.leche = (leches()[0] || {}).nombre || "";
        c.sin = (c.sin || []).filter((x) => sinOpts().includes(x));
      } else { c.leche = ""; c.sin = []; }
      if (!eligeBeb(p)) c.beb = ""; else if (!bebOpts(p).some((x) => x.id === c.beb)) return false;
      if (esPromo(p)) { // la box se arma de nuevo si cambió la cantidad o se fue algún sabor
        const ok = promoSabores().map((m) => m.id);
        if (!Array.isArray(c.mochis) || c.mochis.length !== promoCant(p) || !c.mochis.every((id) => ok.includes(id))) return false;
      } else delete c.mochis;
      c.precio = pr + lechePrecio(c.leche); c.detalle = esPromo(p) ? promoDet(c.mochis) : detalleOf(c.leche, c.sin, c.beb); c.nombre = nameOf(p); return true;
    });
    save();
  }
  /* Pixel de Meta (js/pixel.js): solo IDs de producto, cantidades y montos */
  const px = (name, data) => { if (window.SettoPixel) window.SettoPixel.track(name, data); };
  const pxCarrito = () => ({ content_type: "product", content_ids: [...new Set(cart.map((c) => c.id))], contents: cart.map((c) => ({ id: c.id, quantity: c.qty, item_price: c.precio })), num_items: units() });
  function addItem(p, sz, qty = 1, leche = "", sin = [], beb = "", mochis = []) {
    if (eligeBeb(p) && !bebOpts(p).some((x) => x.id === beb)) { if (!sheetState || sheetState.p !== p) openSheet(p.id); toast("Elegí la bebida del set"); return false; }
    if (esPromo(p) && (mochis || []).length !== promoCant(p)) { if (!sheetState || sheetState.p !== p) openSheet(p.id); toast(`Elegí los ${promoCant(p)} mochis de la box`); return false; }
    if (!eligeBeb(p)) beb = "";
    mochis = esPromo(p) ? [...mochis].sort((a, b) => MOCHIS.findIndex((m) => m.id === a) - MOCHIS.findIndex((m) => m.id === b)) : [];
    const fr = esPromo(p) ? frenoBox(mochis, qty) : frenoStock(p, qty); if (fr) { toast(fr); return false; }
    if (!persOn(p)) { leche = ""; sin = []; }
    const key = p.id + "|" + (sz || "") + "|" + leche + "|" + sin.join(",") + "|" + beb + (mochis.length ? "|" + mochis.join(",") : "");
    const ex = cart.find((c) => c.key === key);
    if (ex) ex.qty += qty;
    else cart.push({ key, id: p.id, nombre: nameOf(p), size: sz || "", leche, sin: [...sin], beb, ...(mochis.length ? { mochis } : {}), detalle: mochis.length ? promoDet(mochis) : detalleOf(leche, sin, beb), precio: priceOf(p, sz) + lechePrecio(leche), img: p.img || "img/mochito-lie.png", qty });
    save(); renderBadge(); toast("Sumado: " + nameOf(p) + (sz ? " · " + sz : ""));
    const pu = priceOf(p, sz) + lechePrecio(leche);
    px("AddToCart", { content_type: "product", content_ids: [p.id], content_name: nameOf(p), contents: [{ id: p.id, quantity: qty, item_price: pu }], value: pu * qty });
    return true;
  }
  let toastT;
  function toast(msg) { const t = $("#toast"); t.textContent = msg; const dOn = $("#drawer").classList.contains("on"), df = $("#dFoot"); t.style.bottom = dOn && df && df.offsetHeight ? Math.round(innerHeight - df.getBoundingClientRect().top + 10) + "px" : ""; t.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), 2000); }

  /* ---------- render ---------- */
  /* ---------- hero con slides (se edita en Panel → Ajustes) ---------- */
  const HERO_DEF = [
    { img: "img/set-sakura.webp", titulo: "Asian Inspired Cafe", texto: "Dirty lattes y mochis en Mar del Plata.", ajuste: "recorte" },
    { img: "img/set-yoru.webp", titulo: "Un set distinto cada día", texto: "Una bebida y un mochi que van juntos.", ajuste: "recorte" },
    { img: "img/mochi-sakura.webp", titulo: "Mochis rellenos", texto: "Masa suave por fuera, crema por dentro.", ajuste: "recorte" },
  ];
  // Botones de cada slide (Panel → Ajustes → Portada). Las slides viejas sin "botones" usan los de siempre.
  const heroBotones = (x) => Array.isArray(x.botones) ? x.botones.filter((b) => b && b.texto)
    : x.tipo === "media" ? (x.boton ? [{ texto: x.boton, link: x.link || "#sets", estilo: "principal" }] : [])
    : [{ texto: "Armar mi pedido", link: "#sets", estilo: "principal" }, { texto: "Pedir por apps", link: "#apps", estilo: "secundario" }];
  let heroI = 0, heroT = null, HS = [], heroPausa = false;
  const RMH = matchMedia("(prefers-reduced-motion: reduce)").matches;
  function renderHero() {
    const h = S.hero || {}; HS = (h.slides || []).filter((x) => x && (x.img || x.img_m || x.video || x.titulo)); if (!HS.length) HS = HERO_DEF;
    const MOB = matchMedia("(max-width: 820px)").matches, todoMedia = HS.every((x) => x.tipo === "media");
    $("#heroSlides").classList.toggle("all-media", todoMedia);
    // solo la primera foto se pide enseguida; las demás esperan a que esté (heroResto), así no le sacan velocidad
    const W = window.innerWidth; // igual que la precarga del <head>, así no se baja dos veces
    const pic = (x, i, alt, style = "") => { const d = i ? "data-" : ""; return `<picture>${x.img_m ? `<source media="(max-width: 820px)" ${d}srcset="${esc(IMG(x.img_m, W))}">` : ""}<img ${d}src="${esc(IMG(x.img || x.img_m || "img/mochito-lie.png", W))}" alt="${alt}" ${i ? 'decoding="async"' : 'fetchpriority="high"'}${style}></picture>`; };
    // un solo botón, chico y dentro de la slide (el primero de los que se cargan en el panel)
    const cta = (x) => { const b = heroBotones(x)[0]; return b ? `<a class="btn hcta ${b.estilo === "secundario" ? "ghost" : "solid"}" href="${esc(b.link || "#sets")}">${esc(b.texto)}</a>` : ""; };
    // vuelta sin fin (como Crumbl): una copia de todas las slides a cada lado; al quedar sobre una copia saltamos a la real
    const card = (x, i, clon) => {
      const cl = clon ? ' clon" aria-hidden="true" inert data-clon="1' : "", h1 = i === 0 && !clon;
      if (x.tipo === "media") {
        const vid = MOB ? x.video_m || x.video : x.video || x.video_m, poster = MOB ? x.img_m || x.img : x.img || x.img_m, alt = esc(x.alt || "Setto");
        const media = vid ? `<video muted loop playsinline preload="${i ? "none" : "metadata"}" ${poster ? `poster="${esc(IMG(poster, W))}"` : ""} data-src="${esc(vid)}" aria-label="${alt}"></video>` : pic(x, i, alt);
        return `<article class="hcard media${cl}" aria-roledescription="slide" aria-label="${i + 1} de ${HS.length}" data-hi="${i}">${h1 ? `<h1 class="sr-only">${esc(x.alt || "Setto · Asian Inspired Cafe en Mar del Plata")}</h1>` : ""}<div class="hmedia">${media}</div>${cta(x) ? `<div class="h2txt">${cta(x)}</div>` : ""}</article>`;
      }
      // sin título ni texto (se borran desde el panel) la foto ocupa toda la slide y queda solo el botón
      const foto = x.ajuste === "foto", T = h1 ? "h1" : "h2", tit = (x.titulo || "").trim(), txt = (x.texto || "").trim();
      return `<article class="hcard ${foto ? "foto" : "recorte"}${tit || txt ? "" : " limpia"}${cl}" aria-roledescription="slide" aria-label="${i + 1} de ${HS.length}" data-hi="${i}">
        ${!tit && h1 ? `<h1 class="sr-only">${esc(x.alt || "Setto · Asian Inspired Cafe en Mar del Plata")}</h1>` : ""}
        <div class="hmedia">${pic(x, i, esc(x.alt || tit || "Setto"), ` style="object-position:center ${esc({ arriba: "top", abajo: "bottom" }[x.pos] || "center")}"`)}</div>
        <div class="h2txt">
          ${tit ? `<${T} class="ht">${esc(tit)}</${T}>` : ""}
          ${txt ? `<p class="lead">${esc(txt)}</p>` : ""}
          ${cta(x)}
        </div></article>`;
    };
    const reales = HS.map((x, i) => card(x, i, false)).join(""), copias = HS.length > 1 ? HS.map((x, i) => card(x, i, true)).join("") : "";
    $("#heroSlides").innerHTML = copias + reales + copias;
    document.querySelector(".hnav").hidden = HS.length < 2;
    // portada sin texto en las fotos (lo normal en prod): un solo texto fijo de marca encima, con el precio del mochi
    const sinTxt = HS.every((x) => x.tipo === "media" || !((x.titulo || "").trim() || (x.texto || "").trim()));
    $("#heroBox").classList.toggle("concap", sinTxt); $("#heroCap").hidden = !sinTxt; heroPrecio();
    heroI = 0; heroIr(0, false); heroAuto();
    const f = document.querySelector('#heroSlides .hcard[data-hi="0"]:not(.clon) img');
    if (!f || f.complete) heroResto(); else { f.addEventListener("load", heroResto, { once: true }); f.addEventListener("error", heroResto, { once: true }); setTimeout(heroResto, 4000); }
  }
  function heroPrecio() {
    const el = $("#heroPrecio"); if (!el) return;
    const m = mochiRef(); el.hidden = !m; if (m) el.textContent = `Mochis desde ${money(m)}`;
  }
  function heroResto() {
    document.querySelectorAll("#heroSlides [data-srcset]").forEach((el) => { el.srcset = el.dataset.srcset; el.removeAttribute("data-srcset"); });
    document.querySelectorAll("#heroSlides img[data-src]").forEach((el) => { el.src = el.dataset.src; el.removeAttribute("data-src"); });
  }
  const heroCards = () => Array.from(document.querySelectorAll("#heroSlides .hcard:not(.clon)"));
  const heroPad = (tr) => parseFloat(getComputedStyle(tr).scrollPaddingLeft) || 0;
  function heroIr(i, smooth = true) {
    const cs = heroCards(), n = cs.length; if (!n) return;
    const tr = $("#heroSlides"), todas = Array.from(tr.querySelectorAll(".hcard"));
    // pasando la última vamos a la copia de la primera (y al revés), así sigue para el mismo lado
    const dest = n > 1 && i >= n ? todas[2 * n] : n > 1 && i < 0 ? todas[n - 1] : cs[(i + n) % n];
    heroI = (i + n) % n;
    tr.scrollTo({ left: dest.offsetLeft - heroPad(tr), behavior: smooth && !RMH ? "smooth" : "auto" });
    heroMarcar();
  }
  function heroMarcar() {
    heroCards().forEach((c, k) => {
      c.classList.toggle("on", k === heroI);
      const a = c.querySelector(".hcta"); if (a) a.tabIndex = k === heroI ? 0 : -1; // con Tab solo se llega al botón de la slide que se ve
      const v = c.querySelector("video"); if (!v) return;
      if (k === heroI && !heroPausa && !RMH) { if (!v.src) v.src = v.dataset.src; const pr = v.play(); if (pr && pr.catch) pr.catch(() => {}); }
      else v.pause();
    });
  }
  // Auto avance: un temporizador por slide que arranca de cero cada vez que cambia la slide (sola o a mano).
  // Si la persona interactúa, la próxima espera es más larga; con el mouse sobre la barra o el foco de teclado adentro, se frena.
  const heroMs = () => Math.max(3, Number((S.hero || {}).intervalo) || 5) * 1000;
  let heroQuieto = 0; // 1 = mouse sobre la barra, 2 = foco de teclado adentro
  function heroAuto(ms = heroMs()) {
    clearTimeout(heroT); if (HS.length < 2 || RMH || heroPausa || heroQuieto || document.hidden) return;
    heroT = setTimeout(() => { heroIr(heroI + 1); heroAuto(); }, ms);
  }
  const heroEspera = () => heroAuto(Math.max(heroMs() * 2, 7000));  // después de tocar, le damos más tiempo
  document.addEventListener("visibilitychange", () => heroAuto());
  document.addEventListener("click", (e) => {
    if (e.target.closest("#heroPrev")) { heroIr(heroI - 1); heroEspera(); }
    if (e.target.closest("#heroNext")) { heroIr(heroI + 1); heroEspera(); }
    const pz = e.target.closest("#heroPause");
    if (pz) { heroPausa = !heroPausa; pz.setAttribute("aria-pressed", String(heroPausa)); pz.setAttribute("aria-label", heroPausa ? "Reproducir" : "Pausar"); heroMarcar(); heroAuto(); }
  });
  (function heroScroll() {
    const tr = document.getElementById("heroSlides"), sec = document.querySelector(".hero2"); if (!tr || !sec) return; let t = null;
    tr.addEventListener("scroll", () => {
      clearTimeout(t); t = setTimeout(() => {
        const pad = heroPad(tr); let cerca = null, bd = 1e9;
        tr.querySelectorAll(".hcard").forEach((c) => { const dd = Math.abs(c.offsetLeft - pad - tr.scrollLeft); if (dd < bd) { bd = dd; cerca = c; } });
        if (!cerca) return;
        const best = +cerca.dataset.hi;
        if (cerca.dataset.clon) tr.scrollTo({ left: heroCards()[best].offsetLeft - pad, behavior: "auto" }); // salto invisible a la slide real
        if (best !== heroI) { heroI = best; heroMarcar(); heroEspera(); } // la cambió con el dedo
      }, 80);
    }, { passive: true });
    // tocar la portada (o los botones) reinicia la espera, así no cambia debajo del dedo
    sec.addEventListener("pointerdown", heroEspera, { passive: true });
    // con el mouse sobre el botón o los controles se frena (sobre las fotos sigue, si no parecería trabado)
    const quieto = (on) => (e) => { if (e.pointerType !== "mouse" || !e.target.closest(".hnav,.hcta")) return; if (on) heroQuieto |= 1; else heroQuieto &= ~1; heroAuto(); };
    sec.addEventListener("pointerover", quieto(true)); sec.addEventListener("pointerout", quieto(false));
    sec.addEventListener("focusin", (e) => { if (e.target.matches(":focus-visible")) { heroQuieto |= 2; heroAuto(); } });
    sec.addEventListener("focusout", (e) => { if (!sec.contains(e.relatedTarget)) { heroQuieto &= ~2; heroAuto(); } });
  })();

  /* ---------- Ubicación (Panel → Ajustes → Ubicación) ---------- */
  function renderUbicacion() {
    const u = S.ubicacion || {}, sec = $("#ubicacion"); if (!sec) return;
    const q = (u.mapa || "").trim(); sec.hidden = !(u.activo && q);
    document.querySelectorAll("[data-navubi]").forEach((a) => (a.hidden = sec.hidden)); // link del menú: solo si la sección se ve
    if (sec.hidden) return;
    $("#t-ubi").textContent = u.titulo || "Nuestro local";
    $("#ubiTexto").textContent = u.texto || ""; $("#ubiTexto").hidden = !u.texto;
    const href = mapsUrl(q), map = $("#ubiMap"), link = $("#ubiMapLink"), cap = (u.captura || "").trim();
    $("#ubiLink").href = href; link.href = href;
    // mapa de Google; si en el panel subieron una captura, va la captura (respaldo por si el mapa se ve mal)
    map.hidden = !!cap; link.hidden = !cap;
    if (cap) { const img = $("#ubiImg"), src = IMG(cap, 1200); if (img.getAttribute("src") !== src) img.setAttribute("src", src); return; }
    const src = `https://maps.google.com/maps?q=${encodeURIComponent(conCiudad(q))}&z=${Math.max(12, Math.min(18, +u.zoom || 15))}&hl=es&output=embed`;
    if (map.getAttribute("src") !== src) map.setAttribute("src", src);
  }
  // si la búsqueda no dice la ciudad, Google puede caer en otra (pasó con Tucumán)
  const conCiudad = (q) => (/mar del plata/i.test(q) ? q : q + ", Mar del Plata, Buenos Aires");
  function mapsUrl(q) { return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(conCiudad(q))}`; }

  // dónde se retira: sale de Panel → Ajustes → Ubicación; si el mapa está apagado no se muestra nada
  function retiroDondeHtml() {
    const u = S.ubicacion || {}, q = (u.mapa || "").trim(); if (!(u.activo && q)) return "";
    return `<div class="ret-donde"><span aria-hidden="true">📍</span><div><b>Dónde retirás</b><p>${esc(u.texto || q)}</p><a href="${mapsUrl(q)}" target="_blank" rel="noopener">Ver en Google Maps</a></div></div>`;
  }

  /* ---------- Stickers para WhatsApp (Panel → Ajustes → Stickers). El pack vive en Sticker.ly:
     WhatsApp no deja instalar packs desde una web, solo desde una app. ---------- */
  const STK_DEF = ["01_fantasma", "02_calabaza", "03_diablito", "04_bruja", "05_latte", "06_gatito", "07_momia", "08_durmiendo", "09_fantasmita"].map((n) => `img/stickers/halloween/${n}.webp`);
  function renderStickers() {
    const k = S.stickers || {}, sec = $("#stickers"); if (!sec) return;
    const listo = document.body.dataset.page === "listo"; // ya compró: se presenta como regalo por la compra
    // ?stickers en la URL = vista previa (se ve aunque falte el link o no esté activado)
    const link = (k.link || "").trim(), ok = k.activo && /^https:\/\//.test(link), prev = new URLSearchParams(location.search).has("stickers");
    sec.hidden = !(ok || prev); const g = $("#lsGift"); if (g) g.hidden = sec.hidden; if (sec.hidden) return;
    if (prev && !listo && !sec.dataset.fui) { sec.dataset.fui = "1"; setTimeout(() => sec.scrollIntoView({ block: "start" }), 600); }
    $("#stkEye").textContent = listo ? "Tu regalo" : "Para WhatsApp";
    $("#t-stk").textContent = listo ? "Un regalo por tu compra" : (k.titulo || "Stickers de Mochito");
    $("#stkTexto").textContent = listo ? "Gracias por elegirnos. Llevate a Mochito a tus chats: es un pack de stickers para WhatsApp." : (k.texto || "Llevate a Mochito a tus chats. Son gratis.");
    if (link) $("#stkBtn").href = link; else { $("#stkBtn").removeAttribute("href"); $("#stkBtn").textContent = "Falta el link de Sticker.ly"; }
    const grid = $("#stkGrid");
    if (!grid.dataset.ok) { grid.innerHTML = STK_DEF.map((s) => `<img src="${s}" alt="" width="512" height="512" loading="lazy" decoding="async">`).join(""); grid.dataset.ok = "1"; }
    sec.classList.toggle("desk", !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent));
  }

  /* ---------- ¿Qué es un mochi? (se edita en Panel → Ajustes) ---------- */
  const MQ_DEF = {
    activo: true,
    texto: "Un bocado de origen japonés: masa suave y elástica por fuera, relleno cremoso por dentro.",
    puntos: ["La masa | harina de arroz glutinoso y leche.", "El relleno | crema y un corazón de sabor: frutilla, chocolate, oreo y más.", "La textura | suave y elástica por fuera, cremosa por dentro."],
    img: "", ajuste: "recorte",
  };
  function renderQueEs() {
    const m = { ...MQ_DEF, ...(S.mochi_info || {}) }; const sec = $("#quees");
    sec.hidden = m.activo === false; if (sec.hidden) return;
    if (m.titulo) $("#t-quees").textContent = m.titulo;
    $("#mqText").textContent = m.texto || ""; $("#mqText").hidden = !m.texto;
    $("#mqList").innerHTML = (m.puntos || []).filter(Boolean).map((p) => { const [a, ...b] = String(p).split("|"); return b.length ? `<li><span><b>${esc(a.trim())}:</b> ${esc(b.join("|").trim())}</span></li>` : `<li><span>${esc(a.trim())}</span></li>`; }).join("");
    const img = $("#mqImg"); if (m.img) { img.src = m.img; img.classList.toggle("foto", m.ajuste === "foto"); }
  }
  document.addEventListener("click", (e) => { if (e.target.closest("[data-gomochi]")) { tab = "mochi"; renderCarta(); } });

  /* ---------- decoración de temporada (Panel → Ajustes) ---------- */
  const BAT = '<svg viewBox="0 0 64 28" aria-hidden="true"><path d="M32 9c1.6-3 3.2-4 4.4-4-.6 1.4-.6 2.6 0 3.6 3-3.6 8.6-5.4 14.6-4.2-2.2 1.2-3.4 3-3.4 5 3-1.2 7.6-.6 11.4 2.6-3.4.2-6 1.6-7.4 4-2.6-1.8-6.4-2-9.6-.4-2 1-3.4 3.2-4 6.4-1.2-2.6-3.2-4-6-4s-4.8 1.4-6 4c-.6-3.2-2-5.4-4-6.4-3.2-1.6-7-1.4-9.6.4-1.4-2.4-4-3.8-7.4-4 3.8-3.2 8.4-3.8 11.4-2.6 0-2-1.2-3.8-3.4-5 6-1.2 11.6.6 14.6 4.2.6-1 .6-2.2 0-3.6 1.2 0 2.8 1 4.4 4z" fill="currentColor"/></svg>';
  const PUMPKIN = '<svg viewBox="0 0 64 60" aria-hidden="true"><path d="M30 10c0-5 3-8 7-9-2 3-2 6-1 9" fill="none" stroke="#3f5b2f" stroke-width="4" stroke-linecap="round"/><ellipse cx="20" cy="36" rx="14" ry="20" fill="#e8742a"/><ellipse cx="44" cy="36" rx="14" ry="20" fill="#e8742a"/><ellipse cx="32" cy="36" rx="13" ry="21" fill="#f08c3e"/><path d="M24 33l4-5 4 5zm8 0l4-5 4 5zm-9 10c3 3 6 4 9 4s6-1 9-4l-3 1-2-2-2 2-2-2-2 2-2-2-2 2z" fill="#3a2410"/></svg>';
  const WEB = '<svg viewBox="0 0 100 100" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M0 0L100 100M0 0L50 100M0 0L100 50M0 0L0 100M0 0L100 0"/><path d="M0 22Q12 14 22 0M0 44Q26 30 44 0M0 68Q40 46 68 0M0 92Q55 62 92 0"/></svg>';
  function renderTema() {
    const t = S.tema || {}, hw = t.nombre === "halloween";
    document.body.classList.toggle("t-halloween", hw);
    document.querySelectorAll(".deco").forEach((d) => d.remove());
    if (!hw) return;
    const box = $("#heroBox");
    if (box) box.insertAdjacentHTML("beforeend", `<span class="deco deco-web">${WEB}</span><span class="deco deco-bat b1">${BAT}</span><span class="deco deco-bat b2">${BAT}</span><span class="deco deco-bat b3">${BAT}</span><span class="deco deco-pk">${PUMPKIN}</span>`);
  }


  /* ---------- Franjas: las apagadas en Ajustes no se ofrecen; cerrar una franja desde el panel vale solo ese día ---------- */
  function fechaKey(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
  function hhmm(s) { const [h, m] = s.split(":").map(Number); return h * 60 + m; }
  function franjasDia(day) { // [{ a, b, estado: "abierta" | "cerrada" }]; vacío si ese día no se atiende
    const r = S.retiro || {}; if (!(r.dias || []).includes(day.getDay())) return [];
    const off = r.apagadas || [], k = fechaKey(day);
    return (r.rangos || []).filter(([a, b]) => !off.includes(a + "-" + b)).map(([a, b]) => ({
      a, b, estado: (r.cierres || []).some((x) => x.fecha === k && x.franja === a + "-" + b && x.motivo === "cerrada") ? "cerrada" : "abierta",
    }));
  }
  const franjaTxt = (f) => `de ${f.a.replace(":00", "")} a ${f.b.replace(":00", "")}`;

  /* ---------- Abierto / cerrado ahora (sale de los horarios de retiro) ---------- */
  function renderAbierto() {
    const el = $("#abierto"); if (!el) return;
    const now = new Date(), mins = now.getHours() * 60 + now.getMinutes();
    const f = franjasDia(now).find((x) => mins >= hhmm(x.a) && mins < hhmm(x.b)), st = f ? f.estado : "cerrada";
    el.classList.toggle("open", st === "abierta"); el.classList.toggle("closed", st !== "abierta");
    el.innerHTML = st === "abierta" ? "<i></i>Abierto ahora" : "<i></i>Cerrado ahora";
  }
  setInterval(() => { try { renderAbierto(); } catch (_) {} }, 60000);

  /* ---------- Gift cards ---------- */
  const GD = {
    cumple: { nombre: "Cumpleaños", desc: "Regalá algo especial y único a esa persona especial y única en su cumple.", tit: "¡Feliz cumple!", bg: "#f8a29a", fg: "#1f1c18", img: "img/mochito-cup.png", pat: "radial-gradient(circle,#fffdf8 2px,transparent 3px)", psz: "26px" },
    gracias: { nombre: "Gracias", desc: "Para agradecer con algo rico, sin vueltas.", tit: "Gracias", bg: "#296A67", fg: "#fffdf8", img: "img/mochito-run.png", pat: "radial-gradient(circle,rgba(255,253,248,.35) 1.5px,transparent 2.5px)", psz: "22px" },
    tequiero: { nombre: "Te quiero", desc: "Un mimo dulce para esa persona que te importa.", tit: "Te quiero", bg: "#f6c9d0", fg: "#1f1c18", img: "img/mochito-lie.png", pat: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20'%3E%3Cpath d='M10 16s-6-3.6-6-7.4C4 6.6 5.4 5.5 7 5.5c1.3 0 2.3.8 3 1.8.7-1 1.7-1.8 3-1.8 1.6 0 3 1.1 3 3.1C16 12.4 10 16 10 16z' fill='%23fffdf8'/%3E%3C/svg%3E\")", psz: "30px" },
    felicitaciones: { nombre: "Felicitaciones", desc: "Para festejar sus logros como se merecen.", tit: "¡Felicitaciones!", bg: "#f1e4ca", fg: "#296A67", img: "img/mochito-run.png", pat: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20'%3E%3Cpath d='M10 3l1.8 4.6L16.5 8l-3.6 3 1.1 4.8L10 13.3 6 15.8 7.1 11 3.5 8l4.7-.4z' fill='%23f8a29a'/%3E%3C/svg%3E\")", psz: "34px" },
    porquesi: { nombre: "Porque sí", desc: "No hace falta una excusa para darse un gusto.", tit: "Porque sí", bg: "#fffdf8", fg: "#1f1c18", img: "img/mochito-cup.png", pat: "radial-gradient(circle,#f8a29a 2px,transparent 3px)", psz: "30px" },
    halloween: { nombre: "Halloween", desc: "Un susto dulce para regalar en Halloween.", tit: "Boo!", bg: "#2b2035", fg: "#ffb27a", img: "img/mochito-lie.png", pat: "radial-gradient(circle,rgba(232,116,42,.35) 1.5px,transparent 2.5px)", psz: "24px", bats: true },
  };
  const gcfg = () => S.giftcards || {};
  // diseños: los de base (dibujados) + los que suban con imagen desde el panel
  const gitems = () => (gcfg().items && gcfg().items.length ? gcfg().items : (gcfg().disenos || Object.keys(GD)).map((id) => ({ id, nombre: (GD[id] || {}).nombre, activo: true })));
  const gitem = (k) => gitems().find((x) => x.id === k) || { id: k, nombre: (GD[k] || {}).nombre || "Gift card" };
  const gdis = () => gitems().filter((x) => x.activo !== false && (x.img || GD[x.id])).map((x) => x.id);
  const gnombre = (k) => gitem(k).nombre || (GD[k] || {}).nombre || "Gift card";
  const gdesc = (k) => { const it = gitem(k); return it.desc != null && it.desc !== "" ? it.desc : (GD[k] || {}).desc || ""; };
  function gcardHtml(k, monto, tag = "div", attrs = "") {
    const it = gitem(k);
    if (it.img) return `<${tag} class="gcard gimg" ${attrs}><img class="g-img" src="${esc(IMG(it.img, 400))}" alt="Gift card ${esc(gnombre(k))}"><span class="g-logo"><img src="img/logo.svg" alt="Setto"></span><span class="g-bot"><span class="g-amt num">${monto ? money(monto) : esc(gnombre(k))}</span></span></${tag}>`;
    const d = GD[k] || GD.porquesi;
    return `<${tag} class="gcard" style="--gbg:${d.bg};--gfg:${d.fg};--gpat:${d.pat};--gpsz:${d.psz}" ${attrs}>
      <span class="g-logo"><img src="img/logo.svg" alt="Setto"></span>
      ${d.bats ? `<span class="g-bat" style="top:16px;right:22px">${BAT}</span><span class="g-bat" style="top:44px;right:64px;width:20px">${BAT}</span>` : ""}
      <span class="g-tit">${esc(d.tit)}</span>
      <span class="g-bot"><span class="g-amt num">${monto ? money(monto) : "Gift card"}</span></span>
      <img class="g-mito" src="${IMG(d.img, 120)}" alt=""></${tag}>`;
  }
  function renderGift() {
    const gc = $("#lsGc"); if (gc) gc.hidden = gcfg().activo === false;
    const sec = $("#regalo"); if (!sec) return;
    sec.hidden = gcfg().activo === false; if (sec.hidden) return;
    $("#gcGrid").innerHTML = gdis().map((k) => `<div class="gc-item">${gcardHtml(k, 0, "button", `data-gcpick="${k}" aria-label="Gift card ${esc(gnombre(k))}"`)}
      ${gdesc(k) ? `<p class="gc-txt">${esc(gdesc(k))}</p>` : ""}</div>`).join("");
  }
  const GB = { dis: "cumple", monto: 0, otro: "", de: "", para: "", msg: "", tel: "", sending: false, done: null };
  function abrirGift(k) {
    Object.assign(GB, { dis: k || gdis()[0], monto: (gcfg().montos || [15000])[1] || (gcfg().montos || [15000])[0], otro: "", done: null, tel: GB.tel || form.tel || "" });
    $("#gcBuy").hidden = false; document.body.style.overflow = "hidden"; dibujarGift();
  }
  function cerrarGift() { $("#gcBuy").hidden = true; document.body.style.overflow = ""; }
  const gbMonto = () => (GB.monto === "otro" ? Math.round(Number(String(GB.otro).replace(/\D/g, "")) || 0) : GB.monto);
  function dibujarGift() {
    const b = $("#gbBody");
    if (GB.done) {
      b.innerHTML = `<div class="gb-ok">${gcardHtml(GB.dis, GB.done.monto)}<b style="font-size:1.2rem">¡Listo! Tu gift card quedó reservada</b>
        <p class="muted" style="max-width:38ch">Mandanos el mensaje por WhatsApp y coordinamos el pago por transferencia. Apenas lo confirmamos, te llega solo a ese número el link para compartirle el regalo${GB.para.trim() ? ` a ${esc(GB.para.trim())}` : ""}.</p>
        <a class="btn wa big" target="_blank" rel="noopener" href="${waLink(GB.done.msg)}">Abrir WhatsApp</a></div>`;
      return;
    }
    const montos = gcfg().montos || [10000, 15000, 20000, 30000];
    b.innerHTML = `<div class="gb-wrap"><div class="gb-prev">${gcardHtml(GB.dis, gbMonto())}<div class="gb-msg">${GB.para ? `<b>Para ${esc(GB.para)}</b>${GB.de ? ` · de ${esc(GB.de)}` : ""}<br>` : ""}<span class="muted">${esc(GB.msg) || "Tu mensaje aparece acá."}</span></div></div>
      <div class="gb-form">
        <div class="f"><span>Diseño</span><div class="gb-dis">${gdis().map((k) => `<button data-gbdis="${k}" aria-pressed="${k === GB.dis}" aria-label="${esc(gnombre(k))}">${gitem(k).img ? `<span class="mini" style="background:url('${esc(gitem(k).img)}') center/cover"></span><small class="gb-dn">${esc(gnombre(k))}</small>` : `<span class="mini" style="--gbg:${GD[k].bg};--gfg:${GD[k].fg}">${esc(gnombre(k))}</span>`}</button>`).join("")}</div></div>
        <div class="f"><span>Monto</span><div class="chips">${montos.map((m) => `<button data-gbm="${m}" aria-pressed="${GB.monto === m}">${money(m)}</button>`).join("")}<button data-gbm="otro" aria-pressed="${GB.monto === "otro"}">Otro</button></div>
          ${GB.monto === "otro" ? `<input id="gbOtro" inputmode="numeric" placeholder="Desde ${money(gcfg().minimo || 5000)}" value="${esc(GB.otro)}" style="margin-top:8px">` : ""}</div>
        <label class="f">Para<input id="gbPara" maxlength="40" value="${esc(GB.para)}" placeholder="Nombre de quien la recibe"></label>
        <label class="f">De (opcional)<input id="gbDe" maxlength="40" value="${esc(GB.de)}" placeholder="Tu nombre"></label>
        <label class="f">Mensaje (opcional)<textarea id="gbMsg" maxlength="160" placeholder="Ej: ¡Feliz cumple! Que lo disfrutes">${esc(GB.msg)}</textarea></label>
        <ol class="gb-pasos"><li><b>Primero, tu celular:</b> nos mandás un mensaje por WhatsApp y ahí coordinamos el pago por transferencia.</li><li><b>Confirmamos el pago</b> y te llega solo un link por WhatsApp.</li><li><b>Se lo compartís</b> a quien se lo regalás: con ese link ve su gift card y la usa.</li></ol>
        <label class="f">Tu celular (WhatsApp)<input id="gbTel" type="tel" inputmode="tel" value="${esc(GB.tel)}" placeholder="223 347-1277"><span class="hintf">Es el tuyo, no el de quien la recibe. Ahí te llega el link.</span></label>
        <div id="gbErr" class="err" hidden></div>
        <button class="btn wa big" id="gbSend">${GB.sending ? "Reservando…" : `Reservar ${money(gbMonto())} y pagar por WhatsApp`}</button>
      </div></div>`;
    [["gbPara", "para"], ["gbDe", "de"], ["gbMsg", "msg"], ["gbTel", "tel"], ["gbOtro", "otro"]].forEach(([id, k]) => { const el = $("#" + id); if (el) el.addEventListener("input", (e) => { GB[k] = e.target.value; const pv = $(".gb-prev"); if (pv && k !== "tel") pv.innerHTML = `${gcardHtml(GB.dis, gbMonto())}<div class="gb-msg">${GB.para ? `<b>Para ${esc(GB.para)}</b>${GB.de ? ` · de ${esc(GB.de)}` : ""}<br>` : ""}<span class="muted">${esc(GB.msg) || "Tu mensaje aparece acá."}</span></div>`; if (k === "otro") $("#gbSend").textContent = `Reservar ${money(gbMonto())} y pagar por WhatsApp`; }); });
  }
  async function comprarGift() {
    const err = $("#gbErr"), m = gbMonto(), mn = gcfg().minimo || 5000, mx = gcfg().maximo || 100000;
    const fallo = (t) => { err.hidden = false; err.textContent = t; };
    if (!(m >= mn && m <= mx)) return fallo(`El monto va de ${money(mn)} a ${money(mx)}.`);
    if (!GB.para.trim()) return fallo("Falta para quién es.");
    if (!API.normPhone(GB.tel)) return fallo("Revisá tu celular.");
    GB.sending = true; $("#gbSend").textContent = "Reservando…";
    try {
      const r = await API.createGiftcard({ diseno: GB.dis, monto: m, de: GB.de.trim(), para: GB.para.trim(), mensaje: GB.msg.trim(), phone: GB.tel });
      const msg = window.SettoMSG.render("gift_compra", { codigo: r.code, diseno: gnombre(GB.dis), monto: money(m), para: GB.para.trim(), de: GB.de.trim() }, S);
      GB.done = { code: r.code, monto: m, msg }; GB.sending = false; dibujarGift();
      const link = waLink(msg); if (matchMedia("(pointer:coarse)").matches) location.href = link; else window.open(link, "_blank", "noopener");
    } catch (e) { GB.sending = false; $("#gbSend").textContent = `Reservar ${money(m)} y pagar por WhatsApp`; fallo(e.message); }
  }
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-gcpick],[data-gbdis],[data-gbm],#gbSend,[data-gbclose],[data-gvclose],[data-gvuse],[data-gvcopy]"); if (!t) { if (e.target.id === "gcBuy") cerrarGift(); if (e.target.id === "gcView") cerrarRegalo(); return; }
    if (t.dataset.gcpick) return abrirGift(t.dataset.gcpick);
    if (t.dataset.gbdis) { GB.dis = t.dataset.gbdis; return dibujarGift(); }
    if (t.dataset.gbm) { GB.monto = t.dataset.gbm === "otro" ? "otro" : +t.dataset.gbm; dibujarGift(); if (GB.monto === "otro") $("#gbOtro").focus(); return; }
    if (t.id === "gbSend") return comprarGift();
    if (t.dataset.gbclose !== undefined) return cerrarGift();
    if (t.dataset.gvclose !== undefined) return cerrarRegalo();
    if (t.dataset.gvcopy) { try { navigator.clipboard.writeText(t.dataset.gvcopy); toast("Código copiado"); } catch (_) {} return; }
    if (t.dataset.gvuse) { usarGift(t.dataset.gvuse, +t.dataset.saldo); cerrarRegalo(); irA("#sets"); toast("Gift card guardada: se aplica al pedir"); }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { if (!$("#gcBuy").hidden) { e.preventDefault(); cerrarGift(); } if (!$("#gcView").hidden) { e.preventDefault(); cerrarRegalo(); } } });

  /* link de regalo: ?regalo=TOKEN */
  function cerrarRegalo() { $("#gcView").hidden = true; document.body.style.overflow = ""; }
  async function abrirRegalo(token) {
    let g = null; try { g = await API.giftcardByToken(token); } catch (_) {}
    const b = $("#gvBody"); $("#gcView").hidden = false; document.body.style.overflow = "hidden";
    if (!g) { b.innerHTML = '<p class="muted" style="padding:20px 0">No encontramos esta gift card.</p>'; return; }
    const activa = g.estado === "activa" || g.estado === "usada";
    b.innerHTML = `<div class="gv">${gcardHtml(g.diseno, g.monto)}
      <div class="gb-msg"><b>Para ${esc(g.para || "vos")}</b>${g.de ? ` · de ${esc(g.de)}` : ""}${g.mensaje ? `<br>${esc(g.mensaje)}` : ""}</div>
      ${activa ? `<div class="gv-code"><span class="num">${esc(g.code)}</span><button class="back" data-gvcopy="${esc(g.code)}">Copiar</button></div>
        <p style="margin:0;text-align:center"><b>Saldo: ${money(g.saldo)}</b>${g.saldo < g.monto ? ` de ${money(g.monto)}` : ""}</p>
        ${g.saldo > 0 ? `<button class="btn solid big" data-gvuse="${esc(g.code)}" data-saldo="${g.saldo}">Usarla en un pedido</button><p class="muted" style="font-size:.82rem;text-align:center;margin:0">Se descuenta del total. Si sobra, te queda para otro pedido.</p>` : '<p class="muted" style="text-align:center">Esta gift card ya se usó completa.</p>'}`
        : g.estado === "anulada" ? '<p class="muted" style="text-align:center">Esta gift card fue anulada.</p>' : '<p class="muted" style="text-align:center">Se activa cuando confirmemos el pago. Volvé a abrir este link en un rato.</p>'}</div>`;
  }
  (function regaloDesdeLink() {
    const t = new URLSearchParams(location.search).get("regalo"); if (!t || !/^[A-Za-z0-9-]{16,64}$/.test(t)) return;
    try { history.replaceState(null, "", location.pathname + (PAGE !== "home" ? "?p=" + PURL : "") + location.hash); } catch (_) {}
    window.__regalo = t;
  })();

  /* gift card en el checkout */
  let GIFT = null; try { GIFT = JSON.parse(localStorage.getItem("setto-gift") || "null"); } catch (_) {}
  function usarGift(code, saldo) { GIFT = { code, saldo }; try { localStorage.setItem("setto-gift", JSON.stringify(GIFT)); } catch (_) {} }
  function quitarGift() { GIFT = null; try { localStorage.removeItem("setto-gift"); } catch (_) {} }
  /* premio de la maquinita: se calcula igual que create_order_v6 (antes de la gift card) */
  let MAQ = null; try { MAQ = JSON.parse(localStorage.getItem("setto-maq-usar") || "null"); } catch (_) {}
  const maqVencido = () => MAQ && MAQ.vence_at && new Date(MAQ.vence_at) <= new Date(); // dura 48 hs (migración 040)
  if (maqVencido()) { MAQ = null; try { localStorage.removeItem("setto-maq-usar"); } catch (_) {} }
  function usarMaq(p) { MAQ = { code: p.code, titulo: p.titulo, tipo: p.tipo, valor: p.valor, saldo: p.saldo, vence_at: p.vence_at || null, tel: form.tel }; try { localStorage.setItem("setto-maq-usar", JSON.stringify(MAQ)); } catch (_) {} }
  function quitarMaq() { MAQ = null; try { localStorage.removeItem("setto-maq-usar"); } catch (_) {} }
  /* código de descuento (Panel → Campañas → Códigos, migración 053): va después del premio del Club y antes de la maquinita, igual que create_order_v7 */
  let CUPON = null; try { CUPON = JSON.parse(localStorage.getItem("setto-codigo") || "null"); } catch (_) {}
  if (CUPON && CUPON.vence_at && new Date(CUPON.vence_at) <= new Date()) { CUPON = null; try { localStorage.removeItem("setto-codigo"); } catch (_) {} }
  function usarCupon(p) { CUPON = { code: p.code, titulo: p.titulo, tipo: p.tipo, valor: p.valor, regalo: p.regalo, tope: p.tope || 0, minimo: p.minimo || 0, acumula: !!p.acumula, vence_at: p.vence_at || null, requiere: p.requiere || null, requiere_nombre: p.requiere_nombre || null, desde_at: p.desde_at || null, extra_pct: p.extra_pct || 0, minimo_aparte: !!p.minimo_aparte }; try { localStorage.setItem("setto-codigo", JSON.stringify(CUPON)); } catch (_) {} }
  function quitarCupon() { CUPON = null; try { localStorage.removeItem("setto-codigo"); } catch (_) {} }
  const esMochi = (p) => !!p && (p.categoria === "mochi" || (p.categoria === "especial" && (p.formato || "mochi") === "mochi"));
  const esBebida = (p) => !!p && (p.categoria === "dirty" || (p.categoria === "especial" && p.formato === "dirty"));
  // el producto que pide el código ("solo con la compra de") no cuenta como regalo, salvo que lleves más de uno (igual que create_order_v7)
  const regaloMin = () => { const ps = cart.filter((c) => (CUPON.regalo === "bebida" ? esBebida : esMochi)(find(c.id)) && (c.id !== CUPON.requiere || c.qty > 1)).map((c) => c.precio); return ps.length ? Math.min(...ps) : 0; };
  const reqNom = () => CUPON.requiere_nombre || "el producto de la promo";
  // por qué el código no entra en este pedido (null = entra). Si no entra, el pedido sale sin código y el código queda guardado.
  function cuponTraba() {
    if (!CUPON) return null;
    if (!CUPON.acumula && (completes() || MAQ)) return `no se suma con ${completes() ? "el premio del Setto Club" : "el premio de la maquinita"}`;
    if (CUPON.desde_at && new Date(CUPON.desde_at) > new Date()) return `vale desde el ${new Date(CUPON.desde_at).toLocaleString("es-AR", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })} hs`;
    if (CUPON.requiere && !cart.some((c) => c.id === CUPON.requiere)) return `es para pedidos con ${reqNom()}: sumalo al carrito`;
    if (total() < (CUPON.minimo || 0)) return `es para compras desde ${money(CUPON.minimo)}`;
    if (CUPON.tipo === "regalo" && !regaloMin()) return CUPON.regalo === "bebida" ? "sumá una bebida y te sale gratis" : "sumá un mochi y te sale gratis";
    if (CUPON.tipo === "regalo" && CUPON.minimo_aparte && total() - regaloMin() < (CUPON.minimo || 0)) return `sumá productos por ${money(CUPON.minimo)} además del regalo`;
    if (CUPON.tipo === "envio" && form.modo !== "envio") return "elegí envío a domicilio para usarlo";
    return null;
  }
  function cuponOff() {
    if (!CUPON || cuponTraba()) return 0;
    const t = Math.max(total() + envioCosto() - (completes() ? premioOff() : 0), 0);
    let d = CUPON.tipo === "porcentaje" ? Math.round((total() * CUPON.valor) / 100 / 10) * 10 : CUPON.tipo === "monto" ? CUPON.valor : CUPON.tipo === "regalo" ? regaloMin() : envioCosto();
    if (CUPON.tipo === "porcentaje" && CUPON.tope > 0) d = Math.min(d, CUPON.tope);
    if (CUPON.tipo === "regalo" && CUPON.extra_pct > 0) d += Math.round(((total() - d) * CUPON.extra_pct) / 100 / 10) * 10; // igual que create_order_v7 (068)
    return Math.max(0, Math.min(d, t));
  }
  const cuponDet = () => CUPON.tipo === "porcentaje" ? `${CUPON.valor}% off en tus productos${CUPON.tope > 0 ? ` (hasta ${money(CUPON.tope)})` : ""}.` : CUPON.tipo === "monto" ? `${money(CUPON.valor)} de descuento.`
    : CUPON.tipo === "regalo" ? `Tu ${CUPON.regalo === "bebida" ? "bebida" : "mochi"} más barato sale gratis${CUPON.requiere ? ` con ${reqNom()}` : ""}${CUPON.extra_pct > 0 ? ` y tenés ${CUPON.extra_pct}% off en lo demás` : ""}${CUPON.minimo_aparte && CUPON.minimo > 0 ? ` (sumando ${money(CUPON.minimo)} en otros productos)` : ""}.` : "El envío sale gratis.";
  // banner en el carrito, como el de la maquinita
  function cuponCartHtml() {
    if (!CUPON) return "";
    const tr = cuponTraba(), v = CUPON.vence_at ? ` · vale hasta el ${new Date(CUPON.vence_at).toLocaleDateString("es-AR", { day: "numeric", month: "numeric" })}` : "";
    return `<div class="maqon cupon"><span class="maqon-i" aria-hidden="true">🏷️</span><div><b>Código ${esc(CUPON.code)}: ${esc(CUPON.titulo)}</b><small>${tr ? tr[0].toUpperCase() + tr.slice(1) + "." : cuponDet()}${v}</small></div><button class="back" data-cdx>Quitar</button></div>`;
  }
  async function aplicarCupon(code, msg) {
    if (msg) msg.textContent = "Revisando…";
    try { const p = await API.promoCheck(code, form.tel);
      if (!p || !p.code || p.error) { if (msg) msg.textContent = (p && p.error) || "No encontramos ese código."; return; }
      usarCupon(p); drawDrawer(); toast(`Código ${p.code} aplicado`);
    } catch (ex) { if (msg) msg.textContent = /function|schema|promo_check/i.test(ex.message || "") ? "No encontramos ese código." : ex.message; }
  }
  // link con ?codigo=XXXX (lo arma el panel al mandar un código a mano): queda guardado para el pedido
  { const cu = new URLSearchParams(location.search).get("codigo");
    if (cu && API.promoCheck) API.promoCheck(cu, null).then((p) => { if (p && p.code && !p.error) { usarCupon(p); toast(`Código ${p.code} guardado: se aplica en tu pedido`); } }).catch(() => {}); }
  const antesMaq = () => total() + envioCosto() - (completes() ? premioOff() : 0) - cuponOff();
  const mochiMin = () => { const ms = cart.filter((c) => ["mochi", "especial"].includes((find(c.id) || {}).categoria)).map((c) => c.precio); return ms.length ? Math.min(...ms) : 0; };
  function maqOff() {
    if (!MAQ) return 0; const t = Math.max(antesMaq(), 0);
    if (MAQ.tipo === "monto") return Math.min(MAQ.saldo, t);
    if (MAQ.tipo === "porcentaje") return Math.min(Math.round((total() * MAQ.valor) / 100 / 10) * 10, t);
    return Math.min(mochiMin(), t);
  }
  const antesGift = () => antesMaq() - maqOff();
  const giftOff = () => (GIFT ? Math.min(GIFT.saldo, Math.max(antesGift(), 0)) : 0);
  let maqSug = { tel: null, premios: [] }; // premios activos del celular del formulario
  // Solo los premios que este dispositivo puede usar: los que ganó acá o los de un número de sus pedidos (migración 056).
  // Escribir un celular ajeno en el formulario no muestra sus premios.
  let maqVinc = null;
  async function cargarMaqSug() {
    const ph = API.normPhone(form.tel); if (!ph || !API.maqEstado2 || ph === maqSug.tel) return pintarMaqSug();
    let dev = null; try { dev = localStorage.getItem("setto-maq-dev"); } catch (_) {}
    if (!dev) return pintarMaqSug(); // nunca abrió la maquinita en este dispositivo
    maqSug = { tel: ph, premios: [] };
    try {
      if (!maqVinc && API.maqVincular) maqVinc = API.maqVincular(dev, (() => { try { return JSON.parse(localStorage.getItem("setto-mis-pedidos") || "[]").map((x) => x.track).filter(Boolean); } catch (_) { return []; } })()).catch(() => []);
      await maqVinc;
      maqSug.premios = (await API.maqEstado2(dev, ph)).premios || [];
    } catch (_) {}
    pintarMaqSug();
  }
  function pintarMaqSug() {
    const el = $("#maqSug"); if (!el) return;
    const ps = MAQ ? [] : maqSug.tel === API.normPhone(form.tel) ? maqSug.premios : [];
    el.innerHTML = ps.length ? `<span>Tenés ${ps.length === 1 ? "un premio" : "premios"} de la maquinita:</span>${ps.map((p) => `<button class="back" data-maquse="${esc(p.code)}">Usar ${esc(p.titulo)}</button>`).join("")}` : "";
  }
  // premio de la maquinita en el carrito: a la vista desde que lo canjea
  function maqCartHtml() {
    if (maqVencido()) quitarMaq();
    if (!MAQ) return "";
    const m = Math.max(0, Math.round((new Date(MAQ.vence_at) - Date.now()) / 60000)), vence = MAQ.vence_at ? ` · vence en ${m >= 60 ? Math.floor(m / 60) + " h" : m + " min"}` : "";
    const det = MAQ.tipo === "mochi" ? (mochiMin() ? "Tu mochi más barato sale gratis." : "Sumá un mochi y te sale gratis.")
      : MAQ.tipo === "porcentaje" ? `${MAQ.valor}% off en tus productos.` : `${money(MAQ.saldo)} de descuento.`;
    return `<div class="maqon"><span class="maqon-i" aria-hidden="true">🎰</span><div><b>Premio aplicado: ${esc(MAQ.titulo)}</b><small>${det}${vence}</small></div><button class="back" data-maqx>Quitar</button></div>`;
  }
  window.SettoCanjeMaq = (p) => { // la maquinita lo canjea y vuelve al carrito con el descuento a la vista
    if (p.tel) form.tel = p.tel;
    usarMaq(p); maqSug = { tel: null, premios: [] };
    $("#mqView").hidden = true; document.body.style.overflow = "";
    if (!(lastOrder && view === "sent")) view = "cart";
    if ($("#drawer").classList.contains("on")) drawDrawer(); else openDrawer();
  };
  function giftBox() {
    const maqLine = MAQ ? `<div class="gcon"><span>🎰 ${esc(MAQ.titulo)} <b>${esc(MAQ.code)}</b>${MAQ.tipo === "mochi" && !mochiMin() ? " · agregá un mochi para usarlo" : ""}</span><button class="back" data-maqx>Quitar</button></div>` : `<div class="maqsug" id="maqSug"></div>`;
    const tr = cuponTraba(), cuponLine = CUPON ? `<div class="gcon"><span>🏷️ ${esc(CUPON.titulo)} <b>${esc(CUPON.code)}</b>${tr ? " · " + esc(tr) : ""}</span><button class="back" data-cdx>Quitar</button></div>` : "";
    const giftLine = GIFT ? `<div class="gcon"><span>🎁 Gift card <b>${esc(GIFT.code)}</b> · saldo ${money(GIFT.saldo)}</span><button class="back" data-gcx>Quitar</button></div>` : "";
    const ask = !(GIFT && CUPON && MAQ) ? `<details><summary>¿Tenés un código de descuento, una gift card o un premio de la maquinita?</summary><div class="gcin"><input id="gcCode" placeholder="Escribí tu código" autocapitalize="characters" spellcheck="false"><button class="btn" data-gcok>Aplicar</button></div><span class="hintf" id="gcMsg"></span></details>` : "";
    return `<div class="f gcbox">${maqLine}${cuponLine}${giftLine}${ask}</div>`;
  }
  async function aplicarMaq(code, msg) {
    if (!API.normPhone(form.tel)) { if (msg) msg.textContent = "Completá tu celular: el premio es del número que tiró."; return; }
    if (msg) msg.textContent = "Revisando…";
    try { const p = await API.maqPremioCheck(code, form.tel);
      if (!p) { if (msg) msg.textContent = "Ese código no es de este celular."; return; }
      if (p.estado !== "activo") { if (msg) msg.textContent = "Ese premio de la maquinita ya se usó."; return; }
      usarMaq(p); drawDrawer();
    } catch (ex) { if (msg) msg.textContent = ex.message; }
  }
  document.addEventListener("click", async (e) => {
    if (e.target.closest("[data-maqx]")) { quitarMaq(); drawDrawer(); return; }
    const mu = e.target.closest("[data-maquse]"); if (mu) { aplicarMaq(mu.dataset.maquse, null); return; }
    if (e.target.closest("[data-gcx]")) { quitarGift(); drawDrawer(); return; }
    if (e.target.closest("[data-cdx]")) { quitarCupon(); drawDrawer(); return; }
    if (!e.target.closest("[data-gcok]")) return;
    const code = ($("#gcCode").value || "").trim().toUpperCase(), msg = $("#gcMsg"); if (!code) return;
    if (code.startsWith("MAQ-")) { if (MAQ) { msg.textContent = "Ya tenés un premio de la maquinita en este pedido."; return; } return aplicarMaq(code, msg); }
    if (!code.startsWith("GIFT-")) return aplicarCupon(code, msg); // las gift cards empiezan con GIFT-; lo demás es un código de descuento
    if (GIFT) { msg.textContent = "Ya tenés una gift card en este pedido."; return; }
    msg.textContent = "Revisando…";
    try { const g = await API.giftcardCheck(code);
      if (!g) msg.textContent = "No encontramos ese código.";
      else if (g.estado === "pendiente") msg.textContent = "Esa gift card todavía no está activa.";
      else if (!(g.saldo > 0)) msg.textContent = "Esa gift card ya no tiene saldo.";
      else { usarGift(g.code, g.saldo); drawDrawer(); }
    } catch (ex) { msg.textContent = ex.message; }
  });

  /* ---------- Votación ---------- */
  const vcfg = () => S.votacion || {};
  const miVoto = () => { try { return JSON.parse(localStorage.getItem("setto-voto") || "{}")[vcfg().id] || null; } catch (_) { return null; } };
  let VOTO = { sel: null, res: null };
  async function renderVotar() {
    const v = vcfg(), sec = $("#votar"), ops = (v.opciones || []).filter((o) => o && o.nombre);
    const cerrada = v.cierre && new Date(v.cierre) < new Date();
    sec.hidden = !v.activo || ops.length < 2; if (sec.hidden) return;
    $("#t-vot").textContent = v.pregunta || "¿Qué sabor querés?";
    $("#votSub").textContent = cerrada ? "La votación cerró. Gracias por votar." : v.solo_clientes ? "Votan quienes ya pidieron por la web. Un voto por celular." : "Un voto por celular. Podés cambiarlo.";
    const yo = miVoto();
    if (yo || cerrada) { try { VOTO.res = await API.pollResults(v.id); } catch (_) {} }
    const tot = (VOTO.res && VOTO.res.total) || 0;
    $("#vtGrid").innerHTML = ops.map((o) => { const n = (VOTO.res && VOTO.res.conteo && VOTO.res.conteo[o.id]) || 0, pct = tot ? Math.round((n / tot) * 100) : 0, ver = !!VOTO.res;
      return `<button class="vt" data-vt="${esc(o.id)}" aria-pressed="${(VOTO.sel || yo) === o.id}" ${cerrada ? "disabled" : ""}>${yo === o.id ? '<span class="vt-yo">Tu voto</span>' : ""}<span class="vt-img">${o.img ? `<img src="${esc(IMG(o.img, 200))}" alt="" loading="lazy">` : "<span>🍡</span>"}</span><b>${esc(o.nombre)}</b>
        ${ver ? `<span class="vt-bar"><i style="width:${pct}%"></i></span><span class="vt-pct">${pct}%</span>` : ""}</button>`; }).join("");
    $("#vtTel").hidden = !VOTO.sel || cerrada; if (VOTO.sel && !$("#vtPhone").value) $("#vtPhone").value = form.tel || "";
    $("#vtMsg").textContent = VOTO.res && tot ? `${tot} voto${tot > 1 ? "s" : ""} hasta ahora` : "";
  }
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-vt]");
    if (b) { VOTO.sel = b.dataset.vt; document.querySelectorAll("[data-vt]").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); $("#vtTel").hidden = false; if (!$("#vtPhone").value) $("#vtPhone").value = form.tel || ""; $("#vtPhone").focus(); return; }
    if (e.target.id !== "vtSend") return;
    const tel = $("#vtPhone").value, msg = $("#vtMsg");
    if (!API.normPhone(tel)) { msg.textContent = "Revisá tu celular."; return; }
    e.target.disabled = true; msg.textContent = "Votando…";
    try { VOTO.res = await API.castVote(vcfg().id, VOTO.sel, tel); const l = JSON.parse(localStorage.getItem("setto-voto") || "{}"); l[vcfg().id] = VOTO.sel; localStorage.setItem("setto-voto", JSON.stringify(l)); VOTO.sel = null; await renderVotar(); toast("¡Gracias por votar!"); }
    catch (ex) { msg.textContent = ex.message; } finally { e.target.disabled = false; }
  });

  /* ---------- Preguntas frecuentes (Panel → Ajustes) ---------- */
  const FAQ_DEF = [
    { p: "¿Qué es un mochi?", r: "Un bocado de origen japonés: masa suave y elástica de harina de arroz glutinoso y leche, rellena de crema y un corazón de sabor (frutilla, chocolate, oreo y más)." },
    { p: "¿Cómo llega mi bebida?", r: "Llega por partes: el vaso con la bebida, el cold foam y el hielo aparte, más un revolvedor y un sorbete. [Mirá cómo armarla](/armar)." },
    { p: "¿Cómo hago un pedido?", r: "Armalo acá en la web y se envía por WhatsApp con un código. Por ahí te confirmamos horario y pago." },
    { p: "¿Hacen envíos?", r: "Sí, en Mar del Plata. Con envío el pago es solo por transferencia y el costo te lo pasamos por WhatsApp." },
    { p: "¿Cómo funciona el Setto Club?", r: "Cada pedido desde la web suma un sello. Al completar la tarjeta elegís tu premio." },
    { p: "¿Cómo uso una gift card?", r: "Abrí el link que te mandaron y tocá “Usarla en un pedido”. Se descuenta del total y, si sobra, te queda para otro pedido. [Ver gift cards](/gift-cards)." },
  ];
  const mdLinks = (t) => esc(t).replace(/\[([^\]]+)\]\(((?:https?:\/\/|\/)[^)\s]*)\)/g, (_, a, u) => `<a href="${u}"${/^https?:/.test(u) ? ' target="_blank" rel="noopener"' : ""}>${a}</a>`).replace(/\n/g, "<br>");
  function renderFaq() {
    const items = ((S.faq || {}).items || FAQ_DEF).filter((x) => x && x.p && x.r);
    $("#faq").hidden = !items.length;
    $("#faqList").innerHTML = items.map((x) => `<details><summary>${esc(x.p)}</summary><div class="faq-a">${mdLinks(x.r)}</div></details>`).join("");
  }

  /* Setto Club (beneficios): tarjeta de sellos + Luckyslot + Top del mes, cada una solo si está prendida.
     La grilla se arma con las que se ven (1, 2 o 3 columnas en compu) */
  function renderDestacados() {
    const b = $("#benef"); if (!b) return;
    b.style.setProperty("--bn", [...b.children].filter((x) => !x.hidden).length || 1);
  }
  /* Franja debajo de la portada: en una línea, lo que suma pedir por la web (sin tapar los productos) */
  const V_IC = {
    sello: '<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"/>',
    tirada: '<rect x="3" y="5" width="15" height="14" rx="3"/><path d="M7 9.5v5M10.5 9.5v5M14 9.5v5M18 9h2.2a.8.8 0 0 1 .8.8V12"/><circle cx="21" cy="13.5" r="1.2"/>',
    regalo: '<rect x="3.5" y="9" width="17" height="11.5" rx="2"/><path d="M2.5 9h19M12 9v11.5M12 9c-1.6-3.6-6-4.4-6-1.6C6 9 9 9 12 9zm0 0c1.6-3.6 6-4.4 6-1.6C18 9 15 9 12 9z"/>',
  };
  function renderValor() {
    const sec = $("#valor"); if (!sec) return;
    const c = club(), m = S.maquinita || {}, l = [];
    const spp = c.sellos_por_pedido ?? 1, meta = c.meta || 8, fd = Math.max(1, Math.min(5, Math.round(+(m.fichas_dia || 1))));
    if (clubOn()) l.push(["sello", "Sumá sellos", `Premio a los ${meta}`]);
    if (maqOn()) l.push(["tirada", fd === 1 ? "Tirada gratis" : fd + " tiradas gratis", "Todos los días"]);
    if (regaloOn()) l.push(["regalo", "Regalo", "En tu pedido"]);
    sec.hidden = !l.length;
    sec.style.setProperty("--vn", l.length);
    $("#valorList").innerHTML = l.map(([k, t, d]) => `<li><a class="vtile" href="${k === "tirada" ? "#dMaq" : "#club"}"><span class="vic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${V_IC[k]}</svg></span><b>${esc(t)}</b><small>${esc(d)}</small></a></li>`).join("");
  }
  function renderApps() {
    $("#apps").innerHTML = '<span class="eyebrow" style="padding-inline:4px">Delivery por apps</span>' + (S.apps || []).map((a) => {
      const ok = !!a.url;
      return `<a class="app ${ok ? "" : "pend"}" ${ok ? `href="${esc(a.url)}" target="_blank" rel="noopener"` : 'aria-disabled="true"'}>
        <span class="ico ${a.logo ? "logo" : ""}">${a.logo ? `<img src="${esc(a.logo)}" alt="Logo de ${esc(a.nombre)}">` : esc((a.nombre || "?")[0])}</span><span><b>${esc(a.nombre)}</b><small>${ok ? "Delivery a domicilio" : "Link pendiente"}</small></span>
        <span class="go" aria-hidden="true">${ok ? "↗" : "…"}</span></a>`;
    }).join("") + '<p class="fine">El envío, sus tiempos y su costo los maneja cada app.</p>';
  }
  function renderConviene() {
    const v = S.ventajas || {}, items = (v.items || []).filter((x) => x && x.titulo);
    const el = $("#conviene"); el.hidden = !items.length || v.activo === false; if (el.hidden) return;
    el.innerHTML = `<h3>${esc(v.titulo || "Pedir acá te conviene")}</h3><div class="cv-grid">${items.map((x) => `<div class="cv"><span class="ic" aria-hidden="true">${cvIcon(x)}</span><b>${esc(x.titulo)}</b>${x.detalle ? `<span>${esc(x.detalle)}</span>` : ""}</div>`).join("")}</div>`;
  }
  // Ícono según el título (o el detalle) de cada motivo; los motivos se editan desde el panel.
  const CV_ICONS = [
    [/barat|precio|ahorr|descuent|%|menos/, '<path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>'],
    [/sello|club|premio|punto|tarjeta/, '<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"/>'],
    [/gusto|eleg|tama|leche|extra|personaliz/, '<path d="M4 6h10M4 12h4M12 12h8M4 18h12"/><circle cx="17" cy="6" r="2.2"/><circle cx="10" cy="12" r="2.2"/><circle cx="18.5" cy="18" r="2.2"/>'],
    [/directo|whatsapp|chat|mensaje/, '<path d="M21 12a8.5 8.5 0 0 1-12.6 7.4L3 21l1.6-5.2A8.5 8.5 0 1 1 21 12z"/>'],
    [/env[ií]o|domicilio|delivery|retir/, '<path d="M3 7h11v9H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/>'],
  ];
  function cvIcon(x) {
    const t = (x.titulo || "").toLowerCase(), d = (x.detalle || "").toLowerCase();
    const hit = CV_ICONS.find(([re]) => re.test(t)) || CV_ICONS.find(([re]) => re.test(d));
    const path = hit ? hit[1] : '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>';
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
  }
  function renderEspecial() {
    const E = ESPC(), items = on(ESP), fase = dropFase(), open = fase === "abierto", fin = fase === "terminado", P = prog();
    const sec = $("#especial"); renderDropBar();
    // el link del menú (compu y celu) sigue a la sección: si está apagada o vacía, no aparece
    const navEsp = document.querySelectorAll('header nav a[href$="#especial"]');
    if (items.length === 0 || fase === "apagado" || (fin && E.al_terminar !== "mostrar")) { sec.hidden = true; navEsp.forEach((a) => (a.hidden = true)); return; }
    sec.hidden = false; navEsp.forEach((a) => (a.hidden = false)); sec.classList.toggle("drop-antes", antesProg());
    // con la cuenta regresiva abajo, el cartel de arriba repite la fecha: se saca para que los sabores queden más cerca
    $("#espChip").hidden = antesProg() && !!E.lanzamiento;
    $("#espChip").textContent = esPromoDia() ? (fin ? "Esta promo terminó" : E.chip || (!open && E.lanzamiento ? "Arranca el " + fechaDrop(E.lanzamiento) : E.fin ? "Vale hasta el " + fechaDrop(E.fin) : ""))
      : fin ? "Este drop terminó" : (open ? E.chip_post || (P ? "¡Ya salió!" : E.chip) : E.chip) || (open ? "Disponible ahora" : P && E.lanzamiento ? "Sale el " + fechaDrop(E.lanzamiento) : "Próxima edición");
    $("#espChip").hidden = $("#espChip").hidden || !$("#espChip").textContent;
    $("#t-esp").textContent = E.titulo || "Edición especial";
    navEsp.forEach((a) => (a.textContent = E.titulo || "Edición especial"));
    $("#espIntro").textContent = (open && E.intro_post) || E.intro || "";
    const hideN = antesProg() && !!E.ocultar_nombres, hideP = antesProg() && !!E.ocultar_precios;
    // misma tarjeta que Sets (foto, título, descripción, línea fina, Desde $, +, estrellas, badges); el fondo rosa de la foto la diferencia
    $("#espGrid").innerHTML = items.map((p, i) => {
      const beb = bebida(p), base = beb ? Number(p.precios["12 oz"]) : Number(p.precio);
      const antes = antesDe(p), ahorro = base > 0 && antes > base ? antes - base : 0, pct = ahorro ? Math.round((ahorro / antes) * 100) : 0;
      const foto = !!p.img, canBuy = open && !p.agotado && !sinStock(p) && base > 0;
      const nom = hideN ? "Sabor sorpresa" + (items.length > 1 ? " #" + (i + 1) : "") : p.nombre;
      const pic = foto ? (tapado(p) || hideN ? `<img src="${esc(IMG(p.img, 300))}" alt="${esc(hideN ? nom : nameOf(p))}" loading="lazy">` : picsHtml(p, nameOf(p))) : `<span class="pend"><img src="${IMG("img/mochito-lie.png", 120)}" alt="">Foto en camino</span>`;
      const tag = p.agotado ? '<span class="badge">Agotado</span>' : fin ? '<span class="badge">Terminó</span>' : !open ? '<span class="badge">Próximamente</span>' : stockBadge(p);
      const ph = hideN ? `<div class="ph ${foto ? "foto" : ""}">${pic}</div>` : `<button class="ph ${foto ? "foto" : ""}" data-open="${p.id}" aria-label="Ver ${esc(p.nombre)}">${pic}</button>`;
      const precio = hideP ? '<span class="from">Precio<b class="tbd">el día del drop</b></span>' : base > 0 ? `<span class="from num">${beb ? "Desde" : "Unidad"}<b>${money(base)}${ahorro > 0 ? `<s>${money(antes)}</s>` : ""}</b>${hideN ? "" : rateTag(p)}</span>` : '<span class="from">Precio<b class="tbd">a confirmar</b></span>';
      const code = !hideN && (p.codigo || p.tema) ? `<p class="code">${esc(p.codigo || "")}${p.codigo && p.tema ? " ✦ " : ""}${esc(p.tema || "")}</p>` : "";
      return `<article class="set prem ${p.agotado || fin ? "agotado" : ""} ${tapado(p) ? "tapado" : ""}" style="--i:${i}">
        ${ph}${pct > 0 && !hideP ? `<span class="off num">${pct}% off</span>` : ""}${tag}
        <h3>${esc(nom)}</h3>${code}<p class="combo">${esc(hideN ? "Se revela el día del drop." : descOf(p))}</p>${!fin && !hideN ? stockLine(p) : ""}
        <div class="foot">${precio}
        ${canBuy ? `<button class="add" ${beb ? `data-open="${p.id}"` : `data-quick="${p.id}"`} aria-label="Sumar ${esc(nameOf(p))}">+</button>` : ""}</div>
      </article>`;
    }).join("");
    const ig = `<strong>@${esc(S.instagram || "setto.project")}</strong>`;
    $("#espSoon").innerHTML = fin ? `<div class="prem-soon"><img src="img/sm/mochito-lie.webp" alt=""><div><b>Este drop terminó</b><p>${E.avisame !== false && dropAvHtml("x") ? "Anotate y te avisamos cuando salga el próximo." : `Seguinos en Instagram ${ig} para enterarte del próximo.`}</p>${E.avisame !== false ? `<div class="cd-acts">${dropAvHtml("Avisame del próximo drop")}</div>` : ""}</div></div>`
      : antesProg() && E.lanzamiento ? dropCdHtml()
      : !open ? `<div class="prem-soon"><img src="img/sm/mochito-run.webp" alt=""><div><b>Todavía no salió</b><p>Avisamos en Instagram ${ig}.</p></div></div>` : "";
    // antes del lanzamiento las tarjetas se ocultan (quedan cuenta regresiva y Avisame) salvo que el panel diga lo contrario
    const sinCards = antesProg() && !E.tarjetas_antes && !VER_ESP;
    $("#espGrid").hidden = sinCards; const dd = document.querySelector('.dots[data-for="espGrid"]'); if (dd) dd.closest(".hint").hidden = sinCards;
    sec.classList.toggle("sin-cards", sinCards);
    const pv = $("#espPrev"); if (pv) pv.remove();
    if (VER_ESP && antesProg()) $("#espGrid").insertAdjacentHTML("beforebegin", '<p class="esp-prev" id="espPrev">Vista previa: así se ven las tarjetas. Los clientes las ven recién cuando sale el drop (o si las prendés en el panel).</p>');
    // con 1 a 3 productos (una promo del día) la fila va centrada y sin "Deslizá"
    const pocos = items.length < 4; $("#espGrid").classList.toggle("pocos", pocos); $("#espGrid").style.setProperty("--n", items.length);
    if (pocos && items.length === 1 && dd) dd.closest(".hint").hidden = true;
    dots("espGrid"); tickDrop();
  }
  /* cuenta regresiva + avisame + agendar */
  function dropCdHtml() {
    const E = ESPC();
    return `<div class="drop-cd">
      ${E.cuenta !== false ? `<div class="cd" role="timer" aria-label="Falta para el lanzamiento">${[["d", "días"], ["h", "horas"], ["m", "min"], ["s", "seg"]].map(([u, l]) => `<span><b class="num" data-cd="${u}">00</b><small>${l}</small></span>`).join("")}</div>` : ""}
      <p class="cd-when">${esPromoDia() ? "Arranca el" : "Sale el"} <b>${esc(fechaDrop(E.lanzamiento))}</b></p>
      <div class="cd-acts">${E.avisame !== false ? dropAvHtml("Avisame cuando salga") : ""}${E.calendario !== false ? calHtml() : ""}</div>
    </div>`;
  }
  const faltan = () => { const ms = Math.max(0, Date.parse(ESPC().lanzamiento || "") - ahora()) || 0; return { d: Math.floor(ms / 864e5), h: Math.floor(ms / 36e5) % 24, m: Math.floor(ms / 6e4) % 60, s: Math.floor(ms / 1e3) % 60 }; };
  const dos = (n) => String(n).padStart(2, "0");
  let dropUlt = null;
  function tickDrop() {
    if (!S.especial) return;
    const f = dropFase();
    if (dropUlt && f !== dropUlt) { const salio = dropUlt === "antes" && f === "abierto"; dropUlt = f; syncCart(); renderEspecial(); renderCarta(); renderBadge(); if (salio) revelarDrop(); return; }
    dropUlt = f;
    if (f !== "antes") return;
    const t = faltan();
    document.querySelectorAll("[data-cd]").forEach((el) => { const v = dos(t[el.dataset.cd]); if (el.textContent !== v) el.textContent = v; });
    const txt = (t.d ? t.d + "d " : "") + dos(t.h) + ":" + dos(t.m) + ":" + dos(t.s);
    document.querySelectorAll("[data-cdtxt]").forEach((el) => { if (el.textContent !== txt) el.textContent = txt; });
  }
  setInterval(tickDrop, 1000);
  // el momento del lanzamiento con la página abierta: se destapan las fotos
  function revelarDrop() {
    const sec = $("#especial"); if (!sec || sec.hidden) return;
    sec.classList.remove("drop-reveal"); void sec.offsetWidth; sec.classList.add("drop-reveal");
    setTimeout(() => sec.classList.remove("drop-reveal"), 2600);
    toast(`¡Salió ${ESPC().titulo || "la edición especial"}! Ya se puede pedir`);
  }
  /* barra arriba de toda la web: cuenta regresiva y, al salir, "ya salió" por 48 hs */
  const DBX = "setto-dropbar-x";
  function renderDropBar() {
    const E = ESPC(), f = dropFase(), lan = Date.parse(E.lanzamiento || "");
    let cerrada = false; try { cerrada = localStorage.getItem(DBX) === f + lan; } catch (_) {}
    const show = prog() && E.barra !== false && lan && on(ESP).length && !cerrada && (f === "antes" || (f === "abierto" && ahora() - lan < 48 * 36e5));
    let bar = $("#dropBar");
    if (!show) { if (bar) bar.remove(); return; }
    if (!bar) { $("header.top").insertAdjacentHTML("beforeend", '<div class="drop-bar" id="dropBar" role="region" aria-label="Lanzamiento"></div>'); bar = $("#dropBar"); }
    const t = esc(E.titulo || "la edición especial");
    bar.innerHTML = `<a href="/#especial">${f === "antes" ? `<i class="db-dot"></i><b class="db-t">${t}</b><span class="db-cd">sale en <span class="num" data-cdtxt></span></span>` : `<i class="db-dot on"></i><b class="db-t">¡Ya salió ${t}!</b><span class="db-cd">Pedilo →</span>`}</a><button type="button" class="db-x" data-dropx aria-label="Cerrar aviso">✕</button>`;
    bar.dataset.k = f + lan;
  }
  /* agendar en el calendario */
  function calDatos() {
    const E = ESPC(), ini = new Date(Date.parse(E.lanzamiento)), fin = new Date(ini.getTime() + 36e5);
    return { ini, fin, tit: `${E.titulo || "Edición especial"} · Setto`, det: `${E.intro ? E.intro + "\n\n" : ""}Pedilo en ${location.origin}/#especial` };
  }
  const zulu = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  function calHtml() {
    const c = calDatos();
    const g = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(c.tit)}&dates=${zulu(c.ini)}/${zulu(c.fin)}&details=${encodeURIComponent(c.det)}&location=${encodeURIComponent(location.origin)}`;
    return `<details class="cal"><summary class="btn">📅 Agendar</summary><div class="cal-m"><a href="${esc(g)}" target="_blank" rel="noopener">Google Calendar</a><button type="button" data-ics>iPhone u otro calendario</button></div></details>`;
  }
  function bajarIcs() {
    const c = calDatos(), e = (t) => t.replace(/[\\;,]/g, (m) => "\\" + m).replace(/\n/g, "\\n");
    const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Setto//Drops//ES", "BEGIN:VEVENT", `UID:drop-${c.ini.getTime()}@setto.com.ar`, `DTSTAMP:${zulu(new Date())}`, `DTSTART:${zulu(c.ini)}`, `DTEND:${zulu(c.fin)}`,
      `SUMMARY:${e(c.tit)}`, `DESCRIPTION:${e(c.det)}`, `URL:${location.origin}/#especial`, "BEGIN:VALARM", "TRIGGER:-PT15M", "ACTION:DISPLAY", `DESCRIPTION:${e(c.tit)}`, "END:VALARM", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar" })); a.download = "setto-drop.ics";
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  const setsCarta = () => (findeTapa() ? [] : on(SETS).filter((s) => !enFinde(s)));
  function renderSets() {
    renderFinde();
    $("#setsGrid").innerHTML = setsCarta().map((s) => {
      const ahora = s.precios["12 oz"], antes = suelto(s, "12 oz"), ahorro = antes - ahora, pct = antes > 0 ? Math.round((ahorro / antes) * 100) : 0;
      return `<article class="set">
        <button class="ph ${s.foto ? "foto" : ""}" data-open="${s.id}" aria-label="Ver ${esc(s.nombre)}">${picsHtml(s, descOf(s), "img/mochito-lie.png", 180)}</button>
        ${pct > 0 ? `<span class="off num">${pct}% off</span>` : ""}${stockBadge(s)}
        <h3>${esc(s.nombre)}</h3>
        <p class="code">${esc(s.codigo || "")}${s.tema ? " ✦ " + esc(s.tema) : ""}</p>
        <p class="combo">${esc(descOf(s))}</p>${stockLine(s)}
        <div class="foot"><span class="from num">Desde<b>${money(ahora)}${ahorro > 0 ? `<s>${money(antes)}</s>` : ""}</b>${rateTag(s)}</span>
        ${sinStock(s) ? "" : `<button class="add" data-open="${s.id}" aria-label="Elegir tamaño de ${esc(s.nombre)}">+</button>`}</div>
      </article>`;
    }).join("");
    $("#sets").hidden = setsCarta().length === 0;
    document.querySelectorAll('header nav a[href$="#sets"]').forEach((a) => { a.hidden = findeTapa(); });
    // Columnas en compu según cuántos sets hay, para que nunca quede uno solo en la última fila (4 → 4 juntos, 5 → 3+2…)
    const n = setsCarta().length; $("#setsGrid").style.setProperty("--cols", n <= 4 ? Math.max(n, 2) : n % 4 === 0 || n % 4 === 3 ? 4 : 3);
    dots("setsGrid");
  }
  /* Setto Weekend: misma tarjeta que Sets, con el ahorro en pesos y los dos tamaños a la vista; se oculta sola al llegar el "hasta" */
  const findeHora = (iso) => { const d = new Date(iso); if (isNaN(d)) return ""; return "a las " + d.toLocaleTimeString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hour12: false }); };
  const findeFin = (iso) => { const d = new Date(iso); if (isNaN(d)) return ""; return d.toLocaleDateString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", weekday: "long", day: "numeric", month: "numeric" }); };
  function renderFinde() {
    const sec = $("#finde"); if (!sec) return;
    // con "previa" tildada, antes del "desde" la sección ya se ve como "Arranca el…": precios de finde a la vista, sin poder pedir
    const F = FINDE(); findeUlt = findeFase(); const previa = findeUlt === "antes" && !!F.previa;
    const items = findeUlt === "abierto" || previa ? on(SETS).filter(esFinde) : [];
    const pf = (s, oz) => findePrecio(s.id, oz) || Number(s.precios[oz]) || 0; // precio de finde aunque todavía no arrancó
    const nav = document.querySelectorAll('header nav a[href$="#finde"]');
    const tit = F.titulo || "Setto Weekend";
    nav.forEach((a) => { a.hidden = !items.length; a.textContent = tit; });
    sec.hidden = !items.length; if (!items.length) { $("#findeGrid").innerHTML = ""; return; }
    $("#t-finde").textContent = tit;
    const chip = previa ? "Arranca el " + findeFin(F.desde) : F.chip || (F.hasta ? "Hasta el " + findeFin(F.hasta) : "");
    sec.classList.toggle("previa", previa); $("#findeCd .fcd-t").textContent = previa ? "Arranca en" : "Termina en";
    $("#findeChip").textContent = chip; $("#findeChip").hidden = !chip;
    $("#findeIntro").textContent = F.intro || ""; $("#findeIntro").hidden = !F.intro;
    $("#findeCd").hidden = !Date.parse((previa ? F.desde : F.hasta) || ""); tickFinde();
    $("#findeGrid").innerHTML = items.map((s) => {
      const tams = ["12 oz", "16 oz"].filter((oz) => pf(s, oz) > 0);
      const ah = (oz) => Math.max(0, suelto(s, oz) - pf(s, oz)), max = Math.max(0, ...tams.map(ah));
      // sello grande de descuento: el ahorro del tamaño chico bien grande y el del grande abajo
      const ahs = tams.filter((oz) => ah(oz) > 0), pct = ahs.length ? Math.round((ah(ahs[0]) / suelto(s, ahs[0])) * 100) : 0;
      const sello = max > 0 ? `<span class="fsello num" aria-label="Ahorrás ${ahs.map((oz) => money(ah(oz)) + " en " + oz).join(" y ")}"><small>Ahorrás</small><b>${money(ah(ahs[0]))}</b>${ahs[1] && ah(ahs[1]) !== ah(ahs[0]) ? `<em>${money(ah(ahs[1]))} en ${ahs[1]}</em>` : ""}</span>` : "";
      return `<article class="set fset">
        <button class="ph ${s.foto ? "foto" : ""}" ${previa ? "disabled" : `data-open="${s.id}"`} aria-label="${esc(s.nombre)}">${picsHtml(s, descOf(s), "img/mochito-lie.png", 180)}</button>
        ${sello}${pct >= 5 ? `<span class="fpct num">−${pct}%</span>` : ""}${stockBadge(s)}
        <h3>${esc(s.nombre)}</h3>
        <p class="combo">${esc(descOf(s))}</p>${stockLine(s)}
        <ul class="ftams">${tams.map((oz) => `<li><span>${oz}</span><b class="num">${money(pf(s, oz))}</b>${ah(oz) > 0 ? `<s class="num">${money(suelto(s, oz))}</s>` : ""}</li>`).join("")}</ul>
        <div class="foot">${previa ? `<span class="furg">🔒 Se pide desde el ${esc(findeFin(F.desde))} ${esc(findeHora(F.desde).replace("a las ", ""))}</span>` : `<span class="furg">${F.hasta ? "⏳ Solo hasta el " + esc(new Date(F.hasta).toLocaleDateString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", weekday: "long" })) + " " + esc(findeHora(F.hasta).replace("a las ", "")) : "⏳ Solo este finde"}</span>
        ${sinStock(s) ? "" : `<button class="add" data-open="${s.id}" aria-label="Elegir tamaño de ${esc(s.nombre)}">+</button>`}`}</div>
      </article>`;
    }).join("");
    const g = $("#findeGrid"); g.style.setProperty("--cols", 3); g.style.setProperty("--n", items.length); g.classList.toggle("pocos", items.length < 3);
    dots("findeGrid");
  }
  // cuenta regresiva hasta el "hasta" (con la hora del servidor, como la del drop)
  function tickFinde() {
    const box = $("#findeCd"); if (!box || box.hidden || $("#finde").hidden) return;
    const F = FINDE(), pre = findeFase() === "antes";
    const ms = Math.max(0, Date.parse((pre ? F.desde : F.hasta) || "") - ahora()), t = { d: Math.floor(ms / 864e5), h: Math.floor(ms / 36e5) % 24, m: Math.floor(ms / 6e4) % 60, s: Math.floor(ms / 1e3) % 60 };
    box.querySelectorAll("[data-fcd]").forEach((el) => { const k = el.dataset.fcd, v = k === "d" ? String(t.d) : String(t[k]).padStart(2, "0"); if (el.textContent !== v) el.textContent = v; });
    box.classList.toggle("ult", !pre && ms < 6 * 36e5); // últimas 6 horas: en coral
    box.querySelector("[data-fcd=d]").parentElement.hidden = t.d === 0;
  }
  setInterval(tickFinde, 1000);
  document.addEventListener("click", (e) => { const a = e.target.closest && e.target.closest('a[href$="#sets"]'); if (a && findeTapa()) { e.preventDefault(); irA("#finde"); } }, true);
  // la ventana se revisa sola: al llegar el "desde" aparece y al llegar el "hasta" se va (también del carrito), sin recargar
  setInterval(() => { if (S.finde && findeUlt !== null && findeFase() !== findeUlt) { syncCart(); renderSets(); renderCarta(); renderBadge(); } }, 15000);
  /* Promos: pestaña de la carta con la misma tarjeta que Sets; el cartel dice cuánto ahorrás contra los mochis sueltos */
  const promosOn = () => promoSabores().length > 0 ? on(PROMOS) : [];
  function promoCard(p) {
    const precio = Number(p.precio) || 0, antes = promoAntes(p), ah = promoAhorro(p), cant = promoCant(p), sin = promoSinStock(p);
    const badge = p.agotado ? '<span class="badge">Agotado</span>' : sin ? '<span class="badge">Sin stock hoy</span>' : "";
    return `<article class="set promo ${p.agotado ? "agotado" : ""}">
      <button class="ph ${p.foto ? "foto" : ""}" data-open="${p.id}" aria-label="Ver ${esc(p.nombre)}">${picsHtml(p, p.nombre, "img/mochito-lie.png", 180)}</button>
      ${ah > 0 ? `<span class="off num">Ahorrás ${money(ah)}</span>` : ""}${badge ? `<span class="stkw">${badge}</span>` : ""}
      <h3>${esc(p.nombre)}</h3>
      <p class="code">${cant} mochis ✦ en box</p>
      <p class="combo">${esc(p.desc || `Elegís ${cant} sabores de la carta.`)}</p>
      <div class="foot"><span class="from num">Box<b>${precio > 0 ? money(precio) : "a confirmar"}${ah > 0 ? `<s>${money(antes)}</s>` : ""}</b>${rateTag(p)}</span>
      ${p.agotado || sin || !(precio > 0) ? "" : `<button class="add" data-open="${p.id}" aria-label="Armar ${esc(p.nombre)}">+</button>`}</div>
    </article>`;
  }
  // ficha de la promo: un contador por sabor hasta completar la box
  function promoPickHtml(p) {
    const cant = promoCant(p), sel = sheetState.mochis, n = Object.values(sel).reduce((a, b) => a + b, 0), falta = cant - n;
    const precio = Number(p.precio) || 0, antes = promoAntes(p), ah = promoAhorro(p);
    return `<div class="boxpick" id="sBox"><div class="bp-head"><span class="eyebrow">Elegí ${cant} mochis</span><b class="num bp-cnt ${falta === 0 ? "ok" : ""}">${n} de ${cant}</b></div>
      <div class="bp-list">${promoSabores().map((m) => {
        const k = sel[m.id] || 0, l = libreDe(m), puede = falta > 0 && (l === null || k < l);
        return `<div class="bp-row ${k ? "on" : ""}"><span class="th"><img src="${esc(IMG(m.img || "img/mochito-lie.png", 96))}" alt=""></span>
          <span class="bp-n">${esc(m.nombre)}${l !== null && l - k <= 0 && !k ? "<small>Sin stock hoy</small>" : ""}</span>
          <div class="qty"><button data-bx="${esc(m.id)}" data-bd="-1" ${k ? "" : "disabled"} aria-label="Sacar un ${esc(m.nombre)}">−</button><span class="num">${k}</span><button data-bx="${esc(m.id)}" data-bd="1" ${puede ? "" : "disabled"} aria-label="Sumar un ${esc(m.nombre)}">+</button></div></div>`;
      }).join("")}</div>
      ${ah > 0 ? `<p class="bp-ah">${cant} mochis sueltos <s class="num">${money(antes)}</s> → en la box <b class="num">${money(precio)}</b>. Ahorrás <b class="num">${money(ah)}</b>.</p>` : ""}</div>`;
  }
  const boxList = () => Object.entries((sheetState || {}).mochis || {}).flatMap(([id, k]) => Array(k).fill(id));
  let tab = "dirty";
  function renderCarta() {
    const PR = promosOn(), tp = $("#tab-promo");
    if (tp) { tp.hidden = !PR.length; $(".switch").classList.toggle("tres", PR.length > 0); }
    if (tab === "promo" && !PR.length) tab = "dirty";
    if (tp && PR.length) {
      const ah = Math.max(...PR.map(promoAhorro)), f = PR.find((p) => p.img);
      $("#cntPromo").textContent = ah > 0 ? `Ahorrás ${PR.length > 1 ? "hasta " : ""}${money(ah)}` : PR.length === 1 ? "Box de mochis" : PR.length + " promos";
      if (f) $("#promoTh").src = IMG(f.img, 120);
    }
    if (tab === "promo") {
      $("#cartaEyebrow").textContent = "Por cantidad · Elegís los sabores y pagás menos";
      $("#grid").innerHTML = PR.map(promoCard).join("") + `<button class="next-cat" data-goto="mochi"><span class="nc-th"><img src="img/sm/mochi-sakura.webp" alt=""></span><b>¿Preferís sueltos?</b><span class="cta">Ver los ${on(MOCHIS).length} mochis →</span></button>`;
      $("#panelExtra").innerHTML = "";
      document.querySelectorAll(".sw").forEach((t) => t.setAttribute("aria-selected", String(t.id === "tab-" + tab)));
      $("#panel").setAttribute("aria-labelledby", "tab-" + tab);
      $("#grid").scrollLeft = 0; dots("grid");
      return;
    }
    const list = on(tab === "dirty" ? DIRTY : MOCHIS);
    $("#cntDirty").textContent = on(DIRTY).length + " sabores · fríos";
    $("#cntMochi").textContent = on(MOCHIS).length + " sabores · por unidad";
    $("#cartaEyebrow").textContent = tab === "dirty" ? "Fríos · Elegí tu leche y personalizalo" : "Por unidad · Algunos sabores son rotativos";
    $("#grid").innerHTML = list.map((p) => {
      const agot = p.agotado;
      const ca = cartaAntes(p), tach = ca ? `<s>${money(ca)}</s>` : "", pcto = ca ? Math.round(((ca - priceOf(p, "12 oz")) / ca) * 100) : 0;
      const precio = tab === "dirty" ? `<span class="from num">Desde<b>${money(p.precios["12 oz"])}${tach}</b>${rateTag(p)}</span>` : `<span class="from num">Unidad<b>${money(p.precio)}${tach}</b>${rateTag(p)}</span>`;
      const sb = tab === "mochi" ? stockBadge(p) : "";
      const badge = agot ? '<span class="badge">Agotado</span>' : sb ? sb : pcto > 0 ? `<span class="badge num">Promo −${pcto}%</span>` : p.rotativo ? '<span class="badge">Rotativo</span>' : "";
      return `<article class="item">
        <button class="ph ${p.foto ? "foto" : ""}" data-open="${p.id}" aria-label="Ver ${esc(nameOf(p))}">${badge}${picsHtml(p, tab === "dirty" ? p.nombre + " en vaso transparente" : "Mochi de " + p.nombre + " entero y cortado", "img/mochito-lie.png")}</button>
        <h3>${esc(p.nombre)}</h3><p class="desc">${esc(p.desc)}</p>${tab === "mochi" ? stockLine(p) : ""}
        <div class="row">${precio}${agot || (tab === "mochi" && sinStock(p)) ? "" : `<button class="add" style="margin-left:auto" ${tab === "dirty" ? `data-open="${p.id}"` : `data-quick="${p.id}"`} aria-label="Sumar ${esc(nameOf(p))}">+</button>`}</div>
      </article>`;
    }).join("") + (tab === "dirty"
      ? `<button class="next-cat" data-goto="mochi"><span class="nc-th"><img src="img/sm/mochi-sakura.webp" alt=""></span><b>¿Y para acompañar?</b><span class="cta">Ver los ${on(MOCHIS).length} mochis →</span></button>`
      : `<button class="next-cat" data-goto="dirty"><span class="nc-th"><img src="img/dirty-caramel.webp" alt=""></span><b>¿Y para tomar?</b><span class="cta">Ver los ${on(DIRTY).length} dirty lattes →</span></button>`);
    $("#panelExtra").innerHTML = "";
    document.querySelectorAll(".sw").forEach((t) => t.setAttribute("aria-selected", String(t.id === "tab-" + tab)));
    $("#panel").setAttribute("aria-labelledby", "tab-" + tab);
    $("#grid").scrollLeft = 0; dots("grid");
  }
  // lo que trae cada compra web, según lo que está prendido en el panel
  function beneficios() {
    const c = club(), m = S.maquinita || {}, k = S.stickers || {}, out = [];
    const spp = c.sellos_por_pedido ?? 1, meta = c.meta || 8, fc = Math.max(0, Math.min(50, Math.round(m.fichas_compra ?? 5)));
    if (clubOn()) out.push({ ico: "⭐", t: `${spp === 1 ? "1 sello" : spp + " sellos"} del Setto Club`, s: `Con ${meta} sellos tenés premio` });
    if (m.activo !== false && fc) out.push({ ico: "🎰", t: `${fc} fichas para la maquinita`, s: "Más tiradas, más chances de premio" });
    if (k.activo && /^https:\/\//.test(k.link || "")) out.push({ ico: "💬", t: "Stickers de Mochito", s: "Para tus chats de WhatsApp" });
    if (regaloOn()) out.push({ ico: "🎁", t: "Un regalo en tu pedido", s: "Sorpresa, viene con lo que pediste" });
    return out;
  }
  function renderBeneficios() {
    // el sello ya lo cuentan los pasos 2 y 3: acá van solo los extras, como etiquetas del paso 1
    const b = beneficios().filter((x) => x.ico !== "⭐"), box = $("#clubBenef"); if (!box) return;
    box.hidden = !b.length;
    $("#clubBenefList").innerHTML = b.map((x) => `<span class="cx" title="${esc(x.s)}"><span aria-hidden="true">${x.ico}</span>${esc(x.t)}</span>`).join("");
  }
  function renderGiftHome() {
    const sec = $("#giftcards"); if (!sec) return;
    const ds = gdis(); sec.hidden = gcfg().activo === false || !ds.length; if (sec.hidden) return;
    $("#gchBuy").dataset.gcpick = ds[0];
    $("#gchCards").innerHTML = ds.slice(0, 3).map((k, i) => gcardHtml(k, 0, "button", `data-gcpick="${k}" style="--i:${i}" aria-label="Gift card ${esc(gnombre(k))}"`)).join("");
  }
  /* Premios del podio (los mismos códigos que manda la automática "Premio del Top N del mes" el día 1; migración 068).
     Si cambian los premios en Panel → Campañas, cambiarlos acá también. */
  const PREMIO_TOP_MIN = 5500;
  // foto: la del más vendido de la carta (pedidos entregados al 17/11: Caramel Vanilla Dirty y mochi de Oreo); si no está, el primero disponible
  const PREMIOS_TOP = {
    1: { txt: "Bebida de regalo", foto: () => fotoPremio(DIRTY, "dirty-caramel", "img/dirty-caramel.webp") },
    2: { txt: "Mochi de regalo", foto: () => fotoPremio(MOCHIS, "mochi-oreo", "img/mochi-oreo.webp") },
    3: { txt: "Descuento en tu pedido", pct: "10%" },
  };
  function fotoPremio(lista, id, porDefecto) {
    const ok = (x) => x && x.img && !x.agotado;
    const p = [lista.find((x) => x.id === id), ...lista].find(ok);
    return IMG(p ? p.img : porDefecto, 160);
  }
  // el texto del premio sale de Panel → Club → Top (settings.top_club.premios); si está vacío, el de PREMIOS_TOP
  function premioTopTxt(pos) {
    const t = String((((S.top_club || {}).premios) || [])[pos - 1] || "").trim();
    return t || (PREMIOS_TOP[pos] || {}).txt || "";
  }
  function premioTopHtml(pos) {
    const p = PREMIOS_TOP[pos]; if (!p) return "";
    const txt = premioTopTxt(pos), pct = (txt.match(/\d+\s*%/) || [p.pct])[0];
    const ic = p.foto ? `<img src="${esc(p.foto())}" alt="" loading="lazy" decoding="async">` : `<b>${esc(pct)}</b>`;
    return `<span class="tpremio"><span class="tpic${p.foto ? "" : " pct"}">${ic}</span><span class="tptx"><small>Premio</small>${esc(txt.charAt(0).toUpperCase() + txt.slice(1))}</span></span>`;
  }
  /* Top del mes del Club: la base solo devuelve nombre corto, compras y sellos (nunca plata ni celular) */
  async function renderTopClub() {
    const sec = $("#topclub"); if (!sec || !API.topClubPublico) return;
    let r; try { r = await API.topClubPublico(); } catch (_) { return; } // sin la migración 067: la sección queda oculta
    const l = (r && r.activo && r.top) || [];
    if (l.length < 3 || (S.club || {}).activo === false) { sec.hidden = true; $("#dTop").hidden = true; $("#lsTop").hidden = true; renderDestacados(); return; }
    const meta = r.meta || 8, mes = new Date().toLocaleDateString("es-AR", { month: "long" });
    $("#t-top").textContent = `Top de ${mes}`;
    $("#topList").innerHTML = l.map((x) => `<li class="topit${x.pos <= 3 ? " p" + x.pos : ""}">
      ${x.pos === 1 ? '<img class="tmochi" src="img/mochito-campeon.png" alt="" loading="lazy" decoding="async">' : ""}<span class="tpos" aria-label="Puesto ${x.pos}">${x.pos}</span>
      <span class="tname">${esc(x.nombre)}</span>${x.gastado_aprox ? `<span class="tgasto">$${Math.round(x.gastado_aprox / 1000).toLocaleString("es-AR")} mil</span>` : ""}
      <span class="tmeta">${x.compras} ${x.compras === 1 ? "compra" : "compras"} · ${x.sellos}/${meta} sellos</span>${premioTopHtml(x.pos)}</li>`).join("");
    const prox = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1).toLocaleDateString("es-AR", { month: "long" });
    $("#topPremioNota").textContent = `El 1 de ${prox}, el podio recibe su premio por WhatsApp: un código personal para pedir en la web, válido 7 días. Para usar la bebida o el mochi de regalo, sumá ${money(PREMIO_TOP_MIN)} en otros productos.`;
    sec.hidden = false;
    $("#dTopTit").textContent = `Top de ${mes}`;
    const TOPN = 5; // en la tarjeta se ven los primeros 5; el resto, en "Ver ranking completo"
    $("#dTopList").innerHTML = l.slice(0, TOPN).map((x) => `<li class="dt${x.pos <= 3 ? " d" + x.pos : ""}">
      <span class="dtpos" aria-label="Puesto ${x.pos}">${x.pos === 1 ? '<img src="img/mochito-campeon.png" alt="" loading="lazy" decoding="async">' : x.pos}</span>
      <span class="dtn"><b>${esc(x.nombre)}</b>${x.pos <= 3 && premioTopTxt(x.pos) ? `<small class="dtpr">🎁 Gana ${esc(premioTopTxt(x.pos).charAt(0).toLowerCase() + premioTopTxt(x.pos).slice(1))}</small>` : ""}</span>
      ${x.gastado_aprox ? `<span class="dtg">$${Math.round(x.gastado_aprox / 1000).toLocaleString("es-AR")} mil</span>` : ""}</li>`).join("");
    $("#dTopMas").hidden = l.length <= TOPN;
    $("#dTop").hidden = false; $("#lsTop").hidden = PAGE !== "listo"; renderDestacados(); // /listo y /gracias: botón arriba que baja al podio
  }
  /* ---------- /gracias: CTA de la membresía de café (settings.membresias, se vende en el local o por WhatsApp) ---------- */
  function renderMembresiaCta() {
    const sec = $("#mbr"); if (!sec) return;
    const m = S.membresias || {}, planes = (m.planes || []).filter((p) => p && p.combos > 0 && p.precio > 0);
    const tile = $("#lsMbrTile");
    sec.hidden = !GRACIAS || m.activo === false || !planes.length || !S.whatsapp; if (tile) tile.hidden = sec.hidden;
    const sr = $("#lsSrs"); if (sr) sr.hidden = !GRACIAS || !selloResOn(); // sello de regalo por la reseña de la primera compra (Panel → Ajustes → Setto Club)
    const rn = $("#lsResNum"); if (rn && GRACIAS) rn.textContent = sec.hidden ? "2" : "3"; // en /gracias: sellos, membresía, reseña
    if (sec.hidden) return;
    const sem = (d) => (d % 7 === 0 ? (d / 7 === 1 ? "1 semana" : d / 7 + " semanas") : d + " días");
    const zona = ((m.envios || {}).zona || "").trim();
    $("#mbrTxt").textContent = `${m.combo || "Café caliente + medialuna"}. Lo retirás en el local${zona ? ", o te lo llevamos caminando y sin cargo " + zona.charAt(0).toLowerCase() + zona.slice(1) : ""}.`;
    $("#mbrPlanes").innerHTML = planes.map((p, i) => `<div class="mbr-pl${i === 0 ? " f" : ""}"><b>${esc(p.nombre)}</b><span>${p.combos} combos · ${esc(sem(p.dias || 14))}</span><em class="num">${esc(money(p.precio))}</em><small>${esc(money(Math.round(p.precio / p.combos)))} cada combo</small></div>`).join("");
    $("#mbrBtn").href = `https://wa.me/${S.whatsapp}?text=${encodeURIComponent("¡Hola Setto! Quiero la membresía de café ☕ ¿Me contás cómo me sumo?")}`;
  }
  function renderClubInfo() {
    const c = S.club || {};
    $("#club").hidden = c.activo === false;
    const spp = c.sellos_por_pedido ?? 1;
    $("#clubTit").textContent = `${spp === 1 ? "1 sello" : spp + " sellos"} por pedido`;
    // el premio en negrita: "un set de regalo" y el "% off"
    const premio = esc(premioTxt()).replace("un set de regalo", "<b>un set de regalo</b>").replace(/(\d+% off)/, "<b>$1</b>");
    $("#clubPremio").innerHTML = `Con ${c.meta || 8} sellos, tu pedido viene con ${premio}.` + (c.minimo > 0 ? ` Suman los pedidos desde ${esc(money(c.minimo))}.` : "");
    renderValor();
    if (GRACIAS && c.activo !== false) $("#clubIntro").textContent = "Cada compra suma sellos, en el local o en la web.";
    // link "Ver mi tarjeta" del WhatsApp del local (?tarjeta=<celular>#club): busca la tarjeta sola una vez
    if (tarjetaAlCargar && c.activo !== false && $("#cardForm")) {
      $("#cardPhone").value = tarjetaAlCargar; tarjetaAlCargar = "";
      $("#cardForm").requestSubmit(); setTimeout(() => $("#club").scrollIntoView({ behavior: "smooth" }), 300);
    }

    renderBeneficios();
    $("#mnavClub").hidden = !clubOn(); document.querySelectorAll("[data-clubtag]").forEach((t) => (t.hidden = !clubOn()));
    drawStamps(0, c.meta || 8, true);
  }
  function drawStamps(n, meta, ejemplo) {
    meta = Math.max(1, Math.min(20, meta | 0));
    $("#stamps").innerHTML = Array.from({ length: meta }, (_, i) => {
      const last = i === meta - 1, filled = i < n;
      if (last) return `<div class="stamp gift ${filled ? "on" : ""}">${filled ? "¡Listo!" : "Premio"}</div>`;
      return `<div class="stamp ${filled ? "on" : ""}">${filled ? '<img src="img/sm/mochito-run.webp" alt="">' : i + 1}</div>`;
    }).join("");
    $("#stamps").style.opacity = ejemplo ? ".55" : "1";
  }
  /* ---------- maquinita en la landing: los rodillos giran un toque y se abre en un pop up ---------- */
  const MAQ_BASE = ["img/mochito-cup.png", "img/mochi-frutilla.webp", "img/mochi-oreo.webp", "img/dirty-caramel.webp", "img/dirty-strawberry.webp"];
  let MQ_IMG = MAQ_BASE;
  function renderMaquinita() {
    const off = !maqOn();
    document.querySelectorAll("[data-navmaq]").forEach((a) => (a.hidden = off)); // link del menú: solo con la maquinita prendida
    const n = Math.max(1, Math.min(5, Math.round(+(S.maquinita || {}).fichas_dia || 1)));
    const fc = Math.max(0, Math.min(50, Math.round((S.maquinita || {}).fichas_compra ?? 5)));
    $("#mqCompra").textContent = `Cada compra suma ${fc} fichas`; $("#mqCompra").closest("li").hidden = !fc;
    $("#dMaqDia").textContent = `${n === 1 ? "1 tirada gratis" : n + " tiradas gratis"} por día`;
    const sim = (S.maquinita || {}).simbolos || [];
    MQ_IMG = MAQ_BASE.map((d, i) => IMG((sim[i] && sim[i].img) || d, 128)); // Panel → Maquinita → símbolos
    $("#dMaq").hidden = off;
    $("#dMaqTx").textContent = "¡Tragamonedas con premios para tu siguiente compra!";
    document.querySelectorAll("#mqCard .mq-strip").forEach((st, i) => { st.innerHTML = `<img src="${esc(MQ_IMG[i])}" alt="" loading="lazy" decoding="async">`; });
    renderDestacados();
  }
  function abrirMaq() {
    const f = $("#mqFrame"); if (!f.getAttribute("src")) f.src = "maquinita.html?embed";
    $("#mqView").hidden = false; document.body.style.overflow = "hidden"; $("[data-mqclose]").focus();
  }
  window.SettoMaquinita = abrirMaq; // Mochito la abre desde su globo
  // la maquinita ya no tiene página propia: /maquinita y /?maquinita abren el pop up
  let tarjetaAlCargar = PAGE === "home" || GRACIAS ? String(new URLSearchParams(location.search).get("tarjeta") || "").replace(/\D/g, "").slice(0, 15) : "";
  let maqAlCargar = new URLSearchParams(location.search).has("maquinita"); // se abre cuando llegan los ajustes
  if (maqAlCargar) { try { history.replaceState(null, "", location.pathname + (PAGE !== "home" ? "?p=" + PURL : "") + location.hash); } catch (_) {} }
  // link directo a un producto para anuncios y WhatsApp: /?producto=set-yoru o /?producto=spooky-set (id o nombre). Abre su ficha cuando llega la carta.
  let prodAlCargar = PAGE === "home" ? String(new URLSearchParams(location.search).get("producto") || "").trim().toLowerCase().slice(0, 60) : "";
  const slugProd = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  function abrirProductoDelLink() {
    if (!prodAlCargar) return;
    const todos = [...SETS, ...DIRTY, ...MOCHIS, ...ESP, ...PROMOS], p = todos.find((x) => x.id === prodAlCargar) || todos.find((x) => slugProd(x.nombre) === prodAlCargar);
    if (!p) return; // puede llegar en la carta nueva (la guardada es vieja): se prueba de nuevo
    prodAlCargar = "";
    try { history.replaceState(null, "", location.pathname + location.search.replace(/([?&])producto=[^&]*&?/, "$1").replace(/[?&]$/, "") + location.hash); } catch (_) {} // el origen ya se guardó (js/origen.js corre antes)
    const sec = enFinde(p) ? "#finde" : p.categoria === "set" ? "#sets" : p.categoria === "especial" ? "#especial" : "#carta";
    if (sec === "#carta" && ["dirty", "mochi", "promo"].includes(p.categoria)) { tab = p.categoria; renderCarta(); }
    const el = $(sec); if (el) el.scrollIntoView({ block: "start" });
    if (!p.agotado) setTimeout(() => openSheet(p.id), 250);
  }
  // gift cards abiertas desde /listo: el "volver" vuelve a /listo
  if (PAGE === "gift-cards" && new URLSearchParams(location.search).get("desde") === "listo") {
    const v = document.querySelector("#regalo .volver"); if (v) { v.href = "/?p=listo"; v.textContent = "← Volver"; }
  }
  function cerrarMaq() { $("#mqView").hidden = true; document.body.style.overflow = ""; maqSug = { tel: null, premios: [] }; if (view === "cart" && $("#drawer").classList.contains("on")) { drawDrawer(); const t = $("[data-cxmaq]"); if (t) t.focus(); } } // si ganó, el carrito vuelve a mirar sus premios

  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-mqclose]") || e.target.id === "mqView") return cerrarMaq();
    const a = e.target.closest("[data-maq]"); if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    const card = a.closest("#mqCard"); if (!card) return abrirMaq();
    abrirMaq(); // se abre al instante; la palanca y los rodillos de la mini se mueven detrás
    if (mqGirando) return; mqGirando = true;
    card.classList.add("tirando");
    setTimeout(() => girarMini(() => { mqGirando = false; card.classList.remove("tirando"); }), 380);
  });
  let mqGirando = false;
  function girarMini(done) {
    const reels = [...document.querySelectorAll("#mqCard .mq-reel")];
    if (!reels.length || matchMedia("(prefers-reduced-motion: reduce)").matches) return done();
    const h = reels[0].getBoundingClientRect().height;
    reels.forEach((r, i) => {
      const st = r.querySelector(".mq-strip"), last = st.lastElementChild, imgs = [last ? last.getAttribute("src") : MQ_IMG[i]];
      for (let k = 0; k < 8 + i * 3; k++) imgs.push(MQ_IMG[Math.floor(Math.random() * MQ_IMG.length)]);
      st.style.transition = "none"; st.style.transform = "translateY(0)";
      st.innerHTML = imgs.map((x) => `<img src="${esc(x)}" alt="">`).join(""); void st.offsetHeight;
      st.style.transition = `transform ${450 + i * 150}ms cubic-bezier(.3,.1,.3,1)`; st.style.transform = `translateY(${-(imgs.length - 1) * h}px)`;
    });
    setTimeout(done, 800);
  }
  /* Top del mes completo: pop up desde la tarjeta del Club */
  function abrirTop() { if ($("#topclub").hidden) return; $("#topPop").hidden = false; document.body.style.overflow = "hidden"; $("[data-topclose]").focus(); }
  function cerrarTop() { $("#topPop").hidden = true; document.body.style.overflow = ""; const b = $("[data-topopen]"); if (b) b.focus(); }
  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-topopen]")) return abrirTop();
    if (e.target.closest("[data-topclose]") || e.target.id === "topPop") cerrarTop();
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#topPop").hidden) { e.preventDefault(); cerrarTop(); } });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#mqView").hidden) { e.preventDefault(); cerrarMaq(); } });
  // [["12:00","18:00"],["15:00","21:00"]] → [["12:00","21:00"]]
  function unirFranjas(rs) {
    const o = rs.map(([a, b]) => [a, b]).sort((x, y) => hhmm(x[0]) - hhmm(y[0])), out = [];
    for (const f of o) { const u = out[out.length - 1]; if (u && hhmm(f[0]) <= hhmm(u[1])) { if (hhmm(f[1]) > hhmm(u[1])) u[1] = f[1]; } else out.push(f); }
    return out;
  }
  // [1,2,3,4,5,6] → "Lunes a sábado"; días sueltos → "Lun, mié y vie"; todos → "Todos los días"
  function diasTxt(ds) {
    const N = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"], d = [...new Set(ds.map(Number))].sort((a, b) => a - b);
    if (!d.length) return ""; if (d.length === 7) return "Todos los días";
    const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1);
    const seguido = d.every((x, i) => i === 0 || x === d[i - 1] + 1);
    if (seguido && d.length > 2) return cap(N[d[0]]) + " a " + N[d[d.length - 1]];
    const t = d.map((x) => N[x].slice(0, 3)); return cap(t.length > 1 ? t.slice(0, -1).join(", ") + " y " + t[t.length - 1] : t[0]);
  }
  function renderFooter() {
    // Horario: sale de Ajustes → Horarios de retiro. Las franjas que se pisan o se tocan se muestran unidas (12–18 + 15–21 = 12 a 21)
    const r = S.retiro || { rangos: [] }, rs = unirFranjas((r.rangos || []).filter(([a, b]) => !(r.apagadas || []).includes(a + "-" + b)));
    const hs = (x) => x.replace(/^0/, "").replace(":00", "");
    HORARIO = rs.length ? "De " + rs.map(([a, b]) => hs(a) + " a " + hs(b)).join(" y de ") + " hs." : "";
    const dias = diasTxt(r.dias || []);
    $("#footHours").textContent = HORARIO ? (dias ? dias + ", d" : "D") + HORARIO.slice(1) : "";
    // Dónde: si la Ubicación está prendida, la dirección; si no, por WhatsApp
    const u = S.ubicacion || {}, q = (u.mapa || "").trim(), fd = $("#footDonde");
    if (fd) fd.innerHTML = u.activo && q ? `Local en ${esc(q.replace(/,.*$/, ""))} · <a href="/#ubicacion">Ver mapa</a>. Envíos: el costo te lo pasamos por WhatsApp.` : "Local en San Luis 1834, Mar del Plata. Envíos: el costo te lo pasamos por WhatsApp.";
    $("#waNum").textContent = S.whatsapp_visible || API.prettyPhone(S.whatsapp);
    $("#mnavWa").textContent = S.whatsapp_visible || API.prettyPhone(S.whatsapp);
    $("#navWa").href = `https://wa.me/${S.whatsapp}?text=${encodeURIComponent(window.SettoMSG.render("consulta", {}, S))}`;
  }
  function renderBadge() {
    try { refreshStockUI(); } catch (_) {}
    $("#cartCount").textContent = units();
    $("#mbar").classList.toggle("on", units() > 0 && !$("#drawer").classList.contains("on") && !$("#sheet").classList.contains("on"));
    $("#mbarTot").textContent = money(total()) + " · " + units() + (units() === 1 ? " ítem" : " ítems");
  }
  function dots(id) {
    const rail = document.getElementById(id), d = document.querySelector(`.dots[data-for="${id}"]`);
    if (!d) return;
    d.innerHTML = Array.from(rail.children).map((_, i) => `<i class="${i === 0 ? "on" : ""}"></i>`).join("");
  }
  function onRail(e) {
    const rail = e.target, d = document.querySelector(`.dots[data-for="${rail.id}"]`); if (!d || !rail.children.length) return;
    const w = rail.children[0].getBoundingClientRect().width + 14;
    const i = Math.min(rail.children.length - 1, Math.round(rail.scrollLeft / w));
    d.querySelectorAll("i").forEach((el, k) => el.classList.toggle("on", k === i));
  }
  ["espGrid", "setsGrid", "grid"].forEach((id) => document.getElementById(id).addEventListener("scroll", onRail, { passive: true }));

  /* ---------- hoja de producto ---------- */
  let sheetState = null;
  function openSheet(id) {
    const p = find(id); if (!p) return;
    sheetState = { p, sz: unit(p) ? "" : "12 oz", qty: 1, leche: persOn(p) ? (leches()[0] || {}).nombre || "" : "", sin: [], beb: bebOpts(p).length === 1 ? bebOpts(p)[0].id : "", mochis: {}, rvOpen: false, sinOpen: false, ingOpen: false };
    drawSheet();
    px("ViewContent", { content_type: "product", content_ids: [p.id], content_name: nameOf(p), value: Number(priceOf(p, sheetState.sz)) || 0 });
    $("#sheet").classList.add("on"); $("#scrim").classList.add("on"); renderBadge();
    setTimeout(() => $("#sheet .x").focus(), 60);
  }
  // "sacar ingredientes": opcional y cerrado por defecto. Se guarda igual que antes ("Sin hielo"…); en la web se muestra "Hielo" tachado
  // para que nadie lea "Sin endulzante" como algo que se agrega.
  const sinLabel = (x) => { const t = String(x).replace(/^\s*sin\s+/i, ""); return t.charAt(0).toUpperCase() + t.slice(1); };
  function sinHtml(sin) {
    const open = sheetState.sinOpen, el = sin.filter((x) => sinOpts().includes(x));
    return `<div class="sacar${open ? " on" : ""}">
      <button type="button" class="sacar-q" data-sintoggle aria-expanded="${open}" aria-controls="sSin"><span><b>¿Querés sacarle algún ingrediente a tu bebida?</b><small>${el.length ? esc(el.join(" · ")) : "Opcional · viene como figura en la carta"}</small></span><i aria-hidden="true">${open ? "▴" : "▾"}</i></button>
      <div id="sSin" ${open ? "" : "hidden"}><p class="sacar-h">No hace falta elegir nada. Tocá solo lo que no quieras que lleve.</p>
      <div class="chips sacar-c">${sinOpts().map((x) => `<button data-sin="${esc(x)}" aria-pressed="${sin.includes(x)}" aria-label="${esc(x)}"><i aria-hidden="true">${sin.includes(x) ? "✕" : "−"}</i>${esc(sinLabel(x))}</button>`).join("")}</div></div></div>`;
  }
  /* ingredientes a la vista (Panel → Ajustes → Ingredientes de la ficha): círculos con la foto de la textura y un desplegable
     cerrado con lo que contiene. Sin foto se ve un círculo crema con el nombre. Los sets suman los de su bebida y su mochi. */
  const ingCfg = () => S.ingredientes || {};
  function ingDe(p) {
    const c = ingCfg(), lista = c.lista || [], por = c.productos || {}, ids = [];
    const suma = (id) => ((por[id] || {}).ids || []).forEach((x) => { if (!ids.includes(x)) ids.push(x); });
    suma(p.id);
    if (!ids.length && p.oferta_de) { const b = find(p.oferta_de); if (b && b !== p) return ingDe(b); }
    if (!ids.length && p.categoria === "set") { suma(p.set_bebida); suma(p.set_mochi); }
    const items = ids.map((x) => lista.find((i) => i.id === x)).filter((i) => i && i.nombre);
    const cont = [(por[p.id] || {}).contiene, ...(p.categoria === "set" && !((por[p.id] || {}).contiene || "").trim() ? [(por[p.set_bebida] || {}).contiene, (por[p.set_mochi] || {}).contiene] : [])]
      .map((x) => String(x || "").trim()).filter(Boolean);
    return { items, contiene: [...new Set(cont)].join(" · ") };
  }
  function ingHtml(p) {
    const c = ingCfg(); if (c.activo === false || tapado(p)) return "";
    const { items, contiene } = ingDe(p); if (!items.length) return "";
    const open = sheetState.ingOpen;
    return `<section class="ing" aria-labelledby="ingT"><h4 id="ingT">${esc(c.titulo || "Lo que lleva")}</h4>${c.texto ? `<p class="ing-tx">${esc(c.texto)}</p>` : ""}
      <ul class="ing-row">${items.map((i) => `<li>${i.img ? `<span class="ing-c"><img src="${esc(IMG(i.img, 160))}" alt="" loading="lazy"></span>` : `<span class="ing-c vacio" aria-hidden="true">${esc(i.nombre)}</span>`}<small>${esc(i.nombre)}</small></li>`).join("")}</ul>
      <div class="ing-dd${open ? " on" : ""}"><button type="button" class="ing-q" data-ingtoggle aria-expanded="${open}" aria-controls="ingL"><b>¿Qué contiene?</b><i aria-hidden="true">${open ? "▴" : "▾"}</i></button>
        <div id="ingL" ${open ? "" : "hidden"}><p><b>Ingredientes:</b> ${esc(items.map((i) => i.nombre).join(", "))}.</p>${contiene ? `<p><b>Contiene:</b> ${esc(contiene)}</p>` : ""}${c.aviso ? `<p class="ing-av">${esc(c.aviso)}</p>` : ""}</div></div></section>`;
  }
  function drawSheet() {
    const { p, sz, qty, leche, sin, beb } = sheetState, k = kind(p);
    const bebSel = eligeBeb(p) ? `<div id="sBeb"><span class="eyebrow">Elegí la bebida</span><div class="chips" style="margin-top:8px">${bebOpts(p).map((x) => `<button data-beb="${esc(x.id)}" aria-pressed="${x.id === beb}">${esc(x.nombre.trim())}</button>`).join("")}</div></div>` : "";
    const custom = persOn(p) ? `${leches().length ? `<div><span class="eyebrow">Leche${fmt(p) === "set" ? " de la bebida" : ""}</span><div class="chips lechas" style="margin-top:8px">${leches().map((l) => `<button data-leche="${esc(l.nombre)}" aria-pressed="${l.nombre === leche}">${esc(l.nombre)}${Number(l.precio) > 0 ? ` <span class="num">+${money(l.precio)}</span>` : ""}</button>`).join("")}</div></div>` : ""}
      ${sinOpts().length ? sinHtml(sin) : ""}` : "";
    const opts = unit(p) ? "" : `<div><span class="eyebrow">Tamaño</span><div class="opts" style="margin-top:8px">${["12 oz", "16 oz"].map((oz) => {
      const sv = k === "set" ? suelto(p, oz) : k === "premium" ? antesDe(p, oz) : cartaAntes(p, oz), pv = p.precios[oz];
      const pr = sv > pv ? `<s>${money(sv)}</s>${money(pv)} <em class="pct">${enFinde(p) ? "Ahorrás " + money(sv - pv) : "−" + Math.round(((sv - pv) / sv) * 100) + "%"}</em>` : money(pv);
      return `<button class="opt" data-sz="${oz}" aria-pressed="${oz === sz}"><span class="rd"></span><b>${oz.toUpperCase()}</b><span class="pp num">${pr}</span></button>`;
    }).join("")}</div></div>`;
    const box = esPromo(p) ? promoPickHtml(p) : "", falta = esPromo(p) ? promoCant(p) - boxList().length : 0;
    const sinSt = (sinStock(p) || (esPromo(p) && promoSinStock(p))) && !(k === "premium" && !espOpen());
    const blocked = p.agotado || sinSt || (k === "premium" && (!espOpen() || !(Number(bebida(p) ? p.precios[sz || "12 oz"] : p.precio) > 0))) || (esPromo(p) && !(Number(p.precio) > 0));
    $("#sheet").innerHTML = `<div class="sph"><img src="${esc(IMG(tapado(p) ? "img/mochito-lie.png" : p.img || "img/mochito-lie.png", 600))}" alt=""><button class="x" data-close aria-label="Cerrar">✕</button></div>
      <div class="sb">
        ${k === "premium" ? `<span class="eyebrow">${esPromoDia() ? esc(ESPC().titulo || "Promo") : "Edición especial"}${espOpen() ? "" : " · próximamente"}</span>${unit(p) && antesDe(p) > Number(p.precio) && Number(p.precio) > 0 ? `<p class="s-antes num">Precio normal <s>${money(antesDe(p))}</s> · hoy ${money(p.precio)} <em class="pct">−${Math.round(((antesDe(p) - p.precio) / antesDe(p)) * 100)}%</em></p>` : ""}` : esPromo(p) ? `<span class="eyebrow">Promo ✦ ${promoCant(p)} mochis en box</span>` : k === "set" ? `<span class="eyebrow">${esc(p.codigo || "")}${p.tema ? " ✦ " + esc(p.tema) : ""}</span>` : p.rotativo ? '<span class="eyebrow">Rotativo · consultá disponibilidad</span>' : ""}${k === "mochi" && cartaAntes(p) ? `<p class="s-antes num">Precio normal <s>${money(cartaAntes(p))}</s> · hoy ${money(p.precio)} <em class="pct">−${Math.round(((cartaAntes(p) - p.precio) / cartaAntes(p)) * 100)}%</em></p>` : ""}
        <h3 id="sTitle">${esc(nameOf(p))}</h3>
        <div class="s-row">${sheetRate(p)}<div class="qty" style="margin:0" ${esPromo(p) ? "hidden" : ""}><button data-sq="-1" aria-label="Restar uno">−</button><span class="num" style="min-width:18px;text-align:center">${qty}</span><button data-sq="1" aria-label="Sumar uno">+</button></div></div>
        <div class="s-rv" id="sRv" ${sheetState.rvOpen ? "" : "hidden"}>${sheetState.rvOpen ? sheetRvHtml(p) : ""}</div>
        <p class="muted">${esc(descOf(p))}</p>
        ${k === "premium" && !espOpen() ? "" : stockLine(p)}
        ${bebSel}
        ${box}
        ${opts}
        ${custom}
        ${ingHtml(p)}
        ${clubOn() && !blocked ? `<span class="clubtag">Tu pedido suma ${sellosTxt(spp())} del Setto Club</span>` : ""}
        <div class="act">
        ${blocked ? `<span class="btn big" style="flex:1;opacity:.7;box-shadow:none;background:var(--bg-2);color:var(--ink);cursor:default">${p.agotado ? "Agotado" : sinSt ? "Sin stock hoy" : "Todavía no disponible"}</span>` : falta > 0 ? `<button class="btn solid big" id="sheetAdd">Elegí ${falta} ${falta === 1 ? "mochi" : "mochis"} más</button>` : `<button class="btn solid big" id="sheetAdd">Agregar · <span class="num">${money((priceOf(p, sz) + lechePrecio(leche)) * qty)}</span></button>`}</div>
      </div>`;
  }
  /* reseñas dentro de la ficha: promedio con estrellas + desplegable */
  const PRV = {};
  const estrellas = (v) => `<span class="stars5" aria-hidden="true"><span>★★★★★</span><span style="width:${Math.max(0, Math.min(100, (v / 5) * 100))}%">★★★★★</span></span>`;
  function sheetRate(p) {
    const r = RATINGS[p.id];
    if (!r || !r.cantidad) return `<span class="s-rate none">${estrellas(0)}<small>Todavía sin reseñas</small></span>`;
    return `<span class="s-rate">${estrellas(r.promedio)}<b class="num">${String(r.promedio).replace(".", ",")}</b><button class="s-rvbtn" data-rvtoggle aria-expanded="${sheetState.rvOpen}" aria-controls="sRv">${r.cantidad} reseña${r.cantidad > 1 ? "s" : ""} <i>${sheetState.rvOpen ? "▴" : "▾"}</i></button></span>`;
  }
  function sheetRvHtml(p) {
    const d = PRV[p.id];
    if (!d) return '<p class="loading">Cargando reseñas…</p>';
    if (d.error) return `<p class="muted">${esc(d.error)}</p>`;
    if (!d.items || !d.items.length) return '<p class="muted">Todavía no hay reseñas publicadas de este producto.</p>';
    const n = d.cantidad || d.items.length, bars = [5, 4, 3, 2, 1].map((k) => { const c = (d.por_estrella || {})[k] || 0; return `<div class="sb-bar"><span>${k}★</span><i><b style="width:${n ? (c / n) * 100 : 0}%"></b></i><small>${c}</small></div>`; }).join("");
    return `<div class="s-rvsum"><div class="s-rvbig"><b class="num">${String(d.promedio).replace(".", ",")}</b>${estrellas(d.promedio)}<small>${n} reseña${n > 1 ? "s" : ""}</small></div><div class="s-bars">${bars}</div></div>
      <div class="s-rvlist">${d.items.map(rvCard).join("")}</div>`;
  }
  async function cargarRvProducto(p) {
    if (!PRV[p.id]) { try { PRV[p.id] = API.productReviews ? await API.productReviews(p.id) : { items: [] }; } catch (e) { PRV[p.id] = { error: e.message || "No pudimos cargar las reseñas" }; } }
    if (sheetState && sheetState.p.id === p.id && sheetState.rvOpen) { const el = $("#sRv"); if (el) el.innerHTML = sheetRvHtml(p); }
  }
  document.addEventListener("click", (e) => {
    if (!e.target.closest("[data-rvtoggle]") || !sheetState) return;
    sheetState.rvOpen = !sheetState.rvOpen; drawSheet();
    if (sheetState.rvOpen) { cargarRvProducto(sheetState.p); const el = $("#sRv"); if (el) el.scrollIntoView({ behavior: "smooth", block: "nearest" }); }
  });
  function closeSheet() { $("#sheet").classList.remove("on"); if (!$("#drawer").classList.contains("on")) $("#scrim").classList.remove("on"); renderBadge(); }

  /* ---------- pedido ---------- */
  let HORARIO = "";
  /* cuántos pedidos en curso hay en cada turno (los listos y entregados ya no cuentan): al llegar al cupo, ese turno
     pasa a alta demanda y se sugiere el siguiente libre */
  let OCUP = null; // null = todavía no se pudo consultar; entonces no se bloquea nada
  const cupo = () => Math.max(0, Math.round(+((S.retiro || {}).cupoTurno ?? 3)));
  const ocupados = (f, h) => { if (!OCUP) return 0; const x = OCUP.find((o) => o.f === f && o.h === h); return x ? x.n : 0; };
  // un turno liberado a mano desde el panel acepta pedidos aunque esté lleno (vale ese día)
  const lleno = (f, h) => cupo() > 0 && ocupados(f, h) >= cupo() && !((S.retiro || {}).liberados || []).some((x) => x.fecha === f && x.hora === h);
  async function refrescarOcupados() {
    if (!API.turnosOcupados) return false;
    try { const l = await API.turnosOcupados(); if (l && JSON.stringify(l) !== JSON.stringify(OCUP)) { OCUP = l; return true; } } catch (_) {}
    return false;
  }
  // hoy y mañana: turnos para elegir, franjas cerradas y turnos llenos (se ven pero no se eligen) y un aviso si hace falta.
  // desde/hasta arman también los días de reserva (de pasado mañana a 6 días: hasta ahí llega turnos_ocupados)
  const RES_DESDE = 2, RES_HASTA = 6;
  const diaN = (d) => { const x = new Date(); x.setDate(x.getDate() + d); return x; };
  // con un producto en preventa en el carrito: arranca en esa fecha y la lista principal son los 2 primeros días que se atiende
  function ventana() {
    const pv = pvCarrito(); if (!pv) return { a: 0, b: RES_DESDE - 1 };
    let a = 0; while (a < RES_HASTA && fechaKey(diaN(a)) < pv) a++;
    let b = a, n = 0; for (let d = a; d <= RES_HASTA; d++) { if (franjasDia(diaN(d)).length) { b = d; if (++n === 2) break; } }
    return { a, b };
  }
  function horarios(desde, hasta, tope = 40) {
    if (desde === undefined) ({ a: desde, b: hasta } = ventana());
    const r = S.retiro || {}, now = new Date(), dias = [], avisos = [];
    let n = 0;
    for (let d = desde; d <= hasta && n < tope; d++) {
      const day = new Date(now); day.setDate(now.getDate() + d);
      const nom = d === 0 ? "Hoy" : d === 1 ? "Mañana" : day.toLocaleDateString("es-AR", { weekday: "long", day: "numeric" });
      const items = [], tapadas = [], llenos = [];
      for (const f of franjasDia(day)) {
        const turnos = [];
        for (let m = hhmm(f.a); m <= hhmm(f.b); m += r.cadaMin || 30) {
          const t = new Date(day); t.setHours(Math.floor(m / 60), m % 60, 0, 0);
          if (t - now < (r.anticipacionMin || 0) * 60000) continue;
          const h = t.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false });
          turnos.push({ txt: nom + " · " + h + " hs", h });
        }
        if (!turnos.length) continue; // ya pasó
        if (f.estado === "abierta") { turnos.forEach(({ txt, h }) => { const full = lleno(fechaKey(day), h); if (full) llenos.push(txt); items.push({ txt, ok: !full, hora: h }); if (!full) n++; }); }
        else { items.push({ txt: `${nom} · ${f.a} a ${f.b} · cerrado`, ok: false }); tapadas.push(f); }
      }
      if (!items.length) continue;
      if (llenos.length) {
        // el turno siguiente libre: el primero que quede después del último lleno
        const ix = items.findIndex((x) => x.txt === llenos[llenos.length - 1]), sig = items.slice(ix + 1).find((x) => x.ok);
        avisos.push(`${llenos.length === 1 ? "El turno de" : "Los turnos de"} ${llenos.map((t) => t.split(" · ")[1].replace(" hs", "")).join(", ")} ${d === 0 ? "de hoy" : d === 1 ? "de mañana" : "de ese día"} ${llenos.length === 1 ? "ya tiene" : "ya tienen"} muchos pedidos. ` + (sig ? `Te recomendamos ${sig.txt.split(" · ")[1].replace(" hs", "")} hs.` : "Elegí otro día y te lo preparamos tranquilos."));
      }
      if (tapadas.length) {
        const quedan = items.some((x) => x.ok);
        avisos.push(`${nom} ${tapadas.map(franjaTxt).join(" y ")} está cerrado. ` + (quedan ? "Podés elegir otro horario." : `${d === 0 ? "Hoy" : "Ese día"} no quedan horarios: elegí otro día.`));
      }
      dias.push({ nom, key: fechaKey(day), items });
    }
    return { dias, avisos, libres: dias.flatMap((g) => g.items.filter((x) => x.ok).map((x) => x.txt)) };
  }
  const reservas = () => horarios(Math.max(RES_DESDE, ventana().b + 1), RES_HASTA, Infinity);
  const slots = () => [...horarios().libres, ...reservas().libres];
  // una reserva (otro día) se paga solo por transferencia
  const esReserva = () => !!form.hora && reservas().libres.includes(form.hora);
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  function horaSelect(isEnv) {
    const H = horarios(), R = reservas(), r = S.retiro || {};
    if (form.hora && !H.libres.includes(form.hora) && !R.libres.includes(form.hora)) form.hora = ""; // se cerró la franja que había elegido
    const lab = isEnv ? "Horario de entrega" : "Horario de retiro";
    if (!H.libres.length && !R.libres.length) return `<div class="f" id="fHora"><span>${lab}</span><p class="hora-aviso">Por ahora no hay horarios para elegir. Escribinos por WhatsApp y lo vemos.</p></div>`;
    const opt = (o) => o.ok ? `<option ${o.txt === form.hora ? "selected" : ""}>${esc(o.txt)}</option>` : `<option disabled>${esc(o.txt)}${o.hora ? " · alta demanda" : ""}</option>`;
    const resDias = R.dias.filter((g) => g.items.some((x) => x.ok));
    // la reserva vive en el mismo select: "Reservar para otro día" → días → turnos de ese día
    if (form.hora && R.libres.includes(form.hora)) form.res = (R.dias.find((g) => g.items.some((x) => x.txt === form.hora)) || {}).key || form.res;
    let ops;
    if (form.res === "dias") ops = `<option value="">Elegí el día</option>${resDias.map((g) => `<option value="__d:${g.key}">${esc(cap(g.nom))}</option>`).join("")}<option value="__hoy">${pvCarrito() ? "← Volver" : "← Hoy o mañana"}</option>`;
    else if (form.res) { const g = R.dias.find((x) => x.key === form.res); ops = `<option value="">Elegí un horario</option>${g ? `<optgroup label="${esc(cap(g.nom))}">${g.items.map(opt).join("")}</optgroup>` : ""}<option value="__res">← Otro día</option>`; }
    else ops = `<option value="">Elegí un horario</option>${H.dias.map((g) => `<optgroup label="${esc(cap(g.nom))}">${g.items.map(opt).join("")}</optgroup>`).join("")}${resDias.length ? `<option value="__res">📅 Reservar para otro día</option>` : ""}`;
    const pv = pvCarrito(), pvAv = pv ? `<span class="hora-aviso">${esc(pvNombres().join(" y "))} ${pvNombres().length > 1 ? "están" : "está"} en preventa: ${isEnv ? "te lo llevamos" : "lo retirás"} desde el ${esc(pvTxt(pv))}.</span>` : "";
    return `<label class="f" for="fHora">${lab}${pvAv}${!form.res && H.avisos.length ? `<span class="hora-aviso">${H.avisos.map(esc).join("<br>")}</span>` : ""}<select id="fHora">${ops}</select><span class="hintf">${esc(HORARIO)} Pedí con al menos ${r.anticipacionMin || 0} minutos.</span></label>`;
  }
  // trae los horarios de nuevo: si cerraron una franja con la web abierta, el cliente no la puede elegir
  async function refrescarHorarios() {
    let cambio = false;
    if (API.getSetting) { try { const r = await API.getSetting("retiro"); if (r && JSON.stringify(r) !== JSON.stringify(S.retiro)) { S.retiro = r; cambio = true; } } catch (_) {} }
    if (await refrescarOcupados()) cambio = true;
    return cambio;
  }
  let view = "cart", sending = false;
  let form = { nombre: "", tel: "", hora: "", res: "", pago: "", nota: "", modo: "retiro", dir: "", dirExtra: "", premio: "", okWa: true, okAds: true }; // vienen tildadas (decisión de Isa); la versión del aviso lo deja registrado
  try { const f = JSON.parse(localStorage.getItem("setto-form") || "null"); if (f) { form.nombre = f.nombre || ""; form.tel = f.tel || ""; form.dir = f.dir || ""; form.dirExtra = f.dirExtra || ""; } } catch (_) {}
  let lastOrder = null;
  try { lastOrder = JSON.parse(sessionStorage.getItem("setto-last-order") || "null"); } catch (_) {}

  function buildMessage(o) {
    const lines = o.items.map((c) => `• ${c.qty}× ${c.nombre}${c.size ? ` (${c.size})` : ""} — ${money(c.subtotal)}` + (c.detalle ? `\n   ↳ ${c.detalle}` : ""));
    const envio = o.modo === "envio";
    const entrega = envio ? `Envío: ${o.retiro}\nDirección: ${o.direccion}` + (Number(o.costo_envio) > 0 ? "" : "\n(Costo de envío a coordinar)") : `Retiro: ${o.retiro}`;
    const premio = o.premio ? `\n\n🎁 Con este pedido completo mi tarjeta del Setto Club: ${o.premio_txt || "premio"}` : "";
    const M = window.SettoMSG, ini = M.render("pedido_inicio", { codigo: o.code, entrega: envio ? "con envío a domicilio" : "para retirar" }, S);
    const cierre = o.track ? M.render("pedido_cierre", { link: linkSeguir(o.track) }, S) : "";
    const transf = esTransf(o.pago) && aliasTransf() ? M.render("pedido_transferencia", { total: money(o.total), alias: aliasTransf(), titular: window.SettoMSG.transferencia(S).titular }, S) : "";
    return `${ini}\n\n${lines.join("\n")}\n\nTotal: ${money(o.total)}${premio}\n\nNombre: ${o.nombre}\n${entrega}\nPago: ${o.pago}` + (o.nota ? `\nNota: ${o.nota}` : "")
      + (transf ? `\n\n${transf}` : "") + (cierre ? `\n\n${cierre}` : "");
  }
  // alias de transferencia: se carga en Panel → Ajustes → Formas de pago (settings.transferencia)
  const aliasTransf = () => window.SettoMSG.transferencia(S).alias;
  const esTransf = (pago) => /transfer/i.test(pago || "");
  function transfHtml(total) { // alias a la vista + pedido de comprobante, cuando eligió transferencia
    const al = aliasTransf(), tit = window.SettoMSG.transferencia(S).titular;
    if (!al) return "";
    return `<div class="transf"><span class="eyebrow">Pagás por transferencia${total != null ? ` · <span class="num">${money(total)}</span>` : ""}</span>
      <div class="transf-al"><span>Alias: <b class="num">${esc(al)}</b></span><button type="button" class="back" data-copyalias>Copiar</button></div>${tit ? `<small>A nombre de ${esc(tit)}</small>` : ""}
      <small>Mandanos el comprobante por WhatsApp, en el mismo chat del pedido, y lo confirmamos.</small></div>`;
  }
  // muestra el número como lo va a usar Setto, para que vea si lo tipeó mal antes de mandar el pedido
  function telHint(v) {
    const ph = API.normPhone(v);
    if (ph) return `Te avisamos a <b class="num">${esc(API.prettyPhone(ph))}</b>. Con este número sumás sellos del Setto Club.`;
    if (String(v || "").replace(/\D/g, "").length >= 6) return `<span class="tel-mal">Revisá el número: código de área + número, por ejemplo 223 347-1277.</span>`;
    return "Con este número sumás sellos del Setto Club.";
  }
  const envioOn = () => !!(S.envio && S.envio.activo);
  const envioCosto = () => (envioOn() && form.modo === "envio" ? Math.max(0, Number(S.envio.costo) || 0) : 0);
  const fullDir = () => [form.dir.trim(), form.dirExtra.trim()].filter(Boolean).join(" · ");
  const linkSeguir = (t) => `${location.origin}${location.pathname.replace(/index\.html$/, "")}?seguir=${t}`;
  const waLink = (msg) => `https://wa.me/${S.whatsapp}?text=${encodeURIComponent(msg)}`;

  function openDrawer() {
    view = lastOrder && view === "sent" ? "sent" : "cart"; $("#drawer").classList.add("on"); $("#scrim").classList.add("on"); drawDrawer(); renderBadge(); setTimeout(() => $("#dClose").focus(), 50);
    closeMenu();
    if (API.normPhone(form.tel) && !(cardCache && cardCache.tel === API.normPhone(form.tel))) loadCard().then(() => { if (view === "cart" && $("#drawer").classList.contains("on")) drawDrawer(); });
  }
  function closeDrawer() { $("#drawer").classList.remove("on"); $("#scrim").classList.remove("on"); if (view === "sent") { view = "cart"; } renderBadge(); }
  function sugeridos() { // "¿Le sumás algo?": lo que hay hoy y no está en el pedido
    const ya = new Set(cart.map((c) => c.id));
    const ok = (p) => p.activo !== false && !p.agotado && !sinStock(p) && !ya.has(p.id) && (unit(p) ? Number(p.precio) : Number((p.precios || {})["12 oz"])) > 0;
    const esp = espOpen() ? on(ESP) : [], m = [...esp.filter(unit), ...MOCHIS], d = [...esp.filter((p) => fmt(p) === "dirty"), ...DIRTY], st = [...esp.filter((p) => fmt(p) === "set"), ...SETS];
    return [st, m, d].map((l) => l.find(ok)).filter(Boolean); // 3 nomás: un set, un mochi y un dirty
  }
  function sugHtml() {
    const l = sugeridos(); if (!l.length) return "";
    return `<div class="sug"><b class="sug-t">¿Le sumás algo?</b><div class="sug-r">${l.map((p) => `<div class="sug-i">
      <button class="sug-ph" data-open="${p.id}" aria-label="Ver ${esc(nameOf(p))}"><img src="${esc(IMG(p.img || "img/mochito-lie.png", 120))}" alt="" loading="lazy"></button>
      <button class="add sug-add" ${unit(p) ? `data-quick="${p.id}"` : `data-open="${p.id}"`} aria-label="Sumar ${esc(nameOf(p))}">+</button>
      <b>${esc(p.nombre)}</b><small class="num">${unit(p) ? "" : "Desde "}${money(unit(p) ? p.precio : p.precios["12 oz"])}</small></div>`).join("")}</div></div>`;
  }
  const giftCta = () => gcfg().activo === false ? "" : `<a class="gift-cta" href="/gift-cards" data-closedrawer><span class="gc-ico" aria-hidden="true">🎁</span><span><b>¿Es para regalar?</b><small>Mandá una gift card digital de Setto.</small></span><span class="go" aria-hidden="true">→</span></a>`;
  // debajo de Continuar: maquinita y club en pop up, sin cerrar el carrito
  const extrasCart = () => { const b = [maqOn() ? `<button class="cx-b" type="button" data-cxmaq>🎰 Probá suerte</button>` : "", clubOn() ? `<button class="cx-b" type="button" data-cxclub>⭐ Setto Club</button>` : ""].filter(Boolean);
    return b.length ? `<div class="cx">${b.join("")}</div>` : ""; };
  function abrirClubPop() { // igual que la sección del club, pero sin buscador: la tarjeta es solo para mirar
    const c = club(), meta = Math.max(2, Math.min(12, c.meta || 8)), d = cardCache && cardCache.tel === API.normPhone(form.tel) ? cardCache.data : null, n = d ? Math.min(d.sellos, meta) : 0, b = beneficios();
    const st = Array.from({ length: meta }, (_, i) => i === meta - 1 ? `<div class="stamp gift ${i < n ? "on" : ""}">${i < n ? "¡Listo!" : "Premio"}</div>` : `<div class="stamp ${i < n ? "on" : ""}">${i < n ? '<img src="img/sm/mochito-run.webp" alt="">' : i + 1}</div>`).join("");
    $("#cpBody").innerHTML = `<div class="cp-grid">
      <div class="next cp-next">
        <div><span class="k">1</span><span><b>Pedí desde la web</b></span></div>
        <div><span class="k">2</span><span><b>Recibilo y sumás ${sellosTxt(spp())}</b>${c.minimo > 0 ? `<small>En pedidos desde ${money(c.minimo)}.</small>` : ""}</span></div>
        <div><span class="k">3</span><span><b>Completá la tarjeta</b><small>El pedido que completa los ${meta} sellos viene con ${esc(premioTxt())}.</small></span></div>
      </div>
      <div class="stampcard cp-card" aria-label="Tarjeta de sellos">
        <div class="row1"><img src="img/logo.svg" alt="Setto"><span class="eyebrow">Club</span></div>
        <div class="stamps" style="--n:${meta}">${st}</div>
        <p class="muted">${d ? `Tenés ${n} de ${meta} sellos.` : "Cada pedido de la web suma un sello."}</p>
      </div>
      ${b.length ? `<div class="clubbenef cp-benef"><b>Con tu compra tenés beneficios exclusivos del club</b><ul>${b.map((x) => `<li><span class="bn-ico" aria-hidden="true">${x.ico}</span><span><b>${esc(x.t)}</b><small>${esc(x.s)}</small></span></li>`).join("")}</ul></div>` : ""}
    </div>`;
    $("#clubPop").hidden = false; $("[data-cpclose]").focus();
  }
  function cerrarClubPop() { $("#clubPop").hidden = true; if ($("#drawer").classList.contains("on")) { const t = $("[data-cxclub]"); if (t) t.focus(); } }
  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-cxmaq]")) return abrirMaq();
    if (e.target.closest("[data-cxclub]")) return abrirClubPop();
    if (e.target.closest("[data-cpclose]") || e.target.id === "clubPop") return cerrarClubPop();
  });
  function drawDrawer() {
    const body = $("#dBody"), foot = $("#dFoot");
    if (drawDrawer.v !== view) { body.scrollTop = 0; drawDrawer.v = view; } // cada paso arranca desde arriba
    $("#dBack").hidden = view !== "checkout" && view !== "buscar";
    if (view === "cart") {
      $("#dTitle").textContent = "Tu pedido";
      if (!cart.length) { body.innerHTML = `${trackHtml()}${maqCartHtml()}${cuponCartHtml()}<div class="empty"><img src="img/sm/mochito-cup.webp" alt=""><b>Todavía no sumaste nada</b><p class="muted" style="font-size:.9rem">Arrancá por un set: bebida + mochi.</p><div class="empty-acts"><a class="btn" href="#sets" data-closedrawer>Ver sets</a><button class="btn" id="toBuscar">Consultar mi pedido</button></div></div>`; foot.innerHTML = ""; return; }
      body.innerHTML = trackHtml() + maqCartHtml() + cuponCartHtml() + cart.map((c, i) => `<div class="line"><span class="th"><img src="${esc(IMG(c.img, 96))}" alt=""></span><div><b>${esc(c.nombre)}</b>${c.detalle ? `<small class="det">${esc(c.detalle)}</small>` : ""}<small>${c.size ? c.size.toUpperCase() + " · " : ""}${money(c.precio)} c/u</small>
        <div class="qty"><button data-q="${i}" data-d="-1" aria-label="Restar uno">−</button><span class="num">${c.qty}</span><button data-q="${i}" data-d="1" aria-label="Sumar uno">+</button></div></div>
        <span class="lp num">${money(c.precio * c.qty)}</span></div>`).join("") + sugHtml() + `<div class="ctas">${giftCta()}</div>`;
      const cOff = Math.min(cuponOff(), total()), mOff = Math.min(maqOff(), total() - cOff);
      foot.innerHTML = `${clubLine(true)}${mOff > 0 || cOff > 0 ? `<div class="tot" style="font-weight:500;font-size:.9rem"><span>Subtotal</span><span class="num">${money(total())}</span></div>` : ""}${cOff > 0 ? `<div class="tot maqoff" style="font-weight:500;font-size:.9rem"><span>🏷️ Código ${esc(CUPON.code)}</span><span class="num">${money(-cOff)}</span></div>` : ""}${mOff > 0 ? `<div class="tot maqoff" style="font-weight:500;font-size:.9rem"><span>🎰 ${esc(MAQ.titulo)}</span><span class="num">${money(-mOff)}</span></div>` : ""}<div class="tot"><span>Total</span><span class="num">${money(total() - cOff - mOff)}</span></div><button class="btn solid big" id="toCheckout">Continuar</button>${extrasCart()}
        <p class="muted" style="font-size:.78rem;text-align:center">${envioOn() ? "Retiro o envío: lo elegís después." : "¿Querés delivery? Pedí por PedidosYa, Rappi o Uber Eats."}</p>`;
    }
    if (view === "buscar") { $("#dTitle").textContent = "Consultar pedido"; body.innerHTML = buscarDrawerHtml(); foot.innerHTML = ""; return; }
    if (view === "checkout") {
      $("#dTitle").textContent = "Entrega";
      if (!envioOn()) form.modo = "retiro";
      const pagoEnvio = (S.envio || {}).pago || "Transferencia / Mercado Pago";
      const pagosVer = form.modo === "envio" ? [pagoEnvio] : esReserva() ? [(S.pagos || []).find((p) => /transfer/i.test(p)) || pagoEnvio] : S.pagos || [];
      if (!pagosVer.includes(form.pago)) form.pago = pagosVer.length === 1 ? pagosVer[0] : ""; // con varias opciones no viene ninguna marcada
      const isEnv = form.modo === "envio", costo = Math.max(0, Number((S.envio || {}).costo) || 0);
      body.innerHTML = `
        ${envioOn() ? `<div class="modo" role="radiogroup" aria-label="Forma de entrega">
          <button data-modo="retiro" role="radio" aria-checked="${!isEnv}"><b>Retiro</b><small>Pasás a buscarlo</small></button>
          <button data-modo="envio" role="radio" aria-checked="${isEnv}"><b>Envío a domicilio</b><small>${costo > 0 ? "Costo " + money(costo) : "Costo a coordinar"}</small></button>
        </div>` : ""}
        ${isEnv ? "" : retiroDondeHtml()}
        ${isEnv ? `<label class="f" for="fDir">Dirección exacta<input id="fDir" autocomplete="street-address" value="${esc(form.dir)}" placeholder="Calle y número"><span class="hintf">${esc((S.envio || {}).aviso || "")}</span></label>
          <label class="f" for="fDir2">Piso, depto o referencia (opcional)<input id="fDir2" value="${esc(form.dirExtra)}" placeholder="Ej: 3° B, timbre 2, entre Colón y Moreno"></label>` : ""}
        <label class="f" for="fNombre">Nombre<input id="fNombre" autocomplete="given-name" value="${esc(form.nombre)}" placeholder="Cómo te llamamos"></label>
        <label class="f" for="fTel">Tu celular (WhatsApp)<input id="fTel" type="tel" inputmode="tel" autocomplete="tel" value="${esc(form.tel)}" placeholder="223 347-1277"><span class="hintf" id="fTelOk">${telHint(form.tel)}</span></label>
        ${horaSelect(isEnv)}
        <div class="f" id="fPago"><span>Forma de pago</span><div class="chips">${pagosVer.map((p) => `<button data-pago="${esc(p)}" aria-pressed="${p === form.pago}">${esc(p)}</button>`).join("")}</div><span class="hintf">${form.modo === "envio" ? "Con envío, solo transferencia." : "El pago se coordina por WhatsApp."}</span>${esTransf(form.pago) ? transfHtml(null) : ""}</div>
        ${premioPicker()}
        ${giftBox()}
        <div class="consent"><label><input type="checkbox" id="fOkWa" ${form.okWa ? "checked" : ""}> Avisame por WhatsApp cuando salgan sabores nuevos o limitados.</label>
          <label><input type="checkbox" id="fOkAds" ${form.okAds ? "checked" : ""}> Pueden usar mi número para mostrarme anuncios de Setto en Instagram y Facebook.</label>
          <span class="hintf">Las dos son opcionales y te das de baja cuando quieras en <a href="/privacidad" target="_blank">Privacidad y bajas</a>.</span></div>
        <label class="f" for="fNota">Nota (opcional)<textarea id="fNota" placeholder="Ej: tocar timbre 2">${esc(form.nota)}</textarea></label>`;
      foot.innerHTML = `${clubLine(true)}${envioCosto() > 0 ? `<div class="tot" style="font-weight:500;font-size:.9rem"><span>Envío</span><span class="num">${money(envioCosto())}</span></div>` : ""}${premioOff() > 0 && completes() ? `<div class="tot" style="font-weight:500;font-size:.9rem"><span>Premio ${premioDesc()}% off</span><span class="num">${money(-premioOff())}</span></div>` : ""}${cuponOff() > 0 ? `<div class="tot" style="font-weight:500;font-size:.9rem"><span>Código ${esc(CUPON.code)}</span><span class="num">${money(-cuponOff())}</span></div>` : ""}${maqOff() > 0 ? `<div class="tot" style="font-weight:500;font-size:.9rem"><span>Maquinita: ${esc(MAQ.titulo)}</span><span class="num">${money(-maqOff())}</span></div>` : ""}${giftOff() > 0 ? `<div class="tot" style="font-weight:500;font-size:.9rem"><span>Gift card</span><span class="num">${money(-giftOff())}</span></div>` : ""}<div class="tot"><span>Total</span><span class="num">${money(antesGift() - giftOff())}</span></div><div id="fErr" class="err" role="alert" hidden></div><button class="btn wa big" id="toWA" ${sending ? "disabled" : ""}>${sending ? "Enviando…" : "Enviar pedido por WhatsApp"}</button>`;
      $("#fTel")?.addEventListener("input", (e) => { const h = $("#fTelOk"); if (h) h.innerHTML = telHint(e.target.value); });
      [["fNombre", "nombre"], ["fTel", "tel"], ["fNota", "nota"], ["fDir", "dir"], ["fDir2", "dirExtra"]].forEach(([id, k]) => { const el = $("#" + id); if (el) el.addEventListener("input", (e) => { form[k] = e.target.value; const f = e.target.closest(".f"); if (f) f.classList.remove("inval"); }); });
      $("#fHora")?.addEventListener("change", (e) => {
        const v = e.target.value, antes = esReserva();
        if (v === "__res") { form.res = "dias"; form.hora = ""; }
        else if (v === "__hoy") { form.res = ""; form.hora = ""; }
        else if (v.startsWith("__d:")) { form.res = v.slice(4); form.hora = ""; }
        else form.hora = v;
        e.target.closest(".f").classList.remove("inval");
        if (v.startsWith("__") || antes !== esReserva()) { drawDrawer(); const s2 = $("#fHora"); if (s2 && !form.hora) s2.focus(); } // cambia el select o las formas de pago
      });
      [["fOkWa", "okWa"], ["fOkAds", "okAds"]].forEach(([id, k]) => $("#" + id).addEventListener("change", (e) => { form[k] = e.target.checked; }));
      $("#fTel").addEventListener("change", async () => {
        if (!(await loadCard()) || view !== "checkout") return;
        if (completes() && !$(".premio-pick")) return drawDrawer(); // aparece el selector de premio
        const cl = $("#dFoot .clubline"); if (cl) cl.outerHTML = clubLine(true); // sin redibujar el botón de enviar
      });
      $("#fTel").addEventListener("change", () => { if (MAQ && API.normPhone(MAQ.tel) !== API.normPhone(form.tel)) { quitarMaq(); drawDrawer(); } else cargarMaqSug(); });
      cargarMaqSug();
    }
    if (view === "sent" && lastOrder) {
      $("#dTitle").textContent = "¡Pedido registrado!";
      const est = trackVivos.find((x) => x.code === lastOrder.code) || { code: lastOrder.code, status: "pendiente", etapa: "recibido", modo: lastOrder.modo, retiro: "" };
      body.innerHTML = `<div class="ok"><img src="img/sm/mochito-cup.webp" alt=""><span class="eyebrow">Tu código de pedido</span><div class="coderow num">${esc(lastOrder.code)}</div>
        ${lastOrder.premio ? `<div class="clubline" style="width:100%;text-align:left"><img src="img/sm/mochito-run.webp" alt=""><div><b>¡Completaste tu tarjeta!</b> Tu premio: ${esc(lastOrder.premio_txt || "a confirmar")}.</div></div>` : ""}
        <p class="muted" style="font-size:.9rem">Fijate que el mensaje se haya enviado en WhatsApp: con eso te confirmamos ${lastOrder.modo === "envio" ? "envío" : "dirección"} y pago.${clubOn() ? " Al recibirlo sumás tu sello." : ""}</p></div>
        ${esTransf(lastOrder.pago) ? transfHtml(lastOrder.total) : ""}
        <div class="dtrk sent-trk">${trackCard(est)}</div>
        <p class="muted" style="font-size:.84rem;text-align:center">Te avisamos acá cuando esté listo. El link para volver va en tu WhatsApp.</p>
        <div class="msg" id="msgText" hidden>${esc(lastOrder.message)}</div>`;
      foot.innerHTML = `<button class="btn solid big" id="newOrder">Hacer otro pedido</button>
        <p class="muted" style="font-size:.84rem;text-align:center;margin:0">¿No se abrió WhatsApp? <a href="${waLink(lastOrder.message)}" target="_blank" rel="noopener" data-resend style="color:var(--turquesa);font-weight:700">Abrilo de nuevo</a> o <button class="back" id="copyMsg" style="display:inline;padding:0;font-size:inherit">copiá el mensaje</button>.</p>`;
    }
  }

  // el cliente abre WhatsApp para mandar el pedido: Contact en Meta (no es una compra) y queda anotado en el pedido
  function abrioWhatsApp(code, phone) {
    if (!code) return;
    if (window.SettoPixel) window.SettoPixel.once("Contact:" + code, () => window.SettoPixel.track("Contact", { content_category: "pedido" }, "contacto-" + code));
    if (API.marcarContacto && phone) API.marcarContacto(code, phone).catch(() => {});
  }
  async function sendOrder() {
    const el = $("#fErr");
    const faltan = [[form.modo === "envio" && form.dir.trim().length < 5, "fDir", "la dirección de entrega"], [!form.nombre.trim(), "fNombre", "tu nombre"],
      [!API.normPhone(form.tel), "fTel", "un celular válido"], [!form.hora, "fHora", "un horario"], [!form.pago, "fPago", "la forma de pago"]].filter((x) => x[0]);
    document.querySelectorAll("#dBody .f.inval").forEach((f) => f.classList.remove("inval"));
    if (faltan.length) {
      // se marca cada campo que falta y se lleva la pantalla al primero; el aviso queda arriba del botón
      faltan.forEach(([, id]) => { const f = $("#" + id); const box = f && (f.classList.contains("f") ? f : f.closest(".f")); if (box) box.classList.add("inval"); });
      el.hidden = false; el.textContent = "Falta " + faltan.map((x) => x[2]).join(", ") + ".";
      const pri = $("#" + faltan[0][1]); if (pri) { pri.scrollIntoView({ behavior: "smooth", block: "center" }); if (pri.matches("input,select")) setTimeout(() => pri.focus({ preventScroll: true }), 300); }
      return;
    }
    if (sending) return;
    // se traba antes de las consultas previas: si no, cada toque extra mientras cargan horarios o tarjeta mandaba otro pedido igual
    sending = true; drawFootOnly();
    await refrescarHorarios();
    if (!slots().includes(form.hora)) { sending = false; form.hora = ""; drawDrawer(); const e2 = $("#fErr"); e2.hidden = false; e2.textContent = "Ese horario ya no está disponible. Elegí otro."; $("#fHora")?.scrollIntoView({ behavior: "smooth", block: "center" }); return; }
    if (clubOn() && API.normPhone(form.tel)) await loadCard();
    if (completes() && !form.premio) { sending = false; drawDrawer(); const e2 = $("#fErr"); e2.hidden = false; e2.textContent = "Completaste tu tarjeta: elegí tu premio antes de enviar."; $(".premio-pick")?.scrollIntoView({ behavior: "smooth", block: "center" }); return; }
    const conCodigo = !!CUPON && !cuponTraba(); // si el código no entra en este pedido, sale sin él y queda guardado
    try {
      const isEnv = form.modo === "envio";
      const o = await API.createOrder({ nombre: form.nombre.trim(), phone: form.tel, items: cart.map((c) => ({ id: c.id, size: c.size || null, qty: c.qty, leche: c.leche || null, sin: c.sin || [], bebida: c.beb || null, mochis: c.mochis || null })), retiro: form.hora, pago: form.pago, nota: form.nota.trim(), modo: isEnv ? "envio" : "retiro", direccion: isEnv ? fullDir() : null, premio: completes() ? form.premio : null, gift: GIFT ? GIFT.code : null, maq: MAQ && maqOff() > 0 ? MAQ.code : null, codigo: conCodigo ? CUPON.code : null });
      const pxPed = pxCarrito(); // para mandar Purchase con los mismos productos cuando el pedido se entregue
      if (window.SettoPixel) window.SettoPixel.once("order_created:" + o.code, () => window.SettoPixel.custom("order_created", { ...pxPed, value: Number(o.total) || 0 }, "creado-" + o.code));
      const ph = o.phone || API.normPhone(form.tel);
      const canales = [form.okWa && "whatsapp", form.okAds && "meta_ads"].filter(Boolean); // solo lo que marcó; no marcar no da de baja
      const org = window.SettoOrigen && window.SettoOrigen.paraPedido(); // de dónde llegó (UTM, red, QR): queda en el pedido
      if (org && API.registrarOrigen) API.registrarOrigen(o.code, ph, org).catch(() => {});
      if (canales.length && API.registrarConsentimiento) API.registrarConsentimiento(o.code, ph, canales, ((window.SettoPrivacidad || {}).VERSION || "") + "-pretildada").catch(() => {});
      let track = o.track || null;
      if (!track) { try { const st = await API.orderStatus([o.code], ph); track = (st.find((x) => x.code === o.code) || {}).track || null; } catch (_) {} }
      const full = { ...o, track, nombre: form.nombre.trim(), retiro: form.hora, pago: form.pago, nota: form.nota.trim() };
      lastOrder = { code: o.code, track, message: buildMessage(full), modo: o.modo || "retiro", premio: !!o.premio, premio_txt: o.premio_txt, enviado: true, pago: form.pago, total: o.total };
      cardCache = null;
      trackVivos = [{ code: o.code, status: "pendiente", etapa: "recibido", modo: o.modo || "retiro", retiro: form.hora, created_at: new Date().toISOString(), track }, ...trackVivos.filter((x) => x.code !== o.code)];
      guardarSeguimiento({ code: o.code, phone: ph, track, at: Date.now(), px: pxPed });
      refrescarStock();
      try { sessionStorage.setItem("setto-last-order", JSON.stringify(lastOrder)); localStorage.setItem("setto-form", JSON.stringify({ nombre: form.nombre, tel: form.tel, dir: form.dir, dirExtra: form.dirExtra })); } catch (_) {}
      if (GIFT && o.gift) { const rest = GIFT.saldo - o.gift; if (rest > 0) usarGift(GIFT.code, rest); else quitarGift(); }
      if (conCodigo && o.codigo !== undefined) quitarCupon();
      if (MAQ && o.maquinita) { const rest = MAQ.tipo === "monto" ? MAQ.saldo - o.maquinita : 0; if (rest > 0) usarMaq({ ...MAQ, saldo: rest }); else quitarMaq(); }
      maqSug = { tel: null, premios: [] };
      cart = []; save(); form.hora = ""; form.res = ""; form.nota = ""; form.premio = ""; form.okWa = true; form.okAds = true; renderBadge();
      view = "sent"; sending = false; drawDrawer();
      const link = waLink(lastOrder.message);
      abrioWhatsApp(o.code, ph);
      if (matchMedia("(pointer:coarse)").matches) setTimeout(() => { location.href = link; }, window.SettoPixel && window.SettoPixel.on ? 350 : 0); // le damos tiempo al pixel antes de abrir WhatsApp
      else window.open(link, "_blank", "noopener");
    } catch (e) {
      sending = false;
      if (/premio/i.test(e.message || "")) { await loadCard(true); drawDrawer(); }
      if (/gift card/i.test(e.message || "")) { quitarGift(); drawDrawer(); }
      if (/maquinita|otro número/i.test(e.message || "")) { quitarMaq(); maqSug = { tel: null, premios: [] }; drawDrawer(); }
      if (/nos qued/i.test(e.message || "") && API.getStock) { try { STOCK = await API.getStock(); renderEspecial(); renderSets(); renderCarta(); } catch (_) {} }
      drawFootOnly();
      const el2 = $("#fErr"); if (el2) { el2.hidden = false; el2.textContent = e.message || "No pudimos registrar el pedido. Probá de nuevo."; }
    }
  }
  function drawFootOnly() { const b = $("#toWA"); if (b) { b.textContent = sending ? "Enviando…" : "Enviar pedido por WhatsApp"; b.disabled = sending; } }

  /* ---------- Club: consulta ---------- */
  $("#cardForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = $("#cardMsg"), tel = $("#cardPhone").value;
    if (!API.normPhone(tel)) { msg.textContent = "Revisá el número: código de área + número, por ejemplo 223 347-1277."; return; }
    msg.textContent = "Buscando…";
    try {
      const c = await API.getCard(tel);
      drawStamps(c.sellos, c.meta, false);
      const falta = Math.max(0, c.meta - c.sellos);
      msg.textContent = !c.existe ? "Todavía no tenés sellos. Se suman al recibir un pedido de la web."
        : falta === 0 ? `¡Completaste la tarjeta! Avisanos en tu próximo pedido para canjear: ${c.premio || "tu premio"}.`
        : falta <= (S.club && S.club.sellos_por_pedido || 1) ? `Tenés ${c.sellos} de ${c.meta} sellos. ¡Tu próximo pedido viene con ${premioTxt()}!`
        : `Tenés ${c.sellos} de ${c.meta} sellos. Te ${falta === 1 ? "falta 1" : "faltan " + falta} para ${premioTxt()}.`;
      try { localStorage.setItem("setto-form", JSON.stringify({ nombre: form.nombre, tel })); } catch (_) {}
    } catch (err) { msg.textContent = err.message || "No pudimos consultar la tarjeta."; }
  });

  /* ---------- eventos ---------- */
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button, a");
    if (!b) { const card = e.target.closest("article.set, article.item, article.prem"); const o = card && card.querySelector("[data-open]"); if (o) openSheet(o.dataset.open); return; } // toda la tarjeta abre la ficha
    if (b.dataset.open) openSheet(b.dataset.open);
    if (b.dataset.quick) { const p = find(b.dataset.quick); if (p && addItem(p) && view === "cart" && $("#drawer").classList.contains("on")) drawDrawer(); }
    if (b.dataset.close !== undefined) closeSheet();
    if (b.dataset.sz) { sheetState.sz = b.dataset.sz; drawSheet(); }
    if (b.dataset.sq) { sheetState.qty = Math.max(1, sheetState.qty + +b.dataset.sq); drawSheet(); }
    if (b.dataset.bx && sheetState) { const m = sheetState.mochis, d = +b.dataset.bd; m[b.dataset.bx] = Math.max(0, (m[b.dataset.bx] || 0) + d); if (!m[b.dataset.bx]) delete m[b.dataset.bx]; drawSheet(); }
    if (b.id === "sheetAdd" && esPromo(sheetState.p) && boxList().length < promoCant(sheetState.p)) { $("#sBox")?.scrollIntoView({ behavior: "smooth", block: "nearest" }); }
    else if (b.id === "sheetAdd") { if (addItem(sheetState.p, sheetState.sz, sheetState.qty, sheetState.leche, sheetState.sin, sheetState.beb, boxList())) { closeSheet(); if (view === "cart" && $("#drawer").classList.contains("on")) drawDrawer(); } }
    if (b.dataset.beb !== undefined && sheetState) { sheetState.beb = b.dataset.beb; drawSheet(); }
    if (b.dataset.leche !== undefined && sheetState) { sheetState.leche = b.dataset.leche; drawSheet(); }
    if (b.dataset.ingtoggle !== undefined && sheetState) { sheetState.ingOpen = !sheetState.ingOpen; drawSheet(); const q = $("#sheet [data-ingtoggle]"); if (q) { q.focus(); if (sheetState.ingOpen) $("#ingL").scrollIntoView({ behavior: "smooth", block: "center" }); } return; }
    if (b.dataset.sintoggle !== undefined && sheetState) { sheetState.sinOpen = !sheetState.sinOpen; drawSheet(); const q = $("#sheet [data-sintoggle]"); if (q) q.focus(); return; }
    if (b.dataset.sin !== undefined && sheetState) { const x = b.dataset.sin, s = sheetState.sin; sheetState.sin = s.includes(x) ? s.filter((y) => y !== x) : [...s, x]; drawSheet(); }
    if (b.id === "tab-dirty" || b.id === "tab-mochi" || b.id === "tab-promo") { tab = b.id.slice(4); renderCarta(); }
    if (b.dataset.goto) { tab = b.dataset.goto; renderCarta(); $(".switch").scrollIntoView({ behavior: "smooth", block: "center" }); }
    if (b.dataset.q !== undefined) { const c = cart[+b.dataset.q]; if (+b.dataset.d > 0) { const fr = c.mochis ? frenoBox(c.mochis, 1) : frenoStock(find(c.id), 1); if (fr) { toast(fr); return; } } c.qty += +b.dataset.d; if (c.qty <= 0) cart.splice(+b.dataset.q, 1); save(); renderBadge(); drawDrawer(); }
    if (b.id === "openCart" || b.id === "mbarBtn") openDrawer();
    if (b.id === "dClose" || b.dataset.closedrawer !== undefined) closeDrawer();
    if (b.id === "dBack") { view = "cart"; drawDrawer(); }
    if (b.id === "toCheckout") { view = "checkout"; drawDrawer(); refrescarHorarios().then((c) => { if (c && view === "checkout") drawDrawer(); }); if (cart.length) px("InitiateCheckout", { ...pxCarrito(), value: total() }); }
    if (b.id === "toBuscar") { BQ.res = null; BQ.err = ""; BQ.tel = BQ.tel || form.tel; view = "buscar"; drawDrawer(); setTimeout(() => { const i = $("#bqTel"); if (i && !i.value) i.focus(); }, 30); }
    if (b.dataset.pago) { form.pago = b.dataset.pago; document.querySelectorAll("[data-pago]").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); const fp = $("#fPago"); if (fp) { fp.classList.remove("inval"); fp.querySelector(".transf")?.remove(); if (esTransf(form.pago)) fp.insertAdjacentHTML("beforeend", transfHtml(null)); } }
    if (b.id === "toWA") sendOrder();
    if (b.dataset.resend !== undefined && lastOrder) abrioWhatsApp(lastOrder.code, telDe(lastOrder.code));
    if (b.dataset.premio) { form.premio = b.dataset.premio; drawDrawer(); }
    if (b.dataset.modo) { form.modo = b.dataset.modo; drawDrawer(); if (form.modo === "envio") setTimeout(() => { const d = $("#fDir"); if (d && !d.value) d.focus(); }, 30); }
    if (b.dataset.copyalias !== undefined) { try { navigator.clipboard.writeText(aliasTransf()).then(() => toast("Alias copiado"), () => toast("Alias: " + aliasTransf())); } catch (_) { toast("Alias: " + aliasTransf()); } }
    if (b.id === "copyMsg") {
      const txt = lastOrder ? lastOrder.message : "";
      const fallback = () => { const r = document.createRange(); r.selectNodeContents($("#msgText")); const s = getSelection(); s.removeAllRanges(); s.addRange(r); toast("Seleccionado: copialo con tu teclado"); };
      try { navigator.clipboard.writeText(txt).then(() => toast("Mensaje copiado"), fallback); } catch (_) { fallback(); }
    }
    if (b.id === "newOrder") { refrescarStock(); lastOrder = null; try { sessionStorage.removeItem("setto-last-order"); } catch (_) {} view = "cart"; closeDrawer(); irA("#sets"); }
  });
  /* ---------- consultar pedido desde el carrito (otro navegador, pestaña cerrada) ---------- */
  // Celular + código: seguimiento completo y queda guardado acá. Un solo dato: solo si hay un pedido en curso y en qué etapa.
  const BQ = { tel: "", code: "", res: null, por: "", err: "", busy: false };
  const ETAPA_TXT = { recibido: "Recibido", preparando: "En preparación", listo: "Listo" };
  const horaTxt = (iso) => new Date(iso).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false });
  function buscarDrawerHtml() {
    let res = "";
    if (BQ.res && !BQ.res.length) res = `<div class="trk bq-res"><p style="margin:0"><b>No encontramos un pedido en curso${BQ.por === "tel" ? " con ese celular" : " con ese código"}.</b></p>
        <p class="muted" style="margin:6px 0 0;font-size:.88rem">Acá aparecen los pedidos hechos desde la web que todavía no se entregaron (hasta 2 días). ¿Dudas? <a href="${waLink("¡Hola! Quiero consultar por mi pedido.")}" target="_blank" rel="noopener">Escribinos por WhatsApp</a>.</p></div>`;
    else if (BQ.res) res = BQ.res.map((o) => `<div class="trk bq-res"><div class="trk-h"><span class="eyebrow">Pedido en curso</span><b class="num">${esc(o.code)}</b><span class="trk-r">${o.modo === "envio" ? "Envío" : "Retiro"} · pedido ${haceTxt(o.created_at)} ${horaTxt(o.created_at)} hs</span></div>
        <p style="margin:6px 0 0">Estado: <b>${o.etapa === "listo" ? (o.modo === "envio" ? "En camino" : "Listo para retirar") : ETAPA_TXT[o.etapa] || "Recibido"}</b></p></div>`).join("")
        + `<p class="muted" style="font-size:.86rem;margin:4px 0 0">Para seguirlo acá en vivo, completá ${BQ.por === "tel" ? "el código del pedido" : "tu celular"} y tocá Buscar.</p>`;
    return `<form class="bq-form" id="dBuscar" novalidate>
        <p class="muted" style="margin:0;font-size:.9rem">Poné tu celular o el código del pedido (está en el WhatsApp que nos mandaste). Con los dos ves el seguimiento completo y queda guardado en este navegador.</p>
        <label class="f" for="bqTel">Tu celular<input id="bqTel" name="tel" type="tel" inputmode="tel" autocomplete="tel" placeholder="223 347-1277" value="${esc(BQ.tel)}"></label>
        <label class="f" for="bqCode">Código del pedido<input id="bqCode" name="code" placeholder="STT-1234" autocapitalize="characters" autocomplete="off" maxlength="12" value="${esc(BQ.code)}"></label>
        <span class="rv-err" ${BQ.err ? "" : "hidden"}>${esc(BQ.err)}</span>
        <button class="btn solid big" type="submit" ${BQ.busy ? "disabled" : ""}>${BQ.busy ? "Buscando…" : "Buscar"}</button>
      </form><div class="bq-list">${res}</div>`;
  }
  document.addEventListener("submit", async (e) => {
    if (e.target.id !== "dBuscar") return; e.preventDefault();
    const f = e.target, raw = f.code.value.trim().toUpperCase();
    BQ.tel = f.tel.value.trim(); BQ.code = raw; BQ.err = ""; BQ.res = null;
    const code = /^\d{4}$/.test(raw) ? "STT-" + raw : raw.replace(/^STT\s*-?\s*/, "STT-"), ph = API.normPhone(BQ.tel);
    if (!raw && !BQ.tel) BQ.err = "Poné tu celular o el código del pedido.";
    else if (raw && !/^STT-\d{4}$/.test(code)) BQ.err = "El código es STT seguido de 4 números.";
    else if (BQ.tel && !ph) BQ.err = "Revisá el celular: código de área + número.";
    if (BQ.err) { drawDrawer(); return; }
    BQ.busy = true; drawDrawer();
    try {
      if (raw && ph) {
        const r = await API.orderStatus([code], ph);
        if (!r.length) throw new Error("No encontramos ese pedido. Revisá el código y el celular (vale para pedidos de los últimos 3 días).");
        try { localStorage.setItem("setto-trk-ocultos", JSON.stringify(ocultosTrk().filter((c) => c !== code))); } catch (_) {}
        trackVivos = [{ ...r[0], phone: ph }, ...trackVivos.filter((x) => x.code !== code)];
        guardarSeguimiento({ code, phone: ph, track: r[0].track || null, at: Date.now() });
        if (!form.tel) form.tel = BQ.tel;
        BQ.busy = false; BQ.code = ""; view = "cart"; drawDrawer(); toast("¡Lo encontramos!");
        return;
      }
      BQ.por = raw ? "code" : "tel";
      BQ.res = await API.buscarPedido(raw ? null : ph, raw ? code : null);
    } catch (ex) { BQ.err = ex.message || "No pudimos buscar ahora. Probá de nuevo."; }
    BQ.busy = false; if (view === "buscar") drawDrawer();
  });
  /* ---------- menú mobile ---------- */
  function closeMenu() { const m = $("#mnav"); if (!m || m.hidden) return; m.hidden = true; $("#burger").setAttribute("aria-expanded", "false"); $("#burger").setAttribute("aria-label", "Abrir menú"); }
  $("#burger").addEventListener("click", () => {
    const m = $("#mnav"), open = m.hidden; m.hidden = !open;
    $("#burger").setAttribute("aria-expanded", String(open)); $("#burger").setAttribute("aria-label", open ? "Cerrar menú" : "Abrir menú");
  });
  $("#mnav").addEventListener("click", (e) => { if (e.target.closest("a")) closeMenu(); });

  $("#scrim").addEventListener("click", () => { closeSheet(); closeDrawer(); });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented) return; // ya cerró un pop up de arriba
    if (!$("#clubPop").hidden) return cerrarClubPop();
    if ([...document.querySelectorAll(".allrev")].some((x) => !x.hidden)) return; // primero se cierra el pop up de arriba
    closeSheet(); closeDrawer(); closeMenu();
  });

  /* ---------- stock en vivo ---------- */
  async function refrescarStock() { if (!API.getStock) return; try { STOCK = await API.getStock(); renderEspecial(); renderSets(); renderCarta(); renderBadge(); } catch (_) {} }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { refrescarStock(); if (misPedidos().length) verSeguimiento(); } });

  /* ---------- seguimiento de pedidos ---------- */
  const SKEY = "setto-mis-pedidos";
  const misPedidos = () => { try { return JSON.parse(localStorage.getItem(SKEY) || "[]").filter((x) => Date.now() - x.at < 14 * 864e5); } catch (_) { return []; } };
  function guardarSeguimiento(o) { try { const l = misPedidos().filter((x) => !((o.code && x.code === o.code) || (o.track && x.track === o.track))); l.unshift(o); localStorage.setItem(SKEY, JSON.stringify(l.slice(0, 8))); } catch (_) {} verSeguimiento(); }
  // llega desde el link del WhatsApp: ?seguir=CODIGO → guarda el pedido en este celular y lo muestra
  (function desdeLink() {
    const t = new URLSearchParams(location.search).get("seguir"); if (!t || !/^[A-Za-z0-9-]{16,64}$/.test(t)) return;
    try { const l = misPedidos().filter((x) => x.track !== t); l.unshift({ code: "", phone: "", track: t, at: Date.now() }); localStorage.setItem(SKEY, JSON.stringify(l.slice(0, 8))); } catch (_) {}
    try { history.replaceState(null, "", location.pathname + (PAGE !== "home" ? "?p=" + PURL : "") + location.hash); } catch (_) {}
    window.scrollTo(0, 0);
  })();
  let trackT = null, trackVivos = [], MIOS = [];
  const telDe = (code) => (trackVivos.find((x) => x.code === code) || MIOS.find((x) => x.code === code) || {}).phone || (misPedidos().find((x) => x.code === code) || {}).phone || "";
  const trackDe = (code) => (trackVivos.find((x) => x.code === code) || MIOS.find((x) => x.code === code) || {}).track || (misPedidos().find((x) => x.code === code) || {}).track || "";
  const ocultosTrk = () => { try { return JSON.parse(localStorage.getItem("setto-trk-ocultos") || "[]"); } catch (_) { return []; } };
  const trackHtml = () => (trackVivos.length ? `<div class="dtrk">${trackVivos.map(trackCard).join("")}</div>` : "");
  async function traerMios() {
    const l = misPedidos(); if (!l.length) return [];
    const byPhone = {}; l.filter((x) => !x.track && x.phone).forEach((x) => (byPhone[x.phone] = byPhone[x.phone] || []).push(x.code));
    const tracks = l.filter((x) => x.track).map((x) => x.track);
    const parts = await Promise.all([tracks.length && API.trackStatus ? API.trackStatus(tracks) : [], ...Object.entries(byPhone).map(([ph, codes]) => API.orderStatus(codes, ph).then((r) => r.map((o) => ({ ...o, phone: o.phone || ph }))))]);
    const seen = new Set(); MIOS = parts.flat().filter((o) => o && !seen.has(o.code) && seen.add(o.code)).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    return MIOS;
  }
  async function verSeguimiento() {
    clearTimeout(trackT);
    const l = misPedidos(), box = $("#seguimiento"); if (!l.length) { box.hidden = true; if (PAGE === "listo") renderListo(); return; }
    let data = [];
    try { data = await traerMios(); } catch (_) { return; }
    if (PAGE === "listo") renderListo();
    // pendientes; entregados sin reseña (3 días); el resto hasta 3 horas
    const ocultos = ocultosTrk();
    const vivos = data.filter((o) => !ocultos.includes(o.code) && (o.status === "pendiente" || (o.status === "entregado" && !o.resena) || Date.now() - new Date(o.created_at) < 3 * 36e5)).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    avisarCambios(vivos); trackVivos = vivos;
    comprasConcretadas(data);
    // en vivo: cuando el equipo cambia el estado, la base avisa y refrescamos sin recargar la página
    if (API.onTrack) API.onTrack(vivos.filter((o) => o.status === "pendiente" && o.track).map((o) => o.track), enVivo);
    if ((view === "cart" || view === "sent") && $("#drawer").classList.contains("on")) drawDrawer();
    if (!vivos.length) { box.hidden = true; return; }
    if (box.querySelector(".rv-form")) return; // no pisar una reseña a medio escribir
    if (box.querySelector(".cmb-busy")) return; // ni un cambio que se está enviando
    box.hidden = false; box.innerHTML = `<div class="wrap">${vivos.map(trackCard).join("")}</div>`;
    if (vivos.some((o) => o.status === "pendiente")) trackT = setTimeout(verSeguimiento, 20000); // respaldo si el canal en vivo se corta
  }
  // Purchase recién cuando el equipo marca el pedido como entregado (cobrado). Solo pedidos hechos desde este navegador.
  function comprasConcretadas(data) {
    if (!window.SettoPixel || !window.SettoPixel.on) return;
    const mios = misPedidos();
    data.filter((o) => o.status === "entregado" && o.code).forEach((o) => {
      const m = mios.find((x) => x.code === o.code || (o.track && x.track === o.track)); if (!m || !m.px) return;
      window.SettoPixel.purchase(o.code, { ...m.px, value: Number(o.total) || 0 });
    });
  }
  let vivoT = null, etapasVistas = null;
  const enVivo = () => { clearTimeout(vivoT); vivoT = setTimeout(verSeguimiento, 250); };
  const pasoTxt = (o) => (o.status === "entregado" ? "Entregado" : o.status === "cancelado" ? "Cancelado" : o.etapa === "listo" ? (o.modo === "envio" ? "En camino" : "Listo para retirar") : o.etapa === "preparando" ? "En preparación" : "Recibido");
  function avisarCambios(l) { // aviso corto en pantalla cuando el pedido avanza mientras la página está abierta
    const ahora = Object.fromEntries(l.map((o) => [o.code, pasoTxt(o)]));
    if (etapasVistas) { const c = l.find((o) => etapasVistas[o.code] && etapasVistas[o.code] !== ahora[o.code]); if (c) toast(`Tu pedido ${c.code}: ${ahora[c.code]}`); }
    etapasVistas = ahora;
  }
  /* sello de regalo por la reseña de la primera compra (lo da la base: dar_sello_resena) */
  const selloResOn = () => clubOn() && club().sello_resena !== false;
  function selloResHtml(o) {
    if (!o.primera || !selloResOn() || o.status === "cancelado") return "";
    if (o.sello_resena) return `<p class="srs ok">🎁 Por tu reseña te sumamos 1 sello de regalo al Setto Club. ¡Gracias!</p>`;
    if (o.resena) return o.status === "entregado" ? "" : `<p class="srs">🎁 Si tu reseña tiene comentario o foto, el sello de regalo se suma cuando te entreguemos el pedido.</p>`;
    if (o.status === "entregado" || o.etapa === "listo") return `<p class="srs">🎁 <b>Es tu primera compra:</b> dejá tu reseña con un comentario o una foto y te regalamos 1 sello del Setto Club.</p>`;
    return `<p class="srs">🎁 <b>Es tu primera compra:</b> cuando lo tengas, dejá tu reseña con un comentario o una foto y te regalamos 1 sello del Setto Club.</p>`;
  }
  function trackCard(o) {
    const env = o.modo === "envio";
    const pasos = ["Recibido", "En preparación", env ? "En camino" : "Listo para retirar", "Entregado"];
    const idx = o.status === "entregado" ? 3 : o.etapa === "listo" ? 2 : o.etapa === "preparando" ? 1 : 0;
    const txt = o.status === "cancelado" ? "Pedido cancelado. ¿Dudas? Escribinos por WhatsApp."
      : o.status === "entregado" ? `¡Entregado! Que lo disfrutes.${o.sellos > 0 ? ` Sumaste ${sellosTxt(o.sellos)} al Setto Club.` : ""}`
      : idx === 2 ? (env ? "Tu pedido salió y va en camino." : "¡Está listo! Ya podés pasar a buscarlo.")
      : idx === 1 ? "Lo estamos preparando."
      : "Recibido. Mandanos el WhatsApp para confirmarlo.";
    return `<div class="trk ${o.status}"><div class="trk-h"><span class="eyebrow">Tu pedido</span><b class="num">${esc(o.code)}</b><span class="trk-r">${esc(o.retiro || "")}</span>${o.status !== "pendiente" ? `<button class="trk-x" data-trackx="${esc(o.code)}" aria-label="Ocultar">✕</button>` : ""}</div>
      ${o.status === "cancelado" ? "" : `<ol class="trk-steps">${pasos.map((p, i) => `<li class="${i < idx ? "done" : i === idx ? "now" : ""}"><i></i><span>${p}</span></li>`).join("")}</ol>`}
      <p>${txt}</p>
      ${cambioHtml(o)}
      ${selloResHtml(o)}
      ${pushHtml(o)}
      ${o.status === "entregado" ? `<div class="trk-acts">${clubOn() ? `<button class="btn" data-vercard="${esc(o.code)}">Ver mis sellos</button>` : ""}${o.resena ? `<span class="muted" style="font-size:.84rem;align-self:center">¡Gracias por tu reseña!</span>` : `<button class="btn solid" data-resena="${esc(o.code)}">Dejar reseña</button>`}${o.modo === "envio" ? `<a class="btn" href="/listo">Cómo armar tu bebida</a>` : ""}</div>`
        : o.status === "pendiente" && idx === 2 && o.modo === "envio" ? `<div class="trk-acts"><a class="btn" href="/listo">Cómo armar tu bebida</a></div>` : ""}</div>`;
  }
  /* ---------- avisos push: el cliente acepta notificaciones de su pedido ---------- */
  const PKEY = "setto-push";
  const pushMios = () => { try { return JSON.parse(localStorage.getItem(PKEY) || "[]"); } catch (_) { return []; } };
  const esIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const instalada = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const vapid = (window.SETTO_CONFIG || {}).vapidPublicKey;
  const pushOk = () => !API.DEMO && !!vapid && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  let pushIOS = ""; // pedido con la ayuda de iPhone abierta
  function pushHtml(o) {
    if (o.status !== "pendiente" || !o.track) return "";
    const btn = `<button class="btn push-btn" data-push="${esc(o.track)}">🔔 Avisame cuando cambie</button>`;
    if (!pushOk()) {
      if (!esIOS || instalada || API.DEMO) return ""; // navegador sin push: queda el seguimiento de siempre
      return pushIOS !== o.track ? btn : `<div class="push-ios"><b>En iPhone los avisos llegan solo con Setto en tu inicio</b>
        <ol><li>Tocá <b>Compartir</b> (el cuadrado con la flecha) abajo en Safari.</li><li>Elegí <b>Agregar a inicio</b>.</li><li>Abrí Setto desde ese ícono y tocá <b>Avisame cuando cambie</b>.</li></ol>
        <small>Necesitás iOS 16.4 o más nuevo. Si no, te avisamos por WhatsApp como siempre.</small></div>`;
    }
    if (Notification.permission === "denied") return `<p class="push-off">Bloqueaste las notificaciones de Setto. Si las querés, activalas en los ajustes del navegador.</p>`;
    if (Notification.permission === "granted" && pushMios().includes(o.track)) return `<p class="push-on">🔔 Te avisamos con una notificación cuando cambie.</p>`;
    return btn;
  }
  const claveVapid = (k) => { const b = atob((k + "=".repeat((4 - (k.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-push]"); if (!b) return;
    const tr = b.dataset.push;
    if (!pushOk()) { // iPhone sin instalar: mostramos cómo, y dejamos el link del pedido para que el ícono abra este pedido
      pushIOS = tr; try { history.replaceState(null, "", "/?seguir=" + tr); } catch (_) {}
      verSeguimiento(); return;
    }
    b.disabled = true; b.textContent = "Activando…";
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") throw new Error(perm === "denied" ? "Bloqueaste las notificaciones" : "Sin permiso no podemos avisarte");
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: claveVapid(vapid) }));
      await API.pushSuscribir(tr, sub);
      try { localStorage.setItem(PKEY, JSON.stringify([tr, ...pushMios().filter((x) => x !== tr)].slice(0, 10))); } catch (_) {}
      toast("Listo, te avisamos cuando cambie");
    } catch (ex) { toast(ex.message || "No pudimos activar los avisos"); }
    verSeguimiento();
  });

  /* ---------- avisos de drops por WhatsApp: el cliente deja su número una vez y le llega cada lanzamiento ---------- */
  const DWA = "setto-drop-wa";
  const dropWa = () => { try { return localStorage.getItem(DWA) || ""; } catch (_) { return ""; } }; // número anotado en este navegador
  let dropWaForm = false, dropWaErr = "", dropWaVal = null; // lo tipeado sobrevive si la sección se redibuja (stock, fase)
  function dropAvHtml(txt) {
    const tel = dropWa();
    if (tel) return `<p class="push-on">📲 Te avisamos por WhatsApp al ${esc(API.prettyPhone(tel))}. <button type="button" class="lnk" data-dropnowa>No avisarme más</button></p>`;
    if (!dropWaForm) return `<button type="button" class="btn solid" data-dropav>📲 ${esc(txt)}</button>`;
    const v = dropWaVal || (dropWaVal = { nombre: form.nombre || "", tel: form.tel || "" });
    return `<form class="drop-wa f" data-dropwa>
      <input name="nombre" autocomplete="given-name" placeholder="Tu nombre" value="${esc(v.nombre)}" maxlength="40" required>
      <input name="tel" type="tel" inputmode="tel" autocomplete="tel" placeholder="Tu WhatsApp, ej: 223 347-1277" value="${esc(v.tel)}" required>
      <button class="btn solid">Avisame por WhatsApp</button>
      ${dropWaErr ? `<p class="rv-err">${esc(dropWaErr)}</p>` : ""}
      <small>Te mandamos un WhatsApp cuando salga cada drop, nada más. Lo cortás cuando quieras desde el mismo mensaje.</small></form>`;
  }
  document.addEventListener("click", async (e) => {
    if (e.target.closest("[data-dropx]")) { const bar = $("#dropBar"); try { localStorage.setItem(DBX, bar.dataset.k); } catch (_) {} bar.remove(); return; }
    if (e.target.closest("[data-ics]")) { bajarIcs(); e.target.closest("details").open = false; return; }
    if (e.target.closest("[data-dropnowa]")) {
      try { await API.dropDesanotarWa(dropWa()); } catch (_) {}
      try { localStorage.removeItem(DWA); } catch (_) {}
      toast("Listo, no te avisamos más de los drops"); renderEspecial(); return;
    }
    if (e.target.closest("[data-dropav]")) { dropWaForm = true; renderEspecial(); const i = $("[data-dropwa] input[name=" + (form.nombre ? "tel" : "nombre") + "]"); if (i) i.focus(); }
  });
  document.addEventListener("input", (e) => { const f = e.target.closest("[data-dropwa]"); if (f && dropWaVal) dropWaVal[e.target.name] = e.target.value; });
  document.addEventListener("submit", async (e) => {
    const f = e.target.closest("[data-dropwa]"); if (!f) return;
    e.preventDefault();
    const nombre = f.nombre.value.trim(), tel = API.normPhone(f.tel.value);
    dropWaErr = !nombre ? "Poné tu nombre para el mensaje." : !tel ? "Revisá el número: código de área + número." : "";
    if (dropWaErr) { renderEspecial(); return; }
    const b = f.querySelector("button"); b.disabled = true; b.textContent = "Anotando…";
    try {
      await API.dropAnotarWa(tel, nombre);
      try { localStorage.setItem(DWA, tel); } catch (_) {}
      dropWaForm = false; toast("¡Listo! Te avisamos por WhatsApp cuando salga");
    } catch (ex) { dropWaErr = ex.message || "No pudimos anotarte, probá de nuevo"; }
    renderEspecial();
  });

  /* ---------- cambio de pedido: el cliente elige reemplazo, sacarlo o cancelar ---------- */
  const CMB = {};
  function cambioHtml(o) {
    const c = o.cambio; if (!c) return "";
    if (c.resolucion === "cambiado") return `<p class="cmb-ok">✓ Actualizamos tu pedido con el cambio que elegiste. Total: <b class="num">${money(o.total)}</b></p>`;
    if (c.estado !== "esperando" || o.status !== "pendiente" || !o.track) return "";
    const st = CMB[o.track] || (CMB[o.track] = { data: null, sel: {}, err: "", cancelArm: false });
    if (!st.data && !st.loading) { st.loading = true; API.cambioOpciones(o.track).then((d) => { st.data = d; st.loading = false; redibujarCambio(o.track); }).catch((e) => { st.err = e.message; st.loading = false; redibujarCambio(o.track); }); }
    return `<div class="cmb" data-cmb="${esc(o.track)}">${cambioInner(o.track)}</div>`;
  }
  function cambioInner(tr) {
    const st = CMB[tr], d = st.data;
    if (st.err && !d) return `<p class="rv-err">${esc(st.err)}</p>`;
    if (!d) return '<b>Nos quedamos sin algo de tu pedido 😕</b><p class="loading">Cargando opciones…</p>';
    if (d.estado !== "esperando") return "";
    let total = Number(d.total) || 0, listo = true;
    const filas = d.faltan.map((f) => {
      const e = st.sel[f.idx];
      if (!e) listo = false;
      else if (e === "quitar") total -= f.precio * f.qty;
      else { const a = f.alternativas.find((x) => x.id === e); if (a) total += (a.precio - f.precio) * f.qty; }
      const dif = (p) => { const x = (p - f.precio) * f.qty; return x === 0 ? "mismo precio" : (x > 0 ? "+" : "−") + money(Math.abs(x)).replace("−", ""); };
      return `<div class="cmb-f"><b>${f.qty}× ${esc(f.nombre)}${f.size ? ` (${esc(f.size)})` : ""}</b><small>${f.qty < f.de ? `Nos quedaron ${f.de - f.qty} de ${f.de}. ¿Qué hacemos con ${f.qty === 1 ? "el que falta" : `los ${f.qty} que faltan`}?` : "¿Con qué lo reemplazamos?"}</small>
        <div class="cmb-opts">${f.alternativas.map((a) => `<button type="button" data-cmbsel="${f.idx}:${esc(a.id)}" aria-pressed="${e === a.id}">${a.img ? `<img src="${esc(IMG(a.img, 96))}" alt="">` : ""}<span>${esc(a.nombre)}<small>${dif(a.precio)}</small></span></button>`).join("")}
          <button type="button" class="cmb-quitar" data-cmbsel="${f.idx}:quitar" aria-pressed="${e === "quitar"}"><span>Sacarlo<small>−${money(f.precio * f.qty)}</small></span></button></div>
        ${f.alternativas.length ? "" : '<small class="muted">No tenemos otro igual disponible ahora.</small>'}</div>`;
    }).join("");
    return `<b>Nos quedamos sin algo de tu pedido 😕</b><p class="muted" style="margin:2px 0 8px;font-size:.88rem">Elegí qué hacemos y confirmá. El total se ajusta solo.${d.nota ? ` <i>“${esc(d.nota)}”</i>` : ""}</p>
      ${filas}
      <div class="cmb-tot"><span>Nuevo total</span><b class="num">${listo ? money(Math.max(0, total)) : "—"}</b></div>
      ${st.err ? `<p class="rv-err">${esc(st.err)}</p>` : ""}
      <div class="trk-acts" style="margin-top:8px"><button class="btn solid" data-cmbok ${listo ? "" : "disabled"}>Confirmar cambio</button>
        <button class="back" data-cmbcancel>${st.cancelArm ? "¿Seguro? Tocá de nuevo para cancelar el pedido" : "Prefiero cancelar el pedido"}</button></div>`;
  }
  function redibujarCambio(tr) { document.querySelectorAll(`[data-cmb="${CSS.escape(tr)}"]`).forEach((el) => (el.innerHTML = cambioInner(tr))); }
  document.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-cmbsel],[data-cmbok],[data-cmbcancel]"); if (!t) return;
    const box = t.closest("[data-cmb]"), tr = box.dataset.cmb, st = CMB[tr]; if (!st) return;
    if (t.dataset.cmbsel) { const [ix, v] = t.dataset.cmbsel.split(":"); st.sel[+ix] = v; st.err = ""; st.cancelArm = false; redibujarCambio(tr); return; }
    const cancelar = t.dataset.cmbcancel !== undefined;
    if (cancelar && !st.cancelArm) { st.cancelArm = true; redibujarCambio(tr); return; }
    box.classList.add("cmb-busy"); t.disabled = true; t.textContent = "Enviando…";
    try {
      const r = await API.resolverCambio(tr, Object.entries(st.sel).map(([idx, v]) => (v === "quitar" ? { idx: +idx, accion: "quitar" } : { idx: +idx, accion: "cambiar", id: v })), cancelar);
      delete CMB[tr]; box.classList.remove("cmb-busy");
      toast(r.estado === "cancelado" ? "Pedido cancelado. ¡Perdón por la molestia!" : `¡Listo! Tu pedido quedó en ${money(r.total)}`);
      refrescarStock(); verSeguimiento();
    } catch (ex) { box.classList.remove("cmb-busy"); st.err = ex.message; st.data = null; st.cancelArm = false; redibujarCambio(tr); cambioHtmlReload(tr); }
  });
  function cambioHtmlReload(tr) { const st = CMB[tr]; if (!st || st.loading) return; st.loading = true; API.cambioOpciones(tr).then((d) => { st.data = d; st.loading = false; redibujarCambio(tr); }).catch(() => { st.loading = false; }); }
  function rvForm(code, local) {
    return `<div class="rv-form" data-rvcode="${esc(code)}"${local ? ` data-rvlocal="${esc(code)}"` : ""}><b style="font-size:.9rem">¿Qué tal estuvo?</b>
      <div class="stars" role="radiogroup" aria-label="Puntaje">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-star="${n}" aria-pressed="false" aria-label="${n} estrella${n > 1 ? "s" : ""}">★</button>`).join("")}</div>
      <textarea maxlength="400" placeholder="Contanos qué te pareció (opcional)"></textarea>
      <label class="rv-foto"><input type="file" accept="image/*" data-rvfoto hidden><span class="rv-prev">📷</span><span><b>Sumá una foto de tu pedido</b><small>Opcional · se ve con tu reseña</small></span></label>
      <label class="rv-ig"><span>@</span><input type="text" maxlength="40" placeholder="tu usuario de Instagram (opcional)" autocapitalize="off" autocomplete="off" data-rvig></label>
      ${local ? `<label class="f rv-tel">Tu celular${local === "con" ? " (el que dejaste en el local)" : ""}<input type="tel" inputmode="tel" autocomplete="tel" placeholder="223 347-1277" data-rvtel></label>` : ""}
      <small class="muted" style="font-size:.76rem">Mostramos tu nombre, foto y usuario. Nunca tu teléfono.</small>
      <span class="rv-err" hidden></span>
      <div class="trk-acts" style="margin:0"><button class="btn solid" data-rvsend>Enviar reseña</button>${local ? "" : `<button class="back" data-rvcancel>Ahora no</button>`}</div></div>`;
  }
  function verSellos(tel) {
    $("#club").scrollIntoView({ behavior: "smooth" });
    if (API.normPhone(tel)) { $("#cardPhone").value = API.prettyPhone ? API.prettyPhone(tel) : tel; $("#cardForm").requestSubmit(); return; }
    $("#cardMsg").textContent = "Poné el celular con el que pediste y te mostramos tus sellos."; setTimeout(() => $("#cardPhone").focus({ preventScroll: true }), 400);
  }
  document.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-resena],[data-star],[data-rvsend],[data-rvcancel],[data-vercard]"); if (!t) return;
    if (t.dataset.vercard) {
      const tel = telDe(t.dataset.vercard) || form.tel; closeDrawer();
      if (!$("#club").offsetParent) { try { sessionStorage.setItem("setto-vercard", tel || ""); } catch (_) {} location.href = "/#club"; return; } // en gift cards o armar el club no está: vamos al inicio
      verSellos(tel); return;
    }
    if (t.dataset.resena) { const card = t.closest(".trk"); const acts = t.closest(".trk-acts"); if (!card.querySelector(".rv-form")) acts.insertAdjacentHTML("afterend", rvForm(t.dataset.resena)); acts.hidden = true; return; }
    const f = t.closest(".rv-form"); if (!f) return;
    if (t.dataset.star) { const n = +t.dataset.star; f.dataset.rating = n; f.querySelectorAll("[data-star]").forEach((s) => s.setAttribute("aria-pressed", String(+s.dataset.star <= n))); return; }
    if (t.dataset.rvcancel !== undefined) { const acts = f.previousElementSibling; f.remove(); if (acts) acts.hidden = false; return; }
    if (t.dataset.rvsend !== undefined) {
      const err = f.querySelector(".rv-err"), r = +f.dataset.rating || 0;
      if (!r) { err.hidden = false; err.textContent = "Tocá las estrellas para puntuar."; return; }
      t.disabled = true; t.textContent = "Enviando…";
      try {
        let foto = null; const file = f._foto;
        if (file) { t.textContent = "Subiendo foto…"; foto = await API.uploadReviewPhoto(await achicarFoto(file)); }
        t.textContent = "Enviando…";
        const tr = trackDe(f.dataset.rvcode), ig = f.querySelector("[data-rvig]").value, tx = f.querySelector("textarea").value;
        if (f.dataset.rvlocal) {
          const tel = (f.querySelector("[data-rvtel]") || {}).value || "";
          if (!API.normPhone(tel)) throw new Error("Revisá el celular: código de área + número.");
          const x = await API.createReviewLocal(f.dataset.rvlocal, tel, r, tx, foto, ig);
          const aviso = f.parentElement && f.parentElement.querySelector(".srs:not(.ok)"); if (aviso) aviso.remove();
          f.outerHTML = `<p style="margin-top:10px"><b>¡Gracias!</b> Ya quedó publicada.</p>${x && x.sello_resena ? `<p class="srs ok">🎁 Por tu reseña te sumamos 1 sello de regalo al Setto Club.</p>` : ""}${x && x.sello_compra ? `<p class="srs ok">También sumamos el sello de esta compra a tu tarjeta.</p>` : ""}<div class="trk-acts">${clubOn() ? `<button class="btn" data-lsvercard>Ver mis sellos</button>` : ""}<button class="btn" data-verresenas>Ver reseñas</button></div>`;
          LSL.tel = tel; if (LSL.data) LSL.data.resena = true; return;
        }
        if (tr && API.createReviewTrack) await API.createReviewTrack(tr, r, tx, foto, ig); else await API.createReview(f.dataset.rvcode, telDe(f.dataset.rvcode), r, tx, foto, ig);
        f.outerHTML = `<p style="margin-top:10px"><b>¡Gracias!</b> Ya quedó publicada.</p>`; setTimeout(verSeguimiento, 4000);
      } catch (ex) { err.hidden = false; err.textContent = ex.message; t.disabled = false; t.textContent = "Enviar reseña"; }
    }
  });
  async function achicarFoto(file, max = 1200) {
    let src; try { src = await createImageBitmap(file); } catch (_) { src = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error("No pudimos leer esa foto")); im.src = URL.createObjectURL(file); }); }
    const k = Math.min(1, max / Math.max(src.width, src.height)), cv = document.createElement("canvas");
    cv.width = Math.round(src.width * k); cv.height = Math.round(src.height * k); cv.getContext("2d").drawImage(src, 0, 0, cv.width, cv.height);
    const as = (t, q) => new Promise((r) => cv.toBlob(r, t, q)); let b = await as("image/webp", 0.8); if (!b || b.type !== "image/webp") b = await as("image/jpeg", 0.82); return b;
  }
  document.addEventListener("change", (e) => {
    const inp = e.target.closest("[data-rvfoto]"); if (!inp || !inp.files || !inp.files[0]) return;
    const f = inp.closest(".rv-form"), file = inp.files[0];
    if (!/^image\//.test(file.type)) { const er = f.querySelector(".rv-err"); er.hidden = false; er.textContent = "Elegí una imagen."; return; }
    f._foto = file; f.querySelector(".rv-prev").innerHTML = `<img src="${URL.createObjectURL(file)}" alt="Tu foto">`; f.querySelector(".rv-foto b").textContent = "Foto lista · tocá para cambiarla";
  });
  const haceTxt = (iso) => { const d = Math.floor((Date.now() - new Date(iso)) / 864e5); return d <= 0 ? "hoy" : d === 1 ? "ayer" : d < 30 ? `hace ${d} días` : new Date(iso).toLocaleDateString("es-AR", { day: "numeric", month: "short" }); };
  const rvCard = (r) => `<article class="rv">${r.foto ? `<img class="rv-img" src="${esc(r.foto)}" alt="Foto del pedido de ${esc(r.nombre)}" loading="lazy">` : ""}
        <div class="rv-top"><span class="st" aria-label="${r.rating} de 5">${"★".repeat(r.rating)}${"☆".repeat(5 - r.rating)}</span><span class="rv-when">${haceTxt(r.fecha)}</span></div>
        ${r.texto ? `<p>${esc(r.texto)}</p>` : ""}
        <div class="rv-who"><span class="rv-av">${esc((r.nombre || "?")[0])}</span><span><b>${esc(r.nombre)}</b>${r.instagram ? `<a href="https://instagram.com/${encodeURIComponent(r.instagram)}" target="_blank" rel="noopener nofollow">@${esc(r.instagram)}</a>` : ""}</span></div>
        <span class="rv-ver">✓ Compra verificada${r.pedido && r.pedido.length ? ` · pidió ${esc(r.pedido.slice(0, 3).join(", "))}` : ""}</span></article>`;
  /* ---------- /listo: la página del QR del sticker (armar + reseña + sellos) ---------- */
  const puedeResenar = (o) => !o.resena && (o.status === "entregado" || (o.status === "pendiente" && o.etapa === "listo"));
  const buscarHtml = (abierto) => `<details class="ls-buscar"${abierto ? " open" : ""}><summary>${abierto ? "Buscá tu pedido" : "¿Es otro pedido? Buscalo acá"}</summary>
      <form class="ls-form" id="lsBuscar" novalidate>
        <label class="f">Código del pedido<input name="code" placeholder="STT-1234" autocapitalize="characters" autocomplete="off" maxlength="12"></label>
        <label class="f">Tu celular<input name="tel" type="tel" inputmode="tel" autocomplete="tel" placeholder="223 347-1277"></label>
        <button class="btn solid" type="submit">Buscar</button>
      </form><small class="muted">El código está en el mensaje de WhatsApp de tu pedido (empieza con STT).</small><span class="rv-err" id="lsErr" hidden></span></details>`;
  let lsTel = false;
  /* compra en el Local: /listo?local=<código del ticket> (migración 066) */
  const LSL = { code: PAGE === "listo" ? (new URLSearchParams(location.search).get("local") || "").trim().toUpperCase().slice(0, 12) : "", data: null, err: "", busy: false, tel: "" };
  function renderListoLocal(box) {
    if (!LSL.data && !LSL.err) {
      box.innerHTML = `<div class="trk ls-trk"><p class="muted" style="margin:0">Buscando tu compra…</p></div>`;
      if (!LSL.busy) { LSL.busy = true; API.localResenaVer(LSL.code).then((d) => { LSL.data = d; }).catch((e) => { LSL.err = e.message; }).finally(() => { LSL.busy = false; renderListo(); }); }
      return;
    }
    if (LSL.err) { box.innerHTML = `<div class="trk ls-trk"><p style="margin:0"><b>${esc(LSL.err)}</b></p></div>`; return; }
    const d = LSL.data, fecha = new Date(d.dia + "T12:00:00").toLocaleDateString("es-AR", { day: "numeric", month: "long" });
    const regalo = d.regalo && clubOn();
    let body;
    if (d.resena) body = `<p style="margin:6px 0 0"><b>¡Gracias por tu reseña!</b> Ya quedó publicada.</p>${d.sello_resena ? `<p class="srs ok">🎁 Por tu reseña te sumamos 1 sello de regalo al Setto Club.</p>` : ""}<div class="trk-acts"><button class="btn" data-verresenas>Ver reseñas</button></div>`;
    else if (!d.puede) body = `<p style="margin:6px 0 0">${d.vencida ? "Las reseñas se pueden dejar hasta 14 días después de la compra." : "Esta compra no está disponible para reseñar."}</p>`;
    else body = `${regalo ? `<p class="srs">🎁 <b>¿Es tu primera compra en Setto?</b> Dejá tu reseña con un comentario o una foto y te regalamos 1 sello del Setto Club.</p>` : ""}<div class="trk-acts" hidden></div>${rvForm(LSL.code, d.con_celular ? "con" : "sin")}`;
    box.innerHTML = `<div class="trk ls-trk"><div class="trk-h"><span class="eyebrow">Tu compra en el local</span><b class="num">#${d.numero}</b><span class="trk-r">${esc(fecha)}</span></div>
      ${d.productos && d.productos.length ? `<p class="muted" style="margin:4px 0 0">${esc(d.productos.slice(0, 4).join(" · "))}</p>` : ""}${body}</div>`;
  }
  document.addEventListener("click", (e) => { if (e.target.closest("[data-lsvercard]")) verSellos(LSL.tel); });
  function renderListo() {
    const box = $("#lsResBody"); if (!box || box.querySelector(".rv-form")) return;
    if (LSL.code) return renderListoLocal(box);
    const mios = MIOS.filter((o) => o.status !== "cancelado");
    const tel = (mios.find((o) => o.phone) || {}).phone;
    if (tel && !lsTel && clubOn()) { lsTel = true; $("#cardPhone").value = API.prettyPhone ? API.prettyPhone(tel) : tel; $("#cardForm").requestSubmit(); }
    if (!mios.length) {
      box.innerHTML = `<div class="trk ls-trk"><p style="margin:0 0 6px"><b>Las reseñas son de pedidos hechos desde la web.</b> Si pediste por acá, buscalo con tu código y tu celular.</p>${buscarHtml(true)}</div>
        <p class="muted ls-alt">¿Pediste por WhatsApp o por una app? Contanos qué tal en <a href="https://instagram.com/setto.project" target="_blank" rel="noopener">@setto.project</a>. La próxima, pedí desde la web y sumás sellos.</p>`;
      return;
    }
    const o = mios.find(puedeResenar) || mios[0];
    let body;
    if (puedeResenar(o)) body = `<div class="trk-acts" hidden><button class="btn solid" data-resena="${esc(o.code)}">Dejar reseña</button></div>${rvForm(o.code)}`;
    else if (o.resena) body = `<p style="margin:6px 0 0"><b>¡Gracias por tu reseña!</b> Ya quedó publicada.</p><div class="trk-acts"><button class="btn" data-verresenas>Ver reseñas</button></div>`;
    else body = `<p style="margin:6px 0 0">Tu pedido todavía está ${o.etapa === "preparando" ? "en preparación" : "en camino a estar listo"}. Cuando esté listo vas a poder dejar tu reseña acá.</p>`;
    box.innerHTML = `<div class="trk ls-trk"><div class="trk-h"><span class="eyebrow">Tu pedido</span><b class="num">${esc(o.code)}</b><span class="trk-r">${esc(o.retiro || "")}</span></div>${selloResHtml(o)}${body}</div>${buscarHtml(false)}`;
  }
  document.addEventListener("submit", async (e) => {
    if (e.target.id !== "lsBuscar") return; e.preventDefault();
    const f = e.target, err = $("#lsErr"), code = f.code.value.trim().toUpperCase().replace(/^STT-?/, "STT-"), tel = f.tel.value;
    err.hidden = true;
    if (!/^STT-\d{4}$/.test(code)) { err.hidden = false; err.textContent = "El código es STT seguido de 4 números."; return; }
    if (!API.normPhone(tel)) { err.hidden = false; err.textContent = "Revisá el celular: código de área + número."; return; }
    const btn = f.querySelector("button"); btn.disabled = true; btn.textContent = "Buscando…";
    try {
      const r = await API.orderStatus([code], tel);
      if (!r.length) throw new Error("No encontramos ese pedido. Revisá el código y el celular (vale para pedidos de los últimos 3 días).");
      guardarSeguimiento({ code, phone: API.normPhone(tel), at: Date.now() }); lsTel = false;
    } catch (ex) { err.hidden = false; err.textContent = ex.message; btn.disabled = false; btn.textContent = "Buscar"; }
  });
  document.addEventListener("click", (e) => { if (e.target.closest("[data-verresenas]")) abrirResenas(); });

  /* ---------- todas las reseñas ---------- */
  const AR = { items: [], off: 0, fil: "todas", data: null };
  async function abrirResenas() {
    const el = $("#allRev"); el.hidden = false; document.body.style.overflow = "hidden"; $("#arList").innerHTML = '<p class="loading">Cargando…</p>';
    try { const d = await API.publicReviewsAll(0); AR.data = d; AR.items = d.items || []; AR.off = AR.items.length; dibujarAR(); } catch (e) { $("#arList").innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
    setTimeout(() => $("#arClose").focus(), 50);
  }
  function cerrarResenas() { $("#allRev").hidden = true; document.body.style.overflow = ""; }
  function dibujarAR() {
    const d = AR.data || {}, n = d.cantidad || 0, por = d.por_estrella || {};
    $("#arSum").innerHTML = n ? `<div class="ar-sum"><div class="ar-big"><b>${String(d.promedio).replace(".", ",")}</b><span class="st">${"★".repeat(Math.round(d.promedio))}${"☆".repeat(5 - Math.round(d.promedio))}</span><small>${n} reseña${n > 1 ? "s" : ""} de compras verificadas</small></div>
      <div class="ar-bars">${[5, 4, 3, 2, 1].map((k) => `<div><span>${k}★</span><i><em style="width:${n ? Math.round(((por[k] || 0) / n) * 100) : 0}%"></em></i><span class="num">${por[k] || 0}</span></div>`).join("")}</div></div>` : '<p class="muted">Todavía no hay reseñas publicadas.</p>';
    const fotos = AR.items.filter((r) => r.foto).length;
    $("#arFil").innerHTML = [["todas", "Todas"], ["foto", `Con foto (${fotos})`], ["texto", "Con comentario"], ["5", "5★"], ["4", "4★"], ["3m", "3★ o menos"]].map(([k, l]) => `<button data-arf="${k}" aria-pressed="${AR.fil === k}">${l}</button>`).join("");
    const f = AR.fil, list = AR.items.filter((r) => f === "todas" || (f === "foto" && r.foto) || (f === "texto" && r.texto) || (f === "3m" && r.rating <= 3) || String(r.rating) === f);
    $("#arList").innerHTML = list.length ? list.map(rvCard).join("") : '<p class="muted" style="grid-column:1/-1;text-align:center">No hay reseñas con este filtro.</p>';
    $("#arMore").hidden = AR.items.length >= n;
  }
  document.addEventListener("click", async (e) => {
    if (e.target.closest("#verResenas")) return abrirResenas();
    if (e.target.closest("[data-navres]")) { e.preventDefault(); closeMenu(); return abrirResenas(); }
    if (e.target.closest("#arClose") || e.target.id === "allRev") return cerrarResenas();
    const f = e.target.closest("[data-arf]"); if (f) { AR.fil = f.dataset.arf; dibujarAR(); return; }
    if (e.target.closest("#arMore")) { try { const d = await API.publicReviewsAll(AR.off); AR.items = AR.items.concat(d.items || []); AR.off = AR.items.length; dibujarAR(); } catch (_) {} }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#allRev").hidden) cerrarResenas(); });

  async function renderResenas() {
    try {
      const d = await API.publicReviews(); const sec = $("#resenas");
      if (!d || !d.cantidad) { sec.hidden = true; return; }
      sec.hidden = false; $("#resGrid").hidden = !(d.items && d.items.length);
      $("#verResenas").textContent = `Ver todas las reseñas (${d.cantidad})`;
      $("#resProm").textContent = `★ ${String(d.promedio).replace(".", ",")} · ${d.cantidad} reseña${d.cantidad > 1 ? "s" : ""} verificada${d.cantidad > 1 ? "s" : ""}`;
      // Primero las de productos que hoy están en la carta y las que tienen foto; se muestran 6 (el resto en "Ver todas")
      const enCarta = [...SETS, ...DIRTY, ...MOCHIS, ...PROMOS].map((x) => slugProd(x.nombre)).filter((k) => k.length > 3);
      const actual = (n) => { const k = slugProd(n); return enCarta.some((c) => k.includes(c) || c.includes(k)); };
      const pts = (r) => ((r.pedido || []).some(actual) ? 2 : 0) + (r.foto ? 1 : 0) + (r.texto ? 1 : 0);
      const its = (d.items || []).map((r, i) => ({ r, i, p: pts(r) })).sort((a, b) => b.p - a.p || a.i - b.i).map((x) => x.r).slice(0, 6);
      $("#resGrid").innerHTML = its.map(rvCard).join("");
    } catch (_) {}
  }
  document.addEventListener("click", (e) => { const x = e.target.closest("[data-trackx]"); if (!x) return; try { localStorage.setItem("setto-trk-ocultos", JSON.stringify([...ocultosTrk(), x.dataset.trackx].slice(-20))); } catch (_) {} verSeguimiento(); });

  /* ---------- Medición: hasta qué sección llega la gente (Pixel de Meta, solo con permiso de medición) ----------
     Un evento "SeccionVista" por sección y por visita, cuando al menos un tercio de la sección entra en pantalla. */
  function medirSecciones() {
    if (PAGE !== "home" || !("IntersectionObserver" in window) || !window.SettoPixel) return;
    const vistas = new Set(), orden = [...document.querySelectorAll("main > section[id]")].map((x) => x.id);
    const io = new IntersectionObserver((ents) => ents.forEach((e) => {
      const id = e.target.id; if (!e.isIntersecting || vistas.has(id) || e.target.hidden) return;
      vistas.add(id); io.unobserve(e.target);
      window.SettoPixel.custom("SeccionVista", { seccion: id, posicion: orden.indexOf(id) + 1, ancho: innerWidth < 761 ? "celu" : "compu" });
    }), { threshold: 0.25 });
    document.querySelectorAll("main > section[id]").forEach((x) => { if (!["seguimiento", "listo", "armar", "lsRes", "regalo"].includes(x.id)) io.observe(x); });
  }

  /* ---------- arranque ---------- */
  function loading() {
    ["espGrid", "setsGrid", "grid"].forEach((id) => (document.getElementById(id).innerHTML = '<p class="loading">Cargando la carta…</p>'));
  }
  /* La última carta que vio esta persona: se muestra al instante y después se actualiza.
     Así, con una red lenta (o el navegador de Instagram), no queda una pantalla en blanco esperando la base. */
  const SNAP = "setto-snap", SNAP_DIAS = 7;
  function leerSnap() { try { const x = JSON.parse(localStorage.getItem(SNAP) || "null"); return x && x.settings && x.products && Date.now() - x.at < SNAP_DIAS * 864e5 ? x : null; } catch (_) { return null; } }
  function guardarSnap(settings, products, stock) { try { localStorage.setItem(SNAP, JSON.stringify({ at: Date.now(), settings, products, stock })); } catch (_) {} }
  const conTiempo = (pr, ms) => Promise.race([pr, new Promise((_, rej) => setTimeout(() => rej(new Error("La carta tardó demasiado")), ms))]);
  let pintado = false;
  function pintar(settings, products) {
    S = settings; adapt(products); syncCart();
    renderTema(); renderHero(); renderUbicacion(); renderStickers(); renderFaq(); renderAbierto(); renderGift(); renderGiftHome(); renderApps(); renderConviene(); renderEspecial(); renderSets(); renderCarta(); heroPrecio(); renderClubInfo(); renderMembresiaCta(); renderMaquinita(); renderFooter(); renderBadge();
    abrirProductoDelLink();
    if (pintado) return;
    pintado = true;
    verSeguimiento(); renderResenas(); renderVotar(); renderTopClub(); if (window.__regalo) abrirRegalo(window.__regalo);
    medirSecciones();
    if (maqAlCargar && maqOn()) { maqAlCargar = false; abrirMaq(); }
    if (form.tel) $("#cardPhone").value = form.tel;
    let vc = null; try { vc = sessionStorage.getItem("setto-vercard"); sessionStorage.removeItem("setto-vercard"); } catch (_) {}
    if (vc !== null && clubOn()) setTimeout(() => verSellos(vc), 300); // vino desde "Ver mis sellos" en otra página
    if (PAGE === "listo" && form.tel && clubOn()) setTimeout(() => { if (!lsTel) { lsTel = true; $("#cardForm").requestSubmit(); } }, 1500);
    if (lastOrder && location.hash !== "#club") { /* vuelve de WhatsApp: deja el código a mano */ view = "sent"; }
  }
  async function cargar(intento = 1) {
    const lento = setTimeout(() => { if (pintado) return; const bar = $("#errBar"); bar.hidden = false; bar.textContent = "La carta está tardando más de lo normal, ya casi…"; }, 5000);
    try {
      const stockP = API.getStock ? conTiempo(API.getStock(), 10000).catch(() => null) : Promise.resolve(null);
      const { settings, products } = await conTiempo(API.loadAll(), 12000);
      STOCK = await stockP;
      $("#errBar").hidden = true;
      if (!API.DEMO) guardarSnap(settings, products, STOCK);
      pintar(settings, products);
      API.productRatings && API.productRatings().then((r) => { RATINGS = r || {}; renderSets(); renderCarta(); renderEspecial(); }).catch(() => {});
    } catch (e) {
      console.error(e);
      if (intento < 3) { setTimeout(() => cargar(intento + 1), 1000 * intento); return; }
      if (pintado) return; // ya se ve la última carta guardada
      renderHero(); // portada de siempre
      const bar = $("#errBar"); bar.hidden = false; bar.innerHTML = 'No pudimos cargar la carta. <a href="" onclick="location.reload();return false">Probá de nuevo</a> o escribinos por WhatsApp.';
      ["espGrid", "setsGrid", "grid"].forEach((id) => (document.getElementById(id).innerHTML = ""));
    } finally { clearTimeout(lento); }
  }
  function boot() {
    $("#demoBar").hidden = !API.DEMO;
    fetch("/", { method: "HEAD", cache: "no-store" }).then((r) => { const d = Date.parse(r.headers.get("date") || ""); if (d && Math.abs(d - Date.now()) > 3000) { SKEW = d - Date.now(); tickDrop(); } }).catch(() => {});
    const snap = API.DEMO ? null : leerSnap();
    if (snap) { STOCK = snap.stock || null; pintar(snap.settings, snap.products); }
    else loading(); // primera visita: la portada guarda su lugar (css .htrack:empty) hasta que llega la de la base
    cargar();
  }
  boot();
})();
