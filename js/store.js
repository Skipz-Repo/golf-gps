// Everything the app remembers lives on this phone, in the browser's storage.

const PREFIX = 'golfgps:';

export function load(key, fallback) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function save(key, value) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export const DEFAULT_SETTINGS = {
  units: 'yd',          // 'yd' | 'm'
  holePictures: true,   // the drawn picture of each hole is its map; the photo below only shows beyond its edge
  imagery: 'best',      // 'best' | 'naipca' | 'usgs' | 'custom' | 'none'
  esriKey: '',          // optional: unlocks Esri World Imagery under 'best'
  layer: 'shade',       // terrain layer over the photo: 'shade' | 'slope' | 'off'
  customTiles: '',      // https://.../{z}/{x}/{y}.jpg
  customMaxZoom: 19,
  keepAwake: true,
  preview: false,       // place yourself by hand instead of using GPS
  guide: true,          // the yellow line is a suggested way to play the hole, with a spot for each shot
  teeShot: 201.168,     // how far this golfer hits from the tee, metres (220 yards)
  fairwayShot: 164.592, // and from the grass (180 yards)
  tee: {},              // courseId -> teeId last used
};

export const loadSettings = () => ({ ...DEFAULT_SETTINGS, ...load('settings', {}) });
export const saveSettings = (s) => save('settings', s);

export const loadRounds = () => load('rounds', []);
export function saveRound(round) {
  const all = loadRounds().filter((r) => r.id !== round.id);
  all.unshift(round);
  return save('rounds', all);
}
export function deleteRound(id) {
  return save('rounds', loadRounds().filter((r) => r.id !== id));
}

// The guide lines a golfer has moved: { holeNumber: [{lat, lon}, ...] }, each hole's spots in the order played.
// Whatever is read back is made safe first: a hole's line is a list of places, and nothing else gets through.
const isPlace = (p) => !!p && Number.isFinite(p.lat) && Number.isFinite(p.lon);
export function cleanLines(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [hole, line] of Object.entries(raw)) {
    const spots = Array.isArray(line) ? line.filter(isPlace).map((p) => ({ lat: p.lat, lon: p.lon })) : [];
    if (spots.length) out[hole] = spots;
  }
  return out;
}
export const loadLines = (courseId) => cleanLines(load('lines:' + courseId, {}));
export const saveLines = (courseId, lines) => save('lines:' + courseId, lines);

export const loadShapes = (courseId) => load('shapes:' + courseId, null);
export const saveShapes = (courseId, shapes) => save('shapes:' + courseId, shapes);
