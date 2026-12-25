// Distance and shape maths. Points are {lat, lon} in degrees; distances in metres.

const R = 6371008.8; // mean Earth radius, metres
const RAD = Math.PI / 180;

export const YARDS_PER_METRE = 1.0936133;
export const toYards = (m) => m * YARDS_PER_METRE;
export const fromYards = (y) => y / YARDS_PER_METRE;

export function distance(a, b) {
  const dLat = (b.lat - a.lat) * RAD;
  const dLon = (b.lon - a.lon) * RAD;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

// Compass bearing from a to b, degrees 0..360 (0 = north, 90 = east).
export function bearing(a, b) {
  const y = Math.sin((b.lon - a.lon) * RAD) * Math.cos(b.lat * RAD);
  const x =
    Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) -
    Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos((b.lon - a.lon) * RAD);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

// Point reached by going `metres` from `p` on compass bearing `deg`.
export function destination(p, deg, metres) {
  const d = metres / R;
  const b = deg * RAD;
  const lat1 = p.lat * RAD;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(b));
  const lon2 =
    p.lon * RAD +
    Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: lat2 / RAD, lon: lon2 / RAD };
}

// Flat local frame around an origin: x east, y north, metres. Accurate to well
// under a yard across a golf hole.
export function toLocal(origin, p) {
  return {
    x: (p.lon - origin.lon) * RAD * R * Math.cos(origin.lat * RAD),
    y: (p.lat - origin.lat) * RAD * R,
  };
}

export function fromLocal(origin, q) {
  return {
    lat: origin.lat + q.y / R / RAD,
    lon: origin.lon + q.x / (R * Math.cos(origin.lat * RAD)) / RAD,
  };
}

export function midpoint(a, b) {
  return { lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 };
}

// Area-weighted centroid of a ring; falls back to the vertex mean for
// degenerate rings.
export function centroid(ring) {
  if (!ring.length) return null;
  const o = ring[0];
  const pts = ring.map((p) => toLocal(o, p));
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    const f = p.x * q.y - q.x * p.y;
    a += f;
    cx += (p.x + q.x) * f;
    cy += (p.y + q.y) * f;
  }
  if (Math.abs(a) < 1e-6) {
    const mx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
    const my = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    return fromLocal(o, { x: mx, y: my });
  }
  return fromLocal(o, { x: cx / (3 * a), y: cy / (3 * a) });
}

export function pointInRing(p, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if (a.lat > p.lat !== b.lat > p.lat &&
        p.lon < ((b.lon - a.lon) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lon) {
      inside = !inside;
    }
  }
  return inside;
}

// Add points so no gap along the path is longer than `step` metres.
export function densify(path, step, closed = false) {
  const out = [];
  const n = path.length;
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const a = path[i], b = path[(i + 1) % n];
    const d = distance(a, b);
    const k = Math.max(1, Math.ceil(d / step));
    for (let j = 0; j < k; j++) {
      const t = j / k;
      out.push({ lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t });
    }
  }
  if (!closed && n) out.push(path[n - 1]);
  return out;
}

// Shortest distance from p to a path (open polyline), metres.
export function distanceToPath(p, path) {
  if (!path.length) return Infinity;
  if (path.length === 1) return distance(p, path[0]);
  let best = Infinity;
  for (let i = 0; i < path.length - 1; i++) {
    const a = toLocal(p, path[i]), b = toLocal(p, path[i + 1]);
    const dx = b.x - a.x, dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(a.x + dx * t, a.y + dy * t));
  }
  return best;
}

// How far along `path` the point of it nearest to `p` lies, metres.
export function alongPath(p, path) {
  let best = Infinity, at = 0, run = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const a = toLocal(p, path[i]), b = toLocal(p, path[i + 1]);
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
    const t = len ? Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / (len * len))) : 0;
    const d = Math.hypot(a.x + dx * t, a.y + dy * t);
    if (d < best) { best = d; at = run + len * t; }
    run += len;
  }
  return at;
}

export function pathLength(path) {
  let d = 0;
  for (let i = 0; i < path.length - 1; i++) d += distance(path[i], path[i + 1]);
  return d;
}

// Where the straight line from `from` through `through` enters and leaves a
// ring. Returns distances from `from` in metres plus the points, or null when
// the line misses the ring.
export function lineThroughRing(from, through, ring) {
  const d0 = toLocal(from, through);
  const len = Math.hypot(d0.x, d0.y);
  if (len < 0.01 || ring.length < 3) return null;
  const ux = d0.x / len, uy = d0.y / len;
  const hits = [];
  for (let i = 0; i < ring.length; i++) {
    const a = toLocal(from, ring[i]), b = toLocal(from, ring[(i + 1) % ring.length]);
    const ex = b.x - a.x, ey = b.y - a.y;
    const den = ux * ey - uy * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = (a.x * ey - a.y * ex) / den; // metres along the ray
    const s = (a.x * uy - a.y * ux) / den; // 0..1 along the edge
    if (t >= 0 && s >= 0 && s <= 1) hits.push(t);
  }
  if (!hits.length) return null;
  const near = Math.min(...hits), far = Math.max(...hits);
  const at = (t) => fromLocal(from, { x: ux * t, y: uy * t });
  return { near, far, nearPoint: at(near), farPoint: at(far) };
}

// The part of a convex shape (a list of [x, y]) that lies inside the box
// x0..x1, y0..y1. Returns [] when none of it does.
export function clipToBox(shape, x0, y0, x1, y1) {
  const cut = (pts, inside, cross) => {
    const out = [];
    pts.forEach((a, i) => {
      const b = pts[(i + 1) % pts.length];
      if (inside(a)) out.push(a);
      if (inside(a) !== inside(b)) out.push(cross(a, b));
    });
    return out;
  };
  const atX = (x) => (a, b) => [x, a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])];
  const atY = (y) => (a, b) => [a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]), y];
  let p = cut(shape, (q) => q[0] >= x0, atX(x0));
  p = cut(p, (q) => q[0] <= x1, atX(x1));
  p = cut(p, (q) => q[1] >= y0, atY(y0));
  return cut(p, (q) => q[1] <= y1, atY(y1));
}

// Web Mercator, 256 px tiles. Returns world pixel coordinates at zoom z.
export function mercator(p, z) {
  const n = 256 * 2 ** z;
  const s = Math.sin(Math.max(-85.0511, Math.min(85.0511, p.lat)) * RAD);
  return {
    x: ((p.lon + 180) / 360) * n,
    y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n,
  };
}

export function unmercator(x, y, z) {
  const n = 256 * 2 ** z;
  const lon = (x / n) * 360 - 180;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) / RAD;
  return { lat, lon };
}

export function metresPerPixel(lat, z) {
  return (156543.03392804097 * Math.cos(lat * RAD)) / 2 ** z;
}

// Smallest signed difference a - b in degrees, -180..180.
export function angleDiff(a, b) {
  return ((a - b + 540) % 360) - 180;
}

// A label (a box given by its middle and its size) kept whole and in the open, moved only as far as it must be:
// sideways until all of it lies between `room.left` and `room.right`; then to the left of any of `over.cards`
// (boxes down the right-hand side) it would lie on; then down below `over.menu` (a box in the top left corner)
// if it would lie on that. Below the button and not beside it, because beside it is where the flag often is.
export function keepIn(box, room, over = {}, gap = 6) {
  const half = box.w / 2;
  const on = (b, x, y) => Math.abs(y - b.y) < (box.h + b.h) / 2 + gap && Math.abs(x - b.x) < half + b.w / 2 + gap;
  let x = Math.min(Math.max(box.x, room.left + gap + half), room.right - gap - half), y = box.y;
  for (const card of over.cards || []) if (on(card, x, y)) x = card.x - card.w / 2 - gap - half;
  if (over.menu && on(over.menu, x, y)) y = over.menu.y + over.menu.h / 2 + gap + box.h / 2;
  return { ...box, x, y };
}

// Labels drawn on the map, given most important first as boxes { x, y, w, h } (middle and size,
// in pixels): which of them to draw, so that none lies on one already drawn. They keep `gap`
// pixels apart.
export function apart(boxes, gap = 4) {
  const kept = [];
  boxes.forEach((b, i) => {
    if (kept.every((k) => Math.abs(b.x - boxes[k].x) >= (b.w + boxes[k].w) / 2 + gap || Math.abs(b.y - boxes[k].y) >= (b.h + boxes[k].h) / 2 + gap)) kept.push(i);
  });
  return kept;
}
