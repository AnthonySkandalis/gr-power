// Cache only this dashboard's shell. Always request snapshots from the network
// first. Flag fallbacks even if the device reports that it is connected.
const CACHE = 'gr-power-v2-' + self.registration.scope;
const remote = 'https://raw.githubusercontent.com/AnthonySkandalis/gr-power/gh-pages/';
const production = self.location.hostname === 'anthonyskandalis.github.io';
const APP = ['./', 'index.html', 'app.css', 'app.js', 'charts.js', 'time.js', 'manifest.webmanifest',
  'extras.js', 'notifications.js', 'market.js', 'now.js', 'now.css', 'prices.js', 'price-math.js', 'prices.css', 'power.js', 'power.css',
  'icons/icon.svg', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png'];
const urls = new Set(APP.map(path => new URL(path, self.registration.scope).href));
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(APP)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = request.url.split('?')[0];
  const snapshot = production && (url === remote + 'data.json' || url === remote + 'history.json');
  if (!snapshot && !url.startsWith(self.registration.scope)) return;
  // Preserve the local cache keys used by installed versions.
  const key = snapshot ? self.registration.scope + url.slice(remote.length) : url;
  const name = key.slice(self.registration.scope.length);
  if (name === 'data.json' || name === 'history.json') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        // Older open tabs may still request relative JSON paths.
        const response = production
          ? await fetch(remote + name, { cache: 'no-cache', credentials: 'omit' })
          : await fetch(request);
        if (!response.ok) throw new Error('Snapshot unavailable');
        const data = await response.clone().json();
        if (!Array.isArray(data.prices?.GR) || data.prices.GR.length !== data.hours ||
            !Number.isFinite(Date.parse(data.generated_at)) || !Number.isFinite(Date.parse(data.start)))
          throw new Error('Invalid snapshot');
        await cache.put(key, response.clone()).catch(() => {});
        return response;
      } catch (error) {
        const hit = await cache.match(key);
        if (!hit) throw error;
        return new Response(hit.body, { headers: { 'Content-Type': 'application/json', 'X-GR-Cached': '1' } });
      }
    })());
  } else if (urls.has(key)) {
    const refresh = caches.open(CACHE).then(async cache => {
      const response = await fetch(request);
      if (response.ok) await cache.put(key, response.clone()).catch(() => {});
      return response;
    });
    event.waitUntil(refresh.catch(() => {}));
    event.respondWith(caches.open(CACHE).then(async cache => (await cache.match(key)) || refresh));
  }
});

self.addEventListener('push', event => {
  let message;
  try { message = event.data?.json(); } catch { /* Always display a visible notification. */ }
  event.waitUntil(self.registration.showNotification(message?.title || 'GR Power', {
    body: message?.body || 'Open GR Power for the latest market update.',
    icon: new URL('icons/icon-192.png',self.registration.scope).href,
    tag: 'gr-power-' + (message?.tag || 'update'),
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const tabs = await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const app = tabs.find(tab => tab.url.startsWith(self.registration.scope));
    return app ? app.focus() : self.clients.openWindow(self.registration.scope);
  })());
});
