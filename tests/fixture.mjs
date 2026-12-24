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

// Made-up hole pictures for the hole-map checks. Hole 1's is 150 m wide and 480 m long, a plain
// colour with two marks at known spots (metres from the tee, and right of the hole line). Its
// "up" is deliberately 12 degrees off the hole's own direction, so the map has to turn the
// picture to place it: a picture turned the wrong way shows up in the checks.
// Hole 2's is only ever answered with something that is not a picture.
export const PIC1 = { n: 1, file: 'hole-01.png', w: 300, h: 960, centre: along1(190), up: BRG1 + 12, mpp: 0.5 };
// Two shapes on hole 1 that reach off the edge of its picture, so the app must still draw them
// its own way: a small bunker wholly outside the picture's left edge beside the green, and a
// wide pond left of the fairway whose middle is 18 m outside. Neither is near the line of play.
export const OUT_BUNKER = destination(G1, BRG1 + 12 - 90, 44.5);
export const OUT_POND = { along: 215, right: -90, radius: 48 };
export const PIC2 = { n: 2, file: 'hole-02.png', w: 240, h: 960, centre: destination(T2, BRG2, LEN2 / 2), up: BRG2, mpp: 0.5 };
// Hole 4 is not mapped at all in this layout, but it has a picture, with one mark at its middle.
export const PIC4 = { n: 4, file: 'hole-04.png', w: 240, h: 600, centre: destination(T1, 90, 400), up: 20, mpp: 0.5 };
export const PIC4_MARK = '#ff8800';
export const PIC_BASE = '#4f7f52';
export const MARKS = [
  { colour: '#ff00ff', along: 300, right: 45 },
  { colour: '#00ffff', along: 280, right: -45 },
];
export const markPoint = (m) => destination(along1(m.along), BRG1 + 90, m.right);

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
  elements.push(way({ golf: 'bunker' }, circle(OUT_BUNKER, 4, 12), true));
  elements.push(way({ natural: 'water' }, circle(right1(OUT_POND.along, OUT_POND.right), OUT_POND.radius), true));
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
