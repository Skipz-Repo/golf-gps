// Green maps: how high each part of a green is, how steep, and which way a ball rolls on it.
//
// The numbers come from courses/<course>.greens.json, which is worked out from the surveyed
// ground heights by green_slopes.py (kept with the hole-picture scripts, outside this
// repository). For each green the file holds a grid of values one metre apart around the
// green's middle, row 0 the northmost: z, the height of the ground in millimetres above the
// green's lowest point; and sx and sy, how fast the ground rises going east and going north,
// in tenths of a per cent. It also holds the outline, and `up`, the compass direction the
// hole is played, so "back left" means what a golfer means by it.
//
// Everything here is plain sums on those grids: no drawing surface and no network, so it can
// be tested by itself. Places on a green are x metres east and y metres north of its middle.

import { fromLocal } from './geo.js';

export const EDGES = [1, 2, 3, 4, 6];   // per cent: the bands of steepness the survey file counts in
export const STEPS = ['under 1%', '1 to 2%', '2 to 3%', '3 to 4%', '4 to 6%', 'over 6%'];
// A green is coloured by height, the way a weather map colours temperature: blue for its lowest
// ground, through green and yellow, to red for its highest. A ball rolls from red towards blue.
// Someone who does not see red and green as different reads the arrows instead.
export const RAMP = ['#2552c9', '#1d9be2', '#20c4ad', '#6bcf4d', '#f2e03c', '#f7a328', '#e4402c'];
const LINE = [16, 24, 40];             // the ink of the height lines

const RAD = Math.PI / 180;

// Which band a steepness falls in: 0 (under 1%) to 5 (over 6%).
export function slopeStep(pct) {
  let i = 0;
  while (i < EDGES.length && pct >= EDGES[i]) i++;
  return i;
}

export const greenFor = (data, n) => data?.greens?.find((g) => g.n === n) || null;

// A smooth curve through four neighbouring values (Catmull-Rom): the weights for a spot the
// fraction `t` of the way from the second value to the third.
function weights(t) {
  const t2 = t * t, t3 = t2 * t;
  return [-0.5 * t3 + t2 - 0.5 * t, 1.5 * t3 - 2.5 * t2 + 1, -1.5 * t3 + 2 * t2 + 0.5 * t, 0.5 * t3 - 0.5 * t2];
}

function read(g, field, x, y) {
  const c = x - g.x0, r = g.y0 - y, i = Math.floor(c), j = Math.floor(r);
  const wx = weights(c - i), wy = weights(r - j);
  let sum = 0;
  for (let b = 0; b < 4; b++) {
    const row = Math.min(g.rows - 1, Math.max(0, j - 1 + b)) * g.cols;
    let line = 0;
    for (let a = 0; a < 4; a++) line += wx[a] * field[row + Math.min(g.cols - 1, Math.max(0, i - 1 + a))];
    sum += wy[b] * line;
  }
  return sum;
}

// The ground at one spot: z metres above the green's lowest point; sx and sy, how fast it rises
// going east and north (0.02 is 2 per cent); pct, how steep it is; down, the compass direction
// a ball rolls from here.
export function at(g, x, y) {
  const sx = read(g, g.sx, x, y) / 1000, sy = read(g, g.sy, x, y) / 1000;
  return { z: read(g, g.z, x, y) / 1000, sx, sy, pct: Math.hypot(sx, sy) * 100, down: (Math.atan2(-sx, -sy) / RAD + 360) % 360 };
}

// Is this spot within the green's outline?
export function inside(g, x, y) {
  const r = g.ring;
  let within = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    if (r[i + 1] > y !== r[j + 1] > y && x < ((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) within = !within;
  }
  return within;
}

// The hole's own directions on this green, as (east, north): up the hole, and to the right.
function axes(g) {
  const a = g.up * RAD;
  return { ux: Math.sin(a), uy: Math.cos(a), rx: Math.cos(a), ry: -Math.sin(a) };
}

// The box the green fills as the hole is played: its middle (x, y), how deep it is front to
// back and how wide it is left to right, in metres.
export function frame(g) {
  const { ux, uy, rx, ry } = axes(g);
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (let i = 0; i < g.ring.length; i += 2) {
    const u = g.ring[i] * ux + g.ring[i + 1] * uy, v = g.ring[i] * rx + g.ring[i + 1] * ry;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  const u = (u0 + u1) / 2, v = (v0 + v1) / 2;
  return { x: u * ux + v * rx, y: u * uy + v * ry, deep: u1 - u0, wide: v1 - v0 };
}

// A spot on the green as a place on the map.
export const place = (g, x, y) => fromLocal({ lat: g.lat, lon: g.lon }, { x, y });

// Arrows showing which way a ball rolls: one every `every` metres in rows across the green as
// the hole is played, with the middle of the green in the gap between four of them (the flag
// is drawn there). Each is { x, y, dx, dy, len, step }: where it stands, the downhill
// direction as (east, north), its length in metres (longer where steeper) and its band of
// steepness. None is placed within 0.9 m of the edge, or where the ground is as good as flat.
export function arrows(g, every = 3) {
  const f = frame(g), { ux, uy, rx, ry } = axes(g);
  const clear = [[0, 0], [0.9, 0], [-0.9, 0], [0, 0.9], [0, -0.9]];
  const nu = Math.ceil(f.deep / 2 / every), nv = Math.ceil(f.wide / 2 / every), out = [];
  for (let i = -nu; i < nu; i++) {
    for (let j = -nv; j < nv; j++) {
      const u = (i + 0.5) * every, v = (j + 0.5) * every;
      const x = f.x + u * ux + v * rx, y = f.y + u * uy + v * ry;
      if (!clear.every(([du, dv]) => inside(g, x + du * ux + dv * rx, y + du * uy + dv * ry))) continue;
      const s = at(g, x, y);
      if (s.pct < 0.5) continue;
      const step = slopeStep(s.pct), steep = s.pct / 100;
      out.push({ x, y, dx: -s.sx / steep, dy: -s.sy / steep, len: Math.min(2.3, 0.9 + 0.33 * s.pct), step });
    }
  }
  return out;
}

// The outline of one arrow, in metres: a shaft from the uphill end, and a three-cornered head
// whose first corner is the point, at the downhill end.
export function arrowShape(a, width = 0.16, head = 0.62) {
  const hx = (a.dx * a.len) / 2, hy = (a.dy * a.len) / 2, tx = a.x + hx, ty = a.y + hy;
  const nx = -a.dy * head / 2, ny = a.dx * head / 2;
  const bx = tx - a.dx * head, by = ty - a.dy * head;
  return {
    width,
    shaft: [[a.x - hx, a.y - hy], [tx - a.dx * head * 0.55, ty - a.dy * head * 0.55]],
    head: [[tx, ty], [bx + nx, by + ny], [bx - nx, by - ny]],
  };
}

// The colour for a height, given as its share of the way from the green's lowest ground (0) to
// its highest (1): red, green and blue, each 0 to 255. Neighbouring colours of RAMP are mixed
// as light mixes, which keeps the run between them clean instead of muddy.
const toLight = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const fromLight = (v) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
const STOPS = RAMP.map((hex) => [1, 3, 5].map((i) => toLight(parseInt(hex.slice(i, i + 2), 16))));
export function heightColour(share) {
  const t = Math.min(1, Math.max(0, share)) * (STOPS.length - 1), i = Math.min(STOPS.length - 2, Math.floor(t)), f = t - i;
  return STOPS[i].map((v, k) => fromLight(v + (STOPS[i + 1][k] - v) * f));
}

// The lowest and the highest ground inside the green's outline, in metres.
export function heights(g) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, low = Infinity, high = -Infinity;
  for (let i = 0; i < g.ring.length; i += 2) {
    x0 = Math.min(x0, g.ring[i]); x1 = Math.max(x1, g.ring[i]); y0 = Math.min(y0, g.ring[i + 1]); y1 = Math.max(y1, g.ring[i + 1]);
  }
  for (let y = y0; y <= y1; y += 0.25) for (let x = x0; x <= x1; x += 0.25) {
    if (!inside(g, x, y)) continue;
    const z = read(g, g.z, x, y) / 1000;
    low = Math.min(low, z); high = Math.max(high, z);
  }
  return low <= high ? { low, high } : { low: 0, high: 0 };
}

// One grid of values smoothed out to a value for every pixel: first along each row of the
// grid, then down the columns.
function spread(g, field, at) {
  const { w, h, cols, rows } = at, across = new Float32Array(rows * w), out = new Float32Array(w * h);
  for (let i = 0; i < w; i++) {
    const c = at.left + (i + 0.5) / at.ppm - g.x0, k = Math.floor(c), wx = weights(c - k);
    for (let r = 0; r < rows; r++) {
      let v = 0;
      for (let a = 0; a < 4; a++) v += wx[a] * field[r * cols + Math.min(cols - 1, Math.max(0, k - 1 + a))];
      across[r * w + i] = v;
    }
  }
  for (let j = 0; j < h; j++) {
    const r = g.y0 - (at.top - (j + 0.5) / at.ppm), k = Math.floor(r), wy = weights(r - k);
    const rowsUsed = [0, 1, 2, 3].map((b) => Math.min(rows - 1, Math.max(0, k - 1 + b)) * w);
    for (let i = 0; i < w; i++) out[j * w + i] = wy[0] * across[rowsUsed[0] + i] + wy[1] * across[rowsUsed[1] + i] + wy[2] * across[rowsUsed[2] + i] + wy[3] * across[rowsUsed[3] + i];
  }
  return out;
}

// The green as a picture, north at the top, `ppm` pixels to the metre: every pixel in the
// colour of its height, with a fine dark line wherever the ground passes another `lineEvery`
// metres of height. Gives { w, h, ppm, left, top, data }: `left` is how far east of the green's
// middle the picture's left edge is, `top` how far north its top edge is, and `data` is red,
// green, blue, alpha for each pixel, row by row. The picture is a box around the green with
// half a metre to spare; whoever draws it cuts it to the outline.
export function paint(g, ppm = 16, lineEvery = 0.05) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < g.ring.length; i += 2) {
    x0 = Math.min(x0, g.ring[i]); x1 = Math.max(x1, g.ring[i]); y0 = Math.min(y0, g.ring[i + 1]); y1 = Math.max(y1, g.ring[i + 1]);
  }
  const left = Math.floor((x0 - 0.5) * ppm) / ppm, top = Math.ceil((y1 + 0.5) * ppm) / ppm;
  const art = { w: Math.ceil((x1 + 0.5 - left) * ppm), h: Math.ceil((top - (y0 - 0.5)) * ppm), ppm, left, top, cols: g.cols, rows: g.rows };
  const { w, h } = art, data = new Uint8ClampedArray(w * h * 4);
  const z = spread(g, g.z, art), sx = spread(g, g.sx, art), sy = spread(g, g.sy, art);
  const { low, high } = heights(g), climb = (high - low) * 1000, mm = lineEvery * 1000;
  // the colours, worked out once for 1025 heights; a green with no climb at all is the middle colour throughout
  const table = new Uint8Array(1025 * 3);
  for (let i = 0; i <= 1024; i++) table.set(heightColour(i / 1024), i * 3);
  for (let p = 0; p < w * h; p++) {
    const share = climb > 1 ? (z[p] - low * 1000) / climb : 0.5;
    const c = Math.round(Math.min(1, Math.max(0, share)) * 1024) * 3;
    // how many pixels this one is from the nearest line: its height off that line, over how fast the ground climbs here
    const rise = Math.hypot(sx[p], sy[p]) / ppm;   // millimetres a pixel (the slopes are in tenths of a per cent, which is mm a metre)
    const line = rise > 0.05 ? 0.42 * Math.min(1, Math.max(0, 1.2 - Math.abs(z[p] - Math.round(z[p] / mm) * mm) / rise)) : 0;
    data[p * 4] = table[c] + (LINE[0] - table[c]) * line;
    data[p * 4 + 1] = table[c + 1] + (LINE[1] - table[c + 1]) * line;
    data[p * 4 + 2] = table[c + 2] + (LINE[2] - table[c + 2]) * line;
    data[p * 4 + 3] = 255;
  }
  return { w, h, ppm, left, top, data };
}

// The green in plain words, as it is played.
export function words(g, units) {
  const fall = units === 'm' ? `${Math.round(g.fall * 100)} cm` : `${(g.fall / 0.3048).toFixed(1)} ft`;
  return `High ${g.high}, low ${g.low}: ${fall} of fall.`;
}

export const mostly = (g) => `Mostly ${STEPS[g.most]} slope.`;
