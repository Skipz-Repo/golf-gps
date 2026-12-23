// A small canvas map: aerial photo tiles underneath, anything the app wants to
// draw on top. Rotates freely so the green can sit at the top of the screen.

import { mercator, unmercator, metresPerPixel } from './geo.js';

const TILE = 256;
const RAD = Math.PI / 180;

export class MapView {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.center = opts.center || { lat: 0, lon: 0 };
    this.zoom = opts.zoom ?? 16;
    this.bearing = 0;            // compass direction at the top of the screen
    this.source = opts.source || null;
    this.tiles = new Map();
    this.over = null;            // optional blended layer (terrain shading or slope)
    this.overTiles = new Map();
    this.overlay = null;         // (ctx, view) => void
    this.onTap = null;           // (latlon, {x, y}) => void
    this.onUserMove = null;      // () => void
    this.minZoom = 12;
    this.maxZoom = 21;
    this.w = 0; this.h = 0; this.dpr = 1;
    this._dirty = false;
    this._pointers = new Map();
    this._bind();
    this.resize();
  }

  setSource(source) {
    if (this.source?.id !== source?.id) this.tiles.clear();
    this.source = source;
    this.render();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.w = Math.max(1, r.width);
    this.h = Math.max(1, r.height);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.render();
  }

  setView({ center, zoom, bearing }) {
    if (center) this.center = { ...center };
    if (zoom != null) this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, zoom));
    if (bearing != null) this.bearing = ((bearing % 360) + 360) % 360;
    this.render();
  }

  // Show `span` metres of ground between the top and bottom panels, looking
  // along `bearing`, with `center` in the middle of the free area.
  fit({ center, bearing, span }, pad = { top: 0, bottom: 0 }) {
    const usable = Math.max(120, this.h - pad.top - pad.bottom);
    const mpp = Math.max(span, 30) / (usable * 0.74);
    const zoom = Math.log2((156543.03392804097 * Math.cos(center.lat * RAD)) / mpp);
    this.setView({ center, zoom, bearing });
    const targetY = pad.top + usable / 2;
    this.center = this.unproject(this.w / 2, this.h - targetY);
    this.render();
  }

  _angle() { return -this.bearing * RAD; }

  project(p) {
    const c = mercator(this.center, this.zoom), q = mercator(p, this.zoom);
    const dx = q.x - c.x, dy = q.y - c.y, a = this._angle();
    return {
      x: this.w / 2 + dx * Math.cos(a) - dy * Math.sin(a),
      y: this.h / 2 + dx * Math.sin(a) + dy * Math.cos(a),
    };
  }

  unproject(x, y) {
    const c = mercator(this.center, this.zoom), a = this._angle();
    const u = x - this.w / 2, v = y - this.h / 2;
    return unmercator(c.x + u * Math.cos(a) + v * Math.sin(a), c.y - u * Math.sin(a) + v * Math.cos(a), this.zoom);
  }

  metresPerPixel() { return metresPerPixel(this.center.lat, this.zoom); }

  render() {
    if (this._dirty) return;
    this._dirty = true;
    requestAnimationFrame(() => { this._dirty = false; this._draw(); });
  }

  setOverlay(source) {
    if (this.over?.id !== source?.id) this.overTiles.clear();
    this.over = source || null;
    this.render();
  }

  _tile(cache, source, z, x, y) {
    const n = 2 ** z;
    if (y < 0 || y >= n || !source?.url) return null;
    x = ((x % n) + n) % n;
    const key = `${z}/${x}/${y}`;
    let t = cache.get(key);
    if (!t) {
      const img = new Image();
      t = { img, ok: false, failed: false };
      img.decoding = 'async';
      img.onload = () => { t.ok = true; this.render(); };
      img.onerror = () => { t.failed = true; };
      img.src = source.url(z, x, y);
      cache.set(key, t);
      if (cache.size > 400) cache.delete(cache.keys().next().value);
    }
    return t;
  }

  // Draw one tile source across the view. `borrow` fills gaps from loaded
  // parent tiles; `lap` overlaps neighbours slightly to hide seams.
  _layer(source, cache, borrow, lap) {
    const { ctx, w, h } = this;
    const tz = Math.max(1, Math.min(source.maxNative, Math.round(this.zoom)));
    const scale = 2 ** (this.zoom - tz);
    const c = mercator(this.center, tz);
    const reach = Math.hypot(w, h) / 2 / scale;
    const x0 = Math.floor((c.x - reach) / TILE), x1 = Math.floor((c.x + reach) / TILE);
    const y0 = Math.floor((c.y - reach) / TILE), y1 = Math.floor((c.y + reach) / TILE);
    const size = TILE * scale + lap;
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        const dx = (tx * TILE - c.x) * scale, dy = (ty * TILE - c.y) * scale;
        const t = this._tile(cache, source, tz, tx, ty);
        if (t?.ok) { ctx.drawImage(t.img, dx, dy, size, size); continue; }
        if (!borrow) continue;
        for (let up = 1; up <= 4 && tz - up >= 1; up++) {
          const f = 2 ** up;
          const p = cache.get(`${tz - up}/${Math.floor(tx / f)}/${Math.floor(ty / f)}`);
          if (p?.ok) {
            const q = TILE / f;
            ctx.drawImage(p.img, (((tx % f) + f) % f) * q, (((ty % f) + f) % f) * q, q, q, dx, dy, size, size);
            break;
          }
        }
      }
    }
  }

  _draw() {
    const { ctx, w, h, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    ctx.fillStyle = '#16241a';
    ctx.fillRect(0, 0, w, h);
    if (this.source?.url || this.over?.url) {
      ctx.save();
      ctx.translate(w / 2, h / 2);
      ctx.rotate(this._angle());
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      if (this.source?.url) this._layer(this.source, this.tiles, true, 0.6);
      if (this.over?.url) { // terrain from the laser survey, blended over the photo
        ctx.globalCompositeOperation = this.source?.url ? (this.over.blend || 'source-over') : 'source-over';
        ctx.globalAlpha = this.source?.url ? (this.over.alpha ?? 1) : 1;
        this._layer(this.over, this.overTiles, false, 0);
        ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
      }
      ctx.restore();
    }
    if (this.overlay) this.overlay(ctx, this);
  }

  _bind() {
    const el = this.canvas;
    const pos = (e) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture?.(e.pointerId);
      const p = pos(e);
      this._pointers.set(e.pointerId, p);
      if (this._pointers.size === 1) this._tap = { ...p, t: performance.now(), moved: false };
      else if (this._tap) this._tap.moved = true;
      if (this._pointers.size === 2) this._pinchStart();
    });
    el.addEventListener('pointermove', (e) => {
      const prev = this._pointers.get(e.pointerId);
      if (!prev) return;
      const p = pos(e);
      this._pointers.set(e.pointerId, p);
      if (this._pointers.size === 1) {
        if (this._tap && Math.hypot(p.x - this._tap.x, p.y - this._tap.y) > 9) this._tap.moved = true;
        if (this._tap?.moved) {
          this._panBy(p.x - prev.x, p.y - prev.y);
          this.onUserMove?.();
        }
      } else if (this._pointers.size === 2) {
        this._pinchMove();
        this.onUserMove?.();
      }
    });
    const up = (e) => {
      if (!this._pointers.has(e.pointerId)) return;
      const p = this._pointers.get(e.pointerId);
      this._pointers.delete(e.pointerId);
      if (this._pointers.size === 0 && this._tap && !this._tap.moved &&
          performance.now() - this._tap.t < 450 && e.type === 'pointerup') {
        this.onTap?.(this.unproject(p.x, p.y), p);
      }
      if (this._pointers.size === 0) this._tap = null;
      this._pinch = null;
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      const p = pos(e);
      this._zoomAbout(p, this.zoom - e.deltaY * 0.002);
      this.onUserMove?.();
    }, { passive: false });
  }

  _panBy(dx, dy) {
    this.center = this.unproject(this.w / 2 - dx, this.h / 2 - dy);
    this.render();
  }

  _zoomAbout(p, zoom) {
    const anchor = this.unproject(p.x, p.y);
    this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, zoom));
    const now = this.project(anchor);
    this.center = this.unproject(this.w / 2 + (now.x - p.x), this.h / 2 + (now.y - p.y));
    this.render();
  }

  _pinchStart() {
    const [a, b] = [...this._pointers.values()];
    this._pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoom: this.zoom, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  }

  _pinchMove() {
    if (!this._pinch) return this._pinchStart();
    const [a, b] = [...this._pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    this._panBy(mid.x - this._pinch.mid.x, mid.y - this._pinch.mid.y);
    this._pinch.mid = mid;
    this._zoomAbout(mid, this._pinch.zoom + Math.log2(d / this._pinch.d));
  }
}
