/* Candado de sesión con tiempo límite para las páginas del equipo (Caja, Panel, Local).
   supabase-js usa un candado del navegador compartido entre pestañas; si una pestaña vieja
   queda congelada con el candado tomado, las demás esperan para siempre en "Cargando…".
   Acá se espera hasta 4 segundos y después esta página sigue sin candado. */
window.settoCandado = (() => {
  const ESPERA = 4000;
  let libre = !(window.navigator && navigator.locks && window.AbortController); // true = esta página ya no usa el candado
  return async (nombre, espera, fn) => {
    if (libre) return fn();
    // espera 0 = "solo si está disponible" (renovación automática): si está ocupado, supabase-js reintenta después
    if (espera === 0) return navigator.locks.request(nombre, { ifAvailable: true }, (l) => {
      if (l) return fn();
      throw Object.assign(new Error("Candado de sesión ocupado"), { isAcquireTimeout: true });
    });
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), ESPERA);
    let tomado = false;
    try {
      return await navigator.locks.request(nombre, { signal: ac.signal }, () => { tomado = true; clearTimeout(t); return fn(); });
    } catch (e) {
      if (tomado) throw e; // el error es de fn, no del candado
      libre = true;
      return fn();
    } finally { clearTimeout(t); }
  };
})();
