// Lets phones install the app. Deliberately caches nothing: the app always needs fresh data.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
