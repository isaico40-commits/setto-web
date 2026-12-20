/* Service worker de Setto: solo para las notificaciones (pedido, drops, avisos del panel y membresía de café). No guarda nada en caché. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || "Setto", {
    body: d.body || "Hay novedades en tu pedido.",
    icon: "/img/icon-192.png",
    badge: "/img/icon-192.png",
    tag: d.tag || "setto-pedido",
    renotify: true,
    actions: Array.isArray(d.actions) ? d.actions.slice(0, 2) : [],
    requireInteraction: !!d.actions,
    data: { url: d.url || (d.track ? `/?seguir=${encodeURIComponent(d.track)}` : "/"), rpc: d.rpc || null },
  }));
});

// membresía: "Sí, traelo" / "Hoy no" responden directo desde el aviso; si falla, abre la página
async function responder(rpc, resp, url) {
  try {
    const r = await fetch(rpc.url, { method: "POST", headers: { "Content-Type": "application/json", apikey: rpc.key, Authorization: `Bearer ${rpc.key}` },
      body: JSON.stringify({ p_token: rpc.token, p_dia: rpc.dia, p_respuesta: resp }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.message || "error");
    return self.registration.showNotification(resp === "si" ? "☕ ¡Listo!" : "Ok, hoy no", {
      body: j.mensaje || (resp === "si" ? "Te lo llevamos a tu horario." : "Hoy no te preparamos nada."),
      icon: "/img/icon-192.png", badge: "/img/icon-192.png", tag: `mb-resp-${rpc.dia}`, data: { url } });
  } catch (_) {
    return self.clients.openWindow(url);
  }
}

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const rpc = e.notification.data && e.notification.data.rpc;
  if (rpc && (e.action === "si" || e.action === "no")) {
    return e.waitUntil(responder(rpc, e.action, new URL((e.notification.data.url) || "/", self.location.origin).href));
  }
  const url = new URL((e.notification.data && e.notification.data.url) || "/", self.location.origin).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const mismo = (c) => new URL(c.url).origin === self.location.origin;
    const equipo = (p) => /^\/(panel|caja|local)/.test(p);
    const panel = equipo(new URL(url).pathname), esPanel = (c) => equipo(new URL(c.url).pathname);
    // un aviso del equipo abre el panel o la caja (si ya hay una abierta, la reusa); uno del cliente, el sitio
    const w = wins.find((c) => mismo(c) && esPanel(c) === panel) || (!panel && wins.find(mismo));
    if (w) {
      await w.focus();
      try { return w.navigate ? await w.navigate(url) : null; } catch (_) { return null; }
    }
    return self.clients.openWindow(url);
  })());
});
