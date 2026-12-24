// Where the map pictures come from. A photo source sits at the bottom; an
// optional terrain layer from the USGS laser survey is blended over it.
// Each source gives a tile address for zoom/x/y, the deepest zoom it really
// has, and the credit line to show.

const HALF = Math.PI * 6378137; // half the Web Mercator world, metres
function tileBox(z, x, y) {
  const s = (2 * HALF) / 2 ** z, minx = -HALF + x * s, maxy = HALF - y * s;
  return `${minx},${maxy - s},${minx + s},${maxy}`;
}
// ArcGIS image services draw any box on request, so one call per tile.
const exportUrl = (base, z, x, y, px, extra = '') =>
  `${base}/exportImage?bbox=${tileBox(z, x, y)}&bboxSR=3857&imageSR=3857&size=${px},${px}&format=jpg&f=image${extra}`;
const rule = (name) => '&renderingRule=' + encodeURIComponent(JSON.stringify({ rasterFunction: name }));

const NAIP_CA = 'https://gis.wildlife.ca.gov/images/rest/services/Base_Remote_Sensing/NAIP_2022/ImageServer';
const DEM = 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer';

export const SOURCES = {
  naipca: {
    id: 'naipca', label: 'California aerial photos, 60 cm', maxNative: 18,
    credit: 'Photos: USDA NAIP 2022, via CDFW',
    url: (z, x, y) => exportUrl(NAIP_CA, z, x, y, 256),
  },
  usgs: {
    id: 'usgs', label: 'USGS aerial photos, 2 m', maxNative: 16,
    credit: 'Photos: USDA, USGS The National Map',
    url: (z, x, y) => `https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/${z}/${y}/${x}`,
  },
  none: { id: 'none', label: 'No photos, shapes only', maxNative: 0, credit: '', url: null },
};

// Checked by eye over Redwood Canyon on 2026-12-23: shading and slope colours.
export const OVERLAYS = {
  shade: {
    id: 'shade', label: 'shading', maxNative: 17, blend: 'soft-light', alpha: 0.8,
    underPicture: true, // the hole pictures are already shaded, so this shows only around them
    credit: 'Terrain: USGS 3DEP', url: (z, x, y) => exportUrl(DEM, z, x, y, 256, rule('Hillshade Gray')),
  },
  slope: {
    id: 'slope', label: 'slope', maxNative: 18, blend: 'source-over', alpha: 0.5,
    credit: 'Slope: USGS 3DEP', url: (z, x, y) => exportUrl(DEM, z, x, y, 256, rule('Slope Map')),
  },
};
export const LAYER_ORDER = ['shade', 'slope', 'off'];

export function sourceFor(settings, course) {
  const key = (settings.esriKey || '').trim();
  const pick = settings.imagery || 'best';
  if (pick === 'custom' && /^https:\/\/.+\{z\}.+/.test(settings.customTiles || '')) {
    const t = settings.customTiles;
    return {
      id: 'custom', label: 'Custom', maxNative: Math.max(1, Math.min(22, +settings.customMaxZoom || 19)),
      credit: 'Photos: custom source', url: (z, x, y) => t.replace('{z}', z).replace('{x}', x).replace('{y}', y),
    };
  }
  if (pick === 'best' && key) {
    // Esri World Imagery through the keyed endpoint. Not yet tried with a real key.
    return {
      id: 'esri:' + key.slice(-6), label: 'Esri World Imagery', maxNative: 19,
      credit: 'Photos: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
      url: (z, x, y) => `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}?token=${encodeURIComponent(key)}`,
    };
  }
  if (pick === 'best' || pick === 'custom') return SOURCES[course?.imagery] || SOURCES.usgs;
  return SOURCES[pick] || SOURCES.usgs;
}
