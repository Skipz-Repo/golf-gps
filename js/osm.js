// Turns OpenStreetMap golf mapping into holes the app can measure against.
// Data © OpenStreetMap contributors, ODbL.

import { distance, centroid, pointInRing, densify, distanceToPath } from './geo.js';

export const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';

export function overpassQuery(center, radius = 1500) {
  const a = `(around:${radius},${center.lat},${center.lon})`;
  return `[out:json][timeout:40];
(
  nwr["golf"]${a};
  way["leisure"="golf_course"]${a};
  relation["leisure"="golf_course"]${a};
  way["natural"="water"]${a};
  relation["natural"="water"]${a};
  way["waterway"]${a};
);
out geom;`;
}

export async function fetchCourseShapes(center, radius, fetchImpl = fetch) {
  const res = await fetchImpl(OVERPASS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'data=' + encodeURIComponent(overpassQuery(center, radius)),
  });
  if (!res.ok) throw new Error(`OpenStreetMap server answered ${res.status}`);
  return res.json();
}

const pt = (g) => ({ lat: g.lat, lon: g.lon });

function isClosed(path) {
  if (path.length < 4) return false;
  const a = path[0], b = path[path.length - 1];
  return Math.abs(a.lat - b.lat) < 1e-9 && Math.abs(a.lon - b.lon) < 1e-9;
}

// Each element becomes zero or more shapes: { ring } or { line } or { point }.
function shapesOf(el) {
  if (el.type === 'node' && el.lat != null) return [{ point: pt(el) }];
  if (el.type === 'way' && el.geometry) {
    const path = el.geometry.filter(Boolean).map(pt);
    if (isClosed(path)) return [{ ring: path.slice(0, -1) }];
    return path.length >= 2 ? [{ line: path }] : [];
  }
  if (el.type === 'relation' && el.members) {
    const out = [];
    for (const m of el.members) {
      if (m.type !== 'way' || !m.geometry || m.role === 'inner') continue;
      const path = m.geometry.filter(Boolean).map(pt);
      if (isClosed(path)) out.push({ ring: path.slice(0, -1) });
      else if (path.length >= 3) out.push({ ring: path });
    }
    return out;
  }
  return [];
}

function holeNumber(tags) {
  const m = String(tags.ref ?? tags.name ?? '').match(/\d+/);
  return m ? parseInt(m[0], 10) : null;
}

const WATERWAYS = new Set(['stream', 'river', 'ditch', 'drain', 'canal']);

export function parseOverpass(json, opts = {}) {
  const center = opts.center;
  const greens = [], tees = [], bunkers = [], waters = [], creeks = [], fairways = [];
  const holeLines = [], boundaries = [];

  for (const el of json.elements || []) {
    const t = el.tags || {};
    for (const s of shapesOf(el)) {
      const id = `${el.type[0]}${el.id}`;
      if (t.leisure === 'golf_course' && s.ring) boundaries.push({ ring: s.ring, name: t.name });
      else if (t.golf === 'hole' && s.line) holeLines.push({ id, n: holeNumber(t), line: s.line, par: +t.par || null });
      else if (t.golf === 'green' && s.ring) greens.push({ id, ring: s.ring });
      else if (t.golf === 'tee' && (s.ring || s.point)) tees.push({ id, ring: s.ring || null, point: s.point || centroid(s.ring) });
      else if (t.golf === 'bunker' && s.ring) bunkers.push({ id, ring: s.ring });
      else if (t.golf === 'fairway' && s.ring) fairways.push({ id, ring: s.ring });
      else if ((t.golf === 'water_hazard' || t.golf === 'lateral_water_hazard' || t.natural === 'water') && s.ring) {
        waters.push({ id, ring: s.ring, name: t.name });
      } else if (WATERWAYS.has(t.waterway) && s.line) creeks.push({ id, line: s.line, name: t.name });
    }
  }

  // Keep to one course when several are in range.
  let boundary = null;
  if (boundaries.length && center) {
    boundary = boundaries.find((b) => pointInRing(center, b.ring)) ||
      boundaries.slice().sort((a, b) => distance(center, centroid(a.ring)) - distance(center, centroid(b.ring)))[0];
  }
  const mid = (line) => line[Math.floor(line.length / 2)];
  let lines = holeLines.filter((h) => h.n != null);
  if (boundary) {
    const inside = lines.filter((h) => pointInRing(mid(h.line), boundary.ring) || pointInRing(h.line[0], boundary.ring));
    if (inside.length && inside.length >= lines.length * 0.4) lines = inside;
  }
  const seen = new Map();
  const duplicates = [];
  for (const h of lines) {
    if (seen.has(h.n)) duplicates.push(h.n);
    else seen.set(h.n, h);
  }

  const greenInfo = greens.map((g) => ({ ...g, center: centroid(g.ring) }));
  const nearestGreen = (p) => {
    let best = null, bd = Infinity;
    for (const g of greenInfo) {
      const d = pointInRing(p, g.ring) ? 0 : distance(p, g.center);
      if (d < bd) { bd = d; best = g; }
    }
    return { green: best, d: bd };
  };

  const holes = [];
  const missingGreens = [];
  for (const n of [...seen.keys()].sort((a, b) => a - b)) {
    const src = seen.get(n);
    let line = src.line;
    let end = nearestGreen(line[line.length - 1]);
    const start = nearestGreen(line[0]);
    if (start.d < 45 && end.d >= 45) { // drawn green-to-tee: flip it
      line = line.slice().reverse();
      end = start;
    }
    const hole = { n, line, tee: line[0], hazards: [], fairways: [], teeBoxes: [], osmPar: src.par };
    if (end.green && end.d < 45) {
      hole.green = { center: end.green.center, ring: end.green.ring };
    } else {
      hole.green = { center: line[line.length - 1], radius: 11, approx: true };
      missingGreens.push(n);
    }
    const gc = hole.green.center;

    for (const b of bunkers) {
      const c = centroid(b.ring);
      if (distanceToPath(c, line) < 45 || distance(c, gc) < 45) {
        hole.hazards.push({ id: `bunker-${b.id}`, type: 'bunker', name: 'Bunker', shape: 'ring', pts: b.ring });
      }
    }
    for (const w of waters) {
      if (densify(w.ring, 10, true).some((p) => distanceToPath(p, line) < 45)) {
        hole.hazards.push({ id: `water-${w.id}`, type: 'water', name: w.name || 'Water', shape: 'ring', pts: w.ring });
      }
    }
    for (const c of creeks) {
      let run = [], k = 0;
      const flush = () => {
        if (run.length >= 2) {
          hole.hazards.push({ id: `creek-${c.id}-${k++}`, type: 'creek', name: c.name || 'Creek', shape: 'line', pts: run });
        }
        run = [];
      };
      for (const p of densify(c.line, 5)) {
        if (distanceToPath(p, line) < 50) run.push(p);
        else flush();
      }
      flush();
    }
    for (const f of fairways) {
      if (distanceToPath(centroid(f.ring), line) < 60) hole.fairways.push(f.ring);
    }
    for (const t of tees) {
      if (distance(t.point, line[0]) < 60 && t.ring) hole.teeBoxes.push(t.ring);
    }
    holes.push(hole);
  }

  return {
    holes,
    report: {
      courseName: boundary?.name || null,
      holes: holes.length,
      greens: holes.filter((h) => !h.green.approx).length,
      bunkers: new Set(holes.flatMap((h) => h.hazards.filter((z) => z.type === 'bunker').map((z) => z.id))).size,
      water: new Set(holes.flatMap((h) => h.hazards.filter((z) => z.type === 'water').map((z) => z.id))).size,
      creekSections: holes.reduce((s, h) => s + h.hazards.filter((z) => z.type === 'creek').length, 0),
      missingGreens,
      missingHoles: missingHoleNumbers(seen, opts.expectedHoles || 18),
      duplicates,
    },
  };
}

function missingHoleNumbers(seen, expected) {
  const out = [];
  for (let n = 1; n <= expected; n++) if (!seen.has(n)) out.push(n);
  return out;
}
