'use strict';
// Service Worker: macht die App offline startfähig.
// VERSION wird beim Bauen des Pakets (tools/paket_bauen.py) auf einen neuen Wert gesetzt, also bei jeder Veröffentlichung neu.
// Dadurch bekommt jede Veröffentlichung einen frischen Cache; alte Caches werden gelöscht.
const VERSION = '20261213-210516';
const CACHE = 'tf-helfer-' + VERSION;
const FILES = [
  './', 'index.html', 'style.css', 'manifest.webmanifest', 'network.json', 'hintergrund.json',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png',
  'js/version.js', 'js/geo.js', 'js/route.js', 'js/map.js', 'js/sim.js', 'js/gps.js', 'js/storage.js',
  'js/netz.js', 'js/karte.js', 'js/fahrt.js', 'js/suche.js', 'js/zs2.js', 'js/daten-korrektur.js', 'js/daten-bearbeiten.js', 'js/app.js', 'js/details.js', 'js/auswahl.js', 'js/daten.js', 'js/update.js',
  // Seite "Tour planen" (eigene Installation "Tf-Tour", gemeinsamer Offline-Speicher)
  'tour/', 'tour/index.html', 'tour/manifest.webmanifest', 'tour.css', 'js/tour-netz.js', 'js/tour-korrektur.js', 'js/tour-bearbeiten.js', 'js/tour-touren.js', 'js/tour-karte.js', 'js/tour-seite.js',
  'icons/tour-192.png', 'icons/tour-512.png', 'icons/tour-maskable-512.png'
];
const NETWORK_TIMEOUT_MS = 4000;

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(c => Promise.all(FILES.map(f => c.add(new Request(f, { cache: 'reload' })))))
    // Absichtlich kein skipWaiting(): eine neue Version wartet, bis die App geschlossen wird
    // oder der Benutzer in Info "Jetzt neu laden" wählt (siehe js/update.js). Beim allerersten Installieren startet sie sofort.
  );
});

// Die Seite bittet die wartende Version, sich zu aktivieren
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('tf-helfer-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Erst das Netz (immer die neueste Version, ohne den Browser-Zwischenspeicher), bei Fehler oder Zeitüberschreitung der Cache.
async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), NETWORK_TIMEOUT_MS);
    const res = await fetch(req.url, { cache: 'no-cache', signal: ctrl.signal });
    clearTimeout(timer);
    if (res && res.ok) cache.put(req.url, res.clone());
    return res;
  } catch (e) {
    const hit = await cache.match(req.url, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === 'navigate') {
      const tour = new URL(req.url).pathname.includes('/tour/');
      const page = tour ? await cache.match('tour/index.html') : (await cache.match('index.html')) || (await cache.match('./'));
      if (page) return page;
    }
    throw e;
  }
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.searchParams.has('check')) return; // Update-Prüfung: immer echte Antwort vom Server, nie aus dem Cache
  event.respondWith(networkFirst(req));
});
