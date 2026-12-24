// The drawn picture of each hole, used as that hole's map.
//
// A picture is described by one line of the course's index file:
//   pic = { n, file, w, h, centre: {lat, lon}, up, mpp }
// w, h are its size in pixels, centre is the ground point at its middle, `up`
// is the compass bearing at the top of the picture and mpp is metres per pixel.
// The maths here must stay in step with the scripts that draw the pictures
// (render_holes.py: Local and plan).

import { mercator, unmercator, metresPerPixel } from './geo.js';

const RAD = Math.PI / 180;
const Z = 20; // any zoom would do: the map view and the pictures share one projection

// Picture pixel of a point given as Web Mercator pixels at `zoom`, east (dx)
// and south (dy) of the picture's centre.
export function localToPicture(pic, zoom, dx, dy) {
  const m = metresPerPixel(pic.centre.lat, zoom);
  const e = dx * m, n = -dy * m, b = pic.up * RAD;
  return {
    x: pic.w / 2 + (e * Math.cos(b) - n * Math.sin(b)) / pic.mpp,
    y: pic.h / 2 - (e * Math.sin(b) + n * Math.cos(b)) / pic.mpp,
  };
}

export function toPicture(pic, p) {
  const c = mercator(pic.centre, Z), q = mercator(p, Z);
  return localToPicture(pic, Z, q.x - c.x, q.y - c.y);
}

export function fromPicture(pic, x, y) {
  const right = (x - pic.w / 2) * pic.mpp, ahead = (pic.h / 2 - y) * pic.mpp, b = pic.up * RAD;
  const e = right * Math.cos(b) + ahead * Math.sin(b), n = -right * Math.sin(b) + ahead * Math.cos(b);
  const m = metresPerPixel(pic.centre.lat, Z), c = mercator(pic.centre, Z);
  return unmercator(c.x + e / m, c.y - n / m, Z);
}

const within = (pic, q, inset) => q.x >= inset && q.x <= pic.w - inset && q.y >= inset && q.y <= pic.h - inset;

export const inPicture = (pic, p, inset = 0) => within(pic, toPicture(pic, p), inset);

// True when every point of a shape is inside the picture: the picture already shows it.
export const allInPicture = (pic, pts, inset = 0) => pts.length > 0 && pts.every((p) => inPicture(pic, p, inset));

// The same question for a map point given as Web Mercator pixels at `zoom`
// from the picture's centre: is it under the picture?
export const localInPicture = (pic, zoom, dx, dy, inset = 0) => within(pic, localToPicture(pic, zoom, dx, dy), inset);

// ---------- the pictures on the phone ----------
// The page keeps the pictures in a store of its own and looks there before the
// network, so a weak signal never delays a picture the phone already has. The
// service worker leaves these requests alone and must never clear this store.
//   index = { version, folder, credit, covers, holes: pic[] }
// folder is relative to courses/; covers lists the live map layers whose credit
// the pictures' own credit already gives. Each pic may carry its own `v`, so a
// hole that is redrawn does not make the phone fetch the other seventeen again.

export const STORE = 'golf-gps-holes';
export const pictureUrl = (index, hole) => `courses/${index.folder}${hole.file}?v=${hole.v || index.version}`;

let refused = false; // the phone will not keep pictures (out of room, or saving is not allowed)
export const canSave = () => typeof caches !== 'undefined';
export const saveBlocked = () => !canSave() || refused;

// The index is small, so a copy of the one in use is kept on the phone. With
// it the app knows where every saved picture sits without asking the network.
const keptKey = (url) => 'golfgps:holemaps:' + url;
const usable = (index) => (Array.isArray(index?.holes) && index.holes.length ? index : null);

export function keptIndex(url) {
  try { return usable(JSON.parse(localStorage.getItem(keptKey(url)))); } catch { return null; }
}

export async function fetchIndex(url) {
  try {
    const res = await fetch(url);
    return res.ok ? usable(await res.json()) : null;
  } catch {
    return null;
  }
}

// Make `index` the one this phone works from, and let go of any picture of that
// course it no longer lists.
export async function adopt(url, index) {
  try { localStorage.setItem(keptKey(url), JSON.stringify(index)); } catch { /* it is fetched again next time */ }
  if (!canSave()) return;
  try {
    const store = await caches.open(STORE);
    const folder = new URL(`courses/${index.folder}`, location.href).href;
    const wanted = new Set(index.holes.map((h) => new URL(pictureUrl(index, h), location.href).href));
    for (const req of await store.keys()) if (req.url.startsWith(folder) && !wanted.has(req.url)) await store.delete(req);
  } catch { /* nothing to tidy */ }
}

// The index to work from now, given the one `kept` on the phone (or null).
// A newer one is not allowed to cost the phone pictures it already has: when
// the phone's set is the fuller one, the new pictures are fetched beside it
// first, and the phone only moves over once it is no worse off. If they cannot
// be fetched (no signal on the course), the kept set carries on untouched.
export async function latestIndex(url, kept) {
  const fresh = await fetchIndex(url);
  if (!fresh) return kept;
  if (kept && fresh.version !== kept.version) {
    const have = await savedCount(kept);
    if ((await savedCount(fresh)) < have && (await saveAll(fresh)) < have) return kept;
  }
  await adopt(url, fresh);
  return fresh;
}

// An error page, or the app's own page served as a stand-in, can arrive marked
// "200 OK". Only a real picture is kept or shown.
const isPicture = (res) => res.ok && (res.headers.get('content-type') || '').startsWith('image/');

const inFlight = new Map(); // url -> promise, so nothing is downloaded twice at once
function download(url) {
  if (!inFlight.has(url)) {
    inFlight.set(url, (async () => {
      const res = await fetch(url);
      if (!isPicture(res)) throw new Error('not a picture: ' + url);
      const type = res.headers.get('content-type');
      const blob = await res.blob(); // all of it, or this throws: a signal that drops part-way is not the phone refusing to save
      if (canSave() && !refused) {
        try { await (await caches.open(STORE)).put(url, new Response(blob, { headers: { 'Content-Type': type } })); } catch { refused = true; }
      }
      return blob;
    })().finally(() => inFlight.delete(url)));
  }
  return inFlight.get(url);
}

export async function savedCount(index) {
  if (!canSave()) return 0;
  try {
    const store = await caches.open(STORE);
    const hits = await Promise.all(index.holes.map((h) => store.match(pictureUrl(index, h))));
    return hits.filter(Boolean).length;
  } catch {
    return 0;
  }
}

// Fetch every picture the phone does not have yet, one at a time. Nothing is
// removed here. Returns how many are saved when it stops.
export async function saveAll(index, onProgress) {
  if (saveBlocked()) return savedCount(index);
  try {
    navigator.storage?.persist?.()?.catch?.(() => {}); // ask the phone not to clear them when it is short of room
    const store = await caches.open(STORE);
    for (const h of index.holes) {
      if (refused) break; // the phone will not keep them: asking for the rest would only use up data
      const url = pictureUrl(index, h);
      if (!(await store.match(url))) {
        try { await download(url); } catch { /* no signal, or not a picture: it is tried again another time */ }
      }
      onProgress?.(await savedCount(index));
    }
  } catch {
    refused = true; // the store cannot be opened on this phone
  }
  return savedCount(index);
}

// Keep only the `max` most recently used entries of a Map; each one let go is
// handed to `drop`.
export function keepRecent(map, key, value, max, drop) {
  map.delete(key);
  map.set(key, value);
  while (map.size > max) {
    const [k, v] = map.entries().next().value;
    map.delete(k);
    drop?.(v, k);
  }
}

// A decoded picture is big (the longest hole is about 31 MB), so only the two
// asked for most recently are kept: the hole in play and the one after it.
const opened = new Map(); // picture url -> promise of an <img>
const release = (p) => p.then((img) => { URL.revokeObjectURL(img.src); img.removeAttribute('src'); }, () => {});

export function openPicture(index, n) {
  const hole = index.holes.find((h) => h.n === n);
  if (!hole) return Promise.reject(new Error('no picture for hole ' + n));
  const url = pictureUrl(index, hole);
  let p = opened.get(url);
  if (!p) {
    p = (async () => {
      let saved = null;
      if (canSave()) {
        try { saved = await (await caches.open(STORE)).match(url); } catch { /* fall back to the network */ }
      }
      const blob = saved ? await saved.blob() : await download(url);
      // The picture's own address is kept for as long as it is in use, so the
      // phone can read it again after putting the app to sleep.
      const img = new Image();
      img.src = URL.createObjectURL(blob);
      try { await img.decode(); } catch (e) { URL.revokeObjectURL(img.src); throw e; }
      return img;
    })();
    p.catch(() => { if (opened.get(url) === p) opened.delete(url); });
  }
  keepRecent(opened, url, p, 2, release);
  return p;
}
