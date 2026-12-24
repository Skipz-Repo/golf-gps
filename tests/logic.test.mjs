import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import * as geo from '../js/geo.js';
import { greenYardages, hazardsInPlay, frameHole, holeBearing } from '../js/course.js';
import { parseOverpass, overpassQuery } from '../js/osm.js';
import { newRound, totals, gir, shotLengths, clubStats, formatToPar } from '../js/score.js';
import { makeFixture, T1, G1, T2, G2, G3, BRG1, LEN1, LEN2, along1, left1 } from './fixture.mjs';
import { shellList, shellStamp, stampIn, readFromDisk, checkStamp } from './stamp.mjs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { toPicture, fromPicture, inPicture, allInPicture, localInPicture, keepRecent, canSave, saveBlocked, savedCount, saveAll, pictureUrl } from '../js/holemaps.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} expected ${b} ±${tol}, got ${a}`);

test('distance: one degree of latitude is about 111.2 km', () => {
  near(geo.distance({ lat: 37, lon: -122 }, { lat: 38, lon: -122 }), 111195, 30);
});

test('destination and distance agree, bearing round-trips', () => {
  const p = geo.destination(T1, 73, 250);
  near(geo.distance(T1, p), 250, 0.01);
  near(geo.bearing(T1, p), 73, 0.01);
  near(geo.angleDiff(geo.bearing(T1, geo.destination(T1, 0, 100)), 0), 0, 0.01);
  near(geo.bearing(T1, geo.destination(T1, 90, 100)), 90, 0.01);
});

test('yards conversion', () => {
  near(geo.toYards(375.8), 411, 0.1);
  near(geo.fromYards(150), 137.16, 0.01);
});

test('local frame round-trips and matches great-circle distance over a hole', () => {
  const p = geo.destination(T1, 200, 400);
  const q = geo.toLocal(T1, p);
  near(Math.hypot(q.x, q.y), 400, 0.05);
  const back = geo.fromLocal(T1, q);
  near(geo.distance(p, back), 0, 0.001);
});

test('centroid and point-in-ring on a square', () => {
  const c = { lat: 37.7, lon: -122.08 };
  const sq = [45, 135, 225, 315].map((b) => geo.destination(c, b, 50));
  near(geo.distance(geo.centroid(sq), c), 0, 0.05);
  assert.equal(geo.pointInRing(c, sq), true);
  assert.equal(geo.pointInRing(geo.destination(c, 0, 80), sq), false);
});

test('mercator round-trips', () => {
  const m = geo.mercator(T1, 17);
  const p = geo.unmercator(m.x, m.y, 17);
  near(geo.distance(T1, p), 0, 0.001);
});

test('distance to a path', () => {
  const path = [T1, along1(100), along1(200)];
  near(geo.distanceToPath(left1(150, 30), path), 30, 0.05);
  near(geo.distanceToPath(along1(260), path), 60, 0.05);
});

test('overpass query names the centre and radius', () => {
  const q = overpassQuery({ lat: 37.7261, lon: -122.082 }, 1500);
  assert.match(q, /around:1500,37\.7261,-122\.082/);
  assert.match(q, /"golf"/);
  assert.match(q, /out geom/);
});

const parsed = parseOverpass(makeFixture(), { center: along1(180), expectedHoles: 3 });
const hole = (n) => parsed.holes.find((h) => h.n === n);

test('import: finds the three holes and ignores the far-away course', () => {
  assert.deepEqual(parsed.holes.map((h) => h.n), [1, 2, 3]);
  assert.equal(parsed.report.courseName, 'Test Canyon Golf Course');
  assert.deepEqual(parsed.report.missingHoles, []);
  assert.deepEqual(parsed.report.duplicates, []);
  near(geo.distance(hole(1).tee, T1), 0, 0.01, 'hole 1 tee');
});

test('import: matches greens, flips a backwards hole, flags a missing green', () => {
  near(geo.distance(hole(1).green.center, G1), 0, 0.2, 'green 1 centre');
  assert.ok(hole(1).green.ring.length >= 20);
  near(geo.distance(hole(2).tee, T2), 0, 0.01, 'hole 2 tee after flip');
  near(geo.distance(hole(2).green.center, G2), 0, 0.2, 'green 2 centre');
  assert.equal(hole(3).green.approx, true);
  near(geo.distance(hole(3).green.center, G3), 0, 0.01);
  assert.deepEqual(parsed.report.missingGreens, [3]);
  assert.equal(parsed.report.greens, 2);
});

test('import: hazards land on the right hole', () => {
  const types = (n) => hole(n).hazards.map((h) => h.type).sort();
  assert.deepEqual(types(1), ['bunker', 'bunker', 'creek', 'water', 'water']); // one bunker and one pond of these reach off the edge of the hole's picture
  assert.equal(hole(1).hazards.find((h) => h.type === 'creek').name, 'San Leandro Creek');
  assert.equal(hole(1).fairways.length, 1);
  assert.equal(hole(1).teeBoxes.length, 1);
  assert.equal(hole(3).hazards.filter((h) => h.type === 'bunker').length, 0);
});

test('green yardages from the tee: centre, front and back', () => {
  const y = greenYardages(T1, hole(1));
  near(y.center, LEN1, 0.3, 'centre');
  near(y.front, LEN1 - 12, 0.4, 'front');
  near(y.back, LEN1 + 12, 0.4, 'back');
  assert.equal(y.onGreen, false);
});

test('green yardages follow the golfer: from the side the depth is still 24 m', () => {
  const side = geo.destination(G1, BRG1 + 90, 80);
  const y = greenYardages(side, hole(1));
  near(y.center, 80, 0.2);
  near(y.back - y.front, 24, 0.6);
});

test('green yardages: standing on the green', () => {
  const y = greenYardages(geo.destination(G1, 20, 5), hole(1));
  assert.equal(y.onGreen, true);
  near(y.center, 5, 0.05);
});

test('green yardages: unmapped green uses a default circle', () => {
  const y = greenYardages(geo.destination(G3, 170, 100), hole(3));
  near(y.center, 100, 0.1);
  near(y.front, 89, 0.4);
  near(y.back, 111, 0.4);
});

test('hazards from the tee: pond right, creek crossing, bunker left, nearest first', () => {
  const hz = hazardsInPlay(T1, hole(1));
  assert.deepEqual(hz.map((h) => h.type), ['water', 'creek', 'bunker']);
  const [pond, creek, bunker] = hz;
  assert.equal(pond.side, 'R');
  assert.ok(pond.reach > 133 && pond.reach < 150, `pond reach ${pond.reach}`);
  assert.equal(creek.side, 'X');
  near(creek.reach, 230, 0.6, 'creek reach');
  assert.equal(creek.runs, false);
  assert.equal(bunker.side, 'L');
  near(bunker.reach, 350.3, 1.5, 'bunker reach');
  near(bunker.carry, 360.4, 1.5, 'bunker carry');
});

test('hazards behind the golfer drop out', () => {
  const hz = hazardsInPlay(along1(250), hole(1));
  assert.deepEqual(hz.map((h) => h.type), ['bunker']);
  near(hz[0].reach, 100.5, 1.5);
});

test('a creek running along the hole is reported as running, on its side', () => {
  const h = {
    n: 9, line: [T1, G1], tee: T1, green: { center: G1, radius: 10 },
    hazards: [{ id: 'c', type: 'creek', name: 'Creek', shape: 'line', pts: [left1(60, 25), left1(300, 25)] }],
  };
  const [c] = hazardsInPlay(T1, h);
  assert.equal(c.side, 'L');
  assert.equal(c.runs, true);
  near(c.reach, Math.hypot(60, 25), 1);
});

test('framing: whole hole when far away, golfer-to-green when on the hole', () => {
  const far = frameHole(hole(1), geo.destination(T1, 180, 5000));
  near(far.span, LEN1, 0.5);
  near(far.bearing, BRG1, 0.5);
  assert.equal(far.following, false);
  const on = frameHole(hole(1), along1(226));
  near(on.span, 150, 0.5);
  assert.equal(on.following, true);
  near(holeBearing(hole(2)), 170, 0.5);
  near(geo.distance(hole(2).tee, hole(2).green.center), LEN2, 0.5);
});

const course = { id: 't', name: 'Test', par: [4, 4, 3, 5, 3, 4, 3, 4, 5, 4, 4, 5, 3, 4, 4, 3, 4, 5] };

test('scoring: totals, to par, fairways, greens in regulation', () => {
  const r = newRound(course, 'blue', 1);
  Object.assign(r.holes[0], { strokes: 5, putts: 2, fairway: 'hit' });   // par 4, missed green
  Object.assign(r.holes[1], { strokes: 4, putts: 2, fairway: 'left' });  // par 4, GIR
  Object.assign(r.holes[2], { strokes: 2, putts: 1, fairway: 'hit' });   // par 3, GIR; fairway ignored
  Object.assign(r.holes[9], { strokes: 6, putts: 3, penalties: 1 });     // par 4
  const t = totals(r, course);
  assert.equal(t.played, 4);
  assert.equal(t.strokes, 17);
  assert.equal(t.toPar, 2);
  assert.equal(t.out, 11);
  assert.equal(t.in, 6);
  assert.equal(t.putts, 8);
  assert.equal(t.penalties, 1);
  assert.deepEqual(t.fir, { hit: 1, of: 2 });
  assert.deepEqual(t.gir, { hit: 2, of: 4 });
  assert.equal(gir({ strokes: 4, putts: null }, 4), null);
  assert.equal(formatToPar(0), 'E');
  assert.equal(formatToPar(3), '+3');
  assert.equal(formatToPar(-2), '-2');
});

test('shots: lengths between marks, last one to the green once scored', () => {
  const rec = { strokes: null, putts: null, shots: [{ ...T1, club: 'Dr' }, { ...along1(220), club: '7i' }] };
  let L = shotLengths(rec, G1);
  near(L[0].metres, 220, 0.05);
  assert.equal(L[1].metres, null);
  rec.strokes = 4;
  L = shotLengths(rec, G1);
  near(L[1].metres, LEN1 - 220, 0.05);
  assert.equal(L[1].toGreen, true);
});

test('club averages use mark-to-mark shots only', () => {
  const mk = (d) => ({ strokes: 4, putts: 2, shots: [{ ...T1, club: 'Dr' }, { ...along1(d), club: '8i' }] });
  const rounds = [{ holes: [mk(200), mk(240)] }];
  const s = clubStats(rounds);
  assert.equal(s.length, 1);
  assert.equal(s[0].club, 'Dr');
  near(s[0].avg, 220, 0.05);
  near(s[0].max, 240, 0.05);
  assert.equal(s[0].n, 2);
});

// ---------- hole maps ----------

// Width and height from a JPEG's own header (the first start-of-frame segment).
function jpegSize(buf) {
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) throw new Error('not a JPEG segment at ' + i);
    const marker = buf[i + 1], len = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
    }
    i += 2 + len;
  }
  throw new Error('no size found');
}

test('hole maps index: 18 holes, every picture is there and is the size it says', () => {
  const dir = new URL('../courses/', import.meta.url);
  const index = JSON.parse(fs.readFileSync(new URL('redwood-canyon.holemaps.json', dir)));
  assert.deepEqual(index.holes.map((h) => h.n), Array.from({ length: 18 }, (_, i) => i + 1));
  // each picture carries its own version, so redrawing one hole does not make phones fetch the others again
  assert.ok(index.holes.every((h) => /^[0-9a-f]{8}$/.test(h.v)), 'every picture has a version of its own');
  assert.ok(new Set(index.holes.map((h) => h.v)).size === 18, 'and they differ');
  let bytes = 0;
  for (const h of index.holes) {
    const buf = fs.readFileSync(new URL(index.folder + h.file, dir));
    bytes += buf.length;
    assert.deepEqual(jpegSize(buf), { w: h.w, h: h.h }, `hole ${h.n}`);
    assert.equal(h.mpp, 0.125);
    near(geo.distance(h.centre, { lat: 37.7261, lon: -122.082 }), 0, 2000, `hole ${h.n} is at the course`);
  }
  assert.ok(bytes < 12e6, `all 18 are ${(bytes / 1e6).toFixed(1)} MB`);
  const card = JSON.parse(fs.readFileSync(new URL('redwood-canyon.scorecard.json', dir)));
  assert.equal(card.holeMaps, 'redwood-canyon.holemaps.json');
});

const PIC = { n: 1, file: 'x.jpg', w: 800, h: 3200, centre: along1(180), up: BRG1, mpp: 0.125 };

test('picture geometry: centre is the middle, "up" is up, right is right', () => {
  near(toPicture(PIC, PIC.centre).x, 400, 0.01); near(toPicture(PIC, PIC.centre).y, 1600, 0.01);
  const ahead = toPicture(PIC, geo.destination(PIC.centre, BRG1, 100));      // 100 m = 800 px
  near(ahead.x, 400, 2); near(ahead.y, 800, 2);
  const right = toPicture(PIC, geo.destination(PIC.centre, BRG1 + 90, 25));  // 25 m = 200 px
  near(right.x, 600, 2); near(right.y, 1600, 2);
});

test('picture geometry: there and back', () => {
  const p = fromPicture(PIC, 123.4, 2900.5), q = toPicture(PIC, p);
  near(q.x, 123.4, 0.01); near(q.y, 2900.5, 0.01);
});

test('picture geometry: inside, outside, and shapes that straddle the edge', () => {
  assert.equal(inPicture(PIC, PIC.centre), true);
  assert.equal(inPicture(PIC, geo.destination(PIC.centre, BRG1, 205)), false);          // 5 m past the top edge
  assert.equal(inPicture(PIC, geo.destination(PIC.centre, BRG1, 195), 80), false);      // within the 80 px inset
  const ring = [0, 120, 240].map((b) => geo.destination(geo.destination(PIC.centre, BRG1, 198), b, 6));
  assert.equal(allInPicture(PIC, ring), false);                                         // a bunker half off the picture is still drawn
  assert.equal(allInPicture(PIC, [PIC.centre, geo.destination(PIC.centre, 40, 20)]), true);
  assert.equal(allInPicture(PIC, []), false);
});

test('picture geometry: a map point given from the picture centre is known to be under it or not', () => {
  assert.equal(localInPicture(PIC, 19, 0, 0), true);
  assert.equal(localInPicture(PIC, 19, 3000, 0), false);
  assert.equal(localInPicture(PIC, 19, 0, 0, 500), false);   // the inset is wider than half the picture
});

test('opened pictures: only the most recently used are kept, and each one let go is handed back to be released', () => {
  const kept = new Map(), dropped = [];
  const use = (k) => keepRecent(kept, k, 'picture ' + k, 2, (v, key) => dropped.push([key, v]));
  use('a'); use('b');
  assert.deepEqual([...kept.keys()], ['a', 'b']);
  assert.deepEqual(dropped, []);
  use('a');                                   // used again: now the newest, nothing let go
  assert.deepEqual([...kept.keys()], ['b', 'a']);
  use('c');                                   // a third: the one used longest ago goes
  assert.deepEqual([...kept.keys()], ['a', 'c']);
  assert.deepEqual(dropped, [['b', 'picture b']]);
});

test('clipToBox: the part of a shape that lies inside a box', () => {
  const area = (p) => Math.abs(p.reduce((a, q, i) => a + q[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * q[1], 0)) / 2;
  const square = [[0, 0], [10, 0], [10, 10], [0, 10]];
  assert.deepEqual(geo.clipToBox(square, 20, 20, 30, 30), []);            // nowhere near it
  near(area(geo.clipToBox(square, -5, -5, 15, 15)), 100, 1e-9);           // all of it
  near(area(geo.clipToBox(square, 5, 5, 30, 30)), 25, 1e-9);              // one corner of it
  const diamond = [[5, -5], [15, 5], [5, 15], [-5, 5]];
  near(area(geo.clipToBox(diamond, -5, -5, 5, 15)), 100, 1e-9);           // the left half of a tilted square
});

// Where the drawing scripts themselves (render_holes.py, plan()) put the mapped tee and the
// middle of the green in two real pictures. Printed by those scripts on 2026-12-23.
const PIC7 = { n: 7, file: 'hole-07.jpg', w: 905, h: 1821, centre: { lat: 37.73354937, lon: -122.08127 }, up: 194.73, mpp: 0.125 };
const PIC12 = { n: 12, file: 'hole-12.jpg', w: 1789, h: 4067, centre: { lat: 37.72872503, lon: -122.08844443 }, up: 293.7, mpp: 0.125 };
const REAL_CASES = [
  { name: 'hole 7 tee', pic: PIC7, p: { lat: 37.7342961, lon: -122.0810287 }, x: 457.22, y: 1596.86 },
  { name: 'hole 7 green', pic: PIC7, p: { lat: 37.73297111636953, lon: -122.08146915917182 }, x: 457.22, y: 376.79 },
  { name: 'hole 12 tee', pic: PIC12, p: { lat: 37.7278558, lon: -122.0861213 }, x: 843.4, y: 3842.95 },
  { name: 'hole 12 green', pic: PIC12, p: { lat: 37.729427789947344, lon: -122.09064905167695 }, x: 843.4, y: 360.06 },
];

test('picture geometry agrees with the drawing scripts on the real course', () => {
  for (const c of REAL_CASES) {
    const q = toPicture(c.pic, c.p);
    near(q.x, c.x, 0.6, c.name + ' x'); near(q.y, c.y, 0.6, c.name + ' y');
  }
});

// Node has no picture store, which is exactly the case of a phone that does not allow saving.
test('hole pictures where the phone does not allow saving: nothing throws, nothing is counted', async () => {
  const index = { version: 't', folder: 'x/', credit: '', holes: [PIC] };
  assert.equal(canSave(), false);
  assert.equal(saveBlocked(), true);
  assert.equal(await savedCount(index), 0);
  let calls = 0;
  assert.equal(await saveAll(index, () => { calls++; }), 0);
  assert.equal(calls, 0);
  assert.equal(pictureUrl(index, PIC), 'courses/x/x.jpg?v=t');
});

// ---------- the app's own files, kept on the phone as one set ----------

test('offline set: the stamp in sw.js matches the files, so phones are told when any of them changes', () => {
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.equal(stampIn(sw), shellStamp(sw, readFromDisk), 'a file in the offline set changed: run  node tests/stamp.mjs');
});

test('offline set: every file the app is made of is in it, and every file in it exists', () => {
  const root = new URL('../', import.meta.url);
  const list = shellList(fs.readFileSync(new URL('sw.js', root), 'utf8'));
  const inFolder = (dir, end) => fs.readdirSync(new URL(dir + '/', root)).filter((f) => f.endsWith(end)).map((f) => `${dir}/${f}`);
  const needed = ['./', 'index.html', 'manifest.webmanifest', ...inFolder('js', '.js'), ...inFolder('css', '.css'), ...inFolder('fonts', '.woff'), ...inFolder('courses', '.scorecard.json')];
  for (const f of needed) assert.ok(list.includes(f), `${f} is missing from the SHELL list in sw.js, so it would not be there with no signal`);
  for (const f of list) assert.ok(fs.existsSync(new URL(f === './' ? 'index.html' : f, root)), `${f} is listed in sw.js but does not exist`);
  // the list of hole pictures is looked after by the page itself (js/holemaps.js), not kept in this set
  assert.ok(!list.some((f) => f.endsWith('.holemaps.json')));
});

test('stamp tool: tells a set of files that matches its stamp from one that does not', () => {
  const read = (f) => readFromDisk(f);
  assert.equal(checkStamp(read).ok, true);
  const changed = checkStamp((f) => (f === 'js/geo.js' ? Buffer.from('// changed after stamping') : read(f)));
  assert.equal(changed.ok, false);
  assert.notEqual(changed.worked, changed.carried);
  assert.equal(checkStamp((f) => (f === 'sw.js' ? Buffer.from('const SHELL = [];') : read(f))).ok, false, 'an sw.js with no stamp is not a match');
});

test('stamp tool: also works when the folder is reached through a link', () => {
  const link = path.join(os.tmpdir(), `golf-gps-link-${process.pid}`);
  fs.symlinkSync(fileURLToPath(new URL('../', import.meta.url)), link);
  try {
    const said = execFileSync(process.execPath, [path.join(link, 'tests', 'stamp.mjs'), '--check'], { encoding: 'utf8' });
    assert.match(said, /is stamped [0-9a-f]{12}, which matches/);
  } finally { fs.unlinkSync(link); }
});
