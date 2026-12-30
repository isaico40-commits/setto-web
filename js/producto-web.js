/*
  Ficha web de un producto (bebida, set o mochi), abierta desde su receta en la Caja.
  Mismos campos y mismas reglas que Panel → Carta: fotos, nombre, descripción, precio de carta y promo opcional, orden,
  agotado y rotativo. Publicar = products.activo. En la base, con promo: precio_x = lo que se cobra y antes_x = el de carta.
  La preventa de los mochis y eliminar un producto publicado siguen en Panel → Carta.
*/
window.ProductoWeb = function (K) {
  const { sb, $, esc, fail, toast, openSheet, needMe, prods, fmt, num } = K;
  const SUG = { mochi: "Ej: Relleno de crema de pistacho, con masa de arroz suave.", dirty: "Ej: Espresso, leche, sirope de vainilla y cold foam. Frío y cremoso." };
  const cargar = (file) => createImageBitmap(file).catch(() => new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => no(new Error("No pude leer esa foto")); im.src = URL.createObjectURL(file); }));
  // cuadrada y liviana, igual que en Panel → Carta
  async function cuadrada(file, size = 900) {
    const src = await cargar(file), lado = Math.min(src.width, src.height), out = Math.min(size, lado), cv = document.createElement("canvas");
    cv.width = cv.height = out; cv.getContext("2d").drawImage(src, (src.width - lado) / 2, (src.height - lado) / 2, lado, lado, 0, 0, out, out);
    const as = (t, q) => new Promise((r) => cv.toBlob(r, t, q));
    const b = await as("image/webp", 0.82); return b && b.type === "image/webp" ? b : as("image/jpeg", 0.85);
  }
  async function subir(file, id) {
    const blob = await cuadrada(file), path = `${id}-${Date.now()}.${blob.type.includes("webp") ? "webp" : "jpg"}`;
    fail(await sb.storage.from("productos").upload(path, blob, { contentType: blob.type, upsert: true, cacheControl: "31536000" }));
    return sb.storage.from("productos").getPublicUrl(path).data.publicUrl;
  }

  // volver(id): qué mostrar al cerrar o guardar (la receta)
  return async function abrir(id, volver) {
    if (!needMe()) return;
    let row;
    try { row = fail(await sb.from("products").select("*").eq("id", id).maybeSingle()); } catch (e) { return toast(e.message); }
    if (!row) return toast("No encontré ese producto");
    const c = row.categoria, set = c === "set", T = c === "mochi" ? [["", "precio", "antes"]] : [["12 oz", "precio_12", "antes_12"], ["16 oz", "precio_16", "antes_16"]];
    const conPromo = !set, promo0 = conPromo && T.some(([, , a]) => Number(row[a]) > 0);
    const D = { nombre: row.nombre, descripcion: row.descripcion || "", codigo: row.codigo || "", tema: row.tema || "", set_bebida: row.set_bebida || "", set_mochi: row.set_mochi || "", img: row.img || "", img2: row.img2 || "",
      orden: row.orden ?? 0, agotado: !!row.agotado, rotativo: !!row.rotativo, promo: promo0, seguro: false, sube: 0 };
    T.forEach(([, f, a]) => { const lista = promo0 && Number(row[a]) > 0 ? row[a] : row[f]; D[f] = lista || ""; D["p_" + f] = promo0 ? row[f] || "" : ""; });
    const v = (x) => { const n = num(x); return isNaN(n) ? 0 : Math.round(n); };
    const s = () => $("#sheet"), pub = row.activo;

    function cliente() {
      const malos = D.promo ? T.filter(([, f]) => !(v(D["p_" + f]) > 0 && v(D["p_" + f]) < v(D[f]))) : [];
      const fila = ([l, f]) => { const n = v(D[f]), p = v(D["p_" + f]), lab = l ? `<span>${l}</span>` : "";
        return D.promo && p > 0 && p < n ? `<div class="pb-f">${lab}<s>${fmt(n)}</s> <b>${fmt(p)}</b><em class="pb-pct">−${Math.round(((n - p) / n) * 100)}%</em></div>` : `<div class="pb-f">${lab}<b>${n ? fmt(n) : "—"}</b></div>`; };
      let aho = "";
      if (set) { const b = prods().find((x) => x.id === D.set_bebida), m = prods().find((x) => x.id === D.set_mochi);
        aho = T.map(([l, f]) => { const sv = (b ? Number(b[f]) || 0 : 0) + (m ? Number(m.precio) || 0 : 0), a = sv - v(D[f]); return sv && v(D[f]) ? `<span>${l}: por separado ${fmt(sv)}, ${a > 0 ? `ahorra ${fmt(a)} (${Math.round((a / sv) * 100)}%)` : "sin ahorro"}</span>` : ""; }).join(""); }
      return `<div class="pb-cli ${malos.length ? "bad" : ""}" id="pwCli"><small>Lo que ve el cliente</small>${T.map(fila).join("")}${aho}${malos.length ? `<span class="pb-warn">La promo tiene que ser más barata que el precio de carta.</span>` : ""}</div>`;
    }
    const foto = (k, t) => `<div class="pwf"><span class="pwi">${D[k] ? `<img src="${esc(D[k])}" alt="">` : "Sin foto"}</span><label class="up">${D[k] ? "Cambiar" : "Subir"} ${t}<input type="file" accept="image/*" data-pwfoto="${k}"></label>${D[k] ? `<button type="button" class="linkbtn" data-pwquita="${k}">Quitar</button>` : ""}</div>`;
    const plata = (k, l) => `<label class="fl"><span>${l}</span><div class="monto"><input data-pw="${k}" inputmode="numeric" autocomplete="off" value="${esc(D[k])}" placeholder="0"></div></label>`;
    const txt = (k, l, ph, max) => `<label class="fl"><span>${l}</span><input data-pw="${k}" value="${esc(D[k])}" maxlength="${max || 60}" autocomplete="off" placeholder="${esc(ph || "")}"></label>`;
    const op = (cat, sel) => prods().filter((p) => p.categoria === cat && (p.activo || p.id === sel || cat === "dirty" || (K.enStock && K.enStock(p.id)))).map((p) => `<option value="${esc(p.id)}"${p.id === sel ? " selected" : ""}>${esc(p.nombre)}${p.activo ? "" : " (sin publicar)"}</option>`).join("");
    const chk = (k, l) => `<label class="mchk"><input type="checkbox" data-pwc="${k}" ${D[k] ? "checked" : ""}><span>${l}</span></label>`;

    function draw() {
      const y = s().scrollTop;
      s().innerHTML = `<div class="grab"></div><div class="sh"><h3>${pub ? "Ficha web" : "Publicar en la web"}</h3><button class="x" data-close aria-label="Cerrar">×</button></div>
      <form class="form" id="pwf">
        <button type="button" class="linkbtn pwback" data-pwvolver>‹ Volver ${set ? "al set" : "a la receta"}</button>
        <div class="pwfs">${foto("img", "foto")}${D.img ? foto("img2", "2ª foto") : ""}</div>
        ${txt("nombre", "Nombre")}
        ${set ? `<div class="krow">${txt("codigo", "Código (opcional)", "Ej: Set 04", 30)}${txt("tema", "Tema (opcional)", "Ej: Matcha & cereza")}</div>
          <div class="krow"><label class="fl"><span>Bebida</span><select data-pw="set_bebida">${op("dirty", D.set_bebida)}</select></label><label class="fl"><span>Mochi</span><select data-pw="set_mochi">${op("mochi", D.set_mochi)}</select></label></div>`
          : `<label class="fl"><span>Descripción</span><textarea data-pw="descripcion" rows="3" maxlength="600" placeholder="${esc(SUG[c] || "")}">${esc(D.descripcion)}</textarea></label>`}
        <div class="krow">${T.map(([l, f]) => plata(f, `Precio de carta${l ? " " + l : ""}`)).join("")}</div>
        ${conPromo ? `<label class="pb-sw"><input type="checkbox" data-pwc="promo" ${D.promo ? "checked" : ""}> <span><b>Ponerle precio de promo</b><small>Opcional. La web muestra el de carta tachado y el de promo.</small></span></label>
          ${D.promo ? `<div class="krow">${T.map(([l, f]) => plata("p_" + f, `Promo${l ? " " + l : ""}`)).join("")}</div>` : ""}` : ""}
        ${cliente()}
        <div class="pwchk">${chk("agotado", "Agotado")}${c === "mochi" ? chk("rotativo", "Rotativo") : ""}<label class="pwo">Orden <input data-pw="orden" type="number" inputmode="numeric" value="${esc(D.orden)}"></label></div>
        <p class="hintp">Los precios valen para la web, el Local y Recetas.${c === "mochi" ? ` La preventa se carga en <a href="panel.html#carta">Panel → Carta</a>.` : ""}</p>
        <p class="err" id="pwE" hidden></p>
        <button class="btn solid big" type="submit" data-pub="1">${pub ? "Guardar" : "Publicar en la web"}</button>
        ${pub ? `<button type="button" class="linkbtn warn" data-pwsacar>Sacar de la web</button>` : `<button type="button" class="ghost" data-pwguardar>Guardar sin publicar</button>`}
      </form>`;
      s().scrollTop = y;
    }
    const err = (m) => { const e = s().querySelector("#pwE"); e.textContent = m; e.hidden = false; e.scrollIntoView({ block: "nearest" }); };

    async function guardar(activo) {
      if (!needMe()) return;
      s().querySelector("#pwE").hidden = true;
      if (D.sube) return err("Esperá a que termine de subir la foto.");
      const nombre = D.nombre.trim().replace(/\s+/g, " ");
      if (!nombre) return err("Poné el nombre.");
      if (T.some(([, f]) => v(D[f]) < 0 || v(D[f]) > 10000000)) return err("Revisá los precios.");
      if (activo) {
        if (!D.img) return err("Subile una foto antes de mostrarlo en la web.");
        if (T.some(([, f]) => !(v(D[f]) > 0))) return err(c === "mochi" ? "Poné el precio." : "Poné el precio de los dos tamaños.");
        if (set && (!D.set_bebida || !D.set_mochi)) return err("Elegí la bebida y el mochi.");
      }
      if (D.promo && T.some(([, f]) => !(v(D["p_" + f]) > 0 && v(D["p_" + f]) < v(D[f])))) return err("La promo tiene que ser más barata que el precio de carta. Corregila o destildala.");
      const r = { nombre, img: D.img, img2: D.img ? D.img2 || null : null, agotado: D.agotado, orden: parseInt(D.orden, 10) || 0, activo, updated_at: new Date().toISOString() };
      if (set) Object.assign(r, { codigo: D.codigo.trim(), tema: D.tema.trim(), set_bebida: D.set_bebida || null, set_mochi: D.set_mochi || null }); else r.descripcion = D.descripcion.trim();
      if (c === "mochi") r.rotativo = D.rotativo;
      T.forEach(([, f, a]) => { r[f] = D.promo ? v(D["p_" + f]) : v(D[f]); if (conPromo) r[a] = D.promo ? v(D[f]) : null; });
      const bs = [...s().querySelectorAll("button")]; bs.forEach((b) => (b.disabled = true));
      try {
        const x = fail(await sb.from("products").update(r).eq("id", id).select("id")); if (!x.length) throw new Error("No se pudo guardar. Volvé a entrar a la Caja y probá de nuevo.");
        await K.guardado(id, row.nombre, nombre);
        toast(activo && !pub ? `${nombre} ya está en la web` : !activo && pub ? `${nombre} ya no está en la web` : "Guardado");
        volver(id);
      } catch (e) { bs.forEach((b) => (b.disabled = false)); err(e.message); }
    }

    openSheet("", () => {}); s()._pw = D; draw(); s().scrollTop = 0;
    s().oninput = (e) => { const k = e.target.dataset.pw; if (!k) return; D[k] = e.target.value; s().querySelector("#pwE").hidden = true; const cl = s().querySelector("#pwCli"); if (cl) cl.outerHTML = cliente(); };
    s().onchange = async (e) => {
      const t = e.target, k = t.dataset.pwc, fk = t.dataset.pwfoto;
      if (k) { D[k] = t.checked; if (k === "promo") { if (D.promo) T.forEach(([, f]) => { if (!D["p_" + f]) D["p_" + f] = D[f]; }); draw(); } return; }
      if (fk && t.files && t.files[0]) {
        D.sube++; toast("Subiendo foto…");
        try { const u = await subir(t.files[0], id); D[fk] = u; toast("Foto lista"); } catch (x) { toast(x.message || "No se pudo subir la foto"); } finally { D.sube--; }
        if (s()._pw === D && s().querySelector("#pwf")) draw(); // si ya abrió otra ficha, no pisarla
      }
    };
    s().onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return; const d = b.dataset;
      if (d.pwvolver !== undefined) return volver(id);
      if (d.pwquita) { D[d.pwquita] = ""; return draw(); }
      if (d.pwguardar !== undefined) return guardar(false);
      if (d.pwsacar !== undefined) { if (!D.seguro) { D.seguro = true; b.textContent = `Tocá de nuevo para sacarlo de la web${row.solo_local ? " (sigue en el Local)" : " y del Local"}`; return; } return guardar(false); }
    };
    s().onsubmit = (e) => { e.preventDefault(); guardar(true); };
  };
};
