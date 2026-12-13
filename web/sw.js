// voce: the service worker makes the page installable as an app, shows its push notifications and keeps the app
// icon's badge. It caches no request and has no fetch handler: every request, the event stream first of all, goes to
// the network as if it were not here.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (ev) => ev.waitUntil(self.clients.claim()));

// A reply that came while no page had its agent in front: {title, body, agent} from the server. Every push shows a
// notification, even a malformed one: iOS takes the subscription away from a page whose pushes show nothing. A push
// with a tag (a permission request, perm-<id>, or a dialog of the terminal, dialog-<id>: an admin's; the session stopped
// with Esc, stop-<agent>) replaces the notification with that tag, quietly (how it ended), and is no reply: the badge
// stays.
self.addEventListener("push", (ev) => {
  let m = {};
  try { m = ev.data.json() || {}; } catch { /* the default text */ }
  const tag = typeof m.tag === "string" ? m.tag : null;
  const opts = { body: m.body || "risposta", data: { agent: m.agent }, ...(tag ? { tag, renotify: false } : {}) };
  ev.waitUntil(Promise.all([self.registration.showNotification(m.title || "voce", opts),
                            tag ? null : badge(m.agent || "voce").catch(() => {})]));
});

// The badge on the app's icon (Badging API; iOS 16.4+, a Home-screen app with notifications allowed): the replies pushed
// and not read yet, summed over the agents this app gets pushes for. One count per agent, in a small store the page
// shares (Cache Storage, one JSON entry): the page sets an agent's to 0 when it shows it, and puts the sum back.
async function badge(agent) {
  if (!self.navigator.setAppBadge) return;
  const store = await caches.open("voce-badge"), r = await store.match("counts"), n = r ? await r.json() : {};
  n[agent] = (n[agent] || 0) + 1;
  await store.put("counts", new Response(JSON.stringify(n)));
  await self.navigator.setAppBadge(Object.values(n).reduce((a, b) => a + b, 0));
}

// A tap brings the app to the front, or opens it (the worker's scope), with the notification's agent in front: the
// page switches to it (a message, or #<agent> on a page that opens).
self.addEventListener("notificationclick", (ev) => {
  ev.notification.close();
  const agent = (ev.notification.data || {}).agent;
  ev.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => {
    if (!cs.length) return self.clients.openWindow(self.registration.scope + (agent ? `#${agent}` : ""));
    if (agent) cs[0].postMessage({ agent });
    return cs[0].focus();
  }));
});
