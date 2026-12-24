// Keeps the app itself on the phone, so it opens at once whatever the signal.
//
// The files in SHELL are kept as one set, named by STAMP. Every request for one
// of them is answered from the set, never from the network first: a weak signal
// cannot slow the app down, and the phone never runs a mix of old and new files.
//
// A new version reaches a phone like this. STAMP is worked out from what is in
// the files (node tests/stamp.mjs writes it; the tests fail while it is out of
// date), so any change to the app changes this file. The phone notices that the
// next time the app is opened with a signal, fetches the whole new set beside
// the old one, checks that what arrived really is the stamped version, and only
// then moves over. If anything is missing or does not match, it keeps the set
// it has and tries again next time.
//
// Not kept here: aerial photo tiles, and the hole pictures with their index,
// which the page looks after itself (js/holemaps.js) in a store of its own
// that this file must leave alone.
const STAMP = 'b3c898b30d4b';
const CACHE = 'golf-gps-' + STAMP;
const HOLES = 'golf-gps-holes';
const SHELL = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest',
  'js/app.js', 'js/geo.js', 'js/course.js', 'js/osm.js', 'js/score.js', 'js/store.js', 'js/tiles.js', 'js/mapview.js', 'js/holemaps.js', 'js/greens.js',
  'courses/redwood-canyon.scorecard.json', 'courses/redwood-canyon.greens.json', 'icons/icon-180.png', 'icons/icon-192.png', 'fonts/cardo.woff', 'fonts/cardo-bold.woff', 'fonts/cardo-italic.woff', 'fonts/montserrat.woff',
];

const sha1 = async (data) => [...new Uint8Array(await crypto.subtle.digest('SHA-1', data))].map((b) => b.toString(16).padStart(2, '0')).join('');

// Fetch the whole set afresh and keep it, but only if it is exactly the stamped version.
async function saveShell() {
  const got = await Promise.all(SHELL.map(async (path) => {
    const res = await fetch(new Request(path, { cache: 'reload' }));
    if (!res.ok) throw new Error(`${path}: ${res.status}`);
    return { path, res, sum: await sha1(await res.clone().arrayBuffer()) };
  }));
  const stamp = (await sha1(new TextEncoder().encode(got.map((g) => `${g.path}:${g.sum}\n`).join('')))).slice(0, 12);
  if (stamp !== STAMP) throw new Error(`the files fetched are version ${stamp}, not ${STAMP}`);
  const cache = await caches.open(CACHE);
  await Promise.all(got.map((g) => cache.put(g.path, g.res)));
}

self.addEventListener('install', (e) => {
  e.waitUntil(saveShell().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('golf-gps-') && k !== CACHE && k !== HOLES).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.includes('/holes/') || url.pathname.endsWith('.holemaps.json')) return; // the page keeps these itself
  e.respondWith((async () => {
    let kept;
    try {
      const cache = await caches.open(CACHE);
      kept = await cache.match(e.request, { ignoreSearch: true });
      // Each time the app is opened, see that the set is whole. If the phone has cleared it, or a
      // file has gone missing, put it back for next time.
      if (e.request.mode === 'navigate' && (await cache.keys()).length < SHELL.length) e.waitUntil(saveShell().catch(() => {}));
    } catch { /* the phone's store is not answering: the network is all there is */ }
    return kept || fetch(e.request);
  })());
});
