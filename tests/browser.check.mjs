// Drives the real app in headless Chrome at iPhone size with a mocked GPS
// position, stand-in photo tiles and the made-up three-hole fixture, then
// checks the numbers on screen. Run: node tests/browser.check.mjs

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { makeFixture, along1 } from './fixture.mjs';

const require = createRequire(import.meta.url);
const TOOLS = '/opt/npm-tools/node_modules/';
const { chromium } = await import(TOOLS + 'playwright/index.mjs');
const sharp = require(TOOLS + 'sharp');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'tests', 'shots');
fs.mkdirSync(OUT, { recursive: true });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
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

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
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
await page.waitForTimeout(300);
await shot('1-home');
ok('home shows the course, the three tees and that the map is not downloaded');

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

await page.click('[data-act="menu"]'); await shot('2c-menu');
await page.click('#sheet [data-act="courseMap"]');
assert.match(await text('#sheet'), /3 holes, 2 greens, 1 bunkers, 1 ponds/);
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

// Score the hole: par 4, tap 5, fairway hit, default 2 putts.
await page.click('[data-act="score"]');
await page.click('[data-act="pick"][data-f="strokes"][data-v="5"]');
await page.click('[data-act="fairway"][data-v="hit"]');
await shot('6-score');
await page.click('[data-act="saveScore"]');
await page.waitForFunction(() => document.querySelector('.marker .num')?.innerText === '2');
assert.match(await flat('#top .run'), /\+1 thru 1/i);
assert.match(await flat('#top'), /Par 4 Yards 366 Handicap 7/i);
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
await shot('9-hole-without-map');
ok('a hole with no map says so instead of showing wrong numbers');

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
await page.click('[data-act="placeMe"]');
await page.mouse.click(170, 480);
assert.match(await text('#note'), /Measured from your marker/);
await page.waitForTimeout(300);
await shot('11-preview-mode');
ok('preview mode: from the tee reads 411, then follows a hand-placed marker');

// Everything survives a reload; starting over an open round needs a second tap.
await page.reload();
await page.waitForSelector('[data-act="resume"]');
assert.match(await text('#home'), /Resume round, hole 1/i);
assert.match(await text('#home'), /Includes your edits/);
await page.click('[data-act="start"]');
assert.match(await text('[data-act="start"]'), /Tap again to end the round in progress/i);
await page.click('[data-act="resume"]');
await page.click('[data-act="menu"]');
await page.click('#sheet [data-act="scorecard"]');
assert.match(await flat('#sheet'), /\+1 thru 1/i);
await page.click('#sheet [data-act="finish"]');
await page.waitForSelector('[data-act="viewRound"]');
await page.waitForTimeout(2800);
await shot('12-home-after-round');
ok('round, course map and edits survive a reload; ending a round in progress asks twice; finishing files it');

await browser.close();
server.close();
console.log(results.map((r) => 'PASS  ' + r).join('\n'));
if (problems.length) { console.log('\nPage problems:\n' + problems.join('\n')); process.exit(1); }
console.log(`\n${results.length} checks passed, no page errors; ${naipRequests} photo, ${shadeRequests} shading and ${slopeRequests} slope tiles served.`);
