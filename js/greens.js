// Green slope maps: how steep each green is and which way a ball rolls on it.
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

export const EDGES = [1, 2, 3, 4, 6];   // per cent: where one colour step ends and the next begins
// One family of colour that only ever gets darker, ivory to oxblood, so the steps can still be
// told apart by someone who does not see red and green as different.
export const COLOURS = ['#f3eee1', '#ead9a6', '#dcb866', '#cf8f3f', '#b5582a', '#7a2a1e'];
export const STEPS = ['under 1%', '1 to 2%', '2 to 3%', '3 to 4%', '4 to 6%', 'over 6%'];
export const INK = '#0b2c20';
export const IVORY = '#f3eee1';

const RAD = Math.PI / 180;

// Which colour step a steepness falls in: 0 (under 1%) to 5 (over 6%).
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
// is drawn there). Each is { x, y, dx, dy, len, step, light }: where it stands, the downhill
// direction as (east, north), its length in metres (longer where steeper), its colour step,
// and whether it should be drawn pale (on the two darkest colours). None is placed within
// 0.9 m of the edge, or where the ground is as good as flat.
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
      out.push({ x, y, dx: -s.sx / steep, dy: -s.sy / steep, len: Math.min(2.3, 0.9 + 0.33 * s.pct), step, light: step >= 4 });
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

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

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

// The slope map as a picture, north at the top, `ppm` pixels to the metre: every pixel in the
// colour of its steepness, with a faint darker line wherever the ground passes another
// `lineEvery` metres of height. Gives { w, h, ppm, left, top, data }: `left` is how far east of
// the green's middle the picture's left edge is, `top` how far north its top edge is, and
// `data` is red, green, blue, alpha for each pixel, row by row. The picture is a box around
// the green with half a metre to spare; whoever draws it cuts it to the outline.
export function paint(g, ppm = 16, lineEvery = 0.1) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < g.ring.length; i += 2) {
    x0 = Math.min(x0, g.ring[i]); x1 = Math.max(x1, g.ring[i]); y0 = Math.min(y0, g.ring[i + 1]); y1 = Math.max(y1, g.ring[i + 1]);
  }
  const left = Math.floor((x0 - 0.5) * ppm) / ppm, top = Math.ceil((y1 + 0.5) * ppm) / ppm;
  const art = { w: Math.ceil((x1 + 0.5 - left) * ppm), h: Math.ceil((top - (y0 - 0.5)) * ppm), ppm, left, top, cols: g.cols, rows: g.rows };
  const { w, h } = art, data = new Uint8ClampedArray(w * h * 4);
  const z = spread(g, g.z, art), sx = spread(g, g.sx, art), sy = spread(g, g.sy, art);
  const colours = COLOURS.map(rgb), ink = rgb(INK), level = new Int32Array(w * h), mm = lineEvery * 1000;
  for (let p = 0; p < w * h; p++) level[p] = Math.floor(z[p] / mm);
  for (let j = 0, p = 0; j < h; j++) {
    for (let i = 0; i < w; i++, p++) {
      const c = colours[slopeStep(Math.hypot(sx[p], sy[p]) / 10)];
      const line = (i > 0 && level[p] !== level[p - 1]) || (j > 0 && level[p] !== level[p - w]) ? 0.34 : 0;
      data[p * 4] = c[0] + (ink[0] - c[0]) * line;
      data[p * 4 + 1] = c[1] + (ink[1] - c[1]) * line;
      data[p * 4 + 2] = c[2] + (ink[2] - c[2]) * line;
      data[p * 4 + 3] = 255;
    }
  }
  return { w, h, ppm, left, top, data };
}

// The green in plain words, as it is played.
export function words(g, units) {
  const fall = units === 'm' ? `${Math.round(g.fall * 100)} cm` : `${(g.fall / 0.3048).toFixed(1)} ft`;
  return `High ${g.high}, low ${g.low}: ${fall} of fall.`;
}

export const mostly = (g) => `Mostly ${STEPS[g.most]} slope.`;
