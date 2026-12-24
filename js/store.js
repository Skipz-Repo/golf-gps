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
  holePictures: true,   // the drawn picture of each hole is its map; the photo below only shows around it
  imagery: 'best',      // 'best' | 'naipca' | 'usgs' | 'custom' | 'none'
  esriKey: '',          // optional: unlocks Esri World Imagery under 'best'
  layer: 'shade',       // terrain layer over the photo: 'shade' | 'slope' | 'off'
  customTiles: '',      // https://.../{z}/{x}/{y}.jpg
  customMaxZoom: 19,
  keepAwake: true,
  preview: false,       // place yourself by hand instead of using GPS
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

export const loadShapes = (courseId) => load('shapes:' + courseId, null);
export const saveShapes = (courseId, shapes) => save('shapes:' + courseId, shapes);
