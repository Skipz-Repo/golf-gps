// Drives the real app in headless Chrome at iPhone size with a mocked GPS
// position, stand-in photo tiles and the made-up three-hole fixture, then
// checks the numbers on screen. Run: node tests/browser.check.mjs

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { makeFixture, along1, right1, PIC1, PIC2, PIC4, PIC4_MARK, PIC_BASE, MARKS, markPoint, OUT_POND } from './fixture.mjs';
import { toPicture } from '../js/holemaps.js';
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
  const dot = centroid(png, '#2f8cff'), yellow = centroid(png, '#ffd43b');
  return frame(dot, { along, right: 0 }, { x: yellow.x - 4.33 * 2, y: yellow.y + 15 * 2 }, { along: 376, right: 0 });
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
ok('home shows the course, the three tees and that the map is not downloaded');
ok('hole maps: the two real pictures are saved by themselves; a web page pretending to be a picture is not counted');

await page.click('[data-act="pickTee"][data-id="white"]');
assert.equal(await page.getAttribute('[data-act="pickTee"][data-id="white"]', 'aria-pressed'), 'true');
await page.click('[data-act="pickTee"][data-id="blue"]');

// Starting a round fetches the course map on the way in.
await page.click('[data-act="start"]');
await page.waitForFunction(() => document.querySelector('#yard .pin .num')?.innerText === '164'); // 150 m
assert.match(decodeURIComponent(overpassBody), /around:1500,37\.7261,-122\.082/);
assert.deepEqual(await page.locator('#yard .fb .num').allInnerTexts(), ['151', '177']);   // front 138 m, back 162 m
assert.match(await text('#note'), /Measured from you, GPS within 4 yd/);
assert.equal(await text('.marker .num'), '1');
assert.match(await flat('#top'), /Par 4 Yards 411 Handicap 1/i);
assert.match(await flat('#chips'), /Bunker left 137 \/ 148/);
assert.doesNotMatch(await text('#chips'), /Creek/);      // already past it
await page.waitForTimeout(3200); // let the 'downloaded' notice clear before the picture
assert.ok(naipRequests > 4, 'California photo tiles were requested by default for this course');
assert.equal(tileRequests, 0, 'the old 2 m photos are no longer the default here');
assert.ok(shadeRequests > 2, 'terrain shading tiles were requested');
assert.match(await text('#tools'), /Terrain: shading/i);
await page.click('[data-act="layer"]');
assert.match(await text('#tools'), /Terrain: slope/i);
await page.waitForTimeout(400);
assert.ok(slopeRequests > 2, 'slope colour tiles were requested after switching');
await shot('2b-slope-layer');
await page.click('[data-act="layer"]');
assert.match(await text('#tools'), /Terrain: off/i);
await page.click('[data-act="layer"]');
assert.match(await text('#tools'), /Terrain: shading/i);
await shot('2-hole-live');
ok('start round downloads the map; live yardages 151 / 164 / 177 from 150 m out; bunker 137/148; creek behind is dropped');

// The picture is where the ground is: find the app's own GPS dot and flag in a screenshot,
// work out where each mark in the picture must appear, and look for it there.
{
  const png = await grab();
  const dot = centroid(png, '#2f8cff'), flagYellow = centroid(png, '#ffd43b');
  const flag = { x: flagYellow.x - 4.33 * 2, y: flagYellow.y + 15 * 2 }; // the base of the pole
  const perM = Math.hypot(flag.x - dot.x, flag.y - dot.y) / 150;
  const ux = (flag.x - dot.x) / (150 * perM), uy = (flag.y - dot.y) / (150 * perM);
  for (const m of MARKS) {
    const a = m.along - 226;
    const want = { x: dot.x + perM * (a * ux - m.right * uy), y: dot.y + perM * (a * uy + m.right * ux) };
    const got = centroid(png, m.colour);
    assert.ok(Math.hypot(got.x - want.x, got.y - want.y) <= 4, `${m.colour} mark is at ${got.x.toFixed(1)}, ${got.y.toFixed(1)}; expected ${want.x.toFixed(1)}, ${want.y.toFixed(1)}`);
  }
}
ok('the hole picture sits where the ground is: both marks land within 2 px, on the correct sides');

await page.click('[data-act="menu"]'); await shot('2c-menu');
await page.click('#sheet [data-act="courseMap"]');
assert.match(await text('#sheet'), /3 holes, 2 greens, 2 bunkers, 2 ponds/);
assert.match(await text('#sheet'), /Missing holes: 4, 5/);
await page.click('#sheet [data-act="closeSheet"]');
ok('course map report says what was found and what is missing');

await page.mouse.click(150, 300);
await page.waitForSelector('[data-act="clearMeasure"]');
await shot('3-measure');
await page.click('[data-act="clearMeasure"]');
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
    };
  }, PIC1);
  await probe.close();
  assert.ok(asked.wide > 4 && asked.close > 0, `photo squares are fetched for bare ground: ${JSON.stringify(asked)}`);
  assert.ok(asked.widePanels < asked.wide, `none are fetched for ground behind the panels: ${JSON.stringify(asked)}`);
  assert.ok(asked.wideAround > 0, `they are still fetched around a picture that does not fill the map: ${JSON.stringify(asked)}`);
  assert.equal(asked.closeCovered, 0, `none are fetched where the picture fills the map: ${JSON.stringify(asked)}`);
}
ok('no photo is fetched for ground the hole picture covers or the panels hide; it still is around a picture');

// Score the hole: par 4, tap 5, fairway hit, default 2 putts.
await page.click('[data-act="score"]');
await page.click('[data-act="pick"][data-f="strokes"][data-v="5"]');
await page.click('[data-act="fairway"][data-v="hit"]');
await shot('6-score');
await page.click('[data-act="saveScore"]');
await page.waitForFunction(() => document.querySelector('.marker .num')?.innerText === '2');
assert.match(await flat('#top .run'), /\+1 thru 1/i);
assert.match(await flat('#top'), /Par 4 Yards 366 Handicap 7/i);
assert.match(await text('#credit'), /USDA NAIP 2022, via CDFW/);   // hole 2 has no usable picture, so it is the old map
assert.doesNotMatch(await text('#credit'), /Hole pictures/);
await page.waitForTimeout(300);
await shot('7-hole-2');
ok('scoring: 5 on a par 4 shows +1 thru 1 and moves to hole 2');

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
assert.notEqual(await text('#yard .pin .num'), '–');
// Hole 4 is not in the fixture at all.
await page.click('[data-act="next"]');
await page.waitForFunction(() => document.querySelector('.marker .num')?.innerText === '4');
assert.equal(await text('#yard .pin .num'), '–');
assert.match(await text('#banner'), /No map for this hole yet/);
const mark4 = await seen(PIC4_MARK);
assert.ok(Math.abs(mark4.x - 390) <= 40, `an unmapped hole is framed on its picture: the mark at its middle is at x ${mark4.x.toFixed(0)} of 780`);
await shot('9-hole-without-map');
ok('a hole with no map says so instead of showing wrong numbers');
ok('a hole with a picture but no map is framed on the picture, ready to place the tee and green on it');

// Place tee and green by hand on hole 4, then yardages appear.
await page.click('[data-act="menu"]');
await page.click('#sheet [data-act="editHole"]');
await page.click('[data-act="editTool"][data-tool="tee"]');
await page.mouse.click(180, 540);
await page.click('[data-act="editTool"][data-tool="green"]');
await page.mouse.click(180, 300);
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
assert.match(await text('#note'), /Measured from the tee/);
assert.equal(await text('#yard .pin .num'), '411');      // 376 m: the full hole

// From the tee the whole hole is on screen, pond included. Places are found from the picture's two marks.
const fromMarks = (png) => frame(centroid(png, MARKS[0].colour), MARKS[0], centroid(png, MARKS[1].colour), MARKS[1]);
{
  await seen(MARKS[0].colour);
  const png = await grab(), at = fromMarks(png);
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
}
await page.click('[data-act="placeMe"]');
await page.mouse.click(170, 480);
assert.match(await text('#note'), /Measured from your marker/);
await page.waitForTimeout(300);
await shot('11-preview-mode');
ok('preview mode: from the tee reads 411, then follows a hand-placed marker');

// Everything survives a reload; starting over an open round needs a second tap.
// Cut the network for hole 1's picture first: on the fresh page it can only come from the phone's own store.
// And make the list of pictures take 6 seconds, as on one bar of signal: the saved picture must not wait for it.
let blocked = 0;
await page.route('**/courses/test/holes/hole-01.png*', (route) => { blocked++; route.abort(); });
indexDelay = 6000;
const reloaded = Date.now();
await page.reload();
await page.waitForSelector('[data-act="resume"]');
assert.match(await text('#home'), /Resume round, hole 1/i);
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
await page.click('[data-act="menu"]');
await page.click('#sheet [data-act="scorecard"]');
assert.match(await flat('#sheet'), /\+1 thru 1/i);
await page.click('#sheet [data-act="finish"]');
await page.waitForSelector('[data-act="viewRound"]');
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
  await c.setOffline(false);
  ok(`with no signal the app opens from the phone in ${none} ms`);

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
