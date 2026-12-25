// Registers the service worker and, when a NEW version takes over while an older
// page is open, offers a reload. The first install (no previous controller) is
// not an update and shows nothing.
export function registerServiceWorker(url, { scope, label = "Updated · Reload" } = {}) {
  if (!("serviceWorker" in navigator)) return;
  // Whose page this is right now. Both apps live on one origin, so the first
  // visit to /creator starts out held by the journal's worker and is then handed
  // to its own: a change of hands, not a new version. That used to put
  // "Updated · Reload" on the first page a new creator ever saw.
  let was = navigator.serviceWorker.controller?.scriptURL ?? null;
  navigator.serviceWorker.register(url, scope ? { scope } : undefined).then((reg) => {
    // Ask NOW, not in an hour: what is kept for a bad line should be the version
    // that was last seen on a good one. The browser's own soft update after a
    // navigation did not land within three full reloads when this was measured.
    reg.update().catch(() => {});
    // Long-lived tabs (a story left open on a shelf) still learn about updates.
    setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
  }).catch(() => {});
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    const w = navigator.serviceWorker.controller, newer = !!w && w.scriptURL === was;
    was = w?.scriptURL ?? null;
    if (!newer) return;
    // controllerchange fires as activation starts; wait for it to finish (old
    // caches gone, new shell ready) before suggesting a reload.
    if (w.state === "activated") offer(label);
    else w.addEventListener("statechange", () => { if (w.state === "activated") offer(label); });
  });
}

// Pages come from the network first, so this one is usually the new version
// already and its worker only caught up. It is an older one when what it runs is
// not among what the new worker keeps.
async function offer(label) {
  const own = document.querySelector('script[type="module"][src]')?.src;
  if (!own || !(await caches.match(own))) showReloadToast(label);
}

export function showReloadToast(label) {
  if (document.getElementById("itineris-update")) return;
  const b = document.createElement("button");
  b.id = "itineris-update";
  b.type = "button";
  b.className = "btn toast";
  b.textContent = label;
  b.setAttribute("aria-live", "polite");
  b.onclick = () => location.reload();
  // A page that has a good place for it says so; otherwise the foot of the window.
  (document.querySelector("[data-toasts]") ?? document.body).appendChild(b);
  return b;
}
