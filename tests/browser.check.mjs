// Drives the real app in headless Chrome at iPhone size with a mocked GPS
// position, stand-in photo tiles and the made-up three-hole fixture, then
// checks the numbers on screen. Run: node tests/browser.check.mjs

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { makeFixture, T2, BRG2, LEN2, LEN1, along1, right1, PIC1, PIC2, PIC4, PIC4_MARK, PIC_BASE, MARKS, markPoint, OUT_POND, G1, BRG1, madeUpGreen } from './fixture.mjs';
import { RAMP, heightColour } from '../js/greens.js';
import { toPicture } from '../js/holemaps.js';
import { destination } from '../js/geo.js';
import { shellList, shellStamp, stampIn, readFromDisk } from './stamp.mjs';
import { execFile } from 'node:child_process';

const require = createRequire(import.meta.url);
// Where Playwright and sharp are installed, and which Chrome to drive. Set GOLF_TEST_TOOLS
// (a node_modules folder) and GOLF_TEST_CHROME to suit the computer.
const TOOLS = (process.env.GOLF_TEST_TOOLS || '/opt/npm-tools/node_modules').replace(/\/?$/, '/');
const CHROME = process.env.GOLF_TEST_CHROME
  || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');
const { chromium } = await import(TOOLS + 'playwright/index.mjs');
const sharp = require(TOOLS + 'sharp');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'tests', 'shots');
fs.mkdirSync(OUT, { recursive: true });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff': 'font/woff', '.webmanifest': 'application/manifest+json' };

// The "second phone" checks get their pictures from this server itself, not from a stand-in reply,
// so a picture can stop arriving part-way through, as it does when a phone signal drops.
const signal = { cut: new Set(), down: false, asked: [], picture: null };
// For the checks on the app's own files: every reply can be made slow (a weak signal), and a file
// can be given new contents, as when a new version of the app is published.
// Replies can also be marked as good for ten minutes, as GitHub Pages marks them.
const site = { slow: 0, published: new Map(), maxAge: 0, asked: [] };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.startsWith('/courses/phone2/')) {
    signal.asked.push(req.url);
    if (signal.down) return req.socket.destroy();
    res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': signal.picture.length, 'Cache-Control': 'no-store' });
    if (!signal.cut.has(path.basename(p))) return res.end(signal.picture);
    res.write(signal.picture.subarray(0, signal.picture.length >> 1));
    return setTimeout(() => res.destroy(), 60);
  }
  if (p.endsWith('/')) p += 'index.html';
  site.asked.push(p);
  const send = () => {
    const type = { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream', 'Cache-Control': site.maxAge ? `max-age=${site.maxAge}` : 'no-store' };
    if (site.published.has(p)) { // a newer copy of this file has been "published", or (null) it has been taken away
      const body = site.published.get(p);
      if (body === null) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, type);
      return res.end(body);
    }
    const file = path.join(ROOT, p);
    if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, type);
    fs.createReadStream(file).pipe(res);
  };
  if (site.slow) setTimeout(send, site.slow); else send();
});
await new Promise((r) => server.listen(8765, '127.0.0.1', r));

const tileCache = new Map();
async function fakeTile(z, x, y) {
  const key = `${z}/${x}/${y}`;
  if (!tileCache.has(key)) {
    const shade = (x + y) % 2 ? '#2f5d34' : '#356a3b';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="${shade}"/>
      <rect x="0.5" y="0.5" width="255" height="255" fill="none" stroke="#1d3a22"/>
      <text x="128" y="134" font-size="20" fill="#9fd0a5" text-anchor="middle" font-family="sans-serif">${key}</text></svg>`;
    tileCache.set(key, await sharp(Buffer.from(svg)).png().toBuffer());
  }
  return tileCache.get(key);
}

const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
const here = along1(226); // 150 m short of the middle of green 1
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true,
  geolocation: { latitude: here.lat, longitude: here.lon, accuracy: 4 }, permissions: ['geolocation'],
});
const page = await ctx.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') problems.push('console: ' + m.text()); });

let tileRequests = 0, overpassBody = null;
await page.route('https://basemap.nationalmap.gov/**', async (route) => {
  tileRequests++;
  const m = route.request().url().match(/tile\/(\d+)\/(\d+)\/(\d+)$/);
  route.fulfill({ status: 200, contentType: 'image/png', body: await fakeTile(m[1], m[3], m[2]) });
});
let naipRequests = 0, shadeRequests = 0, slopeRequests = 0;
await page.route('https://gis.wildlife.ca.gov/**', async (route) => {
  naipRequests++;
  const box = new URL(route.request().url()).searchParams.get('bbox').split(',').map(Number);
  route.fulfill({ status: 200, contentType: 'image/png', body: await fakeTile('photo', Math.round(box[0] / 100) % 2, Math.round(box[1] / 100) % 2 ? 1 : 0) });
});
await page.route('https://elevation.nationalmap.gov/**', async (route) => {
  const u = decodeURIComponent(route.request().url());
  if (u.includes('Slope Map')) slopeRequests++; else if (u.includes('Hillshade Gray')) shadeRequests++;
  route.fulfill({ status: 200, contentType: 'image/png', body: await sharp({ create: { width: 256, height: 256, channels: 3, background: u.includes('Slope') ? '#e8e070' : '#b8b8b8' } }).png().toBuffer() });
});
await page.route('https://overpass-api.de/**', (route) => {
  overpassBody = route.request().postData();
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(makeFixture()) });
});

// Hole maps: a made-up picture of hole 1 with two coloured marks at known spots on the ground.
// Hole 2's "picture" is a web page that claims to be fine, as a broken server might send.
const CREDIT = 'Hole pictures: USDA NAIP 2022 photo, USGS 3DEP terrain';
const discs = MARKS.map((m) => { const q = toPicture(PIC1, markPoint(m)); return `<circle cx="${q.x}" cy="${q.y}" r="${6 / PIC1.mpp}" fill="${m.colour}"/>`; }).join('');
const picture = (pic, marks) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${pic.w}" height="${pic.h}"><rect width="100%" height="100%" fill="${PIC_BASE}"/>${marks}</svg>`)).png().toBuffer();
const pic1Png = await picture(PIC1, discs);
const pic4Png = await picture(PIC4, `<circle cx="${PIC4.w / 2}" cy="${PIC4.h / 2}" r="16" fill="${PIC4_MARK}"/>`);
signal.picture = pic4Png;
let pictureRequests = 0;
let indexDelay = 0; // milliseconds the list of pictures takes to arrive: a weak signal
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Wait until a check comes back true. For checks that take a moment to answer (anything that looks in the
// phone's stores): page.waitForFunction does not wait for those, it returns at once.
const until = async (check, ms = 15000) => {
  const end = Date.now() + ms;
  while (!(await check().catch(() => false))) {
    if (Date.now() > end) throw new Error(`still not true after ${ms} ms: ${check}`);
    await wait(100);
  }
};
await page.route('**/courses/redwood-canyon.holemaps.json', async (route) => {
  await wait(indexDelay);
  await route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ version: 't1', folder: 'test/holes/', credit: CREDIT, covers: ['naipca', 'shade', 'slope'], holes: [PIC1, PIC2, PIC4] }),
  }).catch(() => {}); // the page may have gone by the time a slow reply is ready
});
// A made-up slope map for hole 1's green (round, 12 m across the middle to the edge, as mapped). Its ground
// rises gently to the east, except the north-east quarter, which climbs steeply to the north. The file says
// the hole is played looking west-north-west, 60 degrees off hole 1's real line, so a slope map laid the
// wrong way round, or turned the wrong way, lands in the wrong place on the screen. Hole 2 has no slope map.
const GREEN_UP = 290;
const HEIGHT1 = (x, y) => 0.008 * x + (x > 0 && y > 0 ? 0.08 * y : 0);   // so its highest ground is at the north end of that quarter, and its lowest along the west edge
const GREEN1 = madeUpGreen({ n: 1, at: G1, half: 16, radius: 12, up: GREEN_UP, high: 'back', low: 'front', fall: 0.5, most: 0,
  z: HEIGHT1, sx: () => 0.008, sy: (x, y) => (x > 0 && y > 0 ? 0.08 : 0) });
// Hole 3 (which has no green on the course map at all) gets one nearly three times as wide as it is deep,
// as played: 34 m across, 12 m front to back, climbing steeply to the north. It lies half
// under hole 1's fairway, and just short of the creek, whose yardage tag for a golfer standing beyond it
// sits 8 m from the middle of this green.
const WIDE = { across: 34, deep: 12, up: 350, at: right1(222, 10) };
const wideRing = [];
for (let i = 0; i < 72; i++) {
  const t = i * Math.PI / 36, a = WIDE.across / 2 * Math.cos(t), b = WIDE.deep / 2 * Math.sin(t), R = (WIDE.up + 90) * Math.PI / 180, U = WIDE.up * Math.PI / 180;
  wideRing.push(+(a * Math.sin(R) + b * Math.sin(U)).toFixed(3), +(a * Math.cos(R) + b * Math.cos(U)).toFixed(3));
}
const GREEN3 = madeUpGreen({ n: 3, at: WIDE.at, half: 20, up: WIDE.up, ring: wideRing, z: (x, y) => 0.08 * y, sy: () => 0.08, most: 5 });
await page.route('**/courses/redwood-canyon.greens.json', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ cell: 1, edges: [1, 2, 3, 4, 6], credit: 'Green slopes: made up for the tests', greens: [GREEN1, GREEN3] }) }));
await page.route('**/courses/test/holes/hole-01.png*', (route) => { pictureRequests++; route.fulfill({ status: 200, contentType: 'image/png', body: pic1Png }); });
await page.route('**/courses/test/holes/hole-02.png*', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Golf GPS</title>' }));
await page.route('**/courses/test/holes/hole-04.png*', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: pic4Png }));

// Reading colours back out of a screenshot (taken at 2x).
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const grab = async () => sharp(await page.screenshot()).raw().toBuffer({ resolveWithObject: true });
function centroid(png, hex, tol = 14) { // middle of everything in that colour; throws when there is hardly any
  const want = rgb(hex), { data, info } = png;
  let n = 0, sx = 0, sy = 0;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    const i = (y * info.width + x) * info.channels;
    if (Math.abs(data[i] - want[0]) <= tol && Math.abs(data[i + 1] - want[1]) <= tol && Math.abs(data[i + 2] - want[2]) <= tol) { n++; sx += x; sy += y; }
  }
  if (n < 30) throw new Error(`hardly any ${hex} on screen (${n} pixels)`);
  return { x: sx / n, y: sy / n, n };
}

const colourAt = (png, p) => { const i = (Math.round(p.y) * png.info.width + Math.round(p.x)) * png.info.channels; return [...png.data.subarray(i, i + 3)]; };
// Given two spots found on screen and where they are on hole 1 (metres from the tee, and right
// of the hole line), returns a function giving the screen spot of any other place on the hole.
function frame(s1, g1, s2, g2) {
  const dz = { re: g1.right - g2.right, im: g1.along - g2.along }, dw = { re: s1.x - s2.x, im: -(s1.y - s2.y) };
  const d = dz.re ** 2 + dz.im ** 2, c = { re: (dw.re * dz.re + dw.im * dz.im) / d, im: (dw.im * dz.re - dw.re * dz.im) / d };
  const at = (along, right) => { const z = { re: right - g2.right, im: along - g2.along }; return { x: s2.x + c.re * z.re - c.im * z.im, y: s2.y - (c.re * z.im + c.im * z.re) }; };
  at.perM = Math.hypot(c.re, c.im);
  return at;
}
// The app's own GPS dot and the foot of its flag, for a golfer `along` metres down hole 1.
function fromDotAndFlag(png, along) {
  const dot = centroid(png, '#2f8cff'), pennant = centroid(png, FLAG);
  return frame(dot, { along, right: 0 }, { x: pennant.x - 4.33 * 2, y: pennant.y + 15 * 2 }, { along: 376, right: 0 });
}
function ringShare(png, centre, radius, hex, from = 0, to = 360) { // how much of an arc of a ring has that colour on it
  const want = rgb(hex);
  let hit = 0, all = 0;
  for (let a = from; a < to; a += 6) {
    all++;
    for (let r = radius - 5; r <= radius + 5; r++) {
      const c = colourAt(png, { x: centre.x + r * Math.cos(a * Math.PI / 180), y: centre.y + r * Math.sin(a * Math.PI / 180) });
      if (c.every((v, i) => Math.abs(v - want[i]) <= 45)) { hit++; break; }
    }
  }
  return hit / all;
}
// The colours a green can be painted in: 49 steps along the run from the lowest ground (blue) to the highest (red).
const HEIGHTS = Array.from({ length: 49 }, (_, i) => '#' + heightColour(i / 48).map((v) => v.toString(16).padStart(2, '0')).join(''));
const FLAG = '#e0234f', LINE = '#ffc928', NAVY = 'rgb(14, 34, 56)', YELLOW = 'rgb(255, 201, 40)';
// The same, less the few that are close to the yellow of the line to the flag: for measuring how far a green reaches on the screen.
const SHADES = HEIGHTS.filter((h) => rgb(h).some((v, i) => Math.abs(v - rgb(LINE)[i]) > 26));
// The yardage labels drawn on the map: each is a white pill with a spot of colour in it, sand for a bunker
// and blue for water. Nothing else on the map is a small spot of either colour with white on three sides.
const labelsOnMap = async () => {
  const png = await grab(), found = [];
  // the open part of the map: left of the cards, and above the Green view's key when that is up
  const area = await page.evaluate(() => { const box = (q) => document.querySelector(q).getBoundingClientRect(), key = document.querySelector('#key'); return { top: box('#map').top * 2, bottom: (key.hidden ? box('#map').bottom : box('#key').top) * 2, right: box('#side').left * 2 }; });
  const is = (x, y, c, by = 8) => colourAt(png, { x, y }).every((v, i) => Math.abs(v - c[i]) <= by);
  const white = (x, y) => colourAt(png, { x, y }).every((v) => v >= 248);
  for (const [kind, hex] of [['bunker', '#dcc385'], ['water', '#3f86c9']]) {
    const c = rgb(hex);
    for (let y = Math.ceil(area.top) + 16; y < area.bottom - 16; y += 2) for (let x = 16; x < area.right - 16; x += 2) {
      if (!is(x, y, c) || found.some((f) => Math.hypot(f.x - x, f.y - y) < 24)) continue;
      // walk to the middle of the spot, then look just outside it
      let x0 = x, x1 = x, y1 = y;
      while (is(x0 - 1, y, c)) x0--; while (is(x1 + 1, y, c)) x1++;
      const mx = Math.round((x0 + x1) / 2);
      while (is(mx, y1 + 1, c)) y1++;
      const my = Math.round((y + y1) / 2);
      if (!(x1 - x0 <= 22 && y1 - y <= 22 && white(mx - 13, my) && white(mx, my - 13) && white(mx, my + 13))) continue;
      // How wide the pill is, along a row above its figures; and whether more white starts again just past
      // either end of it, beyond the pill's own shadow: that is another label sticking out from under this one.
      // (Looked for on two rows the same distance from the middle, where the pill's rounded ends reach equally far.)
      let l = mx, r = mx;
      while (white(l - 1, my - 18)) l--; while (white(r + 1, my - 18)) r++;
      const under = [-18, 18].some((dy) => Array.from({ length: 28 }, (_, d) => d + 3).some((d) => white(l - d, my + dy) || white(r + d, my + dy)));
      found.push({ kind, x: mx, y: my, wide: r - l + 1, left: l, right: r, under });
    }
  }
  return found;
};
const css = (sel, prop, on = page) => on.$eval(sel, (el, p) => getComputedStyle(el)[p], prop);
// Everything in any of these colours between two heights of a screenshot: how much, its middle, and the box round it.
// A row or column with fewer than `least` such pixels is not counted into the box (a stray pixel where two lines cross).
// `right` stops the search short of the cards down the right-hand side of the hole screen.
function patch(png, hexes, top, bottom, tol = 9, least = 1, right = Infinity) {
  const wants = hexes.map(rgb), { data, info } = png;
  const cols = new Uint32Array(info.width), rows = new Uint32Array(info.height);
  let n = 0, sx = 0, sy = 0;
  for (let y = Math.max(0, Math.ceil(top)); y < Math.min(bottom, info.height); y++) for (let x = 0; x < Math.min(right, info.width); x++) {
    const i = (y * info.width + x) * info.channels;
    if (!wants.some((w) => Math.abs(data[i] - w[0]) <= tol && Math.abs(data[i + 1] - w[1]) <= tol && Math.abs(data[i + 2] - w[2]) <= tol)) continue;
    n++; sx += x; sy += y; cols[x]++; rows[y]++;
  }
  const first = (a) => a.findIndex((v) => v >= least), last = (a) => a.findLastIndex((v) => v >= least);
  return { n, x: sx / n, y: sy / n, x0: first(cols), x1: last(cols), y0: first(rows), y1: last(rows) };
}
// How many pixels within `radius` of a spot are in this colour.
function countAround(png, hex, c, radius, tol = 24) {
  const wants = [hex].flat().map(rgb);
  let n = 0;
  for (let y = Math.round(c.y - radius); y <= c.y + radius; y++) for (let x = Math.round(c.x - radius); x <= c.x + radius; x++) {
    if (Math.hypot(x - c.x, y - c.y) > radius || x < 0 || y < 0 || x >= png.info.width || y >= png.info.height) continue;
    const at = colourAt(png, { x, y });
    if (wants.some((want) => at.every((v, i) => Math.abs(v - want[i]) <= tol))) n++;
  }
  return n;
}

async function setHolePictures(on) {
  await page.click('[data-act="menu"]');
  await page.click('#sheet [data-act="settings"]');
  await page.setChecked('[data-set="holePictures"]', on);
  await page.click('#sheet [data-act="closeSheet"]');
}

async function seen(hex, ms = 4000) { // wait until something in that colour has been drawn
  for (const until = Date.now() + ms; ;) {
    try { return centroid(await grab(), hex); } catch (e) { if (Date.now() > until) throw e; }
    await page.waitForTimeout(150);
  }
}

// How far across the map the small print in the corner can reach, tried with a long line of it.
const smallPrintReach = () => page.evaluate(() => {
  const c = document.querySelector('#credit'), was = c.innerHTML;
  c.textContent = 'Hole pictures: a long line of small print about where the photographs and the heights of the ground came from';
  const right = c.getBoundingClientRect().right;
  c.innerHTML = was;
  return right;
});
// Where the parts of the hole screen are, in the screen's own points. A part that is not showing is null.
const boxes = (on = page) => on.evaluate(() => Object.fromEntries(['map', 'menu', 'banner', 'side', 'info', 'work', 'acts', 'nav', 'corner', 'tools', 'key', 'credit'].map((id) => {
  const el = document.querySelector('#' + id), r = el && !el.hidden ? el.getBoundingClientRect() : null;
  return [id, r && r.width ? { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height } : null];
})));
const closeMenu = async () => { await page.mouse.click(195, 30); await page.waitForSelector('#sheet', { state: 'hidden' }); };   // a tap on the dimmed map above the sheet
const shot = (name) => page.screenshot({ path: path.join(OUT, name + '.png') });
const text = (sel) => page.locator(sel).innerText();
const results = [];
const ok = (name) => { results.push(name); };

await page.goto('http://127.0.0.1:8765/');
await page.waitForSelector('.tee');
const flat = async (sel) => (await text(sel)).replace(/\s+/g, ' ');
assert.match(await text('#home'), /Redwood Canyon\s+Golf Course/i);
assert.match(await text('#home'), /5,801/);
assert.match(await text('#home'), /not on this phone yet/);
await page.evaluate(() => document.fonts.ready);
await page.waitForFunction(() => /Hole maps: 2 of 3 saved on this phone\. Open the app with a signal to save the rest\./.test(document.querySelector('#home').innerText));
await page.waitForTimeout(300);
await shot('1-home');
assert.equal(await css('#home', 'backgroundColor'), 'rgb(238, 241, 245)');
assert.equal(await css('#home [data-act="start"]', 'backgroundColor'), NAVY);
assert.ok(parseFloat(await css('#home [data-act="start"]', 'borderTopLeftRadius')) >= 14);
assert.equal(await css('#home [data-act="start"]', 'textTransform'), 'none');
assert.match(await css('#home .tee .num', 'fontFamily'), /^"?DIN Alternate/);
assert.equal(await css('#home .tee[aria-pressed="true"]', 'backgroundColor'), 'rgb(255, 255, 255)');
ok('home shows the course, the three tees and that the map is not downloaded, in the Daylight look');
ok('hole maps: the two real pictures are saved by themselves; a web page pretending to be a picture is not counted');

await page.click('[data-act="pickTee"][data-id="white"]');
assert.equal(await page.getAttribute('[data-act="pickTee"][data-id="white"]', 'aria-pressed'), 'true');
await page.click('[data-act="pickTee"][data-id="blue"]');

// Starting a round fetches the course map on the way in.
await page.click('[data-act="start"]');
await page.waitForFunction(() => document.querySelector('#yard .pin .num')?.innerText === '164'); // 150 m
assert.match(decodeURIComponent(overpassBody), /around:1500,37\.7261,-122\.082/);
// The three yardages are stacked as they lie on the map: the back of the green (162 m) at the top, the front (138 m) at the bottom.
assert.deepEqual(await page.locator('#yard .num').allInnerTexts(), ['177', '164', '151']);
assert.deepEqual(await page.locator('#yard small').allInnerTexts(), ['Back', 'Middle', 'Front']);
assert.equal(await text('#note'), 'GPS ±4 yd');
assert.equal(await text('.marker .num'), '1');
assert.equal(await flat('#hole'), '1 Par 4 411 yd');
// The hole's menu has the rest of the card, and names the hazards ahead with their yardages.
await page.click('[data-act="menu"]');
assert.match(await flat('#sheet'), /^Hole 1 Par 4, 411 yards, handicap 1 /);
assert.match(await flat('#sheet .ahead'), /Bunker left 137 \/ 148/);
assert.doesNotMatch(await text('#sheet .ahead'), /Creek/);      // already past it
assert.match(await css('#sheet .tag .num', 'fontFamily'), /^"?DIN Alternate/);
assert.equal(await css('#sheet .tag', 'textTransform'), 'none');
await closeMenu();
await page.waitForTimeout(3200); // let the 'downloaded' notice clear before the picture
// From 150 m out the hole's picture now fills the screen, so next to no photo is fetched around it.
assert.ok(naipRequests <= 4 && shadeRequests <= 4, `closer in, the picture covers the screen: ${naipRequests} photo and ${shadeRequests} shading squares were asked for`);
// Back on the tee the whole hole is in view and the picture is a strip up the middle of the map: the ground
// beside it is the default photo, with terrain shading over it.
const onTee = async (yes) => {
  const p = yes ? along1(0) : here;
  await ctx.setGeolocation({ latitude: p.lat, longitude: p.lon, accuracy: 4 });
  await page.waitForFunction((y) => document.querySelector('#yard .pin .num')?.innerText === y, yes ? '411' : '164');   // 376 m, the full hole; or 150 m again
  await page.waitForTimeout(700);
};
await onTee(true);
assert.ok(naipRequests > 4, `California photo tiles were requested by default for this course (${naipRequests})`);
assert.equal(tileRequests, 0, 'the old 2 m photos are no longer the default here');
assert.ok(shadeRequests > 2, `terrain shading tiles were requested (${shadeRequests})`);
// Terrain is a choice in Settings now, not a button on the map.
assert.equal(await page.locator('[data-act="layer"]').count(), 0);
const terrain = async (to) => {   // says what it was, and changes it
  await page.click('[data-act="menu"]');
  await page.click('#sheet [data-act="settings"]');
  const was = await page.inputValue('[data-set="layer"]');
  await page.selectOption('[data-set="layer"]', to);
  await page.click('#sheet [data-act="closeSheet"]');
  return was;
};
assert.equal(await terrain('slope'), 'shade');
await page.waitForTimeout(400);
assert.ok(slopeRequests > 2, 'slope colour tiles were requested after switching');
await shot('2b-slope-layer');
assert.equal(await terrain('off'), 'slope');
assert.equal(await terrain('shade'), 'off');
await onTee(false);
await shot('2-hole-live');
ok('start round downloads the map; live yardages 177 / 164 / 151 (back, middle, front) from 150 m out; the menu names the bunker at 137/148; creek behind is dropped');

// The Daylight look on the course: white panels (a little see-through over the map), navy type, rounded buttons, figures in DIN, nothing in capitals.
{
  for (const sel of ['#menu', '#info', '[data-act="mark"]', '#nav button']) assert.equal(await css(sel, 'backgroundColor'), 'rgba(255, 255, 255, 0.84)', sel);
  assert.equal(await css('#info', 'color'), NAVY);
  for (const sel of ['#yard .pin .num', '#yard .fb .num', '.marker .num']) assert.match(await css(sel, 'fontFamily'), /^"?DIN Alternate/, sel);
  assert.equal(await css('[data-act="score"]', 'backgroundColor'), 'rgba(14, 34, 56, 0.82)', 'the one navy button is the one every hole ends with: Score');
  assert.equal(await css('[data-act="score"]', 'color'), 'rgb(255, 255, 255)');
  assert.ok(parseFloat(await css('[data-act="score"]', 'borderTopLeftRadius')) >= 14, 'the main button is rounded');
  assert.ok(parseFloat(await css('#info', 'borderTopLeftRadius')) >= 16, 'the yardages are on a card with rounded corners');
  assert.ok(parseFloat(await css('.marker', 'borderTopLeftRadius')) >= 10, 'the hole number sits on a rounded chip');
  assert.ok(parseFloat(await css('#menu', 'borderTopLeftRadius')) >= 20, 'map buttons are round');
  for (const sel of ['[data-act="mark"]', '[data-act="score"]', '#yard small', '#hole span', '#note']) assert.equal(await css(sel, 'textTransform'), 'none', `${sel} is not set in capitals`);
}
ok('the Daylight look: white cards, navy type, rounded buttons, figures in DIN, no capitals');

// The hole map is the whole screen: no bar across the top and no panel across the bottom. What is read and
// pressed floats over it in cards down the right-hand side. The hole runs up the middle of the screen, and the
// cards are a little see-through, so the map shows behind them.
{
  const b = await boxes();
  assert.equal(await page.locator('#top, #dock, #chips').count(), 0, 'there is no top bar, no bottom panel and no list of hazards under the map');
  assert.ok(b.map.l <= 0.5 && b.map.t <= 0.5 && b.map.r >= 389.5 && b.map.b >= 843.5, `the map reaches every edge of the screen: ${JSON.stringify(b.map)}`);
  assert.ok(b.side.w <= 96 && b.side.r >= 390 - 14, `the cards keep to a strip down the right-hand side: ${JSON.stringify(b.side)}`);
  assert.ok(b.info.t <= 14 && b.work.b >= 844 - 12, 'the yardages are at the top of it and the things to press at the bottom, under the thumb');
  assert.ok(b.info.b + 8 <= b.work.t, `and the two do not meet (${b.info.b.toFixed(0)} and ${b.work.t.toFixed(0)})`);
  assert.ok(b.acts.b <= b.nav.t, 'Green / Mark shot / Score, then the hole arrows');
  // The score is logged once, at the end of the hole, on the Score sheet: nothing on this screen counts strokes.
  assert.deepEqual(await page.locator('#side button').evaluateAll((els) => els.map((el) => el.dataset.act)), ['green', 'mark', 'score', 'prev', 'next'], 'the buttons down the side');
  assert.doesNotMatch(await flat('#side'), /stroke/i);
  assert.ok(b.menu.l <= 14 && b.menu.t <= 14, 'the menu is a button in the top left corner');
  const small = await page.evaluate(() => [...document.querySelectorAll('#play button')].map((el) => ({ act: el.dataset.act, r: el.getBoundingClientRect() }))
    .filter(({ act, r }) => r.width && (r.width < 40 || r.height < 44)).map(({ act, r }) => `${act} ${r.width.toFixed(0)}x${r.height.toFixed(0)}`));
  assert.deepEqual(small, [], 'everything to press is big enough for a thumb');
  const png = await grab(), dot = centroid(png, '#2f8cff'), pennant = centroid(png, FLAG), middle = (b.map.l + b.map.r) / 2;
  assert.ok(Math.abs(dot.x / 2 - middle) <= 2 && Math.abs((pennant.x - 8.66) / 2 - middle) <= 2,
    `the hole runs up the middle of the screen (golfer at ${(dot.x / 2).toFixed(0)}, flag at ${((pennant.x - 8.66) / 2).toFixed(0)}, the middle is ${middle.toFixed(0)})`);
  const glass = await page.evaluate(() => ['#menu', '#info', '#acts button:not(.primary)', '#acts button.primary', '#nav button'].map((sel) => {
    const c = getComputedStyle(document.querySelector(sel));
    return { sel, bg: c.backgroundColor, blur: c.backdropFilter || c.webkitBackdropFilter || '' };
  }));
  for (const g of glass) {
    const alpha = Number((g.bg.match(/rgba\([^)]*,\s*([\d.]+)\)/) || [])[1] ?? 1);
    assert.ok(alpha >= 0.7 && alpha <= 0.9 && /blur/.test(g.blur), `${g.sel} is a little see-through, with the map softened behind it (it is ${g.bg}, ${g.blur || 'no blur'})`);
  }
  ok('the hole map is the whole screen; the hole runs up its middle, and the yardages and buttons float over it in see-through cards');

  // Shorter screens (a small phone; the same phones with Safari's own bars showing) and an iPhone's rounded corners
  // (47 points kept clear for the clock at the top, 34 for the bar at the bottom): the cards shrink to fit and never meet.
  const fits = async (label) => {
    await page.waitForTimeout(250);
    const q = await boxes(), size = page.viewportSize();
    assert.ok(q.info.b + 6 <= q.work.t, `${label}: the yardage card ends at ${q.info.b.toFixed(0)}, clear of the buttons, which start at ${q.work.t.toFixed(0)}`);
    assert.ok(q.info.t >= q.map.t + 6 && q.work.b <= size.height - 6 && q.side.r <= size.width - 6, `${label}: the cards are wholly on the screen`);
    const small = await page.evaluate(() => [...document.querySelectorAll('#side button')].map((el) => [el.dataset.act, el.getBoundingClientRect().height]).filter(([, h]) => h < 44).map(([a, h]) => `${a} ${h.toFixed(0)}`));
    assert.deepEqual(small, [], `${label}: every button down the side is at least 44 points tall`);
    // Nothing written in a card sticks out of it, and the largest figures would still fit if they were the widest there are.
    const spill = await page.evaluate(() => {
      const out = [];
      for (const card of document.querySelectorAll('#info, #acts button, #nav button')) {
        const c = card.getBoundingClientRect();
        for (const el of card.querySelectorAll('*')) { const r = el.getBoundingClientRect(); if (r.width && (r.left < c.left - 0.5 || r.right > c.right + 0.5 || r.top < c.top - 0.5 || r.bottom > c.bottom + 0.5)) out.push(`${el.textContent.trim().slice(0, 20)} in #${card.id || card.dataset.act}`); }
      }
      const pin = document.querySelector('#yard .pin .num'), pen = document.createElement('canvas').getContext('2d'), info = document.querySelector('#info'), cs = getComputedStyle(info);
      pen.font = getComputedStyle(pin).font;
      const widest = pen.measureText('888').width, room = info.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      if (widest > room) out.push(`a yardage of 888 would be ${widest.toFixed(0)} wide in a card with room for ${room.toFixed(0)}`);
      return out;
    });
    assert.deepEqual(spill, [], `${label}: nothing written in the cards sticks out of them`);
    return q;
  };
  for (const [w, h] of [[390, 664], [375, 667], [320, 568], [430, 932]]) { await page.setViewportSize({ width: w, height: h }); await fits(`on a ${w} by ${h} screen`); }
  // Shorter still (a small phone with Safari's own bars showing), the cards do get smaller, and they still fit.
  await page.setViewportSize({ width: 320, height: 460 });
  await page.waitForTimeout(250);
  const tiny = await boxes(), least = await page.evaluate(() => Math.min(...[...document.querySelectorAll('#side button')].map((el) => el.getBoundingClientRect().height)));
  assert.ok(tiny.info.t >= tiny.map.t + 6 && tiny.info.b + 6 <= tiny.work.t && tiny.work.b <= 460 - 6, `on a 320 by 460 screen the cards have shrunk to fit: the yardage card runs from ${tiny.info.t.toFixed(0)} to ${tiny.info.b.toFixed(0)}, the buttons from ${tiny.work.t.toFixed(0)} to ${tiny.work.b.toFixed(0)}`);
  assert.ok(least >= 36, `and the smallest button down the side is still ${least.toFixed(0)} points tall`);
  await page.setViewportSize({ width: 390, height: 844 });
  const notch = await page.addStyleTag({ content: ':root { --st: 47px !important; --sb: 34px !important; }' });
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  const q = await fits('with room kept for the clock and the home bar');
  assert.ok(Math.abs(q.map.t - 47) <= 0.5 && q.info.t >= 47 + 6 && q.menu.t >= 47 + 6 && q.work.b <= 844 - 34 - 6, `the map starts under the clock, and nothing to press is under the clock or on the home bar: ${JSON.stringify([q.map.t, q.info.t, q.menu.t, q.work.b])}`);
  await page.waitForTimeout(500);
  const low = centroid(await grab(), '#2f8cff');
  assert.ok(low.y / 2 + 10 <= 844 - 34, `the golfer's dot is above the home bar (it is at ${(low.y / 2).toFixed(0)})`);
  await notch.evaluate((el) => el.remove());
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  await page.waitForTimeout(600);
  ok('on shorter screens, and with an iPhone\'s clock and home bar, the cards shrink to fit: they never meet, nothing is cut off');
}

// A hazard beside or beyond the green can have its yardage label just where the menu button is. The label is then
// drawn below the button, at its own place across the map: not beside the button, where the flag often is. Here:
// 140 m from the flag, off to the right of the green and 25 m short of it, so the green's bunker is beyond the flag
// and well to its left: the top left corner of the map. (The hole now runs up the middle of the screen, so only a
// hazard a good way left of the flag comes near the button.)
{
  const side = right1(LEN1 - 25, 137.75);
  await ctx.setGeolocation({ latitude: side.lat, longitude: side.lon, accuracy: 4 });
  await page.waitForFunction(() => document.querySelector('#yard .pin .num')?.innerText === '153', null, { timeout: 8000 });
  await page.waitForTimeout(700);
  await shot('2a-label-below-the-menu-button');
  const m = (await boxes()).menu, sand = (await labelsOnMap()).filter((l) => l.kind === 'bunker');
  assert.equal(sand.length, 1, `the bunker beyond the flag has its label on the map: ${JSON.stringify(sand)}`);
  assert.ok(sand.length && sand[0].left / 2 < m.r - 10 && sand[0].y / 2 - 12.5 >= m.b + 4, `the label is below the menu button and clear of it, not beside it: ${JSON.stringify(sand)}; the button ends ${m.r} across and ${m.b} down`);
  await onTee(false);
  ok('a hazard label that would lie on the menu button is drawn just below it');
}

// The picture is where the ground is: find the app's own GPS dot and flag in a screenshot,
// work out where each mark in the picture must appear, and look for it there.
{
  const png = await grab();
  const dot = centroid(png, '#2f8cff'), pennant = centroid(png, FLAG);
  const flag = { x: pennant.x - 4.33 * 2, y: pennant.y + 15 * 2 }; // the base of the pole
  const perM = Math.hypot(flag.x - dot.x, flag.y - dot.y) / 150;
  // Closer in than the old map: the stretch from 8 m behind the golfer to 6 m beyond the back of the green fills the open part of the map.
  // That is the height of the screen, less 18 points at the top and 8 below the foot of the cards.
  const b = await boxes(), room = b.work.b + 8 - b.map.t - 34;
  const share = 150 * perM / 2 / room;
  assert.ok(Math.abs(share - 0.96 * 150 / (150 + 8 + 12 + 6)) < 0.02, `the golfer and the flag are ${share.toFixed(3)} of the height of the map apart`);
  assert.ok(room >= 800, `and that is nearly the whole height of the screen (${room.toFixed(0)} of 844)`);
  assert.ok(flag.y / 2 - 12 * perM / 2 >= b.map.t + 6 && dot.y / 2 + 10 <= b.map.b - 6, 'the back of the green and the golfer are both on the screen, clear of its edges');
  const ux = (flag.x - dot.x) / (150 * perM), uy = (flag.y - dot.y) / (150 * perM);
  for (const m of MARKS) {
    const a = m.along - 226;
    const want = { x: dot.x + perM * (a * ux - m.right * uy), y: dot.y + perM * (a * uy + m.right * ux) };
    const got = centroid(png, m.colour);
    assert.ok(Math.hypot(got.x - want.x, got.y - want.y) <= 4, `${m.colour} mark is at ${got.x.toFixed(1)}, ${got.y.toFixed(1)}; expected ${want.x.toFixed(1)}, ${want.y.toFixed(1)}`);
  }
}
ok('the hole picture sits where the ground is: both marks land within 2 px, on the correct sides; the hole fills the height of the screen');

// A message at the top of the map (it sits between the menu button and the cards) takes room from it. The hole is fitted again into what is left,
// so the message never lies over the green. (The hole editor's message is the tallest.)
{
  await page.click('[data-act="menu"]');
  await page.click('#sheet [data-act="editHole"]');
  await page.waitForSelector('#banner [data-act="editDone"]');
  await page.waitForTimeout(700);
  const under = await page.evaluate(() => document.querySelector('#banner').getBoundingClientRect().bottom);
  const thumb = await page.evaluate(() => Math.min(...[...document.querySelectorAll('#banner .tools button')].map((b) => b.getBoundingClientRect().height)));
  assert.ok(thumb >= 44, `the hole editor's buttons are tall enough for a thumb (the shortest is ${thumb} px)`);
  const png = await grab(), pennant = centroid(png, FLAG), dot = centroid(png, '#2f8cff');
  const perM = Math.hypot(pennant.x - 8.66 - dot.x, pennant.y + 30 - dot.y) / 150;
  const m = await boxes();
  assert.ok(m.banner.l >= m.menu.r + 6 && m.banner.r <= m.side.l - 6 && m.banner.t >= m.map.t + 6, `the message lies between the menu button and the cards, on neither: ${JSON.stringify(m.banner)}`);
  await shot('2d-message-over-the-map');
  assert.ok((pennant.y + 30) / 2 - 12 * perM / 2 >= under + 6, `the back of the green is clear of the message: it is at ${((pennant.y + 30) / 2 - 12 * perM / 2).toFixed(0)}, the message ends at ${under.toFixed(0)}`);
  await page.click('[data-act="editDone"]');
  await page.waitForSelector('#banner', { state: 'hidden' });
  await page.waitForTimeout(700);
  const back = centroid(await grab(), FLAG);
  assert.ok(back.y / 2 < under - 60, `and with the message gone the hole has the whole map again (the flag is ${(back.y / 2).toFixed(0)} from the top; the message ended at ${under.toFixed(0)})`);
  ok('a message over the map: the hole is fitted again into the room that is left; closing the hole editor gives it the whole map again');
}

// ...but not when the golfer has moved the map themselves: then it stays where they put it.
{
  await page.mouse.move(200, 430); await page.mouse.down(); await page.mouse.move(214, 438, { steps: 4 }); await page.mouse.up();
  await page.waitForSelector('[data-act="recenter"]');
  await page.waitForTimeout(400);
  const t = await boxes();
  assert.ok(t.tools.l <= 14 && t.tools.b <= t.credit.t && t.tools.r <= t.side.l - 6, `the map's own buttons come up in the bottom left corner, above the small print: ${JSON.stringify(t.tools)}`);
  const was = centroid(await grab(), '#2f8cff');
  await page.click('[data-act="menu"]');
  await page.click('#sheet [data-act="editHole"]');
  await page.waitForSelector('#banner [data-act="editDone"]');
  await page.waitForTimeout(700);
  const now = centroid(await grab(), '#2f8cff');
  assert.ok(Math.hypot(now.x - was.x, now.y - was.y) <= 2, `a map the golfer has moved is left where they put it when a message comes up (their dot was at ${was.x.toFixed(0)}, ${was.y.toFixed(0)}, now ${now.x.toFixed(0)}, ${now.y.toFixed(0)})`);
  await page.click('[data-act="editDone"]');
  await page.waitForSelector('#banner', { state: 'hidden' });
  await page.waitForFunction(() => !document.querySelector('[data-act="recenter"]'));
  await page.waitForTimeout(700);
  ok('a message over the map leaves the map alone when the golfer has moved it themselves');
}

// Standing by the green, a GPS fix wanders a few metres: the map must not rescale each time. And this close in
// the map still shows 45 m of ground from side to side, so the green and what lies beside it are not cut off
// by the edge of the screen or hidden under the cards.
{
  const standAt = async (m, yards) => {
    const p = along1(m);
    await ctx.setGeolocation({ latitude: p.lat, longitude: p.lon, accuracy: 5 });
    await page.waitForFunction((y) => document.querySelector('#yard .pin .num')?.innerText === y, yards);
    await page.waitForTimeout(700);
  };
  await standAt(348, '31');   // 28 m short of the flag
  const first = await grab(), flag = centroid(first, FLAG), me = centroid(first, '#2f8cff'), b = await boxes();
  const free = b.side.l - 8, perM = Math.hypot(flag.x - 8.66 - me.x, flag.y + 30 - me.y) / 2 / 28;
  assert.ok(me.y / 2 + 10 <= b.map.b && me.x / 2 + 10 <= free, `the golfer's dot is on the open part of the map (${(me.x / 2).toFixed(0)}, ${(me.y / 2).toFixed(0)})`);
  assert.ok(Math.abs(free * 0.9 / perM - 45) <= 1.5, `close in, the open part of the map shows 45 m of ground from side to side (now ${(free * 0.9 / perM).toFixed(1)} m), not just a slice of the green`);
  await standAt(352, '26');   // 4 m on
  const gone = centroid(await grab(), FLAG);
  assert.ok(Math.hypot(gone.x - flag.x, gone.y - flag.y) <= 2, `the map stays as it was while the golfer moves a few metres (the flag was at ${flag.x.toFixed(0)}, ${flag.y.toFixed(0)}, now ${gone.x.toFixed(0)}, ${gone.y.toFixed(0)})`);
  await standAt(348, '31');
  const again = await grab(), back = centroid(again, FLAG), meNow = centroid(again, '#2f8cff');
  assert.ok(Math.hypot(back.x - flag.x, back.y - flag.y) <= 2, `and when they step back (the flag was at ${flag.x.toFixed(0)}, ${flag.y.toFixed(0)}, now ${back.x.toFixed(0)}, ${back.y.toFixed(0)})`);
  ok('standing by the green: the map does not rescale as the golfer shifts about, and still shows 45 m from side to side');

  // The golfer's own dot is low in the middle of the map. The small print in the corner must stop short of it,
  // however long that print is.
  const edge = await smallPrintReach();
  assert.ok(edge <= meNow.x / 2 - 12, `the small print stops short of the golfer's dot (it reaches ${edge.toFixed(0)}; the dot is at ${(meNow.x / 2).toFixed(0)})`);
  ok('the small print in the corner of the map never lies over the golfer\'s dot');
  await standAt(226, '164');   // back to 150 m short, where the next checks stand
}

await page.click('[data-act="menu"]'); await shot('2c-menu');
await page.click('#sheet [data-act="courseMap"]');
assert.match(await text('#sheet'), /3 holes, 2 greens, 4 bunkers, 2 ponds/);
assert.match(await text('#sheet'), /Missing holes: 4, 5/);
await page.click('#sheet [data-act="closeSheet"]');
ok('course map report says what was found and what is missing');

await page.mouse.click(150, 300);
await page.waitForSelector('[data-act="clearMeasure"]');
await shot('3-measure');
await page.click('[data-act="clearMeasure"]');
await page.waitForFunction(() => !document.querySelector('[data-act="clearMeasure"]'));
{ // the small print lies over the bottom left corner of the map: a tap on it is a tap on the map
  const small = (await boxes()).credit;
  await page.mouse.click((small.l + small.r) / 2, (small.t + small.b) / 2);
  assert.ok(await page.waitForSelector('[data-act="clearMeasure"]', { timeout: 3000 }).catch(() => null), 'a tap on the small print in the corner measures to that spot on the map');
  if (await page.locator('[data-act="clearMeasure"]').count()) await page.click('[data-act="clearMeasure"]');
}
ok('tap to measure shows and clears');

// Mark a shot here, pick driver (sheet closes itself), walk 74 m, mark again: first shot = 81 yd.
await page.click('[data-act="mark"]');
assert.match(await text('#sheet'), /Shot 1 marked/);
await page.click('[data-act="club"][data-c="Dr"]');
await page.waitForSelector('#sheet', { state: 'hidden' });
const next = along1(300);
await ctx.setGeolocation({ latitude: next.lat, longitude: next.lon, accuracy: 5 });
await page.waitForFunction(() => document.querySelector('#yard .pin .num')?.innerText === '83'); // 76 m
await page.click('[data-act="mark"]');
assert.match(await flat('#sheet'), /Dr 81 ?yd/);
await shot('4-shots');
await page.click('[data-act="club"][data-c="PW"]');
await page.waitForSelector('#sheet', { state: 'hidden' });
await page.waitForTimeout(1800);
await shot('5-hole-closer');
ok('shot tracking: two taps per shot; 74 m between marks reads 81 yd with the club attached');

// 76 m out the bunker beside the green is big on screen. The picture already shows it and the green.
{
  const png = await grab(), at = fromDotAndFlag(png, 300);
  // one credit for the picture; the photo and shading around it are from the same two sources and are not named again
  assert.equal((await text('#credit')).replace(/\s+/g, ' '), 'Hole pictures: USDA NAIP 2022 photo, USGS 3DEP terrain Shapes © OpenStreetMap contributors');
  assert.deepEqual(colourAt(png, at(357.5, -20)), rgb(PIC_BASE), 'no sand shape over a bunker the picture already shows');
  assert.deepEqual(colourAt(png, at(370, -6)), rgb(PIC_BASE), 'no white wash over a green the picture already shows');
  assert.ok(ringShare(png, at(376, 0), 12 * at.perM, '#ffffff', 150, 250) < 0.2, 'no outline round a green the picture already shows'); // its left side: clear of the flag and the line of play
}
ok('on a hole picture the app does not draw its own bunker and green shapes over the drawn ones');

// The map fetches nothing for ground the hole picture covers, or that sits behind the top bar and
// bottom panel. Checked on the map by itself, counting the photo squares it asks for.
{
  const probe = await ctx.newPage();
  await probe.route('**/__map.html', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><canvas id="c" style="display:block;width:390px;height:844px"></canvas>' }));
  await probe.goto('http://127.0.0.1:8765/__map.html');
  const asked = await probe.evaluate(async (pic) => {
    const { MapView } = await import('/js/mapview.js');
    const urls = [];
    const source = { id: 'probe', maxNative: 18, url: (z, x, y) => { urls.push(`${z}/${x}/${y}`); return 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='; } };
    const map = new MapView(document.querySelector('#c'), { center: pic.centre, zoom: 17, source });
    const count = async ({ zoom, picture, inset }) => {
      map.tiles.clear(); urls.length = 0;
      map.inset = inset; map.setPicture(picture); map.setView({ zoom });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return urls.length;
    };
    const none = { top: 0, bottom: 0 }, panels = { top: 110, bottom: 330 };
    return {
      wide: await count({ zoom: 17, picture: null, inset: none }),                  // 367 m x 795 m of ground on screen
      widePanels: await count({ zoom: 17, picture: null, inset: { top: 400, bottom: 400 } }),
      wideAround: await count({ zoom: 17, picture: { ...pic, img: null }, inset: panels }),   // far wider than the 160 m picture
      close: await count({ zoom: 20, picture: null, inset: panels }),               // 46 m x 47 m, all of it inside the picture
      closeCovered: await count({ zoom: 20, picture: { ...pic, img: null }, inset: panels }),
      ...await (async () => {   // the colour of the map near its left edge, well outside the picture
        const paint = document.createElement('canvas'); paint.width = paint.height = 8;
        const p = paint.getContext('2d'); p.fillStyle = '#203020'; p.fillRect(0, 0, 8, 8);
        const dark = { id: 'dark', maxNative: 18, url: () => paint.toDataURL() };
        const edge = async (src, picture) => {
          map.tiles.clear(); map.inset = none; map.setSource(src); map.setPicture(picture); map.setView({ zoom: 17 });
          await new Promise((r) => setTimeout(r, 400));
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const c = document.querySelector('#c');
          return [...c.getContext('2d').getImageData(Math.round(12 * c.width / 390), Math.round(420 * c.height / 844), 1, 1).data.subarray(0, 3)];
        };
        const blank = { id: 'none', maxNative: 0, url: null };
        return { photoBare: await edge(dark, null), photoAround: await edge(dark, { ...pic, img: null }), groundAround: await edge(blank, { ...pic, img: null }), groundBare: await edge(blank, null) };
      })(),
    };
  }, PIC1);
  await probe.close();
  assert.ok(asked.wide > 4 && asked.close > 0, `photo squares are fetched for bare ground: ${JSON.stringify(asked)}`);
  assert.ok(asked.widePanels < asked.wide, `none are fetched for ground behind the panels: ${JSON.stringify(asked)}`);
  assert.ok(asked.wideAround > 0, `they are still fetched around a picture that does not fill the map: ${JSON.stringify(asked)}`);
  assert.equal(asked.closeCovered, 0, `none are fetched where the picture fills the map: ${JSON.stringify(asked)}`);
  assert.ok(asked.photoBare.every((v) => v < 70), `by itself the photo is drawn at full strength: ${asked.photoBare}`);
  assert.ok(asked.photoAround.every((v) => v < 90) && asked.photoAround[1] > asked.photoBare[1], `beyond a hole picture the photo is toned a little towards deep green, never washed out pale: ${asked.photoAround}`);
  assert.deepEqual(asked.groundAround, [59, 74, 55], 'with no photo, the ground beyond a hole picture is a plain deep green, like the edges of the pictures');
  assert.ok(asked.groundBare.every((v) => v < 70), `a map with no picture and no photo stays dark, so its white outlines show: ${asked.groundBare}`);
}
ok('beyond a hole picture there is no pale border: the photo keeps its strength, and with no photo the ground is deep green');
ok('no photo is fetched for ground the hole picture covers or the panels hide; it still is around a picture');

// ---------- the Green view ----------
// Still 76 m out on hole 1. The Green button closes the map in on the green with its slope map drawn on it.
{
  assert.equal(await page.getAttribute('[data-act="green"]', 'aria-pressed'), 'false');
  assert.match(await text('[data-act="green"]'), /^green$/i);
  await page.click('[data-act="green"]');
  assert.equal(await page.getAttribute('[data-act="green"]', 'aria-pressed'), 'true');
  assert.equal(await css('[data-act="green"]', 'backgroundColor'), YELLOW, 'what is switched on is yellow');
  const key = await flat('#key');   // a card in the bottom left corner, under the green
  assert.match(key, /^Low High /);
  assert.match(key, /High back, low front: 1\.6 ft of fall\./);   // 0.5 m
  assert.match(key, /A ball rolls from red towards blue/);
  const bar = await css('#key .ramp i', 'backgroundImage'), end = (hex) => bar.indexOf(`rgb(${rgb(hex).join(', ')})`);
  assert.ok(bar.startsWith('linear-gradient') && end(RAMP[0]) > 0 && end(RAMP[3]) > end(RAMP[0]) && end(RAMP[6]) > end(RAMP[3]), `the key is a bar of the map's own colours, blue at the Low end: ${bar.slice(0, 90)}`);
  ok('Green view: a key in the corner shows the colours from low to high, and describes the green in plain words');

  await seen(HEIGHTS[3]);
  await page.waitForTimeout(400);
  await shot('5b-green-view');
  // The open part of the map (in the screenshot's pixels, two to a point): below the menu button, above the key
  // and the row kept for the map's own buttons, and left of the cards.
  const g = await boxes(), free = { top: g.menu.b * 2, bottom: (g.key.t - 56) * 2, right: (g.side.l - 8) * 2 };
  assert.ok(g.key.l <= 14 && g.key.r <= g.side.l - 6 && g.key.b <= g.credit.t && g.credit.b <= 844, `the key is a card in the bottom left corner, above the small print and clear of the cards: ${JSON.stringify(g.key)}`);
  const png = await grab();
  const all = patch(png, SHADES, free.top, free.bottom, 9, 12, free.right);
  const across = all.x1 - all.x0, down = all.y1 - all.y0, perM = (across + down) / 2 / 24, mid = { x: (all.x0 + all.x1) / 2, y: (all.y0 + all.y1) / 2 };
  assert.ok(Math.abs(across - down) <= 0.03 * 24 * perM, `the round green is drawn round (${across} by ${down})`);
  assert.ok(all.x0 >= 8 && all.x1 <= free.right - 8 && all.y0 >= free.top + 8 && all.y1 <= free.bottom - 8, `all of the green is in view, clear of the cards, the menu button and the key: ${JSON.stringify(all)} in ${JSON.stringify(free)}`);
  assert.ok(across >= 0.7 * free.right, `the green fills most of the width of the open part of the map (${across} of ${free.right})`);
  assert.ok(Math.abs(mid.y - (free.top + free.bottom) / 2) <= 0.06 * (free.bottom - free.top) && Math.abs(mid.x - free.right / 2) <= 6, `and sits in the middle of it (${JSON.stringify(mid)})`);
  const pennant = centroid(png, FLAG), flag = { x: pennant.x - 4.33 * 2, y: pennant.y + 15 * 2 };
  assert.ok(Math.hypot(flag.x - mid.x, flag.y - mid.y) <= 0.5 * perM, `the slope map is centred on the green: the flag stands at its middle (${JSON.stringify(flag)} against ${JSON.stringify(mid)})`);
  // Where a spot on the ground must be on screen, the map being turned so that GREEN_UP is at the top.
  const B = GREEN_UP * Math.PI / 180;
  const onScreen = (east, north) => ({ x: mid.x + perM * (east * Math.cos(B) - north * Math.sin(B)), y: mid.y - perM * (east * Math.sin(B) + north * Math.cos(B)) });
  // The golfer is short of the flag along hole 1's own line: the yellow line to the flag comes in from that side.
  const back = (BRG1 + 180) * Math.PI / 180, lineAt = onScreen(13 * Math.sin(back), 13 * Math.cos(back));
  assert.ok(countAround(png, LINE, lineAt, 7, 12) >= 3, `the map is turned to the way the green is played: the line from the golfer passes ${JSON.stringify(lineAt)}`);
  ok('Green view: the map closes in on the green, turned to the way the hole is played, with all of the green in view');

  // The highest ground (the top sixth of the climb) is the north end of the north-east quarter. Worked out here from the heights themselves.
  let lowest = Infinity, highest = -Infinity;
  const spots = [];
  for (let x = -12; x <= 12; x += 0.1) for (let y = -12; y <= 12; y += 0.1) if (Math.hypot(x, y) <= 11.7) { const z = HEIGHT1(x, y); spots.push([x, y, z]); lowest = Math.min(lowest, z); highest = Math.max(highest, z); }
  const middleOf = (list) => onScreen(list.reduce((t, q) => t + q[0], 0) / list.length, list.reduce((t, q) => t + q[1], 0) / list.length);
  const want = middleOf(spots.filter(([, , z]) => (z - lowest) / (highest - lowest) >= 0.84)), west = middleOf(spots.filter(([, , z]) => (z - lowest) / (highest - lowest) <= 0.19));
  const red = patch(png, HEIGHTS.slice(41), free.top, free.bottom, 9, 1, free.right), blue = patch(png, HEIGHTS.slice(0, 10), free.top, free.bottom, 9, 1, free.right);
  assert.ok(Math.hypot(red.x - want.x, red.y - want.y) <= 1.5 * perM, `the highest ground is drawn in red at ${red.x.toFixed(0)}, ${red.y.toFixed(0)}; it belongs at ${want.x.toFixed(0)}, ${want.y.toFixed(0)}`);
  assert.ok(red.n > 0.01 * all.n && red.n < 0.12 * all.n, `and only there (${(red.n / all.n).toFixed(3)} of the green)`);
  assert.ok(blue.n > 0.4 * all.n && Math.hypot(blue.x - west.x, blue.y - west.y) <= 1.5 * perM, `the low ground, the west and south of the green, is blue (${(blue.n / all.n).toFixed(2)} of it, around ${blue.x.toFixed(0)}, ${blue.y.toFixed(0)}; it belongs around ${west.x.toFixed(0)}, ${west.y.toFixed(0)})`);
  ok('Green view: the height colours sit where the ground is, not mirrored and not turned');

  const q = (4 * 12) / (3 * Math.PI);   // the middle of a quarter of a 12 m disc is 5.1 m out each way
  assert.ok(countAround(png, '#ffffff', onScreen(-5, -5), 3 * perM, 10) >= 150, 'white arrows on the low ground');
  assert.ok(countAround(png, '#ffffff', onScreen(q, q), 3 * perM, 10) >= 150, 'white arrows on the high ground');
  ok('Green view: arrows are white, with a dark edge, on every colour');

  // In the Green view the small print is under the key, and may be as wide as the key, but no wider: it keeps off the cards.
  const reach = await smallPrintReach();
  assert.ok(reach <= g.key.r + 0.5, `in the Green view the small print is no wider than the key above it (it reaches ${reach.toFixed(0)}; the key ends at ${g.key.r.toFixed(0)})`);

  // Tap the green to measure a putt: the Clear button comes up in the corner. Room was kept for it, so the green
  // does not jump as it appears. Then drag the map: Re-center comes up beside it. Both must stay on the open part
  // of the map, above the key; and Green, among the cards, stays where the thumb left it.
  const greenWas = await page.locator('[data-act="green"]').boundingBox();
  await page.mouse.click(mid.x / 2 - 50, mid.y / 2 + 70);
  await page.waitForSelector('[data-act="clearMeasure"]');
  await page.waitForTimeout(500);
  const stayed = centroid(await grab(), FLAG);
  assert.ok(Math.hypot(stayed.x - pennant.x, stayed.y - pennant.y) <= 2, `a tap to measure a putt leaves the green where it was (the flag was at ${pennant.x.toFixed(0)}, ${pennant.y.toFixed(0)}, now ${stayed.x.toFixed(0)}, ${stayed.y.toFixed(0)})`);
  await page.mouse.move(150, 330); await page.mouse.down(); await page.mouse.move(164, 338, { steps: 4 }); await page.mouse.up();
  await page.waitForSelector('[data-act="recenter"]');
  const at = await boxes();
  const buttons = await page.evaluate(() => [...document.querySelectorAll('#tools button')].map((el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; }));
  assert.equal(buttons.length, 2);
  for (const q of buttons) assert.ok(q.l >= 8 && q.r <= at.side.l - 6 && q.t >= at.key.t - 60 && q.b <= at.key.t, `each of the map's own buttons is in the row kept for it, between the green and the key: ${JSON.stringify(q)} above ${at.key.t.toFixed(0)}`);
  const greenNow = await page.locator('[data-act="green"]').boundingBox();
  assert.ok(Math.abs(greenNow.x - greenWas.x) < 1 && Math.abs(greenNow.y - greenWas.y) < 1, 'the Green button has not moved');
  await shot('5c-green-view-three-buttons');
  await page.click('[data-act="clearMeasure"]');
  await page.click('[data-act="recenter"]');
  await page.waitForFunction(() => !document.querySelector('[data-act="recenter"]'));
  ok('Green view: a tap to measure does not move the green; Clear and Re-center come up between the green and its key, and Green stays put');

  await page.click('[data-act="green"]');
  assert.equal(await page.getAttribute('[data-act="green"]', 'aria-pressed'), 'false');
  await seen('#2f8cff');   // the golfer's own dot is on screen again
  await page.waitForTimeout(300);
  assert.ok(patch(await grab(), HEIGHTS.slice(0, 10), 0, 1688).n < 60, 'the height colours are gone');
  assert.equal(await page.isHidden('#key'), true);
  assert.ok((await labelsOnMap()).some((l) => l.kind === 'bunker'), 'the bunker has its yardage label on the map again');
  ok('Green view: tapping Green again goes back to the whole hole, with its hazards');

  await page.click('[data-act="green"]');
  await page.click('[data-act="next"]');
  await page.waitForFunction(() => document.querySelector('.marker .num')?.innerText === '2');
  assert.equal(await page.locator('[data-act="green"]').count(), 0, 'a hole with no slope map has no Green button');
  await page.click('[data-act="prev"]');
  await page.waitForFunction(() => document.querySelector('.marker .num')?.innerText === '1');
  assert.equal(await page.getAttribute('[data-act="green"]', 'aria-pressed'), 'false');
  await seen('#2f8cff');
  ok('Green view: changing hole leaves it, and a hole with no slope map has no Green button');

  // Standing on the green, which is where the view is used most: 4 m east and 6 m north of its middle, on
  // the climb, where the ground is green and yellow. The pale blue disc that shows how sure the GPS is (5 m
  // here) would tint the colours under it and stop them matching the key, so in the Green view it is a ring.
  const onGreen = destination(G1, Math.atan2(4, 6) * 180 / Math.PI, Math.hypot(4, 6));
  await ctx.setGeolocation({ latitude: onGreen.lat, longitude: onGreen.lon, accuracy: 5 });
  await page.waitForFunction(() => document.querySelector('#yard .pin .num')?.innerText === '8');
  await page.click('[data-act="green"]');
  await seen(HEIGHTS[3]);
  await page.waitForTimeout(400);
  const stood = await grab(), dot = centroid(stood, '#2f8cff'), where = onScreen(4, 6), sure = 5 * perM;
  await shot('5d-green-view-standing-on-the-green');
  assert.ok(Math.hypot(dot.x - where.x, dot.y - where.y) <= 0.5 * perM, `the golfer's dot is drawn where they stand on the slope map: ${JSON.stringify(dot)}, expected ${JSON.stringify(where)}`);
  const clear = countAround(stood, HEIGHTS, dot, 0.8 * sure, 9) / (Math.PI * (0.8 * sure) ** 2);
  assert.ok(clear > 0.5, `the colours round the golfer are the key's colours, not tinted (${(clear * 100).toFixed(0)}% of the ground within 4 m)`);
  let onRing = 0;
  for (let k = 0; k < 24; k++) {
    const at = { x: dot.x + sure * Math.cos(k * Math.PI / 12), y: dot.y + sure * Math.sin(k * Math.PI / 12) };
    let white = false;
    for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) if (colourAt(stood, { x: at.x + dx, y: at.y + dy }).every((v) => v >= 232)) white = true;
    if (white) onRing++;
  }
  assert.ok(onRing >= 17, `a white ring 5 m from the golfer still shows how sure the GPS is, on any colour (seen at ${onRing} of 24 places round it)`);
  await page.click('[data-act="green"]');
  await ctx.setGeolocation({ latitude: next.lat, longitude: next.lon, accuracy: 5 });
  await page.waitForFunction(() => document.querySelector('#yard .pin .num')?.innerText === '83');
  ok('Green view: standing on the green, the GPS circle is a ring and does not tint the slope colours');
}

// Score the hole: par 4, tap 5, fairway hit, default 2 putts.
await page.click('[data-act="score"]');
await page.click('[data-act="pick"][data-f="strokes"][data-v="5"]');
await page.click('[data-act="fairway"][data-v="hit"]');
await shot('6-score');
await page.click('[data-act="saveScore"]');
await page.waitForFunction(() => document.querySelector('.marker .num')?.innerText === '2');
assert.equal(await flat('[data-act="score"]'), 'Score +1 thru 1');
assert.equal(await flat('#hole'), '2 Par 4 366 yd');
assert.match(await text('#credit'), /USDA NAIP 2022, via CDFW/);   // hole 2 has no usable picture, so it is the old map
assert.doesNotMatch(await text('#credit'), /Hole pictures/);
await page.waitForTimeout(300);
await shot('7-hole-2');
ok('scoring: 5 on a par 4 shows +1 thru 1 and moves to hole 2');

// Two bunkers lie side by side on this hole. The hole's menu lists both; on the map their labels would sit
// on top of each other, so only the nearer one is drawn.
{
  await ctx.setGeolocation({ latitude: T2.lat, longitude: T2.lon, accuracy: 5 });   // on this hole's tee, 306 m from the middle of its green
  await page.waitForFunction(() => document.querySelector('#yard .pin .num')?.innerText === '335', null, { timeout: 8000 });
  await page.waitForTimeout(500);
  await page.click('[data-act="menu"]');
  const ahead = await flat('#sheet .ahead');
  assert.equal((ahead.match(/Bunker/g) || []).length, 2, `the menu lists both bunkers: ${ahead}`);
  await closeMenu();
  await shot('7b-hole-2-labels');
  const labels = await labelsOnMap();
  const sand = labels.filter((l) => l.kind === 'bunker');
  assert.equal(sand.length, 1, `one label on the map for the pair: ${JSON.stringify(labels)}`);
  // and it is one pill, the width of its own figures: a second label under it would stick out at one side
  const figures = ahead.match(/Bunker \w+ (\d+ \/ \d+)/)[1];
  const pill = 2 * (29 + await page.evaluate((t) => { const c = document.createElement('canvas').getContext('2d'); c.font = '700 15px "DIN Alternate", "Bahnschrift", "sans-serif-condensed", "Helvetica Neue", Arial, sans-serif'; return c.measureText(t).width; }, figures));
  assert.ok(sand[0].wide > pill - 26 && sand[0].wide <= pill + 4, `the label "${figures}" is one pill ${pill.toFixed(0)} px wide (white for ${sand[0].wide} px)`);
  assert.equal(sand[0].under, false, 'and no second label sticks out from under it');
  assert.ok(labels.some((l) => l.kind === 'water'), `the water further back along the hole keeps its own label: ${JSON.stringify(labels)}`);
  ok('labels on the map never lie on top of each other: of two bunkers side by side, the nearer one is labelled');

  // Close in, the map shows about 34 m either side of the line to the flag, and a hazard in play can lie further
  // out than that: off the left edge, or under the cards. Its label is still drawn, whole, at the edge nearest
  // the hazard. Here: 100 m short of the green and 45 m right of the hole's line, the bunker ahead is 25 m and
  // more to the left of the hole's line, which puts it on the very left edge of the map.
  const wide = destination(destination(T2, BRG2, LEN2 - 100), BRG2 + 90, 45);
  await ctx.setGeolocation({ latitude: wide.lat, longitude: wide.lon, accuracy: 5 });
  await page.waitForFunction(() => document.querySelector('#yard .pin .num')?.innerText === '120', null, { timeout: 8000 });   // 110 m
  await page.waitForTimeout(700);
  await page.click('[data-act="menu"]');
  const near = (await flat('#sheet .ahead')).match(/Bunker left (\d+(?: \/ \d+)?)/)[1];
  await closeMenu();
  await shot('7c-hole-2-label-brought-in');
  const edge = (await labelsOnMap()).filter((l) => l.kind === 'bunker');
  assert.equal(edge.length, 1, `the bunkers off the left edge of the map still have their label on it: ${JSON.stringify(edge)}`);
  const whole = 2 * (29 + await page.evaluate((t) => { const c = document.createElement('canvas').getContext('2d'); c.font = '700 15px "DIN Alternate", "Bahnschrift", "sans-serif-condensed", "Helvetica Neue", Arial, sans-serif'; return c.measureText(t).width; }, near));
  assert.ok(edge[0].left / 2 >= 5 && edge[0].wide > whole - 26, `and it is drawn whole, clear of the edge: "${near}" should be ${whole.toFixed(0)} px wide; white for ${edge[0].wide} px from ${edge[0].left}`);
  ok('a hazard off to the side of the open map still has its yardage label, brought in whole to the nearest edge');

  // ...but only while the app is fitting the hole to the screen. Once the golfer has moved the map themselves, a
  // label stays on its hazard, on the screen or off it.
  await page.mouse.move(150, 430); await page.mouse.down(); await page.mouse.move(120, 436, { steps: 4 }); await page.mouse.up();
  await page.waitForSelector('[data-act="recenter"]');
  await page.waitForTimeout(400);
  assert.deepEqual((await labelsOnMap()).filter((l) => l.kind === 'bunker'), [], 'the map has been moved by hand: the bunkers are off its left edge, and so is their label');
  await page.click('[data-act="recenter"]');
  await page.waitForFunction(() => !document.querySelector('[data-act="recenter"]'));
  await page.waitForTimeout(500);
  assert.equal((await labelsOnMap()).filter((l) => l.kind === 'bunker').length, 1, 'Re-center: the label is brought in to the edge again');
  ok('on a map the golfer has moved, a label is left on its hazard');

  // Between the yardage card and the buttons the map is open right across to the edge of the screen. A hazard
  // that shows there keeps its label on it: only a label that would lie on a card is moved clear of the card.
  // Here: 100 m from the flag and well to the left of the hole's line, so that the pair of bunkers is 15 m and
  // more to the right of the line to the flag, level with the open map between the cards: the nearer one's
  // label starts left of where the cards start and ends right of it.
  const gap = destination(destination(T2, BRG2, 230), BRG2 - 90, 65);
  await ctx.setGeolocation({ latitude: gap.lat, longitude: gap.lon, accuracy: 5 });
  await page.waitForFunction(() => document.querySelector('#yard .pin .num')?.innerText === '109', null, { timeout: 8000 });   // 100 m
  await page.waitForTimeout(700);
  await shot('7d-hole-2-label-between-the-cards');
  const c = await boxes(), open = (await labelsOnMap()).filter((l) => l.kind === 'bunker' && l.y / 2 > c.info.b + 20 && l.y / 2 < c.work.t - 20);
  assert.ok(open.length >= 1, `a bunker level with the open map between the cards has its label there: ${JSON.stringify(open)} (the card ends at ${c.info.b}, the buttons start at ${c.work.t})`);
  assert.ok(open.some((l) => l.right / 2 > c.side.l + 12 && l.right / 2 <= 390 - 5), `and the label is on the bunker, right of where the cards start (${c.side.l}), whole: ${JSON.stringify(open)}`);
  ok('a hazard that shows between the yardage card and the buttons has its label on it');

  await ctx.setGeolocation({ latitude: next.lat, longitude: next.lon, accuracy: 5 });   // and back to where the golfer was
  await page.waitForFunction(() => !['335', '112', '120', '109'].includes(document.querySelector('#yard .pin .num')?.innerText));
}

await page.click('[data-act="menu"]');
await page.click('#sheet [data-act="scorecard"]');
assert.match(await flat('#sheet'), /1\/1 Fairways/i);
assert.match(await flat('#sheet'), /0\/1 Greens/i);
assert.equal(await page.locator('#sheet .sc .o1').first().innerText(), '5'); // a bogey gets a square
await shot('8-scorecard');
await page.click('#sheet [data-act="closeSheet"]');
ok('scorecard totals fairways and greens and boxes the bogey');

// Hole 3 has no mapped green: it must still give numbers.
await page.click('[data-act="next"]');
await page.waitForFunction(() => document.querySelector('.marker .num')?.innerText === '3');
assert.equal(await flat('[data-act="score"]'), 'Score +1 thru 1', 'the arrow only turns the page: hole 2 was left without a score, so it has none');
assert.notEqual(await text('#yard .pin .num'), '–');
// Its slope map does not need a mapped green. That green is far wider than it is deep: all of it must still fit.
{
  assert.ok((await labelsOnMap()).some((l) => l.kind === 'water'), 'on the whole-hole map the creek has its yardage label');
  await page.click('[data-act="green"]');
  await until(async () => patch(await grab(), SHADES, 0, 1688).n > 5000, 6000);
  await page.waitForTimeout(400);
  const w = await boxes(), free = { top: w.menu.b * 2, bottom: (w.key.t - 56) * 2, right: (w.side.l - 8) * 2 };
  const g = patch(await grab(), SHADES, free.top, free.bottom, 9, 12, free.right), across = g.x1 - g.x0, deep = g.y1 - g.y0;   // (the creek just beyond this green is drawn in a red and a blue that no height colour comes near)
  await shot('8b-green-view-wide-green');
  assert.ok(g.x0 >= 8 && g.x1 <= free.right - 8 && g.y0 >= free.top + 8 && g.y1 <= free.bottom - 8, `all of a wide green is in view, left of the cards: ${JSON.stringify(g)} in ${JSON.stringify(free)}`);
  // (half of this green lies under hole 3's fairway, which the app tints when no hole picture is up: the tint must not be laid over the slope colours)
  assert.ok(across >= 0.8 * free.right, `and it uses the width of the open part of the map (${across} of ${free.right})`);
  assert.ok(Math.abs(across / deep - WIDE.across / WIDE.deep) < 0.2, `drawn in its true shape (${(across / deep).toFixed(2)} wide for 1 deep)`);
  assert.match(await text('#credit'), /Green slopes: made up for the tests/);
  assert.deepEqual(await labelsOnMap(), [], 'the Green view is for reading the green: no hazard yardage labels on it');
  await page.click('[data-act="green"]');
  assert.doesNotMatch(await text('#credit'), /Green slopes/);
  ok('Green view: a green much wider than it is deep is fitted across the open part of the map, with no hazard tags; the slope map\'s source is named while it is up');
}
// Hole 4 is not in the fixture at all.
await page.click('[data-act="next"]');
await page.waitForFunction(() => document.querySelector('.marker .num')?.innerText === '4');
assert.equal(await text('#yard .pin .num'), '–');
assert.match(await text('#banner'), /No map for this hole yet/);
const mark4 = await seen(PIC4_MARK);
{
  const middle = 390;   // of the screen, in the screenshot's pixels (two to a point): like every hole, it runs up the middle
  assert.ok(Math.abs(mark4.x - middle) <= 40, `an unmapped hole is framed on its picture: the mark at its middle is at x ${mark4.x.toFixed(0)}; the middle of the screen is ${middle}`);
}
await shot('9-hole-without-map');
{ // A passing note that is up while a message is on the map lies under the message, whichever came first
  // (the note that the course map has downloaded comes up in the same moment as the message about GPS).
  await page.evaluate(() => { const t = document.querySelector('#toast'); t.textContent = 'Course map downloaded'; t.hidden = false; });
  const note = await page.locator('#toast').boundingBox(), m = (await boxes()).banner;
  assert.ok(note.y >= m.b + 4, `a note raised with a message on the map goes under it (the note starts at ${note.y.toFixed(0)}; the message ends at ${m.b.toFixed(0)})`);
  await page.evaluate(() => { document.querySelector('#toast').hidden = true; });
}
ok('a hole with no map says so instead of showing wrong numbers');
ok('a hole with a picture but no map is framed on the picture, ready to place the tee and green on it');

// Place tee and green by hand on hole 4, then yardages appear.
await page.click('[data-act="menu"]');
await page.click('#sheet [data-act="editHole"]');
await page.click('[data-act="editTool"][data-tool="tee"]');
await page.mouse.click(140, 720);
{ // "Tee placed" comes up while the editor's message is on the map: it goes under the message, not over it
  await page.waitForSelector('#toast', { state: 'visible' });
  const note = await page.locator('#toast').boundingBox(), m = (await boxes()).banner;
  assert.equal(await text('#toast'), 'Tee placed');
  assert.ok(note.y >= m.b + 4, `a passing note keeps clear of the message on the map (the note starts at ${note.y.toFixed(0)}; the message ends at ${m.b.toFixed(0)})`);
}
await page.click('[data-act="editTool"][data-tool="green"]');
await page.mouse.click(140, 480);
await shot('10a-editing');
await page.click('[data-act="editDone"]');
assert.notEqual(await text('#yard .pin .num'), '–');
await page.waitForTimeout(1700);
await shot('10-hole-4-placed-by-hand');
ok('placing tee and green by hand makes an unmapped hole usable');

// Preview mode: stand anywhere by hand.
await page.click('[data-act="prev"]'); await page.click('[data-act="prev"]'); await page.click('[data-act="prev"]');
await page.click('[data-act="menu"]');
await page.click('#sheet [data-act="settings"]'); await shot('10b-settings');
await page.check('[data-set="preview"]');
await page.click('#sheet [data-act="closeSheet"]');
assert.equal(await text('#note'), 'From the tee');
assert.equal(await page.getAttribute('#note', 'aria-label'), 'Measured from the tee');
assert.equal(await text('#yard .pin .num'), '411');      // 376 m: the full hole
assert.equal(await flat('[data-act="score"]'), 'Score +1 thru 1');

// Places on the map are found from the picture's two marks.
const fromMarks = (png) => frame(centroid(png, MARKS[0].colour), MARKS[0], centroid(png, MARKS[1].colour), MARKS[1]);

// ---------- the guide line ----------
let movedLine = null;   // a moved line exactly as the app saved it: put back before the reload further down
// From the tee of hole 1 (411 yards, straight). A 220-yard tee shot cannot reach the green, so the yellow line has
// a spot where that shot would finish, 191 yards from the flag. The hole's menu says the same in words.
{
  await seen(MARKS[0].colour);
  await page.waitForTimeout(600);
  const yellowAt = (png, p, dx = 0, dy = 0) => { const [r, g, b] = colourAt(png, { x: p.x + dx * 2, y: p.y + dy * 2 }); return Math.abs(r - 255) <= 14 && Math.abs(g - 201) <= 14 && Math.abs(b - 40) <= 14; };
  const disc = (png, p) => [[-7, 0], [7, 0], [0, -8], [0, 8], [6, 6], [-6, -6]].filter(([dx, dy]) => yellowAt(png, p, dx, dy)).length;
  const planInMenu = async () => {
    await page.click('[data-act="menu"]'); await page.waitForSelector('#sheet .menu');
    const t = (await page.locator('#sheet .plan').count()) ? await flat('#sheet .plan') : '';
    await closeMenu();
    return t;
  };
  const aheadInMenu = async () => {
    await page.click('[data-act="menu"]'); await page.waitForSelector('#sheet .menu');
    const t = (await page.locator('#sheet .ahead').count()) ? await flat('#sheet .ahead') : '';
    await closeMenu();
    return t;
  };
  const drag = async (a, b) => { await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(350); };
  const css = (p) => ({ x: Math.round(p.x / 2), y: Math.round(p.y / 2) }), px = (p) => ({ x: p.x * 2, y: p.y * 2 });
  const linesKept = () => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('golfgps:lines:')).map((k) => JSON.parse(localStorage.getItem(k))));

  let png = await grab();
  const at = fromMarks(png), spot = at(201.17, 0), flagWas = centroid(png, FLAG);
  assert.equal(disc(png, spot), 6, 'a yellow spot where a 220-yard tee shot finishes, 201 m up the hole');
  assert.ok(disc(png, at(120, 0)) <= 2, 'and only the thin line on the way to it (it runs up the screen, so the two points above and below are on it)');
  assert.ok(yellowAt(png, at(120, 0)) && yellowAt(png, at(315, 0)), 'the yellow line runs from the tee through the spot to the flag');   // (the shots marked earlier lie on it from 225 to 290 m)
  assert.equal(await planInMenu(), 'Guide line: 220 yards, leaving 191 to the green.');
  assert.doesNotMatch(await aheadInMenu(), /Water left/, 'played straight, the pond whose edge is 42 m left of the line is not in play');
  const b0 = await boxes();
  assert.ok(b0.banner && b0.banner.b <= b0.map.t + 76, `the message at the top is two lines at most, so the hole keeps nearly all of the map (it ends ${b0.banner?.b} from the top)`);
  await shot('10c-guide-line');
  ok('guide line: from the tee, a spot where the tee shot finishes; the menu gives the shot and what it leaves');

  // Drag the spot up the hole and to the left. Its figures follow, the map stays where it is, and the line is kept.
  const from = css(spot), to = css(at(240, -25));
  await drag(from, to);
  await page.waitForSelector('[data-act="resetLine"]');
  png = await grab();
  assert.equal(disc(png, px(to)), 6, 'the spot is where it was dropped');
  assert.equal(disc(png, spot), 0, 'and no longer where it was');
  const flagNow = centroid(png, FLAG);
  assert.ok(Math.hypot(flagNow.x - flagWas.x, flagNow.y - flagWas.y) <= 2, `dragging a spot does not move the map (the flag was at ${flagWas.x.toFixed(0)}, ${flagWas.y.toFixed(0)}, now ${flagNow.x.toFixed(0)}, ${flagNow.y.toFixed(0)})`);
  assert.equal(await page.locator('[data-act="recenter"]').count(), 0, 'and the map still follows the golfer');
  const o = at(0, 0), u1 = at(1, 0), v1 = at(0, 1), U = { x: u1.x - o.x, y: u1.y - o.y }, V = { x: v1.x - o.x, y: v1.y - o.y }, per2 = U.x * U.x + U.y * U.y;
  const d = { x: to.x * 2 - o.x, y: to.y * 2 - o.y }, along = (d.x * U.x + d.y * U.y) / per2, right = (d.x * V.x + d.y * V.y) / per2;
  const want = [Math.hypot(along, right), Math.hypot(376 - along, right)].map((m) => m * 1.0936133);
  const moved = await planInMenu(), said = moved.match(/^Guide line: (\d+) yards, leaving (\d+) to the green\. You moved it\./);
  assert.ok(said && Math.abs(said[1] - want[0]) <= 1 && Math.abs(said[2] - want[1]) <= 1, `the menu gives the new shot and what it leaves (${want.map((w) => w.toFixed(1))}): "${moved}"`);
  assert.match(await aheadInMenu(), /Water left/, 'the hazards listed are the ones beside the line as moved: played 25 m left, that pond is in play');
  let kept = await linesKept();
  assert.ok(kept.length === 1 && kept[0]['1']?.length === 1, `the moved line is kept on the phone, for hole 1: ${JSON.stringify(kept)}`);
  await shot('10d-guide-line-moved');
  ok('guide line: a spot can be dragged; its yardages follow, the map stays put, and the line is remembered for the hole');

  // A tap on a spot is not a measure. A spot dropped on the green is taken away, and the suggestion comes back.
  await page.mouse.click(to.x, to.y);
  await page.waitForTimeout(250);
  assert.equal(await page.locator('[data-act="clearMeasure"]').count(), 0, 'a tap on a spot does not start a measure');
  await drag(to, css(at(376, 0)));
  await page.waitForFunction(() => !document.querySelector('[data-act="resetLine"]'));
  png = await grab();
  assert.equal(disc(png, spot), 6, 'with the moved spot gone, the suggested one is back');
  ok('guide line: a spot dropped on the green is removed');

  // Reset line puts the suggestion back, and forgets the moved line.
  await drag(from, css(at(180, 20)));
  await page.waitForSelector('[data-act="resetLine"]');
  const r = await boxes();
  assert.ok(r.tools.l <= 14 && r.tools.r <= r.side.l - 6, `Reset line comes up with the map's own buttons, bottom left: ${JSON.stringify(r.tools)}`);
  await page.click('[data-act="resetLine"]');
  await page.waitForFunction(() => !document.querySelector('[data-act="resetLine"]'));
  await page.waitForTimeout(300);
  png = await grab();
  assert.equal(disc(png, spot), 6, 'Reset line puts the suggested spot back');
  kept = await linesKept();
  assert.ok(kept.every((k) => !k['1']?.length), `and the moved line is forgotten: ${JSON.stringify(kept)}`);
  assert.equal(await planInMenu(), 'Guide line: 220 yards, leaving 191 to the green.');
  ok('guide line: Reset line puts the suggestion back');

  // Each golfer sets how far they hit, in Settings. With a 250-yard tee shot the spot would sit 1.5 m short of the
  // creek that crosses at 230 m, so it is laid up 15 m further back. The guide line can also be switched off.
  const settings = async (change) => {
    await page.click('[data-act="menu"]'); await page.click('#sheet [data-act="settings"]');
    await change();
    await page.click('#sheet [data-act="closeSheet"]'); await page.waitForTimeout(350);
  };
  await settings(async () => {
    assert.equal(await page.inputValue('[data-set="teeShot"]'), '220');
    assert.equal(await page.inputValue('[data-set="fairwayShot"]'), '180');
    await page.fill('[data-set="teeShot"]', '250'); await page.press('[data-set="teeShot"]', 'Tab');
  });
  assert.equal(await planInMenu(), 'Guide line: 234 yards, leaving 178 to the green.');
  png = await grab();
  assert.equal(disc(png, at(213.6, 0)), 6, 'the spot is 16 m short of the creek');
  await settings(() => page.uncheck('[data-set="guide"]'));
  png = await grab();
  assert.ok(disc(png, at(213.6, 0)) <= 2 && disc(png, spot) <= 2 && yellowAt(png, at(120, 0)), 'with the guide line switched off there is only the straight line to the flag');
  assert.equal(await planInMenu(), '');
  await settings(async () => { await page.check('[data-set="guide"]'); await page.fill('[data-set="teeShot"]', '220'); await page.press('[data-set="teeShot"]', 'Tab'); });
  assert.equal(await planInMenu(), 'Guide line: 220 yards, leaving 191 to the green.');
  ok('guide line: tee-shot and fairway-shot distances are set in Settings; a spot is kept clear of water; the line can be switched off');

  // A shorter hitter: 140 and 120 yards make three spots on hole 1. The menu gives each shot in turn and what the
  // LAST one leaves. Moving a second spot keeps the first. The two boxes take 50 to 400.
  await settings(async () => {
    await page.fill('[data-set="teeShot"]', '9999'); await page.press('[data-set="teeShot"]', 'Tab');
    assert.equal(await page.inputValue('[data-set="teeShot"]'), '400', 'the tee-shot box takes no more than the 400 it says');
    await page.fill('[data-set="fairwayShot"]', '7'); await page.press('[data-set="fairwayShot"]', 'Tab');
    assert.equal(await page.inputValue('[data-set="fairwayShot"]'), '50', 'and the fairway-shot box no less than the 50 it says');
    await page.fill('[data-set="teeShot"]', '140'); await page.press('[data-set="teeShot"]', 'Tab');
    await page.fill('[data-set="fairwayShot"]', '120'); await page.press('[data-set="fairwayShot"]', 'Tab');
  });
  assert.equal(await planInMenu(), 'Guide line: 140, then 93, then 99 yards, leaving 80 to the green.', 'three shots, and what the last of them leaves');
  png = await grab();
  const s1 = at(128.02, 0), s2 = at(212.7, 0);
  assert.ok(disc(png, s1) >= 5 && disc(png, s2) >= 5 && disc(png, at(303, 0)) >= 5, 'a spot for each of the three shots');
  await drag(css(s2), css(at(212.7, 25)));
  await drag(css(s1), css(at(128.02, -15)));
  kept = await linesKept();
  assert.ok(kept.length === 1 && kept[0]['1']?.length === 2, `moving a second spot keeps the first: ${JSON.stringify(kept)}`);
  movedLine = await page.evaluate(() => { const k = Object.keys(localStorage).find((key) => key.startsWith('golfgps:lines:')); return [k, localStorage.getItem(k)]; });
  if (await page.locator('[data-act="resetLine"]').count()) await page.click('[data-act="resetLine"]');
  await page.waitForTimeout(300);
  await settings(async () => {
    await page.fill('[data-set="teeShot"]', '220'); await page.press('[data-set="teeShot"]', 'Tab');
    await page.fill('[data-set="fairwayShot"]', '180'); await page.press('[data-set="fairwayShot"]', 'Tab');
  });
  assert.equal(await planInMenu(), 'Guide line: 220 yards, leaving 191 to the green.');
  ok('guide line: the menu gives every shot and what the last one leaves; a second moved spot keeps the first; the distance boxes keep to 50 to 400');

  // A spot is only kept where it makes sense, and where it can be picked up again. Let go behind the golfer, it
  // is not kept. Held while the hole changes, it is let go of. Dragged under the buttons, it stops at their edge.
  await drag(from, css(at(-5, 20)));
  kept = await linesKept();
  assert.ok(kept.every((k) => !k['1']?.length) && !(await page.locator('[data-act="resetLine"]').count()), `a spot let go behind the golfer is not kept: ${JSON.stringify(kept)}`);
  if (await page.locator('[data-act="resetLine"]').count()) await page.click('[data-act="resetLine"]');
  await page.waitForTimeout(300);
  png = await grab();
  assert.equal(disc(png, spot), 6, 'and the suggested spot is back where it was');

  await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(from.x - 30, from.y - 10, { steps: 4 });
  await page.evaluate(() => document.querySelector('[data-act="next"]').click());
  await page.waitForTimeout(250);
  await page.mouse.up(); await page.waitForTimeout(350);
  kept = await linesKept();
  assert.ok(kept.every((k) => !k['2']?.length), `a spot still held when the hole changes is not saved as the next hole's line: ${JSON.stringify(kept)}`);
  await page.click('[data-act="prev"]');
  await seen(MARKS[0].colour); await page.waitForTimeout(700);
  kept = await linesKept();
  assert.ok(kept.every((k) => !k['1']?.length), `and hole 1 has no line it was not given: ${JSON.stringify(kept)}`);
  png = await grab();
  const at2 = fromMarks(png), spot2 = at2(201.17, 0);
  assert.equal(disc(png, spot2), 6, 'back on hole 1 the suggested spot is where it was');

  const cards = await boxes();
  const under = { x: Math.round((cards.work.l + cards.work.r) / 2), y: Math.round(cards.work.t + 30) }, stop = { x: Math.round(cards.work.l - 19), y: under.y };
  await drag(css(spot2), under);
  png = await grab();
  assert.ok(disc(png, px(stop)) >= 5, `a spot dragged under the buttons stops at their edge, where it can still be picked up (looked at ${stop.x}, ${stop.y}; the buttons start at ${cards.work.l})`);
  await drag(stop, css(at2(180, 20)));
  png = await grab();
  assert.equal(disc(png, at2(180, 20)), 6, 'and from there it is picked up and moved again');
  assert.equal(await page.locator('[data-act="recenter"]').count(), 0, 'without the map having moved');
  if (await page.locator('[data-act="recenter"]').count()) await page.click('[data-act="recenter"]');
  if (await page.locator('[data-act="resetLine"]').count()) await page.click('[data-act="resetLine"]');
  await page.waitForTimeout(300);
  ok('guide line: a spot behind the golfer is not kept; one held while the hole changes is let go of; one dragged under the buttons stops at their edge');
}

// From the tee the whole hole is on screen, pond included. Places are found from the picture's two marks.
// The map is drawn out to half the size first (as a pinch would), to bring the ground beside the picture into view.
{
  await seen(MARKS[0].colour);
  await page.mouse.move(270, 420);   // drawn out about a point on the right, so the ground left of the picture comes into view
  await page.mouse.wheel(0, 500);
  await page.waitForSelector('[data-act="recenter"]');
  await page.waitForTimeout(600);
  const png = await grab(), at = fromMarks(png);
  await shot('10c-from-the-tee-drawn-out');
  assert.deepEqual(colourAt(png, at(158, 30)), rgb(PIC_BASE), 'no blue shape over a pond the picture already shows');
  assert.ok(ringShare(png, at(150, 30), 15 * at.perM, '#b3261e', 200, 340) >= 0.8, 'the red penalty line round the pond is still drawn');
  ok('on a hole picture the red line round water stays, without the blue shape');

  // The second bunker and the second pond reach off the edge of the picture, which cannot be showing all of them.
  const sand = colourAt(png, at(376 + 44.5 * Math.cos(78 * Math.PI / 180), -44.5 * Math.sin(78 * Math.PI / 180)));
  assert.ok(sand[0] > 120 && sand[0] - sand[2] > 25, `a bunker off the edge of the picture still has its sand shape, got ${sand}`);
  const water = colourAt(png, at(OUT_POND.along, OUT_POND.right));
  assert.ok(water[2] >= 100 && water[2] - water[0] > 40, `a pond that reaches off the edge of the picture still has its blue shape, got ${water}`);
  assert.ok(ringShare(png, at(OUT_POND.along, OUT_POND.right), OUT_POND.radius * at.perM, '#b3261e', 100, 260) >= 0.8, 'and its red penalty line');
  ok('a bunker and a pond that reach off the edge of the picture are still drawn the app\'s own way');

  await setHolePictures(false);
  await page.waitForTimeout(300);
  const off = await grab();
  assert.throws(() => centroid(off, MARKS[0].colour), /hardly any/);
  assert.doesNotMatch(await text('#credit'), /Hole pictures/);
  assert.match(await text('#credit'), /USDA NAIP 2022, via CDFW/);
  assert.ok(colourAt(off, at(158, 30))[2] >= 100, 'the pond is drawn the old way again, with its blue shape');
  assert.ok(ringShare(off, at(376, 0), 12 * at.perM, '#ffffff', 150, 250) >= 0.8, 'the green has its white outline again');
  await setHolePictures(true);
  await seen(MARKS[0].colour);
  ok('hole pictures can be switched off and on in Settings; off is the old map');
  await page.click('[data-act="recenter"]');
  await page.waitForFunction(() => !document.querySelector('[data-act="recenter"]'));
}
await page.click('[data-act="placeMe"]');
await page.mouse.click(170, 480);
assert.equal(await text('#note'), 'From your marker');
await page.waitForTimeout(300);
await shot('11-preview-mode');
ok('preview mode: from the tee reads 411, then follows a hand-placed marker');

// Everything survives a reload; starting over an open round needs a second tap.
// Cut the network for hole 1's picture first: on the fresh page it can only come from the phone's own store.
// And make the list of pictures take 6 seconds, as on one bar of signal: the saved picture must not wait for it.
let blocked = 0;
await page.route('**/courses/test/holes/hole-01.png*', (route) => { blocked++; route.abort(); });
indexDelay = 6000;
await page.evaluate(([k, v]) => localStorage.setItem(k, v), movedLine);   // the two moved spots, exactly as the app saved them earlier
const reloaded = Date.now();
await page.reload();
await page.waitForSelector('[data-act="resume"]');
assert.match(await text('#home'), /Resume round, hole 1/i);
{
  const shade = await page.evaluate(() => ['[data-act="start"]', '#home'].map((s) => getComputedStyle(document.querySelector(s)).backgroundColor));
  assert.notEqual(shade[0], shade[1], `with a round open, "Start a new round" still has the shape of a button (it is ${shade[0]}, on a page of ${shade[1]})`);
  ok('home with a round open: "Start a new round" still looks like a button');
}
assert.match(await text('#home'), /Includes your edits/);
await page.click('[data-act="start"]');
assert.match(await text('[data-act="start"]'), /Tap again to end the round in progress/i);
await page.click('[data-act="resume"]');
await seen(MARKS[0].colour, 2500);
assert.ok(Date.now() - reloaded < 5000, 'the saved picture shows before the slow list of pictures has arrived');
indexDelay = 0;
assert.equal(blocked, 0, 'a saved picture is read from the phone without asking the network');
assert.equal(pictureRequests, 1, 'the picture was downloaded exactly once in the whole run');
ok('after a reload with the network cut for it and a 6 second wait for the list, the saved hole picture shows at once; it was only ever downloaded once');
{
  const back = await page.waitForSelector('[data-act="resetLine"]', { timeout: 3000 }).catch(() => null);
  assert.ok(back, 'a guide line the golfer moved is still there when the app is opened again');
  await page.click('[data-act="menu"]'); await page.waitForSelector('#sheet .menu');
  assert.match((await page.locator('#sheet .plan').count()) ? await flat('#sheet .plan') : '', /^Guide line: 14[012], then 10[123] yards, leaving 18[012] to the green\. You moved it\.$/, 'both moved spots, where they were left');
  await closeMenu();
  if (back) await page.click('[data-act="resetLine"]');
  await page.waitForTimeout(300);
  ok('guide line: a moved line is read back from the phone when the app opens again');
}
await page.click('[data-act="menu"]');
await page.click('#sheet [data-act="scorecard"]');
assert.match(await flat('#sheet'), /\+1 thru 1/i);
await page.click('#sheet [data-act="finish"]');
await page.waitForSelector('[data-act="viewRound"]');
assert.match(await flat('#home .round'), /Blue tees, 1 hole/);
await page.waitForTimeout(2800);
await shot('12-home-after-round');
ok('round, course map and edits survive a reload; ending a round in progress asks twice; finishing files it');

// ---------- a second phone: saving the pictures on a bad signal ----------
// Four pictures, served by this script's own server so a reply can be cut off part-way.
const p2Hole = (n, v) => ({ ...PIC4, n, file: `hole-0${n}.png`, v });
let p2Index = { version: 'p1', folder: 'phone2/', credit: CREDIT, covers: [], holes: [1, 2, 3, 4].map((n) => p2Hole(n, 'a')) };
let p2Delay = 0;
async function phone(init) {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  if (init) await c.addInitScript(init);
  await c.route('**/courses/redwood-canyon.holemaps.json', async (route) => {
    await wait(p2Delay);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(p2Index) }).catch(() => {});
  });
  const pg = await c.newPage();
  pg.on('pageerror', (e) => problems.push('pageerror (second phone): ' + e.message));
  return pg;
}
const homeSays = (pg, re, ms = 5000) => pg.waitForFunction((src) => new RegExp(src).test(document.querySelector('#home')?.innerText || ''), re.source, { timeout: ms });
const stored = (pg) => pg.evaluate(async () => (await (await caches.open('golf-gps-holes')).keys()).map((r) => r.url.split('/courses/')[1]).sort());
const online = (pg) => pg.evaluate(() => window.dispatchEvent(new Event('online')));
{
  const p2 = await phone();
  signal.cut.add('hole-02.png');
  await p2.goto('http://127.0.0.1:8765/');
  await homeSays(p2, /Hole maps: 3 of 4 saved on this phone\. Open the app with a signal to save the rest\./);
  assert.doesNotMatch(await p2.locator('#home').innerText(), /could not be saved/);
  signal.cut.clear();
  await online(p2);
  await homeSays(p2, /Hole maps: 4 of 4 saved on this phone\./);
  ok('a signal that drops part-way through a picture: the rest are kept, the app says how many, and it finishes on the next signal');

  // One bar of signal: the list of pictures takes 5 seconds. What is on the phone is known at once.
  p2Delay = 5000;
  await p2.reload();
  await homeSays(p2, /Hole maps: 4 of 4 saved on this phone\./, 2000);
  p2Delay = 0;
  ok('on a slow signal the app knows at once which pictures are on the phone');

  // New pictures are published for holes 1 and 2, and the phone cannot reach them. The saved set must stay.
  p2Index = { ...p2Index, version: 'p2', holes: [p2Hole(1, 'b'), p2Hole(2, 'b'), p2Hole(3, 'a'), p2Hole(4, 'a')] };
  signal.down = true;
  await p2.reload();
  await homeSays(p2, /Hole maps: 4 of 4 saved on this phone\./, 2000);
  await p2.waitForTimeout(1500);
  assert.match(await p2.locator('#home').innerText(), /Hole maps: 4 of 4 saved on this phone\./);
  assert.deepEqual(await stored(p2), [1, 2, 3, 4].map((n) => `phone2/hole-0${n}.png?v=a`), 'the old pictures are all still on the phone');
  // With a signal again it takes the two new pictures, and only then lets the two old ones go.
  signal.down = false; signal.asked.length = 0;
  await online(p2);
  await until(() => p2.evaluate(async () => (await (await caches.open('golf-gps-holes')).keys()).filter((r) => r.url.endsWith('v=b')).length === 2), 5000);
  await p2.waitForTimeout(400);
  assert.deepEqual(await stored(p2), ['phone2/hole-01.png?v=b', 'phone2/hole-02.png?v=b', 'phone2/hole-03.png?v=a', 'phone2/hole-04.png?v=a']);
  assert.equal(signal.asked.length, 2, 'only the two pictures that changed were downloaded');
  assert.match(await p2.locator('#home').innerText(), /Hole maps: 4 of 4 saved on this phone\./);
  ok('new pictures never cost the phone its saved ones: they are fetched beside the old set, which goes only once they are in');
  await p2.context().close();
}
{
  // A phone that is full: saving is refused. The app says so once and does not keep downloading.
  p2Index = { version: 'p1', folder: 'phone2/', credit: CREDIT, covers: [], holes: [1, 2, 3, 4].map((n) => p2Hole(n, 'a')) };
  signal.asked.length = 0;
  const p3 = await phone(() => { Cache.prototype.put = () => Promise.reject(new DOMException('no room', 'QuotaExceededError')); });
  await p3.goto('http://127.0.0.1:8765/');
  await homeSays(p3, /Hole maps could not be saved on this phone, so they need a signal\./);
  await p3.waitForTimeout(800);
  assert.equal(signal.asked.length, 1, 'after the phone refuses one picture the app stops downloading the rest');
  await p3.context().close();
  // A phone that will not open a store at all, as some private modes do.
  const p4 = await phone(() => { CacheStorage.prototype.open = () => Promise.reject(new DOMException('not allowed', 'SecurityError')); });
  await p4.goto('http://127.0.0.1:8765/');
  await homeSays(p4, /Hole maps could not be saved on this phone, so they need a signal\./);
  await p4.context().close();
  ok('a phone that is full, or will not keep anything, is told the pictures need a signal, and is not made to download them over and over');
}

// ---------- the app's own files: read from the phone first ----------
// The offline helper (sw.js) only starts itself on the live https address, so here it is started by hand.
{
  const swSource = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const stamp1 = stampIn(swSource), shell = shellList(swSource);
  site.published.set('/courses/redwood-canyon.holemaps.json', null); // this phone has no hole pictures to fetch
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  // this phone already has the course map (taken from the first phone), and stands on the course by "Place me"
  const courseMap = await page.evaluate(() => localStorage.getItem('golfgps:shapes:redwood-canyon'));
  assert.ok(courseMap, 'the first phone should have the course map by now');
  await c.addInitScript((courseMap) => {
    if (!localStorage.getItem('test:no-course-map') && !localStorage.getItem('golfgps:shapes:redwood-canyon')) localStorage.setItem('golfgps:shapes:redwood-canyon', courseMap);
    if (!localStorage.getItem('golfgps:settings')) localStorage.setItem('golfgps:settings', JSON.stringify({ preview: true }));
  }, courseMap);
  const sp = await c.newPage();
  sp.on('pageerror', (e) => problems.push('pageerror (offline set): ' + e.message));
  const stores = () => sp.evaluate(async () => { const o = {}; for (const n of await caches.keys()) o[n] = (await (await caches.open(n)).keys()).length; return o; });
  const homeUp = (ms = 5000) => sp.waitForFunction(() => { const h = document.querySelector('#home'); return !!h && !h.hidden && /Which tees today/.test(h.innerText); }, null, { timeout: ms });
  const css = () => sp.evaluate(() => fetch('css/app.css').then((r) => r.text()));
  // The phone ends up holding exactly one set of the app's files, the one with this stamp, and nothing else has been touched.
  // (An older set is cleared a moment after the new one takes over, so this waits for that.)
  const onlySetIs = async (stamp) => {
    await until(() => sp.evaluate(async (name) => { const k = await caches.keys(); return k.includes(name) && k.filter((n) => n.startsWith('golf-gps-')).length === 2; }, `golf-gps-${stamp}`));
    assert.deepEqual(await stores(), { [`golf-gps-${stamp}`]: shell.length, 'golf-gps-holes': 1, 'another-site': 1 });
  };
  // Ask for a newer sw.js, as the browser does each time the app is opened, and wait until it has been taken or turned down.
  const lookForUpdate = () => sp.evaluate(async () => {
    const r = await navigator.serviceWorker.getRegistration();
    await r.update().catch(() => {});
    const w = r.installing;
    if (w) await new Promise((res) => { const check = () => { if (w.state !== 'installing') res(); }; w.addEventListener('statechange', check); check(); });
  });
  // Time from asking for the page to the home screen being up, in milliseconds.
  const openTime = async (limit) => { const t = Date.now(); await sp.reload({ waitUntil: 'commit' }); await homeUp(limit); return Date.now() - t; };

  await sp.goto('http://127.0.0.1:8765/');
  await homeUp();
  // what an earlier version of the app left on the phone, the saved hole pictures, and another site's store
  await sp.evaluate(async () => {
    for (const n of ['golf-gps-v4', 'golf-gps-holes', 'another-site']) await (await caches.open(n)).put('kept', new Response('x'));
    window.firstVisit = true;
    await navigator.serviceWorker.register('sw.js');
  });
  await sp.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
  await onlySetIs(stamp1);
  ok('the app\'s own files are kept on the phone as one stamped set; an older set is cleared; hole pictures and other sites\' stores are left alone');
  await sp.waitForTimeout(500);
  assert.equal(await sp.evaluate(() => window.firstVisit), true, 'the page was reloaded');
  ok('saving the app on the phone for the first time does not reload the page');

  // One bar of signal: every reply takes 6 seconds. The app must not wait for any of them.
  site.slow = 6000;
  const weak = await openTime(2500);
  site.slow = 0;
  ok(`on a weak signal (every reply 6 seconds late) the app opens from the phone in ${weak} ms`);

  await c.setOffline(true);
  const none = await openTime(2500);
  ok(`with no signal the app opens from the phone in ${none} ms`);
  // Still with no signal: start a round and open the Green view. The slope map (the real one for hole 1) is
  // one of the app's own files, so it is on the phone. Nothing else is: the map around it is plain.
  await sp.click('[data-act="start"]');
  await sp.click('[data-act="green"]');
  await until(async () => patch(await sharp(await sp.screenshot()).raw().toBuffer({ resolveWithObject: true }), HEIGHTS, 0, 844).n > 4000, 6000);
  assert.match((await sp.locator('#key').innerText()).replace(/\s+/g, ' '), /High back left, low back right: 2\.5 ft of fall\./);
  await sp.screenshot({ path: path.join(OUT, '13-green-view-no-signal.png') });
  await sp.click('[data-act="menu"]');
  await sp.click('#sheet [data-act="scorecard"]');
  await sp.click('#sheet [data-act="finish"]');
  await homeUp();
  await c.setOffline(false);
  ok('with no signal the Green view still shows its slope map: it is kept on the phone with the app');

  // From here on replies are marked as on the live address: the browser may reuse a file it fetched in the last ten minutes.
  site.maxAge = 600;
  // A made-up later version of the app. Two of its files differ (the style sheet and the page itself), so its stamp differs.
  const version = (label) => {
    const files = {
      'css/app.css': Buffer.concat([readFromDisk('css/app.css'), Buffer.from(`\n/* version ${label} */\n`)]),
      'index.html': Buffer.concat([readFromDisk('index.html'), Buffer.from(`\n<!-- version ${label} -->\n`)]),
    };
    const stamp = shellStamp(swSource, (f) => files[f] || readFromDisk(f));
    return { stamp, files, sw: Buffer.from(swSource.replace(`'${stamp1}'`, `'${stamp}'`)) };
  };
  // Publish it: all of it, or only its sw.js and style sheet while the page itself has not reached the server yet.
  const publish = (v, { half = false } = {}) => {
    site.published.set('/sw.js', v.sw);
    site.published.set('/css/app.css', v.files['css/app.css']);
    if (!half) site.published.set('/index.html', v.files['index.html']);
    return v.stamp;
  };
  const setIsWhole = (stamp) => until(() => sp.evaluate(async ([name, n]) => (await caches.has(name)) && (await (await caches.open(name)).keys()).length === n, [`golf-gps-${stamp}`, shell.length]));
  // The app is closed and opened again.
  const openAgain = async () => { await sp.evaluate(() => sessionStorage.clear()); await sp.reload(); await homeUp(); };
  // A new version arrives, the phone takes it, and the page the golfer is looking at is not reloaded.
  const arrivesAndLeavesThePageAlone = async (stamp) => {
    await sp.evaluate(() => { window.sameVisit = true; navigator.serviceWorker.addEventListener('controllerchange', () => { window.tookOver = true; }); });
    await lookForUpdate();
    await sp.waitForFunction(() => window.tookOver === true, null, { timeout: 15000 }); // times out if the page was reloaded
    await onlySetIs(stamp);
    await sp.waitForTimeout(300);
    assert.equal(await sp.evaluate(() => window.sameVisit), true, 'the page was reloaded');
  };

  // A new version is published, but only part of it has reached the server the phone asks: sw.js announces the
  // new stamp and the new style sheet is there, but the page is still the old one. The phone must not take a mixed set.
  const two = version('two');
  assert.notEqual(two.stamp, stamp1);
  publish(two, { half: true });
  await lookForUpdate();
  assert.deepEqual(await stores(), { [`golf-gps-${stamp1}`]: shell.length, 'golf-gps-holes': 1, 'another-site': 1 });
  await sp.reload();
  await homeUp();
  assert.doesNotMatch(await css(), /version two/, 'the new style sheet is in use although the rest of its version has not arrived');
  ok('a half-published version is not taken: the phone keeps the complete set it has');

  // The rest arrives. Now the phone takes the new set whole, and the home screen reloads itself onto it.
  publish(two);
  await sp.evaluate(() => { window.beforeUpdate = true; });
  await lookForUpdate().catch(() => {}); // the page reloads under it
  await sp.waitForFunction(() => !window.beforeUpdate && /Which tees today/.test(document.querySelector('#home')?.innerText || ''), null, { timeout: 15000 });
  assert.match(await css(), /version two/);
  await onlySetIs(two.stamp);
  ok('a complete new version is taken up as a set, and the home screen reloads itself onto it');

  // For some minutes after a publish GitHub can hand out the old and the new by turns, so versions can arrive one
  // after another. The home screen reloads itself once in an opening, not again and again.
  await arrivesAndLeavesThePageAlone(publish(version('two again')));
  ok('the home screen reloads itself at most once each time the app is opened');

  // A phone that has the app but not the course map yet. A new version lands in the seconds while Start round is fetching the map.
  await sp.evaluate(() => { localStorage.setItem('test:no-course-map', '1'); localStorage.removeItem('golfgps:shapes:redwood-canyon'); });
  await openAgain();
  let sendTheMap;
  const mapHeld = new Promise((r) => { sendTheMap = r; });
  await sp.route('https://overpass-api.de/**', async (route) => {
    await mapHeld;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(makeFixture()) });
  });
  await sp.click('[data-act="start"]');
  await sp.waitForFunction(() => /Getting the course map|Downloading the course map/.test(document.querySelector('#home').innerText));
  await arrivesAndLeavesThePageAlone(publish(version('three')));
  sendTheMap();
  await sp.waitForFunction(() => !document.querySelector('#play').hidden && document.querySelector('.marker .num')?.innerText === '1');
  ok('a new version that arrives while Start round is fetching the course map does not cut it off');

  // Another arrives during the round.
  await sp.evaluate(() => sessionStorage.clear());
  await arrivesAndLeavesThePageAlone(publish(version('four')));
  assert.equal(await sp.evaluate(() => !document.querySelector('#play').hidden && document.querySelector('.marker .num')?.innerText), '1');
  assert.doesNotMatch(await sp.evaluate(() => [...document.styleSheets].map((x) => [...x.cssRules].map((r) => r.cssText).join('')).join('')), /version four/);
  await openAgain();
  assert.match(await css(), /version four/);
  ok('a new version that arrives during a round is fetched but the round is left alone; the next opening uses it');

  await sp.click('[data-act="settings"]');
  await sp.waitForFunction(() => !document.querySelector('#sheet').hidden);
  const five = version('five');
  await arrivesAndLeavesThePageAlone(publish(five));
  assert.equal(await sp.evaluate(() => !document.querySelector('#sheet').hidden), true);
  ok('a new version that arrives while a sheet is open does not close it');

  // The phone clears the set to make room. With a signal the app still opens, and saves the set again.
  await sp.evaluate((name) => caches.delete(name), `golf-gps-${five.stamp}`);
  await openAgain();
  await setIsWhole(five.stamp);
  assert.match(await css(), /version five/);
  ok('if the phone clears the app\'s files, it still opens with a signal and saves them again');

  // One file of the set has gone missing (a write cut short, say). Opening with a signal makes the set whole again.
  await sp.evaluate(async (name) => { await (await caches.open(name)).delete('js/geo.js'); }, `golf-gps-${five.stamp}`);
  assert.equal((await stores())[`golf-gps-${five.stamp}`], shell.length - 1);
  await openAgain();
  await setIsWhole(five.stamp);
  await c.setOffline(true);
  await openTime(2500);
  await c.setOffline(false);
  ok('a set with a file missing is made whole the next time the app is opened with a signal');

  // Some other address in the app's folder is opened. The set is whole, so nothing of the app is fetched again.
  const shellPaths = new Set(shell.map((f) => '/' + (f === './' ? 'index.html' : f)));
  site.asked.length = 0;
  await sp.goto('http://127.0.0.1:8765/no-such-page');
  await sp.waitForTimeout(700);
  assert.deepEqual(site.asked.filter((p) => shellPaths.has(p)), [], 'the app\'s files were fetched again');
  await sp.goto('http://127.0.0.1:8765/');
  await homeUp();
  ok('opening some other address in the folder does not fetch the whole app again');

  // The check to run after publishing: does what the address hands out match the stamp it announces?
  const liveCheck = () => new Promise((res) => execFile(process.execPath, [path.join(ROOT, 'tests/stamp.mjs'), '--live', 'http://127.0.0.1:8765/'], (err, out, errOut) => res({ code: err ? err.code : 0, said: out + errOut })));
  let checked = await liveCheck();
  assert.equal(checked.code, 0, checked.said);
  assert.match(checked.said, new RegExp(`${five.stamp}.*matches`));
  site.published.set('/css/app.css', Buffer.from('/* a file that is not the one the stamp was made from */'));
  checked = await liveCheck();
  assert.equal(checked.code, 1, checked.said);
  assert.match(checked.said, /does not match/);
  site.published.set('/css/app.css', five.files['css/app.css']);
  ok('the after-publishing check tells a published version that matches its stamp from one that does not');

  // Suppose the phone's store itself stops answering. With a signal the app must still open, from the network.
  // (The same sw.js, with a few lines in front that let this check make the store fail.)
  const breakable = `{ const open = caches.open.bind(caches); let broken = false; caches.open = (n) => (broken ? Promise.reject(new Error('the store is broken')) : open(n)); self.addEventListener('message', (e) => { if (e.data === 'break the store') broken = true; }); }\n`;
  site.published.set('/sw.js', Buffer.concat([Buffer.from(breakable), five.sw]));
  await sp.evaluate(() => sessionStorage.clear());
  await lookForUpdate().catch(() => {}); // the home screen reloads under it
  await until(() => sp.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return !r.installing && !r.waiting && r.active?.state === 'activated' && !!navigator.serviceWorker.controller; }));
  await homeUp();
  await sp.evaluate(() => navigator.serviceWorker.controller.postMessage('break the store'));
  await sp.waitForTimeout(300);
  await sp.reload();
  await homeUp();
  assert.match(await css(), /version five/);
  ok('if the phone\'s store gives an error, the app still opens with a signal');
  site.published.clear();
  site.maxAge = 0;
  await c.close();
}

await browser.close();
server.close();
console.log(results.map((r) => 'PASS  ' + r).join('\n'));
if (problems.length) { console.log('\nPage problems:\n' + problems.join('\n')); process.exit(1); }
console.log(`\n${results.length} checks passed, no page errors; ${naipRequests} photo, ${shadeRequests} shading and ${slopeRequests} slope tiles served.`);
