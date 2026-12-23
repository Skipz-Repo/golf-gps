// Yardage logic for one hole. All distances returned in metres; the UI converts.
//
// Hole shape:
//   { n, line: [{lat,lon}...]   tee-to-green route
//     tee: {lat,lon}
//     green: { center, ring?, radius?, approx? }
//     hazards: [{ id, type: 'bunker'|'water'|'creek'|'ob'|'other', name,
//                 shape: 'ring'|'line'|'point', pts: [{lat,lon}...] }]
//     fairways: [ring...], teeBoxes: [ring...] }

import {
  distance, bearing, destination, pointInRing, densify, lineThroughRing, angleDiff,
} from './geo.js';

export function teePoint(hole) {
  return hole?.tee || hole?.line?.[0] || null;
}

export function greenCenter(hole) {
  return hole?.green?.center || hole?.line?.[hole.line.length - 1] || null;
}

export function holeBearing(hole) {
  const t = teePoint(hole), g = greenCenter(hole);
  return t && g ? bearing(t, g) : 0;
}

export function circleRing(center, radius, n = 28) {
  const ring = [];
  for (let i = 0; i < n; i++) ring.push(destination(center, (360 * i) / n, radius));
  return ring;
}

export function greenRing(hole) {
  const g = hole?.green;
  if (!g) return null;
  if (g.ring && g.ring.length >= 3) return g.ring;
  if (g.center && g.radius) return circleRing(g.center, g.radius);
  return null;
}

// Front, center and back of the green measured along the golfer's own line.
export function greenYardages(player, hole) {
  const c = greenCenter(hole);
  if (!player || !c) return null;
  const out = { center: distance(player, c), front: null, back: null, onGreen: false };
  const ring = greenRing(hole);
  if (!ring) return out;
  if (pointInRing(player, ring)) {
    out.onGreen = true;
    return out;
  }
  const hit = lineThroughRing(player, c, ring);
  if (hit) {
    out.front = hit.near;
    out.back = hit.far;
    out.frontPoint = hit.nearPoint;
    out.backPoint = hit.farPoint;
  }
  return out;
}

function samplePoints(h) {
  if (h.shape === 'ring') return densify(h.pts, 3, true);
  if (h.shape === 'line') return densify(h.pts, 3, false);
  return h.pts.slice(0, 1);
}

// Hazards between the golfer and the green, nearest first.
//   reach: distance to the nearest part in play
//   carry: distance to clear the farthest part in play
//   side:  'L' | 'R' | 'C' | 'X' (X = crosses the line of play)
//   runs:  true for a creek or edge that runs along the hole
export function hazardsInPlay(player, hole, opts = {}) {
  const target = greenCenter(hole);
  if (!player || !target || !hole.hazards) return [];
  const corridor = opts.corridor ?? 35; // metres either side of the line
  const minAlong = opts.minAlong ?? 9;
  const beyond = opts.beyond ?? 25;
  const total = distance(player, target);
  const axis = bearing(player, target);
  const out = [];

  for (const h of hole.hazards) {
    if (h.shape === 'ring' && pointInRing(player, h.pts)) continue;
    let reach = Infinity, carry = -Infinity, reachPoint = null, carryPoint = null;
    let minLat = Infinity, maxLat = -Infinity, sumLat = 0, n = 0;
    let minAl = Infinity, maxAl = -Infinity;
    let onLine = Infinity, onLineD = 0, onLinePoint = null; // sample closest to the line of play
    for (const s of samplePoints(h)) {
      const d = distance(player, s);
      if (d < 1) continue;
      const rel = (angleDiff(bearing(player, s), axis) * Math.PI) / 180;
      const along = d * Math.cos(rel), lat = d * Math.sin(rel);
      if (along < minAlong || along > total + beyond || Math.abs(lat) > corridor) continue;
      if (d < reach) { reach = d; reachPoint = s; }
      if (d > carry) { carry = d; carryPoint = s; }
      if (Math.abs(lat) < onLine) { onLine = Math.abs(lat); onLineD = d; onLinePoint = s; }
      minLat = Math.min(minLat, lat); maxLat = Math.max(maxLat, lat);
      minAl = Math.min(minAl, along); maxAl = Math.max(maxAl, along);
      sumLat += lat; n++;
    }
    if (!n) continue;
    const mean = sumLat / n;
    let side;
    if (minLat < -4 && maxLat > 4) side = 'X';
    else if (Math.abs(mean) < 5) side = 'C';
    else side = mean < 0 ? 'L' : 'R';
    if (h.shape === 'line' && side === 'X') {
      // A creek crossing has no depth on the map: report where it cuts the
      // line of play, not the far end of the stretch inside the corridor.
      reach = carry = onLineD;
      reachPoint = carryPoint = onLinePoint;
    }
    out.push({
      id: h.id, type: h.type, name: h.name || defaultName(h.type), side,
      reach, carry, reachPoint, carryPoint,
      runs: h.shape === 'line' && maxAl - minAl > 60 && side !== 'X',
    });
  }
  out.sort((a, b) => a.reach - b.reach);
  return out;
}

export function defaultName(type) {
  return { bunker: 'Bunker', water: 'Water', creek: 'Creek', ob: 'Out of bounds' }[type] || 'Hazard';
}

// How to frame the hole on screen: where to look, which way is up, and how
// many metres of ground the view must span top to bottom.
export function frameHole(hole, player, maxPlayerRange = 650) {
  const tee = teePoint(hole), green = greenCenter(hole);
  if (!green) return null;
  let from = tee || green;
  if (player && distance(player, green) < maxPlayerRange) from = player;
  const span = Math.max(distance(from, green), 45);
  return {
    center: { lat: (from.lat + green.lat) / 2, lon: (from.lon + green.lon) / 2 },
    bearing: span > 5 && from !== green ? bearing(from, green) : holeBearing(hole),
    span,
    following: from === player,
  };
}
