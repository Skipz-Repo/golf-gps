import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import * as geo from '../js/geo.js';
import { greenYardages, hazardsInPlay, frameHole, holeBearing, circleRing } from '../js/course.js';
import * as plan from '../js/plan.js';
import * as store from '../js/store.js';
import { parseOverpass, overpassQuery } from '../js/osm.js';
import { newRound, totals, gir, shotLengths, clubStats, formatToPar } from '../js/score.js';
import { makeFixture, T1, G1, T2, G2, G3, BRG1, LEN1, LEN2, along1, left1, right1, madeUpGreen } from './fixture.mjs';
import * as greens from '../js/greens.js';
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

test('labels on the map: one that would be cut by the edge, or lie under a card or the menu button, is moved until it is whole', () => {
  const box = (x, y, w = 60, h = 26) => ({ x, y, w, h });   // its middle and its size
  // A map 390 across and 844 down: the menu button top left; down the right from 292 across, the yardage card (to 258
  // down) and the buttons (from 574 down), with open map between the two.
  const room = { left: 0, right: 390 };
  const over = { menu: { x: 34, y: 32, w: 48, h: 48 }, cards: [{ x: 336, y: 133, w: 88, h: 250 }, { x: 336, y: 705, w: 88, h: 262 }] };
  assert.deepEqual(geo.keepIn(box(150, 300), room, over), box(150, 300), 'a label with room round it stays on its hazard');
  assert.equal(geo.keepIn(box(-8, 300), room, over).x, 36, 'half off the left edge: moved in, 6 px clear of the edge');
  assert.deepEqual(geo.keepIn(box(320, 200), room, over), box(256, 200), 'under the yardage card: moved left of it, 6 px clear, and level with its hazard');
  assert.deepEqual(geo.keepIn(box(320, 700), room, over), box(256, 700), 'under the buttons: the same');
  assert.deepEqual(geo.keepIn(box(320, 270), room, over), box(256, 270), 'within 6 px of the foot of the card: moved clear of it too');
  assert.deepEqual(geo.keepIn(box(320, 400), room, over), box(320, 400), 'level with the open map between the card and the buttons: left on its hazard');
  assert.deepEqual(geo.keepIn(box(400, 400), room, over), box(354, 400), 'there, half off the right edge: moved in, 6 px clear of the edge');
  assert.deepEqual(geo.keepIn(box(40, 40), room, over), box(40, 75), 'on the menu button: moved down, 6 px clear of it, and not across (the flag is often beside the button)');
  assert.deepEqual(geo.keepIn(box(-8, 50), room, over), box(36, 75), 'off the edge and level with the menu button: brought in, then moved below the button');
  assert.deepEqual(geo.keepIn(box(40, 80), room, over), box(40, 80), 'just below the menu button: left where it is');
  assert.deepEqual(geo.keepIn(box(40, 40), room), box(40, 40), 'with nothing to keep off, only the edges count');
});

test('labels on the map: one that would lie on a nearer hazard\'s label is left out', () => {
  const box = (x, y, w = 60, h = 26) => ({ x, y, w, h });   // its middle and its size
  assert.deepEqual(geo.apart([box(100, 100), box(130, 110), box(100, 140), box(300, 100)]), [0, 2, 3]);
  assert.deepEqual(geo.apart([box(0, 0), box(59, 0), box(61, 0)], 0), [0, 2], 'touching is allowed, overlapping is not');
  assert.deepEqual(geo.apart([box(0, 0), box(61, 0)]), [0], 'by default labels keep 4 px apart');
  assert.deepEqual(geo.apart([]), []);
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
  assert.deepEqual(types(2), ['bunker', 'bunker', 'creek', 'water']);   // its own pair of bunkers, side by side; the creek and hole 1's pond reach it too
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
  near(far.span, LEN1 + 8 + 12 + 6, 0.5);   // 8 m behind the tee, and 6 m beyond the back of the 12 m green
  near(far.bearing, BRG1, 0.5);
  assert.equal(far.following, false);
  const on = frameHole(hole(1), along1(226));
  near(on.span, 150 + 8 + 12 + 6, 0.5);
  assert.equal(on.following, true);
  near(geo.distance(on.center, along1(226 + 75 + 5)), 0, 0.5, 'the middle of the view sits between the two ends of that stretch');
  near(geo.distance(frameHole(hole(3), geo.destination(G3, 170, 100)).center, geo.destination(G3, 170, 50 - 5)), 0, 0.5, 'a green with no outline is taken as 12 m to its back edge');
  near(holeBearing(hole(2)), 170, 0.5);
  near(geo.distance(hole(2).tee, hole(2).green.center), LEN2, 0.5);
});

// Hole 1 with its route bent: a corner 60 m right of the straight line, 190 m out. No hazards, so nothing moves a spot.
const dogleg = () => ({ ...hole(1), hazards: [], line: [T1, right1(190, 60), G1] });

test('framing: a hole that bends is centred on its route, with the corner in view', () => {
  const straight = frameHole(hole(1), null), bent = frameHole(dogleg(), null);
  near(straight.wide, 45, 0.01, 'a straight hole asks for the 45 m across it always did:');
  near(bent.wide, 60 + 30, 0.5, 'the corner 60 m right of the line, and 15 m beside it either way:');
  near(geo.distance(bent.center, geo.destination(straight.center, BRG1 + 90, 30)), 0, 0.5, 'the middle of the view moves half-way towards the corner:');
  near(bent.span, straight.span, 0.01); near(bent.bearing, BRG1, 0.5);
  const past = frameHole(dogleg(), along1(300));
  near(past.wide, 45, 0.01, 'past the corner:');
  near(geo.distance(past.center, frameHole(hole(1), along1(300)).center), 0, 0.5, 'past the corner the view is back on the line to the green');
});

const HIT = { onTee: true, tee: 210, fairway: 170 };   // metres

test('guide line: a spot where the tee shot lands when the green is out of reach, and none when it is in reach', () => {
  const { spots, fixed } = plan.lineFor(hole(1), T1, HIT);
  assert.equal(spots.length, 1);
  assert.deepEqual(fixed, [false]);
  near(geo.distance(spots[0], along1(210)), 0, 1, 'the tee shot, 210 m down the hole:');
  const [leg] = plan.legs(T1, spots, G1);
  near(leg.shot, 210, 1); near(leg.leaves, LEN1 - 210, 1);
  assert.equal(plan.lineFor(hole(3), hole(3).tee, HIT).spots.length, 0, 'a par 3 in reach needs no spot');
  assert.equal(plan.lineFor(hole(1), along1(250), { ...HIT, onTee: false }).spots.length, 0, '126 m out, the green is the next shot');
  assert.equal(plan.lineFor(hole(1), along1(120), { ...HIT, onTee: false }).spots.length, 1, 'off the tee the next shot is a fairway shot: 256 m is too far for 170');
});

test('guide line: a spot for every shot, and the last one leaves a full wedge, not a half shot', () => {
  const { spots } = plan.lineFor({ ...hole(1), hazards: [] }, T1, { onTee: true, tee: 140, fairway: 100 });
  assert.equal(spots.length, 3);
  near(geo.distance(spots[0], along1(140)), 0, 1); near(geo.distance(spots[1], along1(240)), 0, 1);
  near(geo.distance(spots[2], G1), 73, 1, '100 more would leave 36 m: the last spot is pulled back to leave about 80 yards:');
  const l = plan.legs(T1, spots, G1);
  near(l[1].shot, 100, 1); near(l[2].shot, 63, 1); near(l[2].leaves, 73, 1);
});

test('guide line: a par 3 is always a straight line to the flag, however short the golfer hits', () => {
  const short = { onTee: true, tee: 100, fairway: 100 };
  assert.ok(plan.lineFor(hole(1), T1, { ...short, par: 4 }).spots.length >= 2, 'on a par 4 a short hitter gets a spot for each shot');
  assert.deepEqual(plan.lineFor(hole(1), T1, { ...short, par: 3, custom: [along1(150)] }), { spots: [], fixed: [] });
});

test('guide line: a green the next shot would finish within 20 m of is in reach, so there is no lay-up in front of it', () => {
  const two = plan.lineFor(hole(1), T1, { onTee: true, tee: 201, fairway: 165 });   // 220 and 180 yards on a 411-yard hole: 11 yards short
  assert.equal(two.spots.length, 1, 'the second shot goes at the green');
  assert.equal(plan.lineFor(hole(1), T1, { onTee: true, tee: 201, fairway: 150 }).spots.length, 2, '25 m short is not in reach');
});

test('guide line: a spot keeps clear of water and sand: short of a creek it cannot clear by much, or to one side of a bunker', () => {
  const at = (tee) => geo.distance(T1, plan.lineFor(hole(1), T1, { ...HIT, tee }).spots[0]);   // hole 1's creek crosses 230 m out
  near(at(228), 213, 1, 'a shot that would stop 2 m short of the creek is laid up 15 m further back:');
  near(at(240), 215, 1, 'a shot that would clear the creek by only 10 m is laid up short of it:');
  near(at(262), 262, 1, 'a shot that clears it by 32 m is left alone:');
  const sand = { ...hole(1), hazards: [{ type: 'bunker', shape: 'ring', pts: circleRing(right1(210, 8), 5) }] };
  near(geo.distance(plan.lineFor(sand, T1, HIT).spots[0], left1(210, 12)), 0, 1, 'beside a bunker the spot moves 12 m to the open side rather than 20 m back:');
});

test('guide line: it follows the bend of the hole', () => {
  const { spots } = plan.lineFor(dogleg(), T1, { onTee: true, tee: 150, fairway: 170 });
  assert.equal(spots.length, 2);
  near(geo.distance(spots[0], right1(143.1, 45.2)), 0, 1.5, 'the tee shot heads for the corner, not the flag:');
  near(geo.distance(spots[1], right1(305, 22.9)), 0, 1.5, 'the second goes round the corner:');
  assert.equal(plan.lineFor(dogleg(), along1(300), { ...HIT, onTee: false }).spots.length, 0);
});

test('guide line: a spot the golfer has moved stays put, with spots worked out up to it and after it', () => {
  const mine = left1(200, 15);
  const one = plan.lineFor(hole(1), T1, { ...HIT, custom: [mine] });
  assert.deepEqual(one.fixed, [true]);
  near(geo.distance(one.spots[0], mine), 0, 0.01);
  const far = plan.lineFor(hole(1), T1, { onTee: true, tee: 100, fairway: 100, custom: [along1(330)] });
  assert.deepEqual(far.fixed, [false, false, true], 'a moved spot far out of reach gets a spot for each shot on the way to it');
  near(geo.distance(far.spots[0], along1(100)), 0, 1); near(geo.distance(far.spots[1], along1(200)), 0, 1); near(geo.distance(far.spots[2], along1(330)), 0, 0.01);
  const long = plan.lineFor(hole(1), T1, { ...HIT, custom: [along1(250)] });
  assert.deepEqual(long.fixed, [true], 'a spot the golfer put 40 m past their usual tee shot is still their tee shot: no spot is added before it');
  assert.equal(plan.ahead(along1(250), along1(100), G1), true);
  assert.equal(plan.ahead(along1(250), along1(260), G1), false, 'a spot behind the golfer is not ahead of them');
  const walked = plan.lineFor(hole(1), along1(250), { ...HIT, onTee: false, custom: [along1(200)] });
  assert.equal(walked.spots.length, 0, 'a moved spot the golfer has walked past is dropped');
  assert.ok(!plan.lineFor(hole(1), along1(192), { ...HIT, onTee: false, custom: [along1(200)] }).fixed.includes(true), 'and so is one the golfer is standing on');
});

test('guide line: moved spots are kept in the order they are played, and one dropped on the green is taken out', () => {
  const a = along1(150), b = along1(280);
  assert.deepEqual(plan.tidy([b, a], hole(1)), [a, b]);
  assert.deepEqual(plan.tidy([a, geo.destination(G1, 40, 9), b], hole(1)), [a, b], 'the green is 12 m across: a spot 9 m from the flag is on it');
  assert.deepEqual(plan.tidy([geo.destination(G3, 0, 10)], hole(3)), [], 'a green with no outline is taken as 12 m');
});

test('hazards along the guide line: the pond beside the straight line drops out, and the one beside the line played comes in', () => {
  const straight = hazardsInPlay(T1, hole(1));
  const ponds = (list) => list.filter((z) => z.type === 'water').map((z) => z.side).join('');
  assert.equal(ponds(straight), 'R', 'on the straight line: the pond 30 m right at 150 m, and not the one whose edge is 42 m left');
  const bent = hazardsInPlay(T1, hole(1), { via: [left1(150, 30)] });
  assert.equal(ponds(bent), 'L', 'played 30 m to the left: the pond on the left, and not the one on the right');
  const creek = bent.find((z) => z.type === 'creek');
  assert.equal(creek.side, 'X');
  near(creek.reach, Math.hypot(230, 19.4), 3, 'the creek is measured from the golfer to where the second shot crosses it:');
  assert.deepEqual(hazardsInPlay(T1, hole(1), { via: [] }), straight, 'with no spots it is the list it always was');
});

// A straight 400 m hole with a creek that runs up its right-hand side, 20 m from the line.
const beside = () => {
  const green = along1(400);
  return { n: 9, line: [T1, green], tee: T1, green: { center: green, radius: 10 },
    hazards: [{ id: 'c', type: 'creek', name: 'Creek', shape: 'line', pts: [right1(60, 20), right1(340, 20)] }] };
};

test('hazards along the guide line: a creek the line crosses twice is given at both crossings, the nearer first', () => {
  // The golfer has moved the first spot 45 m right, over the creek: the tee shot crosses it 79.5 m up the hole,
  // and the second shot crosses it again on the way back to the green, 302 m up.
  const creeks = hazardsInPlay(T1, beside(), { via: [right1(178.875, 45)] });
  assert.deepEqual(creeks.map((z) => z.type + z.side), ['creekX', 'creekX']);
  near(creeks[0].reach, Math.hypot(79.5, 20), 1.5, 'the carry over the creek on the tee shot:');
  near(creeks[0].carry, creeks[0].reach, 0.01);
  near(geo.distance(creeks[0].reachPoint, right1(79.5, 20)), 0, 1.5, 'and that is where its label goes:');
  near(creeks[1].reach, geo.distance(T1, right1(301.72, 20)), 1.5, 'and where the second shot meets it again:');
  // Standing on the spot, only the crossing still ahead is left.
  const later = hazardsInPlay(right1(178.875, 45), beside());
  assert.equal(later.length, 1);
  near(later[0].reach, geo.distance(right1(178.875, 45), right1(301.72, 20)), 1.5, 'from the spot:');
});

test('hazards: a creek that weaves over the line and back within 25 m is one entry, from where it is first met to where it is cleared', () => {
  const h = { ...beside(), hazards: [{ id: 'c', type: 'creek', name: 'Creek', shape: 'line', pts: [left1(140, 10), right1(150, 10), right1(155, 10), left1(165, 10)] }] };
  const [creek, ...more] = hazardsInPlay(T1, h);
  assert.equal(more.length, 0);
  assert.equal(creek.side, 'X');
  near(creek.reach, 145, 1, 'first met:'); near(creek.carry, 160, 1, 'cleared:');
});

test('hazards along the guide line: a bunker just past a spot is still ahead on the line', () => {
  const spot = along1(200);
  const h = { ...beside(), hazards: [{ id: 'b', type: 'bunker', shape: 'ring', pts: circleRing(right1(206, 3), 2) }] };
  const [bunker] = hazardsInPlay(T1, h, { via: [spot] });
  assert.ok(bunker, 'six metres past the first spot is 206 m along the line, not 6 m: it is in play');
  near(bunker.reach, 204, 1.5);
});

test('guide line: the next shot is the tee shot until the golfer is 60 m down the hole, however far behind the tee marker they stand', () => {
  const h = dogleg();
  assert.equal(plan.onTee(h, null), true, 'no position: the hole is shown from the tee');
  assert.equal(plan.onTee(h, T1), true);
  assert.equal(plan.onTee(h, geo.destination(T1, BRG1 + 180, 68)), true, 'on a tee box 68 m behind the mapped tee point');
  assert.equal(plan.onTee(h, geo.destination(T1, BRG1 + 90, 90)), true, 'still on the green before, 90 m to the side of the tee');
  assert.equal(plan.onTee(h, right1(50, 16)), true, '52 m down the first leg');
  assert.equal(plan.onTee(h, right1(95, 30)), false, '100 m down the first leg, the tee shot has been played');
  assert.equal(plan.onTee(h, along1(300)), false);
  assert.equal(plan.onTee({ ...h, tee: null, line: [] }, along1(10)), false, 'a hole with no tee mapped has no tee shot');
});

test('guide line: a spot just behind the golfer, or one they have all but reached, is not ahead of them', () => {
  const me = along1(150);
  assert.equal(plan.ahead(along1(140), me, G1), false, '10 m behind');
  assert.equal(plan.ahead(along1(130), me, G1), false, '20 m behind');
  assert.equal(plan.ahead(along1(125), me, G1), false, '25 m behind');
  assert.equal(plan.ahead(along1(160), me, G1), false, '10 m in front is reached');
  assert.equal(plan.ahead(along1(170), me, G1), true, '20 m in front');
});

test('guide line: no spot for a shot of under 40 m', () => {
  const short = { onTee: false, tee: 60, fairway: 60 };
  // 100 m out with a 60 m shot: 60 would leave 40, a half shot; leaving a full wedge (73 m) would be a 27 m shot.
  assert.equal(plan.lineFor({ ...hole(1), hazards: [] }, along1(LEN1 - 100), short).spots.length, 0);
  assert.equal(plan.lineFor({ ...hole(1), hazards: [] }, along1(LEN1 - 120), short).spots.length, 1, 'from 120 m it is a 47 m shot: that one is drawn');
});

test('guide line: the two distances typed in Settings are kept between 50 and 400 of the unit shown, as the boxes say', () => {
  const yd = geo.YARDS_PER_METRE;
  near(plan.typedShot('220', yd), 201.168, 0.01, '220 yards in metres:');
  near(plan.typedShot('220', 1), 220, 0.01);
  near(plan.typedShot('9999', yd), 400 / yd, 0.01, 'no more than 400 yards:');
  near(plan.typedShot('12.7', yd), 50 / yd, 0.01, 'no less than 50 yards:');
  near(plan.typedShot('9999', 1), 400, 0.01); near(plan.typedShot('3', 1), 50, 0.01);
  for (const junk of ['', '0', '-5', 'abc', 'NaN']) assert.equal(plan.typedShot(junk, yd), null, `"${junk}" is not a distance: the old one stays`);
});

test('guide line: moved lines read back from the phone are only ever lists of places', () => {
  const a = { lat: 37.7280048, lon: -122.0807979 };
  assert.deepEqual(store.cleanLines({ 1: [a], 9: [a, a] }), { 1: [a], 9: [a, a] });
  for (const junk of [null, 'x', 7, [], [a]]) assert.deepEqual(store.cleanLines(junk), {}, `${JSON.stringify(junk)} is not a set of lines`);
  assert.deepEqual(store.cleanLines({ 9: 'x', 10: [null], 11: [{ lat: 'a', lon: 2 }], 12: [a, { lat: 1 }], 13: [] }), { 12: [a] }, 'anything that is not a place is left out, and a hole left with none is dropped');
});

test('framing: a corner counts for less over the last 40 m before the golfer reaches it', () => {
  const h = dogleg(), corner = right1(190, 60), leg = geo.distance(T1, corner);
  const me = geo.destination(T1, geo.bearing(T1, corner), leg - 20);   // on the route, 20 m short of the corner
  const plain = frameHole({ ...h, line: [T1, G1] }, me), bent = frameHole(h, me);
  const off = 20 * Math.sin((Math.abs(geo.angleDiff(geo.bearing(me, corner), geo.bearing(me, G1))) * Math.PI) / 180);   // how far the corner lies off the line to the flag
  near(geo.distance(bent.center, plain.center), off / 4, 0.3, 'half-way there it counts for half, and the view moves half of that:');
});

test('framing: beside the flag the map keeps the way the hole is played, and does not swing round to face the flag', () => {
  for (const side of [0, 90, 180, 270]) near(frameHole(hole(1), geo.destination(G1, side, 2)).bearing, BRG1, 0.5, `standing 2 m from the flag, on its ${side} side:`);
  near(frameHole(hole(1), geo.destination(G1, 90, 30)).bearing, 270, 1, '30 m to the east, the view still looks from the golfer to the green:');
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
    // 12.5 cm of ground a pixel as drawn; the largest holes are packed a little coarser, to stay within a size a phone is known to cope with
    assert.ok(h.mpp >= 0.125 && h.mpp <= 0.2, `hole ${h.n}: ${h.mpp} m a pixel`);
    assert.ok(h.w * h.h <= 8.05e6, `hole ${h.n} is ${(h.w * h.h / 1e6).toFixed(1)} million pixels`);
    // in the shape of a phone screen, so the picture fills it (the short holes are squarer: they also take in the ground round the green)
    assert.ok(h.h / h.w >= 1.25 && h.h / h.w <= 1.85 && h.w * h.mpp >= 185, `hole ${h.n} is ${(h.w * h.mpp).toFixed(0)} m wide and ${(h.h * h.mpp).toFixed(0)} m long`);
    near(geo.distance(h.centre, { lat: 37.7261, lon: -122.082 }), 0, 2000, `hole ${h.n} is at the course`);
  }
  assert.ok(bytes < 18e6, `all 18 are ${(bytes / 1e6).toFixed(1)} MB`);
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

// ---------- green slope maps ----------

const greensFile = () => JSON.parse(fs.readFileSync(new URL('../courses/redwood-canyon.greens.json', import.meta.url)));

test('green slopes file: 18 greens, each on its own hole, each with a full grid of values', () => {
  const dir = new URL('../courses/', import.meta.url);
  const data = greensFile();
  const index = JSON.parse(fs.readFileSync(new URL('redwood-canyon.holemaps.json', dir)));
  assert.deepEqual(data.greens.map((g) => g.n), Array.from({ length: 18 }, (_, i) => i + 1));
  assert.deepEqual(data.edges, greens.EDGES, 'the file and the app agree where one colour step ends and the next begins');
  assert.equal(data.cell, 1);
  for (const g of data.greens) {
    for (const k of ['z', 'sx', 'sy']) {
      assert.equal(g[k].length, g.cols * g.rows, `hole ${g.n}: ${k} fills the grid`);
      assert.ok(g[k].every(Number.isInteger), `hole ${g.n}: ${k} is whole numbers`);
    }
    const pic = index.holes.find((h) => h.n === g.n);
    assert.ok(inPicture(pic, { lat: g.lat, lon: g.lon }, 10), `green ${g.n} lies on hole ${g.n}'s picture`);
    near(geo.angleDiff(g.up, pic.up), 0, 0.2, `green ${g.n} is drawn the same way up as its hole`);
    assert.ok(g.ring.length >= 16 && g.ring.length % 2 === 0, `hole ${g.n}: an outline`);
    for (let i = 0; i < g.ring.length; i += 2) {
      const x = g.ring[i], y = g.ring[i + 1];
      // smoothing reads two cells either side of a spot, so the grid must reach well past the outline
      assert.ok(x - g.x0 >= 3 && g.x0 + g.cols - 1 - x >= 3 && g.y0 - y >= 3 && y - (g.y0 - g.rows + 1) >= 3, `hole ${g.n}: values reach 3 m past the outline`);
      const here = greens.at(g, x, y);
      assert.ok(here.pct < 40 && Math.abs(here.z) < 4, `hole ${g.n}: sane values at the edge (${here.pct.toFixed(1)}%, ${here.z.toFixed(2)} m)`);
    }
    assert.ok(g.fall > 0.2 && g.fall < 2.5, `hole ${g.n}: falls ${g.fall} m`);
    assert.match(greens.words(g, 'yd'), /^High [a-z ]+, low [a-z ]+: \d\.\d ft of fall\.$/);
  }
  assert.ok(fs.statSync(new URL('redwood-canyon.greens.json', dir)).size < 300e3);
  const card = JSON.parse(fs.readFileSync(new URL('redwood-canyon.scorecard.json', dir)));
  assert.equal(card.greens, 'redwood-canyon.greens.json');
  assert.equal(greens.greenFor(data, 9).n, 9);
  assert.equal(greens.greenFor(data, 19), null);
  assert.equal(greens.greenFor(null, 1), null);
});

test('green slopes: the app reads the file the way the survey sums meant it, at 655 spots worked out in full detail', () => {
  // tests/greens.probes.json is written by green_slopes.py from its 25 cm surface; the app only has one value a metre
  const spots = JSON.parse(fs.readFileSync(new URL('./greens.probes.json', import.meta.url)));
  const data = greensFile();
  // The file keeps slopes to a tenth of a per cent, so on ground that barely slopes the direction is the least exact.
  let count = 0, worstSlope = 0, worstTurn = 0, worstTurnSteeper = 0, worstZ = 0;
  const each = (pct, down) => [pct * Math.sin(down * Math.PI / 180), pct * Math.cos(down * Math.PI / 180)];
  for (const { n, spots: list } of spots) {
    const g = greens.greenFor(data, n);
    for (const s of list) {
      const here = greens.at(g, s.x, s.y), a = each(here.pct, here.down), b = each(s.pct, s.down);
      count++;
      worstSlope = Math.max(worstSlope, Math.hypot(a[0] - b[0], a[1] - b[1]));
      worstZ = Math.max(worstZ, Math.abs(here.z - s.z));
      if (s.pct >= 1) worstTurn = Math.max(worstTurn, Math.abs(geo.angleDiff(here.down, s.down)));
      if (s.pct >= 2) worstTurnSteeper = Math.max(worstTurnSteeper, Math.abs(geo.angleDiff(here.down, s.down)));
      assert.ok(greens.inside(g, s.x, s.y), `hole ${n}: the spot ${s.x}, ${s.y} is on the green`);
    }
  }
  assert.equal(count, 655);
  assert.ok(worstSlope <= 0.08, `the slope, each way, agrees within 0.08 of a per cent everywhere (worst ${worstSlope.toFixed(3)})`);
  assert.ok(worstTurn <= 3, `the way a ball rolls agrees within 3 degrees wherever it slopes 1% or more (worst ${worstTurn.toFixed(2)})`);
  assert.ok(worstTurnSteeper <= 1.5, `and within 1.5 degrees wherever it slopes 2% or more (worst ${worstTurnSteeper.toFixed(2)})`);
  assert.ok(worstZ <= 0.002, `height agrees within 2 mm (worst ${(worstZ * 1000).toFixed(1)} mm)`);
});

test('green slopes: on a made-up green that rises to the east, height, steepness and the way a ball rolls are right at any spot', () => {
  const g = madeUpGreen({ z: (x) => 0.025 * (x + 10), sx: () => 0.025 });
  for (const [x, y] of [[0, 0], [1.3, -2.7], [-5.5, 4.25], [6.9, 0.1]]) {
    const here = greens.at(g, x, y);
    near(here.z, 0.025 * (x + 10), 1e-9, 'height');
    near(here.sx, 0.025, 1e-9); near(here.sy, 0, 1e-9);
    near(here.pct, 2.5, 1e-9, 'steepness');
    near(here.down, 270, 1e-6, 'a ball rolls west');
  }
  near(greens.at(madeUpGreen({ sy: () => -0.03 }), 2, 2).down, 0, 1e-6, 'ground that falls to the north: a ball rolls north');
  near(greens.at(madeUpGreen({ sx: () => 0.01, sy: () => 0.01 }), 2, 2).down, 225, 1e-6, 'rising east and north: a ball rolls south-west');
  // a grid is rows from the north: a green that is high in the north must read high in the north
  const tilted = madeUpGreen({ z: (x, y) => 0.01 * (y + 10) });
  assert.ok(greens.at(tilted, 0, 5).z > greens.at(tilted, 0, -5).z + 0.09);
  assert.deepEqual([0, 0.99, 1, 1.99, 2, 3.5, 5.99, 6, 15].map(greens.slopeStep), [0, 0, 1, 1, 2, 3, 4, 5, 5]);
  assert.equal(greens.STEPS.length, 6);
  assert.equal(greens.inside(g, 0, 7.9), true); assert.equal(greens.inside(g, 0, 8.1), false); assert.equal(greens.inside(g, -5.6, 5.6), true); assert.equal(greens.inside(g, -5.8, 5.8), false);
});

test('green slopes: arrows stand 3 m apart as the hole is played, clear of the edge, point downhill, and are longer where it is steeper', () => {
  const g = madeUpGreen({ up: 30, sx: () => 0.025 });
  const list = greens.arrows(g);
  assert.equal(list.length, 16);
  const a = 30 * Math.PI / 180;
  for (const w of list) {
    const u = w.x * Math.sin(a) + w.y * Math.cos(a), v = w.x * Math.cos(a) - w.y * Math.sin(a);   // up the hole, and to the right
    for (const k of [u, v]) near(Math.abs((k / 1.5) % 2), 1, 1e-6, 'the middle of the green sits in the gap between four arrows');
    assert.ok(Math.hypot(w.x, w.y) <= 8 - 0.9, 'an arrow keeps 0.9 m clear of the edge');
    near(w.dx, -1, 1e-9); near(w.dy, 0, 1e-9);          // west: downhill
    near(w.len, 0.9 + 0.33 * 2.5, 1e-9);
    assert.equal(w.step, 2);
  }
  const steep = greens.arrows(madeUpGreen({ sy: () => 0.08 }));
  assert.ok(steep.length > 0 && steep.every((w) => w.len === 2.3 && w.step === 5 && Math.abs(w.dy + 1) < 1e-9), 'on steep ground: longest, pointing south');
  assert.deepEqual(greens.arrows(madeUpGreen({ sx: () => 0.004 })), [], 'no arrows where it is as good as flat');
});

test('green slopes: an arrow is drawn with its head at the downhill end', () => {
  const s = greens.arrowShape({ x: 0, y: 0, dx: -1, dy: 0, len: 2 });
  near(s.shaft[0][0], 1, 1e-9); near(s.shaft[0][1], 0, 1e-9);                  // the tail is uphill, to the east
  assert.ok(s.shaft[1][0] < 0 && s.shaft[1][0] > -1, 'the shaft stops inside the head');
  near(s.head[0][0], -1, 1e-9); near(s.head[0][1], 0, 1e-9);                   // the point is downhill, to the west
  for (const q of s.head.slice(1)) { near(q[0], -1 + 0.62, 1e-9); near(Math.abs(q[1]), 0.31, 1e-9); }
  assert.ok(s.width > 0.1 && s.width < 0.25);
});

test('green heights: the colours run from blue for the lowest ground, through green, to red for the highest', () => {
  const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
  assert.equal(greens.RAMP.length, 7);
  assert.equal(hex(greens.heightColour(0)), greens.RAMP[0]);
  assert.equal(hex(greens.heightColour(0.5)), greens.RAMP[3]);
  assert.equal(hex(greens.heightColour(1)), greens.RAMP[6]);
  assert.equal(hex(greens.heightColour(-3)), greens.RAMP[0], 'nothing is bluer than the lowest');
  assert.equal(hex(greens.heightColour(7)), greens.RAMP[6], 'nothing is redder than the highest');
  for (let t = 0; t <= 1.0001; t += 0.05) {
    const [r, g, b] = greens.heightColour(t);
    assert.ok([r, g, b].every((v) => Number.isInteger(v) && v >= 0 && v <= 255));
    if (t < 0.25) assert.ok(b > r + 80, `low ground is blue (${t.toFixed(2)}: ${r}, ${g}, ${b})`);
    if (t > 0.4 && t < 0.6) assert.ok(g > r && g > b, `the middle is green (${t.toFixed(2)}: ${r}, ${g}, ${b})`);
    if (t > 0.8) assert.ok(r > b + 80, `high ground is red or orange (${t.toFixed(2)}: ${r}, ${g}, ${b})`);
  }
});

test('green heights: lowest and highest are taken inside the outline only, not from the ground around the green', () => {
  // rising to the north-east: the corners of the square round the 8 m circle are lower and higher than anything on the green
  const span = greens.heights(madeUpGreen({ z: (x, y) => 0.025 * (x + y + 20) }));
  near(span.low, 0.025 * (20 - 8 * Math.SQRT2), 0.012, 'the lowest ground on the green (the square round it goes down to 0.1):');
  near(span.high, 0.025 * (20 + 8 * Math.SQRT2), 0.012, 'the highest ground on the green (the square round it goes up to 0.9):');
});

test('green heights: the painting has north at the top, low ground blue and high ground red, and a fine line every 5 cm of height', () => {
  const px = (art, x, y) => { const i = (Math.floor((art.top - y) * art.ppm) * art.w + Math.floor((x - art.left) * art.ppm)) * 4; return [...art.data.subarray(i, i + 4)]; };
  // rising 2.5% to the east from 0 at x = -10: inside the 8 m circle the ground runs from 5 cm up to 45 cm up
  const g = madeUpGreen({ z: (x) => 0.025 * (x + 10), sx: () => 0.025 });
  const span = greens.heights(g);
  near(span.low, 0.05, 0.008, 'the lowest ground inside the outline'); near(span.high, 0.45, 0.008, 'the highest ground inside the outline');
  const share = (z) => (z - span.low) / (span.high - span.low);
  const art = greens.paint(g, 8);
  assert.equal(art.data.length, art.w * art.h * 4);
  assert.ok(art.left <= -8 && art.left + art.w / art.ppm >= 8 && art.top >= 8 && art.top - art.h / art.ppm <= -8, 'the painting covers the whole green');
  const west = px(art, -7.56, 0.3), east = px(art, 7.56, 0.3), mid = px(art, 1.06, 0.3);
  assert.ok(west[2] > west[0] + 100, `the low west side is blue (${west})`);
  assert.ok(east[0] > east[2] + 100, `the high east side is red (${east})`);
  greens.heightColour(share(0.025 * 11.0625)).forEach((v, k) => near(mid[k], v, 3, 'between two lines the colour is the height colour and nothing else'));
  assert.equal(mid[3], 255);
  for (const x of [-6, -4, -2, 0, 2]) {   // 10, 15, 20, 25 and 30 cm up
    const on = px(art, x + 0.06, 0.3), plain = greens.heightColour(share(0.025 * (x + 10)));
    assert.ok(on[0] + on[1] + on[2] < plain[0] + plain[1] + plain[2] - 40, `a darker line where the ground is ${Math.round(2.5 * (x + 10))} cm up (${on.slice(0, 3)} against ${plain})`);
  }
  // a grid is rows from the north: ground that is high in the north is red at the top of the painting
  const tilted = greens.paint(madeUpGreen({ z: (x, y) => 0.01 * (y + 10), sy: () => 0.01 }), 8);
  const north = px(tilted, 0.3, 7.31), south = px(tilted, 0.3, -7.31);
  assert.ok(north[0] > north[2] + 100 && south[2] > south[0] + 100, `north ${north}, south ${south}`);
  // dead flat: one colour, the middle one, with no lines and nothing undefined
  const level = greens.paint(madeUpGreen(), 8);
  assert.deepEqual(px(level, 0.3, 0.3).slice(0, 3), greens.heightColour(0.5));
  assert.deepEqual(px(level, -5.3, 4.1), px(level, 0.3, 0.3));
});

test('green slopes: how much ground the Green view has to show, measured the way the hole is played', () => {
  const oval = [];
  for (let i = 0; i < 72; i++) oval.push(6 * Math.sin(i * Math.PI / 36), 10 * Math.cos(i * Math.PI / 36));   // 12 m east to west, 20 m north to south
  const north = greens.frame(madeUpGreen({ ring: oval, up: 0 }));
  near(north.deep, 20, 0.05); near(north.wide, 12, 0.05); near(north.x, 0, 0.01); near(north.y, 0, 0.01);
  const east = greens.frame(madeUpGreen({ ring: oval, up: 90 }));
  near(east.deep, 12, 0.05); near(east.wide, 20, 0.05);
  const off = [];
  for (let i = 0; i < 72; i++) off.push(2 + 5 * Math.sin(i * Math.PI / 36), -1 + 5 * Math.cos(i * Math.PI / 36));
  const f = greens.frame(madeUpGreen({ ring: off, up: 30 }));
  near(f.x, 2, 0.05); near(f.y, -1, 0.05); near(f.deep, 10, 0.05); near(f.wide, 10, 0.05);
  const centre = greens.place(madeUpGreen({ at: G1 }), 30, 40);
  near(geo.distance(G1, centre), 50, 0.01); near(geo.bearing(G1, centre), Math.atan2(30, 40) * 180 / Math.PI, 0.01);
});

test('green slopes: the green in plain words, in feet or in centimetres', () => {
  const g = madeUpGreen({ high: 'back left', low: 'front right', fall: 0.75, most: 2 });
  assert.equal(greens.words(g, 'yd'), 'High back left, low front right: 2.5 ft of fall.');
  assert.equal(greens.words(g, 'm'), 'High back left, low front right: 75 cm of fall.');
  assert.equal(greens.mostly(g), 'Mostly 2 to 3% slope.');
  assert.equal(greens.mostly(madeUpGreen({ most: 5 })), 'Mostly over 6% slope.');
});

// ---------- the app's own files, kept on the phone as one set ----------

test('offline set: the stamp in sw.js matches the files, so phones are told when any of them changes', () => {
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.equal(stampIn(sw), shellStamp(sw, readFromDisk), 'a file in the offline set changed: run  node tests/stamp.mjs');
});

test('offline set: every file the app is made of is in it, and every file in it exists', () => {
  const root = new URL('../', import.meta.url);
  const list = shellList(fs.readFileSync(new URL('sw.js', root), 'utf8'));
  const inFolder = (dir, end) => (fs.existsSync(new URL(dir + '/', root)) ? fs.readdirSync(new URL(dir + '/', root)) : []).filter((f) => f.endsWith(end)).map((f) => `${dir}/${f}`);
  const needed = ['./', 'index.html', 'manifest.webmanifest', ...inFolder('js', '.js'), ...inFolder('css', '.css'), ...inFolder('fonts', '.woff'), ...inFolder('courses', '.scorecard.json'), ...inFolder('courses', '.greens.json')];
  for (const f of needed) assert.ok(list.includes(f), `${f} is missing from the SHELL list in sw.js, so it would not be there with no signal`);
  for (const f of list) assert.ok(fs.existsSync(new URL(f === './' ? 'index.html' : f, root)), `${f} is listed in sw.js but does not exist`);
  // every font or picture the page itself asks for by name must be in the set too, or it is missing with no signal
  const page = fs.readFileSync(new URL('index.html', root), 'utf8') + fs.readFileSync(new URL('css/app.css', root), 'utf8');
  for (const m of page.matchAll(/(?:href|src)="((?:fonts|icons)\/[^"]+)"|url\("?\.\.\/((?:fonts|icons)\/[^")]+)/g)) assert.ok(list.includes(m[1] || m[2]), `${m[1] || m[2]} is asked for by the page but is not in the SHELL list`);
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
