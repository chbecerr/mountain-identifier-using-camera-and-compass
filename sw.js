// Keeps the app, peaks and recently used terrain available without signal.
const APP = 'app-v4', DATA = 'data-v1', TILES = 'tiles-v1', MAX_TILES = 500;
const SHELL = ['./', 'style.css', 'js/app.js', 'js/geo.js', 'js/terrain.js', 'js/peaks.js', 'js/declination.js', 'js/exif.js', 'js/match.js', 'js/place.js', 'js/coords.js', 'vendor/leaflet.js', 'vendor/leaflet.css', 'manifest.webmanifest', 'icon-180.png', 'icon-64.png', 'fonts/serif.woff2', 'fonts/serif-ext.woff2', 'img/hero.webp', 'img/gornergrat.webp', 'img/seattle.webp', 'img/kala.webp', 'data/index.json'];
self.addEventListener('install', e => e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (![APP, DATA, TILES].includes(k) && /^(app|data|tiles)-v/.test(k)) await caches.delete(k);
  await self.clients.claim();
})()));
const keep = async (name, req, res) => {
  const c = await caches.open(name); await c.put(req, res);
  if (name === TILES) { const k = await c.keys(); for (const old of k.slice(0, Math.max(0, k.length - MAX_TILES))) await c.delete(old); }
};
self.addEventListener('fetch', e => {
  const { request: r } = e, u = new URL(r.url);
  if (r.method !== 'GET') return;
  const tile = u.pathname.includes('/elevation-tiles-prod/'), own = u.origin === location.origin;
  if (!tile && !own) return;
  const cell = own && /\/data\/\d+_\d+\.json$/.test(u.pathname), name = tile ? TILES : cell ? DATA : APP;
  e.respondWith((async () => {
    const hit = await caches.match(r, { ignoreSearch: own });
    if (hit && (tile || cell)) return hit;            // never changes: cache first
    try {
      const res = await fetch(r);
      if (res.ok) e.waitUntil(keep(name, r, res.clone()).catch(() => {}));
      return res;
    } catch (err) { if (hit) return hit; throw err; } // app files: network first
  })());
});
