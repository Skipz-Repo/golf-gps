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
  distance, bearing, destination, pointInRing, densify, lineThroughRing, angleDiff, alongPath, toLocal, fromLocal,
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

// Every place a creek (`pts`) cuts the line played (`legs`) between `from` and `to` metres along that line,
// in the order the line meets them.
function crossings(legs, pts, from, to) {
  const out = [];
  for (const g of legs) {
    const b = toLocal(g.a, g.b);
    for (let i = 0; i < pts.length - 1; i++) {
      const c = toLocal(g.a, pts[i]), d = toLocal(g.a, pts[i + 1]);
      const ex = d.x - c.x, ey = d.y - c.y, den = b.x * ey - b.y * ex;
      if (!den) continue;
      const t = (c.x * ey - c.y * ex) / den, u = (c.x * b.y - c.y * b.x) / den;   // how far along the leg, and along the creek
      if (t < 0 || t > 1 || u < 0 || u > 1) continue;
      const along = g.run + t * g.len;
      if (along >= from && along <= to) out.push({ along, at: fromLocal(g.a, { x: b.x * t, y: b.y * t }) });
    }
  }
  return out.sort((p, q) => p.along - q.along);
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
  // The line played: straight at the flag, or by way of the guide line's spots (opts.via).
  const path = [player, ...(opts.via || []), target];
  const legs = [];
  let total = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const len = distance(path[i], path[i + 1]);
    legs.push({ a: path[i], b: path[i + 1], axis: bearing(path[i], path[i + 1]), len, run: total });
    total += len;
  }
  const last = legs.length - 1;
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
      // How far along the line played this point is, and how far to its left (-) or right (+): taken from
      // whichever stretch of the line it lies closest to. Round a corner it is measured from the corner itself.
      let along = 0, lat = Infinity;
      legs.forEach((g, i) => {
        const da = i ? distance(g.a, s) : d;
        const rel = (angleDiff(bearing(g.a, s), g.axis) * Math.PI) / 180;
        let al = da * Math.cos(rel), la = da * Math.sin(rel);
        if (i > 0 && al < 0) { la = (la < 0 ? -1 : 1) * da; al = 0; }
        else if (i < last && al > g.len) { la = (la < 0 ? -1 : 1) * distance(g.b, s); al = g.len; }
        if (Math.abs(la) < Math.abs(lat)) { lat = la; along = g.run + al; }
      });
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
      // A creek crossing has no depth on the map: report where it cuts the line of play, not the far end of
      // the stretch inside the corridor.
      const cuts = crossings(legs, h.pts, minAlong, total + beyond);
      if (cuts.length) {
        // One entry for each place the line crosses it: a line bent through a spot can cross the same creek on
        // the tee shot and again on the next, and both carries matter. Crossings within 25 m of each other
        // are one stretch of water, from where it is first met to where it is cleared.
        const stretches = [];
        for (const c of cuts) { const s = stretches[stretches.length - 1]; if (s && c.along - s[s.length - 1].along < 25) s.push(c); else stretches.push([c]); }
        for (const s of stretches) {
          const ends = [s[0].at, s[s.length - 1].at].map((at) => ({ at, d: distance(player, at) })).sort((p, q) => p.d - q.d);
          out.push({ id: h.id, type: h.type, name: h.name || defaultName(h.type), side, reach: ends[0].d, carry: ends[1].d, reachPoint: ends[0].at, carryPoint: ends[1].at, runs: false });
        }
        continue;
      }
      reach = carry = onLineD;   // it only comes close: where it comes closest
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

// What the map should show for a hole: the stretch from where the golfer stands (or the tee,
// when they are not on the hole) to the green, looking toward the green, with 8 m kept behind
// them and 6 m beyond the back of the green. Gives the middle of that stretch, the direction
// to look, and its length in metres. On a hole that bends, the corners of its route still ahead
// of the golfer are kept in view too: `wide` is how much ground to show from side to side (never
// under 45 m), and the middle of the view sits half-way between the corners and the straight line.
export function frameHole(hole, player, maxPlayerRange = 650) {
  const tee = teePoint(hole), green = greenCenter(hole);
  if (!green) return null;
  let from = tee || green;
  if (player && distance(player, green) < maxPlayerRange) from = player;
  const away = distance(from, green), length = Math.max(away, 45);
  const toward = away > 5 ? bearing(from, green) : holeBearing(hole); // beside the flag, the way the hole is played
  const ring = hole.green?.ring?.length ? hole.green.ring : null;
  const behind = 8, beyond = (ring ? Math.max(...ring.map((p) => distance(green, p))) : hole.green?.radius || 12) + 6;
  const middle = { lat: (from.lat + green.lat) / 2, lon: (from.lon + green.lon) / 2 };
  // How far left (-) and right (+) of the straight line the route's corners lie. A corner counts for less
  // over the last 40 m before the golfer reaches it, so the view does not jump as they walk past it.
  const route = [tee, ...(hole.line || []).slice(1, -1), green].filter(Boolean);
  let left = 0, right = 0;
  if (route.length > 2 && away > 5) {
    const at = from === tee ? 0 : alongPath(from, route);
    for (let i = 1, run = 0; i < route.length - 1; i++) {
      run += distance(route[i - 1], route[i]);
      if (run <= at) continue;
      const off = distance(from, route[i]) * Math.sin((angleDiff(bearing(from, route[i]), toward) * Math.PI) / 180) * Math.min(1, (run - at) / 40);
      left = Math.min(left, off); right = Math.max(right, off);
    }
  }
  return {
    center: destination(destination(middle, toward, (beyond - behind) / 2), toward + 90, (left + right) / 2),
    bearing: toward,
    span: length + behind + beyond,
    wide: Math.max(45, right - left + 30),
    following: from === player,
  };
}
