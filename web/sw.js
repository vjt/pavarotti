// voce: a service worker only so that the page installs as an app. It caches nothing and has no fetch
// handler: every request, the event stream first of all, goes to the network as if it were not here.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (ev) => ev.waitUntil(self.clients.claim()));
