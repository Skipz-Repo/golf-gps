// A made-up three-hole layout in OpenStreetMap's Overpass format, with known
// distances, used by the tests. It is NOT the real Redwood Canyon layout.

import { destination } from '../js/geo.js';

let nextId = 1000;
const g = (p) => ({ lat: p.lat, lon: p.lon });

function way(tags, path, closed = false) {
  const geometry = path.map(g);
  if (closed) geometry.push(g(path[0]));
  return { type: 'way', id: nextId++, tags, geometry };
}

function circle(center, radius, n = 24) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(destination(center, (360 * i) / n, radius));
  return out;
}

export const T1 = { lat: 37.724, lon: -122.0815 };
export const BRG1 = 350;
export const LEN1 = 376; // metres, about 411 yards
export const along1 = (m) => destination(T1, BRG1, m);
export const left1 = (m, off) => destination(along1(m), BRG1 - 90, off);
export const right1 = (m, off) => destination(along1(m), BRG1 + 90, off);
export const G1 = along1(LEN1);

export const T2 = destination(G1, 80, 60);
export const BRG2 = 170;
export const LEN2 = 306;
export const G2 = destination(T2, BRG2, LEN2);

export const T3 = destination(G2, 260, 50);
export const G3 = destination(T3, 350, 120);

export function makeFixture() {
  nextId = 1000;
  const elements = [];
  const boundaryCenter = along1(180);
  elements.push(way({ leisure: 'golf_course', name: 'Test Canyon Golf Course' },
    [0, 90, 180, 270].map((b) => destination(boundaryCenter, b + 45, 700)), true));

  // Hole 1: straight, green mapped, bunker left of green, pond right at 150 m,
  // creek crossing at 230 m.
  elements.push(way({ golf: 'hole', ref: '1', par: '4' }, [T1, along1(190), G1]));
  elements.push(way({ golf: 'green' }, circle(G1, 12), true));
  elements.push(way({ golf: 'tee' }, circle(T1, 4, 8), true));
  elements.push(way({ golf: 'bunker' }, circle(left1(355, 20), 5, 12), true));
  elements.push(way({ natural: 'water' }, circle(right1(150, 30), 15), true));
  elements.push(way({ waterway: 'stream', name: 'San Leandro Creek' }, [left1(230, 120), left1(230, 60), right1(230, 60), right1(230, 120)]));
  elements.push(way({ golf: 'fairway' }, [left1(120, 18), left1(330, 18), right1(330, 18), right1(120, 18)], true));

  // Hole 2: drawn the wrong way round (green first) to check it gets flipped.
  elements.push(way({ golf: 'hole', ref: '2', par: '4' }, [G2, T2]));
  elements.push(way({ golf: 'green' }, circle(G2, 10), true));

  // Hole 3: par 3 with no green mapped.
  elements.push(way({ golf: 'hole', name: 'Hole 3', par: '3' }, [T3, G3]));

  // A hole 1 on some other course 3 km away: must be ignored.
  const far = destination(T1, 90, 3000);
  elements.push(way({ golf: 'hole', ref: '1' }, [far, destination(far, 0, 300)]));

  return { version: 0.6, elements };
}
