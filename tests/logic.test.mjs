import test from 'node:test';
import assert from 'node:assert/strict';

import * as geo from '../js/geo.js';
import { greenYardages, hazardsInPlay, frameHole, holeBearing } from '../js/course.js';
import { parseOverpass, overpassQuery } from '../js/osm.js';
import { newRound, totals, gir, shotLengths, clubStats, formatToPar } from '../js/score.js';
import { makeFixture, T1, G1, T2, G2, G3, BRG1, LEN1, LEN2, along1, left1 } from './fixture.mjs';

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
  assert.deepEqual(types(1), ['bunker', 'creek', 'water']);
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
