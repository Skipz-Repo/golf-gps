// Keeps the app itself available without a signal. Network first, so a new
// version shows up as soon as the phone is online; the saved copy is the
// fallback. Aerial photo tiles are not stored here.
const CACHE = 'golf-gps-v3';
const SHELL = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest',
  'js/app.js', 'js/geo.js', 'js/course.js', 'js/osm.js', 'js/score.js', 'js/store.js', 'js/tiles.js', 'js/mapview.js',
  'courses/redwood-canyon.scorecard.json', 'icons/icon-180.png', 'icons/icon-192.png', 'fonts/cardo.woff', 'fonts/cardo-bold.woff', 'fonts/cardo-italic.woff', 'fonts/montserrat.woff',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || caches.match('index.html'))),
  );
});
