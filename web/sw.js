// voce: the service worker makes the page installable as an app and shows its push notifications. It caches
// nothing and has no fetch handler: every request, the event stream first of all, goes to the network as if it
// were not here.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (ev) => ev.waitUntil(self.clients.claim()));

// A reply that came while no page of the agent was in front: {title, body} from the server. Every push shows a
// notification, even a malformed one: iOS takes the subscription away from a page whose pushes show nothing.
self.addEventListener("push", (ev) => {
  let m = {};
  try { m = ev.data.json(); } catch { /* the default text */ }
  ev.waitUntil(self.registration.showNotification(m.title || "voce", { body: m.body || "risposta" }));
});

// A tap brings the app to the front, or opens it, on the agent's page (the worker's scope).
self.addEventListener("notificationclick", (ev) => {
  ev.notification.close();
  ev.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true })
    .then((cs) => (cs.length ? cs[0].focus() : self.clients.openWindow(self.registration.scope))));
});
