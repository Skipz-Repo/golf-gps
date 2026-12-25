// Screens and wiring. The maths lives in geo.js / course.js / score.js.

import { distance, toYards, apart, keepIn, YARDS_PER_METRE } from './geo.js';
import { teePoint, greenCenter, greenRing, greenYardages, hazardsInPlay, frameHole, defaultName } from './course.js';
import { fetchCourseShapes, parseOverpass } from './osm.js';
import { DEFAULT_CLUBS, newRound, totals, formatToPar, shotLengths, clubStats } from './score.js';
import * as store from './store.js';
import { sourceFor, OVERLAYS } from './tiles.js';
import { MapView } from './mapview.js';
import { keptIndex, latestIndex, pictureUrl, savedCount, saveAll, saveBlocked, openPicture, allInPicture } from './holemaps.js';
import * as greens from './greens.js';
import * as plan from './plan.js';

const COURSE_IDS = ['redwood-canyon'];
// The Daylight look (the plan is at the top of css/app.css): navy ink on white, one yellow, and colour kept for data.
// On the map the penalty red, the water blue and the flag are kept well away from the colours a green is painted in.
const INK = '#0e2238', PAPER = '#ffffff', STAKE = '#b3261e', WATER = '#3f86c9', SAND = '#dcc385', YELLOW = '#ffc928', FLAG = '#e0234f';
const EDGE = 'rgba(10,20,32,0.55)';   // the dark edge that keeps a pale mark readable on any ground
const NUM_FONT = '"DIN Alternate", "Bahnschrift", "sans-serif-condensed", "Helvetica Neue", Arial, sans-serif';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const svg = (d, w = 2.2) => `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  menu: svg('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  prev: svg('<path d="M15 5l-7 7 7 7"/>', 2.6),
  next: svg('<path d="M9 5l7 7-7 7"/>', 2.6),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  target: svg('<circle cx="12" cy="12" r="6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>'),
  minus: svg('<path d="M6 12h12"/>', 2.6),
  plus: svg('<path d="M6 12h12M12 6v12"/>', 2.6),
};

// The parts of the hole screen that never change are drawn once.
$('#menu').innerHTML = ICON.menu;
$('#nav').innerHTML = `<button data-act="prev" aria-label="Previous hole">${ICON.prev}</button><button data-act="next" aria-label="Next hole">${ICON.next}</button>`;

const S = {
  settings: store.loadSettings(),
  courses: [], course: null, shapes: null,
  maps: null, mapsSaved: 0, mapsBusy: false, mapsLoading: false, // the hole pictures: their index, and how many are on this phone
  greens: null, green: false, slopeArt: null, // the green slope maps, whether the Green view is up, and the painting of the green on show
  round: null,
  gps: { pos: null, acc: null, at: 0, err: null },
  sim: null, measure: null, placing: false, edit: null,
  auto: true, framedAt: null, live: null,
  lines: {}, drag: null, // the guide lines this golfer has moved, by hole; and the spot being dragged just now
  map: null, watch: null, wake: null, busy: false,
  draft: null, shotSel: null, sheet: null, fromMark: false, sure: null,
};

// ---------- small helpers ----------

const unit = () => (S.settings.units === 'm' ? 'm' : 'yd');
const unitWord = () => (S.settings.units === 'm' ? 'metres' : 'yards');
const fmt = (m) => (m == null || !isFinite(m) ? '–' : String(Math.round(S.settings.units === 'm' ? m : toYards(m))));
const cardYards = (y) => (S.settings.units === 'm' ? Math.round(y / 1.0936133) : y);
const last = new WeakMap();
function setHTML(el, html) { // only touch the page when something changed, so taps are never lost to a redraw
  if (last.get(el) === html) return;
  last.set(el, html);
  el.innerHTML = html;
}
let toastTimer;
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}
// Destructive buttons need a second tap within four seconds.
let sureTimer;
function sure(key, el, ask) {
  if (S.sure === key) { S.sure = null; clearTimeout(sureTimer); return true; }
  S.sure = key;
  const was = el.textContent;
  el.textContent = ask;
  clearTimeout(sureTimer);
  sureTimer = setTimeout(() => { S.sure = null; if (el.isConnected) el.textContent = was; }, 4000);
  return false;
}
function inkOn(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.55 ? INK : '#ffffff';
}

// "Redwood Canyon Golf Course" is set as the house name "Redwood Canyon" over "Golf Course", with "RC" in the crest.
function splitName(name) {
  const m = String(name).match(/^(.+?)\s+((?:golf|country)\b.*)$/i);
  return m ? [m[1], m[2]] : [String(name), ''];
}
function crestOf(name) {
  const words = splitName(name)[0].replace(/\b(the|and|at|of)\b|&/gi, ' ').trim().split(/\s+/).filter(Boolean);
  return (words.slice(0, 2).map((w) => w[0]).join('') || 'G').toUpperCase();
}

const teeOf = (id) => S.course.tees.find((t) => t.id === id) || S.course.tees[0];
const chosenTee = () => teeOf(S.round?.teeId || S.settings.tee[S.course.id]);
const holeShape = (n) => S.shapes?.holes?.find((h) => h.n === n) || null;
const cur = () => S.round.current;
const rec = (n = cur()) => S.round.holes[n - 1];
const inPlay = () => !$('#play').hidden;
const openRound = () => store.loadRounds().find((r) => !r.finishedAt && r.courseId === S.course.id);

function gpsUsable() {
  const g = S.gps;
  return !!g.pos && Date.now() - g.at < 60000 && distance(g.pos, S.course.approxCenter) < 4000;
}
function playerPos() {
  if (S.settings.preview) return S.sim;
  return gpsUsable() ? S.gps.pos : S.sim;
}
const canPlace = () => S.settings.preview || !gpsUsable();

// ---------- data ----------

async function loadCourses() {
  for (const id of COURSE_IDS) {
    try {
      const r = await fetch(`courses/${id}.scorecard.json`);
      if (r.ok) S.courses.push(await r.json());
    } catch { /* offline first run: nothing to show yet */ }
  }
  S.course = S.courses[0] || null;
  if (!S.course) return;
  S.shapes = store.loadShapes(S.course.id);
  S.lines = store.loadLines(S.course.id);
  if (!S.shapes && S.course.shapesFile) {
    try {
      const r = await fetch(`courses/${S.course.shapesFile}`);
      if (r.ok) S.shapes = await r.json();
    } catch { /* fine: can be downloaded later */ }
  }
}

async function downloadShapes() {
  if (S.busy) return false;
  S.busy = true;
  refreshSheetOrHome();
  let ok = false;
  try {
    const json = await fetchCourseShapes(S.course.approxCenter, 1500);
    const parsed = parseOverpass(json, { center: S.course.approxCenter, expectedHoles: S.course.par.length });
    if (!parsed.holes.length) throw new Error('none');
    S.shapes = { holes: parsed.holes, report: parsed.report, source: 'osm', at: Date.now() };
    ok = true;
    toast(store.saveShapes(S.course.id, S.shapes)
      ? `Course map downloaded: ${parsed.report.holes} of ${S.course.par.length} holes`
      : 'Course map downloaded, but this phone is out of storage so it will not be kept');
  } catch (e) {
    toast(e.message === 'none' ? 'No golf holes are mapped there yet. You can place them by hand.' : 'The course map did not download. Check your signal and try again.', 3600);
  }
  S.busy = false;
  refreshSheetOrHome();
  if (inPlay()) { renderPlay(); reframe(); }
  return ok;
}

function shapesDetail() {
  const r = S.shapes?.report;
  if (!S.shapes) return 'The course map is not on this phone yet.';
  if (!r) return `Placed by hand: ${S.shapes.holes.length} hole${S.shapes.holes.length === 1 ? '' : 's'}.`;
  let text = `${r.holes} holes, ${r.greens} greens, ${r.bunkers} bunkers, ${r.water} ponds and ${r.creekSections} stretches of creek.`;
  if (r.missingHoles.length) text += ` Missing holes: ${r.missingHoles.join(', ')}.`;
  if (r.missingGreens.length) text += ` No green shape on: ${r.missingGreens.join(', ')}.`;
  if (S.shapes.edited) text += ' Includes your edits.';
  return text;
}

// ---------- green slope maps ----------

// One small file that comes with the app (sw.js keeps it on the phone with the rest), so the
// Green view needs no signal. Tried again whenever a signal comes back, until it is here.
async function loadGreens() {
  if (!S.course?.greens || S.greens) return;
  try {
    const r = await fetch(`courses/${S.course.greens}`);
    const data = r.ok ? await r.json() : null;
    if (Array.isArray(data?.greens)) S.greens = data;
  } catch { /* no signal on a first visit, or not a slope file: the Green button is simply not offered */ }
  if (S.greens && inPlay()) renderPlay();
}

// The slope map of the hole in play, if there is one; and the same, only while the Green view is up.
const slopeHere = () => (S.round ? greens.greenFor(S.greens, cur()) : null);
const slopeShown = () => (S.green && !S.edit ? slopeHere() : null);

// ---------- hole pictures ----------

// Runs when the app opens and whenever a signal comes back. What the phone already has is put to
// use at once; the network is only asked afterwards, for a newer set or for pictures still missing.
async function loadHoleMaps() {
  if (!S.course?.holeMaps || S.mapsLoading) return;
  S.mapsLoading = true;
  const url = `courses/${S.course.holeMaps}`;
  const kept = keptIndex(url);
  if (kept && !S.maps) await useHoleMaps(kept);
  const latest = await latestIndex(url, kept);
  if (latest && latest !== S.maps) await useHoleMaps(latest);
  S.mapsLoading = false;
  saveHoleMaps();
}

async function useHoleMaps(index) {
  S.maps = index;
  S.mapsSaved = await savedCount(index);
  refreshSheetOrHome();
  if (inPlay()) { showPicture(); renderPlay(); }
}

// Runs by itself whenever the app is open with a signal, until the phone has them all.
async function saveHoleMaps() {
  if (!S.maps || S.mapsBusy || saveBlocked() || S.mapsSaved >= S.maps.holes.length) return;
  S.mapsBusy = true;
  refreshSheetOrHome();
  S.mapsSaved = await saveAll(S.maps, (n) => { S.mapsSaved = n; refreshSheetOrHome(); });
  S.mapsBusy = false;
  refreshSheetOrHome();
}

function mapsNote() {
  if (!S.maps) return '';
  const all = S.maps.holes.length, n = S.mapsSaved;
  if (n >= all) return `Hole maps: ${n} of ${all} saved on this phone.`;
  if (saveBlocked()) return 'Hole maps could not be saved on this phone, so they need a signal.';
  if (S.mapsBusy) return `Hole maps: saving, ${n} of ${all} on this phone so far.`;
  return `Hole maps: ${n} of ${all} saved on this phone. Open the app with a signal to save the rest.`;
}

// Hand the map the picture for the hole in play. Its place is known at once;
// the picture itself follows when it has been read from the phone or fetched.
function showPicture() {
  if (!S.map || !S.round) return;
  const n = cur();
  const entry = S.settings.holePictures && S.maps ? S.maps.holes.find((h) => h.n === n) : null;
  if (!entry) { S.map.setPicture(null); return; }
  const key = pictureUrl(S.maps, entry);
  if (S.map.picture?.key === key) return;
  const pic = { ...entry, key, img: null };
  S.map.setPicture(pic);
  openPicture(S.maps, n).then(
    (img) => { if (S.map.picture === pic) { pic.img = img; renderPlay(); } },
    () => { if (S.map.picture === pic) S.map.setPicture(null); },
  );
  if (S.maps.holes.some((h) => h.n === n + 1)) openPicture(S.maps, n + 1).catch(() => {}); // have the next hole ready
}

// ---------- home ----------

function renderHome() {
  const c = S.course;
  if (!c) {
    setHTML($('#home'), `<header class="mast"><div class="crest" aria-hidden="true"><span>G</span></div><h1>Golf GPS</h1><p>The course list did not load. Open the app once with a signal.</p></header>`);
    return;
  }
  const picked = teeOf(S.settings.tee[c.id]);
  const open = openRound();
  const done = store.loadRounds().filter((r) => r.finishedAt);
  const total = c.par.length;
  const tees = c.tees.map((t) => {
    const rt = t.ratings[0];
    return `<button class="tee" data-act="pickTee" data-id="${esc(t.id)}" aria-pressed="${t.id === picked.id}" style="--tee:${esc(t.color)}">
      <i></i><span class="name">${esc(t.name)}</span><span class="num">${cardYards(t.total).toLocaleString()}</span><span class="rate">${rt.rating} / ${rt.slope}</span></button>`;
  }).join('');
  const mapNote = S.busy ? 'Downloading the course map…'
    : !S.shapes ? 'The course map is not on this phone yet. Starting a round downloads it, which needs a signal once.'
    : `Course map ready for ${S.shapes.holes.length} of ${total} holes.${S.shapes.edited ? ' Includes your edits.' : ''}`;
  const history = done.length ? done.slice(0, 10).map((r) => {
    const t = totals(r, c);
    return `<button class="round" data-act="viewRound" data-id="${esc(r.id)}"><span><b>${new Date(r.startedAt).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</b>
      <small>${esc(teeOf(r.teeId).name)} tees, ${t.played} holes</small></span>
      <span><span class="num">${t.played ? t.strokes : '–'}</span><span class="par">${t.played ? formatToPar(t.toPar) : ''}</span></span></button>`;
  }).join('') : '<p class="quiet">Finished rounds are kept here, on this phone.</p>';

  const [house, kind] = splitName(c.name);
  const place = (c.address || '').split(',').slice(-2, -1)[0]?.trim() || '';
  setHTML($('#home'), `
    <header class="mast">
      <div class="crest" aria-hidden="true"><span>${esc(crestOf(c.name))}</span></div>
      <h1>${esc(house)}${kind ? ` <span>${esc(kind)}</span>` : ''}</h1>
      <ul class="about"><li>Par ${c.par.reduce((a, b) => a + b, 0)}</li><li>${total} holes</li>${place ? `<li>${esc(place)}</li>` : ''}</ul>
    </header>
    <h2>Which tees today?</h2>
    <div class="tees">${tees}</div>
    ${open ? `<button class="btn primary" data-act="resume">Resume round, hole ${open.current}</button>
              <button class="btn" data-act="start" ${S.busy ? 'disabled' : ''}>Start a new round</button>`
           : `<button class="btn primary" data-act="start" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Getting the course map…' : 'Start round'}</button>`}
    <p class="mapnote">${esc(mapNote)}${mapsNote() ? `<br>${esc(mapsNote())}` : ''} <button class="link" data-act="courseMap">Course map</button></p>
    <section class="ledger"><h2>Rounds</h2>${history}</section>
    <nav class="foot"><button class="link" data-act="stats">My distances</button><button class="link" data-act="settings">Settings</button></nav>`);
}

function showHome() {
  stopGps();
  keepAwake(false);
  $('#play').hidden = true;
  $('#home').hidden = false;
  closeSheet();
  renderHome();
}

// ---------- play ----------

function enterPlay(round) {
  S.round = round;
  S.measure = null; S.edit = null; S.placing = false; S.auto = true; S.framedAt = null; S.green = false;
  $('#home').hidden = true;
  $('#play').hidden = false;
  if (!S.map) {
    S.map = new MapView($('#map'), { center: S.course.approxCenter, zoom: 16, source: sourceFor(S.settings, S.course) });
    S.map.setOverlay(OVERLAYS[S.settings.layer] || null);
    S.map.overlay = drawOverlay;
    S.map.onTap = onMapTap;
    S.map.onGrab = grabSpot; S.map.onDrag = dragSpot; S.map.onDrop = dropSpot;
    S.map.onUserMove = () => { if (S.auto) { S.auto = false; renderPlay(); } };
    document.fonts?.ready.then(() => S.map.render());
  } else {
    S.map.resize();
  }
  startGps();
  keepAwake(S.settings.keepAwake);
  saveHoleMaps();
  loadGreens();
  showPicture();
  renderPlay();
  reframe();
}

function computeLive() {
  const h = holeShape(cur());
  const me = playerPos();
  const from = me || (h && teePoint(h)) || null;
  const guide = guideFor(h, me, from);
  S.live = {
    hole: h, me, from, fromTee: !me,
    y: h && from ? greenYardages(from, h) : null,
    guide, legs: h && from ? plan.legs(from, guide.spots, greenCenter(h)) : [],
    hz: h && from ? hazardsInPlay(from, h, { via: guide.spots }).slice(0, 6) : [], // the hazards beside the line played
  };
}

// The guide line: a suggested way to play the hole from where the golfer stands, as a spot for each shot that
// cannot yet reach the green. Spots the golfer has moved stay where they put them; one being dragged is at the finger.
const lineOf = (n) => S.lines[n] || [];
function guideFor(h, me, from) {
  const none = { spots: [], fixed: [] };
  if (!h || !from || !S.settings.guide || S.edit || !greenCenter(h)) return none;
  const custom = S.drag ? plan.tidy([...S.drag.rest, S.drag.at], h) : lineOf(cur());
  return plan.lineFor(h, from, { onTee: plan.onTee(h, me), tee: S.settings.teeShot, fairway: S.settings.fairwayShot, custom, par: S.course.par[cur() - 1] });
}

// Dragging a spot. The map tells the app when a finger comes down on one, moves with it, and lets go.
function grabSpot(p) {
  if (S.edit || S.placing || slopeShown() || !S.live?.guide.spots.length) return null;
  const { spots, fixed } = S.live.guide;
  let best = null;
  spots.forEach((s, i) => { const q = S.map.project(s), d = Math.hypot(q.x - p.x, q.y - p.y); if (d <= 26 && (!best || d < best.d)) best = { i, d, dx: q.x - p.x, dy: q.y - p.y }; });
  if (!best) return null;
  const same = (a, b) => Math.abs(a.lat - b.lat) < 1e-9 && Math.abs(a.lon - b.lon) < 1e-9;
  // the golfer's other spots stay as they are; the one picked up (theirs or a suggested one) follows the finger
  return { hole: cur(), rest: lineOf(cur()).filter((c) => !(fixed[best.i] && same(c, spots[best.i]))), dx: best.dx, dy: best.dy };
}
function dragSpot(grab, p) {
  if (grab.hole !== cur()) return;   // the hole was changed with the spot still held: it has been let go of
  // A spot is never left where it could not be picked up again: off the screen, or under a card or the menu button.
  const m = S.map, y = Math.min(Math.max(p.y + grab.dy, 19), m.h - 19);
  const q = keepIn({ x: p.x + grab.dx, y, w: 26, h: 26 }, { left: 0, right: m.w }, S.over || {});
  S.drag = { rest: grab.rest, at: m.unproject(q.x, q.y) };
  computeLive();
  S.map.render();
}
function dropSpot(grab, p) {
  const h = holeShape(cur());
  if (p && h && S.drag && grab.hole === cur()) { // let go after a move: keep it, unless it was left on the green or behind the golfer
    const at = S.drag.at, from = S.live?.from;
    const ahead = !from || plan.ahead(at, from, greenCenter(h));
    const line = plan.tidy(ahead ? [...grab.rest, at] : grab.rest, h).map((q) => ({ lat: +q.lat.toFixed(7), lon: +q.lon.toFixed(7) }));
    if (line.length) S.lines[cur()] = line; else delete S.lines[cur()];
    store.saveLines(S.course.id, S.lines);
  }
  S.drag = null;
  renderPlay();
}

function hazardText(z) {
  const side = { L: ' left', R: ' right', X: ' crosses', C: '' }[z.side];
  const a = fmt(z.reach), b = fmt(z.carry);
  const nums = z.runs ? `${a}–${b}` : (+b - +a >= 3 ? `${a} / ${b}` : a);
  return { label: `${z.name}${side}`, nums };
}

function renderPlay() {
  if (!S.round) return;
  computeLive();
  const n = cur(), c = S.course, r = rec(), L = S.live;
  const t = totals(S.round, c), tee = chosenTee();

  // Top right: the hole, and its three yardages stacked as they lie on the map, the back of the green at the top.
  setHTML($('#hole'), `
    <div class="marker" style="--tee:${esc(tee.color)};--tee-ink:${inkOn(tee.color)}" role="img" aria-label="Hole ${n}, ${esc(tee.name)} tees"><span class="num">${n}</span></div>
    <b>Par ${c.par[n - 1]}</b><span>${cardYards(tee.yards[n - 1])} ${unit()}</span>`);
  const y = L.y;
  const yardage = (cls, m, label) => `<div class="${cls}"><span class="num${y ? '' : ' none'}">${fmt(m)}</span><small>${label}</small></div>`;
  setHTML($('#yard'), yardage('fb', y?.back, 'Back') + yardage('pin', y?.center, 'Middle') + yardage('fb', y?.front, 'Front'));

  let note, say, warn = false; // a few words in the card; the whole sentence for a screen reader
  if (!L.hole) [note, say] = ['No map', 'No map for this hole'];
  else if (y?.onGreen) [note, say] = ['On the green', 'You are on the green'];
  else if (L.fromTee) [note, say] = ['From the tee', 'Measured from the tee'];
  else if (S.settings.preview || !gpsUsable()) [note, say] = ['From your marker', 'Measured from your marker'];
  else if (S.gps.acc > 15) { note = `Weak GPS ±${fmt(S.gps.acc)} ${unit()}`; say = `Weak GPS, only within ${fmt(S.gps.acc)} ${unit()}`; warn = true; }
  else { note = `GPS ±${fmt(S.gps.acc)} ${unit()}`; say = `Measured from you, GPS within ${fmt(S.gps.acc)} ${unit()}`; }
  const noteEl = $('#note');
  noteEl.textContent = note;
  noteEl.setAttribute('aria-label', say);
  noteEl.className = warn ? 'warn' : '';

  // Bottom right, under the thumb: what is pressed during a hole.
  const slope = slopeShown();
  setHTML($('#acts'), [
    !S.edit && slopeHere() ? `<button data-act="green" aria-pressed="${S.green}">Green</button>` : '',
    `<button data-act="mark"><span>Mark shot${r.shots.length ? `<small>${r.shots.length} marked</small>` : ''}</span></button>`,
    `<button class="primary" data-act="score"><span>Score${t.played ? `<small>${formatToPar(t.toPar)} thru ${t.played}</small>` : ''}</span></button>`,
  ].join(''));

  // Bottom left: the map's own buttons, and in the Green view the key to its colours.
  setHTML($('#tools'), [
    S.measure ? `<button data-act="clearMeasure">${ICON.close}Clear</button>` : '',
    canPlace() && !S.edit ? `<button data-act="placeMe" aria-pressed="${S.placing}">Place me</button>` : '',
    !S.auto ? `<button data-act="recenter">${ICON.target}Re-center</button>` : '',
    L.guide.fixed.includes(true) && !slope ? '<button data-act="resetLine">Reset line</button>' : '', // only while a spot the golfer moved is on the line
  ].join(''));
  $('#tools').classList.toggle('abreast', !!slope);
  setHTML($('#key'), slope ? `<div class="ramp" role="img" aria-label="The colours show height: blue is the lowest ground on the green, red the highest"><span>Low</span><i style="background:${RAMP_BAR}"></i><span>High</span></div>
    <p>${esc(greens.words(slope, S.settings.units))}</p><p class="how">A ball rolls from red towards blue. Longer arrows mean steeper.</p>` : '');
  $('#key').hidden = !slope;

  let banner = '';
  if (S.edit) {
    const tools = [['tee', 'Tee'], ['green', 'Green'], ['bunker', 'Bunker'], ['water', 'Water'], ['creek', 'Creek']]
      .map(([k, l]) => `<button data-act="editTool" data-tool="${k}" aria-pressed="${S.edit.tool === k}">${l}</button>`).join('');
    banner = `<b>Editing hole ${n}.</b> Choose what to place, then tap the map.
      <div class="tools">${tools}<button data-act="editList">Remove</button><button data-act="editDone">Done</button></div>`;
  } else if (S.placing) {
    banner = 'Tap the map where you want to stand.';
  } else if (slope) {
    banner = ''; // the Green view keeps the map clear: its key is in the corner
  } else if (!L.hole) {
    banner = 'No map for this hole yet. Open the menu to download the course map, or choose Edit this hole to place the tee and green yourself.';
  } else if (S.settings.preview && !S.sim) {
    banner = 'Preview mode. Tap Place me, then tap the map.';
  } else if (!S.settings.preview && !gpsUsable() && !S.sim) {
    if (S.gps.err === 'denied') banner = 'Location is off for this app. Allow it in your phone\'s settings, or tap Place me.';
    else if (S.gps.pos) banner = 'Not at the course. Tap Place me to try any spot.';
    else banner = 'Waiting for GPS. Distances are from the tee.';
  }
  const b = $('#banner');
  setHTML(b, banner);
  b.hidden = !banner;
  // A passing note ("Course map downloaded", "Tee placed") goes under the message, whichever of the two came up first.
  document.documentElement.style.setProperty('--under', banner ? `${Math.round(b.getBoundingClientRect().bottom + 8)}px` : '0px');

  // A message that came or grew, or in the Green view a taller key, has left the map less room than the hole
  // was fitted into: fit it again, unless the golfer has moved the map. More room is left alone until the next
  // fit, so the map does not rescale each time something small comes and goes.
  S.over = covers();
  if (S.auto && S.map && S.room) { const p = pad(), was = S.room; if (p.top > was.top + 0.5 || p.bottom > was.bottom + 0.5 || p.right > was.right + 0.5) reframe(); }
  S.map?.render();
}

// The menu button and the cards, as boxes on the map (middle and size): the yardage labels keep off them.
function covers() {
  const map = $('#map').getBoundingClientRect();
  const on = (sel) => { const r = $(sel).getBoundingClientRect(); return { x: (r.left + r.right) / 2 - map.left, y: (r.top + r.bottom) / 2 - map.top, w: r.width, h: r.height }; };
  return { menu: on('#menu'), cards: [on('#info'), on('#work')] };
}

// The room the cards and messages take at each edge of the map; the hole is fitted into what is left.
function pad() {
  const box = (sel) => $(sel).getBoundingClientRect();
  const map = box('#map');
  // The hole is fitted to the whole width of the screen: the cards float over the ground beside it.
  const p = { top: 18, bottom: map.bottom - box('#work').bottom + 8, left: 0, right: 0, cards: map.right - box('#side').left + 8, width: map.width };
  if (!$('#banner').hidden) p.top = box('#banner').bottom - map.top + 12;
  if (slopeShown()) { // the Green view: left of the cards, below the menu button, and above the key and the one line kept for the map's own buttons
    p.right = p.cards;
    p.top = Math.max(p.top, box('#menu').bottom - map.top + 6);
    p.bottom = map.bottom - box('#key').top + 56 + 6;
  }
  return p;
}

function reframe() {
  if (!S.map || !S.round) return;
  S.room = pad(); // the room the map is being fitted into
  S.over = covers();
  const g = slopeShown();
  if (g) { // the Green view: the whole green, the way the hole is played, as large as the open part of the map allows
    const f = greens.frame(g);
    S.map.fit({ center: greens.place(g, f.x, f.y), bearing: g.up, span: f.deep, wide: f.wide, fill: 0.86, least: 15 }, S.room);
    S.framedAt = playerPos();
    return;
  }
  const h = holeShape(cur());
  const me = playerPos();
  const f = h && frameHole(h, me);
  const pic = S.map.picture;
  // That stretch fills the height of the map, up the middle of the screen: the hole, and little else. A hole
  // that bends is shown wide enough for its corners. Close to the green the map stops closing in once 45 m of
  // ground would fit between the left edge and the cards, so the green is not hidden under them.
  if (f) S.map.fit({ ...f, wide: Math.max(f.wide, (45 * S.room.width) / (S.room.width - S.room.cards)), fill: 0.96 }, S.room);
  else if (pic) S.map.fit({ center: pic.centre, bearing: pic.up, span: pic.h * pic.mpp * 0.7 }, S.room); // no tee or green yet: show the picture to place them on
  else S.map.setView({ center: (h && teePoint(h)) || me || S.course.approxCenter, zoom: 16.5, bearing: 0 });
  S.framedAt = me;
}

function goHole(n) {
  S.round.current = Math.max(1, Math.min(S.course.par.length, n));
  S.measure = null; S.placing = false; S.auto = true; S.green = false;
  S.drag = null;   // a spot still held belongs to the hole just left
  if (S.edit) S.edit.tool = null;
  store.saveRound(S.round);
  showPicture();
  renderPlay();
  reframe();
}

function onMapTap(p) {
  if (S.edit) { if (S.edit.tool) applyEdit(p); return; }
  if (S.placing) {
    S.sim = p; S.placing = false; S.auto = true;
    renderPlay(); reframe();
    return;
  }
  S.measure = p;
  renderPlay();
}

// ---------- drawing on the map ----------

// A white pill with a number in it. `dot` puts a spot of that colour before the number.
function tag(ctx, x, y, text, { dot = null, dark = false, size = 16 } = {}) {
  ctx.font = `700 ${size}px ${NUM_FONT}`;
  const h = size + 10, w = ctx.measureText(text).width + 18 + (dot ? 11 : 0), left = x - w / 2, top = y - h / 2;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(left, top, w, h, h / 2); else ctx.rect(left, top, w, h);
  ctx.save();
  ctx.shadowColor = 'rgba(10,20,32,0.4)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 1;
  ctx.fillStyle = dark ? INK : PAPER;
  ctx.fill();
  ctx.restore();
  if (dot) { ctx.beginPath(); ctx.arc(left + 12, y, 4, 0, 7); ctx.fillStyle = dot; ctx.fill(); }
  ctx.fillStyle = dark ? PAPER : INK;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, x + (dot ? 5.5 : 0), y + 1);
}

// A spot's label: how far the shot to it is, and under that what it leaves to the green.
const SPOT_TAG = { h: 38, big: `700 17px ${NUM_FONT}`, small: '600 10.5px "Avenir Next", Avenir, "Segoe UI", Roboto, sans-serif' };
function spotTagWidth(ctx, big, small) {
  ctx.font = SPOT_TAG.big; const a = ctx.measureText(big).width;
  ctx.font = SPOT_TAG.small; return Math.max(a, ctx.measureText(small).width) + 18;
}
function spotTag(ctx, x, y, w, big, small) {
  const h = SPOT_TAG.h, left = x - w / 2, top = y - h / 2;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(left, top, w, h, 11); else ctx.rect(left, top, w, h);
  ctx.save();
  ctx.shadowColor = 'rgba(10,20,32,0.4)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 1;
  ctx.fillStyle = PAPER; ctx.fill();
  ctx.restore();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = INK; ctx.font = SPOT_TAG.big; ctx.fillText(big, x, y - 6);
  ctx.fillStyle = '#56657a'; ctx.font = SPOT_TAG.small; ctx.fillText(small, x, y + 10.5);
}

// The map of a green: its height colours cut to the green's outline, a pale rim, then the arrows.
// The colours are painted once for a green and kept; only their place on the screen changes.
// They are painted at 32 pixels to the metre, about one for each pixel of a phone's screen.
function drawSlope(ctx, v, g) {
  if (S.slopeArt?.g !== g) {
    const art = greens.paint(g, 32), canvas = document.createElement('canvas');
    canvas.width = art.w; canvas.height = art.h;
    canvas.getContext('2d').putImageData(new ImageData(art.data, art.w, art.h), 0, 0);
    S.slopeArt = { g, canvas, ppm: art.ppm, left: art.left, top: art.top, arrows: greens.arrows(g).map((a) => greens.arrowShape(a)) };
  }
  const art = S.slopeArt;
  const P = ([x, y]) => v.project(greens.place(g, x, y));
  const outline = () => {
    ctx.beginPath();
    for (let i = 0; i < g.ring.length; i += 2) { const q = P([g.ring[i], g.ring[i + 1]]); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }
    ctx.closePath();
  };
  const o = P([0, 0]), perM = 1 / v.metresPerPixel();
  ctx.save();
  outline(); ctx.clip();
  ctx.translate(o.x, o.y);
  ctx.rotate(-v.bearing * Math.PI / 180);   // the painting has north at its top
  ctx.scale(perM / art.ppm, perM / art.ppm);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(art.canvas, art.left * art.ppm, -art.top * art.ppm);
  ctx.restore();
  outline();
  ctx.strokeStyle = EDGE; ctx.lineWidth = 5.5; ctx.stroke();
  ctx.strokeStyle = '#f4f5f7'; ctx.lineWidth = 3.5; ctx.stroke();
  // White arrows with a dark edge read on every colour. All the edges first, so no edge crosses a neighbour's white.
  for (const white of [false, true]) for (const a of art.arrows) {
    const from = P(a.shaft[0]), to = P(a.shaft[1]), wide = Math.max(1.6, a.width * perM);
    ctx.strokeStyle = ctx.fillStyle = white ? '#ffffff' : 'rgba(10,20,32,0.7)';
    ctx.lineWidth = white ? wide : wide + 2.2;
    ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(to.x, to.y); ctx.stroke();
    ctx.beginPath();
    a.head.forEach((c, i) => { const q = P(c); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); });
    ctx.closePath(); ctx.fill();
    if (!white) { ctx.lineWidth = 2.2; ctx.stroke(); }
  }
}

function drawOverlay(ctx, v) {
  if (!S.round || !S.live) return;
  const { hole: h, me, from, y, hz } = S.live;
  const P = (p) => v.project(p);
  const trace = (pts, close) => {
    ctx.beginPath();
    pts.forEach((p, i) => { const q = P(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); });
    if (close) ctx.closePath();
  };
  const cased = (width, colour, casing = EDGE) => {
    ctx.strokeStyle = casing; ctx.lineWidth = width + 2.4; ctx.stroke();
    ctx.strokeStyle = colour; ctx.lineWidth = width; ctx.stroke();
  };
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  // The hole picture already draws the green, bunkers and ponds, so the app's own shapes are
  // left off wherever the picture shows them. A shape that runs off the picture is still drawn.
  const pic = v.picture?.img ? v.picture : null;
  const inPic = (pts) => !!pic && allInPicture(pic, pts);
  const slope = slopeShown();
  if (slope && !h) drawSlope(ctx, v, slope); // the slope map needs no course map

  if (h) {
    if (!pic) for (const f of h.fairways || []) { trace(f, true); ctx.fillStyle = 'rgba(190,230,160,0.16)'; ctx.fill(); }
    for (const t of h.teeBoxes || []) { trace(t, true); ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 1.3; ctx.stroke(); }
    for (const z of h.hazards || []) {
      const wet = z.type === 'water' || z.type === 'creek';
      if (z.shape === 'ring') {
        const drawn = inPic(z.pts);
        if (drawn && !wet) continue;
        trace(z.pts, true);
        if (!drawn) { ctx.fillStyle = wet ? 'rgba(63,134,201,0.45)' : 'rgba(217,196,138,0.6)'; ctx.fill(); }
        ctx.strokeStyle = wet ? STAKE : '#8a7438'; ctx.lineWidth = wet ? 2 : 1.3; ctx.stroke(); // red line = penalty area, as on the course card
      } else if (z.shape === 'line') {
        trace(z.pts, false);
        ctx.strokeStyle = STAKE; ctx.lineWidth = 6; ctx.stroke();
        ctx.strokeStyle = wet ? WATER : SAND; ctx.lineWidth = 3; ctx.stroke();
      } else {
        const q = P(z.pts[0]);
        ctx.beginPath(); ctx.arc(q.x, q.y, 7, 0, 7);
        ctx.fillStyle = wet ? WATER : z.type === 'bunker' ? SAND : STAKE; ctx.fill();
        ctx.strokeStyle = wet ? STAKE : INK; ctx.lineWidth = 2; ctx.stroke();
      }
    }
    if (h.line?.length >= 2 && !S.live.guide.spots.length) { // the hole's route, unless the guide line already shows the way
      trace(h.line, false);
      ctx.setLineDash([3, 8]); ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 1.4; ctx.stroke(); ctx.setLineDash([]);
    }
    // The slope map goes over the fairway tint and anything else mapped across the green, so its colours stay true.
    if (slope) drawSlope(ctx, v, slope);
    const ring = greenRing(h);
    if (ring && !slope && (h.green.approx || !inPic(ring))) { // a green placed by hand is always outlined; the slope map draws its own edge
      trace(ring, true);
      ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fill();
      ctx.setLineDash(h.green.approx ? [6, 5] : []);
      cased(2, '#fff');
      ctx.setLineDash([]);
    }
    const tp = teePoint(h);
    if (tp) {
      const q = P(tp), tee = chosenTee();
      ctx.fillStyle = tee.color; ctx.fillRect(q.x - 5, q.y - 5, 10, 10);
      ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.strokeRect(q.x - 5, q.y - 5, 10, 10);
    }
  }

  const g = h && greenCenter(h);
  const spots = slope ? [] : S.live.guide.spots; // the Green view is for reading the green
  if (from && g) {
    trace([from, ...spots, g], false);
    cased(3, YELLOW); // the one yellow line: from where you stand to the flag, by way of the guide line's spots
  }
  if (y?.frontPoint) for (const p of [y.frontPoint, y.backPoint]) {
    const q = P(p);
    ctx.beginPath(); ctx.arc(q.x, q.y, 3.6, 0, 7); ctx.fillStyle = '#fff'; ctx.fill();
    ctx.strokeStyle = INK; ctx.lineWidth = 1.2; ctx.stroke();
  }
  if (g) { // the flag: a red no height colour comes near, edged in white so it shows on any of them
    const q = P(g);
    ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(q.x, q.y - 20); cased(2, '#fff');
    ctx.beginPath(); ctx.moveTo(q.x, q.y - 20); ctx.lineTo(q.x + 13, q.y - 15); ctx.lineTo(q.x, q.y - 10); ctx.closePath();
    ctx.fillStyle = FLAG; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2; ctx.stroke();
  }

  let drawSpots = null;
  if (!slope) { // not in the Green view, which is for reading the green
    // While the hole is fitted to the screen, a label that would be cut by the edge of the map, or lie under a card
    // or the menu button, is moved until it is whole and in the open (between the yardage card and the buttons the
    // map is open right across). A map the golfer has moved is left as it is.
    const room = S.auto && S.over ? { left: 0, right: v.w } : null;
    // The guide line's spots: a yellow disc with the number of the shot, and beside it how far that shot is and
    // what it leaves. The label goes on the side with more room; while a spot is dragged it rides above the finger.
    const discs = spots.map((s) => { const q = P(s); return { x: q.x, y: q.y, w: 26, h: 26 }; });
    const legs = S.live.legs, held = S.drag?.at;
    const notes = spots.map((s, i) => {
      const big = fmt(legs[i].shot), small = `leaves ${fmt(legs[i].leaves)}`, w = spotTagWidth(ctx, big, small), q = discs[i];
      const mine = held && Math.abs(held.lat - s.lat) < 1e-9 && Math.abs(held.lon - s.lon) < 1e-9;
      const box = { y: q.y, w, h: SPOT_TAG.h, big, small, mine };
      if (mine) { const up = { ...box, x: q.x, y: q.y - 54 }; return room ? keepIn(up, room, S.over) : up; }
      // right of the spot; left of it when a card or the edge of the screen is in the way there
      const right = { ...box, x: q.x + 19 + w / 2 }, left = { ...box, x: q.x - 19 - w / 2 };
      if (!room) return right;
      const fits = (b) => { const k = keepIn(b, room, S.over); return k.x === b.x && k.y === b.y; };
      return fits(right) ? right : keepIn(left, room, S.over);
    });
    ctx.font = `700 15px ${NUM_FONT}`;
    const labels = hz.slice(0, 4).filter((z) => z.reachPoint).map((z) => {
      const q = P(z.reachPoint), text = z.runs ? fmt(z.reach) : hazardText(z).nums;
      const label = { x: q.x, y: q.y, w: ctx.measureText(text).width + 29, h: 25, text, dot: z.type === 'bunker' ? SAND : WATER };
      return room ? keepIn(label, room, S.over) : label;
    });
    // The spots and their labels come first, then the hazards nearest first: a label that would lie on one
    // already placed is left off the map (the hole's menu still lists it).
    const all = [...discs, ...notes, ...labels], kept = new Set(apart(all));
    labels.forEach((l, i) => { if (kept.has(discs.length + notes.length + i)) tag(ctx, l.x, l.y, l.text, { dot: l.dot, size: 15 }); });
    drawSpots = () => { // drawn after the shots already played, so the shot ahead reads over the ones behind
      spots.forEach((s, i) => {
        const q = discs[i];
        ctx.beginPath(); ctx.arc(q.x, q.y, 11, 0, 7);
        ctx.fillStyle = YELLOW; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.stroke();
        ctx.fillStyle = INK; ctx.font = `700 13px ${NUM_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(i + 1), q.x, q.y + 1);
      });
      notes.forEach((l, i) => { if (l.mine || kept.has(discs.length + i)) spotTag(ctx, l.x, l.y, l.w, l.big, l.small); });
    };
  }

  const shots = rec().shots;
  if (shots.length) {
    trace(shots, false);
    ctx.strokeStyle = PAPER; ctx.lineWidth = 4.5; ctx.stroke();
    ctx.strokeStyle = INK; ctx.lineWidth = 2.2; ctx.stroke();
    shots.forEach((s, i) => {
      const q = P(s);
      ctx.beginPath(); ctx.arc(q.x, q.y, 10, 0, 7); ctx.fillStyle = INK; ctx.fill();
      ctx.strokeStyle = PAPER; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = PAPER; ctx.font = `700 13px ${NUM_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1), q.x, q.y + 1);
    });
  }
  drawSpots?.();

  if (S.measure) {
    const m = P(S.measure);
    if (from) {
      const a = P(from);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(m.x, m.y);
      if (g) { const b = P(g); ctx.lineTo(b.x, b.y); }
      ctx.setLineDash([7, 6]); cased(2, '#fff'); ctx.setLineDash([]);
    }
    ctx.beginPath(); ctx.arc(m.x, m.y, 12, 0, 7); cased(2.4, '#fff');
    ctx.beginPath(); ctx.arc(m.x, m.y, 2.6, 0, 7); ctx.fillStyle = '#fff'; ctx.fill();
    if (from) tag(ctx, m.x, m.y + 30, `${fmt(distance(from, S.measure))} ${unit()}`, { size: 19 });
    if (g) tag(ctx, m.x, m.y - 30, `leaves ${fmt(distance(S.measure, g))}`, { dark: true, size: 16 });
  }

  if (me) {
    const q = P(me);
    const acc = !S.settings.preview && gpsUsable() ? S.gps.acc / v.metresPerPixel() : 0;
    if (acc > 12) { // how sure the GPS is: a pale disc, or in the Green view only a ring, so the height colours under it stay the key's
      ctx.beginPath(); ctx.arc(q.x, q.y, acc, 0, 7);
      if (slope) { ctx.strokeStyle = EDGE; ctx.lineWidth = 3.6; ctx.stroke(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke(); }
      else { ctx.fillStyle = 'rgba(47,140,255,0.18)'; ctx.fill(); }
    }
    ctx.beginPath(); ctx.arc(q.x, q.y, 9.5, 0, 7); ctx.fillStyle = '#fff'; ctx.fill();
    ctx.beginPath(); ctx.arc(q.x, q.y, 6.5, 0, 7); ctx.fillStyle = '#2f8cff'; ctx.fill();
  }
}

// ---------- GPS and screen ----------

function startGps() {
  if (S.watch != null) return;
  if (!('geolocation' in navigator)) { S.gps.err = 'unavailable'; return; }
  S.watch = navigator.geolocation.watchPosition((p) => {
    S.gps = { pos: { lat: p.coords.latitude, lon: p.coords.longitude }, acc: p.coords.accuracy, at: Date.now(), err: null };
    if (!inPlay()) return;
    renderPlay();
    const me = playerPos();
    if (S.auto && me && (!S.framedAt || distance(me, S.framedAt) > 6)) reframe();
  }, (e) => {
    S.gps.err = e.code === 1 ? 'denied' : 'unavailable';
    if (inPlay()) renderPlay();
  }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
}

function stopGps() {
  if (S.watch != null) navigator.geolocation.clearWatch(S.watch);
  S.watch = null;
}

async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator) S.wake = await navigator.wakeLock.request('screen');
    else if (!on && S.wake) { await S.wake.release(); S.wake = null; }
  } catch { /* not allowed right now: the phone's own auto-lock applies */ }
}

// ---------- editing a hole by hand ----------

function applyEdit(p) {
  const n = cur();
  if (!S.shapes) S.shapes = { holes: [], report: null, source: 'manual', at: Date.now() };
  let h = holeShape(n);
  if (!h) {
    h = { n, line: [], tee: null, green: null, hazards: [], fairways: [], teeBoxes: [] };
    S.shapes.holes.push(h);
    S.shapes.holes.sort((a, b) => a.n - b.n);
  }
  const tool = S.edit.tool;
  if (tool === 'tee') {
    h.tee = p;
    if (h.line.length >= 2) h.line[0] = p;
  } else if (tool === 'green') {
    h.green = { center: p, radius: 11, approx: true };
    if (h.line.length >= 2) h.line[h.line.length - 1] = p;
  } else {
    h.hazards.push({ id: 'mine-' + Date.now().toString(36), type: tool, name: defaultName(tool), shape: 'point', pts: [p] });
  }
  if (h.line.length < 2 && h.tee && h.green) h.line = [h.tee, h.green.center];
  S.shapes.edited = true;
  store.saveShapes(S.course.id, S.shapes);
  toast(`${tool === 'tee' ? 'Tee' : tool === 'green' ? 'Green' : defaultName(tool)} placed`, 1400);
  renderPlay();
}

// ---------- sheets ----------

function openSheet(name, html) {
  S.sheet = name;
  const el = $('#sheet');
  el.innerHTML = html;
  el.hidden = false;
  if (S.sheetWas !== name) el.scrollTop = 0;
  S.sheetWas = name;
  $('#scrim').hidden = false;
}
function closeSheet() {
  S.sheet = null; S.sheetWas = null; S.fromMark = false;
  $('#sheet').hidden = true;
  $('#scrim').hidden = true;
}
function refreshSheetOrHome() {
  if (S.sheet === 'courseMap') sheetCourseMap();
  if (!$('#home').hidden) renderHome();
}

// The key to the Green view: the map's own colours in one bar, lowest ground on the left.
const RAMP_BAR = `linear-gradient(90deg, ${Array.from({ length: 25 }, (_, i) => `rgb(${greens.heightColour(i / 24).join(', ')}) ${(i / 0.24).toFixed(1)}%`).join(', ')})`;

const SCORE_NAMES = { '-3': 'albatross', '-2': 'eagle', '-1': 'birdie', 0: 'par', 1: 'bogey', 2: 'double', 3: 'triple' };

function sheetScore() {
  const n = cur(), par = S.course.par[n - 1], d = S.draft;
  const lo = Math.max(1, par - 2), hi = par + 3;
  let strokes = '';
  for (let v = lo; v <= hi; v++) {
    strokes += `<button data-act="pick" data-f="strokes" data-v="${v}" aria-pressed="${d.strokes === v}"><span class="num">${v}</span><small>${v === 1 ? 'ace' : SCORE_NAMES[v - par]}</small></button>`;
  }
  const more = d.strokes > hi;
  strokes += `<button data-act="pick" data-f="strokes" data-v="${more ? d.strokes + 1 : hi + 1}" aria-pressed="${more}" aria-label="More strokes"><span class="num">${more ? d.strokes : hi + 1}</span><small>${more ? 'add one' : 'more'}</small></button>`;
  const putts = [0, 1, 2, 3, 4, 5].map((v) => `<button data-act="pick" data-f="putts" data-v="${v}" aria-pressed="${d.putts === v}"><span class="num">${v}${v === 5 ? '+' : ''}</span></button>`).join('');
  const fw = par >= 4 ? `<h3>Tee shot</h3><div class="seg">${[['left', 'Missed left'], ['hit', 'Fairway'], ['right', 'Missed right']]
    .map(([k, l]) => `<button data-act="fairway" data-v="${k}" aria-pressed="${d.fairway === k}">${l}</button>`).join('')}</div>` : '';
  const lastHole = n === S.course.par.length;
  openSheet('score', `<h2>Hole ${n} score</h2><p class="sub">Par ${par}</p>
    <div class="picks">${strokes}</div>
    <h3>Putts</h3><div class="picks">${putts}</div>
    ${fw}
    <div class="stepper"><span>Penalty strokes</span>
      <button data-act="step" data-d="-1" aria-label="One fewer penalty stroke">${ICON.minus}</button>
      <span class="num">${d.penalties}</span>
      <button data-act="step" data-d="1" aria-label="One more penalty stroke">${ICON.plus}</button></div>
    <button class="btn primary" data-act="saveScore">${lastHole ? 'Save and see the scorecard' : `Save and go to hole ${n + 1}`}</button>
    <button class="btn" data-act="closeSheet">Cancel</button>`);
}

function sheetShots() {
  const n = cur(), r = rec(), h = holeShape(n);
  const lens = shotLengths(r, h ? greenCenter(h) : null);
  const sel = S.shotSel;
  const rows = r.shots.map((s, i) => `<div class="shot" data-act="selShot" data-i="${i}" aria-current="${i === sel}">
      <span class="n num">${i + 1}</span><span>${esc(s.club || 'No club')}${lens[i].toGreen ? ' <small class="quiet">to the green</small>' : ''}</span>
      <span class="len num">${lens[i].metres == null ? '' : `${fmt(lens[i].metres)}<small>${unit()}</small>`}</span>
      <button class="x" data-act="delShot" data-i="${i}" aria-label="Remove shot ${i + 1}">${ICON.close}</button></div>`).join('');
  const clubs = sel != null && r.shots[sel] ? `<h3>Club for shot ${sel + 1}</h3><div class="clubs">${DEFAULT_CLUBS
    .map((c) => `<button data-act="club" data-c="${c}" aria-pressed="${r.shots[sel].club === c}">${c}</button>`).join('')}</div>` : '';
  const title = S.fromMark ? `Shot ${r.shots.length} marked` : `Shots on hole ${n}`;
  const sub = S.fromMark ? 'Pick the club, or skip. Its distance shows when you mark the next shot.' : 'Each mark is where you hit from. A distance shows once the next shot is marked.';
  openSheet('shots', `<h2>${title}</h2><p class="sub">${sub}</p>
    ${clubs}${rows || '<p class="quiet">Nothing marked on this hole yet.</p>'}
    <div class="gap"></div><button class="btn ${S.fromMark ? '' : 'primary'}" data-act="closeSheet">${S.fromMark ? 'Skip' : 'Done'}</button>`);
}

function nineTable(round, from) {
  const c = S.course, tee = teeOf(round.teeId);
  const idx = Array.from({ length: 9 }, (_, i) => from + i).filter((i) => i < c.par.length);
  const sum = (a) => a.reduce((x, y) => x + (y ?? 0), 0);
  const cell = (i) => {
    const s = round.holes[i].strokes;
    if (s == null) return '<td></td>';
    const d = s - c.par[i];
    return `<td><span class="${d <= -2 ? 'u2' : d === -1 ? 'u1' : d === 1 ? 'o1' : d >= 2 ? 'o2' : ''}">${s}</span></td>`;
  };
  const played = idx.filter((i) => round.holes[i].strokes != null);
  const putted = idx.filter((i) => round.holes[i].putts != null);
  return `<table class="card9">
    <tr><th>Hole</th>${idx.map((i) => `<td>${i + 1}</td>`).join('')}<td class="t">${from ? 'In' : 'Out'}</td></tr>
    <tr class="yd"><th>${unit() === 'm' ? 'Metres' : 'Yards'}</th>${idx.map((i) => `<td>${cardYards(tee.yards[i])}</td>`).join('')}<td class="t">${sum(idx.map((i) => cardYards(tee.yards[i])))}</td></tr>
    <tr><th>Par</th>${idx.map((i) => `<td>${c.par[i]}</td>`).join('')}<td class="t">${sum(idx.map((i) => c.par[i]))}</td></tr>
    <tr class="sc"><th>Score</th>${idx.map(cell).join('')}<td class="t"><span>${played.length ? sum(played.map((i) => round.holes[i].strokes)) : ''}</span></td></tr>
    <tr><th>Putts</th>${idx.map((i) => `<td>${round.holes[i].putts ?? ''}</td>`).join('')}<td class="t">${putted.length ? sum(putted.map((i) => round.holes[i].putts)) : ''}</td></tr>
  </table>`;
}

function sheetScorecard(round) {
  const c = S.course, t = totals(round, c);
  const live = S.round && round.id === S.round.id && !round.finishedAt && inPlay();
  const frac = (x) => (x.of ? `${x.hit}/${x.of}` : '–');
  openSheet('scorecard', `<h2>Scorecard</h2>
    <p class="sub">${esc(teeOf(round.teeId).name)} tees, ${new Date(round.startedAt).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</p>
    <div class="sum">
      <div><span class="num">${t.played ? t.strokes : '–'}</span><span>${t.played ? `${formatToPar(t.toPar)} thru ${t.played}` : 'Score'}</span></div>
      <div><span class="num">${t.puttHoles ? t.putts : '–'}</span><span>Putts</span></div>
      <div><span class="num">${frac(t.fir)}</span><span>Fairways</span></div>
      <div><span class="num">${frac(t.gir)}</span><span>Greens</span></div>
    </div>
    ${nineTable(round, 0)}${nineTable(round, 9)}
    ${live ? `<button class="btn primary" data-act="closeSheet">Keep playing</button><button class="btn" data-act="finish">Finish round</button>`
           : `<button class="btn primary" data-act="closeSheet">Close</button><button class="btn danger" data-act="deleteRound" data-id="${esc(round.id)}">Delete round</button>`}`);
}

function sheetMenu() {
  const n = cur(), c = S.course;
  const ahead = (S.live?.hz || []).map((z) => {
    const h = hazardText(z);
    return `<span class="tag ${esc(z.type)}">${esc(h.label)}<span class="num">${h.nums}</span></span>`;
  }).join('');
  openSheet('menu', `<h2>Hole ${n}</h2><p class="sub">Par ${c.par[n - 1]}, ${cardYards(chosenTee().yards[n - 1])} ${unitWord()}, handicap ${c.handicap.men[n - 1]}</p>
    ${planWords() ? `<p class="plan">${esc(planWords())}</p>` : ''}
    ${ahead ? `<div class="ahead" role="group" aria-label="Hazards ahead, from where you stand">${ahead}</div>` : ''}
    <nav class="menu"><button class="btn" data-act="scorecard">Scorecard</button>
    <button class="btn" data-act="shots">Shots on this hole</button>
    <button class="btn" data-act="editHole">Edit this hole</button>
    <button class="btn" data-act="courseMap">Course map</button>
    <button class="btn" data-act="settings">Settings</button>
    <button class="btn" data-act="leave">Leave round (it stays open)</button></nav>
    ${credits().length ? `<p class="credits">${credits().map(esc).join('<br>')}</p>` : ''}`);
}

// Where what is on the map comes from. Nothing is printed over the map itself: this is the foot of the hole's menu.
// A hole picture credits its own sources. Layers the index says are from those same sources are not named again.
function credits() {
  const pictured = S.map?.picture?.img ? S.maps : null, named = pictured?.covers || [];
  const layer = (l) => (l && !named.includes(l.id) ? l.credit : '');
  return [pictured?.credit, layer(S.map?.source), layer(S.map?.over), S.shapes?.source === 'osm' ? 'Shapes © OpenStreetMap contributors' : '', slopeShown() ? S.greens.credit : ''].filter(Boolean);
}

// The guide line in words, for the hole's menu: each shot, and what the last one leaves.
function planWords() {
  const legs = S.live?.legs || [];
  if (!legs.length) return '';
  const own = S.live.guide.fixed.includes(true);
  return `Guide line: ${legs.map((l) => fmt(l.shot)).join(', then ')} ${unitWord()}, leaving ${fmt(legs[legs.length - 1].leaves)} to the green.${own ? ' You moved it.' : ''}`;
}

function sheetCourseMap() {
  openSheet('courseMap', `<h2>Course map</h2>
    <p class="sub">Hole routes, greens, bunkers, ponds and creeks come from OpenStreetMap, a free map anyone can improve.</p>
    <p>${esc(shapesDetail())}</p>
    ${mapsNote() ? `<p>${esc(mapsNote())}</p>` : ''}
    <button class="btn primary" data-act="download" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Downloading…' : S.shapes ? 'Download again' : 'Download course map'}</button>
    ${S.shapes ? '<button class="btn" data-act="copyShapes">Copy course map</button>' : ''}
    <button class="btn" data-act="closeSheet">Close</button>`);
}

function sheetSettings() {
  const s = S.settings;
  const opt = (v, l, curv) => `<option value="${v}" ${v === curv ? 'selected' : ''}>${l}</option>`;
  openSheet('settings', `<h2>Settings</h2>
    <label class="field"><span>Distances in</span><select data-set="units">${opt('yd', 'Yards', s.units)}${opt('m', 'Metres', s.units)}</select></label>
    ${S.maps ? `<label class="check"><span>Hole pictures<small>Use the drawn picture of each hole as the map. They are saved on this phone, so they work with no signal.</small></span><input type="checkbox" data-set="holePictures" ${s.holePictures ? 'checked' : ''}></label>` : ''}
    <label class="field"><span>Aerial photos</span><select data-set="imagery">${opt('best', 'Sharpest available', s.imagery)}${opt('naipca', 'California aerial photos, 60 cm', s.imagery)}${opt('usgs', 'USGS aerial photos, 2 m', s.imagery)}${opt('custom', 'My own tile address', s.imagery)}${opt('none', 'None, shapes only', s.imagery)}</select>
      <small>Showing now: ${esc(sourceFor(s, S.course).label)}.${S.maps && s.holePictures ? ' With hole pictures on, the photo only shows beyond the edge of a hole\'s picture.' : ''}</small></label>
    <label class="field"><span>Terrain over the photo</span><select data-set="layer">${opt('shade', 'Hill shading', s.layer in OVERLAYS ? s.layer : 'off')}${opt('slope', 'Slope colours', s.layer)}${opt('off', 'Off', s.layer in OVERLAYS ? s.layer : 'off')}</select>
      <small>From the USGS laser survey of the ground. It needs a signal${S.maps && s.holePictures ? ', and with hole pictures on, hill shading only shows beyond the edge of a hole\'s picture' : ''}.</small></label>
    <label class="field"><span>Esri key, for the sharpest photos</span><input type="text" data-set="esriKey" value="${esc(s.esriKey)}" placeholder="Paste your key" autocapitalize="off" autocorrect="off" spellcheck="false">
      <small>Free at location.arcgis.com. With a key saved, Sharpest available uses Esri's photos, about a foot per pixel.</small></label>
    ${s.imagery === 'custom' ? `<label class="field"><span>Tile address</span><input type="url" data-set="customTiles" value="${esc(s.customTiles)}" placeholder="https://…/{z}/{x}/{y}.jpg" autocapitalize="off" autocorrect="off">
      <small>It must contain {z}, {x} and {y}. Only use a source you are allowed to use.</small></label>` : ''}
    <label class="check"><span>Guide line<small>A suggested way to play each hole, with a spot where each shot should finish. Drag a spot to move it.</small></span><input type="checkbox" data-set="guide" ${s.guide ? 'checked' : ''}></label>
    ${s.guide ? `<div class="pair"><label class="field"><span>Tee shot, ${unitWord()}</span><input type="number" inputmode="numeric" min="50" max="400" data-set="teeShot" value="${fmt(s.teeShot)}"></label>
      <label class="field"><span>Fairway shot, ${unitWord()}</span><input type="number" inputmode="numeric" min="50" max="400" data-set="fairwayShot" value="${fmt(s.fairwayShot)}"></label></div>
      <p class="hint">How far you usually hit. The guide line puts its spots that far apart, clear of water and sand.</p>` : ''}
    <label class="check"><span>Keep the screen on during a round</span><input type="checkbox" data-set="keepAwake" ${s.keepAwake ? 'checked' : ''}></label>
    <label class="check"><span>Preview mode<small>Place yourself by hand instead of using GPS, for trying the app at home.</small></span><input type="checkbox" data-set="preview" ${s.preview ? 'checked' : ''}></label>
    <div class="gap"></div>
    <button class="btn" data-act="copyRounds">Copy all my rounds</button>
    <button class="btn primary" data-act="closeSheet">Done</button>`);
}

function sheetStats() {
  const stats = clubStats(store.loadRounds());
  const rows = stats.map((s) => `<div class="row"><span><b>${esc(s.club)}</b><span class="quiet">${s.n} shot${s.n === 1 ? '' : 's'}, longest ${fmt(s.max)}</span></span><span class="num">${fmt(s.avg)}<small>${unit()}</small></span></div>`).join('');
  openSheet('stats', `<h2>My distances</h2><p class="sub">Your average with each club, from the shots you mark.</p>
    ${rows || '<p class="quiet">Mark shots and pick a club during a round. Your averages build up here.</p>'}
    <div class="gap"></div><button class="btn primary" data-act="closeSheet">Done</button>`);
}

function sheetEditList() {
  const h = holeShape(cur());
  const rows = (h?.hazards || []).map((z) => `<div class="row"><b>${esc(z.name)}</b><button class="link" data-act="delHazard" data-id="${esc(z.id)}">Remove</button></div>`).join('');
  openSheet('editList', `<h2>Hazards on hole ${cur()}</h2>${rows || '<p class="quiet">None on this hole.</p>'}<div class="gap"></div><button class="btn primary" data-act="closeSheet">Done</button>`);
}

async function copyText(text, okMsg) {
  try { await navigator.clipboard.writeText(text); toast(okMsg); }
  catch { toast('This phone did not allow copying'); }
}

// ---------- actions ----------

const A = {
  closeSheet,
  pickTee: (d) => { S.settings.tee[S.course.id] = d.id; store.saveSettings(S.settings); renderHome(); },
  start: async (d, el) => {
    const open = openRound();
    if (open && !sure('start', el, 'Tap again to end the round in progress')) return;
    if (!S.shapes && !(await downloadShapes())) { /* still playable: holes can be placed by hand */ }
    if (open) { open.finishedAt = Date.now(); store.saveRound(open); }
    const r = newRound(S.course, teeOf(S.settings.tee[S.course.id]).id);
    store.saveRound(r);
    enterPlay(r);
  },
  resume: () => { const r = openRound(); if (r) enterPlay(r); },
  viewRound: (d) => { const r = store.loadRounds().find((x) => x.id === d.id); if (r) sheetScorecard(r); },
  deleteRound: (d, el) => {
    if (!sure('del' + d.id, el, 'Tap again to delete it for good')) return;
    store.deleteRound(d.id); closeSheet(); renderHome(); toast('Round deleted');
  },
  courseMap: sheetCourseMap,
  download: (d, el) => {
    if (S.shapes?.edited && !sure('download', el, 'Tap again: this replaces your edits')) return;
    downloadShapes();
  },
  copyShapes: () => copyText(JSON.stringify(S.shapes), 'Course map copied'),
  copyRounds: () => copyText(JSON.stringify(store.loadRounds()), 'Rounds copied'),
  stats: sheetStats,
  settings: sheetSettings,
  menu: sheetMenu,
  leave: showHome,
  prev: () => goHole(cur() - 1),
  next: () => goHole(cur() + 1),
  recenter: () => { S.auto = true; renderPlay(); reframe(); },
  placeMe: () => { S.placing = !S.placing; renderPlay(); },
  clearMeasure: () => { S.measure = null; renderPlay(); },
  resetLine: () => { delete S.lines[cur()]; store.saveLines(S.course.id, S.lines); renderPlay(); },
  green: () => { S.green = !S.green; S.auto = true; renderPlay(); reframe(); },
  mark: () => {
    const me = playerPos();
    if (!me) return toast(canPlace() ? 'No position yet. Tap Place me, or wait for GPS.' : 'Waiting for GPS');
    const r = rec();
    r.shots.push({ lat: me.lat, lon: me.lon, at: Date.now(), club: null, acc: gpsUsable() && !S.settings.preview ? Math.round(S.gps.acc) : null });
    store.saveRound(S.round);
    S.shotSel = r.shots.length - 1;
    S.fromMark = true;
    renderPlay();
    sheetShots();
  },
  shots: () => { S.fromMark = false; S.shotSel = rec().shots.length ? rec().shots.length - 1 : null; sheetShots(); },
  selShot: (d) => { S.shotSel = +d.i; sheetShots(); },
  delShot: (d) => {
    rec().shots.splice(+d.i, 1);
    S.shotSel = rec().shots.length ? Math.min(S.shotSel ?? 0, rec().shots.length - 1) : null;
    S.fromMark = false;
    store.saveRound(S.round); renderPlay(); sheetShots();
  },
  club: (d) => {
    const s = rec().shots[S.shotSel];
    if (!s) return;
    s.club = s.club === d.c ? null : d.c;
    store.saveRound(S.round);
    if (S.fromMark && s.club) { const n = S.shotSel + 1; closeSheet(); toast(`Shot ${n} marked, ${s.club}`, 1500); } // one tap and back to the hole
    else sheetShots();
  },
  score: () => {
    const r = rec(), par = S.course.par[cur() - 1];
    S.draft = { strokes: r.strokes ?? par, putts: r.putts ?? 2, penalties: r.penalties || 0, fairway: r.fairway };
    sheetScore();
  },
  pick: (d) => { S.draft[d.f] = +d.v; sheetScore(); },
  step: (d) => { S.draft.penalties = Math.max(0, Math.min(9, S.draft.penalties + +d.d)); sheetScore(); },
  fairway: (d) => { S.draft.fairway = S.draft.fairway === d.v ? null : d.v; sheetScore(); },
  saveScore: () => {
    const d = S.draft;
    d.putts = Math.min(d.putts, Math.max(0, d.strokes - 1)); // you cannot putt more often than you hit it
    Object.assign(rec(), d);
    store.saveRound(S.round);
    const n = cur();
    closeSheet();
    if (n < S.course.par.length) goHole(n + 1);
    else { renderPlay(); sheetScorecard(S.round); }
  },
  scorecard: () => sheetScorecard(S.round),
  finish: () => { S.round.finishedAt = Date.now(); store.saveRound(S.round); showHome(); toast('Round saved'); },
  editHole: () => { const was = S.green; S.edit = { tool: null }; S.placing = false; S.measure = null; S.green = false; closeSheet(); renderPlay(); if (was) reframe(); },
  editTool: (d) => { S.edit.tool = S.edit.tool === d.tool ? null : d.tool; renderPlay(); },
  editList: sheetEditList,
  editDone: () => { S.edit = null; S.auto = true; renderPlay(); reframe(); },
  delHazard: (d) => {
    const h = holeShape(cur());
    if (!h) return;
    h.hazards = h.hazards.filter((z) => z.id !== d.id);
    S.shapes.edited = true;
    store.saveShapes(S.course.id, S.shapes);
    renderPlay(); sheetEditList();
  },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (el) A[el.dataset.act]?.(el.dataset, el);
});

document.addEventListener('change', (e) => {
  const k = e.target.dataset?.set;
  if (!k) return;
  if (k === 'teeShot' || k === 'fairwayShot') { // typed in yards or metres, kept in metres; nonsense is put back as it was
    const m = plan.typedShot(e.target.value, S.settings.units === 'm' ? 1 : YARDS_PER_METRE);
    if (m != null) S.settings[k] = m;
    e.target.value = fmt(S.settings[k]);
  } else S.settings[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value.trim();
  store.saveSettings(S.settings);
  if (k === 'imagery' || k === 'customTiles' || k === 'esriKey') S.map?.setSource(sourceFor(S.settings, S.course));
  if (k === 'layer') S.map?.setOverlay(OVERLAYS[S.settings.layer] || null);
  if (k === 'keepAwake' && inPlay()) keepAwake(S.settings.keepAwake);
  if (k === 'preview') S.auto = true;
  if (k === 'holePictures') showPicture();
  if (k === 'imagery' || k === 'units' || k === 'esriKey' || k === 'holePictures' || k === 'guide') sheetSettings();
  if (inPlay()) { renderPlay(); if (k === 'preview') reframe(); } else renderHome();
});

window.addEventListener('online', () => { loadHoleMaps(); loadGreens(); });
window.addEventListener('resize', () => { if (inPlay()) { S.map?.resize(); if (S.auto) reframe(); } });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && inPlay()) { keepAwake(S.settings.keepAwake); renderPlay(); }
});

(async function init() {
  await loadCourses();
  renderHome();
  loadHoleMaps();
  loadGreens();
  if ('serviceWorker' in navigator) {
    // sw.js keeps the app on the phone and answers from there, so the app opens at once. When
    // it has fetched a complete new version it takes over, and the home screen reloads onto it.
    // Never during a round, with a sheet open or while the course map is downloading: then the
    // new version waits for the next opening. And only once in an opening, so that versions
    // arriving one after another cannot keep reloading the page.
    const hadOne = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadOne || inPlay() || S.busy || !$('#sheet').hidden) return;
      try {
        if (sessionStorage.getItem('golfgps:reloaded')) return;
        sessionStorage.setItem('golfgps:reloaded', '1');
      } catch { return; }
      location.reload();
    });
    if (location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
