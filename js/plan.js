// The guide line: a suggested way to play the hole, as a spot for each shot the golfer cannot yet
// reach the green with. It follows the hole's mapped route round its corners, puts a spot where each
// shot would finish, and keeps every spot clear of water and sand. A golfer may move a spot: those
// stay where they were put, and the rest are worked out around them. No screen code here.
// All distances are metres.

import { distance, bearing, destination, distanceToPath, pathLength, alongPath, pointInRing } from './geo.js';
import { teePoint, greenCenter } from './course.js';

const REACH = 20;       // a green the shot would finish this close to is in reach: no lay-up in front of it
const STRETCH = 1.35;   // a spot the golfer placed themselves is one shot up to this much beyond their usual distance
const CORNER = 10;      // a corner of the route this close to either end of a shot is not gone round
const LEAVE_LEAST = 55; // a shot that would leave less than this to the green (about 60 yards: a half shot) ...
const LEAVE = 73;       // ... is played shorter, to leave this (about 80 yards: a full wedge)
const SHORTEST = 40;    // no spot for a shot shorter than this
const CLEAR = 14;       // a spot is kept this far (about 15 yards) from water and sand
const ON_SPOT = 15;     // a golfer this close to a spot has reached it
const MOST = 5;         // never more spots than this on a hole
const OFF_TEE = 60;     // the next shot is the tee shot until the golfer is this far down the hole

// The hole's route: tee, the corners mapped between, green.
const routeOf = (hole) => [teePoint(hole), ...(hole?.line || []).slice(1, -1), greenCenter(hole)].filter(Boolean);

// The point `metres` along `path`, and the way the path is heading there.
function pointAlong(path, metres) {
  let left = metres;
  for (let i = 0; i < path.length - 1; i++) {
    const d = distance(path[i], path[i + 1]);
    if (left <= d || i === path.length - 2) { const b = bearing(path[i], path[i + 1]); return { at: destination(path[i], b, left), heading: b }; }
    left -= d;
  }
  return { at: path[path.length - 1], heading: 0 };
}

// The way from `from` to `target`: straight, unless corners of the hole's route lie between the two.
function wayTo(hole, from, target) {
  const route = routeOf(hole);
  if (route.length < 3) return [from, target];
  const a = alongPath(from, route), b = alongPath(target, route);
  const corners = [];
  for (let i = 1, run = 0; i < route.length - 1; i++) {
    run += distance(route[i - 1], route[i]);
    if (run > a + CORNER && run < b - CORNER) corners.push(route[i]);
  }
  return [from, ...corners, target];
}

// How far `p` is from the nearest water or sand on the hole: 0 when it is in one.
function hazardGap(p, hole) {
  let gap = Infinity;
  for (const z of hole.hazards || []) {
    if (!z.pts?.length) continue;
    if (z.shape === 'ring') gap = Math.min(gap, pointInRing(p, z.pts) ? 0 : distanceToPath(p, [...z.pts, z.pts[0]]));
    else if (z.shape === 'line') gap = Math.min(gap, distanceToPath(p, z.pts));
    else gap = Math.min(gap, distance(p, z.pts[0]));
  }
  return gap;
}

// A spot in the clear: where it was put if that is clear of water and sand, or else the nearest place that is,
// looking back along the shot (a lay-up) and a little to either side. Never further on: that is more club.
const TRIES = [];
for (let back = 0; back <= 40; back += 5) for (const side of [0, -6, 6, -12, 12, -18, 18]) TRIES.push({ back, side, cost: back + 1.5 * Math.abs(side) });
TRIES.sort((a, b) => a.cost - b.cost);
function inTheClear(spot, heading, hole) {
  for (const t of TRIES) {
    const p = destination(destination(spot, heading + 180, t.back), heading + 90, t.side);
    if (hazardGap(p, hole) >= CLEAR) return p;
  }
  return spot;
}

// Spots for the shots it takes to get from `from` to within one shot of `target`: the first shot is `first`
// metres, the others `next`. On the way to the green the last one leaves a full shot rather than a half one.
function spotsTo(hole, from, target, first, next, toGreen) {
  const out = [];
  let at = from, shot = first;
  while (out.length < MOST) {
    const way = wayTo(hole, at, target), left = pathLength(way);
    if (left <= (toGreen ? shot + REACH : shot * STRETCH)) break;
    let go = shot;
    if (toGreen && left - go < LEAVE_LEAST) go = left - LEAVE;
    if (go < SHORTEST) break;
    const p = pointAlong(way, go);
    at = inTheClear(p.at, p.heading, hole);
    out.push(at);
    shot = next;
  }
  return out;
}

// A spot the golfer has reached, or gone past: they stand on it, or are no further from the green than it is.
const passed = (spot, from, green) => distance(from, spot) < ON_SPOT || distance(from, green) <= distance(spot, green);

// Is a spot still ahead of a golfer at `from`?
export const ahead = (spot, from, green) => !passed(spot, from, green);

// Is the golfer's next shot the tee shot? Until they are 60 m down the hole it is, wherever they stand: a tee
// box can lie well behind the mapped tee point, and a golfer who has just moved on to the hole may still be on
// the green before. With no position the hole is shown from the tee.
export function onTee(hole, me) {
  if (!me) return true;
  if (!teePoint(hole)) return false;
  const route = routeOf(hole);
  return route.length > 1 && alongPath(me, route) < OFF_TEE;
}

// What a golfer typed into one of the two distance boxes, as metres. `perMetre` is how many of the unit shown
// make a metre (1 for metres). Kept between 50 and 400 of that unit, as the boxes say; anything that is not a
// distance gives null, and the old one stays.
export function typedShot(text, perMetre = 1) {
  const v = Number(String(text).trim() || NaN);
  return v > 0 ? Math.max(50, Math.min(400, v)) / perMetre : null;
}

// The line from `from` to the green. `tee` and `fairway` are how far the golfer hits from the tee and from the
// grass; `onTee` says which the next shot is. `custom` are spots the golfer has moved, in the order played.
// Returns the spots in the order played, and for each whether it is one of the golfer's own.
export function lineFor(hole, from, { onTee = false, tee, fairway, custom = [], par = 4 } = {}) {
  const green = greenCenter(hole);
  if (!hole || !from || !green || !(tee > 0) || !(fairway > 0)) return { spots: [], fixed: [] };
  if (par <= 3) return { spots: [], fixed: [] }; // a par 3 is played at the flag: a straight line
  const spots = [], fixed = [];
  let at = from, shot = onTee ? tee : fairway;
  for (const target of [...custom.filter((c) => !passed(c, from, green)), green]) {
    if (spots.length >= MOST) break;
    for (const p of spotsTo(hole, at, target, shot, fairway, target === green)) { spots.push(p); fixed.push(false); shot = fairway; }
    if (target !== green) { spots.push(target); fixed.push(true); at = target; shot = fairway; }
  }
  return { spots, fixed };
}

// For each spot: how long the shot to it is, and how far it leaves to the middle of the green.
export function legs(from, spots, green) {
  return spots.map((s, i) => ({ shot: distance(i ? spots[i - 1] : from, s), leaves: distance(s, green) }));
}

// The golfer's own spots, put in the order they are played (furthest from the green first). One left on the
// green is taken out: that is how a spot is got rid of.
export function tidy(custom, hole) {
  const green = greenCenter(hole);
  if (!green) return [];
  const ring = hole.green?.ring?.length ? hole.green.ring : null;
  const onGreen = (p) => (ring ? pointInRing(p, ring) : distance(p, green) <= (hole.green?.radius || 12));
  return custom.filter((p) => !onGreen(p)).sort((a, b) => distance(b, green) - distance(a, green));
}
